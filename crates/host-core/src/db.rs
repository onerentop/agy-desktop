use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use uuid::Uuid;

const CURRENT_SCHEMA_VERSION: i32 = 5;

pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRootRow {
    pub id: String,
    pub project_id: String,
    pub path: String,
    pub is_primary: bool,
    pub sort_order: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRow {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub pinned: bool,
    pub archived: bool,
    pub sort_order: i64,
    pub instructions_enabled: bool,
    pub roots: Vec<ProjectRootRow>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerRow {
    pub id: String,
    pub name: String,
    pub scope: String,
    pub project_id: Option<String>,
    pub transport: String,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub env: serde_json::Map<String, Value>,
    pub url: Option<String>,
    pub headers: serde_json::Map<String, Value>,
    pub enabled: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillStateRow {
    pub skill_key: String,
    pub enabled: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomSubagentRow {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub system_prompt: String,
    pub model: Option<String>,
    pub permission_mode: Option<String>,
    pub enabled: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMemoryRow {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub content: String,
    pub enabled: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginStateRow {
    pub plugin_id: String,
    pub path: String,
    pub enabled: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRow {
    pub id: String,
    pub project_id: Option<String>,
    pub title: String,
    pub acp_session_id: Option<String>,
    pub mode: String,
    pub permission_mode: String,
    pub model_id: Option<String>,
    pub thought_level: Option<String>,
    pub pinned: bool,
    pub archived: bool,
    pub is_scheduled: bool,
    pub scheduled_task_id: Option<String>,
    pub worktree_path: Option<String>,
    pub worktree_branch: Option<String>,
    pub worktree_base_branch: Option<String>,
    pub worktree_status: Option<String>,
    pub parent_session_id: Option<String>,
    pub worker_role: Option<String>,
    pub worker_status: Option<String>,
    pub worker_task: Option<String>,
    pub worker_summary: Option<String>,
    pub import_source: Option<String>,
    pub import_external_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSearchHitRow {
    pub block_id: String,
    pub session_id: String,
    pub session_title: String,
    pub project_id: Option<String>,
    pub project_name: Option<String>,
    pub role: String,
    pub kind: String,
    pub snippet: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationRow {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub session_id: Option<String>,
    pub read: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedBlockInput {
    pub role: String,
    pub kind: String,
    pub payload: Value,
    pub created_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthProfileRow {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub auth_method: String,
    pub vertex_project: Option<String>,
    pub vertex_location: Option<String>,
    pub vertex_credentials_path: Option<String>,
    pub is_active: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextCheckpointRow {
    pub id: String,
    pub session_id: String,
    pub summary: String,
    pub compacted_block_count: i64,
    pub estimated_tokens_before: i64,
    pub estimated_tokens_after: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageDayRow {
    pub day: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub thinking_tokens: i64,
    pub turns: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageModelRow {
    pub model_id: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub thinking_tokens: i64,
    pub turns: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageProjectRow {
    pub project_id: Option<String>,
    pub project_name: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub thinking_tokens: i64,
    pub turns: i64,
    pub estimated_cost_usd: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageStatsRow {
    pub days: i64,
    pub total_input_tokens: i64,
    pub total_output_tokens: i64,
    pub total_thinking_tokens: i64,
    pub total_turns: i64,
    pub estimated_cost_usd: f64,
    pub by_day: Vec<TokenUsageDayRow>,
    pub by_model: Vec<TokenUsageModelRow>,
    pub by_project: Vec<TokenUsageProjectRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledTaskRow {
    pub id: String,
    pub name: String,
    pub project_id: Option<String>,
    pub prompt: String,
    pub schedule_kind: String,
    pub interval_minutes: Option<i64>,
    pub time_of_day: Option<String>,
    pub weekdays: Vec<i64>,
    pub cron_expr: Option<String>,
    pub session_mode: String,
    pub permission_mode: String,
    pub model_id: Option<String>,
    pub thought_level: Option<String>,
    pub session_strategy: String,
    pub bound_session_id: Option<String>,
    pub enabled: bool,
    pub next_run_at: Option<i64>,
    pub last_run_at: Option<i64>,
    pub last_status: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledRunRow {
    pub id: String,
    pub task_id: String,
    pub session_id: Option<String>,
    pub trigger_kind: String,
    pub status: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub started_at: i64,
    pub ended_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnRow {
    pub id: String,
    pub session_id: String,
    pub seq: i64,
    pub status: String,
    pub pre_tree_oid: Option<String>,
    pub post_tree_oid: Option<String>,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub thinking_tokens: i64,
    pub started_at: i64,
    pub ended_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptBlockRow {
    pub id: String,
    pub session_id: String,
    pub turn_id: Option<String>,
    pub role: String,
    pub kind: String,
    pub payload: Value,
    pub seq: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSnapshotRow {
    pub id: String,
    pub session_id: String,
    pub turn_id: String,
    pub rel_path: String,
    pub op: String,
    pub pre_hash: Option<String>,
    pub post_hash: Option<String>,
    pub pre_blob_oid: Option<String>,
    pub diff_hunks: Vec<String>,
    pub rolled_back: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionGrantRow {
    pub id: String,
    pub session_id: String,
    pub scope: String,
    pub tool_key: String,
    pub decision: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanApprovalRow {
    pub id: String,
    pub session_id: String,
    pub turn_id: String,
    pub title: String,
    pub plan_markdown: String,
    pub status: String,
    pub approved_permission_mode: Option<String>,
    pub created_at: i64,
    pub resolved_at: Option<i64>,
}

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .with_context(|| format!("failed to create db directory {}", parent.display()))?;
        }
        let conn = Connection::open(path)
            .with_context(|| format!("failed to open sqlite db {}", path.display()))?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        Self::init(conn)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
            ",
        )?;
        let mut db = Self { conn };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&mut self) -> Result<()> {
        let version: i32 = self
            .conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version >= CURRENT_SCHEMA_VERSION {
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
        tx.commit()?;
        Ok(())
    }

    // --- Config ---

    pub fn config_get_all(&self) -> Result<serde_json::Map<String, Value>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, value_json FROM app_config ORDER BY key ASC")?;
        let mut map = serde_json::Map::new();
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (k, v) = row?;
            let parsed = serde_json::from_str(&v).unwrap_or(Value::String(v));
            map.insert(k, parsed);
        }
        Ok(map)
    }

    pub fn config_set(&self, key: &str, value: &Value) -> Result<()> {
        let encoded = serde_json::to_string(value)?;
        self.conn.execute(
            "INSERT INTO app_config(key, value_json, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            params![key, encoded, now_ms()],
        )?;
        Ok(())
    }

    // --- Projects ---

    pub fn project_list_roots(&self, project_id: &str) -> Result<Vec<ProjectRootRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, project_id, path, is_primary, sort_order, created_at
             FROM project_roots WHERE project_id = ?1
             ORDER BY is_primary DESC, sort_order ASC, created_at ASC",
        )?;
        let rows = stmt.query_map(params![project_id], map_project_root_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    fn hydrate_project(&self, mut proj: ProjectRow) -> Result<ProjectRow> {
        let roots = self.project_list_roots(&proj.id)?;
        if roots.is_empty() {
            let root_id = Uuid::new_v4().to_string();
            self.conn.execute(
                "INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
                 VALUES (?1, ?2, ?3, 1, 0, ?4)",
                params![root_id, proj.id, proj.root_path, proj.created_at],
            )?;
            proj.roots = self.project_list_roots(&proj.id)?;
        } else {
            proj.roots = roots;
        }
        Ok(proj)
    }

    pub fn project_list(&self, include_archived: bool) -> Result<Vec<ProjectRow>> {
        let sql = if include_archived {
            "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at
             FROM projects ORDER BY pinned DESC, sort_order ASC, updated_at DESC"
        } else {
            "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at
             FROM projects WHERE archived = 0 ORDER BY pinned DESC, sort_order ASC, updated_at DESC"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map([], map_project_row)?;
        let mut raw = Vec::new();
        for row in rows {
            raw.push(row?);
        }
        drop(stmt);
        let mut out = Vec::with_capacity(raw.len());
        for p in raw {
            out.push(self.hydrate_project(p)?);
        }
        Ok(out)
    }

    pub fn project_open_or_create(&self, root_path: &str, name: Option<&str>) -> Result<ProjectRow> {
        let normalized = normalize_project_path(root_path);
        if let Some(existing) = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at
                 FROM projects WHERE root_path = ?1",
                params![normalized],
                map_project_row,
            )
            .optional()?
        {
            let ts = now_ms();
            self.conn.execute(
                "UPDATE projects SET archived = 0, updated_at = ?1 WHERE id = ?2",
                params![ts, existing.id],
            )?;
            return self.project_get(&existing.id)?.context("project disappeared");
        }

        let id = Uuid::new_v4().to_string();
        let derived_name = name
            .filter(|s| !s.trim().is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| {
                Path::new(&normalized)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Workspace")
                    .to_string()
            });
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO projects(id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, 0, 0, 1, ?4, ?4)",
            params![id, derived_name, normalized, ts],
        )?;
        let root_id = Uuid::new_v4().to_string();
        self.conn.execute(
            "INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
             VALUES (?1, ?2, ?3, 1, 0, ?4)",
            params![root_id, id, normalized, ts],
        )?;
        self.project_get(&id)?.context("failed to load created project")
    }

    pub fn project_get(&self, id: &str) -> Result<Option<ProjectRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at
                 FROM projects WHERE id = ?1",
                params![id],
                map_project_row,
            )
            .optional()?;
        match row {
            Some(p) => Ok(Some(self.hydrate_project(p)?)),
            None => Ok(None),
        }
    }

    pub fn project_update(
        &self,
        id: &str,
        name: Option<&str>,
        pinned: Option<bool>,
        archived: Option<bool>,
        sort_order: Option<i64>,
        instructions_enabled: Option<bool>,
    ) -> Result<ProjectRow> {
        let current = self.project_get(id)?.context("project not found")?;
        let new_name = name.unwrap_or(&current.name);
        let new_pinned = pinned.unwrap_or(current.pinned);
        let new_archived = archived.unwrap_or(current.archived);
        let new_sort = sort_order.unwrap_or(current.sort_order);
        let new_inst = instructions_enabled.unwrap_or(current.instructions_enabled);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE projects SET name = ?1, pinned = ?2, archived = ?3, sort_order = ?4, instructions_enabled = ?5, updated_at = ?6 WHERE id = ?7",
            params![
                new_name,
                i32::from(new_pinned),
                i32::from(new_archived),
                new_sort,
                i32::from(new_inst),
                ts,
                id
            ],
        )?;
        self.project_get(id)?.context("project disappeared")
    }

    pub fn project_add_root(&self, project_id: &str, root_path: &str) -> Result<ProjectRow> {
        let _proj = self.project_get(project_id)?.context("project not found")?;
        let normalized = normalize_project_path(root_path);
        let next_order: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM project_roots WHERE project_id = ?1",
            params![project_id],
            |r| r.get(0),
        )?;
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
             VALUES (?1, ?2, ?3, 0, ?4, ?5)",
            params![id, project_id, normalized, next_order, ts],
        )?;
        self.conn.execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![ts, project_id],
        )?;
        self.project_get(project_id)?.context("project disappeared")
    }

    fn with_savepoint<T, F>(&self, name: &str, f: F) -> Result<T>
    where
        F: FnOnce() -> Result<T>,
    {
        self.conn.execute_batch(&format!("SAVEPOINT {name};"))?;
        match f() {
            Ok(val) => {
                self.conn
                    .execute_batch(&format!("RELEASE SAVEPOINT {name};"))?;
                Ok(val)
            }
            Err(err) => {
                let _ = self.conn.execute_batch(&format!(
                    "ROLLBACK TO SAVEPOINT {name}; RELEASE SAVEPOINT {name};"
                ));
                Err(err)
            }
        }
    }

    pub fn project_set_primary_root(&self, project_id: &str, root_id: &str) -> Result<ProjectRow> {
        self.with_savepoint("sp_project_set_primary_root", || {
            let roots = self.project_list_roots(project_id)?;
            let target = roots
                .iter()
                .find(|r| r.id == root_id)
                .context("project root not found")?;
            let ts = now_ms();
            self.conn.execute(
                "UPDATE project_roots SET is_primary = CASE WHEN id = ?1 THEN 1 ELSE 0 END WHERE project_id = ?2",
                params![root_id, project_id],
            )?;
            self.conn.execute(
                "UPDATE projects SET root_path = ?1, updated_at = ?2 WHERE id = ?3",
                params![target.path, ts, project_id],
            )?;
            self.project_get(project_id)?.context("project disappeared")
        })
    }

    pub fn project_remove_root(&self, project_id: &str, root_id: &str) -> Result<ProjectRow> {
        self.with_savepoint("sp_project_remove_root", || {
            let roots = self.project_list_roots(project_id)?;
            if roots.len() <= 1 {
                anyhow::bail!("cannot remove the only workspace root from a project");
            }
            let target = roots
                .iter()
                .find(|r| r.id == root_id)
                .context("project root not found")?;
            let was_primary = target.is_primary;
            self.conn.execute(
                "DELETE FROM project_roots WHERE id = ?1 AND project_id = ?2",
                params![root_id, project_id],
            )?;
            let ts = now_ms();
            if was_primary {
                let remaining = self.project_list_roots(project_id)?;
                if let Some(first) = remaining.first() {
                    self.conn.execute(
                        "UPDATE project_roots SET is_primary = 1 WHERE id = ?1",
                        params![first.id],
                    )?;
                    self.conn.execute(
                        "UPDATE projects SET root_path = ?1, updated_at = ?2 WHERE id = ?3",
                        params![first.path, ts, project_id],
                    )?;
                }
            } else {
                self.conn.execute(
                    "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                    params![ts, project_id],
                )?;
            }
            self.project_get(project_id)?.context("project disappeared")
        })
    }

    // --- Sessions ---

    pub fn session_list(
        &self,
        project_id: Option<Option<&str>>,
        include_archived: bool,
    ) -> Result<Vec<SessionRow>> {
        let mut sql = String::from(
            "SELECT id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived,
                    is_scheduled, scheduled_task_id, worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                    parent_session_id, worker_role, worker_status, worker_task, worker_summary,
                    import_source, import_external_id, created_at, updated_at
             FROM sessions WHERE 1=1",
        );
        if !include_archived {
            sql.push_str(" AND archived = 0");
        }
        let mut out = Vec::new();
        match project_id {
            Some(Some(pid)) => {
                sql.push_str(" AND project_id = ?1 ORDER BY pinned DESC, updated_at DESC");
                let mut stmt = self.conn.prepare(&sql)?;
                let rows = stmt.query_map(params![pid], map_session_row)?;
                for row in rows {
                    out.push(row?);
                }
            }
            Some(None) => {
                sql.push_str(" AND project_id IS NULL ORDER BY pinned DESC, updated_at DESC");
                let mut stmt = self.conn.prepare(&sql)?;
                let rows = stmt.query_map([], map_session_row)?;
                for row in rows {
                    out.push(row?);
                }
            }
            None => {
                sql.push_str(" ORDER BY pinned DESC, updated_at DESC");
                let mut stmt = self.conn.prepare(&sql)?;
                let rows = stmt.query_map([], map_session_row)?;
                for row in rows {
                    out.push(row?);
                }
            }
        }
        Ok(out)
    }

    #[cfg(test)]
    pub fn session_create(
        &self,
        project_id: Option<&str>,
        title: Option<&str>,
        mode: Option<&str>,
        permission_mode: Option<&str>,
        model_id: Option<&str>,
        thought_level: Option<&str>,
    ) -> Result<SessionRow> {
        self.session_create_extended(
            project_id,
            title,
            mode,
            permission_mode,
            model_id,
            thought_level,
            false,
            None,
            None,
            None,
            None,
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn session_create_extended(
        &self,
        project_id: Option<&str>,
        title: Option<&str>,
        mode: Option<&str>,
        permission_mode: Option<&str>,
        model_id: Option<&str>,
        thought_level: Option<&str>,
        is_scheduled: bool,
        scheduled_task_id: Option<&str>,
        worktree_path: Option<&str>,
        worktree_branch: Option<&str>,
        worktree_base_branch: Option<&str>,
        worktree_status: Option<&str>,
    ) -> Result<SessionRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let title_val = title
            .filter(|t| !t.trim().is_empty())
            .unwrap_or("New Session");
        let mode_val = mode.unwrap_or("agent");
        let perm_val = permission_mode.unwrap_or("ask");

        self.conn.execute(
            "INSERT INTO sessions(
                id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level,
                pinned, archived, is_scheduled, scheduled_task_id,
                worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                created_at, updated_at
             )
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)",
            params![
                id,
                project_id,
                title_val,
                mode_val,
                perm_val,
                model_id,
                thought_level,
                i32::from(is_scheduled),
                scheduled_task_id,
                worktree_path,
                worktree_branch,
                worktree_base_branch,
                worktree_status,
                ts
            ],
        )?;
        self.session_get(&id)?.context("session creation failed")
    }

    pub fn session_get(&self, id: &str) -> Result<Option<SessionRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived,
                        is_scheduled, scheduled_task_id, worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                        parent_session_id, worker_role, worker_status, worker_task, worker_summary,
                        import_source, import_external_id, created_at, updated_at
                 FROM sessions WHERE id = ?1",
                params![id],
                map_session_row,
            )
            .optional()?;
        Ok(row)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn session_update(
        &self,
        id: &str,
        title: Option<&str>,
        acp_session_id: Option<Option<&str>>,
        mode: Option<&str>,
        permission_mode: Option<&str>,
        model_id: Option<Option<&str>>,
        thought_level: Option<Option<&str>>,
        pinned: Option<bool>,
        archived: Option<bool>,
    ) -> Result<SessionRow> {
        let current = self.session_get(id)?.context("session not found")?;
        let new_title = title.unwrap_or(&current.title);
        let new_acp = match acp_session_id {
            Some(v) => v.map(ToOwned::to_owned),
            None => current.acp_session_id,
        };
        let new_mode = mode.unwrap_or(&current.mode);
        let new_perm = permission_mode.unwrap_or(&current.permission_mode);
        let new_model = match model_id {
            Some(v) => v.map(ToOwned::to_owned),
            None => current.model_id,
        };
        let new_thought = match thought_level {
            Some(v) => v.map(ToOwned::to_owned),
            None => current.thought_level,
        };
        let new_pinned = pinned.unwrap_or(current.pinned);
        let new_archived = archived.unwrap_or(current.archived);
        let ts = now_ms();

        self.conn.execute(
            "UPDATE sessions
             SET title = ?1, acp_session_id = ?2, mode = ?3, permission_mode = ?4,
                 model_id = ?5, thought_level = ?6, pinned = ?7, archived = ?8, updated_at = ?9
             WHERE id = ?10",
            params![
                new_title,
                new_acp,
                new_mode,
                new_perm,
                new_model,
                new_thought,
                i32::from(new_pinned),
                i32::from(new_archived),
                ts,
                id
            ],
        )?;
        self.session_get(id)?.context("session disappeared")
    }

    pub fn session_set_worktree_status(
        &self,
        id: &str,
        worktree_status: Option<&str>,
    ) -> Result<SessionRow> {
        let ts = now_ms();
        self.conn.execute(
            "UPDATE sessions SET worktree_status = ?1, updated_at = ?2 WHERE id = ?3",
            params![worktree_status, ts, id],
        )?;
        self.session_get(id)?.context("session not found")
    }

    pub fn session_delete(&self, id: &str) -> Result<()> {
        let _ = self.conn.execute(
            "DELETE FROM transcript_fts WHERE session_id = ?1 OR session_id IN (SELECT id FROM sessions WHERE parent_session_id = ?1)",
            params![id],
        );
        self.conn
            .execute("DELETE FROM sessions WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn session_fork(&self, source_id: &str, title: Option<&str>) -> Result<SessionRow> {
        let source = self
            .session_get(source_id)?
            .context("source session not found")?;
        let new_id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let new_title = title
            .filter(|t| !t.trim().is_empty())
            .map(|t| t.trim().to_string())
            .unwrap_or_else(|| format!("{} (Branch)", source.title));

        self.conn.execute(
            "INSERT INTO sessions(id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived, created_at, updated_at)
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, ?8, ?8)",
            params![
                new_id,
                source.project_id,
                new_title,
                source.mode,
                source.permission_mode,
                source.model_id,
                source.thought_level,
                ts
            ],
        )?;

        let source_turns = self.turn_list(source_id)?;
        let mut turn_id_map = std::collections::HashMap::<String, String>::new();
        for turn in source_turns {
            let forked_turn_id = Uuid::new_v4().to_string();
            let status = if turn.status == "running" {
                "completed"
            } else {
                turn.status.as_str()
            };
            self.conn.execute(
                "INSERT INTO turns(id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, started_at, ended_at)
                 VALUES (?1, ?2, ?3, ?4, NULL, NULL, ?5, ?6, ?7, ?8, ?9)",
                params![
                    forked_turn_id,
                    new_id,
                    turn.seq,
                    status,
                    turn.input_tokens,
                    turn.output_tokens,
                    turn.thinking_tokens,
                    turn.started_at,
                    turn.ended_at
                ],
            )?;
            turn_id_map.insert(turn.id, forked_turn_id);
        }

        let source_blocks = self.transcript_list(source_id)?;
        for block in source_blocks {
            let forked_block_id = Uuid::new_v4().to_string();
            let mapped_turn_id = block
                .turn_id
                .as_ref()
                .and_then(|tid| turn_id_map.get(tid))
                .cloned();
            let payload_json = serde_json::to_string(&block.payload)?;
            self.conn.execute(
                "INSERT INTO transcript_blocks(id, session_id, turn_id, role, kind, payload_json, seq, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    forked_block_id,
                    new_id,
                    mapped_turn_id,
                    block.role,
                    block.kind,
                    payload_json,
                    block.seq,
                    block.created_at
                ],
            )?;
            self.fts_upsert_block(&forked_block_id, &new_id, &block.kind, &block.payload);
        }

        self.session_get(&new_id)?
            .context("forked session disappeared")
    }

    pub fn session_branch_and_truncate(
        &self,
        session_id: &str,
        from_block_id: Option<&str>,
        from_turn_id: Option<&str>,
        branch_title: Option<&str>,
    ) -> Result<(SessionRow, SessionRow)> {
        if from_block_id.is_none() && from_turn_id.is_none() {
            anyhow::bail!("fromBlockId or fromTurnId is required");
        }
        self.with_savepoint("branch_truncate", || {
            let source = self
                .session_get(session_id)?
                .context("session not found")?;

            // Resolve cutoff block seq and cutoff turn seq BEFORE mutating
            let (cutoff_block_seq, cutoff_turn_seq): (Option<i64>, Option<i64>) =
                if let Some(bid) = from_block_id {
                    let (b_seq, b_turn_id): (i64, Option<String>) = self
                        .conn
                        .query_row(
                            "SELECT seq, turn_id FROM transcript_blocks WHERE id = ?1 AND session_id = ?2",
                            params![bid, session_id],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )
                        .optional()?
                        .context("target block not found in session")?;
                    let t_seq: Option<i64> = if let Some(tid) = b_turn_id {
                        self.conn
                            .query_row(
                                "SELECT seq FROM turns WHERE id = ?1 AND session_id = ?2",
                                params![tid, session_id],
                                |r| r.get(0),
                            )
                            .optional()?
                    } else {
                        self.conn
                            .query_row(
                                "SELECT MIN(t.seq) FROM turns t
                                 JOIN transcript_blocks b ON b.turn_id = t.id
                                 WHERE t.session_id = ?1 AND b.seq >= ?2",
                                params![session_id, b_seq],
                                |r| r.get::<_, Option<i64>>(0),
                            )
                            .optional()?
                            .flatten()
                    };
                    (Some(b_seq), t_seq)
                } else {
                    let tid = from_turn_id.unwrap();
                    let t_seq: i64 = self
                        .conn
                        .query_row(
                            "SELECT seq FROM turns WHERE id = ?1 AND session_id = ?2",
                            params![tid, session_id],
                            |r| r.get(0),
                        )
                        .optional()?
                        .context("target turn not found in session")?;
                    let b_seq: Option<i64> = self
                        .conn
                        .query_row(
                            "SELECT MIN(seq) FROM transcript_blocks WHERE session_id = ?1 AND turn_id = ?2",
                            params![session_id, tid],
                            |r| r.get::<_, Option<i64>>(0),
                        )
                        .optional()?
                        .flatten();
                    (b_seq, Some(t_seq))
                };

            // 1. Preserve full snapshot in a forked branch session first
            let preserved_title = branch_title
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| format!("{} (Before edit)", source.title));
            let branch = self.session_fork(session_id, Some(&preserved_title))?;

            // 2. Delete blocks at or after cutoff (and sync FTS5)
            if let Some(b_seq) = cutoff_block_seq {
                let _ = self.conn.execute(
                    "DELETE FROM transcript_fts WHERE block_id IN (
                        SELECT id FROM transcript_blocks WHERE session_id = ?1 AND seq >= ?2
                     )",
                    params![session_id, b_seq],
                );
                self.conn.execute(
                    "DELETE FROM transcript_blocks WHERE session_id = ?1 AND seq >= ?2",
                    params![session_id, b_seq],
                )?;
            }

            // 3. Delete turns at or after cutoff (cascading remaining blocks/plans/snapshots)
            if let Some(t_seq) = cutoff_turn_seq {
                let _ = self.conn.execute(
                    "DELETE FROM transcript_fts WHERE block_id IN (
                        SELECT b.id FROM transcript_blocks b
                        JOIN turns t ON t.id = b.turn_id
                        WHERE t.session_id = ?1 AND t.seq >= ?2
                     )",
                    params![session_id, t_seq],
                );
                self.conn.execute(
                    "DELETE FROM turns WHERE session_id = ?1 AND seq >= ?2",
                    params![session_id, t_seq],
                )?;
            }

            // 4. Reset acp_session_id so next turn starts fresh with clean context
            let ts = now_ms();
            self.conn.execute(
                "UPDATE sessions SET acp_session_id = NULL, updated_at = ?1 WHERE id = ?2",
                params![ts, session_id],
            )?;

            let updated = self
                .session_get(session_id)?
                .context("updated session disappeared")?;
            Ok((updated, branch))
        })
    }

    pub fn session_import_create(
        &self,
        project_id: Option<&str>,
        title: &str,
        import_source: &str,
        import_external_id: &str,
        created_at: Option<i64>,
        blocks: &[ImportedBlockInput],
    ) -> Result<(SessionRow, bool)> {
        let clean_source = import_source.trim();
        let clean_ext_id = import_external_id.trim();
        if clean_source.is_empty() || clean_ext_id.is_empty() {
            anyhow::bail!("importSource and importExternalId are required");
        }
        self.with_savepoint("session_import_create", || {
            let existing_id: Option<String> = self
                .conn
                .query_row(
                    "SELECT id FROM sessions WHERE import_source = ?1 AND import_external_id = ?2 LIMIT 1",
                    params![clean_source, clean_ext_id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(eid) = existing_id {
                if let Some(existing) = self.session_get(&eid)? {
                    return Ok((existing, true));
                }
            }

            let session_id = Uuid::new_v4().to_string();
            let now = now_ms();
            let base_ts = created_at.unwrap_or(now);
            let title_val = if title.trim().is_empty() {
                "Imported Session"
            } else {
                title.trim()
            };

            self.conn.execute(
                "INSERT INTO sessions(
                    id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level,
                    pinned, archived, is_scheduled, scheduled_task_id,
                    import_source, import_external_id, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, NULL, 'agent', 'ask', NULL, NULL, 0, 0, 0, NULL, ?4, ?5, ?6, ?7)",
                params![
                    session_id,
                    project_id,
                    title_val,
                    clean_source,
                    clean_ext_id,
                    base_ts,
                    now
                ],
            )?;

            let mut current_turn_id: Option<String> = None;
            let mut turn_seq: i64 = 0;
            for (idx, b) in blocks.iter().enumerate() {
                let b_ts = b.created_at.unwrap_or(base_ts + idx as i64);
                if b.role == "user" || current_turn_id.is_none() {
                    turn_seq += 1;
                    let tid = Uuid::new_v4().to_string();
                    self.conn.execute(
                        "INSERT INTO turns(id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, started_at, ended_at)
                         VALUES (?1, ?2, ?3, 'completed', NULL, NULL, 0, 0, 0, ?4, ?4)",
                        params![tid, session_id, turn_seq, b_ts],
                    )?;
                    current_turn_id = Some(tid);
                }
                let block_id = Uuid::new_v4().to_string();
                let payload_json = serde_json::to_string(&b.payload)?;
                self.conn.execute(
                    "INSERT INTO transcript_blocks(id, session_id, turn_id, role, kind, payload_json, seq, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        block_id,
                        session_id,
                        current_turn_id,
                        b.role,
                        b.kind,
                        payload_json,
                        (idx + 1) as i64,
                        b_ts
                    ],
                )?;
                self.fts_upsert_block(&block_id, &session_id, &b.kind, &b.payload);
            }

            let created = self
                .session_get(&session_id)?
                .context("imported session disappeared")?;
            Ok((created, false))
        })
    }

    // --- Turns ---

    pub fn turn_start(&self, session_id: &str, pre_tree_oid: Option<&str>) -> Result<TurnRow> {
        let next_seq: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM turns WHERE session_id = ?1",
            params![session_id],
            |row| row.get(0),
        )?;
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO turns(id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, started_at, ended_at)
             VALUES (?1, ?2, ?3, 'running', ?4, NULL, 0, 0, 0, ?5, NULL)",
            params![id, session_id, next_seq, pre_tree_oid, ts],
        )?;
        self.conn.execute(
            "UPDATE sessions SET updated_at = ?1 WHERE id = ?2",
            params![ts, session_id],
        )?;
        self.turn_get(&id)?.context("turn creation failed")
    }

    pub fn turn_finish(
        &self,
        turn_id: &str,
        status: &str,
        post_tree_oid: Option<&str>,
        input_tokens: i64,
        output_tokens: i64,
        thinking_tokens: i64,
    ) -> Result<TurnRow> {
        let ts = now_ms();
        self.conn.execute(
            "UPDATE turns
             SET status = ?1, post_tree_oid = COALESCE(?2, post_tree_oid),
                 input_tokens = ?3, output_tokens = ?4, thinking_tokens = ?5, ended_at = ?6
             WHERE id = ?7",
            params![
                status,
                post_tree_oid,
                input_tokens,
                output_tokens,
                thinking_tokens,
                ts,
                turn_id
            ],
        )?;
        self.turn_get(turn_id)?.context("turn not found")
    }

    pub fn turn_get(&self, turn_id: &str) -> Result<Option<TurnRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, started_at, ended_at
                 FROM turns WHERE id = ?1",
                params![turn_id],
                map_turn_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn turn_list(&self, session_id: &str) -> Result<Vec<TurnRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, started_at, ended_at
             FROM turns WHERE session_id = ?1 ORDER BY seq ASC",
        )?;
        let rows = stmt.query_map(params![session_id], map_turn_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    // --- Transcript Blocks ---

    pub fn transcript_list(&self, session_id: &str) -> Result<Vec<TranscriptBlockRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, turn_id, role, kind, payload_json, seq, created_at
             FROM transcript_blocks WHERE session_id = ?1 ORDER BY seq ASC",
        )?;
        let rows = stmt.query_map(params![session_id], map_block_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn transcript_append_block(
        &self,
        session_id: &str,
        turn_id: Option<&str>,
        role: &str,
        kind: &str,
        payload: &Value,
    ) -> Result<TranscriptBlockRow> {
        let next_seq: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM transcript_blocks WHERE session_id = ?1",
            params![session_id],
            |row| row.get(0),
        )?;
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let payload_json = serde_json::to_string(payload)?;
        self.conn.execute(
            "INSERT INTO transcript_blocks(id, session_id, turn_id, role, kind, payload_json, seq, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, session_id, turn_id, role, kind, payload_json, next_seq, ts],
        )?;
        self.fts_upsert_block(&id, session_id, kind, payload);
        self.conn.execute(
            "UPDATE sessions SET updated_at = ?1 WHERE id = ?2",
            params![ts, session_id],
        )?;
        self.transcript_get_block(&id)?.context("block creation failed")
    }

    pub fn transcript_update_block(&self, id: &str, payload: &Value) -> Result<TranscriptBlockRow> {
        let payload_json = serde_json::to_string(payload)?;
        self.conn.execute(
            "UPDATE transcript_blocks SET payload_json = ?1 WHERE id = ?2",
            params![payload_json, id],
        )?;
        let updated = self.transcript_get_block(id)?.context("block not found")?;
        self.fts_upsert_block(&updated.id, &updated.session_id, &updated.kind, &updated.payload);
        Ok(updated)
    }

    fn fts_upsert_block(&self, block_id: &str, session_id: &str, kind: &str, payload: &Value) {
        let _ = self.conn.execute(
            "DELETE FROM transcript_fts WHERE block_id = ?1",
            params![block_id],
        );
        let text = extract_block_search_text(kind, payload);
        if !text.is_empty() {
            let _ = self.conn.execute(
                "INSERT INTO transcript_fts(content_text, block_id, session_id) VALUES (?1, ?2, ?3)",
                params![text, block_id, session_id],
            );
        }
    }

    fn transcript_get_block(&self, id: &str) -> Result<Option<TranscriptBlockRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, session_id, turn_id, role, kind, payload_json, seq, created_at
                 FROM transcript_blocks WHERE id = ?1",
                params![id],
                map_block_row,
            )
            .optional()?;
        Ok(row)
    }

    // --- Permission Grants ---

    pub fn permission_record_grant(
        &self,
        session_id: &str,
        scope: &str,
        tool_key: &str,
        decision: &str,
    ) -> Result<PermissionGrantRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO permission_grants(id, session_id, scope, tool_key, decision, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(session_id, scope, tool_key)
             DO UPDATE SET decision = excluded.decision, created_at = excluded.created_at",
            params![id, session_id, scope, tool_key, decision, ts],
        )?;
        let row = self.conn.query_row(
            "SELECT id, session_id, scope, tool_key, decision, created_at
             FROM permission_grants WHERE session_id = ?1 AND scope = ?2 AND tool_key = ?3",
            params![session_id, scope, tool_key],
            map_grant_row,
        )?;
        Ok(row)
    }

    pub fn permission_list_grants(&self, session_id: &str) -> Result<Vec<PermissionGrantRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, scope, tool_key, decision, created_at
             FROM permission_grants WHERE session_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![session_id], map_grant_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn permission_clear_session_grants(&self, session_id: &str) -> Result<()> {
        self.conn.execute(
            "DELETE FROM permission_grants WHERE session_id = ?1 AND scope = 'session'",
            params![session_id],
        )?;
        Ok(())
    }

    // --- Plan Approvals ---

    pub fn plan_create_pending(
        &self,
        session_id: &str,
        turn_id: &str,
        title: &str,
        plan_markdown: &str,
    ) -> Result<PlanApprovalRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO plan_approvals(id, session_id, turn_id, title, plan_markdown, status, approved_permission_mode, created_at, resolved_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'pending', NULL, ?6, NULL)",
            params![id, session_id, turn_id, title, plan_markdown, ts],
        )?;
        self.plan_get(&id)?.context("plan approval creation failed")
    }

    pub fn plan_resolve(
        &self,
        id: &str,
        status: &str,
        approved_permission_mode: Option<&str>,
    ) -> Result<PlanApprovalRow> {
        let current = self.plan_get(id)?.context("plan approval not found")?;
        if current.status != "pending" {
            anyhow::bail!("plan approval {id} is already {}", current.status);
        }
        let ts = now_ms();
        self.conn.execute(
            "UPDATE plan_approvals SET status = ?1, approved_permission_mode = ?2, resolved_at = ?3 WHERE id = ?4",
            params![status, approved_permission_mode, ts, id],
        )?;
        if status == "approved" {
            if let Some(perm_mode) = approved_permission_mode {
                self.conn.execute(
                    "UPDATE sessions SET mode = 'agent', permission_mode = ?1, updated_at = ?2 WHERE id = ?3",
                    params![perm_mode, ts, current.session_id],
                )?;
            } else {
                self.conn.execute(
                    "UPDATE sessions SET mode = 'agent', updated_at = ?1 WHERE id = ?2",
                    params![ts, current.session_id],
                )?;
            }
        }
        self.plan_get(id)?.context("plan approval disappeared")
    }

    pub fn plan_get(&self, id: &str) -> Result<Option<PlanApprovalRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, session_id, turn_id, title, plan_markdown, status, approved_permission_mode, created_at, resolved_at
                 FROM plan_approvals WHERE id = ?1",
                params![id],
                map_plan_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn plan_list(&self, session_id: &str) -> Result<Vec<PlanApprovalRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, turn_id, title, plan_markdown, status, approved_permission_mode, created_at, resolved_at
             FROM plan_approvals WHERE session_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![session_id], map_plan_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn plan_interrupt_stale_on_startup(&self) -> Result<usize> {
        let ts = now_ms();
        let count = self.conn.execute(
            "UPDATE plan_approvals SET status = 'interrupted', resolved_at = ?1 WHERE status = 'pending'",
            params![ts],
        )?;
        let _ = self.conn.execute(
            "UPDATE turns SET status = 'cancelled', ended_at = ?1 WHERE status = 'running'",
            params![ts],
        )?;
        Ok(count)
    }

    // --- Review Snapshots ---

    #[allow(clippy::too_many_arguments)]
    pub fn review_insert_snapshot(
        &self,
        session_id: &str,
        turn_id: &str,
        rel_path: &str,
        op: &str,
        pre_hash: Option<&str>,
        post_hash: Option<&str>,
        pre_blob_oid: Option<&str>,
        diff_hunks: &[String],
    ) -> Result<ReviewSnapshotRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let diff_json = serde_json::to_string(diff_hunks)?;
        self.conn.execute(
            "INSERT INTO review_snapshots(id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10)",
            params![
                id,
                session_id,
                turn_id,
                rel_path,
                op,
                pre_hash,
                post_hash,
                pre_blob_oid,
                diff_json,
                ts
            ],
        )?;
        self.review_get_snapshot(&id)?
            .context("review snapshot creation failed")
    }

    pub fn review_get_snapshot(&self, id: &str) -> Result<Option<ReviewSnapshotRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at
                 FROM review_snapshots WHERE id = ?1",
                params![id],
                map_review_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn review_list_turn_snapshots(&self, session_id: &str) -> Result<Vec<ReviewSnapshotRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at
             FROM review_snapshots WHERE session_id = ?1 ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map(params![session_id], map_review_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn review_list_by_turn(&self, turn_id: &str) -> Result<Vec<ReviewSnapshotRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at
             FROM review_snapshots WHERE turn_id = ?1 ORDER BY rel_path ASC",
        )?;
        let rows = stmt.query_map(params![turn_id], map_review_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn review_mark_rolled_back(&self, id: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE review_snapshots SET rolled_back = 1 WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }

    // --- Audit ---

    pub fn audit_log(&self, session_id: Option<&str>, category: &str, payload: Value) -> Result<()> {
        let encoded = serde_json::to_string(&payload)?;
        self.conn.execute(
            "INSERT INTO audit_events(session_id, category, payload_json, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![session_id, category, encoded, now_ms()],
        )?;
        Ok(())
    }

    // --- MCP Servers ---

    pub fn mcp_list(&self, project_id: Option<&str>) -> Result<Vec<McpServerRow>> {
        let mut out = Vec::new();
        match project_id {
            Some(pid) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, name, scope, project_id, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at
                     FROM mcp_servers
                     WHERE scope = 'global' OR project_id = ?1
                     ORDER BY scope ASC, name ASC",
                )?;
                let rows = stmt.query_map(params![pid], map_mcp_row)?;
                for r in rows {
                    out.push(r?);
                }
            }
            None => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, name, scope, project_id, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at
                     FROM mcp_servers
                     ORDER BY scope ASC, name ASC",
                )?;
                let rows = stmt.query_map([], map_mcp_row)?;
                for r in rows {
                    out.push(r?);
                }
            }
        }
        Ok(out)
    }

    pub fn mcp_get(&self, id: &str) -> Result<Option<McpServerRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, scope, project_id, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at
                 FROM mcp_servers WHERE id = ?1",
                params![id],
                map_mcp_row,
            )
            .optional()?;
        Ok(row)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn mcp_create(
        &self,
        name: &str,
        scope: &str,
        project_id: Option<&str>,
        transport: &str,
        command: Option<&str>,
        args: &[String],
        env: &serde_json::Map<String, Value>,
        url: Option<&str>,
        headers: &serde_json::Map<String, Value>,
        enabled: bool,
    ) -> Result<McpServerRow> {
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            anyhow::bail!("MCP server name is required");
        }
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let args_json = serde_json::to_string(args)?;
        let env_json = serde_json::to_string(env)?;
        let headers_json = serde_json::to_string(headers)?;
        let resolved_pid = if scope == "project" { project_id } else { None };
        self.conn.execute(
            "INSERT INTO mcp_servers(id, name, scope, project_id, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
            params![
                id,
                trimmed_name,
                scope,
                resolved_pid,
                transport,
                command,
                args_json,
                env_json,
                url,
                headers_json,
                i32::from(enabled),
                ts
            ],
        )?;
        self.mcp_get(&id)?.context("mcp server creation failed")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn mcp_update(
        &self,
        id: &str,
        name: Option<&str>,
        scope: Option<&str>,
        project_id: Option<Option<&str>>,
        transport: Option<&str>,
        command: Option<Option<&str>>,
        args: Option<&[String]>,
        env: Option<&serde_json::Map<String, Value>>,
        url: Option<Option<&str>>,
        headers: Option<&serde_json::Map<String, Value>>,
        enabled: Option<bool>,
    ) -> Result<McpServerRow> {
        let cur = self.mcp_get(id)?.context("mcp server not found")?;
        let new_name = name.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.name);
        let new_scope = scope.unwrap_or(&cur.scope);
        let new_pid = match project_id {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.project_id,
        };
        let resolved_pid = if new_scope == "project" { new_pid } else { None };
        let new_transport = transport.unwrap_or(&cur.transport);
        let new_command = match command {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.command,
        };
        let new_args = args.map(ToOwned::to_owned).unwrap_or(cur.args);
        let new_env = env.cloned().unwrap_or(cur.env);
        let new_url = match url {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.url,
        };
        let new_headers = headers.cloned().unwrap_or(cur.headers);
        let new_enabled = enabled.unwrap_or(cur.enabled);
        let ts = now_ms();

        self.conn.execute(
            "UPDATE mcp_servers
             SET name = ?1, scope = ?2, project_id = ?3, transport = ?4, command = ?5,
                 args_json = ?6, env_json = ?7, url = ?8, headers_json = ?9, enabled = ?10, updated_at = ?11
             WHERE id = ?12",
            params![
                new_name,
                new_scope,
                resolved_pid,
                new_transport,
                new_command,
                serde_json::to_string(&new_args)?,
                serde_json::to_string(&new_env)?,
                new_url,
                serde_json::to_string(&new_headers)?,
                i32::from(new_enabled),
                ts,
                id
            ],
        )?;
        self.mcp_get(id)?.context("mcp server disappeared")
    }

    pub fn mcp_delete(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM mcp_servers WHERE id = ?1", params![id])?;
        Ok(())
    }

    // --- Skill States ---

    pub fn skill_state_list(&self) -> Result<Vec<SkillStateRow>> {
        let mut stmt = self
            .conn
            .prepare("SELECT skill_key, enabled, updated_at FROM skill_states ORDER BY skill_key ASC")?;
        let rows = stmt.query_map([], |row| {
            Ok(SkillStateRow {
                skill_key: row.get(0)?,
                enabled: row.get::<_, i32>(1)? != 0,
                updated_at: row.get(2)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn skill_state_set(&self, skill_key: &str, enabled: bool) -> Result<SkillStateRow> {
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO skill_states(skill_key, enabled, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(skill_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at",
            params![skill_key, i32::from(enabled), ts],
        )?;
        Ok(SkillStateRow {
            skill_key: skill_key.to_string(),
            enabled,
            updated_at: ts,
        })
    }

    // --- Custom Subagents ---

    pub fn subagent_list(&self) -> Result<Vec<CustomSubagentRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, slug, name, description, system_prompt, model, permission_mode, enabled, created_at, updated_at
             FROM custom_subagents ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], map_subagent_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn subagent_get(&self, id: &str) -> Result<Option<CustomSubagentRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, slug, name, description, system_prompt, model, permission_mode, enabled, created_at, updated_at
                 FROM custom_subagents WHERE id = ?1",
                params![id],
                map_subagent_row,
            )
            .optional()?;
        Ok(row)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn subagent_create(
        &self,
        slug: &str,
        name: &str,
        description: &str,
        system_prompt: &str,
        model: Option<&str>,
        permission_mode: Option<&str>,
        enabled: bool,
    ) -> Result<CustomSubagentRow> {
        let clean_slug = normalize_slug(slug);
        if clean_slug.is_empty() {
            anyhow::bail!("subagent slug is required");
        }
        let clean_name = name.trim();
        if clean_name.is_empty() {
            anyhow::bail!("subagent name is required");
        }
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO custom_subagents(id, slug, name, description, system_prompt, model, permission_mode, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![
                id,
                clean_slug,
                clean_name,
                description.trim(),
                system_prompt,
                model,
                permission_mode,
                i32::from(enabled),
                ts
            ],
        )?;
        self.subagent_get(&id)?.context("subagent creation failed")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn subagent_update(
        &self,
        id: &str,
        slug: Option<&str>,
        name: Option<&str>,
        description: Option<&str>,
        system_prompt: Option<&str>,
        model: Option<Option<&str>>,
        permission_mode: Option<Option<&str>>,
        enabled: Option<bool>,
    ) -> Result<CustomSubagentRow> {
        let cur = self.subagent_get(id)?.context("subagent not found")?;
        let new_slug = match slug {
            Some(s) => {
                let c = normalize_slug(s);
                if c.is_empty() {
                    anyhow::bail!("subagent slug cannot be empty");
                }
                c
            }
            None => cur.slug,
        };
        let new_name = name.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.name);
        let new_desc = description.map(str::trim).unwrap_or(&cur.description);
        let new_prompt = system_prompt.unwrap_or(&cur.system_prompt);
        let new_model = match model {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.model,
        };
        let new_perm = match permission_mode {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.permission_mode,
        };
        let new_enabled = enabled.unwrap_or(cur.enabled);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE custom_subagents
             SET slug = ?1, name = ?2, description = ?3, system_prompt = ?4, model = ?5,
                 permission_mode = ?6, enabled = ?7, updated_at = ?8
             WHERE id = ?9",
            params![
                new_slug,
                new_name,
                new_desc,
                new_prompt,
                new_model,
                new_perm,
                i32::from(new_enabled),
                ts,
                id
            ],
        )?;
        self.subagent_get(id)?.context("subagent disappeared")
    }

    pub fn subagent_delete(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM custom_subagents WHERE id = ?1", params![id])?;
        Ok(())
    }

    // --- Project Memories ---

    pub fn memory_list(&self, project_id: &str) -> Result<Vec<ProjectMemoryRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, project_id, title, content, enabled, created_at, updated_at
             FROM project_memories WHERE project_id = ?1 ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map(params![project_id], map_memory_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn memory_get(&self, id: &str) -> Result<Option<ProjectMemoryRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, project_id, title, content, enabled, created_at, updated_at
                 FROM project_memories WHERE id = ?1",
                params![id],
                map_memory_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn memory_create(
        &self,
        project_id: &str,
        title: &str,
        content: &str,
        enabled: bool,
    ) -> Result<ProjectMemoryRow> {
        let clean_title = title.trim();
        if clean_title.is_empty() {
            anyhow::bail!("memory title is required");
        }
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO project_memories(id, project_id, title, content, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![id, project_id, clean_title, content, i32::from(enabled), ts],
        )?;
        self.memory_get(&id)?.context("memory creation failed")
    }

    pub fn memory_update(
        &self,
        id: &str,
        title: Option<&str>,
        content: Option<&str>,
        enabled: Option<bool>,
    ) -> Result<ProjectMemoryRow> {
        let cur = self.memory_get(id)?.context("memory not found")?;
        let new_title = title.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.title);
        let new_content = content.unwrap_or(&cur.content);
        let new_enabled = enabled.unwrap_or(cur.enabled);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE project_memories SET title = ?1, content = ?2, enabled = ?3, updated_at = ?4 WHERE id = ?5",
            params![new_title, new_content, i32::from(new_enabled), ts, id],
        )?;
        self.memory_get(id)?.context("memory disappeared")
    }

    pub fn memory_delete(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM project_memories WHERE id = ?1", params![id])?;
        Ok(())
    }

    // --- Plugin States ---

    pub fn plugin_state_list(&self) -> Result<Vec<PluginStateRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT plugin_id, path, enabled, updated_at FROM plugin_states ORDER BY plugin_id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(PluginStateRow {
                plugin_id: row.get(0)?,
                path: row.get(1)?,
                enabled: row.get::<_, i32>(2)? != 0,
                updated_at: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn plugin_state_upsert(
        &self,
        plugin_id: &str,
        path: &str,
        enabled: bool,
    ) -> Result<PluginStateRow> {
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO plugin_states(plugin_id, path, enabled, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(plugin_id) DO UPDATE SET path = excluded.path, enabled = excluded.enabled, updated_at = excluded.updated_at",
            params![plugin_id, path, i32::from(enabled), ts],
        )?;
        Ok(PluginStateRow {
            plugin_id: plugin_id.to_string(),
            path: path.to_string(),
            enabled,
            updated_at: ts,
        })
    }

    pub fn plugin_state_delete(&self, plugin_id: &str) -> Result<()> {
        self.conn.execute(
            "DELETE FROM plugin_states WHERE plugin_id = ?1",
            params![plugin_id],
        )?;
        Ok(())
    }

    // --- Scheduled Automations ---

    pub fn schedule_interrupt_stale_runs_on_startup(&self) -> Result<usize> {
        let ts = now_ms();
        let affected_task_ids: Vec<String> = {
            let mut stmt = self
                .conn
                .prepare("SELECT DISTINCT task_id FROM scheduled_runs WHERE status = 'running'")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            let mut ids = Vec::new();
            for row in rows {
                ids.push(row?);
            }
            ids
        };
        let count = self.conn.execute(
            "UPDATE scheduled_runs
             SET status = 'failed',
                 error_code = 'INTERRUPTED_ON_RESTART',
                 error_message = 'Interrupted when application restarted',
                 ended_at = ?1
             WHERE status = 'running'",
            params![ts],
        )?;
        for task_id in affected_task_ids {
            let _ = self.conn.execute(
                "UPDATE scheduled_tasks SET last_status = 'failed', updated_at = ?1 WHERE id = ?2",
                params![ts, task_id],
            );
        }
        Ok(count)
    }

    pub fn schedule_list(&self) -> Result<Vec<ScheduledTaskRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, project_id, prompt, schedule_kind, interval_minutes, time_of_day,
                    weekdays_json, cron_expr, session_mode, permission_mode, model_id, thought_level,
                    session_strategy, bound_session_id, enabled, next_run_at, last_run_at, last_status,
                    created_at, updated_at
             FROM scheduled_tasks
             ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map([], map_scheduled_task_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn schedule_get(&self, id: &str) -> Result<Option<ScheduledTaskRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, project_id, prompt, schedule_kind, interval_minutes, time_of_day,
                        weekdays_json, cron_expr, session_mode, permission_mode, model_id, thought_level,
                        session_strategy, bound_session_id, enabled, next_run_at, last_run_at, last_status,
                        created_at, updated_at
                 FROM scheduled_tasks WHERE id = ?1",
                params![id],
                map_scheduled_task_row,
            )
            .optional()?;
        Ok(row)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn schedule_create(
        &self,
        name: &str,
        project_id: Option<&str>,
        prompt: &str,
        schedule_kind: &str,
        interval_minutes: Option<i64>,
        time_of_day: Option<&str>,
        weekdays: &[i64],
        cron_expr: Option<&str>,
        session_mode: &str,
        permission_mode: &str,
        model_id: Option<&str>,
        thought_level: Option<&str>,
        session_strategy: &str,
        enabled: bool,
        next_run_at: Option<i64>,
    ) -> Result<ScheduledTaskRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let weekdays_json = serde_json::to_string(weekdays)?;
        self.conn.execute(
            "INSERT INTO scheduled_tasks(
                id, name, project_id, prompt, schedule_kind, interval_minutes, time_of_day,
                weekdays_json, cron_expr, session_mode, permission_mode, model_id, thought_level,
                session_strategy, bound_session_id, enabled, next_run_at, last_run_at, last_status,
                created_at, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, NULL, ?15, ?16, NULL, NULL, ?17, ?17)",
            params![
                id,
                name.trim(),
                project_id,
                prompt,
                schedule_kind,
                interval_minutes,
                time_of_day,
                weekdays_json,
                cron_expr,
                session_mode,
                permission_mode,
                model_id,
                thought_level,
                session_strategy,
                i32::from(enabled),
                next_run_at,
                ts
            ],
        )?;
        self.schedule_get(&id)?
            .context("scheduled task creation failed")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn schedule_update(
        &self,
        id: &str,
        name: Option<&str>,
        project_id: Option<Option<&str>>,
        prompt: Option<&str>,
        schedule_kind: Option<&str>,
        interval_minutes: Option<Option<i64>>,
        time_of_day: Option<Option<&str>>,
        weekdays: Option<&[i64]>,
        cron_expr: Option<Option<&str>>,
        session_mode: Option<&str>,
        permission_mode: Option<&str>,
        model_id: Option<Option<&str>>,
        thought_level: Option<Option<&str>>,
        session_strategy: Option<&str>,
        bound_session_id: Option<Option<&str>>,
        enabled: Option<bool>,
        next_run_at: Option<Option<i64>>,
        last_run_at: Option<Option<i64>>,
        last_status: Option<Option<&str>>,
    ) -> Result<ScheduledTaskRow> {
        let cur = self
            .schedule_get(id)?
            .context("scheduled task not found")?;
        let new_name = name.map(|s| s.trim().to_string()).unwrap_or(cur.name);
        let new_project_id = match project_id {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.project_id,
        };
        let new_prompt = prompt.unwrap_or(&cur.prompt).to_string();
        let new_kind = schedule_kind.unwrap_or(&cur.schedule_kind).to_string();
        let new_interval = interval_minutes.unwrap_or(cur.interval_minutes);
        let new_tod = match time_of_day {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.time_of_day,
        };
        let new_weekdays = weekdays.map(|w| w.to_vec()).unwrap_or(cur.weekdays);
        let new_weekdays_json = serde_json::to_string(&new_weekdays)?;
        let new_cron = match cron_expr {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.cron_expr,
        };
        let new_mode = session_mode.unwrap_or(&cur.session_mode).to_string();
        let new_perm = permission_mode.unwrap_or(&cur.permission_mode).to_string();
        let new_model = match model_id {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.model_id,
        };
        let new_thought = match thought_level {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.thought_level,
        };
        let new_strategy = session_strategy
            .unwrap_or(&cur.session_strategy)
            .to_string();
        let new_bound = match bound_session_id {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.bound_session_id,
        };
        let new_enabled = enabled.unwrap_or(cur.enabled);
        let new_next_run = next_run_at.unwrap_or(cur.next_run_at);
        let new_last_run = last_run_at.unwrap_or(cur.last_run_at);
        let new_last_status = match last_status {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.last_status,
        };
        let ts = now_ms();

        self.conn.execute(
            "UPDATE scheduled_tasks
             SET name = ?1, project_id = ?2, prompt = ?3, schedule_kind = ?4,
                 interval_minutes = ?5, time_of_day = ?6, weekdays_json = ?7, cron_expr = ?8,
                 session_mode = ?9, permission_mode = ?10, model_id = ?11, thought_level = ?12,
                 session_strategy = ?13, bound_session_id = ?14, enabled = ?15,
                 next_run_at = ?16, last_run_at = ?17, last_status = ?18, updated_at = ?19
             WHERE id = ?20",
            params![
                new_name,
                new_project_id,
                new_prompt,
                new_kind,
                new_interval,
                new_tod,
                new_weekdays_json,
                new_cron,
                new_mode,
                new_perm,
                new_model,
                new_thought,
                new_strategy,
                new_bound,
                i32::from(new_enabled),
                new_next_run,
                new_last_run,
                new_last_status,
                ts,
                id
            ],
        )?;
        self.schedule_get(id)?
            .context("scheduled task disappeared")
    }

    pub fn schedule_delete(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM scheduled_tasks WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn schedule_list_runs(&self, task_id: &str, limit: usize) -> Result<Vec<ScheduledRunRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, task_id, session_id, trigger_kind, status, error_code, error_message, started_at, ended_at
             FROM scheduled_runs
             WHERE task_id = ?1
             ORDER BY started_at DESC
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![task_id, limit as i64], map_scheduled_run_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn schedule_create_run(
        &self,
        task_id: &str,
        session_id: Option<&str>,
        trigger_kind: &str,
        status: &str,
        error_code: Option<&str>,
        error_message: Option<&str>,
    ) -> Result<ScheduledRunRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let ended_at = if status == "running" { None } else { Some(ts) };
        self.conn.execute(
            "INSERT INTO scheduled_runs(id, task_id, session_id, trigger_kind, status, error_code, error_message, started_at, ended_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![id, task_id, session_id, trigger_kind, status, error_code, error_message, ts, ended_at],
        )?;
        self.conn.execute(
            "UPDATE scheduled_tasks SET last_run_at = ?1, last_status = ?2, updated_at = ?1 WHERE id = ?3",
            params![ts, status, task_id],
        )?;
        self.conn
            .query_row(
                "SELECT id, task_id, session_id, trigger_kind, status, error_code, error_message, started_at, ended_at
                 FROM scheduled_runs WHERE id = ?1",
                params![id],
                map_scheduled_run_row,
            )
            .context("scheduled run creation failed")
    }

    pub fn schedule_finish_run(
        &self,
        run_id: &str,
        status: &str,
        error_code: Option<&str>,
        error_message: Option<&str>,
    ) -> Result<ScheduledRunRow> {
        let ts = now_ms();
        self.conn.execute(
            "UPDATE scheduled_runs
             SET status = ?1, error_code = ?2, error_message = ?3, ended_at = ?4
             WHERE id = ?5",
            params![status, error_code, error_message, ts, run_id],
        )?;
        let run = self
            .conn
            .query_row(
                "SELECT id, task_id, session_id, trigger_kind, status, error_code, error_message, started_at, ended_at
                 FROM scheduled_runs WHERE id = ?1",
                params![run_id],
                map_scheduled_run_row,
            )
            .context("scheduled run not found")?;
        self.conn.execute(
            "UPDATE scheduled_tasks SET last_status = ?1, updated_at = ?2 WHERE id = ?3",
            params![status, ts, run.task_id],
        )?;
        Ok(run)
    }

    // --- Orchestrator Workers (Batch 4) ---

    pub fn orchestrator_interrupt_stale_workers_on_startup(&self) -> Result<usize> {
        let ts = now_ms();
        let count = self.conn.execute(
            "UPDATE sessions SET worker_status = 'cancelled', updated_at = ?1 WHERE worker_status = 'running'",
            params![ts],
        )?;
        Ok(count)
    }

    pub fn orchestrator_list_workers(&self, parent_session_id: &str) -> Result<Vec<SessionRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived,
                    is_scheduled, scheduled_task_id, worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                    parent_session_id, worker_role, worker_status, worker_task, worker_summary,
                    import_source, import_external_id, created_at, updated_at
             FROM sessions
             WHERE parent_session_id = ?1
             ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![parent_session_id], map_session_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn orchestrator_spawn_worker(
        &self,
        parent_session_id: &str,
        role: &str,
        task: &str,
        mode: Option<&str>,
        permission_mode: Option<&str>,
        model_id: Option<&str>,
        thought_level: Option<&str>,
    ) -> Result<SessionRow> {
        let parent = self
            .session_get(parent_session_id)?
            .context("parent session not found")?;
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let trimmed_role = role.trim();
        let role_val = if trimmed_role.is_empty() {
            "Worker"
        } else {
            trimmed_role
        };
        let title = format!("[Worker] {role_val}");
        let mode_val = mode.unwrap_or("agent");
        let perm_val = permission_mode.unwrap_or(&parent.permission_mode);
        let eff_model = model_id.or(parent.model_id.as_deref());
        let eff_thought = thought_level.or(parent.thought_level.as_deref());

        self.conn.execute(
            "INSERT INTO sessions(
                id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level,
                pinned, archived, is_scheduled, scheduled_task_id,
                worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                parent_session_id, worker_role, worker_status, worker_task, worker_summary,
                created_at, updated_at
             )
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, 0, NULL, ?8, ?9, ?10, ?11, ?12, ?13, 'idle', ?14, NULL, ?15, ?15)",
            params![
                id,
                parent.project_id,
                title,
                mode_val,
                perm_val,
                eff_model,
                eff_thought,
                parent.worktree_path,
                parent.worktree_branch,
                parent.worktree_base_branch,
                parent.worktree_status,
                parent_session_id,
                role_val,
                task,
                ts
            ],
        )?;
        self.session_get(&id)?.context("worker creation failed")
    }

    pub fn orchestrator_update_worker_status(
        &self,
        session_id: &str,
        status: &str,
        summary: Option<&str>,
    ) -> Result<SessionRow> {
        let cur = self
            .session_get(session_id)?
            .context("worker session not found")?;
        let new_summary = summary
            .map(ToOwned::to_owned)
            .or(cur.worker_summary);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE sessions SET worker_status = ?1, worker_summary = ?2, updated_at = ?3 WHERE id = ?4",
            params![status, new_summary, ts, session_id],
        )?;
        self.session_get(session_id)?.context("worker disappeared")
    }

    pub fn orchestrator_summarize_to_parent(
        &self,
        parent_session_id: &str,
        worker_session_ids: Option<&[String]>,
    ) -> Result<Value> {
        let _parent = self
            .session_get(parent_session_id)?
            .context("parent session not found")?;
        let all_workers = self.orchestrator_list_workers(parent_session_id)?;
        let selected: Vec<SessionRow> = all_workers
            .into_iter()
            .filter(|w| match worker_session_ids {
                Some(ids) if !ids.is_empty() => ids.iter().any(|id| id == &w.id),
                _ => w.worker_status.as_deref() == Some("completed"),
            })
            .collect();

        if selected.is_empty() {
            anyhow::bail!("no completed workers available to summarize");
        }

        let mut sections = Vec::new();
        for w in &selected {
            let role = w.worker_role.as_deref().unwrap_or("Worker");
            let task = w.worker_task.as_deref().unwrap_or("");
            let summary = if let Some(s) = w.worker_summary.as_deref().filter(|s| !s.trim().is_empty()) {
                s.to_string()
            } else {
                // Fallback to last assistant text block from worker transcript
                let blocks = self.transcript_list(&w.id)?;
                blocks
                    .iter()
                    .rev()
                    .find(|b| b.role == "assistant" && b.kind == "text")
                    .and_then(|b| b.payload.get("text").and_then(Value::as_str))
                    .unwrap_or("(no assistant response recorded)")
                    .to_string()
            };
            sections.push(format!(
                "### Worker: {role} ({status})\n**Task**: {task}\n\n{summary}",
                status = w.worker_status.as_deref().unwrap_or("unknown")
            ));
        }

        let markdown = format!(
            "## Parallel Workers Summary ({count})\n\n{}",
            sections.join("\n\n---\n\n"),
            count = selected.len()
        );

        let block = self.transcript_append_block(
            parent_session_id,
            None,
            "system",
            "text",
            &json!({
                "text": markdown,
                "isWorkerSummary": true,
                "workerCount": selected.len(),
            }),
        )?;

        Ok(json!({
            "summaryMarkdown": markdown,
            "workerCount": selected.len(),
            "block": block,
        }))
    }

    // --- Auth Profiles (Batch 4) ---

    pub fn profile_list(&self) -> Result<Vec<AuthProfileRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
             FROM auth_profiles
             ORDER BY is_active DESC, created_at ASC",
        )?;
        let rows = stmt.query_map([], map_auth_profile_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn profile_get(&self, id: &str) -> Result<Option<AuthProfileRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
                 FROM auth_profiles WHERE id = ?1",
                params![id],
                map_auth_profile_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn profile_get_active(&self) -> Result<AuthProfileRow> {
        let active = self
            .conn
            .query_row(
                "SELECT id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
                 FROM auth_profiles WHERE is_active = 1 LIMIT 1",
                [],
                map_auth_profile_row,
            )
            .optional()?;
        if let Some(row) = active {
            return Ok(row);
        }
        let all = self.profile_list()?;
        if let Some(first) = all.into_iter().next() {
            return self.profile_activate(&first.id);
        }
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO auth_profiles(id, name, slug, auth_method, is_active, created_at, updated_at)
             VALUES ('default', 'Default', 'default', 'oauth-personal', 1, ?1, ?1)",
            params![ts],
        )?;
        self.profile_get("default")?
            .context("default auth profile missing")
    }

    pub fn profile_create(
        &self,
        name: &str,
        auth_method: &str,
        vertex_project: Option<&str>,
        vertex_location: Option<&str>,
        vertex_credentials_path: Option<&str>,
    ) -> Result<AuthProfileRow> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            anyhow::bail!("profile name cannot be empty");
        }
        let base_slug = normalize_slug(trimmed);
        let slug = if base_slug.is_empty() {
            format!("profile-{}", &Uuid::new_v4().to_string()[..6])
        } else {
            base_slug
        };
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO auth_profiles(
                id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?8)",
            params![
                id,
                trimmed,
                slug,
                auth_method,
                vertex_project,
                vertex_location,
                vertex_credentials_path,
                ts
            ],
        )?;
        self.profile_get(&id)?.context("profile creation failed")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn profile_update(
        &self,
        id: &str,
        name: Option<&str>,
        auth_method: Option<&str>,
        vertex_project: Option<Option<&str>>,
        vertex_location: Option<Option<&str>>,
        vertex_credentials_path: Option<Option<&str>>,
    ) -> Result<AuthProfileRow> {
        let cur = self.profile_get(id)?.context("auth profile not found")?;
        let new_name = name
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or(cur.name);
        let new_method = auth_method.unwrap_or(&cur.auth_method).to_string();
        let new_vproj = match vertex_project {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.vertex_project,
        };
        let new_vloc = match vertex_location {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.vertex_location,
        };
        let new_vcred = match vertex_credentials_path {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.vertex_credentials_path,
        };
        let ts = now_ms();
        self.conn.execute(
            "UPDATE auth_profiles
             SET name = ?1, auth_method = ?2, vertex_project = ?3, vertex_location = ?4,
                 vertex_credentials_path = ?5, updated_at = ?6
             WHERE id = ?7",
            params![new_name, new_method, new_vproj, new_vloc, new_vcred, ts, id],
        )?;
        if cur.is_active {
            let _ = self.config_set("authMethod", &Value::String(new_method));
        }
        self.profile_get(id)?.context("auth profile disappeared")
    }

    pub fn profile_activate(&self, id: &str) -> Result<AuthProfileRow> {
        self.with_savepoint("sp_profile_activate", || {
            let target = self.profile_get(id)?.context("auth profile not found")?;
            let ts = now_ms();
            self.conn.execute(
                "UPDATE auth_profiles SET is_active = CASE WHEN id = ?1 THEN 1 ELSE 0 END, updated_at = ?2",
                params![id, ts],
            )?;
            self.config_set("authMethod", &Value::String(target.auth_method.clone()))?;
            self.profile_get(id)?.context("auth profile disappeared")
        })
    }

    pub fn profile_delete(&self, id: &str) -> Result<()> {
        let all = self.profile_list()?;
        if all.len() <= 1 {
            anyhow::bail!("cannot delete the last remaining auth profile");
        }
        let target = all
            .iter()
            .find(|p| p.id == id)
            .context("auth profile not found")?;
        if target.is_active {
            anyhow::bail!("cannot delete the currently active auth profile; switch first");
        }
        self.conn
            .execute("DELETE FROM auth_profiles WHERE id = ?1", params![id])?;
        Ok(())
    }

    // --- Token Usage Stats (Batch 4) ---

    pub fn stats_token_usage(&self, days: i64) -> Result<TokenUsageStatsRow> {
        let clamped_days = days.clamp(1, 365);
        let cutoff_ms = now_ms() - clamped_days * 24 * 60 * 60 * 1000;

        let mut stmt = self.conn.prepare(
            "SELECT t.started_at, t.input_tokens, t.output_tokens, t.thinking_tokens,
                    COALESCE(s.model_id, 'default') AS model_id,
                    s.project_id,
                    COALESCE(p.name, 'Temporary') AS project_name
             FROM turns t
             INNER JOIN sessions s ON s.id = t.session_id
             LEFT JOIN projects p ON p.id = s.project_id
             WHERE t.started_at >= ?1
             ORDER BY t.started_at ASC",
        )?;

        let mut total_in: i64 = 0;
        let mut total_out: i64 = 0;
        let mut total_think: i64 = 0;
        let mut total_turns: i64 = 0;
        let mut total_cost: f64 = 0.0;

        let mut day_map = std::collections::BTreeMap::<String, TokenUsageDayRow>::new();
        let mut model_map = std::collections::BTreeMap::<String, TokenUsageModelRow>::new();
        let mut proj_map =
            std::collections::BTreeMap::<String, TokenUsageProjectRow>::new();

        let rows = stmt.query_map(params![cutoff_ms], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, String>(6)?,
            ))
        })?;

        for row in rows {
            let (started_at, inp, out, think, model_id, project_id, project_name) = row?;
            let cost = estimate_token_cost_usd(&model_id, inp, out, think);
            total_in += inp;
            total_out += out;
            total_think += think;
            total_turns += 1;
            total_cost += cost;

            let day_key = chrono::DateTime::from_timestamp_millis(started_at)
                .map(|dt| dt.format("%Y-%m-%d").to_string())
                .unwrap_or_else(|| "1970-01-01".to_string());
            let day_entry = day_map.entry(day_key.clone()).or_insert(TokenUsageDayRow {
                day: day_key,
                input_tokens: 0,
                output_tokens: 0,
                thinking_tokens: 0,
                turns: 0,
                estimated_cost_usd: 0.0,
            });
            day_entry.input_tokens += inp;
            day_entry.output_tokens += out;
            day_entry.thinking_tokens += think;
            day_entry.turns += 1;
            day_entry.estimated_cost_usd += cost;

            let model_entry = model_map
                .entry(model_id.clone())
                .or_insert(TokenUsageModelRow {
                    model_id,
                    input_tokens: 0,
                    output_tokens: 0,
                    thinking_tokens: 0,
                    turns: 0,
                    estimated_cost_usd: 0.0,
                });
            model_entry.input_tokens += inp;
            model_entry.output_tokens += out;
            model_entry.thinking_tokens += think;
            model_entry.turns += 1;
            model_entry.estimated_cost_usd += cost;

            let proj_key = project_id.clone().unwrap_or_else(|| "__temp__".to_string());
            let proj_entry = proj_map
                .entry(proj_key)
                .or_insert(TokenUsageProjectRow {
                    project_id,
                    project_name,
                    input_tokens: 0,
                    output_tokens: 0,
                    thinking_tokens: 0,
                    turns: 0,
                    estimated_cost_usd: 0.0,
                });
            proj_entry.input_tokens += inp;
            proj_entry.output_tokens += out;
            proj_entry.thinking_tokens += think;
            proj_entry.turns += 1;
            proj_entry.estimated_cost_usd += cost;
        }

        let mut by_model: Vec<TokenUsageModelRow> = model_map.into_values().collect();
        by_model.sort_by(|a, b| {
            (b.input_tokens + b.output_tokens + b.thinking_tokens)
                .cmp(&(a.input_tokens + a.output_tokens + a.thinking_tokens))
        });

        let mut by_project: Vec<TokenUsageProjectRow> = proj_map.into_values().collect();
        by_project.sort_by(|a, b| {
            (b.input_tokens + b.output_tokens + b.thinking_tokens)
                .cmp(&(a.input_tokens + a.output_tokens + a.thinking_tokens))
        });

        Ok(TokenUsageStatsRow {
            days: clamped_days,
            total_input_tokens: total_in,
            total_output_tokens: total_out,
            total_thinking_tokens: total_think,
            total_turns,
            estimated_cost_usd: (total_cost * 10000.0).round() / 10000.0,
            by_day: day_map.into_values().collect(),
            by_model,
            by_project,
        })
    }

    // --- Context Checkpoints (Batch 4) ---

    pub fn context_list_checkpoints(&self, session_id: &str) -> Result<Vec<ContextCheckpointRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, summary, compacted_block_count, estimated_tokens_before, estimated_tokens_after, created_at
             FROM context_checkpoints
             WHERE session_id = ?1
             ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map(params![session_id], map_context_checkpoint_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn context_create_checkpoint(
        &self,
        session_id: &str,
        summary: &str,
        compacted_block_count: i64,
        estimated_tokens_before: i64,
        estimated_tokens_after: i64,
    ) -> Result<ContextCheckpointRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO context_checkpoints(
                id, session_id, summary, compacted_block_count, estimated_tokens_before, estimated_tokens_after, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                id,
                session_id,
                summary,
                compacted_block_count,
                estimated_tokens_before,
                estimated_tokens_after,
                ts
            ],
        )?;
        self.conn
            .query_row(
                "SELECT id, session_id, summary, compacted_block_count, estimated_tokens_before, estimated_tokens_after, created_at
                 FROM context_checkpoints WHERE id = ?1",
                params![id],
                map_context_checkpoint_row,
            )
            .context("context checkpoint creation failed")
    }

    // --- FTS5 Transcript Search (Batch 5) ---

    pub fn search_transcripts(
        &self,
        query: &str,
        project_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<TranscriptSearchHitRow>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let max_rows = limit.clamp(1, 100);
        let mut results: Vec<TranscriptSearchHitRow> = Vec::new();
        let mut seen_blocks = std::collections::HashSet::<String>::new();

        // 1. Primary FTS5 MATCH query (fast inverted index, prefix search for English/ASCII)
        let fts_query = build_fts5_query(trimmed);
        let is_ascii_query = trimmed.is_ascii();
        if !fts_query.is_empty() {
            let sql = if project_id.is_some() {
                "SELECT f.block_id, f.session_id, s.title, s.project_id, p.name,
                        b.role, b.kind, snippet(transcript_fts, 0, '«', '»', '…', 24), f.content_text, b.created_at
                 FROM transcript_fts f
                 JOIN transcript_blocks b ON b.id = f.block_id
                 JOIN sessions s ON s.id = f.session_id
                 LEFT JOIN projects p ON p.id = s.project_id
                 WHERE transcript_fts MATCH ?1
                   AND s.is_scheduled = 0 AND s.parent_session_id IS NULL
                   AND s.project_id = ?2
                 ORDER BY bm25(transcript_fts), b.created_at DESC
                 LIMIT ?3"
            } else {
                "SELECT f.block_id, f.session_id, s.title, s.project_id, p.name,
                        b.role, b.kind, snippet(transcript_fts, 0, '«', '»', '…', 24), f.content_text, b.created_at
                 FROM transcript_fts f
                 JOIN transcript_blocks b ON b.id = f.block_id
                 JOIN sessions s ON s.id = f.session_id
                 LEFT JOIN projects p ON p.id = s.project_id
                 WHERE transcript_fts MATCH ?1
                   AND s.is_scheduled = 0 AND s.parent_session_id IS NULL
                 ORDER BY bm25(transcript_fts), b.created_at DESC
                 LIMIT ?2"
            };
            if let Ok(mut stmt) = self.conn.prepare(sql) {
                let mapper = |r: &rusqlite::Row<'_>| {
                    let fts_snip: String = r.get(7)?;
                    let full_content: String = r.get(8)?;
                    let snippet = if is_ascii_query {
                        fts_snip
                    } else {
                        build_like_snippet(&full_content, trimmed)
                    };
                    Ok(TranscriptSearchHitRow {
                        block_id: r.get(0)?,
                        session_id: r.get(1)?,
                        session_title: r.get(2)?,
                        project_id: r.get(3)?,
                        project_name: r.get(4)?,
                        role: r.get(5)?,
                        kind: r.get(6)?,
                        snippet,
                        created_at: r.get(9)?,
                    })
                };
                let rows_res = if let Some(pid) = project_id {
                    stmt.query_map(params![fts_query, pid, max_rows as i64], mapper)
                } else {
                    stmt.query_map(params![fts_query, max_rows as i64], mapper)
                };
                if let Ok(rows) = rows_res {
                    for hit in rows.flatten() {
                        if seen_blocks.insert(hit.block_id.clone()) {
                            results.push(hit);
                        }
                    }
                }
            }
        }

        // 2. CJK / substring fallback via parameterized LIKE on transcript_fts.content_text
        if results.len() < max_rows {
            let remaining = max_rows - results.len();
            let escaped_like = escape_like_pattern(trimmed);
            let like_pattern = format!("%{escaped_like}%");
            let sql = if project_id.is_some() {
                "SELECT f.block_id, f.session_id, s.title, s.project_id, p.name,
                        b.role, b.kind, f.content_text, b.created_at
                 FROM transcript_fts f
                 JOIN transcript_blocks b ON b.id = f.block_id
                 JOIN sessions s ON s.id = f.session_id
                 LEFT JOIN projects p ON p.id = s.project_id
                 WHERE f.content_text LIKE ?1 ESCAPE '\\'
                   AND s.is_scheduled = 0 AND s.parent_session_id IS NULL
                   AND s.project_id = ?2
                 ORDER BY b.created_at DESC
                 LIMIT ?3"
            } else {
                "SELECT f.block_id, f.session_id, s.title, s.project_id, p.name,
                        b.role, b.kind, f.content_text, b.created_at
                 FROM transcript_fts f
                 JOIN transcript_blocks b ON b.id = f.block_id
                 JOIN sessions s ON s.id = f.session_id
                 LEFT JOIN projects p ON p.id = s.project_id
                 WHERE f.content_text LIKE ?1 ESCAPE '\\'
                   AND s.is_scheduled = 0 AND s.parent_session_id IS NULL
                 ORDER BY b.created_at DESC
                 LIMIT ?2"
            };
            if let Ok(mut stmt) = self.conn.prepare(sql) {
                let mapper = |r: &rusqlite::Row<'_>| {
                    let content: String = r.get(7)?;
                    Ok(TranscriptSearchHitRow {
                        block_id: r.get(0)?,
                        session_id: r.get(1)?,
                        session_title: r.get(2)?,
                        project_id: r.get(3)?,
                        project_name: r.get(4)?,
                        role: r.get(5)?,
                        kind: r.get(6)?,
                        snippet: build_like_snippet(&content, trimmed),
                        created_at: r.get(8)?,
                    })
                };
                let fetch_limit = (remaining + seen_blocks.len()) as i64;
                let rows_res = if let Some(pid) = project_id {
                    stmt.query_map(params![like_pattern, pid, fetch_limit], mapper)
                } else {
                    stmt.query_map(params![like_pattern, fetch_limit], mapper)
                };
                if let Ok(rows) = rows_res {
                    for hit in rows.flatten() {
                        if results.len() >= max_rows {
                            break;
                        }
                        if seen_blocks.insert(hit.block_id.clone()) {
                            results.push(hit);
                        }
                    }
                }
            }
        }

        Ok(results)
    }

    // --- Notifications (Batch 5) ---

    pub fn notification_list(
        &self,
        unread_only: bool,
        limit: usize,
    ) -> Result<Vec<NotificationRow>> {
        let max_rows = limit.clamp(1, 200) as i64;
        let sql = if unread_only {
            "SELECT id, kind, title, body, session_id, read, created_at
             FROM notifications WHERE read = 0
             ORDER BY created_at DESC LIMIT ?1"
        } else {
            "SELECT id, kind, title, body, session_id, read, created_at
             FROM notifications
             ORDER BY created_at DESC LIMIT ?1"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map(params![max_rows], map_notification_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn notification_create(
        &self,
        kind: &str,
        title: &str,
        body: &str,
        session_id: Option<&str>,
    ) -> Result<NotificationRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO notifications(id, kind, title, body, session_id, read, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)",
            params![id, kind, title, body, session_id, ts],
        )?;
        self.conn
            .query_row(
                "SELECT id, kind, title, body, session_id, read, created_at
                 FROM notifications WHERE id = ?1",
                params![id],
                map_notification_row,
            )
            .context("notification creation failed")
    }

    pub fn notification_mark_read(&self, id: &str) -> Result<NotificationRow> {
        self.conn.execute(
            "UPDATE notifications SET read = 1 WHERE id = ?1",
            params![id],
        )?;
        self.conn
            .query_row(
                "SELECT id, kind, title, body, session_id, read, created_at
                 FROM notifications WHERE id = ?1",
                params![id],
                map_notification_row,
            )
            .context("notification not found")
    }

    pub fn notification_mark_all_read(&self) -> Result<usize> {
        let changed = self
            .conn
            .execute("UPDATE notifications SET read = 1 WHERE read = 0", [])?;
        Ok(changed)
    }

    pub fn notification_clear(&self) -> Result<usize> {
        let removed = self.conn.execute("DELETE FROM notifications", [])?;
        Ok(removed)
    }
}

fn extract_block_search_text(kind: &str, payload: &Value) -> String {
    let mut parts: Vec<&str> = Vec::new();
    match kind {
        "text" | "thinking" => {
            if let Some(t) = payload.get("text").and_then(Value::as_str) {
                parts.push(t);
            }
        }
        "tool_call" => {
            if let Some(t) = payload.get("title").and_then(Value::as_str) {
                parts.push(t);
            }
            if let Some(o) = payload.get("output").and_then(Value::as_str) {
                parts.push(o);
            }
        }
        "compaction" => {
            if let Some(s) = payload.get("summary").and_then(Value::as_str) {
                parts.push(s);
            }
        }
        "plan" => {
            if let Some(t) = payload.get("title").and_then(Value::as_str) {
                parts.push(t);
            }
            if let Some(md) = payload.get("planMarkdown").and_then(Value::as_str) {
                parts.push(md);
            }
        }
        "ask" => {
            if let Some(t) = payload.get("title").and_then(Value::as_str) {
                parts.push(t);
            }
            if let Some(p) = payload.get("prompt").and_then(Value::as_str) {
                parts.push(p);
            }
            if let Some(c) = payload.get("customAnswer").and_then(Value::as_str) {
                parts.push(c);
            }
        }
        "permission" => {
            if let Some(t) = payload.get("toolTitle").and_then(Value::as_str) {
                parts.push(t);
            }
        }
        _ => {
            if let Some(t) = payload.get("text").and_then(Value::as_str) {
                parts.push(t);
            }
        }
    }
    let joined = parts.join("\n");
    joined.trim().to_string()
}

fn build_fts5_query(raw: &str) -> String {
    raw.split_whitespace()
        .filter_map(|tok| {
            let cleaned: String = tok
                .chars()
                .filter(|c| !matches!(c, '"' | '*' | '(' | ')' | ':' | '^' | '+' | '-'))
                .collect();
            if cleaned.is_empty() {
                None
            } else {
                Some(format!("\"{cleaned}\"*"))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn escape_like_pattern(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

fn build_like_snippet(content: &str, needle: &str) -> String {
    let content_chars: Vec<char> = content.chars().collect();
    let lower_content: Vec<char> = content.to_lowercase().chars().collect();
    let lower_needle: Vec<char> = needle.to_lowercase().chars().collect();

    if lower_needle.is_empty() || content_chars.is_empty() {
        return content_chars.iter().take(120).collect();
    }

    // Find char index of case-insensitive match when lengths align; fallback to byte search
    let match_start_char = if lower_content.len() == content_chars.len() {
        lower_content
            .windows(lower_needle.len())
            .position(|w| w == lower_needle.as_slice())
    } else {
        content
            .to_lowercase()
            .find(&needle.to_lowercase())
            .map(|byte_idx| content[..byte_idx.min(content.len())].chars().count())
    };

    if let Some(start_c) = match_start_char {
        let end_c = (start_c + lower_needle.len()).min(content_chars.len());
        let ctx_start = start_c.saturating_sub(28);
        let ctx_end = (end_c + 48).min(content_chars.len());
        let prefix = if ctx_start > 0 { "…" } else { "" };
        let suffix = if ctx_end < content_chars.len() {
            "…"
        } else {
            ""
        };
        let before: String = content_chars[ctx_start..start_c].iter().collect();
        let matched: String = content_chars[start_c..end_c].iter().collect();
        let after: String = content_chars[end_c..ctx_end].iter().collect();
        format!("{prefix}{before}«{matched}»{after}{suffix}")
            .replace(['\r', '\n'], " ")
    } else {
        let truncated: String = content_chars.iter().take(120).collect();
        truncated.replace(['\r', '\n'], " ")
    }
}

fn estimate_token_cost_usd(model_id: &str, input: i64, output: i64, thinking: i64) -> f64 {
    let lower = model_id.to_lowercase();
    let (in_per_m, out_per_m) = if lower.contains("flash-lite") || lower.contains("lite") {
        (0.10, 0.40)
    } else if lower.contains("flash") {
        (0.30, 2.50)
    } else {
        // Default Pro / Antigravity tier estimate
        (1.25, 10.00)
    };
    let in_cost = (input.max(0) as f64 / 1_000_000.0) * in_per_m;
    let out_cost = ((output.max(0) + thinking.max(0)) as f64 / 1_000_000.0) * out_per_m;
    in_cost + out_cost
}

fn normalize_slug(raw: &str) -> String {
    raw.trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string()
}

fn normalize_project_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Ok(canon) = std::fs::canonicalize(trimmed) {
        let s = canon.to_string_lossy().to_string();
        #[cfg(windows)]
        {
            if let Some(stripped) = s.strip_prefix(r"\\?\") {
                return stripped.to_string();
            }
        }
        s
    } else {
        trimmed.to_string()
    }
}

fn map_project_root_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectRootRow> {
    Ok(ProjectRootRow {
        id: row.get(0)?,
        project_id: row.get(1)?,
        path: row.get(2)?,
        is_primary: row.get::<_, i32>(3)? != 0,
        sort_order: row.get(4)?,
        created_at: row.get(5)?,
    })
}

fn map_project_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectRow> {
    Ok(ProjectRow {
        id: row.get(0)?,
        name: row.get(1)?,
        root_path: row.get(2)?,
        pinned: row.get::<_, i32>(3)? != 0,
        archived: row.get::<_, i32>(4)? != 0,
        sort_order: row.get(5)?,
        instructions_enabled: row.get::<_, i32>(6)? != 0,
        roots: Vec::new(),
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

fn map_mcp_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<McpServerRow> {
    let args_raw: String = row.get(6)?;
    let env_raw: String = row.get(7)?;
    let headers_raw: String = row.get(9)?;
    let args: Vec<String> = serde_json::from_str(&args_raw).unwrap_or_default();
    let env: serde_json::Map<String, Value> = serde_json::from_str(&env_raw).unwrap_or_default();
    let headers: serde_json::Map<String, Value> =
        serde_json::from_str(&headers_raw).unwrap_or_default();
    Ok(McpServerRow {
        id: row.get(0)?,
        name: row.get(1)?,
        scope: row.get(2)?,
        project_id: row.get(3)?,
        transport: row.get(4)?,
        command: row.get(5)?,
        args,
        env,
        url: row.get(8)?,
        headers,
        enabled: row.get::<_, i32>(10)? != 0,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

fn map_subagent_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CustomSubagentRow> {
    Ok(CustomSubagentRow {
        id: row.get(0)?,
        slug: row.get(1)?,
        name: row.get(2)?,
        description: row.get(3)?,
        system_prompt: row.get(4)?,
        model: row.get(5)?,
        permission_mode: row.get(6)?,
        enabled: row.get::<_, i32>(7)? != 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn map_memory_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectMemoryRow> {
    Ok(ProjectMemoryRow {
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(2)?,
        content: row.get(3)?,
        enabled: row.get::<_, i32>(4)? != 0,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
    })
}

fn map_session_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SessionRow> {
    Ok(SessionRow {
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(2)?,
        acp_session_id: row.get(3)?,
        mode: row.get(4)?,
        permission_mode: row.get(5)?,
        model_id: row.get(6)?,
        thought_level: row.get(7)?,
        pinned: row.get::<_, i32>(8)? != 0,
        archived: row.get::<_, i32>(9)? != 0,
        is_scheduled: row.get::<_, i32>(10)? != 0,
        scheduled_task_id: row.get(11)?,
        worktree_path: row.get(12)?,
        worktree_branch: row.get(13)?,
        worktree_base_branch: row.get(14)?,
        worktree_status: row.get(15)?,
        parent_session_id: row.get(16)?,
        worker_role: row.get(17)?,
        worker_status: row.get(18)?,
        worker_task: row.get(19)?,
        worker_summary: row.get(20)?,
        import_source: row.get(21)?,
        import_external_id: row.get(22)?,
        created_at: row.get(23)?,
        updated_at: row.get(24)?,
    })
}

fn map_notification_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NotificationRow> {
    Ok(NotificationRow {
        id: row.get(0)?,
        kind: row.get(1)?,
        title: row.get(2)?,
        body: row.get(3)?,
        session_id: row.get(4)?,
        read: row.get::<_, i32>(5)? != 0,
        created_at: row.get(6)?,
    })
}

fn map_auth_profile_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AuthProfileRow> {
    Ok(AuthProfileRow {
        id: row.get(0)?,
        name: row.get(1)?,
        slug: row.get(2)?,
        auth_method: row.get(3)?,
        vertex_project: row.get(4)?,
        vertex_location: row.get(5)?,
        vertex_credentials_path: row.get(6)?,
        is_active: row.get::<_, i32>(7)? != 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn map_context_checkpoint_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ContextCheckpointRow> {
    Ok(ContextCheckpointRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        summary: row.get(2)?,
        compacted_block_count: row.get(3)?,
        estimated_tokens_before: row.get(4)?,
        estimated_tokens_after: row.get(5)?,
        created_at: row.get(6)?,
    })
}

fn map_scheduled_task_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ScheduledTaskRow> {
    let weekdays_raw: String = row.get(7)?;
    let weekdays: Vec<i64> = serde_json::from_str(&weekdays_raw).unwrap_or_default();
    Ok(ScheduledTaskRow {
        id: row.get(0)?,
        name: row.get(1)?,
        project_id: row.get(2)?,
        prompt: row.get(3)?,
        schedule_kind: row.get(4)?,
        interval_minutes: row.get(5)?,
        time_of_day: row.get(6)?,
        weekdays,
        cron_expr: row.get(8)?,
        session_mode: row.get(9)?,
        permission_mode: row.get(10)?,
        model_id: row.get(11)?,
        thought_level: row.get(12)?,
        session_strategy: row.get(13)?,
        bound_session_id: row.get(14)?,
        enabled: row.get::<_, i32>(15)? != 0,
        next_run_at: row.get(16)?,
        last_run_at: row.get(17)?,
        last_status: row.get(18)?,
        created_at: row.get(19)?,
        updated_at: row.get(20)?,
    })
}

fn map_scheduled_run_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ScheduledRunRow> {
    Ok(ScheduledRunRow {
        id: row.get(0)?,
        task_id: row.get(1)?,
        session_id: row.get(2)?,
        trigger_kind: row.get(3)?,
        status: row.get(4)?,
        error_code: row.get(5)?,
        error_message: row.get(6)?,
        started_at: row.get(7)?,
        ended_at: row.get(8)?,
    })
}

fn map_turn_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TurnRow> {
    Ok(TurnRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        seq: row.get(2)?,
        status: row.get(3)?,
        pre_tree_oid: row.get(4)?,
        post_tree_oid: row.get(5)?,
        input_tokens: row.get(6)?,
        output_tokens: row.get(7)?,
        thinking_tokens: row.get(8)?,
        started_at: row.get(9)?,
        ended_at: row.get(10)?,
    })
}

fn map_block_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TranscriptBlockRow> {
    let raw: String = row.get(5)?;
    let payload: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({ "raw": raw }));
    Ok(TranscriptBlockRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        role: row.get(3)?,
        kind: row.get(4)?,
        payload,
        seq: row.get(6)?,
        created_at: row.get(7)?,
    })
}

fn map_review_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ReviewSnapshotRow> {
    let raw: String = row.get(8)?;
    let diff_hunks: Vec<String> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(ReviewSnapshotRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        rel_path: row.get(3)?,
        op: row.get(4)?,
        pre_hash: row.get(5)?,
        post_hash: row.get(6)?,
        pre_blob_oid: row.get(7)?,
        diff_hunks,
        rolled_back: row.get::<_, i32>(9)? != 0,
        created_at: row.get(10)?,
    })
}

fn map_grant_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PermissionGrantRow> {
    Ok(PermissionGrantRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        scope: row.get(2)?,
        tool_key: row.get(3)?,
        decision: row.get(4)?,
        created_at: row.get(5)?,
    })
}

fn map_plan_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PlanApprovalRow> {
    Ok(PlanApprovalRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        title: row.get(3)?,
        plan_markdown: row.get(4)?,
        status: row.get(5)?,
        approved_permission_mode: row.get(6)?,
        created_at: row.get(7)?,
        resolved_at: row.get(8)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_and_crud_work() {
        let db = Database::open_in_memory().expect("open db");
        db.config_set("theme", &json!("dark")).expect("config set");
        let cfg = db.config_get_all().expect("config get");
        assert_eq!(cfg.get("theme"), Some(&json!("dark")));

        let proj = db
            .project_open_or_create("/tmp/demo-repo", Some("Demo"))
            .expect("create project");
        assert_eq!(proj.name, "Demo");

        let sess = db
            .session_create(Some(&proj.id), Some("Fix Bug"), Some("agent"), Some("ask"), None, None)
            .expect("create session");
        assert_eq!(sess.title, "Fix Bug");

        let turn = db.turn_start(&sess.id, Some("abc123")).expect("turn start");
        let block = db
            .transcript_append_block(&sess.id, Some(&turn.id), "user", "text", &json!({ "text": "hi" }))
            .expect("append block");
        assert_eq!(block.seq, 1);

        let plan = db
            .plan_create_pending(&sess.id, &turn.id, "Refactor", "## Steps")
            .expect("create plan");
        assert_eq!(plan.status, "pending");

        let interrupted = db
            .plan_interrupt_stale_on_startup()
            .expect("interrupt stale");
        assert_eq!(interrupted, 1);

        let plans = db.plan_list(&sess.id).expect("plan list");
        assert_eq!(plans[0].status, "interrupted");

        let forked = db.session_fork(&sess.id, None).expect("fork session");
        assert_ne!(forked.id, sess.id);
        assert_eq!(forked.project_id, sess.project_id);
        assert!(forked.acp_session_id.is_none());
        assert!(forked.title.contains("Fix Bug"));
        let forked_blocks = db.transcript_list(&forked.id).expect("forked blocks");
        assert_eq!(forked_blocks.len(), 1);
        assert_eq!(forked_blocks[0].payload["text"], "hi");
    }

    #[test]
    fn v1_to_v2_migration_preserves_data_and_backfills_project_roots() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("legacy.sqlite");
        {
            // Simulate an existing v1 database with one project & session
            let conn = Connection::open(&db_path).expect("raw open");
            conn.execute_batch(
                "
                CREATE TABLE projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    root_path TEXT NOT NULL UNIQUE,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    archived INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE sessions (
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
                INSERT INTO projects(id, name, root_path, pinned, archived, sort_order, created_at, updated_at)
                VALUES ('p1', 'LegacyRepo', '/tmp/legacy-repo', 1, 0, 0, 1000, 1000);
                INSERT INTO sessions(id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived, created_at, updated_at)
                VALUES ('s1', 'p1', 'Old Task', NULL, 'agent', 'ask', NULL, NULL, 0, 0, 1000, 1000);
                PRAGMA user_version = 1;
                ",
            )
            .expect("seed v1");
        }

        // Open with Database::open to trigger v1 -> v2 migration
        let db = Database::open(&db_path).expect("migrate v2");
        let projects = db.project_list(true).expect("list projects");
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].name, "LegacyRepo");
        assert!(projects[0].instructions_enabled);
        assert_eq!(projects[0].roots.len(), 1);
        assert!(projects[0].roots[0].is_primary);
        assert_eq!(projects[0].roots[0].path, "/tmp/legacy-repo");

        let sessions = db.session_list(None, true).expect("sessions survived");
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].title, "Old Task");
    }

    #[test]
    fn batch2_multiroot_mcp_subagents_and_memories_crud() {
        let db = Database::open_in_memory().expect("open db");
        let proj = db
            .project_open_or_create("/tmp/root-a", Some("MultiRepo"))
            .expect("project");
        assert_eq!(proj.roots.len(), 1);

        let proj = db.project_add_root(&proj.id, "/tmp/root-b").expect("add root");
        assert_eq!(proj.roots.len(), 2);
        let second_id = proj
            .roots
            .iter()
            .find(|r| !r.is_primary)
            .expect("secondary")
            .id
            .clone();
        let proj = db
            .project_set_primary_root(&proj.id, &second_id)
            .expect("set primary");
        assert_eq!(proj.root_path, "/tmp/root-b");

        let first_id = proj
            .roots
            .iter()
            .find(|r| !r.is_primary)
            .expect("old primary")
            .id
            .clone();
        let proj = db
            .project_remove_root(&proj.id, &first_id)
            .expect("remove secondary");
        assert_eq!(proj.roots.len(), 1);
        assert!(db.project_remove_root(&proj.id, &second_id).is_err());

        // MCP servers CRUD & scope filtering
        let empty_map = serde_json::Map::new();
        let g_mcp = db
            .mcp_create(
                "GlobalFS",
                "global",
                None,
                "stdio",
                Some("npx"),
                &["-y".to_string(), "mcp-fs".to_string()],
                &empty_map,
                None,
                &empty_map,
                true,
            )
            .expect("global mcp");
        let p_mcp = db
            .mcp_create(
                "ProjHTTP",
                "project",
                Some(&proj.id),
                "http",
                None,
                &[],
                &empty_map,
                Some("http://localhost:8080/mcp"),
                &empty_map,
                true,
            )
            .expect("project mcp");
        assert_eq!(db.mcp_list(Some(&proj.id)).expect("list").len(), 2);
        let toggled = db
            .mcp_update(&p_mcp.id, None, None, None, None, None, None, None, None, None, Some(false))
            .expect("toggle");
        assert!(!toggled.enabled);
        db.mcp_delete(&g_mcp.id).expect("delete");
        assert_eq!(db.mcp_list(None).expect("list").len(), 1);

        // Subagents CRUD & unique slug
        let sub = db
            .subagent_create(
                "Code Reviewer",
                "Code Reviewer",
                "Reviews diffs",
                "Be thorough",
                None,
                Some("ask"),
                true,
            )
            .expect("create subagent");
        assert_eq!(sub.slug, "code-reviewer");
        assert!(db
            .subagent_create("code-reviewer", "Dup", "", "", None, None, true)
            .is_err());
        let sub = db
            .subagent_update(&sub.id, None, None, None, None, None, None, Some(false))
            .expect("toggle subagent");
        assert!(!sub.enabled);
        db.subagent_delete(&sub.id).expect("delete subagent");

        // Project memories CRUD
        let mem = db
            .memory_create(&proj.id, "Build Rule", "Always run cargo clippy", true)
            .expect("create memory");
        assert_eq!(db.memory_list(&proj.id).expect("list memories").len(), 1);
        let mem = db
            .memory_update(&mem.id, Some("Build Rules"), None, Some(false))
            .expect("update memory");
        assert_eq!(mem.title, "Build Rules");
        assert!(!mem.enabled);
        db.memory_delete(&mem.id).expect("delete memory");
        assert!(db.memory_list(&proj.id).expect("empty memories").is_empty());
    }

    #[test]
    fn project_root_primary_switch_and_remove_rollback_on_conflict() {
        let db = Database::open_in_memory().expect("open db");
        let _proj_a = db
            .project_open_or_create("/tmp/shared-primary", Some("ProjectA"))
            .expect("proj A");
        let proj_b = db
            .project_open_or_create("/tmp/proj-b-primary", Some("ProjectB"))
            .expect("proj B");
        let proj_b = db
            .project_add_root(&proj_b.id, "/tmp/shared-primary")
            .expect("add shared secondary to B");

        let b_primary_id = proj_b
            .roots
            .iter()
            .find(|r| r.is_primary)
            .expect("B primary")
            .id
            .clone();
        let b_conflict_id = proj_b
            .roots
            .iter()
            .find(|r| !r.is_primary)
            .expect("B conflict root")
            .id
            .clone();

        // Attempting to promote /tmp/shared-primary as B's primary collides with ProjectA's UNIQUE root_path
        assert!(db
            .project_set_primary_root(&proj_b.id, &b_conflict_id)
            .is_err());

        // Original primary state must remain intact (no partial commit of is_primary)
        let after_switch = db
            .project_get(&proj_b.id)
            .expect("get B")
            .expect("B exists");
        assert_eq!(after_switch.root_path, "/tmp/proj-b-primary");
        assert_eq!(after_switch.roots.len(), 2);
        let primaries: Vec<&str> = after_switch
            .roots
            .iter()
            .filter(|r| r.is_primary)
            .map(|r| r.id.as_str())
            .collect();
        assert_eq!(primaries, vec![b_primary_id.as_str()]);

        // Attempting to remove B's primary would promote /tmp/shared-primary -> collides -> must roll back
        assert!(db.project_remove_root(&proj_b.id, &b_primary_id).is_err());
        let after_remove = db
            .project_get(&proj_b.id)
            .expect("get B")
            .expect("B exists");
        assert_eq!(after_remove.root_path, "/tmp/proj-b-primary");
        assert_eq!(after_remove.roots.len(), 2);
        assert!(after_remove
            .roots
            .iter()
            .any(|r| r.id == b_primary_id && r.is_primary));
    }

    #[test]
    fn v2_to_v3_migration_and_scheduled_tasks_crud() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("v2.sqlite");
        {
            let conn = Connection::open(&db_path).expect("raw open");
            conn.execute_batch(
                "
                CREATE TABLE projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    root_path TEXT NOT NULL UNIQUE,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    archived INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    instructions_enabled INTEGER NOT NULL DEFAULT 1,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE project_roots (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    path TEXT NOT NULL,
                    is_primary INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    UNIQUE(project_id, path)
                );
                CREATE TABLE sessions (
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
                INSERT INTO projects VALUES ('p1', 'RepoV2', '/tmp/v2', 0, 0, 0, 1, 100, 100);
                INSERT INTO project_roots VALUES ('r1', 'p1', '/tmp/v2', 1, 0, 100);
                INSERT INTO sessions VALUES ('s1', 'p1', 'Existing', NULL, 'agent', 'ask', NULL, NULL, 0, 0, 100, 100);
                PRAGMA user_version = 2;
                ",
            )
            .expect("seed v2");
        }

        // Open triggers v2 -> v3
        let db = Database::open(&db_path).expect("migrate v3");
        let existing = db.session_get("s1").expect("get s1").expect("s1 exists");
        assert!(!existing.is_scheduled);
        assert!(existing.worktree_path.is_none());

        // Create scheduled task & run
        let task = db
            .schedule_create(
                "Nightly Audit",
                Some("p1"),
                "Check build health",
                "daily",
                None,
                Some("09:30"),
                &[1, 3, 5],
                None,
                "agent",
                "auto",
                None,
                None,
                "new",
                true,
                Some(9_999_999_999_000),
            )
            .expect("create task");
        assert_eq!(task.name, "Nightly Audit");
        assert_eq!(task.weekdays, vec![1, 3, 5]);
        assert_eq!(db.schedule_list().expect("list").len(), 1);

        let sched_sess = db
            .session_create_extended(
                Some("p1"),
                Some("Nightly Audit"),
                Some("agent"),
                Some("auto"),
                None,
                None,
                true,
                Some(&task.id),
                None,
                None,
                None,
                None,
            )
            .expect("sched session");
        assert!(sched_sess.is_scheduled);
        assert_eq!(sched_sess.scheduled_task_id.as_deref(), Some(task.id.as_str()));

        let run = db
            .schedule_create_run(&task.id, Some(&sched_sess.id), "manual", "running", None, None)
            .expect("create run");
        assert_eq!(run.status, "running");

        // Startup stale run interruption marks running -> failed (INTERRUPTED_ON_RESTART)
        let interrupted = db
            .schedule_interrupt_stale_runs_on_startup()
            .expect("interrupt");
        assert_eq!(interrupted, 1);
        let runs = db.schedule_list_runs(&task.id, 10).expect("list runs");
        assert_eq!(runs[0].status, "failed");
        assert_eq!(runs[0].error_code.as_deref(), Some("INTERRUPTED_ON_RESTART"));

        // Re-opening is idempotent
        drop(db);
        let db2 = Database::open(&db_path).expect("reopen v3");
        assert_eq!(db2.schedule_list().expect("list v3").len(), 1);
        db2.schedule_delete(&task.id).expect("delete task");
        assert!(db2.schedule_list().expect("empty").is_empty());
    }

    #[test]
    fn v3_to_v4_migration_profiles_orchestrator_checkpoints_and_stats() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("v3.sqlite");
        {
            let conn = Connection::open(&db_path).expect("raw open");
            conn.execute_batch(
                "
                CREATE TABLE app_config (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    root_path TEXT NOT NULL UNIQUE,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    archived INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    instructions_enabled INTEGER NOT NULL DEFAULT 1,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE project_roots (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    path TEXT NOT NULL,
                    is_primary INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    UNIQUE(project_id, path)
                );
                CREATE TABLE sessions (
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
                    is_scheduled INTEGER NOT NULL DEFAULT 0,
                    scheduled_task_id TEXT NULL,
                    worktree_path TEXT NULL,
                    worktree_branch TEXT NULL,
                    worktree_base_branch TEXT NULL,
                    worktree_status TEXT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE turns (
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
                CREATE TABLE transcript_blocks (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    turn_id TEXT NULL REFERENCES turns(id) ON DELETE CASCADE,
                    role TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    created_at INTEGER NOT NULL
                );
                INSERT INTO app_config VALUES ('authMethod', '\"gemini-api-key\"', 100);
                INSERT INTO projects VALUES ('p1', 'MainRepo', '/tmp/main', 0, 0, 0, 1, 100, 100);
                INSERT INTO project_roots VALUES ('r1', 'p1', '/tmp/main', 1, 0, 100);
                INSERT INTO sessions VALUES ('s1', 'p1', 'Parent', NULL, 'agent', 'ask', 'gemini-pro', NULL, 0, 0, 0, NULL, NULL, NULL, NULL, NULL, 100, 100);
                PRAGMA user_version = 3;
                ",
            )
            .expect("seed v3");
        }

        // Open triggers v3 -> v4
        let db = Database::open(&db_path).expect("migrate v4");

        // 1. Default auth profile backfilled inheriting app_config.authMethod
        let active = db.profile_get_active().expect("active profile");
        assert_eq!(active.slug, "default");
        assert_eq!(active.auth_method, "gemini-api-key");
        assert!(active.is_active);
        assert!(db.profile_delete(&active.id).is_err());

        // Create second profile (Vertex AI), activate it, then delete old or keep
        let vertex = db
            .profile_create(
                "Vertex Prod",
                "agent-platform",
                Some("my-gcp-proj"),
                Some("us-central1"),
                Some("/etc/creds.json"),
            )
            .expect("create vertex profile");
        assert_eq!(vertex.slug, "vertex-prod");
        let switched = db.profile_activate(&vertex.id).expect("activate vertex");
        assert!(switched.is_active);
        assert!(db.profile_delete(&vertex.id).is_err()); // cannot delete active
        db.profile_activate("default").expect("switch back");
        db.profile_delete(&vertex.id).expect("delete inactive");

        // 2. Orchestrator workers spawn, status update, summarize to parent
        let w1 = db
            .orchestrator_spawn_worker("s1", "Backend Auditor", "Audit Rust SQLite", None, Some("auto"), Some("gemini-flash"), None)
            .expect("spawn w1");
        assert_eq!(w1.parent_session_id.as_deref(), Some("s1"));
        assert_eq!(w1.project_id.as_deref(), Some("p1"));
        assert_eq!(w1.worker_status.as_deref(), Some("idle"));

        let w1 = db
            .orchestrator_update_worker_status(&w1.id, "completed", Some("All migrations look clean."))
            .expect("complete w1");
        assert_eq!(w1.worker_status.as_deref(), Some("completed"));
        assert_eq!(db.orchestrator_list_workers("s1").expect("list workers").len(), 1);

        let sum = db
            .orchestrator_summarize_to_parent("s1", None)
            .expect("summarize");
        assert_eq!(sum["workerCount"], 1);
        assert!(sum["summaryMarkdown"]
            .as_str()
            .unwrap_or("")
            .contains("All migrations look clean."));

        // 3. Context checkpoints CRUD
        let cp = db
            .context_create_checkpoint("s1", "Summary of prior 10 turns", 20, 12000, 1500)
            .expect("create checkpoint");
        assert_eq!(cp.compacted_block_count, 20);
        let cps = db.context_list_checkpoints("s1").expect("list checkpoints");
        assert_eq!(cps.len(), 1);
        assert_eq!(cps[0].estimated_tokens_after, 1500);

        // 4. Token usage stats aggregation
        let t1 = db.turn_start("s1", None).expect("start turn");
        db.turn_finish(&t1.id, "completed", None, 10000, 2000, 1000)
            .expect("finish turn");
        let stats = db.stats_token_usage(30).expect("token stats");
        assert_eq!(stats.total_turns, 1);
        assert_eq!(stats.total_input_tokens, 10000);
        assert_eq!(stats.total_output_tokens, 2000);
        assert_eq!(stats.total_thinking_tokens, 1000);
        assert!(stats.estimated_cost_usd > 0.0);
        assert_eq!(stats.by_model.len(), 1);
        assert_eq!(stats.by_model[0].model_id, "gemini-pro");
        assert_eq!(stats.by_project.len(), 1);
        assert_eq!(stats.by_project[0].project_name, "MainRepo");
    }

    #[test]
    fn v4_to_v5_migration_fts5_branch_truncate_import_dedupe_and_notifications() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("v4.sqlite");
        {
            // Open fresh DB first to initialize v4-equivalent schema, then downgrade version to 4
            // by building an authentic v4 database manually
            let conn = Connection::open(&db_path).expect("raw open");
            conn.execute_batch(
                "
                CREATE TABLE app_config (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
                CREATE TABLE projects (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL UNIQUE,
                    pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0, instructions_enabled INTEGER NOT NULL DEFAULT 1,
                    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                );
                CREATE TABLE project_roots (
                    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    path TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL, UNIQUE(project_id, path)
                );
                CREATE TABLE sessions (
                    id TEXT PRIMARY KEY, project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
                    title TEXT NOT NULL, acp_session_id TEXT NULL, mode TEXT NOT NULL DEFAULT 'agent',
                    permission_mode TEXT NOT NULL DEFAULT 'ask', model_id TEXT NULL, thought_level TEXT NULL,
                    pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
                    is_scheduled INTEGER NOT NULL DEFAULT 0, scheduled_task_id TEXT NULL,
                    worktree_path TEXT NULL, worktree_branch TEXT NULL, worktree_base_branch TEXT NULL, worktree_status TEXT NULL,
                    parent_session_id TEXT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    worker_role TEXT NULL, worker_status TEXT NULL, worker_task TEXT NULL, worker_summary TEXT NULL,
                    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                );
                CREATE TABLE turns (
                    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    seq INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'running',
                    pre_tree_oid TEXT NULL, post_tree_oid TEXT NULL,
                    input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, thinking_tokens INTEGER NOT NULL DEFAULT 0,
                    started_at INTEGER NOT NULL, ended_at INTEGER NULL
                );
                CREATE TABLE transcript_blocks (
                    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    turn_id TEXT NULL REFERENCES turns(id) ON DELETE CASCADE,
                    role TEXT NOT NULL, kind TEXT NOT NULL, payload_json TEXT NOT NULL,
                    seq INTEGER NOT NULL, created_at INTEGER NOT NULL
                );
                INSERT INTO projects VALUES ('p1', 'AlphaProj', '/tmp/alpha', 0, 0, 0, 1, 100, 100);
                INSERT INTO project_roots VALUES ('r1', 'p1', '/tmp/alpha', 1, 0, 100);
                INSERT INTO sessions VALUES ('s1', 'p1', 'Alpha Chat', 'acp-old', 'agent', 'ask', NULL, NULL, 0, 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 100, 100);
                INSERT INTO turns VALUES ('t1', 's1', 1, 'completed', NULL, NULL, 10, 20, 0, 100, 150);
                INSERT INTO transcript_blocks VALUES ('b1', 's1', 't1', 'user', 'text', '{\"text\":\"How to optimize Rust SQLite FTS5 全文搜索性能？\"}', 1, 101);
                INSERT INTO transcript_blocks VALUES ('b2', 's1', 't1', 'assistant', 'text', '{\"text\":\"Use unicode61 tokenizer and parameterized LIKE fallback for CJK.\"}', 2, 102);
                PRAGMA user_version = 4;
                ",
            )
            .expect("seed v4");
        }

        // Open triggers v4 -> v5 migration & FTS5 backfill
        let db = Database::open(&db_path).expect("migrate v5");

        // 1. FTS5 search works for both English words and Chinese substrings on backfilled data
        let en_hits = db.search_transcripts("unicode61", None, 10).expect("en search");
        assert_eq!(en_hits.len(), 1);
        assert_eq!(en_hits[0].block_id, "b2");
        assert_eq!(en_hits[0].project_name.as_deref(), Some("AlphaProj"));
        assert!(en_hits[0].snippet.contains("unicode61"));

        let zh_hits = db.search_transcripts("全文搜索", None, 10).expect("zh search");
        assert_eq!(zh_hits.len(), 1);
        assert_eq!(zh_hits[0].block_id, "b1");
        assert!(zh_hits[0].snippet.contains("«全文搜索»"));

        // 2. Append turn 2, then branchAndTruncate from turn 2's user block
        let t2 = db.turn_start("s1", None).expect("t2");
        let b3 = db
            .transcript_append_block("s1", Some(&t2.id), "user", "text", &json!({ "text": "Second question draft" }))
            .expect("b3");
        db.transcript_append_block("s1", Some(&t2.id), "assistant", "text", &json!({ "text": "Second answer original" }))
            .expect("b4");
        db.turn_finish(&t2.id, "completed", None, 5, 5, 0).expect("finish t2");

        let (updated, branch) = db
            .session_branch_and_truncate("s1", Some(&b3.id), None, Some("Alpha Chat (Before edit)"))
            .expect("branch and truncate");
        assert!(updated.acp_session_id.is_none());
        assert_eq!(branch.title, "Alpha Chat (Before edit)");
        assert_eq!(db.transcript_list("s1").expect("curr blocks").len(), 2);
        assert_eq!(db.turn_list("s1").expect("curr turns").len(), 1);
        assert_eq!(db.transcript_list(&branch.id).expect("branch blocks").len(), 4);
        assert_eq!(db.turn_list(&branch.id).expect("branch turns").len(), 2);

        // 3. Import create + deduplication
        let imported_blocks = vec![
            ImportedBlockInput {
                role: "user".to_string(),
                kind: "text".to_string(),
                payload: json!({ "text": "Hello from Claude Code import" }),
                created_at: Some(500),
            },
            ImportedBlockInput {
                role: "assistant".to_string(),
                kind: "text".to_string(),
                payload: json!({ "text": "Imported reply" }),
                created_at: Some(501),
            },
        ];
        let (imp1, skipped1) = db
            .session_import_create(Some("p1"), "Claude Import", "claude-code", "ext-123", Some(500), &imported_blocks)
            .expect("import 1");
        assert!(!skipped1);
        assert_eq!(imp1.import_source.as_deref(), Some("claude-code"));
        assert_eq!(imp1.import_external_id.as_deref(), Some("ext-123"));

        let (imp2, skipped2) = db
            .session_import_create(Some("p1"), "Claude Import", "claude-code", "ext-123", Some(500), &imported_blocks)
            .expect("import 2 dedupe");
        assert!(skipped2);
        assert_eq!(imp1.id, imp2.id);

        // Imported blocks are searchable via FTS5 immediately
        let imp_hits = db.search_transcripts("Claude Code import", None, 10).expect("imp search");
        assert_eq!(imp_hits.len(), 1);
        assert_eq!(imp_hits[0].session_id, imp1.id);

        // 4. Notifications CRUD
        let n1 = db
            .notification_create("turn_completed", "Task Done", "Finished build", Some("s1"))
            .expect("n1");
        let n2 = db
            .notification_create("permission_request", "Approval Needed", "Run command", Some("s1"))
            .expect("n2");
        assert!(!n1.read);
        assert_eq!(db.notification_list(true, 20).expect("unread").len(), 2);
        let n1_read = db.notification_mark_read(&n1.id).expect("mark read");
        assert!(n1_read.read);
        assert_eq!(db.notification_list(true, 20).expect("unread 1").len(), 1);
        let marked = db.notification_mark_all_read().expect("mark all");
        assert_eq!(marked, 1);
        assert!(db.notification_list(true, 20).expect("unread 0").is_empty());
        assert_eq!(db.notification_list(false, 20).expect("all 2").len(), 2);
        assert_eq!(n2.kind, "permission_request");
        let cleared = db.notification_clear().expect("clear");
        assert_eq!(cleared, 2);
        assert!(db.notification_list(false, 20).expect("empty").is_empty());
    }
}
