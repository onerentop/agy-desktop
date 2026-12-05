//! Native OS desktop inspection and input injection for Computer Use.
//!
//! On Windows, uses Win32 APIs via `windows-sys` (`SendInput`, `WindowFromPoint`,
//! `GetForegroundWindow`, `QueryFullProcessImageNameW`, `EnumWindows`, `SetForegroundWindow`)
//! with Per-Monitor V2 DPI awareness, RAII key/button release guards, and corner-abort checks.

#[cfg(not(any(windows, target_os = "macos")))]
mod stub;
mod types;
mod vision;
#[cfg(windows)]
mod win32_capture;
#[cfg(windows)]
mod win32_input;
#[cfg(windows)]
mod win32_window;

#[allow(unused_imports)]
pub use types::{
    is_blocked_system_combo_for_platform, is_corner_abort_point, parse_key_combo,
    parse_modifier_vk, parse_modifiers_list, screen_px_to_win32_abs, ComputerDisplayMetrics,
    ComputerRect, ComputerWindowInfo, MouseButton, NativeFastCapture, ParsedKeyCombo,
    ScreenSettleResult, VK_BACK_CODE, VK_CONTROL_CODE, VK_DELETE_CODE, VK_DOWN_CODE, VK_END_CODE,
    VK_ESCAPE_CODE, VK_F1_CODE, VK_HOME_CODE, VK_INSERT_CODE, VK_LEFT_CODE, VK_LWIN_CODE,
    VK_MENU_CODE, VK_NEXT_CODE, VK_OEM_1_CODE, VK_OEM_2_CODE, VK_OEM_3_CODE, VK_OEM_4_CODE,
    VK_OEM_5_CODE, VK_OEM_6_CODE, VK_OEM_7_CODE, VK_OEM_COMMA_CODE, VK_OEM_MINUS_CODE,
    VK_OEM_PERIOD_CODE, VK_OEM_PLUS_CODE, VK_PRIOR_CODE, VK_RETURN_CODE, VK_RIGHT_CODE,
    VK_SHIFT_CODE, VK_SPACE_CODE, VK_TAB_CODE, VK_UP_CODE,
};
#[allow(unused_imports)]
pub use vision::{compute_luma_frame_diff, is_blank_viewport_luma, is_loading_window_title};

#[cfg(windows)]
pub use win32_capture::{
    capture_screen_bgra_to_file, capture_window_bgra_to_file, wait_for_screen_settle,
};
#[cfg(windows)]
pub use win32_input::{
    send_key_combo, send_mouse_click, send_mouse_drag, send_mouse_move, send_mouse_scroll,
    send_unicode_text,
};
#[cfg(windows)]
pub use win32_window::{
    bring_hwnd_to_foreground, find_window_by_hint, get_display_metrics,
    inspect_foreground_hwnd_raw, inspect_foreground_window, inspect_hwnd_raw,
    inspect_window_at_point, is_cursor_in_abort_corner, list_visible_windows,
};

#[cfg(target_os = "macos")]
pub use crate::computer_macos::native::{
    bring_hwnd_to_foreground, capture_screen_bgra_to_file, capture_window_bgra_to_file,
    find_window_by_hint, get_display_metrics, inspect_foreground_hwnd_raw,
    inspect_foreground_window, inspect_hwnd_raw, inspect_window_at_point,
    is_cursor_in_abort_corner, list_visible_windows, send_key_combo, send_mouse_click,
    send_mouse_drag, send_mouse_move, send_mouse_scroll, send_unicode_text, wait_for_screen_settle,
};

#[cfg(not(any(windows, target_os = "macos")))]
pub use stub::{
    capture_screen_bgra_to_file, get_display_metrics, inspect_foreground_window,
    inspect_window_at_point, is_cursor_in_abort_corner, list_visible_windows, send_key_combo,
    send_mouse_click, send_mouse_drag, send_mouse_move, send_mouse_scroll, send_unicode_text,
    wait_for_screen_settle,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screen_coordinate_mapping_handles_primary_and_negative_multimonitor() {
        // Single 1920x1080 screen
        assert_eq!(screen_px_to_win32_abs(0, 0, 1920), 0);
        assert_eq!(screen_px_to_win32_abs(1919, 0, 1920), 65535);
        assert_eq!(screen_px_to_win32_abs(960, 0, 1920), 32785);

        // Multi-monitor with left screen at [-1920, 0) and primary at [0, 1920)
        assert_eq!(screen_px_to_win32_abs(-1920, -1920, 3840), 0);
        assert_eq!(screen_px_to_win32_abs(0, -1920, 3840), 32776);
        assert_eq!(screen_px_to_win32_abs(1919, -1920, 3840), 65535);

        // Out-of-bounds clamped safely
        assert_eq!(screen_px_to_win32_abs(-5000, 0, 1920), 0);
        assert_eq!(screen_px_to_win32_abs(99999, 0, 1920), 65535);
        assert_eq!(screen_px_to_win32_abs(10, 0, 0), 0);
    }

    #[test]
    fn corner_abort_detects_primary_and_virtual_origins() {
        assert!(is_corner_abort_point(0, 0, 0, 0));
        assert!(is_corner_abort_point(2, 1, 0, 0));
        assert!(!is_corner_abort_point(10, 10, 0, 0));
        // Secondary monitor to the left at x=-1920
        assert!(is_corner_abort_point(-1920, 0, -1920, 0));
        assert!(is_corner_abort_point(1, 1, -1920, 0));
        assert!(!is_corner_abort_point(-100, 50, -1920, 0));
    }

    #[test]
    fn parse_key_combo_supports_standard_shortcuts_and_blocks_dangerous_system_combos() {
        let enter = parse_key_combo("Enter").expect("Enter");
        assert_eq!(enter.modifiers, Vec::<u16>::new());
        assert_eq!(enter.key, VK_RETURN_CODE);
        assert_eq!(enter.canonical, "Enter");

        let copy = parse_key_combo("ctrl+shift+s").expect("Ctrl+Shift+S");
        assert_eq!(copy.modifiers, vec![VK_CONTROL_CODE, VK_SHIFT_CODE]);
        assert_eq!(copy.key, 'S' as u16);
        assert_eq!(copy.canonical, "Ctrl+Shift+S");

        let f5 = parse_key_combo("Alt+F5").expect("Alt+F5");
        assert_eq!(f5.modifiers, vec![VK_MENU_CODE]);
        assert_eq!(f5.key, VK_F1_CODE + 4);

        // Platform-aware dangerous shortcut checks (Windows vs macOS)
        assert!(is_blocked_system_combo_for_platform(
            VK_DELETE_CODE,
            &[VK_CONTROL_CODE, VK_MENU_CODE],
            false
        )
        .is_some());
        assert!(is_blocked_system_combo_for_platform(
            VK_ESCAPE_CODE,
            &[VK_CONTROL_CODE, VK_SHIFT_CODE],
            false
        )
        .is_some());
        assert!(
            is_blocked_system_combo_for_platform('L' as u16, &[VK_LWIN_CODE], false).is_some()
        );

        // macOS allows Cmd+L (browser address bar) but blocks Ctrl+Cmd+Q, Cmd+Option+Escape, Shift+Cmd+Q
        assert!(
            is_blocked_system_combo_for_platform('L' as u16, &[VK_LWIN_CODE], true).is_none()
        );
        assert!(is_blocked_system_combo_for_platform(
            'Q' as u16,
            &[VK_CONTROL_CODE, VK_LWIN_CODE],
            true
        )
        .is_some());
        assert!(is_blocked_system_combo_for_platform(
            VK_ESCAPE_CODE,
            &[VK_LWIN_CODE, VK_MENU_CODE],
            true
        )
        .is_some());
        assert!(is_blocked_system_combo_for_platform(
            'Q' as u16,
            &[VK_SHIFT_CODE, VK_LWIN_CODE],
            true
        )
        .is_some());

        // Host platform parse_key_combo validation
        if cfg!(target_os = "macos") {
            assert!(parse_key_combo("Cmd+L").is_ok());
            assert!(parse_key_combo("Ctrl+Cmd+Q").is_err());
            assert!(parse_key_combo("Cmd+Option+Escape").is_err());
            assert!(parse_key_combo("Shift+Cmd+Q").is_err());
        } else {
            assert!(parse_key_combo("Ctrl+Alt+Delete").is_err());
            assert!(parse_key_combo("Ctrl+Shift+Escape").is_err());
            assert!(parse_key_combo("Win+L").is_err());
        }
        assert!(parse_key_combo("").is_err());
        assert!(parse_key_combo("InvalidKeyName").is_err());
    }

    #[test]
    fn luma_frame_diff_and_loading_title_detection_work() {
        assert_eq!(compute_luma_frame_diff(&[10, 20, 30], &[10, 20, 30]), 0.0);
        assert_eq!(compute_luma_frame_diff(&[10, 20, 30], &[20, 30, 40]), 10.0);
        assert_eq!(compute_luma_frame_diff(&[], &[]), 255.0);

        assert!(is_loading_window_title(""));
        assert!(is_loading_window_title("Untitled - Google Chrome"));
        assert!(is_loading_window_title("Loading..."));
        assert!(is_loading_window_title("New Tab - Google Chrome"));
        assert!(is_loading_window_title("about:blank"));
        // Chrome bare-URL transition titles before HTML <title> arrives
        assert!(is_loading_window_title(
            "github.com/trending?since=daily - Google Chrome"
        ));
        assert!(is_loading_window_title(
            "https://www.nodeseek.com/ - Google Chrome"
        ));
        assert!(!is_loading_window_title(
            "Trending repositories on GitHub today - Google Chrome"
        ));
        assert!(!is_loading_window_title("NodeSeek - Google Chrome"));

        // Blank viewport luma detection (96x54):
        // 1) Pure white screen with dark top browser bar + taskbar still counts as blank content
        let mut blank_with_chrome = vec![252u8; 96 * 54];
        for y in 0..9 {
            for x in 0..96 {
                blank_with_chrome[y * 96 + x] = 40; // dark browser tab bar
            }
        }
        for y in 50..54 {
            for x in 0..96 {
                blank_with_chrome[y * 96 + x] = 30; // taskbar
            }
        }
        assert!(is_blank_viewport_luma(&blank_with_chrome, 96, 54));

        // 2) Rendered page with text/cards in the content viewport is NOT blank
        let mut rendered = blank_with_chrome.clone();
        for y in 14..45 {
            for x in 10..86 {
                if (y % 3 == 0) && (x % 2 == 0) {
                    rendered[y * 96 + x] = 45;
                }
            }
        }
        assert!(!is_blank_viewport_luma(&rendered, 96, 54));
    }

    #[cfg(windows)]
    #[test]
    fn native_gdi_screen_capture_writes_opaque_bgra_fast() {
        let metrics = get_display_metrics();
        let src = ComputerRect {
            left: 0,
            top: 0,
            width: metrics.primary_width.max(1280),
            height: metrics.primary_height.max(720),
        };
        let cap = match capture_screen_bgra_to_file(src, 1440, 900) {
            Ok(c) => c,
            Err(err) => {
                let msg = err.to_string();
                // Non-interactive CI/sandboxed desktop sessions return OS error 5 (Access Denied)
                // or 6 (Invalid Handle) for screen DC BitBlt; verify fail-clean error without panic.
                if msg.contains("os error 5") || msg.contains("os error 6") {
                    eprintln!(
                        "[SKIP] non-interactive desktop session cannot BitBlt screen DC: {msg}"
                    );
                    return;
                }
                panic!("native GDI capture failed unexpectedly: {msg}");
            }
        };
        let bytes = std::fs::read(&cap.bgra_path).expect("read bgra frame");
        let _ = std::fs::remove_file(&cap.bgra_path);

        assert_eq!(cap.width, 1440);
        assert_eq!(cap.height, 900);
        assert_eq!(bytes.len(), 1440 * 900 * 4);
        assert_eq!(bytes[3], 255);
        assert_eq!(bytes[bytes.len() - 1], 255);
        eprintln!(
            "[BENCH] native GDI {}x{} -> 1440x900 elapsed_ms={}ms",
            src.width, src.height, cap.elapsed_ms
        );

        let crop = ComputerRect {
            left: 0,
            top: 0,
            width: 320,
            height: 180,
        };
        let crop_cap =
            capture_screen_bgra_to_file(crop, 320, 180).expect("native GDI 1:1 crop");
        let crop_bytes = std::fs::read(&crop_cap.bgra_path).expect("read crop bgra");
        let _ = std::fs::remove_file(&crop_cap.bgra_path);
        assert_eq!(crop_bytes.len(), 320 * 180 * 4);
        eprintln!(
            "[BENCH] native GDI 1:1 crop 320x180 elapsed_ms={}ms",
            crop_cap.elapsed_ms
        );
        crate::computer_wgc::release_all_wgc_sessions();
    }
}
