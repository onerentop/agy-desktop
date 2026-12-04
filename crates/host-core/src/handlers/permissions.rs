use super::{param_str, MethodNotFound, ParamError};
use crate::{db, permissions, HostContext};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "permission.evaluate" => {
            let session_id = param_str(params, "sessionId")?;
            let tool_kind = param_str(params, "toolKind")?;
            let tool_title = param_str(params, "toolTitle")?;
            let raw_input = params.get("rawInput");
            let db = ctx.read_db();
            Ok(serde_json::to_value(permissions::evaluate(
                &db, session_id, tool_kind, tool_title, raw_input,
            )?)?)
        }

        "permission.recordGrant" => {
            let session_id = param_str(params, "sessionId")?;
            let scope = param_str(params, "scope")?;
            let tool_key = param_str(params, "toolKey")?;
            let decision = param_str(params, "decision")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.permission_record_grant(session_id, scope, tool_key, decision)?,
            )?)
        }

        "permission.listGrants" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.permission_list_grants(session_id)?)?)
        }

        "permission.clearSessionGrants" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.permission_clear_session_grants(session_id)?;
            Ok(json!({ "ok": true }))
        }

        "permission.listRules" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.permission_rule_list(project_id)?)?)
        }

        "permission.upsertRule" => {
            let id = params.get("id").and_then(Value::as_str);
            let scope = param_str(params, "scope")?;
            let project_id = params.get("projectId").and_then(Value::as_str);
            let effect = param_str(params, "effect")?;
            let tool_kind = param_str(params, "toolKind")?;
            let pattern = param_str(params, "pattern")?;
            let description = params.get("description").and_then(Value::as_str);
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let priority = params.get("priority").and_then(Value::as_i64);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.permission_rule_upsert(
                db::PermissionRuleUpsertInput {
                    id,
                    scope,
                    project_id,
                    effect,
                    tool_kind,
                    pattern,
                    description,
                    enabled,
                    priority,
                },
            )?)?)
        }

        "permission.deleteRule" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let deleted = db.permission_rule_delete(id)?;
            Ok(json!({ "ok": deleted }))
        }

        "permission.toggleRule" => {
            let id = param_str(params, "id")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| anyhow::Error::new(ParamError("missing bool param 'enabled'".to_string())))?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.permission_rule_toggle(id, enabled)?,
            )?)
        }

        "permission.dryRunRule" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let project_id = params.get("projectId").and_then(Value::as_str);
            let session_mode = params.get("sessionMode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let tool_kind = param_str(params, "toolKind")?;
            let tool_title = params
                .get("toolTitle")
                .and_then(Value::as_str)
                .unwrap_or("");
            let raw_input = params.get("rawInput");
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(permissions::dry_run(
                &db,
                permissions::PermissionDryRunInput {
                    session_id,
                    project_id,
                    session_mode,
                    permission_mode,
                    tool_kind,
                    tool_title,
                    raw_input,
                },
            )?)?)
        }

        "plan.createPending" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = param_str(params, "turnId")?;
            let title = param_str(params, "title")?;
            let plan_markdown = param_str(params, "planMarkdown")?;
            let kind = params.get("kind").and_then(Value::as_str);
            let data_dir = ctx.db_path.parent();
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.plan_create_pending(
                session_id,
                turn_id,
                title,
                plan_markdown,
                data_dir,
                kind,
            )?)?)
        }

        "plan.updateExecutionState" => {
            let id = param_str(params, "id")?;
            let execution_state = params.get("executionState").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.plan_update_execution_state(id, execution_state)?,
            )?)
        }

        "plan.resolve" => {
            let id = param_str(params, "id")?;
            let status = param_str(params, "status")?;
            let approved_permission_mode = params
                .get("approvedPermissionMode")
                .and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.plan_resolve(
                id,
                status,
                approved_permission_mode,
            )?)?)
        }

        "plan.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.plan_list(session_id)?)?)
        }

        "plan.interruptStaleOnStartup" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let count = db.plan_interrupt_stale_on_startup()?;
            Ok(json!({ "interruptedCount": count }))
        }

        "audit.record" => {
            let category = param_str(params, "category")?;
            let action = param_str(params, "action")?;
            let actor = params
                .get("actor")
                .and_then(Value::as_str)
                .unwrap_or("user");
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let summary = param_str(params, "summary")?;
            let detail = params.get("detail").cloned().unwrap_or_else(|| json!({}));
            let severity = params
                .get("severity")
                .and_then(Value::as_str)
                .unwrap_or("info");
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.audit_record(
                category, action, actor, session_id, summary, &detail, severity,
            )?)?)
        }

        "audit.list" => {
            let category = params.get("category").and_then(Value::as_str);
            let query = params.get("query").and_then(Value::as_str);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(200) as usize;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.audit_list(category, query, limit)?)?)
        }

        "audit.clear" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let removed = db.audit_clear()?;
            Ok(json!({ "ok": true, "removedCount": removed }))
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
