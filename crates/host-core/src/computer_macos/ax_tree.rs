//! macOS AXRole normalization and AXUIElement pointerless UI tree & actions.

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

#[cfg(target_os = "macos")]
pub(super) mod native {
    use super::{is_ax_interactive_role, normalize_ax_role};
    use crate::computer_macos::native::{
        cf_string, cf_string_to_rust, kCFBooleanTrue, AXUIElementCopyAttributeValue,
        AXUIElementCreateApplication, AXUIElementPerformAction, AXUIElementRef,
        AXUIElementSetAttributeValue, AXValueGetTypeID, AXValueGetValue, CFArrayGetCount,
        CFArrayGetTypeID, CFArrayGetValueAtIndex, CFBooleanGetTypeID, CFBooleanGetValue,
        CFGetTypeID, CFIndex, CFRelease, CFRetain, CFTypeRef, CGPoint, CGSize, CfGuard,
        K_AX_ERROR_SUCCESS, K_AX_VALUE_CGPOINT_TYPE, K_AX_VALUE_CGSIZE_TYPE,
    };
    use crate::computer_macos::window::native::{
        ensure_accessibility_permission, inspect_hwnd_raw, primary_scale_and_mapper,
    };
    use crate::computer_macos::MacOsCoordinateMapper;
    use crate::computer_native::{ComputerRect, ComputerWindowInfo};
    use crate::computer_uia::{
        is_meaningful_ui_node, node_matches_query, sanitize_ui_value_preview, CachedUiTarget,
        ComputerUiNode, ComputerUiTreeSnapshot, UiInvokeAction,
    };
    use std::collections::VecDeque;
    use std::ffi::c_void;
    use std::time::Instant;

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

    pub(in crate::computer_macos) fn ax_find_window_for_target(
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
                                let child =
                                    CFArrayGetValueAtIndex(children_raw, idx) as AXUIElementRef;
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
        let mut current =
            ax_root_window_for_target(target.window_pid, target_win.as_ref(), &mapper)?;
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
