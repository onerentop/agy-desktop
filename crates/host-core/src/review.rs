use crate::db::{sha256_hex, Database, ReviewSnapshotRow};
use crate::workspace::resolve_jailed_path;
use anyhow::{bail, Context, Result};
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use uuid::Uuid;

const MAX_SNAPSHOT_FILES: usize = 200;
const MAX_DIFF_BYTES_PER_FILE: usize = 128 * 1024;
const MAX_COMMIT_DIFF_BYTES: usize = 256 * 1024;
const GIT_DEFAULT_TIMEOUT_SECS: u64 = 20;
const GIT_PUSH_TIMEOUT_SECS: u64 = 60;

/// Truncates a UTF-8 string in place to at most `max_bytes` without ever slicing inside
/// a multi-byte character (which would panic in `String::truncate`).
fn truncate_utf8_bytes(text: &mut String, max_bytes: usize) -> bool {
    if text.len() <= max_bytes {
        return false;
    }
    let mut cut = max_bytes;
    while cut > 0 && !text.is_char_boundary(cut) {
        cut -= 1;
    }
    text.truncate(cut);
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewStatusResult {
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub dirty_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingTreeDiffEntry {
    pub rel_path: String,
    pub status: String,
    pub diff: String,
}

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// RAII guard that always removes the temporary GIT_INDEX_FILE on drop.
struct TempIndexGuard {
    path: PathBuf,
}

impl TempIndexGuard {
    fn new() -> Self {
        let file = std::env::temp_dir().join(format!("agy-git-index-{}", Uuid::new_v4()));
        Self { path: file }
    }
}

impl Drop for TempIndexGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn run_git(project_path: &str, args: &[&str], temp_index: Option<&Path>) -> Result<std::process::Output> {
    let mut cmd = Command::new("git");
    cmd.current_dir(project_path).args(args);
    if let Some(idx) = temp_index {
        cmd.env("GIT_INDEX_FILE", idx);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.output()
        .with_context(|| format!("failed to spawn git {:?}", args))
}

pub fn is_git_repo(project_path: &str) -> bool {
    run_git(project_path, &["rev-parse", "--is-inside-work-tree"], None)
        .map(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).trim() == "true")
        .unwrap_or(false)
}

fn has_head_commit(project_path: &str) -> bool {
    run_git(project_path, &["rev-parse", "--verify", "HEAD"], None)
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn status(project_path: &str) -> Result<ReviewStatusResult> {
    if !is_git_repo(project_path) {
        return Ok(ReviewStatusResult {
            is_git_repo: false,
            branch: None,
            dirty_count: 0,
        });
    }

    let branch = run_git(project_path, &["symbolic-ref", "--short", "HEAD"], None)
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());

    let porcelain = run_git(project_path, &["status", "--porcelain"], None)?;
    let dirty_count = String::from_utf8_lossy(&porcelain.stdout)
        .lines()
        .filter(|l| !l.trim().is_empty())
        .count();

    Ok(ReviewStatusResult {
        is_git_repo: true,
        branch,
        dirty_count,
    })
}

/// Parses `git status --porcelain -z` output into unique workspace-relative dirty/untracked paths.
fn parse_porcelain_z_paths(bytes: &[u8]) -> Vec<String> {
    let mut out = Vec::new();
    let mut parts = bytes.split(|&b| b == 0).peekable();
    while let Some(entry) = parts.next() {
        if entry.len() < 4 {
            continue;
        }
        let xy = &entry[..2];
        let path = String::from_utf8_lossy(&entry[3..]).into_owned();
        if !path.is_empty() {
            out.push(path);
        }
        // Renames/copies emit a second NUL-terminated original path right after the new path.
        if xy.contains(&b'R') || xy.contains(&b'C') {
            if let Some(orig) = parts.next() {
                if !orig.is_empty() {
                    out.push(String::from_utf8_lossy(orig).into_owned());
                }
            }
        }
    }
    out
}

/// Splits a multi-file `git diff --no-color -U3 --no-renames` stdout into per-file diff sections
/// keyed by normalized forward-slash relative path.
fn parse_batch_unified_diff(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut current_path: Option<String> = None;
    let mut current_buf = String::new();

    for line in raw.split_inclusive('\n') {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            if let Some(prev_path) = current_path.take() {
                map.insert(prev_path, std::mem::take(&mut current_buf));
            }
            // Format: `a/<path> b/<path>\n` (or quoted `"a/..." "b/..."`)
            if let Some(b_idx) = rest.rfind(" b/") {
                let b_part = rest[b_idx + 3..].trim_end_matches(['\r', '\n']);
                if !b_part.is_empty() && !b_part.starts_with('"') {
                    current_path = Some(b_part.replace('\\', "/"));
                }
            }
        }
        if current_path.is_some() {
            current_buf.push_str(line);
        }
    }
    if let Some(last_path) = current_path {
        map.insert(last_path, current_buf);
    }
    map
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
        &["rev-parse", "--is-inside-work-tree", "--git-path", "index", "HEAD^{tree}"],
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

#[derive(Debug)]
struct DiffTreeEntry {
    op: &'static str,
    rel_path: String,
    pre_blob_oid: Option<String>,
}

fn parse_diff_tree_raw(bytes: &[u8]) -> Vec<DiffTreeEntry> {
    let mut entries = Vec::new();
    let parts: Vec<&[u8]> = bytes.split(|&b| b == 0).collect();
    let mut i = 0;
    while i + 1 < parts.len() {
        let meta = String::from_utf8_lossy(parts[i]);
        let path_bytes = parts[i + 1];
        i += 2;
        if meta.trim().is_empty() || path_bytes.is_empty() {
            continue;
        }
        let tokens: Vec<&str> = meta.split_whitespace().collect();
        if tokens.len() < 5 {
            continue;
        }
        let pre_oid = tokens[2];
        let status_code = tokens[4];
        let op = match status_code.chars().next() {
            Some('A') => "added",
            Some('D') => "deleted",
            _ => "modified",
        };
        let pre_blob_oid = if pre_oid.chars().all(|c| c == '0') {
            None
        } else {
            Some(pre_oid.to_string())
        };
        let rel_path = String::from_utf8_lossy(path_bytes).replace('\\', "/");
        entries.push(DiffTreeEntry {
            op,
            rel_path,
            pre_blob_oid,
        });
    }
    entries
}

pub struct PreparedSnapshot {
    pub rel_path: String,
    pub op: &'static str,
    pub pre_hash: Option<String>,
    pub post_hash: Option<String>,
    pub pre_blob_oid: Option<String>,
    pub hunks: Vec<String>,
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

pub fn working_tree_diff(project_path: &str) -> Result<Vec<WorkingTreeDiffEntry>> {
    if !is_git_repo(project_path) {
        return Ok(Vec::new());
    }

    let porcelain = run_git(project_path, &["status", "--porcelain", "-uall"], None)?;
    if !porcelain.status.success() {
        return Ok(Vec::new());
    }

    let head_exists = has_head_commit(project_path);
    let mut out = Vec::new();
    for line in String::from_utf8_lossy(&porcelain.stdout)
        .lines()
        .take(MAX_SNAPSHOT_FILES)
    {
        if line.len() < 4 || !line.is_char_boundary(2) || !line.is_char_boundary(3) {
            continue;
        }
        let code = &line[..2];
        let rel_path = line[3..].trim().trim_matches('"').replace('\\', "/");
        let status = match code.trim() {
            "??" => "untracked",
            "A" | "AM" => "added",
            "D" | "AD" => "deleted",
            _ => "modified",
        };

        let diff = if status == "untracked" {
            if let Ok(jailed) = resolve_jailed_path(project_path, &rel_path) {
                match fs::read(&jailed) {
                    Ok(bytes) if !bytes.contains(&0) => {
                        let text = String::from_utf8_lossy(&bytes);
                        let lines: Vec<String> = text.lines().take(400).map(|l| format!("+{l}")).collect();
                        format!("--- /dev/null\n+++ b/{rel_path}\n@@ -0,0 +1,{} @@\n{}", lines.len(), lines.join("\n"))
                    }
                    _ => format!("Binary or unreadable new file: {rel_path}"),
                }
            } else {
                String::new()
            }
        } else {
            let d = if head_exists {
                run_git(project_path, &["diff", "--no-color", "HEAD", "--", &rel_path], None)?
            } else {
                run_git(project_path, &["diff", "--no-color", "--cached", "--", &rel_path], None)?
            };
            let mut diff_text = String::from_utf8_lossy(&d.stdout).into_owned();
            if truncate_utf8_bytes(&mut diff_text, MAX_DIFF_BYTES_PER_FILE) {
                diff_text.push_str("\n... [diff truncated]\n");
            }
            diff_text
        };

        out.push(WorkingTreeDiffEntry {
            rel_path,
            status: status.to_string(),
            diff,
        });
    }
    Ok(out)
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

pub fn commit(
    db: &Database,
    project_path: &str,
    message: &str,
    rel_paths: Option<&[String]>,
) -> Result<CommitResult> {
    if !is_git_repo(project_path) {
        return Ok(CommitResult {
            ok: false,
            commit_hash: None,
            error: Some("Not a Git repository".to_string()),
        });
    }
    let msg = message.trim();
    if msg.is_empty() {
        return Ok(CommitResult {
            ok: false,
            commit_hash: None,
            error: Some("Commit message cannot be empty".to_string()),
        });
    }

    if let Some(paths) = rel_paths.filter(|p| !p.is_empty()) {
        for p in paths {
            let _ = resolve_jailed_path(project_path, p)?;
        }
        let mut args = vec!["add", "--"];
        let refs: Vec<&str> = paths.iter().map(String::as_str).collect();
        args.extend(refs);
        let add = run_git(project_path, &args, None)?;
        if !add.status.success() {
            return Ok(CommitResult {
                ok: false,
                commit_hash: None,
                error: Some(String::from_utf8_lossy(&add.stderr).trim().to_string()),
            });
        }
    } else {
        let add = run_git(project_path, &["add", "-A"], None)?;
        if !add.status.success() {
            return Ok(CommitResult {
                ok: false,
                commit_hash: None,
                error: Some(String::from_utf8_lossy(&add.stderr).trim().to_string()),
            });
        }
    }

    let c = run_git(project_path, &["commit", "-m", msg], None)?;
    if !c.status.success() {
        return Ok(CommitResult {
            ok: false,
            commit_hash: None,
            error: Some(String::from_utf8_lossy(&c.stderr).trim().to_string()),
        });
    }

    let rev = run_git(project_path, &["rev-parse", "--short", "HEAD"], None)?;
    let hash = String::from_utf8_lossy(&rev.stdout).trim().to_string();
    let _ = db.audit_log(
        None,
        "review.commit",
        json!({ "projectPath": project_path, "commitHash": hash, "message": msg }),
    );
    Ok(CommitResult {
        ok: true,
        commit_hash: Some(hash),
        error: None,
    })
}

// --- P0-2: Git Branches, Commit History, Commit Diff & Safe Push ---

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchEntry {
    pub name: String,
    pub is_current: bool,
    pub upstream: Option<String>,
    pub ahead: usize,
    pub behind: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchesResult {
    pub is_git_repo: bool,
    pub current: Option<String>,
    pub branches: Vec<GitBranchEntry>,
    pub origin_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchCheckoutResult {
    pub ok: bool,
    pub branch: String,
    pub created: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitEntry {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub author: String,
    pub timestamp: i64,
    pub files_changed: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitDiffResult {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub author: String,
    pub timestamp: i64,
    pub diff: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitPushResult {
    pub ok: bool,
    pub remote: String,
    pub branch: String,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Strictly validates a Git branch/ref name to prevent option injection (`-...`),
/// traversal (`..`, `//`, `@{`), `.lock` suffix, whitespace, and control characters.
pub fn validate_git_ref_name(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() || name.len() > 200 {
        bail!("invalid git branch name: must be 1..=200 characters");
    }
    if name.starts_with('-')
        || name.starts_with('.')
        || name.starts_with('/')
        || name.ends_with('/')
        || name.ends_with('.')
        || name.ends_with(".lock")
        || name == "@"
    {
        bail!("invalid git branch name: '{name}'");
    }
    if name.contains("..") || name.contains("//") || name.contains("@{") {
        bail!("invalid git branch name (forbidden sequence): '{name}'");
    }
    for ch in name.chars() {
        if ch.is_whitespace()
            || (ch as u32) < 0x20
            || ch == '\x7f'
            || matches!(ch, '~' | '^' | ':' | '?' | '*' | '[' | '\\')
        {
            bail!("invalid git branch name (forbidden character): '{name}'");
        }
    }
    for seg in name.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." || seg.starts_with('.') || seg.ends_with(".lock") {
            bail!("invalid git branch name segment: '{name}'");
        }
    }
    Ok(name.to_string())
}

pub fn validate_git_remote_name(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() || name.len() > 64 {
        bail!("invalid git remote name: must be 1..=64 characters");
    }
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        bail!("invalid git remote name");
    };
    if !first.is_ascii_alphanumeric() {
        bail!("invalid git remote name (must start with alphanumeric): '{name}'");
    }
    if !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
        bail!("invalid git remote name (forbidden character): '{name}'");
    }
    if name.contains("..") {
        bail!("invalid git remote name: '{name}'");
    }
    Ok(name.to_string())
}

pub fn validate_commit_hash(raw: &str) -> Result<String> {
    let hash = raw.trim();
    if !(7..=40).contains(&hash.len()) || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        bail!("invalid git commit hash: '{hash}'");
    }
    Ok(hash.to_string())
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
        &["-c", "core.autocrlf=false", "read-tree", "--reset", "-u", &valid_oid],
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

/// Strips embedded credentials (`user:pass@`) from HTTP(S)/SSH URLs while preserving host and path.
pub fn sanitize_remote_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(scheme_idx) = trimmed.find("://") {
        let after_scheme = scheme_idx + 3;
        let rest = &trimmed[after_scheme..];
        let authority_end = rest.find('/').unwrap_or(rest.len());
        let authority = &rest[..authority_end];
        if let Some(at_idx) = authority.rfind('@') {
            let host = &authority[at_idx + 1..];
            let path = &rest[authority_end..];
            return format!("{}{}{}", &trimmed[..after_scheme], host, path);
        }
    }
    trimmed.to_string()
}

fn run_git_with_timeout(
    project_path: &str,
    args: &[&str],
    timeout_secs: u64,
) -> Result<(bool, String, String, bool)> {
    let mut cmd = Command::new("git");
    cmd.current_dir(project_path)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .with_context(|| format!("failed to spawn git {:?}", args))?;

    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let out_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut pipe) = stdout_pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut pipe) = stderr_pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    let mut timed_out = false;
    let status = loop {
        if let Some(st) = child.try_wait()? {
            break st;
        }
        if Instant::now() >= deadline {
            timed_out = true;
            let _ = child.kill();
            break child.wait()?;
        }
        std::thread::sleep(Duration::from_millis(25));
    };

    let stdout = String::from_utf8_lossy(&out_handle.join().unwrap_or_default()).to_string();
    let stderr = String::from_utf8_lossy(&err_handle.join().unwrap_or_default()).to_string();
    Ok((status.success() && !timed_out, stdout, stderr, timed_out))
}

fn parse_upstream_track(track: &str) -> (usize, usize) {
    let mut ahead = 0usize;
    let mut behind = 0usize;
    let inner = track.trim().trim_start_matches('[').trim_end_matches(']');
    for part in inner.split(',') {
        let p = part.trim();
        if let Some(rest) = p.strip_prefix("ahead ") {
            if let Ok(n) = rest.trim().parse::<usize>() {
                ahead = n;
            }
        } else if let Some(rest) = p.strip_prefix("behind ") {
            if let Ok(n) = rest.trim().parse::<usize>() {
                behind = n;
            }
        }
    }
    (ahead, behind)
}

pub fn list_branches(project_path: &str) -> Result<GitBranchesResult> {
    if !is_git_repo(project_path) {
        return Ok(GitBranchesResult {
            is_git_repo: false,
            current: None,
            branches: Vec::new(),
            origin_url: None,
        });
    }

    let current = run_git(project_path, &["symbolic-ref", "--short", "HEAD"], None)
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());

    let origin_url = run_git(project_path, &["remote", "get-url", "origin"], None)
        .ok()
        .filter(|o| o.status.success())
        .map(|o| sanitize_remote_url(&String::from_utf8_lossy(&o.stdout)))
        .filter(|s| !s.is_empty());

    let out = run_git(
        project_path,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(HEAD)%09%(refname:short)%09%(upstream:short)%09%(upstream:track)",
            "refs/heads",
        ],
        None,
    )?;

    let mut branches = Vec::new();
    if out.status.success() {
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            if line.trim().is_empty() {
                continue;
            }
            let cols: Vec<&str> = line.split('\t').collect();
            let head_flag = cols.first().copied().unwrap_or("").trim();
            let name = cols.get(1).copied().unwrap_or("").trim();
            if name.is_empty() {
                continue;
            }
            let upstream = cols
                .get(2)
                .copied()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let track = cols.get(3).copied().unwrap_or("");
            let (ahead, behind) = parse_upstream_track(track);
            branches.push(GitBranchEntry {
                name: name.to_string(),
                is_current: head_flag == "*" || current.as_deref() == Some(name),
                upstream,
                ahead,
                behind,
            });
        }
    }

    Ok(GitBranchesResult {
        is_git_repo: true,
        current,
        branches,
        origin_url,
    })
}

pub fn checkout_or_create_branch(
    project_path: &str,
    branch: &str,
    create: bool,
) -> Result<GitBranchCheckoutResult> {
    if !is_git_repo(project_path) {
        return Ok(GitBranchCheckoutResult {
            ok: false,
            branch: branch.trim().to_string(),
            created: false,
            error: Some("not a git repository".to_string()),
        });
    }
    let valid_branch = validate_git_ref_name(branch)?;

    let (ok, _stdout, stderr, timed_out) = if create {
        run_git_with_timeout(
            project_path,
            &["checkout", "-b", &valid_branch],
            GIT_DEFAULT_TIMEOUT_SECS,
        )?
    } else {
        // Verify local branch exists before checkout so the ref cannot be misinterpreted
        let full_ref = format!("refs/heads/{valid_branch}");
        let verify = run_git(project_path, &["show-ref", "--verify", "--quiet", &full_ref], None)?;
        if !verify.status.success() {
            return Ok(GitBranchCheckoutResult {
                ok: false,
                branch: valid_branch,
                created: false,
                error: Some("local branch does not exist".to_string()),
            });
        }
        run_git_with_timeout(
            project_path,
            &["checkout", &valid_branch],
            GIT_DEFAULT_TIMEOUT_SECS,
        )?
    };

    if !ok {
        let err = if timed_out {
            "git checkout timed out".to_string()
        } else {
            let trimmed = stderr.trim();
            if trimmed.is_empty() {
                "git checkout failed".to_string()
            } else {
                trimmed.to_string()
            }
        };
        return Ok(GitBranchCheckoutResult {
            ok: false,
            branch: valid_branch,
            created: false,
            error: Some(err),
        });
    }

    Ok(GitBranchCheckoutResult {
        ok: true,
        branch: valid_branch,
        created: create,
        error: None,
    })
}

pub fn commit_log(project_path: &str, limit: usize) -> Result<Vec<GitCommitEntry>> {
    if !is_git_repo(project_path) || !has_head_commit(project_path) {
        return Ok(Vec::new());
    }
    let clamped = limit.clamp(1, 50);
    let n_arg = clamped.to_string();
    let (ok, stdout, stderr, timed_out) = run_git_with_timeout(
        project_path,
        &[
            "log",
            "-n",
            &n_arg,
            "--numstat",
            "--format=%x1e%H%x1f%h%x1f%s%x1f%an%x1f%ct",
        ],
        GIT_DEFAULT_TIMEOUT_SECS,
    )?;
    if !ok {
        if timed_out {
            bail!("git log timed out");
        }
        bail!("git log failed: {}", stderr.trim());
    }

    let mut entries = Vec::new();
    for record in stdout.split('\x1e') {
        let trimmed = record.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut lines = trimmed.lines();
        let Some(header) = lines.next() else {
            continue;
        };
        let fields: Vec<&str> = header.split('\x1f').collect();
        if fields.len() < 5 {
            continue;
        }
        let hash = fields[0].trim().to_string();
        let short_hash = fields[1].trim().to_string();
        let subject = fields[2].trim().to_string();
        let author = fields[3].trim().to_string();
        let timestamp = fields[4].trim().parse::<i64>().unwrap_or(0);

        let mut files_changed = 0usize;
        for stat_line in lines {
            let s = stat_line.trim();
            if s.is_empty() {
                continue;
            }
            if s.split('\t').count() >= 3 {
                files_changed += 1;
            }
        }
        entries.push(GitCommitEntry {
            hash,
            short_hash,
            subject,
            author,
            timestamp,
            files_changed,
        });
    }
    Ok(entries)
}

pub fn commit_diff(project_path: &str, hash: &str) -> Result<GitCommitDiffResult> {
    if !is_git_repo(project_path) {
        bail!("not a git repository");
    }
    let valid_hash = validate_commit_hash(hash)?;

    let (meta_ok, meta_out, meta_err, meta_to) = run_git_with_timeout(
        project_path,
        &[
            "show",
            "-s",
            "--format=%H%x1f%h%x1f%s%x1f%an%x1f%ct",
            &valid_hash,
            "--",
        ],
        GIT_DEFAULT_TIMEOUT_SECS,
    )?;
    if !meta_ok {
        if meta_to {
            bail!("git show metadata timed out");
        }
        bail!("git show failed: {}", meta_err.trim());
    }
    let meta_fields: Vec<&str> = meta_out.trim().split('\x1f').collect();
    if meta_fields.len() < 5 {
        bail!("commit not found: {valid_hash}");
    }

    let (patch_ok, mut diff, patch_err, patch_to) = run_git_with_timeout(
        project_path,
        &["show", "--stat", "--patch", "--no-color", "--format=", &valid_hash, "--"],
        GIT_DEFAULT_TIMEOUT_SECS,
    )?;
    if !patch_ok {
        if patch_to {
            bail!("git show patch timed out");
        }
        bail!("git show patch failed: {}", patch_err.trim());
    }

    let truncated = truncate_utf8_bytes(&mut diff, MAX_COMMIT_DIFF_BYTES);
    if truncated {
        diff.push_str("\n... [commit diff truncated]\n");
    }

    Ok(GitCommitDiffResult {
        hash: meta_fields[0].trim().to_string(),
        short_hash: meta_fields[1].trim().to_string(),
        subject: meta_fields[2].trim().to_string(),
        author: meta_fields[3].trim().to_string(),
        timestamp: meta_fields[4].trim().parse::<i64>().unwrap_or(0),
        diff,
        truncated,
    })
}

pub fn push_branch(
    project_path: &str,
    remote: Option<&str>,
    branch: Option<&str>,
) -> Result<GitPushResult> {
    if !is_git_repo(project_path) {
        return Ok(GitPushResult {
            ok: false,
            remote: remote.unwrap_or("origin").to_string(),
            branch: branch.unwrap_or("").to_string(),
            summary: String::new(),
            error: Some("not a git repository".to_string()),
        });
    }

    let remote_name = validate_git_remote_name(remote.unwrap_or("origin"))?;
    let branch_name = match branch.map(str::trim).filter(|s| !s.is_empty()) {
        Some(b) => validate_git_ref_name(b)?,
        None => {
            let cur = run_git(project_path, &["symbolic-ref", "--short", "HEAD"], None)?;
            if !cur.status.success() {
                return Ok(GitPushResult {
                    ok: false,
                    remote: remote_name,
                    branch: String::new(),
                    summary: String::new(),
                    error: Some("HEAD is detached; checkout a branch before pushing".to_string()),
                });
            }
            validate_git_ref_name(&String::from_utf8_lossy(&cur.stdout))?
        }
    };

    // Security guardrail: never allow force push flags; always use `-u -- <remote> <branch>`
    let (ok, stdout, stderr, timed_out) = run_git_with_timeout(
        project_path,
        &["push", "-u", "--", &remote_name, &branch_name],
        GIT_PUSH_TIMEOUT_SECS,
    )?;

    let combined_raw = [stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let mut summary = crate::audit::redact_sensitive_text(&combined_raw);
    truncate_utf8_bytes(&mut summary, 4096);

    if !ok {
        return Ok(GitPushResult {
            ok: false,
            remote: remote_name,
            branch: branch_name,
            summary: summary.clone(),
            error: Some(if timed_out {
                "git push timed out".to_string()
            } else if !summary.is_empty() {
                summary
            } else {
                "git push failed".to_string()
            }),
        });
    }

    Ok(GitPushResult {
        ok: true,
        remote: remote_name,
        branch: branch_name,
        summary,
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn init_temp_git_repo() -> TempDir {
        let dir = TempDir::new().expect("tempdir");
        let p = dir.path().to_string_lossy().to_string();
        assert!(run_git(&p, &["init"], None).unwrap().status.success());
        assert!(run_git(&p, &["config", "user.name", "Test"], None).unwrap().status.success());
        assert!(run_git(&p, &["config", "user.email", "test@example.com"], None).unwrap().status.success());
        dir
    }

    #[test]
    fn captures_untracked_and_modified_files_and_guards_rollback() {
        let dir = init_temp_git_repo();
        let root = dir.path().to_string_lossy().to_string();
        fs::write(dir.path().join("base.txt"), "hello\n").unwrap();
        assert!(run_git(&root, &["add", "-A"], None).unwrap().status.success());
        assert!(run_git(&root, &["commit", "-m", "init"], None).unwrap().status.success());

        let db = Database::open_in_memory().unwrap();
        let proj = db.project_open_or_create(&root, None).unwrap();
        let sess = db
            .session_create(Some(&proj.id), Some("S"), None, None, None, None)
            .unwrap();

        let (is_repo, pre_oid) = capture_tree_snapshot(&root).unwrap();
        assert!(is_repo);
        let turn = db.turn_start(&sess.id, pre_oid.as_deref()).unwrap();

        // Simulate agent editing base.txt AND creating brand-new untracked file new_file.txt
        fs::write(dir.path().join("base.txt"), "hello world\n").unwrap();
        fs::write(dir.path().join("new_file.txt"), "created by agent\n").unwrap();

        let (_post_oid, snaps) =
            capture_post_turn(&db, &sess.id, &turn.id, &root, pre_oid.as_deref()).unwrap();
        assert_eq!(snaps.len(), 2);
        assert!(snaps.iter().any(|s| s.rel_path == "new_file.txt" && s.op == "added"));
        assert!(snaps.iter().any(|s| s.rel_path == "base.txt" && s.op == "modified"));

        // Manual edit after turn triggers conflict on rollback!
        fs::write(dir.path().join("base.txt"), "manual user edit\n").unwrap();
        let base_snap = snaps.iter().find(|s| s.rel_path == "base.txt").unwrap();
        let conflict_res = rollback_snapshot(&db, &root, &base_snap.id).unwrap();
        assert!(!conflict_res.ok);
        assert_eq!(conflict_res.conflict, Some(true));
        assert_eq!(fs::read_to_string(dir.path().join("base.txt")).unwrap(), "manual user edit\n");

        // Unmodified new_file.txt rolls back cleanly by deleting it!
        let new_snap = snaps.iter().find(|s| s.rel_path == "new_file.txt").unwrap();
        let ok_res = rollback_snapshot(&db, &root, &new_snap.id).unwrap();
        assert!(ok_res.ok);
        assert!(!dir.path().join("new_file.txt").exists());
    }

    #[test]
    fn unborn_git_repo_and_non_git_folder_work() {
        let unborn = init_temp_git_repo();
        let uroot = unborn.path().to_string_lossy().to_string();
        fs::write(unborn.path().join("a.txt"), "v1\n").unwrap();
        let (is_repo, oid) = capture_tree_snapshot(&uroot).unwrap();
        assert!(is_repo);
        assert!(oid.is_some());

        let plain = TempDir::new().unwrap();
        let proot = plain.path().to_string_lossy().to_string();
        let st = status(&proot).unwrap();
        assert!(!st.is_git_repo);
    }

    #[test]
    fn truncate_utf8_bytes_never_panics_on_multibyte_boundaries() {
        // 3-byte CJK + 4-byte emoji repeated across boundary offsets
        let sample = "中文测试🎉".repeat(100);
        for limit in 0..=32 {
            let mut s = sample.clone();
            let truncated = truncate_utf8_bytes(&mut s, limit);
            assert!(truncated);
            assert!(s.len() <= limit);
            assert!(std::str::from_utf8(s.as_bytes()).is_ok());
        }
        let mut short = "你好".to_string();
        assert!(!truncate_utf8_bytes(&mut short, 64));
        assert_eq!(short, "你好");
    }

    #[test]
    fn working_tree_diff_truncates_large_tracked_file_diff() {
        let dir = init_temp_git_repo();
        let root = dir.path().to_string_lossy().to_string();
        let file_path = dir.path().join("large.txt");
        fs::write(&file_path, "initial\n").unwrap();
        assert!(run_git(&root, &["add", "-A"], None).unwrap().status.success());
        assert!(run_git(&root, &["commit", "-m", "init"], None).unwrap().status.success());

        // Write > MAX_DIFF_BYTES_PER_FILE of multi-byte UTF-8 lines to trigger truncation
        let big_content = "中文日志行-0123456789abcdef\n".repeat(8_000);
        assert!(big_content.len() > MAX_DIFF_BYTES_PER_FILE);
        fs::write(&file_path, &big_content).unwrap();

        let entries = working_tree_diff(&root).expect("working_tree_diff");
        let entry = entries
            .iter()
            .find(|e| e.rel_path == "large.txt")
            .expect("large.txt entry");
        let suffix = "\n... [diff truncated]\n";
        assert!(entry.diff.ends_with(suffix));
        assert!(entry.diff.len() <= MAX_DIFF_BYTES_PER_FILE + suffix.len());
    }

    #[test]
    fn git_delivery_branches_history_diff_push_and_ref_validation() {
        // 1. Validate ref/remote/hash injection guards
        for bad_branch in [
            "",
            "-f",
            "--upload-pack=evil",
            "feat..main",
            "feat//x",
            "feat@{1}",
            "bad.lock",
            "has space",
            "bad\nline",
            "a:b",
            ".hidden",
        ] {
            assert!(
                validate_git_ref_name(bad_branch).is_err(),
                "expected invalid branch: {bad_branch}"
            );
        }
        assert!(validate_git_ref_name("feat/git-delivery-1").is_ok());

        assert!(validate_git_remote_name("-u").is_err());
        assert!(validate_git_remote_name("origin").is_ok());
        assert!(validate_commit_hash("--stat").is_err());
        assert!(validate_commit_hash("abc").is_err());
        assert!(validate_commit_hash("deadbeef1234").is_ok());

        assert_eq!(
            sanitize_remote_url("https://alice:ghp_secret123@github.com/org/repo.git"),
            "https://github.com/org/repo.git"
        );
        assert_eq!(
            sanitize_remote_url("git@github.com:org/repo.git"),
            "git@github.com:org/repo.git"
        );

        // 2. Real git repo + local bare remote roundtrip
        let bare = TempDir::new().expect("bare tempdir");
        let bare_path = bare.path().to_string_lossy().to_string();
        assert!(run_git(&bare_path, &["init", "--bare"], None)
            .unwrap()
            .status
            .success());

        let repo = init_temp_git_repo();
        let root = repo.path().to_string_lossy().to_string();

        fs::write(repo.path().join("README.md"), "# Demo\n").unwrap();
        assert!(run_git(&root, &["add", "-A"], None).unwrap().status.success());
        assert!(run_git(&root, &["commit", "-m", "initial commit"], None)
            .unwrap()
            .status
            .success());
        assert!(run_git(&root, &["remote", "add", "origin", &bare_path], None)
            .unwrap()
            .status
            .success());

        // Checkout rejects option injection
        assert!(checkout_or_create_branch(&root, "--force", true).is_err());

        // Create and switch to feature branch
        let created = checkout_or_create_branch(&root, "feat/delivery", true)
            .expect("create branch");
        assert!(created.ok);
        assert!(created.created);
        assert_eq!(created.branch, "feat/delivery");

        // Add a second commit
        fs::write(repo.path().join("app.ts"), "export const x = 1;\n").unwrap();
        assert!(run_git(&root, &["add", "-A"], None).unwrap().status.success());
        assert!(run_git(&root, &["commit", "-m", "feat: add app.ts"], None)
            .unwrap()
            .status
            .success());

        // Push to local bare remote (no force push)
        let pushed = push_branch(&root, Some("origin"), Some("feat/delivery"))
            .expect("push branch");
        assert!(pushed.ok, "push failed: {:?}", pushed.error);
        assert_eq!(pushed.remote, "origin");
        assert_eq!(pushed.branch, "feat/delivery");

        // List branches shows current branch and upstream tracking
        let branches = list_branches(&root).expect("list branches");
        assert!(branches.is_git_repo);
        assert_eq!(branches.current.as_deref(), Some("feat/delivery"));
        let feat = branches
            .branches
            .iter()
            .find(|b| b.name == "feat/delivery")
            .expect("feat branch");
        assert!(feat.is_current);
        assert_eq!(feat.upstream.as_deref(), Some("origin/feat/delivery"));
        assert_eq!(feat.ahead, 0);

        // Commit log & commit diff
        let log = commit_log(&root, 10).expect("commit log");
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].subject, "feat: add app.ts");
        assert_eq!(log[0].files_changed, 1);

        let diff = commit_diff(&root, &log[0].hash).expect("commit diff");
        assert_eq!(diff.hash, log[0].hash);
        assert!(diff.diff.contains("app.ts"));
        assert!(diff.diff.contains("export const x = 1;"));
        assert!(commit_diff(&root, "--stat").is_err());

        // Switch back to initial branch
        let orig_branch = branches
            .branches
            .iter()
            .find(|b| b.name != "feat/delivery")
            .expect("orig branch")
            .name
            .clone();
        let switched = checkout_or_create_branch(&root, &orig_branch, false)
            .expect("switch back");
        assert!(switched.ok, "switch failed: {:?}", switched.error);
        assert!(!switched.created);
        assert_eq!(switched.branch, orig_branch);
    }

    #[test]
    fn apply_tree_snapshot_restores_working_tree_without_staging_index() {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path().to_string_lossy().to_string();

        assert!(run_git(&root, &["init"], None).unwrap().status.success());
        assert!(run_git(&root, &["config", "user.name", "Test"], None).unwrap().status.success());
        assert!(run_git(&root, &["config", "user.email", "t@example.com"], None).unwrap().status.success());

        fs::write(dir.path().join("hello.txt"), "v1\n").unwrap();
        assert!(run_git(&root, &["add", "."], None).unwrap().status.success());
        assert!(run_git(&root, &["commit", "-m", "v1"], None).unwrap().status.success());

        // Capture a dirty tree snapshot with v2 + extra file
        fs::write(dir.path().join("hello.txt"), "v2-dirty\n").unwrap();
        fs::write(dir.path().join("draft.txt"), "checkpoint-file\n").unwrap();
        let (is_repo, tree_oid) = capture_tree_snapshot(&root).expect("capture snapshot");
        assert!(is_repo);
        let oid = tree_oid.expect("tree oid");

        // Reset back to v1 and add an unrelated file
        fs::write(dir.path().join("hello.txt"), "v3-later\n").unwrap();
        fs::remove_file(dir.path().join("draft.txt")).unwrap();
        fs::write(dir.path().join("later.txt"), "remove-me\n").unwrap();

        apply_tree_snapshot_to_dir(&root, &oid).expect("apply tree snapshot");

        assert_eq!(fs::read_to_string(dir.path().join("hello.txt")).unwrap(), "v2-dirty\n");
        assert_eq!(fs::read_to_string(dir.path().join("draft.txt")).unwrap(), "checkpoint-file\n");
        assert!(!dir.path().join("later.txt").exists());

        // Staged index must remain clean (nothing staged against HEAD)
        let staged = run_git(&root, &["diff", "--cached", "--name-only"], None).unwrap();
        assert!(
            String::from_utf8_lossy(&staged.stdout).trim().is_empty(),
            "expected clean staged index, got: {}",
            String::from_utf8_lossy(&staged.stdout)
        );
    }
}
