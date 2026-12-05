use crate::db::{sha256_hex, Database, ReviewSnapshotRow};
use crate::workspace::resolve_jailed_path;
use anyhow::{bail, Context, Result};
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::delivery::validate_commit_hash;
use super::diff::{parse_batch_unified_diff, parse_diff_tree_raw, parse_porcelain_z_paths};
use super::{
    has_head_commit, is_git_repo, run_git, truncate_utf8_bytes, TempIndexGuard,
    MAX_DIFF_BYTES_PER_FILE, MAX_SNAPSHOT_FILES,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub rolled_back_paths: Vec<String>,
}

pub struct PreparedSnapshot {
    pub rel_path: String,
    pub op: &'static str,
    pub pre_hash: Option<String>,
    pub post_hash: Option<String>,
    pub pre_blob_oid: Option<String>,
    pub hunks: Vec<String>,
}

/// Capture full workspace tree (including modified AND newly created untracked files) using an
/// isolated temporary GIT_INDEX_FILE + `git write-tree`, never touching the user's index or stash.
///
/// Two-tier fast path:
/// 1. Clean working tree + HEAD exists -> returns `HEAD^{tree}` directly (~240ms on Windows).
/// 2. Dirty working tree -> copies the live `.git/index` (preserving stat-cache for all unchanged
///    files) and runs `git -c core.autocrlf=false add -A -- <dirty_paths>` only on the paths
///    reported by `git status --porcelain -z` (cuts dirty-tree snapshots from ~1.73s to ~0.67s
///    with a byte-identical tree SHA-1).
pub fn capture_tree_snapshot(project_path: &str) -> Result<(bool, Option<String>)> {
    // Combined probe: check work-tree membership, locate `.git/index`, and resolve HEAD^{tree}.
    let probe = run_git(
        project_path,
        &[
            "rev-parse",
            "--is-inside-work-tree",
            "--git-path",
            "index",
            "HEAD^{tree}",
        ],
        None,
    );
    let (git_index_path, head_tree_oid): (Option<PathBuf>, Option<String>) = match probe {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let mut lines = stdout.lines().map(str::trim).filter(|l| !l.is_empty());
            let inside = lines.next().unwrap_or("");
            if inside != "true" {
                return Ok((false, None));
            }
            let idx_rel = lines.next().map(|p| {
                let pb = PathBuf::from(p);
                if pb.is_absolute() {
                    pb
                } else {
                    Path::new(project_path).join(pb)
                }
            });
            let tree = lines.next().map(ToOwned::to_owned);
            (idx_rel, tree)
        }
        _ => {
            // Either not a git repo, or unborn repo with no HEAD commit yet.
            if !is_git_repo(project_path) {
                return Ok((false, None));
            }
            let idx_rel = run_git(project_path, &["rev-parse", "--git-path", "index"], None)
                .ok()
                .filter(|o| o.status.success())
                .map(|o| {
                    let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
                    let pb = PathBuf::from(s);
                    if pb.is_absolute() {
                        pb
                    } else {
                        Path::new(project_path).join(pb)
                    }
                });
            (idx_rel, None)
        }
    };

    let status_out = run_git(
        project_path,
        &["status", "--porcelain", "-z", "--untracked-files=all"],
        None,
    );
    let dirty_paths: Option<Vec<String>> = match status_out {
        Ok(st) if st.status.success() => {
            if st.stdout.is_empty() {
                if let Some(ref tree_oid) = head_tree_oid {
                    return Ok((true, Some(tree_oid.clone())));
                }
            }
            Some(parse_porcelain_z_paths(&st.stdout))
        }
        _ => None,
    };

    let guard = TempIndexGuard::new();
    let mut copied_index = false;
    if let Some(ref idx_src) = git_index_path {
        if idx_src.is_file() && fs::copy(idx_src, &guard.path).is_ok() {
            copied_index = true;
        }
    }

    if !copied_index && head_tree_oid.is_some() {
        let rt = run_git(project_path, &["read-tree", "HEAD"], Some(&guard.path))?;
        if !rt.status.success() {
            bail!(
                "git read-tree HEAD failed: {}",
                String::from_utf8_lossy(&rt.stderr)
            );
        }
    }

    let mut targeted_ok = false;
    if copied_index {
        if let Some(ref paths) = dirty_paths {
            if !paths.is_empty() && paths.len() <= MAX_SNAPSHOT_FILES {
                let mut args: Vec<&str> = Vec::with_capacity(paths.len() + 5);
                args.extend_from_slice(&["-c", "core.autocrlf=false", "add", "-A", "--"]);
                for p in paths {
                    args.push(p.as_str());
                }
                if let Ok(add) = run_git(project_path, &args, Some(&guard.path)) {
                    if add.status.success() {
                        targeted_ok = true;
                    }
                }
            } else if paths.is_empty() {
                targeted_ok = true;
            }
        }
    }

    if !targeted_ok {
        let add = run_git(
            project_path,
            &["-c", "core.autocrlf=false", "add", "-A"],
            Some(&guard.path),
        )?;
        if !add.status.success() {
            bail!("git add -A failed: {}", String::from_utf8_lossy(&add.stderr));
        }
    }

    let wt = run_git(project_path, &["write-tree"], Some(&guard.path))?;
    if !wt.status.success() {
        bail!(
            "git write-tree failed: {}",
            String::from_utf8_lossy(&wt.stderr)
        );
    }

    let oid = String::from_utf8_lossy(&wt.stdout).trim().to_string();
    Ok((true, Some(oid)))
}

/// Computes post-turn tree snapshot and per-file diffs purely via Git + filesystem I/O
/// WITHOUT holding the global SQLite mutex, preventing long-running git diffs from blocking
/// concurrent fast RPCs such as `session.get` or `permission.evaluate`.
pub fn compute_post_turn_snapshots(
    project_path: &str,
    pre_tree_oid: Option<&str>,
) -> Result<(Option<String>, Vec<PreparedSnapshot>)> {
    let (is_repo, post_oid) = capture_tree_snapshot(project_path)?;
    if !is_repo {
        return Ok((None, Vec::new()));
    }
    let (Some(pre), Some(post)) = (pre_tree_oid, post_oid.as_deref()) else {
        return Ok((post_oid, Vec::new()));
    };
    if pre == post {
        return Ok((post_oid, Vec::new()));
    }

    let raw = run_git(
        project_path,
        &["diff-tree", "-r", "--raw", "--no-renames", "-z", pre, post],
        None,
    )?;
    if !raw.status.success() {
        bail!(
            "git diff-tree failed: {}",
            String::from_utf8_lossy(&raw.stderr)
        );
    }

    let changed = parse_diff_tree_raw(&raw.stdout);
    let mut prepared = Vec::with_capacity(changed.len().min(MAX_SNAPSHOT_FILES));

    // Batch-fetch all file diffs in a single git spawn when multiple files changed, falling back
    // to per-file `git diff` only for paths that don't match (e.g. quoted non-ASCII filenames).
    let mut batch_diffs = if changed.len() > 1 {
        run_git(
            project_path,
            &["diff", "--no-color", "-U3", "--no-renames", pre, post],
            None,
        )
        .ok()
        .filter(|o| o.status.success())
        .map(|o| parse_batch_unified_diff(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default()
    } else {
        HashMap::new()
    };

    for entry in changed.into_iter().take(MAX_SNAPSHOT_FILES) {
        let pre_hash = if let Some(ref oid) = entry.pre_blob_oid {
            run_git(project_path, &["cat-file", "-p", oid], None)
                .ok()
                .filter(|o| o.status.success())
                .map(|o| sha256_hex(&o.stdout))
        } else {
            None
        };

        let post_hash = if entry.op == "deleted" {
            None
        } else if let Ok(jailed) = resolve_jailed_path(project_path, &entry.rel_path) {
            fs::read(&jailed).ok().map(|b| sha256_hex(&b))
        } else {
            None
        };

        let mut diff_text = match batch_diffs.remove(&entry.rel_path) {
            Some(text) => text,
            None => {
                let diff_out = run_git(
                    project_path,
                    &["diff", "--no-color", "-U3", pre, post, "--", &entry.rel_path],
                    None,
                )?;
                String::from_utf8_lossy(&diff_out.stdout).into_owned()
            }
        };
        if truncate_utf8_bytes(&mut diff_text, MAX_DIFF_BYTES_PER_FILE) {
            diff_text.push_str("\n... [diff truncated]\n");
        }
        let hunks = if diff_text.is_empty() {
            Vec::new()
        } else {
            vec![diff_text]
        };

        prepared.push(PreparedSnapshot {
            rel_path: entry.rel_path,
            op: entry.op,
            pre_hash,
            post_hash,
            pre_blob_oid: entry.pre_blob_oid,
            hunks,
        });
    }

    Ok((post_oid, prepared))
}

pub fn persist_post_turn_snapshots(
    db: &Database,
    session_id: &str,
    turn_id: &str,
    prepared: Vec<PreparedSnapshot>,
) -> Result<Vec<ReviewSnapshotRow>> {
    let mut snapshots = Vec::with_capacity(prepared.len());
    for item in prepared {
        let row = db.review_insert_snapshot(
            session_id,
            turn_id,
            &item.rel_path,
            item.op,
            item.pre_hash.as_deref(),
            item.post_hash.as_deref(),
            item.pre_blob_oid.as_deref(),
            &item.hunks,
        )?;
        snapshots.push(row);
    }
    Ok(snapshots)
}

#[cfg(test)]
pub fn capture_post_turn(
    db: &Database,
    session_id: &str,
    turn_id: &str,
    project_path: &str,
    pre_tree_oid: Option<&str>,
) -> Result<(Option<String>, Vec<ReviewSnapshotRow>)> {
    let (post_oid, prepared) = compute_post_turn_snapshots(project_path, pre_tree_oid)?;
    let snapshots = persist_post_turn_snapshots(db, session_id, turn_id, prepared)?;
    Ok((post_oid, snapshots))
}

/// Guarded rollback (ADR 0043): verifies current file SHA-256 matches recorded `post_hash` before
/// touching disk so subsequent manual edits are never silently overwritten.
pub fn rollback_snapshot(
    db: &Database,
    project_path: &str,
    snapshot_id: &str,
) -> Result<RollbackResult> {
    let snap = db
        .review_get_snapshot(snapshot_id)?
        .context("review snapshot not found")?;
    if snap.rolled_back {
        return Ok(RollbackResult {
            ok: true,
            conflict: None,
            reason: Some("already rolled back".to_string()),
            rolled_back_paths: Vec::new(),
        });
    }

    let jailed = resolve_jailed_path(project_path, &snap.rel_path)?;

    // Conflict check
    match snap.op.as_str() {
        "added" | "modified" => {
            let current_bytes = match fs::read(&jailed) {
                Ok(b) => b,
                Err(_) => {
                    return Ok(RollbackResult {
                        ok: false,
                        conflict: Some(true),
                        reason: Some(format!(
                            "Conflict: '{}' was removed or moved after this turn.",
                            snap.rel_path
                        )),
                        rolled_back_paths: Vec::new(),
                    });
                }
            };
            let current_hash = sha256_hex(&current_bytes);
            if snap.post_hash.as_deref() != Some(current_hash.as_str()) {
                return Ok(RollbackResult {
                    ok: false,
                    conflict: Some(true),
                    reason: Some(format!(
                        "Conflict: '{}' has been modified since this turn.",
                        snap.rel_path
                    )),
                    rolled_back_paths: Vec::new(),
                });
            }
        }
        "deleted" if jailed.exists() => {
            return Ok(RollbackResult {
                ok: false,
                conflict: Some(true),
                reason: Some(format!(
                    "Conflict: '{}' was recreated after deletion.",
                    snap.rel_path
                )),
                rolled_back_paths: Vec::new(),
            });
        }
        _ => {}
    }

    // Apply rollback
    if snap.op == "added" {
        if jailed.exists() {
            fs::remove_file(&jailed)?;
        }
    } else if let Some(ref oid) = snap.pre_blob_oid {
        let blob = run_git(project_path, &["cat-file", "-p", oid], None)?;
        if !blob.status.success() {
            bail!(
                "failed to restore git blob {oid}: {}",
                String::from_utf8_lossy(&blob.stderr)
            );
        }
        if let Some(parent) = jailed.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&jailed, &blob.stdout)?;
    } else {
        bail!("cannot rollback '{}': missing pre_blob_oid", snap.rel_path);
    }

    db.review_mark_rolled_back(&snap.id)?;
    let _ = db.audit_log(
        Some(&snap.session_id),
        "review.rollback",
        json!({ "snapshotId": snap.id, "relPath": snap.rel_path, "op": snap.op }),
    );

    Ok(RollbackResult {
        ok: true,
        conflict: None,
        reason: None,
        rolled_back_paths: vec![snap.rel_path],
    })
}

pub fn rollback_turn(db: &Database, project_path: &str, turn_id: &str) -> Result<RollbackResult> {
    let snapshots = db.review_list_by_turn(turn_id)?;
    let mut rolled = Vec::new();
    for snap in snapshots {
        if snap.rolled_back {
            continue;
        }
        let res = rollback_snapshot(db, project_path, &snap.id)?;
        if !res.ok {
            return Ok(RollbackResult {
                ok: false,
                conflict: res.conflict,
                reason: res.reason,
                rolled_back_paths: rolled,
            });
        }
        rolled.extend(res.rolled_back_paths);
    }
    Ok(RollbackResult {
        ok: true,
        conflict: None,
        reason: None,
        rolled_back_paths: rolled,
    })
}

/// Applies a previously captured Git tree snapshot (`tree_oid`) to an isolated target worktree
/// directory without polluting its staged Git index (`git read-tree --reset -u <oid>` followed
/// immediately by `git reset --mixed HEAD`).
pub fn apply_tree_snapshot_to_dir(target_dir: &str, tree_oid: &str) -> Result<()> {
    let valid_oid = validate_commit_hash(tree_oid)?;
    if !is_git_repo(target_dir) {
        bail!("target directory is not a Git repository/worktree: {target_dir}");
    }
    let verify = run_git(target_dir, &["cat-file", "-t", &valid_oid], None)?;
    if !verify.status.success() || String::from_utf8_lossy(&verify.stdout).trim() != "tree" {
        bail!("git object {valid_oid} is not a valid tree snapshot");
    }

    // Remove untracked non-ignored files in the isolated target worktree before restoring the snapshot
    // (does NOT pass -x so gitignored local files like .env remain untouched).
    let clean_res = run_git(target_dir, &["clean", "-fd"], None)?;
    if !clean_res.status.success() {
        let stderr = String::from_utf8_lossy(&clean_res.stderr);
        bail!("git clean -fd failed: {}", stderr.trim());
    }

    let read_res = run_git(
        target_dir,
        &[
            "-c",
            "core.autocrlf=false",
            "read-tree",
            "--reset",
            "-u",
            &valid_oid,
        ],
        None,
    )?;
    if !read_res.status.success() {
        let stderr = String::from_utf8_lossy(&read_res.stderr);
        bail!("git read-tree failed: {}", stderr.trim());
    }

    if has_head_commit(target_dir) {
        let reset_res = run_git(target_dir, &["reset", "--mixed", "HEAD"], None)?;
        if !reset_res.status.success() {
            let stderr = String::from_utf8_lossy(&reset_res.stderr);
            bail!("git reset --mixed HEAD failed: {}", stderr.trim());
        }
    }

    Ok(())
}
