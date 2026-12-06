use super::{param_str, MethodNotFound};
use crate::{review, worktree, HostContext};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "review.status" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(review::status(project_path)?)?)
        }

        "review.capturePreTurn" => {
            let project_path = param_str(params, "projectPath")?;
            let (is_git_repo, tree_oid) = review::capture_tree_snapshot(project_path)?;
            Ok(json!({ "isGitRepo": is_git_repo, "treeOid": tree_oid }))
        }

        "review.capturePostTurn" => {
            let session_id = param_str(params, "sessionId")?;
            let turn_id = param_str(params, "turnId")?;
            let project_path = param_str(params, "projectPath")?;
            let pre_tree_oid = params.get("preTreeOid").and_then(Value::as_str);
            // Execute all external git diff/cat-file processes WITHOUT holding the global SQLite
            // mutex so concurrent fast reads (`session.get`, `permission.evaluate`) never stall.
            let (post_tree_oid, prepared) =
                review::compute_post_turn_snapshots(project_path, pre_tree_oid)?;
            let snapshots = if prepared.is_empty() {
                Vec::new()
            } else {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let rows =
                    review::persist_post_turn_snapshots(&db, session_id, turn_id, prepared)?;
                for snap in &rows {
                    let _ = db.artifact_upsert(session_id, &snap.rel_path, &snap.op, Some(turn_id));
                }
                rows
            };
            Ok(json!({
                "postTreeOid": post_tree_oid,
                "snapshots": snapshots,
            }))
        }

        "review.listTurnSnapshots" => {
            let session_id = param_str(params, "sessionId")?;
            let db = ctx.read_db();
            Ok(serde_json::to_value(
                db.review_list_turn_snapshots(session_id)?,
            )?)
        }

        "review.workingTreeDiff" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(review::working_tree_diff(project_path)?)?)
        }

        "review.rollbackSnapshot" => {
            let project_path = param_str(params, "projectPath")?;
            let snapshot_id = param_str(params, "snapshotId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(review::rollback_snapshot(
                &db,
                project_path,
                snapshot_id,
            )?)?)
        }

        "review.rollbackTurn" => {
            let project_path = param_str(params, "projectPath")?;
            let turn_id = param_str(params, "turnId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(review::rollback_turn(
                &db,
                project_path,
                turn_id,
            )?)?)
        }

        "review.applyTreeSnapshotToDir" => {
            let target_dir = param_str(params, "targetDir")?;
            let tree_oid = param_str(params, "treeOid")?;
            review::apply_tree_snapshot_to_dir(target_dir, tree_oid)?;
            Ok(json!({ "ok": true }))
        }

        "review.commit" => {
            let project_path = param_str(params, "projectPath")?;
            let message = param_str(params, "message")?;
            let rel_paths = params.get("relPaths").and_then(Value::as_array).map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(ToOwned::to_owned)
                    .collect::<Vec<_>>()
            });
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(review::commit(
                &db,
                project_path,
                message,
                rel_paths.as_deref(),
            )?)?)
        }

        "review.listBranches" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(review::list_branches(project_path)?)?)
        }

        "review.checkoutBranch" => {
            let project_path = param_str(params, "projectPath")?;
            let branch = param_str(params, "branch")?;
            let create = params
                .get("create")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            // Execute git checkout without holding the global SQLite mutex
            let res = review::checkout_or_create_branch(project_path, branch, create)?;
            if res.ok {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let _ = db.audit_log(
                    None,
                    "review.checkoutBranch",
                    json!({
                        "projectPath": project_path,
                        "branch": res.branch,
                        "created": res.created,
                    }),
                );
            }
            Ok(serde_json::to_value(res)?)
        }

        "review.commitLog" => {
            let project_path = param_str(params, "projectPath")?;
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(20) as usize;
            Ok(serde_json::to_value(review::commit_log(
                project_path,
                limit,
            )?)?)
        }

        "review.commitDiff" => {
            let project_path = param_str(params, "projectPath")?;
            let hash = param_str(params, "hash")?;
            Ok(serde_json::to_value(review::commit_diff(
                project_path,
                hash,
            )?)?)
        }

        "review.pushBranch" => {
            let project_path = param_str(params, "projectPath")?;
            let remote = params.get("remote").and_then(Value::as_str);
            let branch = params.get("branch").and_then(Value::as_str);
            // Execute network git push without holding the global SQLite mutex
            let res = review::push_branch(project_path, remote, branch)?;
            {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let _ = db.audit_log(
                    None,
                    "review.pushBranch",
                    json!({
                        "projectPath": project_path,
                        "remote": res.remote,
                        "branch": res.branch,
                        "ok": res.ok,
                    }),
                );
            }
            Ok(serde_json::to_value(res)?)
        }

        "worktree.probe" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(worktree::probe(project_path)?)?)
        }

        "worktree.provisionDir" => {
            let project_path = param_str(params, "projectPath")?;
            let base_branch = params.get("baseBranch").and_then(Value::as_str);
            let branch_name = params.get("branchName").and_then(Value::as_str);
            let clone_ignored_deps = params
                .get("cloneIgnoredDeps")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let created = worktree::create_with_branch_and_deps(
                project_path,
                base_branch,
                branch_name,
                clone_ignored_deps,
            )?;
            Ok(json!({
                "worktreePath": created.worktree_path,
                "branch": created.branch,
                "baseBranch": created.base_branch,
                "isDirty": created.is_dirty,
            }))
        }

        "worktree.create" => {
            let project_id = param_str(params, "projectId")?;
            let project_path = param_str(params, "projectPath")?;
            let session_title = params.get("sessionTitle").and_then(Value::as_str);
            let base_branch = params.get("baseBranch").and_then(Value::as_str);
            let branch_name = params.get("branchName").and_then(Value::as_str);
            let clone_ignored_deps = params
                .get("cloneIgnoredDeps")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let mode = params.get("mode").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let model_id = params.get("modelId").and_then(Value::as_str);
            let thought_level = params.get("thoughtLevel").and_then(Value::as_str);
            let parent_session_id = params
                .get("parentSessionId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let worker_role = params.get("workerRole").and_then(Value::as_str);
            let worker_task = params.get("workerTask").and_then(Value::as_str);
            let mut parent_backend_id: Option<String> = None;
            if let Some(pid) = parent_session_id {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let parent = db
                    .session_get(pid)?
                    .ok_or_else(|| anyhow::anyhow!("parent session not found: {pid}"))?;
                parent_backend_id = parent.backend_id;
            }
            let created = worktree::create_with_branch_and_deps(
                project_path,
                base_branch,
                branch_name,
                clone_ignored_deps,
            )?;
            let default_title = format!("Isolated ({})", created.branch);
            let title = session_title
                .filter(|t| !t.trim().is_empty())
                .unwrap_or(&default_title);
            let explicit_backend_id = params
                .get("backendId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let eff_backend_id = explicit_backend_id.or(parent_backend_id.as_deref());
            let is_cross_backend = explicit_backend_id
                .is_some_and(|b| parent_backend_id.as_deref().unwrap_or("antigravity") != b);
            let eff_model_id = if is_cross_backend && model_id.is_none() {
                None
            } else {
                model_id
            };
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let mut session = db.session_create_extended(
                Some(project_id),
                Some(title),
                mode,
                permission_mode,
                eff_model_id,
                thought_level,
                false,
                None,
                Some(&created.worktree_path),
                Some(&created.branch),
                Some(&created.base_branch),
                Some("active"),
                eff_backend_id,
            )?;
            if let Some(pid) = parent_session_id {
                session = db.session_attach_worker_lineage(
                    &session.id,
                    pid,
                    worker_role,
                    worker_task,
                )?;
            }
            Ok(json!({
                "session": session,
                "isDirty": created.is_dirty,
            }))
        }

        "worktree.list" => {
            let project_path = param_str(params, "projectPath")?;
            Ok(serde_json::to_value(worktree::list(project_path)?)?)
        }

        "worktree.status" => {
            let project_path = param_str(params, "projectPath")?;
            let worktree_path = param_str(params, "worktreePath")?;
            let base_branch = param_str(params, "baseBranch")?;
            Ok(serde_json::to_value(worktree::status(
                project_path,
                worktree_path,
                base_branch,
            )?)?)
        }

        "worktree.sync" => {
            let project_path = param_str(params, "projectPath")?;
            let worktree_path = param_str(params, "worktreePath")?;
            let base_branch = param_str(params, "baseBranch")?;
            Ok(serde_json::to_value(worktree::sync(
                project_path,
                worktree_path,
                base_branch,
            )?)?)
        }

        "worktree.merge" => {
            let project_path = param_str(params, "projectPath")?;
            let worktree_path = param_str(params, "worktreePath")?;
            let branch = param_str(params, "branch")?;
            let base_branch = param_str(params, "baseBranch")?;
            let preview_only = params
                .get("previewOnly")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let res = worktree::merge(project_path, worktree_path, branch, base_branch, preview_only)?;
            if !preview_only && res.ok {
                if let Some(sid) = session_id {
                    let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = db.session_set_worktree_status(sid, Some("merged"));
                }
            }
            Ok(serde_json::to_value(res)?)
        }

        "worktree.cleanup" => {
            let project_path = param_str(params, "projectPath")?;
            let worktree_path = param_str(params, "worktreePath")?;
            let branch = param_str(params, "branch")?;
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let force = params
                .get("force")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let res = worktree::cleanup(project_path, worktree_path, branch, force)?;
            if let Some(sid) = session_id {
                let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
                let _ = db.session_set_worktree_status(sid, Some("cleaned"));
            }
            Ok(serde_json::to_value(res)?)
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
