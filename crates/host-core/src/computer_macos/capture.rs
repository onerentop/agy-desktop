//! macOS CoreGraphics fast BGRA screen/window capture and settle detection.

#[cfg(target_os = "macos")]
pub(super) mod native {
    use crate::computer_macos::native::{
        CGBitmapContextCreate, CGColorSpaceCreateDeviceRGB, CGColorSpaceRelease,
        CGContextDrawImage, CGContextRelease, CGDisplayBounds, CGDisplayCreateImageForRect,
        CGGetActiveDisplayList, CGImageGetHeight, CGImageGetWidth, CGImageRef, CGImageRelease,
        CGMainDisplayID, CGPoint, CGRect, CGSize, CGWindowID, CGWindowListCreateImage,
        K_CG_BITMAP_BYTE_ORDER_32_LITTLE, K_CG_IMAGE_ALPHA_PREMULTIPLIED_FIRST,
        K_CG_WINDOW_IMAGE_BOUNDS_IGNORE_FRAMING, K_CG_WINDOW_LIST_OPTION_INCLUDING_WINDOW,
    };
    use crate::computer_macos::window::native::{
        display_scale, ensure_screen_recording_permission, inspect_foreground_window,
        is_cursor_in_abort_corner, primary_scale_and_mapper,
    };
    use crate::computer_native::{
        compute_luma_frame_diff, is_blank_viewport_luma, is_loading_window_title, ComputerRect,
        NativeFastCapture, ScreenSettleResult,
    };
    use std::ffi::c_void;
    use std::thread;
    use std::time::{Duration, Instant};

    fn cgimage_to_bgra(image: CGImageRef, dst_w: i32, dst_h: i32) -> anyhow::Result<Vec<u8>> {
        let w = dst_w.max(1) as usize;
        let h = dst_h.max(1) as usize;
        let mut buf = vec![0u8; w * h * 4];
        unsafe {
            let cs = CGColorSpaceCreateDeviceRGB();
            if cs.is_null() {
                anyhow::bail!("CGColorSpaceCreateDeviceRGB returned null");
            }
            let ctx = CGBitmapContextCreate(
                buf.as_mut_ptr() as *mut c_void,
                w,
                h,
                8,
                w * 4,
                cs,
                K_CG_BITMAP_BYTE_ORDER_32_LITTLE | K_CG_IMAGE_ALPHA_PREMULTIPLIED_FIRST,
            );
            CGColorSpaceRelease(cs);
            if ctx.is_null() {
                anyhow::bail!("CGBitmapContextCreate returned null");
            }
            let draw_rect = CGRect {
                origin: CGPoint { x: 0.0, y: 0.0 },
                size: CGSize {
                    width: w as f64,
                    height: h as f64,
                },
            };
            CGContextDrawImage(ctx, draw_rect, image);
            CGContextRelease(ctx);
        }
        // Force opaque alpha channel consistent with Windows GDI/WGC BGRA convention
        for px in buf.chunks_exact_mut(4) {
            px[3] = 255;
        }
        Ok(buf)
    }

    fn write_bgra_temp_file(bytes: &[u8]) -> anyhow::Result<String> {
        let dir = std::env::temp_dir().join("agy-desktop-cu");
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(format!("frame-{}.bgra", uuid::Uuid::new_v4()));
        std::fs::write(&path, bytes)?;
        Ok(path.to_string_lossy().into_owned())
    }

    pub fn capture_screen_bgra_to_file(
        src_rect: ComputerRect,
        dst_width: i32,
        dst_height: i32,
    ) -> anyhow::Result<NativeFastCapture> {
        ensure_screen_recording_permission()?;
        let started = Instant::now();
        let (_, mapper, _) = primary_scale_and_mapper();
        let center_px_x = src_rect.left as f64 + (src_rect.width.max(1) as f64) / 2.0;
        let center_px_y = src_rect.top as f64 + (src_rect.height.max(1) as f64) / 2.0;
        let (center_lx, center_ly) =
            mapper.physical_to_logical(center_px_x.round() as i32, center_px_y.round() as i32);

        let main_id = unsafe { CGMainDisplayID() };
        let mut target_id = main_id;
        let mut target_bounds = unsafe { CGDisplayBounds(main_id) };
        let mut target_scale = display_scale(main_id, target_bounds);

        let mut displays = [0u32; 16];
        let mut count: u32 = 0;
        if unsafe { CGGetActiveDisplayList(16, displays.as_mut_ptr(), &mut count) == 0 }
            && count > 0
        {
            let mut matched = false;
            for &did in &displays[..(count as usize).min(16)] {
                let b = unsafe { CGDisplayBounds(did) };
                let s = display_scale(did, b);
                let phys_left = b.origin.x * s;
                let phys_top = b.origin.y * s;
                let phys_right = (b.origin.x + b.size.width) * s;
                let phys_bottom = (b.origin.y + b.size.height) * s;
                if center_px_x >= phys_left
                    && center_px_x < phys_right
                    && center_px_y >= phys_top
                    && center_px_y < phys_bottom
                {
                    target_id = did;
                    target_bounds = b;
                    target_scale = s;
                    matched = true;
                    break;
                }
            }
            if !matched {
                for &did in &displays[..(count as usize).min(16)] {
                    let b = unsafe { CGDisplayBounds(did) };
                    if center_lx >= b.origin.x
                        && center_lx < b.origin.x + b.size.width
                        && center_ly >= b.origin.y
                        && center_ly < b.origin.y + b.size.height
                    {
                        target_id = did;
                        target_bounds = b;
                        target_scale = display_scale(did, b);
                        break;
                    }
                }
            }
        }

        let local_x = ((src_rect.left as f64) / target_scale) - target_bounds.origin.x;
        let local_y = ((src_rect.top as f64) / target_scale) - target_bounds.origin.y;
        let local_w = (src_rect.width.max(1) as f64) / target_scale;
        let local_h = (src_rect.height.max(1) as f64) / target_scale;
        let cg_rect = CGRect {
            origin: CGPoint {
                x: local_x.max(0.0),
                y: local_y.max(0.0),
            },
            size: CGSize {
                width: local_w.max(1.0),
                height: local_h.max(1.0),
            },
        };
        let img = unsafe { CGDisplayCreateImageForRect(target_id, cg_rect) };
        if img.is_null() {
            anyhow::bail!("CGDisplayCreateImageForRect failed to capture display {target_id}.");
        }
        let bgra_res = cgimage_to_bgra(img, dst_width, dst_height);
        unsafe { CGImageRelease(img) };
        let bgra = bgra_res?;
        let bgra_path = write_bgra_temp_file(&bgra)?;
        Ok(NativeFastCapture {
            bgra_path,
            width: dst_width.max(1),
            height: dst_height.max(1),
            region: src_rect,
            elapsed_ms: started.elapsed().as_millis() as u64,
            backend: "coregraphics".to_string(),
            dirty_rects: None,
            reused_cached_frame: None,
        })
    }

    pub fn capture_window_bgra_to_file(
        hwnd_raw: isize,
        win_rect: ComputerRect,
        max_edge: i32,
    ) -> anyhow::Result<NativeFastCapture> {
        ensure_screen_recording_permission()?;
        let started = Instant::now();
        let null_rect = CGRect {
            origin: CGPoint {
                x: f64::INFINITY,
                y: f64::INFINITY,
            },
            size: CGSize {
                width: 0.0,
                height: 0.0,
            },
        };
        let img = unsafe {
            CGWindowListCreateImage(
                null_rect,
                K_CG_WINDOW_LIST_OPTION_INCLUDING_WINDOW,
                hwnd_raw as CGWindowID,
                K_CG_WINDOW_IMAGE_BOUNDS_IGNORE_FRAMING,
            )
        };
        if img.is_null() {
            anyhow::bail!("CGWindowListCreateImage returned null for window {hwnd_raw}.");
        }
        let src_w = unsafe { CGImageGetWidth(img) as i32 }.max(1);
        let src_h = unsafe { CGImageGetHeight(img) as i32 }.max(1);
        let max_dim = src_w.max(src_h);
        let (dst_w, dst_h) = if max_dim > max_edge && max_edge > 0 {
            let ratio = max_edge as f64 / max_dim as f64;
            (
                ((src_w as f64 * ratio).round() as i32).max(16),
                ((src_h as f64 * ratio).round() as i32).max(16),
            )
        } else {
            (src_w, src_h)
        };
        let bgra_res = cgimage_to_bgra(img, dst_w, dst_h);
        unsafe { CGImageRelease(img) };
        let bgra = bgra_res?;
        let bgra_path = write_bgra_temp_file(&bgra)?;
        Ok(NativeFastCapture {
            bgra_path,
            width: dst_w,
            height: dst_h,
            region: win_rect,
            elapsed_ms: started.elapsed().as_millis() as u64,
            backend: "coregraphics-window".to_string(),
            dirty_rects: None,
            reused_cached_frame: None,
        })
    }

    fn sample_screen_luma_thumb(w: usize, h: usize) -> anyhow::Result<(Vec<u8>, &'static str)> {
        ensure_screen_recording_permission()?;
        let (_, _, main_bounds) = primary_scale_and_mapper();
        let main_id = unsafe { CGMainDisplayID() };
        let img = unsafe { CGDisplayCreateImageForRect(main_id, main_bounds) };
        if img.is_null() {
            anyhow::bail!("CGDisplayCreateImageForRect returned null");
        }
        let bgra_res = cgimage_to_bgra(img, w as i32, h as i32);
        unsafe { CGImageRelease(img) };
        let bgra = bgra_res?;
        let mut luma = Vec::with_capacity(w * h);
        for px in bgra.chunks_exact(4) {
            // ITU-R BT.601 luma from BGRA
            let y = ((29u32 * px[0] as u32 + 150u32 * px[1] as u32 + 77u32 * px[2] as u32) >> 8)
                as u8;
            luma.push(y);
        }
        Ok((luma, "coregraphics"))
    }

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
        ensure_screen_recording_permission()?;
        let max_wait = Duration::from_millis(max_wait_ms.clamp(200, 30_000));
        let settle_dur = Duration::from_millis(settle_ms.clamp(150, 5_000));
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
        let mut backend = "coregraphics".to_string();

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
}
