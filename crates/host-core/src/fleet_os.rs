#[cfg(not(windows))]
use anyhow::Context;
use anyhow::Result;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemResourceSnapshot {
    pub sampled_at: i64,
    pub total_memory_bytes: u64,
    pub available_memory_bytes: u64,
    pub used_memory_bytes: u64,
    pub memory_used_percent: f64,
    pub memory_free_percent: f64,
    pub cpu_usage_percent: f64,
    pub pressure: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalCliProcess {
    pub pid: u32,
    pub name: String,
    pub cli_kind: String,
    pub command_line: String,
    pub cwd: Option<String>,
    pub rss_bytes: u64,
    pub cpu_percent: f64,
    pub started_at: Option<i64>,
    pub idle: bool,
    pub managed_by_agy: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessTreeActionResult {
    pub ok: bool,
    pub affected_pids: Vec<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminateProcessResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn evaluate_pressure(free_pct: f64, warning_free: f64, critical_free: f64) -> &'static str {
    let crit = critical_free.clamp(2.0, 25.0);
    let warn = warning_free.clamp(crit + 1.0, 40.0);
    if !free_pct.is_finite() {
        return "normal";
    }
    if free_pct <= crit {
        "critical"
    } else if free_pct <= warn {
        "warning"
    } else {
        "normal"
    }
}

pub fn classify_external_cli_kind(name: &str, command_line: &str) -> Option<&'static str> {
    let lower_name = name.trim().to_lowercase();
    let base_name = lower_name.strip_suffix(".exe").unwrap_or(&lower_name);
    let lower_cmd = command_line.to_lowercase();

    // Never match AGY Desktop's own host-core or Electron shell binary directly
    if base_name.contains("agy-desktop-host-core") || base_name.contains("agy-desktop") {
        return None;
    }

    let direct_match = match base_name {
        "claude" => Some("claude"),
        "codex" => Some("codex"),
        "agy" => Some("antigravity"),
        "gemini" => Some("gemini"),
        "opencode" => Some("opencode"),
        "aider" => Some("aider"),
        "goose" => Some("goose"),
        "kiro" | "kiro-cli" => Some("kiro"),
        "cursor-agent" => Some("cursor"),
        "copilot" => Some("copilot"),
        _ => None,
    };
    if direct_match.is_some() {
        return direct_match;
    }

    // Node / Python / Bun wrapper invocations for well-known coding CLIs
    if matches!(base_name, "node" | "bun" | "deno" | "python" | "python3") && !lower_cmd.is_empty()
    {
        if lower_cmd.contains("@anthropic-ai/claude-code") || lower_cmd.contains("claude-code") {
            return Some("claude");
        }
        if lower_cmd.contains("@openai/codex") || lower_cmd.contains("\\codex\\") || lower_cmd.contains("/codex/") {
            return Some("codex");
        }
        if lower_cmd.contains("@google/gemini-cli") || lower_cmd.contains("gemini-cli") {
            return Some("gemini");
        }
        if lower_cmd.contains("opencode") {
            return Some("opencode");
        }
        if lower_cmd.contains("aider") {
            return Some("aider");
        }
    }
    None
}

#[derive(Clone, Copy)]
struct CpuSample {
    idle: u64,
    total: u64,
}

static LAST_CPU_SAMPLE: OnceLock<Mutex<Option<CpuSample>>> = OnceLock::new();

fn compute_cpu_percent_delta(idle: u64, total: u64) -> f64 {
    let lock = LAST_CPU_SAMPLE.get_or_init(|| Mutex::new(None));
    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let pct = if let Some(prev) = *guard {
        let d_total = total.saturating_sub(prev.total);
        let d_idle = idle.saturating_sub(prev.idle);
        if d_total > 0 {
            let busy = d_total.saturating_sub(d_idle);
            ((busy as f64 / d_total as f64) * 100.0).clamp(0.0, 100.0)
        } else {
            0.0
        }
    } else {
        0.0
    };
    *guard = Some(CpuSample { idle, total });
    (pct * 10.0).round() / 10.0
}

pub fn sample_system_resources(
    warning_free_percent: Option<f64>,
    critical_free_percent: Option<f64>,
) -> Result<SystemResourceSnapshot> {
    let (total_mem, avail_mem, cpu_pct) = sample_platform_metrics()?;
    let used_mem = total_mem.saturating_sub(avail_mem);
    let free_pct = if total_mem > 0 {
        ((avail_mem as f64 / total_mem as f64) * 100.0).clamp(0.0, 100.0)
    } else {
        100.0
    };
    let used_pct = (100.0 - free_pct).clamp(0.0, 100.0);
    let pressure = evaluate_pressure(
        free_pct,
        warning_free_percent.unwrap_or(15.0),
        critical_free_percent.unwrap_or(7.0),
    );

    Ok(SystemResourceSnapshot {
        sampled_at: Utc::now().timestamp_millis(),
        total_memory_bytes: total_mem,
        available_memory_bytes: avail_mem,
        used_memory_bytes: used_mem,
        memory_used_percent: (used_pct * 10.0).round() / 10.0,
        memory_free_percent: (free_pct * 10.0).round() / 10.0,
        cpu_usage_percent: cpu_pct,
        pressure: pressure.to_string(),
    })
}

#[cfg(windows)]
fn sample_platform_metrics() -> Result<(u64, u64, f64)> {
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows_sys::Win32::System::Threading::GetSystemTimes;

    let mut mem = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        dwMemoryLoad: 0,
        ullTotalPhys: 0,
        ullAvailPhys: 0,
        ullTotalPageFile: 0,
        ullAvailPageFile: 0,
        ullTotalVirtual: 0,
        ullAvailVirtual: 0,
        ullAvailExtendedVirtual: 0,
    };

    let mem_ok = unsafe { GlobalMemoryStatusEx(&mut mem) };
    if mem_ok == 0 {
        anyhow::bail!("GlobalMemoryStatusEx failed");
    }

    let mut idle_ft = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };
    let mut kernel_ft = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };
    let mut user_ft = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };

    let cpu_pct = if unsafe { GetSystemTimes(&mut idle_ft, &mut kernel_ft, &mut user_ft) } != 0 {
        let to_u64 = |ft: FILETIME| ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64);
        let idle = to_u64(idle_ft);
        // On Windows, kernel time includes idle time
        let total = to_u64(kernel_ft).saturating_add(to_u64(user_ft));
        compute_cpu_percent_delta(idle, total)
    } else {
        0.0
    };

    Ok((mem.ullTotalPhys, mem.ullAvailPhys, cpu_pct))
}

#[cfg(not(windows))]
fn sample_platform_metrics() -> Result<(u64, u64, f64)> {
    #[cfg(target_os = "linux")]
    {
        let mut total_kb = 0u64;
        let mut avail_kb = 0u64;
        if let Ok(content) = std::fs::read_to_string("/proc/meminfo") {
            for line in content.lines() {
                if let Some(rest) = line.strip_prefix("MemTotal:") {
                    total_kb = rest
                        .split_whitespace()
                        .next()
                        .and_then(|v| v.parse::<u64>().ok())
                        .unwrap_or(0);
                } else if let Some(rest) = line.strip_prefix("MemAvailable:") {
                    avail_kb = rest
                        .split_whitespace()
                        .next()
                        .and_then(|v| v.parse::<u64>().ok())
                        .unwrap_or(0);
                }
            }
        }
        let mut cpu_pct = 0.0;
        if let Ok(stat) = std::fs::read_to_string("/proc/stat") {
            if let Some(first) = stat.lines().next() {
                let nums: Vec<u64> = first
                    .split_whitespace()
                    .skip(1)
                    .filter_map(|v| v.parse::<u64>().ok())
                    .collect();
                if nums.len() >= 4 {
                    let idle = nums[3].saturating_add(nums.get(4).copied().unwrap_or(0));
                    let total: u64 = nums.iter().copied().sum();
                    cpu_pct = compute_cpu_percent_delta(idle, total);
                }
            }
        }
        return Ok((total_kb * 1024, avail_kb * 1024, cpu_pct));
    }

    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        let total = Command::new("sysctl")
            .args(["-n", "hw.memsize"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok())
            .unwrap_or(0);
        let mut avail = total / 2;
        if let Ok(out) = Command::new("vm_stat").output() {
            let text = String::from_utf8_lossy(&out.stdout);
            let mut page_size = 4096u64;
            let mut free_pages = 0u64;
            let mut inactive_pages = 0u64;
            for line in text.lines() {
                if line.contains("page size of ") {
                    if let Some(num) = line
                        .split("page size of ")
                        .nth(1)
                        .and_then(|s| s.split_whitespace().next())
                        .and_then(|n| n.parse::<u64>().ok())
                    {
                        page_size = num;
                    }
                } else if let Some(rest) = line.strip_prefix("Pages free:") {
                    free_pages = rest.trim().trim_end_matches('.').parse::<u64>().unwrap_or(0);
                } else if let Some(rest) = line.strip_prefix("Pages inactive:") {
                    inactive_pages = rest.trim().trim_end_matches('.').parse::<u64>().unwrap_or(0);
                }
            }
            if free_pages + inactive_pages > 0 {
                avail = (free_pages + inactive_pages).saturating_mul(page_size);
            }
        }
        return Ok((total, avail.min(total), 0.0));
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        Ok((0, 0, 0.0))
    }
}

#[cfg(windows)]
fn collect_windows_process_entries() -> Result<Vec<(u32, u32, String)>> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snap == INVALID_HANDLE_VALUE {
        anyhow::bail!("CreateToolhelp32Snapshot failed");
    }

    let mut out = Vec::new();
    let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
    entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;

    if unsafe { Process32FirstW(snap, &mut entry) } != 0 {
        loop {
            let len = entry
                .szExeFile
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
            out.push((entry.th32ProcessID, entry.th32ParentProcessID, name));
            if unsafe { Process32NextW(snap, &mut entry) } == 0 {
                break;
            }
        }
    }
    unsafe {
        CloseHandle(snap);
    }
    Ok(out)
}

#[cfg(windows)]
fn get_windows_process_rss(pid: u32) -> u64 {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return 0;
    }
    let mut pmc: PROCESS_MEMORY_COUNTERS = unsafe { std::mem::zeroed() };
    pmc.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    let ok = unsafe { K32GetProcessMemoryInfo(handle, &mut pmc, pmc.cb) };
    unsafe {
        CloseHandle(handle);
    }
    if ok != 0 {
        pmc.WorkingSetSize as u64
    } else {
        0
    }
}

#[cfg(windows)]
fn collect_descendant_pids(root_pid: u32) -> Result<Vec<u32>> {
    let entries = collect_windows_process_entries()?;
    let mut children_by_parent: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut exists = false;
    for (pid, ppid, _) in entries {
        if pid == root_pid {
            exists = true;
        }
        children_by_parent.entry(ppid).or_default().push(pid);
    }
    if !exists {
        return Ok(Vec::new());
    }
    let mut visited = HashSet::new();
    let mut stack = vec![root_pid];
    let mut ordered = Vec::new();
    while let Some(pid) = stack.pop() {
        if !visited.insert(pid) {
            continue;
        }
        ordered.push(pid);
        if let Some(children) = children_by_parent.get(&pid) {
            for &child in children {
                stack.push(child);
            }
        }
    }
    Ok(ordered)
}

#[cfg(windows)]
fn call_nt_process_suspend_or_resume(pid: u32, suspend: bool) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SUSPEND_RESUME};

    type NtSuspendResumeFn = unsafe extern "system" fn(windows_sys::Win32::Foundation::HANDLE) -> i32;

    let ntdll = unsafe { GetModuleHandleA(c"ntdll.dll".as_ptr().cast()) };
    if ntdll.is_null() {
        return false;
    }
    let symbol = if suspend {
        c"NtSuspendProcess".as_ptr().cast()
    } else {
        c"NtResumeProcess".as_ptr().cast()
    };
    let proc_addr = unsafe { GetProcAddress(ntdll, symbol) };
    let Some(func_ptr) = proc_addr else {
        return false;
    };
    let func: NtSuspendResumeFn = unsafe { std::mem::transmute(func_ptr) };

    let handle = unsafe { OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid) };
    if handle.is_null() {
        return false;
    }
    let status = unsafe { func(handle) };
    unsafe {
        CloseHandle(handle);
    }
    status >= 0
}

pub fn suspend_process_tree(pid: u32) -> Result<ProcessTreeActionResult> {
    if pid == 0 || pid == std::process::id() {
        return Ok(ProcessTreeActionResult {
            ok: false,
            affected_pids: Vec::new(),
            error: Some("Cannot suspend invalid or host-core PID".to_string()),
        });
    }

    #[cfg(windows)]
    {
        let pids = collect_descendant_pids(pid)?;
        if pids.is_empty() {
            return Ok(ProcessTreeActionResult {
                ok: false,
                affected_pids: Vec::new(),
                error: Some(format!("Process {pid} not found")),
            });
        }
        let mut affected = Vec::new();
        for p in pids {
            if call_nt_process_suspend_or_resume(p, true) {
                affected.push(p);
            }
        }
        Ok(ProcessTreeActionResult {
            ok: !affected.is_empty(),
            affected_pids: affected,
            error: None,
        })
    }

    #[cfg(not(windows))]
    {
        use std::process::Command;
        let pid_str = pid.to_string();
        let status = Command::new("kill")
            .args(["-STOP", &pid_str])
            .status()
            .context("failed to run kill -STOP")?;
        Ok(ProcessTreeActionResult {
            ok: status.success(),
            affected_pids: if status.success() { vec![pid] } else { Vec::new() },
            error: if status.success() {
                None
            } else {
                Some(format!("kill -STOP {pid} failed"))
            },
        })
    }
}

pub fn resume_process_tree(pid: u32) -> Result<ProcessTreeActionResult> {
    if pid == 0 || pid == std::process::id() {
        return Ok(ProcessTreeActionResult {
            ok: false,
            affected_pids: Vec::new(),
            error: Some("Cannot resume invalid or host-core PID".to_string()),
        });
    }

    #[cfg(windows)]
    {
        let pids = collect_descendant_pids(pid)?;
        if pids.is_empty() {
            return Ok(ProcessTreeActionResult {
                ok: false,
                affected_pids: Vec::new(),
                error: Some(format!("Process {pid} not found")),
            });
        }
        let mut affected = Vec::new();
        // Resume children before or alongside parent
        for p in pids.into_iter().rev() {
            if call_nt_process_suspend_or_resume(p, false) {
                affected.push(p);
            }
        }
        Ok(ProcessTreeActionResult {
            ok: !affected.is_empty(),
            affected_pids: affected,
            error: None,
        })
    }

    #[cfg(not(windows))]
    {
        use std::process::Command;
        let pid_str = pid.to_string();
        let status = Command::new("kill")
            .args(["-CONT", &pid_str])
            .status()
            .context("failed to run kill -CONT")?;
        Ok(ProcessTreeActionResult {
            ok: status.success(),
            affected_pids: if status.success() { vec![pid] } else { Vec::new() },
            error: if status.success() {
                None
            } else {
                Some(format!("kill -CONT {pid} failed"))
            },
        })
    }
}

pub fn list_external_cli_processes(exclude_pids: &[u32]) -> Result<Vec<ExternalCliProcess>> {
    let mut excluded: HashSet<u32> = exclude_pids.iter().copied().collect();
    excluded.insert(std::process::id());

    #[cfg(windows)]
    {
        let entries = collect_windows_process_entries()?;
        // Also exclude descendants of any excluded PID (so AGY-managed child trees aren't marked external)
        let mut children_by_parent: HashMap<u32, Vec<u32>> = HashMap::new();
        for &(pid, ppid, _) in &entries {
            children_by_parent.entry(ppid).or_default().push(pid);
        }
        let mut stack: Vec<u32> = excluded.iter().copied().collect();
        while let Some(p) = stack.pop() {
            if let Some(children) = children_by_parent.get(&p) {
                for &child in children {
                    if excluded.insert(child) {
                        stack.push(child);
                    }
                }
            }
        }

        let mut results = Vec::new();
        for (pid, _ppid, name) in entries {
            if pid == 0 || excluded.contains(&pid) {
                continue;
            }
            if let Some(cli_kind) = classify_external_cli_kind(&name, "") {
                let rss = get_windows_process_rss(pid);
                results.push(ExternalCliProcess {
                    pid,
                    name,
                    cli_kind: cli_kind.to_string(),
                    command_line: String::new(),
                    cwd: None,
                    rss_bytes: rss,
                    cpu_percent: 0.0,
                    started_at: None,
                    idle: true,
                    managed_by_agy: false,
                });
            }
        }
        results.sort_by_key(|b| std::cmp::Reverse(b.rss_bytes));
        Ok(results)
    }

    #[cfg(not(windows))]
    {
        use std::process::Command;
        let output = Command::new("ps")
            .args(["-eo", "pid,ppid,rss,pcpu,comm,args"])
            .output()
            .context("failed to execute ps")?;
        let text = String::from_utf8_lossy(&output.stdout);
        let mut results = Vec::new();
        for line in text.lines().skip(1) {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() < 5 {
                continue;
            }
            let pid = match parts[0].parse::<u32>() {
                Ok(v) => v,
                Err(_) => continue,
            };
            if excluded.contains(&pid) {
                continue;
            }
            let rss_kb = parts[2].parse::<u64>().unwrap_or(0);
            let cpu = parts[3].parse::<f64>().unwrap_or(0.0);
            let comm = parts[4];
            let cmdline = if parts.len() > 5 {
                parts[5..].join(" ")
            } else {
                comm.to_string()
            };
            if let Some(cli_kind) = classify_external_cli_kind(comm, &cmdline) {
                results.push(ExternalCliProcess {
                    pid,
                    name: comm.to_string(),
                    cli_kind: cli_kind.to_string(),
                    command_line: cmdline,
                    cwd: None,
                    rss_bytes: rss_kb.saturating_mul(1024),
                    cpu_percent: cpu,
                    started_at: None,
                    idle: cpu < 2.0,
                    managed_by_agy: false,
                });
            }
        }
        results.sort_by_key(|b| std::cmp::Reverse(b.rss_bytes));
        Ok(results)
    }
}

pub fn terminate_external_process(pid: u32, expected_name: &str) -> Result<TerminateProcessResult> {
    if pid == 0 || pid == std::process::id() {
        return Ok(TerminateProcessResult {
            ok: false,
            error: Some("Refusing to terminate invalid or host-core PID".to_string()),
        });
    }
    let expected_norm = expected_name.trim().to_lowercase();
    if expected_norm.is_empty() {
        return Ok(TerminateProcessResult {
            ok: false,
            error: Some("expectedName is required for safe PID verification".to_string()),
        });
    }

    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};

        // Guard against PID reuse: verify the process name matches expected_name before killing
        let entries = collect_windows_process_entries()?;
        let matched = entries.into_iter().find(|(p, _, _)| *p == pid);
        let Some((_, _, actual_name)) = matched else {
            return Ok(TerminateProcessResult {
                ok: false,
                error: Some(format!("Process {pid} already exited")),
            });
        };
        if actual_name.trim().to_lowercase() != expected_norm {
            return Ok(TerminateProcessResult {
                ok: false,
                error: Some(format!(
                    "PID reuse guard: expected '{expected_name}', found '{actual_name}'"
                )),
            });
        }
        if classify_external_cli_kind(&actual_name, "").is_none() {
            return Ok(TerminateProcessResult {
                ok: false,
                error: Some(format!(
                    "Refusing to terminate non-CLI process '{actual_name}'"
                )),
            });
        }

        let handle = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
        if handle.is_null() {
            return Ok(TerminateProcessResult {
                ok: false,
                error: Some(format!("Access denied opening process {pid}")),
            });
        }
        let ok = unsafe { TerminateProcess(handle, 1) } != 0;
        unsafe {
            CloseHandle(handle);
        }
        Ok(TerminateProcessResult {
            ok,
            error: if ok {
                None
            } else {
                Some(format!("TerminateProcess failed for PID {pid}"))
            },
        })
    }

    #[cfg(not(windows))]
    {
        use std::process::Command;
        let pid_str = pid.to_string();
        let probe = Command::new("ps")
            .args(["-p", &pid_str, "-o", "comm="])
            .output()
            .context("failed to verify process before kill")?;
        let actual = String::from_utf8_lossy(&probe.stdout).trim().to_lowercase();
        if actual.is_empty() {
            return Ok(TerminateProcessResult {
                ok: false,
                error: Some(format!("Process {pid} already exited")),
            });
        }
        if actual != expected_norm {
            return Ok(TerminateProcessResult {
                ok: false,
                error: Some(format!(
                    "PID reuse guard: expected '{expected_name}', found '{actual}'"
                )),
            });
        }
        if classify_external_cli_kind(&actual, "").is_none() {
            return Ok(TerminateProcessResult {
                ok: false,
                error: Some(format!("Refusing to terminate non-CLI process '{actual}'")),
            });
        }
        let status = Command::new("kill")
            .args(["-TERM", &pid_str])
            .status()
            .context("failed to run kill -TERM")?;
        Ok(TerminateProcessResult {
            ok: status.success(),
            error: if status.success() {
                None
            } else {
                Some(format!("kill -TERM {pid} failed"))
            },
        })
    }
}

#[cfg(test)]
mod tests {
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
            classify_external_cli_kind("agy-desktop-host-core.exe", ""),
            None
        );
        assert_eq!(classify_external_cli_kind("explorer.exe", ""), None);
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
}
