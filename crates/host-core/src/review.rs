use crate::db::{sha256_hex, Database, ReviewSnapshotRow};
use crate::workspace::resolve_jailed_path;
use anyhow::{bail, Context, Result};
use serde::Serialize;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use uuid::Uuid;

const MAX_SNAPSHOT_FILES: usize = 200;
const MAX_DIFF_BYTES_PER_FILE: usize = 128 * 1024;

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

/// Capture full workspace tree (including modified AND newly created untracked files) using an
/// isolated temporary GIT_INDEX_FILE + `git write-tree`, never touching the user's index or stash.
pub fn capture_tree_snapshot(project_path: &str) -> Result<(bool, Option<String>)> {
    if !is_git_repo(project_path) {
        return Ok((false, None));
    }

    let guard = TempIndexGuard::new();
    if has_head_commit(project_path) {
        let rt = run_git(project_path, &["read-tree", "HEAD"], Some(&guard.path))?;
        if !rt.status.success() {
            bail!(
                "git read-tree HEAD failed: {}",
                String::from_utf8_lossy(&rt.stderr)
            );
        }
    }

    let add = run_git(project_path, &["add", "-A"], Some(&guard.path))?;
    if !add.status.success() {
        bail!("git add -A failed: {}", String::from_utf8_lossy(&add.stderr));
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

pub fn capture_post_turn(
    db: &Database,
    session_id: &str,
    turn_id: &str,
    project_path: &str,
    pre_tree_oid: Option<&str>,
) -> Result<(Option<String>, Vec<ReviewSnapshotRow>)> {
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
    let mut snapshots = Vec::new();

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

        let diff_out = run_git(
            project_path,
            &["diff", "--no-color", "-U3", pre, post, "--", &entry.rel_path],
            None,
        )?;
        let mut diff_text = String::from_utf8_lossy(&diff_out.stdout).into_owned();
        if truncate_utf8_bytes(&mut diff_text, MAX_DIFF_BYTES_PER_FILE) {
            diff_text.push_str("\n... [diff truncated]\n");
        }
        let hunks = if diff_text.is_empty() {
            Vec::new()
        } else {
            vec![diff_text]
        };

        let row = db.review_insert_snapshot(
            session_id,
            turn_id,
            &entry.rel_path,
            entry.op,
            pre_hash.as_deref(),
            post_hash.as_deref(),
            entry.pre_blob_oid.as_deref(),
            &hunks,
        )?;
        snapshots.push(row);
    }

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
        if line.len() < 4 {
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
}
