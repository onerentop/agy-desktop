//! Fallback stubs for unsupported platforms (non-Windows, non-macOS).

use super::types::{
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

pub fn send_unicode_text<F>(_text: &str, _submit: bool, _should_abort: F) -> anyhow::Result<()>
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
