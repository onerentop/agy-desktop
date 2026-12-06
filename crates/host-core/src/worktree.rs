use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use uuid::Uuid;

static REPO_LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();

fn lock_repo(proj_dir: &Path) -> Arc<Mutex<()>> {
    let norm = normalize_path_str(proj_dir);
    #[cfg(windows)]
    let key = norm.to_lowercase();
    #[cfg(not(windows))]
    let key = norm;
    let map = REPO_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(
        guard
            .entry(key)
            .or_insert_with(|| Arc::new(Mutex::new(()))),
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeProbeResult {
    pub is_git_repo: bool,
    pub has_commits: bool,
    pub is_detached_head: bool,
    pub is_dirty: bool,
    pub current_branch: Option<String>,
    pub can_create: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub is_bare: bool,
    pub is_main: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeStatus {
    pub exists: bool,
    pub branch: Option<String>,
    pub base_branch: String,
    pub ahead: usize,
    pub behind: usize,
    pub dirty_count: usize,
    pub conflict_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeSyncResult {
    pub ok: bool,
    pub conflicted: bool,
    pub conflict_files: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeMergeCommit {
    pub hash: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeMergeFile {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeMergeResult {
    pub ok: bool,
    pub preview_only: bool,
    pub conflicted: bool,
    pub conflict_files: Vec<String>,
    pub commits: Vec<WorktreeMergeCommit>,
    pub changed_files: Vec<WorktreeMergeFile>,
    pub ahead: usize,
    pub behind: usize,
    pub main_dirty: bool,
    pub main_branch: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeCleanupResult {
    pub ok: bool,
    pub removed_worktree: bool,
    pub removed_branch: bool,
}

pub struct CreatedWorktree {
    pub worktree_path: String,
    pub branch: String,
    pub base_branch: String,
    pub is_dirty: bool,
}

fn git_cmd(cwd: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn run_git(cwd: &Path, args: &[&str]) -> Result<(bool, String, String)> {
    let output = git_cmd(cwd)
        .args(args)
        .output()
        .with_context(|| format!("failed to run git {:?} in {}", args, cwd.display()))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    Ok((output.status.success(), stdout, stderr))
}

fn normalize_path_str(p: &Path) -> String {
    let resolved = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let s = resolved.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    s
}

fn slugify(raw: &str) -> String {
    let slug: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = slug.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "repo".to_string()
    } else {
        trimmed
    }
}

fn list_conflict_files(cwd: &Path) -> Vec<String> {
    let mut set = std::collections::BTreeSet::new();
    if let Ok((true, out, _)) = run_git(cwd, &["diff", "--name-only", "--diff-filter=U"]) {
        for line in out.lines() {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                set.insert(trimmed.to_string());
            }
        }
    }
    if let Ok((true, out, _)) = run_git(cwd, &["status", "--porcelain"]) {
        for line in out.lines() {
            if line.len() >= 4 && line.is_char_boundary(2) && line.is_char_boundary(3) {
                let code = &line[0..2];
                if matches!(code, "UU" | "AA" | "DD" | "AU" | "UA" | "DU" | "UD") {
                    let path = line[3..].trim();
                    if !path.is_empty() {
                        set.insert(path.to_string());
                    }
                }
            }
        }
    }
    set.into_iter().collect()
}

fn parse_rev_list_counts(cwd: &Path, left_ref: &str, right_ref: &str) -> (usize, usize) {
    let spec = format!("{left_ref}...{right_ref}");
    if let Ok((true, out, _)) = run_git(cwd, &["rev-list", "--left-right", "--count", &spec]) {
        let parts: Vec<&str> = out.split_whitespace().collect();
        if parts.len() >= 2 {
            let behind = parts[0].parse::<usize>().unwrap_or(0);
            let ahead = parts[1].parse::<usize>().unwrap_or(0);
            return (ahead, behind);
        }
    }
    (0, 0)
}

pub fn probe(project_path: &str) -> Result<WorktreeProbeResult> {
    let dir = Path::new(project_path);
    if !dir.exists() || !dir.is_dir() {
        return Ok(WorktreeProbeResult {
            is_git_repo: false,
            has_commits: false,
            is_detached_head: false,
            is_dirty: false,
            current_branch: None,
            can_create: false,
            reason: Some("Workspace folder does not exist".to_string()),
        });
    }

    let (is_git, out, _) = run_git(dir, &["rev-parse", "--is-inside-work-tree"])?;
    if !is_git || out.trim() != "true" {
        return Ok(WorktreeProbeResult {
            is_git_repo: false,
            has_commits: false,
            is_detached_head: false,
            is_dirty: false,
            current_branch: None,
            can_create: false,
            reason: Some("Not a Git repository".to_string()),
        });
    }

    let (has_commits, _, _) = run_git(dir, &["rev-parse", "--verify", "HEAD"])?;
    if !has_commits {
        return Ok(WorktreeProbeResult {
            is_git_repo: true,
            has_commits: false,
            is_detached_head: false,
            is_dirty: false,
            current_branch: None,
            can_create: false,
            reason: Some("Repository has no commits yet".to_string()),
        });
    }

    let (has_branch, branch_out, _) = run_git(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    let current_branch = if has_branch {
        let trimmed = branch_out.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    } else {
        None
    };

    let (_, status_out, _) = run_git(dir, &["status", "--porcelain"])?;
    let is_dirty = !status_out.trim().is_empty();

    if current_branch.is_none() {
        return Ok(WorktreeProbeResult {
            is_git_repo: true,
            has_commits: true,
            is_detached_head: true,
            is_dirty,
            current_branch: None,
            can_create: false,
            reason: Some("Repository is in detached HEAD state".to_string()),
        });
    }

    Ok(WorktreeProbeResult {
        is_git_repo: true,
        has_commits: true,
        is_detached_head: false,
        is_dirty,
        current_branch,
        can_create: true,
        reason: None,
    })
}

fn sanitize_custom_branch(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_matches('/');
    if trimmed.is_empty() || trimmed.len() > 80 || trimmed.starts_with('-') || trimmed.contains("..") {
        return None;
    }
    let valid = trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'));
    if !valid || trimmed.ends_with(".lock") || trimmed.ends_with('.') || trimmed.contains("//") {
        return None;
    }
    Some(trimmed.to_string())
}

const CLONABLE_IGNORED_DEP_DIRS: &[&str] = &[
    "node_modules",
    ".venv",
    "venv",
    "target",
    ".pnpm-store",
];

fn is_reparse_or_symlink(path: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Safely detaches any top-level dependency junctions/symlinks inside a worktree before
/// `git worktree remove` or `remove_dir_all` runs, guaranteeing the source repo's dependency
/// directories are never traversed or deleted.
fn detach_linked_dep_dirs(wt_dir: &Path) {
    for name in CLONABLE_IGNORED_DEP_DIRS {
        let candidate = wt_dir.join(name);
        if is_reparse_or_symlink(&candidate) {
            let _ = std::fs::remove_dir(&candidate).or_else(|_| std::fs::remove_file(&candidate));
        }
    }
}

/// Fast-clones (macOS APFS CoW / Linux reflink / Windows Junction) ignored dependency directories
/// from the source repository into a newly created worktree so workers skip reinstalling packages.
fn clone_ignored_dep_dirs(proj_dir: &Path, target_dir: &Path) {
    for name in CLONABLE_IGNORED_DEP_DIRS {
        let src = proj_dir.join(name);
        let dst = target_dir.join(name);
        if !src.is_dir() || dst.exists() || is_reparse_or_symlink(&dst) {
            continue;
        }
        // Only clone directories that Git actually ignores so worktree `git status` stays clean
        let is_ignored = run_git(proj_dir, &["check-ignore", "-q", name])
            .map(|(ok, _, _)| ok)
            .unwrap_or(false);
        if !is_ignored {
            continue;
        }

        #[cfg(target_os = "macos")]
        {
            let _ = Command::new("cp")
                .args(["-c", "-R"])
                .arg(&src)
                .arg(&dst)
                .status();
        }
        #[cfg(target_os = "linux")]
        {
            let _ = Command::new("cp")
                .args(["--reflink=auto", "-a"])
                .arg(&src)
                .arg(&dst)
                .status();
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let _ = Command::new("cmd")
                .creation_flags(CREATE_NO_WINDOW)
                .args(["/C", "mklink", "/J"])
                .arg(&dst)
                .arg(&src)
                .output();
        }
    }
}

#[cfg(test)]
pub fn create(project_path: &str, base_branch: Option<&str>) -> Result<CreatedWorktree> {
    create_with_branch(project_path, base_branch, None)
}

#[cfg(test)]
pub fn create_with_branch(
    project_path: &str,
    base_branch: Option<&str>,
    custom_branch: Option<&str>,
) -> Result<CreatedWorktree> {
    create_with_branch_and_deps(project_path, base_branch, custom_branch, false)
}

pub fn create_with_branch_and_deps(
    project_path: &str,
    base_branch: Option<&str>,
    custom_branch: Option<&str>,
    clone_ignored_deps: bool,
) -> Result<CreatedWorktree> {
    let repo_lock = lock_repo(Path::new(project_path));
    let _repo_guard = repo_lock.lock().unwrap_or_else(|e| e.into_inner());

    let probed = probe(project_path)?;
    if !probed.can_create {
        anyhow::bail!(
            "{}",
            probed
                .reason
                .unwrap_or_else(|| "Cannot create worktree for this project".to_string())
        );
    }

    let base = base_branch
        .filter(|s| !s.trim().is_empty())
        .map(ToOwned::to_owned)
        .or(probed.current_branch)
        .context("could not determine base branch")?;

    let proj_dir = PathBuf::from(normalize_path_str(Path::new(project_path)));
    let parent_dir = proj_dir
        .parent()
        .context("project path has no parent directory")?;
    let proj_name = proj_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    let slug = slugify(proj_name);
    let short_id = Uuid::new_v4().to_string()[..8].to_string();

    let worktrees_root = parent_dir.join(".agy-worktrees").join(&slug);
    std::fs::create_dir_all(&worktrees_root).with_context(|| {
        format!(
            "failed to create worktrees root {}",
            worktrees_root.display()
        )
    })?;

    let target_dir: PathBuf = worktrees_root.join(&short_id);
    let branch = if let Some(requested) = custom_branch.and_then(sanitize_custom_branch) {
        let ref_check = format!("refs/heads/{requested}");
        let (exists, _, _) = run_git(&proj_dir, &["show-ref", "--verify", "--quiet", &ref_check])?;
        if exists {
            format!("{requested}-{}", &short_id[..4])
        } else {
            requested
        }
    } else {
        format!("agy/wt-{short_id}")
    };

    let target_str = target_dir.to_string_lossy().to_string();
    let (ok, _stdout, stderr) = run_git(
        &proj_dir,
        &["worktree", "add", "-b", &branch, &target_str, &base],
    )?;
    if !ok {
        anyhow::bail!("git worktree add failed: {}", stderr.trim());
    }

    if clone_ignored_deps {
        clone_ignored_dep_dirs(&proj_dir, &target_dir);
    }

    Ok(CreatedWorktree {
        worktree_path: normalize_path_str(&target_dir),
        branch,
        base_branch: base,
        is_dirty: probed.is_dirty,
    })
}

pub fn list(project_path: &str) -> Result<Vec<WorktreeInfo>> {
    let dir = Path::new(project_path);
    let (ok, stdout, stderr) = run_git(dir, &["worktree", "list", "--porcelain"])?;
    if !ok {
        anyhow::bail!("git worktree list failed: {}", stderr.trim());
    }
    let main_norm = normalize_path_str(dir);
    let mut results = Vec::new();
    let mut cur_path: Option<String> = None;
    let mut cur_branch: Option<String> = None;
    let mut cur_head: Option<String> = None;
    let mut cur_bare = false;

    let flush = |results: &mut Vec<WorktreeInfo>,
                 cur_path: &mut Option<String>,
                 cur_branch: &mut Option<String>,
                 cur_head: &mut Option<String>,
                 cur_bare: &mut bool| {
        if let Some(p) = cur_path.take() {
            let norm = normalize_path_str(Path::new(&p));
            let is_main = norm.eq_ignore_ascii_case(&main_norm);
            results.push(WorktreeInfo {
                path: norm,
                branch: cur_branch.take(),
                head: cur_head.take(),
                is_bare: *cur_bare,
                is_main,
            });
            *cur_bare = false;
        }
    };

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            flush(
                &mut results,
                &mut cur_path,
                &mut cur_branch,
                &mut cur_head,
                &mut cur_bare,
            );
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("worktree ") {
            cur_path = Some(rest.trim().to_string());
        } else if let Some(rest) = trimmed.strip_prefix("HEAD ") {
            cur_head = Some(rest.trim().to_string());
        } else if let Some(rest) = trimmed.strip_prefix("branch ") {
            let b = rest
                .trim()
                .strip_prefix("refs/heads/")
                .unwrap_or(rest.trim())
                .to_string();
            cur_branch = Some(b);
        } else if trimmed == "bare" {
            cur_bare = true;
        }
    }
    flush(
        &mut results,
        &mut cur_path,
        &mut cur_branch,
        &mut cur_head,
        &mut cur_bare,
    );
    Ok(results)
}

pub fn status(
    _project_path: &str,
    worktree_path: &str,
    base_branch: &str,
) -> Result<WorktreeStatus> {
    let wt_dir = Path::new(worktree_path);
    if !wt_dir.exists() || !wt_dir.is_dir() {
        return Ok(WorktreeStatus {
            exists: false,
            branch: None,
            base_branch: base_branch.to_string(),
            ahead: 0,
            behind: 0,
            dirty_count: 0,
            conflict_files: Vec::new(),
        });
    }

    let (has_b, b_out, _) = run_git(wt_dir, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    let branch = if has_b {
        let t = b_out.trim();
        if t.is_empty() || t == "HEAD" {
            None
        } else {
            Some(t.to_string())
        }
    } else {
        None
    };

    let (ahead, behind) = parse_rev_list_counts(wt_dir, base_branch, "HEAD");
    let (_, st_out, _) = run_git(wt_dir, &["status", "--porcelain"])?;
    let dirty_count = st_out.lines().filter(|l| !l.trim().is_empty()).count();
    let conflict_files = list_conflict_files(wt_dir);

    Ok(WorktreeStatus {
        exists: true,
        branch,
        base_branch: base_branch.to_string(),
        ahead,
        behind,
        dirty_count,
        conflict_files,
    })
}

pub fn sync(
    _project_path: &str,
    worktree_path: &str,
    base_branch: &str,
) -> Result<WorktreeSyncResult> {
    let wt_dir = Path::new(worktree_path);
    if !wt_dir.exists() {
        anyhow::bail!("Worktree folder does not exist: {worktree_path}");
    }

    let (ok, stdout, stderr) = run_git(wt_dir, &["merge", "--no-edit", base_branch])?;
    if ok {
        let msg = stdout.trim();
        return Ok(WorktreeSyncResult {
            ok: true,
            conflicted: false,
            conflict_files: Vec::new(),
            message: if msg.is_empty() {
                format!("Synced with {base_branch}")
            } else {
                msg.to_string()
            },
        });
    }

    let conflict_files = list_conflict_files(wt_dir);
    let conflicted = !conflict_files.is_empty();
    let msg = if !stderr.trim().is_empty() {
        stderr.trim().to_string()
    } else if !stdout.trim().is_empty() {
        stdout.trim().to_string()
    } else {
        "Merge conflict while syncing from base branch".to_string()
    };

    Ok(WorktreeSyncResult {
        ok: false,
        conflicted,
        conflict_files,
        message: msg,
    })
}

pub fn merge(
    project_path: &str,
    worktree_path: &str,
    branch: &str,
    base_branch: &str,
    preview_only: bool,
) -> Result<WorktreeMergeResult> {
    let proj_dir = Path::new(project_path);
    if !proj_dir.exists() {
        anyhow::bail!("Project directory does not exist: {project_path}");
    }

    // Serialize all non-preview writes against the same repository so concurrent
    // multi-agent worktree merges never collide on `.git/index.lock`.
    let repo_lock = if !preview_only {
        Some(lock_repo(proj_dir))
    } else {
        None
    };
    let _repo_guard = repo_lock
        .as_ref()
        .map(|lock| lock.lock().unwrap_or_else(|e| e.into_inner()));

    let (_, cur_branch_out, _) =
        run_git(proj_dir, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    let main_branch = {
        let t = cur_branch_out.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    };

    let (_, main_status_out, _) = run_git(proj_dir, &["status", "--porcelain"])?;
    let main_dirty = !main_status_out.trim().is_empty();

    let (ahead, behind) = parse_rev_list_counts(proj_dir, base_branch, branch);

    let log_spec = format!("{base_branch}..{branch}");
    let mut commits = Vec::new();
    if let Ok((true, log_out, _)) = run_git(proj_dir, &["log", "--format=%h%x09%s", &log_spec]) {
        for line in log_out.lines() {
            if let Some((hash, subject)) = line.split_once('\t') {
                commits.push(WorktreeMergeCommit {
                    hash: hash.trim().to_string(),
                    subject: subject.trim().to_string(),
                });
            }
        }
    }

    let diff_spec = format!("{base_branch}...{branch}");
    let mut changed_files = Vec::new();
    if let Ok((true, diff_out, _)) = run_git(proj_dir, &["diff", "--name-status", &diff_spec]) {
        for line in diff_out.lines() {
            let mut parts = line.splitn(2, '\t');
            if let (Some(st), Some(fp)) = (parts.next(), parts.next()) {
                changed_files.push(WorktreeMergeFile {
                    status: st.trim().to_string(),
                    path: fp.trim().to_string(),
                });
            }
        }
    }

    let mut conflict_files = list_conflict_files(proj_dir);
    let wt_dir = Path::new(worktree_path);
    if wt_dir.exists() {
        for cf in list_conflict_files(wt_dir) {
            if !conflict_files.contains(&cf) {
                conflict_files.push(cf);
            }
        }
    }

    if preview_only {
        return Ok(WorktreeMergeResult {
            ok: true,
            preview_only: true,
            conflicted: !conflict_files.is_empty(),
            conflict_files,
            commits,
            changed_files,
            ahead,
            behind,
            main_dirty,
            main_branch,
            message: format!("Ready to merge {branch} into {base_branch}"),
        });
    }

    if main_branch.as_deref() != Some(base_branch) {
        return Ok(WorktreeMergeResult {
            ok: false,
            preview_only: false,
            conflicted: false,
            conflict_files,
            commits,
            changed_files,
            ahead,
            behind,
            main_dirty,
            main_branch: main_branch.clone(),
            message: format!(
                "Main workspace is currently on '{}', expected '{base_branch}'",
                main_branch.as_deref().unwrap_or("detached HEAD")
            ),
        });
    }

    if main_dirty {
        return Ok(WorktreeMergeResult {
            ok: false,
            preview_only: false,
            conflicted: false,
            conflict_files,
            commits,
            changed_files,
            ahead,
            behind,
            main_dirty: true,
            main_branch,
            message: "Main workspace has uncommitted changes; commit or stash them before merging."
                .to_string(),
        });
    }

    let (ok, stdout, stderr) = run_git(proj_dir, &["merge", "--no-edit", branch])?;
    if ok {
        let msg = stdout.trim();
        return Ok(WorktreeMergeResult {
            ok: true,
            preview_only: false,
            conflicted: false,
            conflict_files: Vec::new(),
            commits,
            changed_files,
            ahead,
            behind,
            main_dirty: false,
            main_branch,
            message: if msg.is_empty() {
                format!("Merged {branch} into {base_branch}")
            } else {
                msg.to_string()
            },
        });
    }

    let post_conflicts = list_conflict_files(proj_dir);
    let conflicted = !post_conflicts.is_empty();
    let msg = if !stderr.trim().is_empty() {
        stderr.trim().to_string()
    } else if !stdout.trim().is_empty() {
        stdout.trim().to_string()
    } else {
        "Merge failed due to conflicts".to_string()
    };

    Ok(WorktreeMergeResult {
        ok: false,
        preview_only: false,
        conflicted,
        conflict_files: post_conflicts,
        commits,
        changed_files,
        ahead,
        behind,
        main_dirty,
        main_branch,
        message: msg,
    })
}

pub fn cleanup(
    project_path: &str,
    worktree_path: &str,
    branch: &str,
    force: bool,
) -> Result<WorktreeCleanupResult> {
    let proj_dir = Path::new(project_path);
    let repo_lock = lock_repo(proj_dir);
    let _repo_guard = repo_lock.lock().unwrap_or_else(|e| e.into_inner());
    let wt_dir = Path::new(worktree_path);
    let mut removed_worktree = false;

    if wt_dir.exists() {
        // Always detach any dependency junctions/symlinks before removing the worktree
        detach_linked_dep_dirs(wt_dir);
        let args: Vec<&str> = if force {
            vec!["worktree", "remove", "--force", worktree_path]
        } else {
            vec!["worktree", "remove", worktree_path]
        };
        let (ok, _, stderr) = run_git(proj_dir, &args)?;
        if ok {
            removed_worktree = true;
        } else if !force {
            anyhow::bail!("git worktree remove failed: {}", stderr.trim());
        } else {
            let _ = std::fs::remove_dir_all(wt_dir);
            removed_worktree = !wt_dir.exists();
        }
    }

    let _ = run_git(proj_dir, &["worktree", "prune"]);

    let mut removed_branch = false;
    if !branch.trim().is_empty() {
        let (ok, _, _) = run_git(proj_dir, &["branch", "-D", branch])?;
        removed_branch = ok;
    }

    Ok(WorktreeCleanupResult {
        ok: true,
        removed_worktree,
        removed_branch,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn git_ok(cwd: &Path, args: &[&str]) {
        let (ok, out, err) = run_git(cwd, args).expect("spawn git");
        assert!(ok, "git {args:?} failed:\nstdout: {out}\nstderr: {err}");
    }

    fn init_repo_with_commit(dir: &Path) {
        git_ok(dir, &["init", "-b", "main"]);
        git_ok(dir, &["config", "user.email", "test@agy.local"]);
        git_ok(dir, &["config", "user.name", "AGY Test"]);
        fs::write(dir.join("README.md"), "line1\n").expect("write");
        git_ok(dir, &["add", "."]);
        git_ok(dir, &["commit", "-m", "initial commit"]);
    }

    #[test]
    fn full_worktree_lifecycle_probe_create_status_sync_merge_conflict_cleanup() {
        let root = TempDir::new().expect("tempdir");
        let repo_dir = root.path().join("demo-repo");
        fs::create_dir_all(&repo_dir).expect("mkdir");
        let repo_str = repo_dir.to_string_lossy().to_string();

        // 1. Non-git folder
        let p_nongit = probe(&repo_str).expect("probe non-git");
        assert!(!p_nongit.is_git_repo);
        assert!(!p_nongit.can_create);

        // 2. Unborn git repo (no commits)
        git_ok(&repo_dir, &["init", "-b", "main"]);
        git_ok(&repo_dir, &["config", "user.email", "test@agy.local"]);
        git_ok(&repo_dir, &["config", "user.name", "AGY Test"]);
        let p_unborn = probe(&repo_str).expect("probe unborn");
        assert!(p_unborn.is_git_repo);
        assert!(!p_unborn.has_commits);
        assert!(!p_unborn.can_create);

        // 3. Commit & dirty probe
        fs::write(repo_dir.join("README.md"), "base\n").expect("write");
        git_ok(&repo_dir, &["add", "."]);
        git_ok(&repo_dir, &["commit", "-m", "init"]);
        fs::write(repo_dir.join("untracked.txt"), "temp\n").expect("write");
        let p_dirty = probe(&repo_str).expect("probe dirty");
        assert!(p_dirty.can_create);
        assert!(p_dirty.is_dirty);
        assert_eq!(p_dirty.current_branch.as_deref(), Some("main"));
        fs::remove_file(repo_dir.join("untracked.txt")).expect("clean");

        // 4. Create isolated worktree
        let created = create(&repo_str, None).expect("create worktree");
        assert_eq!(created.base_branch, "main");
        assert!(created.branch.starts_with("agy/wt-"));
        assert!(Path::new(&created.worktree_path).exists());

        let wt_list = list(&repo_str).expect("list worktrees");
        assert_eq!(wt_list.len(), 2);

        // 5. Make commit inside worktree & another commit on main -> ahead=1, behind=1
        let wt_dir = PathBuf::from(&created.worktree_path);
        fs::write(wt_dir.join("feature.txt"), "hello from worktree\n").expect("write wt");
        git_ok(&wt_dir, &["add", "."]);
        git_ok(&wt_dir, &["commit", "-m", "add feature"]);

        fs::write(repo_dir.join("main_only.txt"), "hello from main\n").expect("write main");
        git_ok(&repo_dir, &["add", "."]);
        git_ok(&repo_dir, &["commit", "-m", "main progress"]);

        let st = status(&repo_str, &created.worktree_path, "main").expect("status");
        assert!(st.exists);
        assert_eq!(st.ahead, 1);
        assert_eq!(st.behind, 1);
        assert_eq!(st.dirty_count, 0);
        assert!(st.conflict_files.is_empty());

        // 6. Sync from main into worktree
        let synced = sync(&repo_str, &created.worktree_path, "main").expect("sync");
        assert!(synced.ok);
        assert!(!synced.conflicted);
        let st_after_sync = status(&repo_str, &created.worktree_path, "main").expect("status2");
        assert_eq!(st_after_sync.behind, 0);
        assert!(st_after_sync.ahead >= 2);

        // 7. Preview merge & execute clean merge into main
        let preview = merge(&repo_str, &created.worktree_path, &created.branch, "main", true)
            .expect("merge preview");
        assert!(preview.ok);
        assert!(preview.preview_only);
        assert!(!preview.commits.is_empty());
        assert!(preview
            .changed_files
            .iter()
            .any(|f| f.path == "feature.txt"));

        let merged = merge(&repo_str, &created.worktree_path, &created.branch, "main", false)
            .expect("merge execute");
        assert!(merged.ok);
        assert!(!merged.conflicted);
        assert!(repo_dir.join("feature.txt").exists());

        // 8. Cleanup first worktree
        let cleaned = cleanup(&repo_str, &created.worktree_path, &created.branch, false)
            .expect("cleanup");
        assert!(cleaned.ok);
        assert!(cleaned.removed_worktree);
        assert!(cleaned.removed_branch);
        assert!(!Path::new(&created.worktree_path).exists());

        // 9. Conflict detection on a second worktree
        let repo2_dir = root.path().join("conflict-repo");
        fs::create_dir_all(&repo2_dir).expect("mkdir2");
        init_repo_with_commit(&repo2_dir);
        let repo2_str = repo2_dir.to_string_lossy().to_string();

        let c2 = create(&repo2_str, None).expect("create wt2");
        let wt2 = PathBuf::from(&c2.worktree_path);
        fs::write(wt2.join("README.md"), "worktree edit\n").expect("edit wt2");
        git_ok(&wt2, &["add", "."]);
        git_ok(&wt2, &["commit", "-m", "wt edit"]);

        fs::write(repo2_dir.join("README.md"), "main conflicting edit\n").expect("edit main2");
        git_ok(&repo2_dir, &["add", "."]);
        git_ok(&repo2_dir, &["commit", "-m", "main edit"]);

        let conflict_sync = sync(&repo2_str, &c2.worktree_path, "main").expect("conflict sync");
        assert!(!conflict_sync.ok);
        assert!(conflict_sync.conflicted);
        assert!(conflict_sync.conflict_files.contains(&"README.md".to_string()));

        let st_conf = status(&repo2_str, &c2.worktree_path, "main").expect("status conflict");
        assert!(st_conf.conflict_files.contains(&"README.md".to_string()));

        // Force cleanup works even on conflicted worktree
        let cleaned2 =
            cleanup(&repo2_str, &c2.worktree_path, &c2.branch, true).expect("force cleanup");
        assert!(cleaned2.ok);
        assert!(!Path::new(&c2.worktree_path).exists());
    }

    #[test]
    fn concurrent_merges_serialize_without_index_lock_and_reject_dirty_main() {
        let root = TempDir::new().expect("tempdir");
        let repo_dir = root.path().join("concurrent-repo");
        fs::create_dir_all(&repo_dir).expect("mkdir");
        init_repo_with_commit(&repo_dir);
        let repo_str = repo_dir.to_string_lossy().to_string();

        let wt_a = create(&repo_str, None).expect("create wt_a");
        let wt_b = create(&repo_str, None).expect("create wt_b");

        let dir_a = PathBuf::from(&wt_a.worktree_path);
        fs::write(dir_a.join("worker_a.txt"), "output from worker A\n").expect("write a");
        git_ok(&dir_a, &["add", "."]);
        git_ok(&dir_a, &["commit", "-m", "worker A commit"]);

        let dir_b = PathBuf::from(&wt_b.worktree_path);
        fs::write(dir_b.join("worker_b.txt"), "output from worker B\n").expect("write b");
        git_ok(&dir_b, &["add", "."]);
        git_ok(&dir_b, &["commit", "-m", "worker B commit"]);

        // 1. Dirty main workspace must block non-preview merge while allowing preview
        fs::write(repo_dir.join("dirty.txt"), "uncommitted change\n").expect("dirty write");
        let preview_dirty = merge(&repo_str, &wt_a.worktree_path, &wt_a.branch, "main", true)
            .expect("preview dirty");
        assert!(preview_dirty.ok);
        assert!(preview_dirty.main_dirty);

        let blocked_dirty = merge(&repo_str, &wt_a.worktree_path, &wt_a.branch, "main", false)
            .expect("blocked dirty");
        assert!(!blocked_dirty.ok);
        assert!(blocked_dirty.main_dirty);
        assert!(blocked_dirty.message.contains("uncommitted changes"));
        fs::remove_file(repo_dir.join("dirty.txt")).expect("clean dirty");

        // 2. Concurrent merges into the same clean repo serialize via per-repo mutex
        let repo_a = repo_str.clone();
        let path_a = wt_a.worktree_path.clone();
        let branch_a = wt_a.branch.clone();
        let h_a = std::thread::spawn(move || merge(&repo_a, &path_a, &branch_a, "main", false));

        let repo_b = repo_str.clone();
        let path_b = wt_b.worktree_path.clone();
        let branch_b = wt_b.branch.clone();
        let h_b = std::thread::spawn(move || merge(&repo_b, &path_b, &branch_b, "main", false));

        let res_a = h_a.join().expect("thread a").expect("merge a");
        let res_b = h_b.join().expect("thread b").expect("merge b");

        assert!(res_a.ok, "merge A failed: {}", res_a.message);
        assert!(res_b.ok, "merge B failed: {}", res_b.message);
        assert!(repo_dir.join("worker_a.txt").exists());
        assert!(repo_dir.join("worker_b.txt").exists());

        // Cleanup both worktrees cleanly
        assert!(cleanup(&repo_str, &wt_a.worktree_path, &wt_a.branch, false)
            .expect("cleanup a")
            .ok);
        assert!(cleanup(&repo_str, &wt_b.worktree_path, &wt_b.branch, false)
            .expect("cleanup b")
            .ok);
    }

    #[test]
    fn create_with_custom_branch_respects_slug_and_disambiguates_collisions() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let repo_dir = tmp.path().join("repo-custom-branch");
        fs::create_dir_all(&repo_dir).expect("mkdir");
        assert!(run_git(&repo_dir, &["init", "-b", "main"]).unwrap().0);
        assert!(run_git(&repo_dir, &["config", "user.name", "Test"]).unwrap().0);
        assert!(run_git(&repo_dir, &["config", "user.email", "t@example.com"]).unwrap().0);
        fs::write(repo_dir.join("README.md"), "hi\n").unwrap();
        assert!(run_git(&repo_dir, &["add", "."]).unwrap().0);
        assert!(run_git(&repo_dir, &["commit", "-m", "init"]).unwrap().0);

        let repo_str = repo_dir.to_string_lossy().to_string();
        let wt1 = create_with_branch(&repo_str, Some("main"), Some("issue/42-fix-login"))
            .expect("create first custom branch");
        assert_eq!(wt1.branch, "issue/42-fix-login");

        // Second creation with same branch name must disambiguate cleanly
        let wt2 = create_with_branch(&repo_str, Some("main"), Some("issue/42-fix-login"))
            .expect("create second colliding branch");
        assert!(wt2.branch.starts_with("issue/42-fix-login-"));
        assert_ne!(wt2.branch, wt1.branch);

        assert!(cleanup(&repo_str, &wt1.worktree_path, &wt1.branch, false).unwrap().ok);
        assert!(cleanup(&repo_str, &wt2.worktree_path, &wt2.branch, false).unwrap().ok);
    }

    #[test]
    fn worktree_clone_ignored_deps_and_safe_cleanup_preserves_source() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let repo_dir = tmp.path().join("repo-deps");
        fs::create_dir_all(&repo_dir).expect("mkdir");
        git_ok(&repo_dir, &["init", "-b", "main"]);
        git_ok(&repo_dir, &["config", "user.name", "Test"]);
        git_ok(&repo_dir, &["config", "user.email", "t@example.com"]);
        fs::write(repo_dir.join(".gitignore"), "node_modules/\n").expect("gitignore");
        fs::write(repo_dir.join("README.md"), "hello\n").expect("readme");
        git_ok(&repo_dir, &["add", "."]);
        git_ok(&repo_dir, &["commit", "-m", "init"]);

        let src_pkg = repo_dir.join("node_modules").join("demo-pkg");
        fs::create_dir_all(&src_pkg).expect("mkdir dep");
        fs::write(src_pkg.join("index.js"), "module.exports = 42;\n").expect("write dep");

        let repo_str = repo_dir.to_string_lossy().to_string();
        let wt = create_with_branch_and_deps(&repo_str, Some("main"), None, true)
            .expect("create worktree with deps");
        let wt_dep_file = PathBuf::from(&wt.worktree_path)
            .join("node_modules")
            .join("demo-pkg")
            .join("index.js");
        assert!(
            wt_dep_file.exists(),
            "worktree should expose cloned/linked node_modules"
        );

        let cleaned = cleanup(&repo_str, &wt.worktree_path, &wt.branch, false).expect("cleanup");
        assert!(cleaned.ok);
        assert!(!Path::new(&wt.worktree_path).exists());
        // Critical safety check: source repo's node_modules must remain intact!
        assert!(
            src_pkg.join("index.js").exists(),
            "source node_modules must never be deleted on worktree cleanup"
        );
    }
}
