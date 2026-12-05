use crate::db::PermissionRuleRow;
use serde_json::Value;

use super::command_parser::{
    collect_all_subcommands_for_guard, extract_command, has_compound_shell_syntax,
    split_shell_tokens, strip_leading_env_assignments,
};

pub(super) fn normalize_path_for_match(raw: &str) -> String {
    let mut s = raw
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .replace('\\', "/");
    if let Some(rest) = s
        .strip_prefix("file:///")
        .or_else(|| s.strip_prefix("FILE:///"))
    {
        s = rest.to_string();
    } else if let Some(rest) = s
        .strip_prefix("file://")
        .or_else(|| s.strip_prefix("FILE://"))
    {
        s = rest.to_string();
    }
    // Strip leading slash before Windows drive letter: `/D:/foo` -> `D:/foo`
    let bytes = s.as_bytes();
    if bytes.len() >= 3
        && bytes[0] == b'/'
        && bytes[1].is_ascii_alphabetic()
        && bytes[2] == b':'
    {
        s = s[1..].to_string();
    }
    while s.contains("//") {
        s = s.replace("//", "/");
    }

    let lower = s.to_lowercase();
    let lb = lower.as_bytes();
    let (drive_prefix, is_abs_root, remainder) = if lb.len() >= 2
        && lb[0].is_ascii_alphabetic()
        && lb[1] == b':'
        && (lb.len() == 2 || lb[2] == b'/')
    {
        let rest = if lb.len() > 2 { &lower[3..] } else { "" };
        (Some(&lower[..2]), true, rest)
    } else if let Some(rest) = lower.strip_prefix('/') {
        (None, true, rest)
    } else {
        (None, false, lower.as_str())
    };

    let mut stack: Vec<&str> = Vec::new();
    for seg in remainder.split('/') {
        match seg {
            "" | "." => continue,
            ".." => {
                if let Some(&top) = stack.last() {
                    if top != ".." {
                        stack.pop();
                        continue;
                    }
                }
                if !is_abs_root {
                    stack.push("..");
                }
            }
            other => stack.push(other),
        }
    }

    if let Some(drive) = drive_prefix {
        if stack.is_empty() {
            format!("{drive}/")
        } else {
            format!("{drive}/{}", stack.join("/"))
        }
    } else if is_abs_root {
        format!("/{}", stack.join("/"))
    } else {
        stack.join("/")
    }
}

fn normalize_command_for_match(raw: &str) -> String {
    raw.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GlobToken {
    /// Matches zero or more directory segments ending with '/' (corresponding to `**/`).
    AnyDirPrefix,
    /// Matches any sequence of zero or more characters (`*` or `**`).
    Wildcard,
    /// Matches any single character (`?`).
    Single,
    /// Matches a literal character.
    Literal(char),
}

fn compile_glob_tokens(pattern: &str) -> Vec<GlobToken> {
    let chars: Vec<char> = pattern.to_lowercase().chars().collect();
    let mut tokens = Vec::with_capacity(chars.len());
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i] == '*' {
            let mut j = i;
            while j < chars.len() && chars[j] == '*' {
                j += 1;
            }
            let star_count = j - i;
            if star_count >= 2 && j < chars.len() && chars[j] == '/' {
                tokens.push(GlobToken::AnyDirPrefix);
                i = j + 1;
            } else {
                if tokens.last() != Some(&GlobToken::Wildcard) {
                    tokens.push(GlobToken::Wildcard);
                }
                i = j;
            }
        } else if chars[i] == '?' {
            tokens.push(GlobToken::Single);
            i += 1;
        } else {
            tokens.push(GlobToken::Literal(chars[i]));
            i += 1;
        }
    }
    tokens
}

/// Non-recursive O(P * T) glob matcher supporting `*`, `?`, and `**/` (zero or more directory levels),
/// case-insensitive and ReDoS-safe.
pub fn glob_match(pattern: &str, text: &str) -> bool {
    let pat = pattern.trim();
    if pat.is_empty() {
        return false;
    }
    if pat == "*" {
        return true;
    }
    let tokens = compile_glob_tokens(pat);
    let chars: Vec<char> = text.to_lowercase().chars().collect();
    let m = tokens.len();
    let n = chars.len();
    let mut dp = vec![false; n + 1];
    dp[0] = true;

    for token in tokens {
        let mut next = vec![false; n + 1];
        match token {
            GlobToken::Wildcard => {
                let mut seen_true = false;
                for j in 0..=n {
                    if dp[j] {
                        seen_true = true;
                    }
                    next[j] = seen_true;
                }
            }
            GlobToken::AnyDirPrefix => {
                // `**/` matches either 0 chars (at start or right after '/') OR any prefix ending at a '/'.
                let mut prefix_open = false;
                for j in 0..=n {
                    if dp[j] {
                        if j == 0 || chars[j - 1] == '/' {
                            next[j] = true;
                        }
                        prefix_open = true;
                    }
                    if prefix_open && j > 0 && chars[j - 1] == '/' {
                        next[j] = true;
                    }
                }
            }
            GlobToken::Single => {
                for j in 1..=n {
                    if dp[j - 1] {
                        next[j] = true;
                    }
                }
            }
            GlobToken::Literal(ch) => {
                for j in 1..=n {
                    if dp[j - 1] && chars[j - 1] == ch {
                        next[j] = true;
                    }
                }
            }
        }
        dp = next;
    }

    let _ = m;
    dp[n]
}

fn path_matches_pattern(pattern: &str, candidate_path: &str) -> bool {
    let norm_pat = normalize_path_for_match(pattern);
    if norm_pat == "*" {
        return true;
    }
    let norm_path = normalize_path_for_match(candidate_path);
    if norm_path.is_empty() {
        return false;
    }
    if glob_match(&norm_pat, &norm_path) {
        return true;
    }
    // Basename convenience: patterns like `*.pem`, `*.env`, `.env.*` match regardless of parent dirs.
    if !norm_pat.contains('/') {
        if let Some(base) = norm_path.rsplit('/').next() {
            if !base.is_empty() && glob_match(&norm_pat, base) {
                return true;
            }
        }
    }
    false
}

fn canonical_rule_kind(actual_kind: &str) -> &str {
    match actual_kind {
        "read" => "read",
        "search" => "search",
        "edit" | "write" | "delete" | "move" => "edit",
        "execute" => "execute",
        _ => "other",
    }
}

fn tool_kind_matches(rule_kind: &str, actual_kind: &str) -> bool {
    if rule_kind == "*" {
        return true;
    }
    if rule_kind == actual_kind {
        return true;
    }
    rule_kind == canonical_rule_kind(actual_kind)
}

fn collect_paths_from_object(obj: &serde_json::Map<String, Value>, out: &mut Vec<String>) {
    const PATH_KEYS: &[&str] = &[
        "Path",
        "path",
        "filePath",
        "file_path",
        "TargetFile",
        "targetFile",
        "target_file",
        "AbsolutePath",
        "absolutePath",
        "SearchPath",
        "searchPath",
        "DirectoryPath",
        "directory",
        "dir",
        "filename",
        "file",
        "source",
        "destination",
        "from",
        "to",
    ];
    for key in PATH_KEYS {
        if let Some(s) = obj.get(*key).and_then(Value::as_str) {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                out.push(trimmed.to_string());
            }
        }
    }
    for arr_key in ["paths", "files", "TargetFiles"] {
        if let Some(arr) = obj.get(arr_key).and_then(Value::as_array) {
            for item in arr {
                if let Some(s) = item.as_str() {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        out.push(trimmed.to_string());
                    }
                }
            }
        }
    }
}

fn extract_paths(raw_input: Option<&Value>, tool_title: &str) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(obj) = raw_input.and_then(Value::as_object) {
        collect_paths_from_object(obj, &mut out);
        if let Some(nested) = obj.get("arguments").and_then(Value::as_object) {
            collect_paths_from_object(nested, &mut out);
        }
    }
    let title = tool_title.trim();
    if !title.is_empty() {
        out.push(title.to_string());
        for token in split_shell_tokens(title) {
            if !token.is_empty() {
                out.push(token);
            }
        }
    }
    out
}

pub fn rule_matches_request(
    rule: &PermissionRuleRow,
    actual_kind: &str,
    tool_title: &str,
    tool_key: &str,
    raw_input: Option<&Value>,
) -> bool {
    if !tool_kind_matches(&rule.tool_kind, actual_kind) {
        return false;
    }
    let pat = rule.pattern.trim();
    if pat.is_empty() {
        return false;
    }
    if pat == "*" {
        return true;
    }

    if actual_kind == "execute" {
        let cmd_opt = extract_command(raw_input).or_else(|| {
            let t = tool_title.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        });
        if let Some(cmd) = cmd_opt {
            // Security guard: never let a simple `allow` command prefix (e.g. `pnpm test*`)
            // auto-approve compound shell chains like `pnpm test && rm -rf /`.
            if rule.effect == "allow"
                && has_compound_shell_syntax(&cmd)
                && !has_compound_shell_syntax(pat)
            {
                return false;
            }
            let norm_pat = normalize_command_for_match(pat);
            let norm_cmd = normalize_command_for_match(&cmd);
            if glob_match(&norm_pat, &norm_cmd) {
                return true;
            }
            let stripped_full = normalize_command_for_match(&strip_leading_env_assignments(&cmd));
            if !stripped_full.is_empty() && glob_match(&norm_pat, &stripped_full) {
                return true;
            }
            // For deny / ask rules, also inspect each subcommand in compound chains (`&&`, `||`, `;`, `|`, `&`)
            // and command substitutions (`$(...)`, backticks) so embedded dangerous commands cannot bypass guards.
            if rule.effect != "allow" {
                for sub in collect_all_subcommands_for_guard(&cmd) {
                    let norm_sub = normalize_command_for_match(&sub);
                    if glob_match(&norm_pat, &norm_sub) {
                        return true;
                    }
                    let stripped_sub =
                        normalize_command_for_match(&strip_leading_env_assignments(&sub));
                    if !stripped_sub.is_empty() && glob_match(&norm_pat, &stripped_sub) {
                        return true;
                    }
                }
                // For wildcard tool_kind `*` or path-like deny/ask patterns, inspect tokens too
                // (e.g., `cat .env` caught by `*` + `**/.env*`).
                if rule.tool_kind == "*" {
                    for token in split_shell_tokens(&cmd) {
                        if path_matches_pattern(pat, &token) {
                            return true;
                        }
                    }
                }
            }
        }
        if glob_match(pat, tool_key) {
            return true;
        }
        return false;
    }

    // Non-execute tools (read, edit/write/delete/move, search, other)
    for candidate in extract_paths(raw_input, tool_title) {
        if path_matches_pattern(pat, &candidate) {
            return true;
        }
    }
    if glob_match(pat, tool_key) {
        return true;
    }
    false
}
