use crate::db::now_ms;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use uuid::Uuid;

/// Non-bypassable OS / credential / password-manager process hard blacklist.
pub const HARD_BLOCKED_PROCESSES: &[&str] = &[
    "credentialuibroker.exe",
    "consent.exe",
    "lsass.exe",
    "winlogon.exe",
    "csrss.exe",
    "taskmgr.exe",
    "1password.exe",
    "bitwarden.exe",
    "keepass.exe",
    "keepassxc.exe",
    "keychain access",
    "keychainaccess",
    "secd",
    "securityagent",
    "coreautha",
    "systemsettings",
    "system settings",
    "system preferences",
    "passwords",
    "loginwindow",
    "authorizationhost",
    "com.apple.systempreferences",
    "com.apple.keychainaccess",
    "com.apple.passwords",
    "com.apple.securityagent",
    "1password",
    "bitwarden",
    "keepassxc",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUseGrant {
    pub id: String,
    pub session_id: Option<String>,
    pub granted_at: i64,
    pub expires_at: i64,
    pub max_steps: u32,
    pub steps_used: u32,
    pub revoked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUsePolicyState {
    pub enabled: bool,
    pub default_max_steps: u32,
    pub default_ttl_seconds: u64,
    pub hard_blocked_processes: Vec<String>,
    pub custom_blocked_processes: Vec<String>,
    pub active_grant: Option<ComputerUseGrant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUseCheckResult {
    pub allowed: bool,
    pub code: String,
    pub reason: String,
    pub remaining_steps: u32,
}

struct ActiveGrant {
    grant: ComputerUseGrant,
    expires_instant: Instant,
}

struct EngineInner {
    enabled: bool,
    default_max_steps: u32,
    default_ttl_seconds: u64,
    custom_blocked_processes: Vec<String>,
    active_grant: Option<ActiveGrant>,
}

pub struct ComputerUseEngine {
    inner: Mutex<EngineInner>,
}

impl Default for ComputerUseEngine {
    fn default() -> Self {
        Self::new()
    }
}

fn normalize_process_name(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .trim_end_matches(['/', '\\', '.'])
        .replace('\\', "/");
    let base = trimmed.rsplit('/').next().unwrap_or(&trimmed);
    base.trim().trim_end_matches('.').to_ascii_lowercase()
}

fn strip_process_ext(name: &str) -> &str {
    let trimmed = name.trim().trim_end_matches('.');
    trimmed
        .strip_suffix(".exe")
        .or_else(|| trimmed.strip_suffix(".app"))
        .unwrap_or(trimmed)
        .trim_end_matches('.')
}

fn fold_process_separators(name: &str) -> String {
    name.chars()
        .filter(|c| !c.is_ascii_whitespace() && *c != '-' && *c != '_')
        .collect()
}

fn process_matches(candidate: &str, blocked: &str) -> bool {
    let c = strip_process_ext(candidate);
    let b = strip_process_ext(blocked);
    if c.is_empty() || b.is_empty() {
        return false;
    }
    if c == b {
        return true;
    }
    let cf = fold_process_separators(c);
    let bf = fold_process_separators(b);
    !cf.is_empty() && cf == bf
}

/// Returns true if a raw process name or macOS Bundle ID matches the non-bypassable hard blacklist.
pub fn is_hard_blocked_process(raw: &str) -> bool {
    let norm = normalize_process_name(raw);
    !norm.is_empty()
        && HARD_BLOCKED_PROCESSES
            .iter()
            .any(|blocked| process_matches(&norm, blocked))
}

fn allows_empty_target_process(action_kind: &str) -> bool {
    matches!(
        action_kind.trim().to_ascii_lowercase().as_str(),
        "list_sources" | "open_url" | "screenshot" | "get_active_window" | "wait" | "wait_for_settle"
    )
}

fn is_self_process_family(target_process: &str) -> bool {
    let norm = normalize_process_name(target_process);
    let base = strip_process_ext(&norm);
    base.is_empty()
        || matches!(
            base,
            "electron" | "agy desktop" | "agy-desktop" | "agydesktop"
        )
}

fn is_self_target(
    target_process: &str,
    target_pid: Option<u32>,
    self_pid: Option<u32>,
    window_title: &str,
) -> bool {
    if let (Some(t), Some(s)) = (target_pid, self_pid) {
        if t == s {
            return true;
        }
    }
    if !is_self_process_family(target_process) {
        return false;
    }
    let lower_title = window_title.trim().to_ascii_lowercase();
    lower_title == "agy desktop"
        || lower_title.starts_with("agy desktop ")
        || lower_title.starts_with("agy desktop -")
        || lower_title == "agy-desktop"
        || lower_title.starts_with("agy-desktop ")
        || lower_title.starts_with("agy-desktop -")
}

impl ComputerUseEngine {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(EngineInner {
                enabled: false,
                default_max_steps: 20,
                default_ttl_seconds: 300,
                custom_blocked_processes: Vec::new(),
                active_grant: None,
            }),
        }
    }

    pub fn get_policy_state(&self) -> ComputerUsePolicyState {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let now = now_ms();
        let now_inst = Instant::now();
        if let Some(ref active) = guard.active_grant {
            if active.grant.revoked
                || active.expires_instant <= now_inst
                || active.grant.expires_at <= now
                || now < active.grant.granted_at
            {
                guard.active_grant = None;
            }
        }
        ComputerUsePolicyState {
            enabled: guard.enabled,
            default_max_steps: guard.default_max_steps,
            default_ttl_seconds: guard.default_ttl_seconds,
            hard_blocked_processes: HARD_BLOCKED_PROCESSES
                .iter()
                .map(|s| (*s).to_string())
                .collect(),
            custom_blocked_processes: guard.custom_blocked_processes.clone(),
            active_grant: guard.active_grant.as_ref().map(|a| a.grant.clone()),
        }
    }

    pub fn update_settings(
        &self,
        enabled: Option<bool>,
        default_max_steps: Option<u32>,
        default_ttl_seconds: Option<u64>,
        custom_blocked_processes: Option<Vec<String>>,
    ) -> ComputerUsePolicyState {
        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(en) = enabled {
                guard.enabled = en;
                if !en {
                    guard.active_grant = None;
                }
            }
            if let Some(steps) = default_max_steps {
                guard.default_max_steps = steps.clamp(1, 200);
            }
            if let Some(ttl) = default_ttl_seconds {
                guard.default_ttl_seconds = ttl.clamp(15, 3600);
            }
            if let Some(list) = custom_blocked_processes {
                let mut deduped = Vec::new();
                for item in list {
                    let norm = normalize_process_name(&item);
                    if !norm.is_empty() && !deduped.contains(&norm) {
                        deduped.push(norm);
                    }
                }
                guard.custom_blocked_processes = deduped;
            }
        }
        self.get_policy_state()
    }

    pub fn request_grant(
        &self,
        session_id: Option<&str>,
        max_steps: Option<u32>,
        ttl_seconds: Option<u64>,
    ) -> anyhow::Result<ComputerUseGrant> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.enabled {
            anyhow::bail!("Computer Use is disabled in Settings.");
        }
        let steps = max_steps.unwrap_or(guard.default_max_steps).clamp(1, 200);
        let ttl = ttl_seconds.unwrap_or(guard.default_ttl_seconds).clamp(15, 3600);
        let now = now_ms();
        let expires_instant = Instant::now() + Duration::from_secs(ttl);
        let grant = ComputerUseGrant {
            id: Uuid::new_v4().to_string(),
            session_id: session_id.map(ToOwned::to_owned),
            granted_at: now,
            expires_at: now + (ttl as i64) * 1000,
            max_steps: steps,
            steps_used: 0,
            revoked: false,
        };
        guard.active_grant = Some(ActiveGrant {
            grant: grant.clone(),
            expires_instant,
        });
        Ok(grant)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn check_action_at(
        &self,
        target_process: &str,
        target_window_title: &str,
        target_pid: Option<u32>,
        self_pid: Option<u32>,
        action_kind: &str,
        session_id: Option<&str>,
        now: i64,
    ) -> ComputerUseCheckResult {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.enabled {
            return ComputerUseCheckResult {
                allowed: false,
                code: "COMPUTER_USE_DISABLED".to_string(),
                reason: "Computer Use is currently disabled.".to_string(),
                remaining_steps: 0,
            };
        }

        let current_remaining = guard
            .active_grant
            .as_ref()
            .map(|a| a.grant.max_steps.saturating_sub(a.grant.steps_used))
            .unwrap_or(0);

        if is_self_target(target_process, target_pid, self_pid, target_window_title) {
            return ComputerUseCheckResult {
                allowed: false,
                code: "SELF_TARGET_BLOCKED".to_string(),
                reason: "Blocked attempt to control AGY Desktop's own window or process.".to_string(),
                remaining_steps: current_remaining,
            };
        }

        let proc_norm = normalize_process_name(target_process);
        let raw_target_non_empty = !target_process.trim().is_empty();
        if proc_norm.is_empty() && (raw_target_non_empty || !allows_empty_target_process(action_kind))
        {
            return ComputerUseCheckResult {
                allowed: false,
                code: "UNKNOWN_TARGET_PROCESS_BLOCKED".to_string(),
                reason: if raw_target_non_empty {
                    format!(
                        "Target process '{target_process}' normalized to empty and was blocked (fail-closed)."
                    )
                } else {
                    format!(
                        "Action '{action_kind}' requires an identified target process (fail-closed)."
                    )
                },
                remaining_steps: current_remaining,
            };
        }

        if !proc_norm.is_empty()
            && HARD_BLOCKED_PROCESSES
                .iter()
                .any(|blocked| process_matches(&proc_norm, blocked))
        {
            return ComputerUseCheckResult {
                allowed: false,
                code: "HARD_BLACKLIST_BLOCKED".to_string(),
                reason: format!(
                    "Target process '{proc_norm}' is protected by the non-bypassable system security blacklist."
                ),
                remaining_steps: current_remaining,
            };
        }

        if !proc_norm.is_empty()
            && guard
                .custom_blocked_processes
                .iter()
                .any(|blocked| process_matches(&proc_norm, blocked))
        {
            return ComputerUseCheckResult {
                allowed: false,
                code: "CUSTOM_BLACKLIST_BLOCKED".to_string(),
                reason: format!(
                    "Target process '{proc_norm}' is blocked by user custom blacklist."
                ),
                remaining_steps: current_remaining,
            };
        }

        let Some(ref mut active) = guard.active_grant else {
            return ComputerUseCheckResult {
                allowed: false,
                code: "NO_ACTIVE_GRANT".to_string(),
                reason: "No active Computer Use lease grant. Request a lease first.".to_string(),
                remaining_steps: 0,
            };
        };

        if active.grant.revoked {
            guard.active_grant = None;
            return ComputerUseCheckResult {
                allowed: false,
                code: "GRANT_REVOKED".to_string(),
                reason: "Active Computer Use lease was revoked.".to_string(),
                remaining_steps: 0,
            };
        }

        if let Some(ref bound_session) = active.grant.session_id {
            if session_id != Some(bound_session.as_str()) {
                return ComputerUseCheckResult {
                    allowed: false,
                    code: "GRANT_SESSION_MISMATCH".to_string(),
                    reason: "Active Computer Use lease is bound to a different session."
                        .to_string(),
                    remaining_steps: active
                        .grant
                        .max_steps
                        .saturating_sub(active.grant.steps_used),
                };
            }
        }

        if Instant::now() >= active.expires_instant
            || now >= active.grant.expires_at
            || now < active.grant.granted_at
        {
            let reason = if now < active.grant.granted_at {
                "System clock moved backwards relative to Computer Use lease grant; lease expired."
                    .to_string()
            } else {
                "Computer Use lease has expired. Request a fresh grant.".to_string()
            };
            guard.active_grant = None;
            return ComputerUseCheckResult {
                allowed: false,
                code: "GRANT_EXPIRED".to_string(),
                reason,
                remaining_steps: 0,
            };
        }

        if active.grant.steps_used >= active.grant.max_steps {
            return ComputerUseCheckResult {
                allowed: false,
                code: "STEP_BUDGET_EXHAUSTED".to_string(),
                reason: format!(
                    "Computer Use step budget exhausted ({}/{}).",
                    active.grant.steps_used, active.grant.max_steps
                ),
                remaining_steps: 0,
            };
        }

        active.grant.steps_used += 1;
        let remaining = active.grant.max_steps.saturating_sub(active.grant.steps_used);
        ComputerUseCheckResult {
            allowed: true,
            code: "ALLOWED".to_string(),
            reason: format!("Allowed '{action_kind}' ({remaining} step(s) remaining)."),
            remaining_steps: remaining,
        }
    }

    pub fn check_action(
        &self,
        target_process: &str,
        target_window_title: &str,
        target_pid: Option<u32>,
        self_pid: Option<u32>,
        action_kind: &str,
        session_id: Option<&str>,
    ) -> ComputerUseCheckResult {
        self.check_action_at(
            target_process,
            target_window_title,
            target_pid,
            self_pid,
            action_kind,
            session_id,
            now_ms(),
        )
    }

    pub fn emergency_stop(&self) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.active_grant.take().is_some()
    }

    /// Lightweight check used during multi-step drags or typing loops to abort immediately
    /// if the lease was revoked/expired or Computer Use was disabled mid-action.
    pub fn has_active_valid_grant(&self, session_id: Option<&str>) -> bool {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.enabled {
            return false;
        }
        let Some(ref active) = guard.active_grant else {
            return false;
        };
        if active.grant.revoked {
            return false;
        }
        if let Some(ref bound) = active.grant.session_id {
            if session_id != Some(bound.as_str()) {
                return false;
            }
        }
        let now = now_ms();
        Instant::now() < active.expires_instant
            && now < active.grant.expires_at
            && now >= active.grant.granted_at
    }

    /// Pre-checks enabled flag and active lease validity (without consuming a step) so actions
    /// that inspect OS state (such as `focus_hint` window enumeration) stay strictly gated.
    pub fn preflight_lease_check(&self, session_id: Option<&str>) -> ComputerUseCheckResult {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.enabled {
            return ComputerUseCheckResult {
                allowed: false,
                code: "COMPUTER_USE_DISABLED".to_string(),
                reason: "Computer Use is currently disabled.".to_string(),
                remaining_steps: 0,
            };
        }
        let Some(ref active) = guard.active_grant else {
            return ComputerUseCheckResult {
                allowed: false,
                code: "NO_ACTIVE_GRANT".to_string(),
                reason: "No active Computer Use lease grant. Request a lease first.".to_string(),
                remaining_steps: 0,
            };
        };
        if active.grant.revoked {
            guard.active_grant = None;
            return ComputerUseCheckResult {
                allowed: false,
                code: "GRANT_REVOKED".to_string(),
                reason: "Active Computer Use lease was revoked.".to_string(),
                remaining_steps: 0,
            };
        }
        if let Some(ref bound_session) = active.grant.session_id {
            if session_id != Some(bound_session.as_str()) {
                return ComputerUseCheckResult {
                    allowed: false,
                    code: "GRANT_SESSION_MISMATCH".to_string(),
                    reason: "Active Computer Use lease is bound to a different session."
                        .to_string(),
                    remaining_steps: active
                        .grant
                        .max_steps
                        .saturating_sub(active.grant.steps_used),
                };
            }
        }
        let now = now_ms();
        if Instant::now() >= active.expires_instant
            || now >= active.grant.expires_at
            || now < active.grant.granted_at
        {
            guard.active_grant = None;
            return ComputerUseCheckResult {
                allowed: false,
                code: "GRANT_EXPIRED".to_string(),
                reason: "Computer Use lease has expired. Request a fresh grant.".to_string(),
                remaining_steps: 0,
            };
        }
        if active.grant.steps_used >= active.grant.max_steps {
            return ComputerUseCheckResult {
                allowed: false,
                code: "STEP_BUDGET_EXHAUSTED".to_string(),
                reason: format!(
                    "Computer Use step budget exhausted ({}/{}).",
                    active.grant.steps_used, active.grant.max_steps
                ),
                remaining_steps: 0,
            };
        }
        ComputerUseCheckResult {
            allowed: true,
            code: "LEASE_OK".to_string(),
            reason: "Lease valid.".to_string(),
            remaining_steps: active
                .grant
                .max_steps
                .saturating_sub(active.grant.steps_used),
        }
    }

    /// Pre-checks a secondary target (e.g. drag start or end point) without consuming a lease step.
    pub fn validate_target_only(
        &self,
        target_process: &str,
        target_window_title: &str,
        target_pid: Option<u32>,
        self_pid: Option<u32>,
        action_kind: &str,
    ) -> ComputerUseCheckResult {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let current_remaining = guard
            .active_grant
            .as_ref()
            .map(|a| a.grant.max_steps.saturating_sub(a.grant.steps_used))
            .unwrap_or(0);
        if !guard.enabled {
            return ComputerUseCheckResult {
                allowed: false,
                code: "COMPUTER_USE_DISABLED".to_string(),
                reason: "Computer Use is currently disabled.".to_string(),
                remaining_steps: 0,
            };
        }
        if is_self_target(target_process, target_pid, self_pid, target_window_title) {
            return ComputerUseCheckResult {
                allowed: false,
                code: "SELF_TARGET_BLOCKED".to_string(),
                reason: "Blocked attempt to control AGY Desktop's own window or process.".to_string(),
                remaining_steps: current_remaining,
            };
        }
        let proc_norm = normalize_process_name(target_process);
        if proc_norm.is_empty() && !allows_empty_target_process(action_kind) {
            return ComputerUseCheckResult {
                allowed: false,
                code: "UNKNOWN_TARGET_PROCESS_BLOCKED".to_string(),
                reason: format!(
                    "Action '{action_kind}' requires an identified target process (fail-closed)."
                ),
                remaining_steps: current_remaining,
            };
        }
        if !proc_norm.is_empty()
            && HARD_BLOCKED_PROCESSES
                .iter()
                .any(|blocked| process_matches(&proc_norm, blocked))
        {
            return ComputerUseCheckResult {
                allowed: false,
                code: "HARD_BLACKLIST_BLOCKED".to_string(),
                reason: format!(
                    "Target process '{proc_norm}' is protected by the non-bypassable system security blacklist."
                ),
                remaining_steps: current_remaining,
            };
        }
        if !proc_norm.is_empty()
            && guard
                .custom_blocked_processes
                .iter()
                .any(|blocked| process_matches(&proc_norm, blocked))
        {
            return ComputerUseCheckResult {
                allowed: false,
                code: "CUSTOM_BLACKLIST_BLOCKED".to_string(),
                reason: format!(
                    "Target process '{proc_norm}' is blocked by user custom blacklist."
                ),
                remaining_steps: current_remaining,
            };
        }
        ComputerUseCheckResult {
            allowed: true,
            code: "TARGET_OK".to_string(),
            reason: "Target verified.".to_string(),
            remaining_steps: current_remaining,
        }
    }

    /// Fast in-memory check over visible OS window `(process_name, title)` pairs so full-screen
    /// screenshot capture can refuse sensitive/blacklisted windows in <1ms without rendering thumbnails.
    pub fn find_blocked_visible_window(&self, windows: &[(String, String)]) -> Option<String> {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        for (proc_raw, title_raw) in windows {
            let proc_norm = normalize_process_name(proc_raw);
            let title_lower = title_raw.trim().to_ascii_lowercase();
            let hit_hard = !proc_norm.is_empty()
                && HARD_BLOCKED_PROCESSES
                    .iter()
                    .any(|blocked| process_matches(&proc_norm, blocked));
            let hit_custom = !proc_norm.is_empty()
                && guard
                    .custom_blocked_processes
                    .iter()
                    .any(|blocked| process_matches(&proc_norm, blocked));
            let hit_title_hard = HARD_BLOCKED_PROCESSES.iter().any(|blocked| {
                let tok = strip_process_ext(blocked);
                tok.len() >= 4 && title_lower.contains(tok)
            });
            let hit_title_custom = guard.custom_blocked_processes.iter().any(|blocked| {
                let norm = normalize_process_name(blocked);
                let tok = strip_process_ext(&norm);
                tok.len() >= 4 && title_lower.contains(tok)
            });
            if hit_hard || hit_custom || hit_title_hard || hit_title_custom {
                let display = title_raw.trim();
                return Some(if !display.is_empty() {
                    display.to_string()
                } else {
                    proc_norm
                });
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_hard_blacklist_self_target_budget_expiry_and_emergency_stop() {
        let engine = ComputerUseEngine::new();

        // Disabled by default
        assert!(engine.request_grant(None, Some(2), Some(60)).is_err());
        let disabled = engine.check_action(
            "notepad.exe",
            "Untitled",
            Some(100),
            Some(999),
            "click",
            Some("s1"),
        );
        assert!(!disabled.allowed);
        assert_eq!(disabled.code, "COMPUTER_USE_DISABLED");

        // Enable + add custom blacklist
        engine.update_settings(Some(true), Some(2), Some(60), Some(vec!["slack.exe".into()]));
        let grant = engine
            .request_grant(Some("s1"), Some(2), Some(60))
            .expect("grant");
        assert_eq!(grant.max_steps, 2);

        // Hard blacklist blocked (cannot be bypassed)
        let hard = engine.check_action(
            "C:\\Windows\\System32\\CredentialUIBroker.exe",
            "Windows Security",
            Some(200),
            Some(999),
            "click",
            Some("s1"),
        );
        assert!(!hard.allowed);
        assert_eq!(hard.code, "HARD_BLACKLIST_BLOCKED");

        let kp = engine.check_action(
            "1Password.exe",
            "Vault",
            Some(201),
            Some(999),
            "type",
            Some("s1"),
        );
        assert!(!kp.allowed);
        assert_eq!(kp.code, "HARD_BLACKLIST_BLOCKED");

        // Custom blacklist blocked
        let custom = engine.check_action(
            "slack.exe",
            "Slack",
            Some(202),
            Some(999),
            "click",
            Some("s1"),
        );
        assert!(!custom.allowed);
        assert_eq!(custom.code, "CUSTOM_BLACKLIST_BLOCKED");

        // Self-target blocked by PID and by window title
        let self_pid = engine.check_action(
            "electron.exe",
            "Editor",
            Some(999),
            Some(999),
            "click",
            Some("s1"),
        );
        assert!(!self_pid.allowed);
        assert_eq!(self_pid.code, "SELF_TARGET_BLOCKED");

        let self_title = engine.check_action(
            "electron.exe",
            "AGY Desktop - Workspace",
            Some(300),
            Some(999),
            "click",
            Some("s1"),
        );
        assert!(!self_title.allowed);
        assert_eq!(self_title.code, "SELF_TARGET_BLOCKED");

        // Allowed steps decrement budget cleanly until exhausted
        let ok1 = engine.check_action(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            Some("s1"),
        );
        assert!(ok1.allowed);
        assert_eq!(ok1.remaining_steps, 1);

        let ok2 = engine.check_action(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "type",
            Some("s1"),
        );
        assert!(ok2.allowed);
        assert_eq!(ok2.remaining_steps, 0);

        let exhausted = engine.check_action(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            Some("s1"),
        );
        assert!(!exhausted.allowed);
        assert_eq!(exhausted.code, "STEP_BUDGET_EXHAUSTED");

        // Expired lease rejected
        let grant2 = engine.request_grant(Some("s1"), Some(5), Some(30)).expect("grant2");
        let expired = engine.check_action_at(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            Some("s1"),
            grant2.expires_at + 1,
        );
        assert!(!expired.allowed);
        assert_eq!(expired.code, "GRANT_EXPIRED");

        // Emergency stop immediately revokes active lease
        engine.request_grant(Some("s1"), Some(5), Some(60)).expect("grant3");
        assert!(engine.emergency_stop());
        let after_stop = engine.check_action(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            Some("s1"),
        );
        assert!(!after_stop.allowed);
        assert_eq!(after_stop.code, "NO_ACTIVE_GRANT");
    }

    #[test]
    fn blocks_process_name_bypass_variants_and_fail_closed_unknown_targets() {
        let engine = ComputerUseEngine::new();
        engine.update_settings(Some(true), Some(10), Some(60), None);
        engine.request_grant(Some("s1"), Some(10), Some(60)).expect("grant");

        // Trailing slash / dot / .app variants cannot bypass hard blacklist
        for variant in [
            "1password.exe/",
            "1password.exe.",
            "1password.exe/.",
            "/Applications/1Password.app/",
            "C:\\Windows\\System32\\lsass.exe\\",
            "keepassxc.exe...",
        ] {
            let res = engine.check_action(variant, "Vault", Some(123), Some(999), "click", Some("s1"));
            assert!(!res.allowed, "expected '{variant}' to be blocked");
            assert_eq!(res.code, "HARD_BLACKLIST_BLOCKED", "variant: {variant}");
        }

        // Empty target process is blocked for focus_hint and interactive actions
        for action in ["focus_hint", "click", "type"] {
            let res = engine.check_action("", "Some Window", Some(123), Some(999), action, Some("s1"));
            assert!(!res.allowed, "expected empty target to be blocked for '{action}'");
            assert_eq!(res.code, "UNKNOWN_TARGET_PROCESS_BLOCKED");
        }

        // Non-empty raw target that normalizes to empty must be rejected even for screenshot
        for bad_raw in ["/", "...", "\\/", " . "] {
            let res = engine.check_action(bad_raw, "", None, Some(999), "screenshot", Some("s1"));
            assert!(!res.allowed, "expected '{bad_raw}' to be blocked");
            assert_eq!(res.code, "UNKNOWN_TARGET_PROCESS_BLOCKED");
        }

        // Legitimate empty target_process for list_sources / open_url / screenshot / wait_for_settle remains allowed
        for allowed_action in ["list_sources", "open_url", "screenshot", "wait", "wait_for_settle"] {
            let res = engine.check_action("", "", None, Some(999), allowed_action, Some("s1"));
            assert!(res.allowed, "expected empty target to be allowed for '{allowed_action}'");
        }
    }

    #[test]
    fn enforces_session_binding_clock_rollback_and_monotonic_ttl() {
        let engine = ComputerUseEngine::new();
        engine.update_settings(Some(true), Some(5), Some(60), None);
        let grant = engine.request_grant(Some("session-a"), Some(5), Some(60)).expect("grant");

        // Wrong or missing session_id must fail without consuming steps or revoking grant
        let wrong = engine.check_action(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            Some("session-b"),
        );
        assert!(!wrong.allowed);
        assert_eq!(wrong.code, "GRANT_SESSION_MISMATCH");
        assert_eq!(wrong.remaining_steps, 5);

        let missing = engine.check_action(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            None,
        );
        assert!(!missing.allowed);
        assert_eq!(missing.code, "GRANT_SESSION_MISMATCH");
        assert_eq!(missing.remaining_steps, 5);

        // Matching session still succeeds
        let ok = engine.check_action(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            Some("session-a"),
        );
        assert!(ok.allowed);
        assert_eq!(ok.remaining_steps, 4);

        // Clock rollback (now < granted_at) must be rejected
        let rollback = engine.check_action_at(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            Some("session-a"),
            grant.granted_at - 1,
        );
        assert!(!rollback.allowed);
        assert_eq!(rollback.code, "GRANT_EXPIRED");

        // Monotonic instant expiry rejects even when wall clock `now` is still < expires_at
        let grant2 = engine.request_grant(Some("session-a"), Some(5), Some(60)).expect("grant2");
        {
            let mut guard = engine.inner.lock().unwrap();
            if let Some(ref mut active) = guard.active_grant {
                active.expires_instant = Instant::now() - Duration::from_secs(1);
            }
        }
        let mono_expired = engine.check_action_at(
            "notepad.exe",
            "Notes",
            Some(301),
            Some(999),
            "click",
            Some("session-a"),
            grant2.granted_at + 100,
        );
        assert!(!mono_expired.allowed);
        assert_eq!(mono_expired.code, "GRANT_EXPIRED");
    }

    #[test]
    fn recovers_from_poisoned_mutex_without_panicking() {
        let engine = std::sync::Arc::new(ComputerUseEngine::new());
        let engine_clone = std::sync::Arc::clone(&engine);
        let _ = std::thread::spawn(move || {
            let _guard = engine_clone.inner.lock().unwrap();
            panic!("intentional poison");
        })
        .join();
        assert!(engine.inner.is_poisoned());

        let state = engine.get_policy_state();
        assert!(!state.enabled);
        let updated = engine.update_settings(Some(true), Some(10), Some(60), None);
        assert!(updated.enabled);
        assert!(!engine.emergency_stop());
    }

    #[test]
    fn validate_target_only_blocks_without_consuming_steps_and_active_grant_tracks_stop() {
        let engine = ComputerUseEngine::new();
        engine.update_settings(Some(true), Some(3), Some(60), Some(vec!["slack.exe".into()]));
        let _grant = engine
            .request_grant(Some("sess-1"), Some(3), Some(60))
            .expect("grant");

        assert!(engine.has_active_valid_grant(Some("sess-1")));
        assert!(!engine.has_active_valid_grant(Some("sess-other")));

        // Hard blacklist, custom blacklist, and self-target blocked without burning budget
        let hard = engine.validate_target_only("1password.exe", "Vault", Some(10), Some(99), "drag");
        assert!(!hard.allowed);
        assert_eq!(hard.code, "HARD_BLACKLIST_BLOCKED");
        assert_eq!(hard.remaining_steps, 3);

        let self_hit = engine.validate_target_only("electron.exe", "AGY Desktop", Some(99), Some(99), "drag");
        assert!(!self_hit.allowed);
        assert_eq!(self_hit.code, "SELF_TARGET_BLOCKED");
        assert_eq!(self_hit.remaining_steps, 3);

        let ok = engine.validate_target_only("notepad.exe", "Draft", Some(12), Some(99), "drag");
        assert!(ok.allowed);
        assert_eq!(ok.remaining_steps, 3);

        // Emergency stop immediately invalidates active grant for mid-drag/mid-type abort checks
        assert!(engine.emergency_stop());
        assert!(!engine.has_active_valid_grant(Some("sess-1")));
    }

    #[test]
    fn third_party_window_with_agy_desktop_title_is_not_self_blocked() {
        let engine = ComputerUseEngine::new();
        engine.update_settings(Some(true), Some(10), Some(60), None);
        let _grant = engine
            .request_grant(Some("sess-self"), Some(10), Some(60))
            .expect("grant");

        // Third-party processes whose window titles happen to contain "AGY-Desktop" or "AGY Desktop"
        // must NOT trigger SELF_TARGET_BLOCKED when PID != self_pid.
        let explorer = engine.validate_target_only(
            "explorer.exe",
            "AGY-Desktop-Windows-EXE - 文件资源管理器",
            Some(8624),
            Some(51420),
            "ui_tree",
        );
        assert!(explorer.allowed);
        assert_eq!(explorer.code, "TARGET_OK");

        let chrome = engine.check_action(
            "chrome.exe",
            "AGY Desktop - Release Notes - Google Chrome",
            Some(1852),
            Some(51420),
            "ui_tree",
            Some("sess-self"),
        );
        assert!(chrome.allowed);
        assert_eq!(chrome.code, "ALLOWED");

        // Another Electron / AGY Desktop instance with matching title still remains blocked.
        let second_instance = engine.validate_target_only(
            "AGY Desktop.exe",
            "AGY Desktop - Workspace",
            Some(9999),
            Some(51420),
            "ui_tree",
        );
        assert!(!second_instance.allowed);
        assert_eq!(second_instance.code, "SELF_TARGET_BLOCKED");

        // Same PID is always blocked regardless of process name or title.
        let same_pid = engine.validate_target_only(
            "explorer.exe",
            "Unrelated Title",
            Some(51420),
            Some(51420),
            "ui_tree",
        );
        assert!(!same_pid.allowed);
        assert_eq!(same_pid.code, "SELF_TARGET_BLOCKED");

        // Fast visible-window sensitive screening catches hard & custom blacklists
        engine.update_settings(Some(true), Some(10), Some(60), Some(vec!["vaultapp.exe".into()]));
        assert_eq!(
            engine.find_blocked_visible_window(&[
                ("chrome.exe".into(), "NodeSeek".into()),
                ("explorer.exe".into(), "Documents".into()),
            ]),
            None
        );
        assert_eq!(
            engine.find_blocked_visible_window(&[
                ("chrome.exe".into(), "NodeSeek".into()),
                ("1password.exe".into(), "1Password Vault".into()),
            ]),
            Some("1Password Vault".to_string())
        );
        assert_eq!(
            engine.find_blocked_visible_window(&[("vaultapp.exe".into(), "Secrets".into())]),
            Some("Secrets".to_string())
        );
    }

    #[test]
    fn macos_hard_blacklist_blocks_sensitive_os_and_password_processes() {
        let engine = ComputerUseEngine::new();
        engine.update_settings(Some(true), Some(20), Some(120), None);
        engine.request_grant(Some("sess-mac"), Some(20), Some(120)).expect("grant");

        for proc_name in [
            "SecurityAgent",
            "CoreAuthA",
            "SystemSettings.app",
            "System Settings",
            "System-Settings",
            "System Preferences",
            "Passwords",
            "Passwords.app",
            "loginwindow",
            "AuthorizationHost",
            "com.apple.systempreferences",
            "com.apple.keychainaccess",
            "com.apple.passwords",
            "com.apple.securityagent",
            "1Password.app",
            "Bitwarden",
            "KeePassXC.app",
            "/System/Library/Frameworks/Security.framework/SecurityAgent",
        ] {
            let res = engine.check_action(
                proc_name,
                "Sensitive Window",
                Some(4321),
                Some(9999),
                "click",
                Some("sess-mac"),
            );
            assert!(
                !res.allowed && res.code == "HARD_BLACKLIST_BLOCKED",
                "expected '{proc_name}' to be hard-blocked, got {:?}",
                res
            );
        }
    }
}
