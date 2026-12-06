use super::*;

#[test]
fn sample_system_resources_returns_valid_memory_and_pressure() {
    let snap = sample_system_resources(Some(15.0), Some(7.0)).expect("sample resources");
    assert!(snap.total_memory_bytes > 0);
    assert!(snap.available_memory_bytes <= snap.total_memory_bytes);
    assert!((0.0..=100.0).contains(&snap.memory_free_percent));
    assert!((0.0..=100.0).contains(&snap.memory_used_percent));
    assert!((0.0..=100.0).contains(&snap.cpu_usage_percent));
    assert!(matches!(
        snap.pressure.as_str(),
        "normal" | "warning" | "critical"
    ));
}

#[test]
fn classify_external_cli_kind_recognizes_known_agents_and_excludes_self() {
    assert_eq!(classify_external_cli_kind("claude.exe", ""), Some("claude"));
    assert_eq!(classify_external_cli_kind("codex", ""), Some("codex"));
    assert_eq!(
        classify_external_cli_kind("node.exe", "node C:\\npm\\@anthropic-ai/claude-code\\cli.js"),
        Some("claude")
    );
    assert_eq!(
        classify_external_cli_kind("python3", "python3 -m aider --model sonnet"),
        Some("aider")
    );
    assert_eq!(
        classify_external_cli_kind("agy-desktop-host-core.exe", ""),
        None
    );
    assert_eq!(classify_external_cli_kind("explorer.exe", ""), None);
}

#[test]
fn critical_system_processes_are_excluded() {
    for critical in [
        "csrss.exe",
        "CSRSS.EXE",
        "lsass.exe",
        "wininit.exe",
        "services.exe",
        "smss.exe",
        "explorer.exe",
        "System",
        "C:\\Windows\\System32\\lsass.exe",
    ] {
        assert!(
            is_critical_system_process(critical),
            "expected {critical} to be treated as critical system process"
        );
    }
    assert!(!is_critical_system_process("claude.exe"));
    assert!(!is_critical_system_process("node.exe"));
    assert!(!is_critical_system_process("python3"));
}

#[test]
fn verify_cli_termination_target_handles_script_runtimes_safely() {
    // Direct CLI binaries are allowed
    assert!(verify_cli_termination_target("claude.exe", None, None));
    assert!(verify_cli_termination_target("codex", None, None));

    // Script runtimes without matching CLI command line are rejected
    assert!(!verify_cli_termination_target("node.exe", None, None));
    assert!(!verify_cli_termination_target(
        "node.exe",
        None,
        Some("node server.js")
    ));
    assert!(!verify_cli_termination_target("python3", None, None));

    // Script runtimes verified via OS command line or expected CLI command line are allowed
    assert!(verify_cli_termination_target(
        "node.exe",
        None,
        Some("node C:\\npm\\@anthropic-ai/claude-code\\cli.js")
    ));
    assert!(verify_cli_termination_target(
        "python3",
        Some("python3 -m aider"),
        None
    ));
    assert!(verify_cli_termination_target(
        "bun.exe",
        Some("bun @google/gemini-cli"),
        Some("bun run @google/gemini-cli")
    ));

    // Critical system processes are never allowed
    assert!(!verify_cli_termination_target("lsass.exe", None, None));
    assert!(!verify_cli_termination_target("explorer.exe", None, None));

    let (exe, cmd) = parse_expected_target("node.exe C:\\npm\\@anthropic-ai/claude-code\\cli.js");
    assert_eq!(exe, "node.exe");
    assert!(cmd.is_some());
}

#[test]
fn refuse_to_suspend_or_terminate_host_core_pid() {
    let self_pid = std::process::id();
    let susp = suspend_process_tree(self_pid).expect("suspend self");
    assert!(!susp.ok);
    let term = terminate_external_process(self_pid, "agy-desktop-host-core.exe")
        .expect("terminate self");
    assert!(!term.ok);
}
