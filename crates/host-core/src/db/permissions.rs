use super::transcripts::escape_like_pattern;
use super::{
    now_ms, AuditLogRow, Database, PermissionGrantRow, PermissionRuleRow,
    PermissionRuleUpsertInput, ReviewSnapshotRow,
};
use crate::audit::{redact_json_value, redact_sensitive_text};
use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

impl Database {
    // --- Permission Grants ---

    pub fn permission_record_grant(
        &self,
        session_id: &str,
        scope: &str,
        tool_key: &str,
        decision: &str,
    ) -> Result<PermissionGrantRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        self.conn.execute(
            "INSERT INTO permission_grants(id, session_id, scope, tool_key, decision, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(session_id, scope, tool_key)
             DO UPDATE SET decision = excluded.decision, created_at = excluded.created_at",
            params![id, session_id, scope, tool_key, decision, ts],
        )?;
        let row = self.conn.query_row(
            "SELECT id, session_id, scope, tool_key, decision, created_at
             FROM permission_grants WHERE session_id = ?1 AND scope = ?2 AND tool_key = ?3",
            params![session_id, scope, tool_key],
            map_grant_row,
        )?;
        Ok(row)
    }

    pub fn permission_list_grants(&self, session_id: &str) -> Result<Vec<PermissionGrantRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, scope, tool_key, decision, created_at
             FROM permission_grants WHERE session_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![session_id], map_grant_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn permission_clear_session_grants(&self, session_id: &str) -> Result<()> {
        self.conn.execute(
            "DELETE FROM permission_grants WHERE session_id = ?1 AND scope = 'session'",
            params![session_id],
        )?;
        Ok(())
    }

    pub fn permission_clear_all_session_grants_on_startup(&self) -> Result<usize> {
        let cleared = self.conn.execute(
            "DELETE FROM permission_grants WHERE scope = 'session'",
            [],
        )?;
        Ok(cleared)
    }

    // --- Declarative Permission Rules (P0-1: deny -> ask -> allow) ---

    pub fn permission_rule_list(
        &self,
        project_id: Option<&str>,
    ) -> Result<Vec<PermissionRuleRow>> {
        let mut out = Vec::new();
        if let Some(pid) = project_id.map(str::trim).filter(|s| !s.is_empty()) {
            let mut stmt = self.conn.prepare(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules
                 WHERE scope = 'global' OR (scope = 'project' AND project_id = ?1)
                 ORDER BY
                    CASE effect WHEN 'deny' THEN 0 WHEN 'ask' THEN 1 ELSE 2 END ASC,
                    CASE scope WHEN 'project' THEN 0 ELSE 1 END ASC,
                    priority ASC,
                    created_at ASC",
            )?;
            let rows = stmt.query_map(params![pid], map_permission_rule_row)?;
            for row in rows {
                out.push(row?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules
                 ORDER BY
                    CASE effect WHEN 'deny' THEN 0 WHEN 'ask' THEN 1 ELSE 2 END ASC,
                    CASE scope WHEN 'project' THEN 0 ELSE 1 END ASC,
                    priority ASC,
                    created_at ASC",
            )?;
            let rows = stmt.query_map([], map_permission_rule_row)?;
            for row in rows {
                out.push(row?);
            }
        }
        Ok(out)
    }

    pub fn permission_rule_list_active(
        &self,
        project_id: Option<&str>,
    ) -> Result<Vec<PermissionRuleRow>> {
        let mut out = Vec::new();
        if let Some(pid) = project_id.map(str::trim).filter(|s| !s.is_empty()) {
            let mut stmt = self.conn.prepare(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules
                 WHERE enabled = 1 AND (scope = 'global' OR (scope = 'project' AND project_id = ?1))
                 ORDER BY
                    CASE effect WHEN 'deny' THEN 0 WHEN 'ask' THEN 1 ELSE 2 END ASC,
                    CASE scope WHEN 'project' THEN 0 ELSE 1 END ASC,
                    priority ASC,
                    created_at ASC",
            )?;
            let rows = stmt.query_map(params![pid], map_permission_rule_row)?;
            for row in rows {
                out.push(row?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules
                 WHERE enabled = 1 AND scope = 'global'
                 ORDER BY
                    CASE effect WHEN 'deny' THEN 0 WHEN 'ask' THEN 1 ELSE 2 END ASC,
                    priority ASC,
                    created_at ASC",
            )?;
            let rows = stmt.query_map([], map_permission_rule_row)?;
            for row in rows {
                out.push(row?);
            }
        }
        Ok(out)
    }

    pub fn permission_rule_upsert(
        &self,
        input: PermissionRuleUpsertInput<'_>,
    ) -> Result<PermissionRuleRow> {
        let scope = input.scope.trim().to_lowercase();
        if scope != "global" && scope != "project" {
            anyhow::bail!("invalid permission rule scope: {scope}");
        }
        let project_id = if scope == "project" {
            let pid = input
                .project_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| anyhow::anyhow!("projectId is required when scope is 'project'"))?;
            Some(pid.to_string())
        } else {
            None
        };

        let effect = input.effect.trim().to_lowercase();
        if !matches!(effect.as_str(), "deny" | "ask" | "allow") {
            anyhow::bail!("invalid permission rule effect: {effect}");
        }

        let tool_kind = input.tool_kind.trim().to_lowercase();
        if !matches!(
            tool_kind.as_str(),
            "*" | "read" | "edit" | "execute" | "search" | "other"
        ) {
            anyhow::bail!("invalid permission rule toolKind: {tool_kind}");
        }

        let pattern = input.pattern.trim();
        if pattern.is_empty() {
            anyhow::bail!("permission rule pattern must not be empty");
        }
        if pattern.len() > 512 {
            anyhow::bail!("permission rule pattern exceeds maximum length (512)");
        }

        let description = input
            .description
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(300).collect::<String>());
        let enabled = input.enabled.unwrap_or(true);
        let priority = input.priority.unwrap_or(100).clamp(-10_000, 10_000);

        let id = input
            .id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let ts = now_ms();

        self.conn.execute(
            "INSERT INTO permission_rules(
                id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
             ON CONFLICT(id) DO UPDATE SET
                scope = excluded.scope,
                project_id = excluded.project_id,
                effect = excluded.effect,
                tool_kind = excluded.tool_kind,
                pattern = excluded.pattern,
                description = excluded.description,
                enabled = excluded.enabled,
                priority = excluded.priority,
                updated_at = excluded.updated_at",
            params![
                id,
                scope,
                project_id,
                effect,
                tool_kind,
                pattern,
                description,
                if enabled { 1 } else { 0 },
                priority,
                ts
            ],
        )?;

        self.permission_rule_get(&id)?
            .context("failed to read upserted permission rule")
    }

    pub fn permission_rule_get(&self, id: &str) -> Result<Option<PermissionRuleRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, scope, project_id, effect, tool_kind, pattern, description, enabled, priority, created_at, updated_at
                 FROM permission_rules WHERE id = ?1",
                params![id],
                map_permission_rule_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn permission_rule_delete(&self, id: &str) -> Result<bool> {
        let affected = self
            .conn
            .execute("DELETE FROM permission_rules WHERE id = ?1", params![id])?;
        Ok(affected > 0)
    }

    pub fn permission_rule_toggle(&self, id: &str, enabled: bool) -> Result<PermissionRuleRow> {
        let ts = now_ms();
        let affected = self.conn.execute(
            "UPDATE permission_rules SET enabled = ?1, updated_at = ?2 WHERE id = ?3",
            params![if enabled { 1 } else { 0 }, ts, id],
        )?;
        if affected == 0 {
            anyhow::bail!("permission rule not found: {id}");
        }
        self.permission_rule_get(id)?
            .context("permission rule disappeared after toggle")
    }


    // --- Review Snapshots ---

    #[allow(clippy::too_many_arguments)]
    pub fn review_insert_snapshot(
        &self,
        session_id: &str,
        turn_id: &str,
        rel_path: &str,
        op: &str,
        pre_hash: Option<&str>,
        post_hash: Option<&str>,
        pre_blob_oid: Option<&str>,
        diff_hunks: &[String],
    ) -> Result<ReviewSnapshotRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let diff_json = serde_json::to_string(diff_hunks)?;
        self.conn.execute(
            "INSERT INTO review_snapshots(id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10)",
            params![
                id,
                session_id,
                turn_id,
                rel_path,
                op,
                pre_hash,
                post_hash,
                pre_blob_oid,
                diff_json,
                ts
            ],
        )?;
        self.review_get_snapshot(&id)?
            .context("review snapshot creation failed")
    }

    pub fn review_get_snapshot(&self, id: &str) -> Result<Option<ReviewSnapshotRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at
                 FROM review_snapshots WHERE id = ?1",
                params![id],
                map_review_row,
            )
            .optional()?;
        Ok(row)
    }

    pub fn review_list_turn_snapshots(&self, session_id: &str) -> Result<Vec<ReviewSnapshotRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at
             FROM review_snapshots WHERE session_id = ?1 ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map(params![session_id], map_review_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn review_list_by_turn(&self, turn_id: &str) -> Result<Vec<ReviewSnapshotRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, turn_id, rel_path, op, pre_hash, post_hash, pre_blob_oid, diff_hunks_json, rolled_back, created_at
             FROM review_snapshots WHERE turn_id = ?1 ORDER BY rel_path ASC",
        )?;
        let rows = stmt.query_map(params![turn_id], map_review_row)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn review_mark_rolled_back(&self, id: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE review_snapshots SET rolled_back = 1 WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }

    // --- Audit ---

    pub fn audit_log(&self, session_id: Option<&str>, category: &str, payload: Value) -> Result<()> {
        let action = payload
            .get("action")
            .and_then(|v| v.as_str())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("{category}.event"));
        let summary = payload
            .get("summary")
            .and_then(|v| v.as_str())
            .or_else(|| payload.get("reason").and_then(|v| v.as_str()))
            .or_else(|| payload.get("toolKey").and_then(|v| v.as_str()))
            .unwrap_or(category);
        let severity = if payload.get("decision").and_then(|v| v.as_str()) == Some("deny") {
            "warn"
        } else {
            "info"
        };
        let _ = self.audit_record(
            category,
            &action,
            "system",
            session_id,
            summary,
            &payload,
            severity,
        )?;
        Ok(())
    }


    // --- Batch 8: Security Audit Log & WAL Checkpoint ---

    #[allow(clippy::too_many_arguments)]
    pub fn audit_record(
        &self,
        category: &str,
        action: &str,
        actor: &str,
        session_id: Option<&str>,
        summary: &str,
        detail: &Value,
        severity: &str,
    ) -> Result<AuditLogRow> {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        let clean_cat = category.trim().to_ascii_lowercase();
        let clean_action = action.trim().to_string();
        let clean_actor = if actor.trim().is_empty() {
            "user".to_string()
        } else {
            actor.trim().to_string()
        };
        let clean_severity = match severity.trim().to_ascii_lowercase().as_str() {
            "warn" | "warning" => "warn",
            "error" | "critical" => "error",
            _ => "info",
        };
        let safe_summary = redact_sensitive_text(summary.trim());
        let safe_detail = redact_json_value(detail);
        let detail_json = serde_json::to_string(&safe_detail)?;

        self.conn.execute(
            "INSERT INTO audit_log(id, category, action, actor, session_id, summary, detail_json, severity, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                clean_cat,
                clean_action,
                clean_actor,
                session_id,
                safe_summary,
                detail_json,
                clean_severity,
                ts,
            ],
        )?;

        Ok(AuditLogRow {
            id,
            category: clean_cat,
            action: clean_action,
            actor: clean_actor,
            session_id: session_id.map(ToOwned::to_owned),
            summary: safe_summary,
            detail: safe_detail,
            severity: clean_severity.to_string(),
            created_at: ts,
        })
    }

    pub fn audit_list(
        &self,
        category: Option<&str>,
        query: Option<&str>,
        limit: usize,
    ) -> Result<Vec<AuditLogRow>> {
        let max_rows = limit.clamp(1, 500) as i64;
        let cat_filter = category
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "all")
            .map(|s| s.to_ascii_lowercase());
        let q_filter = query
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{}%", escape_like_pattern(&s.to_lowercase())));

        let mut out = Vec::new();
        match (cat_filter, q_filter) {
            (Some(cat), Some(pat)) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, category, action, actor, session_id, summary, detail_json, severity, created_at
                     FROM audit_log
                     WHERE category = ?1 AND (LOWER(summary) LIKE ?2 ESCAPE '\\' OR LOWER(action) LIKE ?2 ESCAPE '\\' OR LOWER(detail_json) LIKE ?2 ESCAPE '\\')
                     ORDER BY created_at DESC LIMIT ?3",
                )?;
                for r in stmt.query_map(params![cat, pat, max_rows], map_audit_log_row)? {
                    out.push(r?);
                }
            }
            (Some(cat), None) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, category, action, actor, session_id, summary, detail_json, severity, created_at
                     FROM audit_log
                     WHERE category = ?1
                     ORDER BY created_at DESC LIMIT ?2",
                )?;
                for r in stmt.query_map(params![cat, max_rows], map_audit_log_row)? {
                    out.push(r?);
                }
            }
            (None, Some(pat)) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, category, action, actor, session_id, summary, detail_json, severity, created_at
                     FROM audit_log
                     WHERE LOWER(summary) LIKE ?1 ESCAPE '\\' OR LOWER(action) LIKE ?1 ESCAPE '\\' OR LOWER(detail_json) LIKE ?1 ESCAPE '\\'
                     ORDER BY created_at DESC LIMIT ?2",
                )?;
                for r in stmt.query_map(params![pat, max_rows], map_audit_log_row)? {
                    out.push(r?);
                }
            }
            (None, None) => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, category, action, actor, session_id, summary, detail_json, severity, created_at
                     FROM audit_log
                     ORDER BY created_at DESC LIMIT ?1",
                )?;
                for r in stmt.query_map(params![max_rows], map_audit_log_row)? {
                    out.push(r?);
                }
            }
        }
        Ok(out)
    }

    pub fn audit_clear(&self) -> Result<usize> {
        let count = self.conn.execute("DELETE FROM audit_log", [])?;
        let _ = self.conn.execute("DELETE FROM audit_events", []);
        Ok(count)
    }

}

fn map_review_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ReviewSnapshotRow> {
    let raw: String = row.get(8)?;
    let diff_hunks: Vec<String> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(ReviewSnapshotRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        rel_path: row.get(3)?,
        op: row.get(4)?,
        pre_hash: row.get(5)?,
        post_hash: row.get(6)?,
        pre_blob_oid: row.get(7)?,
        diff_hunks,
        rolled_back: row.get::<_, i32>(9)? != 0,
        created_at: row.get(10)?,
    })
}

fn map_grant_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PermissionGrantRow> {
    Ok(PermissionGrantRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        scope: row.get(2)?,
        tool_key: row.get(3)?,
        decision: row.get(4)?,
        created_at: row.get(5)?,
    })
}

fn map_permission_rule_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PermissionRuleRow> {
    Ok(PermissionRuleRow {
        id: row.get(0)?,
        scope: row.get(1)?,
        project_id: row.get(2)?,
        effect: row.get(3)?,
        tool_kind: row.get(4)?,
        pattern: row.get(5)?,
        description: row.get(6)?,
        enabled: row.get::<_, i32>(7)? != 0,
        priority: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}


fn map_audit_log_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AuditLogRow> {
    let detail_raw: String = row.get(6)?;
    let detail: Value = serde_json::from_str(&detail_raw).unwrap_or_else(|_| json!({}));
    Ok(AuditLogRow {
        id: row.get(0)?,
        category: row.get(1)?,
        action: row.get(2)?,
        actor: row.get(3)?,
        session_id: row.get(4)?,
        summary: row.get(5)?,
        detail,
        severity: row.get(7)?,
        created_at: row.get(8)?,
    })
}
