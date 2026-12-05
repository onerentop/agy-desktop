//! macOS window owner normalization, TCC permission checks, display metrics,
//! window enumeration/inspection, and focus activation.

/// Normalizes a macOS window owner name (falling back to `bundle_id` / its tail segment)
/// so process-blacklist and self-target checks match reliably even on non-English locales.
/// If `bundle_id` itself matches a non-bypassable hard-blocked macOS Bundle ID (e.g.
/// `com.apple.systempreferences` when the localized owner is `"系统设置"`), the Bundle ID
/// is prioritized unless the owner name itself is already hard-blocked.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn parse_macos_window_owner(owner_name: &str, bundle_id: Option<&str>) -> String {
    let clean_owner = owner_name.trim();
    let stripped_owner = if !clean_owner.is_empty() {
        clean_owner
            .strip_suffix(".app")
            .or_else(|| clean_owner.strip_suffix(".APP"))
            .unwrap_or(clean_owner)
            .trim()
    } else {
        ""
    };

    if let Some(bid) = bundle_id.map(str::trim).filter(|s| !s.is_empty()) {
        if crate::computer::is_hard_blocked_process(bid)
            && !crate::computer::is_hard_blocked_process(stripped_owner)
        {
            // Keep tail segment when owner is empty and the tail itself is hard-blocked
            // (e.g. "com.apple.SecurityAgent" -> "SecurityAgent"), otherwise preserve full Bundle ID
            // so localized OS names cannot bypass the hard blacklist.
            let tail = bid.rsplit('.').next().unwrap_or(bid).trim();
            if stripped_owner.is_empty()
                && !tail.is_empty()
                && crate::computer::is_hard_blocked_process(tail)
            {
                return tail.to_string();
            }
            return bid.to_string();
        }
    }

    if !stripped_owner.is_empty() {
        return stripped_owner.to_string();
    }
    if let Some(bid) = bundle_id.map(str::trim).filter(|s| !s.is_empty()) {
        let tail = bid.rsplit('.').next().unwrap_or(bid).trim();
        if !tail.is_empty() {
            return tail.to_string();
        }
        return bid.to_string();
    }
    String::new()
}

#[cfg(target_os = "macos")]
pub(super) mod native {
    use super::parse_macos_window_owner;
    use crate::computer_macos::ax_tree::native::ax_find_window_for_target;
    use crate::computer_macos::native::{
        cf_dict_get_i64, cf_dict_get_rect, cf_dict_get_string, cf_string, cf_string_to_rust,
        kCFBooleanTrue, proc_pidpath, AXIsProcessTrusted, AXUIElementCreateApplication,
        AXUIElementPerformAction, AXUIElementSetAttributeValue, CFArrayGetCount, CFArrayGetTypeID,
        CFArrayGetValueAtIndex, CFBundleCreate, CFBundleGetIdentifier, CFDictionaryGetTypeID,
        CFGetTypeID, CFIndex, CFRelease, CFTypeRef, CFURLCreateFromFileSystemRepresentation,
        CGDirectDisplayID, CGDisplayBounds, CGDisplayCopyDisplayMode, CGDisplayModeGetPixelWidth,
        CGDisplayModeRelease, CGEventCreate, CGEventGetLocation, CGGetActiveDisplayList,
        CGMainDisplayID, CGPreflightScreenCaptureAccess, CGRect, CGWindowListCopyWindowInfo,
        CfGuard, K_AX_ERROR_SUCCESS, K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
        K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY,
    };
    use crate::computer_macos::{MacOsCoordinateMapper, MacOsPermissionStatus};
    use crate::computer_native::{
        is_corner_abort_point, ComputerDisplayMetrics, ComputerWindowInfo,
    };
    use std::collections::HashMap;
    use std::ffi::c_void;

    /// Resolves a macOS app Bundle ID (e.g. `"com.apple.systempreferences"`) from a PID via
    /// `proc_pidpath` + `CFBundleCreate`/`CFBundleGetIdentifier` so localized window owner names
    /// cannot bypass the hard security blacklist.
    fn resolve_pid_bundle_id(pid: u32) -> Option<String> {
        if pid == 0 {
            return None;
        }
        let mut path_buf = [0u8; 4096];
        let path_len = unsafe {
            proc_pidpath(
                pid as i32,
                path_buf.as_mut_ptr() as *mut c_void,
                path_buf.len() as u32,
            )
        };
        if path_len <= 0 {
            return None;
        }
        let path_str = std::str::from_utf8(&path_buf[..(path_len as usize)]).ok()?;
        let app_marker = ".app/";
        let app_end = path_str.find(app_marker)?;
        let bundle_path = &path_str[..app_end + 4];
        unsafe {
            let url = CfGuard(CFURLCreateFromFileSystemRepresentation(
                std::ptr::null(),
                bundle_path.as_ptr(),
                bundle_path.len() as CFIndex,
                1,
            ));
            if url.0.is_null() {
                return None;
            }
            let bundle = CfGuard(CFBundleCreate(std::ptr::null(), url.0));
            if bundle.0.is_null() {
                return None;
            }
            let ident = CFBundleGetIdentifier(bundle.0);
            cf_string_to_rust(ident).filter(|s| !s.trim().is_empty())
        }
    }

    /// Queries real-time macOS Screen Recording & Accessibility TCC permissions.
    pub fn check_macos_permissions() -> MacOsPermissionStatus {
        let screen_recording = unsafe { CGPreflightScreenCaptureAccess() != 0 };
        let accessibility = unsafe { AXIsProcessTrusted() != 0 };
        MacOsPermissionStatus {
            screen_recording,
            accessibility,
        }
    }

    pub(in crate::computer_macos) fn ensure_accessibility_permission() -> anyhow::Result<()> {
        let perms = check_macos_permissions();
        if !perms.accessibility {
            anyhow::bail!(
                "MACOS_PERMISSION_REQUIRED: Accessibility permission is required for macOS Computer Use. Grant access to AGY Desktop in System Settings -> Privacy & Security -> Accessibility."
            );
        }
        Ok(())
    }

    pub(in crate::computer_macos) fn ensure_screen_recording_permission() -> anyhow::Result<()> {
        let perms = check_macos_permissions();
        if !perms.screen_recording {
            anyhow::bail!(
                "MACOS_PERMISSION_REQUIRED: Screen Recording permission is required for macOS screen capture. Grant access to AGY Desktop in System Settings -> Privacy & Security -> Screen & System Audio Recording."
            );
        }
        Ok(())
    }

    pub(in crate::computer_macos) fn display_scale(
        display: CGDirectDisplayID,
        bounds: CGRect,
    ) -> f64 {
        unsafe {
            let mode = CGDisplayCopyDisplayMode(display);
            if !mode.is_null() && bounds.size.width > 0.0 {
                let px_w = CGDisplayModeGetPixelWidth(mode) as f64;
                CGDisplayModeRelease(mode);
                (px_w / bounds.size.width).max(1.0)
            } else {
                if !mode.is_null() {
                    CGDisplayModeRelease(mode);
                }
                1.0
            }
        }
    }

    pub(in crate::computer_macos) fn primary_scale_and_mapper(
    ) -> (f64, MacOsCoordinateMapper, CGRect) {
        unsafe {
            let main_id = CGMainDisplayID();
            let main_bounds = CGDisplayBounds(main_id);
            let scale = display_scale(main_id, main_bounds);

            let mut displays = [0u32; 16];
            let mut count: u32 = 0;
            let mut min_x = main_bounds.origin.x;
            let mut min_y = main_bounds.origin.y;
            let mut max_x = main_bounds.origin.x + main_bounds.size.width;
            let mut max_y = main_bounds.origin.y + main_bounds.size.height;

            if CGGetActiveDisplayList(16, displays.as_mut_ptr(), &mut count) == 0 && count > 0 {
                for &did in &displays[..(count as usize).min(16)] {
                    let b = CGDisplayBounds(did);
                    min_x = min_x.min(b.origin.x);
                    min_y = min_y.min(b.origin.y);
                    max_x = max_x.max(b.origin.x + b.size.width);
                    max_y = max_y.max(b.origin.y + b.size.height);
                }
            }

            let mapper = MacOsCoordinateMapper::new(
                min_x,
                min_y,
                (max_x - min_x).max(main_bounds.size.width),
                (max_y - min_y).max(main_bounds.size.height),
                scale,
            );
            (scale, mapper, main_bounds)
        }
    }

    fn current_cursor_physical(mapper: &MacOsCoordinateMapper) -> Option<(i32, i32)> {
        unsafe {
            let ev = CGEventCreate(std::ptr::null());
            if ev.is_null() {
                return None;
            }
            let pt = CGEventGetLocation(ev);
            CFRelease(ev as CFTypeRef);
            Some(mapper.logical_to_physical(pt.x, pt.y))
        }
    }

    pub fn is_cursor_in_abort_corner() -> bool {
        let (_, mapper, _) = primary_scale_and_mapper();
        let Some((cx, cy)) = current_cursor_physical(&mapper) else {
            return false;
        };
        let virt = mapper.logical_rect_to_physical(
            mapper.origin_x,
            mapper.origin_y,
            mapper.logical_width,
            mapper.logical_height,
        );
        is_corner_abort_point(cx, cy, virt.left, virt.top)
    }

    struct MacWindowEntry {
        window_id: u32,
        info: ComputerWindowInfo,
    }

    fn enumerate_windows_with_ids() -> Vec<MacWindowEntry> {
        let (_, mapper, _) = primary_scale_and_mapper();
        let arr = unsafe {
            CGWindowListCopyWindowInfo(
                K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
                0,
            )
        };
        if arr.is_null() {
            return Vec::new();
        }
        let _guard = CfGuard(arr);
        if unsafe { CFGetTypeID(arr) != CFArrayGetTypeID() } {
            return Vec::new();
        }
        let count = unsafe { CFArrayGetCount(arr) };
        let mut out = Vec::new();
        let mut bundle_cache: HashMap<u32, Option<String>> = HashMap::new();
        for idx in 0..count {
            let dict = unsafe { CFArrayGetValueAtIndex(arr, idx) };
            if dict.is_null() || unsafe { CFGetTypeID(dict) != CFDictionaryGetTypeID() } {
                continue;
            }
            let layer = cf_dict_get_i64(dict, "kCGWindowLayer").unwrap_or(-1);
            if layer != 0 {
                continue;
            }
            let Some(window_id) = cf_dict_get_i64(dict, "kCGWindowNumber").map(|v| v as u32) else {
                continue;
            };
            let pid = cf_dict_get_i64(dict, "kCGWindowOwnerPID").unwrap_or(0) as u32;
            let owner = cf_dict_get_string(dict, "kCGWindowOwnerName").unwrap_or_default();
            let title = cf_dict_get_string(dict, "kCGWindowName").unwrap_or_default();
            let bundle_id = bundle_cache
                .entry(pid)
                .or_insert_with(|| resolve_pid_bundle_id(pid))
                .as_deref();
            let process_name = parse_macos_window_owner(&owner, bundle_id);
            if process_name.is_empty() {
                continue;
            }
            let Some(bounds) = cf_dict_get_rect(dict, "kCGWindowBounds") else {
                continue;
            };
            if bounds.size.width < 16.0 || bounds.size.height < 16.0 {
                continue;
            }
            let rect = mapper.logical_rect_to_physical(
                bounds.origin.x,
                bounds.origin.y,
                bounds.size.width,
                bounds.size.height,
            );
            out.push(MacWindowEntry {
                window_id,
                info: ComputerWindowInfo {
                    pid,
                    process_name,
                    title,
                    rect,
                },
            });
        }
        out
    }

    pub fn list_visible_windows() -> Vec<ComputerWindowInfo> {
        enumerate_windows_with_ids()
            .into_iter()
            .map(|e| e.info)
            .collect()
    }

    pub fn inspect_foreground_window() -> Option<ComputerWindowInfo> {
        enumerate_windows_with_ids()
            .into_iter()
            .next()
            .map(|e| e.info)
    }

    pub fn inspect_foreground_hwnd_raw() -> Option<(isize, ComputerWindowInfo)> {
        enumerate_windows_with_ids()
            .into_iter()
            .next()
            .map(|e| (e.window_id as isize, e.info))
    }

    pub fn inspect_hwnd_raw(hwnd_raw: isize) -> Option<ComputerWindowInfo> {
        if hwnd_raw <= 0 {
            return None;
        }
        let target_id = hwnd_raw as u32;
        enumerate_windows_with_ids()
            .into_iter()
            .find(|e| e.window_id == target_id)
            .map(|e| e.info)
    }

    pub fn is_valid_window_handle(hwnd_raw: isize) -> bool {
        inspect_hwnd_raw(hwnd_raw).is_some()
    }

    pub fn inspect_window_at_point(x: i32, y: i32) -> Option<ComputerWindowInfo> {
        enumerate_windows_with_ids()
            .into_iter()
            .find(|e| {
                let r = e.info.rect;
                x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height
            })
            .map(|e| e.info)
    }

    pub fn find_window_by_hint(
        title_hint: &str,
        process_hint: &str,
        self_pid: Option<u32>,
    ) -> Option<(isize, ComputerWindowInfo)> {
        let title_needle = title_hint.trim().to_ascii_lowercase();
        let proc_needle = process_hint.trim().to_ascii_lowercase();
        if title_needle.is_empty() && proc_needle.is_empty() {
            return None;
        }
        let mut best: Option<(i32, isize, ComputerWindowInfo)> = None;
        for entry in enumerate_windows_with_ids() {
            if let Some(spid) = self_pid {
                if entry.info.pid == spid {
                    continue;
                }
            }
            let t_lower = entry.info.title.to_ascii_lowercase();
            let p_lower = entry.info.process_name.to_ascii_lowercase();
            let mut score = 0i32;
            if !title_needle.is_empty() {
                if t_lower == title_needle {
                    score += 100;
                } else if t_lower.contains(&title_needle) {
                    score += 60;
                } else {
                    continue;
                }
            }
            if !proc_needle.is_empty() {
                if p_lower == proc_needle {
                    score += 80;
                } else if p_lower.contains(&proc_needle) {
                    score += 40;
                } else {
                    continue;
                }
            }
            if score > best.as_ref().map(|b| b.0).unwrap_or(-1) {
                best = Some((score, entry.window_id as isize, entry.info));
            }
        }
        best.map(|(_, id, info)| (id, info))
    }

    pub fn bring_hwnd_to_foreground(hwnd_raw: isize) -> bool {
        let Some(info) = inspect_hwnd_raw(hwnd_raw) else {
            return false;
        };
        if !check_macos_permissions().accessibility {
            return false;
        }
        let (_, mapper, _) = primary_scale_and_mapper();
        unsafe {
            let app = AXUIElementCreateApplication(info.pid as i32);
            if app.is_null() {
                return false;
            }
            let _app_guard = CfGuard(app);

            // Match the exact target window by title / bounds instead of blindly raising index 0
            let k_raise = CfGuard(cf_string("AXRaise"));
            if !k_raise.0.is_null() {
                if let Some(target_win) = ax_find_window_for_target(app, &info, &mapper) {
                    let _win_guard = CfGuard(target_win);
                    let _ = AXUIElementPerformAction(target_win, k_raise.0);
                }
            }

            // Activate owning application directly via AXFrontmost = kCFBooleanTrue
            let k_frontmost = CfGuard(cf_string("AXFrontmost"));
            if !k_frontmost.0.is_null()
                && AXUIElementSetAttributeValue(app, k_frontmost.0, kCFBooleanTrue)
                    == K_AX_ERROR_SUCCESS
            {
                return true;
            }

            // Fallback via osascript; never misreport failure as success
            let status = std::process::Command::new("/usr/bin/osascript")
                .args([
                    "-e",
                    &format!(
                        "tell application \"System Events\" to set frontmost of first process whose unix id is {} to true",
                        info.pid
                    ),
                ])
                .output();
            status.map(|o| o.status.success()).unwrap_or(false)
        }
    }

    pub fn get_display_metrics() -> ComputerDisplayMetrics {
        let (_, mapper, main_bounds) = primary_scale_and_mapper();
        let virt = mapper.logical_rect_to_physical(
            mapper.origin_x,
            mapper.origin_y,
            mapper.logical_width,
            mapper.logical_height,
        );
        let primary_rect = mapper.logical_rect_to_physical(
            main_bounds.origin.x,
            main_bounds.origin.y,
            main_bounds.size.width,
            main_bounds.size.height,
        );
        let (cursor_x, cursor_y) = current_cursor_physical(&mapper).unwrap_or((0, 0));
        let perms = check_macos_permissions();
        ComputerDisplayMetrics {
            virtual_screen: virt,
            primary_width: primary_rect.width,
            primary_height: primary_rect.height,
            cursor_x,
            cursor_y,
            foreground_window: inspect_foreground_window(),
            platform: "macos".to_string(),
            native_control_supported: perms.accessibility,
            permissions: Some(perms),
        }
    }
}
