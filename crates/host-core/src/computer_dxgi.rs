//! Windows DXGI 1.2 Desktop Duplication fast screen capture with cached frame reuse,
//! hardware dirty-rect tracking, and fast box/bilinear downsampling.
//!
//! Falls back gracefully to Win32 GDI in `computer_native.rs` whenever DXGI is unavailable
//! (non-interactive service sessions, RDP, UAC secure desktop, GPU adapter switches, or
//! secondary monitors outside the primary output bounds).

use crate::computer_native::ComputerRect;

#[derive(Debug, Clone)]
pub struct DxgiCaptureOutput {
    pub bgra: Vec<u8>,
    pub width: i32,
    pub height: i32,
    pub dirty_rects: usize,
    pub reused_cached_frame: bool,
}

/// Fast CPU downsampler for top-down 32-bit BGRA frames (`src_w x src_h`) cropped to `src_rect`
/// into `dst_w x dst_h`, forcing opaque alpha (`0xFF`) for Electron `nativeImage.createFromBitmap`.
/// Uses integer fixed-point bilinear interpolation when scaling and direct row copy for 1:1 crops.
pub fn crop_and_scale_bgra(
    src_bgra: &[u8],
    src_full_w: usize,
    src_full_h: usize,
    src_rect: ComputerRect,
    dst_w: usize,
    dst_h: usize,
) -> anyhow::Result<Vec<u8>> {
    if src_full_w == 0 || src_full_h == 0 || dst_w == 0 || dst_h == 0 {
        anyhow::bail!("Invalid dimensions for BGRA crop/scale.");
    }
    let expected = src_full_w
        .checked_mul(src_full_h)
        .and_then(|v| v.checked_mul(4))
        .ok_or_else(|| anyhow::anyhow!("BGRA buffer dimension overflow."))?;
    if src_bgra.len() < expected {
        anyhow::bail!(
            "Source BGRA buffer too small: {} < {}",
            src_bgra.len(),
            expected
        );
    }

    let crop_x = src_rect.left.max(0) as usize;
    let crop_y = src_rect.top.max(0) as usize;
    if crop_x >= src_full_w || crop_y >= src_full_h {
        anyhow::bail!("Crop origin ({crop_x},{crop_y}) outside source frame ({src_full_w}x{src_full_h}).");
    }
    let crop_w = (src_rect.width.max(1) as usize).min(src_full_w - crop_x);
    let crop_h = (src_rect.height.max(1) as usize).min(src_full_h - crop_y);

    let mut out = vec![0u8; dst_w * dst_h * 4];
    let src_stride = src_full_w * 4;

    if crop_w == dst_w && crop_h == dst_h {
        let row_bytes = dst_w * 4;
        for y in 0..dst_h {
            let src_off = (crop_y + y) * src_stride + crop_x * 4;
            let dst_off = y * row_bytes;
            let dst_row = &mut out[dst_off..dst_off + row_bytes];
            dst_row.copy_from_slice(&src_bgra[src_off..src_off + row_bytes]);
            for px in dst_row.chunks_exact_mut(4) {
                px[3] = 255;
            }
        }
        return Ok(out);
    }

    // Precompute source X coordinates (2x2 box/bilinear blend for crisp text at downscale).
    let mut x_map0 = Vec::with_capacity(dst_w);
    let mut x_map1 = Vec::with_capacity(dst_w);
    let mut x_wx = Vec::with_capacity(dst_w);
    for dx in 0..dst_w {
        let fx = if dst_w > 1 {
            (dx as f64) * ((crop_w - 1) as f64) / ((dst_w - 1) as f64)
        } else {
            0.0
        };
        let x0 = (fx.floor() as usize).min(crop_w - 1);
        let x1 = (x0 + 1).min(crop_w - 1);
        let wx = ((fx - x0 as f64) * 256.0).round() as u32;
        x_map0.push((crop_x + x0) * 4);
        x_map1.push((crop_x + x1) * 4);
        x_wx.push(wx.min(256));
    }

    for dy in 0..dst_h {
        let fy = if dst_h > 1 {
            (dy as f64) * ((crop_h - 1) as f64) / ((dst_h - 1) as f64)
        } else {
            0.0
        };
        let y0 = (fy.floor() as usize).min(crop_h - 1);
        let y1 = (y0 + 1).min(crop_h - 1);
        let wy = (((fy - y0 as f64) * 256.0).round() as u32).min(256);
        let iwy = 256 - wy;

        let row0 = &src_bgra[(crop_y + y0) * src_stride..(crop_y + y0 + 1) * src_stride];
        let row1 = &src_bgra[(crop_y + y1) * src_stride..(crop_y + y1 + 1) * src_stride];
        let dst_row = &mut out[dy * dst_w * 4..(dy + 1) * dst_w * 4];

        for dx in 0..dst_w {
            let ix0 = x_map0[dx];
            let ix1 = x_map1[dx];
            let wx = x_wx[dx];
            let iwx = 256 - wx;

            let w00 = iwx * iwy;
            let w10 = wx * iwy;
            let w01 = iwx * wy;
            let w11 = wx * wy;

            let b = (row0[ix0] as u32 * w00
                + row0[ix1] as u32 * w10
                + row1[ix0] as u32 * w01
                + row1[ix1] as u32 * w11
                + 32768)
                >> 16;
            let g = (row0[ix0 + 1] as u32 * w00
                + row0[ix1 + 1] as u32 * w10
                + row1[ix0 + 1] as u32 * w01
                + row1[ix1 + 1] as u32 * w11
                + 32768)
                >> 16;
            let r = (row0[ix0 + 2] as u32 * w00
                + row0[ix1 + 2] as u32 * w10
                + row1[ix0 + 2] as u32 * w01
                + row1[ix1 + 2] as u32 * w11
                + 32768)
                >> 16;

            let o = dx * 4;
            dst_row[o] = b as u8;
            dst_row[o + 1] = g as u8;
            dst_row[o + 2] = r as u8;
            dst_row[o + 3] = 255;
        }
    }

    Ok(out)
}

/// Samples a compact grayscale luminance thumbnail (`thumb_w x thumb_h`) from a full BGRA frame
/// for ultra-fast frame-diff settle detection (<1ms).
pub fn sample_luma_thumb_from_bgra(
    src_bgra: &[u8],
    src_w: usize,
    src_h: usize,
    thumb_w: usize,
    thumb_h: usize,
) -> Vec<u8> {
    if src_w == 0 || src_h == 0 || thumb_w == 0 || thumb_h == 0 {
        return Vec::new();
    }
    let mut luma = Vec::with_capacity(thumb_w * thumb_h);
    let stride = src_w * 4;
    for ty in 0..thumb_h {
        let sy = ((ty * src_h) / thumb_h).min(src_h - 1);
        let row_off = sy * stride;
        for tx in 0..thumb_w {
            let sx = ((tx * src_w) / thumb_w).min(src_w - 1);
            let off = row_off + sx * 4;
            let b = src_bgra[off] as u32;
            let g = src_bgra[off + 1] as u32;
            let r = src_bgra[off + 2] as u32;
            // Rec.601 luma approximation: (77*R + 150*G + 29*B) >> 8
            luma.push(((77 * r + 150 * g + 29 * b) >> 8) as u8);
        }
    }
    luma
}

#[cfg(windows)]
mod win_dxgi {
    use super::{crop_and_scale_bgra, sample_luma_thumb_from_bgra, DxgiCaptureOutput};
    use crate::computer_native::ComputerRect;
    use std::mem::size_of;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use windows::core::Interface;
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Direct3D::{
        D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_11_1,
    };
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
        D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE,
        D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    };
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter, IDXGIFactory1, IDXGIOutput1, IDXGIOutputDuplication,
        DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO,
    };

    struct DxgiManager {
        session: Option<DxgiSession>,
        /// Avoid paying repeated D3D11/DXGI init penalties on unsupported GPUs/sessions.
        cooldown_until: Option<Instant>,
        last_error: Option<String>,
    }

    struct DxgiSession {
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        duplication: IDXGIOutputDuplication,
        staging: Option<ID3D11Texture2D>,
        width: usize,
        height: usize,
        last_frame: Vec<u8>,
        has_frame: bool,
    }

    // SAFETY: All accesses to `DxgiManager` are serialized behind the global `Mutex`.
    // D3D11 immediate context and DXGI duplication objects are used exclusively while holding the lock.
    unsafe impl Send for DxgiSession {}
    unsafe impl Send for DxgiManager {}

    static DXGI_STATE: OnceLock<Mutex<DxgiManager>> = OnceLock::new();

    impl DxgiSession {
        /// Enumerates all DXGI adapters and outputs to locate the exact GPU adapter driving the
        /// primary desktop display (critical on hybrid iGPU + dGPU laptops where Adapter 0 may not
        /// own the desktop output), then initializes `IDXGIOutputDuplication`.
        fn create() -> anyhow::Result<Self> {
            unsafe {
                let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
                let feature_levels = [D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0];
                let mut errors: Vec<String> = Vec::new();
                let mut candidates: Vec<(IDXGIAdapter, windows::Win32::Graphics::Dxgi::IDXGIOutput, usize, usize, bool)> = Vec::new();

                let mut adapter_idx = 0u32;
                while let Ok(adapter1) = factory.EnumAdapters1(adapter_idx) {
                    adapter_idx += 1;
                    let adapter: IDXGIAdapter = match adapter1.cast() {
                        Ok(a) => a,
                        Err(_) => continue,
                    };
                    let mut out_idx = 0u32;
                    while let Ok(output) = adapter.EnumOutputs(out_idx) {
                        out_idx += 1;
                        if let Ok(desc) = output.GetDesc() {
                            if desc.AttachedToDesktop.as_bool() {
                                let rect = desc.DesktopCoordinates;
                                let w = (rect.right - rect.left).max(1) as usize;
                                let h = (rect.bottom - rect.top).max(1) as usize;
                                let is_primary = rect.left == 0 && rect.top == 0;
                                candidates.push((adapter.clone(), output, w, h, is_primary));
                            }
                        }
                    }
                }

                // Prefer the primary desktop output (0, 0) first.
                candidates.sort_by_key(|c| if c.4 { 0 } else { 1 });

                for (adapter, output, width, height, _is_primary) in candidates {
                    let mut device: Option<ID3D11Device> = None;
                    let mut context: Option<ID3D11DeviceContext> = None;
                    let create_res = D3D11CreateDevice(
                        &adapter,
                        D3D_DRIVER_TYPE_UNKNOWN,
                        windows::Win32::Foundation::HMODULE::default(),
                        D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                        Some(&feature_levels),
                        D3D11_SDK_VERSION,
                        Some(&mut device),
                        None,
                        Some(&mut context),
                    );
                    if let Err(err) = create_res {
                        errors.push(format!("D3D11CreateDevice: {err}"));
                        continue;
                    }
                    let (Some(device), Some(context)) = (device, context) else {
                        continue;
                    };
                    let output1: IDXGIOutput1 = match output.cast() {
                        Ok(o) => o,
                        Err(err) => {
                            errors.push(format!("cast IDXGIOutput1: {err}"));
                            continue;
                        }
                    };
                    match output1.DuplicateOutput(&device) {
                        Ok(duplication) => {
                            return Ok(Self {
                                device,
                                context,
                                duplication,
                                staging: None,
                                width,
                                height,
                                last_frame: vec![0u8; width * height * 4],
                                has_frame: false,
                            });
                        }
                        Err(err) => {
                            errors.push(format!("DuplicateOutput({width}x{height}): {err}"));
                        }
                    }
                }

                anyhow::bail!(
                    "No DXGI adapter succeeded for DuplicateOutput ({})",
                    if errors.is_empty() {
                        "no attached desktop outputs".to_string()
                    } else {
                        errors.join("; ")
                    }
                )
            }
        }

        fn ensure_staging(&mut self, w: u32, h: u32) -> anyhow::Result<ID3D11Texture2D> {
            if let Some(ref existing) = self.staging {
                let mut d = D3D11_TEXTURE2D_DESC::default();
                unsafe { existing.GetDesc(&mut d) };
                if d.Width == w && d.Height == h {
                    return Ok(existing.clone());
                }
            }
            let desc = D3D11_TEXTURE2D_DESC {
                Width: w,
                Height: h,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut tex: Option<ID3D11Texture2D> = None;
            unsafe {
                self.device.CreateTexture2D(&desc, None, Some(&mut tex))?;
            }
            let tex = tex.ok_or_else(|| anyhow::anyhow!("CreateTexture2D returned null staging texture"))?;
            self.staging = Some(tex.clone());
            Ok(tex)
        }

        /// Acquires the latest desktop frame into `self.last_frame`.
        /// Returns `(dirty_rects, reused_cached_frame)`.
        fn refresh_frame(&mut self, timeout_ms: u32) -> Result<(usize, bool), windows::core::Error> {
            unsafe {
                let mut frame_info = DXGI_OUTDUPL_FRAME_INFO::default();
                let mut resource = None;
                let res = self
                    .duplication
                    .AcquireNextFrame(timeout_ms, &mut frame_info, &mut resource);

                if let Err(err) = res {
                    if err.code() == DXGI_ERROR_WAIT_TIMEOUT && self.has_frame {
                        return Ok((0, true));
                    }
                    return Err(err);
                }

                // Always release the DXGI frame even on error paths (COM clone avoids borrowing `self`).
                struct FrameRelease(IDXGIOutputDuplication);
                impl Drop for FrameRelease {
                    fn drop(&mut self) {
                        unsafe {
                            let _ = self.0.ReleaseFrame();
                        }
                    }
                }
                let _release_guard = FrameRelease(self.duplication.clone());

                // Query hardware dirty rect count (best-effort telemetry).
                let mut dirty_count = 0usize;
                if frame_info.TotalMetadataBufferSize > 0 {
                    let max_rects =
                        (frame_info.TotalMetadataBufferSize as usize / size_of::<RECT>()).max(1);
                    let mut dirty_buf = vec![RECT::default(); max_rects.min(256)];
                    let mut required = 0u32;
                    let byte_cap = (dirty_buf.len() * size_of::<RECT>()) as u32;
                    if self
                        .duplication
                        .GetFrameDirtyRects(byte_cap, dirty_buf.as_mut_ptr(), &mut required)
                        .is_ok()
                    {
                        dirty_count = (required as usize) / size_of::<RECT>();
                    }
                }

                // If cursor-only update with no desktop image change and we already have a cached frame, reuse it.
                if self.has_frame
                    && frame_info.LastPresentTime == 0
                    && frame_info.AccumulatedFrames == 0
                    && dirty_count == 0
                {
                    return Ok((0, true));
                }

                let Some(desktop_res) = resource else {
                    if self.has_frame {
                        return Ok((0, true));
                    }
                    return Err(windows::core::Error::from_hresult(DXGI_ERROR_WAIT_TIMEOUT));
                };

                let src_tex: ID3D11Texture2D = desktop_res.cast()?;
                let mut src_desc = D3D11_TEXTURE2D_DESC::default();
                src_tex.GetDesc(&mut src_desc);
                let w = src_desc.Width as usize;
                let h = src_desc.Height as usize;
                if w == 0 || h == 0 {
                    return Err(windows::core::Error::from_hresult(DXGI_ERROR_ACCESS_LOST));
                }

                let staging = self
                    .ensure_staging(src_desc.Width, src_desc.Height)
                    .map_err(|_| windows::core::Error::from_hresult(DXGI_ERROR_ACCESS_LOST))?;

                self.context.CopyResource(&staging, &src_tex);

                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                self.context
                    .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;

                struct UnmapGuard<'a> {
                    ctx: &'a ID3D11DeviceContext,
                    tex: &'a ID3D11Texture2D,
                }
                impl Drop for UnmapGuard<'_> {
                    fn drop(&mut self) {
                        unsafe {
                            self.ctx.Unmap(self.tex, 0);
                        }
                    }
                }
                let _unmap_guard = UnmapGuard {
                    ctx: &self.context,
                    tex: &staging,
                };

                if self.width != w || self.height != h || self.last_frame.len() != w * h * 4 {
                    self.width = w;
                    self.height = h;
                    self.last_frame.resize(w * h * 4, 0);
                }

                let dst_stride = w * 4;
                let src_pitch = mapped.RowPitch as usize;
                let src_ptr = mapped.pData as *const u8;
                if src_ptr.is_null() || src_pitch < dst_stride {
                    return Err(windows::core::Error::from_hresult(DXGI_ERROR_ACCESS_LOST));
                }

                for y in 0..h {
                    let src_row = std::slice::from_raw_parts(src_ptr.add(y * src_pitch), dst_stride);
                    let dst_off = y * dst_stride;
                    self.last_frame[dst_off..dst_off + dst_stride].copy_from_slice(src_row);
                }
                self.has_frame = true;

                Ok((dirty_count, false))
            }
        }
    }

    fn with_dxgi_frame<F, R>(timeout_ms: u32, f: F) -> anyhow::Result<R>
    where
        F: FnOnce(&[u8], usize, usize, usize, bool) -> anyhow::Result<R>,
    {
        let mutex = DXGI_STATE.get_or_init(|| {
            Mutex::new(DxgiManager {
                session: None,
                cooldown_until: None,
                last_error: None,
            })
        });
        let mut guard = mutex.lock().unwrap_or_else(|e| e.into_inner());

        if guard.session.is_none() {
            if let Some(until) = guard.cooldown_until {
                if Instant::now() < until {
                    let msg = guard
                        .last_error
                        .as_deref()
                        .unwrap_or("DXGI temporarily in cooldown");
                    anyhow::bail!("{msg}");
                }
            }
        }

        for attempt in 0..2 {
            if guard.session.is_none() {
                match DxgiSession::create() {
                    Ok(sess) => {
                        guard.session = Some(sess);
                        guard.cooldown_until = None;
                        guard.last_error = None;
                    }
                    Err(err) => {
                        let msg = err.to_string();
                        tracing::warn!("DXGI Desktop Duplication unavailable; falling back to GDI for 30s: {msg}");
                        guard.cooldown_until = Some(Instant::now() + Duration::from_secs(30));
                        guard.last_error = Some(msg.clone());
                        anyhow::bail!("{msg}");
                    }
                }
            }
            let (had_frame, refresh_res) = {
                let session = guard
                    .session
                    .as_mut()
                    .ok_or_else(|| anyhow::anyhow!("DXGI session not initialized"))?;
                let had_frame = session.has_frame;
                // First acquisition right after DuplicateOutput creation needs slightly longer timeout
                // so DWM has time to present at least one desktop frame.
                let eff_timeout = if !had_frame {
                    timeout_ms.max(120)
                } else {
                    timeout_ms
                };
                (had_frame, session.refresh_frame(eff_timeout))
            };
            match refresh_res {
                Ok((dirty_rects, reused_cached_frame)) => {
                    let session = guard
                        .session
                        .as_ref()
                        .ok_or_else(|| anyhow::anyhow!("DXGI session not initialized"))?;
                    return f(
                        &session.last_frame,
                        session.width,
                        session.height,
                        dirty_rects,
                        reused_cached_frame,
                    );
                }
                Err(err) if attempt == 0 && err.code() == DXGI_ERROR_ACCESS_LOST => {
                    guard.session = None;
                    continue;
                }
                Err(err) => {
                    let msg = format!("DXGI AcquireNextFrame failed: {err}");
                    // If the very first frame never arrived (static screen right after init), do not
                    // destroy the healthy duplication session; let GDI serve this single frame while
                    // DXGI warms up.
                    if !had_frame && err.code() == DXGI_ERROR_WAIT_TIMEOUT {
                        return Err(anyhow::anyhow!("{msg}"));
                    }
                    guard.session = None;
                    guard.cooldown_until = Some(Instant::now() + Duration::from_secs(15));
                    guard.last_error = Some(msg.clone());
                    return Err(anyhow::anyhow!("{msg}"));
                }
            }
        }
        anyhow::bail!("DXGI frame acquisition failed after retry.")
    }

    pub fn capture_primary_screen_dxgi(
        src_rect: ComputerRect,
        dst_w: i32,
        dst_h: i32,
    ) -> anyhow::Result<DxgiCaptureOutput> {
        let dw = dst_w.clamp(1, 3840) as usize;
        let dh = dst_h.clamp(1, 2160) as usize;
        with_dxgi_frame(25, |frame, w, h, dirty_rects, reused_cached_frame| {
            // Only serve via DXGI when src_rect lies fully within the primary output bounds.
            if src_rect.left < 0
                || src_rect.top < 0
                || (src_rect.left + src_rect.width) as usize > w
                || (src_rect.top + src_rect.height) as usize > h
            {
                anyhow::bail!(
                    "Requested region ({},{},{}x{}) extends outside DXGI primary output ({w}x{h}).",
                    src_rect.left,
                    src_rect.top,
                    src_rect.width,
                    src_rect.height
                );
            }
            let bgra = crop_and_scale_bgra(frame, w, h, src_rect, dw, dh)?;
            Ok(DxgiCaptureOutput {
                bgra,
                width: dw as i32,
                height: dh as i32,
                dirty_rects,
                reused_cached_frame,
            })
        })
    }

    pub fn sample_primary_luma_thumb(thumb_w: usize, thumb_h: usize) -> anyhow::Result<Vec<u8>> {
        with_dxgi_frame(16, |frame, w, h, _dirty, _reused| {
            Ok(sample_luma_thumb_from_bgra(frame, w, h, thumb_w, thumb_h))
        })
    }
}

#[cfg(not(windows))]
mod win_dxgi {
    use super::DxgiCaptureOutput;
    use crate::computer_native::ComputerRect;

    pub fn capture_primary_screen_dxgi(
        _src_rect: ComputerRect,
        _dst_w: i32,
        _dst_h: i32,
    ) -> anyhow::Result<DxgiCaptureOutput> {
        anyhow::bail!("DXGI Desktop Duplication is only supported on Windows.")
    }

    pub fn sample_primary_luma_thumb(_thumb_w: usize, _thumb_h: usize) -> anyhow::Result<Vec<u8>> {
        anyhow::bail!("DXGI Desktop Duplication is only supported on Windows.")
    }
}

pub use win_dxgi::{capture_primary_screen_dxgi, sample_primary_luma_thumb};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crop_and_scale_bgra_forces_opaque_alpha_on_1to1_crop() {
        // 4x4 BGRA with alpha=0
        let mut src = vec![0u8; 4 * 4 * 4];
        for y in 0..4 {
            for x in 0..4 {
                let o = (y * 4 + x) * 4;
                src[o] = (x * 40) as u8;
                src[o + 1] = (y * 50) as u8;
                src[o + 2] = 200;
                src[o + 3] = 0;
            }
        }
        let out = crop_and_scale_bgra(
            &src,
            4,
            4,
            ComputerRect {
                left: 1,
                top: 1,
                width: 2,
                height: 2,
            },
            2,
            2,
        )
        .expect("1:1 crop succeeds");
        assert_eq!(out.len(), 2 * 2 * 4);
        assert_eq!(&out[0..4], &[40, 50, 200, 255]);
        assert_eq!(&out[4..8], &[80, 50, 200, 255]);
        assert_eq!(&out[8..12], &[40, 100, 200, 255]);
        assert_eq!(&out[12..16], &[80, 100, 200, 255]);
    }

    #[test]
    fn crop_and_scale_bgra_downscales_with_bilinear_blend_and_opaque_alpha() {
        let mut src = vec![0u8; 4 * 4 * 4];
        for px in src.chunks_exact_mut(4) {
            px[0] = 100;
            px[1] = 150;
            px[2] = 200;
            px[3] = 0;
        }
        let out = crop_and_scale_bgra(
            &src,
            4,
            4,
            ComputerRect {
                left: 0,
                top: 0,
                width: 4,
                height: 4,
            },
            2,
            2,
        )
        .expect("downscale succeeds");
        assert_eq!(out.len(), 2 * 2 * 4);
        for px in out.chunks_exact(4) {
            assert_eq!(px, &[100, 150, 200, 255]);
        }
    }

    #[test]
    fn sample_luma_thumb_computes_expected_brightness() {
        let mut src = vec![0u8; 4 * 4 * 4];
        for px in src.chunks_exact_mut(4) {
            px[0] = 255;
            px[1] = 255;
            px[2] = 255;
            px[3] = 255;
        }
        let luma = sample_luma_thumb_from_bgra(&src, 4, 4, 2, 2);
        assert_eq!(luma.len(), 4);
        assert!(luma.iter().all(|&v| v >= 254));
    }
}
