mod db;
mod permissions;
mod review;
mod rpc;
mod workspace;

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
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.project_update(id, name, pinned, archived, sort_order)?,
            )?)
        }
        "project.archive" => {
            let id = param_str(params, "id")?;
            let archived = params
                .get("archived")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(
                db.project_update(id, None, None, Some(archived), None)?,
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
            let db = ctx.db.lock().unwrap();
            Ok(serde_json::to_value(db.session_create(
                project_id,
                title,
                mode,
                permission_mode,
                model_id,
                thought_level,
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
    // Interrupt any pending plan approvals / running turns left over from a previous crash.
    let interrupted = db.plan_interrupt_stale_on_startup().unwrap_or(0);
    if interrupted > 0 {
        tracing::info!(interrupted, "interrupted stale pending plan approvals on startup");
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
