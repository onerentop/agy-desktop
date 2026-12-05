use super::{extract_native_err_code, ExecContext};
use crate::computer_native;
use crate::handlers::ParamError;
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle_click(exec: &ExecContext<'_>) -> Result<Value> {
    let x = exec.param_i32("x")?;
    let y = exec.param_i32("y")?;
    let button = computer_native::MouseButton::parse(
        exec.params.get("button").and_then(Value::as_str),
    )
    .map_err(|e| anyhow::Error::new(ParamError(e.to_string())))?;
    let clicks = exec
        .params
        .get("clicks")
        .and_then(Value::as_u64)
        .map(|v| (v as u32).clamp(1, 3))
        .unwrap_or(1);
    let raw_mods: Vec<String> = exec
        .params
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
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }

    let target = computer_native::inspect_window_at_point(x, y);
    let (t_proc, t_title, t_pid) = match &target {
        Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
        None => ("", "", None),
    };
    let check = exec.ctx.computer.check_action(
        t_proc,
        t_title,
        t_pid,
        exec.self_pid,
        "click",
        exec.session_id,
    );
    if !check.allowed {
        exec.record_audit(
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
    exec.record_audit(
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

pub(super) fn handle_move(exec: &ExecContext<'_>) -> Result<Value> {
    let x = exec.param_i32("x")?;
    let y = exec.param_i32("y")?;
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }
    let target = computer_native::inspect_window_at_point(x, y);
    let (t_proc, t_title, t_pid) = match &target {
        Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
        None => ("", "", None),
    };
    let check = exec.ctx.computer.check_action(
        t_proc,
        t_title,
        t_pid,
        exec.self_pid,
        "move",
        exec.session_id,
    );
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
    exec.record_audit(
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

pub(super) fn handle_drag(exec: &ExecContext<'_>) -> Result<Value> {
    let from_x = exec.param_i32("fromX")?;
    let from_y = exec.param_i32("fromY")?;
    let to_x = exec.param_i32("toX")?;
    let to_y = exec.param_i32("toY")?;
    let button = computer_native::MouseButton::parse(
        exec.params.get("button").and_then(Value::as_str),
    )
    .map_err(|e| anyhow::Error::new(ParamError(e.to_string())))?;
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }

    let start_win = computer_native::inspect_window_at_point(from_x, from_y);
    let (s_proc, s_title, s_pid) = match &start_win {
        Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
        None => ("", "", None),
    };
    let start_check =
        exec.ctx
            .computer
            .validate_target_only(s_proc, s_title, s_pid, exec.self_pid, "drag");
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
    let check = exec.ctx.computer.check_action(
        e_proc,
        e_title,
        e_pid,
        exec.self_pid,
        "drag",
        exec.session_id,
    );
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
            let _ = exec.ctx.computer.emergency_stop();
            exec.ctx.uia_refs.clear_all();
            return true;
        }
        !exec.ctx.computer.has_active_valid_grant(exec.session_id)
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
    exec.record_audit(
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

pub(super) fn handle_scroll(exec: &ExecContext<'_>) -> Result<Value> {
    let x = exec.param_i32("x")?;
    let y = exec.param_i32("y")?;
    let delta_x = exec
        .params
        .get("deltaX")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .map(|v| v.round().clamp(-2400.0, 2400.0) as i32)
        .unwrap_or(0);
    let delta_y = exec
        .params
        .get("deltaY")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .map(|v| v.round().clamp(-2400.0, 2400.0) as i32)
        .unwrap_or(360);
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }
    let target = computer_native::inspect_window_at_point(x, y);
    let (t_proc, t_title, t_pid) = match &target {
        Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
        None => ("", "", None),
    };
    let check = exec.ctx.computer.check_action(
        t_proc,
        t_title,
        t_pid,
        exec.self_pid,
        "scroll",
        exec.session_id,
    );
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
    exec.record_audit(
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
