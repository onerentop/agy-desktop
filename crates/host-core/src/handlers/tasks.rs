use super::{param_str, MethodNotFound};
use crate::{db, HostContext};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "schedule.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.schedule_list()?)?)
        }

        "schedule.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.schedule_get(id)?)?)
        }

        "schedule.create" => {
            let name = param_str(params, "name")?;
            let project_id = params.get("projectId").and_then(Value::as_str);
            let prompt = param_str(params, "prompt")?;
            let schedule_kind = params
                .get("scheduleKind")
                .and_then(Value::as_str)
                .unwrap_or("manual");
            let interval_minutes = params.get("intervalMinutes").and_then(Value::as_i64);
            let time_of_day = params.get("timeOfDay").and_then(Value::as_str);
            let weekdays: Vec<i64> = params
                .get("weekdays")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_i64).collect())
                .unwrap_or_default();
            let cron_expr = params.get("cronExpr").and_then(Value::as_str);
            let session_mode = params
                .get("sessionMode")
                .and_then(Value::as_str)
                .unwrap_or("agent");
            let permission_mode = params
                .get("permissionMode")
                .and_then(Value::as_str)
                .unwrap_or("auto");
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let session_strategy = params
                .get("sessionStrategy")
                .and_then(Value::as_str)
                .unwrap_or("new");
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let next_run_at = params.get("nextRunAt").and_then(Value::as_i64);
            let bot_id = params.get("botId").map(|v| v.as_str());
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let mut created = db.schedule_create(
                name,
                project_id,
                prompt,
                schedule_kind,
                interval_minutes,
                time_of_day,
                &weekdays,
                cron_expr,
                session_mode,
                permission_mode,
                model_id,
                thought_level,
                session_strategy,
                enabled,
                next_run_at,
            )?;
            if let Some(bid) = bot_id {
                created = db.schedule_set_bot_id(&created.id, bid)?;
            }
            Ok(serde_json::to_value(created)?)
        }

        "schedule.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let project_id = params.get("projectId").map(|v| v.as_str());
            let bot_id = params.get("botId").map(|v| v.as_str());
            let prompt = params.get("prompt").and_then(Value::as_str);
            let schedule_kind = params.get("scheduleKind").and_then(Value::as_str);
            let interval_minutes = params.get("intervalMinutes").map(|v| v.as_i64());
            let time_of_day = params.get("timeOfDay").map(|v| v.as_str());
            let weekdays: Option<Vec<i64>> = params
                .get("weekdays")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_i64).collect());
            let cron_expr = params.get("cronExpr").map(|v| v.as_str());
            let session_mode = params.get("sessionMode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").map(|v| v.as_str());
            let thought_level = params.get("thoughtLevel").map(|v| v.as_str());
            let session_strategy = params.get("sessionStrategy").and_then(Value::as_str);
            let bound_session_id = params.get("boundSessionId").map(|v| v.as_str());
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let next_run_at = params.get("nextRunAt").map(|v| v.as_i64());
            let last_run_at = params.get("lastRunAt").map(|v| v.as_i64());
            let last_status = params.get("lastStatus").map(|v| v.as_str());
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let mut updated = db.schedule_update(
                id,
                name,
                project_id,
                prompt,
                schedule_kind,
                interval_minutes,
                time_of_day,
                weekdays.as_deref(),
                cron_expr,
                session_mode,
                permission_mode,
                model_id,
                thought_level,
                session_strategy,
                bound_session_id,
                enabled,
                next_run_at,
                last_run_at,
                last_status,
            )?;
            if let Some(bid) = bot_id {
                updated = db.schedule_set_bot_id(id, bid)?;
            }
            Ok(serde_json::to_value(updated)?)
        }

        "schedule.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.schedule_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        "schedule.listRuns" => {
            let task_id = param_str(params, "taskId")?;
            let limit = params.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.schedule_list_runs(task_id, limit)?)?)
        }

        "schedule.createRun" => {
            let task_id = param_str(params, "taskId")?;
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let trigger_kind = params
                .get("triggerKind")
                .and_then(Value::as_str)
                .unwrap_or("schedule");
            let status = params
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("running");
            let error_code = params.get("errorCode").and_then(Value::as_str);
            let error_message = params.get("errorMessage").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.schedule_create_run(
                task_id,
                session_id,
                trigger_kind,
                status,
                error_code,
                error_message,
            )?)?)
        }

        "schedule.finishRun" => {
            let run_id = param_str(params, "runId")?;
            let status = param_str(params, "status")?;
            let error_code = params.get("errorCode").and_then(Value::as_str);
            let error_message = params.get("errorMessage").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.schedule_finish_run(
                run_id,
                status,
                error_code,
                error_message,
            )?)?)
        }

        "orchestrator.listWorkers" => {
            let parent_session_id = param_str(params, "parentSessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.orchestrator_list_workers(parent_session_id)?,
            )?)
        }

        "orchestrator.spawnWorker" => {
            let parent_session_id = param_str(params, "parentSessionId")?;
            let role = param_str(params, "role")?;
            let task = param_str(params, "task")?;
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let backend_id = params.get("backendId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.orchestrator_spawn_worker(
                parent_session_id,
                role,
                task,
                mode,
                permission_mode,
                model_id,
                thought_level,
                backend_id,
            )?)?)
        }

        "orchestrator.updateWorkerStatus" => {
            let session_id = param_str(params, "sessionId")?;
            let status = param_str(params, "status")?;
            let summary = params.get("summary").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.orchestrator_update_worker_status(session_id, status, summary)?,
            )?)
        }

        "orchestrator.summarizeToParent" => {
            let parent_session_id = param_str(params, "parentSessionId")?;
            let worker_ids: Option<Vec<String>> = params
                .get("workerSessionIds")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect()
                });
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(db.orchestrator_summarize_to_parent(parent_session_id, worker_ids.as_deref())?)
        }

        "modes.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.modes_list()?)?)
        }

        "modes.create" => {
            let slug = param_str(params, "slug")?;
            let name = param_str(params, "name")?;
            let description = params.get("description").and_then(Value::as_str).unwrap_or("");
            let system_prompt = params.get("systemPrompt").and_then(Value::as_str).unwrap_or("");
            let default_max_turns = params
                .get("defaultMaxTurns")
                .and_then(Value::as_i64)
                .unwrap_or(12);
            let default_max_tokens = params
                .get("defaultMaxTokens")
                .and_then(Value::as_i64)
                .unwrap_or(250_000);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.modes_create(
                slug,
                name,
                description,
                system_prompt,
                default_max_turns,
                default_max_tokens,
                permission_mode,
            )?)?)
        }

        "modes.update" => {
            let id = param_str(params, "id")?;
            let slug = params.get("slug").and_then(Value::as_str);
            let name = params.get("name").and_then(Value::as_str);
            let description = params.get("description").and_then(Value::as_str);
            let system_prompt = params.get("systemPrompt").and_then(Value::as_str);
            let default_max_turns = params.get("defaultMaxTurns").and_then(Value::as_i64);
            let default_max_tokens = params.get("defaultMaxTokens").and_then(Value::as_i64);
            let permission_mode = params.get("permissionMode").map(|v| v.as_str());
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.modes_update(
                id,
                slug,
                name,
                description,
                system_prompt,
                default_max_turns,
                default_max_tokens,
                permission_mode,
            )?)?)
        }

        "modes.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.modes_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        "modeRun.get" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_get(session_id)?)?)
        }

        "modeRun.start" => {
            let session_id = param_str(params, "sessionId")?;
            let mode_id = param_str(params, "modeId")?;
            let input = params.get("input").and_then(Value::as_str).unwrap_or("");
            let max_turns = params.get("maxTurns").and_then(Value::as_i64);
            let max_tokens = params.get("maxTokens").and_then(Value::as_i64);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_start(
                session_id, mode_id, input, max_turns, max_tokens,
            )?)?)
        }

        "modeRun.pause" => {
            let id = param_str(params, "id")?;
            let wait_reason = params.get("waitReason").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_pause(id, wait_reason)?)?)
        }

        "modeRun.resume" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_resume(id)?)?)
        }

        "modeRun.stop" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_stop(id)?)?)
        }

        "modeRun.updateBudget" => {
            let id = param_str(params, "id")?;
            let max_turns = params.get("maxTurns").and_then(Value::as_i64);
            let max_tokens = params.get("maxTokens").and_then(Value::as_i64);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.mode_run_update_budget(id, max_turns, max_tokens)?,
            )?)
        }

        "modeRun.recordRound" => {
            let id = param_str(params, "id")?;
            let delta_tokens = params
                .get("deltaTokens")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let stage_id = params.get("stageId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.mode_run_record_round(id, delta_tokens, stage_id)?,
            )?)
        }

        "modeRun.finish" => {
            let id = param_str(params, "id")?;
            let report = params
                .get("completionReport")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mode_run_finish(id, &report)?)?)
        }

        "bg.start" => {
            let session_id = param_str(params, "sessionId")?;
            let cwd = param_str(params, "cwd")?;
            let command = param_str(params, "command")?;
            Ok(serde_json::to_value(
                ctx.bg_tasks.start(session_id, cwd, command)?,
            )?)
        }

        "bg.list" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            Ok(serde_json::to_value(ctx.bg_tasks.list(session_id))?)
        }

        "bg.getOutput" => {
            let id = param_str(params, "id")?;
            Ok(serde_json::to_value(ctx.bg_tasks.get_output(id)?)?)
        }

        "bg.stop" => {
            let id = param_str(params, "id")?;
            Ok(serde_json::to_value(ctx.bg_tasks.stop(id)?)?)
        }

        "bg.remove" => {
            let id = param_str(params, "id")?;
            ctx.bg_tasks.remove(id)?;
            Ok(json!({ "ok": true }))
        }

        "issueTrigger.list" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.issue_trigger_list(project_id)?)?)
        }

        "issueTrigger.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.issue_trigger_get(id)?)?)
        }

        "issueTrigger.create" => {
            let project_id = param_str(params, "projectId")?.to_string();
            let name = param_str(params, "name")?.to_string();
            let provider = param_str(params, "provider")?.to_string();
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let label_filter = params
                .get("labelFilter")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                });
            let assignee_filter = params
                .get("assigneeFilter")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let state_filter = params
                .get("stateFilter")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let poll_interval_seconds = params.get("pollIntervalSeconds").and_then(Value::as_i64);
            let max_concurrent_runs = params.get("maxConcurrentRuns").and_then(Value::as_i64);
            let backend_id = params
                .get("backendId")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let model_id = params
                .get("modelId")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let auto_run_checks = params.get("autoRunChecks").and_then(Value::as_bool);
            let auto_create_draft_pr = params.get("autoCreateDraftPr").and_then(Value::as_bool);
            let prompt_template = params
                .get("promptTemplate")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let created = db.issue_trigger_create(db::CreateIssueTriggerInput {
                project_id,
                name,
                provider,
                enabled,
                label_filter,
                assignee_filter,
                state_filter,
                poll_interval_seconds,
                max_concurrent_runs,
                backend_id,
                model_id,
                auto_run_checks,
                auto_create_draft_pr,
                prompt_template,
            })?;
            Ok(serde_json::to_value(created)?)
        }

        "issueTrigger.update" => {
            let id = param_str(params, "id")?;
            let patch = db::UpdateIssueTriggerInput {
                name: params.get("name").and_then(Value::as_str).map(ToOwned::to_owned),
                provider: params
                    .get("provider")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                enabled: params.get("enabled").and_then(Value::as_bool),
                label_filter: params
                    .get("labelFilter")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_str)
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect::<Vec<_>>()
                    }),
                assignee_filter: params
                    .get("assigneeFilter")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                state_filter: params
                    .get("stateFilter")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                poll_interval_seconds: params.get("pollIntervalSeconds").and_then(Value::as_i64),
                max_concurrent_runs: params.get("maxConcurrentRuns").and_then(Value::as_i64),
                backend_id: params
                    .get("backendId")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                model_id: params
                    .get("modelId")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                auto_run_checks: params.get("autoRunChecks").and_then(Value::as_bool),
                auto_create_draft_pr: params.get("autoCreateDraftPr").and_then(Value::as_bool),
                prompt_template: params
                    .get("promptTemplate")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                last_polled_at: params.get("lastPolledAt").map(Value::as_i64),
            };
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.issue_trigger_update(id, patch)?)?)
        }

        "issueTrigger.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let deleted = db.issue_trigger_delete(id)?;
            Ok(json!({ "ok": deleted }))
        }

        "issueTrigger.markPolled" => {
            let id = param_str(params, "id")?;
            let polled_at = params
                .get("polledAt")
                .and_then(Value::as_i64)
                .unwrap_or_else(db::now_ms);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.issue_trigger_mark_polled(id, polled_at)?;
            Ok(json!({ "ok": true, "polledAt": polled_at }))
        }

        "issueTrigger.listRuns" => {
            let trigger_id = params.get("triggerId").and_then(Value::as_str);
            let project_id = params.get("projectId").and_then(Value::as_str);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .map(|v| v as usize)
                .unwrap_or(50);
            let db = ctx.read_db();
            Ok(serde_json::to_value(
                db.issue_trigger_list_runs(trigger_id, project_id, limit)?,
            )?)
        }

        "issueTrigger.findRunBySession" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(
                db.issue_trigger_find_run_by_session(session_id)?,
            )?)
        }

        "issueTrigger.getRun" => {
            let id = param_str(params, "id")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(db.issue_trigger_get_run(id)?)?)
        }

        "issueTrigger.countRunning" => {
            let trigger_id = param_str(params, "triggerId")?;
            let db = ctx.read_db();
            let count = db.issue_trigger_count_running(trigger_id)?;
            Ok(json!({ "count": count }))
        }

        "issueTrigger.hasIssue" => {
            let trigger_id = param_str(params, "triggerId")?;
            let provider = param_str(params, "provider")?;
            let issue_key = param_str(params, "issueKey")?;
            let db = ctx.read_db();
            let run = db.issue_trigger_find_run_by_issue(trigger_id, provider, issue_key)?;
            Ok(json!({ "exists": run.is_some(), "run": run }))
        }

        "issueTrigger.interruptStaleRunning" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let interrupted_count = db.issue_trigger_interrupt_stale_running()?;
            Ok(json!({ "interruptedCount": interrupted_count }))
        }

        "issueTrigger.retryRun" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.issue_trigger_retry_run(id)?)?)
        }

        "issueTrigger.createRun" => {
            let trigger_id = param_str(params, "triggerId")?.to_string();
            let project_id = param_str(params, "projectId")?.to_string();
            let provider = param_str(params, "provider")?.to_string();
            let issue_key = param_str(params, "issueKey")?.to_string();
            let issue_title = params
                .get("issueTitle")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let issue_url = params
                .get("issueUrl")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let created = db.issue_trigger_create_run(db::CreateIssueTriggerRunInput {
                trigger_id,
                project_id,
                provider,
                issue_key,
                issue_title,
                issue_url,
                session_id: params
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                worktree_path: params
                    .get("worktreePath")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                branch_name: params
                    .get("branchName")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                status: params
                    .get("status")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                pr_url: params
                    .get("prUrl")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                pr_number: params.get("prNumber").and_then(Value::as_i64),
                checks_status: params
                    .get("checksStatus")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                last_error: params
                    .get("lastError")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            })?;
            Ok(serde_json::to_value(created)?)
        }

        "issueTrigger.updateRun" => {
            let id = param_str(params, "id")?;
            let patch = db::UpdateIssueTriggerRunInput {
                issue_title: params
                    .get("issueTitle")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                issue_url: params
                    .get("issueUrl")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                session_id: params
                    .get("sessionId")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                worktree_path: params
                    .get("worktreePath")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                branch_name: params
                    .get("branchName")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                status: params
                    .get("status")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
                pr_url: params
                    .get("prUrl")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                pr_number: params.get("prNumber").map(Value::as_i64),
                checks_status: params
                    .get("checksStatus")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
                last_error: params
                    .get("lastError")
                    .map(|v| v.as_str().map(ToOwned::to_owned)),
            };
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.issue_trigger_update_run(id, patch)?,
            )?)
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
