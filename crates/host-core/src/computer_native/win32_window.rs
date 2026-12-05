//! Win32 DPI awareness, display metrics, window enumeration/inspection, and focus management.

use super::types::{
    is_corner_abort_point, ComputerDisplayMetrics, ComputerRect, ComputerWindowInfo,
};
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::sync::Once;
use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
use windows_sys::Win32::System::Threading::{
    AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
    PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, EnumWindows, GetAncestor, GetCursorPos, GetForegroundWindow,
    GetSystemMetrics, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow,
    WindowFromPoint, GA_ROOT, SM_CXSCREEN, SM_CXVIRTUALSCREEN, SM_CYSCREEN, SM_CYVIRTUALSCREEN,
    SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_RESTORE,
};

static DPI_INIT: Once = Once::new();

pub(super) fn ensure_dpi_aware() {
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
    let title_match =
        !state.title_lower.is_empty() && info.title.to_ascii_lowercase().contains(&state.title_lower);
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

        let attached_fg = fg_tid != 0
            && fg_tid != current_tid
            && AttachThreadInput(current_tid, fg_tid, 1) != 0;
        let attached_target = target_tid != 0
            && target_tid != current_tid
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
