//! Pointerless Windows UI Automation (UIA) control tree inspection & background execution.
//!
//! Allows the AI agent to inspect native desktop control trees (`ui_tree`) and execute
//! semantic UIA patterns (`Invoke`, `Toggle`, `Select`, `Expand`/`Collapse`, `SetValue`)
//! directly against target window controls **without moving the user's physical mouse cursor**
//! or stealing foreground focus whenever supported by the target application.

use crate::computer_native::{ComputerRect, ComputerWindowInfo};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUiNode {
    pub ref_id: String,
    pub control_type: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automation_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub class_name: Option<String>,
    pub is_enabled: bool,
    pub is_offscreen: bool,
    pub has_keyboard_focus: bool,
    pub is_password: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_preview: Option<String>,
    pub rect: ComputerRect,
    pub patterns: Vec<String>,
    pub depth: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUiTreeSnapshot {
    pub window: ComputerWindowInfo,
    pub nodes: Vec<ComputerUiNode>,
    pub total_visited: u32,
    pub truncated: bool,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UiInvokeAction {
    Auto,
    Invoke,
    Toggle,
    Select,
    Expand,
    Collapse,
    Focus,
}

impl UiInvokeAction {
    pub fn parse(raw: Option<&str>) -> anyhow::Result<Self> {
        match raw.unwrap_or("auto").trim().to_ascii_lowercase().as_str() {
            "" | "auto" => Ok(Self::Auto),
            "invoke" | "click" => Ok(Self::Invoke),
            "toggle" => Ok(Self::Toggle),
            "select" => Ok(Self::Select),
            "expand" => Ok(Self::Expand),
            "collapse" => Ok(Self::Collapse),
            "focus" => Ok(Self::Focus),
            other => anyhow::bail!(
                "Unsupported uiAction '{other}' (expected auto|invoke|toggle|select|expand|collapse|focus)."
            ),
        }
    }
}

#[derive(Debug, Clone)]
pub struct CachedUiTarget {
    pub hwnd_raw: isize,
    pub window_pid: u32,
    pub runtime_id: Vec<i32>,
    pub node: ComputerUiNode,
}

/// Session-scoped in-memory cache mapping UI snapshot `refId` (e.g. `"u1"`) to live RuntimeId + HWND.
/// Cleared automatically on `emergency_stop` or replaced on each fresh `ui_tree` capture.
pub struct UiaRefStore {
    by_session: Mutex<HashMap<String, HashMap<String, CachedUiTarget>>>,
}

impl Default for UiaRefStore {
    fn default() -> Self {
        Self::new()
    }
}

impl UiaRefStore {
    pub fn new() -> Self {
        Self {
            by_session: Mutex::new(HashMap::new()),
        }
    }

    fn key(session_id: Option<&str>) -> String {
        session_id.unwrap_or("__global__").to_string()
    }

    pub fn replace_session(&self, session_id: Option<&str>, targets: Vec<CachedUiTarget>) {
        let mut guard = self.by_session.lock().unwrap_or_else(|e| e.into_inner());
        let mut map = HashMap::with_capacity(targets.len());
        for t in targets {
            map.insert(t.node.ref_id.clone(), t);
        }
        guard.insert(Self::key(session_id), map);
    }

    pub fn get(&self, session_id: Option<&str>, ref_id: &str) -> Option<CachedUiTarget> {
        let guard = self.by_session.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .get(&Self::key(session_id))
            .and_then(|m| m.get(ref_id))
            .cloned()
    }

    pub fn clear_all(&self) {
        let mut guard = self.by_session.lock().unwrap_or_else(|e| e.into_inner());
        guard.clear();
    }
}

/// Maps Win32 `UIA_*ControlTypeId` numeric constants to readable names.
pub fn control_type_name(id: i32) -> &'static str {
    match id {
        50000 => "Button",
        50001 => "Calendar",
        50002 => "CheckBox",
        50003 => "ComboBox",
        50004 => "Edit",
        50005 => "Hyperlink",
        50006 => "Image",
        50007 => "ListItem",
        50008 => "List",
        50009 => "Menu",
        50010 => "MenuBar",
        50011 => "MenuItem",
        50012 => "ProgressBar",
        50013 => "RadioButton",
        50014 => "ScrollBar",
        50015 => "Slider",
        50016 => "Spinner",
        50017 => "StatusBar",
        50018 => "Tab",
        50019 => "TabItem",
        50020 => "Text",
        50021 => "ToolBar",
        50022 => "ToolTip",
        50023 => "Tree",
        50024 => "TreeItem",
        50025 => "Custom",
        50026 => "Group",
        50027 => "Thumb",
        50028 => "DataGrid",
        50029 => "DataItem",
        50030 => "Document",
        50031 => "SplitButton",
        50032 => "Window",
        50033 => "Pane",
        50034 => "Header",
        50035 => "HeaderItem",
        50036 => "Table",
        50037 => "TitleBar",
        50038 => "Separator",
        _ => "Control",
    }
}

/// Sanitizes and truncates a UIA value string, strictly redacting password fields.
pub fn sanitize_ui_value_preview(raw: &str, is_password: bool) -> Option<String> {
    if is_password {
        return Some("[REDACTED_PASSWORD]".to_string());
    }
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() && c != ' ' { ' ' } else { c })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut out = String::new();
    let mut chars = trimmed.chars();
    for _ in 0..80 {
        if let Some(c) = chars.next() {
            out.push(c);
        } else {
            return Some(out);
        }
    }
    if chars.next().is_some() {
        out.push('…');
    }
    Some(out)
}

/// Returns true if a control node matches an optional case-insensitive search query.
pub fn node_matches_query(
    query_lower: &str,
    control_type: &str,
    name: &str,
    automation_id: Option<&str>,
    class_name: Option<&str>,
) -> bool {
    if query_lower.is_empty() {
        return true;
    }
    name.to_ascii_lowercase().contains(query_lower)
        || control_type.to_ascii_lowercase().contains(query_lower)
        || automation_id
            .map(|s| s.to_ascii_lowercase().contains(query_lower))
            .unwrap_or(false)
        || class_name
            .map(|s| s.to_ascii_lowercase().contains(query_lower))
            .unwrap_or(false)
}

/// Decides whether a UIA element carries interactive or semantic value worth emitting to the model.
pub fn is_meaningful_ui_node(
    control_type: &str,
    name: &str,
    automation_id: Option<&str>,
    patterns: &[String],
    depth: u32,
) -> bool {
    if depth == 0 {
        return false; // Root window metadata is already returned in `snapshot.window`
    }
    if !patterns.is_empty() {
        return true;
    }
    let is_semantic_leaf = matches!(
        control_type,
        "Button"
            | "Edit"
            | "Document"
            | "CheckBox"
            | "RadioButton"
            | "ComboBox"
            | "Hyperlink"
            | "TabItem"
            | "MenuItem"
            | "ListItem"
            | "TreeItem"
            | "SplitButton"
            | "Slider"
            | "Spinner"
            | "Text"
    );
    is_semantic_leaf && (!name.trim().is_empty() || automation_id.is_some())
}

#[cfg(windows)]
mod platform {
    use super::{
        control_type_name, is_meaningful_ui_node, node_matches_query, sanitize_ui_value_preview,
        CachedUiTarget, ComputerUiNode, ComputerUiTreeSnapshot, UiInvokeAction,
    };
    use crate::computer_native::{ComputerRect, ComputerWindowInfo};
    use std::collections::VecDeque;
    use std::ffi::c_void;
    use std::time::{Duration, Instant};
    use windows::core::BSTR;
    use windows::Win32::Foundation::{HWND, RPC_E_CHANGED_MODE, S_FALSE, S_OK};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::System::Ole::{
        SafeArrayAccessData, SafeArrayDestroy, SafeArrayGetLBound, SafeArrayGetUBound,
        SafeArrayUnaccessData,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, ExpandCollapseState_Expanded, IUIAutomation, IUIAutomationElement,
        IUIAutomationExpandCollapsePattern, IUIAutomationInvokePattern,
        IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern, IUIAutomationValuePattern,
        UIA_ExpandCollapsePatternId, UIA_InvokePatternId, UIA_SelectionItemPatternId,
        UIA_TogglePatternId, UIA_ValuePatternId,
    };
    use windows::Win32::UI::WindowsAndMessaging::IsWindow;

    struct ComInitGuard {
        should_uninit: bool,
    }

    impl ComInitGuard {
        fn init() -> anyhow::Result<Self> {
            unsafe {
                let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
                if hr == S_OK || hr == S_FALSE {
                    Ok(Self { should_uninit: true })
                } else if hr == RPC_E_CHANGED_MODE {
                    Ok(Self {
                        should_uninit: false,
                    })
                } else {
                    anyhow::bail!("CoInitializeEx failed: {hr:?}");
                }
            }
        }
    }

    impl Drop for ComInitGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    fn create_uia() -> anyhow::Result<IUIAutomation> {
        unsafe {
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| anyhow::anyhow!("Failed to initialize Windows UI Automation: {e}"))
        }
    }

    fn read_runtime_id(el: &IUIAutomationElement) -> Vec<i32> {
        unsafe {
            let Ok(sa_ptr) = el.GetRuntimeId() else {
                return Vec::new();
            };
            if sa_ptr.is_null() {
                return Vec::new();
            }
            let mut result = Vec::new();
            let lb = SafeArrayGetLBound(sa_ptr, 1);
            let ub = SafeArrayGetUBound(sa_ptr, 1);
            if let (Ok(low), Ok(high)) = (lb, ub) {
                if high >= low && (high - low) < 64 {
                    let count = (high - low + 1) as usize;
                    let mut data_ptr: *mut c_void = std::ptr::null_mut();
                    if SafeArrayAccessData(sa_ptr, &mut data_ptr).is_ok() {
                        if !data_ptr.is_null() {
                            let slice = std::slice::from_raw_parts(data_ptr as *const i32, count);
                            result.extend_from_slice(slice);
                        }
                        let _ = SafeArrayUnaccessData(sa_ptr);
                    }
                }
            }
            let _ = SafeArrayDestroy(sa_ptr);
            result
        }
    }

    fn detect_patterns_and_value(
        el: &IUIAutomationElement,
        is_password: bool,
    ) -> (Vec<String>, Option<String>) {
        let mut patterns = Vec::new();
        let mut value_preview = None;
        unsafe {
            if el
                .GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
                .is_ok()
            {
                patterns.push("invoke".to_string());
            }
            if let Ok(val_pat) =
                el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            {
                let is_ro = val_pat.CurrentIsReadOnly().map(|b| b.as_bool()).unwrap_or(false);
                if !is_ro {
                    patterns.push("value".to_string());
                }
                if is_password {
                    value_preview = Some("[REDACTED_PASSWORD]".to_string());
                } else if let Ok(bstr) = val_pat.CurrentValue() {
                    value_preview = sanitize_ui_value_preview(&bstr.to_string(), false);
                }
            } else if is_password {
                value_preview = Some("[REDACTED_PASSWORD]".to_string());
            }
            if el
                .GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
                .is_ok()
            {
                patterns.push("toggle".to_string());
            }
            if el
                .GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                    UIA_SelectionItemPatternId,
                )
                .is_ok()
            {
                patterns.push("select".to_string());
            }
            if el
                .GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(
                    UIA_ExpandCollapsePatternId,
                )
                .is_ok()
            {
                patterns.push("expand".to_string());
            }
        }
        (patterns, value_preview)
    }

    pub fn is_valid_window_handle(hwnd_raw: isize) -> bool {
        if hwnd_raw == 0 {
            return false;
        }
        unsafe { IsWindow(Some(HWND(hwnd_raw as *mut c_void))).as_bool() }
    }

    pub fn capture_window_ui_tree(
        hwnd_raw: isize,
        window: ComputerWindowInfo,
        max_depth: u32,
        max_nodes: usize,
        query: Option<&str>,
    ) -> anyhow::Result<(ComputerUiTreeSnapshot, Vec<CachedUiTarget>)> {
        let _com = ComInitGuard::init()?;
        let started = Instant::now();
        let uia = create_uia()?;
        let hwnd = HWND(hwnd_raw as *mut c_void);

        let root = unsafe {
            uia.ElementFromHandle(hwnd)
                .map_err(|e| anyhow::anyhow!("UI Automation ElementFromHandle failed: {e}"))?
        };
        let walker = unsafe {
            uia.ControlViewWalker()
                .map_err(|e| anyhow::anyhow!("UI Automation ControlViewWalker failed: {e}"))?
        };

        let depth_limit = max_depth.clamp(1, 12);
        let node_limit = max_nodes.clamp(1, 250);
        let query_lower = query.unwrap_or("").trim().to_ascii_lowercase();
        let max_visited: u32 = if query_lower.is_empty() { 2000 } else { 3500 };
        let time_budget = Duration::from_millis(3500);

        let mut queue: VecDeque<(IUIAutomationElement, u32)> = VecDeque::new();
        queue.push_back((root, 0));

        let mut nodes: Vec<ComputerUiNode> = Vec::new();
        let mut cached: Vec<CachedUiTarget> = Vec::new();
        let mut total_visited: u32 = 0;
        let mut truncated = false;

        while let Some((el, depth)) = queue.pop_front() {
            if total_visited >= max_visited || started.elapsed() >= time_budget {
                truncated = true;
                break;
            }
            total_visited += 1;

            let ctrl_id = unsafe { el.CurrentControlType().map(|c| c.0).unwrap_or(0) };
            let control_type = control_type_name(ctrl_id).to_string();
            let name = unsafe {
                el.CurrentName()
                    .map(|b| b.to_string().trim().to_string())
                    .unwrap_or_default()
            };
            let automation_id = unsafe {
                el.CurrentAutomationId()
                    .ok()
                    .map(|b| b.to_string().trim().to_string())
                    .filter(|s| !s.is_empty())
            };
            let class_name = unsafe {
                el.CurrentClassName()
                    .ok()
                    .map(|b| b.to_string().trim().to_string())
                    .filter(|s| !s.is_empty())
            };
            let is_enabled = unsafe {
                el.CurrentIsEnabled()
                    .map(|b| b.as_bool())
                    .unwrap_or(true)
            };
            let is_offscreen = unsafe {
                el.CurrentIsOffscreen()
                    .map(|b| b.as_bool())
                    .unwrap_or(false)
            };
            let has_keyboard_focus = unsafe {
                el.CurrentHasKeyboardFocus()
                    .map(|b| b.as_bool())
                    .unwrap_or(false)
            };
            let is_password = unsafe {
                el.CurrentIsPassword()
                    .map(|b| b.as_bool())
                    .unwrap_or(false)
            };
            let rect = unsafe {
                el.CurrentBoundingRectangle()
                    .map(|r| ComputerRect {
                        left: r.left,
                        top: r.top,
                        width: (r.right - r.left).max(0),
                        height: (r.bottom - r.top).max(0),
                    })
                    .unwrap_or(ComputerRect {
                        left: 0,
                        top: 0,
                        width: 0,
                        height: 0,
                    })
            };

            if depth > 0 && !is_offscreen {
                let (patterns, value_preview) = detect_patterns_and_value(&el, is_password);
                if is_meaningful_ui_node(
                    &control_type,
                    &name,
                    automation_id.as_deref(),
                    &patterns,
                    depth,
                ) && node_matches_query(
                    &query_lower,
                    &control_type,
                    &name,
                    automation_id.as_deref(),
                    class_name.as_deref(),
                ) {
                    let runtime_id = read_runtime_id(&el);
                    let ref_id = format!("u{}", nodes.len() + 1);
                    let node = ComputerUiNode {
                        ref_id,
                        control_type,
                        name,
                        automation_id,
                        class_name,
                        is_enabled,
                        is_offscreen,
                        has_keyboard_focus,
                        is_password,
                        value_preview,
                        rect,
                        patterns,
                        depth,
                    };
                    if !runtime_id.is_empty() {
                        cached.push(CachedUiTarget {
                            hwnd_raw,
                            window_pid: window.pid,
                            runtime_id,
                            node: node.clone(),
                        });
                    }
                    nodes.push(node);
                    if nodes.len() >= node_limit {
                        truncated = true;
                        break;
                    }
                }
            }

            if depth < depth_limit {
                let mut child_opt = unsafe { walker.GetFirstChildElement(&el).ok() };
                while let Some(child) = child_opt {
                    if total_visited as usize + queue.len() >= max_visited as usize {
                        truncated = true;
                        break;
                    }
                    let next = unsafe { walker.GetNextSiblingElement(&child).ok() };
                    queue.push_back((child, depth + 1));
                    child_opt = next;
                }
            }
        }

        let snapshot = ComputerUiTreeSnapshot {
            window,
            nodes,
            total_visited,
            truncated,
            elapsed_ms: started.elapsed().as_millis() as u64,
        };
        Ok((snapshot, cached))
    }

    fn locate_live_element(
        uia: &IUIAutomation,
        target: &CachedUiTarget,
    ) -> anyhow::Result<IUIAutomationElement> {
        if target.runtime_id.is_empty() {
            anyhow::bail!("UI_ELEMENT_STALE: Target element has no UIA RuntimeId.");
        }
        let hwnd = HWND(target.hwnd_raw as *mut c_void);
        let root = unsafe {
            uia.ElementFromHandle(hwnd)
                .map_err(|e| anyhow::anyhow!("UI_ELEMENT_STALE: Target window unavailable ({e})"))?
        };
        let walker = unsafe {
            uia.ControlViewWalker()
                .map_err(|e| anyhow::anyhow!("UI Automation ControlViewWalker failed: {e}"))?
        };

        // Bounded BFS lookup prevents FindFirst(TreeScope_Subtree) from blocking indefinitely
        // on huge stale browser/Electron trees when the target control has been destroyed.
        let max_depth = target.node.depth.saturating_add(2).clamp(2, 12);
        let max_visited: u32 = 3500;
        let time_budget = Duration::from_millis(2500);
        let started = Instant::now();

        let mut queue: VecDeque<(IUIAutomationElement, u32)> = VecDeque::new();
        queue.push_back((root, 0));
        let mut visited: u32 = 0;

        while let Some((el, depth)) = queue.pop_front() {
            if visited >= max_visited || started.elapsed() >= time_budget {
                break;
            }
            visited += 1;

            if depth > 0 && read_runtime_id(&el) == target.runtime_id {
                return Ok(el);
            }

            if depth < max_depth {
                let mut child_opt = unsafe { walker.GetFirstChildElement(&el).ok() };
                while let Some(child) = child_opt {
                    if visited as usize + queue.len() >= max_visited as usize {
                        break;
                    }
                    let next = unsafe { walker.GetNextSiblingElement(&child).ok() };
                    queue.push_back((child, depth + 1));
                    child_opt = next;
                }
            }
        }

        anyhow::bail!(
            "UI_ELEMENT_STALE: Control '{}' is no longer present in the window (or lookup budget exceeded). Call computer_ui_tree to refresh.",
            target.node.ref_id
        )
    }

    pub fn invoke_ui_target(
        target: &CachedUiTarget,
        action: UiInvokeAction,
    ) -> anyhow::Result<String> {
        let _com = ComInitGuard::init()?;
        let uia = create_uia()?;
        let el = locate_live_element(&uia, target)?;

        let is_enabled = unsafe { el.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true) };
        if !is_enabled {
            anyhow::bail!("UI_ELEMENT_DISABLED: Control '{}' is currently disabled.", target.node.ref_id);
        }

        unsafe {
            match action {
                UiInvokeAction::Invoke => {
                    let pat = el
                        .GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
                        .map_err(|_| {
                            anyhow::anyhow!(
                                "PATTERN_UNSUPPORTED: Control '{}' does not support InvokePattern.",
                                target.node.ref_id
                            )
                        })?;
                    pat.Invoke()
                        .map_err(|e| anyhow::anyhow!("UIA Invoke failed: {e}"))?;
                    Ok("invoke".to_string())
                }
                UiInvokeAction::Toggle => {
                    let pat = el
                        .GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
                        .map_err(|_| {
                            anyhow::anyhow!(
                                "PATTERN_UNSUPPORTED: Control '{}' does not support TogglePattern.",
                                target.node.ref_id
                            )
                        })?;
                    pat.Toggle()
                        .map_err(|e| anyhow::anyhow!("UIA Toggle failed: {e}"))?;
                    Ok("toggle".to_string())
                }
                UiInvokeAction::Select => {
                    let pat = el
                        .GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                            UIA_SelectionItemPatternId,
                        )
                        .map_err(|_| {
                            anyhow::anyhow!(
                                "PATTERN_UNSUPPORTED: Control '{}' does not support SelectionItemPattern.",
                                target.node.ref_id
                            )
                        })?;
                    pat.Select()
                        .map_err(|e| anyhow::anyhow!("UIA Select failed: {e}"))?;
                    Ok("select".to_string())
                }
                UiInvokeAction::Expand => {
                    let pat = el
                        .GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(
                            UIA_ExpandCollapsePatternId,
                        )
                        .map_err(|_| {
                            anyhow::anyhow!(
                                "PATTERN_UNSUPPORTED: Control '{}' does not support ExpandCollapsePattern.",
                                target.node.ref_id
                            )
                        })?;
                    pat.Expand()
                        .map_err(|e| anyhow::anyhow!("UIA Expand failed: {e}"))?;
                    Ok("expand".to_string())
                }
                UiInvokeAction::Collapse => {
                    let pat = el
                        .GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(
                            UIA_ExpandCollapsePatternId,
                        )
                        .map_err(|_| {
                            anyhow::anyhow!(
                                "PATTERN_UNSUPPORTED: Control '{}' does not support ExpandCollapsePattern.",
                                target.node.ref_id
                            )
                        })?;
                    pat.Collapse()
                        .map_err(|e| anyhow::anyhow!("UIA Collapse failed: {e}"))?;
                    Ok("collapse".to_string())
                }
                UiInvokeAction::Focus => {
                    el.SetFocus()
                        .map_err(|e| anyhow::anyhow!("UIA SetFocus failed: {e}"))?;
                    Ok("focus".to_string())
                }
                UiInvokeAction::Auto => {
                    if let Ok(pat) =
                        el.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
                    {
                        pat.Invoke()
                            .map_err(|e| anyhow::anyhow!("UIA Invoke failed: {e}"))?;
                        return Ok("invoke".to_string());
                    }
                    if let Ok(pat) =
                        el.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
                    {
                        pat.Toggle()
                            .map_err(|e| anyhow::anyhow!("UIA Toggle failed: {e}"))?;
                        return Ok("toggle".to_string());
                    }
                    if let Ok(pat) = el.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                        UIA_SelectionItemPatternId,
                    ) {
                        pat.Select()
                            .map_err(|e| anyhow::anyhow!("UIA Select failed: {e}"))?;
                        return Ok("select".to_string());
                    }
                    if let Ok(pat) = el.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(
                        UIA_ExpandCollapsePatternId,
                    ) {
                        let expanded = pat
                            .CurrentExpandCollapseState()
                            .map(|s| s == ExpandCollapseState_Expanded)
                            .unwrap_or(false);
                        if expanded {
                            pat.Collapse()
                                .map_err(|e| anyhow::anyhow!("UIA Collapse failed: {e}"))?;
                            return Ok("collapse".to_string());
                        }
                        pat.Expand()
                            .map_err(|e| anyhow::anyhow!("UIA Expand failed: {e}"))?;
                        return Ok("expand".to_string());
                    }
                    anyhow::bail!(
                        "PATTERN_UNSUPPORTED: Control '{}' ({}) exposes no pointerless invoke/toggle/select/expand pattern. Use computer_click on its rect if needed.",
                        target.node.ref_id,
                        target.node.control_type
                    )
                }
            }
        }
    }

    pub fn set_ui_target_value(target: &CachedUiTarget, value: &str) -> anyhow::Result<String> {
        let _com = ComInitGuard::init()?;
        let uia = create_uia()?;
        let el = locate_live_element(&uia, target)?;

        let is_enabled = unsafe { el.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true) };
        if !is_enabled {
            anyhow::bail!("UI_ELEMENT_DISABLED: Control '{}' is currently disabled.", target.node.ref_id);
        }

        unsafe {
            let pat = el
                .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                .map_err(|_| {
                    anyhow::anyhow!(
                        "PATTERN_UNSUPPORTED: Control '{}' ({}) does not support pointerless ValuePattern.SetValue.",
                        target.node.ref_id,
                        target.node.control_type
                    )
                })?;
            let is_ro = pat
                .CurrentIsReadOnly()
                .map(|b| b.as_bool())
                .unwrap_or(false);
            if is_ro {
                anyhow::bail!(
                    "UI_ELEMENT_READONLY: Control '{}' is read-only.",
                    target.node.ref_id
                );
            }
            let bstr = BSTR::from(value);
            pat.SetValue(&bstr)
                .map_err(|e| anyhow::anyhow!("UIA ValuePattern.SetValue failed: {e}"))?;
            Ok("value".to_string())
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    pub use crate::computer_macos::native::{
        capture_window_ui_tree, invoke_ui_target, is_valid_window_handle, set_ui_target_value,
    };
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::{CachedUiTarget, ComputerUiTreeSnapshot, UiInvokeAction};
    use crate::computer_native::ComputerWindowInfo;

    pub fn is_valid_window_handle(_hwnd_raw: isize) -> bool {
        false
    }

    pub fn capture_window_ui_tree(
        _hwnd_raw: isize,
        _window: ComputerWindowInfo,
        _max_depth: u32,
        _max_nodes: usize,
        _query: Option<&str>,
    ) -> anyhow::Result<(ComputerUiTreeSnapshot, Vec<CachedUiTarget>)> {
        anyhow::bail!("Native UI Automation / Accessibility is only supported on Windows and macOS.")
    }

    pub fn invoke_ui_target(
        _target: &CachedUiTarget,
        _action: UiInvokeAction,
    ) -> anyhow::Result<String> {
        anyhow::bail!("Native UI Automation / Accessibility is only supported on Windows and macOS.")
    }

    pub fn set_ui_target_value(_target: &CachedUiTarget, _value: &str) -> anyhow::Result<String> {
        anyhow::bail!("Native UI Automation / Accessibility is only supported on Windows and macOS.")
    }
}

pub use platform::{
    capture_window_ui_tree, invoke_ui_target, is_valid_window_handle, set_ui_target_value,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_password_values_and_truncates_normal_previews() {
        assert_eq!(
            sanitize_ui_value_preview("SuperSecret123!", true),
            Some("[REDACTED_PASSWORD]".to_string())
        );
        assert_eq!(sanitize_ui_value_preview("   \n\t ", false), None);
        assert_eq!(
            sanitize_ui_value_preview("  Hello\nWorld  ", false),
            Some("Hello World".to_string())
        );
        let long = "中".repeat(100);
        let truncated = sanitize_ui_value_preview(&long, false).expect("preview");
        assert!(truncated.ends_with('…'));
        assert_eq!(truncated.chars().count(), 81);
    }

    #[test]
    fn parses_ui_invoke_actions_and_filters_nodes_cleanly() {
        assert_eq!(UiInvokeAction::parse(None).unwrap(), UiInvokeAction::Auto);
        assert_eq!(
            UiInvokeAction::parse(Some("toggle")).unwrap(),
            UiInvokeAction::Toggle
        );
        assert_eq!(
            UiInvokeAction::parse(Some("EXPAND")).unwrap(),
            UiInvokeAction::Expand
        );
        assert!(UiInvokeAction::parse(Some("unknown")).is_err());

        assert!(is_meaningful_ui_node(
            "Button",
            "Save",
            None,
            &["invoke".to_string()],
            2
        ));
        assert!(!is_meaningful_ui_node("Pane", "", None, &[], 2));
        assert!(!is_meaningful_ui_node(
            "Window",
            "Root",
            None,
            &["invoke".to_string()],
            0
        ));
        assert!(node_matches_query(
            "submit",
            "Button",
            "Submit Form",
            None,
            None
        ));
        assert!(!node_matches_query("cancel", "Button", "Submit Form", None, None));
    }

    #[test]
    fn ref_store_isolates_sessions_and_clears_on_stop() {
        let store = UiaRefStore::new();
        let node = ComputerUiNode {
            ref_id: "u1".to_string(),
            control_type: "Button".to_string(),
            name: "OK".to_string(),
            automation_id: Some("btnOk".to_string()),
            class_name: None,
            is_enabled: true,
            is_offscreen: false,
            has_keyboard_focus: false,
            is_password: false,
            value_preview: None,
            rect: ComputerRect {
                left: 10,
                top: 20,
                width: 80,
                height: 30,
            },
            patterns: vec!["invoke".to_string()],
            depth: 2,
        };
        store.replace_session(
            Some("sess-a"),
            vec![CachedUiTarget {
                hwnd_raw: 12345,
                window_pid: 42,
                runtime_id: vec![42, 1001],
                node,
            }],
        );
        assert!(store.get(Some("sess-a"), "u1").is_some());
        assert!(store.get(Some("sess-b"), "u1").is_none());

        store.clear_all();
        assert!(store.get(Some("sess-a"), "u1").is_none());
    }
}
