use anyhow::{Context, Result};
use ignore::WalkBuilder;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const MAX_SCANNED_FILES: usize = 1600;
const MAX_FILE_BYTES: u64 = 256 * 1024;
const MAX_SYMBOLS_PER_FILE: usize = 12;
const PAGERANK_ITERATIONS: usize = 20;
const PAGERANK_DAMPING: f64 = 0.85;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoMapFileEntry {
    pub rel_path: String,
    pub score: f64,
    pub symbols: Vec<String>,
    pub imports_count: usize,
    pub imported_by_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoMapResult {
    pub root_path: String,
    pub scanned_files: usize,
    pub edge_count: usize,
    pub token_budget: usize,
    pub estimated_tokens: usize,
    pub entries: Vec<RepoMapFileEntry>,
    pub markdown: String,
}

struct ParsedFileNode {
    rel_path: String,
    ext: String,
    symbols: Vec<String>,
    raw_imports: Vec<String>,
}

struct CompiledPatterns {
    ts_symbol: Regex,
    ts_import: Regex,
    rs_symbol: Regex,
    rs_mod: Regex,
    rs_use_crate: Regex,
    py_symbol: Regex,
    py_import: Regex,
    go_symbol: Regex,
}

fn patterns() -> Result<&'static CompiledPatterns> {
    static PATTERNS: OnceLock<Option<CompiledPatterns>> = OnceLock::new();
    let opt = PATTERNS.get_or_init(|| {
        Some(CompiledPatterns {
            ts_symbol: Regex::new(
                r"(?m)^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum|const)\s+([A-Za-z_$][A-Za-z0-9_$]*)",
            )
            .ok()?,
            ts_import: Regex::new(
                r#"(?:from\s+["'](\.[^"']+)["']|import\s*\(\s*["'](\.[^"']+)["']\s*\))"#,
            )
            .ok()?,
            rs_symbol: Regex::new(
                r"(?m)^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?(?:unsafe\s+)?(?:fn|struct|enum|trait|type|mod)\s+([A-Za-z_][A-Za-z0-9_]*)",
            )
            .ok()?,
            rs_mod: Regex::new(r"(?m)^\s*(?:pub\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;").ok()?,
            rs_use_crate: Regex::new(
                r"(?m)^\s*(?:pub\s+)?use\s+crate::([A-Za-z_][A-Za-z0-9_]*)",
            )
            .ok()?,
            py_symbol: Regex::new(
                r"(?m)^(?:async\s+def|def|class)\s+([A-Za-z_][A-Za-z0-9_]*)",
            )
            .ok()?,
            py_import: Regex::new(r"(?m)^\s*from\s+(\.+[A-Za-z0-9_.]*)\s+import").ok()?,
            go_symbol: Regex::new(
                r"(?m)^(?:func\s+(?:\([^)]+\)\s*)?|type\s+)([A-Z][A-Za-z0-9_]*)",
            )
            .ok()?,
        })
    });
    opt.as_ref().context("failed to compile RepoMap regex patterns")
}

fn is_supported_code_ext(ext: &str) -> bool {
    matches!(
        ext,
        "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "rs" | "py" | "go"
    )
}

fn is_noise_path(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    lower.contains("node_modules/")
        || lower.contains("/dist/")
        || lower.starts_with("dist/")
        || lower.contains("/out/")
        || lower.starts_with("out/")
        || lower.contains("/target/")
        || lower.starts_with("target/")
        || lower.ends_with(".min.js")
        || lower.ends_with(".d.ts.map")
        || lower.ends_with(".lock")
}

fn to_posix_rel(root: &Path, full: &Path) -> Option<String> {
    let rel = full.strip_prefix(root).ok()?;
    let s = rel.to_string_lossy().replace('\\', "/");
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn normalize_posix_dots(raw: &str) -> String {
    let mut stack: Vec<&str> = Vec::new();
    for seg in raw.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            let _ = stack.pop();
        } else {
            stack.push(seg);
        }
    }
    stack.join("/")
}

fn parse_file_node(rel_path: String, ext: String, content: &str) -> Result<ParsedFileNode> {
    let p = patterns()?;
    let mut symbols: Vec<String> = Vec::new();
    let mut seen_sym: HashSet<String> = HashSet::new();
    let mut raw_imports: Vec<String> = Vec::new();

    match ext.as_str() {
        "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" => {
            for cap in p.ts_symbol.captures_iter(content) {
                if let Some(m) = cap.get(0) {
                    let line = m.as_str().trim().to_string();
                    if seen_sym.insert(line.clone()) {
                        symbols.push(line);
                        if symbols.len() >= MAX_SYMBOLS_PER_FILE {
                            break;
                        }
                    }
                }
            }
            for cap in p.ts_import.captures_iter(content) {
                if let Some(spec) = cap.get(1).or_else(|| cap.get(2)) {
                    raw_imports.push(spec.as_str().to_string());
                }
            }
        }
        "rs" => {
            for cap in p.rs_symbol.captures_iter(content) {
                if let Some(m) = cap.get(0) {
                    let line = m.as_str().trim().to_string();
                    if seen_sym.insert(line.clone()) {
                        symbols.push(line);
                        if symbols.len() >= MAX_SYMBOLS_PER_FILE {
                            break;
                        }
                    }
                }
            }
            for cap in p.rs_mod.captures_iter(content) {
                if let Some(mod_name) = cap.get(1) {
                    raw_imports.push(format!("mod:{}", mod_name.as_str()));
                }
            }
            for cap in p.rs_use_crate.captures_iter(content) {
                if let Some(crate_seg) = cap.get(1) {
                    raw_imports.push(format!("crate:{}", crate_seg.as_str()));
                }
            }
        }
        "py" => {
            for cap in p.py_symbol.captures_iter(content) {
                if let Some(m) = cap.get(0) {
                    let line = m.as_str().trim().to_string();
                    if seen_sym.insert(line.clone()) {
                        symbols.push(line);
                        if symbols.len() >= MAX_SYMBOLS_PER_FILE {
                            break;
                        }
                    }
                }
            }
            for cap in p.py_import.captures_iter(content) {
                if let Some(spec) = cap.get(1) {
                    raw_imports.push(spec.as_str().to_string());
                }
            }
        }
        "go" => {
            for cap in p.go_symbol.captures_iter(content) {
                if let Some(m) = cap.get(0) {
                    let line = m.as_str().trim().to_string();
                    if seen_sym.insert(line.clone()) {
                        symbols.push(line);
                        if symbols.len() >= MAX_SYMBOLS_PER_FILE {
                            break;
                        }
                    }
                }
            }
        }
        _ => {}
    }

    Ok(ParsedFileNode {
        rel_path,
        ext,
        symbols,
        raw_imports,
    })
}

fn parent_posix_dir(rel_path: &str) -> &str {
    match rel_path.rfind('/') {
        Some(idx) => &rel_path[..idx],
        None => "",
    }
}

fn resolve_import_target(
    node: &ParsedFileNode,
    spec: &str,
    index_by_rel: &HashMap<String, usize>,
) -> Option<usize> {
    let dir = parent_posix_dir(&node.rel_path);
    match node.ext.as_str() {
        "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" => {
            let joined = if dir.is_empty() {
                normalize_posix_dots(spec)
            } else {
                normalize_posix_dots(&format!("{dir}/{spec}"))
            };
            if let Some(&idx) = index_by_rel.get(&joined) {
                return Some(idx);
            }
            let stripped = joined
                .strip_suffix(".js")
                .or_else(|| joined.strip_suffix(".jsx"))
                .unwrap_or(&joined);
            let candidates = [
                format!("{stripped}.ts"),
                format!("{stripped}.tsx"),
                format!("{stripped}.js"),
                format!("{stripped}.jsx"),
                format!("{stripped}/index.ts"),
                format!("{stripped}/index.tsx"),
                format!("{stripped}/index.js"),
            ];
            for cand in &candidates {
                if let Some(&idx) = index_by_rel.get(cand) {
                    return Some(idx);
                }
            }
            None
        }
        "rs" => {
            if let Some(mod_name) = spec.strip_prefix("mod:") {
                let base_dir = if node.rel_path.ends_with("/mod.rs")
                    || node.rel_path.ends_with("/lib.rs")
                    || node.rel_path.ends_with("/main.rs")
                    || node.rel_path == "lib.rs"
                    || node.rel_path == "main.rs"
                {
                    dir.to_string()
                } else {
                    node.rel_path.strip_suffix(".rs").unwrap_or(dir).to_string()
                };
                let c1 = if base_dir.is_empty() {
                    format!("{mod_name}.rs")
                } else {
                    format!("{base_dir}/{mod_name}.rs")
                };
                let c2 = if base_dir.is_empty() {
                    format!("{mod_name}/mod.rs")
                } else {
                    format!("{base_dir}/{mod_name}/mod.rs")
                };
                index_by_rel
                    .get(&c1)
                    .or_else(|| index_by_rel.get(&c2))
                    .copied()
            } else if let Some(crate_seg) = spec.strip_prefix("crate:") {
                // Match `<crate_root>/src/<seg>.rs` or `<crate_root>/src/<seg>/mod.rs`
                let src_root = match node.rel_path.find("/src/") {
                    Some(pos) => &node.rel_path[..pos + 4],
                    None => {
                        if node.rel_path.starts_with("src/") {
                            "src"
                        } else {
                            dir
                        }
                    }
                };
                let c1 = if src_root.is_empty() {
                    format!("{crate_seg}.rs")
                } else {
                    format!("{src_root}/{crate_seg}.rs")
                };
                let c2 = if src_root.is_empty() {
                    format!("{crate_seg}/mod.rs")
                } else {
                    format!("{src_root}/{crate_seg}/mod.rs")
                };
                index_by_rel
                    .get(&c1)
                    .or_else(|| index_by_rel.get(&c2))
                    .copied()
            } else {
                None
            }
        }
        "py" => {
            let dots = spec.chars().take_while(|&c| c == '.').count();
            let rest = spec[dots..].replace('.', "/");
            let mut cur_dir = dir.to_string();
            for _ in 1..dots {
                cur_dir = parent_posix_dir(&cur_dir).to_string();
            }
            let base = if cur_dir.is_empty() {
                rest
            } else if rest.is_empty() {
                cur_dir
            } else {
                format!("{cur_dir}/{rest}")
            };
            let c1 = format!("{base}.py");
            let c2 = format!("{base}/__init__.py");
            index_by_rel
                .get(&c1)
                .or_else(|| index_by_rel.get(&c2))
                .copied()
        }
        _ => None,
    }
}

pub fn build_repo_map(
    project_path: &str,
    focus_files: &[String],
    max_tokens: usize,
) -> Result<RepoMapResult> {
    let root = PathBuf::from(project_path.trim());
    if !root.exists() {
        anyhow::bail!("projectPath does not exist: {}", project_path);
    }
    let token_budget = max_tokens.clamp(200, 8000);

    let walker = WalkBuilder::new(&root)
        .hidden(true)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .max_filesize(Some(MAX_FILE_BYTES))
        .build();

    let mut nodes: Vec<ParsedFileNode> = Vec::new();
    for entry in walker.flatten() {
        if nodes.len() >= MAX_SCANNED_FILES {
            break;
        }
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if !is_supported_code_ext(&ext) {
            continue;
        }
        let Some(rel_path) = to_posix_rel(&root, path) else {
            continue;
        };
        if is_noise_path(&rel_path) {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(path) else {
            continue;
        };
        if let Ok(parsed) = parse_file_node(rel_path, ext, &content) {
            nodes.push(parsed);
        }
    }

    nodes.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    let n = nodes.len();
    if n == 0 {
        return Ok(RepoMapResult {
            root_path: project_path.to_string(),
            scanned_files: 0,
            edge_count: 0,
            token_budget,
            estimated_tokens: 0,
            entries: Vec::new(),
            markdown: String::new(),
        });
    }

    let mut index_by_rel: HashMap<String, usize> = HashMap::with_capacity(n);
    for (idx, node) in nodes.iter().enumerate() {
        index_by_rel.insert(node.rel_path.clone(), idx);
    }

    let mut outgoing: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); n];
    let mut incoming_count: Vec<usize> = vec![0; n];
    let mut edge_count: usize = 0;

    for (src_idx, node) in nodes.iter().enumerate() {
        for spec in &node.raw_imports {
            if let Some(dst_idx) = resolve_import_target(node, spec, &index_by_rel) {
                if dst_idx != src_idx && outgoing[src_idx].insert(dst_idx) {
                    incoming_count[dst_idx] += 1;
                    edge_count += 1;
                }
            }
        }
    }

    // Build personalized restart distribution biased toward `focus_files` and their 1-hop neighbors.
    let mut focus_indices: HashSet<usize> = HashSet::new();
    for raw_focus in focus_files {
        let cleaned = raw_focus.trim().replace('\\', "/");
        let cleaned = cleaned.trim_start_matches("./");
        if cleaned.is_empty() {
            continue;
        }
        if let Some(&idx) = index_by_rel.get(cleaned) {
            focus_indices.insert(idx);
            continue;
        }
        for (idx, node) in nodes.iter().enumerate() {
            if node.rel_path.ends_with(cleaned) {
                focus_indices.insert(idx);
            }
        }
    }

    let mut restart = vec![0.0_f64; n];
    if focus_indices.is_empty() {
        let uniform = 1.0 / (n as f64);
        restart.fill(uniform);
    } else {
        let mut neighbor_indices: HashSet<usize> = HashSet::new();
        for &f_idx in &focus_indices {
            for &dst in &outgoing[f_idx] {
                if !focus_indices.contains(&dst) {
                    neighbor_indices.insert(dst);
                }
            }
            for (other_idx, outs) in outgoing.iter().enumerate() {
                if outs.contains(&f_idx) && !focus_indices.contains(&other_idx) {
                    neighbor_indices.insert(other_idx);
                }
            }
        }
        let base_share = 0.15 / (n as f64);
        restart.fill(base_share);
        let focus_weight = if neighbor_indices.is_empty() {
            0.85
        } else {
            0.65
        };
        let per_focus = focus_weight / (focus_indices.len() as f64);
        for &f_idx in &focus_indices {
            restart[f_idx] += per_focus;
        }
        if !neighbor_indices.is_empty() {
            let per_neighbor = 0.20 / (neighbor_indices.len() as f64);
            for &nb_idx in &neighbor_indices {
                restart[nb_idx] += per_neighbor;
            }
        }
    }

    // Personalized PageRank power iteration
    let mut scores = restart.clone();
    for _ in 0..PAGERANK_ITERATIONS {
        let mut next = vec![0.0_f64; n];
        let mut dangling_mass = 0.0_f64;
        for src in 0..n {
            let deg = outgoing[src].len();
            if deg == 0 {
                dangling_mass += scores[src];
            } else {
                let share = PAGERANK_DAMPING * scores[src] / (deg as f64);
                for &dst in &outgoing[src] {
                    next[dst] += share;
                }
            }
        }
        for i in 0..n {
            next[i] +=
                (1.0 - PAGERANK_DAMPING) * restart[i] + PAGERANK_DAMPING * dangling_mass * restart[i];
        }
        scores = next;
    }

    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| {
        scores[b]
            .partial_cmp(&scores[a])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| incoming_count[b].cmp(&incoming_count[a]))
            .then_with(|| nodes[a].rel_path.cmp(&nodes[b].rel_path))
    });

    // Pack highest-ranked entries into `token_budget` (~4 chars per token).
    let max_chars = token_budget.saturating_mul(4);
    let mut used_chars: usize = 0;
    let mut entries: Vec<RepoMapFileEntry> = Vec::new();
    let mut md_lines: Vec<String> = Vec::new();

    for idx in order {
        let node = &nodes[idx];
        let mut block = format!(
            "### {} (rank: {:.4}, in: {}, out: {})\n",
            node.rel_path,
            scores[idx],
            incoming_count[idx],
            outgoing[idx].len()
        );
        for sym in &node.symbols {
            block.push_str("- ");
            block.push_str(sym);
            block.push('\n');
        }
        if !entries.is_empty() && used_chars + block.len() > max_chars {
            break;
        }
        used_chars += block.len();
        md_lines.push(block);
        entries.push(RepoMapFileEntry {
            rel_path: node.rel_path.clone(),
            score: (scores[idx] * 10000.0).round() / 10000.0,
            symbols: node.symbols.clone(),
            imports_count: outgoing[idx].len(),
            imported_by_count: incoming_count[idx],
        });
    }

    let markdown = md_lines.join("\n").trim().to_string();
    let estimated_tokens = markdown.len().div_ceil(4);

    Ok(RepoMapResult {
        root_path: project_path.to_string(),
        scanned_files: n,
        edge_count,
        token_budget,
        estimated_tokens,
        entries,
        markdown,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pagerank_prioritizes_heavily_imported_contracts_and_focus_neighbors() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path();
        std::fs::create_dir_all(root.join("src/features")).expect("mkdir");

        // Core contract imported by 3 modules
        std::fs::write(
            root.join("src/contracts.ts"),
            "export interface CoreTask {\n  id: string;\n}\nexport function validateTask(): boolean { return true; }\n",
        )
        .expect("write contracts");

        std::fs::write(
            root.join("src/serviceA.ts"),
            "import { validateTask } from './contracts.ts';\nexport class ServiceA {}\n",
        )
        .expect("write serviceA");

        std::fs::write(
            root.join("src/serviceB.ts"),
            "import type { CoreTask } from './contracts.ts';\nexport function runB() {}\n",
        )
        .expect("write serviceB");

        std::fs::write(
            root.join("src/features/panel.tsx"),
            "import { ServiceA } from '../serviceA.ts';\nimport { validateTask } from '../contracts.ts';\nexport function TaskPanel() { return null; }\n",
        )
        .expect("write panel");

        std::fs::write(
            root.join("src/isolated.ts"),
            "export const UNUSED_HELPER = 42;\n",
        )
        .expect("write isolated");

        // 1. Global PageRank without focus: `src/contracts.ts` (imported by 3 files) must rank #1
        let global_map =
            build_repo_map(&root.to_string_lossy(), &[], 1200).expect("build global repo map");
        assert_eq!(global_map.scanned_files, 5);
        assert_eq!(global_map.edge_count, 4);
        assert_eq!(global_map.entries[0].rel_path, "src/contracts.ts");
        assert_eq!(global_map.entries[0].imported_by_count, 3);
        assert!(global_map.markdown.contains("export interface CoreTask"));

        // 2. Personalized PageRank focused on `src/isolated.ts` elevates it to the top
        let focused_map = build_repo_map(
            &root.to_string_lossy(),
            &["src/isolated.ts".to_string()],
            1200,
        )
        .expect("build focused repo map");
        assert_eq!(focused_map.entries[0].rel_path, "src/isolated.ts");

        // 3. Strict token budget packs only top entries without exceeding limit
        let tight_map =
            build_repo_map(&root.to_string_lossy(), &[], 200).expect("build tight budget map");
        assert!(tight_map.estimated_tokens <= 220);
        assert!(!tight_map.entries.is_empty());
    }
}
