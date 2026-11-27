use anyhow::{Context, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use uuid::Uuid;

const CURRENT_SCHEMA_VERSION: i32 = 1;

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
pub struct ProjectRow {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub pinned: bool,
    pub archived: bool,
    pub sort_order: i64,
    pub created_at: i64,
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
    pub created_at: i64,
    pub updated_at: i64,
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

    pub fn project_list(&self, include_archived: bool) -> Result<Vec<ProjectRow>> {
        let sql = if include_archived {
            "SELECT id, name, root_path, pinned, archived, sort_order, created_at, updated_at
             FROM projects ORDER BY pinned DESC, sort_order ASC, updated_at DESC"
        } else {
            "SELECT id, name, root_path, pinned, archived, sort_order, created_at, updated_at
             FROM projects WHERE archived = 0 ORDER BY pinned DESC, sort_order ASC, updated_at DESC"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map([], map_project_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn project_open_or_create(&self, root_path: &str, name: Option<&str>) -> Result<ProjectRow> {
        let normalized = normalize_project_path(root_path);
        if let Some(existing) = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, created_at, updated_at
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
            "INSERT INTO projects(id, name, root_path, pinned, archived, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, 0, 0, ?4, ?4)",
            params![id, derived_name, normalized, ts],
        )?;
        self.project_get(&id)?.context("failed to load created project")
    }

    pub fn project_get(&self, id: &str) -> Result<Option<ProjectRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, created_at, updated_at
                 FROM projects WHERE id = ?1",
                params![id],
                map_project_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn project_update(
        &self,
        id: &str,
        name: Option<&str>,
        pinned: Option<bool>,
        archived: Option<bool>,
        sort_order: Option<i64>,
    ) -> Result<ProjectRow> {
        let current = self.project_get(id)?.context("project not found")?;
        let new_name = name.unwrap_or(&current.name);
        let new_pinned = pinned.unwrap_or(current.pinned);
        let new_archived = archived.unwrap_or(current.archived);
        let new_sort = sort_order.unwrap_or(current.sort_order);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE projects SET name = ?1, pinned = ?2, archived = ?3, sort_order = ?4, updated_at = ?5 WHERE id = ?6",
            params![new_name, i32::from(new_pinned), i32::from(new_archived), new_sort, ts, id],
        )?;
        self.project_get(id)?.context("project disappeared")
    }

    // --- Sessions ---

    pub fn session_list(
        &self,
        project_id: Option<Option<&str>>,
        include_archived: bool,
    ) -> Result<Vec<SessionRow>> {
        let mut sql = String::from(
            "SELECT id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived, created_at, updated_at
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

    pub fn session_create(
        &self,
        project_id: Option<&str>,
        title: Option<&str>,
        mode: Option<&str>,
        permission_mode: Option<&str>,
        model_id: Option<&str>,
        thought_level: Option<&str>,
    ) -> Result<SessionRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let title_val = title
            .filter(|t| !t.trim().is_empty())
            .unwrap_or("New Session");
        let mode_val = mode.unwrap_or("agent");
        let perm_val = permission_mode.unwrap_or("ask");

        self.conn.execute(
            "INSERT INTO sessions(id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived, created_at, updated_at)
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, ?8, ?8)",
            params![id, project_id, title_val, mode_val, perm_val, model_id, thought_level, ts],
        )?;
        self.session_get(&id)?.context("session creation failed")
    }

    pub fn session_get(&self, id: &str) -> Result<Option<SessionRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived, created_at, updated_at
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

    pub fn session_delete(&self, id: &str) -> Result<()> {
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
        }

        self.session_get(&new_id)?
            .context("forked session disappeared")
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
        self.transcript_get_block(id)?.context("block not found")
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

fn map_project_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectRow> {
    Ok(ProjectRow {
        id: row.get(0)?,
        name: row.get(1)?,
        root_path: row.get(2)?,
        pinned: row.get::<_, i32>(3)? != 0,
        archived: row.get::<_, i32>(4)? != 0,
        sort_order: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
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
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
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
}
