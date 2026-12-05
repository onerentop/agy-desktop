use super::{extract_native_err_code, make_rejected, ExecContext};
use crate::handlers::{param_str, ParamError};
use crate::{computer_native, computer_uia};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle_focus_hint(exec: &ExecContext<'_>) -> Result<Value> {
    let window_title = exec
        .params
        .get("windowTitle")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let target_process = exec
        .params
        .get("targetProcess")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if window_title.is_empty() && target_process.is_empty() {
        return Err(anyhow::Error::new(ParamError(
            "Provide windowTitle or targetProcess to focus a window.".to_string(),
        )));
    }
    let preflight = exec.ctx.computer.preflight_lease_check(exec.session_id);
    if !preflight.allowed {
        return Ok(json!({
            "ok": false,
            "check": preflight,
            "message": preflight.reason,
        }));
    }
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }
    #[cfg(any(windows, target_os = "macos"))]
    {
        let Some((hwnd, info)) =
            computer_native::find_window_by_hint(window_title, target_process, exec.self_pid)
        else {
            return Ok(make_rejected(
                "WINDOW_NOT_FOUND",
                format!(
                    "No visible window matched \"{}\"",
                    if !window_title.is_empty() {
                        window_title
                    } else {
                        target_process
                    }
                ),
                preflight.remaining_steps,
                false,
            ));
        };
        let check = exec.ctx.computer.check_action(
            &info.process_name,
            &info.title,
            Some(info.pid),
            exec.self_pid,
            "focus_hint",
            exec.session_id,
        );
        if !check.allowed {
            exec.record_audit(
                "computer.action_blocked",
                &format!(
                    "Blocked focus_hint on {}: {}",
                    info.process_name, check.code
                ),
                json!({
                    "code": check.code,
                    "targetProcess": info.process_name,
                    "targetTitle": info.title,
                }),
                "warn",
            );
            return Ok(json!({
                "ok": false,
                "check": check,
                "message": check.reason,
                "targetWindow": info,
            }));
        }
        let ok = computer_native::bring_hwnd_to_foreground(hwnd);
        exec.record_audit(
            "computer.focus_hint",
            &format!("Focused {} ({})", info.process_name, info.title),
            json!({
                "targetProcess": info.process_name,
                "targetTitle": info.title,
                "focused": ok,
                "remainingSteps": check.remaining_steps,
            }),
            "info",
        );
        Ok(json!({
            "ok": ok,
            "check": check,
            "message": if ok {
                format!("Focused window ({} | {})", info.process_name, info.title)
            } else {
                format!("Attempted to focus window ({} | {}) but OS did not transfer foreground focus", info.process_name, info.title)
            },
            "targetWindow": info,
        }))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Ok(make_rejected(
            "UNSUPPORTED_PLATFORM",
            "Native window focus in host-core is currently supported on Windows and macOS."
                .to_string(),
            preflight.remaining_steps,
            false,
        ))
    }
}

pub(super) fn handle_ui_tree(exec: &ExecContext<'_>) -> Result<Value> {
    let is_som_overlay = exec.action_kind == "ui_tree_som";
    let window_title = exec
        .params
        .get("windowTitle")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let target_process = exec
        .params
        .get("targetProcess")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let max_depth = exec
        .params
        .get("maxDepth")
        .and_then(Value::as_u64)
        .map(|v| (v as u32).clamp(1, 12))
        .unwrap_or(6);
    let max_nodes = exec
        .params
        .get("maxNodes")
        .and_then(Value::as_u64)
        .map(|v| (v as usize).clamp(1, 250))
        .unwrap_or(120);
    let query = exec
        .params
        .get("query")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let preflight = exec.ctx.computer.preflight_lease_check(exec.session_id);
    if !preflight.allowed {
        return Ok(json!({
            "ok": false,
            "check": preflight,
            "message": preflight.reason,
        }));
    }
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }

    #[cfg(any(windows, target_os = "macos"))]
    {
        let resolved = if !window_title.is_empty() || !target_process.is_empty() {
            computer_native::find_window_by_hint(window_title, target_process, exec.self_pid)
                .map(|(hwnd, info)| (hwnd as isize, info))
        } else {
            computer_native::inspect_foreground_hwnd_raw()
        };
        let Some((hwnd_raw, info)) = resolved else {
            return Ok(make_rejected(
                "WINDOW_NOT_FOUND",
                if !window_title.is_empty() || !target_process.is_empty() {
                    format!(
                        "No visible window matched \"{}\"",
                        if !window_title.is_empty() {
                            window_title
                        } else {
                            target_process
                        }
                    )
                } else {
                    "No foreground window detected.".to_string()
                },
                preflight.remaining_steps,
                false,
            ));
        };

        let check = if is_som_overlay {
            exec.ctx.computer.validate_target_only(
                &info.process_name,
                &info.title,
                Some(info.pid),
                exec.self_pid,
                "ui_tree",
            )
        } else {
            exec.ctx.computer.check_action(
                &info.process_name,
                &info.title,
                Some(info.pid),
                exec.self_pid,
                "ui_tree",
                exec.session_id,
            )
        };
        if !check.allowed {
            if !is_som_overlay {
                exec.record_audit(
                    "computer.action_blocked",
                    &format!("Blocked ui_tree on {}: {}", info.process_name, check.code),
                    json!({
                        "code": check.code,
                        "targetProcess": info.process_name,
                        "targetTitle": info.title,
                    }),
                    "warn",
                );
            }
            return Ok(json!({
                "ok": false,
                "check": check,
                "message": check.reason,
                "targetWindow": info,
            }));
        }

        match computer_uia::capture_window_ui_tree(
            hwnd_raw,
            info.clone(),
            max_depth,
            max_nodes,
            query,
        ) {
            Ok((snapshot, cached)) => {
                let node_count = snapshot.nodes.len();
                let elapsed_ms = snapshot.elapsed_ms;
                let truncated = snapshot.truncated;
                exec.ctx.uia_refs.replace_session(exec.session_id, cached);
                exec.record_audit(
                    "computer.ui_tree",
                    &format!(
                        "Captured UIA tree ({node_count} controls) from {}",
                        info.process_name
                    ),
                    json!({
                        "targetProcess": info.process_name,
                        "nodeCount": node_count,
                        "totalVisited": snapshot.total_visited,
                        "truncated": truncated,
                        "elapsedMs": elapsed_ms,
                        "remainingSteps": check.remaining_steps,
                    }),
                    "info",
                );
                Ok(json!({
                    "ok": true,
                    "check": check,
                    "message": format!(
                        "Captured {} UI controls from {} ({}) in {}ms{}",
                        node_count,
                        info.process_name,
                        info.title,
                        elapsed_ms,
                        if truncated { " [truncated]" } else { "" }
                    ),
                    "targetWindow": info,
                    "uiTree": snapshot,
                }))
            }
            Err(err) => {
                let msg = err.to_string();
                let err_code = extract_native_err_code(&msg, "UIA_TREE_FAILED");
                Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": err_code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": format!("UI Automation tree capture failed: {err}"),
                    "targetWindow": info,
                }))
            }
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (
            is_som_overlay,
            window_title,
            target_process,
            max_depth,
            max_nodes,
            query,
        );
        Ok(make_rejected(
            "UNSUPPORTED_PLATFORM",
            "Native UI Automation / Accessibility is only supported on Windows and macOS."
                .to_string(),
            preflight.remaining_steps,
            false,
        ))
    }
}

pub(super) fn handle_ui_invoke(exec: &ExecContext<'_>) -> Result<Value> {
    let ref_id = param_str(exec.params, "refId")?.trim();
    if ref_id.is_empty() {
        return Err(anyhow::Error::new(ParamError(
            "'refId' cannot be empty".to_string(),
        )));
    }
    let ui_action =
        computer_uia::UiInvokeAction::parse(exec.params.get("uiAction").and_then(Value::as_str))
            .map_err(|e| anyhow::Error::new(ParamError(e.to_string())))?;

    let preflight = exec.ctx.computer.preflight_lease_check(exec.session_id);
    if !preflight.allowed {
        return Ok(json!({
            "ok": false,
            "check": preflight,
            "message": preflight.reason,
        }));
    }
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }

    #[cfg(any(windows, target_os = "macos"))]
    {
        let Some(target) = exec.ctx.uia_refs.get(exec.session_id, ref_id) else {
            return Ok(make_rejected(
                "UI_REF_NOT_FOUND",
                format!("Unknown UI control refId '{ref_id}'. Call computer_ui_tree first."),
                preflight.remaining_steps,
                false,
            ));
        };
        if !computer_uia::is_valid_window_handle(target.hwnd_raw) {
            return Ok(make_rejected(
                "UI_ELEMENT_STALE",
                format!(
                    "Target window for '{ref_id}' is no longer open. Call computer_ui_tree again."
                ),
                preflight.remaining_steps,
                false,
            ));
        }
        let Some(live_win) = computer_native::inspect_hwnd_raw(target.hwnd_raw) else {
            return Ok(make_rejected(
                "UI_ELEMENT_STALE",
                format!("Could not inspect live window for '{ref_id}'."),
                preflight.remaining_steps,
                false,
            ));
        };
        if live_win.pid != target.window_pid {
            return Ok(make_rejected(
                "UI_ELEMENT_STALE",
                format!("Target window handle for '{ref_id}' changed process ownership. Call computer_ui_tree again."),
                preflight.remaining_steps,
                false,
            ));
        }

        let required_pattern: Option<&str> = match ui_action {
            computer_uia::UiInvokeAction::Invoke => Some("invoke"),
            computer_uia::UiInvokeAction::Toggle => Some("toggle"),
            computer_uia::UiInvokeAction::Select => Some("select"),
            computer_uia::UiInvokeAction::Expand | computer_uia::UiInvokeAction::Collapse => {
                Some("expand")
            }
            computer_uia::UiInvokeAction::Auto | computer_uia::UiInvokeAction::Focus => None,
        };
        let preflight_pattern_unsupported = match required_pattern {
            Some(req) => !target.node.patterns.iter().any(|p| p == req),
            None => {
                matches!(ui_action, computer_uia::UiInvokeAction::Auto)
                    && target.node.patterns.is_empty()
            }
        };
        if preflight_pattern_unsupported {
            let msg = format!(
                "PATTERN_UNSUPPORTED: Control '{}' ({}) does not support requested UIA action.",
                target.node.ref_id, target.node.control_type
            );
            return Ok(json!({
                "ok": false,
                "check": {
                    "allowed": false,
                    "code": "PATTERN_UNSUPPORTED",
                    "reason": msg,
                    "remainingSteps": preflight.remaining_steps,
                },
                "message": msg,
                "targetWindow": live_win,
                "uiNode": target.node,
            }));
        }

        let check = exec.ctx.computer.check_action(
            &live_win.process_name,
            &live_win.title,
            Some(live_win.pid),
            exec.self_pid,
            "ui_invoke",
            exec.session_id,
        );
        if !check.allowed {
            exec.record_audit(
                "computer.action_blocked",
                &format!(
                    "Blocked ui_invoke on {}: {}",
                    live_win.process_name, check.code
                ),
                json!({
                    "code": check.code,
                    "refId": ref_id,
                    "targetProcess": live_win.process_name,
                }),
                "warn",
            );
            return Ok(json!({
                "ok": false,
                "check": check,
                "message": check.reason,
                "targetWindow": live_win,
            }));
        }

        match computer_uia::invoke_ui_target(&target, ui_action) {
            Ok(executed_pattern) => {
                exec.record_audit(
                    "computer.ui_invoke",
                    &format!(
                        "Pointerless UIA '{}' on {} [{}]",
                        executed_pattern, target.node.ref_id, live_win.process_name
                    ),
                    json!({
                        "refId": target.node.ref_id,
                        "controlType": target.node.control_type,
                        "pattern": executed_pattern,
                        "targetProcess": live_win.process_name,
                        "remainingSteps": check.remaining_steps,
                    }),
                    "info",
                );
                Ok(json!({
                    "ok": true,
                    "check": check,
                    "message": format!(
                        "Executed pointerless UIA '{}' on {} ({}: \"{}\") in {}",
                        executed_pattern,
                        target.node.ref_id,
                        target.node.control_type,
                        target.node.name,
                        live_win.process_name
                    ),
                    "targetWindow": live_win,
                    "uiNode": target.node,
                    "executedPattern": executed_pattern,
                }))
            }
            Err(err) => {
                let msg = err.to_string();
                let err_code = msg
                    .split_once(':')
                    .map(|(prefix, _)| prefix.trim())
                    .filter(|p| {
                        !p.is_empty() && p.chars().all(|c| c.is_ascii_uppercase() || c == '_')
                    })
                    .unwrap_or("UIA_INVOKE_FAILED");
                Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": err_code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": msg,
                    "targetWindow": live_win,
                    "uiNode": target.node,
                }))
            }
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (ref_id, ui_action);
        Ok(make_rejected(
            "UNSUPPORTED_PLATFORM",
            "Native UI Automation / Accessibility is only supported on Windows and macOS."
                .to_string(),
            preflight.remaining_steps,
            false,
        ))
    }
}

pub(super) fn handle_ui_set_value(exec: &ExecContext<'_>) -> Result<Value> {
    let ref_id = param_str(exec.params, "refId")?.trim();
    if ref_id.is_empty() {
        return Err(anyhow::Error::new(ParamError(
            "'refId' cannot be empty".to_string(),
        )));
    }
    let value = param_str(exec.params, "value")?;
    let char_count = value.chars().count();
    if char_count > 2000 {
        return Err(anyhow::Error::new(ParamError(
            "'value' exceeds 2000 character safety limit".to_string(),
        )));
    }

    let preflight = exec.ctx.computer.preflight_lease_check(exec.session_id);
    if !preflight.allowed {
        return Ok(json!({
            "ok": false,
            "check": preflight,
            "message": preflight.reason,
        }));
    }
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }

    #[cfg(any(windows, target_os = "macos"))]
    {
        let Some(target) = exec.ctx.uia_refs.get(exec.session_id, ref_id) else {
            return Ok(make_rejected(
                "UI_REF_NOT_FOUND",
                format!("Unknown UI control refId '{ref_id}'. Call computer_ui_tree first."),
                preflight.remaining_steps,
                false,
            ));
        };
        if !computer_uia::is_valid_window_handle(target.hwnd_raw) {
            return Ok(make_rejected(
                "UI_ELEMENT_STALE",
                format!(
                    "Target window for '{ref_id}' is no longer open. Call computer_ui_tree again."
                ),
                preflight.remaining_steps,
                false,
            ));
        }
        let Some(live_win) = computer_native::inspect_hwnd_raw(target.hwnd_raw) else {
            return Ok(make_rejected(
                "UI_ELEMENT_STALE",
                format!("Could not inspect live window for '{ref_id}'."),
                preflight.remaining_steps,
                false,
            ));
        };
        if live_win.pid != target.window_pid {
            return Ok(make_rejected(
                "UI_ELEMENT_STALE",
                format!("Target window handle for '{ref_id}' changed process ownership. Call computer_ui_tree again."),
                preflight.remaining_steps,
                false,
            ));
        }

        if !target.node.patterns.iter().any(|p| p == "value") {
            let msg = format!(
                "PATTERN_UNSUPPORTED: Control '{}' ({}) does not support pointerless ValuePattern.SetValue.",
                target.node.ref_id, target.node.control_type
            );
            return Ok(json!({
                "ok": false,
                "check": {
                    "allowed": false,
                    "code": "PATTERN_UNSUPPORTED",
                    "reason": msg,
                    "remainingSteps": preflight.remaining_steps,
                },
                "message": msg,
                "targetWindow": live_win,
                "uiNode": target.node,
            }));
        }

        let check = exec.ctx.computer.check_action(
            &live_win.process_name,
            &live_win.title,
            Some(live_win.pid),
            exec.self_pid,
            "ui_set_value",
            exec.session_id,
        );
        if !check.allowed {
            exec.record_audit(
                "computer.action_blocked",
                &format!(
                    "Blocked ui_set_value on {}: {}",
                    live_win.process_name, check.code
                ),
                json!({
                    "code": check.code,
                    "refId": ref_id,
                    "targetProcess": live_win.process_name,
                    "charCount": char_count,
                }),
                "warn",
            );
            return Ok(json!({
                "ok": false,
                "check": check,
                "message": check.reason,
                "targetWindow": live_win,
            }));
        }

        match computer_uia::set_ui_target_value(&target, value) {
            Ok(executed_pattern) => {
                // Never log plaintext input into audit logs.
                exec.record_audit(
                    "computer.ui_set_value",
                    &format!(
                        "Set {char_count} char(s) pointerlessly on {} [{}]",
                        target.node.ref_id, live_win.process_name
                    ),
                    json!({
                        "refId": target.node.ref_id,
                        "controlType": target.node.control_type,
                        "charCount": char_count,
                        "targetProcess": live_win.process_name,
                        "remainingSteps": check.remaining_steps,
                    }),
                    "info",
                );
                Ok(json!({
                    "ok": true,
                    "check": check,
                    "message": format!(
                        "Set {char_count} character(s) pointerlessly on {} ({}) in {}",
                        target.node.ref_id, target.node.control_type, live_win.process_name
                    ),
                    "targetWindow": live_win,
                    "uiNode": target.node,
                    "executedPattern": executed_pattern,
                }))
            }
            Err(err) => {
                let msg = err.to_string();
                let err_code = msg
                    .split_once(':')
                    .map(|(prefix, _)| prefix.trim())
                    .filter(|p| {
                        !p.is_empty() && p.chars().all(|c| c.is_ascii_uppercase() || c == '_')
                    })
                    .unwrap_or("UIA_INVOKE_FAILED");
                Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": err_code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": msg,
                    "targetWindow": live_win,
                    "uiNode": target.node,
                }))
            }
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (ref_id, value, char_count);
        Ok(make_rejected(
            "UNSUPPORTED_PLATFORM",
            "Native UI Automation / Accessibility is only supported on Windows and macOS."
                .to_string(),
            preflight.remaining_steps,
            false,
        ))
    }
}
