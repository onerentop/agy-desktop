//! Win32 SendInput mouse & keyboard injection with RAII modifier/button release guards.

use super::types::{
    screen_px_to_win32_abs, MouseButton, ParsedKeyCombo, VK_RETURN_CODE, VK_TAB_CODE,
};
use super::win32_window::{ensure_dpi_aware, get_display_metrics};
use std::thread;
use std::time::Duration;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
    KEYEVENTF_UNICODE, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN,
    MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE,
    MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL,
    MOUSEINPUT,
};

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

pub fn send_unicode_text<F>(text: &str, submit: bool, mut should_abort: F) -> anyhow::Result<()>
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
