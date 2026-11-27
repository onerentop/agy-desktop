mod db;
mod permissions;
mod review;
mod rpc;
mod workspace;
mod worktree;

use anyhow::Result;
use db::Database;
use rpc::{
    spawn_stdio_threads, RpcRequest, RpcResponse, ERR_INTERNAL, ERR_INVALID_PARAMS,
    ERR_INVALID_REQUEST, ERR_METHOD_NOT_FOUND, ERR_PARSE,
};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub const PROTOCOL_VERSION: u32 = 1;

struct HostContext {
    db_path: PathBuf,
    db: Mutex<Database>,
    shutdown: AtomicBool,
}

fn parse_db_path() -> PathBuf {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--db" {
            if let Some(path) = args.next() {
                return PathBuf::from(path);
            }
        }
    }
    std::env::temp_dir()
        .join("agy-desktop")
        .join("agy-desktop.sqlite")
}

#[derive(Debug)]
struct ParamError(String);
impl std::fmt::Display for ParamError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}
impl std::error::Error for ParamError {}

fn param_str<'a>(params: &'a Value, key: &str) -> Result<&'a str> {
    params
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow::Error::new(ParamError(format!("missing string param '{key}'"))))
}

fn dispatch_inner(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "host.ping" => Ok(json!({
            "ok": true,
            "version": env!("CARGO_PKG_VERSION"),
            "protocolVersion": PROTOCOL_VERSION,
            "pid": std::process::id(),
            "dbPath": ctx.db_path.to_string_lossy(),
        })),
        "host.shutdown" => {
            ctx.shutdown.store(true, Ordering::SeqCst);
            Ok(json!({ "ok": true }))
        }

        // --- Config ---
        "config.getAll" => {
            let db = ctx.db.lock().unwrap();
            Ok(Value::Object(db.config_get_all()?))
        }
        "config.set" => {
            let key = param_str(params, "key")?;
            let value = params.get("value").cloned().unwrap_or(Value::Null);
            let db = ctx.db.lock().unwrap();
            db.config_set(key, &value)?;
            Ok(json!({ "ok": true }))
        }

        // --- Projects ---
        "project.list" => {
            let include_archived = params
                .get("includeArchived")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.project_list(include_archived)?)?)
        }
        "project.openOrCreate" => {
            let root_path = param_str(params, "rootPath")?;
            let name = params.get("name").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.project_open_or_create(root_path, name)?)?)
        }
        "project.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let pinned = params.get("pinned").and_then(Value::as_bool);
            let archived = params.get("archived").and_then(Value::as_bool);
            let sort_order = params.get("sortOrder").and_then(Value::as_i64);
            let instructions_enabled = params.get("instructionsEnabled").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.project_update(
                id,
                name,
                pinned,
                archived,
                sort_order,
                instructions_enabled,
            )?)?)
        }
        "project.archive" => {
            let id = param_str(params, "id")?;
            let archived = params
                .get("archived")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.project_update(id, None, None, Some(archived), None, None)?,
            )?)
        }
        "project.addRoot" => {
            let project_id = param_str(params, "projectId")?;
            let path = param_str(params, "path")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.project_add_root(project_id, path)?)?)
        }
        "project.removeRoot" => {
            let project_id = param_str(params, "projectId")?;
            let root_id = param_str(params, "rootId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.project_remove_root(project_id, root_id)?,
            )?)
        }
        "project.setPrimaryRoot" => {
            let project_id = param_str(params, "projectId")?;
            let root_id = param_str(params, "rootId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.project_set_primary_root(project_id, root_id)?,
            )?)
        }

        // --- Sessions ---
        "session.list" => {
            let include_archived = params
                .get("includeArchived")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let project_filter = match params.get("projectId") {
                None => None,
                Some(Value::Null) => Some(None),
                Some(Value::String(s)) => Some(Some(s.as_str())),
                _ => None,
            };
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.session_list(project_filter, include_archived)?,
            )?)
        }
        "session.create" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let title = params.get("title").and_then(Value::as_str);
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let is_scheduled = params
                .get("isScheduled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let scheduled_task_id = params.get("scheduledTaskId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.session_create_extended(
                project_id,
                title,
                mode,
                permission_mode,
                model_id,
                thought_level,
                is_scheduled,
                scheduled_task_id,
                None,
                None,
                None,
                None,
            )?)?)
        }
        "session.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.session_get(id)?)?)
        }
        "session.update" => {
            let id = param_str(params, "id")?;
            let title = params.get("title").and_then(Value::as_str);
            let acp_session_id = params.get("acpSessionId").map(|v| v.as_str());
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").map(|v| v.as_str());
            let thought_level = params.get("thoughtLevel").map(|v| v.as_str());
            let pinned = params.get("pinned").and_then(Value::as_bool);
            let archived = params.get("archived").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.session_update(
                id,
                title,
                acp_session_id,
                mode,
                permission_mode,
                model_id,
                thought_level,
                pinned,
                archived,
            )?)?)
        }
        "session.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            db.session_delete(id)?;
            Ok(json!({ "ok": true }))
        }
        "session.fork" => {
            let id = param_str(params, "id")?;
            let title = params.get("title").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.session_fork(id, title)?)?)
        }

        // --- Turns ---
        "turn.start" => {
            let session_id = param_str(params, "sessionId")?;
            let pre_tree_oid = params.get("preTreeOid").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.turn_start(session_id, pre_tree_oid)?)?)
        }
        "turn.finish" => {
            let turn_id = param_str(params, "turnId")?;
            let status = param_str(params, "status")?;
            let post_tree_oid = params.get("postTreeOid").and_then(Value::as_str);
            let input_tokens = params.get("inputTokens").and_then(Value::as_i64).unwrap_or(0);
            let output_tokens = params.get("outputTokens").and_then(Value::as_i64).unwrap_or(0);
            let thinking_tokens = params.get("thinkingTokens").and_then(Value::as_i64).unwrap_or(0);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.turn_finish(
                turn_id,
                status,
                post_tree_oid,
                input_tokens,
                output_tokens,
                thinking_tokens,
            )?)?)
        }
        "turn.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.turn_list(session_id)?)?)
        }

        // --- Transcript ---
        "transcript.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.transcript_list(session_id)?)?)
        }
        "transcript.appendBlock" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = params.get("turnId").and_then(Value::as_str);
            let role = param_str(params, "role")?;
            let kind = param_str(params, "kind")?;
            let payload = params.get("payload").cloned().unwrap_or_else(|| json!({}));
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.transcript_append_block(
                session_id,
                turn_id,
                role,
                kind,
                &payload,
            )?)?)
        }
        "transcript.updateBlock" => {
            let id = param_str(params, "id")?;
            let payload = params.get("payload").cloned().unwrap_or_else(|| json!({}));
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.transcript_update_block(id, &payload)?)?)
        }

        // --- Permissions ---
        "permission.evaluate" => {
            let session_id = param_str(params, "sessionId")?;
            let tool_kind = param_str(params, "toolKind")?;
            let tool_title = param_str(params, "toolTitle")?;
            let raw_input = params.get("rawInput");
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(permissions::evaluate(
                &db, session_id, tool_kind, tool_title, raw_input,
            )?)?)
        }
        "permission.recordGrant" => {
            let session_id = param_str(params, "sessionId")?;
            let scope = param_str(params, "scope")?;
            let tool_key = param_str(params, "toolKey")?;
            let decision = param_str(params, "decision")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.permission_record_grant(session_id, scope, tool_key, decision)?,
            )?)
        }
        "permission.listGrants" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.permission_list_grants(session_id)?)?)
        }
        "permission.clearSessionGrants" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap();
            db.permission_clear_session_grants(session_id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Plan Approvals ---
        "plan.createPending" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = param_str(params, "turnId")?;
            let title = param_str(params, "title")?;
            let plan_markdown = param_str(params, "planMarkdown")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.plan_create_pending(
                session_id,
                turn_id,
                title,
                plan_markdown,
            )?)?)
        }
        "plan.resolve" => {
            let id = param_str(params, "id")?;
            let status = param_str(params, "status")?;
            let approved_permission_mode = params
                .get("approvedPermissionMode")
                .and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.plan_resolve(
                id,
                status,
                approved_permission_mode,
            )?)?)
        }
        "plan.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.plan_list(session_id)?)?)
        }
        "plan.interruptStaleOnStartup" => {
            let db = ctx.db.lock().unwrap();
            let count = db.plan_interrupt_stale_on_startup()?;
            Ok(json!({ "interruptedCount": count }))
        }

        // --- Workspace Files ---
        "files.listTree" => {
            let project_path = param_str(params, "projectPath")?;
            let rel_dir = params.get("relDir").and_then(Value::as_str);
            let max_depth = params
                .get("maxDepth")
                .and_then(Value::as_u64)
                .unwrap_or(3) as usize;
            Ok(serde_json::to_value(workspace::list_tree(
                project_path,
                rel_dir,
                max_depth,
            )?)?)
        }
        "files.readText" => {
            let project_path = param_str(params, "projectPath")?;
            let rel_path = param_str(params, "relPath")?;
            let max_bytes = params
                .get("maxBytes")
                .and_then(Value::as_u64)
                .map(|v| v as usize);
            Ok(serde_json::to_value(workspace::read_text(
                project_path,
                rel_path,
                max_bytes,
            )?)?)
        }
        "files.writeText" => {
            let project_path = param_str(params, "projectPath")?;
            let rel_path = param_str(params, "relPath")?;
            let content = param_str(params, "content")?;
            let byte_length = workspace::write_text(project_path, rel_path, content)?;
            Ok(json!({ "ok": true, "byteLength": byte_length }))
        }
        "files.searchNames" => {
            let project_path = param_str(params, "projectPath")?;
            let query = params.get("query").and_then(Value::as_str).unwrap_or("");
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(40) as usize;
            Ok(serde_json::to_value(workspace::search_names(
                project_path,
                query,
                limit,
            )?)?)
        }

        // --- Review & Git ---
        "review.status" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(review::status(project_path)?)?)
        }
        "review.capturePreTurn" => {
            let project_path = param_str(params, "projectPath")?;
            let (is_git_repo, tree_oid) = review::capture_tree_snapshot(project_path)?;
            Ok(json!({ "isGitRepo": is_git_repo, "treeOid": tree_oid }))
        }
        "review.capturePostTurn" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = param_str(params, "turnId")?;
            let project_path = param_str(params, "projectPath")?;
            let pre_tree_oid = params.get("preTreeOid").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            let (post_tree_oid, snapshots) =
                review::capture_post_turn(&db, session_id, turn_id, project_path, pre_tree_oid)?;
            Ok(json!({
                "postTreeOid": post_tree_oid,
                "snapshots": snapshots,
            }))
        }
        "review.listTurnSnapshots" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.review_list_turn_snapshots(session_id)?,
            )?)
        }
        "review.workingTreeDiff" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(review::working_tree_diff(project_path)?)?)
        }
        "review.rollbackSnapshot" => {
            let project_path = param_str(params, "projectPath")?;
            let snapshot_id = param_str(params, "snapshotId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(review::rollback_snapshot(
                &db,
                project_path,
                snapshot_id,
            )?)?)
        }
        "review.rollbackTurn" => {
            let project_path = param_str(params, "projectPath")?;
            let turn_id = param_str(params, "turnId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(review::rollback_turn(
                &db,
                project_path,
                turn_id,
            )?)?)
        }
        "review.commit" => {
            let project_path = param_str(params, "projectPath")?;
            let message = param_str(params, "message")?;
            let rel_paths = params.get("relPaths").and_then(Value::as_array).map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(ToOwned::to_owned)
                    .collect::<Vec<_>>()
            });
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(review::commit(
                &db,
                project_path,
                message,
                rel_paths.as_deref(),
            )?)?)
        }

        // --- MCP Servers ---
        "mcp.list" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.mcp_list(project_id)?)?)
        }
        "mcp.create" => {
            let name = param_str(params, "name")?;
            let scope = params.get("scope").and_then(Value::as_str).unwrap_or("global");
            let project_id = params.get("projectId").and_then(Value::as_str);
            let transport = params
                .get("transport")
                .and_then(Value::as_str)
                .unwrap_or("stdio");
            let command = params.get("command").and_then(Value::as_str);
            let args: Vec<String> = params
                .get("args")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            let env = params
                .get("env")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let url = params.get("url").and_then(Value::as_str);
            let headers = params
                .get("headers")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.mcp_create(
                name, scope, project_id, transport, command, &args, &env, url, &headers, enabled,
            )?)?)
        }
        "mcp.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let scope = params.get("scope").and_then(Value::as_str);
            let project_id = params.get("projectId").map(|v| v.as_str());
            let transport = params.get("transport").and_then(Value::as_str);
            let command = params.get("command").map(|v| v.as_str());
            let args: Option<Vec<String>> = params.get("args").and_then(Value::as_array).map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(ToOwned::to_owned)
                    .collect()
            });
            let env = params.get("env").and_then(Value::as_object);
            let url = params.get("url").map(|v| v.as_str());
            let headers = params.get("headers").and_then(Value::as_object);
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.mcp_update(
                id,
                name,
                scope,
                project_id,
                transport,
                command,
                args.as_deref(),
                env,
                url,
                headers,
                enabled,
            )?)?)
        }
        "mcp.toggle" => {
            let id = param_str(params, "id")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| anyhow::Error::new(ParamError("missing bool param 'enabled'".into())))?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.mcp_update(
                id,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(enabled),
            )?)?)
        }
        "mcp.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            db.mcp_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Skill States ---
        "skills.listStates" => {
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.skill_state_list()?)?)
        }
        "skills.setState" => {
            let skill_key = param_str(params, "skillKey")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| anyhow::Error::new(ParamError("missing bool param 'enabled'".into())))?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.skill_state_set(skill_key, enabled)?)?)
        }

        // --- Custom Subagents ---
        "subagent.list" => {
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.subagent_list()?)?)
        }
        "subagent.create" => {
            let slug = param_str(params, "slug")?;
            let name = param_str(params, "name")?;
            let description = params.get("description").and_then(Value::as_str).unwrap_or("");
            let system_prompt = params
                .get("systemPrompt")
                .and_then(Value::as_str)
                .unwrap_or("");
            let model = params.get("model").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.subagent_create(
                slug,
                name,
                description,
                system_prompt,
                model,
                permission_mode,
                enabled,
            )?)?)
        }
        "subagent.update" => {
            let id = param_str(params, "id")?;
            let slug = params.get("slug").and_then(Value::as_str);
            let name = params.get("name").and_then(Value::as_str);
            let description = params.get("description").and_then(Value::as_str);
            let system_prompt = params.get("systemPrompt").and_then(Value::as_str);
            let model = params.get("model").map(|v| v.as_str());
            let permission_mode = params.get("permissionMode").map(|v| v.as_str());
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.subagent_update(
                id,
                slug,
                name,
                description,
                system_prompt,
                model,
                permission_mode,
                enabled,
            )?)?)
        }
        "subagent.toggle" => {
            let id = param_str(params, "id")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| anyhow::Error::new(ParamError("missing bool param 'enabled'".into())))?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.subagent_update(
                id,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(enabled),
            )?)?)
        }
        "subagent.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            db.subagent_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Project Memories ---
        "memory.list" => {
            let project_id = param_str(params, "projectId")?;
            let db = ctx.db.lock().unwrap();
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
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.memory_create(
                project_id, title, content, enabled,
            )?)?)
        }
        "memory.update" => {
            let id = param_str(params, "id")?;
            let title = params.get("title").and_then(Value::as_str);
            let content = params.get("content").and_then(Value::as_str);
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.memory_update(id, title, content, enabled)?,
            )?)
        }
        "memory.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            db.memory_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Plugin States ---
        "plugin.listStates" => {
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.plugin_state_list()?)?)
        }
        "plugin.upsertState" => {
            let plugin_id = param_str(params, "pluginId")?;
            let path = param_str(params, "path")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.plugin_state_upsert(plugin_id, path, enabled)?,
            )?)
        }
        "plugin.deleteState" => {
            let plugin_id = param_str(params, "pluginId")?;
            let db = ctx.db.lock().unwrap();
            db.plugin_state_delete(plugin_id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Scheduled Automations ---
        "schedule.list" => {
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.schedule_list()?)?)
        }
        "schedule.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.schedule_get(id)?)?)
        }
        "schedule.create" => {
            let name = param_str(params, "name")?;
            let project_id = params.get("projectId").and_then(Value::as_str);
            let prompt = param_str(params, "prompt")?;
            let schedule_kind = params
                .get("scheduleKind")
                .and_then(Value::as_str)
                .unwrap_or("manual");
            let interval_minutes = params.get("intervalMinutes").and_then(Value::as_i64);
            let time_of_day = params.get("timeOfDay").and_then(Value::as_str);
            let weekdays: Vec<i64> = params
                .get("weekdays")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_i64).collect())
                .unwrap_or_default();
            let cron_expr = params.get("cronExpr").and_then(Value::as_str);
            let session_mode = params
                .get("sessionMode")
                .and_then(Value::as_str)
                .unwrap_or("agent");
            let permission_mode = params
                .get("permissionMode")
                .and_then(Value::as_str)
                .unwrap_or("auto");
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let session_strategy = params
                .get("sessionStrategy")
                .and_then(Value::as_str)
                .unwrap_or("new");
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let next_run_at = params.get("nextRunAt").and_then(Value::as_i64);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.schedule_create(
                name,
                project_id,
                prompt,
                schedule_kind,
                interval_minutes,
                time_of_day,
                &weekdays,
                cron_expr,
                session_mode,
                permission_mode,
                model_id,
                thought_level,
                session_strategy,
                enabled,
                next_run_at,
            )?)?)
        }
        "schedule.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let project_id = params.get("projectId").map(|v| v.as_str());
            let prompt = params.get("prompt").and_then(Value::as_str);
            let schedule_kind = params.get("scheduleKind").and_then(Value::as_str);
            let interval_minutes = params.get("intervalMinutes").map(|v| v.as_i64());
            let time_of_day = params.get("timeOfDay").map(|v| v.as_str());
            let weekdays: Option<Vec<i64>> = params
                .get("weekdays")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_i64).collect());
            let cron_expr = params.get("cronExpr").map(|v| v.as_str());
            let session_mode = params.get("sessionMode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").map(|v| v.as_str());
            let thought_level = params.get("thoughtLevel").map(|v| v.as_str());
            let session_strategy = params.get("sessionStrategy").and_then(Value::as_str);
            let bound_session_id = params.get("boundSessionId").map(|v| v.as_str());
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let next_run_at = params.get("nextRunAt").map(|v| v.as_i64());
            let last_run_at = params.get("lastRunAt").map(|v| v.as_i64());
            let last_status = params.get("lastStatus").map(|v| v.as_str());
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.schedule_update(
                id,
                name,
                project_id,
                prompt,
                schedule_kind,
                interval_minutes,
                time_of_day,
                weekdays.as_deref(),
                cron_expr,
                session_mode,
                permission_mode,
                model_id,
                thought_level,
                session_strategy,
                bound_session_id,
                enabled,
                next_run_at,
                last_run_at,
                last_status,
            )?)?)
        }
        "schedule.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            db.schedule_delete(id)?;
            Ok(json!({ "ok": true }))
        }
        "schedule.listRuns" => {
            let task_id = param_str(params, "taskId")?;
            let limit = params.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.schedule_list_runs(task_id, limit)?)?)
        }
        "schedule.createRun" => {
            let task_id = param_str(params, "taskId")?;
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let trigger_kind = params
                .get("triggerKind")
                .and_then(Value::as_str)
                .unwrap_or("schedule");
            let status = params
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("running");
            let error_code = params.get("errorCode").and_then(Value::as_str);
            let error_message = params.get("errorMessage").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.schedule_create_run(
                task_id,
                session_id,
                trigger_kind,
                status,
                error_code,
                error_message,
            )?)?)
        }
        "schedule.finishRun" => {
            let run_id = param_str(params, "runId")?;
            let status = param_str(params, "status")?;
            let error_code = params.get("errorCode").and_then(Value::as_str);
            let error_message = params.get("errorMessage").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.schedule_finish_run(
                run_id,
                status,
                error_code,
                error_message,
            )?)?)
        }

        // --- Git Worktrees ---
        "worktree.probe" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(worktree::probe(project_path)?)?)
        }
        "worktree.create" => {
            let project_id = param_str(params, "projectId")?;
            let project_path = param_str(params, "projectPath")?;
            let session_title = params.get("sessionTitle").and_then(Value::as_str);
            let base_branch = params.get("baseBranch").and_then(Value::as_str);
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let created = worktree::create(project_path, base_branch)?;
            let default_title = format!("Isolated ({})", created.branch);
            let title = session_title
                .filter(|t| !t.trim().is_empty())
                .unwrap_or(&default_title);
            let db = ctx.db.lock().unwrap();
            let session = db.session_create_extended(
                Some(project_id),
                Some(title),
                mode,
                permission_mode,
                model_id,
                thought_level,
                false,
                None,
                Some(&created.worktree_path),
                Some(&created.branch),
                Some(&created.base_branch),
                Some("active"),
            )?;
            Ok(json!({
                "session": session,
                "isDirty": created.is_dirty,
            }))
        }
        "worktree.list" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(worktree::list(project_path)?)?)
        }
        "worktree.status" => {
            let project_path = param_str(params, "projectPath")?;
            let worktree_path = param_str(params, "worktreePath")?;
            let base_branch = param_str(params, "baseBranch")?;
            Ok(serde_json::to_value(worktree::status(
                project_path,
                worktree_path,
                base_branch,
            )?)?)
        }
        "worktree.sync" => {
            let project_path = param_str(params, "projectPath")?;
            let worktree_path = param_str(params, "worktreePath")?;
            let base_branch = param_str(params, "baseBranch")?;
            Ok(serde_json::to_value(worktree::sync(
                project_path,
                worktree_path,
                base_branch,
            )?)?)
        }
        "worktree.merge" => {
            let project_path = param_str(params, "projectPath")?;
            let worktree_path = param_str(params, "worktreePath")?;
            let branch = param_str(params, "branch")?;
            let base_branch = param_str(params, "baseBranch")?;
            let preview_only = params
                .get("previewOnly")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let res = worktree::merge(project_path, worktree_path, branch, base_branch, preview_only)?;
            if !preview_only && res.ok {
                if let Some(sid) = session_id {
                    let db = ctx.db.lock().unwrap();
                    let _ = db.session_set_worktree_status(sid, Some("merged"));
                }
            }
            Ok(serde_json::to_value(res)?)
        }
        "worktree.cleanup" => {
            let project_path = param_str(params, "projectPath")?;
            let worktree_path = param_str(params, "worktreePath")?;
            let branch = param_str(params, "branch")?;
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let force = params
                .get("force")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let res = worktree::cleanup(project_path, worktree_path, branch, force)?;
            if let Some(sid) = session_id {
                let db = ctx.db.lock().unwrap();
                let _ = db.session_set_worktree_status(sid, Some("cleaned"));
            }
            Ok(serde_json::to_value(res)?)
        }

        // --- Orchestrator Workers (Batch 4) ---
        "orchestrator.listWorkers" => {
            let parent_session_id = param_str(params, "parentSessionId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.orchestrator_list_workers(parent_session_id)?,
            )?)
        }
        "orchestrator.spawnWorker" => {
            let parent_session_id = param_str(params, "parentSessionId")?;
            let role = param_str(params, "role")?;
            let task = param_str(params, "task")?;
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.orchestrator_spawn_worker(
                parent_session_id,
                role,
                task,
                mode,
                permission_mode,
                model_id,
                thought_level,
            )?)?)
        }
        "orchestrator.updateWorkerStatus" => {
            let session_id = param_str(params, "sessionId")?;
            let status = param_str(params, "status")?;
            let summary = params.get("summary").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.orchestrator_update_worker_status(session_id, status, summary)?,
            )?)
        }
        "orchestrator.summarizeToParent" => {
            let parent_session_id = param_str(params, "parentSessionId")?;
            let worker_ids: Option<Vec<String>> = params
                .get("workerSessionIds")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect()
                });
            let db = ctx.db.lock().unwrap();
            Ok(db.orchestrator_summarize_to_parent(parent_session_id, worker_ids.as_deref())?)
        }

        // --- Auth Profiles (Batch 4) ---
        "profile.list" => {
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.profile_list()?)?)
        }
        "profile.getActive" => {
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.profile_get_active()?)?)
        }
        "profile.create" => {
            let name = param_str(params, "name")?;
            let auth_method = params
                .get("authMethod")
                .and_then(Value::as_str)
                .unwrap_or("oauth-personal");
            let vertex_project = params.get("vertexProject").and_then(Value::as_str);
            let vertex_location = params.get("vertexLocation").and_then(Value::as_str);
            let vertex_credentials_path = params
                .get("vertexCredentialsPath")
                .and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.profile_create(
                name,
                auth_method,
                vertex_project,
                vertex_location,
                vertex_credentials_path,
            )?)?)
        }
        "profile.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let auth_method = params.get("authMethod").and_then(Value::as_str);
            let vertex_project = params.get("vertexProject").map(|v| v.as_str());
            let vertex_location = params.get("vertexLocation").map(|v| v.as_str());
            let vertex_credentials_path = params.get("vertexCredentialsPath").map(|v| v.as_str());
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.profile_update(
                id,
                name,
                auth_method,
                vertex_project,
                vertex_location,
                vertex_credentials_path,
            )?)?)
        }
        "profile.activate" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.profile_activate(id)?)?)
        }
        "profile.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            db.profile_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Token Usage Stats (Batch 4) ---
        "stats.tokenUsage" => {
            let days = params.get("days").and_then(Value::as_i64).unwrap_or(30);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.stats_token_usage(days)?)?)
        }

        // --- Context Checkpoints (Batch 4) ---
        "context.listCheckpoints" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.context_list_checkpoints(session_id)?,
            )?)
        }
        "context.createCheckpoint" => {
            let session_id = param_str(params, "sessionId")?;
            let summary = param_str(params, "summary")?;
            let compacted_block_count = params
                .get("compactedBlockCount")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let estimated_tokens_before = params
                .get("estimatedTokensBefore")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let estimated_tokens_after = params
                .get("estimatedTokensAfter")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.context_create_checkpoint(
                session_id,
                summary,
                compacted_block_count,
                estimated_tokens_before,
                estimated_tokens_after,
            )?)?)
        }

        // --- Batch 5: Branch/Truncate, Import, FTS5 Search, Notifications ---
        "session.branchAndTruncate" => {
            let session_id = param_str(params, "sessionId")?;
            let from_block_id = params.get("fromBlockId").and_then(Value::as_str);
            let from_turn_id = params.get("fromTurnId").and_then(Value::as_str);
            let branch_title = params.get("branchTitle").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            let (session, branch) = db.session_branch_and_truncate(
                session_id,
                from_block_id,
                from_turn_id,
                branch_title,
            )?;
            Ok(json!({ "session": session, "branch": branch }))
        }
        "session.importCreate" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let title = param_str(params, "title")?;
            let import_source = param_str(params, "importSource")?;
            let import_external_id = param_str(params, "importExternalId")?;
            let created_at = params.get("createdAt").and_then(Value::as_i64);
            let blocks: Vec<db::ImportedBlockInput> = params
                .get("blocks")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            let db = ctx.db.lock().unwrap();
            let (session, skipped_duplicate) = db.session_import_create(
                project_id,
                title,
                import_source,
                import_external_id,
                created_at,
                &blocks,
            )?;
            Ok(json!({ "session": session, "skippedDuplicate": skipped_duplicate }))
        }
        "search.transcripts" => {
            let query = param_str(params, "query")?;
            let project_id = params.get("projectId").and_then(Value::as_str);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(20) as usize;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.search_transcripts(
                query, project_id, limit,
            )?)?)
        }
        "notification.list" => {
            let unread_only = params
                .get("unreadOnly")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(50) as usize;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.notification_list(unread_only, limit)?,
            )?)
        }
        "notification.create" => {
            let kind = param_str(params, "kind")?;
            let title = param_str(params, "title")?;
            let body = params.get("body").and_then(Value::as_str).unwrap_or("");
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.notification_create(kind, title, body, session_id)?,
            )?)
        }
        "notification.markRead" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.notification_mark_read(id)?)?)
        }
        "notification.markAllRead" => {
            let db = ctx.db.lock().unwrap();
            let count = db.notification_mark_all_read()?;
            Ok(json!({ "ok": true, "updatedCount": count }))
        }
        "notification.clear" => {
            let db = ctx.db.lock().unwrap();
            let count = db.notification_clear()?;
            Ok(json!({ "ok": true, "removedCount": count }))
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}

#[derive(Debug)]
struct MethodNotFound(String);
impl std::fmt::Display for MethodNotFound {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Method not found: {}", self.0)
    }
}
impl std::error::Error for MethodNotFound {}

fn dispatch_with_method_code(ctx: &HostContext, req: RpcRequest) -> RpcResponse {
    let id = req.id.clone().unwrap_or(Value::Null);
    if req.jsonrpc != "2.0" {
        return RpcResponse::err(id, ERR_INVALID_REQUEST, "jsonrpc must be '2.0'", None);
    }

    match dispatch_inner(ctx, &req.method, &req.params) {
        Ok(result) => RpcResponse::ok(id, result),
        Err(err) => {
            if let Some(m) = err.downcast_ref::<MethodNotFound>() {
                RpcResponse::err(id, ERR_METHOD_NOT_FOUND, m.to_string(), None)
            } else if let Some(p) = err.downcast_ref::<ParamError>() {
                RpcResponse::err(id, ERR_INVALID_PARAMS, p.0.clone(), None)
            } else {
                RpcResponse::err(id, ERR_INTERNAL, format!("{err:#}"), None)
            }
        }
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let db_path = parse_db_path();
    let db = Database::open(&db_path)?;
    // Interrupt any pending plan approvals / running turns / scheduled runs left over from a previous crash.
    let interrupted = db.plan_interrupt_stale_on_startup().unwrap_or(0);
    if interrupted > 0 {
        tracing::info!(interrupted, "interrupted stale pending plan approvals on startup");
    }
    let interrupted_runs = db.schedule_interrupt_stale_runs_on_startup().unwrap_or(0);
    if interrupted_runs > 0 {
        tracing::info!(
            interrupted_runs,
            "marked stale running scheduled runs as interrupted on startup"
        );
    }
    let interrupted_workers = db.orchestrator_interrupt_stale_workers_on_startup().unwrap_or(0);
    if interrupted_workers > 0 {
        tracing::info!(
            interrupted_workers,
            "marked stale running workers as cancelled on startup"
        );
    }

    let ctx = Arc::new(HostContext {
        db_path,
        db: Mutex::new(db),
        shutdown: AtomicBool::new(false),
    });

    let (mut in_rx, out_tx, writer_handle) = spawn_stdio_threads()?;

    while let Some(line) = in_rx.recv().await {
        let response = match serde_json::from_str::<RpcRequest>(&line) {
            Ok(req) => dispatch_with_method_code(&ctx, req),
            Err(err) => RpcResponse::err(Value::Null, ERR_PARSE, format!("Parse error: {err}"), None),
        };

        if let Ok(encoded) = serde_json::to_string(&response) {
            if out_tx.send(encoded).is_err() {
                break;
            }
        }

        if ctx.shutdown.load(Ordering::SeqCst) {
            break;
        }
    }

    drop(out_tx);
    let _ = writer_handle.join();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_ctx() -> HostContext {
        HostContext {
            db_path: PathBuf::from(":memory:"),
            db: Mutex::new(Database::open_in_memory().expect("db")),
            shutdown: AtomicBool::new(false),
        }
    }

    #[test]
    fn rpc_ping_and_unknown_method() {
        let ctx = test_ctx();
        let ok = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(1)),
                method: "host.ping".to_string(),
                params: json!({}),
            },
        );
        assert!(ok.error.is_none());
        assert_eq!(ok.result.unwrap()["ok"], true);

        let missing = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(2)),
                method: "does.not.exist".to_string(),
                params: json!({}),
            },
        );
        assert_eq!(missing.error.unwrap().code, ERR_METHOD_NOT_FOUND);
    }

    #[test]
    fn rpc_session_and_permission_roundtrip() {
        let ctx = test_ctx();
        let created = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(1)),
                method: "session.create".to_string(),
                params: json!({ "projectId": null, "title": "Temp" }),
            },
        );
        let sid = created.result.unwrap()["id"].as_str().unwrap().to_string();

        let eval = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(2)),
                method: "permission.evaluate".to_string(),
                params: json!({
                    "sessionId": sid,
                    "toolKind": "edit",
                    "toolTitle": "edit_file"
                }),
            },
        );
        assert_eq!(eval.result.unwrap()["decision"], "ask");
    }
}
