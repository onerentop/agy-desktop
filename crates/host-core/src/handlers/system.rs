use super::{param_str, MethodNotFound, ParamError};
use crate::{config_sync, fleet_os, network_proxy, HostContext, PROTOCOL_VERSION};
use anyhow::Result;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;

pub(super) fn handle(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "host.ping" => Ok(json!({
            "ok": true,
            "version": env!("CARGO_PKG_VERSION"),
            "protocolVersion": PROTOCOL_VERSION,
            "pid": std::process::id(),
            "dbPath": ctx.db_path.to_string_lossy(),
        })),

        "host.shutdown" => {
            ctx.bg_tasks.stop_all();
            ctx.shutdown.store(true, Ordering::SeqCst);
            Ok(json!({ "ok": true }))
        }

        "host.systemResources" => {
            let warn = params.get("warningFreePercent").and_then(Value::as_f64);
            let crit = params.get("criticalFreePercent").and_then(Value::as_f64);
            Ok(serde_json::to_value(fleet_os::sample_system_resources(
                warn, crit,
            )?)?)
        }

        "host.listExternalCliProcesses" => {
            let exclude_pids: Vec<u32> = params
                .get("excludePids")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_u64)
                        .filter_map(|v| u32::try_from(v).ok())
                        .collect()
                })
                .unwrap_or_default();
            Ok(serde_json::to_value(
                fleet_os::list_external_cli_processes(&exclude_pids)?,
            )?)
        }

        "host.suspendProcessTree" => {
            let pid = params
                .get("pid")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok())
                .ok_or_else(|| anyhow::Error::new(ParamError("missing u32 param 'pid'".into())))?;
            Ok(serde_json::to_value(fleet_os::suspend_process_tree(pid)?)?)
        }

        "host.resumeProcessTree" => {
            let pid = params
                .get("pid")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok())
                .ok_or_else(|| anyhow::Error::new(ParamError("missing u32 param 'pid'".into())))?;
            Ok(serde_json::to_value(fleet_os::resume_process_tree(pid)?)?)
        }

        "host.terminateExternalProcess" => {
            let pid = params
                .get("pid")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok())
                .ok_or_else(|| anyhow::Error::new(ParamError("missing u32 param 'pid'".into())))?;
            let expected_name = param_str(params, "expectedName")?;
            Ok(serde_json::to_value(fleet_os::terminate_external_process(
                pid,
                expected_name,
            )?)?)
        }

        "config.getAll" => {
            let db = ctx.read_db();
            Ok(Value::Object(db.config_get_all()?))
        }

        "config.set" => {
            let key = param_str(params, "key")?;
            let value = params.get("value").cloned().unwrap_or(Value::Null);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.config_set(key, &value)?;
            Ok(json!({ "ok": true }))
        }

        "mcp.list" => {
            let project_id = params.get("projectId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mcp_list(project_id)?)?)
        }

        "mcp.create" => {
            let name = param_str(params, "name")?;
            let scope = params.get("scope").and_then(Value::as_str).unwrap_or("global");
            let project_id = params.get("projectId").and_then(Value::as_str);
            let transport = params
                .get("transport")
                .and_then(Value::as_str)
                .unwrap_or("stdio");
            let command = params.get("command").and_then(Value::as_str);
            let args: Vec<String> = params
                .get("args")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            let env = params
                .get("env")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let url = params.get("url").and_then(Value::as_str);
            let headers = params
                .get("headers")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mcp_create(
                name, scope, project_id, transport, command, &args, &env, url, &headers, enabled,
            )?)?)
        }

        "mcp.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let scope = params.get("scope").and_then(Value::as_str);
            let project_id = params.get("projectId").map(|v| v.as_str());
            let transport = params.get("transport").and_then(Value::as_str);
            let command = params.get("command").map(|v| v.as_str());
            let args: Option<Vec<String>> = params.get("args").and_then(Value::as_array).map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(ToOwned::to_owned)
                    .collect()
            });
            let env = params.get("env").and_then(Value::as_object);
            let url = params.get("url").map(|v| v.as_str());
            let headers = params.get("headers").and_then(Value::as_object);
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mcp_update(
                id,
                name,
                scope,
                project_id,
                transport,
                command,
                args.as_deref(),
                env,
                url,
                headers,
                enabled,
            )?)?)
        }

        "mcp.toggle" => {
            let id = param_str(params, "id")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| anyhow::Error::new(ParamError("missing bool param 'enabled'".into())))?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.mcp_update(
                id,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(enabled),
            )?)?)
        }

        "mcp.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.mcp_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        "skills.listStates" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.skill_state_list()?)?)
        }

        "skills.setState" => {
            let skill_key = param_str(params, "skillKey")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| anyhow::Error::new(ParamError("missing bool param 'enabled'".into())))?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.skill_state_set(skill_key, enabled)?)?)
        }

        "subagent.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.subagent_list()?)?)
        }

        "subagent.create" => {
            let slug = param_str(params, "slug")?;
            let name = param_str(params, "name")?;
            let description = params.get("description").and_then(Value::as_str).unwrap_or("");
            let system_prompt = params
                .get("systemPrompt")
                .and_then(Value::as_str)
                .unwrap_or("");
            let model = params.get("model").and_then(Value::as_str);
            let permission_mode = params.get("permissionMode").and_then(Value::as_str);
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.subagent_create(
                slug,
                name,
                description,
                system_prompt,
                model,
                permission_mode,
                enabled,
            )?)?)
        }

        "subagent.update" => {
            let id = param_str(params, "id")?;
            let slug = params.get("slug").and_then(Value::as_str);
            let name = params.get("name").and_then(Value::as_str);
            let description = params.get("description").and_then(Value::as_str);
            let system_prompt = params.get("systemPrompt").and_then(Value::as_str);
            let model = params.get("model").map(|v| v.as_str());
            let permission_mode = params.get("permissionMode").map(|v| v.as_str());
            let enabled = params.get("enabled").and_then(Value::as_bool);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.subagent_update(
                id,
                slug,
                name,
                description,
                system_prompt,
                model,
                permission_mode,
                enabled,
            )?)?)
        }

        "subagent.toggle" => {
            let id = param_str(params, "id")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| anyhow::Error::new(ParamError("missing bool param 'enabled'".into())))?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.subagent_update(
                id,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(enabled),
            )?)?)
        }

        "subagent.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.subagent_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        "plugin.listStates" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.plugin_state_list()?)?)
        }

        "plugin.upsertState" => {
            let plugin_id = param_str(params, "pluginId")?;
            let path = param_str(params, "path")?;
            let enabled = params
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.plugin_state_upsert(plugin_id, path, enabled)?,
            )?)
        }

        "plugin.deleteState" => {
            let plugin_id = param_str(params, "pluginId")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.plugin_state_delete(plugin_id)?;
            Ok(json!({ "ok": true }))
        }

        "plugin.listReviews" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.plugin_review_list()?)?)
        }

        "plugin.upsertReview" => {
            let plugin_id = param_str(params, "pluginId")?;
            let rating = params.get("rating").and_then(Value::as_i64).unwrap_or(0);
            let notes = params.get("notes").and_then(Value::as_str).unwrap_or("");
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.plugin_review_upsert(plugin_id, rating, notes)?,
            )?)
        }

        "profile.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.profile_list()?)?)
        }

        "profile.getActive" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.profile_get_active()?)?)
        }

        "profile.create" => {
            let name = param_str(params, "name")?;
            let auth_method = params
                .get("authMethod")
                .and_then(Value::as_str)
                .unwrap_or("oauth-personal");
            let vertex_project = params.get("vertexProject").and_then(Value::as_str);
            let vertex_location = params.get("vertexLocation").and_then(Value::as_str);
            let vertex_credentials_path = params
                .get("vertexCredentialsPath")
                .and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.profile_create(
                name,
                auth_method,
                vertex_project,
                vertex_location,
                vertex_credentials_path,
            )?)?)
        }

        "profile.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let auth_method = params.get("authMethod").and_then(Value::as_str);
            let vertex_project = params.get("vertexProject").map(|v| v.as_str());
            let vertex_location = params.get("vertexLocation").map(|v| v.as_str());
            let vertex_credentials_path = params.get("vertexCredentialsPath").map(|v| v.as_str());
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.profile_update(
                id,
                name,
                auth_method,
                vertex_project,
                vertex_location,
                vertex_credentials_path,
            )?)?)
        }

        "profile.activate" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.profile_activate(id)?)?)
        }

        "profile.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.profile_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        "stats.tokenUsage" => {
            let days = params.get("days").and_then(Value::as_i64).unwrap_or(30);
            let tz_offset_minutes = params
                .get("tzOffsetMinutes")
                .and_then(Value::as_i64)
                .map(|v| v.clamp(-840, 840) as i32);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.stats_token_usage(days, tz_offset_minutes)?,
            )?)
        }

        "stats.quotaSummary" => {
            let backend_id = params
                .get("backendId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.stats_quota_summary(backend_id)?)?)
        }

        "notification.list" => {
            let unread_only = params
                .get("unreadOnly")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(50) as usize;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.notification_list(unread_only, limit)?,
            )?)
        }

        "notification.create" => {
            let kind = param_str(params, "kind")?;
            let title = param_str(params, "title")?;
            let body = params.get("body").and_then(Value::as_str).unwrap_or("");
            let session_id = params.get("sessionId").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(
                db.notification_create(kind, title, body, session_id)?,
            )?)
        }

        "notification.markRead" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.notification_mark_read(id)?)?)
        }

        "notification.markAllRead" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let count = db.notification_mark_all_read()?;
            Ok(json!({ "ok": true, "updatedCount": count }))
        }

        "notification.clear" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            let count = db.notification_clear()?;
            Ok(json!({ "ok": true, "removedCount": count }))
        }

        "network.validateProxy" => {
            let mode = params
                .get("mode")
                .and_then(Value::as_str)
                .unwrap_or("system");
            let url = params.get("url").and_then(Value::as_str).unwrap_or("");
            let bypass = params.get("bypass").and_then(Value::as_str).unwrap_or("");
            Ok(serde_json::to_value(network_proxy::validate_proxy_config(
                mode, url, bypass,
            ))?)
        }

        "vault.encrypt" => {
            let payload = params
                .get("payload")
                .ok_or_else(|| anyhow::Error::new(ParamError("missing 'payload'".into())))?;
            let passphrase = param_str(params, "passphrase")?;
            let app_version = params
                .get("appVersion")
                .and_then(Value::as_str)
                .unwrap_or(env!("CARGO_PKG_VERSION"));
            let envelope = config_sync::encrypt_vault(payload, passphrase, app_version)?;
            Ok(serde_json::to_value(envelope)?)
        }

        "vault.decrypt" => {
            let env_val = params
                .get("envelope")
                .ok_or_else(|| anyhow::Error::new(ParamError("missing 'envelope'".into())))?;
            let envelope: config_sync::VaultEnvelope = serde_json::from_value(env_val.clone())
                .map_err(|e| anyhow::Error::new(ParamError(format!("invalid vault envelope: {e}"))))?;
            let passphrase = param_str(params, "passphrase")?;
            let payload = config_sync::decrypt_vault(&envelope, passphrase)?;
            Ok(json!({ "payload": payload }))
        }

        "db.checkpoint" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.checkpoint_wal()?;
            Ok(json!({ "ok": true }))
        }

        "remoteHost.list" => {
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_list()?)?)
        }

        "remoteHost.get" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_get(id)?)?)
        }

        "remoteHost.create" => {
            let name = param_str(params, "name")?;
            let host = param_str(params, "host")?;
            let port = params.get("port").and_then(Value::as_i64).unwrap_or(22);
            let username = param_str(params, "username")?;
            let auth_kind = params
                .get("authKind")
                .and_then(Value::as_str)
                .unwrap_or("key");
            let identity_file = params.get("identityFile").and_then(Value::as_str);
            let remote_base_path = params.get("remoteBasePath").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_create(
                name,
                host,
                port,
                username,
                auth_kind,
                identity_file,
                remote_base_path,
            )?)?)
        }

        "remoteHost.update" => {
            let id = param_str(params, "id")?;
            let name = params.get("name").and_then(Value::as_str);
            let host = params.get("host").and_then(Value::as_str);
            let port = params.get("port").and_then(Value::as_i64);
            let username = params.get("username").and_then(Value::as_str);
            let auth_kind = params.get("authKind").and_then(Value::as_str);
            let identity_file = params
                .get("identityFile")
                .map(|v| v.as_str());
            let remote_base_path = params.get("remoteBasePath").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_update(
                id,
                name,
                host,
                port,
                username,
                auth_kind,
                identity_file,
                remote_base_path,
            )?)?)
        }

        "remoteHost.updateProbe" => {
            let id = param_str(params, "id")?;
            let ok = params.get("ok").and_then(Value::as_bool).unwrap_or(false);
            let os_info = params.get("osInfo").and_then(Value::as_str);
            let agy_version = params.get("agyVersion").and_then(Value::as_str);
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            Ok(serde_json::to_value(db.remote_host_update_probe(
                id,
                ok,
                os_info,
                agy_version,
            )?)?)
        }

        "remoteHost.delete" => {
            let id = param_str(params, "id")?;
            let db = ctx.db.lock().unwrap_or_else(|e| e.into_inner());
            db.remote_host_delete(id)?;
            Ok(json!({ "ok": true }))
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
