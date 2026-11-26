use crate::db::Database;
use anyhow::Result;
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionEvaluation {
    pub decision: String,
    pub tool_key: String,
    pub reason: String,
}

pub fn derive_tool_key(tool_kind: &str, tool_title: &str, raw_input: Option<&Value>) -> String {
    let kind = tool_kind.trim().to_lowercase();
    if kind == "execute" {
        if let Some(cmd) = extract_command(raw_input) {
            let bin = cmd
                .split_whitespace()
                .next()
                .unwrap_or("shell")
                .to_lowercase();
            return format!("execute:{bin}");
        }
        return "execute:shell".to_string();
    }
    let normalized_title = tool_title
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect::<String>();
    if normalized_title.is_empty() {
        kind
    } else {
        format!("{kind}:{normalized_title}")
    }
}

fn extract_command(raw_input: Option<&Value>) -> Option<String> {
    let obj = raw_input?.as_object()?;
    for key in ["CommandLine", "command", "commandLine", "command_line"] {
        if let Some(val) = obj.get(key).and_then(Value::as_str) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn is_read_only_kind(kind: &str) -> bool {
    matches!(kind, "read" | "search" | "list" | "think")
}

fn is_edit_kind(kind: &str) -> bool {
    matches!(kind, "edit" | "write" | "delete" | "move")
}

pub fn evaluate(
    db: &Database,
    session_id: &str,
    tool_kind: &str,
    tool_title: &str,
    raw_input: Option<&Value>,
) -> Result<PermissionEvaluation> {
    let kind = tool_kind.trim().to_lowercase();
    let tool_key = derive_tool_key(&kind, tool_title, raw_input);

    // 1. Read-only workspace inspection never blocks for approval.
    if is_read_only_kind(&kind) {
        return Ok(PermissionEvaluation {
            decision: "allow".to_string(),
            tool_key,
            reason: "read-only tool".to_string(),
        });
    }

    // 2. Check explicit session/project grants (deny takes precedence).
    let grants = db.permission_list_grants(session_id)?;
    if grants
        .iter()
        .any(|g| g.tool_key == tool_key && g.decision == "deny")
    {
        return Ok(PermissionEvaluation {
            decision: "deny".to_string(),
            tool_key,
            reason: "denied by session grant".to_string(),
        });
    }
    if grants
        .iter()
        .any(|g| g.tool_key == tool_key && g.decision == "allow")
    {
        return Ok(PermissionEvaluation {
            decision: "allow".to_string(),
            tool_key,
            reason: "allowed by session grant".to_string(),
        });
    }

    // 3. Evaluate session permission mode.
    let perm_mode = db
        .session_get(session_id)?
        .map(|s| s.permission_mode)
        .unwrap_or_else(|| "ask".to_string());

    let (decision, reason) = match perm_mode.as_str() {
        "full-access" => ("allow", "session is in full-access mode"),
        "auto" => {
            if is_edit_kind(&kind) {
                ("allow", "auto mode approves workspace edits")
            } else {
                // Antigravity's native auto mode already filtered safe actions; anything that still
                // surfaces as a permission request should be reviewed by the user.
                ("ask", "auto mode escalated action for user confirmation")
            }
        }
        "accept-edits" => {
            if is_edit_kind(&kind) {
                ("allow", "accept-edits mode approves file edits")
            } else {
                ("ask", "accept-edits mode requires approval for non-edit actions")
            }
        }
        _ => ("ask", "ask mode requires explicit user approval"),
    };

    let _ = db.audit_log(
        Some(session_id),
        "permission.evaluate",
        json!({
            "toolKey": tool_key,
            "toolKind": kind,
            "permissionMode": perm_mode,
            "decision": decision,
            "reason": reason,
        }),
    );

    Ok(PermissionEvaluation {
        decision: decision.to_string(),
        tool_key,
        reason: reason.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permission_matrix_respects_modes_and_grants() {
        let db = Database::open_in_memory().expect("db");
        let sess = db
            .session_create(None, Some("T"), Some("agent"), Some("ask"), None, None)
            .expect("session");

        // Read-only is always allowed
        let read_eval = evaluate(&db, &sess.id, "read", "read_file", None).expect("eval");
        assert_eq!(read_eval.decision, "allow");

        // Ask mode asks on edit
        let edit_eval = evaluate(&db, &sess.id, "edit", "edit_file", None).expect("eval");
        assert_eq!(edit_eval.decision, "ask");

        // Session grant allows subsequent edit
        db.permission_record_grant(&sess.id, "session", &edit_eval.tool_key, "allow")
            .expect("grant");
        let edit_eval_2 = evaluate(&db, &sess.id, "edit", "edit_file", None).expect("eval");
        assert_eq!(edit_eval_2.decision, "allow");

        // Switching to accept-edits allows write without grant, still asks on execute
        db.session_update(
            &sess.id,
            None,
            None,
            None,
            Some("accept-edits"),
            None,
            None,
            None,
            None,
        )
        .expect("update");
        let write_eval = evaluate(&db, &sess.id, "write", "write_file", None).expect("eval");
        assert_eq!(write_eval.decision, "allow");

        let exec_eval = evaluate(
            &db,
            &sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "rm -rf foo" })),
        )
        .expect("eval");
        assert_eq!(exec_eval.decision, "ask");
        assert_eq!(exec_eval.tool_key, "execute:rm");
    }
}
