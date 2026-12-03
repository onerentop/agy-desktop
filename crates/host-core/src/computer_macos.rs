//! macOS native guarded Computer Use implementation.
//!
//! Cross-platform pure-Rust helpers (Retina coordinate mapping, AXRole normalization,
//! macOS virtual keycode / modifier flag mapping, window owner normalization, and TCC
//! permission status DTOs) are compiled and tested on all platforms.
//!
//! On `target_os = "macos"`, native CoreFoundation / CoreGraphics / ApplicationServices
//! C ABI bindings provide TCC permission checks, display metrics, corner-abort detection,
//! window enumeration/focus, fast BGRA screen/window capture + settle detection,
//! pointerless AXUIElement tree inspection & actions, and CGEvent keyboard/mouse injection.

use crate::computer_native::{
    ComputerRect, VK_BACK_CODE, VK_CONTROL_CODE, VK_DELETE_CODE, VK_DOWN_CODE, VK_END_CODE,
    VK_ESCAPE_CODE, VK_F1_CODE, VK_HOME_CODE, VK_LEFT_CODE, VK_LWIN_CODE, VK_MENU_CODE,
    VK_NEXT_CODE, VK_OEM_1_CODE, VK_OEM_2_CODE, VK_OEM_3_CODE, VK_OEM_4_CODE, VK_OEM_5_CODE,
    VK_OEM_6_CODE, VK_OEM_7_CODE, VK_OEM_COMMA_CODE, VK_OEM_MINUS_CODE, VK_OEM_PERIOD_CODE,
    VK_OEM_PLUS_CODE, VK_PRIOR_CODE, VK_RETURN_CODE, VK_RIGHT_CODE, VK_SHIFT_CODE, VK_SPACE_CODE,
    VK_TAB_CODE, VK_UP_CODE,
};
use serde::{Deserialize, Serialize};

/// Real-time macOS TCC permission status for Computer Use.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacOsPermissionStatus {
    pub screen_recording: bool,
    pub accessibility: bool,
}

/// CoreGraphics `CGEventFlags` bitmasks (stable macOS ABI constants).
pub const CG_EVENT_FLAG_SHIFT: u64 = 0x0002_0000;
pub const CG_EVENT_FLAG_CONTROL: u64 = 0x0004_0000;
pub const CG_EVENT_FLAG_ALTERNATE: u64 = 0x0008_0000; // Option / Alt
pub const CG_EVENT_FLAG_COMMAND: u64 = 0x0010_0000; // Command / Meta

/// Safe bidirectional mapper between physical pixel coordinates and macOS logical point
/// coordinates (Retina `scale_factor` + multi-display virtual origin + bounds clamping).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MacOsCoordinateMapper {
    pub origin_x: f64,
    pub origin_y: f64,
    pub logical_width: f64,
    pub logical_height: f64,
    pub scale_factor: f64,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
impl MacOsCoordinateMapper {
    pub fn new(
        origin_x: f64,
        origin_y: f64,
        logical_width: f64,
        logical_height: f64,
        scale_factor: f64,
    ) -> Self {
        let safe_scale = if scale_factor.is_finite() && scale_factor >= 0.5 {
            scale_factor
        } else {
            1.0
        };
        let safe_w = if logical_width.is_finite() && logical_width > 0.0 {
            logical_width
        } else {
            0.0
        };
        let safe_h = if logical_height.is_finite() && logical_height > 0.0 {
            logical_height
        } else {
            0.0
        };
        Self {
            origin_x: if origin_x.is_finite() { origin_x } else { 0.0 },
            origin_y: if origin_y.is_finite() { origin_y } else { 0.0 },
            logical_width: safe_w,
            logical_height: safe_h,
            scale_factor: safe_scale,
        }
    }

    /// Converts physical pixel coordinates into clamped macOS logical point coordinates.
    pub fn physical_to_logical(&self, px_x: i32, px_y: i32) -> (f64, f64) {
        let raw_x = (px_x as f64) / self.scale_factor;
        let raw_y = (px_y as f64) / self.scale_factor;
        let x = if self.logical_width > 0.0 {
            let max_x = self.origin_x + (self.logical_width - 1.0).max(0.0);
            raw_x.clamp(self.origin_x, max_x)
        } else {
            raw_x
        };
        let y = if self.logical_height > 0.0 {
            let max_y = self.origin_y + (self.logical_height - 1.0).max(0.0);
            raw_y.clamp(self.origin_y, max_y)
        } else {
            raw_y
        };
        (x, y)
    }

    /// Converts macOS logical point coordinates into rounded physical pixel coordinates.
    pub fn logical_to_physical(&self, pt_x: f64, pt_y: f64) -> (i32, i32) {
        let px_x = (pt_x * self.scale_factor).round() as i32;
        let px_y = (pt_y * self.scale_factor).round() as i32;
        (px_x, px_y)
    }

    /// Converts a macOS logical-point rectangle into a physical-pixel `ComputerRect`.
    pub fn logical_rect_to_physical(
        &self,
        left: f64,
        top: f64,
        width: f64,
        height: f64,
    ) -> ComputerRect {
        let (px_left, px_top) = self.logical_to_physical(left, top);
        let px_w = (width.max(0.0) * self.scale_factor).round() as i32;
        let px_h = (height.max(0.0) * self.scale_factor).round() as i32;
        ComputerRect {
            left: px_left,
            top: px_top,
            width: px_w,
            height: px_h,
        }
    }

    /// Converts a physical-pixel `ComputerRect` into a macOS logical-point rectangle `(x, y, w, h)`.
    #[allow(dead_code)]
    pub fn physical_rect_to_logical(&self, rect: ComputerRect) -> (f64, f64, f64, f64) {
        let (x, y) = self.physical_to_logical(rect.left, rect.top);
        let w = (rect.width.max(0) as f64) / self.scale_factor;
        let h = (rect.height.max(0) as f64) / self.scale_factor;
        (x, y, w, h)
    }
}

/// Maps macOS Accessibility `AXRole` strings onto the canonical UIA-aligned `control_type` names.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn normalize_ax_role(ax_role: &str) -> &'static str {
    match ax_role.trim() {
        "AXButton" => "Button",
        "AXTextField" | "AXSearchField" => "Edit",
        "AXTextArea" => "Document",
        "AXLink" => "Hyperlink",
        "AXCheckBox" => "CheckBox",
        "AXRadioButton" => "RadioButton",
        "AXPopUpButton" | "AXComboBox" | "AXMenuButton" => "ComboBox",
        "AXMenuItem" => "MenuItem",
        "AXMenu" => "Menu",
        "AXMenuBar" => "MenuBar",
        "AXTab" | "AXTabButton" => "TabItem",
        "AXTabGroup" => "Tab",
        "AXStaticText" => "Text",
        "AXSlider" => "Slider",
        "AXIncrementor" => "Spinner",
        "AXProgressIndicator" => "ProgressBar",
        "AXList" | "AXOutline" => "List",
        "AXRow" | "AXCell" => "ListItem",
        "AXTable" => "Table",
        "AXToolbar" => "ToolBar",
        "AXGroup" | "AXSplitGroup" | "AXScrollArea" => "Group",
        "AXWindow" | "AXSheet" => "Window",
        "AXImage" => "Image",
        "AXScrollBar" => "ScrollBar",
        "AXSeparator" | "AXSplitter" => "Separator",
        _ => "Control",
    }
}

/// Returns true if the macOS `AXRole` represents an interactive control worth targeting.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn is_ax_interactive_role(ax_role: &str) -> bool {
    matches!(
        ax_role.trim(),
        "AXButton"
            | "AXTextField"
            | "AXSearchField"
            | "AXTextArea"
            | "AXLink"
            | "AXCheckBox"
            | "AXRadioButton"
            | "AXPopUpButton"
            | "AXComboBox"
            | "AXMenuButton"
            | "AXMenuItem"
            | "AXTab"
            | "AXTabButton"
            | "AXSlider"
            | "AXIncrementor"
            | "AXRow"
            | "AXCell"
    )
}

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

// ============================================================================
// macOS Native CoreFoundation / CoreGraphics / ApplicationServices FFI
// ============================================================================

#[cfg(target_os = "macos")]
pub mod native {
    use super::{
        chunk_utf16_preserving_surrogates, is_ax_interactive_role, normalize_ax_role,
        parse_macos_window_owner, win32_modifiers_to_cg_flags, win32_vk_to_macos_keycode,
        MacOsCoordinateMapper, MacOsPermissionStatus,
    };
    use crate::computer_native::{
        compute_luma_frame_diff, is_blank_viewport_luma, is_corner_abort_point,
        is_loading_window_title, ComputerDisplayMetrics, ComputerRect, ComputerWindowInfo,
        MouseButton, NativeFastCapture, ParsedKeyCombo, ScreenSettleResult,
    };
    use crate::computer_uia::{
        is_meaningful_ui_node, node_matches_query, sanitize_ui_value_preview, CachedUiTarget,
        ComputerUiNode, ComputerUiTreeSnapshot, UiInvokeAction,
    };
    use std::collections::{HashMap, VecDeque};
    use std::ffi::{c_char, c_void, CStr};
    use std::thread;
    use std::time::{Duration, Instant};

    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFNumberRef = *const c_void;
    type CFBooleanRef = *const c_void;
    type CFURLRef = *const c_void;
    type CFBundleRef = *const c_void;
    type CFIndex = isize;
    type CGDirectDisplayID = u32;
    type CGWindowID = u32;
    type CGImageRef = *const c_void;
    type CGContextRef = *mut c_void;
    type CGColorSpaceRef = *const c_void;
    type CGDisplayModeRef = *const c_void;
    type CGEventRef = *mut c_void;
    type CGEventSourceRef = *const c_void;
    type AXUIElementRef = *const c_void;
    type AXValueRef = *const c_void;
    type AXError = i32;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CF_NUMBER_SINT32_TYPE: i32 = 3;
    const K_CF_NUMBER_SINT64_TYPE: i32 = 4;
    const K_CF_NUMBER_FLOAT64_TYPE: i32 = 6;
    const MAX_CF_STRING_BYTES: usize = 1_048_576;

    const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1 << 0;
    const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;
    const K_CG_WINDOW_LIST_OPTION_INCLUDING_WINDOW: u32 = 1 << 3;
    const K_CG_WINDOW_IMAGE_BOUNDS_IGNORE_FRAMING: u32 = 1 << 0;

    const K_CG_HID_EVENT_TAP: u32 = 0;
    const K_CG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE: i32 = 1;

    const K_CG_EVENT_LEFT_MOUSE_DOWN: u32 = 1;
    const K_CG_EVENT_LEFT_MOUSE_UP: u32 = 2;
    const K_CG_EVENT_RIGHT_MOUSE_DOWN: u32 = 3;
    const K_CG_EVENT_RIGHT_MOUSE_UP: u32 = 4;
    const K_CG_EVENT_MOUSE_MOVED: u32 = 5;
    const K_CG_EVENT_LEFT_MOUSE_DRAGGED: u32 = 6;
    const K_CG_EVENT_RIGHT_MOUSE_DRAGGED: u32 = 7;
    const K_CG_EVENT_OTHER_MOUSE_DOWN: u32 = 25;
    const K_CG_EVENT_OTHER_MOUSE_UP: u32 = 26;
    const K_CG_EVENT_OTHER_MOUSE_DRAGGED: u32 = 27;

    const K_CG_MOUSE_BUTTON_LEFT: u32 = 0;
    const K_CG_MOUSE_BUTTON_RIGHT: u32 = 1;
    const K_CG_MOUSE_BUTTON_CENTER: u32 = 2;
    const K_CG_MOUSE_EVENT_CLICK_STATE: u32 = 1;
    const K_CG_SCROLL_EVENT_UNIT_PIXEL: u32 = 0;

    const K_CG_IMAGE_ALPHA_PREMULTIPLIED_FIRST: u32 = 2;
    const K_CG_BITMAP_BYTE_ORDER_32_LITTLE: u32 = 2 << 12;

    const K_AX_ERROR_SUCCESS: AXError = 0;
    const K_AX_VALUE_CGPOINT_TYPE: u32 = 1;
    const K_AX_VALUE_CGSIZE_TYPE: u32 = 2;

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    struct CFRange {
        location: CFIndex,
        length: CFIndex,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    extern "C" {
        fn proc_pidpath(pid: i32, buffer: *mut c_void, buffersize: u32) -> i32;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: CFBooleanRef;
        fn CFRetain(cf: CFTypeRef) -> CFTypeRef;
        fn CFRelease(cf: CFTypeRef);
        fn CFArrayGetCount(the_array: CFArrayRef) -> CFIndex;
        fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: CFIndex) -> *const c_void;
        fn CFDictionaryGetValue(the_dict: CFDictionaryRef, key: *const c_void) -> *const c_void;
        fn CFStringCreateWithBytes(
            alloc: CFTypeRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFStringGetLength(the_string: CFStringRef) -> CFIndex;
        fn CFStringGetMaximumSizeForEncoding(length: CFIndex, encoding: u32) -> CFIndex;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: CFIndex,
            encoding: u32,
        ) -> u8;
        fn CFStringGetBytes(
            the_string: CFStringRef,
            range: CFRange,
            encoding: u32,
            loss_byte: u8,
            is_external_representation: u8,
            buffer: *mut u8,
            max_buf_len: CFIndex,
            used_buf_len: *mut CFIndex,
        ) -> CFIndex;
        fn CFNumberGetValue(
            number: CFNumberRef,
            the_type: i32,
            value_ptr: *mut c_void,
        ) -> u8;
        fn CFBooleanGetValue(boolean: CFBooleanRef) -> u8;
        fn CFGetTypeID(cf: CFTypeRef) -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFArrayGetTypeID() -> usize;
        fn CFBooleanGetTypeID() -> usize;
        fn CFNumberGetTypeID() -> usize;
        fn CFDictionaryGetTypeID() -> usize;
        fn CFURLCreateFromFileSystemRepresentation(
            alloc: CFTypeRef,
            buffer: *const u8,
            buf_len: CFIndex,
            is_directory: u8,
        ) -> CFURLRef;
        fn CFBundleCreate(alloc: CFTypeRef, bundle_url: CFURLRef) -> CFBundleRef;
        fn CFBundleGetIdentifier(bundle: CFBundleRef) -> CFStringRef;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> u8;
        fn CGMainDisplayID() -> CGDirectDisplayID;
        fn CGGetActiveDisplayList(
            max_displays: u32,
            active_displays: *mut CGDirectDisplayID,
            display_count: *mut u32,
        ) -> i32;
        fn CGDisplayBounds(display: CGDirectDisplayID) -> CGRect;
        fn CGDisplayCopyDisplayMode(display: CGDirectDisplayID) -> CGDisplayModeRef;
        fn CGDisplayModeGetPixelWidth(mode: CGDisplayModeRef) -> usize;
        fn CGDisplayModeRelease(mode: CGDisplayModeRef);

        fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: CGWindowID) -> CFArrayRef;
        fn CGRectMakeWithDictionaryRepresentation(
            dict: CFDictionaryRef,
            rect: *mut CGRect,
        ) -> u8;

        fn CGDisplayCreateImageForRect(display: CGDirectDisplayID, rect: CGRect) -> CGImageRef;
        fn CGWindowListCreateImage(
            screen_bounds: CGRect,
            list_option: u32,
            window_id: CGWindowID,
            image_option: u32,
        ) -> CGImageRef;
        fn CGImageRelease(image: CGImageRef);
        fn CGImageGetWidth(image: CGImageRef) -> usize;
        fn CGImageGetHeight(image: CGImageRef) -> usize;

        fn CGColorSpaceCreateDeviceRGB() -> CGColorSpaceRef;
        fn CGColorSpaceRelease(space: CGColorSpaceRef);
        fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: CGColorSpaceRef,
            bitmap_info: u32,
        ) -> CGContextRef;
        fn CGContextDrawImage(c: CGContextRef, rect: CGRect, image: CGImageRef);
        fn CGContextRelease(c: CGContextRef);

        fn CGEventSourceCreate(state_id: i32) -> CGEventSourceRef;
        fn CGEventCreate(source: CGEventSourceRef) -> CGEventRef;
        fn CGEventGetLocation(event: CGEventRef) -> CGPoint;
        fn CGEventCreateMouseEvent(
            source: CGEventSourceRef,
            mouse_type: u32,
            mouse_cursor_position: CGPoint,
            mouse_button: u32,
        ) -> CGEventRef;
        fn CGEventCreateScrollWheelEvent2(
            source: CGEventSourceRef,
            units: u32,
            wheel_count: u32,
            wheel1: i32,
            wheel2: i32,
            wheel3: i32,
        ) -> CGEventRef;
        fn CGEventCreateKeyboardEvent(
            source: CGEventSourceRef,
            virtual_key: u16,
            key_down: u8,
        ) -> CGEventRef;
        fn CGEventKeyboardSetUnicodeString(
            event: CGEventRef,
            string_length: usize,
            unicode_string: *const u16,
        );
        fn CGEventSetFlags(event: CGEventRef, flags: u64);
        fn CGEventSetIntegerValueField(event: CGEventRef, field: u32, value: i64);
        fn CGEventPost(tap: u32, event: CGEventRef);
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> u8;
        fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> AXError;
        fn AXUIElementSetAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: CFTypeRef,
        ) -> AXError;
        fn AXUIElementPerformAction(element: AXUIElementRef, action: CFStringRef) -> AXError;
        fn AXValueGetTypeID() -> usize;
        fn AXValueGetValue(value: AXValueRef, the_type: u32, value_ptr: *mut c_void) -> u8;
    }

    struct CfGuard(CFTypeRef);
    impl Drop for CfGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn cf_string(s: &str) -> CFStringRef {
        unsafe {
            CFStringCreateWithBytes(
                std::ptr::null(),
                s.as_ptr(),
                s.len() as CFIndex,
                K_CF_STRING_ENCODING_UTF8,
                0,
            )
        }
    }

    fn cf_string_to_rust(cf: CFStringRef) -> Option<String> {
        if cf.is_null() {
            return None;
        }
        unsafe {
            if CFGetTypeID(cf) != CFStringGetTypeID() {
                return None;
            }
            let len = CFStringGetLength(cf);
            if len <= 0 {
                return Some(String::new());
            }
            let raw_max = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8);
            // Handle kCFNotFound (< 0) or oversized strings by safely reading a bounded UTF-8 prefix.
            if raw_max < 0 || (raw_max as usize) >= MAX_CF_STRING_BYTES {
                let mut buf = vec![0u8; MAX_CF_STRING_BYTES];
                let mut used: CFIndex = 0;
                let converted = CFStringGetBytes(
                    cf,
                    CFRange {
                        location: 0,
                        length: len,
                    },
                    K_CF_STRING_ENCODING_UTF8,
                    0,
                    0,
                    buf.as_mut_ptr(),
                    MAX_CF_STRING_BYTES as CFIndex,
                    &mut used,
                );
                if converted <= 0 || used <= 0 {
                    return Some(String::new());
                }
                let used_len = (used as usize).min(buf.len());
                return Some(String::from_utf8_lossy(&buf[..used_len]).into_owned());
            }
            let buf_size = (raw_max as usize) + 1;
            let mut buf = vec![0u8; buf_size];
            if CFStringGetCString(
                cf,
                buf.as_mut_ptr() as *mut c_char,
                buf_size as CFIndex,
                K_CF_STRING_ENCODING_UTF8,
            ) != 0
            {
                let cstr = CStr::from_ptr(buf.as_ptr() as *const c_char);
                return Some(cstr.to_string_lossy().into_owned());
            }
            None
        }
    }

    fn cf_dict_get_string(dict: CFDictionaryRef, key: &str) -> Option<String> {
        let k = CfGuard(cf_string(key));
        if k.0.is_null() {
            return None;
        }
        let val = unsafe { CFDictionaryGetValue(dict, k.0) };
        cf_string_to_rust(val)
    }

    fn cf_dict_get_i64(dict: CFDictionaryRef, key: &str) -> Option<i64> {
        let k = CfGuard(cf_string(key));
        if k.0.is_null() {
            return None;
        }
        let val = unsafe { CFDictionaryGetValue(dict, k.0) };
        if val.is_null() {
            return None;
        }
        if unsafe { CFGetTypeID(val) != CFNumberGetTypeID() } {
            return None;
        }
        let mut out: i64 = 0;
        let ok = unsafe {
            CFNumberGetValue(
                val,
                K_CF_NUMBER_SINT64_TYPE,
                (&mut out as *mut i64) as *mut c_void,
            ) != 0
        };
        if ok {
            return Some(out);
        }
        let mut out32: i32 = 0;
        let ok32 = unsafe {
            CFNumberGetValue(
                val,
                K_CF_NUMBER_SINT32_TYPE,
                (&mut out32 as *mut i32) as *mut c_void,
            ) != 0
        };
        if ok32 {
            return Some(out32 as i64);
        }
        let mut out_f64: f64 = 0.0;
        let ok_f64 = unsafe {
            CFNumberGetValue(
                val,
                K_CF_NUMBER_FLOAT64_TYPE,
                (&mut out_f64 as *mut f64) as *mut c_void,
            ) != 0
        };
        if ok_f64 {
            return Some(out_f64 as i64);
        }
        None
    }

    fn cf_dict_get_rect(dict: CFDictionaryRef, key: &str) -> Option<CGRect> {
        let k = CfGuard(cf_string(key));
        if k.0.is_null() {
            return None;
        }
        let val = unsafe { CFDictionaryGetValue(dict, k.0) };
        if val.is_null() {
            return None;
        }
        if unsafe { CFGetTypeID(val) != CFDictionaryGetTypeID() } {
            return None;
        }
        let mut rect = CGRect::default();
        if unsafe { CGRectMakeWithDictionaryRepresentation(val, &mut rect) != 0 } {
            Some(rect)
        } else {
            None
        }
    }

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

    fn ensure_accessibility_permission() -> anyhow::Result<()> {
        let perms = check_macos_permissions();
        if !perms.accessibility {
            anyhow::bail!(
                "MACOS_PERMISSION_REQUIRED: Accessibility permission is required for macOS Computer Use. Grant access to AGY Desktop in System Settings -> Privacy & Security -> Accessibility."
            );
        }
        Ok(())
    }

    fn ensure_screen_recording_permission() -> anyhow::Result<()> {
        let perms = check_macos_permissions();
        if !perms.screen_recording {
            anyhow::bail!(
                "MACOS_PERMISSION_REQUIRED: Screen Recording permission is required for macOS screen capture. Grant access to AGY Desktop in System Settings -> Privacy & Security -> Screen & System Audio Recording."
            );
        }
        Ok(())
    }

    fn display_scale(display: CGDirectDisplayID, bounds: CGRect) -> f64 {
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

    fn primary_scale_and_mapper() -> (f64, MacOsCoordinateMapper, CGRect) {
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
        enumerate_windows_with_ids().into_iter().next().map(|e| e.info)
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

    // --- CGEvent Native Mouse & Keyboard Input ---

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

    // --- AXUIElement Pointerless UI Tree & Actions ---

    fn ax_copy_attr(el: AXUIElementRef, attr: &str) -> Option<CFTypeRef> {
        let k = CfGuard(cf_string(attr));
        if k.0.is_null() {
            return None;
        }
        let mut out: CFTypeRef = std::ptr::null();
        let err = unsafe { AXUIElementCopyAttributeValue(el, k.0, &mut out) };
        if err == K_AX_ERROR_SUCCESS && !out.is_null() {
            Some(out)
        } else {
            None
        }
    }

    fn ax_get_string(el: AXUIElementRef, attr: &str) -> Option<String> {
        let raw = ax_copy_attr(el, attr)?;
        let _g = CfGuard(raw);
        cf_string_to_rust(raw)
    }

    fn ax_get_bool(el: AXUIElementRef, attr: &str) -> Option<bool> {
        let raw = ax_copy_attr(el, attr)?;
        let _g = CfGuard(raw);
        unsafe {
            if CFGetTypeID(raw) == CFBooleanGetTypeID() {
                Some(CFBooleanGetValue(raw) != 0)
            } else {
                None
            }
        }
    }

    fn ax_get_rect(el: AXUIElementRef, mapper: &MacOsCoordinateMapper) -> ComputerRect {
        let mut pos = CGPoint::default();
        let mut size = CGSize::default();
        if let Some(raw_pos) = ax_copy_attr(el, "AXPosition") {
            let _g = CfGuard(raw_pos);
            unsafe {
                if CFGetTypeID(raw_pos) == AXValueGetTypeID() {
                    let _ = AXValueGetValue(
                        raw_pos,
                        K_AX_VALUE_CGPOINT_TYPE,
                        (&mut pos as *mut CGPoint) as *mut c_void,
                    );
                }
            }
        }
        if let Some(raw_size) = ax_copy_attr(el, "AXSize") {
            let _g = CfGuard(raw_size);
            unsafe {
                if CFGetTypeID(raw_size) == AXValueGetTypeID() {
                    let _ = AXValueGetValue(
                        raw_size,
                        K_AX_VALUE_CGSIZE_TYPE,
                        (&mut size as *mut CGSize) as *mut c_void,
                    );
                }
            }
        }
        mapper.logical_rect_to_physical(pos.x, pos.y, size.width, size.height)
    }

    fn ax_read_display_name(el: AXUIElementRef) -> String {
        ax_get_string(el, "AXTitle")
            .filter(|s| !s.trim().is_empty())
            .or_else(|| ax_get_string(el, "AXDescription").filter(|s| !s.trim().is_empty()))
            .or_else(|| ax_get_string(el, "AXHelp").filter(|s| !s.trim().is_empty()))
            .unwrap_or_default()
    }

    fn ax_find_window_for_target(
        app: AXUIElementRef,
        target: &ComputerWindowInfo,
        mapper: &MacOsCoordinateMapper,
    ) -> Option<AXUIElementRef> {
        let wins_val = ax_copy_attr(app, "AXWindows")?;
        let _wins_guard = CfGuard(wins_val);
        unsafe {
            if CFGetTypeID(wins_val) != CFArrayGetTypeID() {
                return None;
            }
            let count = CFArrayGetCount(wins_val);
            let mut best: Option<(i32, AXUIElementRef)> = None;
            let target_title = target.title.trim();
            for i in 0..count {
                let win_el = CFArrayGetValueAtIndex(wins_val, i) as AXUIElementRef;
                if win_el.is_null() {
                    continue;
                }
                let mut score = 0i32;
                let win_title = ax_get_string(win_el, "AXTitle").unwrap_or_default();
                let win_title_trimmed = win_title.trim();
                if !target_title.is_empty() && !win_title_trimmed.is_empty() {
                    if win_title_trimmed == target_title {
                        score += 100;
                    } else if win_title_trimmed.contains(target_title)
                        || target_title.contains(win_title_trimmed)
                    {
                        score += 50;
                    }
                }
                let r = ax_get_rect(win_el, mapper);
                if r.width > 0 && r.height > 0 && target.rect.width > 0 && target.rect.height > 0 {
                    let dx = (r.left - target.rect.left).abs();
                    let dy = (r.top - target.rect.top).abs();
                    let dw = (r.width - target.rect.width).abs();
                    let dh = (r.height - target.rect.height).abs();
                    if dx <= 8 && dy <= 8 && dw <= 8 && dh <= 8 {
                        score += 90;
                    } else if dx <= 32 && dy <= 32 && dw <= 32 && dh <= 32 {
                        score += 40;
                    }
                }
                if score > best.map(|(s, _)| s).unwrap_or(0) {
                    best = Some((score, win_el));
                }
            }
            best.map(|(_, el)| CFRetain(el))
        }
    }

    fn ax_patterns_for_role(ax_role: &str) -> Vec<String> {
        match ax_role {
            "AXButton" | "AXLink" | "AXMenuItem" | "AXTab" | "AXTabButton" => {
                vec!["invoke".to_string()]
            }
            "AXCheckBox" | "AXRadioButton" => vec!["toggle".to_string(), "invoke".to_string()],
            "AXPopUpButton" | "AXComboBox" | "AXMenuButton" => {
                vec!["expand".to_string(), "invoke".to_string()]
            }
            "AXTextField" | "AXSearchField" | "AXTextArea" => vec!["value".to_string()],
            "AXRow" | "AXCell" => vec!["select".to_string(), "invoke".to_string()],
            _ => Vec::new(),
        }
    }

    fn ax_root_window_for_target(
        pid: u32,
        target: Option<&ComputerWindowInfo>,
        mapper: &MacOsCoordinateMapper,
    ) -> anyhow::Result<AXUIElementRef> {
        let app = unsafe { AXUIElementCreateApplication(pid as i32) };
        if app.is_null() {
            anyhow::bail!("AXUIElementCreateApplication returned null for pid {pid}");
        }
        if let Some(win_info) = target {
            if let Some(matched) = ax_find_window_for_target(app, win_info, mapper) {
                unsafe { CFRelease(app) };
                return Ok(matched);
            }
        }
        if let Some(focused) = ax_copy_attr(app, "AXFocusedWindow") {
            unsafe { CFRelease(app) };
            return Ok(focused);
        }
        if let Some(main_win) = ax_copy_attr(app, "AXMainWindow") {
            unsafe { CFRelease(app) };
            return Ok(main_win);
        }
        Ok(app)
    }

    pub fn capture_window_ui_tree(
        hwnd_raw: isize,
        window: ComputerWindowInfo,
        max_depth: u32,
        max_nodes: usize,
        query: Option<&str>,
    ) -> anyhow::Result<(ComputerUiTreeSnapshot, Vec<CachedUiTarget>)> {
        ensure_accessibility_permission()?;
        let started = Instant::now();
        let (_, mapper, _) = primary_scale_and_mapper();
        let resolved_target = inspect_hwnd_raw(hwnd_raw).unwrap_or_else(|| window.clone());
        let root = ax_root_window_for_target(window.pid, Some(&resolved_target), &mapper)?;
        let query_lower = query.unwrap_or("").trim().to_ascii_lowercase();

        let mut queue: VecDeque<(AXUIElementRef, u32, Vec<i32>)> = VecDeque::new();
        queue.push_back((root, 0, Vec::new()));

        let mut nodes = Vec::new();
        let mut cached = Vec::new();
        let mut total_visited = 0u32;
        let mut truncated = false;
        const MAX_VISITED: u32 = 1500;

        while let Some((el, depth, path)) = queue.pop_front() {
            total_visited += 1;
            if total_visited > MAX_VISITED || nodes.len() >= max_nodes {
                truncated = true;
                unsafe { CFRelease(el) };
                break;
            }

            let ax_role = ax_get_string(el, "AXRole").unwrap_or_default();
            let subrole = ax_get_string(el, "AXSubrole");
            let control_type = normalize_ax_role(&ax_role).to_string();
            let title = ax_read_display_name(el);
            let identifier = ax_get_string(el, "AXIdentifier").filter(|s| !s.trim().is_empty());
            let is_enabled = ax_get_bool(el, "AXEnabled").unwrap_or(true);
            let has_focus = ax_get_bool(el, "AXFocused").unwrap_or(false);
            let is_password = subrole
                .as_deref()
                .map(|s| s == "AXSecureTextField")
                .unwrap_or(false);
            let raw_val = ax_get_string(el, "AXValue").unwrap_or_default();
            let value_preview = sanitize_ui_value_preview(&raw_val, is_password);
            let rect = ax_get_rect(el, &mapper);
            let patterns = ax_patterns_for_role(&ax_role);

            let meaningful = is_ax_interactive_role(&ax_role)
                || is_meaningful_ui_node(
                    &control_type,
                    &title,
                    identifier.as_deref(),
                    &patterns,
                    depth,
                );
            if depth > 0
                && meaningful
                && node_matches_query(
                    &query_lower,
                    &control_type,
                    &title,
                    identifier.as_deref(),
                    Some(&ax_role),
                )
            {
                let ref_id = format!("u{}", nodes.len() + 1);
                let node = ComputerUiNode {
                    ref_id,
                    control_type,
                    name: title,
                    automation_id: identifier,
                    class_name: if ax_role.is_empty() {
                        None
                    } else {
                        Some(ax_role)
                    },
                    is_enabled,
                    is_offscreen: rect.width <= 0 || rect.height <= 0,
                    has_keyboard_focus: has_focus,
                    is_password,
                    value_preview,
                    rect,
                    patterns,
                    depth,
                };
                cached.push(CachedUiTarget {
                    hwnd_raw,
                    window_pid: window.pid,
                    runtime_id: path.clone(),
                    node: node.clone(),
                });
                nodes.push(node);
            }

            if depth < max_depth {
                if let Some(children_raw) = ax_copy_attr(el, "AXChildren") {
                    let _cg = CfGuard(children_raw);
                    unsafe {
                        if CFGetTypeID(children_raw) == CFArrayGetTypeID() {
                            let child_count = CFArrayGetCount(children_raw);
                            for idx in 0..child_count.min(200) {
                                let child = CFArrayGetValueAtIndex(children_raw, idx) as AXUIElementRef;
                                if !child.is_null() {
                                    let retained = CFRetain(child);
                                    let mut child_path = path.clone();
                                    child_path.push(idx as i32);
                                    queue.push_back((retained, depth + 1, child_path));
                                }
                            }
                        }
                    }
                }
            }

            unsafe { CFRelease(el) };
        }

        // Release any remaining queued elements
        while let Some((el, _, _)) = queue.pop_front() {
            unsafe { CFRelease(el) };
        }

        Ok((
            ComputerUiTreeSnapshot {
                window,
                nodes,
                total_visited,
                truncated,
                elapsed_ms: started.elapsed().as_millis() as u64,
            },
            cached,
        ))
    }

    fn locate_ax_element(target: &CachedUiTarget) -> anyhow::Result<AXUIElementRef> {
        let (_, mapper, _) = primary_scale_and_mapper();
        let target_win = inspect_hwnd_raw(target.hwnd_raw);
        let mut current = ax_root_window_for_target(target.window_pid, target_win.as_ref(), &mapper)?;
        for &child_idx in &target.runtime_id {
            let Some(children_raw) = ax_copy_attr(current, "AXChildren") else {
                unsafe { CFRelease(current) };
                anyhow::bail!(
                    "UI_ELEMENT_STALE: Control '{}' is no longer present in AX tree.",
                    target.node.ref_id
                );
            };
            let _cg = CfGuard(children_raw);
            let next = unsafe {
                if CFGetTypeID(children_raw) != CFArrayGetTypeID() {
                    std::ptr::null()
                } else {
                    let count = CFArrayGetCount(children_raw);
                    if child_idx < 0 || (child_idx as CFIndex) >= count {
                        std::ptr::null()
                    } else {
                        let ptr = CFArrayGetValueAtIndex(children_raw, child_idx as CFIndex);
                        if ptr.is_null() {
                            std::ptr::null()
                        } else {
                            CFRetain(ptr)
                        }
                    }
                }
            };
            unsafe { CFRelease(current) };
            if next.is_null() {
                anyhow::bail!(
                    "UI_ELEMENT_STALE: Control '{}' index path is stale. Call computer_ui_tree again.",
                    target.node.ref_id
                );
            }
            current = next;
        }

        // Verify live AXRole and AXIdentifier/AXTitle still match the cached node snapshot
        let cur_role = ax_get_string(current, "AXRole").unwrap_or_default();
        if let Some(ref expected_role) = target.node.class_name {
            if !expected_role.is_empty() && cur_role != *expected_role {
                unsafe { CFRelease(current) };
                anyhow::bail!(
                    "UI_ELEMENT_STALE: Control '{}' AXRole changed from '{}' to '{}'. Call computer_ui_tree again.",
                    target.node.ref_id,
                    expected_role,
                    cur_role
                );
            }
        }
        if let Some(ref expected_id) = target.node.automation_id {
            let cur_id = ax_get_string(current, "AXIdentifier").unwrap_or_default();
            if cur_id != *expected_id {
                unsafe { CFRelease(current) };
                anyhow::bail!(
                    "UI_ELEMENT_STALE: Control '{}' AXIdentifier changed from '{}' to '{}'. Call computer_ui_tree again.",
                    target.node.ref_id,
                    expected_id,
                    cur_id
                );
            }
        } else if !target.node.name.is_empty() {
            let cur_title = ax_read_display_name(current);
            if cur_title != target.node.name {
                unsafe { CFRelease(current) };
                anyhow::bail!(
                    "UI_ELEMENT_STALE: Control '{}' AXTitle changed from '{}' to '{}'. Call computer_ui_tree again.",
                    target.node.ref_id,
                    target.node.name,
                    cur_title
                );
            }
        }

        Ok(current)
    }

    pub fn invoke_ui_target(
        target: &CachedUiTarget,
        action: UiInvokeAction,
    ) -> anyhow::Result<String> {
        ensure_accessibility_permission()?;
        let el = locate_ax_element(target)?;
        let _guard = CfGuard(el);
        if let Some(false) = ax_get_bool(el, "AXEnabled") {
            anyhow::bail!(
                "UI_ELEMENT_DISABLED: Control '{}' is currently disabled.",
                target.node.ref_id
            );
        }
        if matches!(action, UiInvokeAction::Focus) {
            let k_focused = CfGuard(cf_string("AXFocused"));
            if k_focused.0.is_null() {
                anyhow::bail!("UIA_INVOKE_FAILED: failed to allocate CFString for AXFocused.");
            }
            let err = unsafe { AXUIElementSetAttributeValue(el, k_focused.0, kCFBooleanTrue) };
            if err != K_AX_ERROR_SUCCESS {
                anyhow::bail!(
                    "UIA_INVOKE_FAILED: AXUIElementSetAttributeValue(AXFocused) failed with AXError {err}."
                );
            }
            return Ok("focus".to_string());
        }

        let ax_action = match action {
            UiInvokeAction::Focus => unreachable!(),
            UiInvokeAction::Expand | UiInvokeAction::Collapse => "AXShowMenu",
            UiInvokeAction::Auto
            | UiInvokeAction::Invoke
            | UiInvokeAction::Toggle
            | UiInvokeAction::Select => "AXPress",
        };
        let k_action = CfGuard(cf_string(ax_action));
        if k_action.0.is_null() {
            anyhow::bail!("UIA_INVOKE_FAILED: failed to allocate CFString for {ax_action}.");
        }
        let err = unsafe { AXUIElementPerformAction(el, k_action.0) };
        if err != K_AX_ERROR_SUCCESS {
            // Fallback to AXPress if AXShowMenu is unsupported
            if ax_action != "AXPress" {
                let k_press = CfGuard(cf_string("AXPress"));
                if !k_press.0.is_null()
                    && unsafe { AXUIElementPerformAction(el, k_press.0) } == K_AX_ERROR_SUCCESS
                {
                    return Ok("invoke".to_string());
                }
            }
            anyhow::bail!(
                "UIA_INVOKE_FAILED: AXUIElementPerformAction({ax_action}) failed with AXError {err}."
            );
        }
        Ok(match action {
            UiInvokeAction::Focus => "focus",
            UiInvokeAction::Toggle => "toggle",
            UiInvokeAction::Select => "select",
            UiInvokeAction::Expand => "expand",
            UiInvokeAction::Collapse => "collapse",
            UiInvokeAction::Auto | UiInvokeAction::Invoke => "invoke",
        }
        .to_string())
    }

    pub fn set_ui_target_value(target: &CachedUiTarget, value: &str) -> anyhow::Result<String> {
        ensure_accessibility_permission()?;
        let el = locate_ax_element(target)?;
        let _guard = CfGuard(el);
        if let Some(false) = ax_get_bool(el, "AXEnabled") {
            anyhow::bail!(
                "UI_ELEMENT_DISABLED: Control '{}' is currently disabled.",
                target.node.ref_id
            );
        }
        let k_val = CfGuard(cf_string("AXValue"));
        if k_val.0.is_null() {
            anyhow::bail!("PATTERN_UNSUPPORTED: failed to allocate CFString for AXValue.");
        }
        let cf_val = CfGuard(cf_string(value));
        if cf_val.0.is_null() {
            anyhow::bail!("PATTERN_UNSUPPORTED: failed to allocate CFString for value.");
        }
        let err = unsafe { AXUIElementSetAttributeValue(el, k_val.0, cf_val.0) };
        if err != K_AX_ERROR_SUCCESS {
            anyhow::bail!(
                "PATTERN_UNSUPPORTED: AXUIElementSetAttributeValue(AXValue) failed with AXError {err}."
            );
        }
        Ok("value".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retina_coordinate_mapper_converts_and_clamps_safely() {
        // Retina 2x display: logical 1512x982 at origin (0, 0) -> physical 3024x1964
        let mapper = MacOsCoordinateMapper::new(0.0, 0.0, 1512.0, 982.0, 2.0);
        assert_eq!(mapper.physical_to_logical(0, 0), (0.0, 0.0));
        assert_eq!(mapper.physical_to_logical(1000, 500), (500.0, 250.0));
        assert_eq!(mapper.logical_to_physical(500.0, 250.0), (1000, 500));

        // Out-of-bounds physical coordinates clamp cleanly into logical bounds
        assert_eq!(mapper.physical_to_logical(-200, -100), (0.0, 0.0));
        assert_eq!(mapper.physical_to_logical(9999, 9999), (1511.0, 981.0));

        // Multi-monitor negative origin (external display to the left at x=-1920)
        let multi = MacOsCoordinateMapper::new(-1920.0, 0.0, 3432.0, 1080.0, 2.0);
        assert_eq!(multi.physical_to_logical(-3840, 200), (-1920.0, 100.0));
        let rect = multi.logical_rect_to_physical(-100.0, 50.0, 400.0, 300.0);
        assert_eq!(
            rect,
            ComputerRect {
                left: -200,
                top: 100,
                width: 800,
                height: 600,
            }
        );
    }

    #[test]
    fn ax_role_normalization_and_interactivity_align_with_uia() {
        assert_eq!(normalize_ax_role("AXButton"), "Button");
        assert_eq!(normalize_ax_role("AXTextField"), "Edit");
        assert_eq!(normalize_ax_role("AXTextArea"), "Document");
        assert_eq!(normalize_ax_role("AXLink"), "Hyperlink");
        assert_eq!(normalize_ax_role("AXCheckBox"), "CheckBox");
        assert_eq!(normalize_ax_role("AXPopUpButton"), "ComboBox");
        assert_eq!(normalize_ax_role("AXMenuItem"), "MenuItem");
        assert_eq!(normalize_ax_role("AXTab"), "TabItem");
        assert_eq!(normalize_ax_role("AXUnknownCustomRole"), "Control");

        assert!(is_ax_interactive_role("AXButton"));
        assert!(is_ax_interactive_role("AXTextField"));
        assert!(is_ax_interactive_role("AXPopUpButton"));
        assert!(!is_ax_interactive_role("AXStaticText"));
        assert!(!is_ax_interactive_role("AXGroup"));
    }

    #[test]
    fn macos_keycode_and_modifier_mapping_covers_standard_keys() {
        assert_eq!(map_key_name_to_macos_keycode("Enter"), Some((0x24, 0)));
        assert_eq!(map_key_name_to_macos_keycode("Tab"), Some((0x30, 0)));
        assert_eq!(map_key_name_to_macos_keycode("Left"), Some((0x7B, 0)));
        assert_eq!(map_key_name_to_macos_keycode("Right"), Some((0x7C, 0)));
        assert_eq!(map_key_name_to_macos_keycode("Up"), Some((0x7E, 0)));
        assert_eq!(map_key_name_to_macos_keycode("Down"), Some((0x7D, 0)));
        assert_eq!(map_key_name_to_macos_keycode("F1"), Some((0x7A, 0)));
        assert_eq!(map_key_name_to_macos_keycode("F12"), Some((0x6F, 0)));
        assert_eq!(
            map_key_name_to_macos_keycode("Cmd"),
            Some((0x37, CG_EVENT_FLAG_COMMAND))
        );
        assert_eq!(
            map_key_name_to_macos_keycode("Option"),
            Some((0x3A, CG_EVENT_FLAG_ALTERNATE))
        );
        assert_eq!(
            map_key_name_to_macos_keycode("Ctrl"),
            Some((0x3B, CG_EVENT_FLAG_CONTROL))
        );
        assert_eq!(
            map_key_name_to_macos_keycode("Shift"),
            Some((0x38, CG_EVENT_FLAG_SHIFT))
        );
        assert_eq!(map_key_name_to_macos_keycode("a"), Some((0x00, 0)));
        assert_eq!(map_key_name_to_macos_keycode("UnknownKey"), None);

        let flags = win32_modifiers_to_cg_flags(&[VK_LWIN_CODE, VK_SHIFT_CODE]);
        assert_eq!(flags, CG_EVENT_FLAG_COMMAND | CG_EVENT_FLAG_SHIFT);
        assert_eq!(win32_vk_to_macos_keycode(VK_RETURN_CODE), Some(0x24));
        assert_eq!(win32_vk_to_macos_keycode('C' as u16), Some(0x08));
    }

    #[test]
    fn parse_macos_window_owner_normalizes_app_and_bundle_id() {
        assert_eq!(parse_macos_window_owner("1Password.app", None), "1Password");
        assert_eq!(
            parse_macos_window_owner("  System Settings  ", None),
            "System Settings"
        );
        assert_eq!(
            parse_macos_window_owner("", Some("com.apple.SecurityAgent")),
            "SecurityAgent"
        );
        // Non-English localized owner name must still resolve to hard-blocked Bundle ID
        assert_eq!(
            parse_macos_window_owner("系统设置", Some("com.apple.systempreferences")),
            "com.apple.systempreferences"
        );
        assert_eq!(
            parse_macos_window_owner("密码", Some("com.apple.passwords")),
            "com.apple.passwords"
        );
        assert_eq!(parse_macos_window_owner("", None), "");
    }

    #[test]
    fn chunk_utf16_preserving_surrogates_never_splits_emoji_pairs() {
        // Empty input
        assert!(chunk_utf16_preserving_surrogates("", 20).is_empty());

        // 19 ASCII units + 1 Emoji (2 UTF-16 code units) with max_units = 20
        // Naive .chunks(20) would split the surrogate pair at index 20!
        let boundary = format!("{}🚀abc", "a".repeat(19));
        let chunks = chunk_utf16_preserving_surrogates(&boundary, 20);
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[0].len(), 19);
        assert_eq!(chunks[1].len(), 5); // 2 (🚀) + 3 ("abc")
        for chunk in &chunks {
            assert!(
                String::from_utf16(chunk).is_ok(),
                "chunk must be valid UTF-16 without unpaired surrogates: {chunk:?}"
            );
        }
        let reconstructed: String = chunks
            .iter()
            .map(|c| String::from_utf16(c).unwrap())
            .collect();
        assert_eq!(reconstructed, boundary);

        // Pure non-BMP Emoji string with odd max_units = 3 (each emoji is 2 UTF-16 units)
        let emojis = "😀🎉🔥🚀🌟";
        let emoji_chunks = chunk_utf16_preserving_surrogates(emojis, 3);
        assert_eq!(emoji_chunks.len(), 5);
        for chunk in &emoji_chunks {
            assert_eq!(chunk.len(), 2);
            assert!(String::from_utf16(chunk).is_ok());
        }

        // Mixed CJK + Emoji + ASCII roundtrip
        let mixed = "你好世界🌍Hello🚀Rust";
        let mixed_chunks = chunk_utf16_preserving_surrogates(mixed, 4);
        let roundtrip: String = mixed_chunks
            .iter()
            .map(|c| String::from_utf16(c).expect("valid utf-16"))
            .collect();
        assert_eq!(roundtrip, mixed);
    }
}
