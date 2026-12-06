use super::{
    now_ms, Database, ImportedBlockInput, SessionRow, TranscriptBlockRow, TurnRow,
};
use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use uuid::Uuid;

impl Database {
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
                    import_source, import_external_id, fast_mode, title_source, custom_mode_id, forked_from_session_id, forked_from_turn_id, issue_ref_json, backend_id, created_at, updated_at, bot_id, memory_paused, participant_bot_ids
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
                        import_source, import_external_id, fast_mode, title_source, custom_mode_id, forked_from_session_id, forked_from_turn_id, issue_ref_json, backend_id, created_at, updated_at, bot_id, memory_paused, participant_bot_ids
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

    pub fn session_update_memory_settings(
        &self,
        id: &str,
        bot_id: Option<Option<&str>>,
        memory_paused: Option<bool>,
    ) -> Result<SessionRow> {
        let current = self.session_get(id)?.context("session not found")?;
        let new_bot_id = match bot_id {
            Some(v) => v
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            None => current.bot_id,
        };
        let new_paused = memory_paused.unwrap_or(current.memory_paused);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE sessions SET bot_id = ?1, memory_paused = ?2, updated_at = ?3 WHERE id = ?4",
            params![new_bot_id, i32::from(new_paused), ts, id],
        )?;
        self.session_get(id)?.context("session disappeared")
    }

    pub fn session_update_participant_bots(
        &self,
        id: &str,
        participant_bot_ids: &[String],
    ) -> Result<SessionRow> {
        let mut cleaned: Vec<String> = Vec::new();
        for raw in participant_bot_ids {
            let trimmed = raw.trim();
            if !trimmed.is_empty() && !cleaned.iter().any(|x| x == trimmed) {
                cleaned.push(trimmed.to_string());
            }
            if cleaned.len() >= 8 {
                break;
            }
        }
        let encoded = serde_json::to_string(&cleaned)?;
        let ts = now_ms();
        self.conn.execute(
            "UPDATE sessions SET participant_bot_ids = ?1, updated_at = ?2 WHERE id = ?3",
            params![encoded, ts, id],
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

        let participant_json = serde_json::to_string(&source.participant_bot_ids)?;
        self.conn.execute(
            "INSERT INTO sessions(id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived, backend_id, bot_id, memory_paused, participant_bot_ids, created_at, updated_at)
             VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 0, 0, ?8, ?9, ?10, ?11, ?12, ?12)",
            params![
                new_id,
                source.project_id,
                new_title,
                source.mode,
                source.permission_mode,
                source.model_id,
                source.thought_level,
                source.backend_id,
                source.bot_id,
                i32::from(source.memory_paused),
                participant_json,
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
}

pub(super) fn map_session_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SessionRow> {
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
        bot_id: row.get(32).unwrap_or(None),
        participant_bot_ids: row
            .get::<_, Option<String>>(34)
            .unwrap_or(None)
            .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
            .unwrap_or_default(),
        memory_paused: row.get::<_, i32>(33).unwrap_or(0) != 0,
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

