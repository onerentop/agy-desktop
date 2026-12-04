use super::computer_execute::handle_computer_native_execute;
use super::MethodNotFound;
use crate::{computer_native, computer_wgc, HostContext};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "computer.getPolicyState" => {
            Ok(serde_json::to_value(ctx.computer.get_policy_state())?)
        }

        "computer.updateSettings" => {
            let enabled = params.get("enabled").and_then(Value::as_bool);
            if enabled == Some(false) {
                ctx.uia_refs.clear_all();
            }
            let default_max_steps = params
                .get("defaultMaxSteps")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let default_ttl_seconds = params.get("defaultTtlSeconds").and_then(Value::as_u64);
            let custom_blocked_processes = params
                .get("customBlockedProcesses")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(ToOwned::to_owned))
                        .collect()
                });
            Ok(serde_json::to_value(ctx.computer.update_settings(
                enabled,
                default_max_steps,
                default_ttl_seconds,
                custom_blocked_processes,
            ))?)
        }

        "computer.requestGrant" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let max_steps = params
                .get("maxSteps")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let ttl_seconds = params.get("ttlSeconds").and_then(Value::as_u64);
            Ok(serde_json::to_value(ctx.computer.request_grant(
                session_id,
                max_steps,
                ttl_seconds,
            )?)?)
        }

        "computer.checkAction" => {
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let target_process = params
                .get("targetProcess")
                .and_then(Value::as_str)
                .unwrap_or("");
            let target_window_title = params
                .get("targetWindowTitle")
                .and_then(Value::as_str)
                .unwrap_or("");
            let target_pid = params
                .get("targetPid")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let self_pid = params
                .get("selfPid")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let action_kind = params
                .get("actionKind")
                .and_then(Value::as_str)
                .unwrap_or("action");
            Ok(serde_json::to_value(ctx.computer.check_action(
                target_process,
                target_window_title,
                target_pid,
                self_pid,
                action_kind,
                session_id,
            ))?)
        }

        "computer.emergencyStop" => {
            let revoked = ctx.computer.emergency_stop();
            ctx.uia_refs.clear_all();
            computer_wgc::release_all_wgc_sessions();
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let _ = db.audit_record(
                "computer_use",
                "computer.emergency_stop",
                "user",
                None,
                "Emergency Stop triggered: revoked all active Computer Use leases",
                &json!({ "hadActiveGrant": revoked }),
                "warn",
            );
            Ok(serde_json::to_value(ctx.computer.get_policy_state())?)
        }

        "computer.nativeInfo" => {
            Ok(serde_json::to_value(computer_native::get_display_metrics())?)
        }

        "computer.nativeExecute" => {
            Ok(handle_computer_native_execute(ctx, params)?)
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
