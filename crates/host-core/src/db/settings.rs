use super::{
    normalize_slug, now_ms, AuthProfileRow, CustomSubagentRow, Database, McpServerRow,
    NotificationRow, PluginReviewRow, PluginStateRow, RemoteHostRow, SkillStateRow,
};
use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use uuid::Uuid;

impl Database {
    // --- Config ---

    pub fn config_get_all(&self) -> Result<serde_json::Map<String, Value>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, value_json FROM app_config ORDER BY key ASC")?;
        let mut map = serde_json::Map::new();
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (k, v) = row?;
            let parsed = serde_json::from_str(&v).unwrap_or(Value::String(v));
            map.insert(k, parsed);
        }
        Ok(map)
    }

    pub fn config_set(&self, key: &str, value: &Value) -> Result<()> {
        let encoded = serde_json::to_string(value)?;
        self.conn.execute(
            "INSERT INTO app_config(key, value_json, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            params![key, encoded, now_ms()],
        )?;
        Ok(())
    }

    pub fn plugin_review_list(&self) -> Result<Vec<PluginReviewRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT plugin_id, rating, notes, updated_at FROM plugin_reviews ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(PluginReviewRow {
                plugin_id: row.get(0)?,
                rating: row.get(1)?,
                notes: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn plugin_review_upsert(
        &self,
        plugin_id: &str,
        rating: i64,
        notes: &str,
    ) -> Result<PluginReviewRow> {
        let clean_id = plugin_id.trim();
        if clean_id.is_empty() {
            anyhow::bail!("pluginId is required");
        }
        let clamped_rating = rating.clamp(0, 5);
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO plugin_reviews(plugin_id, rating, notes, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(plugin_id) DO UPDATE SET rating = excluded.rating, notes = excluded.notes, updated_at = excluded.updated_at",
            params![clean_id, clamped_rating, notes, ts],
        )?;
        Ok(PluginReviewRow {
            plugin_id: clean_id.to_string(),
            rating: clamped_rating,
            notes: notes.to_string(),
            updated_at: ts,
        })
    }

    // --- MCP Servers ---

    pub fn mcp_list(&self, project_id: Option<&str>) -> Result<Vec<McpServerRow>> {
        let mut out = Vec::new();
        match project_id {
            Some(pid) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, name, scope, project_id, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at
                     FROM mcp_servers
                     WHERE scope = 'global' OR project_id = ?1
                     ORDER BY scope ASC, name ASC",
                )?;
                let rows = stmt.query_map(params![pid], map_mcp_row)?;
                for r in rows {
                    out.push(r?);
                }
            }
            None => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, name, scope, project_id, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at
                     FROM mcp_servers
                     ORDER BY scope ASC, name ASC",
                )?;
                let rows = stmt.query_map([], map_mcp_row)?;
                for r in rows {
                    out.push(r?);
                }
            }
        }
        Ok(out)
    }

    pub fn mcp_get(&self, id: &str) -> Result<Option<McpServerRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, scope, project_id, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at
                 FROM mcp_servers WHERE id = ?1",
                params![id],
                map_mcp_row,
            )
            .optional()?;
        Ok(row)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn mcp_create(
        &self,
        name: &str,
        scope: &str,
        project_id: Option<&str>,
        transport: &str,
        command: Option<&str>,
        args: &[String],
        env: &serde_json::Map<String, Value>,
        url: Option<&str>,
        headers: &serde_json::Map<String, Value>,
        enabled: bool,
    ) -> Result<McpServerRow> {
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            anyhow::bail!("MCP server name is required");
        }
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let args_json = serde_json::to_string(args)?;
        let env_json = serde_json::to_string(env)?;
        let headers_json = serde_json::to_string(headers)?;
        let resolved_pid = if scope == "project" { project_id } else { None };
        self.conn.execute(
            "INSERT INTO mcp_servers(id, name, scope, project_id, transport, command, args_json, env_json, url, headers_json, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
            params![
                id,
                trimmed_name,
                scope,
                resolved_pid,
                transport,
                command,
                args_json,
                env_json,
                url,
                headers_json,
                i32::from(enabled),
                ts
            ],
        )?;
        self.mcp_get(&id)?.context("mcp server creation failed")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn mcp_update(
        &self,
        id: &str,
        name: Option<&str>,
        scope: Option<&str>,
        project_id: Option<Option<&str>>,
        transport: Option<&str>,
        command: Option<Option<&str>>,
        args: Option<&[String]>,
        env: Option<&serde_json::Map<String, Value>>,
        url: Option<Option<&str>>,
        headers: Option<&serde_json::Map<String, Value>>,
        enabled: Option<bool>,
    ) -> Result<McpServerRow> {
        let cur = self.mcp_get(id)?.context("mcp server not found")?;
        let new_name = name.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.name);
        let new_scope = scope.unwrap_or(&cur.scope);
        let new_pid = match project_id {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.project_id,
        };
        let resolved_pid = if new_scope == "project" { new_pid } else { None };
        let new_transport = transport.unwrap_or(&cur.transport);
        let new_command = match command {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.command,
        };
        let new_args = args.map(ToOwned::to_owned).unwrap_or(cur.args);
        let new_env = env.cloned().unwrap_or(cur.env);
        let new_url = match url {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.url,
        };
        let new_headers = headers.cloned().unwrap_or(cur.headers);
        let new_enabled = enabled.unwrap_or(cur.enabled);
        let ts = now_ms();

        self.conn.execute(
            "UPDATE mcp_servers
             SET name = ?1, scope = ?2, project_id = ?3, transport = ?4, command = ?5,
                 args_json = ?6, env_json = ?7, url = ?8, headers_json = ?9, enabled = ?10, updated_at = ?11
             WHERE id = ?12",
            params![
                new_name,
                new_scope,
                resolved_pid,
                new_transport,
                new_command,
                serde_json::to_string(&new_args)?,
                serde_json::to_string(&new_env)?,
                new_url,
                serde_json::to_string(&new_headers)?,
                i32::from(new_enabled),
                ts,
                id
            ],
        )?;
        self.mcp_get(id)?.context("mcp server disappeared")
    }

    pub fn mcp_delete(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM mcp_servers WHERE id = ?1", params![id])?;
        Ok(())
    }

    // --- Skill States ---

    pub fn skill_state_list(&self) -> Result<Vec<SkillStateRow>> {
        let mut stmt = self
            .conn
            .prepare("SELECT skill_key, enabled, updated_at FROM skill_states ORDER BY skill_key ASC")?;
        let rows = stmt.query_map([], |row| {
            Ok(SkillStateRow {
                skill_key: row.get(0)?,
                enabled: row.get::<_, i32>(1)? != 0,
                updated_at: row.get(2)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn skill_state_set(&self, skill_key: &str, enabled: bool) -> Result<SkillStateRow> {
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO skill_states(skill_key, enabled, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(skill_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at",
            params![skill_key, i32::from(enabled), ts],
        )?;
        Ok(SkillStateRow {
            skill_key: skill_key.to_string(),
            enabled,
            updated_at: ts,
        })
    }

    // --- Custom Subagents ---

    pub fn subagent_list(&self) -> Result<Vec<CustomSubagentRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, slug, name, description, system_prompt, model, permission_mode, enabled, created_at, updated_at
             FROM custom_subagents ORDER BY name ASC",
        )?;
        let rows = stmt.query_map([], map_subagent_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn subagent_get(&self, id: &str) -> Result<Option<CustomSubagentRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, slug, name, description, system_prompt, model, permission_mode, enabled, created_at, updated_at
                 FROM custom_subagents WHERE id = ?1",
                params![id],
                map_subagent_row,
            )
            .optional()?;
        Ok(row)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn subagent_create(
        &self,
        slug: &str,
        name: &str,
        description: &str,
        system_prompt: &str,
        model: Option<&str>,
        permission_mode: Option<&str>,
        enabled: bool,
    ) -> Result<CustomSubagentRow> {
        let clean_slug = normalize_slug(slug);
        if clean_slug.is_empty() {
            anyhow::bail!("subagent slug is required");
        }
        let clean_name = name.trim();
        if clean_name.is_empty() {
            anyhow::bail!("subagent name is required");
        }
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO custom_subagents(id, slug, name, description, system_prompt, model, permission_mode, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![
                id,
                clean_slug,
                clean_name,
                description.trim(),
                system_prompt,
                model,
                permission_mode,
                i32::from(enabled),
                ts
            ],
        )?;
        self.subagent_get(&id)?.context("subagent creation failed")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn subagent_update(
        &self,
        id: &str,
        slug: Option<&str>,
        name: Option<&str>,
        description: Option<&str>,
        system_prompt: Option<&str>,
        model: Option<Option<&str>>,
        permission_mode: Option<Option<&str>>,
        enabled: Option<bool>,
    ) -> Result<CustomSubagentRow> {
        let cur = self.subagent_get(id)?.context("subagent not found")?;
        let new_slug = match slug {
            Some(s) => {
                let c = normalize_slug(s);
                if c.is_empty() {
                    anyhow::bail!("subagent slug cannot be empty");
                }
                c
            }
            None => cur.slug,
        };
        let new_name = name.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.name);
        let new_desc = description.map(str::trim).unwrap_or(&cur.description);
        let new_prompt = system_prompt.unwrap_or(&cur.system_prompt);
        let new_model = match model {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.model,
        };
        let new_perm = match permission_mode {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.permission_mode,
        };
        let new_enabled = enabled.unwrap_or(cur.enabled);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE custom_subagents
             SET slug = ?1, name = ?2, description = ?3, system_prompt = ?4, model = ?5,
                 permission_mode = ?6, enabled = ?7, updated_at = ?8
             WHERE id = ?9",
            params![
                new_slug,
                new_name,
                new_desc,
                new_prompt,
                new_model,
                new_perm,
                i32::from(new_enabled),
                ts,
                id
            ],
        )?;
        self.subagent_get(id)?.context("subagent disappeared")
    }

    pub fn subagent_delete(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM custom_subagents WHERE id = ?1", params![id])?;
        Ok(())
    }


    // --- Plugin States ---

    pub fn plugin_state_list(&self) -> Result<Vec<PluginStateRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT plugin_id, path, enabled, updated_at FROM plugin_states ORDER BY plugin_id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(PluginStateRow {
                plugin_id: row.get(0)?,
                path: row.get(1)?,
                enabled: row.get::<_, i32>(2)? != 0,
                updated_at: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn plugin_state_upsert(
        &self,
        plugin_id: &str,
        path: &str,
        enabled: bool,
    ) -> Result<PluginStateRow> {
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO plugin_states(plugin_id, path, enabled, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(plugin_id) DO UPDATE SET path = excluded.path, enabled = excluded.enabled, updated_at = excluded.updated_at",
            params![plugin_id, path, i32::from(enabled), ts],
        )?;
        Ok(PluginStateRow {
            plugin_id: plugin_id.to_string(),
            path: path.to_string(),
            enabled,
            updated_at: ts,
        })
    }

    pub fn plugin_state_delete(&self, plugin_id: &str) -> Result<()> {
        self.conn.execute(
            "DELETE FROM plugin_states WHERE plugin_id = ?1",
            params![plugin_id],
        )?;
        Ok(())
    }


    // --- Auth Profiles (Batch 4) ---

    pub fn profile_list(&self) -> Result<Vec<AuthProfileRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
             FROM auth_profiles
             ORDER BY is_active DESC, created_at ASC",
        )?;
        let rows = stmt.query_map([], map_auth_profile_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn profile_get(&self, id: &str) -> Result<Option<AuthProfileRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
                 FROM auth_profiles WHERE id = ?1",
                params![id],
                map_auth_profile_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn profile_get_active(&self) -> Result<AuthProfileRow> {
        let active = self
            .conn
            .query_row(
                "SELECT id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
                 FROM auth_profiles WHERE is_active = 1 LIMIT 1",
                [],
                map_auth_profile_row,
            )
            .optional()?;
        if let Some(row) = active {
            return Ok(row);
        }
        let all = self.profile_list()?;
        if let Some(first) = all.into_iter().next() {
            return self.profile_activate(&first.id);
        }
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO auth_profiles(id, name, slug, auth_method, is_active, created_at, updated_at)
             VALUES ('default', 'Default', 'default', 'oauth-personal', 1, ?1, ?1)",
            params![ts],
        )?;
        self.profile_get("default")?
            .context("default auth profile missing")
    }

    pub fn profile_create(
        &self,
        name: &str,
        auth_method: &str,
        vertex_project: Option<&str>,
        vertex_location: Option<&str>,
        vertex_credentials_path: Option<&str>,
    ) -> Result<AuthProfileRow> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            anyhow::bail!("profile name cannot be empty");
        }
        let base_slug = normalize_slug(trimmed);
        let slug = if base_slug.is_empty() {
            format!("profile-{}", &Uuid::new_v4().to_string()[..6])
        } else {
            base_slug
        };
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO auth_profiles(
                id, name, slug, auth_method, vertex_project, vertex_location, vertex_credentials_path, is_active, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?8)",
            params![
                id,
                trimmed,
                slug,
                auth_method,
                vertex_project,
                vertex_location,
                vertex_credentials_path,
                ts
            ],
        )?;
        self.profile_get(&id)?.context("profile creation failed")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn profile_update(
        &self,
        id: &str,
        name: Option<&str>,
        auth_method: Option<&str>,
        vertex_project: Option<Option<&str>>,
        vertex_location: Option<Option<&str>>,
        vertex_credentials_path: Option<Option<&str>>,
    ) -> Result<AuthProfileRow> {
        let cur = self.profile_get(id)?.context("auth profile not found")?;
        let new_name = name
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or(cur.name);
        let new_method = auth_method.unwrap_or(&cur.auth_method).to_string();
        let new_vproj = match vertex_project {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.vertex_project,
        };
        let new_vloc = match vertex_location {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.vertex_location,
        };
        let new_vcred = match vertex_credentials_path {
            Some(v) => v.map(ToOwned::to_owned),
            None => cur.vertex_credentials_path,
        };
        let ts = now_ms();
        self.conn.execute(
            "UPDATE auth_profiles
             SET name = ?1, auth_method = ?2, vertex_project = ?3, vertex_location = ?4,
                 vertex_credentials_path = ?5, updated_at = ?6
             WHERE id = ?7",
            params![new_name, new_method, new_vproj, new_vloc, new_vcred, ts, id],
        )?;
        if cur.is_active {
            let _ = self.config_set("authMethod", &Value::String(new_method));
        }
        self.profile_get(id)?.context("auth profile disappeared")
    }

    pub fn profile_activate(&self, id: &str) -> Result<AuthProfileRow> {
        self.with_savepoint("sp_profile_activate", || {
            let target = self.profile_get(id)?.context("auth profile not found")?;
            let ts = now_ms();
            self.conn.execute(
                "UPDATE auth_profiles SET is_active = CASE WHEN id = ?1 THEN 1 ELSE 0 END, updated_at = ?2",
                params![id, ts],
            )?;
            self.config_set("authMethod", &Value::String(target.auth_method.clone()))?;
            self.profile_get(id)?.context("auth profile disappeared")
        })
    }

    pub fn profile_delete(&self, id: &str) -> Result<()> {
        let all = self.profile_list()?;
        if all.len() <= 1 {
            anyhow::bail!("cannot delete the last remaining auth profile");
        }
        let target = all
            .iter()
            .find(|p| p.id == id)
            .context("auth profile not found")?;
        if target.is_active {
            anyhow::bail!("cannot delete the currently active auth profile; switch first");
        }
        self.conn
            .execute("DELETE FROM auth_profiles WHERE id = ?1", params![id])?;
        Ok(())
    }


    // --- Notifications (Batch 5) ---

    pub fn notification_list(
        &self,
        unread_only: bool,
        limit: usize,
    ) -> Result<Vec<NotificationRow>> {
        let max_rows = limit.clamp(1, 200) as i64;
        let sql = if unread_only {
            "SELECT id, kind, title, body, session_id, read, created_at
             FROM notifications WHERE read = 0
             ORDER BY created_at DESC LIMIT ?1"
        } else {
            "SELECT id, kind, title, body, session_id, read, created_at
             FROM notifications
             ORDER BY created_at DESC LIMIT ?1"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map(params![max_rows], map_notification_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn notification_create(
        &self,
        kind: &str,
        title: &str,
        body: &str,
        session_id: Option<&str>,
    ) -> Result<NotificationRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO notifications(id, kind, title, body, session_id, read, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)",
            params![id, kind, title, body, session_id, ts],
        )?;
        self.conn
            .query_row(
                "SELECT id, kind, title, body, session_id, read, created_at
                 FROM notifications WHERE id = ?1",
                params![id],
                map_notification_row,
            )
            .context("notification creation failed")
    }

    pub fn notification_mark_read(&self, id: &str) -> Result<NotificationRow> {
        self.conn.execute(
            "UPDATE notifications SET read = 1 WHERE id = ?1",
            params![id],
        )?;
        self.conn
            .query_row(
                "SELECT id, kind, title, body, session_id, read, created_at
                 FROM notifications WHERE id = ?1",
                params![id],
                map_notification_row,
            )
            .context("notification not found")
    }

    pub fn notification_mark_all_read(&self) -> Result<usize> {
        let changed = self
            .conn
            .execute("UPDATE notifications SET read = 1 WHERE read = 0", [])?;
        Ok(changed)
    }

    pub fn notification_clear(&self) -> Result<usize> {
        let removed = self.conn.execute("DELETE FROM notifications", [])?;
        Ok(removed)
    }

    // --- Batch 9: Remote SSH Hosts (B9-SSH-1) ---

    pub fn remote_host_list(&self) -> Result<Vec<RemoteHostRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, host, port, username, auth_kind, identity_file, remote_base_path,
                    last_probe_ok, last_probe_os, last_probe_agy_version, last_probed_at,
                    created_at, updated_at
             FROM remote_hosts ORDER BY updated_at DESC",
        )?;
        let mut out = Vec::new();
        for row in stmt.query_map([], map_remote_host_row)? {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn remote_host_get(&self, id: &str) -> Result<Option<RemoteHostRow>> {
        self.conn
            .query_row(
                "SELECT id, name, host, port, username, auth_kind, identity_file, remote_base_path,
                        last_probe_ok, last_probe_os, last_probe_agy_version, last_probed_at,
                        created_at, updated_at
                 FROM remote_hosts WHERE id = ?1",
                params![id],
                map_remote_host_row,
            )
            .optional()
            .map_err(Into::into)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn remote_host_create(
        &self,
        name: &str,
        host: &str,
        port: i64,
        username: &str,
        auth_kind: &str,
        identity_file: Option<&str>,
        remote_base_path: Option<&str>,
    ) -> Result<RemoteHostRow> {
        let clean_name = name.trim();
        let clean_host = host.trim();
        let clean_user = username.trim();
        if clean_name.is_empty() || clean_host.is_empty() || clean_user.is_empty() {
            anyhow::bail!("Remote host name, host, and username are required.");
        }
        let safe_port = port.clamp(1, 65535);
        let safe_auth = match auth_kind.trim().to_ascii_lowercase().as_str() {
            "password" => "password",
            "agent" => "agent",
            _ => "key",
        };
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let clean_id_file = identity_file.map(str::trim).filter(|s| !s.is_empty());
        let clean_base = remote_base_path
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("~");

        self.conn.execute(
            "INSERT INTO remote_hosts(id, name, host, port, username, auth_kind, identity_file, remote_base_path, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![id, clean_name, clean_host, safe_port, clean_user, safe_auth, clean_id_file, clean_base, ts],
        )?;
        self.remote_host_get(&id)?.context("created remote host missing")
    }

    #[allow(clippy::too_many_arguments)]
    pub fn remote_host_update(
        &self,
        id: &str,
        name: Option<&str>,
        host: Option<&str>,
        port: Option<i64>,
        username: Option<&str>,
        auth_kind: Option<&str>,
        identity_file: Option<Option<&str>>,
        remote_base_path: Option<&str>,
    ) -> Result<RemoteHostRow> {
        let cur = self.remote_host_get(id)?.context("remote host not found")?;
        let next_name = name.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.name);
        let next_host = host.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.host);
        let next_port = port.map(|p| p.clamp(1, 65535)).unwrap_or(cur.port);
        let next_user = username.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.username);
        let next_auth = auth_kind
            .map(|a| match a.trim().to_ascii_lowercase().as_str() {
                "password" => "password".to_string(),
                "agent" => "agent".to_string(),
                _ => "key".to_string(),
            })
            .unwrap_or(cur.auth_kind);
        let next_id_file = match identity_file {
            Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(ToOwned::to_owned),
            None => cur.identity_file,
        };
        let next_base = remote_base_path
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&cur.remote_base_path);
        let ts = now_ms();

        self.conn.execute(
            "UPDATE remote_hosts
             SET name = ?1, host = ?2, port = ?3, username = ?4, auth_kind = ?5,
                 identity_file = ?6, remote_base_path = ?7, updated_at = ?8
             WHERE id = ?9",
            params![next_name, next_host, next_port, next_user, next_auth, next_id_file, next_base, ts, id],
        )?;
        self.remote_host_get(id)?.context("updated remote host missing")
    }

    pub fn remote_host_update_probe(
        &self,
        id: &str,
        ok: bool,
        os_info: Option<&str>,
        agy_version: Option<&str>,
    ) -> Result<RemoteHostRow> {
        let ts = now_ms();
        self.conn.execute(
            "UPDATE remote_hosts
             SET last_probe_ok = ?1, last_probe_os = ?2, last_probe_agy_version = ?3,
                 last_probed_at = ?4, updated_at = ?4
             WHERE id = ?5",
            params![if ok { 1 } else { 0 }, os_info, agy_version, ts, id],
        )?;
        self.remote_host_get(id)?.context("probed remote host missing")
    }

    pub fn remote_host_delete(&self, id: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE projects SET remote_host_id = NULL, remote_path = NULL WHERE remote_host_id = ?1",
            params![id],
        )?;
        self.conn.execute("DELETE FROM remote_hosts WHERE id = ?1", params![id])?;
        Ok(())
    }
}

fn map_remote_host_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RemoteHostRow> {
    let probe_ok: Option<i32> = row.get(8)?;
    Ok(RemoteHostRow {
        id: row.get(0)?,
        name: row.get(1)?,
        host: row.get(2)?,
        port: row.get(3)?,
        username: row.get(4)?,
        auth_kind: row.get(5)?,
        identity_file: row.get(6)?,
        remote_base_path: row.get(7)?,
        last_probe_ok: probe_ok.map(|v| v != 0),
        last_probe_os: row.get(9)?,
        last_probe_agy_version: row.get(10)?,
        last_probed_at: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

fn map_mcp_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<McpServerRow> {
    let args_raw: String = row.get(6)?;
    let env_raw: String = row.get(7)?;
    let headers_raw: String = row.get(9)?;
    let args: Vec<String> = serde_json::from_str(&args_raw).unwrap_or_default();
    let env: serde_json::Map<String, Value> = serde_json::from_str(&env_raw).unwrap_or_default();
    let headers: serde_json::Map<String, Value> =
        serde_json::from_str(&headers_raw).unwrap_or_default();
    Ok(McpServerRow {
        id: row.get(0)?,
        name: row.get(1)?,
        scope: row.get(2)?,
        project_id: row.get(3)?,
        transport: row.get(4)?,
        command: row.get(5)?,
        args,
        env,
        url: row.get(8)?,
        headers,
        enabled: row.get::<_, i32>(10)? != 0,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

fn map_subagent_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CustomSubagentRow> {
    Ok(CustomSubagentRow {
        id: row.get(0)?,
        slug: row.get(1)?,
        name: row.get(2)?,
        description: row.get(3)?,
        system_prompt: row.get(4)?,
        model: row.get(5)?,
        permission_mode: row.get(6)?,
        enabled: row.get::<_, i32>(7)? != 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}


fn map_notification_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NotificationRow> {
    Ok(NotificationRow {
        id: row.get(0)?,
        kind: row.get(1)?,
        title: row.get(2)?,
        body: row.get(3)?,
        session_id: row.get(4)?,
        read: row.get::<_, i32>(5)? != 0,
        created_at: row.get(6)?,
    })
}

fn map_auth_profile_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AuthProfileRow> {
    Ok(AuthProfileRow {
        id: row.get(0)?,
        name: row.get(1)?,
        slug: row.get(2)?,
        auth_method: row.get(3)?,
        vertex_project: row.get(4)?,
        vertex_location: row.get(5)?,
        vertex_credentials_path: row.get(6)?,
        is_active: row.get::<_, i32>(7)? != 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

