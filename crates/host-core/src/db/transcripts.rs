use super::{
    now_ms, ArtifactRow, ContextCheckpointRow, Database, SessionTodoRow, TodoInput,
    TranscriptBlockRow, TranscriptPageResult, TranscriptSearchHitRow,
};
use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

impl Database {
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

        let mut has_more = (rows_desc.len() as i64) > clamped_limit;
        if has_more {
            rows_desc.truncate(clamped_limit as usize);
        }
        rows_desc.reverse();

        // Keep pagination aligned to complete Turn boundaries so long multi-tool turns
        // (e.g. >120 thinking/tool_call blocks) never split mid-turn and hide the user prompt.
        // Fetch a contiguous `[aligned_start_seq, first_seq)` slice so `oldest_seq` cursor
        // pagination remains gap-free and deterministic.
        const MAX_TURN_ALIGNMENT_EXTRA: i64 = 600;
        if has_more {
            if let Some((first_seq, Some(first_turn_id))) = rows_desc
                .first()
                .map(|b| (b.seq, b.turn_id.as_deref()))
            {
                let min_turn_seq: Option<i64> = self
                    .conn
                    .query_row(
                        "SELECT MIN(seq) FROM transcript_blocks
                         WHERE session_id = ?1 AND turn_id = ?2 AND seq < ?3",
                        params![session_id, first_turn_id, first_seq],
                        |row| row.get(0),
                    )
                    .optional()?
                    .flatten();

                if let Some(target_start_seq) = min_turn_seq {
                    let aligned_start_seq =
                        target_start_seq.max(first_seq - MAX_TURN_ALIGNMENT_EXTRA);
                    if aligned_start_seq < first_seq {
                        let mut stmt = self.conn.prepare(
                            "SELECT id, session_id, turn_id, role, kind, payload_json, seq, created_at
                             FROM transcript_blocks
                             WHERE session_id = ?1 AND seq >= ?2 AND seq < ?3
                             ORDER BY seq ASC",
                        )?;
                        let mapped = stmt.query_map(
                            params![session_id, aligned_start_seq, first_seq],
                            map_block_row,
                        )?;
                        let mut prefix: Vec<TranscriptBlockRow> = Vec::new();
                        for row in mapped {
                            prefix.push(row?);
                        }
                        if !prefix.is_empty() {
                            prefix.extend(rows_desc);
                            rows_desc = prefix;
                        }
                    }
                }
            }
        }

        let oldest_seq = rows_desc.first().map(|b| b.seq);
        if has_more {
            if let Some(cur_oldest) = oldest_seq {
                has_more = self.conn.query_row(
                    "SELECT EXISTS(
                        SELECT 1 FROM transcript_blocks
                        WHERE session_id = ?1 AND seq < ?2
                    )",
                    params![session_id, cur_oldest],
                    |row| row.get::<_, i64>(0),
                )? != 0;
            } else {
                has_more = false;
            }
        }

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

    pub(super) fn fts_insert_block(&self, block_id: &str, session_id: &str, kind: &str, payload: &Value) {
        let text = extract_block_search_text(kind, payload);
        if !text.is_empty() {
            let _ = self.conn.execute(
                "INSERT INTO transcript_fts(content_text, block_id, session_id) VALUES (?1, ?2, ?3)",
                params![text, block_id, session_id],
            );
        }
    }

    pub(super) fn fts_upsert_block(&self, block_id: &str, session_id: &str, kind: &str, payload: &Value) {
        let _ = self.conn.execute(
            "DELETE FROM transcript_fts WHERE block_id = ?1",
            params![block_id],
        );
        self.fts_insert_block(block_id, session_id, kind, payload);
    }

    pub(super) fn transcript_get_block(&self, id: &str) -> Result<Option<TranscriptBlockRow>> {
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

pub(super) fn extract_block_search_text(kind: &str, payload: &Value) -> String {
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

pub(super) fn escape_like_pattern(raw: &str) -> String {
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


pub(super) fn build_like_snippet(content: &str, needle: &str) -> String {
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

