use crate::db::now_ms;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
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

struct EngineInner {
    enabled: bool,
    default_max_steps: u32,
    default_ttl_seconds: u64,
    custom_blocked_processes: Vec<String>,
    active_grant: Option<ComputerUseGrant>,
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
    let trimmed = raw.trim().replace('\\', "/");
    let base = trimmed.rsplit('/').next().unwrap_or(&trimmed);
    base.trim().to_ascii_lowercase()
}

fn process_matches(candidate: &str, blocked: &str) -> bool {
    let c = candidate.strip_suffix(".exe").unwrap_or(candidate);
    let b = blocked.strip_suffix(".exe").unwrap_or(blocked);
    !c.is_empty() && c == b
}

fn is_self_target(target_pid: Option<u32>, self_pid: Option<u32>, window_title: &str) -> bool {
    if let (Some(t), Some(s)) = (target_pid, self_pid) {
        if t == s {
            return true;
        }
    }
    let lower_title = window_title.trim().to_ascii_lowercase();
    lower_title == "agy desktop"
        || lower_title.starts_with("agy desktop ")
        || lower_title.starts_with("agy desktop -")
        || lower_title.contains("agy-desktop")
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
        let mut guard = self.inner.lock().unwrap();
        let now = now_ms();
        if let Some(ref grant) = guard.active_grant {
            if grant.revoked || grant.expires_at <= now {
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
            active_grant: guard.active_grant.clone(),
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
            let mut guard = self.inner.lock().unwrap();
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
        let mut guard = self.inner.lock().unwrap();
        if !guard.enabled {
            anyhow::bail!("Computer Use is disabled in Settings.");
        }
        let steps = max_steps.unwrap_or(guard.default_max_steps).clamp(1, 200);
        let ttl = ttl_seconds.unwrap_or(guard.default_ttl_seconds).clamp(15, 3600);
        let now = now_ms();
        let grant = ComputerUseGrant {
            id: Uuid::new_v4().to_string(),
            session_id: session_id.map(ToOwned::to_owned),
            granted_at: now,
            expires_at: now + (ttl as i64) * 1000,
            max_steps: steps,
            steps_used: 0,
            revoked: false,
        };
        guard.active_grant = Some(grant.clone());
        Ok(grant)
    }

    pub fn check_action_at(
        &self,
        target_process: &str,
        target_window_title: &str,
        target_pid: Option<u32>,
        self_pid: Option<u32>,
        action_kind: &str,
        now: i64,
    ) -> ComputerUseCheckResult {
        let mut guard = self.inner.lock().unwrap();
        if !guard.enabled {
            return ComputerUseCheckResult {
                allowed: false,
                code: "COMPUTER_USE_DISABLED".to_string(),
                reason: "Computer Use is currently disabled.".to_string(),
                remaining_steps: 0,
            };
        }

        if is_self_target(target_pid, self_pid, target_window_title) {
            return ComputerUseCheckResult {
                allowed: false,
                code: "SELF_TARGET_BLOCKED".to_string(),
                reason: "Blocked attempt to control AGY Desktop's own window or process.".to_string(),
                remaining_steps: guard
                    .active_grant
                    .as_ref()
                    .map(|g| g.max_steps.saturating_sub(g.steps_used))
                    .unwrap_or(0),
            };
        }

        let proc_norm = normalize_process_name(target_process);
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
                remaining_steps: guard
                    .active_grant
                    .as_ref()
                    .map(|g| g.max_steps.saturating_sub(g.steps_used))
                    .unwrap_or(0),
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
                remaining_steps: guard
                    .active_grant
                    .as_ref()
                    .map(|g| g.max_steps.saturating_sub(g.steps_used))
                    .unwrap_or(0),
            };
        }

        let Some(ref mut grant) = guard.active_grant else {
            return ComputerUseCheckResult {
                allowed: false,
                code: "NO_ACTIVE_GRANT".to_string(),
                reason: "No active Computer Use lease grant. Request a lease first.".to_string(),
                remaining_steps: 0,
            };
        };

        if grant.revoked {
            guard.active_grant = None;
            return ComputerUseCheckResult {
                allowed: false,
                code: "GRANT_REVOKED".to_string(),
                reason: "Active Computer Use lease was revoked.".to_string(),
                remaining_steps: 0,
            };
        }

        if now >= grant.expires_at {
            guard.active_grant = None;
            return ComputerUseCheckResult {
                allowed: false,
                code: "GRANT_EXPIRED".to_string(),
                reason: "Computer Use lease has expired. Request a fresh grant.".to_string(),
                remaining_steps: 0,
            };
        }

        if grant.steps_used >= grant.max_steps {
            return ComputerUseCheckResult {
                allowed: false,
                code: "STEP_BUDGET_EXHAUSTED".to_string(),
                reason: format!(
                    "Computer Use step budget exhausted ({}/{}).",
                    grant.steps_used, grant.max_steps
                ),
                remaining_steps: 0,
            };
        }

        grant.steps_used += 1;
        let remaining = grant.max_steps.saturating_sub(grant.steps_used);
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
    ) -> ComputerUseCheckResult {
        self.check_action_at(
            target_process,
            target_window_title,
            target_pid,
            self_pid,
            action_kind,
            now_ms(),
        )
    }

    pub fn emergency_stop(&self) -> bool {
        let mut guard = self.inner.lock().unwrap();
        guard.active_grant.take().is_some()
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
        let disabled = engine.check_action("notepad.exe", "Untitled", Some(100), Some(999), "click");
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
        );
        assert!(!hard.allowed);
        assert_eq!(hard.code, "HARD_BLACKLIST_BLOCKED");

        let kp = engine.check_action("1Password.exe", "Vault", Some(201), Some(999), "type");
        assert!(!kp.allowed);
        assert_eq!(kp.code, "HARD_BLACKLIST_BLOCKED");

        // Custom blacklist blocked
        let custom = engine.check_action("slack.exe", "Slack", Some(202), Some(999), "click");
        assert!(!custom.allowed);
        assert_eq!(custom.code, "CUSTOM_BLACKLIST_BLOCKED");

        // Self-target blocked by PID and by window title
        let self_pid = engine.check_action("electron.exe", "Editor", Some(999), Some(999), "click");
        assert!(!self_pid.allowed);
        assert_eq!(self_pid.code, "SELF_TARGET_BLOCKED");

        let self_title =
            engine.check_action("electron.exe", "AGY Desktop - Workspace", Some(300), Some(999), "click");
        assert!(!self_title.allowed);
        assert_eq!(self_title.code, "SELF_TARGET_BLOCKED");

        // Allowed steps decrement budget cleanly until exhausted
        let ok1 = engine.check_action("notepad.exe", "Notes", Some(301), Some(999), "click");
        assert!(ok1.allowed);
        assert_eq!(ok1.remaining_steps, 1);

        let ok2 = engine.check_action("notepad.exe", "Notes", Some(301), Some(999), "type");
        assert!(ok2.allowed);
        assert_eq!(ok2.remaining_steps, 0);

        let exhausted = engine.check_action("notepad.exe", "Notes", Some(301), Some(999), "click");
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
            grant2.expires_at + 1,
        );
        assert!(!expired.allowed);
        assert_eq!(expired.code, "GRANT_EXPIRED");

        // Emergency stop immediately revokes active lease
        engine.request_grant(Some("s1"), Some(5), Some(60)).expect("grant3");
        assert!(engine.emergency_stop());
        let after_stop = engine.check_action("notepad.exe", "Notes", Some(301), Some(999), "click");
        assert!(!after_stop.allowed);
        assert_eq!(after_stop.code, "NO_ACTIVE_GRANT");
    }
}
