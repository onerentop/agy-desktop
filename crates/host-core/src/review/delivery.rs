use crate::db::Database;
use crate::workspace::resolve_jailed_path;
use anyhow::{bail, Result};
use serde::Serialize;
use serde_json::json;

use super::{
    has_head_commit, is_git_repo, run_git, run_git_with_timeout, truncate_utf8_bytes,
    GIT_DEFAULT_TIMEOUT_SECS, GIT_PUSH_TIMEOUT_SECS, MAX_COMMIT_DIFF_BYTES,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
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
        if seg.is_empty()
            || seg == "."
            || seg == ".."
            || seg.starts_with('.')
            || seg.ends_with(".lock")
        {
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
        let verify = run_git(
            project_path,
            &["show-ref", "--verify", "--quiet", &full_ref],
            None,
        )?;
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
        &[
            "show",
            "--stat",
            "--patch",
            "--no-color",
            "--format=",
            &valid_hash,
            "--",
        ],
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
