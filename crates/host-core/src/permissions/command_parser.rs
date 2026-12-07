use serde_json::Value;
use sha2::{Digest, Sha256};

fn normalize_key_segment(raw: &str) -> String {
    raw.trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect::<String>()
}

pub(super) fn is_env_assignment_token(token: &str) -> bool {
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

pub(super) fn normalize_executable_name(token: &str) -> String {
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

pub(super) fn has_compound_shell_syntax(cmd: &str) -> bool {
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

pub(super) fn split_shell_tokens(cmd: &str) -> Vec<String> {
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

pub(super) fn is_wrapper_or_interpreter(bin: &str, args: &[String]) -> bool {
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

fn is_deferred_tool_call_title(tool_title: &str) -> bool {
    let normalized_title = normalize_key_segment(tool_title);
    normalized_title == "tool_call" || normalized_title.ends_with("_tool_call")
}

pub(super) fn canonicalize_tool_kind(
    tool_kind: &str,
    tool_title: &str,
    raw_input: Option<&Value>,
) -> String {
    let kind = tool_kind.trim().to_lowercase();
    if (kind.is_empty() || kind == "other" || kind == "unknown")
        && !is_deferred_tool_call_title(tool_title)
        && extract_command(raw_input).is_some()
    {
        return "execute".to_string();
    }
    kind
}

pub fn derive_tool_key(tool_kind: &str, tool_title: &str, raw_input: Option<&Value>) -> String {
    let kind = canonicalize_tool_kind(tool_kind, tool_title, raw_input);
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

pub(super) fn extract_command(raw_input: Option<&Value>) -> Option<String> {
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

pub(super) fn collect_all_subcommands_for_guard(cmd: &str) -> Vec<String> {
    let mut all = split_compound_subcommands(cmd);
    let mut embedded = Vec::new();
    extract_embedded_subcommands(cmd, 0, &mut embedded);
    all.extend(embedded);
    all
}

pub(super) fn strip_leading_env_assignments(cmd: &str) -> String {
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
