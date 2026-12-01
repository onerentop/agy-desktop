//! Native OS desktop inspection and input injection for Computer Use.
//!
//! On Windows, uses Win32 APIs via `windows-sys` (`SendInput`, `WindowFromPoint`,
//! `GetForegroundWindow`, `QueryFullProcessImageNameW`, `EnumWindows`, `SetForegroundWindow`)
//! with Per-Monitor V2 DPI awareness, RAII key/button release guards, and corner-abort checks.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerRect {
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerWindowInfo {
    pub pid: u32,
    pub process_name: String,
    pub title: String,
    pub rect: ComputerRect,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerDisplayMetrics {
    pub virtual_screen: ComputerRect,
    pub primary_width: i32,
    pub primary_height: i32,
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub foreground_window: Option<ComputerWindowInfo>,
    pub platform: String,
    pub native_control_supported: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MouseButton {
    Left,
    Right,
    Middle,
}

impl MouseButton {
    pub fn parse(raw: Option<&str>) -> anyhow::Result<Self> {
        match raw.unwrap_or("left").trim().to_ascii_lowercase().as_str() {
            "" | "left" => Ok(Self::Left),
            "right" => Ok(Self::Right),
            "middle" => Ok(Self::Middle),
            other => anyhow::bail!("Unsupported mouse button '{other}' (expected left|right|middle)."),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedKeyCombo {
    pub modifiers: Vec<u16>,
    pub key: u16,
    pub canonical: String,
}

/// Maps a physical virtual-screen pixel coordinate into Win32 `SendInput` normalized space `[0, 65535]`.
pub fn screen_px_to_win32_abs(px: i32, origin: i32, span: i32) -> i32 {
    if span <= 1 {
        return 0;
    }
    let clamped = (px - origin).clamp(0, span - 1) as i64;
    let max_coord = (span - 1) as i64;
    ((clamped * 65535 + max_coord / 2) / max_coord).clamp(0, 65535) as i32
}

/// Corner-abort failsafe: moving the physical cursor into the top-left 3x3px corner of
/// either the primary monitor `(0, 0)` or the virtual desktop origin immediately aborts control.
pub fn is_corner_abort_point(
    cursor_x: i32,
    cursor_y: i32,
    virtual_left: i32,
    virtual_top: i32,
) -> bool {
    let near_primary_origin = (0..=2).contains(&cursor_x) && (0..=2).contains(&cursor_y);
    let near_virtual_origin = cursor_x >= virtual_left
        && cursor_x <= virtual_left.saturating_add(2)
        && cursor_y >= virtual_top
        && cursor_y <= virtual_top.saturating_add(2);
    near_primary_origin || near_virtual_origin
}

// Standard Win32 Virtual-Key codes (cross-platform numeric constants so parsing & tests run everywhere).
pub const VK_BACK_CODE: u16 = 0x08;
pub const VK_TAB_CODE: u16 = 0x09;
pub const VK_RETURN_CODE: u16 = 0x0D;
pub const VK_SHIFT_CODE: u16 = 0x10;
pub const VK_CONTROL_CODE: u16 = 0x11;
pub const VK_MENU_CODE: u16 = 0x12; // Alt
pub const VK_ESCAPE_CODE: u16 = 0x1B;
pub const VK_SPACE_CODE: u16 = 0x20;
pub const VK_PRIOR_CODE: u16 = 0x21; // PageUp
pub const VK_NEXT_CODE: u16 = 0x22; // PageDown
pub const VK_END_CODE: u16 = 0x23;
pub const VK_HOME_CODE: u16 = 0x24;
pub const VK_LEFT_CODE: u16 = 0x25;
pub const VK_UP_CODE: u16 = 0x26;
pub const VK_RIGHT_CODE: u16 = 0x27;
pub const VK_DOWN_CODE: u16 = 0x28;
pub const VK_INSERT_CODE: u16 = 0x2D;
pub const VK_DELETE_CODE: u16 = 0x2E;
pub const VK_LWIN_CODE: u16 = 0x5B;
pub const VK_F1_CODE: u16 = 0x70;
pub const VK_OEM_1_CODE: u16 = 0xBA; // ;:
pub const VK_OEM_PLUS_CODE: u16 = 0xBB; // =+
pub const VK_OEM_COMMA_CODE: u16 = 0xBC; // ,<
pub const VK_OEM_MINUS_CODE: u16 = 0xBD; // -_
pub const VK_OEM_PERIOD_CODE: u16 = 0xBE; // .>
pub const VK_OEM_2_CODE: u16 = 0xBF; // /?
pub const VK_OEM_3_CODE: u16 = 0xC0; // `~
pub const VK_OEM_4_CODE: u16 = 0xDB; // [{
pub const VK_OEM_5_CODE: u16 = 0xDC; // \|
pub const VK_OEM_6_CODE: u16 = 0xDD; // ]}
pub const VK_OEM_7_CODE: u16 = 0xDE; // '"

pub fn parse_modifier_vk(token: &str) -> Option<(u16, &'static str)> {
    match token.trim().to_ascii_lowercase().as_str() {
        "ctrl" | "control" => Some((VK_CONTROL_CODE, "Ctrl")),
        "shift" => Some((VK_SHIFT_CODE, "Shift")),
        "alt" | "option" => Some((VK_MENU_CODE, "Alt")),
        "win" | "meta" | "super" | "cmd" | "command" => Some((VK_LWIN_CODE, "Win")),
        _ => None,
    }
}

fn parse_main_key_vk(token: &str) -> Option<(u16, String)> {
    let raw = token.trim();
    if raw.is_empty() {
        return None;
    }
    let lower = raw.to_ascii_lowercase();
    let named: Option<(u16, &str)> = match lower.as_str() {
        "enter" | "return" => Some((VK_RETURN_CODE, "Enter")),
        "tab" => Some((VK_TAB_CODE, "Tab")),
        "esc" | "escape" => Some((VK_ESCAPE_CODE, "Escape")),
        "backspace" | "bksp" => Some((VK_BACK_CODE, "Backspace")),
        "delete" | "del" => Some((VK_DELETE_CODE, "Delete")),
        "insert" | "ins" => Some((VK_INSERT_CODE, "Insert")),
        "space" | "spacebar" => Some((VK_SPACE_CODE, "Space")),
        "up" | "arrowup" => Some((VK_UP_CODE, "Up")),
        "down" | "arrowdown" => Some((VK_DOWN_CODE, "Down")),
        "left" | "arrowleft" => Some((VK_LEFT_CODE, "Left")),
        "right" | "arrowright" => Some((VK_RIGHT_CODE, "Right")),
        "home" => Some((VK_HOME_CODE, "Home")),
        "end" => Some((VK_END_CODE, "End")),
        "pageup" | "pgup" => Some((VK_PRIOR_CODE, "PageUp")),
        "pagedown" | "pgdn" => Some((VK_NEXT_CODE, "PageDown")),
        "plus" | "=" => Some((VK_OEM_PLUS_CODE, "=")),
        "-" | "minus" => Some((VK_OEM_MINUS_CODE, "-")),
        "," | "comma" => Some((VK_OEM_COMMA_CODE, ",")),
        "." | "period" => Some((VK_OEM_PERIOD_CODE, ".")),
        "/" | "slash" => Some((VK_OEM_2_CODE, "/")),
        "\\" | "backslash" => Some((VK_OEM_5_CODE, "\\")),
        ";" | "semicolon" => Some((VK_OEM_1_CODE, ";")),
        "'" | "quote" => Some((VK_OEM_7_CODE, "'")),
        "`" | "backquote" => Some((VK_OEM_3_CODE, "`")),
        "[" | "bracketleft" => Some((VK_OEM_4_CODE, "[")),
        "]" | "bracketright" => Some((VK_OEM_6_CODE, "]")),
        _ => None,
    };
    if let Some((vk, label)) = named {
        return Some((vk, label.to_string()));
    }
    if let Some(rest) = lower.strip_prefix('f') {
        if let Ok(num) = rest.parse::<u16>() {
            if (1..=12).contains(&num) {
                return Some((VK_F1_CODE + (num - 1), format!("F{num}")));
            }
        }
    }
    let mut chars = raw.chars();
    if let (Some(ch), None) = (chars.next(), chars.next()) {
        if ch.is_ascii_alphabetic() {
            let upper = ch.to_ascii_uppercase();
            return Some((upper as u16, upper.to_string()));
        }
        if ch.is_ascii_digit() {
            return Some((ch as u16, ch.to_string()));
        }
    }
    None
}

/// Parses a key or shortcut combo (e.g. `"Enter"`, `"Ctrl+Shift+S"`, `"Alt+Tab"`).
/// Blocks OS security-critical combos (`Ctrl+Alt+Delete`, `Ctrl+Shift+Escape`, `Win+L`).
pub fn parse_key_combo(combo: &str) -> anyhow::Result<ParsedKeyCombo> {
    let trimmed = combo.trim();
    if trimmed.is_empty() {
        anyhow::bail!("Key combination cannot be empty.");
    }
    if trimmed.len() > 64 {
        anyhow::bail!("Key combination is too long.");
    }

    let parts: Vec<&str> = if trimmed == "+" {
        vec!["plus"]
    } else {
        trimmed
            .split('+')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect()
    };
    if parts.is_empty() {
        anyhow::bail!("Invalid key combination '{combo}'.");
    }

    let mut modifiers: Vec<u16> = Vec::new();
    let mut mod_labels: Vec<&'static str> = Vec::new();

    for token in &parts[..parts.len() - 1] {
        let Some((vk, label)) = parse_modifier_vk(token) else {
            anyhow::bail!("Unknown modifier '{token}' in key combination '{combo}'.");
        };
        if !modifiers.contains(&vk) {
            modifiers.push(vk);
            mod_labels.push(label);
        }
    }

    let last = parts[parts.len() - 1];
    let (key, key_label) = if let Some(parsed) = parse_main_key_vk(last) {
        parsed
    } else if parts.len() == 1 {
        if let Some((vk, label)) = parse_modifier_vk(last) {
            (vk, label.to_string())
        } else {
            anyhow::bail!("Unsupported key '{last}' in key combination '{combo}'.");
        }
    } else {
        anyhow::bail!("Unsupported key '{last}' in key combination '{combo}'.");
    };

    let has_ctrl = modifiers.contains(&VK_CONTROL_CODE);
    let has_alt = modifiers.contains(&VK_MENU_CODE);
    let has_shift = modifiers.contains(&VK_SHIFT_CODE);
    let has_win = modifiers.contains(&VK_LWIN_CODE);

    // Block OS security / lock-screen / Task Manager shortcut triggers.
    if has_ctrl && has_alt && key == VK_DELETE_CODE {
        anyhow::bail!("Shortcut 'Ctrl+Alt+Delete' is blocked by Computer Use safety policy.");
    }
    if has_ctrl && has_shift && key == VK_ESCAPE_CODE {
        anyhow::bail!("Shortcut 'Ctrl+Shift+Escape' (Task Manager) is blocked by Computer Use safety policy.");
    }
    if has_win && key == ('L' as u16) {
        anyhow::bail!("Shortcut 'Win+L' (Lock Screen) is blocked by Computer Use safety policy.");
    }

    let mut canonical_parts: Vec<String> = mod_labels.into_iter().map(ToOwned::to_owned).collect();
    canonical_parts.push(key_label);

    Ok(ParsedKeyCombo {
        modifiers,
        key,
        canonical: canonical_parts.join("+"),
    })
}

pub fn parse_modifiers_list(modifiers: &[String]) -> anyhow::Result<Vec<u16>> {
    let mut out = Vec::new();
    for m in modifiers {
        let trimmed = m.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((vk, _)) = parse_modifier_vk(trimmed) else {
            anyhow::bail!("Unsupported modifier '{trimmed}'.");
        };
        if !out.contains(&vk) {
            out.push(vk);
        }
    }
    Ok(out)
}

#[cfg(windows)]
mod platform {
    use super::{
        is_corner_abort_point, screen_px_to_win32_abs, ComputerDisplayMetrics, ComputerRect,
        ComputerWindowInfo, MouseButton, ParsedKeyCombo, VK_RETURN_CODE, VK_TAB_CODE,
    };
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::sync::Once;
    use std::thread;
    use std::time::Duration;
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::System::Threading::{
        AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN,
        MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE,
        MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL,
        MOUSEINPUT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetAncestor, GetCursorPos, GetForegroundWindow,
        GetSystemMetrics, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow,
        WindowFromPoint, GA_ROOT, SM_CXSCREEN, SM_CXVIRTUALSCREEN, SM_CYSCREEN,
        SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_RESTORE,
    };

    static DPI_INIT: Once = Once::new();

    pub fn ensure_dpi_aware() {
        DPI_INIT.call_once(|| unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        });
    }

    fn query_process_name(pid: u32) -> String {
        if pid == 0 {
            return String::new();
        }
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return String::new();
            }
            let mut buf = [0u16; 1024];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size);
            let _ = CloseHandle(handle);
            if ok == 0 || size == 0 {
                return String::new();
            }
            let full = OsString::from_wide(&buf[..size as usize])
                .to_string_lossy()
                .to_string();
            full.rsplit(['\\', '/']).next().unwrap_or(&full).to_string()
        }
    }

    fn read_window_title(hwnd: HWND) -> String {
        unsafe {
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return String::new();
            }
            let mut buf = vec![0u16; (len as usize) + 1];
            let copied = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if copied <= 0 {
                return String::new();
            }
            String::from_utf16_lossy(&buf[..copied as usize])
        }
    }

    fn inspect_hwnd(raw_hwnd: HWND) -> Option<ComputerWindowInfo> {
        if raw_hwnd.is_null() {
            return None;
        }
        unsafe {
            let root = GetAncestor(raw_hwnd, GA_ROOT);
            let hwnd = if root.is_null() { raw_hwnd } else { root };
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            let _ = GetWindowRect(hwnd, &mut rect);
            Some(ComputerWindowInfo {
                pid,
                process_name: query_process_name(pid),
                title: read_window_title(hwnd),
                rect: ComputerRect {
                    left: rect.left,
                    top: rect.top,
                    width: (rect.right - rect.left).max(0),
                    height: (rect.bottom - rect.top).max(0),
                },
            })
        }
    }

    pub fn get_display_metrics() -> ComputerDisplayMetrics {
        ensure_dpi_aware();
        unsafe {
            let vleft = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vtop = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vwidth = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1);
            let vheight = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1);
            let primary_width = GetSystemMetrics(SM_CXSCREEN).max(1);
            let primary_height = GetSystemMetrics(SM_CYSCREEN).max(1);
            let mut pt = POINT { x: 0, y: 0 };
            let _ = GetCursorPos(&mut pt);
            let fg = inspect_hwnd(GetForegroundWindow());
            ComputerDisplayMetrics {
                virtual_screen: ComputerRect {
                    left: vleft,
                    top: vtop,
                    width: vwidth,
                    height: vheight,
                },
                primary_width,
                primary_height,
                cursor_x: pt.x,
                cursor_y: pt.y,
                foreground_window: fg,
                platform: "win32".to_string(),
                native_control_supported: true,
            }
        }
    }

    pub fn is_cursor_in_abort_corner() -> bool {
        ensure_dpi_aware();
        unsafe {
            let mut pt = POINT { x: 0, y: 0 };
            // If GetCursorPos fails (e.g. non-interactive / locked desktop), do not false-trigger.
            if GetCursorPos(&mut pt) == 0 {
                return false;
            }
            let vleft = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vtop = GetSystemMetrics(SM_YVIRTUALSCREEN);
            is_corner_abort_point(pt.x, pt.y, vleft, vtop)
        }
    }

    pub fn inspect_foreground_window() -> Option<ComputerWindowInfo> {
        ensure_dpi_aware();
        unsafe { inspect_hwnd(GetForegroundWindow()) }
    }

    pub fn inspect_foreground_hwnd_raw() -> Option<(isize, ComputerWindowInfo)> {
        ensure_dpi_aware();
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return None;
            }
            let root = GetAncestor(hwnd, GA_ROOT);
            let target = if root.is_null() { hwnd } else { root };
            inspect_hwnd(target).map(|info| (target as isize, info))
        }
    }

    pub fn inspect_hwnd_raw(hwnd_raw: isize) -> Option<ComputerWindowInfo> {
        ensure_dpi_aware();
        if hwnd_raw == 0 {
            return None;
        }
        inspect_hwnd(hwnd_raw as HWND)
    }

    pub fn inspect_window_at_point(x: i32, y: i32) -> Option<ComputerWindowInfo> {
        ensure_dpi_aware();
        unsafe {
            let hwnd = WindowFromPoint(POINT { x, y });
            inspect_hwnd(hwnd)
        }
    }

    fn send_inputs(inputs: &[INPUT]) -> anyhow::Result<()> {
        if inputs.is_empty() {
            return Ok(());
        }
        unsafe {
            let sent = SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            );
            if sent == 0 {
                anyhow::bail!(
                    "Win32 SendInput failed (possibly blocked by UIPI / elevated target window)."
                );
            }
        }
        Ok(())
    }

    fn make_mouse_input(dx: i32, dy: i32, mouse_data: u32, flags: u32) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: mouse_data,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn make_vk_input(vk: u16, key_up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if key_up { KEYEVENTF_KEYUP } else { 0 },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn make_unicode_input(code_unit: u16, key_up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: 0,
                    wScan: code_unit,
                    dwFlags: KEYEVENTF_UNICODE | if key_up { KEYEVENTF_KEYUP } else { 0 },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    /// RAII guard ensuring every pressed modifier key is always released even on early error/panic.
    struct ModifierGuard {
        pressed: Vec<u16>,
    }

    impl ModifierGuard {
        fn press(modifiers: &[u16]) -> anyhow::Result<Self> {
            let mut guard = Self {
                pressed: Vec::with_capacity(modifiers.len()),
            };
            for &vk in modifiers {
                send_inputs(&[make_vk_input(vk, false)])?;
                guard.pressed.push(vk);
            }
            Ok(guard)
        }
    }

    impl Drop for ModifierGuard {
        fn drop(&mut self) {
            for &vk in self.pressed.iter().rev() {
                let _ = send_inputs(&[make_vk_input(vk, true)]);
            }
        }
    }

    struct MouseButtonGuard {
        up_flag: Option<u32>,
    }

    impl MouseButtonGuard {
        fn new(up_flag: u32) -> Self {
            Self {
                up_flag: Some(up_flag),
            }
        }

        fn release_now(&mut self) -> anyhow::Result<()> {
            if let Some(flag) = self.up_flag.take() {
                send_inputs(&[make_mouse_input(0, 0, 0, flag)])?;
            }
            Ok(())
        }
    }

    impl Drop for MouseButtonGuard {
        fn drop(&mut self) {
            if let Some(flag) = self.up_flag.take() {
                let _ = send_inputs(&[make_mouse_input(0, 0, 0, flag)]);
            }
        }
    }

    fn button_flags(button: MouseButton) -> (u32, u32) {
        match button {
            MouseButton::Left => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            MouseButton::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            MouseButton::Middle => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        }
    }

    pub fn send_mouse_move(x: i32, y: i32) -> anyhow::Result<()> {
        let metrics = get_display_metrics();
        let abs_x = screen_px_to_win32_abs(
            x,
            metrics.virtual_screen.left,
            metrics.virtual_screen.width,
        );
        let abs_y = screen_px_to_win32_abs(
            y,
            metrics.virtual_screen.top,
            metrics.virtual_screen.height,
        );
        send_inputs(&[make_mouse_input(
            abs_x,
            abs_y,
            0,
            MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
        )])
    }

    pub fn send_mouse_click(
        x: i32,
        y: i32,
        button: MouseButton,
        clicks: u32,
        modifiers: &[u16],
    ) -> anyhow::Result<()> {
        send_mouse_move(x, y)?;
        thread::sleep(Duration::from_millis(20));
        let _mod_guard = ModifierGuard::press(modifiers)?;
        let (down_flag, up_flag) = button_flags(button);
        let click_count = clicks.clamp(1, 3);
        for i in 0..click_count {
            send_inputs(&[make_mouse_input(0, 0, 0, down_flag)])?;
            let mut btn_guard = MouseButtonGuard::new(up_flag);
            thread::sleep(Duration::from_millis(18));
            btn_guard.release_now()?;
            if i + 1 < click_count {
                thread::sleep(Duration::from_millis(45));
            }
        }
        Ok(())
    }

    pub fn send_mouse_drag<F>(
        from_x: i32,
        from_y: i32,
        to_x: i32,
        to_y: i32,
        button: MouseButton,
        mut should_abort: F,
    ) -> anyhow::Result<()>
    where
        F: FnMut() -> bool,
    {
        send_mouse_move(from_x, from_y)?;
        thread::sleep(Duration::from_millis(25));
        let (down_flag, up_flag) = button_flags(button);
        send_inputs(&[make_mouse_input(0, 0, 0, down_flag)])?;
        let mut btn_guard = MouseButtonGuard::new(up_flag);
        let steps = 12i32;
        for step in 1..=steps {
            if should_abort() {
                drop(btn_guard);
                anyhow::bail!("Drag aborted due to emergency stop or corner failsafe.");
            }
            let cx = from_x + ((to_x - from_x) * step) / steps;
            let cy = from_y + ((to_y - from_y) * step) / steps;
            send_mouse_move(cx, cy)?;
            thread::sleep(Duration::from_millis(16));
        }
        btn_guard.release_now()?;
        Ok(())
    }

    pub fn send_mouse_scroll(x: i32, y: i32, delta_x: i32, delta_y: i32) -> anyhow::Result<()> {
        send_mouse_move(x, y)?;
        thread::sleep(Duration::from_millis(15));
        // Positive deltaY follows browser/web convention (scroll down => negative Win32 wheel delta).
        if delta_y != 0 {
            let wheel_units = (-delta_y).clamp(-2400, 2400);
            send_inputs(&[make_mouse_input(
                0,
                0,
                wheel_units as u32,
                MOUSEEVENTF_WHEEL,
            )])?;
        }
        if delta_x != 0 {
            let hwheel_units = delta_x.clamp(-2400, 2400);
            send_inputs(&[make_mouse_input(
                0,
                0,
                hwheel_units as u32,
                MOUSEEVENTF_HWHEEL,
            )])?;
        }
        Ok(())
    }

    pub fn send_unicode_text<F>(
        text: &str,
        submit: bool,
        mut should_abort: F,
    ) -> anyhow::Result<()>
    where
        F: FnMut() -> bool,
    {
        ensure_dpi_aware();
        let mut count = 0usize;
        for ch in text.chars() {
            if count % 32 == 0 && should_abort() {
                anyhow::bail!("Typing aborted due to emergency stop or corner failsafe.");
            }
            count += 1;
            if ch == '\r' {
                continue;
            }
            if ch == '\n' {
                send_inputs(&[
                    make_vk_input(VK_RETURN_CODE, false),
                    make_vk_input(VK_RETURN_CODE, true),
                ])?;
            } else if ch == '\t' {
                send_inputs(&[
                    make_vk_input(VK_TAB_CODE, false),
                    make_vk_input(VK_TAB_CODE, true),
                ])?;
            } else {
                let mut utf16 = [0u16; 2];
                for unit in ch.encode_utf16(&mut utf16) {
                    send_inputs(&[
                        make_unicode_input(*unit, false),
                        make_unicode_input(*unit, true),
                    ])?;
                }
            }
            if count % 8 == 0 {
                thread::sleep(Duration::from_millis(6));
            }
        }
        if submit {
            thread::sleep(Duration::from_millis(20));
            send_inputs(&[
                make_vk_input(VK_RETURN_CODE, false),
                make_vk_input(VK_RETURN_CODE, true),
            ])?;
        }
        Ok(())
    }

    pub fn send_key_combo(parsed: &ParsedKeyCombo) -> anyhow::Result<()> {
        ensure_dpi_aware();
        let _mod_guard = ModifierGuard::press(&parsed.modifiers)?;
        thread::sleep(Duration::from_millis(12));
        send_inputs(&[
            make_vk_input(parsed.key, false),
            make_vk_input(parsed.key, true),
        ])?;
        thread::sleep(Duration::from_millis(12));
        Ok(())
    }

    struct EnumSearchState {
        title_lower: String,
        proc_lower: String,
        self_pid: Option<u32>,
        found: Option<(HWND, ComputerWindowInfo)>,
    }

    unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let state = &mut *(lparam as *mut EnumSearchState);
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let Some(info) = inspect_hwnd(hwnd) else {
            return 1;
        };
        if info.title.trim().is_empty() {
            return 1;
        }
        if let Some(spid) = state.self_pid {
            if info.pid == spid {
                return 1;
            }
        }
        let title_match = !state.title_lower.is_empty()
            && info.title.to_ascii_lowercase().contains(&state.title_lower);
        let proc_match = !state.proc_lower.is_empty()
            && info
                .process_name
                .to_ascii_lowercase()
                .trim_end_matches(".exe")
                .contains(&state.proc_lower);

        if title_match || proc_match {
            state.found = Some((hwnd, info));
            return 0; // stop enumeration
        }
        1
    }

    pub fn find_window_by_hint(
        window_title: &str,
        target_process: &str,
        self_pid: Option<u32>,
    ) -> Option<(HWND, ComputerWindowInfo)> {
        ensure_dpi_aware();
        let proc_norm = target_process
            .trim()
            .to_ascii_lowercase()
            .trim_end_matches(".exe")
            .trim_end_matches('.')
            .trim()
            .to_string();
        let mut state = EnumSearchState {
            title_lower: window_title.trim().to_ascii_lowercase(),
            proc_lower: proc_norm,
            self_pid,
            found: None,
        };
        if state.title_lower.is_empty() && state.proc_lower.is_empty() {
            return None;
        }
        unsafe {
            let _ = EnumWindows(
                Some(enum_windows_proc),
                (&mut state as *mut EnumSearchState) as LPARAM,
            );
        }
        state.found
    }

    pub fn bring_hwnd_to_foreground(hwnd: HWND) -> bool {
        unsafe {
            if IsIconic(hwnd) != 0 {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let fg = GetForegroundWindow();
            let current_tid = GetCurrentThreadId();
            let fg_tid = if fg.is_null() {
                0
            } else {
                GetWindowThreadProcessId(fg, std::ptr::null_mut())
            };
            let target_tid = GetWindowThreadProcessId(hwnd, std::ptr::null_mut());

            let attached_fg = fg_tid != 0 && fg_tid != current_tid
                && AttachThreadInput(current_tid, fg_tid, 1) != 0;
            let attached_target = target_tid != 0 && target_tid != current_tid
                && AttachThreadInput(current_tid, target_tid, 1) != 0;

            let _ = BringWindowToTop(hwnd);
            let focused = SetForegroundWindow(hwnd) != 0;

            if attached_target {
                let _ = AttachThreadInput(current_tid, target_tid, 0);
            }
            if attached_fg {
                let _ = AttachThreadInput(current_tid, fg_tid, 0);
            }
            focused || GetForegroundWindow() == hwnd
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{
        ComputerDisplayMetrics, ComputerRect, ComputerWindowInfo, MouseButton, ParsedKeyCombo,
    };

    pub fn get_display_metrics() -> ComputerDisplayMetrics {
        ComputerDisplayMetrics {
            virtual_screen: ComputerRect {
                left: 0,
                top: 0,
                width: 0,
                height: 0,
            },
            primary_width: 0,
            primary_height: 0,
            cursor_x: 0,
            cursor_y: 0,
            foreground_window: None,
            platform: std::env::consts::OS.to_string(),
            native_control_supported: false,
        }
    }

    pub fn is_cursor_in_abort_corner() -> bool {
        false
    }

    pub fn inspect_foreground_window() -> Option<ComputerWindowInfo> {
        None
    }

    pub fn inspect_window_at_point(_x: i32, _y: i32) -> Option<ComputerWindowInfo> {
        None
    }

    pub fn send_mouse_move(_x: i32, _y: i32) -> anyhow::Result<()> {
        anyhow::bail!("Native mouse control is currently supported on Windows.")
    }

    pub fn send_mouse_click(
        _x: i32,
        _y: i32,
        _button: MouseButton,
        _clicks: u32,
        _modifiers: &[u16],
    ) -> anyhow::Result<()> {
        anyhow::bail!("Native mouse control is currently supported on Windows.")
    }

    pub fn send_mouse_drag<F>(
        _from_x: i32,
        _from_y: i32,
        _to_x: i32,
        _to_y: i32,
        _button: MouseButton,
        _should_abort: F,
    ) -> anyhow::Result<()>
    where
        F: FnMut() -> bool,
    {
        anyhow::bail!("Native mouse drag is currently supported on Windows.")
    }

    pub fn send_mouse_scroll(_x: i32, _y: i32, _delta_x: i32, _delta_y: i32) -> anyhow::Result<()> {
        anyhow::bail!("Native mouse scroll is currently supported on Windows.")
    }

    pub fn send_unicode_text<F>(
        _text: &str,
        _submit: bool,
        _should_abort: F,
    ) -> anyhow::Result<()>
    where
        F: FnMut() -> bool,
    {
        anyhow::bail!("Native keyboard typing is currently supported on Windows.")
    }

    pub fn send_key_combo(_parsed: &ParsedKeyCombo) -> anyhow::Result<()> {
        anyhow::bail!("Native keyboard shortcuts are currently supported on Windows.")
    }
}

pub use platform::{
    get_display_metrics, inspect_foreground_window, inspect_window_at_point,
    is_cursor_in_abort_corner, send_key_combo, send_mouse_click, send_mouse_drag, send_mouse_move,
    send_mouse_scroll, send_unicode_text,
};

#[cfg(windows)]
pub use platform::{
    bring_hwnd_to_foreground, find_window_by_hint, inspect_foreground_hwnd_raw, inspect_hwnd_raw,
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

        // Dangerous OS shortcuts must be rejected
        assert!(parse_key_combo("Ctrl+Alt+Delete").is_err());
        assert!(parse_key_combo("Ctrl+Shift+Escape").is_err());
        assert!(parse_key_combo("Win+L").is_err());
        assert!(parse_key_combo("").is_err());
        assert!(parse_key_combo("InvalidKeyName").is_err());
    }
}
