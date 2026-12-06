use anyhow::{bail, Context, Result};
use ignore::WalkBuilder;
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

const DEFAULT_MAX_READ_BYTES: usize = 256 * 1024;
const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", "out", ".next"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeNode {
    pub name: String,
    pub rel_path: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<FileTreeNode>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadTextResult {
    pub content: String,
    pub truncated: bool,
    pub byte_length: usize,
}

fn strip_win_verbatim(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    path
}

/// Canonicalize `project_path` and validate that `rel_path` resolves strictly inside it.
pub fn resolve_jailed_path(project_path: &str, rel_path: &str) -> Result<PathBuf> {
    let root = strip_win_verbatim(
        fs::canonicalize(project_path)
            .with_context(|| format!("workspace root not found: {project_path}"))?,
    );

    let candidate_rel = Path::new(rel_path);
    if candidate_rel.is_absolute() {
        bail!("absolute path rejected outside workspace boundary: {rel_path}");
    }
    for comp in candidate_rel.components() {
        if matches!(comp, Component::ParentDir | Component::Prefix(_) | Component::RootDir) {
            bail!("path traversal rejected: {rel_path}");
        }
    }

    let joined = root.join(candidate_rel);
    if joined.exists() {
        let canon = strip_win_verbatim(fs::canonicalize(&joined)?);
        if !canon.starts_with(&root) {
            bail!("symlink escape rejected outside workspace root: {rel_path}");
        }
        Ok(canon)
    } else {
        // Walk up to nearest existing ancestor and verify it stays inside root.
        let mut ancestor = joined.parent();
        while let Some(dir) = ancestor {
            if dir.exists() {
                let canon_dir = strip_win_verbatim(fs::canonicalize(dir)?);
                if !canon_dir.starts_with(&root) {
                    bail!("target parent escapes workspace root: {rel_path}");
                }
                break;
            }
            ancestor = dir.parent();
        }
        Ok(joined)
    }
}

pub fn list_tree(
    project_path: &str,
    rel_dir: Option<&str>,
    max_depth: usize,
) -> Result<Vec<FileTreeNode>> {
    let root = strip_win_verbatim(
        fs::canonicalize(project_path)
            .with_context(|| format!("workspace root not found: {project_path}"))?,
    );
    let target_dir = match rel_dir {
        Some(r) if !r.trim().is_empty() => resolve_jailed_path(project_path, r)?,
        _ => root.clone(),
    };
    build_dir_nodes(&root, &target_dir, max_depth.clamp(1, 6))
}

fn is_symlink_or_reparse_entry(entry: &fs::DirEntry, path: &Path) -> bool {
    if entry.file_type().map(|ft| ft.is_symlink()).unwrap_or(false) {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if let Ok(sym_meta) = fs::symlink_metadata(path) {
            if sym_meta.file_type().is_symlink()
                || (sym_meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
            {
                return true;
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
    false
}

fn build_dir_nodes(root: &Path, dir: &Path, depth_left: usize) -> Result<Vec<FileTreeNode>> {
    let mut nodes = Vec::new();
    let entries = fs::read_dir(dir)?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();

        let meta = if is_symlink_or_reparse_entry(&entry, &path) {
            let Ok(canon) = fs::canonicalize(&path).map(strip_win_verbatim) else {
                continue;
            };
            if !canon.starts_with(root) {
                continue;
            }
            match fs::metadata(&canon) {
                Ok(m) => m,
                Err(_) => continue,
            }
        } else {
            match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            }
        };

        let is_dir = meta.is_dir();
        if is_dir && SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");

        let children = if is_dir && depth_left > 1 {
            Some(build_dir_nodes(root, &path, depth_left - 1).unwrap_or_default())
        } else {
            None
        };

        nodes.push(FileTreeNode {
            name,
            rel_path: rel,
            is_dir,
            size: if is_dir { None } else { Some(meta.len()) },
            children,
        });
    }

    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(nodes)
}

pub fn read_text(
    project_path: &str,
    rel_path: &str,
    max_bytes: Option<usize>,
) -> Result<ReadTextResult> {
    let resolved = resolve_jailed_path(project_path, rel_path)?;
    let limit = max_bytes.unwrap_or(DEFAULT_MAX_READ_BYTES).clamp(1024, 2 * 1024 * 1024);
    let meta = fs::metadata(&resolved)
        .with_context(|| format!("failed to stat file {}", resolved.display()))?;
    let total = meta.len() as usize;
    let file = fs::File::open(&resolved)
        .with_context(|| format!("failed to open file {}", resolved.display()))?;
    let mut bytes = Vec::with_capacity(limit.min(total).saturating_add(1));
    file.take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .with_context(|| format!("failed to read file {}", resolved.display()))?;
    let truncated = bytes.len() > limit || total > limit;
    if bytes.len() > limit {
        bytes.truncate(limit);
    }
    if bytes.contains(&0) {
        bail!("binary file cannot be previewed as text: {rel_path}");
    }
    let content = String::from_utf8_lossy(&bytes).into_owned();
    Ok(ReadTextResult {
        content,
        truncated,
        byte_length: total.max(bytes.len()),
    })
}

pub fn write_text(project_path: &str, rel_path: &str, content: &str) -> Result<usize> {
    let resolved = resolve_jailed_path(project_path, rel_path)?;
    if let Some(parent) = resolved.parent() {
        fs::create_dir_all(parent)
            .with_context(|| format!("failed to create parent directory {}", parent.display()))?;
    }
    let bytes = content.as_bytes();
    fs::write(&resolved, bytes)
        .with_context(|| format!("failed to write file {}", resolved.display()))?;
    Ok(bytes.len())
}

pub fn search_names(project_path: &str, query: &str, limit: usize) -> Result<Vec<String>> {
    let root = strip_win_verbatim(
        fs::canonicalize(project_path)
            .with_context(|| format!("workspace root not found: {project_path}"))?,
    );
    let needle = query.trim().to_lowercase();
    let max_results = limit.clamp(1, 200);
    let mut results = Vec::new();

    let walker = WalkBuilder::new(&root)
        .hidden(false)
        .git_ignore(true)
        .git_global(false)
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            !SKIP_DIRS.contains(&name.as_ref())
        })
        .build();

    for entry in walker.flatten() {
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(&root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .replace('\\', "/");
        if needle.is_empty() || rel.to_lowercase().contains(&needle) {
            results.push(rel);
            if results.len() >= max_results {
                break;
            }
        }
    }

    results.sort();
    Ok(results)
}

pub fn search_dirs(project_path: &str, query: &str, limit: usize) -> Result<Vec<String>> {
    let root = strip_win_verbatim(
        fs::canonicalize(project_path)
            .with_context(|| format!("workspace root not found: {project_path}"))?,
    );
    let needle = query.trim().to_lowercase();
    let max_results = limit.clamp(1, 100);
    let mut results = Vec::new();

    let walker = WalkBuilder::new(&root)
        .hidden(false)
        .git_ignore(true)
        .git_global(false)
        .max_depth(Some(5))
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            !SKIP_DIRS.contains(&name.as_ref())
        })
        .build();

    for entry in walker.flatten() {
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        if entry.path() == root {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(&root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .replace('\\', "/");
        if rel.is_empty() {
            continue;
        }
        let with_slash = format!("{rel}/");
        if needle.is_empty() || with_slash.to_lowercase().contains(&needle) {
            results.push(with_slash);
            if results.len() >= max_results {
                break;
            }
        }
    }

    results.sort();
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn rejects_path_traversal_outside_workspace() {
        let dir = TempDir::new().expect("tempdir");
        let root = dir.path().to_string_lossy().to_string();
        assert!(resolve_jailed_path(&root, "../secret.txt").is_err());
        assert!(resolve_jailed_path(&root, "/etc/passwd").is_err());
    }

    #[test]
    fn lists_and_reads_files_inside_workspace() {
        let dir = TempDir::new().expect("tempdir");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("src/hello.ts"), "export const x = 1;\n").unwrap();
        let root = dir.path().to_string_lossy().to_string();

        let tree = list_tree(&root, None, 3).expect("tree");
        assert_eq!(tree.len(), 1);
        assert_eq!(tree[0].name, "src");

        let read = read_text(&root, "src/hello.ts", None).expect("read");
        assert!(read.content.contains("export const x = 1;"));
        assert!(!read.truncated);

        let hits = search_names(&root, "hello", 10).expect("search");
        assert_eq!(hits, vec!["src/hello.ts".to_string()]);

        let written = write_text(&root, ".agy/instructions.md", "# Rules\nBe careful.\n")
            .expect("write inside workspace");
        assert!(written > 0);
        let reread = read_text(&root, ".agy/instructions.md", None).expect("reread");
        assert!(reread.content.contains("Be careful."));

        assert!(write_text(&root, "../escape.md", "nope").is_err());
    }

    #[test]
    fn read_text_streams_and_truncates_at_limit() {
        let dir = TempDir::new().expect("tempdir");
        let payload = "A".repeat(4096);
        fs::write(dir.path().join("big.txt"), &payload).unwrap();
        let root = dir.path().to_string_lossy().to_string();

        let res = read_text(&root, "big.txt", Some(2048)).expect("truncated read");
        assert!(res.truncated);
        assert_eq!(res.content.len(), 2048);
        assert_eq!(res.byte_length, 4096);
    }

    #[test]
    fn list_tree_skips_symlinks_escaping_workspace_root() {
        let outer = TempDir::new().expect("outer tempdir");
        let workspace_dir = outer.path().join("workspace");
        let outside_dir = outer.path().join("outside-secret");
        fs::create_dir_all(&workspace_dir).expect("mkdir workspace");
        fs::create_dir_all(&outside_dir).expect("mkdir outside");
        fs::write(workspace_dir.join("safe.txt"), "safe content\n").expect("write safe");
        fs::write(outside_dir.join("secret.txt"), "top secret\n").expect("write secret");

        let link_path = workspace_dir.join("escape_link");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside_dir, &link_path).expect("create unix symlink");
        }
        #[cfg(windows)]
        {
            if std::os::windows::fs::symlink_dir(&outside_dir, &link_path).is_err() {
                let status = std::process::Command::new("cmd")
                    .args(["/C", "mklink", "/J"])
                    .arg(&link_path)
                    .arg(&outside_dir)
                    .status()
                    .expect("spawn mklink");
                assert!(status.success(), "mklink /J failed");
            }
        }

        let root = workspace_dir.to_string_lossy().to_string();
        let tree = list_tree(&root, None, 4).expect("list_tree");

        fn collect_names(nodes: &[FileTreeNode], out: &mut Vec<String>) {
            for n in nodes {
                out.push(n.name.clone());
                if let Some(children) = &n.children {
                    collect_names(children, out);
                }
            }
        }

        let mut all_names = Vec::new();
        collect_names(&tree, &mut all_names);
        assert!(all_names.contains(&"safe.txt".to_string()));
        assert!(
            !all_names.contains(&"escape_link".to_string()),
            "escaping symlink directory must not be returned"
        );
        assert!(
            !all_names.contains(&"secret.txt".to_string()),
            "files inside escaping symlink directory must not be traversed or leaked"
        );
    }
}
