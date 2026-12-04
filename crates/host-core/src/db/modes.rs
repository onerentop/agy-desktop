use super::{
    normalize_slug, now_ms, sha256_hex, CustomModeRow, Database, ModeRunRow, PlanApprovalRow,
};
use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use std::path::Path;
use uuid::Uuid;

impl Database {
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


fn is_safe_path_segment(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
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

