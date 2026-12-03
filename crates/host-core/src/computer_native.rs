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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permissions: Option<crate::computer_macos::MacOsPermissionStatus>,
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

/// Checks whether a parsed key combination is an OS security-critical shortcut that must be
/// blocked on the given platform.
/// - Windows (`is_macos == false`): blocks `Ctrl+Alt+Delete`, `Ctrl+Shift+Escape`, `Win+L`.
/// - macOS (`is_macos == true`): allows `Cmd+L` (address bar), blocks `Ctrl+Cmd+Q` (Lock Screen),
///   `Cmd+Option+Escape` (Force Quit), `Shift+Cmd+Q` (Log Out).
pub fn is_blocked_system_combo_for_platform(
    key_vk: u16,
    modifiers: &[u16],
    is_macos: bool,
) -> Option<&'static str> {
    let has_ctrl = modifiers.contains(&VK_CONTROL_CODE);
    let has_alt = modifiers.contains(&VK_MENU_CODE);
    let has_shift = modifiers.contains(&VK_SHIFT_CODE);
    let has_win = modifiers.contains(&VK_LWIN_CODE);

    if is_macos {
        if has_ctrl && has_win && key_vk == ('Q' as u16) {
            return Some(
                "Shortcut 'Ctrl+Cmd+Q' (Lock Screen) is blocked by Computer Use safety policy.",
            );
        }
        if has_win && has_alt && key_vk == VK_ESCAPE_CODE {
            return Some(
                "Shortcut 'Cmd+Option+Escape' (Force Quit) is blocked by Computer Use safety policy.",
            );
        }
        if has_shift && has_win && key_vk == ('Q' as u16) {
            return Some(
                "Shortcut 'Shift+Cmd+Q' (Log Out) is blocked by Computer Use safety policy.",
            );
        }
    } else {
        if has_ctrl && has_alt && key_vk == VK_DELETE_CODE {
            return Some("Shortcut 'Ctrl+Alt+Delete' is blocked by Computer Use safety policy.");
        }
        if has_ctrl && has_shift && key_vk == VK_ESCAPE_CODE {
            return Some(
                "Shortcut 'Ctrl+Shift+Escape' (Task Manager) is blocked by Computer Use safety policy.",
            );
        }
        if has_win && key_vk == ('L' as u16) {
            return Some("Shortcut 'Win+L' (Lock Screen) is blocked by Computer Use safety policy.");
        }
    }
    None
}

/// Parses a key or shortcut combo (e.g. `"Enter"`, `"Ctrl+Shift+S"`, `"Alt+Tab"`).
/// Blocks OS security-critical combos according to the current target platform.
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

    if let Some(reason) =
        is_blocked_system_combo_for_platform(key, &modifiers, cfg!(target_os = "macos"))
    {
        anyhow::bail!("{reason}");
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFastCapture {
    pub bgra_path: String,
    pub width: i32,
    pub height: i32,
    pub region: ComputerRect,
    pub elapsed_ms: u64,
    pub backend: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dirty_rects: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reused_cached_frame: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenSettleResult {
    pub settled: bool,
    pub elapsed_ms: u64,
    pub samples: u32,
    pub changed: bool,
    pub title_changed: bool,
    pub final_title: String,
    pub last_diff_score: f64,
    pub backend: String,
}

/// Computes mean absolute luma difference (0.0 .. 255.0) between two equal-sized thumbnails.
pub fn compute_luma_frame_diff(prev: &[u8], curr: &[u8]) -> f64 {
    if prev.is_empty() || prev.len() != curr.len() {
        return 255.0;
    }
    let sum: u64 = prev
        .iter()
        .zip(curr.iter())
        .map(|(&a, &b)| a.abs_diff(b) as u64)
        .sum();
    sum as f64 / prev.len() as f64
}

/// Detects transient browser / app loading placeholder titles so `wait_for_settle` does not
/// declare a blank loading page settled prematurely.
/// Covers explicit placeholders (`Untitled`, `Loading...`, `New Tab`, `about:blank`) AND
/// Chromium's bare-URL transition title before HTML `<title>` arrives (e.g.
/// `"github.com/trending?since=daily - Google Chrome"`).
pub fn is_loading_window_title(title: &str) -> bool {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("untitled")
        || lower.starts_with("loading")
        || lower.starts_with("about:blank")
        || lower.starts_with("new tab")
        || lower.starts_with("新标签页")
        || lower.starts_with("正在加载")
        || lower.contains(" - loading")
    {
        return true;
    }

    // Strip common browser window suffixes to inspect the raw tab title.
    let mut core = lower.as_str();
    for suffix in [
        " - google chrome",
        " - microsoft edge",
        " - chromium",
        " - brave",
        " - mozilla firefox",
        " — mozilla firefox",
    ] {
        if let Some(stripped) = core.strip_suffix(suffix) {
            core = stripped.trim();
            break;
        }
    }
    if core.is_empty()
        || core.starts_with("http://")
        || core.starts_with("https://")
        || core == "about:blank"
        || core == "untitled"
        || core == "new tab"
    {
        return true;
    }

    // Bare domain/URL transition title (no whitespace, contains a dot + slash/query or valid TLD)
    if !core.contains(' ') && core.contains('.') {
        let host = core.split(['/', '?', '#']).next().unwrap_or("");
        if let Some((_, tld)) = host.rsplit_once('.') {
            if (2..=10).contains(&tld.len())
                && tld.bytes().all(|b| b.is_ascii_alphabetic())
                && host
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b':')
            {
                return true;
            }
        }
    }

    false
}

/// Detects whether the central content viewport (excluding the top ~18% browser chrome/tabs
/// and bottom ~8% OS taskbar) is still a blank white/dark loading canvas using luminance
/// standard deviation and dominant-tone ratio.
pub fn is_blank_viewport_luma(thumb: &[u8], w: usize, h: usize) -> bool {
    if w < 8 || h < 8 || thumb.len() < w * h {
        return false;
    }
    let y0 = (h * 18) / 100;
    let y1 = ((h * 92) / 100).max(y0 + 1).min(h);
    let x0 = (w * 4) / 100;
    let x1 = ((w * 96) / 100).max(x0 + 1).min(w);

    let mut count = 0usize;
    let mut sum = 0u64;
    let mut sum_sq = 0u64;
    let mut bins = [0u32; 32]; // 8-level quantized luma buckets (0..255 -> 0..31)

    for y in y0..y1 {
        let row = y * w;
        for x in x0..x1 {
            let v = thumb[row + x];
            sum += v as u64;
            sum_sq += (v as u64) * (v as u64);
            bins[(v >> 3) as usize] += 1;
            count += 1;
        }
    }
    if count == 0 {
        return false;
    }

    let mean = sum as f64 / count as f64;
    let variance = (sum_sq as f64 / count as f64 - mean * mean).max(0.0);
    let std_dev = variance.sqrt();

    // Find the dominant 16-level neighborhood (adjacent 2 bins) to handle subtle anti-aliasing.
    let mut max_pair = 0u32;
    for i in 0..31 {
        let pair = bins[i] + bins[i + 1];
        if pair > max_pair {
            max_pair = pair;
        }
    }
    let dominant_ratio = max_pair as f64 / count as f64;

    // Require BOTH low variance AND >95% dominant background tone so wide-margin white-background
    // web pages (e.g. GitHub Trending) are never misclassified as blank loading screens.
    std_dev < 6.5 && dominant_ratio > 0.95
}

#[cfg(windows)]
mod platform {
    use super::{
        compute_luma_frame_diff, is_blank_viewport_luma, is_corner_abort_point,
        is_loading_window_title, screen_px_to_win32_abs, ComputerDisplayMetrics, ComputerRect,
        ComputerWindowInfo, MouseButton, NativeFastCapture, ParsedKeyCombo, ScreenSettleResult,
        VK_RETURN_CODE, VK_TAB_CODE,
    };
    use std::ffi::OsString;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStringExt;
    use std::sync::Once;
    use std::thread;
    use std::time::{Duration, Instant};
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, SetBrushOrgEx, SetStretchBltMode, StretchBlt,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HALFTONE, HDC, HGDIOBJ,
        RGBQUAD, SRCCOPY,
    };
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
                permissions: None,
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
            if count.is_multiple_of(32) && should_abort() {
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
            if count.is_multiple_of(8) {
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

    unsafe extern "system" fn enum_visible_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return 1;
        }
        let Some(info) = inspect_hwnd(hwnd) else {
            return 1;
        };
        if info.title.trim().is_empty() && info.process_name.trim().is_empty() {
            return 1;
        }
        let out = &mut *(lparam as *mut Vec<ComputerWindowInfo>);
        out.push(info);
        1
    }

    pub fn list_visible_windows() -> Vec<ComputerWindowInfo> {
        ensure_dpi_aware();
        let mut out: Vec<ComputerWindowInfo> = Vec::new();
        unsafe {
            let _ = EnumWindows(
                Some(enum_visible_windows_proc),
                (&mut out as *mut Vec<ComputerWindowInfo>) as LPARAM,
            );
        }
        out
    }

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

        if let Ok(wgc_out) =
            crate::computer_wgc::capture_primary_screen_wgc(src_rect, dst_w, dst_h)
        {
            let out_path = std::env::temp_dir()
                .join(format!("agy-cua-frame-{}.bgra", uuid::Uuid::new_v4()));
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

        if let Ok(dxgi_out) =
            crate::computer_dxgi::capture_primary_screen_dxgi(src_rect, dst_w, dst_h)
        {
            let out_path = std::env::temp_dir()
                .join(format!("agy-cua-frame-{}.bgra", uuid::Uuid::new_v4()));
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

    fn sample_screen_luma_thumb(thumb_w: usize, thumb_h: usize) -> anyhow::Result<(Vec<u8>, &'static str)> {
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
            &bgra,
            thumb_w,
            thumb_h,
            thumb_w,
            thumb_h,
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

#[cfg(target_os = "macos")]
mod platform {
    pub use crate::computer_macos::native::{
        bring_hwnd_to_foreground, capture_screen_bgra_to_file, capture_window_bgra_to_file,
        find_window_by_hint, get_display_metrics, inspect_foreground_hwnd_raw,
        inspect_foreground_window, inspect_hwnd_raw, inspect_window_at_point,
        is_cursor_in_abort_corner, list_visible_windows, send_key_combo, send_mouse_click,
        send_mouse_drag, send_mouse_move, send_mouse_scroll, send_unicode_text,
        wait_for_screen_settle,
    };
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::{
        ComputerDisplayMetrics, ComputerRect, ComputerWindowInfo, MouseButton, NativeFastCapture,
        ParsedKeyCombo, ScreenSettleResult,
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
            permissions: None,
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
        anyhow::bail!("Native mouse control is currently supported on Windows and macOS.")
    }

    pub fn send_mouse_click(
        _x: i32,
        _y: i32,
        _button: MouseButton,
        _clicks: u32,
        _modifiers: &[u16],
    ) -> anyhow::Result<()> {
        anyhow::bail!("Native mouse control is currently supported on Windows and macOS.")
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
        anyhow::bail!("Native mouse drag is currently supported on Windows and macOS.")
    }

    pub fn send_mouse_scroll(_x: i32, _y: i32, _delta_x: i32, _delta_y: i32) -> anyhow::Result<()> {
        anyhow::bail!("Native mouse scroll is currently supported on Windows and macOS.")
    }

    pub fn send_unicode_text<F>(
        _text: &str,
        _submit: bool,
        _should_abort: F,
    ) -> anyhow::Result<()>
    where
        F: FnMut() -> bool,
    {
        anyhow::bail!("Native keyboard typing is currently supported on Windows and macOS.")
    }

    pub fn send_key_combo(_parsed: &ParsedKeyCombo) -> anyhow::Result<()> {
        anyhow::bail!("Native keyboard shortcuts are currently supported on Windows and macOS.")
    }

    pub fn list_visible_windows() -> Vec<ComputerWindowInfo> {
        Vec::new()
    }

    pub fn capture_screen_bgra_to_file(
        _src_rect: ComputerRect,
        _dst_width: i32,
        _dst_height: i32,
    ) -> anyhow::Result<NativeFastCapture> {
        anyhow::bail!("Native fast screen capture is currently supported on Windows and macOS.")
    }

    pub fn wait_for_screen_settle<F>(
        _max_wait_ms: u64,
        _settle_ms: u64,
        _min_wait_ms: u64,
        _poll_interval_ms: u64,
        _expect_title_change: bool,
        _should_abort: F,
    ) -> anyhow::Result<ScreenSettleResult>
    where
        F: FnMut() -> bool,
    {
        anyhow::bail!("Native wait_for_settle is currently supported on Windows and macOS.")
    }
}

pub use platform::{
    capture_screen_bgra_to_file, get_display_metrics, inspect_foreground_window,
    inspect_window_at_point, is_cursor_in_abort_corner, list_visible_windows, send_key_combo,
    send_mouse_click, send_mouse_drag, send_mouse_move, send_mouse_scroll, send_unicode_text,
    wait_for_screen_settle,
};

#[cfg(any(windows, target_os = "macos"))]
pub use platform::{
    bring_hwnd_to_foreground, capture_window_bgra_to_file, find_window_by_hint,
    inspect_foreground_hwnd_raw, inspect_hwnd_raw,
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
        assert!(is_blocked_system_combo_for_platform('L' as u16, &[VK_LWIN_CODE], false).is_some());

        // macOS allows Cmd+L (browser address bar) but blocks Ctrl+Cmd+Q, Cmd+Option+Escape, Shift+Cmd+Q
        assert!(is_blocked_system_combo_for_platform('L' as u16, &[VK_LWIN_CODE], true).is_none());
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
        assert!(is_loading_window_title("https://www.nodeseek.com/ - Google Chrome"));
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
                    eprintln!("[SKIP] non-interactive desktop session cannot BitBlt screen DC: {msg}");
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
        let crop_cap = capture_screen_bgra_to_file(crop, 320, 180).expect("native GDI 1:1 crop");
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
