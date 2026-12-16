use super::transcripts::extract_block_search_text;
use super::{now_ms, Database};
use anyhow::Result;
use rusqlite::params;
use serde_json::{json, Value};

pub(super) const CURRENT_SCHEMA_VERSION: i32 = 18;

fn table_exists(tx: &rusqlite::Transaction<'_>, table: &str) -> Result<bool> {
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
        params![table],
        |row| row.get(0),
    )?;
    Ok(exists)
}

pub(super) fn table_has_column(tx: &rusqlite::Transaction<'_>, table: &str, col: &str) -> Result<bool> {
    let pragma = format!("PRAGMA table_info({table})");
    let mut stmt = tx.prepare(&pragma)?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let name: String = row.get(1)?;
        if name == col {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(super) fn add_column_if_missing(
    tx: &rusqlite::Transaction<'_>,
    table: &str,
    col: &str,
    alter_sql: &str,
) -> Result<()> {
    if table_exists(tx, table)? && !table_has_column(tx, table, col)? {
        tx.execute(alter_sql, [])?;
    }
    Ok(())
}

impl Database {
    pub(super) fn migrate(&mut self) -> Result<()> {
        let version: i32 = self
            .conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version >= CURRENT_SCHEMA_VERSION {
            // Idempotently backfill indexes added to v14 for databases already upgraded to v14.
            self.conn.execute_batch(
                "CREATE INDEX IF NOT EXISTS idx_issue_trigger_runs_trigger_updated
                    ON issue_trigger_runs(trigger_id, updated_at DESC);",
            )?;
            return Ok(());
        }

        let tx = self.conn.transaction()?;
        if version < 1 {
            tx.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS app_config (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    root_path TEXT NOT NULL UNIQUE,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    archived INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
                    title TEXT NOT NULL,
                    acp_session_id TEXT NULL,
                    mode TEXT NOT NULL DEFAULT 'agent',
                    permission_mode TEXT NOT NULL DEFAULT 'ask',
                    model_id TEXT NULL,
                    thought_level TEXT NULL,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    archived INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id, updated_at DESC);

                CREATE TABLE IF NOT EXISTS turns (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    seq INTEGER NOT NULL,
                    status TEXT NOT NULL DEFAULT 'running',
                    pre_tree_oid TEXT NULL,
                    post_tree_oid TEXT NULL,
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    thinking_tokens INTEGER NOT NULL DEFAULT 0,
                    started_at INTEGER NOT NULL,
                    ended_at INTEGER NULL
                );
                CREATE INDEX IF NOT EXISTS idx_turns_session ON turns(session_id, seq ASC);

                CREATE TABLE IF NOT EXISTS transcript_blocks (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    turn_id TEXT NULL REFERENCES turns(id) ON DELETE CASCADE,
                    role TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    created_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_blocks_session ON transcript_blocks(session_id, seq ASC);

                CREATE TABLE IF NOT EXISTS review_snapshots (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
                    rel_path TEXT NOT NULL,
                    op TEXT NOT NULL,
                    pre_hash TEXT NULL,
                    post_hash TEXT NULL,
                    pre_blob_oid TEXT NULL,
                    diff_hunks_json TEXT NOT NULL,
                    rolled_back INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_review_session ON review_snapshots(session_id, created_at DESC);
                CREATE INDEX IF NOT EXISTS idx_review_turn ON review_snapshots(turn_id);

                CREATE TABLE IF NOT EXISTS permission_grants (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    scope TEXT NOT NULL,
                    tool_key TEXT NOT NULL,
                    decision TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    UNIQUE(session_id, scope, tool_key)
                );

                CREATE TABLE IF NOT EXISTS plan_approvals (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    plan_markdown TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    approved_permission_mode TEXT NULL,
                    created_at INTEGER NOT NULL,
                    resolved_at INTEGER NULL
                );
                CREATE INDEX IF NOT EXISTS idx_plan_session ON plan_approvals(session_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS audit_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NULL,
                    category TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);

                PRAGMA user_version = 1;
                ",
            )?;
        }
        if version < 2 {
            tx.execute_batch(
                "
                ALTER TABLE projects ADD COLUMN instructions_enabled INTEGER NOT NULL DEFAULT 1;

                CREATE TABLE IF NOT EXISTS project_roots (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    path TEXT NOT NULL,
                    is_primary INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    UNIQUE(project_id, path)
                );
                CREATE INDEX IF NOT EXISTS idx_project_roots_project ON project_roots(project_id, is_primary DESC, sort_order ASC);

                INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
                SELECT id || '-primary-root', id, root_path, 1, 0, created_at FROM projects;

                CREATE TABLE IF NOT EXISTS mcp_servers (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    scope TEXT NOT NULL DEFAULT 'global',
                    project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    transport TEXT NOT NULL DEFAULT 'stdio',
                    command TEXT NULL,
                    args_json TEXT NOT NULL DEFAULT '[]',
                    env_json TEXT NOT NULL DEFAULT '{}',
                    url TEXT NULL,
                    headers_json TEXT NOT NULL DEFAULT '{}',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_mcp_scope_project ON mcp_servers(scope, project_id);

                CREATE TABLE IF NOT EXISTS skill_states (
                    skill_key TEXT PRIMARY KEY,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS custom_subagents (
                    id TEXT PRIMARY KEY,
                    slug TEXT NOT NULL UNIQUE,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    model TEXT NULL,
                    permission_mode TEXT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS project_memories (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    content TEXT NOT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_memories_project ON project_memories(project_id, updated_at DESC);

                CREATE TABLE IF NOT EXISTS plugin_states (
                    plugin_id TEXT PRIMARY KEY,
                    path TEXT NOT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    updated_at INTEGER NOT NULL
                );

                PRAGMA user_version = 2;
                ",
            )?;
        }
        if version < 3 {
            tx.execute_batch(
                "
                ALTER TABLE sessions ADD COLUMN is_scheduled INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE sessions ADD COLUMN scheduled_task_id TEXT NULL;
                ALTER TABLE sessions ADD COLUMN worktree_path TEXT NULL;
                ALTER TABLE sessions ADD COLUMN worktree_branch TEXT NULL;
                ALTER TABLE sessions ADD COLUMN worktree_base_branch TEXT NULL;
                ALTER TABLE sessions ADD COLUMN worktree_status TEXT NULL;

                CREATE TABLE IF NOT EXISTS scheduled_tasks (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
                    prompt TEXT NOT NULL,
                    schedule_kind TEXT NOT NULL DEFAULT 'manual',
                    interval_minutes INTEGER NULL,
                    time_of_day TEXT NULL,
                    weekdays_json TEXT NOT NULL DEFAULT '[]',
                    cron_expr TEXT NULL,
                    session_mode TEXT NOT NULL DEFAULT 'agent',
                    permission_mode TEXT NOT NULL DEFAULT 'auto',
                    model_id TEXT NULL,
                    thought_level TEXT NULL,
                    session_strategy TEXT NOT NULL DEFAULT 'new',
                    bound_session_id TEXT NULL REFERENCES sessions(id) ON DELETE SET NULL,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    next_run_at INTEGER NULL,
                    last_run_at INTEGER NULL,
                    last_status TEXT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_enabled ON scheduled_tasks(enabled, next_run_at);

                CREATE TABLE IF NOT EXISTS scheduled_runs (
                    id TEXT PRIMARY KEY,
                    task_id TEXT NOT NULL REFERENCES scheduled_tasks(id) ON DELETE CASCADE,
                    session_id TEXT NULL REFERENCES sessions(id) ON DELETE SET NULL,
                    trigger_kind TEXT NOT NULL DEFAULT 'schedule',
                    status TEXT NOT NULL DEFAULT 'running',
                    error_code TEXT NULL,
                    error_message TEXT NULL,
                    started_at INTEGER NOT NULL,
                    ended_at INTEGER NULL
                );
                CREATE INDEX IF NOT EXISTS idx_scheduled_runs_task ON scheduled_runs(task_id, started_at DESC);

                PRAGMA user_version = 3;
                ",
            )?;
        }
        if version < 4 {
            tx.execute_batch(
                "
                ALTER TABLE sessions ADD COLUMN parent_session_id TEXT NULL REFERENCES sessions(id) ON DELETE CASCADE;
                ALTER TABLE sessions ADD COLUMN worker_role TEXT NULL;
                ALTER TABLE sessions ADD COLUMN worker_status TEXT NULL;
                ALTER TABLE sessions ADD COLUMN worker_task TEXT NULL;
                ALTER TABLE sessions ADD COLUMN worker_summary TEXT NULL;
                CREATE INDEX IF NOT EXISTS idx_sessions_parent ON sessions(parent_session_id, created_at ASC);

                CREATE TABLE IF NOT EXISTS auth_profiles (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL UNIQUE,
                    slug TEXT NOT NULL UNIQUE,
                    auth_method TEXT NOT NULL DEFAULT 'oauth-personal',
                    vertex_project TEXT NULL,
                    vertex_location TEXT NULL,
                    vertex_credentials_path TEXT NULL,
                    is_active INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS context_checkpoints (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    summary TEXT NOT NULL,
                    compacted_block_count INTEGER NOT NULL DEFAULT 0,
                    estimated_tokens_before INTEGER NOT NULL DEFAULT 0,
                    estimated_tokens_after INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_context_checkpoints_session ON context_checkpoints(session_id, created_at DESC);

                PRAGMA user_version = 4;
                ",
            )?;

            // Backfill default auth_profile inheriting existing app_config.authMethod if present
            let existing_auth_method: String = tx
                .query_row(
                    "SELECT value_json FROM app_config WHERE key = 'authMethod'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|raw| serde_json::from_str::<String>(&raw).ok())
                .unwrap_or_else(|| "oauth-personal".to_string());
            let ts = now_ms();
            tx.execute(
                "INSERT OR IGNORE INTO auth_profiles(
                    id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
                 ) VALUES ('default', 'Default', 'default', ?1, NULL, NULL, NULL, 1, ?2, ?2)",
                params![existing_auth_method, ts],
            )?;
        }
        if version < 5 {
            tx.execute_batch(
                "
                ALTER TABLE sessions ADD COLUMN import_source TEXT NULL;
                ALTER TABLE sessions ADD COLUMN import_external_id TEXT NULL;
                CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_import_dedupe
                    ON sessions(import_source, import_external_id)
                    WHERE import_source IS NOT NULL AND import_external_id IS NOT NULL;

                CREATE VIRTUAL TABLE IF NOT EXISTS transcript_fts USING fts5(
                    content_text,
                    block_id UNINDEXED,
                    session_id UNINDEXED,
                    tokenize='unicode61'
                );

                CREATE TABLE IF NOT EXISTS notifications (
                    id TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    title TEXT NOT NULL,
                    body TEXT NOT NULL,
                    session_id TEXT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    read INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_notifications_created
                    ON notifications(read ASC, created_at DESC);

                PRAGMA user_version = 5;
                ",
            )?;

            // Backfill FTS5 index from existing transcript_blocks (gracefully skip minimal test DBs)
            if let Ok(mut stmt) = tx.prepare(
                "SELECT id, session_id, kind, payload_json FROM transcript_blocks ORDER BY created_at ASC",
            ) {
                let collected: Vec<(String, String, String, String)> = stmt
                    .query_map([], |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                        ))
                    })
                    .ok()
                    .map(|iter| iter.filter_map(|r| r.ok()).collect())
                    .unwrap_or_default();
                drop(stmt);
                for (block_id, session_id, kind, payload_json) in collected {
                    let payload: Value =
                        serde_json::from_str(&payload_json).unwrap_or_else(|_| json!({}));
                    let text = extract_block_search_text(&kind, &payload);
                    if !text.is_empty() {
                        let _ = tx.execute(
                            "INSERT INTO transcript_fts(content_text, block_id, session_id) VALUES (?1, ?2, ?3)",
                            params![text, block_id, session_id],
                        );
                    }
                }
            }
        }
        if version < 6 {
            // Gracefully add new columns to sessions & plan_approvals (minimal test DBs may lack plan_approvals)
            add_column_if_missing(
                &tx,
                "sessions",
                "fast_mode",
                "ALTER TABLE sessions ADD COLUMN fast_mode INTEGER NOT NULL DEFAULT 0",
            )?;
            add_column_if_missing(
                &tx,
                "sessions",
                "title_source",
                "ALTER TABLE sessions ADD COLUMN title_source TEXT NOT NULL DEFAULT 'auto'",
            )?;
            add_column_if_missing(
                &tx,
                "sessions",
                "custom_mode_id",
                "ALTER TABLE sessions ADD COLUMN custom_mode_id TEXT NULL",
            )?;

            add_column_if_missing(
                &tx,
                "plan_approvals",
                "kind",
                "ALTER TABLE plan_approvals ADD COLUMN kind TEXT NOT NULL DEFAULT 'plan'",
            )?;
            add_column_if_missing(
                &tx,
                "plan_approvals",
                "version",
                "ALTER TABLE plan_approvals ADD COLUMN version INTEGER NOT NULL DEFAULT 1",
            )?;
            add_column_if_missing(
                &tx,
                "plan_approvals",
                "artifact_rel_path",
                "ALTER TABLE plan_approvals ADD COLUMN artifact_rel_path TEXT NULL",
            )?;
            add_column_if_missing(
                &tx,
                "plan_approvals",
                "artifact_sha256",
                "ALTER TABLE plan_approvals ADD COLUMN artifact_sha256 TEXT NULL",
            )?;
            add_column_if_missing(
                &tx,
                "plan_approvals",
                "execution_state",
                "ALTER TABLE plan_approvals ADD COLUMN execution_state TEXT NULL",
            )?;

            tx.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS custom_modes (
                    id TEXT PRIMARY KEY,
                    slug TEXT NOT NULL UNIQUE,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    default_max_turns INTEGER NOT NULL DEFAULT 12,
                    default_max_tokens INTEGER NOT NULL DEFAULT 250000,
                    permission_mode TEXT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS mode_runs (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    mode_id TEXT NOT NULL,
                    input TEXT NOT NULL DEFAULT '',
                    stage_id TEXT NOT NULL DEFAULT 'execute',
                    state TEXT NOT NULL DEFAULT 'running',
                    wait_reason TEXT NULL,
                    rounds_completed INTEGER NOT NULL DEFAULT 0,
                    max_turns INTEGER NOT NULL DEFAULT 12,
                    tokens_used INTEGER NOT NULL DEFAULT 0,
                    max_tokens INTEGER NOT NULL DEFAULT 250000,
                    elapsed_ms INTEGER NOT NULL DEFAULT 0,
                    active_since_ms INTEGER NULL,
                    completion_report_json TEXT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    finished_at INTEGER NULL
                );
                CREATE INDEX IF NOT EXISTS idx_mode_runs_session ON mode_runs(session_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS session_todos (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    content TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    priority TEXT NOT NULL DEFAULT 'medium',
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_session_todos_session ON session_todos(session_id, sort_order ASC);

                CREATE TABLE IF NOT EXISTS artifacts (
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    path TEXT NOT NULL,
                    op TEXT NOT NULL DEFAULT 'modified',
                    turn_id TEXT NULL REFERENCES turns(id) ON DELETE SET NULL,
                    updated_at INTEGER NOT NULL,
                    PRIMARY KEY(session_id, path)
                );
                CREATE INDEX IF NOT EXISTS idx_artifacts_updated ON artifacts(updated_at DESC);

                PRAGMA user_version = 6;
                ",
            )?;
        }
        if version < 7 {
            tx.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS plugin_reviews (
                    plugin_id TEXT PRIMARY KEY,
                    rating INTEGER NOT NULL DEFAULT 0,
                    notes TEXT NOT NULL DEFAULT '',
                    updated_at INTEGER NOT NULL
                );

                PRAGMA user_version = 7;
                ",
            )?;
        }
        if version < 8 {
            tx.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS audit_log (
                    id TEXT PRIMARY KEY,
                    category TEXT NOT NULL,
                    action TEXT NOT NULL,
                    actor TEXT NOT NULL DEFAULT 'user',
                    session_id TEXT NULL,
                    summary TEXT NOT NULL,
                    detail_json TEXT NOT NULL DEFAULT '{}',
                    severity TEXT NOT NULL DEFAULT 'info',
                    created_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);
                CREATE INDEX IF NOT EXISTS idx_audit_log_category ON audit_log(category, created_at DESC);

                PRAGMA user_version = 8;
                ",
            )?;
        }
        if version < 9 {
            add_column_if_missing(
                &tx,
                "projects",
                "remote_host_id",
                "ALTER TABLE projects ADD COLUMN remote_host_id TEXT NULL",
            )?;
            add_column_if_missing(
                &tx,
                "projects",
                "remote_path",
                "ALTER TABLE projects ADD COLUMN remote_path TEXT NULL",
            )?;
            tx.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS remote_hosts (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    host TEXT NOT NULL,
                    port INTEGER NOT NULL DEFAULT 22,
                    username TEXT NOT NULL,
                    auth_kind TEXT NOT NULL DEFAULT 'key',
                    identity_file TEXT NULL,
                    remote_base_path TEXT NOT NULL DEFAULT '~',
                    last_probe_ok INTEGER NULL,
                    last_probe_os TEXT NULL,
                    last_probe_agy_version TEXT NULL,
                    last_probed_at INTEGER NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_remote_hosts_updated ON remote_hosts(updated_at DESC);

                PRAGMA user_version = 9;
                ",
            )?;
        }
        if version < 10 {
            if table_exists(&tx, "turns")? {
                tx.execute(
                    "CREATE INDEX IF NOT EXISTS idx_turns_started ON turns(started_at)",
                    [],
                )?;
            }
            if table_exists(&tx, "transcript_blocks")? {
                tx.execute(
                    "CREATE INDEX IF NOT EXISTS idx_blocks_turn ON transcript_blocks(turn_id)",
                    [],
                )?;
            }
            tx.execute_batch("PRAGMA user_version = 10;")?;
        }
        if version < 11 {
            tx.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS permission_rules (
                    id TEXT PRIMARY KEY,
                    scope TEXT NOT NULL,
                    project_id TEXT NULL,
                    effect TEXT NOT NULL,
                    tool_kind TEXT NOT NULL,
                    pattern TEXT NOT NULL,
                    description TEXT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    priority INTEGER NOT NULL DEFAULT 100,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_permission_rules_scope
                    ON permission_rules(scope, project_id, enabled, priority ASC);
                PRAGMA user_version = 11;
                ",
            )?;
        }
        if version < 12 {
            add_column_if_missing(
                &tx,
                "turns",
                "cached_read_tokens",
                "ALTER TABLE turns ADD COLUMN cached_read_tokens INTEGER NOT NULL DEFAULT 0",
            )?;
            tx.execute_batch("PRAGMA user_version = 12;")?;
        }
        if version < 13 {
            add_column_if_missing(
                &tx,
                "sessions",
                "forked_from_session_id",
                "ALTER TABLE sessions ADD COLUMN forked_from_session_id TEXT NULL",
            )?;
            add_column_if_missing(
                &tx,
                "sessions",
                "forked_from_turn_id",
                "ALTER TABLE sessions ADD COLUMN forked_from_turn_id TEXT NULL",
            )?;
            add_column_if_missing(
                &tx,
                "sessions",
                "issue_ref_json",
                "ALTER TABLE sessions ADD COLUMN issue_ref_json TEXT NULL",
            )?;
            tx.execute_batch("PRAGMA user_version = 13;")?;
        }
        if version < 14 {
            add_column_if_missing(
                &tx,
                "sessions",
                "backend_id",
                "ALTER TABLE sessions ADD COLUMN backend_id TEXT NULL",
            )?;
            tx.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS issue_triggers (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    label_filter_json TEXT NOT NULL DEFAULT '[]',
                    assignee_filter TEXT NULL,
                    state_filter TEXT NOT NULL DEFAULT 'open',
                    poll_interval_seconds INTEGER NOT NULL DEFAULT 300,
                    max_concurrent_runs INTEGER NOT NULL DEFAULT 2,
                    backend_id TEXT NULL,
                    model_id TEXT NULL,
                    auto_run_checks INTEGER NOT NULL DEFAULT 1,
                    auto_create_draft_pr INTEGER NOT NULL DEFAULT 0,
                    prompt_template TEXT NULL,
                    last_polled_at INTEGER NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_issue_triggers_project
                    ON issue_triggers(project_id, enabled);

                CREATE TABLE IF NOT EXISTS issue_trigger_runs (
                    id TEXT PRIMARY KEY,
                    trigger_id TEXT NOT NULL,
                    project_id TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    issue_key TEXT NOT NULL,
                    issue_title TEXT NOT NULL,
                    issue_url TEXT NOT NULL,
                    session_id TEXT NULL,
                    worktree_path TEXT NULL,
                    branch_name TEXT NULL,
                    status TEXT NOT NULL,
                    pr_url TEXT NULL,
                    pr_number INTEGER NULL,
                    checks_status TEXT NULL,
                    last_error TEXT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    UNIQUE(trigger_id, provider, issue_key)
                );
                CREATE INDEX IF NOT EXISTS idx_issue_trigger_runs_project_status
                    ON issue_trigger_runs(project_id, status, updated_at DESC);
                CREATE INDEX IF NOT EXISTS idx_issue_trigger_runs_trigger_updated
                    ON issue_trigger_runs(trigger_id, updated_at DESC);
                CREATE INDEX IF NOT EXISTS idx_issue_trigger_runs_session
                    ON issue_trigger_runs(session_id);

                PRAGMA user_version = 14;
                ",
            )?;
        }
        if version < 15 {
            add_column_if_missing(
                &tx,
                "turns",
                "ttft_ms",
                "ALTER TABLE turns ADD COLUMN ttft_ms INTEGER NULL",
            )?;
            add_column_if_missing(
                &tx,
                "turns",
                "active_decode_ms",
                "ALTER TABLE turns ADD COLUMN active_decode_ms INTEGER NULL",
            )?;
            tx.execute_batch("PRAGMA user_version = 15;")?;
        }
        if version < 16 {
            add_column_if_missing(
                &tx,
                "projects",
                "long_term_memory_enabled",
                "ALTER TABLE projects ADD COLUMN long_term_memory_enabled INTEGER NOT NULL DEFAULT 0",
            )?;
            add_column_if_missing(
                &tx,
                "projects",
                "long_term_memory_bank_id",
                "ALTER TABLE projects ADD COLUMN long_term_memory_bank_id TEXT NULL",
            )?;
            add_column_if_missing(
                &tx,
                "projects",
                "share_bot_memory",
                "ALTER TABLE projects ADD COLUMN share_bot_memory INTEGER NOT NULL DEFAULT 0",
            )?;
            add_column_if_missing(
                &tx,
                "sessions",
                "bot_id",
                "ALTER TABLE sessions ADD COLUMN bot_id TEXT NULL",
            )?;
            add_column_if_missing(
                &tx,
                "sessions",
                "memory_paused",
                "ALTER TABLE sessions ADD COLUMN memory_paused INTEGER NOT NULL DEFAULT 0",
            )?;
            if table_exists(&tx, "sessions")? {
                tx.execute_batch(
                    "CREATE INDEX IF NOT EXISTS idx_sessions_bot_id ON sessions(bot_id);",
                )?;
            }
            tx.execute_batch("PRAGMA user_version = 16;")?;
        }
        if version < 17 {
            add_column_if_missing(
                &tx,
                "scheduled_tasks",
                "bot_id",
                "ALTER TABLE scheduled_tasks ADD COLUMN bot_id TEXT NULL",
            )?;
            add_column_if_missing(
                &tx,
                "sessions",
                "participant_bot_ids",
                "ALTER TABLE sessions ADD COLUMN participant_bot_ids TEXT NOT NULL DEFAULT '[]'",
            )?;
            if table_exists(&tx, "scheduled_tasks")? {
                tx.execute_batch(
                    "CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_bot_id ON scheduled_tasks(bot_id);",
                )?;
            }
            tx.execute_batch("PRAGMA user_version = 17;")?;
        }
        if version < 18 {
            add_column_if_missing(
                &tx,
                "project_memories",
                "category",
                "ALTER TABLE project_memories ADD COLUMN category TEXT NOT NULL DEFAULT 'convention'",
            )?;
            add_column_if_missing(
                &tx,
                "project_memories",
                "valid_from",
                "ALTER TABLE project_memories ADD COLUMN valid_from INTEGER NOT NULL DEFAULT 0",
            )?;
            add_column_if_missing(
                &tx,
                "project_memories",
                "invalidated_at",
                "ALTER TABLE project_memories ADD COLUMN invalidated_at INTEGER NULL",
            )?;
            add_column_if_missing(
                &tx,
                "project_memories",
                "superseded_by_id",
                "ALTER TABLE project_memories ADD COLUMN superseded_by_id TEXT NULL",
            )?;
            if table_exists(&tx, "project_memories")? {
                tx.execute_batch(
                    "UPDATE project_memories SET valid_from = created_at WHERE valid_from = 0;
                     CREATE INDEX IF NOT EXISTS idx_memories_project_active
                         ON project_memories(project_id, invalidated_at, updated_at DESC);",
                )?;
            }
            tx.execute_batch("PRAGMA user_version = 18;")?;
        }
        tx.commit()?;
        Ok(())
    }
}
