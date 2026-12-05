use crate::workspace::resolve_jailed_path;
use anyhow::Result;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;

use super::{
    has_head_commit, is_git_repo, run_git, truncate_utf8_bytes, MAX_DIFF_BYTES_PER_FILE,
    MAX_SNAPSHOT_FILES,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingTreeDiffEntry {
    pub rel_path: String,
    pub status: String,
    pub diff: String,
}

/// Parses `git status --porcelain -z` output into unique workspace-relative dirty/untracked paths.
pub(super) fn parse_porcelain_z_paths(bytes: &[u8]) -> Vec<String> {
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
pub(super) fn parse_batch_unified_diff(raw: &str) -> HashMap<String, String> {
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

#[derive(Debug)]
pub(super) struct DiffTreeEntry {
    pub(super) op: &'static str,
    pub(super) rel_path: String,
    pub(super) pre_blob_oid: Option<String>,
}

pub(super) fn parse_diff_tree_raw(bytes: &[u8]) -> Vec<DiffTreeEntry> {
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
                        let lines: Vec<String> = text
                            .lines()
                            .take(400)
                            .map(|l| format!("+{l}"))
                            .collect();
                        format!(
                            "--- /dev/null\n+++ b/{rel_path}\n@@ -0,0 +1,{} @@\n{}",
                            lines.len(),
                            lines.join("\n")
                        )
                    }
                    _ => format!("Binary or unreadable new file: {rel_path}"),
                }
            } else {
                String::new()
            }
        } else {
            let d = if head_exists {
                run_git(
                    project_path,
                    &["diff", "--no-color", "HEAD", "--", &rel_path],
                    None,
                )?
            } else {
                run_git(
                    project_path,
                    &["diff", "--no-color", "--cached", "--", &rel_path],
                    None,
                )?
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
