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
mod fleet_os;
mod handlers;
mod network_proxy;
mod permissions;
mod pty;
mod repomap;
mod review;
mod rpc;
mod workspace;
mod worktree;

use anyhow::Result;
use background_tasks::BackgroundTaskManager;
use db::Database;
use handlers::dispatch_with_method_code;
use rpc::{spawn_stdio_threads, RpcRequest, RpcResponse, ERR_PARSE};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub const PROTOCOL_VERSION: u32 = 1;

pub(crate) struct HostContext {
    pub(crate) db_path: PathBuf,
    pub(crate) db: Mutex<Database>,
    /// Dedicated WAL read-only connection so fast read RPCs never contend with writes.
    pub(crate) db_read: Option<Mutex<Database>>,
    pub(crate) bg_tasks: Arc<BackgroundTaskManager>,
    pub(crate) pty: Arc<pty::PtyManager>,
    pub(crate) computer: Arc<computer::ComputerUseEngine>,
    pub(crate) uia_refs: Arc<computer_uia::UiaRefStore>,
    pub(crate) shutdown: AtomicBool,
}

impl HostContext {
    pub(crate) fn read_db(&self) -> std::sync::MutexGuard<'_, Database> {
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
            | "host.systemResources"
            | "host.listExternalCliProcesses"
            | "host.suspendProcessTree"
            | "host.resumeProcessTree"
            | "host.terminateExternalProcess"
            | "pty.create"
            | "pty.kill"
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
        pty: Arc::new(pty::PtyManager::new()),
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
    ctx.pty.kill_all();
    drop(out_tx);
    let _ = writer_handle.join();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rpc::ERR_METHOD_NOT_FOUND;
    use serde_json::json;

    fn test_ctx() -> HostContext {
        HostContext {
            db_path: PathBuf::from(":memory:"),
            db: Mutex::new(Database::open_in_memory().expect("db")),
            db_read: None,
            bg_tasks: Arc::new(background_tasks::BackgroundTaskManager::new()),
            pty: Arc::new(pty::PtyManager::new()),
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
