//! Win32 fast screen/window BGRA capture (WGC -> DXGI -> GDI waterfall) and settle detection.

use super::types::{ComputerRect, NativeFastCapture, ScreenSettleResult};
use super::vision::{compute_luma_frame_diff, is_blank_viewport_luma, is_loading_window_title};
use super::win32_window::{
    ensure_dpi_aware, get_display_metrics, inspect_foreground_window, is_cursor_in_abort_corner,
};
use std::mem::size_of;
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, SelectObject, SetBrushOrgEx, SetStretchBltMode, StretchBlt, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HALFTONE, HDC, HGDIOBJ, RGBQUAD, SRCCOPY,
};

struct ScreenDcGuard(HDC);
impl Drop for ScreenDcGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = ReleaseDC(std::ptr::null_mut(), self.0);
            }
        }
    }
}

struct MemDcGuard(HDC);
impl Drop for MemDcGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = DeleteDC(self.0);
            }
        }
    }
}

struct BitmapGuard(HGDIOBJ);
impl Drop for BitmapGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = DeleteObject(self.0);
            }
        }
    }
}

/// Ultra-fast native screen capture waterfall:
/// 1. Windows Graphics Capture (WGC) — DWM-level, immune to hybrid GPU `0x887A0004` & HDR (~10-25ms)
/// 2. DXGI Desktop Duplication — direct adapter surface + hardware dirty rects
/// 3. Win32 GDI (`BitBlt` / `StretchBlt(HALFTONE)` + `GetDIBits`) — 100% compatible fallback
pub fn capture_screen_bgra_to_file(
    src_rect: ComputerRect,
    dst_width: i32,
    dst_height: i32,
) -> anyhow::Result<NativeFastCapture> {
    ensure_dpi_aware();
    let started = Instant::now();

    let src_w = src_rect.width.max(1);
    let src_h = src_rect.height.max(1);
    let dst_w = dst_width.clamp(1, 3840);
    let dst_h = dst_height.clamp(1, 2160);

    if let Ok(wgc_out) = crate::computer_wgc::capture_primary_screen_wgc(src_rect, dst_w, dst_h) {
        let out_path =
            std::env::temp_dir().join(format!("agy-cua-frame-{}.bgra", uuid::Uuid::new_v4()));
        std::fs::write(&out_path, &wgc_out.bgra)?;
        return Ok(NativeFastCapture {
            bgra_path: out_path.to_string_lossy().to_string(),
            width: wgc_out.width,
            height: wgc_out.height,
            region: ComputerRect {
                left: src_rect.left,
                top: src_rect.top,
                width: src_w,
                height: src_h,
            },
            elapsed_ms: started.elapsed().as_millis() as u64,
            backend: "wgc".to_string(),
            dirty_rects: None,
            reused_cached_frame: Some(wgc_out.reused_cached_frame),
        });
    }

    if let Ok(dxgi_out) = crate::computer_dxgi::capture_primary_screen_dxgi(src_rect, dst_w, dst_h)
    {
        let out_path =
            std::env::temp_dir().join(format!("agy-cua-frame-{}.bgra", uuid::Uuid::new_v4()));
        std::fs::write(&out_path, &dxgi_out.bgra)?;
        return Ok(NativeFastCapture {
            bgra_path: out_path.to_string_lossy().to_string(),
            width: dxgi_out.width,
            height: dxgi_out.height,
            region: ComputerRect {
                left: src_rect.left,
                top: src_rect.top,
                width: src_w,
                height: src_h,
            },
            elapsed_ms: started.elapsed().as_millis() as u64,
            backend: "dxgi".to_string(),
            dirty_rects: Some(dxgi_out.dirty_rects),
            reused_cached_frame: Some(dxgi_out.reused_cached_frame),
        });
    }

    let bgra_bytes = capture_gdi_bgra(src_rect, src_w, src_h, dst_w, dst_h)?;
    let out_path =
        std::env::temp_dir().join(format!("agy-cua-frame-{}.bgra", uuid::Uuid::new_v4()));
    std::fs::write(&out_path, &bgra_bytes)?;

    Ok(NativeFastCapture {
        bgra_path: out_path.to_string_lossy().to_string(),
        width: dst_w,
        height: dst_h,
        region: ComputerRect {
            left: src_rect.left,
            top: src_rect.top,
            width: src_w,
            height: src_h,
        },
        elapsed_ms: started.elapsed().as_millis() as u64,
        backend: "gdi".to_string(),
        dirty_rects: None,
        reused_cached_frame: None,
    })
}

/// Captures a specific application window (`HWND`, including occluded background windows) via
/// Windows Graphics Capture directly into a top-down 32-bit BGRA temp file (~15-30ms warm).
pub fn capture_window_bgra_to_file(
    hwnd: HWND,
    win_rect: ComputerRect,
    max_edge: i32,
) -> anyhow::Result<NativeFastCapture> {
    ensure_dpi_aware();
    let started = Instant::now();
    let wgc_out = crate::computer_wgc::capture_window_hwnd_wgc(hwnd as isize, max_edge)?;
    let out_path =
        std::env::temp_dir().join(format!("agy-cua-frame-{}.bgra", uuid::Uuid::new_v4()));
    std::fs::write(&out_path, &wgc_out.bgra)?;
    Ok(NativeFastCapture {
        bgra_path: out_path.to_string_lossy().to_string(),
        width: wgc_out.width,
        height: wgc_out.height,
        region: win_rect,
        elapsed_ms: started.elapsed().as_millis() as u64,
        backend: "wgc".to_string(),
        dirty_rects: None,
        reused_cached_frame: Some(wgc_out.reused_cached_frame),
    })
}

fn capture_gdi_bgra(
    src_rect: ComputerRect,
    src_w: i32,
    src_h: i32,
    dst_w: i32,
    dst_h: i32,
) -> anyhow::Result<Vec<u8>> {
    let bgra_bytes = unsafe {
        let screen_dc = GetDC(std::ptr::null_mut());
        if screen_dc.is_null() {
            anyhow::bail!("Win32 GetDC(NULL) failed.");
        }
        let _screen_guard = ScreenDcGuard(screen_dc);

        let mem_dc = CreateCompatibleDC(screen_dc);
        if mem_dc.is_null() {
            anyhow::bail!("Win32 CreateCompatibleDC failed.");
        }
        let _mem_guard = MemDcGuard(mem_dc);

        let bitmap = CreateCompatibleBitmap(screen_dc, dst_w, dst_h);
        if bitmap.is_null() {
            anyhow::bail!("Win32 CreateCompatibleBitmap({dst_w}x{dst_h}) failed.");
        }
        let _bmp_guard = BitmapGuard(bitmap as HGDIOBJ);

        let old_obj = SelectObject(mem_dc, bitmap as HGDIOBJ);
        if old_obj.is_null() {
            anyhow::bail!("Win32 SelectObject failed.");
        }

        let blt_ok = if src_w == dst_w && src_h == dst_h {
            BitBlt(
                mem_dc,
                0,
                0,
                dst_w,
                dst_h,
                screen_dc,
                src_rect.left,
                src_rect.top,
                SRCCOPY | CAPTUREBLT,
            ) != 0
                || BitBlt(
                    mem_dc,
                    0,
                    0,
                    dst_w,
                    dst_h,
                    screen_dc,
                    src_rect.left,
                    src_rect.top,
                    SRCCOPY,
                ) != 0
        } else {
            // StretchBlt does NOT accept CAPTUREBLT on Windows; BitBlt first to capture layered
            // windows cleanly, then hardware-accelerated HALFTONE StretchBlt into dst_w x dst_h.
            let stage_dc = CreateCompatibleDC(screen_dc);
            if stage_dc.is_null() {
                let _ = SelectObject(mem_dc, old_obj);
                anyhow::bail!(
                    "Win32 CreateCompatibleDC(stage) failed: {}",
                    std::io::Error::last_os_error()
                );
            }
            let _stage_dc_guard = MemDcGuard(stage_dc);
            let stage_bmp = CreateCompatibleBitmap(screen_dc, src_w, src_h);
            if stage_bmp.is_null() {
                let _ = SelectObject(mem_dc, old_obj);
                anyhow::bail!(
                    "Win32 CreateCompatibleBitmap(stage {}x{}) failed: {}",
                    src_w,
                    src_h,
                    std::io::Error::last_os_error()
                );
            }
            let _stage_bmp_guard = BitmapGuard(stage_bmp as HGDIOBJ);
            let stage_old = SelectObject(stage_dc, stage_bmp as HGDIOBJ);
            let captured = BitBlt(
                stage_dc,
                0,
                0,
                src_w,
                src_h,
                screen_dc,
                src_rect.left,
                src_rect.top,
                SRCCOPY | CAPTUREBLT,
            ) != 0
                || BitBlt(
                    stage_dc,
                    0,
                    0,
                    src_w,
                    src_h,
                    screen_dc,
                    src_rect.left,
                    src_rect.top,
                    SRCCOPY,
                ) != 0;
            let stretched = if captured {
                let _ = SetStretchBltMode(mem_dc, HALFTONE);
                let _ = SetBrushOrgEx(mem_dc, 0, 0, std::ptr::null_mut());
                StretchBlt(
                    mem_dc,
                    0,
                    0,
                    dst_w,
                    dst_h,
                    stage_dc,
                    0,
                    0,
                    src_w,
                    src_h,
                    SRCCOPY,
                ) != 0
            } else {
                false
            };
            if !stage_old.is_null() {
                let _ = SelectObject(stage_dc, stage_old);
            }
            stretched
        };

        if !blt_ok {
            let err = std::io::Error::last_os_error();
            let _ = SelectObject(mem_dc, old_obj);
            anyhow::bail!("Win32 BitBlt/StretchBlt failed: {err}");
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: dst_w,
                biHeight: -dst_h, // Top-down scanlines matching Electron nativeImage.createFromBitmap
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [RGBQUAD {
                rgbBlue: 0,
                rgbGreen: 0,
                rgbRed: 0,
                rgbReserved: 0,
            }],
        };

        let byte_len = (dst_w as usize)
            .saturating_mul(dst_h as usize)
            .saturating_mul(4);
        let mut pixels = vec![0u8; byte_len];
        let scan_lines = GetDIBits(
            mem_dc,
            bitmap,
            0,
            dst_h as u32,
            pixels.as_mut_ptr() as *mut _,
            &mut bmi,
            DIB_RGB_COLORS,
        );
        let _ = SelectObject(mem_dc, old_obj);
        if scan_lines == 0 {
            anyhow::bail!("Win32 GetDIBits returned 0 scanlines.");
        }

        // Win32 GDI leaves alpha bytes as 0; force opaque 255 in 4-byte chunks (SIMD-friendly).
        for px in pixels.chunks_exact_mut(4) {
            px[3] = 255;
        }
        pixels
    };
    Ok(bgra_bytes)
}

fn sample_screen_luma_thumb(
    thumb_w: usize,
    thumb_h: usize,
) -> anyhow::Result<(Vec<u8>, &'static str)> {
    if let Ok(thumb) = crate::computer_wgc::sample_primary_luma_thumb_wgc(thumb_w, thumb_h) {
        if !thumb.is_empty() {
            return Ok((thumb, "wgc"));
        }
    }
    if let Ok(thumb) = crate::computer_dxgi::sample_primary_luma_thumb(thumb_w, thumb_h) {
        if !thumb.is_empty() {
            return Ok((thumb, "dxgi"));
        }
    }
    let metrics = get_display_metrics();
    let src_rect = ComputerRect {
        left: 0,
        top: 0,
        width: metrics.primary_width.max(1),
        height: metrics.primary_height.max(1),
    };
    let bgra = capture_gdi_bgra(
        src_rect,
        src_rect.width,
        src_rect.height,
        thumb_w as i32,
        thumb_h as i32,
    )?;
    let luma = crate::computer_dxgi::sample_luma_thumb_from_bgra(
        &bgra, thumb_w, thumb_h, thumb_w, thumb_h,
    );
    Ok((luma, "gdi"))
}

/// Event-driven smart wait (`wait_for_settle`): polls tiny 96x54 luminance thumbnails +
/// foreground window title until the UI finishes loading/animating and remains visually steady
/// for `settle_ms` without being stuck on a blank `Loading...`/`Untitled` title.
pub fn wait_for_screen_settle<F>(
    max_wait_ms: u64,
    settle_ms: u64,
    min_wait_ms: u64,
    poll_interval_ms: u64,
    expect_title_change: bool,
    mut should_abort: F,
) -> anyhow::Result<ScreenSettleResult>
where
    F: FnMut() -> bool,
{
    ensure_dpi_aware();
    let max_wait = Duration::from_millis(max_wait_ms.clamp(200, 15_000));
    let settle_dur = Duration::from_millis(settle_ms.clamp(120, 3_000));
    let min_wait = Duration::from_millis(min_wait_ms.clamp(0, max_wait_ms.min(5_000)));
    let poll = Duration::from_millis(poll_interval_ms.clamp(50, 500));
    const DIFF_THRESHOLD: f64 = 1.8;

    let started = Instant::now();
    let initial_title = inspect_foreground_window()
        .map(|w| w.title)
        .unwrap_or_default();
    let mut final_title = initial_title.clone();
    let mut title_changed = false;
    let mut changed = false;
    let mut samples = 0u32;
    let mut last_diff = 0.0f64;
    let mut backend = "none".to_string();

    let mut prev_thumb: Option<Vec<u8>> = None;
    if let Ok((thumb, b)) = sample_screen_luma_thumb(96, 54) {
        prev_thumb = Some(thumb);
        backend = b.to_string();
        samples += 1;
    }
    let mut stable_since: Option<Instant> = None;

    while started.elapsed() < max_wait {
        if should_abort() || is_cursor_in_abort_corner() {
            anyhow::bail!("Aborted during wait_for_settle.");
        }
        let remaining = max_wait.saturating_sub(started.elapsed());
        thread::sleep(poll.min(remaining));
        if should_abort() || is_cursor_in_abort_corner() {
            anyhow::bail!("Aborted during wait_for_settle.");
        }

        if let Some(fg) = inspect_foreground_window() {
            if fg.title != initial_title {
                title_changed = true;
            }
            final_title = fg.title;
        }

        let mut viewport_blank = false;
        if let Ok((curr_thumb, b)) = sample_screen_luma_thumb(96, 54) {
            backend = b.to_string();
            samples += 1;
            viewport_blank = is_blank_viewport_luma(&curr_thumb, 96, 54);
            if let Some(ref prev) = prev_thumb {
                let diff = compute_luma_frame_diff(prev, &curr_thumb);
                last_diff = diff;
                if diff >= DIFF_THRESHOLD || viewport_blank {
                    if diff >= DIFF_THRESHOLD {
                        changed = true;
                    }
                    stable_since = None;
                } else if stable_since.is_none() {
                    stable_since = Some(Instant::now());
                }
            } else if !viewport_blank {
                stable_since = Some(Instant::now());
            }
            prev_thumb = Some(curr_thumb);
        } else if stable_since.is_none() {
            // Non-interactive session fallback: track elapsed time cleanly without panicking.
            stable_since = Some(Instant::now());
        }

        let title_ready =
            (!expect_title_change || title_changed) && !is_loading_window_title(&final_title);
        if started.elapsed() >= min_wait && title_ready && !viewport_blank {
            if let Some(since) = stable_since {
                if since.elapsed() >= settle_dur {
                    return Ok(ScreenSettleResult {
                        settled: true,
                        elapsed_ms: started.elapsed().as_millis() as u64,
                        samples,
                        changed,
                        title_changed,
                        final_title,
                        last_diff_score: (last_diff * 100.0).round() / 100.0,
                        backend,
                    });
                }
            }
        }
    }

    Ok(ScreenSettleResult {
        settled: false,
        elapsed_ms: started.elapsed().as_millis() as u64,
        samples,
        changed,
        title_changed,
        final_title,
        last_diff_score: (last_diff * 100.0).round() / 100.0,
        backend,
    })
}
