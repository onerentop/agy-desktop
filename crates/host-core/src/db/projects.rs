use super::{now_ms, Database, ProjectMemoryRow, ProjectRootRow, ProjectRow};
use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use std::path::Path;
use uuid::Uuid;

impl Database {
    // --- Projects ---

    pub fn project_list_roots(&self, project_id: &str) -> Result<Vec<ProjectRootRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, project_id, path, is_primary, sort_order, created_at
             FROM project_roots WHERE project_id = ?1
             ORDER BY is_primary DESC, sort_order ASC, created_at ASC",
        )?;
        let rows = stmt.query_map(params![project_id], map_project_root_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    fn hydrate_project(&self, mut proj: ProjectRow) -> Result<ProjectRow> {
        let roots = self.project_list_roots(&proj.id)?;
        if roots.is_empty() {
            let root_id = Uuid::new_v4().to_string();
            self.conn.execute(
                "INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
                 VALUES (?1, ?2, ?3, 1, 0, ?4)",
                params![root_id, proj.id, proj.root_path, proj.created_at],
            )?;
            proj.roots = self.project_list_roots(&proj.id)?;
        } else {
            proj.roots = roots;
        }
        Ok(proj)
    }

    pub fn project_list(&self, include_archived: bool) -> Result<Vec<ProjectRow>> {
        let sql = if include_archived {
            "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path, long_term_memory_enabled, long_term_memory_bank_id, share_bot_memory
             FROM projects ORDER BY pinned DESC, sort_order ASC, updated_at DESC"
        } else {
            "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path, long_term_memory_enabled, long_term_memory_bank_id, share_bot_memory
             FROM projects WHERE archived = 0 ORDER BY pinned DESC, sort_order ASC, updated_at DESC"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map([], map_project_row)?;
        let mut raw = Vec::new();
        for row in rows {
            raw.push(row?);
        }
        drop(stmt);
        let mut out = Vec::with_capacity(raw.len());
        for p in raw {
            out.push(self.hydrate_project(p)?);
        }
        Ok(out)
    }

    pub fn project_open_or_create(&self, root_path: &str, name: Option<&str>) -> Result<ProjectRow> {
        let normalized = normalize_project_path(root_path);
        if let Some(existing) = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path, long_term_memory_enabled, long_term_memory_bank_id, share_bot_memory
                 FROM projects WHERE root_path = ?1",
                params![normalized],
                map_project_row,
            )
            .optional()?
        {
            let ts = now_ms();
            self.conn.execute(
                "UPDATE projects SET archived = 0, updated_at = ?1 WHERE id = ?2",
                params![ts, existing.id],
            )?;
            return self.project_get(&existing.id)?.context("project disappeared");
        }

        let id = Uuid::new_v4().to_string();
        let derived_name = name
            .filter(|s| !s.trim().is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| {
                Path::new(&normalized)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Workspace")
                    .to_string()
            });
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO projects(id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, 0, 0, 1, ?4, ?4)",
            params![id, derived_name, normalized, ts],
        )?;
        let root_id = Uuid::new_v4().to_string();
        self.conn.execute(
            "INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
             VALUES (?1, ?2, ?3, 1, 0, ?4)",
            params![root_id, id, normalized, ts],
        )?;
        self.project_get(&id)?.context("failed to load created project")
    }

    pub fn project_bind_remote(
        &self,
        remote_host_id: &str,
        remote_path: &str,
        name: Option<&str>,
    ) -> Result<ProjectRow> {
        let host = self
            .remote_host_get(remote_host_id)?
            .context("remote host not found")?;
        let clean_remote_path = remote_path.trim().to_string();
        if clean_remote_path.is_empty() {
            anyhow::bail!("remote path is required");
        }
        let synthetic_root = format!("ssh://{}@{}:{}{}", host.username, host.host, host.port, if clean_remote_path.starts_with('/') { clean_remote_path.clone() } else { format!("/{clean_remote_path}") });
        if let Some(existing) = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path, long_term_memory_enabled, long_term_memory_bank_id, share_bot_memory
                 FROM projects WHERE root_path = ?1",
                params![synthetic_root],
                map_project_row,
            )
            .optional()?
        {
            let ts = now_ms();
            self.conn.execute(
                "UPDATE projects SET archived = 0, remote_host_id = ?1, remote_path = ?2, updated_at = ?3 WHERE id = ?4",
                params![remote_host_id, clean_remote_path, ts, existing.id],
            )?;
            return self.project_get(&existing.id)?.context("project disappeared");
        }

        let id = Uuid::new_v4().to_string();
        let derived_name = name
            .filter(|s| !s.trim().is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| {
                let leaf = clean_remote_path
                    .trim_end_matches('/')
                    .rsplit('/')
                    .next()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("remote");
                format!("{} ({})", leaf, host.name)
            });
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO projects(id, name, root_path, pinned, archived, sort_order, instructions_enabled, remote_host_id, remote_path, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, 0, 0, 1, ?4, ?5, ?6, ?6)",
            params![id, derived_name, synthetic_root, remote_host_id, clean_remote_path, ts],
        )?;
        let root_id = Uuid::new_v4().to_string();
        self.conn.execute(
            "INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
             VALUES (?1, ?2, ?3, 1, 0, ?4)",
            params![root_id, id, synthetic_root, ts],
        )?;
        self.project_get(&id)?.context("failed to load remote project")
    }

    pub fn project_get(&self, id: &str) -> Result<Option<ProjectRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, name, root_path, pinned, archived, sort_order, instructions_enabled, created_at, updated_at, remote_host_id, remote_path, long_term_memory_enabled, long_term_memory_bank_id, share_bot_memory
                 FROM projects WHERE id = ?1",
                params![id],
                map_project_row,
            )
            .optional()?;
        match row {
            Some(p) => Ok(Some(self.hydrate_project(p)?)),
            None => Ok(None),
        }
    }

    pub fn project_update(
        &self,
        id: &str,
        name: Option<&str>,
        pinned: Option<bool>,
        archived: Option<bool>,
        sort_order: Option<i64>,
        instructions_enabled: Option<bool>,
    ) -> Result<ProjectRow> {
        let current = self.project_get(id)?.context("project not found")?;
        let new_name = name.unwrap_or(&current.name);
        let new_pinned = pinned.unwrap_or(current.pinned);
        let new_archived = archived.unwrap_or(current.archived);
        let new_sort = sort_order.unwrap_or(current.sort_order);
        let new_inst = instructions_enabled.unwrap_or(current.instructions_enabled);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE projects SET name = ?1, pinned = ?2, archived = ?3, sort_order = ?4, instructions_enabled = ?5, updated_at = ?6 WHERE id = ?7",
            params![
                new_name,
                i32::from(new_pinned),
                i32::from(new_archived),
                new_sort,
                i32::from(new_inst),
                ts,
                id
            ],
        )?;
        self.project_get(id)?.context("project disappeared")
    }

    pub fn project_update_memory_settings(
        &self,
        id: &str,
        long_term_memory_enabled: Option<bool>,
        long_term_memory_bank_id: Option<Option<&str>>,
        share_bot_memory: Option<bool>,
    ) -> Result<ProjectRow> {
        let current = self.project_get(id)?.context("project not found")?;
        let new_enabled = long_term_memory_enabled.unwrap_or(current.long_term_memory_enabled);
        let new_bank_id = match long_term_memory_bank_id {
            Some(v) => v
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            None => current.long_term_memory_bank_id,
        };
        let new_share = share_bot_memory.unwrap_or(current.share_bot_memory);
        let ts = now_ms();
        self.conn.execute(
            "UPDATE projects
             SET long_term_memory_enabled = ?1, long_term_memory_bank_id = ?2, share_bot_memory = ?3, updated_at = ?4
             WHERE id = ?5",
            params![
                i32::from(new_enabled),
                new_bank_id,
                i32::from(new_share),
                ts,
                id
            ],
        )?;
        self.project_get(id)?.context("project disappeared")
    }

    pub fn project_add_root(&self, project_id: &str, root_path: &str) -> Result<ProjectRow> {
        let _proj = self.project_get(project_id)?.context("project not found")?;
        let normalized = normalize_project_path(root_path);
        let next_order: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM project_roots WHERE project_id = ?1",
            params![project_id],
            |r| r.get(0),
        )?;
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT OR IGNORE INTO project_roots(id, project_id, path, is_primary, sort_order, created_at)
             VALUES (?1, ?2, ?3, 0, ?4, ?5)",
            params![id, project_id, normalized, next_order, ts],
        )?;
        self.conn.execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![ts, project_id],
        )?;
        self.project_get(project_id)?.context("project disappeared")
    }

    pub fn project_set_primary_root(&self, project_id: &str, root_id: &str) -> Result<ProjectRow> {
        self.with_savepoint("sp_project_set_primary_root", || {
            let roots = self.project_list_roots(project_id)?;
            let target = roots
                .iter()
                .find(|r| r.id == root_id)
                .context("project root not found")?;
            let ts = now_ms();
            self.conn.execute(
                "UPDATE project_roots SET is_primary = CASE WHEN id = ?1 THEN 1 ELSE 0 END WHERE project_id = ?2",
                params![root_id, project_id],
            )?;
            self.conn.execute(
                "UPDATE projects SET root_path = ?1, updated_at = ?2 WHERE id = ?3",
                params![target.path, ts, project_id],
            )?;
            self.project_get(project_id)?.context("project disappeared")
        })
    }

    pub fn project_remove_root(&self, project_id: &str, root_id: &str) -> Result<ProjectRow> {
        self.with_savepoint("sp_project_remove_root", || {
            let roots = self.project_list_roots(project_id)?;
            if roots.len() <= 1 {
                anyhow::bail!("cannot remove the only workspace root from a project");
            }
            let target = roots
                .iter()
                .find(|r| r.id == root_id)
                .context("project root not found")?;
            let was_primary = target.is_primary;
            self.conn.execute(
                "DELETE FROM project_roots WHERE id = ?1 AND project_id = ?2",
                params![root_id, project_id],
            )?;
            let ts = now_ms();
            if was_primary {
                let remaining = self.project_list_roots(project_id)?;
                if let Some(first) = remaining.first() {
                    self.conn.execute(
                        "UPDATE project_roots SET is_primary = 1 WHERE id = ?1",
                        params![first.id],
                    )?;
                    self.conn.execute(
                        "UPDATE projects SET root_path = ?1, updated_at = ?2 WHERE id = ?3",
                        params![first.path, ts, project_id],
                    )?;
                }
            } else {
                self.conn.execute(
                    "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
                    params![ts, project_id],
                )?;
            }
            self.project_get(project_id)?.context("project disappeared")
        })
    }

    pub fn project_delete(&self, id: &str) -> Result<()> {
        self.with_savepoint("sp_project_delete", || {
            let changed = self
                .conn
                .execute("DELETE FROM projects WHERE id = ?1", params![id])?;
            if changed == 0 {
                anyhow::bail!("project not found: {id}");
            }
            self.conn.execute(
                "DELETE FROM issue_trigger_runs
                 WHERE project_id = ?1
                    OR trigger_id IN (SELECT id FROM issue_triggers WHERE project_id = ?1)",
                params![id],
            )?;
            self.conn.execute(
                "DELETE FROM issue_triggers WHERE project_id = ?1",
                params![id],
            )?;
            Ok(())
        })
    }

    // --- Project Memories (Bi-Temporal Validity) ---

    #[cfg(test)]
    pub fn memory_list(&self, project_id: &str) -> Result<Vec<ProjectMemoryRow>> {
        self.memory_list_filtered(project_id, true)
    }

    pub fn memory_list_filtered(
        &self,
        project_id: &str,
        include_invalidated: bool,
    ) -> Result<Vec<ProjectMemoryRow>> {
        let sql = if include_invalidated {
            "SELECT id, project_id, title, content, enabled, created_at, updated_at, category, valid_from, invalidated_at, superseded_by_id
             FROM project_memories WHERE project_id = ?1
             ORDER BY (invalidated_at IS NOT NULL) ASC, updated_at DESC"
        } else {
            "SELECT id, project_id, title, content, enabled, created_at, updated_at, category, valid_from, invalidated_at, superseded_by_id
             FROM project_memories WHERE project_id = ?1 AND invalidated_at IS NULL
             ORDER BY updated_at DESC"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map(params![project_id], map_memory_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn memory_get(&self, id: &str) -> Result<Option<ProjectMemoryRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, project_id, title, content, enabled, created_at, updated_at, category, valid_from, invalidated_at, superseded_by_id
                 FROM project_memories WHERE id = ?1",
                params![id],
                map_memory_row,
            )
            .optional()?;
        Ok(row)
    }

    #[cfg(test)]
    pub fn memory_create(
        &self,
        project_id: &str,
        title: &str,
        content: &str,
        enabled: bool,
    ) -> Result<ProjectMemoryRow> {
        self.memory_create_ext(project_id, title, content, enabled, None)
    }

    pub fn memory_create_ext(
        &self,
        project_id: &str,
        title: &str,
        content: &str,
        enabled: bool,
        category: Option<&str>,
    ) -> Result<ProjectMemoryRow> {
        let clean_title = title.trim();
        if clean_title.is_empty() {
            anyhow::bail!("memory title is required");
        }
        let cat = normalize_memory_category(category);
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO project_memories(id, project_id, title, content, enabled, category, valid_from, invalidated_at, superseded_by_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, ?7, ?7)",
            params![id, project_id, clean_title, content, i32::from(enabled), cat, ts],
        )?;
        self.memory_get(&id)?.context("memory creation failed")
    }

    #[cfg(test)]
    pub fn memory_update(
        &self,
        id: &str,
        title: Option<&str>,
        content: Option<&str>,
        enabled: Option<bool>,
    ) -> Result<ProjectMemoryRow> {
        self.memory_update_ext(id, title, content, enabled, None, None)
    }

    pub fn memory_update_ext(
        &self,
        id: &str,
        title: Option<&str>,
        content: Option<&str>,
        enabled: Option<bool>,
        category: Option<&str>,
        invalidated_at: Option<Option<i64>>,
    ) -> Result<ProjectMemoryRow> {
        let cur = self.memory_get(id)?.context("memory not found")?;
        let new_title = title.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&cur.title);
        let new_content = content.unwrap_or(&cur.content);
        let new_enabled = enabled.unwrap_or(cur.enabled);
        let new_cat = category
            .map(|c| normalize_memory_category(Some(c)))
            .unwrap_or_else(|| cur.category.clone());
        let new_invalidated = match invalidated_at {
            Some(v) => v,
            None => cur.invalidated_at,
        };
        let ts = now_ms();
        self.conn.execute(
            "UPDATE project_memories
             SET title = ?1, content = ?2, enabled = ?3, category = ?4, invalidated_at = ?5, updated_at = ?6
             WHERE id = ?7",
            params![
                new_title,
                new_content,
                i32::from(new_enabled),
                new_cat,
                new_invalidated,
                ts,
                id
            ],
        )?;
        self.memory_get(id)?.context("memory disappeared")
    }

    pub fn memory_supersede(
        &self,
        old_id: &str,
        title: &str,
        content: &str,
        category: Option<&str>,
        enabled: bool,
    ) -> Result<(ProjectMemoryRow, ProjectMemoryRow)> {
        let old_mem = self
            .memory_get(old_id)?
            .context("target memory to supersede not found")?;
        let clean_title = title.trim();
        if clean_title.is_empty() {
            anyhow::bail!("new memory title is required");
        }
        let cat = category
            .map(|c| normalize_memory_category(Some(c)))
            .unwrap_or_else(|| old_mem.category.clone());
        let new_id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.with_savepoint("memory_supersede", || {
            self.conn.execute(
                "INSERT INTO project_memories(id, project_id, title, content, enabled, category, valid_from, invalidated_at, superseded_by_id, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, ?7, ?7)",
                params![
                    new_id,
                    old_mem.project_id,
                    clean_title,
                    content,
                    i32::from(enabled),
                    cat,
                    ts
                ],
            )?;
            self.conn.execute(
                "UPDATE project_memories
                 SET enabled = 0, invalidated_at = ?1, superseded_by_id = ?2, updated_at = ?1
                 WHERE id = ?3",
                params![ts, new_id, old_id],
            )?;
            Ok(())
        })?;
        let superseded = self
            .memory_get(old_id)?
            .context("superseded memory disappeared")?;
        let created = self
            .memory_get(&new_id)?
            .context("newly superseding memory disappeared")?;
        Ok((superseded, created))
    }

    pub fn memory_delete(&self, id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM project_memories WHERE id = ?1", params![id])?;
        Ok(())
    }

}

fn normalize_project_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Ok(canon) = std::fs::canonicalize(trimmed) {
        let s = canon.to_string_lossy().to_string();
        #[cfg(windows)]
        {
            if let Some(stripped) = s.strip_prefix(r"\\?\") {
                return stripped.to_string();
            }
        }
        s
    } else {
        trimmed.to_string()
    }
}

fn map_project_root_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectRootRow> {
    Ok(ProjectRootRow {
        id: row.get(0)?,
        project_id: row.get(1)?,
        path: row.get(2)?,
        is_primary: row.get::<_, i32>(3)? != 0,
        sort_order: row.get(4)?,
        created_at: row.get(5)?,
    })
}

fn map_project_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectRow> {
    Ok(ProjectRow {
        id: row.get(0)?,
        name: row.get(1)?,
        root_path: row.get(2)?,
        pinned: row.get::<_, i32>(3)? != 0,
        archived: row.get::<_, i32>(4)? != 0,
        sort_order: row.get(5)?,
        instructions_enabled: row.get::<_, i32>(6)? != 0,
        long_term_memory_enabled: row.get::<_, i32>(11).unwrap_or(0) != 0,
        long_term_memory_bank_id: row.get(12).unwrap_or(None),
        share_bot_memory: row.get::<_, i32>(13).unwrap_or(0) != 0,
        remote_host_id: row.get(9).unwrap_or(None),
        remote_path: row.get(10).unwrap_or(None),
        roots: Vec::new(),
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}


fn normalize_memory_category(category: Option<&str>) -> String {
    match category.map(str::trim) {
        Some("architecture") => "architecture".to_string(),
        Some("pitfall") => "pitfall".to_string(),
        Some("status") => "status".to_string(),
        _ => "convention".to_string(),
    }
}

fn map_memory_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectMemoryRow> {
    let created_at: i64 = row.get(5)?;
    let valid_from: i64 = row.get::<_, i64>(8).unwrap_or(created_at);
    Ok(ProjectMemoryRow {
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(2)?,
        content: row.get(3)?,
        enabled: row.get::<_, i32>(4)? != 0,
        category: row
            .get::<_, String>(7)
            .unwrap_or_else(|_| "convention".to_string()),
        valid_from: if valid_from > 0 {
            valid_from
        } else {
            created_at
        },
        invalidated_at: row.get(9).unwrap_or(None),
        superseded_by_id: row.get(10).unwrap_or(None),
        created_at,
        updated_at: row.get(6)?,
    })
}

