//! Cross-platform DTOs, coordinate normalization, virtual-key constants, and shortcut parsing.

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
            other => {
                anyhow::bail!("Unsupported mouse button '{other}' (expected left|right|middle).")
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedKeyCombo {
    pub modifiers: Vec<u16>,
    pub key: u16,
    pub canonical: String,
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
            return Some(
                "Shortcut 'Win+L' (Lock Screen) is blocked by Computer Use safety policy.",
            );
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
