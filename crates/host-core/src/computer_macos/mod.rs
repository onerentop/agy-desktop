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

mod ax_tree;
#[cfg(target_os = "macos")]
mod capture;
mod input;
mod window;

#[cfg(test)]
mod tests;

use crate::computer_native::ComputerRect;
use serde::{Deserialize, Serialize};

#[allow(unused_imports)]
pub use ax_tree::{is_ax_interactive_role, normalize_ax_role};
#[allow(unused_imports)]
pub use input::{
    chunk_utf16_preserving_surrogates, map_key_name_to_macos_keycode, win32_modifiers_to_cg_flags,
    win32_vk_to_macos_keycode, CG_EVENT_FLAG_ALTERNATE, CG_EVENT_FLAG_COMMAND,
    CG_EVENT_FLAG_CONTROL, CG_EVENT_FLAG_SHIFT,
};
#[allow(unused_imports)]
pub use window::parse_macos_window_owner;

/// Real-time macOS TCC permission status for Computer Use.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacOsPermissionStatus {
    pub screen_recording: bool,
    pub accessibility: bool,
}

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

// ============================================================================
// macOS Native CoreFoundation / CoreGraphics / ApplicationServices FFI
// ============================================================================

#[cfg(target_os = "macos")]
pub mod native {
    use std::ffi::{c_char, c_void, CStr};

    pub use super::ax_tree::native::{
        capture_window_ui_tree, invoke_ui_target, set_ui_target_value,
    };
    pub use super::capture::native::{
        capture_screen_bgra_to_file, capture_window_bgra_to_file, wait_for_screen_settle,
    };
    pub use super::input::native::{
        send_key_combo, send_mouse_click, send_mouse_drag, send_mouse_move, send_mouse_scroll,
        send_unicode_text,
    };
    #[allow(unused_imports)]
    pub use super::window::native::{
        bring_hwnd_to_foreground, check_macos_permissions, find_window_by_hint,
        get_display_metrics, inspect_foreground_hwnd_raw, inspect_foreground_window,
        inspect_hwnd_raw, inspect_window_at_point, is_cursor_in_abort_corner,
        is_valid_window_handle, list_visible_windows,
    };

    pub(super) type CFTypeRef = *const c_void;
    pub(super) type CFStringRef = *const c_void;
    pub(super) type CFArrayRef = *const c_void;
    pub(super) type CFDictionaryRef = *const c_void;
    pub(super) type CFNumberRef = *const c_void;
    pub(super) type CFBooleanRef = *const c_void;
    pub(super) type CFURLRef = *const c_void;
    pub(super) type CFBundleRef = *const c_void;
    pub(super) type CFIndex = isize;
    pub(super) type CGDirectDisplayID = u32;
    pub(super) type CGWindowID = u32;
    pub(super) type CGImageRef = *const c_void;
    pub(super) type CGContextRef = *mut c_void;
    pub(super) type CGColorSpaceRef = *const c_void;
    pub(super) type CGDisplayModeRef = *const c_void;
    pub(super) type CGEventRef = *mut c_void;
    pub(super) type CGEventSourceRef = *const c_void;
    pub(super) type AXUIElementRef = *const c_void;
    pub(super) type AXValueRef = *const c_void;
    pub(super) type AXError = i32;

    pub(super) const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    pub(super) const K_CF_NUMBER_SINT32_TYPE: i32 = 3;
    pub(super) const K_CF_NUMBER_SINT64_TYPE: i32 = 4;
    pub(super) const K_CF_NUMBER_FLOAT64_TYPE: i32 = 6;
    pub(super) const MAX_CF_STRING_BYTES: usize = 1_048_576;

    pub(super) const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1 << 0;
    pub(super) const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;
    pub(super) const K_CG_WINDOW_LIST_OPTION_INCLUDING_WINDOW: u32 = 1 << 3;
    pub(super) const K_CG_WINDOW_IMAGE_BOUNDS_IGNORE_FRAMING: u32 = 1 << 0;

    pub(super) const K_CG_HID_EVENT_TAP: u32 = 0;
    pub(super) const K_CG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE: i32 = 1;

    pub(super) const K_CG_EVENT_LEFT_MOUSE_DOWN: u32 = 1;
    pub(super) const K_CG_EVENT_LEFT_MOUSE_UP: u32 = 2;
    pub(super) const K_CG_EVENT_RIGHT_MOUSE_DOWN: u32 = 3;
    pub(super) const K_CG_EVENT_RIGHT_MOUSE_UP: u32 = 4;
    pub(super) const K_CG_EVENT_MOUSE_MOVED: u32 = 5;
    pub(super) const K_CG_EVENT_LEFT_MOUSE_DRAGGED: u32 = 6;
    pub(super) const K_CG_EVENT_RIGHT_MOUSE_DRAGGED: u32 = 7;
    pub(super) const K_CG_EVENT_OTHER_MOUSE_DOWN: u32 = 25;
    pub(super) const K_CG_EVENT_OTHER_MOUSE_UP: u32 = 26;
    pub(super) const K_CG_EVENT_OTHER_MOUSE_DRAGGED: u32 = 27;

    pub(super) const K_CG_MOUSE_BUTTON_LEFT: u32 = 0;
    pub(super) const K_CG_MOUSE_BUTTON_RIGHT: u32 = 1;
    pub(super) const K_CG_MOUSE_BUTTON_CENTER: u32 = 2;
    pub(super) const K_CG_MOUSE_EVENT_CLICK_STATE: u32 = 1;
    pub(super) const K_CG_SCROLL_EVENT_UNIT_PIXEL: u32 = 0;

    pub(super) const K_CG_IMAGE_ALPHA_PREMULTIPLIED_FIRST: u32 = 2;
    pub(super) const K_CG_BITMAP_BYTE_ORDER_32_LITTLE: u32 = 2 << 12;

    pub(super) const K_AX_ERROR_SUCCESS: AXError = 0;
    pub(super) const K_AX_VALUE_CGPOINT_TYPE: u32 = 1;
    pub(super) const K_AX_VALUE_CGSIZE_TYPE: u32 = 2;

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub(super) struct CFRange {
        pub(super) location: CFIndex,
        pub(super) length: CFIndex,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub(super) struct CGPoint {
        pub(super) x: f64,
        pub(super) y: f64,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub(super) struct CGSize {
        pub(super) width: f64,
        pub(super) height: f64,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub(super) struct CGRect {
        pub(super) origin: CGPoint,
        pub(super) size: CGSize,
    }

    extern "C" {
        pub(super) fn proc_pidpath(pid: i32, buffer: *mut c_void, buffersize: u32) -> i32;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        pub(super) static kCFBooleanTrue: CFBooleanRef;
        pub(super) fn CFRetain(cf: CFTypeRef) -> CFTypeRef;
        pub(super) fn CFRelease(cf: CFTypeRef);
        pub(super) fn CFArrayGetCount(the_array: CFArrayRef) -> CFIndex;
        pub(super) fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: CFIndex) -> *const c_void;
        pub(super) fn CFDictionaryGetValue(
            the_dict: CFDictionaryRef,
            key: *const c_void,
        ) -> *const c_void;
        pub(super) fn CFStringCreateWithBytes(
            alloc: CFTypeRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        pub(super) fn CFStringGetLength(the_string: CFStringRef) -> CFIndex;
        pub(super) fn CFStringGetMaximumSizeForEncoding(
            length: CFIndex,
            encoding: u32,
        ) -> CFIndex;
        pub(super) fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: CFIndex,
            encoding: u32,
        ) -> u8;
        pub(super) fn CFStringGetBytes(
            the_string: CFStringRef,
            range: CFRange,
            encoding: u32,
            loss_byte: u8,
            is_external_representation: u8,
            buffer: *mut u8,
            max_buf_len: CFIndex,
            used_buf_len: *mut CFIndex,
        ) -> CFIndex;
        pub(super) fn CFNumberGetValue(
            number: CFNumberRef,
            the_type: i32,
            value_ptr: *mut c_void,
        ) -> u8;
        pub(super) fn CFBooleanGetValue(boolean: CFBooleanRef) -> u8;
        pub(super) fn CFGetTypeID(cf: CFTypeRef) -> usize;
        pub(super) fn CFStringGetTypeID() -> usize;
        pub(super) fn CFArrayGetTypeID() -> usize;
        pub(super) fn CFBooleanGetTypeID() -> usize;
        pub(super) fn CFNumberGetTypeID() -> usize;
        pub(super) fn CFDictionaryGetTypeID() -> usize;
        pub(super) fn CFURLCreateFromFileSystemRepresentation(
            alloc: CFTypeRef,
            buffer: *const u8,
            buf_len: CFIndex,
            is_directory: u8,
        ) -> CFURLRef;
        pub(super) fn CFBundleCreate(alloc: CFTypeRef, bundle_url: CFURLRef) -> CFBundleRef;
        pub(super) fn CFBundleGetIdentifier(bundle: CFBundleRef) -> CFStringRef;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        pub(super) fn CGPreflightScreenCaptureAccess() -> u8;
        pub(super) fn CGMainDisplayID() -> CGDirectDisplayID;
        pub(super) fn CGGetActiveDisplayList(
            max_displays: u32,
            active_displays: *mut CGDirectDisplayID,
            display_count: *mut u32,
        ) -> i32;
        pub(super) fn CGDisplayBounds(display: CGDirectDisplayID) -> CGRect;
        pub(super) fn CGDisplayCopyDisplayMode(display: CGDirectDisplayID) -> CGDisplayModeRef;
        pub(super) fn CGDisplayModeGetPixelWidth(mode: CGDisplayModeRef) -> usize;
        pub(super) fn CGDisplayModeRelease(mode: CGDisplayModeRef);

        pub(super) fn CGWindowListCopyWindowInfo(
            option: u32,
            relative_to_window: CGWindowID,
        ) -> CFArrayRef;
        pub(super) fn CGRectMakeWithDictionaryRepresentation(
            dict: CFDictionaryRef,
            rect: *mut CGRect,
        ) -> u8;

        pub(super) fn CGDisplayCreateImageForRect(
            display: CGDirectDisplayID,
            rect: CGRect,
        ) -> CGImageRef;
        pub(super) fn CGWindowListCreateImage(
            screen_bounds: CGRect,
            list_option: u32,
            window_id: CGWindowID,
            image_option: u32,
        ) -> CGImageRef;
        pub(super) fn CGImageRelease(image: CGImageRef);
        pub(super) fn CGImageGetWidth(image: CGImageRef) -> usize;
        pub(super) fn CGImageGetHeight(image: CGImageRef) -> usize;

        pub(super) fn CGColorSpaceCreateDeviceRGB() -> CGColorSpaceRef;
        pub(super) fn CGColorSpaceRelease(space: CGColorSpaceRef);
        pub(super) fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: CGColorSpaceRef,
            bitmap_info: u32,
        ) -> CGContextRef;
        pub(super) fn CGContextDrawImage(c: CGContextRef, rect: CGRect, image: CGImageRef);
        pub(super) fn CGContextRelease(c: CGContextRef);

        pub(super) fn CGEventSourceCreate(state_id: i32) -> CGEventSourceRef;
        pub(super) fn CGEventCreate(source: CGEventSourceRef) -> CGEventRef;
        pub(super) fn CGEventGetLocation(event: CGEventRef) -> CGPoint;
        pub(super) fn CGEventCreateMouseEvent(
            source: CGEventSourceRef,
            mouse_type: u32,
            mouse_cursor_position: CGPoint,
            mouse_button: u32,
        ) -> CGEventRef;
        pub(super) fn CGEventCreateScrollWheelEvent2(
            source: CGEventSourceRef,
            units: u32,
            wheel_count: u32,
            wheel1: i32,
            wheel2: i32,
            wheel3: i32,
        ) -> CGEventRef;
        pub(super) fn CGEventCreateKeyboardEvent(
            source: CGEventSourceRef,
            virtual_key: u16,
            key_down: u8,
        ) -> CGEventRef;
        pub(super) fn CGEventKeyboardSetUnicodeString(
            event: CGEventRef,
            string_length: usize,
            unicode_string: *const u16,
        );
        pub(super) fn CGEventSetFlags(event: CGEventRef, flags: u64);
        pub(super) fn CGEventSetIntegerValueField(event: CGEventRef, field: u32, value: i64);
        pub(super) fn CGEventPost(tap: u32, event: CGEventRef);
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        pub(super) fn AXIsProcessTrusted() -> u8;
        pub(super) fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
        pub(super) fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> AXError;
        pub(super) fn AXUIElementSetAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: CFTypeRef,
        ) -> AXError;
        pub(super) fn AXUIElementPerformAction(
            element: AXUIElementRef,
            action: CFStringRef,
        ) -> AXError;
        pub(super) fn AXValueGetTypeID() -> usize;
        pub(super) fn AXValueGetValue(
            value: AXValueRef,
            the_type: u32,
            value_ptr: *mut c_void,
        ) -> u8;
    }

    pub(super) struct CfGuard(pub(super) CFTypeRef);
    impl Drop for CfGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    pub(super) fn cf_string(s: &str) -> CFStringRef {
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

    pub(super) fn cf_string_to_rust(cf: CFStringRef) -> Option<String> {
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

    pub(super) fn cf_dict_get_string(dict: CFDictionaryRef, key: &str) -> Option<String> {
        let k = CfGuard(cf_string(key));
        if k.0.is_null() {
            return None;
        }
        let val = unsafe { CFDictionaryGetValue(dict, k.0) };
        cf_string_to_rust(val)
    }

    pub(super) fn cf_dict_get_i64(dict: CFDictionaryRef, key: &str) -> Option<i64> {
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

    pub(super) fn cf_dict_get_rect(dict: CFDictionaryRef, key: &str) -> Option<CGRect> {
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
}
