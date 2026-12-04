use crate::audit::{redact_json_value, redact_sensitive_text};
use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use uuid::Uuid;

const CURRENT_SCHEMA_VERSION: i32 = 15;

fn table_exists(tx: &rusqlite::Transaction<'_>, table: &str) -> Result<bool> {
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
        params![table],
        |row| row.get(0),
    )?;
    Ok(exists)
}

fn table_has_column(tx: &rusqlite::Transaction<'_>, table: &str, col: &str) -> Result<bool> {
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

fn add_column_if_missing(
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
pub struct PluginReviewRow {
    pub plugin_id: String,
    pub rating: i64,
    pub notes: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogRow {
    pub id: String,
    pub category: String,
    pub action: String,
    pub actor: String,
    pub session_id: Option<String>,
    pub summary: String,
    pub detail: Value,
    pub severity: String,
    pub created_at: i64,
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
pub struct RemoteHostRow {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: i64,
    pub username: String,
    pub auth_kind: String,
    pub identity_file: Option<String>,
    pub remote_base_path: String,
    pub last_probe_ok: Option<bool>,
    pub last_probe_os: Option<String>,
    pub last_probe_agy_version: Option<String>,
    pub last_probed_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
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
    pub remote_host_id: Option<String>,
    pub remote_path: Option<String>,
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
    pub fast_mode: bool,
    pub title_source: String,
    pub custom_mode_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forked_from_session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forked_from_turn_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue_ref: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backend_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueTriggerRow {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub provider: String,
    pub enabled: bool,
    pub label_filter: Vec<String>,
    pub assignee_filter: Option<String>,
    pub state_filter: String,
    pub poll_interval_seconds: i64,
    pub max_concurrent_runs: i64,
    pub backend_id: Option<String>,
    pub model_id: Option<String>,
    pub auto_run_checks: bool,
    pub auto_create_draft_pr: bool,
    pub prompt_template: Option<String>,
    pub last_polled_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueTriggerRunRow {
    pub id: String,
    pub trigger_id: String,
    pub project_id: String,
    pub provider: String,
    pub issue_key: String,
    pub issue_title: String,
    pub issue_url: String,
    pub session_id: Option<String>,
    pub worktree_path: Option<String>,
    pub branch_name: Option<String>,
    pub status: String,
    pub pr_url: Option<String>,
    pub pr_number: Option<i64>,
    pub checks_status: Option<String>,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default)]
pub struct CreateIssueTriggerInput {
    pub project_id: String,
    pub name: String,
    pub provider: String,
    pub enabled: Option<bool>,
    pub label_filter: Option<Vec<String>>,
    pub assignee_filter: Option<String>,
    pub state_filter: Option<String>,
    pub poll_interval_seconds: Option<i64>,
    pub max_concurrent_runs: Option<i64>,
    pub backend_id: Option<String>,
    pub model_id: Option<String>,
    pub auto_run_checks: Option<bool>,
    pub auto_create_draft_pr: Option<bool>,
    pub prompt_template: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateIssueTriggerInput {
    pub name: Option<String>,
    pub provider: Option<String>,
    pub enabled: Option<bool>,
    pub label_filter: Option<Vec<String>>,
    pub assignee_filter: Option<Option<String>>,
    pub state_filter: Option<String>,
    pub poll_interval_seconds: Option<i64>,
    pub max_concurrent_runs: Option<i64>,
    pub backend_id: Option<Option<String>>,
    pub model_id: Option<Option<String>>,
    pub auto_run_checks: Option<bool>,
    pub auto_create_draft_pr: Option<bool>,
    pub prompt_template: Option<Option<String>>,
    pub last_polled_at: Option<Option<i64>>,
}

#[derive(Debug, Clone, Default)]
pub struct CreateIssueTriggerRunInput {
    pub trigger_id: String,
    pub project_id: String,
    pub provider: String,
    pub issue_key: String,
    pub issue_title: String,
    pub issue_url: String,
    pub session_id: Option<String>,
    pub worktree_path: Option<String>,
    pub branch_name: Option<String>,
    pub status: Option<String>,
    pub pr_url: Option<String>,
    pub pr_number: Option<i64>,
    pub checks_status: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateIssueTriggerRunInput {
    pub issue_title: Option<String>,
    pub issue_url: Option<String>,
    pub session_id: Option<Option<String>>,
    pub worktree_path: Option<Option<String>>,
    pub branch_name: Option<Option<String>>,
    pub status: Option<String>,
    pub pr_url: Option<Option<String>>,
    pub pr_number: Option<Option<i64>>,
    pub checks_status: Option<Option<String>>,
    pub last_error: Option<Option<String>>,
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
    pub cached_read_tokens: i64,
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
    pub cached_read_tokens: i64,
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
    pub cached_read_tokens: i64,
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
    pub total_cached_read_tokens: i64,
    pub total_turns: i64,
    pub estimated_cost_usd: f64,
    pub by_day: Vec<TokenUsageDayRow>,
    pub by_model: Vec<TokenUsageModelRow>,
    pub by_project: Vec<TokenUsageProjectRow>,
    pub earliest_cached_turn_at: Option<i64>,
    pub acp_session_model_map: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindowSummaryRow {
    pub window_hours: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub thinking_tokens: i64,
    pub total_tokens: i64,
    pub turns: i64,
    pub estimated_cost_usd: f64,
    pub oldest_turn_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaModelGroupUsageRow {
    pub group: String,
    pub label: String,
    pub tokens_5h: i64,
    pub turns_5h: i64,
    pub tokens_24h: i64,
    pub turns_24h: i64,
    pub tokens_7d: i64,
    pub turns_7d: i64,
    pub estimated_cost_7d_usd: f64,
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaSummaryStatsRow {
    pub window_5h: QuotaWindowSummaryRow,
    pub window_24h: QuotaWindowSummaryRow,
    pub window_7d: QuotaWindowSummaryRow,
    pub by_model_group: Vec<QuotaModelGroupUsageRow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scoped_backend_id: Option<String>,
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
    pub cached_read_tokens: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ttft_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_decode_ms: Option<i64>,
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
pub struct TranscriptPageResult {
    pub blocks: Vec<TranscriptBlockRow>,
    pub total_count: i64,
    pub has_more: bool,
    pub oldest_seq: Option<i64>,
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
pub struct PermissionRuleRow {
    pub id: String,
    pub scope: String,
    pub project_id: Option<String>,
    pub effect: String,
    pub tool_kind: String,
    pub pattern: String,
    pub description: Option<String>,
    pub enabled: bool,
    pub priority: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct PermissionRuleUpsertInput<'a> {
    pub id: Option<&'a str>,
    pub scope: &'a str,
    pub project_id: Option<&'a str>,
    pub effect: &'a str,
    pub tool_kind: &'a str,
    pub pattern: &'a str,
    pub description: Option<&'a str>,
    pub enabled: Option<bool>,
    pub priority: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanApprovalRow {
    pub id: String,
    pub session_id: String,
    pub turn_id: String,
    pub kind: String,
    pub version: i64,
    pub title: String,
    pub plan_markdown: String,
    pub status: String,
    pub approved_permission_mode: Option<String>,
    pub artifact_rel_path: Option<String>,
    pub artifact_sha256: Option<String>,
    pub execution_state: Option<String>,
    pub created_at: i64,
    pub resolved_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomModeRow {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub system_prompt: String,
    pub default_max_turns: i64,
    pub default_max_tokens: i64,
    pub permission_mode: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModeRunRow {
    pub id: String,
    pub session_id: String,
    pub mode_id: String,
    pub input: String,
    pub stage_id: String,
    pub state: String,
    pub wait_reason: Option<String>,
    pub rounds_completed: i64,
    pub max_turns: i64,
    pub tokens_used: i64,
    pub max_tokens: i64,
    pub elapsed_ms: i64,
    pub active_since_ms: Option<i64>,
    pub completion_report: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTodoRow {
    pub id: String,
    pub session_id: String,
    pub content: String,
    pub status: String,
    pub priority: String,
    pub sort_order: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoInput {
    pub id: Option<String>,
    pub content: String,
    pub status: Option<String>,
    pub priority: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactRow {
    pub session_id: String,
    pub path: String,
    pub op: String,
    pub turn_id: Option<String>,
    pub updated_at: i64,
}

pub struct Database {
    conn: Connection,
    read_only: bool,
}

impl Drop for Database {
    fn drop(&mut self) {
        if !self.read_only {
            let _ = self.conn.execute_batch("PRAGMA optimize;");
        }
    }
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

    /// Opens a dedicated read-only WAL connection (`PRAGMA query_only = ON`) so concurrent
    /// read RPCs (`session.get`, `transcript.list`, `permission.evaluate`) never queue behind
    /// the global writer mutex.
    pub fn open_readonly(path: &Path) -> Result<Self> {
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let conn = Connection::open_with_flags(path, flags)
            .with_context(|| format!("failed to open readonly sqlite db {}", path.display()))?;
        conn.execute_batch(
            "
            PRAGMA query_only = ON;
            PRAGMA busy_timeout = 5000;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -16000;
            PRAGMA mmap_size = 134217728;
            ",
        )?;
        Ok(Self {
            conn,
            read_only: true,
        })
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
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -16000;
            PRAGMA mmap_size = 134217728;
            ",
        )?;
        let mut db = Self {
            conn,
            read_only: false,
        };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&mut self) -> Result<()> {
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
            "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path
             FROM projects ORDER BY pinned DESC, sort_order ASC, updated_at DESC"
        } else {
            "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path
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
                "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path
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

    pub fn project_bind_remote(
        &self,
        remote_host_id: &str,
        remote_path: &str,
        name: Option<&str>,
    ) -> Result<ProjectRow> {
        let host = self
            .remote_host_get(remote_host_id)?
            .context("remote host not found")?;
        let clean_remote_path = remote_path.trim().to_string();
        if clean_remote_path.is_empty() {
            anyhow::bail!("remote path is required");
        }
        let synthetic_root = format!("ssh://{}@{}:{}{}", host.username, host.host, host.port, if clean_remote_path.starts_with('/') { clean_remote_path.clone() } else { format!("/{clean_remote_path}") });
        if let Some(existing) = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path
                 FROM projects WHERE root_path = ?1",
                params![synthetic_root],
                map_project_row,
            )
            .optional()?
        {
            let ts = now_ms();
            self.conn.execute(
                "UPDATE projects SET archived = 0, remote_host_id = ?1, remote_path = ?2, updated_at = ?3 WHERE id = ?4",
                params![remote_host_id, clean_remote_path, ts, existing.id],
            )?;
            return self.project_get(&existing.id)?.context("project disappeared");
        }

        let id = Uuid::new_v4().to_string();
        let derived_name = name
            .filter(|s| !s.trim().is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| {
                let leaf = clean_remote_path
                    .trim_end_matches('/')
                    .rsplit('/')
                    .next()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("remote");
                format!("{} ({})", leaf, host.name)
            });
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO projects(id, name, root_path, pinned, archived, sort_order, instructions_enabled, remote_host_id, remote_path, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, 0, 0, 1, ?4, ?5, ?6, ?6)",
            params![id, derived_name, synthetic_root, remote_host_id, clean_remote_path, ts],
        )?;
        let root_id = Uuid::new_v4().to_string();
        self.conn.execute(
            "INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
             VALUES (?1, ?2, ?3, 1, 0, ?4)",
            params![root_id, id, synthetic_root, ts],
        )?;
        self.project_get(&id)?.context("failed to load remote project")
    }

    pub fn project_get(&self, id: &str) -> Result<Option<ProjectRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path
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

    pub fn project_delete(&self, id: &str) -> Result<()> {
        self.with_savepoint("sp_project_delete", || {
            let changed = self
                .conn
                .execute("DELETE FROM projects WHERE id = ?1", params![id])?;
            if changed == 0 {
                anyhow::bail!("project not found: {id}");
            }
            self.conn.execute(
                "DELETE FROM issue_trigger_runs
                 WHERE project_id = ?1
                    OR trigger_id IN (SELECT id FROM issue_triggers WHERE project_id = ?1)",
                params![id],
            )?;
            self.conn.execute(
                "DELETE FROM issue_triggers WHERE project_id = ?1",
                params![id],
            )?;
            Ok(())
        })
    }

    pub fn plugin_review_list(&self) -> Result<Vec<PluginReviewRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT plugin_id, rating, notes, updated_at FROM plugin_reviews ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(PluginReviewRow {
                plugin_id: row.get(0)?,
                rating: row.get(1)?,
                notes: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn plugin_review_upsert(
        &self,
        plugin_id: &str,
        rating: i64,
        notes: &str,
    ) -> Result<PluginReviewRow> {
        let clean_id = plugin_id.trim();
        if clean_id.is_empty() {
            anyhow::bail!("pluginId is required");
        }
        let clamped_rating = rating.clamp(0, 5);
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO plugin_reviews(plugin_id, rating, notes, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(plugin_id) DO UPDATE SET rating = excluded.rating, notes = excluded.notes, updated_at = excluded.updated_at",
            params![clean_id, clamped_rating, notes, ts],
        )?;
        Ok(PluginReviewRow {
            plugin_id: clean_id.to_string(),
            rating: clamped_rating,
            notes: notes.to_string(),
            updated_at: ts,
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
                    import_source, import_external_id, fast_mode, title_source, custom_mode_id, forked_from_session_id, forked_from_turn_id, issue_ref_json, backend_id, created_at, updated_at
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
        backend_id: Option<&str>,
    ) -> Result<SessionRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let title_val = title
            .filter(|t| !t.trim().is_empty())
            .unwrap_or("New Session");
        let mode_val = mode.unwrap_or("agent");
        let perm_val = permission_mode.unwrap_or("ask");
        let backend_val = backend_id.map(str::trim).filter(|s| !s.is_empty());

        self.conn.execute(
            "INSERT INTO sessions(
                id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level,
                pinned, archived, is_scheduled, scheduled_task_id,
                worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                backend_id, created_at, updated_at
             )
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)",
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
                backend_val,
                ts
            ],
        )?;
        self.session_get(&id)?.context("session creation failed")
    }

    pub fn session_attach_worker_lineage(
        &self,
        session_id: &str,
        parent_session_id: &str,
        worker_role: Option<&str>,
        worker_task: Option<&str>,
    ) -> Result<SessionRow> {
        let trimmed_parent = parent_session_id.trim();
        if trimmed_parent.is_empty() || trimmed_parent == session_id {
            anyhow::bail!("invalid parent_session_id");
        }
        if self.session_get(trimmed_parent)?.is_none() {
            anyhow::bail!("parent session not found");
        }
        let role_val = worker_role
            .map(str::trim)
            .filter(|r| !r.is_empty())
            .unwrap_or("Worker");
        let ts = now_ms();
        self.conn.execute(
            "UPDATE sessions
             SET parent_session_id = ?1, worker_role = ?2, worker_status = 'idle', worker_task = ?3, updated_at = ?4
             WHERE id = ?5",
            params![trimmed_parent, role_val, worker_task, ts, session_id],
        )?;
        self.session_get(session_id)?.context("session disappeared")
    }

    pub fn session_get(&self, id: &str) -> Result<Option<SessionRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived,
                        is_scheduled, scheduled_task_id, worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                        parent_session_id, worker_role, worker_status, worker_task, worker_summary,
                        import_source, import_external_id, fast_mode, title_source, custom_mode_id, forked_from_session_id, forked_from_turn_id, issue_ref_json, backend_id, created_at, updated_at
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
        fast_mode: Option<bool>,
        title_source: Option<&str>,
        custom_mode_id: Option<Option<&str>>,
        backend_id: Option<Option<&str>>,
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
        let new_fast = fast_mode.unwrap_or(current.fast_mode);
        let new_title_source = title_source.unwrap_or(&current.title_source);
        let new_custom_mode = match custom_mode_id {
            Some(v) => v.map(ToOwned::to_owned),
            None => current.custom_mode_id,
        };
        let new_backend_id = match backend_id {
            Some(v) => v
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            None => current.backend_id,
        };
        let ts = now_ms();

        self.conn.execute(
            "UPDATE sessions
             SET title = ?1, acp_session_id = ?2, mode = ?3, permission_mode = ?4,
                 model_id = ?5, thought_level = ?6, pinned = ?7, archived = ?8,
                 fast_mode = ?9, title_source = ?10, custom_mode_id = ?11, backend_id = ?12, updated_at = ?13
             WHERE id = ?14",
            params![
                new_title,
                new_acp,
                new_mode,
                new_perm,
                new_model,
                new_thought,
                i32::from(new_pinned),
                i32::from(new_archived),
                i32::from(new_fast),
                new_title_source,
                new_custom_mode,
                new_backend_id,
                ts,
                id
            ],
        )?;
        if new_archived {
            self.permission_clear_session_grants(id)?;
        }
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
            "INSERT INTO sessions(id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived, backend_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, ?8, ?9, ?9)",
            params![
                new_id,
                source.project_id,
                new_title,
                source.mode,
                source.permission_mode,
                source.model_id,
                source.thought_level,
                source.backend_id,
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
                "INSERT INTO turns(id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, cached_read_tokens, ttft_ms, active_decode_ms, started_at, ended_at)
                 VALUES (?1, ?2, ?3, ?4, NULL, NULL, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    forked_turn_id,
                    new_id,
                    turn.seq,
                    status,
                    turn.input_tokens,
                    turn.output_tokens,
                    turn.thinking_tokens,
                    turn.cached_read_tokens,
                    turn.ttft_ms,
                    turn.active_decode_ms,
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
            self.fts_insert_block(&forked_block_id, &new_id, &block.kind, &block.payload);
        }

        self.session_get(&new_id)?
            .context("forked session disappeared")
    }

    /// Forks a session cleanly at a specific historical turn (inclusive) without mutating the
    /// source session. Copies turns (`seq <= target_turn.seq`), transcript blocks, and review
    /// snapshots, resets `acp_session_id = NULL` so the next prompt replays truncated history,
    /// and optionally binds the fork to a dedicated Git worktree.
    #[allow(clippy::too_many_arguments)]
    pub fn session_fork_at_turn(
        &self,
        source_id: &str,
        turn_id: &str,
        title: Option<&str>,
        worktree_path: Option<&str>,
        worktree_branch: Option<&str>,
        worktree_base_branch: Option<&str>,
    ) -> Result<SessionRow> {
        self.with_savepoint("session_fork_at_turn", || {
            let source = self
                .session_get(source_id)?
                .context("source session not found")?;
            let target_turn_seq: i64 = self
                .conn
                .query_row(
                    "SELECT seq FROM turns WHERE id = ?1 AND session_id = ?2",
                    params![turn_id, source_id],
                    |r| r.get(0),
                )
                .optional()?
                .context("target turn not found in source session")?;

            let new_id = Uuid::new_v4().to_string();
            let ts = now_ms();
            let new_title = title
                .filter(|t| !t.trim().is_empty())
                .map(|t| t.trim().to_string())
                .unwrap_or_else(|| format!("{} (Fork #{})", source.title, target_turn_seq));

            let has_wt = worktree_path
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .is_some();
            let wt_status = if has_wt { Some("active") } else { None };
            let issue_ref_json = source
                .issue_ref
                .as_ref()
                .and_then(|v| serde_json::to_string(v).ok());

            self.conn.execute(
                "INSERT INTO sessions(
                    id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level,
                    pinned, archived, worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                    fast_mode, title_source, custom_mode_id,
                    forked_from_session_id, forked_from_turn_id, issue_ref_json, backend_id, created_at, updated_at
                 )
                 VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, ?8, ?9, ?10, ?11, ?12, 'user', ?13, ?14, ?15, ?16, ?17, ?18, ?18)",
                params![
                    new_id,
                    source.project_id,
                    new_title,
                    source.mode,
                    source.permission_mode,
                    source.model_id,
                    source.thought_level,
                    worktree_path,
                    worktree_branch,
                    worktree_base_branch,
                    wt_status,
                    i32::from(source.fast_mode),
                    source.custom_mode_id,
                    source_id,
                    turn_id,
                    issue_ref_json,
                    source.backend_id,
                    ts
                ],
            )?;

            let source_turns = self.turn_list(source_id)?;
            let mut turn_id_map = std::collections::HashMap::<String, String>::new();
            let mut included_turn_ids = std::collections::HashSet::<String>::new();
            for turn in source_turns {
                if turn.seq > target_turn_seq {
                    continue;
                }
                let forked_turn_id = Uuid::new_v4().to_string();
                let status = if turn.status == "running" {
                    "completed"
                } else {
                    turn.status.as_str()
                };
                self.conn.execute(
                    "INSERT INTO turns(id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, cached_read_tokens, ttft_ms, active_decode_ms, started_at, ended_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                    params![
                        forked_turn_id,
                        new_id,
                        turn.seq,
                        status,
                        turn.pre_tree_oid,
                        turn.post_tree_oid,
                        turn.input_tokens,
                        turn.output_tokens,
                        turn.thinking_tokens,
                        turn.cached_read_tokens,
                        turn.ttft_ms,
                        turn.active_decode_ms,
                        turn.started_at,
                        turn.ended_at
                    ],
                )?;
                included_turn_ids.insert(turn.id.clone());
                turn_id_map.insert(turn.id, forked_turn_id);
            }

            // Compute highest block seq belonging to any included turn so unturned system blocks
            // created before or during the cutoff turn are preserved, while later turns are excluded.
            let max_included_block_seq: Option<i64> = self
                .conn
                .query_row(
                    "SELECT MAX(b.seq) FROM transcript_blocks b
                     JOIN turns t ON t.id = b.turn_id
                     WHERE t.session_id = ?1 AND t.seq <= ?2",
                    params![source_id, target_turn_seq],
                    |r| r.get::<_, Option<i64>>(0),
                )
                .optional()?
                .flatten();

            let source_blocks = self.transcript_list(source_id)?;
            for block in source_blocks {
                let keep = match &block.turn_id {
                    Some(tid) => included_turn_ids.contains(tid),
                    None => max_included_block_seq.map(|m| block.seq <= m).unwrap_or(false),
                };
                if !keep {
                    continue;
                }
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
                self.fts_insert_block(&forked_block_id, &new_id, &block.kind, &block.payload);
            }

            let source_snaps = self.review_list_turn_snapshots(source_id)?;
            for snap in source_snaps {
                let Some(mapped_turn_id) = turn_id_map.get(&snap.turn_id) else {
                    continue;
                };
                let forked_snap_id = Uuid::new_v4().to_string();
                let diff_json = serde_json::to_string(&snap.diff_hunks)?;
                self.conn.execute(
                    "INSERT INTO review_snapshots(id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        forked_snap_id,
                        new_id,
                        mapped_turn_id,
                        snap.rel_path,
                        snap.op,
                        snap.pre_hash,
                        snap.post_hash,
                        snap.pre_blob_oid,
                        diff_json,
                        i32::from(snap.rolled_back),
                        snap.created_at
                    ],
                )?;
            }

            self.session_get(&new_id)?
                .context("forked session disappeared")
        })
    }

    pub fn session_set_issue_ref(
        &self,
        id: &str,
        issue_ref: Option<&Value>,
    ) -> Result<SessionRow> {
        let encoded = match issue_ref {
            Some(v) if !v.is_null() => Some(serde_json::to_string(v)?),
            _ => None,
        };
        let ts = now_ms();
        self.conn.execute(
            "UPDATE sessions SET issue_ref_json = ?1, updated_at = ?2 WHERE id = ?3",
            params![encoded, ts, id],
        )?;
        self.session_get(id)?.context("session not found")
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
                    let tid = from_turn_id.context("fromBlockId or fromTurnId is required")?;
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
                self.fts_insert_block(&block_id, &session_id, &b.kind, &b.payload);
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
            "INSERT INTO turns(id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, cached_read_tokens, started_at, ended_at)
             VALUES (?1, ?2, ?3, 'running', ?4, NULL, 0, 0, 0, 0, ?5, NULL)",
            params![id, session_id, next_seq, pre_tree_oid, ts],
        )?;
        self.conn.execute(
            "UPDATE sessions SET updated_at = ?1 WHERE id = ?2",
            params![ts, session_id],
        )?;
        self.turn_get(&id)?.context("turn creation failed")
    }

    /// Atomically starts a new turn and appends the initial user transcript block in a single
    /// SQLite transaction, cutting pre-dispatch IPC round-trips and fsync overhead in half.
    pub fn turn_start_with_user_message(
        &mut self,
        session_id: &str,
        pre_tree_oid: Option<&str>,
        payload: &Value,
    ) -> Result<(TurnRow, TranscriptBlockRow)> {
        let tx = self.conn.transaction()?;
        let next_turn_seq: i64 = tx.query_row(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM turns WHERE session_id = ?1",
            params![session_id],
            |row| row.get(0),
        )?;
        let next_block_seq: i64 = tx.query_row(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM transcript_blocks WHERE session_id = ?1",
            params![session_id],
            |row| row.get(0),
        )?;
        let turn_id = Uuid::new_v4().to_string();
        let block_id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let payload_json = serde_json::to_string(payload)?;

        tx.execute(
            "INSERT INTO turns(id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, cached_read_tokens, started_at, ended_at)
             VALUES (?1, ?2, ?3, 'running', ?4, NULL, 0, 0, 0, 0, ?5, NULL)",
            params![turn_id, session_id, next_turn_seq, pre_tree_oid, ts],
        )?;
        tx.execute(
            "INSERT INTO transcript_blocks(id, session_id, turn_id, role, kind, payload_json, seq, created_at)
             VALUES (?1, ?2, ?3, 'user', 'text', ?4, ?5, ?6)",
            params![block_id, session_id, turn_id, payload_json, next_block_seq, ts],
        )?;
        tx.execute(
            "UPDATE sessions SET updated_at = ?1 WHERE id = ?2",
            params![ts, session_id],
        )?;
        tx.commit()?;

        // Update FTS index outside the write transaction (best-effort, matches transcript_append_block).
        self.fts_insert_block(&block_id, session_id, "text", payload);

        let turn = self.turn_get(&turn_id)?.context("turn creation failed")?;
        let block = self
            .transcript_get_block(&block_id)?
            .context("block creation failed")?;
        Ok((turn, block))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn turn_finish(
        &self,
        turn_id: &str,
        status: &str,
        post_tree_oid: Option<&str>,
        input_tokens: i64,
        output_tokens: i64,
        thinking_tokens: i64,
        cached_read_tokens: i64,
        ttft_ms: Option<i64>,
        active_decode_ms: Option<i64>,
    ) -> Result<TurnRow> {
        let ts = now_ms();
        let normalized_ttft = ttft_ms.filter(|&v| v >= 0);
        let normalized_decode = active_decode_ms.filter(|&v| v >= 0);
        self.conn.execute(
            "UPDATE turns
             SET status = ?1, post_tree_oid = COALESCE(?2, post_tree_oid),
                 input_tokens = ?3, output_tokens = ?4, thinking_tokens = ?5,
                 cached_read_tokens = ?6,
                 ttft_ms = COALESCE(?7, ttft_ms),
                 active_decode_ms = COALESCE(?8, active_decode_ms),
                 ended_at = ?9
             WHERE id = ?10",
            params![
                status,
                post_tree_oid,
                input_tokens,
                output_tokens,
                thinking_tokens,
                cached_read_tokens.max(0),
                normalized_ttft,
                normalized_decode,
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
                "SELECT id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, cached_read_tokens, started_at, ended_at, ttft_ms, active_decode_ms
                 FROM turns WHERE id = ?1",
                params![turn_id],
                map_turn_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn turn_list(&self, session_id: &str) -> Result<Vec<TurnRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, seq, status, pre_tree_oid, post_tree_oid, input_tokens, output_tokens, thinking_tokens, cached_read_tokens, started_at, ended_at, ttft_ms, active_decode_ms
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

    pub fn transcript_list_page(
        &self,
        session_id: &str,
        limit: i64,
        before_seq: Option<i64>,
    ) -> Result<TranscriptPageResult> {
        let clamped_limit = limit.clamp(1, 2000);
        let fetch_limit = clamped_limit + 1;

        let total_count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM transcript_blocks WHERE session_id = ?1",
            params![session_id],
            |row| row.get(0),
        )?;

        let mut rows_desc: Vec<TranscriptBlockRow> = Vec::new();
        if let Some(cursor) = before_seq {
            let mut stmt = self.conn.prepare(
                "SELECT id, session_id, turn_id, role, kind, payload_json, seq, created_at
                 FROM transcript_blocks
                 WHERE session_id = ?1 AND seq < ?2
                 ORDER BY seq DESC
                 LIMIT ?3",
            )?;
            let mapped = stmt.query_map(params![session_id, cursor, fetch_limit], map_block_row)?;
            for row in mapped {
                rows_desc.push(row?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, session_id, turn_id, role, kind, payload_json, seq, created_at
                 FROM transcript_blocks
                 WHERE session_id = ?1
                 ORDER BY seq DESC
                 LIMIT ?2",
            )?;
            let mapped = stmt.query_map(params![session_id, fetch_limit], map_block_row)?;
            for row in mapped {
                rows_desc.push(row?);
            }
        }

        let has_more = (rows_desc.len() as i64) > clamped_limit;
        if has_more {
            rows_desc.truncate(clamped_limit as usize);
        }
        rows_desc.reverse();
        let oldest_seq = rows_desc.first().map(|b| b.seq);

        Ok(TranscriptPageResult {
            blocks: rows_desc,
            total_count,
            has_more,
            oldest_seq,
        })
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
        self.fts_insert_block(&id, session_id, kind, payload);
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

    fn fts_insert_block(&self, block_id: &str, session_id: &str, kind: &str, payload: &Value) {
        let text = extract_block_search_text(kind, payload);
        if !text.is_empty() {
            let _ = self.conn.execute(
                "INSERT INTO transcript_fts(content_text, block_id, session_id) VALUES (?1, ?2, ?3)",
                params![text, block_id, session_id],
            );
        }
    }

    fn fts_upsert_block(&self, block_id: &str, session_id: &str, kind: &str, payload: &Value) {
        let _ = self.conn.execute(
            "DELETE FROM transcript_fts WHERE block_id = ?1",
            params![block_id],
        );
        self.fts_insert_block(block_id, session_id, kind, payload);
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

    pub fn permission_clear_all_session_grants_on_startup(&self) -> Result<usize> {
        let cleared = self.conn.execute(
            "DELETE FROM permission_grants WHERE scope = 'session'",
            [],
        )?;
        Ok(cleared)
    }

    // --- Declarative Permission Rules (P0-1: deny -> ask -> allow) ---

    pub fn permission_rule_list(
        &self,
        project_id: Option<&str>,
    ) -> Result<Vec<PermissionRuleRow>> {
        let mut out = Vec::new();
        if let Some(pid) = project_id.map(str::trim).filter(|s| !s.is_empty()) {
            let mut stmt = self.conn.prepare(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules
                 WHERE scope = 'global' OR (scope = 'project' AND project_id = ?1)
                 ORDER BY
                    CASE effect WHEN 'deny' THEN 0 WHEN 'ask' THEN 1 ELSE 2 END ASC,
                    CASE scope WHEN 'project' THEN 0 ELSE 1 END ASC,
                    priority ASC,
                    created_at ASC",
            )?;
            let rows = stmt.query_map(params![pid], map_permission_rule_row)?;
            for row in rows {
                out.push(row?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules
                 ORDER BY
                    CASE effect WHEN 'deny' THEN 0 WHEN 'ask' THEN 1 ELSE 2 END ASC,
                    CASE scope WHEN 'project' THEN 0 ELSE 1 END ASC,
                    priority ASC,
                    created_at ASC",
            )?;
            let rows = stmt.query_map([], map_permission_rule_row)?;
            for row in rows {
                out.push(row?);
            }
        }
        Ok(out)
    }

    pub fn permission_rule_list_active(
        &self,
        project_id: Option<&str>,
    ) -> Result<Vec<PermissionRuleRow>> {
        let mut out = Vec::new();
        if let Some(pid) = project_id.map(str::trim).filter(|s| !s.is_empty()) {
            let mut stmt = self.conn.prepare(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules
                 WHERE enabled = 1 AND (scope = 'global' OR (scope = 'project' AND project_id = ?1))
                 ORDER BY
                    CASE effect WHEN 'deny' THEN 0 WHEN 'ask' THEN 1 ELSE 2 END ASC,
                    CASE scope WHEN 'project' THEN 0 ELSE 1 END ASC,
                    priority ASC,
                    created_at ASC",
            )?;
            let rows = stmt.query_map(params![pid], map_permission_rule_row)?;
            for row in rows {
                out.push(row?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules
                 WHERE enabled = 1 AND scope = 'global'
                 ORDER BY
                    CASE effect WHEN 'deny' THEN 0 WHEN 'ask' THEN 1 ELSE 2 END ASC,
                    priority ASC,
                    created_at ASC",
            )?;
            let rows = stmt.query_map([], map_permission_rule_row)?;
            for row in rows {
                out.push(row?);
            }
        }
        Ok(out)
    }

    pub fn permission_rule_upsert(
        &self,
        input: PermissionRuleUpsertInput<'_>,
    ) -> Result<PermissionRuleRow> {
        let scope = input.scope.trim().to_lowercase();
        if scope != "global" && scope != "project" {
            anyhow::bail!("invalid permission rule scope: {scope}");
        }
        let project_id = if scope == "project" {
            let pid = input
                .project_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| anyhow::anyhow!("projectId is required when scope is 'project'"))?;
            Some(pid.to_string())
        } else {
            None
        };

        let effect = input.effect.trim().to_lowercase();
        if !matches!(effect.as_str(), "deny" | "ask" | "allow") {
            anyhow::bail!("invalid permission rule effect: {effect}");
        }

        let tool_kind = input.tool_kind.trim().to_lowercase();
        if !matches!(
            tool_kind.as_str(),
            "*" | "read" | "edit" | "execute" | "search" | "other"
        ) {
            anyhow::bail!("invalid permission rule toolKind: {tool_kind}");
        }

        let pattern = input.pattern.trim();
        if pattern.is_empty() {
            anyhow::bail!("permission rule pattern must not be empty");
        }
        if pattern.len() > 512 {
            anyhow::bail!("permission rule pattern exceeds maximum length (512)");
        }

        let description = input
            .description
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(300).collect::<String>());
        let enabled = input.enabled.unwrap_or(true);
        let priority = input.priority.unwrap_or(100).clamp(-10_000, 10_000);

        let id = input
            .id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let ts = now_ms();

        self.conn.execute(
            "INSERT INTO permission_rules(
                id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
             ON CONFLICT(id) DO UPDATE SET
                scope = excluded.scope,
                project_id = excluded.project_id,
                effect = excluded.effect,
                tool_kind = excluded.tool_kind,
                pattern = excluded.pattern,
                description = excluded.description,
                enabled = excluded.enabled,
                priority = excluded.priority,
                updated_at = excluded.updated_at",
            params![
                id,
                scope,
                project_id,
                effect,
                tool_kind,
                pattern,
                description,
                if enabled { 1 } else { 0 },
                priority,
                ts
            ],
        )?;

        self.permission_rule_get(&id)?
            .context("failed to read upserted permission rule")
    }

    pub fn permission_rule_get(&self, id: &str) -> Result<Option<PermissionRuleRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules WHERE id = ?1",
                params![id],
                map_permission_rule_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn permission_rule_delete(&self, id: &str) -> Result<bool> {
        let affected = self
            .conn
            .execute("DELETE FROM permission_rules WHERE id = ?1", params![id])?;
        Ok(affected > 0)
    }

    pub fn permission_rule_toggle(&self, id: &str, enabled: bool) -> Result<PermissionRuleRow> {
        let ts = now_ms();
        let affected = self.conn.execute(
            "UPDATE permission_rules SET enabled = ?1, updated_at = ?2 WHERE id = ?3",
            params![if enabled { 1 } else { 0 }, ts, id],
        )?;
        if affected == 0 {
            anyhow::bail!("permission rule not found: {id}");
        }
        self.permission_rule_get(id)?
            .context("permission rule disappeared after toggle")
    }

    // --- Plan Approvals (Versioned Artifacts & Execution Tracking, Batch 6) ---

    pub fn plan_create_pending(
        &self,
        session_id: &str,
        turn_id: &str,
        title: &str,
        plan_markdown: &str,
        data_dir: Option<&Path>,
        kind: Option<&str>,
    ) -> Result<PlanApprovalRow> {
        if !is_safe_path_segment(session_id) {
            anyhow::bail!("invalid session_id for plan artifact: unsafe characters");
        }
        let session_exists: bool = self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE id = ?1)",
            params![session_id],
            |r| r.get(0),
        )?;
        if !session_exists {
            anyhow::bail!("session not found: {session_id}");
        }

        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let next_version: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(version), 0) + 1 FROM plan_approvals WHERE session_id = ?1",
            params![session_id],
            |r| r.get(0),
        )?;
        let kind_val = kind.unwrap_or("plan");
        let sha = sha256_hex(plan_markdown.as_bytes());
        let rel_path = format!("plans/{session_id}/v{next_version}.md");

        self.conn.execute(
            "INSERT INTO plan_approvals(
                id, session_id, turn_id, kind, version, title, plan_markdown, status,
                approved_permission_mode, artifact_rel_path, artifact_sha256, execution_state, created_at, resolved_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', NULL, ?8, ?9, NULL, ?10, NULL)",
            params![
                id,
                session_id,
                turn_id,
                kind_val,
                next_version,
                title,
                plan_markdown,
                Some(rel_path.as_str()),
                sha,
                ts
            ],
        )?;

        if let Some(base) = data_dir {
            let full = base
                .join("plans")
                .join(session_id)
                .join(format!("v{next_version}.md"));
            let written = full
                .parent()
                .map(std::fs::create_dir_all)
                .transpose()
                .and_then(|_| std::fs::write(&full, plan_markdown.as_bytes()))
                .is_ok();
            if !written {
                let _ = self.conn.execute(
                    "UPDATE plan_approvals SET artifact_rel_path = NULL WHERE id = ?1",
                    params![id],
                );
            }
        }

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
        let exec_state: Option<&str> = if status == "approved" {
            Some("queued")
        } else {
            None
        };
        self.conn.execute(
            "UPDATE plan_approvals
             SET status = ?1, approved_permission_mode = ?2, execution_state = ?3, resolved_at = ?4
             WHERE id = ?5",
            params![status, approved_permission_mode, exec_state, ts, id],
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

    pub fn plan_update_execution_state(
        &self,
        id: &str,
        execution_state: Option<&str>,
    ) -> Result<PlanApprovalRow> {
        self.conn.execute(
            "UPDATE plan_approvals SET execution_state = ?1 WHERE id = ?2",
            params![execution_state, id],
        )?;
        self.plan_get(id)?.context("plan approval not found")
    }

    pub fn plan_get(&self, id: &str) -> Result<Option<PlanApprovalRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, session_id, turn_id, kind, version, title, plan_markdown, status,
                        approved_permission_mode, artifact_rel_path, artifact_sha256, execution_state, created_at, resolved_at
                 FROM plan_approvals WHERE id = ?1",
                params![id],
                map_plan_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn plan_list(&self, session_id: &str) -> Result<Vec<PlanApprovalRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, turn_id, kind, version, title, plan_markdown, status,
                    approved_permission_mode, artifact_rel_path, artifact_sha256, execution_state, created_at, resolved_at
             FROM plan_approvals WHERE session_id = ?1 ORDER BY version ASC, created_at ASC",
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
            "UPDATE plan_approvals SET execution_state = 'interrupted' WHERE execution_state IN ('queued', 'running')",
            [],
        );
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
        let action = payload
            .get("action")
            .and_then(|v| v.as_str())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("{category}.event"));
        let summary = payload
            .get("summary")
            .and_then(|v| v.as_str())
            .or_else(|| payload.get("reason").and_then(|v| v.as_str()))
            .or_else(|| payload.get("toolKey").and_then(|v| v.as_str()))
            .unwrap_or(category);
        let severity = if payload.get("decision").and_then(|v| v.as_str()) == Some("deny") {
            "warn"
        } else {
            "info"
        };
        let _ = self.audit_record(
            category,
            &action,
            "system",
            session_id,
            summary,
            &payload,
            severity,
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
                    import_source, import_external_id, fast_mode, title_source, custom_mode_id, forked_from_session_id, forked_from_turn_id, issue_ref_json, backend_id, created_at, updated_at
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
        backend_id: Option<&str>,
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
        let explicit_backend = backend_id.map(str::trim).filter(|s| !s.is_empty());
        let parent_effective_backend = parent.backend_id.as_deref().unwrap_or("antigravity");
        let is_cross_backend = explicit_backend.is_some_and(|b| b != parent_effective_backend);
        let eff_backend = explicit_backend.or(parent.backend_id.as_deref());
        let explicit_model = model_id.map(str::trim).filter(|s| !s.is_empty());
        let explicit_thought = thought_level.map(str::trim).filter(|s| !s.is_empty());
        let eff_model = if is_cross_backend {
            explicit_model
        } else {
            explicit_model.or(parent.model_id.as_deref())
        };
        let eff_thought = if is_cross_backend {
            explicit_thought
        } else {
            explicit_thought.or(parent.thought_level.as_deref())
        };

        self.conn.execute(
            "INSERT INTO sessions(
                id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level,
                pinned, archived, is_scheduled, scheduled_task_id,
                worktree_path, worktree_branch, worktree_base_branch, worktree_status,
                parent_session_id, worker_role, worker_status, worker_task, worker_summary,
                backend_id, created_at, updated_at
             )
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, 0, NULL, ?8, ?9, ?10, ?11, ?12, ?13, 'idle', ?14, NULL, ?15, ?16, ?16)",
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
                eff_backend,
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

    pub fn stats_token_usage(
        &self,
        days: i64,
        tz_offset_minutes: Option<i32>,
    ) -> Result<TokenUsageStatsRow> {
        let clamped_days = days.clamp(1, 365);
        let cutoff_ms = now_ms() - clamped_days * 24 * 60 * 60 * 1000;
        let tz_secs = tz_offset_minutes.unwrap_or(0).clamp(-840, 840) * 60;
        let tz_offset = chrono::FixedOffset::east_opt(tz_secs)
            .unwrap_or_else(|| chrono::FixedOffset::east_opt(0).expect("utc offset"));

        let mut stmt = self.conn.prepare(
            "SELECT t.started_at, t.input_tokens, t.output_tokens, t.thinking_tokens,
                    t.cached_read_tokens,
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
        let mut total_cached_read: i64 = 0;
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
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, String>(7)?,
            ))
        })?;

        for row in rows {
            let (started_at, inp, out, think, cached_read, model_id, project_id, project_name) =
                row?;
            let cost = estimate_token_cost_usd(&model_id, inp, out, think, cached_read);
            total_in += inp;
            total_out += out;
            total_think += think;
            total_cached_read += cached_read;
            total_turns += 1;
            total_cost += cost;

            let day_key = chrono::DateTime::from_timestamp_millis(started_at)
                .map(|dt| dt.with_timezone(&tz_offset).format("%Y-%m-%d").to_string())
                .unwrap_or_else(|| "1970-01-01".to_string());
            let day_entry = day_map.entry(day_key.clone()).or_insert(TokenUsageDayRow {
                day: day_key,
                input_tokens: 0,
                output_tokens: 0,
                thinking_tokens: 0,
                cached_read_tokens: 0,
                turns: 0,
                estimated_cost_usd: 0.0,
            });
            day_entry.input_tokens += inp;
            day_entry.output_tokens += out;
            day_entry.thinking_tokens += think;
            day_entry.cached_read_tokens += cached_read;
            day_entry.turns += 1;
            day_entry.estimated_cost_usd += cost;

            let model_entry = model_map
                .entry(model_id.clone())
                .or_insert(TokenUsageModelRow {
                    model_id,
                    input_tokens: 0,
                    output_tokens: 0,
                    thinking_tokens: 0,
                    cached_read_tokens: 0,
                    turns: 0,
                    estimated_cost_usd: 0.0,
                });
            model_entry.input_tokens += inp;
            model_entry.output_tokens += out;
            model_entry.thinking_tokens += think;
            model_entry.cached_read_tokens += cached_read;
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
                    cached_read_tokens: 0,
                    turns: 0,
                    estimated_cost_usd: 0.0,
                });
            proj_entry.input_tokens += inp;
            proj_entry.output_tokens += out;
            proj_entry.thinking_tokens += think;
            proj_entry.cached_read_tokens += cached_read;
            proj_entry.turns += 1;
            proj_entry.estimated_cost_usd += cost;
        }

        let earliest_cached_turn_at: Option<i64> = self
            .conn
            .query_row(
                "SELECT MIN(started_at) FROM turns WHERE cached_read_tokens > 0",
                [],
                |row| row.get(0),
            )
            .optional()?
            .flatten();

        let mut acp_session_model_map = std::collections::BTreeMap::<String, String>::new();
        {
            let mut sess_stmt = self.conn.prepare(
                "SELECT acp_session_id, COALESCE(model_id, 'default')
                 FROM sessions
                 WHERE acp_session_id IS NOT NULL AND TRIM(acp_session_id) != ''",
            )?;
            let sess_rows = sess_stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            for row in sess_rows {
                let (acp_sid, model_id) = row?;
                acp_session_model_map.insert(acp_sid, model_id);
            }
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
            total_cached_read_tokens: total_cached_read,
            total_turns,
            estimated_cost_usd: (total_cost * 10000.0).round() / 10000.0,
            by_day: day_map.into_values().collect(),
            by_model,
            by_project,
            earliest_cached_turn_at,
            acp_session_model_map,
        })
    }

    pub fn stats_quota_summary(&self, backend_id: Option<&str>) -> Result<QuotaSummaryStatsRow> {
        let now = now_ms();
        let cutoff_5h = now - 5 * 60 * 60 * 1000;
        let cutoff_24h = now - 24 * 60 * 60 * 1000;
        let cutoff_7d = now - 7 * 24 * 60 * 60 * 1000;
        let normalized_backend = backend_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let mut stmt = self.conn.prepare(
            "SELECT t.started_at, t.input_tokens, t.output_tokens, t.thinking_tokens,
                    t.cached_read_tokens,
                    COALESCE(s.model_id, 'default') AS model_id
             FROM turns t
             INNER JOIN sessions s ON s.id = t.session_id
             WHERE t.started_at >= ?1
               AND (?2 IS NULL OR COALESCE(NULLIF(TRIM(s.backend_id), ''), 'antigravity') = ?2)
             ORDER BY t.started_at ASC",
        )?;

        let mut w5 = QuotaWindowSummaryRow {
            window_hours: 5,
            input_tokens: 0,
            output_tokens: 0,
            thinking_tokens: 0,
            total_tokens: 0,
            turns: 0,
            estimated_cost_usd: 0.0,
            oldest_turn_at: None,
        };
        let mut w24 = QuotaWindowSummaryRow {
            window_hours: 24,
            input_tokens: 0,
            output_tokens: 0,
            thinking_tokens: 0,
            total_tokens: 0,
            turns: 0,
            estimated_cost_usd: 0.0,
            oldest_turn_at: None,
        };
        let mut w7 = QuotaWindowSummaryRow {
            window_hours: 168,
            input_tokens: 0,
            output_tokens: 0,
            thinking_tokens: 0,
            total_tokens: 0,
            turns: 0,
            estimated_cost_usd: 0.0,
            oldest_turn_at: None,
        };

        let mut group_map = std::collections::BTreeMap::<String, QuotaModelGroupUsageRow>::new();

        let rows = stmt.query_map(params![cutoff_7d, normalized_backend.as_deref()], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
            ))
        })?;

        let add_window = |w: &mut QuotaWindowSummaryRow,
                          started_at: i64,
                          inp: i64,
                          out: i64,
                          think: i64,
                          cost: f64| {
            w.input_tokens += inp;
            w.output_tokens += out;
            w.thinking_tokens += think;
            w.total_tokens += inp + out + think;
            w.turns += 1;
            w.estimated_cost_usd += cost;
            if w.oldest_turn_at.is_none() || started_at < w.oldest_turn_at.unwrap_or(i64::MAX) {
                w.oldest_turn_at = Some(started_at);
            }
        };

        for row in rows {
            let (started_at, inp, out, think, cached_read, model_id) = row?;
            let tokens = inp + out + think;
            let cost = estimate_token_cost_usd(&model_id, inp, out, think, cached_read);

            add_window(&mut w7, started_at, inp, out, think, cost);
            if started_at >= cutoff_24h {
                add_window(&mut w24, started_at, inp, out, think, cost);
            }
            if started_at >= cutoff_5h {
                add_window(&mut w5, started_at, inp, out, think, cost);
            }

            let (group_key, group_label) = classify_quota_model_group(&model_id);
            let entry = group_map
                .entry(group_key.to_string())
                .or_insert_with(|| QuotaModelGroupUsageRow {
                    group: group_key.to_string(),
                    label: group_label.to_string(),
                    tokens_5h: 0,
                    turns_5h: 0,
                    tokens_24h: 0,
                    turns_24h: 0,
                    tokens_7d: 0,
                    turns_7d: 0,
                    estimated_cost_7d_usd: 0.0,
                    last_used_at: None,
                });
            entry.tokens_7d += tokens;
            entry.turns_7d += 1;
            entry.estimated_cost_7d_usd += cost;
            if started_at >= cutoff_24h {
                entry.tokens_24h += tokens;
                entry.turns_24h += 1;
            }
            if started_at >= cutoff_5h {
                entry.tokens_5h += tokens;
                entry.turns_5h += 1;
            }
            if entry.last_used_at.is_none_or(|prev| started_at > prev) {
                entry.last_used_at = Some(started_at);
            }
        }

        w5.estimated_cost_usd = (w5.estimated_cost_usd * 10000.0).round() / 10000.0;
        w24.estimated_cost_usd = (w24.estimated_cost_usd * 10000.0).round() / 10000.0;
        w7.estimated_cost_usd = (w7.estimated_cost_usd * 10000.0).round() / 10000.0;

        let mut by_model_group: Vec<QuotaModelGroupUsageRow> = group_map
            .into_values()
            .map(|mut g| {
                g.estimated_cost_7d_usd = (g.estimated_cost_7d_usd * 10000.0).round() / 10000.0;
                g
            })
            .collect();
        by_model_group.sort_by(|a, b| {
            b.tokens_5h
                .cmp(&a.tokens_5h)
                .then_with(|| b.tokens_7d.cmp(&a.tokens_7d))
        });

        Ok(QuotaSummaryStatsRow {
            window_5h: w5,
            window_24h: w24,
            window_7d: w7,
            by_model_group,
            scoped_backend_id: normalized_backend,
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

    // --- Custom Modes & Mode Runs (Batch 6: B6-MODE-1) ---

    pub fn modes_list(&self) -> Result<Vec<CustomModeRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, slug, name, description, system_prompt, default_max_turns, default_max_tokens, permission_mode, created_at, updated_at
             FROM custom_modes ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], map_custom_mode_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn modes_get(&self, id: &str) -> Result<Option<CustomModeRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, slug, name, description, system_prompt, default_max_turns, default_max_tokens, permission_mode, created_at, updated_at
                 FROM custom_modes WHERE id = ?1",
                params![id],
                map_custom_mode_row,
            )
            .optional()?;
        Ok(row)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn modes_create(
        &self,
        slug: &str,
        name: &str,
        description: &str,
        system_prompt: &str,
        default_max_turns: i64,
        default_max_tokens: i64,
        permission_mode: Option<&str>,
    ) -> Result<CustomModeRow> {
        let clean_slug = normalize_slug(slug);
        if clean_slug.is_empty() {
            anyhow::bail!("custom mode slug is required");
        }
        let clean_name = name.trim();
        if clean_name.is_empty() {
            anyhow::bail!("custom mode name is required");
        }
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO custom_modes(id, slug, name, description, system_prompt, default_max_turns, default_max_tokens, permission_mode, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![
                id,
                clean_slug,
                clean_name,
                description.trim(),
                system_prompt,
                default_max_turns.clamp(1, 200),
                default_max_tokens.clamp(1_000, 10_000_000),
                permission_mode,
                ts
            ],
        )?;
        self.modes_get(&id)?.context("custom mode creation failed")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn modes_update(
        &self,
        id: &str,
        slug: Option<&str>,
        name: Option<&str>,
        description: Option<&str>,
        system_prompt: Option<&str>,
        default_max_turns: Option<i64>,
        default_max_tokens: Option<i64>,
        permission_mode: Option<Option<&str>>,
    ) -> Result<CustomModeRow> {
        let cur = self.modes_get(id)?.context("custom mode not found")?;
        let new_slug = match slug {
            Some(s) => {
                let c = normalize_slug(s);
                if c.is_empty() {
                    anyhow::bail!("custom mode slug cannot be empty");
                }
                c
            }
            None => cur.slug,
        };
        let new_name = name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&cur.name);
        let new_desc = description.map(str::trim).unwrap_or(&cur.description);
        let new_prompt = system_prompt.unwrap_or(&cur.system_prompt);
        let new_turns = default_max_turns
            .unwrap_or(cur.default_max_turns)
            .clamp(1, 200);
        let new_tokens = default_max_tokens
            .unwrap_or(cur.default_max_tokens)
            .clamp(1_000, 10_000_000);
        let new_perm = match permission_mode {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.permission_mode,
        };
        let ts = now_ms();
        self.conn.execute(
            "UPDATE custom_modes
             SET slug = ?1, name = ?2, description = ?3, system_prompt = ?4,
                 default_max_turns = ?5, default_max_tokens = ?6, permission_mode = ?7, updated_at = ?8
             WHERE id = ?9",
            params![
                new_slug, new_name, new_desc, new_prompt, new_turns, new_tokens, new_perm, ts, id
            ],
        )?;
        self.modes_get(id)?.context("custom mode disappeared")
    }

    pub fn modes_delete(&self, id: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE sessions SET custom_mode_id = NULL WHERE custom_mode_id = ?1",
            params![id],
        )?;
        self.conn
            .execute("DELETE FROM custom_modes WHERE id = ?1", params![id])?;
        Ok(())
    }

    fn mode_run_get_raw_by_id(&self, id: &str) -> Result<Option<ModeRunRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, session_id, mode_id, input, stage_id, state, wait_reason,
                        rounds_completed, max_turns, tokens_used, max_tokens, elapsed_ms, active_since_ms,
                        completion_report_json, created_at, updated_at, finished_at
                 FROM mode_runs WHERE id = ?1",
                params![id],
                map_mode_run_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn mode_run_get_by_id(&self, id: &str) -> Result<Option<ModeRunRow>> {
        Ok(self.mode_run_get_raw_by_id(id)?.map(hydrate_mode_run_elapsed))
    }

    pub fn mode_run_get(&self, session_id: &str) -> Result<Option<ModeRunRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, session_id, mode_id, input, stage_id, state, wait_reason,
                        rounds_completed, max_turns, tokens_used, max_tokens, elapsed_ms, active_since_ms,
                        completion_report_json, created_at, updated_at, finished_at
                 FROM mode_runs WHERE session_id = ?1
                 ORDER BY created_at DESC LIMIT 1",
                params![session_id],
                map_mode_run_row,
            )
            .optional()?;
        Ok(row.map(hydrate_mode_run_elapsed))
    }

    pub fn mode_run_start(
        &self,
        session_id: &str,
        mode_id: &str,
        input: &str,
        max_turns: Option<i64>,
        max_tokens: Option<i64>,
    ) -> Result<ModeRunRow> {
        let ts = now_ms();
        // Stop any previous active run on this session
        let _ = self.conn.execute(
            "UPDATE mode_runs SET state = 'stopped', active_since_ms = NULL, finished_at = ?1, updated_at = ?1
             WHERE session_id = ?2 AND state IN ('running', 'paused', 'waiting_user', 'budget_exhausted')",
            params![ts, session_id],
        );
        let id = Uuid::new_v4().to_string();
        let eff_turns = max_turns.unwrap_or(12).clamp(1, 200);
        let eff_tokens = max_tokens.unwrap_or(250_000).clamp(1_000, 10_000_000);
        self.conn.execute(
            "INSERT INTO mode_runs(
                id, session_id, mode_id, input, stage_id, state, wait_reason,
                rounds_completed, max_turns, tokens_used, max_tokens, elapsed_ms, active_since_ms,
                completion_report_json, created_at, updated_at, finished_at
             ) VALUES (?1, ?2, ?3, ?4, 'execute', 'running', NULL, 0, ?5, 0, ?6, 0, ?7, NULL, ?7, ?7, NULL)",
            params![id, session_id, mode_id, input, eff_turns, eff_tokens, ts],
        )?;
        self.mode_run_get_by_id(&id)?
            .context("mode run creation failed")
    }

    pub fn mode_run_pause(&self, id: &str, wait_reason: Option<&str>) -> Result<ModeRunRow> {
        let cur = self.mode_run_get_raw_by_id(id)?.context("mode run not found")?;
        let ts = now_ms();
        let next_elapsed = compute_accumulated_elapsed(&cur, ts);
        self.conn.execute(
            "UPDATE mode_runs
             SET state = 'paused', wait_reason = ?1, elapsed_ms = ?2, active_since_ms = NULL, updated_at = ?3
             WHERE id = ?4",
            params![wait_reason, next_elapsed, ts, id],
        )?;
        self.mode_run_get_by_id(id)?.context("mode run disappeared")
    }

    pub fn mode_run_resume(&self, id: &str) -> Result<ModeRunRow> {
        let cur = self.mode_run_get_raw_by_id(id)?.context("mode run not found")?;
        if cur.rounds_completed >= cur.max_turns || cur.tokens_used >= cur.max_tokens {
            anyhow::bail!("cannot resume mode run: budget exhausted; increase budget first");
        }
        let ts = now_ms();
        self.conn.execute(
            "UPDATE mode_runs
             SET state = 'running', wait_reason = NULL, active_since_ms = ?1, updated_at = ?1, finished_at = NULL
             WHERE id = ?2",
            params![ts, id],
        )?;
        self.mode_run_get_by_id(id)?.context("mode run disappeared")
    }

    pub fn mode_run_stop(&self, id: &str) -> Result<ModeRunRow> {
        let cur = self.mode_run_get_raw_by_id(id)?.context("mode run not found")?;
        let ts = now_ms();
        let next_elapsed = compute_accumulated_elapsed(&cur, ts);
        self.conn.execute(
            "UPDATE mode_runs
             SET state = 'stopped', elapsed_ms = ?1, active_since_ms = NULL, finished_at = ?2, updated_at = ?2
             WHERE id = ?3",
            params![next_elapsed, ts, id],
        )?;
        self.mode_run_get_by_id(id)?.context("mode run disappeared")
    }

    pub fn mode_run_update_budget(
        &self,
        id: &str,
        max_turns: Option<i64>,
        max_tokens: Option<i64>,
    ) -> Result<ModeRunRow> {
        let cur = self.mode_run_get_raw_by_id(id)?.context("mode run not found")?;
        let next_turns = max_turns.unwrap_or(cur.max_turns).clamp(1, 200);
        let next_tokens = max_tokens.unwrap_or(cur.max_tokens).clamp(1_000, 10_000_000);
        let ts = now_ms();
        let next_state = if cur.state == "budget_exhausted"
            && cur.rounds_completed < next_turns
            && cur.tokens_used < next_tokens
        {
            "paused"
        } else {
            cur.state.as_str()
        };
        let next_wait = if next_state == "paused" && cur.state == "budget_exhausted" {
            None
        } else {
            cur.wait_reason.as_deref()
        };
        self.conn.execute(
            "UPDATE mode_runs
             SET max_turns = ?1, max_tokens = ?2, state = ?3, wait_reason = ?4, updated_at = ?5
             WHERE id = ?6",
            params![next_turns, next_tokens, next_state, next_wait, ts, id],
        )?;
        self.mode_run_get_by_id(id)?.context("mode run disappeared")
    }

    pub fn mode_run_record_round(
        &self,
        id: &str,
        delta_tokens: i64,
        stage_id: Option<&str>,
    ) -> Result<ModeRunRow> {
        let cur = self.mode_run_get_raw_by_id(id)?.context("mode run not found")?;
        let ts = now_ms();
        let next_rounds = cur.rounds_completed + 1;
        let next_tokens = cur.tokens_used + delta_tokens.max(0);
        let next_elapsed = compute_accumulated_elapsed(&cur, ts);
        let next_stage = stage_id.unwrap_or(&cur.stage_id);
        let exhausted = next_rounds >= cur.max_turns || next_tokens >= cur.max_tokens;
        let (next_state, next_wait, next_active): (&str, Option<&str>, Option<i64>) = if exhausted {
            ("budget_exhausted", Some("budget_exhausted"), None)
        } else {
            (
                cur.state.as_str(),
                cur.wait_reason.as_deref(),
                if cur.state == "running" {
                    Some(ts)
                } else {
                    None
                },
            )
        };
        self.conn.execute(
            "UPDATE mode_runs
             SET rounds_completed = ?1, tokens_used = ?2, elapsed_ms = ?3,
                 stage_id = ?4, state = ?5, wait_reason = ?6, active_since_ms = ?7, updated_at = ?8
             WHERE id = ?9",
            params![
                next_rounds,
                next_tokens,
                next_elapsed,
                next_stage,
                next_state,
                next_wait,
                next_active,
                ts,
                id
            ],
        )?;
        self.mode_run_get_by_id(id)?.context("mode run disappeared")
    }

    pub fn mode_run_finish(&self, id: &str, completion_report: &Value) -> Result<ModeRunRow> {
        let cur = self.mode_run_get_raw_by_id(id)?.context("mode run not found")?;
        let ts = now_ms();
        let next_elapsed = compute_accumulated_elapsed(&cur, ts);
        let report_json = serde_json::to_string(completion_report)?;
        self.conn.execute(
            "UPDATE mode_runs
             SET state = 'completed', wait_reason = NULL, elapsed_ms = ?1, active_since_ms = NULL,
                 completion_report_json = ?2, finished_at = ?3, updated_at = ?3
             WHERE id = ?4",
            params![next_elapsed, report_json, ts, id],
        )?;
        self.mode_run_get_by_id(id)?.context("mode run disappeared")
    }

    // --- Session Todos (Batch 6: B6-TODO-1) ---

    pub fn todo_list(&self, session_id: &str) -> Result<Vec<SessionTodoRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, content, status, priority, sort_order, updated_at
             FROM session_todos WHERE session_id = ?1
             ORDER BY sort_order ASC, updated_at ASC",
        )?;
        let rows = stmt.query_map(params![session_id], map_session_todo_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn todo_replace(&self, session_id: &str, items: &[TodoInput]) -> Result<Vec<SessionTodoRow>> {
        self.with_savepoint("todo_replace", || {
            self.conn.execute(
                "DELETE FROM session_todos WHERE session_id = ?1",
                params![session_id],
            )?;
            let ts = now_ms();
            let mut has_in_progress = false;
            let mut sort_order: i64 = 0;

            for item in items.iter().take(50) {
                let trimmed = item.content.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let content: String = trimmed.chars().take(500).collect();
                let mut status = normalize_todo_status(item.status.as_deref());
                if status == "in_progress" {
                    if has_in_progress {
                        status = "pending";
                    } else {
                        has_in_progress = true;
                    }
                }
                let priority = normalize_todo_priority(item.priority.as_deref());
                let id = item
                    .id
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| Uuid::new_v4().to_string());
                self.conn.execute(
                    "INSERT INTO session_todos(id, session_id, content, status, priority, sort_order, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![id, session_id, content, status, priority, sort_order, ts],
                )?;
                sort_order += 1;
            }
            self.todo_list(session_id)
        })
    }

    pub fn todo_toggle(&self, session_id: &str, todo_id: &str) -> Result<Vec<SessionTodoRow>> {
        let cur_status: String = self
            .conn
            .query_row(
                "SELECT status FROM session_todos WHERE id = ?1 AND session_id = ?2",
                params![todo_id, session_id],
                |r| r.get(0),
            )
            .optional()?
            .context("todo item not found")?;
        let next_status = if cur_status == "completed" {
            "pending"
        } else {
            "completed"
        };
        let ts = now_ms();
        self.conn.execute(
            "UPDATE session_todos SET status = ?1, updated_at = ?2 WHERE id = ?3 AND session_id = ?4",
            params![next_status, ts, todo_id, session_id],
        )?;
        self.todo_list(session_id)
    }

    pub fn todo_clear(&self, session_id: &str) -> Result<()> {
        self.conn.execute(
            "DELETE FROM session_todos WHERE session_id = ?1",
            params![session_id],
        )?;
        Ok(())
    }

    // --- Session Artifacts (Batch 6: B6-ART-1) ---

    pub fn artifact_upsert(
        &self,
        session_id: &str,
        path: &str,
        op: &str,
        turn_id: Option<&str>,
    ) -> Result<ArtifactRow> {
        let clean_path = path.trim().replace('\\', "/");
        if clean_path.is_empty() {
            anyhow::bail!("artifact path cannot be empty");
        }
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO artifacts(session_id, path, op, turn_id, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(session_id, path) DO UPDATE
             SET op = excluded.op, turn_id = COALESCE(excluded.turn_id, artifacts.turn_id), updated_at = excluded.updated_at",
            params![session_id, clean_path, op, turn_id, ts],
        )?;
        Ok(ArtifactRow {
            session_id: session_id.to_string(),
            path: clean_path,
            op: op.to_string(),
            turn_id: turn_id.map(ToOwned::to_owned),
            updated_at: ts,
        })
    }

    pub fn artifact_list(&self, session_id: Option<&str>, limit: usize) -> Result<Vec<ArtifactRow>> {
        let max_rows = limit.clamp(1, 200) as i64;
        let mut out = Vec::new();
        if let Some(sid) = session_id {
            let mut stmt = self.conn.prepare(
                "SELECT session_id, path, op, turn_id, updated_at
                 FROM artifacts WHERE session_id = ?1
                 ORDER BY updated_at DESC LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![sid, max_rows], map_artifact_row)?;
            for r in rows {
                out.push(r?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT session_id, path, op, turn_id, updated_at
                 FROM artifacts
                 ORDER BY updated_at DESC LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![max_rows], map_artifact_row)?;
            for r in rows {
                out.push(r?);
            }
        }
        Ok(out)
    }

    // --- Batch 8: Security Audit Log & WAL Checkpoint ---

    #[allow(clippy::too_many_arguments)]
    pub fn audit_record(
        &self,
        category: &str,
        action: &str,
        actor: &str,
        session_id: Option<&str>,
        summary: &str,
        detail: &Value,
        severity: &str,
    ) -> Result<AuditLogRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let clean_cat = category.trim().to_ascii_lowercase();
        let clean_action = action.trim().to_string();
        let clean_actor = if actor.trim().is_empty() {
            "user".to_string()
        } else {
            actor.trim().to_string()
        };
        let clean_severity = match severity.trim().to_ascii_lowercase().as_str() {
            "warn" | "warning" => "warn",
            "error" | "critical" => "error",
            _ => "info",
        };
        let safe_summary = redact_sensitive_text(summary.trim());
        let safe_detail = redact_json_value(detail);
        let detail_json = serde_json::to_string(&safe_detail)?;

        self.conn.execute(
            "INSERT INTO audit_log(id, category, action, actor, session_id, summary, detail_json, severity, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                clean_cat,
                clean_action,
                clean_actor,
                session_id,
                safe_summary,
                detail_json,
                clean_severity,
                ts,
            ],
        )?;

        Ok(AuditLogRow {
            id,
            category: clean_cat,
            action: clean_action,
            actor: clean_actor,
            session_id: session_id.map(ToOwned::to_owned),
            summary: safe_summary,
            detail: safe_detail,
            severity: clean_severity.to_string(),
            created_at: ts,
        })
    }

    pub fn audit_list(
        &self,
        category: Option<&str>,
        query: Option<&str>,
        limit: usize,
    ) -> Result<Vec<AuditLogRow>> {
        let max_rows = limit.clamp(1, 500) as i64;
        let cat_filter = category
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "all")
            .map(|s| s.to_ascii_lowercase());
        let q_filter = query
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{}%", escape_like_pattern(&s.to_lowercase())));

        let mut out = Vec::new();
        match (cat_filter, q_filter) {
            (Some(cat), Some(pat)) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, category, action, actor, session_id, summary, detail_json, severity, created_at
                     FROM audit_log
                     WHERE category = ?1 AND (LOWER(summary) LIKE ?2 ESCAPE '\\' OR LOWER(action) LIKE ?2 ESCAPE '\\' OR LOWER(detail_json) LIKE ?2 ESCAPE '\\')
                     ORDER BY created_at DESC LIMIT ?3",
                )?;
                for r in stmt.query_map(params![cat, pat, max_rows], map_audit_log_row)? {
                    out.push(r?);
                }
            }
            (Some(cat), None) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, category, action, actor, session_id, summary, detail_json, severity, created_at
                     FROM audit_log
                     WHERE category = ?1
                     ORDER BY created_at DESC LIMIT ?2",
                )?;
                for r in stmt.query_map(params![cat, max_rows], map_audit_log_row)? {
                    out.push(r?);
                }
            }
            (None, Some(pat)) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, category, action, actor, session_id, summary, detail_json, severity, created_at
                     FROM audit_log
                     WHERE LOWER(summary) LIKE ?1 ESCAPE '\\' OR LOWER(action) LIKE ?1 ESCAPE '\\' OR LOWER(detail_json) LIKE ?1 ESCAPE '\\'
                     ORDER BY created_at DESC LIMIT ?2",
                )?;
                for r in stmt.query_map(params![pat, max_rows], map_audit_log_row)? {
                    out.push(r?);
                }
            }
            (None, None) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, category, action, actor, session_id, summary, detail_json, severity, created_at
                     FROM audit_log
                     ORDER BY created_at DESC LIMIT ?1",
                )?;
                for r in stmt.query_map(params![max_rows], map_audit_log_row)? {
                    out.push(r?);
                }
            }
        }
        Ok(out)
    }

    pub fn audit_clear(&self) -> Result<usize> {
        let count = self.conn.execute("DELETE FROM audit_log", [])?;
        let _ = self.conn.execute("DELETE FROM audit_events", []);
        Ok(count)
    }

    pub fn checkpoint_wal(&self) -> Result<()> {
        self.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        Ok(())
    }

    // --- Batch 9: Remote SSH Hosts (B9-SSH-1) ---

    pub fn remote_host_list(&self) -> Result<Vec<RemoteHostRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, host, port, username, auth_kind, identity_file, remote_base_path,
                    last_probe_ok, last_probe_os, last_probe_agy_version, last_probed_at,
                    created_at, updated_at
             FROM remote_hosts ORDER BY updated_at DESC",
        )?;
        let mut out = Vec::new();
        for row in stmt.query_map([], map_remote_host_row)? {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn remote_host_get(&self, id: &str) -> Result<Option<RemoteHostRow>> {
        self.conn
            .query_row(
                "SELECT id, name, host, port, username, auth_kind, identity_file, remote_base_path,
                        last_probe_ok, last_probe_os, last_probe_agy_version, last_probed_at,
                        created_at, updated_at
                 FROM remote_hosts WHERE id = ?1",
                params![id],
                map_remote_host_row,
            )
            .optional()
            .map_err(Into::into)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn remote_host_create(
        &self,
        name: &str,
        host: &str,
        port: i64,
        username: &str,
        auth_kind: &str,
        identity_file: Option<&str>,
        remote_base_path: Option<&str>,
    ) -> Result<RemoteHostRow> {
        let clean_name = name.trim();
        let clean_host = host.trim();
        let clean_user = username.trim();
        if clean_name.is_empty() || clean_host.is_empty() || clean_user.is_empty() {
            anyhow::bail!("Remote host name, host, and username are required.");
        }
        let safe_port = port.clamp(1, 65535);
        let safe_auth = match auth_kind.trim().to_ascii_lowercase().as_str() {
            "password" => "password",
            "agent" => "agent",
            _ => "key",
        };
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let clean_id_file = identity_file.map(str::trim).filter(|s| !s.is_empty());
        let clean_base = remote_base_path
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("~");

        self.conn.execute(
            "INSERT INTO remote_hosts(id, name, host, port, username, auth_kind, identity_file, remote_base_path, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![id, clean_name, clean_host, safe_port, clean_user, safe_auth, clean_id_file, clean_base, ts],
        )?;
        self.remote_host_get(&id)?.context("created remote host missing")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn remote_host_update(
        &self,
        id: &str,
        name: Option<&str>,
        host: Option<&str>,
        port: Option<i64>,
        username: Option<&str>,
        auth_kind: Option<&str>,
        identity_file: Option<Option<&str>>,
        remote_base_path: Option<&str>,
    ) -> Result<RemoteHostRow> {
        let cur = self.remote_host_get(id)?.context("remote host not found")?;
        let next_name = name.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.name);
        let next_host = host.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.host);
        let next_port = port.map(|p| p.clamp(1, 65535)).unwrap_or(cur.port);
        let next_user = username.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.username);
        let next_auth = auth_kind
            .map(|a| match a.trim().to_ascii_lowercase().as_str() {
                "password" => "password".to_string(),
                "agent" => "agent".to_string(),
                _ => "key".to_string(),
            })
            .unwrap_or(cur.auth_kind);
        let next_id_file = match identity_file {
            Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(ToOwned::to_owned),
            None => cur.identity_file,
        };
        let next_base = remote_base_path
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&cur.remote_base_path);
        let ts = now_ms();

        self.conn.execute(
            "UPDATE remote_hosts
             SET name = ?1, host = ?2, port = ?3, username = ?4, auth_kind = ?5,
                 identity_file = ?6, remote_base_path = ?7, updated_at = ?8
             WHERE id = ?9",
            params![next_name, next_host, next_port, next_user, next_auth, next_id_file, next_base, ts, id],
        )?;
        self.remote_host_get(id)?.context("updated remote host missing")
    }

    pub fn remote_host_update_probe(
        &self,
        id: &str,
        ok: bool,
        os_info: Option<&str>,
        agy_version: Option<&str>,
    ) -> Result<RemoteHostRow> {
        let ts = now_ms();
        self.conn.execute(
            "UPDATE remote_hosts
             SET last_probe_ok = ?1, last_probe_os = ?2, last_probe_agy_version = ?3,
                 last_probed_at = ?4, updated_at = ?4
             WHERE id = ?5",
            params![if ok { 1 } else { 0 }, os_info, agy_version, ts, id],
        )?;
        self.remote_host_get(id)?.context("probed remote host missing")
    }

    pub fn remote_host_delete(&self, id: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE projects SET remote_host_id = NULL, remote_path = NULL WHERE remote_host_id = ?1",
            params![id],
        )?;
        self.conn.execute("DELETE FROM remote_hosts WHERE id = ?1", params![id])?;
        Ok(())
    }
}

fn compute_accumulated_elapsed(raw_run: &ModeRunRow, now: i64) -> i64 {
    if let Some(since) = raw_run.active_since_ms {
        raw_run.elapsed_ms + (now - since).max(0)
    } else {
        raw_run.elapsed_ms
    }
}

fn hydrate_mode_run_elapsed(mut row: ModeRunRow) -> ModeRunRow {
    if row.state == "running" {
        if let Some(since) = row.active_since_ms {
            row.elapsed_ms += (now_ms() - since).max(0);
        }
    }
    row
}

fn normalize_todo_status(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("pending").trim().to_lowercase().as_str() {
        "in_progress" | "running" => "in_progress",
        "completed" | "done" => "completed",
        "cancelled" | "skipped" | "failed" => "cancelled",
        _ => "pending",
    }
}

fn normalize_todo_priority(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("medium").trim().to_lowercase().as_str() {
        "high" => "high",
        "low" => "low",
        _ => "medium",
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

fn is_safe_path_segment(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn build_like_snippet(content: &str, needle: &str) -> String {
    let content_chars: Vec<char> = content.chars().collect();
    let lower_content: Vec<char> = content.to_lowercase().chars().collect();
    let lower_needle: Vec<char> = needle.to_lowercase().chars().collect();

    if lower_needle.is_empty() || content_chars.is_empty() {
        return content_chars.iter().take(120).collect();
    }

    // Find char index of case-insensitive match when lengths align; fallback to char-boundary-safe byte search
    let match_start_char = if lower_content.len() == content_chars.len() {
        lower_content
            .windows(lower_needle.len())
            .position(|w| w == lower_needle.as_slice())
    } else {
        content
            .to_lowercase()
            .find(&needle.to_lowercase())
            .map(|byte_idx| {
                let mut safe_idx = byte_idx.min(content.len());
                while safe_idx > 0 && !content.is_char_boundary(safe_idx) {
                    safe_idx -= 1;
                }
                content[..safe_idx].chars().count()
            })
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

fn classify_quota_model_group(model_id: &str) -> (&'static str, &'static str) {
    let lower = model_id.trim().to_lowercase();
    if lower.is_empty()
        || lower == "default"
        || lower.contains("gemini")
        || lower.contains("imagen")
        || lower.contains("veo")
    {
        return ("gemini", "Gemini");
    }
    if lower.contains("claude")
        || lower.contains("anthropic")
        || lower.contains("sonnet")
        || lower.contains("opus")
        || lower.contains("haiku")
    {
        return ("claude", "Claude");
    }
    if lower.contains("gpt")
        || lower.contains("openai")
        || lower.contains("codex")
        || lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4")
    {
        return ("gpt", "GPT");
    }
    ("other", "Other")
}

fn estimate_token_cost_usd(
    model_id: &str,
    input: i64,
    output: i64,
    thinking: i64,
    cached_read: i64,
) -> f64 {
    let lower = model_id.to_lowercase();
    let (in_per_m, cache_per_m, out_per_m) = if lower.contains("opus") {
        (15.0, 1.50, 75.0)
    } else if lower.contains("haiku") {
        (0.80, 0.08, 4.00)
    } else if lower.contains("claude") || lower.contains("sonnet") {
        (3.00, 0.30, 15.0)
    } else if lower.contains("flash-lite") || lower.contains("lite") || lower.contains("hydrogen") {
        (0.10, 0.025, 0.40)
    } else if lower.contains("flash") || lower.contains("argon") {
        (0.30, 0.075, 2.50)
    } else if lower.contains("gpt") || lower.contains("openai") {
        (2.50, 0.25, 10.0)
    } else {
        // Default Pro / Neon / Antigravity tier estimate
        (1.25, 0.125, 10.00)
    };
    let in_cost = (input.max(0) as f64 / 1_000_000.0) * in_per_m;
    let cache_cost = (cached_read.max(0) as f64 / 1_000_000.0) * cache_per_m;
    let out_cost = ((output.max(0) + thinking.max(0)) as f64 / 1_000_000.0) * out_per_m;
    in_cost + cache_cost + out_cost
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
        remote_host_id: row.get(9).unwrap_or(None),
        remote_path: row.get(10).unwrap_or(None),
        roots: Vec::new(),
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

fn map_remote_host_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RemoteHostRow> {
    let probe_ok: Option<i32> = row.get(8)?;
    Ok(RemoteHostRow {
        id: row.get(0)?,
        name: row.get(1)?,
        host: row.get(2)?,
        port: row.get(3)?,
        username: row.get(4)?,
        auth_kind: row.get(5)?,
        identity_file: row.get(6)?,
        remote_base_path: row.get(7)?,
        last_probe_ok: probe_ok.map(|v| v != 0),
        last_probe_os: row.get(9)?,
        last_probe_agy_version: row.get(10)?,
        last_probed_at: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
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
        fast_mode: row.get::<_, i32>(23)? != 0,
        title_source: row.get(24)?,
        custom_mode_id: row.get(25)?,
        forked_from_session_id: row.get(26)?,
        forked_from_turn_id: row.get(27)?,
        issue_ref: row
            .get::<_, Option<String>>(28)?
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok()),
        backend_id: row.get(29)?,
        created_at: row.get(30)?,
        updated_at: row.get(31)?,
    })
}

fn map_issue_trigger_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<IssueTriggerRow> {
    let labels_raw: String = row.get(5)?;
    let label_filter: Vec<String> = serde_json::from_str(&labels_raw).unwrap_or_default();
    Ok(IssueTriggerRow {
        id: row.get(0)?,
        project_id: row.get(1)?,
        name: row.get(2)?,
        provider: row.get(3)?,
        enabled: row.get::<_, i32>(4)? != 0,
        label_filter,
        assignee_filter: row.get(6)?,
        state_filter: row.get(7)?,
        poll_interval_seconds: row.get(8)?,
        max_concurrent_runs: row.get(9)?,
        backend_id: row.get(10)?,
        model_id: row.get(11)?,
        auto_run_checks: row.get::<_, i32>(12)? != 0,
        auto_create_draft_pr: row.get::<_, i32>(13)? != 0,
        prompt_template: row.get(14)?,
        last_polled_at: row.get(15)?,
        created_at: row.get(16)?,
        updated_at: row.get(17)?,
    })
}

fn map_issue_trigger_run_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<IssueTriggerRunRow> {
    Ok(IssueTriggerRunRow {
        id: row.get(0)?,
        trigger_id: row.get(1)?,
        project_id: row.get(2)?,
        provider: row.get(3)?,
        issue_key: row.get(4)?,
        issue_title: row.get(5)?,
        issue_url: row.get(6)?,
        session_id: row.get(7)?,
        worktree_path: row.get(8)?,
        branch_name: row.get(9)?,
        status: row.get(10)?,
        pr_url: row.get(11)?,
        pr_number: row.get(12)?,
        checks_status: row.get(13)?,
        last_error: row.get(14)?,
        created_at: row.get(15)?,
        updated_at: row.get(16)?,
    })
}

impl Database {
    // --- Issue Triggers & Runs ---

    pub fn issue_trigger_list(&self, project_id: Option<&str>) -> Result<Vec<IssueTriggerRow>> {
        let mut out = Vec::new();
        if let Some(pid) = project_id.map(str::trim).filter(|s| !s.is_empty()) {
            let mut stmt = self.conn.prepare(
                "SELECT id, project_id, name, provider, enabled, label_filter_json, assignee_filter,
                        state_filter, poll_interval_seconds, max_concurrent_runs, backend_id, model_id,
                        auto_run_checks, auto_create_draft_pr, prompt_template, last_polled_at, created_at, updated_at
                 FROM issue_triggers
                 WHERE project_id = ?1
                 ORDER BY updated_at DESC, created_at DESC",
            )?;
            let rows = stmt.query_map(params![pid], map_issue_trigger_row)?;
            for row in rows {
                out.push(row?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, project_id, name, provider, enabled, label_filter_json, assignee_filter,
                        state_filter, poll_interval_seconds, max_concurrent_runs, backend_id, model_id,
                        auto_run_checks, auto_create_draft_pr, prompt_template, last_polled_at, created_at, updated_at
                 FROM issue_triggers
                 ORDER BY updated_at DESC, created_at DESC",
            )?;
            let rows = stmt.query_map([], map_issue_trigger_row)?;
            for row in rows {
                out.push(row?);
            }
        }
        Ok(out)
    }

    pub fn issue_trigger_get(&self, id: &str) -> Result<Option<IssueTriggerRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, project_id, name, provider, enabled, label_filter_json, assignee_filter,
                        state_filter, poll_interval_seconds, max_concurrent_runs, backend_id, model_id,
                        auto_run_checks, auto_create_draft_pr, prompt_template, last_polled_at, created_at, updated_at
                 FROM issue_triggers
                 WHERE id = ?1",
                params![id],
                map_issue_trigger_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn issue_trigger_create(&self, input: CreateIssueTriggerInput) -> Result<IssueTriggerRow> {
        let project_id = input.project_id.trim();
        if project_id.is_empty() {
            anyhow::bail!("projectId is required");
        }
        let name = input.name.trim();
        if name.is_empty() {
            anyhow::bail!("name is required");
        }
        let provider = input.provider.trim();
        if provider.is_empty() {
            anyhow::bail!("provider is required");
        }

        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let enabled = input.enabled.unwrap_or(true);
        let labels = input.label_filter.unwrap_or_default();
        let label_filter_json = serde_json::to_string(&labels)?;
        let assignee_filter = input
            .assignee_filter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let state_filter = input
            .state_filter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("open");
        let poll_interval_seconds = input.poll_interval_seconds.unwrap_or(300).clamp(15, 86_400);
        let max_concurrent_runs = input.max_concurrent_runs.unwrap_or(2).clamp(1, 20);
        let backend_id = input
            .backend_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let model_id = input
            .model_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let auto_run_checks = input.auto_run_checks.unwrap_or(true);
        let auto_create_draft_pr = input.auto_create_draft_pr.unwrap_or(false);
        let prompt_template = input
            .prompt_template
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        self.conn.execute(
            "INSERT INTO issue_triggers(
                id, project_id, name, provider, enabled, label_filter_json, assignee_filter,
                state_filter, poll_interval_seconds, max_concurrent_runs, backend_id, model_id,
                auto_run_checks, auto_create_draft_pr, prompt_template, last_polled_at, created_at, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, NULL, ?16, ?16)",
            params![
                id,
                project_id,
                name,
                provider,
                i32::from(enabled),
                label_filter_json,
                assignee_filter,
                state_filter,
                poll_interval_seconds,
                max_concurrent_runs,
                backend_id,
                model_id,
                i32::from(auto_run_checks),
                i32::from(auto_create_draft_pr),
                prompt_template,
                ts,
            ],
        )?;

        self.issue_trigger_get(&id)?
            .context("issue trigger creation failed")
    }

    pub fn issue_trigger_update(
        &self,
        id: &str,
        patch: UpdateIssueTriggerInput,
    ) -> Result<Option<IssueTriggerRow>> {
        let Some(current) = self.issue_trigger_get(id)? else {
            return Ok(None);
        };
        let new_name = patch
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&current.name)
            .to_string();
        let new_provider = patch
            .provider
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&current.provider)
            .to_string();
        let new_enabled = patch.enabled.unwrap_or(current.enabled);
        let new_labels = patch.label_filter.unwrap_or(current.label_filter);
        let new_labels_json = serde_json::to_string(&new_labels)?;
        let new_assignee = match patch.assignee_filter {
            Some(v) => v
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            None => current.assignee_filter,
        };
        let new_state_filter = patch
            .state_filter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&current.state_filter)
            .to_string();
        let new_poll = patch
            .poll_interval_seconds
            .unwrap_or(current.poll_interval_seconds)
            .clamp(15, 86_400);
        let new_max_concurrent = patch
            .max_concurrent_runs
            .unwrap_or(current.max_concurrent_runs)
            .clamp(1, 20);
        let new_backend_id = match patch.backend_id {
            Some(v) => v
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            None => current.backend_id,
        };
        let new_model_id = match patch.model_id {
            Some(v) => v
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            None => current.model_id,
        };
        let new_auto_checks = patch.auto_run_checks.unwrap_or(current.auto_run_checks);
        let new_auto_pr = patch
            .auto_create_draft_pr
            .unwrap_or(current.auto_create_draft_pr);
        let new_prompt_template = match patch.prompt_template {
            Some(v) => v
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            None => current.prompt_template,
        };
        let new_last_polled_at = match patch.last_polled_at {
            Some(v) => v,
            None => current.last_polled_at,
        };
        let ts = now_ms();

        self.conn.execute(
            "UPDATE issue_triggers
             SET name = ?1, provider = ?2, enabled = ?3, label_filter_json = ?4,
                 assignee_filter = ?5, state_filter = ?6, poll_interval_seconds = ?7,
                 max_concurrent_runs = ?8, backend_id = ?9, model_id = ?10,
                 auto_run_checks = ?11, auto_create_draft_pr = ?12, prompt_template = ?13,
                 last_polled_at = ?14, updated_at = ?15
             WHERE id = ?16",
            params![
                new_name,
                new_provider,
                i32::from(new_enabled),
                new_labels_json,
                new_assignee,
                new_state_filter,
                new_poll,
                new_max_concurrent,
                new_backend_id,
                new_model_id,
                i32::from(new_auto_checks),
                i32::from(new_auto_pr),
                new_prompt_template,
                new_last_polled_at,
                ts,
                id,
            ],
        )?;
        self.issue_trigger_get(id)
    }

    pub fn issue_trigger_delete(&self, id: &str) -> Result<bool> {
        self.with_savepoint("sp_issue_trigger_delete", || {
            self.conn.execute(
                "DELETE FROM issue_trigger_runs WHERE trigger_id = ?1",
                params![id],
            )?;
            let affected = self
                .conn
                .execute("DELETE FROM issue_triggers WHERE id = ?1", params![id])?;
            Ok(affected > 0)
        })
    }

    pub fn issue_trigger_mark_polled(&self, id: &str, polled_at: i64) -> Result<()> {
        let ts = now_ms();
        self.conn.execute(
            "UPDATE issue_triggers SET last_polled_at = ?1, updated_at = ?2 WHERE id = ?3",
            params![polled_at, ts, id],
        )?;
        Ok(())
    }

    pub fn issue_trigger_list_runs(
        &self,
        trigger_id: Option<&str>,
        project_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<IssueTriggerRunRow>> {
        let clamped_limit = limit.clamp(1, 500) as i64;
        let tid = trigger_id.map(str::trim).filter(|s| !s.is_empty());
        let pid = project_id.map(str::trim).filter(|s| !s.is_empty());
        let mut out = Vec::new();
        match (tid, pid) {
            (Some(t), Some(p)) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, trigger_id, project_id, provider, issue_key, issue_title, issue_url,
                            session_id, worktree_path, branch_name, status, pr_url, pr_number,
                            checks_status, last_error, created_at, updated_at
                     FROM issue_trigger_runs
                     WHERE trigger_id = ?1 AND project_id = ?2
                     ORDER BY updated_at DESC, created_at DESC
                     LIMIT ?3",
                )?;
                let rows = stmt.query_map(params![t, p, clamped_limit], map_issue_trigger_run_row)?;
                for row in rows {
                    out.push(row?);
                }
            }
            (Some(t), None) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, trigger_id, project_id, provider, issue_key, issue_title, issue_url,
                            session_id, worktree_path, branch_name, status, pr_url, pr_number,
                            checks_status, last_error, created_at, updated_at
                     FROM issue_trigger_runs
                     WHERE trigger_id = ?1
                     ORDER BY updated_at DESC, created_at DESC
                     LIMIT ?2",
                )?;
                let rows = stmt.query_map(params![t, clamped_limit], map_issue_trigger_run_row)?;
                for row in rows {
                    out.push(row?);
                }
            }
            (None, Some(p)) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, trigger_id, project_id, provider, issue_key, issue_title, issue_url,
                            session_id, worktree_path, branch_name, status, pr_url, pr_number,
                            checks_status, last_error, created_at, updated_at
                     FROM issue_trigger_runs
                     WHERE project_id = ?1
                     ORDER BY updated_at DESC, created_at DESC
                     LIMIT ?2",
                )?;
                let rows = stmt.query_map(params![p, clamped_limit], map_issue_trigger_run_row)?;
                for row in rows {
                    out.push(row?);
                }
            }
            (None, None) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, trigger_id, project_id, provider, issue_key, issue_title, issue_url,
                            session_id, worktree_path, branch_name, status, pr_url, pr_number,
                            checks_status, last_error, created_at, updated_at
                     FROM issue_trigger_runs
                     ORDER BY updated_at DESC, created_at DESC
                     LIMIT ?1",
                )?;
                let rows = stmt.query_map(params![clamped_limit], map_issue_trigger_run_row)?;
                for row in rows {
                    out.push(row?);
                }
            }
        }
        Ok(out)
    }

    pub fn issue_trigger_find_run_by_session(
        &self,
        session_id: &str,
    ) -> Result<Option<IssueTriggerRunRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, trigger_id, project_id, provider, issue_key, issue_title, issue_url,
                        session_id, worktree_path, branch_name, status, pr_url, pr_number,
                        checks_status, last_error, created_at, updated_at
                 FROM issue_trigger_runs
                 WHERE session_id = ?1
                 ORDER BY updated_at DESC
                 LIMIT 1",
                params![session_id],
                map_issue_trigger_run_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn issue_trigger_get_run(&self, id: &str) -> Result<Option<IssueTriggerRunRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, trigger_id, project_id, provider, issue_key, issue_title, issue_url,
                        session_id, worktree_path, branch_name, status, pr_url, pr_number,
                        checks_status, last_error, created_at, updated_at
                 FROM issue_trigger_runs
                 WHERE id = ?1",
                params![id],
                map_issue_trigger_run_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn issue_trigger_create_run(
        &self,
        input: CreateIssueTriggerRunInput,
    ) -> Result<IssueTriggerRunRow> {
        let trigger_id = input.trigger_id.trim();
        let project_id = input.project_id.trim();
        let provider = input.provider.trim();
        let issue_key = input.issue_key.trim();
        let issue_title = input.issue_title.trim();
        let issue_url = input.issue_url.trim();
        if trigger_id.is_empty()
            || project_id.is_empty()
            || provider.is_empty()
            || issue_key.is_empty()
        {
            anyhow::bail!("triggerId, projectId, provider, and issueKey are required");
        }
        let status = input
            .status
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("queued");
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();

        if let Err(err) = self.conn.execute(
            "INSERT INTO issue_trigger_runs(
                id, trigger_id, project_id, provider, issue_key, issue_title, issue_url,
                session_id, worktree_path, branch_name, status, pr_url, pr_number,
                checks_status, last_error, created_at, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16)",
            params![
                id,
                trigger_id,
                project_id,
                provider,
                issue_key,
                issue_title,
                issue_url,
                input.session_id,
                input.worktree_path,
                input.branch_name,
                status,
                input.pr_url,
                input.pr_number,
                input.checks_status,
                input.last_error,
                ts,
            ],
        ) {
            let is_unique_violation = matches!(
                &err,
                rusqlite::Error::SqliteFailure(sqlite_err, _)
                    if sqlite_err.code == rusqlite::ErrorCode::ConstraintViolation
                        && (sqlite_err.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
                            || sqlite_err.extended_code
                                == rusqlite::ffi::SQLITE_CONSTRAINT_PRIMARYKEY)
            ) || err.to_string().contains("UNIQUE constraint failed");
            if is_unique_violation {
                anyhow::bail!(
                    "ISSUE_TRIGGER_RUN_DUPLICATE: run already exists for trigger '{trigger_id}', provider '{provider}', issue '{issue_key}'"
                );
            }
            return Err(err.into());
        }

        self.issue_trigger_get_run(&id)?
            .context("issue trigger run creation failed")
    }

    pub fn issue_trigger_count_running(&self, trigger_id: &str) -> Result<i64> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM issue_trigger_runs WHERE trigger_id = ?1 AND status = 'running'",
            params![trigger_id],
            |row| row.get(0),
        )?;
        Ok(count)
    }

    pub fn issue_trigger_find_run_by_issue(
        &self,
        trigger_id: &str,
        provider: &str,
        issue_key: &str,
    ) -> Result<Option<IssueTriggerRunRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, trigger_id, project_id, provider, issue_key, issue_title, issue_url,
                        session_id, worktree_path, branch_name, status, pr_url, pr_number,
                        checks_status, last_error, created_at, updated_at
                 FROM issue_trigger_runs
                 WHERE trigger_id = ?1 AND provider = ?2 AND issue_key = ?3
                 LIMIT 1",
                params![trigger_id, provider, issue_key],
                map_issue_trigger_run_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn issue_trigger_interrupt_stale_running(&self) -> Result<usize> {
        let ts = now_ms();
        let affected = self.conn.execute(
            "UPDATE issue_trigger_runs
             SET status = 'failed',
                 last_error = 'Interrupted by application restart',
                 updated_at = ?1
             WHERE status = 'running'",
            params![ts],
        )?;
        Ok(affected)
    }

    pub fn issue_trigger_retry_run(&self, id: &str) -> Result<Option<IssueTriggerRunRow>> {
        let Some(current) = self.issue_trigger_get_run(id)? else {
            return Ok(None);
        };
        if current.status != "failed" {
            anyhow::bail!(
                "ISSUE_TRIGGER_RUN_NOT_RETRYABLE: run '{}' has status '{}' (only 'failed' runs can be retried)",
                id,
                current.status
            );
        }
        let ts = now_ms();
        let affected = self.conn.execute(
            "UPDATE issue_trigger_runs
             SET status = 'running',
                 last_error = NULL,
                 session_id = NULL,
                 worktree_path = NULL,
                 branch_name = NULL,
                 updated_at = ?1
             WHERE id = ?2 AND status = 'failed'",
            params![ts, id],
        )?;
        if affected == 0 {
            return Ok(None);
        }
        self.issue_trigger_get_run(id)
    }

    pub fn issue_trigger_update_run(
        &self,
        id: &str,
        patch: UpdateIssueTriggerRunInput,
    ) -> Result<Option<IssueTriggerRunRow>> {
        let Some(current) = self.issue_trigger_get_run(id)? else {
            return Ok(None);
        };
        let new_issue_title = patch.issue_title.unwrap_or(current.issue_title);
        let new_issue_url = patch.issue_url.unwrap_or(current.issue_url);
        let new_session_id = match patch.session_id {
            Some(v) => v,
            None => current.session_id,
        };
        let new_worktree_path = match patch.worktree_path {
            Some(v) => v,
            None => current.worktree_path,
        };
        let new_branch_name = match patch.branch_name {
            Some(v) => v,
            None => current.branch_name,
        };
        let new_status = patch
            .status
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&current.status)
            .to_string();
        let new_pr_url = match patch.pr_url {
            Some(v) => v,
            None => current.pr_url,
        };
        let new_pr_number = match patch.pr_number {
            Some(v) => v,
            None => current.pr_number,
        };
        let new_checks_status = match patch.checks_status {
            Some(v) => v,
            None => current.checks_status,
        };
        let new_last_error = match patch.last_error {
            Some(v) => v,
            None => current.last_error,
        };
        let ts = now_ms();

        self.conn.execute(
            "UPDATE issue_trigger_runs
             SET issue_title = ?1, issue_url = ?2, session_id = ?3, worktree_path = ?4,
                 branch_name = ?5, status = ?6, pr_url = ?7, pr_number = ?8,
                 checks_status = ?9, last_error = ?10, updated_at = ?11
             WHERE id = ?12",
            params![
                new_issue_title,
                new_issue_url,
                new_session_id,
                new_worktree_path,
                new_branch_name,
                new_status,
                new_pr_url,
                new_pr_number,
                new_checks_status,
                new_last_error,
                ts,
                id,
            ],
        )?;

        self.issue_trigger_get_run(id)
    }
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
        cached_read_tokens: row.get(9)?,
        started_at: row.get(10)?,
        ended_at: row.get(11)?,
        ttft_ms: row.get(12)?,
        active_decode_ms: row.get(13)?,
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

fn map_permission_rule_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PermissionRuleRow> {
    Ok(PermissionRuleRow {
        id: row.get(0)?,
        scope: row.get(1)?,
        project_id: row.get(2)?,
        effect: row.get(3)?,
        tool_kind: row.get(4)?,
        pattern: row.get(5)?,
        description: row.get(6)?,
        enabled: row.get::<_, i32>(7)? != 0,
        priority: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

fn map_plan_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PlanApprovalRow> {
    Ok(PlanApprovalRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        kind: row.get(3)?,
        version: row.get(4)?,
        title: row.get(5)?,
        plan_markdown: row.get(6)?,
        status: row.get(7)?,
        approved_permission_mode: row.get(8)?,
        artifact_rel_path: row.get(9)?,
        artifact_sha256: row.get(10)?,
        execution_state: row.get(11)?,
        created_at: row.get(12)?,
        resolved_at: row.get(13)?,
    })
}

fn map_custom_mode_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CustomModeRow> {
    Ok(CustomModeRow {
        id: row.get(0)?,
        slug: row.get(1)?,
        name: row.get(2)?,
        description: row.get(3)?,
        system_prompt: row.get(4)?,
        default_max_turns: row.get(5)?,
        default_max_tokens: row.get(6)?,
        permission_mode: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn map_mode_run_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ModeRunRow> {
    let report_raw: Option<String> = row.get(13)?;
    let completion_report = report_raw
        .as_deref()
        .and_then(|s| serde_json::from_str::<Value>(s).ok());
    Ok(ModeRunRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        mode_id: row.get(2)?,
        input: row.get(3)?,
        stage_id: row.get(4)?,
        state: row.get(5)?,
        wait_reason: row.get(6)?,
        rounds_completed: row.get(7)?,
        max_turns: row.get(8)?,
        tokens_used: row.get(9)?,
        max_tokens: row.get(10)?,
        elapsed_ms: row.get(11)?,
        active_since_ms: row.get(12)?,
        completion_report,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
        finished_at: row.get(16)?,
    })
}

fn map_session_todo_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SessionTodoRow> {
    Ok(SessionTodoRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        content: row.get(2)?,
        status: row.get(3)?,
        priority: row.get(4)?,
        sort_order: row.get(5)?,
        updated_at: row.get(6)?,
    })
}

fn map_artifact_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ArtifactRow> {
    Ok(ArtifactRow {
        session_id: row.get(0)?,
        path: row.get(1)?,
        op: row.get(2)?,
        turn_id: row.get(3)?,
        updated_at: row.get(4)?,
    })
}

fn map_audit_log_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AuditLogRow> {
    let detail_raw: String = row.get(6)?;
    let detail: Value = serde_json::from_str(&detail_raw).unwrap_or_else(|_| json!({}));
    Ok(AuditLogRow {
        id: row.get(0)?,
        category: row.get(1)?,
        action: row.get(2)?,
        actor: row.get(3)?,
        session_id: row.get(4)?,
        summary: row.get(5)?,
        detail,
        severity: row.get(7)?,
        created_at: row.get(8)?,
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
            .plan_create_pending(&sess.id, &turn.id, "Refactor", "## Steps", None, None)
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
            .orchestrator_spawn_worker("s1", "Backend Auditor", "Audit Rust SQLite", None, Some("auto"), Some("gemini-flash"), None, None)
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

        // Cross-backend worker clears incompatible parent model when model_id is omitted
        let w_cross = db
            .orchestrator_spawn_worker(
                "s1",
                "Codex Reviewer",
                "Cross-check diff",
                None,
                Some("auto"),
                None,
                None,
                Some("codex"),
            )
            .expect("spawn cross-backend worker");
        assert_eq!(w_cross.backend_id.as_deref(), Some("codex"));
        assert_eq!(w_cross.model_id, None);
        assert_eq!(w_cross.thought_level, None);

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
        db.turn_finish(&t1.id, "completed", None, 10000, 2000, 1000, 50000, None, None)
            .expect("finish turn");
        let stats = db.stats_token_usage(30, None).expect("token stats");
        assert_eq!(stats.total_turns, 1);
        assert_eq!(stats.total_input_tokens, 10000);
        assert_eq!(stats.total_output_tokens, 2000);
        assert_eq!(stats.total_thinking_tokens, 1000);
        assert_eq!(stats.total_cached_read_tokens, 50000);
        assert!(stats.estimated_cost_usd > 0.0);
        assert_eq!(stats.by_model.len(), 1);
        assert_eq!(stats.by_model[0].model_id, "gemini-pro");
        assert_eq!(stats.by_model[0].cached_read_tokens, 50000);
        assert_eq!(stats.by_project.len(), 1);
        assert_eq!(stats.by_project[0].project_name, "MainRepo");
        assert_eq!(stats.by_project[0].cached_read_tokens, 50000);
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
        db.turn_finish(&t2.id, "completed", None, 5, 5, 0, 0, None, None).expect("finish t2");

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

    #[test]
    fn v5_to_v6_migration_modes_plans_todos_and_artifacts() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("v5.sqlite");
        let db = Database::open(&db_path).expect("open v6");

        let sess = db
            .session_create(None, Some("Mode Test"), Some("goal"), Some("auto"), None, None)
            .expect("session");
        assert!(!sess.fast_mode);
        assert_eq!(sess.title_source, "auto");

        // 1. Custom modes CRUD
        let mode = db
            .modes_create(
                "deep-audit",
                "Deep Audit",
                "Thorough security audit",
                "Audit all boundaries",
                4,
                10_000,
                Some("ask"),
            )
            .expect("create mode");
        assert_eq!(mode.slug, "deep-audit");
        assert_eq!(db.modes_list().expect("list").len(), 1);
        let updated_sess = db
            .session_update(
                &sess.id,
                Some("User Named"),
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(true),
                Some("user"),
                Some(Some(&mode.id)),
                None,
            )
            .expect("update session");
        assert!(updated_sess.fast_mode);
        assert_eq!(updated_sess.title_source, "user");
        assert_eq!(updated_sess.custom_mode_id.as_deref(), Some(mode.id.as_str()));

        // 2. Mode runs state machine & budget exhaustion
        let run = db
            .mode_run_start(&sess.id, &mode.id, "Check auth", Some(2), Some(5_000))
            .expect("start run");
        assert_eq!(run.state, "running");
        let paused = db.mode_run_pause(&run.id, Some("user_pause")).expect("pause");
        assert_eq!(paused.state, "paused");
        let resumed = db.mode_run_resume(&run.id).expect("resume");
        assert_eq!(resumed.state, "running");
        let r1 = db.mode_run_record_round(&run.id, 1_500, Some("analyze")).expect("r1");
        assert_eq!(r1.rounds_completed, 1);
        assert_eq!(r1.state, "running");
        let r2 = db.mode_run_record_round(&run.id, 1_500, Some("verify")).expect("r2");
        assert_eq!(r2.rounds_completed, 2);
        assert_eq!(r2.state, "budget_exhausted");
        assert!(db.mode_run_resume(&run.id).is_err());

        let expanded = db
            .mode_run_update_budget(&run.id, Some(5), Some(20_000))
            .expect("expand budget");
        assert_eq!(expanded.state, "paused");
        let finished = db
            .mode_run_finish(
                &run.id,
                &json!({ "summary": "All checks passed", "verified": true }),
            )
            .expect("finish");
        assert_eq!(finished.state, "completed");
        assert_eq!(
            finished.completion_report.as_ref().and_then(|v| v.get("verified")).and_then(Value::as_bool),
            Some(true)
        );

        // 3. Versioned Plan Artifacts + SHA-256 + execution_state
        let t1 = db.turn_start(&sess.id, None).expect("t1");
        let p1 = db
            .plan_create_pending(&sess.id, &t1.id, "Plan A", "# Step 1\nDo A", Some(dir.path()), None)
            .expect("p1");
        assert_eq!(p1.version, 1);
        assert!(p1.artifact_sha256.as_deref().unwrap_or("").len() == 64);
        assert!(dir.path().join(p1.artifact_rel_path.as_deref().unwrap()).exists());
        let p2 = db
            .plan_create_pending(&sess.id, &t1.id, "Plan B", "# Step 2\nDo B", Some(dir.path()), None)
            .expect("p2");
        assert_eq!(p2.version, 2);
        let approved = db.plan_resolve(&p2.id, "approved", Some("auto")).expect("approve");
        assert_eq!(approved.execution_state.as_deref(), Some("queued"));
        let running = db
            .plan_update_execution_state(&p2.id, Some("running"))
            .expect("exec running");
        assert_eq!(running.execution_state.as_deref(), Some("running"));

        // 4. Session Todos normalization (max 1 in_progress, 500 char cap, 50 item cap)
        let long_text = "x".repeat(600);
        let todos = db
            .todo_replace(
                &sess.id,
                &[
                    TodoInput { id: None, content: "First active".into(), status: Some("in_progress".into()), priority: Some("high".into()) },
                    TodoInput { id: None, content: "Second downgraded".into(), status: Some("in_progress".into()), priority: None },
                    TodoInput { id: None, content: long_text, status: Some("done".into()), priority: Some("low".into()) },
                ],
            )
            .expect("replace todos");
        assert_eq!(todos.len(), 3);
        assert_eq!(todos[0].status, "in_progress");
        assert_eq!(todos[1].status, "pending");
        assert_eq!(todos[2].status, "completed");
        assert_eq!(todos[2].content.chars().count(), 500);
        let toggled = db.todo_toggle(&sess.id, &todos[1].id).expect("toggle");
        assert_eq!(toggled[1].status, "completed");

        // 5. Artifacts upsert & list
        db.artifact_upsert(&sess.id, "src\\app.ts", "modified", Some(&t1.id))
            .expect("art1");
        db.artifact_upsert(&sess.id, "src/app.ts", "modified", Some(&t1.id))
            .expect("art1 dedupe");
        let arts = db.artifact_list(Some(&sess.id), 20).expect("list arts");
        assert_eq!(arts.len(), 1);
        assert_eq!(arts[0].path, "src/app.ts");

        // 6. Batch 7: project_delete and plugin_reviews persistence (v7)
        let proj = db
            .project_open_or_create("/tmp/b7-delete-me", Some("DeleteMe"))
            .expect("create proj");
        db.project_delete(&proj.id).expect("delete proj");
        assert!(db.project_get(&proj.id).expect("get deleted").is_none());

        let rev = db
            .plugin_review_upsert("agy-pomodoro-timer", 5, "Great focus timer!")
            .expect("upsert review");
        assert_eq!(rev.rating, 5);
        assert_eq!(rev.notes, "Great focus timer!");
        let revs = db.plugin_review_list().expect("list reviews");
        assert_eq!(revs.len(), 1);
        assert_eq!(revs[0].plugin_id, "agy-pomodoro-timer");
    }

    #[test]
    fn v7_to_v8_migration_and_audit_log_redaction() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("v7.sqlite");
        {
            let conn = Connection::open(&db_path).expect("raw v7");
            conn.execute_batch(
                "
                CREATE TABLE plugin_reviews (
                    plugin_id TEXT PRIMARY KEY,
                    rating INTEGER NOT NULL DEFAULT 0,
                    notes TEXT NOT NULL DEFAULT '',
                    updated_at INTEGER NOT NULL
                );
                INSERT INTO plugin_reviews VALUES ('p-demo', 4, 'nice', 100);
                PRAGMA user_version = 7;
                ",
            )
            .expect("seed v7");
        }

        let db = Database::open(&db_path).expect("migrate v8");
        assert_eq!(db.plugin_review_list().expect("reviews").len(), 1);

        let recorded = db
            .audit_record(
                "auth",
                "api_key.save",
                "user",
                None,
                "Saved key AIzaSyA1234567890abcdef123456 via http://u:pass123@127.0.0.1:7897 Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb",
                &json!({ "apiKey": "sk-secret1234567890abcdef", "provider": "gemini" }),
                "info",
            )
            .expect("record audit");
        assert!(!recorded.summary.contains("AIzaSyA1234567890abcdef123456"));
        assert!(!recorded.summary.contains("pass123"));
        assert!(!recorded.summary.contains("eyJhbGci"));
        assert_eq!(recorded.detail["apiKey"], "[REDACTED]");
        assert_eq!(recorded.detail["provider"], "gemini");

        db.audit_record("network", "proxy.update", "user", None, "Updated proxy", &json!({}), "warn")
            .expect("record second");

        assert_eq!(db.audit_list(None, None, 50).expect("all").len(), 2);
        assert_eq!(db.audit_list(Some("auth"), None, 50).expect("by cat").len(), 1);
        assert_eq!(db.audit_list(None, Some("proxy"), 50).expect("by query").len(), 1);

        assert_eq!(db.audit_clear().expect("clear"), 2);
        assert!(db.audit_list(None, None, 50).expect("empty").is_empty());
        db.checkpoint_wal().expect("checkpoint wal");
    }

    #[test]
    fn v8_to_v9_migration_remote_hosts_and_remote_project_binding() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("v8.sqlite");
        {
            let db = Database::open(&db_path).expect("seed");
            let _ = db.project_open_or_create("/tmp/local-v8", Some("LocalV8")).expect("proj");
        }
        // Re-open to verify idempotency and exercise remote_hosts + project_bind_remote
        let db = Database::open(&db_path).expect("reopen v9");
        let host = db
            .remote_host_create(
                "Dev Server",
                "10.0.0.42",
                2222,
                "ubuntu",
                "key",
                Some("/home/me/.ssh/id_ed25519"),
                Some("/srv/work"),
            )
            .expect("create remote host");
        assert_eq!(host.port, 2222);
        assert_eq!(host.auth_kind, "key");

        let probed = db
            .remote_host_update_probe(&host.id, true, Some("Linux 6.8 x86_64"), Some("1.9.0"))
            .expect("probe update");
        assert_eq!(probed.last_probe_ok, Some(true));
        assert_eq!(probed.last_probe_agy_version.as_deref(), Some("1.9.0"));

        let remote_proj = db
            .project_bind_remote(&host.id, "/srv/work/api", Some("Remote API"))
            .expect("bind remote project");
        assert_eq!(remote_proj.remote_host_id.as_deref(), Some(host.id.as_str()));
        assert_eq!(remote_proj.remote_path.as_deref(), Some("/srv/work/api"));
        assert!(remote_proj.root_path.starts_with("ssh://ubuntu@10.0.0.42:2222/srv/work/api"));

        db.remote_host_delete(&host.id).expect("delete remote host");
        assert!(db.remote_host_list().expect("list").is_empty());
        let after_del = db.project_get(&remote_proj.id).expect("get").expect("still exists");
        assert!(after_del.remote_host_id.is_none());
    }

    #[test]
    fn stats_quota_summary_buckets_5h_24h_7d_and_model_groups() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("quota-summary.sqlite");
        let db = Database::open(&db_path).expect("open db");

        let s_gem = db
            .session_create(None, Some("Gemini"), Some("agent"), Some("ask"), Some("gemini-4-neon"), None)
            .expect("gemini session");
        let s_claude = db
            .session_create(None, Some("Claude"), Some("agent"), Some("ask"), Some("claude-sonnet-4-6"), None)
            .expect("claude session");
        let s_gpt = db
            .session_create(None, Some("GPT"), Some("agent"), Some("ask"), Some("gpt-5.4"), None)
            .expect("gpt session");

        let now = now_ms();
        let t1 = db.turn_start(&s_gem.id, None).expect("t1");
        db.turn_finish(&t1.id, "completed", None, 1_000, 500, 200, 0, None, None).expect("f1");
        // t1: 1 hour ago -> inside 5h, 24h, 7d
        db.conn
            .execute(
                "UPDATE turns SET started_at = ?1 WHERE id = ?2",
                params![now - 3_600_000, t1.id],
            )
            .expect("backdate t1");

        let t2 = db.turn_start(&s_claude.id, None).expect("t2");
        db.turn_finish(&t2.id, "completed", None, 2_000, 1_000, 0, 0, None, None).expect("f2");
        // t2: 10 hours ago -> outside 5h, inside 24h & 7d
        db.conn
            .execute(
                "UPDATE turns SET started_at = ?1 WHERE id = ?2",
                params![now - 10 * 3_600_000, t2.id],
            )
            .expect("backdate t2");

        let t3 = db.turn_start(&s_gpt.id, None).expect("t3");
        db.turn_finish(&t3.id, "completed", None, 4_000, 1_000, 0, 0, None, None).expect("f3");
        // t3: 3 days ago -> outside 5h & 24h, inside 7d
        db.conn
            .execute(
                "UPDATE turns SET started_at = ?1 WHERE id = ?2",
                params![now - 3 * 24 * 3_600_000, t3.id],
            )
            .expect("backdate t3");

        let t4 = db.turn_start(&s_gem.id, None).expect("t4");
        db.turn_finish(&t4.id, "completed", None, 9_999, 1, 0, 0, None, None).expect("f4");
        // t4: 10 days ago -> outside 7d completely
        db.conn
            .execute(
                "UPDATE turns SET started_at = ?1 WHERE id = ?2",
                params![now - 10 * 24 * 3_600_000, t4.id],
            )
            .expect("backdate t4");

        let summary = db.stats_quota_summary(None).expect("quota summary");
        assert_eq!(summary.window_5h.turns, 1);
        assert_eq!(summary.window_5h.total_tokens, 1_700);
        assert_eq!(summary.window_24h.turns, 2);
        assert_eq!(summary.window_24h.total_tokens, 4_700);
        assert_eq!(summary.window_7d.turns, 3);
        assert_eq!(summary.window_7d.total_tokens, 9_700);
        assert_eq!(summary.by_model_group.len(), 3);
        // Sorted by tokens_5h desc, then tokens_7d desc: Gemini (1700 in 5h) -> GPT (5000 in 7d) -> Claude (3000 in 7d)
        assert_eq!(summary.by_model_group[0].group, "gemini");
        assert_eq!(summary.by_model_group[0].tokens_5h, 1_700);
        assert_eq!(summary.by_model_group[1].group, "gpt");
        assert_eq!(summary.by_model_group[1].tokens_7d, 5_000);
        assert_eq!(summary.by_model_group[2].group, "claude");
        assert_eq!(summary.by_model_group[2].tokens_24h, 3_000);

        // Verify camelCase JSON contract matches TypeScript QuotaSummaryStats
        let val = serde_json::to_value(&summary).expect("serialize");
        assert!(val.get("window5h").is_some());
        assert!(val.get("window24h").is_some());
        assert!(val.get("window7d").is_some());
        assert!(val.get("byModelGroup").is_some());
        assert_eq!(val["byModelGroup"][0]["tokens5h"], 1_700);
        assert_eq!(val["byModelGroup"][1]["tokens7d"], 5_000);
    }

    #[test]
    fn transcript_list_page_paginates_tail_to_head() {
        let dir = std::env::temp_dir().join(format!("agy_page_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("mkdir");
        let db = Database::open(&dir.join("test.sqlite")).expect("open db");
        let session = db
            .session_create(None, Some("Long Chat"), None, None, None, None)
            .expect("create session");

        for i in 1..=10 {
            db.transcript_append_block(
                &session.id,
                None,
                if i % 2 == 1 { "user" } else { "assistant" },
                "text",
                &json!({ "text": format!("msg-{i}") }),
            )
            .expect("append block");
        }

        // First page: trailing 4 blocks (seq 7..=10)
        let p1 = db
            .transcript_list_page(&session.id, 4, None)
            .expect("page 1");
        assert_eq!(p1.total_count, 10);
        assert!(p1.has_more);
        assert_eq!(p1.oldest_seq, Some(7));
        let seqs1: Vec<i64> = p1.blocks.iter().map(|b| b.seq).collect();
        assert_eq!(seqs1, vec![7, 8, 9, 10]);

        // Second page: before seq 7 -> seq 3..=6
        let p2 = db
            .transcript_list_page(&session.id, 4, p1.oldest_seq)
            .expect("page 2");
        assert_eq!(p2.total_count, 10);
        assert!(p2.has_more);
        assert_eq!(p2.oldest_seq, Some(3));
        let seqs2: Vec<i64> = p2.blocks.iter().map(|b| b.seq).collect();
        assert_eq!(seqs2, vec![3, 4, 5, 6]);

        // Third page: before seq 3 -> seq 1..=2, has_more = false
        let p3 = db
            .transcript_list_page(&session.id, 4, p2.oldest_seq)
            .expect("page 3");
        assert_eq!(p3.total_count, 10);
        assert!(!p3.has_more);
        assert_eq!(p3.oldest_seq, Some(1));
        let seqs3: Vec<i64> = p3.blocks.iter().map(|b| b.seq).collect();
        assert_eq!(seqs3, vec![1, 2]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sqlite_performance_pragmas_are_applied() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let sync_mode: i64 = db
            .conn
            .query_row("PRAGMA synchronous", [], |r| r.get(0))
            .expect("synchronous");
        let temp_store: i64 = db
            .conn
            .query_row("PRAGMA temp_store", [], |r| r.get(0))
            .expect("temp_store");
        let cache_size: i64 = db
            .conn
            .query_row("PRAGMA cache_size", [], |r| r.get(0))
            .expect("cache_size");
        let fk: i64 = db
            .conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .expect("foreign_keys");
        assert_eq!(sync_mode, 1); // NORMAL
        assert_eq!(temp_store, 2); // MEMORY
        assert_eq!(cache_size, -16000);
        assert_eq!(fk, 1);
    }

    #[test]
    fn plan_create_pending_rejects_path_traversal_and_missing_session() {
        let dir = std::env::temp_dir().join(format!("agy_plan_sec_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("mkdir");
        let db = Database::open(&dir.join("test.sqlite")).expect("open db");

        for bad_sid in ["../escape", "..\\escape", "a/b", "a\\b", "..", "", "sess.1"] {
            let err = db.plan_create_pending(
                bad_sid,
                "turn-1",
                "Bad Plan",
                "# Evil",
                Some(&dir),
                None,
            );
            assert!(err.is_err(), "expected session_id '{bad_sid}' to be rejected");
        }

        // Safe charset but non-existent session must also fail before touching filesystem
        let missing = db.plan_create_pending(
            "nonexistent-session_1",
            "turn-1",
            "Ghost Plan",
            "# Ghost",
            Some(&dir),
            None,
        );
        assert!(missing.is_err());
        assert!(!dir.join("plans").exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn build_like_snippet_handles_cjk_and_case_folding_length_mismatch_without_panic() {
        // Turkish capital I with dot ('\u{0130}') expands into 2 chars when lowercased,
        // forcing the fallback byte-search branch alongside multi-byte CJK characters.
        let content = "前缀\u{0130}中文测试内容包含目标关键字和后续文本";
        let snippet = build_like_snippet(content, "目标关键字");
        assert!(snippet.contains("目标关键字"));
    }

    #[test]
    fn v9_to_v10_migration_creates_indexes_and_checks_columns_without_swallowing_errors() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("v9_to_v10.sqlite");

        // Fresh DB reaches v10 with both new indexes present
        {
            let mut db = Database::open(&db_path).expect("open fresh db");
            let ver: i32 = db
                .conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .expect("user_version");
            assert_eq!(ver, CURRENT_SCHEMA_VERSION);

            for idx in ["idx_turns_started", "idx_blocks_turn"] {
                let exists: bool = db
                    .conn
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                        params![idx],
                        |r| r.get(0),
                    )
                    .expect("check index");
                assert!(exists, "expected index '{idx}' to exist");
            }

            // Verify table_has_column reports existing vs missing columns accurately
            let tx = db.conn.transaction().expect("tx");
            assert!(table_has_column(&tx, "projects", "remote_host_id").expect("has col"));
            assert!(!table_has_column(&tx, "projects", "nonexistent_col_xyz").expect("missing col"));
            // Verify add_column_if_missing propagates real SQL errors instead of swallowing them
            let bad = add_column_if_missing(
                &tx,
                "projects",
                "bad_col_xyz",
                "ALTER TABLE projects ADD COLUMN INVALID SYNTAX (((",
            );
            assert!(bad.is_err());
            tx.rollback().expect("rollback");

            // Simulate a v9 DB missing the two new indexes
            db.conn
                .execute_batch(
                    "
                    DROP INDEX IF EXISTS idx_turns_started;
                    DROP INDEX IF EXISTS idx_blocks_turn;
                    PRAGMA user_version = 9;
                    ",
                )
                .expect("downgrade to v9");
        }

        // Re-opening upgrades v9 -> latest and recreates both indexes cleanly
        let db = Database::open(&db_path).expect("migrate v9 -> latest");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);
        for idx in ["idx_turns_started", "idx_blocks_turn"] {
            let exists: bool = db
                .conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                    params![idx],
                    |r| r.get(0),
                )
                .expect("check index");
            assert!(exists, "expected index '{idx}' after v9 -> v10 migration");
        }
    }

    #[test]
    fn v10_to_v11_migration_and_permission_rules_crud() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("v10-upgrade.sqlite");

        {
            let db = Database::open(&db_path).expect("init");
            db.conn
                .execute_batch(
                    "
                    DROP TABLE IF EXISTS permission_rules;
                    PRAGMA user_version = 10;
                    ",
                )
                .expect("downgrade to v10");
        }

        let db = Database::open(&db_path).expect("migrate v10 -> v11");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);

        // Project scope without project_id must fail
        assert!(db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "project",
                project_id: None,
                effect: "deny",
                tool_kind: "read",
                pattern: "**/.env*",
                description: None,
                enabled: Some(true),
                priority: Some(10),
            })
            .is_err());

        let r_global = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: Some("ignored-for-global"),
                effect: "deny",
                tool_kind: "read",
                pattern: "**/.env*",
                description: Some("Block dotenv"),
                enabled: Some(true),
                priority: Some(20),
            })
            .expect("upsert global");
        assert_eq!(r_global.scope, "global");
        assert!(r_global.project_id.is_none());
        assert!(r_global.enabled);

        let r_proj = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "project",
                project_id: Some("proj-a"),
                effect: "allow",
                tool_kind: "execute",
                pattern: "pnpm test*",
                description: Some("Allow tests"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("upsert project");
        assert_eq!(r_proj.project_id.as_deref(), Some("proj-a"));

        // Listing for proj-a returns global + proj-a ordered deny -> ask -> allow
        let list_a = db.permission_rule_list(Some("proj-a")).expect("list a");
        assert_eq!(list_a.len(), 2);
        assert_eq!(list_a[0].id, r_global.id);
        assert_eq!(list_a[1].id, r_proj.id);

        // Listing for proj-b returns only global
        let list_b = db.permission_rule_list(Some("proj-b")).expect("list b");
        assert_eq!(list_b.len(), 1);
        assert_eq!(list_b[0].id, r_global.id);

        // Toggle off hides from active list
        let toggled = db
            .permission_rule_toggle(&r_global.id, false)
            .expect("toggle");
        assert!(!toggled.enabled);
        let active_a = db
            .permission_rule_list_active(Some("proj-a"))
            .expect("active a");
        assert_eq!(active_a.len(), 1);
        assert_eq!(active_a[0].id, r_proj.id);

        // Update existing rule by id
        let updated = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: Some(&r_proj.id),
                scope: "project",
                project_id: Some("proj-a"),
                effect: "ask",
                tool_kind: "execute",
                pattern: "git push*",
                description: Some("Confirm push"),
                enabled: Some(true),
                priority: Some(5),
            })
            .expect("update");
        assert_eq!(updated.id, r_proj.id);
        assert_eq!(updated.effect, "ask");
        assert_eq!(updated.pattern, "git push*");

        // Delete
        assert!(db.permission_rule_delete(&r_proj.id).expect("delete"));
        assert!(!db.permission_rule_delete(&r_proj.id).expect("delete again"));
    }

    #[test]
    fn v11_to_v12_migration_and_cached_read_tokens_stats() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("v11-upgrade.sqlite");

        {
            let db = Database::open(&db_path).expect("init");
            // Simulate a v11 database whose `turns` table predates `cached_read_tokens`
            db.conn
                .execute_batch(
                    "
                    DROP TABLE IF EXISTS turns;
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
                    PRAGMA user_version = 11;
                    ",
                )
                .expect("downgrade to v11");
        }

        let db = Database::open(&db_path).expect("migrate v11 -> v12");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);

        let sess = db
            .session_create(
                None,
                Some("Neon Cache Test"),
                Some("agent"),
                Some("ask"),
                Some("gemini-4-neon"),
                None,
            )
            .expect("create session");
        db.conn
            .execute(
                "UPDATE sessions SET acp_session_id = ?1 WHERE id = ?2",
                params!["conv-neon-123", sess.id],
            )
            .expect("bind acp_session_id");
        let t1 = db.turn_start(&sess.id, None).expect("start turn");
        let finished = db
            .turn_finish(&t1.id, "completed", None, 10_000, 1_000, 500, 250_000, None, None)
            .expect("finish turn");
        assert_eq!(finished.cached_read_tokens, 250_000);

        let stats = db.stats_token_usage(30, None).expect("stats");
        assert_eq!(stats.total_cached_read_tokens, 250_000);
        assert_eq!(stats.earliest_cached_turn_at, Some(finished.started_at));
        assert_eq!(
            stats
                .acp_session_model_map
                .get("conv-neon-123")
                .map(String::as_str),
            Some("gemini-4-neon")
        );
        assert_eq!(stats.by_model.len(), 1);
        assert_eq!(stats.by_model[0].model_id, "gemini-4-neon");
        assert_eq!(stats.by_model[0].cached_read_tokens, 250_000);
        assert_eq!(stats.by_day.len(), 1);
        assert_eq!(stats.by_day[0].cached_read_tokens, 250_000);

        // Timezone offset shifts day key cleanly (02:00 UTC -> previous calendar day in UTC-8)
        let yesterday_utc_02 = (now_ms() / 86_400_000 - 1) * 86_400_000 + 2 * 3_600_000;
        db.conn
            .execute(
                "UPDATE turns SET started_at = ?1 WHERE id = ?2",
                params![yesterday_utc_02, t1.id],
            )
            .expect("set started_at to 02:00 UTC");
        let stats_utc = db.stats_token_usage(30, Some(0)).expect("utc stats");
        let stats_pst = db.stats_token_usage(30, Some(-480)).expect("pst stats");
        assert_ne!(stats_utc.by_day[0].day, stats_pst.by_day[0].day);

        // Forked sessions preserve cached_read_tokens
        let forked = db
            .session_fork(&sess.id, Some("Forked"))
            .expect("fork session");
        let forked_turns = db.turn_list(&forked.id).expect("forked turns");
        assert_eq!(forked_turns.len(), 1);
        assert_eq!(forked_turns[0].cached_read_tokens, 250_000);
    }

    #[test]
    fn v13_session_fork_at_turn_preserves_source_and_truncates_fork() {
        let db = Database::open_in_memory().expect("db");
        let sess = db
            .session_create(None, Some("Origin"), Some("agent"), Some("auto"), None, None)
            .expect("create session");
        let issue = json!({
            "provider": "github",
            "id": "42",
            "number": 42,
            "title": "Fix login timeout",
            "url": "https://github.com/org/repo/issues/42"
        });
        let updated = db
            .session_set_issue_ref(&sess.id, Some(&issue))
            .expect("set issue ref");
        assert_eq!(
            updated.issue_ref.as_ref().and_then(|v| v.get("number")).and_then(Value::as_i64),
            Some(42)
        );

        let t1 = db.turn_start(&sess.id, Some("aaaaaaa")).expect("t1");
        db.transcript_append_block(&sess.id, Some(&t1.id), "user", "text", &json!({ "text": "Step 1" }))
            .expect("b1");
        db.transcript_append_block(&sess.id, Some(&t1.id), "assistant", "text", &json!({ "text": "Done 1" }))
            .expect("b2");
        db.turn_finish(&t1.id, "completed", Some("bbbbbbb"), 100, 50, 0, 200, None, None)
            .expect("finish t1");

        let t2 = db.turn_start(&sess.id, Some("bbbbbbb")).expect("t2");
        db.transcript_append_block(&sess.id, Some(&t2.id), "user", "text", &json!({ "text": "Step 2" }))
            .expect("b3");
        db.transcript_append_block(&sess.id, Some(&t2.id), "assistant", "text", &json!({ "text": "Done 2" }))
            .expect("b4");
        db.turn_finish(&t2.id, "completed", Some("ccccccc"), 120, 60, 0, 300, None, None)
            .expect("finish t2");

        let forked = db
            .session_fork_at_turn(
                &sess.id,
                &t1.id,
                Some("Experiment B"),
                Some("D:/wt/exp-b"),
                Some("agy/wt-exp-b"),
                Some("main"),
            )
            .expect("fork at turn 1");

        assert_eq!(forked.title, "Experiment B");
        assert_eq!(forked.acp_session_id, None);
        assert_eq!(forked.forked_from_session_id.as_deref(), Some(sess.id.as_str()));
        assert_eq!(forked.forked_from_turn_id.as_deref(), Some(t1.id.as_str()));
        assert_eq!(forked.worktree_path.as_deref(), Some("D:/wt/exp-b"));
        assert_eq!(forked.worktree_status.as_deref(), Some("active"));
        assert_eq!(
            forked.issue_ref.as_ref().and_then(|v| v.get("number")).and_then(Value::as_i64),
            Some(42)
        );

        let forked_turns = db.turn_list(&forked.id).expect("forked turns");
        assert_eq!(forked_turns.len(), 1);
        assert_eq!(forked_turns[0].post_tree_oid.as_deref(), Some("bbbbbbb"));
        let forked_blocks = db.transcript_list(&forked.id).expect("forked blocks");
        assert_eq!(forked_blocks.len(), 2);

        // Source session remains completely untouched
        assert_eq!(db.turn_list(&sess.id).expect("orig turns").len(), 2);
        assert_eq!(db.transcript_list(&sess.id).expect("orig blocks").len(), 4);
    }

    #[test]
    fn v14_migration_backend_id_and_issue_triggers_crud_and_dedupe() {
        let db = Database::open_in_memory().expect("db");
        let version: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(version, CURRENT_SCHEMA_VERSION);

        // 1. sessions.backend_id create/read/update & camelCase serialization
        let sess = db
            .session_create_extended(
                None,
                Some("Backend Session"),
                Some("agent"),
                Some("auto"),
                Some("claude-sonnet-4"),
                None,
                false,
                None,
                None,
                None,
                None,
                None,
                Some("claude-code"),
            )
            .expect("create session with backend_id");
        assert_eq!(sess.backend_id.as_deref(), Some("claude-code"));
        let sess_json = serde_json::to_value(&sess).expect("serialize session");
        assert_eq!(
            sess_json.get("backendId").and_then(Value::as_str),
            Some("claude-code")
        );

        let updated_sess = db
            .session_update(
                &sess.id,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(Some("codex-cli")),
            )
            .expect("update backend_id");
        assert_eq!(updated_sess.backend_id.as_deref(), Some("codex-cli"));

        // 2. issue_triggers CRUD & mark_polled
        let trig = db
            .issue_trigger_create(CreateIssueTriggerInput {
                project_id: "proj-1".to_string(),
                name: "Auto Fix Bugs".to_string(),
                provider: "github".to_string(),
                enabled: Some(true),
                label_filter: Some(vec!["bug".to_string(), "auto-fix".to_string()]),
                assignee_filter: Some("alice".to_string()),
                state_filter: Some("open".to_string()),
                poll_interval_seconds: Some(180),
                max_concurrent_runs: Some(3),
                backend_id: Some("agy-acp".to_string()),
                model_id: Some("gemini-2.5-pro".to_string()),
                auto_run_checks: Some(true),
                auto_create_draft_pr: Some(true),
                prompt_template: Some("Fix issue {{issue_key}}".to_string()),
            })
            .expect("create trigger");
        assert_eq!(trig.name, "Auto Fix Bugs");
        assert_eq!(trig.label_filter, vec!["bug", "auto-fix"]);
        assert_eq!(trig.poll_interval_seconds, 180);
        assert_eq!(trig.max_concurrent_runs, 3);
        assert!(trig.auto_create_draft_pr);
        assert_eq!(trig.last_polled_at, None);

        let listed = db.issue_trigger_list(Some("proj-1")).expect("list triggers");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, trig.id);

        db.issue_trigger_mark_polled(&trig.id, 1_700_000_000_000)
            .expect("mark polled");
        let after_poll = db
            .issue_trigger_get(&trig.id)
            .expect("get trigger")
            .expect("trigger exists");
        assert_eq!(after_poll.last_polled_at, Some(1_700_000_000_000));

        let patched = db
            .issue_trigger_update(
                &trig.id,
                UpdateIssueTriggerInput {
                    enabled: Some(false),
                    assignee_filter: Some(None),
                    max_concurrent_runs: Some(4),
                    ..Default::default()
                },
            )
            .expect("update trigger")
            .expect("updated trigger");
        assert!(!patched.enabled);
        assert_eq!(patched.assignee_filter, None);
        assert_eq!(patched.max_concurrent_runs, 4);

        // 3. issue_trigger_runs CRUD, UNIQUE(trigger_id, provider, issue_key) dedupe, find_run_by_session
        let run = db
            .issue_trigger_create_run(CreateIssueTriggerRunInput {
                trigger_id: trig.id.clone(),
                project_id: "proj-1".to_string(),
                provider: "github".to_string(),
                issue_key: "org/repo#101".to_string(),
                issue_title: "Crash on startup".to_string(),
                issue_url: "https://github.com/org/repo/issues/101".to_string(),
                session_id: Some(sess.id.clone()),
                worktree_path: Some("D:/wt/issue-101".to_string()),
                branch_name: Some("fix/issue-101".to_string()),
                status: Some("running".to_string()),
                ..Default::default()
            })
            .expect("create run");
        assert_eq!(run.status, "running");
        assert_eq!(run.session_id.as_deref(), Some(sess.id.as_str()));

        // Duplicate (trigger_id, provider, issue_key) must be rejected with ISSUE_TRIGGER_RUN_DUPLICATE prefix
        let dup = db.issue_trigger_create_run(CreateIssueTriggerRunInput {
            trigger_id: trig.id.clone(),
            project_id: "proj-1".to_string(),
            provider: "github".to_string(),
            issue_key: "org/repo#101".to_string(),
            issue_title: "Duplicate".to_string(),
            issue_url: "https://github.com/org/repo/issues/101".to_string(),
            ..Default::default()
        });
        let dup_err = dup.expect_err("duplicate issue run must fail UNIQUE constraint");
        assert!(
            dup_err.to_string().starts_with("ISSUE_TRIGGER_RUN_DUPLICATE: "),
            "unexpected duplicate error: {dup_err}"
        );

        let found_by_sess = db
            .issue_trigger_find_run_by_session(&sess.id)
            .expect("find by session")
            .expect("run found");
        assert_eq!(found_by_sess.id, run.id);

        // count_running & find_run_by_issue
        assert_eq!(db.issue_trigger_count_running(&trig.id).expect("count running"), 1);
        let found_by_issue = db
            .issue_trigger_find_run_by_issue(&trig.id, "github", "org/repo#101")
            .expect("find by issue")
            .expect("issue run exists");
        assert_eq!(found_by_issue.id, run.id);
        assert!(db
            .issue_trigger_find_run_by_issue(&trig.id, "github", "org/repo#999")
            .expect("missing issue")
            .is_none());

        // interrupt_stale_running marks running runs as failed and retry_run resets failed -> running
        assert_eq!(
            db.issue_trigger_interrupt_stale_running()
                .expect("interrupt stale"),
            1
        );
        assert_eq!(db.issue_trigger_count_running(&trig.id).expect("count after interrupt"), 0);
        let interrupted = db
            .issue_trigger_get_run(&run.id)
            .expect("get interrupted")
            .expect("exists");
        assert_eq!(interrupted.status, "failed");
        assert_eq!(
            interrupted.last_error.as_deref(),
            Some("Interrupted by application restart")
        );

        let retried = db
            .issue_trigger_retry_run(&run.id)
            .expect("retry failed run")
            .expect("retried run");
        assert_eq!(retried.status, "running");
        assert_eq!(retried.last_error, None);
        assert_eq!(retried.session_id, None);
        assert_eq!(retried.worktree_path, None);
        assert_eq!(retried.branch_name, None);
        assert!(
            db.issue_trigger_retry_run(&run.id).is_err(),
            "retrying a running run must fail"
        );
        assert!(db
            .issue_trigger_retry_run("non-existent-run")
            .expect("retry missing")
            .is_none());

        let updated_run = db
            .issue_trigger_update_run(
                &run.id,
                UpdateIssueTriggerRunInput {
                    status: Some("pr_opened".to_string()),
                    pr_url: Some(Some("https://github.com/org/repo/pull/202".to_string())),
                    pr_number: Some(Some(202)),
                    checks_status: Some(Some("passed".to_string())),
                    ..Default::default()
                },
            )
            .expect("update run")
            .expect("updated run");
        assert_eq!(updated_run.status, "pr_opened");
        assert_eq!(updated_run.pr_number, Some(202));
        assert_eq!(updated_run.checks_status.as_deref(), Some("passed"));

        let runs = db
            .issue_trigger_list_runs(Some(&trig.id), Some("proj-1"), 20)
            .expect("list runs");
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].id, run.id);

        assert!(db.issue_trigger_delete(&trig.id).expect("delete trigger"));
        assert!(db.issue_trigger_get(&trig.id).expect("get after delete").is_none());
        assert!(db
            .issue_trigger_list_runs(Some(&trig.id), None, 20)
            .expect("runs after delete")
            .is_empty());

        // 4. project_delete cascades issue_triggers and issue_trigger_runs
        let proj = db
            .project_open_or_create("D:/cascade-proj", Some("Cascade Proj"))
            .expect("create project");
        let cascade_trig = db
            .issue_trigger_create(CreateIssueTriggerInput {
                project_id: proj.id.clone(),
                name: "Cascade Trigger".to_string(),
                provider: "github".to_string(),
                ..Default::default()
            })
            .expect("create cascade trigger");
        let _cascade_run = db
            .issue_trigger_create_run(CreateIssueTriggerRunInput {
                trigger_id: cascade_trig.id.clone(),
                project_id: proj.id.clone(),
                provider: "github".to_string(),
                issue_key: "org/repo#777".to_string(),
                issue_title: "Cleanup test".to_string(),
                issue_url: "https://github.com/org/repo/issues/777".to_string(),
                ..Default::default()
            })
            .expect("create cascade run");
        db.project_delete(&proj.id).expect("delete project");
        assert!(db
            .issue_trigger_list(Some(&proj.id))
            .expect("list after project delete")
            .is_empty());
        assert!(db
            .issue_trigger_list_runs(Some(&cascade_trig.id), None, 20)
            .expect("runs after project delete")
            .is_empty());
    }

    #[test]
    fn v13_to_v14_file_migration_and_reopen_idempotency() {
        let dir = std::env::temp_dir().join(format!("agy-db-v13-v14-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let db_path = dir.join("test.sqlite");

        // 1. Create a real v13 SQLite database on disk (without backend_id or issue_triggers tables)
        {
            let conn = Connection::open(&db_path).expect("open raw v13");
            conn.execute_batch(
                "
                CREATE TABLE sessions (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NULL,
                    title TEXT NOT NULL,
                    mode TEXT NOT NULL DEFAULT 'agent',
                    permission_mode TEXT NOT NULL DEFAULT 'auto',
                    model_id TEXT NULL,
                    cwd TEXT NULL,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    archived INTEGER NOT NULL DEFAULT 0,
                    worktree_path TEXT NULL,
                    branch_name TEXT NULL,
                    acp_session_id TEXT NULL,
                    issue_ref_json TEXT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                INSERT INTO sessions(id, title, created_at, updated_at)
                VALUES ('sess-v13', 'Legacy v13 Session', 1000, 1000);
                PRAGMA user_version = 13;
                ",
            )
            .expect("seed v13 schema");
        }

        // 2. Open with Database::open -> migrates v13 -> v14 cleanly
        {
            let db = Database::open(&db_path).expect("migrate v13 -> v14");
            let ver: i32 = db
                .conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .expect("user_version");
            assert_eq!(ver, CURRENT_SCHEMA_VERSION);

            // sessions.backend_id column added while preserving legacy row
            let backend_id: Option<String> = db
                .conn
                .query_row(
                    "SELECT backend_id FROM sessions WHERE id = 'sess-v13'",
                    [],
                    |r| r.get(0),
                )
                .expect("select backend_id");
            assert_eq!(backend_id, None);

            // Verify idx_issue_trigger_runs_trigger_updated exists
            let idx_count: i64 = db
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_issue_trigger_runs_trigger_updated'",
                    [],
                    |r| r.get(0),
                )
                .expect("check index");
            assert_eq!(idx_count, 1);

            // Drop the new index to simulate an older v14 DB, then verify reopen backfills it
            db.conn
                .execute("DROP INDEX idx_issue_trigger_runs_trigger_updated", [])
                .expect("drop index");
        }

        // 3. Reopen the v14 file DB -> idempotent migration + index backfill
        {
            let db = Database::open(&db_path).expect("reopen v14 idempotently");
            let ver: i32 = db
                .conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .expect("user_version on reopen");
            assert_eq!(ver, CURRENT_SCHEMA_VERSION);
            let idx_count: i64 = db
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_issue_trigger_runs_trigger_updated'",
                    [],
                    |r| r.get(0),
                )
                .expect("check backfilled index");
            assert_eq!(idx_count, 1);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn v14_to_v15_turn_telemetry_migration_and_persistence() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let db_path = dir.path().join("v14_telemetry.sqlite");

        // 1. Seed an authentic v14 schema (all tables initialized, turns without ttft_ms/active_decode_ms)
        {
            let db = Database::open(&db_path).expect("init base db");
            db.conn
                .execute_batch(
                    "
                    ALTER TABLE turns DROP COLUMN ttft_ms;
                    ALTER TABLE turns DROP COLUMN active_decode_ms;
                    INSERT INTO sessions(id, title, created_at, updated_at)
                    VALUES ('s-v14', 'V14 Telemetry', 1000, 1000);
                    INSERT INTO turns(id, session_id, seq, status, input_tokens, output_tokens, thinking_tokens, cached_read_tokens, started_at, ended_at)
                    VALUES ('t-v14', 's-v14', 1, 'completed', 500, 120, 30, 200, 1000, 2000);
                    PRAGMA user_version = 14;
                    ",
                )
                .expect("downgrade turns to v14");
        }

        // 2. Open with Database::open -> migrates v14 -> v15 cleanly and idempotently
        {
            let db = Database::open(&db_path).expect("migrate v14 -> v15");
            let ver: i32 = db
                .conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .expect("user_version");
            assert_eq!(ver, CURRENT_SCHEMA_VERSION);

            let legacy = db
                .turn_get("t-v14")
                .expect("get legacy turn")
                .expect("legacy turn present");
            assert_eq!(legacy.ttft_ms, None);
            assert_eq!(legacy.active_decode_ms, None);
        }

        // 3. Reopen idempotently + persist ttft_ms and active_decode_ms + preserve on fork
        {
            let db = Database::open(&db_path).expect("reopen v15");
            let t2 = db.turn_start("s-v14", None).expect("start t2");
            let finished = db
                .turn_finish(
                    &t2.id,
                    "completed",
                    None,
                    1200,
                    480,
                    120,
                    900,
                    Some(412),
                    Some(3200),
                )
                .expect("finish t2");
            assert_eq!(finished.ttft_ms, Some(412));
            assert_eq!(finished.active_decode_ms, Some(3200));

            let turns = db.turn_list("s-v14").expect("turn list");
            assert_eq!(turns.len(), 2);
            assert_eq!(turns[1].ttft_ms, Some(412));
            assert_eq!(turns[1].active_decode_ms, Some(3200));

            let forked = db
                .session_fork("s-v14", Some("Forked v15"))
                .expect("fork v15");
            let forked_turns = db.turn_list(&forked.id).expect("forked turns");
            assert_eq!(forked_turns.len(), 2);
            assert_eq!(forked_turns[1].ttft_ms, Some(412));
            assert_eq!(forked_turns[1].active_decode_ms, Some(3200));

            let forked_at = db
                .session_fork_at_turn("s-v14", &t2.id, Some("Forked at t2"), None, None, None)
                .expect("fork at turn v15");
            let forked_at_turns = db.turn_list(&forked_at.id).expect("forked at turns");
            assert_eq!(forked_at_turns.len(), 2);
            assert_eq!(forked_at_turns[1].ttft_ms, Some(412));
            assert_eq!(forked_at_turns[1].active_decode_ms, Some(3200));
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
