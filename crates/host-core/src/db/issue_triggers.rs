use super::{
    now_ms, CreateIssueTriggerInput, CreateIssueTriggerRunInput, Database, IssueTriggerRow,
    IssueTriggerRunRow, UpdateIssueTriggerInput, UpdateIssueTriggerRunInput,
};
use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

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
