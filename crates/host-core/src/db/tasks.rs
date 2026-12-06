use super::sessions::map_session_row;
use super::{now_ms, Database, ScheduledRunRow, ScheduledTaskRow, SessionRow};
use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

impl Database {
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
                    created_at, updated_at, bot_id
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
                        created_at, updated_at, bot_id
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

    pub fn schedule_set_bot_id(&self, id: &str, bot_id: Option<&str>) -> Result<ScheduledTaskRow> {
        let cleaned = bot_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE scheduled_tasks SET bot_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![cleaned, ts, id],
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
                    import_source, import_external_id, fast_mode, title_source, custom_mode_id, forked_from_session_id, forked_from_turn_id, issue_ref_json, backend_id, created_at, updated_at, bot_id, memory_paused, participant_bot_ids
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

}

fn map_scheduled_task_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ScheduledTaskRow> {
    let weekdays_raw: String = row.get(7)?;
    let weekdays: Vec<i64> = serde_json::from_str(&weekdays_raw).unwrap_or_default();
    Ok(ScheduledTaskRow {
        id: row.get(0)?,
        name: row.get(1)?,
        project_id: row.get(2)?,
        bot_id: row.get(21).unwrap_or(None),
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

