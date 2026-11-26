# Backend & Runtime Code-Spec (`crates/host-core` + `packages/antigravity-acp`)

## 1. Scope & Process Ownership
- **Rust Host Core (`crates/host-core`, binary `agy-desktop-host-core`)** is the **exclusive SQLite writer** (`rusqlite` bundled, WAL, `PRAGMA user_version = 1`), owning projects, sessions, turns, transcript blocks, `review_snapshots`, `permission_grants`, `plan_approvals`, and `audit_events`.
- **Antigravity ACP Driver (`packages/antigravity-acp`)** wraps `@agentclientprotocol/sdk@^2.12` (`acp.client()` + `ClientConnection` + `ndJsonStream`) and manages per-session `agy acp` subprocesses.

## 2. Critical Contracts & Invariants

### A. Rust Stdio Control Thread Isolation (PI-Desktop ADR 0051)
- Never call `tokio::io::stdin()` or `tokio::io::stdout()` inside `crates/host-core`.
- Always read/write NDJSON on dedicated named OS threads (`std::thread::Builder`: `host-stdio-reader`, `host-stdio-writer`) bridged via `tokio::sync::mpsc`.

### B. Temp-Index Git Review & Guarded Rollback (ADR 0043)
- Never use `git stash create` (misses untracked files) or raw working-tree diff alone (erased on commit).
- `review.capturePreTurn` / `review.capturePostTurn` use an isolated temporary `GIT_INDEX_FILE` (`TempIndexGuard` RAII) + `git read-tree HEAD` (skipped on unborn branches) + `git add -A` + `git write-tree`, persisting per-file SHA-256 (`pre_hash`/`post_hash`) and diff hunks to SQLite `review_snapshots`.
- `review.rollbackSnapshot` verifies current disk SHA-256 == `post_hash` before modifying disk; mismatches return `{ ok: false, conflict: true }`.

### C. Antigravity ACP Connection Rules
- Launch command: `agy acp --gemini-dir <profileDir> --app-data-dir antigravity-acp`.
- Env scrubbing: remove ambient `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GEMINI_HOME`, `BROWSER`, `ELECTRON_RUN_AS_NODE`, `CHROME_CRASHPAD_PIPE_NAME`; set `AGY_CLI_DISABLE_AUTO_UPDATE=1`, `AGY_ACP_FORCE_FILE_STORAGE=1`, `SSH_CONNECTION=127.0.0.1 0 127.0.0.1 0` (for `oauth-personal`), and a short per-process `TEMP`/`TMP` dir.
- Always pipe `child.stdout` through `createAntigravityStdoutFilter` before `acp.ndJsonStream` to strip non-JSON `Open the following link to authenticate the ACP server: ...` lines (16 MiB line cap).
- Declare honest `clientInfo: { name: "agy-desktop" }` and `clientCapabilities: { fs: { readTextFile: true, writeTextFile: false }, terminal: false }` (setting `writeTextFile: true` breaks incremental diff edits).
- Split `session/request_permission`: `toolCallId.startsWith("interaction_")` → `ask_question` (`AskToolCard`); all others → Rust `permission.evaluate` → inline queued `PermissionCard`.
- Normalize `title === "Run update_steps"` → `todo_steps_updated`.

## 3. Quality Check Commands
```bash
cargo test --manifest-path Cargo.toml
cargo clippy --manifest-path Cargo.toml --all-targets -- -D warnings
pnpm --filter @agy-desktop/antigravity-acp typecheck
pnpm --filter @agy-desktop/antigravity-acp test
```
