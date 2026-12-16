use serde::{Deserialize, Serialize};
use serde_json::Value;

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
    pub long_term_memory_enabled: bool,
    pub long_term_memory_bank_id: Option<String>,
    pub share_bot_memory: bool,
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
    pub category: String,
    pub valid_from: i64,
    pub invalidated_at: Option<i64>,
    pub superseded_by_id: Option<String>,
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
    pub bot_id: Option<String>,
    pub participant_bot_ids: Vec<String>,
    pub memory_paused: bool,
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
pub struct TokenUsageBotRow {
    pub bot_id: Option<String>,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub thinking_tokens: i64,
    pub cached_read_tokens: i64,
    pub turns: i64,
    pub estimated_cost_usd: f64,
    pub completed_turns: i64,
    pub failed_turns: i64,
    pub cancelled_turns: i64,
    pub avg_ttft_ms: Option<i64>,
    pub avg_duration_ms: Option<i64>,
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
    pub by_bot: Vec<TokenUsageBotRow>,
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
    pub bot_id: Option<String>,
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

