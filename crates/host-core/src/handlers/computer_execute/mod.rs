mod capture;
mod keyboard;
mod pointer;
mod window_ui;

use super::ParamError;
use crate::{computer_native, computer_wgc, HostContext};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) struct ExecContext<'a> {
    pub(super) ctx: &'a HostContext,
    pub(super) params: &'a Value,
    pub(super) action_kind: &'a str,
    pub(super) session_id: Option<&'a str>,
    pub(super) self_pid: Option<u32>,
}

impl<'a> ExecContext<'a> {
    pub(super) fn record_audit(&self, action: &str, summary: &str, detail: Value, severity: &str) {
        let db = self.ctx.db.lock().unwrap_or_else(|e| e.into_inner());
        let _ = db.audit_record(
            "computer_use",
            action,
            "agent",
            self.session_id,
            summary,
            &detail,
            severity,
        );
    }

    pub(super) fn check_corner_abort(&self) -> Option<Value> {
        if computer_native::is_cursor_in_abort_corner() {
            let _ = self.ctx.computer.emergency_stop();
            self.ctx.uia_refs.clear_all();
            computer_wgc::release_all_wgc_sessions();
            self.record_audit(
                "computer.corner_abort",
                "Corner-abort failsafe triggered: cursor moved to top-left corner, revoked active lease",
                json!({ "actionKind": self.action_kind }),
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
    }

    pub(super) fn param_i32(&self, key: &str) -> Result<i32> {
        let num = self
            .params
            .get(key)
            .and_then(Value::as_f64)
            .ok_or_else(|| {
                anyhow::Error::new(ParamError(format!("missing numeric param '{key}'")))
            })?;
        if !num.is_finite() {
            return Err(anyhow::Error::new(ParamError(format!(
                "param '{key}' must be finite"
            ))));
        }
        Ok(num.round().clamp(-32768.0, 32768.0) as i32)
    }
}

pub(super) fn make_rejected(
    code: &str,
    reason: String,
    remaining_steps: u32,
    corner: bool,
) -> Value {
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
}

pub(super) fn extract_native_err_code(msg: &str, default_code: &'static str) -> String {
    if msg.starts_with("MACOS_PERMISSION_REQUIRED:") || msg.contains("MACOS_PERMISSION_REQUIRED") {
        return "MACOS_PERMISSION_REQUIRED".to_string();
    }
    msg.split_once(':')
        .map(|(prefix, _)| prefix.trim())
        .filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_uppercase() || c == '_'))
        .unwrap_or(default_code)
        .to_string()
}

pub(in crate::handlers) fn handle_computer_native_execute(
    ctx: &HostContext,
    params: &Value,
) -> Result<Value> {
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

    let exec = ExecContext {
        ctx,
        params,
        action_kind,
        session_id,
        self_pid,
    };

    match action_kind {
        "check_sensitive_windows" => capture::handle_check_sensitive_windows(&exec),
        "capture_screen_fast" => capture::handle_capture_screen_fast(&exec),
        "wait_for_settle" => capture::handle_wait_for_settle(&exec),
        "get_active_window" => capture::handle_get_active_window(&exec),
        "click" => pointer::handle_click(&exec),
        "move" => pointer::handle_move(&exec),
        "drag" => pointer::handle_drag(&exec),
        "scroll" => pointer::handle_scroll(&exec),
        "type_text" => keyboard::handle_type_text(&exec),
        "press_key" => keyboard::handle_press_key(&exec),
        "focus_hint" => window_ui::handle_focus_hint(&exec),
        "ui_tree" | "ui_tree_som" => window_ui::handle_ui_tree(&exec),
        "ui_invoke" => window_ui::handle_ui_invoke(&exec),
        "ui_set_value" => window_ui::handle_ui_set_value(&exec),
        other => Err(anyhow::Error::new(ParamError(format!(
            "Unsupported native Computer Use actionKind '{other}'"
        )))),
    }
}
