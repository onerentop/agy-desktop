mod audit;
mod background_tasks;
mod computer;
mod computer_dxgi;
mod computer_macos;
mod computer_native;
mod computer_uia;
mod computer_wgc;

// Hint hybrid GPU drivers (NVIDIA Optimus / AMD Enduro) to keep the headless host-core helper
// on the integrated GPU that physically drives laptop built-in displays, preventing
// DXGI_ERROR_UNSUPPORTED (0x887A0004) on hybrid graphics laptops.
#[cfg(windows)]
#[unsafe(no_mangle)]
#[allow(non_upper_case_globals)]
pub static NvOptimusEnablement: u32 = 0x0000_0000;

#[cfg(windows)]
#[unsafe(no_mangle)]
#[allow(non_upper_case_globals)]
pub static AmdPowerXpressRequestHighPerformance: i32 = 0;
mod config_sync;
mod db;
mod network_proxy;
mod permissions;
mod review;
mod rpc;
mod workspace;
mod worktree;

use anyhow::Result;
use background_tasks::BackgroundTaskManager;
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
    /// Dedicated WAL read-only connection so fast read RPCs never contend with writes.
    db_read: Option<Mutex<Database>>,
    bg_tasks: Arc<BackgroundTaskManager>,
    computer: Arc<computer::ComputerUseEngine>,
    uia_refs: Arc<computer_uia::UiaRefStore>,
    shutdown: AtomicBool,
}

impl HostContext {
    fn read_db(&self) -> std::sync::MutexGuard<'_, Database> {
        if let Some(ref ro) = self.db_read {
            ro.lock().unwrap_or_else(|e| e.into_inner())
        } else {
            self.db.lock().unwrap_or_else(|e| e.into_inner())
        }
    }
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
            ctx.bg_tasks.stop_all();
            ctx.shutdown.store(true, Ordering::SeqCst);
            Ok(json!({ "ok": true }))
        }

        // --- Config ---
        "config.getAll" => {
            let db = ctx.read_db();
            Ok(Value::Object(db.config_get_all()?))
        }
        "config.set" => {
            let key = param_str(params, "key")?;
            let value = params.get("value").cloned().unwrap_or(Value::Null);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.config_set(key, &value)?;
            Ok(json!({ "ok": true }))
        }

        // --- Projects ---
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.read_db();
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
            let backend_id = params.get("backendId").and_then(Value::as_str);
            let is_scheduled = params
                .get("isScheduled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let scheduled_task_id = params.get("scheduledTaskId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
                backend_id,
            )?)?)
        }
        "session.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.read_db();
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
            let fast_mode = params.get("fastMode").and_then(Value::as_bool);
            let title_source = params.get("titleSource").and_then(Value::as_str);
            let custom_mode_id = params.get("customModeId").map(|v| v.as_str());
            let backend_id = params.get("backendId").map(|v| v.as_str());
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
                fast_mode,
                title_source,
                custom_mode_id,
                backend_id,
            )?)?)
        }
        "session.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.session_delete(id)?;
            Ok(json!({ "ok": true }))
        }
        "session.fork" => {
            let id = param_str(params, "id")?;
            let title = params.get("title").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.session_fork(id, title)?)?)
        }
        "session.forkAtTurn" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = param_str(params, "turnId")?;
            let title = params.get("title").and_then(Value::as_str);
            let worktree_path = params.get("worktreePath").and_then(Value::as_str);
            let worktree_branch = params.get("worktreeBranch").and_then(Value::as_str);
            let worktree_base_branch = params.get("worktreeBaseBranch").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.session_fork_at_turn(
                session_id,
                turn_id,
                title,
                worktree_path,
                worktree_branch,
                worktree_base_branch,
            )?)?)
        }
        "session.setIssueRef" => {
            let id = param_str(params, "id")?;
            let issue_ref = params.get("issueRef");
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.session_set_issue_ref(id, issue_ref)?)?)
        }

        // --- Turns ---
        "turn.start" => {
            let session_id = param_str(params, "sessionId")?;
            let pre_tree_oid = params.get("preTreeOid").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.turn_start(session_id, pre_tree_oid)?)?)
        }
        "turn.startWithUserMessage" => {
            let session_id = param_str(params, "sessionId")?;
            let pre_tree_oid = params.get("preTreeOid").and_then(Value::as_str);
            let payload = params.get("payload").cloned().unwrap_or_else(|| json!({}));
            let mut db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let (turn, block) =
                db.turn_start_with_user_message(session_id, pre_tree_oid, &payload)?;
            Ok(json!({ "turn": turn, "block": block }))
        }
        "turn.finish" => {
            let turn_id = param_str(params, "turnId")?;
            let status = param_str(params, "status")?;
            let post_tree_oid = params.get("postTreeOid").and_then(Value::as_str);
            let input_tokens = params.get("inputTokens").and_then(Value::as_i64).unwrap_or(0);
            let output_tokens = params.get("outputTokens").and_then(Value::as_i64).unwrap_or(0);
            let thinking_tokens = params.get("thinkingTokens").and_then(Value::as_i64).unwrap_or(0);
            let cached_read_tokens = params
                .get("cachedReadTokens")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let ttft_ms = params.get("ttftMs").and_then(Value::as_i64);
            let active_decode_ms = params.get("activeDecodeMs").and_then(Value::as_i64);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.turn_finish(
                turn_id,
                status,
                post_tree_oid,
                input_tokens,
                output_tokens,
                thinking_tokens,
                cached_read_tokens,
                ttft_ms,
                active_decode_ms,
            )?)?)
        }
        "turn.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.turn_list(session_id)?)?)
        }

        // --- Transcript ---
        "transcript.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.transcript_list(session_id)?)?)
        }
        "transcript.listPage" => {
            let session_id = param_str(params, "sessionId")?;
            let limit = params.get("limit").and_then(Value::as_i64).unwrap_or(120);
            let before_seq = params.get("beforeSeq").and_then(Value::as_i64);
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.transcript_list_page(
                session_id,
                limit,
                before_seq,
            )?)?)
        }
        "transcript.appendBlock" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = params.get("turnId").and_then(Value::as_str);
            let role = param_str(params, "role")?;
            let kind = param_str(params, "kind")?;
            let payload = params.get("payload").cloned().unwrap_or_else(|| json!({}));
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.transcript_update_block(id, &payload)?)?)
        }

        // --- Permissions ---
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

        // --- Plan Approvals ---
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
        "files.searchDirs" => {
            let project_path = param_str(params, "projectPath")?;
            let query = params.get("query").and_then(Value::as_str).unwrap_or("");
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(20) as usize;
            Ok(serde_json::to_value(workspace::search_dirs(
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
            // Execute all external git diff/cat-file processes WITHOUT holding the global SQLite
            // mutex so concurrent fast reads (`session.get`, `permission.evaluate`) never stall.
            let (post_tree_oid, prepared) =
                review::compute_post_turn_snapshots(project_path, pre_tree_oid)?;
            let snapshots = if prepared.is_empty() {
                Vec::new()
            } else {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let rows =
                    review::persist_post_turn_snapshots(&db, session_id, turn_id, prepared)?;
                for snap in &rows {
                    let _ = db.artifact_upsert(session_id, &snap.rel_path, &snap.op, Some(turn_id));
                }
                rows
            };
            Ok(json!({
                "postTreeOid": post_tree_oid,
                "snapshots": snapshots,
            }))
        }
        "review.listTurnSnapshots" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(review::rollback_snapshot(
                &db,
                project_path,
                snapshot_id,
            )?)?)
        }
        "review.rollbackTurn" => {
            let project_path = param_str(params, "projectPath")?;
            let turn_id = param_str(params, "turnId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(review::rollback_turn(
                &db,
                project_path,
                turn_id,
            )?)?)
        }
        "review.applyTreeSnapshotToDir" => {
            let target_dir = param_str(params, "targetDir")?;
            let tree_oid = param_str(params, "treeOid")?;
            review::apply_tree_snapshot_to_dir(target_dir, tree_oid)?;
            Ok(json!({ "ok": true }))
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(review::commit(
                &db,
                project_path,
                message,
                rel_paths.as_deref(),
            )?)?)
        }
        "review.listBranches" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(review::list_branches(project_path)?)?)
        }
        "review.checkoutBranch" => {
            let project_path = param_str(params, "projectPath")?;
            let branch = param_str(params, "branch")?;
            let create = params
                .get("create")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            // Execute git checkout without holding the global SQLite mutex
            let res = review::checkout_or_create_branch(project_path, branch, create)?;
            if res.ok {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let _ = db.audit_log(
                    None,
                    "review.checkoutBranch",
                    json!({
                        "projectPath": project_path,
                        "branch": res.branch,
                        "created": res.created,
                    }),
                );
            }
            Ok(serde_json::to_value(res)?)
        }
        "review.commitLog" => {
            let project_path = param_str(params, "projectPath")?;
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(20) as usize;
            Ok(serde_json::to_value(review::commit_log(
                project_path,
                limit,
            )?)?)
        }
        "review.commitDiff" => {
            let project_path = param_str(params, "projectPath")?;
            let hash = param_str(params, "hash")?;
            Ok(serde_json::to_value(review::commit_diff(
                project_path,
                hash,
            )?)?)
        }
        "review.pushBranch" => {
            let project_path = param_str(params, "projectPath")?;
            let remote = params.get("remote").and_then(Value::as_str);
            let branch = params.get("branch").and_then(Value::as_str);
            // Execute network git push without holding the global SQLite mutex
            let res = review::push_branch(project_path, remote, branch)?;
            {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let _ = db.audit_log(
                    None,
                    "review.pushBranch",
                    json!({
                        "projectPath": project_path,
                        "remote": res.remote,
                        "branch": res.branch,
                        "ok": res.ok,
                    }),
                );
            }
            Ok(serde_json::to_value(res)?)
        }

        // --- MCP Servers ---
        "mcp.list" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.mcp_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Skill States ---
        "skills.listStates" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.skill_state_list()?)?)
        }
        "skills.setState" => {
            let skill_key = param_str(params, "skillKey")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| anyhow::Error::new(ParamError("missing bool param 'enabled'".into())))?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.skill_state_set(skill_key, enabled)?)?)
        }

        // --- Custom Subagents ---
        "subagent.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.subagent_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Project Memories ---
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

        // --- Plugin States ---
        "plugin.listStates" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.plugin_state_list()?)?)
        }
        "plugin.upsertState" => {
            let plugin_id = param_str(params, "pluginId")?;
            let path = param_str(params, "path")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.plugin_state_upsert(plugin_id, path, enabled)?,
            )?)
        }
        "plugin.deleteState" => {
            let plugin_id = param_str(params, "pluginId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.plugin_state_delete(plugin_id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Scheduled Automations ---
        "schedule.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.schedule_list()?)?)
        }
        "schedule.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.schedule_delete(id)?;
            Ok(json!({ "ok": true }))
        }
        "schedule.listRuns" => {
            let task_id = param_str(params, "taskId")?;
            let limit = params.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
        "worktree.provisionDir" => {
            let project_path = param_str(params, "projectPath")?;
            let base_branch = params.get("baseBranch").and_then(Value::as_str);
            let branch_name = params.get("branchName").and_then(Value::as_str);
            let created = worktree::create_with_branch(project_path, base_branch, branch_name)?;
            Ok(json!({
                "worktreePath": created.worktree_path,
                "branch": created.branch,
                "baseBranch": created.base_branch,
                "isDirty": created.is_dirty,
            }))
        }
        "worktree.create" => {
            let project_id = param_str(params, "projectId")?;
            let project_path = param_str(params, "projectPath")?;
            let session_title = params.get("sessionTitle").and_then(Value::as_str);
            let base_branch = params.get("baseBranch").and_then(Value::as_str);
            let branch_name = params.get("branchName").and_then(Value::as_str);
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let parent_session_id = params
                .get("parentSessionId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let worker_role = params.get("workerRole").and_then(Value::as_str);
            let worker_task = params.get("workerTask").and_then(Value::as_str);
            let mut parent_backend_id: Option<String> = None;
            if let Some(pid) = parent_session_id {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let parent = db
                    .session_get(pid)?
                    .ok_or_else(|| anyhow::anyhow!("parent session not found: {pid}"))?;
                parent_backend_id = parent.backend_id;
            }
            let created = worktree::create_with_branch(project_path, base_branch, branch_name)?;
            let default_title = format!("Isolated ({})", created.branch);
            let title = session_title
                .filter(|t| !t.trim().is_empty())
                .unwrap_or(&default_title);
            let explicit_backend_id = params
                .get("backendId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let eff_backend_id = explicit_backend_id.or(parent_backend_id.as_deref());
            let is_cross_backend = explicit_backend_id
                .is_some_and(|b| parent_backend_id.as_deref().unwrap_or("antigravity") != b);
            let eff_model_id = if is_cross_backend && model_id.is_none() {
                None
            } else {
                model_id
            };
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let mut session = db.session_create_extended(
                Some(project_id),
                Some(title),
                mode,
                permission_mode,
                eff_model_id,
                thought_level,
                false,
                None,
                Some(&created.worktree_path),
                Some(&created.branch),
                Some(&created.base_branch),
                Some("active"),
                eff_backend_id,
            )?;
            if let Some(pid) = parent_session_id {
                session = db.session_attach_worker_lineage(
                    &session.id,
                    pid,
                    worker_role,
                    worker_task,
                )?;
            }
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
                    let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let _ = db.session_set_worktree_status(sid, Some("cleaned"));
            }
            Ok(serde_json::to_value(res)?)
        }

        // --- Orchestrator Workers (Batch 4) ---
        "orchestrator.listWorkers" => {
            let parent_session_id = param_str(params, "parentSessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let backend_id = params.get("backendId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.orchestrator_spawn_worker(
                parent_session_id,
                role,
                task,
                mode,
                permission_mode,
                model_id,
                thought_level,
                backend_id,
            )?)?)
        }
        "orchestrator.updateWorkerStatus" => {
            let session_id = param_str(params, "sessionId")?;
            let status = param_str(params, "status")?;
            let summary = params.get("summary").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(db.orchestrator_summarize_to_parent(parent_session_id, worker_ids.as_deref())?)
        }

        // --- Auth Profiles (Batch 4) ---
        "profile.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.profile_list()?)?)
        }
        "profile.getActive" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.profile_activate(id)?)?)
        }
        "profile.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.profile_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        // --- Token Usage Stats (Batch 4) ---
        "stats.tokenUsage" => {
            let days = params.get("days").and_then(Value::as_i64).unwrap_or(30);
            let tz_offset_minutes = params
                .get("tzOffsetMinutes")
                .and_then(Value::as_i64)
                .map(|v| v.clamp(-840, 840) as i32);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.stats_token_usage(days, tz_offset_minutes)?,
            )?)
        }
        "stats.quotaSummary" => {
            let backend_id = params
                .get("backendId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.stats_quota_summary(backend_id)?)?)
        }

        // --- Context Checkpoints (Batch 4) ---
        "context.listCheckpoints" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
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
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.notification_list(unread_only, limit)?,
            )?)
        }
        "notification.create" => {
            let kind = param_str(params, "kind")?;
            let title = param_str(params, "title")?;
            let body = params.get("body").and_then(Value::as_str).unwrap_or("");
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.notification_create(kind, title, body, session_id)?,
            )?)
        }
        "notification.markRead" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.notification_mark_read(id)?)?)
        }
        "notification.markAllRead" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let count = db.notification_mark_all_read()?;
            Ok(json!({ "ok": true, "updatedCount": count }))
        }
        "notification.clear" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let count = db.notification_clear()?;
            Ok(json!({ "ok": true, "removedCount": count }))
        }

        // --- Batch 6: Custom Modes, Mode Runs, Todos, Background Tasks, Artifacts ---
        "modes.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.modes_list()?)?)
        }
        "modes.create" => {
            let slug = param_str(params, "slug")?;
            let name = param_str(params, "name")?;
            let description = params.get("description").and_then(Value::as_str).unwrap_or("");
            let system_prompt = params.get("systemPrompt").and_then(Value::as_str).unwrap_or("");
            let default_max_turns = params
                .get("defaultMaxTurns")
                .and_then(Value::as_i64)
                .unwrap_or(12);
            let default_max_tokens = params
                .get("defaultMaxTokens")
                .and_then(Value::as_i64)
                .unwrap_or(250_000);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.modes_create(
                slug,
                name,
                description,
                system_prompt,
                default_max_turns,
                default_max_tokens,
                permission_mode,
            )?)?)
        }
        "modes.update" => {
            let id = param_str(params, "id")?;
            let slug = params.get("slug").and_then(Value::as_str);
            let name = params.get("name").and_then(Value::as_str);
            let description = params.get("description").and_then(Value::as_str);
            let system_prompt = params.get("systemPrompt").and_then(Value::as_str);
            let default_max_turns = params.get("defaultMaxTurns").and_then(Value::as_i64);
            let default_max_tokens = params.get("defaultMaxTokens").and_then(Value::as_i64);
            let permission_mode = params.get("permissionMode").map(|v| v.as_str());
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.modes_update(
                id,
                slug,
                name,
                description,
                system_prompt,
                default_max_turns,
                default_max_tokens,
                permission_mode,
            )?)?)
        }
        "modes.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.modes_delete(id)?;
            Ok(json!({ "ok": true }))
        }
        "modeRun.get" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_get(session_id)?)?)
        }
        "modeRun.start" => {
            let session_id = param_str(params, "sessionId")?;
            let mode_id = param_str(params, "modeId")?;
            let input = params.get("input").and_then(Value::as_str).unwrap_or("");
            let max_turns = params.get("maxTurns").and_then(Value::as_i64);
            let max_tokens = params.get("maxTokens").and_then(Value::as_i64);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_start(
                session_id, mode_id, input, max_turns, max_tokens,
            )?)?)
        }
        "modeRun.pause" => {
            let id = param_str(params, "id")?;
            let wait_reason = params.get("waitReason").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_pause(id, wait_reason)?)?)
        }
        "modeRun.resume" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_resume(id)?)?)
        }
        "modeRun.stop" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_stop(id)?)?)
        }
        "modeRun.updateBudget" => {
            let id = param_str(params, "id")?;
            let max_turns = params.get("maxTurns").and_then(Value::as_i64);
            let max_tokens = params.get("maxTokens").and_then(Value::as_i64);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.mode_run_update_budget(id, max_turns, max_tokens)?,
            )?)
        }
        "modeRun.recordRound" => {
            let id = param_str(params, "id")?;
            let delta_tokens = params
                .get("deltaTokens")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let stage_id = params.get("stageId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.mode_run_record_round(id, delta_tokens, stage_id)?,
            )?)
        }
        "modeRun.finish" => {
            let id = param_str(params, "id")?;
            let report = params
                .get("completionReport")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_finish(id, &report)?)?)
        }
        "todo.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.todo_list(session_id)?)?)
        }
        "todo.replace" => {
            let session_id = param_str(params, "sessionId")?;
            let todos: Vec<db::TodoInput> = params
                .get("todos")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.todo_replace(session_id, &todos)?)?)
        }
        "todo.toggle" => {
            let session_id = param_str(params, "sessionId")?;
            let todo_id = param_str(params, "todoId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.todo_toggle(session_id, todo_id)?)?)
        }
        "todo.clear" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.todo_clear(session_id)?;
            Ok(json!({ "ok": true }))
        }
        "bg.start" => {
            let session_id = param_str(params, "sessionId")?;
            let cwd = param_str(params, "cwd")?;
            let command = param_str(params, "command")?;
            Ok(serde_json::to_value(
                ctx.bg_tasks.start(session_id, cwd, command)?,
            )?)
        }
        "bg.list" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            Ok(serde_json::to_value(ctx.bg_tasks.list(session_id))?)
        }
        "bg.getOutput" => {
            let id = param_str(params, "id")?;
            Ok(serde_json::to_value(ctx.bg_tasks.get_output(id)?)?)
        }
        "bg.stop" => {
            let id = param_str(params, "id")?;
            Ok(serde_json::to_value(ctx.bg_tasks.stop(id)?)?)
        }
        "bg.remove" => {
            let id = param_str(params, "id")?;
            ctx.bg_tasks.remove(id)?;
            Ok(json!({ "ok": true }))
        }
        "artifacts.list" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(100) as usize;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.artifact_list(session_id, limit)?)?)
        }
        "artifacts.upsert" => {
            let session_id = param_str(params, "sessionId")?;
            let path = param_str(params, "path")?;
            let op = params.get("op").and_then(Value::as_str).unwrap_or("modified");
            let turn_id = params.get("turnId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.artifact_upsert(session_id, path, op, turn_id)?,
            )?)
        }
        "plugin.listReviews" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.plugin_review_list()?)?)
        }
        "plugin.upsertReview" => {
            let plugin_id = param_str(params, "pluginId")?;
            let rating = params.get("rating").and_then(Value::as_i64).unwrap_or(0);
            let notes = params.get("notes").and_then(Value::as_str).unwrap_or("");
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.plugin_review_upsert(plugin_id, rating, notes)?,
            )?)
        }

        // --- Batch 8: Network Proxy, Crypto Vault, Audit Log, WAL Checkpoint ---
        "network.validateProxy" => {
            let mode = params
                .get("mode")
                .and_then(Value::as_str)
                .unwrap_or("system");
            let url = params.get("url").and_then(Value::as_str).unwrap_or("");
            let bypass = params.get("bypass").and_then(Value::as_str).unwrap_or("");
            Ok(serde_json::to_value(network_proxy::validate_proxy_config(
                mode, url, bypass,
            ))?)
        }
        "vault.encrypt" => {
            let payload = params
                .get("payload")
                .ok_or_else(|| anyhow::Error::new(ParamError("missing 'payload'".into())))?;
            let passphrase = param_str(params, "passphrase")?;
            let app_version = params
                .get("appVersion")
                .and_then(Value::as_str)
                .unwrap_or(env!("CARGO_PKG_VERSION"));
            let envelope = config_sync::encrypt_vault(payload, passphrase, app_version)?;
            Ok(serde_json::to_value(envelope)?)
        }
        "vault.decrypt" => {
            let env_val = params
                .get("envelope")
                .ok_or_else(|| anyhow::Error::new(ParamError("missing 'envelope'".into())))?;
            let envelope: config_sync::VaultEnvelope = serde_json::from_value(env_val.clone())
                .map_err(|e| anyhow::Error::new(ParamError(format!("invalid vault envelope: {e}"))))?;
            let passphrase = param_str(params, "passphrase")?;
            let payload = config_sync::decrypt_vault(&envelope, passphrase)?;
            Ok(json!({ "payload": payload }))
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
        "db.checkpoint" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.checkpoint_wal()?;
            Ok(json!({ "ok": true }))
        }

        // --- Batch 9: Remote SSH Hosts & Computer Use Policy Engine ---
        "remoteHost.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_list()?)?)
        }
        "remoteHost.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_get(id)?)?)
        }
        "remoteHost.create" => {
            let name = param_str(params, "name")?;
            let host = param_str(params, "host")?;
            let port = params.get("port").and_then(Value::as_i64).unwrap_or(22);
            let username = param_str(params, "username")?;
            let auth_kind = params
                .get("authKind")
                .and_then(Value::as_str)
                .unwrap_or("key");
            let identity_file = params.get("identityFile").and_then(Value::as_str);
            let remote_base_path = params.get("remoteBasePath").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_create(
                name,
                host,
                port,
                username,
                auth_kind,
                identity_file,
                remote_base_path,
            )?)?)
        }
        "remoteHost.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let host = params.get("host").and_then(Value::as_str);
            let port = params.get("port").and_then(Value::as_i64);
            let username = params.get("username").and_then(Value::as_str);
            let auth_kind = params.get("authKind").and_then(Value::as_str);
            let identity_file = params
                .get("identityFile")
                .map(|v| v.as_str());
            let remote_base_path = params.get("remoteBasePath").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_update(
                id,
                name,
                host,
                port,
                username,
                auth_kind,
                identity_file,
                remote_base_path,
            )?)?)
        }
        "remoteHost.updateProbe" => {
            let id = param_str(params, "id")?;
            let ok = params.get("ok").and_then(Value::as_bool).unwrap_or(false);
            let os_info = params.get("osInfo").and_then(Value::as_str);
            let agy_version = params.get("agyVersion").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_update_probe(
                id,
                ok,
                os_info,
                agy_version,
            )?)?)
        }
        "remoteHost.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.remote_host_delete(id)?;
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
        "computer.getPolicyState" => {
            Ok(serde_json::to_value(ctx.computer.get_policy_state())?)
        }
        "computer.updateSettings" => {
            let enabled = params.get("enabled").and_then(Value::as_bool);
            if enabled == Some(false) {
                ctx.uia_refs.clear_all();
            }
            let default_max_steps = params
                .get("defaultMaxSteps")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let default_ttl_seconds = params.get("defaultTtlSeconds").and_then(Value::as_u64);
            let custom_blocked_processes = params
                .get("customBlockedProcesses")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(ToOwned::to_owned))
                        .collect()
                });
            Ok(serde_json::to_value(ctx.computer.update_settings(
                enabled,
                default_max_steps,
                default_ttl_seconds,
                custom_blocked_processes,
            ))?)
        }
        "computer.requestGrant" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let max_steps = params
                .get("maxSteps")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let ttl_seconds = params.get("ttlSeconds").and_then(Value::as_u64);
            Ok(serde_json::to_value(ctx.computer.request_grant(
                session_id,
                max_steps,
                ttl_seconds,
            )?)?)
        }
        "computer.checkAction" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let target_process = params
                .get("targetProcess")
                .and_then(Value::as_str)
                .unwrap_or("");
            let target_window_title = params
                .get("targetWindowTitle")
                .and_then(Value::as_str)
                .unwrap_or("");
            let target_pid = params
                .get("targetPid")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let self_pid = params
                .get("selfPid")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let action_kind = params
                .get("actionKind")
                .and_then(Value::as_str)
                .unwrap_or("action");
            Ok(serde_json::to_value(ctx.computer.check_action(
                target_process,
                target_window_title,
                target_pid,
                self_pid,
                action_kind,
                session_id,
            ))?)
        }
        "computer.emergencyStop" => {
            let revoked = ctx.computer.emergency_stop();
            ctx.uia_refs.clear_all();
            computer_wgc::release_all_wgc_sessions();
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let _ = db.audit_record(
                "computer_use",
                "computer.emergency_stop",
                "user",
                None,
                "Emergency Stop triggered: revoked all active Computer Use leases",
                &json!({ "hadActiveGrant": revoked }),
                "warn",
            );
            Ok(serde_json::to_value(ctx.computer.get_policy_state())?)
        }
        "computer.nativeInfo" => {
            Ok(serde_json::to_value(computer_native::get_display_metrics())?)
        }
        "computer.nativeExecute" => {
            Ok(handle_computer_native_execute(ctx, params)?)
        }

        // --- Issue Triggers & Runs ---
        "issueTrigger.list" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.issue_trigger_list(project_id)?)?)
        }
        "issueTrigger.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.issue_trigger_get(id)?)?)
        }
        "issueTrigger.create" => {
            let project_id = param_str(params, "projectId")?.to_string();
            let name = param_str(params, "name")?.to_string();
            let provider = param_str(params, "provider")?.to_string();
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let label_filter = params
                .get("labelFilter")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                });
            let assignee_filter = params
                .get("assigneeFilter")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let state_filter = params
                .get("stateFilter")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let poll_interval_seconds = params.get("pollIntervalSeconds").and_then(Value::as_i64);
            let max_concurrent_runs = params.get("maxConcurrentRuns").and_then(Value::as_i64);
            let backend_id = params
                .get("backendId")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let model_id = params
                .get("modelId")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let auto_run_checks = params.get("autoRunChecks").and_then(Value::as_bool);
            let auto_create_draft_pr = params.get("autoCreateDraftPr").and_then(Value::as_bool);
            let prompt_template = params
                .get("promptTemplate")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let created = db.issue_trigger_create(db::CreateIssueTriggerInput {
                project_id,
                name,
                provider,
                enabled,
                label_filter,
                assignee_filter,
                state_filter,
                poll_interval_seconds,
                max_concurrent_runs,
                backend_id,
                model_id,
                auto_run_checks,
                auto_create_draft_pr,
                prompt_template,
            })?;
            Ok(serde_json::to_value(created)?)
        }
        "issueTrigger.update" => {
            let id = param_str(params, "id")?;
            let patch = db::UpdateIssueTriggerInput {
                name: params.get("name").and_then(Value::as_str).map(ToOwned::to_owned),
                provider: params
                    .get("provider")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                enabled: params.get("enabled").and_then(Value::as_bool),
                label_filter: params
                    .get("labelFilter")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_str)
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect::<Vec<_>>()
                    }),
                assignee_filter: params
                    .get("assigneeFilter")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                state_filter: params
                    .get("stateFilter")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                poll_interval_seconds: params.get("pollIntervalSeconds").and_then(Value::as_i64),
                max_concurrent_runs: params.get("maxConcurrentRuns").and_then(Value::as_i64),
                backend_id: params
                    .get("backendId")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                model_id: params
                    .get("modelId")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                auto_run_checks: params.get("autoRunChecks").and_then(Value::as_bool),
                auto_create_draft_pr: params.get("autoCreateDraftPr").and_then(Value::as_bool),
                prompt_template: params
                    .get("promptTemplate")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                last_polled_at: params.get("lastPolledAt").map(Value::as_i64),
            };
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.issue_trigger_update(id, patch)?)?)
        }
        "issueTrigger.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let deleted = db.issue_trigger_delete(id)?;
            Ok(json!({ "ok": deleted }))
        }
        "issueTrigger.markPolled" => {
            let id = param_str(params, "id")?;
            let polled_at = params
                .get("polledAt")
                .and_then(Value::as_i64)
                .unwrap_or_else(db::now_ms);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.issue_trigger_mark_polled(id, polled_at)?;
            Ok(json!({ "ok": true, "polledAt": polled_at }))
        }
        "issueTrigger.listRuns" => {
            let trigger_id = params.get("triggerId").and_then(Value::as_str);
            let project_id = params.get("projectId").and_then(Value::as_str);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .map(|v| v as usize)
                .unwrap_or(50);
            let db = ctx.read_db();
            Ok(serde_json::to_value(
                db.issue_trigger_list_runs(trigger_id, project_id, limit)?,
            )?)
        }
        "issueTrigger.findRunBySession" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(
                db.issue_trigger_find_run_by_session(session_id)?,
            )?)
        }
        "issueTrigger.getRun" => {
            let id = param_str(params, "id")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.issue_trigger_get_run(id)?)?)
        }
        "issueTrigger.countRunning" => {
            let trigger_id = param_str(params, "triggerId")?;
            let db = ctx.read_db();
            let count = db.issue_trigger_count_running(trigger_id)?;
            Ok(json!({ "count": count }))
        }
        "issueTrigger.hasIssue" => {
            let trigger_id = param_str(params, "triggerId")?;
            let provider = param_str(params, "provider")?;
            let issue_key = param_str(params, "issueKey")?;
            let db = ctx.read_db();
            let run = db.issue_trigger_find_run_by_issue(trigger_id, provider, issue_key)?;
            Ok(json!({ "exists": run.is_some(), "run": run }))
        }
        "issueTrigger.interruptStaleRunning" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let interrupted_count = db.issue_trigger_interrupt_stale_running()?;
            Ok(json!({ "interruptedCount": interrupted_count }))
        }
        "issueTrigger.retryRun" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.issue_trigger_retry_run(id)?)?)
        }
        "issueTrigger.createRun" => {
            let trigger_id = param_str(params, "triggerId")?.to_string();
            let project_id = param_str(params, "projectId")?.to_string();
            let provider = param_str(params, "provider")?.to_string();
            let issue_key = param_str(params, "issueKey")?.to_string();
            let issue_title = params
                .get("issueTitle")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let issue_url = params
                .get("issueUrl")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let created = db.issue_trigger_create_run(db::CreateIssueTriggerRunInput {
                trigger_id,
                project_id,
                provider,
                issue_key,
                issue_title,
                issue_url,
                session_id: params
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                worktree_path: params
                    .get("worktreePath")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                branch_name: params
                    .get("branchName")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                status: params
                    .get("status")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                pr_url: params
                    .get("prUrl")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                pr_number: params.get("prNumber").and_then(Value::as_i64),
                checks_status: params
                    .get("checksStatus")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                last_error: params
                    .get("lastError")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            })?;
            Ok(serde_json::to_value(created)?)
        }
        "issueTrigger.updateRun" => {
            let id = param_str(params, "id")?;
            let patch = db::UpdateIssueTriggerRunInput {
                issue_title: params
                    .get("issueTitle")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                issue_url: params
                    .get("issueUrl")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                session_id: params
                    .get("sessionId")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                worktree_path: params
                    .get("worktreePath")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                branch_name: params
                    .get("branchName")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                status: params
                    .get("status")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                pr_url: params
                    .get("prUrl")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                pr_number: params.get("prNumber").map(Value::as_i64),
                checks_status: params
                    .get("checksStatus")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                last_error: params
                    .get("lastError")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
            };
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.issue_trigger_update_run(id, patch)?,
            )?)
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

fn handle_computer_native_execute(ctx: &HostContext, params: &Value) -> Result<Value> {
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

/// Returns true for slow external-process (git) or deep filesystem-walk RPCs that should run on
/// Tokio's blocking thread pool so they never head-of-line block fast SQLite queries on stdin.
fn is_blocking_rpc_method(method: &str) -> bool {
    matches!(
        method,
        "review.capturePreTurn"
            | "review.capturePostTurn"
            | "review.status"
            | "review.workingTreeDiff"
            | "review.rollbackTurn"
            | "review.applyTreeSnapshotToDir"
            | "review.listBranches"
            | "review.checkoutBranch"
            | "review.commitLog"
            | "review.commitDiff"
            | "review.pushBranch"
            | "worktree.provisionDir"
            | "worktree.create"
            | "worktree.status"
            | "worktree.merge"
            | "worktree.cleanup"
            | "worktree.remove"
            | "files.tree"
            | "files.search"
            | "computer.nativeInfo"
            | "computer.nativeExecute"
    )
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
    let cleared_session_grants = db
        .permission_clear_all_session_grants_on_startup()
        .unwrap_or(0);
    if cleared_session_grants > 0 {
        tracing::info!(
            cleared_session_grants,
            "cleared stale session-scoped permission grants on startup"
        );
    }

    let db_read = Database::open_readonly(&db_path).ok().map(Mutex::new);
    let ctx = Arc::new(HostContext {
        db_path,
        db: Mutex::new(db),
        db_read,
        bg_tasks: Arc::new(background_tasks::BackgroundTaskManager::new()),
        computer: Arc::new(computer::ComputerUseEngine::new()),
        uia_refs: Arc::new(computer_uia::UiaRefStore::new()),
        shutdown: AtomicBool::new(false),
    });

    let (mut in_rx, out_tx, writer_handle) = spawn_stdio_threads()?;

    while let Some(line) = in_rx.recv().await {
        match serde_json::from_str::<RpcRequest>(&line) {
            Ok(req) if is_blocking_rpc_method(&req.method) => {
                let ctx_clone = Arc::clone(&ctx);
                let out_tx_clone = out_tx.clone();
                tokio::task::spawn_blocking(move || {
                    let response = dispatch_with_method_code(&ctx_clone, req);
                    if let Ok(encoded) = serde_json::to_string(&response) {
                        let _ = out_tx_clone.send(encoded);
                    }
                });
            }
            Ok(req) => {
                let response = dispatch_with_method_code(&ctx, req);
                if let Ok(encoded) = serde_json::to_string(&response) {
                    if out_tx.send(encoded).is_err() {
                        break;
                    }
                }
            }
            Err(err) => {
                let response =
                    RpcResponse::err(Value::Null, ERR_PARSE, format!("Parse error: {err}"), None);
                if let Ok(encoded) = serde_json::to_string(&response) {
                    if out_tx.send(encoded).is_err() {
                        break;
                    }
                }
            }
        }

        if ctx.shutdown.load(Ordering::SeqCst) {
            break;
        }
    }

    ctx.bg_tasks.stop_all();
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
            db_read: None,
            bg_tasks: Arc::new(background_tasks::BackgroundTaskManager::new()),
            computer: Arc::new(computer::ComputerUseEngine::new()),
            uia_refs: Arc::new(computer_uia::UiaRefStore::new()),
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

    #[test]
    fn blocking_rpc_classifier_isolates_slow_git_and_fs_methods() {
        assert!(is_blocking_rpc_method("review.capturePreTurn"));
        assert!(is_blocking_rpc_method("review.capturePostTurn"));
        assert!(is_blocking_rpc_method("review.status"));
        assert!(is_blocking_rpc_method("worktree.create"));
        assert!(is_blocking_rpc_method("files.tree"));
        assert!(!is_blocking_rpc_method("session.get"));
        assert!(!is_blocking_rpc_method("memory.list"));
        assert!(!is_blocking_rpc_method("turn.start"));
    }

    #[test]
    fn computer_rpc_rejects_u32_overflow_without_silent_wraparound() {
        let ctx = test_ctx();
        let overflow_steps = (1u64 << 32) + 5;
        let updated = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(1)),
                method: "computer.updateSettings".to_string(),
                params: json!({
                    "enabled": true,
                    "defaultMaxSteps": overflow_steps
                }),
            },
        );
        assert!(updated.error.is_none());
        // Overflowing u32 must yield None (keeping default 20) instead of wrapping to 5
        assert_eq!(updated.result.unwrap()["defaultMaxSteps"], 20);

        let grant = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(2)),
                method: "computer.requestGrant".to_string(),
                params: json!({
                    "sessionId": "s1",
                    "maxSteps": overflow_steps
                }),
            },
        );
        assert!(grant.error.is_none());
        assert_eq!(grant.result.unwrap()["maxSteps"], 20);

        // targetPid = (1 << 32) + 999 must NOT wrap to 999 and falsely match selfPid = 999
        let overflow_pid = (1u64 << 32) + 999;
        let check = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(3)),
                method: "computer.checkAction".to_string(),
                params: json!({
                    "sessionId": "s1",
                    "targetProcess": "notepad.exe",
                    "targetWindowTitle": "Notes",
                    "targetPid": overflow_pid,
                    "selfPid": 999,
                    "actionKind": "click"
                }),
            },
        );
        assert!(check.error.is_none());
        let res = check.result.unwrap();
        assert_eq!(res["allowed"], true);
        assert_eq!(res["code"], "ALLOWED");
    }

    #[test]
    fn rpc_recovers_from_poisoned_db_mutex() {
        let ctx = Arc::new(test_ctx());
        let ctx_for_panic = Arc::clone(&ctx);
        let _ = std::thread::spawn(move || {
            let _guard = ctx_for_panic.db.lock().unwrap();
            panic!("intentional poison");
        })
        .join();
        assert!(ctx.db.is_poisoned());

        let resp = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(1)),
                method: "config.getAll".to_string(),
                params: json!({}),
            },
        );
        assert!(resp.error.is_none());
    }

    #[test]
    fn computer_rpc_preflight_rejections_preserve_remaining_steps() {
        let ctx = test_ctx();
        let enable = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(1)),
                method: "computer.updateSettings".to_string(),
                params: json!({
                    "enabled": true,
                    "defaultMaxSteps": 7,
                    "defaultTtlSeconds": 120
                }),
            },
        );
        assert!(enable.error.is_none());

        let grant = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(2)),
                method: "computer.requestGrant".to_string(),
                params: json!({ "sessionId": "s-preflight", "maxSteps": 7, "ttlSeconds": 120 }),
            },
        );
        assert!(grant.error.is_none());

        // Blocked dangerous shortcut preserves accurate remainingSteps (never spoofed as 0)
        let cad = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(3)),
                method: "computer.nativeExecute".to_string(),
                params: json!({
                    "actionKind": "press_key",
                    "sessionId": "s-preflight",
                    "selfPid": 999,
                    "key": "Ctrl+Alt+Delete"
                }),
            },
        );
        assert!(cad.error.is_none());
        let cad_res = cad.result.unwrap();
        assert_eq!(cad_res["ok"], false);
        assert_eq!(cad_res["check"]["code"], "INVALID_OR_BLOCKED_KEY");
        assert_eq!(cad_res["check"]["remainingSteps"], 7);

        // Missing focus_hint window preserves accurate remainingSteps
        let missing = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(4)),
                method: "computer.nativeExecute".to_string(),
                params: json!({
                    "actionKind": "focus_hint",
                    "sessionId": "s-preflight",
                    "selfPid": 999,
                    "windowTitle": "DefinitelyNoSuchWindow_HostCore_Test_9999"
                }),
            },
        );
        assert!(missing.error.is_none());
        let missing_res = missing.result.unwrap();
        assert_eq!(missing_res["ok"], false);
        assert_eq!(missing_res["check"]["code"], "WINDOW_NOT_FOUND");
        assert_eq!(missing_res["check"]["remainingSteps"], 7);

        // ui_tree_som internal action also enforces lease + window checks without burning steps
        let som_missing = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(5)),
                method: "computer.nativeExecute".to_string(),
                params: json!({
                    "actionKind": "ui_tree_som",
                    "sessionId": "s-preflight",
                    "selfPid": 999,
                    "windowTitle": "DefinitelyNoSuchWindow_SoM_Test_9999"
                }),
            },
        );
        assert!(som_missing.error.is_none());
        let som_res = som_missing.result.unwrap();
        assert_eq!(som_res["ok"], false);
        assert_eq!(som_res["check"]["code"], "WINDOW_NOT_FOUND");
        assert_eq!(som_res["check"]["remainingSteps"], 7);

        // check_sensitive_windows fast check preserves lease budget (0 steps burned)
        let sens = dispatch_with_method_code(
            &ctx,
            RpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(6)),
                method: "computer.nativeExecute".to_string(),
                params: json!({
                    "actionKind": "check_sensitive_windows",
                    "sessionId": "s-preflight",
                    "selfPid": 999
                }),
            },
        );
        assert!(sens.error.is_none());
        let sens_res = sens.result.unwrap();
        assert_eq!(sens_res["ok"], true);
        assert_eq!(sens_res["check"]["remainingSteps"], 7);
    }
}
