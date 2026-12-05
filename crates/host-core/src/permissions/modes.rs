use serde_json::Value;

use super::command_parser::{
    extract_command, is_env_assignment_token, is_wrapper_or_interpreter, normalize_executable_name,
    split_shell_tokens,
};

pub(super) fn is_read_only_kind(kind: &str) -> bool {
    matches!(kind, "read" | "search" | "list" | "think")
}

pub(super) fn is_edit_kind(kind: &str) -> bool {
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

pub(super) fn is_safe_readonly_plan_execute(kind: &str, raw_input: Option<&Value>) -> bool {
    if kind != "execute" {
        return false;
    }
    extract_command(raw_input)
        .map(|cmd| is_safe_readonly_plan_command(&cmd))
        .unwrap_or(false)
}

pub(super) fn is_plan_blocked_tool(kind: &str, tool_key: &str, raw_input: Option<&Value>) -> bool {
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
