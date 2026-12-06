use super::{param_str, MethodNotFound};
use crate::{db, HostContext};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "session.list" => {
            let include_archived = params
                .get("includeArchived")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let project_filter = match params.get("projectId") {
                None => None,
                Some(Value::Null) => Some(None),
                Some(Value::String(s)) => Some(Some(s.as_str())),
                _ => None,
            };
            let db = ctx.read_db();
            Ok(serde_json::to_value(
                db.session_list(project_filter, include_archived)?,
            )?)
        }

        "session.create" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let title = params.get("title").and_then(Value::as_str);
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let backend_id = params.get("backendId").and_then(Value::as_str);
            let bot_id = params.get("botId").map(|v| v.as_str());
            let participant_bot_ids: Option<Vec<String>> = params
                .get("participantBotIds")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect()
                });
            let memory_paused = params.get("memoryPaused").and_then(Value::as_bool);
            let is_scheduled = params
                .get("isScheduled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let scheduled_task_id = params.get("scheduledTaskId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let mut created = db.session_create_extended(
                project_id,
                title,
                mode,
                permission_mode,
                model_id,
                thought_level,
                is_scheduled,
                scheduled_task_id,
                None,
                None,
                None,
                None,
                backend_id,
            )?;
            if bot_id.is_some() || memory_paused.is_some() {
                created = db.session_update_memory_settings(&created.id, bot_id, memory_paused)?;
            }
            if let Some(ref participants) = participant_bot_ids {
                created = db.session_update_participant_bots(&created.id, participants)?;
            }
            Ok(serde_json::to_value(created)?)
        }

        "session.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.session_get(id)?)?)
        }

        "session.update" => {
            let id = param_str(params, "id")?;
            let title = params.get("title").and_then(Value::as_str);
            let acp_session_id = params.get("acpSessionId").map(|v| v.as_str());
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").map(|v| v.as_str());
            let thought_level = params.get("thoughtLevel").map(|v| v.as_str());
            let pinned = params.get("pinned").and_then(Value::as_bool);
            let archived = params.get("archived").and_then(Value::as_bool);
            let fast_mode = params.get("fastMode").and_then(Value::as_bool);
            let title_source = params.get("titleSource").and_then(Value::as_str);
            let custom_mode_id = params.get("customModeId").map(|v| v.as_str());
            let backend_id = params.get("backendId").map(|v| v.as_str());
            let bot_id = params.get("botId").map(|v| v.as_str());
            let participant_bot_ids: Option<Vec<String>> = params
                .get("participantBotIds")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect()
                });
            let memory_paused = params.get("memoryPaused").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let mut updated = db.session_update(
                id,
                title,
                acp_session_id,
                mode,
                permission_mode,
                model_id,
                thought_level,
                pinned,
                archived,
                fast_mode,
                title_source,
                custom_mode_id,
                backend_id,
            )?;
            if bot_id.is_some() || memory_paused.is_some() {
                updated = db.session_update_memory_settings(id, bot_id, memory_paused)?;
            }
            if let Some(ref participants) = participant_bot_ids {
                updated = db.session_update_participant_bots(id, participants)?;
            }
            Ok(serde_json::to_value(updated)?)
        }

        "session.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.session_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        "session.fork" => {
            let id = param_str(params, "id")?;
            let title = params.get("title").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.session_fork(id, title)?)?)
        }

        "session.forkAtTurn" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = param_str(params, "turnId")?;
            let title = params.get("title").and_then(Value::as_str);
            let worktree_path = params.get("worktreePath").and_then(Value::as_str);
            let worktree_branch = params.get("worktreeBranch").and_then(Value::as_str);
            let worktree_base_branch = params.get("worktreeBaseBranch").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.session_fork_at_turn(
                session_id,
                turn_id,
                title,
                worktree_path,
                worktree_branch,
                worktree_base_branch,
            )?)?)
        }

        "session.setIssueRef" => {
            let id = param_str(params, "id")?;
            let issue_ref = params.get("issueRef");
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.session_set_issue_ref(id, issue_ref)?)?)
        }

        "session.branchAndTruncate" => {
            let session_id = param_str(params, "sessionId")?;
            let from_block_id = params.get("fromBlockId").and_then(Value::as_str);
            let from_turn_id = params.get("fromTurnId").and_then(Value::as_str);
            let branch_title = params.get("branchTitle").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let (session, branch) = db.session_branch_and_truncate(
                session_id,
                from_block_id,
                from_turn_id,
                branch_title,
            )?;
            Ok(json!({ "session": session, "branch": branch }))
        }

        "session.importCreate" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let title = param_str(params, "title")?;
            let import_source = param_str(params, "importSource")?;
            let import_external_id = param_str(params, "importExternalId")?;
            let created_at = params.get("createdAt").and_then(Value::as_i64);
            let blocks: Vec<db::ImportedBlockInput> = params
                .get("blocks")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let (session, skipped_duplicate) = db.session_import_create(
                project_id,
                title,
                import_source,
                import_external_id,
                created_at,
                &blocks,
            )?;
            Ok(json!({ "session": session, "skippedDuplicate": skipped_duplicate }))
        }

        "turn.start" => {
            let session_id = param_str(params, "sessionId")?;
            let pre_tree_oid = params.get("preTreeOid").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.turn_start(session_id, pre_tree_oid)?)?)
        }

        "turn.startWithUserMessage" => {
            let session_id = param_str(params, "sessionId")?;
            let pre_tree_oid = params.get("preTreeOid").and_then(Value::as_str);
            let payload = params.get("payload").cloned().unwrap_or_else(|| json!({}));
            let mut db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let (turn, block) =
                db.turn_start_with_user_message(session_id, pre_tree_oid, &payload)?;
            Ok(json!({ "turn": turn, "block": block }))
        }

        "turn.finish" => {
            let turn_id = param_str(params, "turnId")?;
            let status = param_str(params, "status")?;
            let post_tree_oid = params.get("postTreeOid").and_then(Value::as_str);
            let input_tokens = params.get("inputTokens").and_then(Value::as_i64).unwrap_or(0);
            let output_tokens = params.get("outputTokens").and_then(Value::as_i64).unwrap_or(0);
            let thinking_tokens = params.get("thinkingTokens").and_then(Value::as_i64).unwrap_or(0);
            let cached_read_tokens = params
                .get("cachedReadTokens")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let ttft_ms = params.get("ttftMs").and_then(Value::as_i64);
            let active_decode_ms = params.get("activeDecodeMs").and_then(Value::as_i64);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.turn_finish(
                turn_id,
                status,
                post_tree_oid,
                input_tokens,
                output_tokens,
                thinking_tokens,
                cached_read_tokens,
                ttft_ms,
                active_decode_ms,
            )?)?)
        }

        "turn.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.turn_list(session_id)?)?)
        }

        "transcript.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.transcript_list(session_id)?)?)
        }

        "transcript.listPage" => {
            let session_id = param_str(params, "sessionId")?;
            let limit = params.get("limit").and_then(Value::as_i64).unwrap_or(120);
            let before_seq = params.get("beforeSeq").and_then(Value::as_i64);
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.transcript_list_page(
                session_id,
                limit,
                before_seq,
            )?)?)
        }

        "transcript.appendBlock" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = params.get("turnId").and_then(Value::as_str);
            let role = param_str(params, "role")?;
            let kind = param_str(params, "kind")?;
            let payload = params.get("payload").cloned().unwrap_or_else(|| json!({}));
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.transcript_append_block(
                session_id,
                turn_id,
                role,
                kind,
                &payload,
            )?)?)
        }

        "transcript.updateBlock" => {
            let id = param_str(params, "id")?;
            let payload = params.get("payload").cloned().unwrap_or_else(|| json!({}));
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.transcript_update_block(id, &payload)?)?)
        }

        "context.listCheckpoints" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.context_list_checkpoints(session_id)?,
            )?)
        }

        "context.createCheckpoint" => {
            let session_id = param_str(params, "sessionId")?;
            let summary = param_str(params, "summary")?;
            let compacted_block_count = params
                .get("compactedBlockCount")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let estimated_tokens_before = params
                .get("estimatedTokensBefore")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let estimated_tokens_after = params
                .get("estimatedTokensAfter")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.context_create_checkpoint(
                session_id,
                summary,
                compacted_block_count,
                estimated_tokens_before,
                estimated_tokens_after,
            )?)?)
        }

        "search.transcripts" => {
            let query = param_str(params, "query")?;
            let project_id = params.get("projectId").and_then(Value::as_str);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(20) as usize;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.search_transcripts(
                query, project_id, limit,
            )?)?)
        }

        "todo.list" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.todo_list(session_id)?)?)
        }

        "todo.replace" => {
            let session_id = param_str(params, "sessionId")?;
            let todos: Vec<db::TodoInput> = params
                .get("todos")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.todo_replace(session_id, &todos)?)?)
        }

        "todo.toggle" => {
            let session_id = param_str(params, "sessionId")?;
            let todo_id = param_str(params, "todoId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.todo_toggle(session_id, todo_id)?)?)
        }

        "todo.clear" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.todo_clear(session_id)?;
            Ok(json!({ "ok": true }))
        }

        "artifacts.list" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(100) as usize;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.artifact_list(session_id, limit)?)?)
        }

        "artifacts.upsert" => {
            let session_id = param_str(params, "sessionId")?;
            let path = param_str(params, "path")?;
            let op = params.get("op").and_then(Value::as_str).unwrap_or("modified");
            let turn_id = params.get("turnId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.artifact_upsert(session_id, path, op, turn_id)?,
            )?)
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
