use super::{param_str, ParamError};
use crate::{computer_native, computer_uia, computer_wgc, HostContext};
use anyhow::Result;
use serde_json::{json, Value};
use std::sync::Arc;

pub(super) fn handle_computer_native_execute(ctx: &HostContext, params: &Value) -> Result<Value> {
    let action_kind = params
        .get("actionKind")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let session_id = params.get("sessionId").and_then(Value::as_str);
    let self_pid = params
        .get("selfPid")
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok());

    let record_audit = |action: &str, summary: &str, detail: Value, severity: &str| {
        let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
        let _ = db.audit_record(
            "computer_use",
            action,
            "agent",
            session_id,
            summary,
            &detail,
            severity,
        );
    };

    let make_rejected = |code: &str, reason: String, remaining_steps: u32, corner: bool| -> Value {
        json!({
            "ok": false,
            "check": {
                "allowed": false,
                "code": code,
                "reason": reason,
                "remainingSteps": remaining_steps,
            },
            "message": reason,
            "cornerAbortTriggered": corner,
        })
    };

    let extract_native_err_code = |msg: &str, default_code: &'static str| -> String {
        if msg.starts_with("MACOS_PERMISSION_REQUIRED:") || msg.contains("MACOS_PERMISSION_REQUIRED") {
            return "MACOS_PERMISSION_REQUIRED".to_string();
        }
        msg.split_once(':')
            .map(|(prefix, _)| prefix.trim())
            .filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_uppercase() || c == '_'))
            .unwrap_or(default_code)
            .to_string()
    };

    if action_kind == "check_sensitive_windows" {
        let preflight = ctx.computer.preflight_lease_check(session_id);
        if !preflight.allowed {
            return Ok(json!({
                "ok": false,
                "check": preflight,
                "message": preflight.reason,
            }));
        }
        let visible: Vec<(String, String)> = computer_native::list_visible_windows()
            .into_iter()
            .map(|w| (w.process_name, w.title))
            .collect();
        let blocked_window = ctx.computer.find_blocked_visible_window(&visible);
        return Ok(json!({
            "ok": true,
            "check": preflight,
            "message": match &blocked_window {
                Some(name) => format!("Sensitive window visible: {name}"),
                None => "No blocked sensitive windows visible.".to_string(),
            },
            "blockedWindow": blocked_window,
        }));
    }

    let check_corner_abort = || -> Option<Value> {
        if computer_native::is_cursor_in_abort_corner() {
            let _ = ctx.computer.emergency_stop();
            ctx.uia_refs.clear_all();
            computer_wgc::release_all_wgc_sessions();
            record_audit(
                "computer.corner_abort",
                "Corner-abort failsafe triggered: cursor moved to top-left corner, revoked active lease",
                json!({ "actionKind": action_kind }),
                "warn",
            );
            return Some(make_rejected(
                "CORNER_ABORT_TRIGGERED",
                "Corner-abort failsafe triggered (cursor in top-left corner). Active Computer Use lease has been revoked.".to_string(),
                0,
                true,
            ));
        }
        None
    };

    if action_kind == "capture_screen_fast" {
        let preflight = ctx.computer.preflight_lease_check(session_id);
        if !preflight.allowed {
            return Ok(json!({
                "ok": false,
                "check": preflight,
                "message": preflight.reason,
            }));
        }
        if let Some(aborted) = check_corner_abort() {
            return Ok(aborted);
        }

        let req_window_title = params
            .get("windowTitle")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        let req_target_process = params
            .get("targetProcess")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();

        // Single-window fast path (WGC on Windows, CGWindowListCreateImage on macOS).
        if !req_window_title.is_empty() {
            #[cfg(any(windows, target_os = "macos"))]
            {
                let Some((hwnd, win_info)) = computer_native::find_window_by_hint(
                    req_window_title,
                    req_target_process,
                    self_pid,
                ) else {
                    return Ok(make_rejected(
                        "WINDOW_NOT_FOUND",
                        format!(
                            "Requested window \"{req_window_title}\" was not found; refusing to fall back to full-screen capture."
                        ),
                        preflight.remaining_steps,
                        false,
                    ));
                };

                let target_check = ctx.computer.validate_target_only(
                    &win_info.process_name,
                    &win_info.title,
                    Some(win_info.pid),
                    self_pid,
                    "screenshot",
                );
                if !target_check.allowed {
                    return Ok(make_rejected(
                        &target_check.code,
                        target_check.reason,
                        preflight.remaining_steps,
                        false,
                    ));
                }

                let max_edge = params
                    .get("maxEdge")
                    .and_then(Value::as_i64)
                    .map(|v| (v as i32).clamp(320, 3840))
                    .unwrap_or(1440);
                let capture = match computer_native::capture_window_bgra_to_file(
                    hwnd,
                    win_info.rect,
                    max_edge,
                ) {
                    Ok(c) => c,
                    Err(err) => {
                        let msg = err.to_string();
                        let code = extract_native_err_code(&msg, "NATIVE_CAPTURE_FAILED");
                        return Ok(make_rejected(
                            &code,
                            format!("Native window capture failed: {msg}"),
                            preflight.remaining_steps,
                            false,
                        ));
                    }
                };

                let want_annotate = params
                    .get("annotate")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let mut som_ui_tree: Option<computer_uia::ComputerUiTreeSnapshot> = None;
                let mut som_skipped_reason: Option<String> = None;
                if want_annotate {
                    let max_depth = params
                        .get("maxDepth")
                        .and_then(Value::as_u64)
                        .map(|v| (v as u32).clamp(1, 12))
                        .unwrap_or(8);
                    let max_nodes = params
                        .get("maxNodes")
                        .and_then(Value::as_u64)
                        .map(|v| (v as usize).clamp(1, 250))
                        .unwrap_or(120);
                    match computer_uia::capture_window_ui_tree(
                        hwnd as isize,
                        win_info.clone(),
                        max_depth,
                        max_nodes,
                        None,
                    ) {
                        Ok((snapshot, cached)) => {
                            ctx.uia_refs.replace_session(session_id, cached);
                            som_ui_tree = Some(snapshot);
                        }
                        Err(err) => {
                            som_skipped_reason =
                                Some(format!("UI Automation tree capture failed: {err}"));
                        }
                    }
                }

                let check = ctx.computer.check_action(
                    &win_info.process_name,
                    &win_info.title,
                    Some(win_info.pid),
                    self_pid,
                    "screenshot",
                    session_id,
                );
                if !check.allowed {
                    let _ = std::fs::remove_file(&capture.bgra_path);
                    return Ok(json!({
                        "ok": false,
                        "check": check,
                        "message": check.reason,
                    }));
                }

                let metrics = computer_native::get_display_metrics();
                return Ok(json!({
                    "ok": true,
                    "check": check,
                    "message": format!(
                        "Captured native window \"{}\" ({}x{}) in {}ms",
                        win_info.title, capture.width, capture.height, capture.elapsed_ms
                    ),
                    "displayMetrics": metrics,
                    "targetWindow": win_info,
                    "nativeCapture": capture,
                    "uiTree": som_ui_tree,
                    "somSkippedReason": som_skipped_reason,
                }));
            }
            #[cfg(not(any(windows, target_os = "macos")))]
            {
                return Ok(make_rejected(
                    "NATIVE_CAPTURE_FAILED",
                    "Native window capture is only supported on Windows and macOS.".to_string(),
                    preflight.remaining_steps,
                    false,
                ));
            }
        }

        let visible: Vec<(String, String)> = computer_native::list_visible_windows()
            .into_iter()
            .map(|w| (w.process_name, w.title))
            .collect();
        if let Some(blocked_name) = ctx.computer.find_blocked_visible_window(&visible) {
            return Ok(make_rejected(
                "BLOCKED_CAPTURE_SOURCE",
                format!("Full-screen screenshot refused: blocked window \"{blocked_name}\" is visible"),
                preflight.remaining_steps,
                false,
            ));
        }

        let metrics = computer_native::get_display_metrics();
        let primary_w = metrics.primary_width.max(1);
        let primary_h = metrics.primary_height.max(1);
        let virt = metrics.virtual_screen;

        let src_rect = if let Some(reg) = params.get("srcRect").and_then(Value::as_object) {
            let raw_left = reg.get("left").and_then(Value::as_i64).unwrap_or(0) as i32;
            let raw_top = reg.get("top").and_then(Value::as_i64).unwrap_or(0) as i32;
            let raw_w = reg.get("width").and_then(Value::as_i64).unwrap_or(primary_w as i64) as i32;
            let raw_h = reg.get("height").and_then(Value::as_i64).unwrap_or(primary_h as i64) as i32;
            let min_x = virt.left;
            let min_y = virt.top;
            let max_x = virt.left + virt.width.max(primary_w);
            let max_y = virt.top + virt.height.max(primary_h);
            let left = raw_left.clamp(min_x, (max_x - 16).max(min_x));
            let top = raw_top.clamp(min_y, (max_y - 16).max(min_y));
            let width = raw_w.clamp(16, (max_x - left).max(16));
            let height = raw_h.clamp(16, (max_y - top).max(16));
            computer_native::ComputerRect {
                left,
                top,
                width,
                height,
            }
        } else {
            computer_native::ComputerRect {
                left: 0,
                top: 0,
                width: primary_w,
                height: primary_h,
            }
        };

        let dst_w = params
            .get("dstWidth")
            .and_then(Value::as_i64)
            .map(|v| (v as i32).clamp(16, 3840))
            .unwrap_or(src_rect.width.min(1440));
        let dst_h = params
            .get("dstHeight")
            .and_then(Value::as_i64)
            .map(|v| (v as i32).clamp(16, 2160))
            .unwrap_or(src_rect.height.min(1440));

        let want_annotate = params
            .get("annotate")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let mut som_ui_tree: Option<computer_uia::ComputerUiTreeSnapshot> = None;
        let mut som_skipped_reason: Option<String> = None;

        if want_annotate {
            #[cfg(any(windows, target_os = "macos"))]
            {
                let max_depth = params
                    .get("maxDepth")
                    .and_then(Value::as_u64)
                    .map(|v| (v as u32).clamp(1, 12))
                    .unwrap_or(8);
                let max_nodes = params
                    .get("maxNodes")
                    .and_then(Value::as_u64)
                    .map(|v| (v as usize).clamp(1, 250))
                    .unwrap_or(120);
                if let Some((hwnd_raw, info)) = computer_native::inspect_foreground_hwnd_raw() {
                    let target_check = ctx.computer.validate_target_only(
                        &info.process_name,
                        &info.title,
                        Some(info.pid),
                        self_pid,
                        "ui_tree",
                    );
                    if !target_check.allowed {
                        som_skipped_reason = Some(target_check.reason);
                    } else {
                        match computer_uia::capture_window_ui_tree(
                            hwnd_raw,
                            info,
                            max_depth,
                            max_nodes,
                            None,
                        ) {
                            Ok((snapshot, cached)) => {
                                ctx.uia_refs.replace_session(session_id, cached);
                                som_ui_tree = Some(snapshot);
                            }
                            Err(err) => {
                                som_skipped_reason =
                                    Some(format!("UI Automation tree capture failed: {err}"));
                            }
                        }
                    }
                } else {
                    som_skipped_reason = Some("No foreground window detected.".to_string());
                }
            }
            #[cfg(not(any(windows, target_os = "macos")))]
            {
                som_skipped_reason =
                    Some("UI Automation SoM overlay is only supported on Windows and macOS.".to_string());
            }
        }

        let check = ctx
            .computer
            .check_action("", "", None, self_pid, "screenshot", session_id);
        if !check.allowed {
            return Ok(json!({
                "ok": false,
                "check": check,
                "message": check.reason,
            }));
        }

        match computer_native::capture_screen_bgra_to_file(src_rect, dst_w, dst_h) {
            Ok(capture) => {
                let backend_label = match capture.backend.as_str() {
                    "wgc" => "WGC",
                    "dxgi" => "DXGI",
                    "coregraphics" => "CoreGraphics",
                    _ => "GDI",
                };
                return Ok(json!({
                    "ok": true,
                    "check": check,
                    "message": format!(
                        "Captured native {backend_label} screen ({}x{}) in {}ms",
                        capture.width, capture.height, capture.elapsed_ms
                    ),
                    "displayMetrics": metrics,
                    "nativeCapture": capture,
                    "uiTree": som_ui_tree,
                    "somSkippedReason": som_skipped_reason,
                }));
            }
            Err(err) => {
                let msg = err.to_string();
                let code = extract_native_err_code(&msg, "NATIVE_CAPTURE_FAILED");
                return Ok(make_rejected(
                    &code,
                    format!("Native fast screen capture failed: {msg}"),
                    check.remaining_steps,
                    false,
                ));
            }
        }
    }

    if action_kind == "wait_for_settle" {
        let preflight = ctx.computer.preflight_lease_check(session_id);
        if !preflight.allowed {
            return Ok(json!({
                "ok": false,
                "check": preflight,
                "message": preflight.reason,
            }));
        }
        if let Some(aborted) = check_corner_abort() {
            return Ok(aborted);
        }
        let max_wait_ms = params
            .get("maxWaitMs")
            .and_then(Value::as_u64)
            .unwrap_or(5_000)
            .clamp(200, 15_000);
        let settle_ms = params
            .get("settleMs")
            .and_then(Value::as_u64)
            .unwrap_or(350)
            .clamp(120, 3_000);
        let min_wait_ms = params
            .get("minWaitMs")
            .and_then(Value::as_u64)
            .unwrap_or(200)
            .clamp(0, max_wait_ms.min(5_000));
        let poll_interval_ms = params
            .get("pollIntervalMs")
            .and_then(Value::as_u64)
            .unwrap_or(120)
            .clamp(50, 500);
        let expect_title_change = params
            .get("expectTitleChange")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let check = ctx
            .computer
            .check_action("", "", None, self_pid, "wait_for_settle", session_id);
        if !check.allowed {
            return Ok(json!({
                "ok": false,
                "check": check,
                "message": check.reason,
            }));
        }

        let computer_ref = Arc::clone(&ctx.computer);
        let session_owned = session_id.map(ToOwned::to_owned);
        let settle_res = computer_native::wait_for_screen_settle(
            max_wait_ms,
            settle_ms,
            min_wait_ms,
            poll_interval_ms,
            expect_title_change,
            move || !computer_ref.preflight_lease_check(session_owned.as_deref()).allowed,
        );
        match settle_res {
            Ok(info) => {
                record_audit(
                    "computer.wait_for_settle",
                    &format!(
                        "wait_for_settle settled={} in {}ms ({} samples, backend={})",
                        info.settled, info.elapsed_ms, info.samples, info.backend
                    ),
                    json!({
                        "settled": info.settled,
                        "elapsedMs": info.elapsed_ms,
                        "samples": info.samples,
                        "changed": info.changed,
                        "titleChanged": info.title_changed,
                        "backend": info.backend,
                        "remainingSteps": check.remaining_steps,
                    }),
                    "info",
                );
                return Ok(json!({
                    "ok": true,
                    "check": check,
                    "message": format!(
                        "{} in {}ms (samples={}, changed={}, title=\"{}\", backend={})",
                        if info.settled { "Screen settled" } else { "Wait timeout reached" },
                        info.elapsed_ms,
                        info.samples,
                        info.changed,
                        info.final_title,
                        info.backend
                    ),
                    "settle": info,
                }));
            }
            Err(err) => {
                return Ok(make_rejected(
                    "WAIT_ABORTED",
                    format!("wait_for_settle aborted: {err}"),
                    check.remaining_steps,
                    computer_native::is_cursor_in_abort_corner(),
                ));
            }
        }
    }

    if action_kind == "get_active_window" {
        let check = ctx
            .computer
            .check_action("", "", None, self_pid, "get_active_window", session_id);
        if !check.allowed {
            return Ok(json!({
                "ok": false,
                "check": check,
                "message": check.reason,
            }));
        }
        let metrics = computer_native::get_display_metrics();
        let active_window = metrics.foreground_window.clone();
        record_audit(
            "computer.get_active_window",
            "Read active desktop window and display metrics",
            json!({
                "remainingSteps": check.remaining_steps,
                "foregroundProcess": active_window.as_ref().map(|w| w.process_name.as_str()).unwrap_or(""),
            }),
            "info",
        );
        return Ok(json!({
            "ok": true,
            "check": check,
            "message": match &active_window {
                Some(w) => format!("Active window: {} ({})", w.title, w.process_name),
                None => "No foreground window detected.".to_string(),
            },
            "displayMetrics": metrics,
            "activeWindow": active_window,
        }));
    }

    let param_i32 = |key: &str| -> Result<i32> {
        let num = params
            .get(key)
            .and_then(Value::as_f64)
            .ok_or_else(|| anyhow::Error::new(ParamError(format!("missing numeric param '{key}'"))))?;
        if !num.is_finite() {
            return Err(anyhow::Error::new(ParamError(format!(
                "param '{key}' must be finite"
            ))));
        }
        Ok(num.round().clamp(-32768.0, 32768.0) as i32)
    };

    match action_kind {
        "click" => {
            let x = param_i32("x")?;
            let y = param_i32("y")?;
            let button = computer_native::MouseButton::parse(
                params.get("button").and_then(Value::as_str),
            )
            .map_err(|e| anyhow::Error::new(ParamError(e.to_string())))?;
            let clicks = params
                .get("clicks")
                .and_then(Value::as_u64)
                .map(|v| (v as u32).clamp(1, 3))
                .unwrap_or(1);
            let raw_mods: Vec<String> = params
                .get("modifiers")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(ToOwned::to_owned))
                        .collect()
                })
                .unwrap_or_default();
            let mod_vks = computer_native::parse_modifiers_list(&raw_mods)
                .map_err(|e| anyhow::Error::new(ParamError(e.to_string())))?;
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }

            let target = computer_native::inspect_window_at_point(x, y);
            let (t_proc, t_title, t_pid) = match &target {
                Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
                None => ("", "", None),
            };
            let check = ctx
                .computer
                .check_action(t_proc, t_title, t_pid, self_pid, "click", session_id);
            if !check.allowed {
                record_audit(
                    "computer.action_blocked",
                    &format!("Blocked click at ({x}, {y}): {}", check.code),
                    json!({
                        "code": check.code,
                        "x": x,
                        "y": y,
                        "targetProcess": t_proc,
                        "targetTitle": t_title,
                    }),
                    "warn",
                );
                return Ok(json!({
                    "ok": false,
                    "check": check,
                    "message": check.reason,
                    "resolvedPoint": { "x": x, "y": y },
                    "targetWindow": target,
                }));
            }

            if let Err(err) = computer_native::send_mouse_click(x, y, button, clicks, &mod_vks) {
                let msg = err.to_string();
                let code = extract_native_err_code(&msg, "NATIVE_INPUT_FAILED");
                return Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": format!("Click failed: {err}"),
                    "resolvedPoint": { "x": x, "y": y },
                    "targetWindow": target,
                }));
            }
            record_audit(
                "computer.click",
                &format!("Clicked ({x}, {y}) on {t_proc}"),
                json!({
                    "x": x,
                    "y": y,
                    "button": format!("{button:?}").to_ascii_lowercase(),
                    "clicks": clicks,
                    "targetProcess": t_proc,
                    "remainingSteps": check.remaining_steps,
                }),
                "info",
            );
            Ok(json!({
                "ok": true,
                "check": check,
                "message": format!("Clicked ({x}, {y}) on {t_proc} ({t_title})"),
                "resolvedPoint": { "x": x, "y": y },
                "targetWindow": target,
            }))
        }
        "move" => {
            let x = param_i32("x")?;
            let y = param_i32("y")?;
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }
            let target = computer_native::inspect_window_at_point(x, y);
            let (t_proc, t_title, t_pid) = match &target {
                Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
                None => ("", "", None),
            };
            let check = ctx
                .computer
                .check_action(t_proc, t_title, t_pid, self_pid, "move", session_id);
            if !check.allowed {
                return Ok(json!({
                    "ok": false,
                    "check": check,
                    "message": check.reason,
                    "resolvedPoint": { "x": x, "y": y },
                    "targetWindow": target,
                }));
            }
            if let Err(err) = computer_native::send_mouse_move(x, y) {
                let msg = err.to_string();
                let code = extract_native_err_code(&msg, "NATIVE_INPUT_FAILED");
                return Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": format!("Mouse move failed: {err}"),
                    "resolvedPoint": { "x": x, "y": y },
                    "targetWindow": target,
                }));
            }
            record_audit(
                "computer.move",
                &format!("Moved cursor to ({x}, {y})"),
                json!({ "x": x, "y": y, "targetProcess": t_proc, "remainingSteps": check.remaining_steps }),
                "info",
            );
            Ok(json!({
                "ok": true,
                "check": check,
                "message": format!("Moved cursor to ({x}, {y})"),
                "resolvedPoint": { "x": x, "y": y },
                "targetWindow": target,
            }))
        }
        "drag" => {
            let from_x = param_i32("fromX")?;
            let from_y = param_i32("fromY")?;
            let to_x = param_i32("toX")?;
            let to_y = param_i32("toY")?;
            let button = computer_native::MouseButton::parse(
                params.get("button").and_then(Value::as_str),
            )
            .map_err(|e| anyhow::Error::new(ParamError(e.to_string())))?;
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }

            let start_win = computer_native::inspect_window_at_point(from_x, from_y);
            let (s_proc, s_title, s_pid) = match &start_win {
                Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
                None => ("", "", None),
            };
            let start_check = ctx
                .computer
                .validate_target_only(s_proc, s_title, s_pid, self_pid, "drag");
            if !start_check.allowed {
                return Ok(json!({
                    "ok": false,
                    "check": start_check,
                    "message": format!("Drag start blocked: {}", start_check.reason),
                    "targetWindow": start_win,
                }));
            }

            let end_win = computer_native::inspect_window_at_point(to_x, to_y);
            let (e_proc, e_title, e_pid) = match &end_win {
                Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
                None => ("", "", None),
            };
            let check = ctx
                .computer
                .check_action(e_proc, e_title, e_pid, self_pid, "drag", session_id);
            if !check.allowed {
                return Ok(json!({
                    "ok": false,
                    "check": check,
                    "message": check.reason,
                    "targetWindow": end_win,
                }));
            }

            let mut corner_hit = false;
            let res = computer_native::send_mouse_drag(from_x, from_y, to_x, to_y, button, || {
                if computer_native::is_cursor_in_abort_corner() {
                    corner_hit = true;
                    let _ = ctx.computer.emergency_stop();
                    ctx.uia_refs.clear_all();
                    return true;
                }
                !ctx.computer.has_active_valid_grant(session_id)
            });
            if let Err(err) = res {
                let msg = err.to_string();
                let code = extract_native_err_code(&msg, "NATIVE_INPUT_FAILED");
                return Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": format!("Drag failed: {err}"),
                    "cornerAbortTriggered": corner_hit,
                    "targetWindow": end_win,
                }));
            }
            record_audit(
                "computer.drag",
                &format!("Dragged ({from_x}, {from_y}) -> ({to_x}, {to_y})"),
                json!({
                    "fromX": from_x,
                    "fromY": from_y,
                    "toX": to_x,
                    "toY": to_y,
                    "targetProcess": e_proc,
                    "remainingSteps": check.remaining_steps,
                }),
                "info",
            );
            Ok(json!({
                "ok": true,
                "check": check,
                "message": format!("Dragged ({from_x}, {from_y}) -> ({to_x}, {to_y})"),
                "resolvedPoint": { "x": to_x, "y": to_y },
                "targetWindow": end_win,
            }))
        }
        "scroll" => {
            let x = param_i32("x")?;
            let y = param_i32("y")?;
            let delta_x = params
                .get("deltaX")
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite())
                .map(|v| v.round().clamp(-2400.0, 2400.0) as i32)
                .unwrap_or(0);
            let delta_y = params
                .get("deltaY")
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite())
                .map(|v| v.round().clamp(-2400.0, 2400.0) as i32)
                .unwrap_or(360);
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }
            let target = computer_native::inspect_window_at_point(x, y);
            let (t_proc, t_title, t_pid) = match &target {
                Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
                None => ("", "", None),
            };
            let check = ctx
                .computer
                .check_action(t_proc, t_title, t_pid, self_pid, "scroll", session_id);
            if !check.allowed {
                return Ok(json!({
                    "ok": false,
                    "check": check,
                    "message": check.reason,
                    "resolvedPoint": { "x": x, "y": y },
                    "targetWindow": target,
                }));
            }
            if let Err(err) = computer_native::send_mouse_scroll(x, y, delta_x, delta_y) {
                let msg = err.to_string();
                let code = extract_native_err_code(&msg, "NATIVE_INPUT_FAILED");
                return Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": format!("Scroll failed: {err}"),
                    "resolvedPoint": { "x": x, "y": y },
                    "targetWindow": target,
                }));
            }
            record_audit(
                "computer.scroll",
                &format!("Scrolled ({delta_x}, {delta_y}) at ({x}, {y})"),
                json!({
                    "x": x,
                    "y": y,
                    "deltaX": delta_x,
                    "deltaY": delta_y,
                    "targetProcess": t_proc,
                    "remainingSteps": check.remaining_steps,
                }),
                "info",
            );
            Ok(json!({
                "ok": true,
                "check": check,
                "message": format!("Scrolled (deltaX={delta_x}, deltaY={delta_y}) at ({x}, {y})"),
                "resolvedPoint": { "x": x, "y": y },
                "targetWindow": target,
            }))
        }
        "type_text" => {
            let text = param_str(params, "text")?;
            let char_count = text.chars().count();
            if char_count == 0 {
                return Err(anyhow::Error::new(ParamError(
                    "'text' cannot be empty".to_string(),
                )));
            }
            if char_count > 2000 {
                return Err(anyhow::Error::new(ParamError(
                    "'text' exceeds 2000 character safety limit".to_string(),
                )));
            }
            let submit = params
                .get("submit")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }
            let fg = computer_native::inspect_foreground_window();
            let (t_proc, t_title, t_pid) = match &fg {
                Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
                None => ("", "", None),
            };
            let check = ctx
                .computer
                .check_action(t_proc, t_title, t_pid, self_pid, "type_text", session_id);
            if !check.allowed {
                record_audit(
                    "computer.action_blocked",
                    &format!("Blocked type_text on {t_proc}: {}", check.code),
                    json!({
                        "code": check.code,
                        "targetProcess": t_proc,
                        "targetTitle": t_title,
                        "charCount": char_count,
                    }),
                    "warn",
                );
                return Ok(json!({
                    "ok": false,
                    "check": check,
                    "message": check.reason,
                    "targetWindow": fg,
                }));
            }
            let mut corner_hit = false;
            let res = computer_native::send_unicode_text(text, submit, || {
                if computer_native::is_cursor_in_abort_corner() {
                    corner_hit = true;
                    let _ = ctx.computer.emergency_stop();
                    ctx.uia_refs.clear_all();
                    return true;
                }
                !ctx.computer.has_active_valid_grant(session_id)
            });
            if let Err(err) = res {
                let msg = err.to_string();
                let code = extract_native_err_code(&msg, "NATIVE_INPUT_FAILED");
                return Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": format!("Type text failed: {err}"),
                    "cornerAbortTriggered": corner_hit,
                    "targetWindow": fg,
                }));
            }
            // Never log plaintext typed input into audit logs to avoid recording secrets.
            record_audit(
                "computer.type_text",
                &format!("Typed {char_count} char(s) into {t_proc}"),
                json!({
                    "charCount": char_count,
                    "submit": submit,
                    "targetProcess": t_proc,
                    "remainingSteps": check.remaining_steps,
                }),
                "info",
            );
            Ok(json!({
                "ok": true,
                "check": check,
                "message": format!("Typed {char_count} character(s) into {t_proc}{}", if submit { " and pressed Enter" } else { "" }),
                "targetWindow": fg,
            }))
        }
        "press_key" => {
            let raw_key = param_str(params, "key")?;
            let parsed = match computer_native::parse_key_combo(raw_key) {
                Ok(p) => p,
                Err(err) => {
                    let preflight = ctx.computer.preflight_lease_check(session_id);
                    return Ok(make_rejected(
                        "INVALID_OR_BLOCKED_KEY",
                        err.to_string(),
                        preflight.remaining_steps,
                        false,
                    ));
                }
            };
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }
            let fg = computer_native::inspect_foreground_window();
            let (t_proc, t_title, t_pid) = match &fg {
                Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
                None => ("", "", None),
            };
            let check = ctx
                .computer
                .check_action(t_proc, t_title, t_pid, self_pid, "press_key", session_id);
            if !check.allowed {
                record_audit(
                    "computer.action_blocked",
                    &format!("Blocked key '{}' on {t_proc}: {}", parsed.canonical, check.code),
                    json!({
                        "code": check.code,
                        "key": parsed.canonical,
                        "targetProcess": t_proc,
                    }),
                    "warn",
                );
                return Ok(json!({
                    "ok": false,
                    "check": check,
                    "message": check.reason,
                    "targetWindow": fg,
                }));
            }
            if let Err(err) = computer_native::send_key_combo(&parsed) {
                let msg = err.to_string();
                let code = extract_native_err_code(&msg, "NATIVE_INPUT_FAILED");
                return Ok(json!({
                    "ok": false,
                    "check": {
                        "allowed": false,
                        "code": code,
                        "reason": msg,
                        "remainingSteps": check.remaining_steps,
                    },
                    "message": format!("Key press failed: {err}"),
                    "targetWindow": fg,
                }));
            }
            record_audit(
                "computer.press_key",
                &format!("Pressed '{}' on {t_proc}", parsed.canonical),
                json!({
                    "key": parsed.canonical,
                    "targetProcess": t_proc,
                    "remainingSteps": check.remaining_steps,
                }),
                "info",
            );
            Ok(json!({
                "ok": true,
                "check": check,
                "message": format!("Pressed '{}' on {t_proc}", parsed.canonical),
                "targetWindow": fg,
            }))
        }
        "focus_hint" => {
            let window_title = params
                .get("windowTitle")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let target_process = params
                .get("targetProcess")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if window_title.is_empty() && target_process.is_empty() {
                return Err(anyhow::Error::new(ParamError(
                    "Provide windowTitle or targetProcess to focus a window.".to_string(),
                )));
            }
            let preflight = ctx.computer.preflight_lease_check(session_id);
            if !preflight.allowed {
                return Ok(json!({
                    "ok": false,
                    "check": preflight,
                    "message": preflight.reason,
                }));
            }
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }
            #[cfg(any(windows, target_os = "macos"))]
            {
                let Some((hwnd, info)) =
                    computer_native::find_window_by_hint(window_title, target_process, self_pid)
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
                let check = ctx.computer.check_action(
                    &info.process_name,
                    &info.title,
                    Some(info.pid),
                    self_pid,
                    "focus_hint",
                    session_id,
                );
                if !check.allowed {
                    record_audit(
                        "computer.action_blocked",
                        &format!("Blocked focus_hint on {}: {}", info.process_name, check.code),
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
                record_audit(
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
                    "Native window focus in host-core is currently supported on Windows and macOS.".to_string(),
                    preflight.remaining_steps,
                    false,
                ))
            }
        }
        "ui_tree" | "ui_tree_som" => {
            let is_som_overlay = action_kind == "ui_tree_som";
            let window_title = params
                .get("windowTitle")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let target_process = params
                .get("targetProcess")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let max_depth = params
                .get("maxDepth")
                .and_then(Value::as_u64)
                .map(|v| (v as u32).clamp(1, 12))
                .unwrap_or(6);
            let max_nodes = params
                .get("maxNodes")
                .and_then(Value::as_u64)
                .map(|v| (v as usize).clamp(1, 250))
                .unwrap_or(120);
            let query = params
                .get("query")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());

            let preflight = ctx.computer.preflight_lease_check(session_id);
            if !preflight.allowed {
                return Ok(json!({
                    "ok": false,
                    "check": preflight,
                    "message": preflight.reason,
                }));
            }
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }

            #[cfg(any(windows, target_os = "macos"))]
            {
                let resolved = if !window_title.is_empty() || !target_process.is_empty() {
                    computer_native::find_window_by_hint(window_title, target_process, self_pid)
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
                    ctx.computer.validate_target_only(
                        &info.process_name,
                        &info.title,
                        Some(info.pid),
                        self_pid,
                        "ui_tree",
                    )
                } else {
                    ctx.computer.check_action(
                        &info.process_name,
                        &info.title,
                        Some(info.pid),
                        self_pid,
                        "ui_tree",
                        session_id,
                    )
                };
                if !check.allowed {
                    if !is_som_overlay {
                        record_audit(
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
                        ctx.uia_refs.replace_session(session_id, cached);
                        record_audit(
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
                let _ = (window_title, target_process, max_depth, max_nodes, query);
                Ok(make_rejected(
                    "UNSUPPORTED_PLATFORM",
                    "Native UI Automation / Accessibility is only supported on Windows and macOS.".to_string(),
                    preflight.remaining_steps,
                    false,
                ))
            }
        }
        "ui_invoke" => {
            let ref_id = param_str(params, "refId")?.trim();
            if ref_id.is_empty() {
                return Err(anyhow::Error::new(ParamError(
                    "'refId' cannot be empty".to_string(),
                )));
            }
            let ui_action = computer_uia::UiInvokeAction::parse(
                params.get("uiAction").and_then(Value::as_str),
            )
            .map_err(|e| anyhow::Error::new(ParamError(e.to_string())))?;

            let preflight = ctx.computer.preflight_lease_check(session_id);
            if !preflight.allowed {
                return Ok(json!({
                    "ok": false,
                    "check": preflight,
                    "message": preflight.reason,
                }));
            }
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }

            #[cfg(any(windows, target_os = "macos"))]
            {
                let Some(target) = ctx.uia_refs.get(session_id, ref_id) else {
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
                        format!("Target window for '{ref_id}' is no longer open. Call computer_ui_tree again."),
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
                    computer_uia::UiInvokeAction::Expand
                    | computer_uia::UiInvokeAction::Collapse => Some("expand"),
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

                let check = ctx.computer.check_action(
                    &live_win.process_name,
                    &live_win.title,
                    Some(live_win.pid),
                    self_pid,
                    "ui_invoke",
                    session_id,
                );
                if !check.allowed {
                    record_audit(
                        "computer.action_blocked",
                        &format!("Blocked ui_invoke on {}: {}", live_win.process_name, check.code),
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
                        record_audit(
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
                                !p.is_empty()
                                    && p.chars().all(|c| c.is_ascii_uppercase() || c == '_')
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
                    "Native UI Automation / Accessibility is only supported on Windows and macOS.".to_string(),
                    preflight.remaining_steps,
                    false,
                ))
            }
        }
        "ui_set_value" => {
            let ref_id = param_str(params, "refId")?.trim();
            if ref_id.is_empty() {
                return Err(anyhow::Error::new(ParamError(
                    "'refId' cannot be empty".to_string(),
                )));
            }
            let value = param_str(params, "value")?;
            let char_count = value.chars().count();
            if char_count > 2000 {
                return Err(anyhow::Error::new(ParamError(
                    "'value' exceeds 2000 character safety limit".to_string(),
                )));
            }

            let preflight = ctx.computer.preflight_lease_check(session_id);
            if !preflight.allowed {
                return Ok(json!({
                    "ok": false,
                    "check": preflight,
                    "message": preflight.reason,
                }));
            }
            if let Some(aborted) = check_corner_abort() {
                return Ok(aborted);
            }

            #[cfg(any(windows, target_os = "macos"))]
            {
                let Some(target) = ctx.uia_refs.get(session_id, ref_id) else {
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
                        format!("Target window for '{ref_id}' is no longer open. Call computer_ui_tree again."),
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

                let check = ctx.computer.check_action(
                    &live_win.process_name,
                    &live_win.title,
                    Some(live_win.pid),
                    self_pid,
                    "ui_set_value",
                    session_id,
                );
                if !check.allowed {
                    record_audit(
                        "computer.action_blocked",
                        &format!("Blocked ui_set_value on {}: {}", live_win.process_name, check.code),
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
                        record_audit(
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
                                !p.is_empty()
                                    && p.chars().all(|c| c.is_ascii_uppercase() || c == '_')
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
                    "Native UI Automation / Accessibility is only supported on Windows and macOS.".to_string(),
                    preflight.remaining_steps,
                    false,
                ))
            }
        }
        other => Err(anyhow::Error::new(ParamError(format!(
            "Unsupported native Computer Use actionKind '{other}'"
        )))),
    }
}
