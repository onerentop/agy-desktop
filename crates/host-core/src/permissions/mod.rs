mod command_parser;
mod modes;
mod rules;
#[cfg(test)]
mod tests;

use crate::db::{Database, PermissionRuleRow};
use anyhow::Result;
use serde::Serialize;
use serde_json::{json, Value};

pub use command_parser::derive_tool_key;
use command_parser::canonicalize_tool_kind;
#[allow(unused_imports)]
pub use modes::is_safe_readonly_plan_command;
#[allow(unused_imports)]
pub use rules::{glob_match, rule_matches_request};

use modes::{is_edit_kind, is_plan_blocked_tool, is_read_only_kind, is_safe_readonly_plan_execute};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionEvaluation {
    pub decision: String,
    pub tool_key: String,
    pub reason: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_rule_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_rule_scope: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_rule_effect: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_rule_pattern: Option<String>,
}

impl PermissionEvaluation {
    fn simple(decision: impl Into<String>, tool_key: String, reason: impl Into<String>) -> Self {
        Self {
            decision: decision.into(),
            tool_key,
            reason: reason.into(),
            matched_rule_id: None,
            matched_rule_scope: None,
            matched_rule_effect: None,
            matched_rule_pattern: None,
        }
    }

    fn from_rule(tool_key: String, rule: &PermissionRuleRow) -> Self {
        let desc = rule
            .description
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let reason = match desc {
            Some(d) => format!(
                "{} by {} rule '{}' ({d})",
                rule.effect, rule.scope, rule.pattern
            ),
            None => format!(
                "{} by {} rule '{}' [{}]",
                rule.effect, rule.scope, rule.pattern, rule.tool_kind
            ),
        };
        Self {
            decision: rule.effect.clone(),
            tool_key,
            reason,
            matched_rule_id: Some(rule.id.clone()),
            matched_rule_scope: Some(rule.scope.clone()),
            matched_rule_effect: Some(rule.effect.clone()),
            matched_rule_pattern: Some(rule.pattern.clone()),
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn evaluate_core(
    db: &Database,
    session_id: Option<&str>,
    project_id: Option<&str>,
    session_mode: &str,
    perm_mode: &str,
    tool_kind: &str,
    tool_title: &str,
    raw_input: Option<&Value>,
    write_audit: bool,
) -> Result<PermissionEvaluation> {
    let kind = canonicalize_tool_kind(tool_kind, tool_title, raw_input);
    let tool_key = derive_tool_key(&kind, tool_title, raw_input);
    let safe_readonly_exec = is_safe_readonly_plan_execute(&kind, raw_input);

    // 1. Plan mode is strictly read-only: block workspace edits, mutating/arbitrary shell execution,
    //    and mutating proxied tools regardless of permission mode, declarative allow rules, or prior
    //    session grants. Pure read-only inspection commands (e.g. `rg`, `git status`, `Get-ChildItem`)
    //    proceed to declarative rule evaluation below.
    if session_mode == "plan" && is_plan_blocked_tool(&kind, &tool_key, raw_input) {
        let reason = format!("plan mode is read-only and blocks {tool_key} until approved");
        if write_audit {
            let _ = db.audit_log(
                session_id,
                "permission.evaluate",
                json!({
                    "toolKey": tool_key,
                    "toolKind": kind,
                    "sessionMode": session_mode,
                    "decision": "deny",
                    "reason": reason,
                }),
            );
        }
        return Ok(PermissionEvaluation::simple("deny", tool_key, reason));
    }

    // 2. Declarative fine-grained permission rules: strictly evaluated in order
    //    (effect: deny > ask > allow, scope: project > global, priority ASC).
    //    Explicit deny rules MUST intercept even read-only tools (e.g. `.env` / `*.pem`)
    //    and `full-access` sessions.
    let active_rules = db.permission_rule_list_active(project_id)?;
    for rule in &active_rules {
        if rule_matches_request(rule, &kind, tool_title, &tool_key, raw_input) {
            let eval = PermissionEvaluation::from_rule(tool_key, rule);
            if write_audit {
                let _ = db.audit_log(
                    session_id,
                    "permission.evaluate",
                    json!({
                        "toolKey": eval.tool_key,
                        "toolKind": kind,
                        "sessionMode": session_mode,
                        "permissionMode": perm_mode,
                        "decision": eval.decision,
                        "reason": eval.reason,
                        "matchedRuleId": eval.matched_rule_id,
                        "matchedRuleScope": eval.matched_rule_scope,
                        "matchedRuleEffect": eval.matched_rule_effect,
                        "matchedRulePattern": eval.matched_rule_pattern,
                    }),
                );
            }
            return Ok(eval);
        }
    }

    // 3. Read-only workspace inspection falls back to allow when no explicit rule matched.
    if is_read_only_kind(&kind) {
        return Ok(PermissionEvaluation::simple(
            "allow",
            tool_key,
            "read-only tool",
        ));
    }

    // 4. Check explicit session/project grants (deny takes precedence).
    if let Some(sid) = session_id {
        let grants = db.permission_list_grants(sid)?;
        if grants
            .iter()
            .any(|g| g.tool_key == tool_key && g.decision == "deny")
        {
            return Ok(PermissionEvaluation::simple(
                "deny",
                tool_key,
                "denied by session grant",
            ));
        }
        if grants
            .iter()
            .any(|g| g.tool_key == tool_key && g.decision == "allow")
        {
            return Ok(PermissionEvaluation::simple(
                "allow",
                tool_key,
                "allowed by session grant",
            ));
        }
    }

    // 4b. Pure read-only inspection commands in Plan mode (or non-ask execution modes) are
    //     auto-allowed (already cleared by declarative rules and session deny grants) so planning,
    //     accept-edits, and auto modes can inspect the repository without noisy prompts while
    //     strict `ask` mode preserves explicit approval for every shell execution.
    if safe_readonly_exec && (session_mode == "plan" || matches!(perm_mode, "accept-edits" | "auto")) {
        let reason = if session_mode == "plan" {
            "read-only inspection command in plan mode"
        } else {
            "read-only inspection command"
        };
        return Ok(PermissionEvaluation::simple("allow", tool_key, reason));
    }

    // 5. Fallback to session permission mode.
    let (decision, reason) = match perm_mode {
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

    if write_audit {
        let _ = db.audit_log(
            session_id,
            "permission.evaluate",
            json!({
                "toolKey": tool_key,
                "toolKind": kind,
                "permissionMode": perm_mode,
                "decision": decision,
                "reason": reason,
            }),
        );
    }

    Ok(PermissionEvaluation::simple(decision, tool_key, reason))
}

pub fn evaluate(
    db: &Database,
    session_id: &str,
    tool_kind: &str,
    tool_title: &str,
    raw_input: Option<&Value>,
) -> Result<PermissionEvaluation> {
    let session = db.session_get(session_id)?;
    let session_mode = session
        .as_ref()
        .map(|s| s.mode.as_str())
        .unwrap_or("agent");
    let perm_mode = session
        .as_ref()
        .map(|s| s.permission_mode.as_str())
        .unwrap_or("ask");
    let project_id = session.as_ref().and_then(|s| s.project_id.as_deref());

    evaluate_core(
        db,
        Some(session_id),
        project_id,
        session_mode,
        perm_mode,
        tool_kind,
        tool_title,
        raw_input,
        true,
    )
}

#[derive(Debug, Clone)]
pub struct PermissionDryRunInput<'a> {
    pub session_id: Option<&'a str>,
    pub project_id: Option<&'a str>,
    pub session_mode: Option<&'a str>,
    pub permission_mode: Option<&'a str>,
    pub tool_kind: &'a str,
    pub tool_title: &'a str,
    pub raw_input: Option<&'a Value>,
}

pub fn dry_run(db: &Database, input: PermissionDryRunInput<'_>) -> Result<PermissionEvaluation> {
    let session = match input.session_id {
        Some(sid) if !sid.trim().is_empty() => db.session_get(sid.trim())?,
        _ => None,
    };
    let effective_project_id = input
        .project_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| session.as_ref().and_then(|s| s.project_id.as_deref()));
    let effective_session_mode = input
        .session_mode
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| session.as_ref().map(|s| s.mode.as_str()))
        .unwrap_or("agent");
    let effective_perm_mode = input
        .permission_mode
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| session.as_ref().map(|s| s.permission_mode.as_str()))
        .unwrap_or("ask");

    evaluate_core(
        db,
        input.session_id.filter(|s| !s.trim().is_empty()),
        effective_project_id,
        effective_session_mode,
        effective_perm_mode,
        input.tool_kind,
        input.tool_title,
        input.raw_input,
        false,
    )
}
