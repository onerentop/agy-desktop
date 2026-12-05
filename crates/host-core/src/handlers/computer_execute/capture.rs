use super::{extract_native_err_code, make_rejected, ExecContext};
use crate::{computer_native, computer_uia};
use anyhow::Result;
use serde_json::{json, Value};
use std::sync::Arc;

pub(super) fn handle_check_sensitive_windows(exec: &ExecContext<'_>) -> Result<Value> {
    let preflight = exec.ctx.computer.preflight_lease_check(exec.session_id);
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
    let blocked_window = exec.ctx.computer.find_blocked_visible_window(&visible);
    Ok(json!({
        "ok": true,
        "check": preflight,
        "message": match &blocked_window {
            Some(name) => format!("Sensitive window visible: {name}"),
            None => "No blocked sensitive windows visible.".to_string(),
        },
        "blockedWindow": blocked_window,
    }))
}

pub(super) fn handle_capture_screen_fast(exec: &ExecContext<'_>) -> Result<Value> {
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

    let req_window_title = exec
        .params
        .get("windowTitle")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let req_target_process = exec
        .params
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
                exec.self_pid,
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

            let target_check = exec.ctx.computer.validate_target_only(
                &win_info.process_name,
                &win_info.title,
                Some(win_info.pid),
                exec.self_pid,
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

            let max_edge = exec
                .params
                .get("maxEdge")
                .and_then(Value::as_i64)
                .map(|v| (v as i32).clamp(320, 3840))
                .unwrap_or(1440);
            let capture =
                match computer_native::capture_window_bgra_to_file(hwnd, win_info.rect, max_edge) {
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

            let want_annotate = exec
                .params
                .get("annotate")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let mut som_ui_tree: Option<computer_uia::ComputerUiTreeSnapshot> = None;
            let mut som_skipped_reason: Option<String> = None;
            if want_annotate {
                let max_depth = exec
                    .params
                    .get("maxDepth")
                    .and_then(Value::as_u64)
                    .map(|v| (v as u32).clamp(1, 12))
                    .unwrap_or(8);
                let max_nodes = exec
                    .params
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
                        exec.ctx.uia_refs.replace_session(exec.session_id, cached);
                        som_ui_tree = Some(snapshot);
                    }
                    Err(err) => {
                        som_skipped_reason =
                            Some(format!("UI Automation tree capture failed: {err}"));
                    }
                }
            }

            let check = exec.ctx.computer.check_action(
                &win_info.process_name,
                &win_info.title,
                Some(win_info.pid),
                exec.self_pid,
                "screenshot",
                exec.session_id,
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
            let _ = req_target_process;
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
    if let Some(blocked_name) = exec.ctx.computer.find_blocked_visible_window(&visible) {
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

    let src_rect = if let Some(reg) = exec.params.get("srcRect").and_then(Value::as_object) {
        let raw_left = reg.get("left").and_then(Value::as_i64).unwrap_or(0) as i32;
        let raw_top = reg.get("top").and_then(Value::as_i64).unwrap_or(0) as i32;
        let raw_w = reg
            .get("width")
            .and_then(Value::as_i64)
            .unwrap_or(primary_w as i64) as i32;
        let raw_h = reg
            .get("height")
            .and_then(Value::as_i64)
            .unwrap_or(primary_h as i64) as i32;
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

    let dst_w = exec
        .params
        .get("dstWidth")
        .and_then(Value::as_i64)
        .map(|v| (v as i32).clamp(16, 3840))
        .unwrap_or(src_rect.width.min(1440));
    let dst_h = exec
        .params
        .get("dstHeight")
        .and_then(Value::as_i64)
        .map(|v| (v as i32).clamp(16, 2160))
        .unwrap_or(src_rect.height.min(1440));

    let want_annotate = exec
        .params
        .get("annotate")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mut som_ui_tree: Option<computer_uia::ComputerUiTreeSnapshot> = None;
    let mut som_skipped_reason: Option<String> = None;

    if want_annotate {
        #[cfg(any(windows, target_os = "macos"))]
        {
            let max_depth = exec
                .params
                .get("maxDepth")
                .and_then(Value::as_u64)
                .map(|v| (v as u32).clamp(1, 12))
                .unwrap_or(8);
            let max_nodes = exec
                .params
                .get("maxNodes")
                .and_then(Value::as_u64)
                .map(|v| (v as usize).clamp(1, 250))
                .unwrap_or(120);
            if let Some((hwnd_raw, info)) = computer_native::inspect_foreground_hwnd_raw() {
                let target_check = exec.ctx.computer.validate_target_only(
                    &info.process_name,
                    &info.title,
                    Some(info.pid),
                    exec.self_pid,
                    "ui_tree",
                );
                if !target_check.allowed {
                    som_skipped_reason = Some(target_check.reason);
                } else {
                    match computer_uia::capture_window_ui_tree(
                        hwnd_raw, info, max_depth, max_nodes, None,
                    ) {
                        Ok((snapshot, cached)) => {
                            exec.ctx.uia_refs.replace_session(exec.session_id, cached);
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
            som_skipped_reason = Some(
                "UI Automation SoM overlay is only supported on Windows and macOS.".to_string(),
            );
        }
    }

    let check =
        exec.ctx
            .computer
            .check_action("", "", None, exec.self_pid, "screenshot", exec.session_id);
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
            Ok(json!({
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
            }))
        }
        Err(err) => {
            let msg = err.to_string();
            let code = extract_native_err_code(&msg, "NATIVE_CAPTURE_FAILED");
            Ok(make_rejected(
                &code,
                format!("Native fast screen capture failed: {msg}"),
                check.remaining_steps,
                false,
            ))
        }
    }
}

pub(super) fn handle_wait_for_settle(exec: &ExecContext<'_>) -> Result<Value> {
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
    let max_wait_ms = exec
        .params
        .get("maxWaitMs")
        .and_then(Value::as_u64)
        .unwrap_or(5_000)
        .clamp(200, 15_000);
    let settle_ms = exec
        .params
        .get("settleMs")
        .and_then(Value::as_u64)
        .unwrap_or(350)
        .clamp(120, 3_000);
    let min_wait_ms = exec
        .params
        .get("minWaitMs")
        .and_then(Value::as_u64)
        .unwrap_or(200)
        .clamp(0, max_wait_ms.min(5_000));
    let poll_interval_ms = exec
        .params
        .get("pollIntervalMs")
        .and_then(Value::as_u64)
        .unwrap_or(120)
        .clamp(50, 500);
    let expect_title_change = exec
        .params
        .get("expectTitleChange")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let check = exec.ctx.computer.check_action(
        "",
        "",
        None,
        exec.self_pid,
        "wait_for_settle",
        exec.session_id,
    );
    if !check.allowed {
        return Ok(json!({
            "ok": false,
            "check": check,
            "message": check.reason,
        }));
    }

    let computer_ref = Arc::clone(&exec.ctx.computer);
    let session_owned = exec.session_id.map(ToOwned::to_owned);
    let settle_res = computer_native::wait_for_screen_settle(
        max_wait_ms,
        settle_ms,
        min_wait_ms,
        poll_interval_ms,
        expect_title_change,
        move || {
            !computer_ref
                .preflight_lease_check(session_owned.as_deref())
                .allowed
        },
    );
    match settle_res {
        Ok(info) => {
            exec.record_audit(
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
            Ok(json!({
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
            }))
        }
        Err(err) => Ok(make_rejected(
            "WAIT_ABORTED",
            format!("wait_for_settle aborted: {err}"),
            check.remaining_steps,
            computer_native::is_cursor_in_abort_corner(),
        )),
    }
}

pub(super) fn handle_get_active_window(exec: &ExecContext<'_>) -> Result<Value> {
    let check = exec.ctx.computer.check_action(
        "",
        "",
        None,
        exec.self_pid,
        "get_active_window",
        exec.session_id,
    );
    if !check.allowed {
        return Ok(json!({
            "ok": false,
            "check": check,
            "message": check.reason,
        }));
    }
    let metrics = computer_native::get_display_metrics();
    let active_window = metrics.foreground_window.clone();
    exec.record_audit(
        "computer.get_active_window",
        "Read active desktop window and display metrics",
        json!({
            "remainingSteps": check.remaining_steps,
            "foregroundProcess": active_window.as_ref().map(|w| w.process_name.as_str()).unwrap_or(""),
        }),
        "info",
    );
    Ok(json!({
        "ok": true,
        "check": check,
        "message": match &active_window {
            Some(w) => format!("Active window: {} ({})", w.title, w.process_name),
            None => "No foreground window detected.".to_string(),
        },
        "displayMetrics": metrics,
        "activeWindow": active_window,
    }))
}
