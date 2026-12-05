//! macOS virtual keycode / modifier mapping, UTF-16 surrogate-safe chunking,
//! and CoreGraphics CGEvent mouse & keyboard injection.

use crate::computer_native::{
    VK_BACK_CODE, VK_CONTROL_CODE, VK_DELETE_CODE, VK_DOWN_CODE, VK_END_CODE, VK_ESCAPE_CODE,
    VK_F1_CODE, VK_HOME_CODE, VK_LEFT_CODE, VK_LWIN_CODE, VK_MENU_CODE, VK_NEXT_CODE,
    VK_OEM_1_CODE, VK_OEM_2_CODE, VK_OEM_3_CODE, VK_OEM_4_CODE, VK_OEM_5_CODE, VK_OEM_6_CODE,
    VK_OEM_7_CODE, VK_OEM_COMMA_CODE, VK_OEM_MINUS_CODE, VK_OEM_PERIOD_CODE, VK_OEM_PLUS_CODE,
    VK_PRIOR_CODE, VK_RETURN_CODE, VK_RIGHT_CODE, VK_SHIFT_CODE, VK_SPACE_CODE, VK_TAB_CODE,
    VK_UP_CODE,
};

/// CoreGraphics `CGEventFlags` bitmasks (stable macOS ABI constants).
pub const CG_EVENT_FLAG_SHIFT: u64 = 0x0002_0000;
pub const CG_EVENT_FLAG_CONTROL: u64 = 0x0004_0000;
pub const CG_EVENT_FLAG_ALTERNATE: u64 = 0x0008_0000; // Option / Alt
pub const CG_EVENT_FLAG_COMMAND: u64 = 0x0010_0000; // Command / Meta

/// Maps a key name (e.g. `"Enter"`, `"Tab"`, `"Left"`, `"F5"`, `"A"`, `"Cmd"`) to
/// `(macOS Carbon virtual keycode, CGEventFlags bitmask)`.
pub fn map_key_name_to_macos_keycode(key: &str) -> Option<(u16, u64)> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    match lower.as_str() {
        // Modifiers
        "cmd" | "command" | "meta" | "super" | "win" => Some((0x37, CG_EVENT_FLAG_COMMAND)),
        "shift" => Some((0x38, CG_EVENT_FLAG_SHIFT)),
        "alt" | "option" => Some((0x3A, CG_EVENT_FLAG_ALTERNATE)),
        "ctrl" | "control" => Some((0x3B, CG_EVENT_FLAG_CONTROL)),

        // Navigation & editing
        "enter" | "return" => Some((0x24, 0)),
        "tab" => Some((0x30, 0)),
        "space" | "spacebar" => Some((0x31, 0)),
        "backspace" | "bksp" => Some((0x33, 0)),
        "escape" | "esc" => Some((0x35, 0)),
        "delete" | "del" | "forwarddelete" => Some((0x75, 0)),
        "home" => Some((0x73, 0)),
        "end" => Some((0x77, 0)),
        "pageup" | "pgup" => Some((0x74, 0)),
        "pagedown" | "pgdn" => Some((0x79, 0)),
        "left" | "arrowleft" => Some((0x7B, 0)),
        "right" | "arrowright" => Some((0x7C, 0)),
        "down" | "arrowdown" => Some((0x7D, 0)),
        "up" | "arrowup" => Some((0x7E, 0)),

        // Function keys F1-F12 (standard Carbon kVK_F* codes)
        "f1" => Some((0x7A, 0)),
        "f2" => Some((0x78, 0)),
        "f3" => Some((0x63, 0)),
        "f4" => Some((0x76, 0)),
        "f5" => Some((0x60, 0)),
        "f6" => Some((0x61, 0)),
        "f7" => Some((0x62, 0)),
        "f8" => Some((0x64, 0)),
        "f9" => Some((0x65, 0)),
        "f10" => Some((0x6D, 0)),
        "f11" => Some((0x67, 0)),
        "f12" => Some((0x6F, 0)),

        // Punctuation (US ANSI layout)
        "=" | "plus" | "equal" => Some((0x18, 0)),
        "-" | "minus" => Some((0x1B, 0)),
        "[" | "bracketleft" => Some((0x21, 0)),
        "]" | "bracketright" => Some((0x1E, 0)),
        "\\" | "backslash" => Some((0x2A, 0)),
        ";" | "semicolon" => Some((0x29, 0)),
        "'" | "quote" => Some((0x27, 0)),
        "," | "comma" => Some((0x2B, 0)),
        "." | "period" => Some((0x2F, 0)),
        "/" | "slash" => Some((0x2C, 0)),
        "`" | "backquote" => Some((0x32, 0)),

        // Letters (US ANSI kVK_ANSI_*)
        "a" => Some((0x00, 0)),
        "s" => Some((0x01, 0)),
        "d" => Some((0x02, 0)),
        "f" => Some((0x03, 0)),
        "h" => Some((0x04, 0)),
        "g" => Some((0x05, 0)),
        "z" => Some((0x06, 0)),
        "x" => Some((0x07, 0)),
        "c" => Some((0x08, 0)),
        "v" => Some((0x09, 0)),
        "b" => Some((0x0B, 0)),
        "q" => Some((0x0C, 0)),
        "w" => Some((0x0D, 0)),
        "e" => Some((0x0E, 0)),
        "r" => Some((0x0F, 0)),
        "y" => Some((0x10, 0)),
        "t" => Some((0x11, 0)),
        "o" => Some((0x1F, 0)),
        "u" => Some((0x20, 0)),
        "i" => Some((0x22, 0)),
        "p" => Some((0x23, 0)),
        "l" => Some((0x25, 0)),
        "j" => Some((0x26, 0)),
        "k" => Some((0x28, 0)),
        "n" => Some((0x2D, 0)),
        "m" => Some((0x2E, 0)),

        // Digits
        "1" => Some((0x12, 0)),
        "2" => Some((0x13, 0)),
        "3" => Some((0x14, 0)),
        "4" => Some((0x15, 0)),
        "6" => Some((0x16, 0)),
        "5" => Some((0x17, 0)),
        "9" => Some((0x19, 0)),
        "7" => Some((0x1A, 0)),
        "8" => Some((0x1C, 0)),
        "0" => Some((0x1D, 0)),

        _ => None,
    }
}

/// Converts a cross-platform `computer_native` Win32 VK code into a macOS Carbon virtual keycode.
#[allow(dead_code)]
pub fn win32_vk_to_macos_keycode(vk: u16) -> Option<u16> {
    let key_name: Option<&str> = match vk {
        VK_RETURN_CODE => Some("enter"),
        VK_TAB_CODE => Some("tab"),
        VK_ESCAPE_CODE => Some("escape"),
        VK_BACK_CODE => Some("backspace"),
        VK_DELETE_CODE => Some("delete"),
        VK_SPACE_CODE => Some("space"),
        VK_LEFT_CODE => Some("left"),
        VK_RIGHT_CODE => Some("right"),
        VK_UP_CODE => Some("up"),
        VK_DOWN_CODE => Some("down"),
        VK_HOME_CODE => Some("home"),
        VK_END_CODE => Some("end"),
        VK_PRIOR_CODE => Some("pageup"),
        VK_NEXT_CODE => Some("pagedown"),
        VK_SHIFT_CODE => Some("shift"),
        VK_CONTROL_CODE => Some("ctrl"),
        VK_MENU_CODE => Some("alt"),
        VK_LWIN_CODE => Some("cmd"),
        VK_OEM_PLUS_CODE => Some("="),
        VK_OEM_MINUS_CODE => Some("-"),
        VK_OEM_COMMA_CODE => Some(","),
        VK_OEM_PERIOD_CODE => Some("."),
        VK_OEM_2_CODE => Some("/"),
        VK_OEM_5_CODE => Some("\\"),
        VK_OEM_1_CODE => Some(";"),
        VK_OEM_7_CODE => Some("'"),
        VK_OEM_3_CODE => Some("`"),
        VK_OEM_4_CODE => Some("["),
        VK_OEM_6_CODE => Some("]"),
        _ => None,
    };
    if let Some(name) = key_name {
        return map_key_name_to_macos_keycode(name).map(|(code, _)| code);
    }
    if (VK_F1_CODE..=(VK_F1_CODE + 11)).contains(&vk) {
        let f_num = (vk - VK_F1_CODE) + 1;
        let fname = format!("f{f_num}");
        return map_key_name_to_macos_keycode(&fname).map(|(code, _)| code);
    }
    if (b'A' as u16..=b'Z' as u16).contains(&vk) || (b'0' as u16..=b'9' as u16).contains(&vk) {
        let ch = (vk as u8 as char).to_string();
        return map_key_name_to_macos_keycode(&ch).map(|(code, _)| code);
    }
    None
}

/// Converts a slice of `computer_native` modifier VK codes into a combined `CGEventFlags` bitmask.
#[allow(dead_code)]
pub fn win32_modifiers_to_cg_flags(modifiers: &[u16]) -> u64 {
    let mut flags = 0u64;
    for &vk in modifiers {
        match vk {
            VK_SHIFT_CODE => flags |= CG_EVENT_FLAG_SHIFT,
            VK_CONTROL_CODE => flags |= CG_EVENT_FLAG_CONTROL,
            VK_MENU_CODE => flags |= CG_EVENT_FLAG_ALTERNATE,
            VK_LWIN_CODE => flags |= CG_EVENT_FLAG_COMMAND,
            _ => {}
        }
    }
    flags
}

/// Splits a UTF-8 string into UTF-16 code unit chunks of at most `max_units` units each
/// while strictly preserving `char` boundaries so 2-unit UTF-16 surrogate pairs (e.g. Emoji)
/// are never split across chunks.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn chunk_utf16_preserving_surrogates(text: &str, max_units: usize) -> Vec<Vec<u16>> {
    let limit = max_units.max(1);
    let mut chunks: Vec<Vec<u16>> = Vec::new();
    let mut current: Vec<u16> = Vec::new();
    let mut buf = [0u16; 2];

    for ch in text.chars() {
        let encoded = ch.encode_utf16(&mut buf);
        if !current.is_empty() && current.len() + encoded.len() > limit {
            chunks.push(std::mem::take(&mut current));
        }
        current.extend_from_slice(encoded);
    }
    if !current.is_empty() {
        chunks.push(current);
    }
    chunks
}

#[cfg(target_os = "macos")]
pub(super) mod native {
    use super::{
        chunk_utf16_preserving_surrogates, win32_modifiers_to_cg_flags, win32_vk_to_macos_keycode,
    };
    use crate::computer_macos::native::{
        CFRelease, CFTypeRef, CGEventCreateKeyboardEvent, CGEventCreateMouseEvent,
        CGEventCreateScrollWheelEvent2, CGEventKeyboardSetUnicodeString, CGEventPost,
        CGEventSetFlags, CGEventSetIntegerValueField, CGEventSourceCreate, CGEventSourceRef,
        CGPoint, CfGuard, K_CG_EVENT_LEFT_MOUSE_DOWN, K_CG_EVENT_LEFT_MOUSE_DRAGGED,
        K_CG_EVENT_LEFT_MOUSE_UP, K_CG_EVENT_MOUSE_MOVED, K_CG_EVENT_OTHER_MOUSE_DOWN,
        K_CG_EVENT_OTHER_MOUSE_DRAGGED, K_CG_EVENT_OTHER_MOUSE_UP, K_CG_EVENT_RIGHT_MOUSE_DOWN,
        K_CG_EVENT_RIGHT_MOUSE_DRAGGED, K_CG_EVENT_RIGHT_MOUSE_UP,
        K_CG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE, K_CG_HID_EVENT_TAP, K_CG_MOUSE_BUTTON_CENTER,
        K_CG_MOUSE_BUTTON_LEFT, K_CG_MOUSE_BUTTON_RIGHT, K_CG_MOUSE_EVENT_CLICK_STATE,
        K_CG_SCROLL_EVENT_UNIT_PIXEL,
    };
    use crate::computer_macos::window::native::{
        ensure_accessibility_permission, is_cursor_in_abort_corner, primary_scale_and_mapper,
    };
    use crate::computer_native::{MouseButton, ParsedKeyCombo};
    use std::thread;
    use std::time::Duration;

    fn post_mouse_event(
        event_type: u32,
        pt: CGPoint,
        button: u32,
        click_state: i64,
        flags: u64,
    ) -> anyhow::Result<()> {
        unsafe {
            let src = CGEventSourceCreate(K_CG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE);
            let _src_guard = CfGuard(src);
            let ev = CGEventCreateMouseEvent(src, event_type, pt, button);
            if ev.is_null() {
                anyhow::bail!("CGEventCreateMouseEvent returned null");
            }
            let _ev_guard = CfGuard(ev as CFTypeRef);
            if click_state > 0 {
                CGEventSetIntegerValueField(ev, K_CG_MOUSE_EVENT_CLICK_STATE, click_state);
            }
            if flags != 0 {
                CGEventSetFlags(ev, flags);
            }
            CGEventPost(K_CG_HID_EVENT_TAP, ev);
        }
        Ok(())
    }

    pub fn send_mouse_move(x: i32, y: i32) -> anyhow::Result<()> {
        ensure_accessibility_permission()?;
        let (_, mapper, _) = primary_scale_and_mapper();
        let (lx, ly) = mapper.physical_to_logical(x, y);
        post_mouse_event(
            K_CG_EVENT_MOUSE_MOVED,
            CGPoint { x: lx, y: ly },
            K_CG_MOUSE_BUTTON_LEFT,
            0,
            0,
        )
    }

    pub fn send_mouse_click(
        x: i32,
        y: i32,
        button: MouseButton,
        clicks: u32,
        modifiers: &[u16],
    ) -> anyhow::Result<()> {
        ensure_accessibility_permission()?;
        let (_, mapper, _) = primary_scale_and_mapper();
        let (lx, ly) = mapper.physical_to_logical(x, y);
        let pt = CGPoint { x: lx, y: ly };
        let flags = win32_modifiers_to_cg_flags(modifiers);
        let (down_ty, up_ty, cg_btn) = match button {
            MouseButton::Left => (
                K_CG_EVENT_LEFT_MOUSE_DOWN,
                K_CG_EVENT_LEFT_MOUSE_UP,
                K_CG_MOUSE_BUTTON_LEFT,
            ),
            MouseButton::Right => (
                K_CG_EVENT_RIGHT_MOUSE_DOWN,
                K_CG_EVENT_RIGHT_MOUSE_UP,
                K_CG_MOUSE_BUTTON_RIGHT,
            ),
            MouseButton::Middle => (
                K_CG_EVENT_OTHER_MOUSE_DOWN,
                K_CG_EVENT_OTHER_MOUSE_UP,
                K_CG_MOUSE_BUTTON_CENTER,
            ),
        };
        let count = clicks.clamp(1, 3);
        for c in 1..=count {
            post_mouse_event(down_ty, pt, cg_btn, c as i64, flags)?;
            thread::sleep(Duration::from_millis(12));
            post_mouse_event(up_ty, pt, cg_btn, c as i64, flags)?;
            if c < count {
                thread::sleep(Duration::from_millis(35));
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
        ensure_accessibility_permission()?;
        let (_, mapper, _) = primary_scale_and_mapper();
        let (sx, sy) = mapper.physical_to_logical(from_x, from_y);
        let (ex, ey) = mapper.physical_to_logical(to_x, to_y);
        let (down_ty, drag_ty, up_ty, cg_btn) = match button {
            MouseButton::Left => (
                K_CG_EVENT_LEFT_MOUSE_DOWN,
                K_CG_EVENT_LEFT_MOUSE_DRAGGED,
                K_CG_EVENT_LEFT_MOUSE_UP,
                K_CG_MOUSE_BUTTON_LEFT,
            ),
            MouseButton::Right => (
                K_CG_EVENT_RIGHT_MOUSE_DOWN,
                K_CG_EVENT_RIGHT_MOUSE_DRAGGED,
                K_CG_EVENT_RIGHT_MOUSE_UP,
                K_CG_MOUSE_BUTTON_RIGHT,
            ),
            MouseButton::Middle => (
                K_CG_EVENT_OTHER_MOUSE_DOWN,
                K_CG_EVENT_OTHER_MOUSE_DRAGGED,
                K_CG_EVENT_OTHER_MOUSE_UP,
                K_CG_MOUSE_BUTTON_CENTER,
            ),
        };
        post_mouse_event(down_ty, CGPoint { x: sx, y: sy }, cg_btn, 1, 0)?;
        let steps = 12usize;
        let mut last_pt = CGPoint { x: sx, y: sy };
        for i in 1..=steps {
            if should_abort() || is_cursor_in_abort_corner() {
                let _ = post_mouse_event(up_ty, last_pt, cg_btn, 1, 0);
                anyhow::bail!("Aborted during mouse drag.");
            }
            let t = i as f64 / steps as f64;
            let pt = CGPoint {
                x: sx + (ex - sx) * t,
                y: sy + (ey - sy) * t,
            };
            post_mouse_event(drag_ty, pt, cg_btn, 1, 0)?;
            last_pt = pt;
            thread::sleep(Duration::from_millis(12));
        }
        post_mouse_event(up_ty, CGPoint { x: ex, y: ey }, cg_btn, 1, 0)
    }

    pub fn send_mouse_scroll(x: i32, y: i32, delta_x: i32, delta_y: i32) -> anyhow::Result<()> {
        ensure_accessibility_permission()?;
        send_mouse_move(x, y)?;
        unsafe {
            let src = CGEventSourceCreate(K_CG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE);
            let _src_guard = CfGuard(src);
            // Non-variadic CGEventCreateScrollWheelEvent2 avoids arm64 variadic ABI UB.
            // Negate delta_y to align scroll direction with Web / Windows conventions.
            let ev = CGEventCreateScrollWheelEvent2(
                src,
                K_CG_SCROLL_EVENT_UNIT_PIXEL,
                2,
                delta_y.saturating_neg(),
                delta_x,
                0,
            );
            if ev.is_null() {
                anyhow::bail!("CGEventCreateScrollWheelEvent2 returned null");
            }
            let _ev_guard = CfGuard(ev as CFTypeRef);
            CGEventPost(K_CG_HID_EVENT_TAP, ev);
        }
        Ok(())
    }

    fn post_virtual_key_tap(src: CGEventSourceRef, keycode: u16) -> anyhow::Result<()> {
        unsafe {
            let down = CGEventCreateKeyboardEvent(src, keycode, 1);
            let up = CGEventCreateKeyboardEvent(src, keycode, 0);
            if down.is_null() || up.is_null() {
                if !down.is_null() {
                    CFRelease(down as CFTypeRef);
                }
                if !up.is_null() {
                    CFRelease(up as CFTypeRef);
                }
                anyhow::bail!("CGEventCreateKeyboardEvent returned null");
            }
            CGEventPost(K_CG_HID_EVENT_TAP, down);
            CGEventPost(K_CG_HID_EVENT_TAP, up);
            CFRelease(down as CFTypeRef);
            CFRelease(up as CFTypeRef);
        }
        Ok(())
    }

    fn post_unicode_segment<F>(
        src: CGEventSourceRef,
        segment: &str,
        should_abort: &mut F,
    ) -> anyhow::Result<()>
    where
        F: FnMut() -> bool,
    {
        if segment.is_empty() {
            return Ok(());
        }
        for chunk in chunk_utf16_preserving_surrogates(segment, 20) {
            if should_abort() || is_cursor_in_abort_corner() {
                anyhow::bail!("Aborted during unicode typing.");
            }
            unsafe {
                let down = CGEventCreateKeyboardEvent(src, 0, 1);
                let up = CGEventCreateKeyboardEvent(src, 0, 0);
                if down.is_null() || up.is_null() {
                    if !down.is_null() {
                        CFRelease(down as CFTypeRef);
                    }
                    if !up.is_null() {
                        CFRelease(up as CFTypeRef);
                    }
                    anyhow::bail!("CGEventCreateKeyboardEvent returned null");
                }
                // Attach Unicode payload ONLY to key_down so apps never duplicate typed text.
                CGEventKeyboardSetUnicodeString(down, chunk.len(), chunk.as_ptr());
                CGEventPost(K_CG_HID_EVENT_TAP, down);
                CGEventPost(K_CG_HID_EVENT_TAP, up);
                CFRelease(down as CFTypeRef);
                CFRelease(up as CFTypeRef);
            }
            thread::sleep(Duration::from_millis(8));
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
        ensure_accessibility_permission()?;
        let src = unsafe { CGEventSourceCreate(K_CG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE) };
        let _src_guard = CfGuard(src);

        let mut segment = String::new();
        for ch in text.chars() {
            match ch {
                '\r' => continue,
                '\n' => {
                    post_unicode_segment(src, &segment, &mut should_abort)?;
                    segment.clear();
                    if should_abort() || is_cursor_in_abort_corner() {
                        anyhow::bail!("Aborted during unicode typing.");
                    }
                    post_virtual_key_tap(src, 0x24)?; // Return
                    thread::sleep(Duration::from_millis(8));
                }
                '\t' => {
                    post_unicode_segment(src, &segment, &mut should_abort)?;
                    segment.clear();
                    if should_abort() || is_cursor_in_abort_corner() {
                        anyhow::bail!("Aborted during unicode typing.");
                    }
                    post_virtual_key_tap(src, 0x30)?; // Tab
                    thread::sleep(Duration::from_millis(8));
                }
                _ => segment.push(ch),
            }
        }
        post_unicode_segment(src, &segment, &mut should_abort)?;

        if submit {
            if should_abort() || is_cursor_in_abort_corner() {
                anyhow::bail!("Aborted during unicode typing.");
            }
            post_virtual_key_tap(src, 0x24)?;
        }
        Ok(())
    }

    pub fn send_key_combo(parsed: &ParsedKeyCombo) -> anyhow::Result<()> {
        ensure_accessibility_permission()?;
        let Some(keycode) = win32_vk_to_macos_keycode(parsed.key) else {
            anyhow::bail!("Unsupported macOS keycode for '{}'.", parsed.canonical);
        };
        let flags = win32_modifiers_to_cg_flags(&parsed.modifiers);
        unsafe {
            let src = CGEventSourceCreate(K_CG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE);
            let _src_guard = CfGuard(src);
            let down = CGEventCreateKeyboardEvent(src, keycode, 1);
            let up = CGEventCreateKeyboardEvent(src, keycode, 0);
            if down.is_null() || up.is_null() {
                if !down.is_null() {
                    CFRelease(down as CFTypeRef);
                }
                if !up.is_null() {
                    CFRelease(up as CFTypeRef);
                }
                anyhow::bail!("CGEventCreateKeyboardEvent returned null");
            }
            if flags != 0 {
                CGEventSetFlags(down, flags);
                CGEventSetFlags(up, flags);
            }
            CGEventPost(K_CG_HID_EVENT_TAP, down);
            thread::sleep(Duration::from_millis(12));
            CGEventPost(K_CG_HID_EVENT_TAP, up);
            CFRelease(down as CFTypeRef);
            CFRelease(up as CFTypeRef);
        }
        Ok(())
    }
}
