//! Windows Graphics Capture (WGC: `Windows.Graphics.Capture`) ultra-fast screen capture.
//!
//! Why WGC as Tier 1 ahead of DXGI Desktop Duplication:
//! - Operates at the DWM compositor level, completely immune to hybrid GPU (iGPU + dGPU / Optimus)
//!   `DXGI_ERROR_UNSUPPORTED (0x887A0004)` and HDR desktop surface limitations.
//! - Uses `Direct3D11CaptureFramePool::CreateFreeThreaded` (no UI DispatcherQueue required),
//!   draining queued frames to always read the freshest GPU texture, and reusing the cached frame
//!   on completely static screens in <3ms.
//! - Automatically hides the yellow capture border on Windows 11 (`SetIsBorderRequired(false)`).

#[derive(Debug, Clone)]
pub struct WgcCaptureOutput {
    pub bgra: Vec<u8>,
    pub width: i32,
    pub height: i32,
    pub reused_cached_frame: bool,
}

#[cfg(windows)]
mod win_wgc {
    use super::WgcCaptureOutput;
    use crate::computer_dxgi::{crop_and_scale_bgra, sample_luma_thumb_from_bgra};
    use crate::computer_native::ComputerRect;
    use std::cell::Cell;
    use std::sync::{Mutex, Once, OnceLock};
    use std::thread;
    use std::time::{Duration, Instant};
    use windows::core::Interface;
    use windows::Graphics::Capture::{
        Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
    };
    use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
    use windows::Graphics::DirectX::DirectXPixelFormat;
    use windows::Win32::Foundation::{HWND, POINT};
    use windows::Win32::Graphics::Direct3D::{
        D3D_DRIVER_TYPE_HARDWARE, D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_11_1,
    };
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
        D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE,
        D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    };
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Dxgi::IDXGIDevice;
    use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTOPRIMARY};
    use windows::Win32::System::WinRT::Direct3D11::{
        CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
    };
    use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
    use windows::Win32::UI::WindowsAndMessaging::{IsIconic, IsWindow};

    thread_local! {
        static WINRT_THREAD_INIT: Cell<bool> = const { Cell::new(false) };
    }

    /// Initializes WinRT MTA on the *current* thread. `RoInitialize` is per-thread on Windows;
    /// using a process-global `Once` leaves other worker threads (including the idle reaper
    /// thread that drops WinRT WGC handles) uninitialized and causes STATUS_ACCESS_VIOLATION.
    fn ensure_winrt_mta() {
        WINRT_THREAD_INIT.with(|init| {
            if !init.get() {
                unsafe {
                    let _ = RoInitialize(RO_INIT_MULTITHREADED);
                }
                init.set(true);
            }
        });
    }

    struct WgcManager {
        session: Option<WgcMonitorSession>,
        last_used: Instant,
        cooldown_until: Option<Instant>,
        last_error: Option<String>,
    }

    const WGC_IDLE_TTL: Duration = Duration::from_secs(12);
    static WGC_REAPER_INIT: Once = Once::new();

    fn ensure_idle_reaper() {
        WGC_REAPER_INIT.call_once(|| {
            let _ = thread::Builder::new()
                .name("wgc-idle-reaper".to_string())
                .spawn(|| {
                    ensure_winrt_mta();
                    loop {
                        thread::sleep(Duration::from_secs(4));
                        let now = Instant::now();
                        if let Some(mutex) = WGC_STATE.get() {
                            let mut guard = mutex.lock().unwrap_or_else(|e| e.into_inner());
                            if guard.session.is_some()
                                && now.saturating_duration_since(guard.last_used) >= WGC_IDLE_TTL
                            {
                                // Dropping WgcMonitorSession closes GraphicsCaptureSession & FramePool,
                                // immediately returning DWM/GPU overhead to 0% during idle periods.
                                guard.session = None;
                            }
                        }
                        if let Some(cache) = WGC_WINDOW_CACHE.get() {
                            let mut entries = cache.lock().unwrap_or_else(|e| e.into_inner());
                            entries.retain(|entry| {
                                now.saturating_duration_since(entry.last_used) < WGC_IDLE_TTL
                            });
                        }
                    }
                });
        });
    }

    /// Immediately closes and frees all active WGC monitor and window capture sessions
    /// (called on Emergency Stop or corner abort so DWM/GPU overhead drops to 0% instantly).
    pub fn release_all_wgc_sessions() {
        ensure_winrt_mta();
        if let Some(mutex) = WGC_STATE.get() {
            let mut guard = mutex.lock().unwrap_or_else(|e| e.into_inner());
            guard.session = None;
        }
        if let Some(cache) = WGC_WINDOW_CACHE.get() {
            let mut entries = cache.lock().unwrap_or_else(|e| e.into_inner());
            entries.clear();
        }
    }

    struct WgcMonitorSession {
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        _winrt_device: IDirect3DDevice,
        _item: GraphicsCaptureItem,
        frame_pool: Direct3D11CaptureFramePool,
        session: GraphicsCaptureSession,
        staging: Option<ID3D11Texture2D>,
        width: usize,
        height: usize,
        last_frame: Vec<u8>,
        has_frame: bool,
    }

    impl Drop for WgcMonitorSession {
        fn drop(&mut self) {
            ensure_winrt_mta();
            let _ = self.session.Close();
            let _ = self.frame_pool.Close();
        }
    }

    // SAFETY: All accesses to `WgcMonitorSession` are strictly serialized behind `WGC_STATE` Mutex.
    unsafe impl Send for WgcMonitorSession {}
    unsafe impl Send for WgcManager {}

    static WGC_STATE: OnceLock<Mutex<WgcManager>> = OnceLock::new();

    impl WgcMonitorSession {
        fn create_primary_monitor() -> anyhow::Result<Self> {
            ensure_winrt_mta();
            unsafe {
                if !GraphicsCaptureSession::IsSupported()? {
                    anyhow::bail!("Windows Graphics Capture is not supported on this OS build.");
                }

                let hmonitor = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
                if hmonitor.is_invalid() {
                    anyhow::bail!("MonitorFromPoint(0, 0) returned invalid HMONITOR.");
                }

                let feature_levels = [D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0];
                let mut device: Option<ID3D11Device> = None;
                let mut context: Option<ID3D11DeviceContext> = None;
                D3D11CreateDevice(
                    None,
                    D3D_DRIVER_TYPE_HARDWARE,
                    windows::Win32::Foundation::HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    Some(&feature_levels),
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )?;

                let device =
                    device.ok_or_else(|| anyhow::anyhow!("D3D11CreateDevice returned null device"))?;
                let context = context
                    .ok_or_else(|| anyhow::anyhow!("D3D11CreateDevice returned null context"))?;

                let dxgi_device: IDXGIDevice = device.cast()?;
                let inspectable = CreateDirect3D11DeviceFromDXGIDevice(&dxgi_device)?;
                let winrt_device: IDirect3DDevice = inspectable.cast()?;

                let interop =
                    windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
                let item: GraphicsCaptureItem = interop.CreateForMonitor(hmonitor)?;
                let item_size = item.Size()?;
                let width = item_size.Width.max(1) as usize;
                let height = item_size.Height.max(1) as usize;

                let frame_pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
                    &winrt_device,
                    DirectXPixelFormat::B8G8R8A8UIntNormalized,
                    2,
                    item_size,
                )?;
                let session = frame_pool.CreateCaptureSession(&item)?;
                // Best-effort borderless capture on Windows 11 (20348+); ignore on older builds.
                let _ = session.SetIsBorderRequired(false);
                let _ = session.SetIsCursorCaptureEnabled(true);
                session.StartCapture()?;

                Ok(Self {
                    device,
                    context,
                    _winrt_device: winrt_device,
                    _item: item,
                    frame_pool,
                    session,
                    staging: None,
                    width,
                    height,
                    last_frame: vec![0u8; width * height * 4],
                    has_frame: false,
                })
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
            let tex = tex.ok_or_else(|| {
                anyhow::anyhow!("CreateTexture2D returned null WGC staging texture")
            })?;
            self.staging = Some(tex.clone());
            Ok(tex)
        }

        /// Drains all pending frames from the free-threaded pool and copies the freshest surface
        /// into `self.last_frame`. Returns `reused_cached_frame`.
        fn refresh_frame(&mut self, max_wait_ms: u64) -> anyhow::Result<bool> {
            let mut newest_frame = None;
            // Drain any already-queued frames so we always inspect the latest DWM composition.
            while let Ok(frame) = self.frame_pool.TryGetNextFrame() {
                if let Some(old) = newest_frame.replace(frame) {
                    let _ = old.Close();
                }
            }

            if newest_frame.is_none() {
                if self.has_frame && max_wait_ms == 0 {
                    return Ok(true);
                }
                let deadline = Instant::now() + Duration::from_millis(max_wait_ms);
                while Instant::now() < deadline {
                    if let Ok(frame) = self.frame_pool.TryGetNextFrame() {
                        newest_frame = Some(frame);
                        break;
                    }
                    thread::sleep(Duration::from_millis(4));
                }
                // Drain once more in case another frame arrived right behind it.
                while let Ok(frame) = self.frame_pool.TryGetNextFrame() {
                    if let Some(old) = newest_frame.replace(frame) {
                        let _ = old.Close();
                    }
                }
            }

            let Some(frame) = newest_frame else {
                if self.has_frame {
                    return Ok(true);
                }
                anyhow::bail!("WGC timed out waiting for initial monitor frame.");
            };

            struct CloseFrame(windows::Graphics::Capture::Direct3D11CaptureFrame);
            impl Drop for CloseFrame {
                fn drop(&mut self) {
                    let _ = self.0.Close();
                }
            }
            let frame_guard = CloseFrame(frame);

            unsafe {
                let surface = frame_guard.0.Surface()?;
                let access: IDirect3DDxgiInterfaceAccess = surface.cast()?;
                let src_tex: ID3D11Texture2D = access.GetInterface()?;

                let mut src_desc = D3D11_TEXTURE2D_DESC::default();
                src_tex.GetDesc(&mut src_desc);
                let w = src_desc.Width as usize;
                let h = src_desc.Height as usize;
                if w == 0 || h == 0 {
                    anyhow::bail!("WGC surface had zero dimensions.");
                }

                let staging = self.ensure_staging(src_desc.Width, src_desc.Height)?;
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
                    anyhow::bail!("WGC mapped staging texture returned invalid pitch.");
                }

                for y in 0..h {
                    let src_row = std::slice::from_raw_parts(src_ptr.add(y * src_pitch), dst_stride);
                    let dst_off = y * dst_stride;
                    self.last_frame[dst_off..dst_off + dst_stride].copy_from_slice(src_row);
                }
                self.has_frame = true;
            }

            Ok(false)
        }
    }

    fn with_wgc_frame<F, R>(warm_wait_ms: u64, f: F) -> anyhow::Result<R>
    where
        F: FnOnce(&[u8], usize, usize, bool) -> anyhow::Result<R>,
    {
        ensure_idle_reaper();
        let mutex = WGC_STATE.get_or_init(|| {
            Mutex::new(WgcManager {
                session: None,
                last_used: Instant::now(),
                cooldown_until: None,
                last_error: None,
            })
        });
        let mut guard = mutex.lock().unwrap_or_else(|e| e.into_inner());
        guard.last_used = Instant::now();

        if guard.session.is_none() {
            if let Some(until) = guard.cooldown_until {
                if Instant::now() < until {
                    let msg = guard
                        .last_error
                        .as_deref()
                        .unwrap_or("WGC temporarily in cooldown");
                    anyhow::bail!("{msg}");
                }
            }
            match WgcMonitorSession::create_primary_monitor() {
                Ok(sess) => {
                    guard.session = Some(sess);
                    guard.cooldown_until = None;
                    guard.last_error = None;
                }
                Err(err) => {
                    let msg = err.to_string();
                    tracing::warn!(
                        "Windows Graphics Capture (WGC) unavailable; falling back for 30s: {msg}"
                    );
                    guard.cooldown_until = Some(Instant::now() + Duration::from_secs(30));
                    guard.last_error = Some(msg.clone());
                    anyhow::bail!("{msg}");
                }
            }
        }

        let (had_frame, refresh_res) = {
            let session = guard.session.as_mut().expect("WGC session initialized");
            let had_frame = session.has_frame;
            // Initial capture needs enough time for DWM to deliver the very first frame;
            // subsequent captures use a tiny window or immediately reuse the fresh cached frame.
            let wait_ms = if !had_frame { 220 } else { warm_wait_ms };
            (had_frame, session.refresh_frame(wait_ms))
        };

        match refresh_res {
            Ok(reused_cached_frame) => {
                let session = guard.session.as_ref().expect("WGC session initialized");
                f(&session.last_frame, session.width, session.height, reused_cached_frame)
            }
            Err(err) => {
                let msg = err.to_string();
                if had_frame {
                    // Session broke mid-flight (e.g., display mode change); reset cleanly.
                    guard.session = None;
                    guard.cooldown_until = Some(Instant::now() + Duration::from_secs(15));
                    guard.last_error = Some(msg.clone());
                } else {
                    tracing::warn!("WGC initial frame acquisition failed: {msg}");
                    guard.session = None;
                    guard.cooldown_until = Some(Instant::now() + Duration::from_secs(30));
                    guard.last_error = Some(msg.clone());
                }
                Err(err)
            }
        }
    }

    pub fn capture_primary_screen_wgc(
        src_rect: ComputerRect,
        dst_w: i32,
        dst_h: i32,
    ) -> anyhow::Result<WgcCaptureOutput> {
        ensure_winrt_mta();
        let dw = dst_w.clamp(1, 3840) as usize;
        let dh = dst_h.clamp(1, 2160) as usize;
        with_wgc_frame(20, |frame, w, h, reused_cached_frame| {
            if src_rect.left < 0
                || src_rect.top < 0
                || (src_rect.left + src_rect.width) as usize > w
                || (src_rect.top + src_rect.height) as usize > h
            {
                anyhow::bail!(
                    "Requested region ({},{},{}x{}) extends outside WGC primary monitor ({w}x{h}).",
                    src_rect.left,
                    src_rect.top,
                    src_rect.width,
                    src_rect.height
                );
            }
            let bgra = crop_and_scale_bgra(frame, w, h, src_rect, dw, dh)?;
            Ok(WgcCaptureOutput {
                bgra,
                width: dw as i32,
                height: dh as i32,
                reused_cached_frame,
            })
        })
    }

    pub fn sample_primary_luma_thumb_wgc(thumb_w: usize, thumb_h: usize) -> anyhow::Result<Vec<u8>> {
        ensure_winrt_mta();
        with_wgc_frame(12, |frame, w, h, _reused| {
            Ok(sample_luma_thumb_from_bgra(frame, w, h, thumb_w, thumb_h))
        })
    }

    struct WgcWindowCacheEntry {
        hwnd_raw: isize,
        session: WgcMonitorSession,
        last_used: Instant,
    }

    static WGC_WINDOW_CACHE: OnceLock<Mutex<Vec<WgcWindowCacheEntry>>> = OnceLock::new();
    const MAX_CACHED_WINDOW_SESSIONS: usize = 2;

    impl WgcMonitorSession {
        fn create_for_window(hwnd_raw: isize) -> anyhow::Result<Self> {
            ensure_winrt_mta();
            unsafe {
                if !GraphicsCaptureSession::IsSupported()? {
                    anyhow::bail!("Windows Graphics Capture is not supported on this OS build.");
                }
                let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
                if !IsWindow(Some(hwnd)).as_bool() {
                    anyhow::bail!("Target HWND is no longer a valid window.");
                }
                if IsIconic(hwnd).as_bool() {
                    anyhow::bail!("Target window is minimized (iconic); WGC cannot capture minimized windows.");
                }

                let feature_levels = [D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0];
                let mut device: Option<ID3D11Device> = None;
                let mut context: Option<ID3D11DeviceContext> = None;
                D3D11CreateDevice(
                    None,
                    D3D_DRIVER_TYPE_HARDWARE,
                    windows::Win32::Foundation::HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    Some(&feature_levels),
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )?;

                let device =
                    device.ok_or_else(|| anyhow::anyhow!("D3D11CreateDevice returned null device"))?;
                let context = context
                    .ok_or_else(|| anyhow::anyhow!("D3D11CreateDevice returned null context"))?;

                let dxgi_device: IDXGIDevice = device.cast()?;
                let inspectable = CreateDirect3D11DeviceFromDXGIDevice(&dxgi_device)?;
                let winrt_device: IDirect3DDevice = inspectable.cast()?;

                let interop =
                    windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
                let item: GraphicsCaptureItem = interop.CreateForWindow(hwnd)?;
                let item_size = item.Size()?;
                let width = item_size.Width.max(1) as usize;
                let height = item_size.Height.max(1) as usize;

                let frame_pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
                    &winrt_device,
                    DirectXPixelFormat::B8G8R8A8UIntNormalized,
                    2,
                    item_size,
                )?;
                let session = frame_pool.CreateCaptureSession(&item)?;
                let _ = session.SetIsBorderRequired(false);
                // Omit unrelated foreground mouse cursor when capturing an occluded background window.
                let _ = session.SetIsCursorCaptureEnabled(false);
                session.StartCapture()?;

                Ok(Self {
                    device,
                    context,
                    _winrt_device: winrt_device,
                    _item: item,
                    frame_pool,
                    session,
                    staging: None,
                    width,
                    height,
                    last_frame: vec![0u8; width * height * 4],
                    has_frame: false,
                })
            }
        }
    }

    /// Captures a specific application window (`HWND`) — even when occluded in the background —
    /// via Windows Graphics Capture (`IGraphicsCaptureItemInterop::CreateForWindow`), scaling
    /// proportionally so the longest edge does not exceed `max_edge`.
    pub fn capture_window_hwnd_wgc(
        hwnd_raw: isize,
        max_edge: i32,
    ) -> anyhow::Result<WgcCaptureOutput> {
        ensure_winrt_mta();
        if hwnd_raw == 0 {
            anyhow::bail!("Invalid null HWND.");
        }
        unsafe {
            let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
            if !IsWindow(Some(hwnd)).as_bool() {
                anyhow::bail!("Target HWND is no longer valid.");
            }
            if IsIconic(hwnd).as_bool() {
                anyhow::bail!("Target window is minimized.");
            }
        }

        ensure_idle_reaper();
        let cache = WGC_WINDOW_CACHE.get_or_init(|| Mutex::new(Vec::new()));
        let mut entries = cache.lock().unwrap_or_else(|e| e.into_inner());

        // Evict closed or minimized cached windows to keep GPU handles minimal.
        entries.retain(|entry| unsafe {
            let h = HWND(entry.hwnd_raw as *mut std::ffi::c_void);
            IsWindow(Some(h)).as_bool() && !IsIconic(h).as_bool()
        });

        let pos = if let Some(idx) = entries.iter().position(|e| e.hwnd_raw == hwnd_raw) {
            idx
        } else {
            while entries.len() >= MAX_CACHED_WINDOW_SESSIONS {
                if let Some((oldest_idx, _)) = entries
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, e)| e.last_used)
                {
                    entries.remove(oldest_idx);
                } else {
                    break;
                }
            }
            let session = WgcMonitorSession::create_for_window(hwnd_raw)?;
            entries.push(WgcWindowCacheEntry {
                hwnd_raw,
                session,
                last_used: Instant::now(),
            });
            entries.len() - 1
        };

        let entry = &mut entries[pos];
        entry.last_used = Instant::now();
        let wait_ms = if entry.session.has_frame { 20 } else { 320 };
        let reused_cached_frame = match entry.session.refresh_frame(wait_ms) {
            Ok(reused) => reused,
            Err(err) => {
                entries.remove(pos);
                return Err(err);
            }
        };

        let src_w = entry.session.width;
        let src_h = entry.session.height;
        let max_edge_usize = max_edge.clamp(320, 3840) as usize;
        let longest = src_w.max(src_h).max(1);
        let (dst_w, dst_h) = if longest <= max_edge_usize {
            (src_w, src_h)
        } else {
            let scale = max_edge_usize as f64 / longest as f64;
            (
                ((src_w as f64 * scale).round() as usize).max(1),
                ((src_h as f64 * scale).round() as usize).max(1),
            )
        };

        let bgra = crop_and_scale_bgra(
            &entry.session.last_frame,
            src_w,
            src_h,
            ComputerRect {
                left: 0,
                top: 0,
                width: src_w as i32,
                height: src_h as i32,
            },
            dst_w,
            dst_h,
        )?;

        Ok(WgcCaptureOutput {
            bgra,
            width: dst_w as i32,
            height: dst_h as i32,
            reused_cached_frame,
        })
    }
}

#[cfg(not(windows))]
mod win_wgc {
    use super::WgcCaptureOutput;
    use crate::computer_native::ComputerRect;

    pub fn capture_primary_screen_wgc(
        _src_rect: ComputerRect,
        _dst_w: i32,
        _dst_h: i32,
    ) -> anyhow::Result<WgcCaptureOutput> {
        anyhow::bail!("Windows Graphics Capture (WGC) is only supported on Windows.")
    }

    pub fn sample_primary_luma_thumb_wgc(_thumb_w: usize, _thumb_h: usize) -> anyhow::Result<Vec<u8>> {
        anyhow::bail!("Windows Graphics Capture (WGC) is only supported on Windows.")
    }

    pub fn capture_window_hwnd_wgc(
        _hwnd_raw: isize,
        _max_edge: i32,
    ) -> anyhow::Result<WgcCaptureOutput> {
        anyhow::bail!("Windows Graphics Capture (WGC) is only supported on Windows.")
    }

    pub fn release_all_wgc_sessions() {}
}

pub use win_wgc::{
    capture_primary_screen_wgc, capture_window_hwnd_wgc, release_all_wgc_sessions,
    sample_primary_luma_thumb_wgc,
};
