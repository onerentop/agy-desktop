use super::{param_str, MethodNotFound};
use crate::HostContext;
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "project.list" => {
            let include_archived = params
                .get("includeArchived")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.project_list(include_archived)?)?)
        }

        "project.openOrCreate" => {
            let root_path = param_str(params, "rootPath")?;
            let name = params.get("name").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.project_open_or_create(root_path, name)?)?)
        }

        "project.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let pinned = params.get("pinned").and_then(Value::as_bool);
            let archived = params.get("archived").and_then(Value::as_bool);
            let sort_order = params.get("sortOrder").and_then(Value::as_i64);
            let instructions_enabled = params.get("instructionsEnabled").and_then(Value::as_bool);
            let long_term_memory_enabled = params
                .get("longTermMemoryEnabled")
                .and_then(Value::as_bool);
            let long_term_memory_bank_id = params
                .get("longTermMemoryBankId")
                .map(|v| v.as_str());
            let share_bot_memory = params.get("shareBotMemory").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let mut updated = db.project_update(
                id,
                name,
                pinned,
                archived,
                sort_order,
                instructions_enabled,
            )?;
            if long_term_memory_enabled.is_some()
                || long_term_memory_bank_id.is_some()
                || share_bot_memory.is_some()
            {
                updated = db.project_update_memory_settings(
                    id,
                    long_term_memory_enabled,
                    long_term_memory_bank_id,
                    share_bot_memory,
                )?;
            }
            Ok(serde_json::to_value(updated)?)
        }

        "project.archive" => {
            let id = param_str(params, "id")?;
            let archived = params
                .get("archived")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.project_update(id, None, None, Some(archived), None, None)?,
            )?)
        }

        "project.addRoot" => {
            let project_id = param_str(params, "projectId")?;
            let path = param_str(params, "path")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.project_add_root(project_id, path)?)?)
        }

        "project.removeRoot" => {
            let project_id = param_str(params, "projectId")?;
            let root_id = param_str(params, "rootId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.project_remove_root(project_id, root_id)?,
            )?)
        }

        "project.setPrimaryRoot" => {
            let project_id = param_str(params, "projectId")?;
            let root_id = param_str(params, "rootId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.project_set_primary_root(project_id, root_id)?,
            )?)
        }

        "project.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.project_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        "project.bindRemote" => {
            let remote_host_id = param_str(params, "remoteHostId")?;
            let remote_path = param_str(params, "remotePath")?;
            let name = params.get("name").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.project_bind_remote(
                remote_host_id,
                remote_path,
                name,
            )?)?)
        }

        "memory.list" => {
            let project_id = param_str(params, "projectId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.memory_list(project_id)?)?)
        }

        "memory.create" => {
            let project_id = param_str(params, "projectId")?;
            let title = param_str(params, "title")?;
            let content = params.get("content").and_then(Value::as_str).unwrap_or("");
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.memory_create(
                project_id, title, content, enabled,
            )?)?)
        }

        "memory.update" => {
            let id = param_str(params, "id")?;
            let title = params.get("title").and_then(Value::as_str);
            let content = params.get("content").and_then(Value::as_str);
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.memory_update(id, title, content, enabled)?,
            )?)
        }

        "memory.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.memory_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
