use super::{extract_native_err_code, make_rejected, ExecContext};
use crate::computer_native;
use crate::handlers::{param_str, ParamError};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle_type_text(exec: &ExecContext<'_>) -> Result<Value> {
    let text = param_str(exec.params, "text")?;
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
    let submit = exec
        .params
        .get("submit")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }
    let fg = computer_native::inspect_foreground_window();
    let (t_proc, t_title, t_pid) = match &fg {
        Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
        None => ("", "", None),
    };
    let check = exec.ctx.computer.check_action(
        t_proc,
        t_title,
        t_pid,
        exec.self_pid,
        "type_text",
        exec.session_id,
    );
    if !check.allowed {
        exec.record_audit(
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
            "message": format!("Type text failed: {err}"),
            "cornerAbortTriggered": corner_hit,
            "targetWindow": fg,
        }));
    }
    // Never log plaintext typed input into audit logs to avoid recording secrets.
    exec.record_audit(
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
        "message": format!(
            "Typed {char_count} character(s) into {t_proc}{}",
            if submit { " and pressed Enter" } else { "" }
        ),
        "targetWindow": fg,
    }))
}

pub(super) fn handle_press_key(exec: &ExecContext<'_>) -> Result<Value> {
    let raw_key = param_str(exec.params, "key")?;
    let parsed = match computer_native::parse_key_combo(raw_key) {
        Ok(p) => p,
        Err(err) => {
            let preflight = exec.ctx.computer.preflight_lease_check(exec.session_id);
            return Ok(make_rejected(
                "INVALID_OR_BLOCKED_KEY",
                err.to_string(),
                preflight.remaining_steps,
                false,
            ));
        }
    };
    if let Some(aborted) = exec.check_corner_abort() {
        return Ok(aborted);
    }
    let fg = computer_native::inspect_foreground_window();
    let (t_proc, t_title, t_pid) = match &fg {
        Some(w) => (w.process_name.as_str(), w.title.as_str(), Some(w.pid)),
        None => ("", "", None),
    };
    let check = exec.ctx.computer.check_action(
        t_proc,
        t_title,
        t_pid,
        exec.self_pid,
        "press_key",
        exec.session_id,
    );
    if !check.allowed {
        exec.record_audit(
            "computer.action_blocked",
            &format!(
                "Blocked key '{}' on {t_proc}: {}",
                parsed.canonical, check.code
            ),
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
    exec.record_audit(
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
