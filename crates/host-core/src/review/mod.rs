mod delivery;
mod diff;
mod snapshot;
#[cfg(test)]
mod tests;

use anyhow::{Context, Result};
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use uuid::Uuid;

#[allow(unused_imports)]
pub use delivery::{
    checkout_or_create_branch, commit, commit_diff, commit_log, list_branches, push_branch,
    sanitize_remote_url, validate_commit_hash, validate_git_ref_name, validate_git_remote_name,
    CommitResult, GitBranchCheckoutResult, GitBranchEntry, GitBranchesResult, GitCommitDiffResult,
    GitCommitEntry, GitPushResult,
};
#[allow(unused_imports)]
pub use diff::{working_tree_diff, WorkingTreeDiffEntry};
#[cfg(test)]
pub use snapshot::capture_post_turn;
#[allow(unused_imports)]
pub use snapshot::{
    apply_tree_snapshot_to_dir, capture_tree_snapshot, compute_post_turn_snapshots,
    persist_post_turn_snapshots, rollback_snapshot, rollback_turn, PreparedSnapshot,
    RollbackResult,
};

pub(super) const MAX_SNAPSHOT_FILES: usize = 200;
pub(super) const MAX_DIFF_BYTES_PER_FILE: usize = 128 * 1024;
pub(super) const MAX_COMMIT_DIFF_BYTES: usize = 256 * 1024;
pub(super) const GIT_DEFAULT_TIMEOUT_SECS: u64 = 20;
pub(super) const GIT_PUSH_TIMEOUT_SECS: u64 = 60;

/// Truncates a UTF-8 string in place to at most `max_bytes` without ever slicing inside
/// a multi-byte character (which would panic in `String::truncate`).
pub(super) fn truncate_utf8_bytes(text: &mut String, max_bytes: usize) -> bool {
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

/// RAII guard that always removes the temporary GIT_INDEX_FILE on drop.
pub(super) struct TempIndexGuard {
    pub(super) path: PathBuf,
}

impl TempIndexGuard {
    pub(super) fn new() -> Self {
        let file = std::env::temp_dir().join(format!("agy-git-index-{}", Uuid::new_v4()));
        Self { path: file }
    }
}

impl Drop for TempIndexGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

pub(super) fn run_git(
    project_path: &str,
    args: &[&str],
    temp_index: Option<&Path>,
) -> Result<std::process::Output> {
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

pub(super) fn has_head_commit(project_path: &str) -> bool {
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

pub(super) fn run_git_with_timeout(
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
