use super::{
    now_ms, Database, QuotaModelGroupUsageRow, QuotaSummaryStatsRow, QuotaWindowSummaryRow,
    TokenUsageBotRow, TokenUsageDayRow, TokenUsageModelRow, TokenUsageProjectRow,
    TokenUsageStatsRow,
};
use anyhow::Result;
use rusqlite::{params, OptionalExtension};

impl Database {
    // --- Token Usage Stats (Batch 4) ---

    pub fn stats_token_usage(
        &self,
        days: i64,
        tz_offset_minutes: Option<i32>,
    ) -> Result<TokenUsageStatsRow> {
        let clamped_days = days.clamp(1, 365);
        let cutoff_ms = now_ms() - clamped_days * 24 * 60 * 60 * 1000;
        let tz_secs = tz_offset_minutes.unwrap_or(0).clamp(-840, 840) * 60;
        let tz_offset = chrono::FixedOffset::east_opt(tz_secs);

        let mut stmt = self.conn.prepare(
            "SELECT t.started_at, t.input_tokens, t.output_tokens, t.thinking_tokens,
                    t.cached_read_tokens,
                    COALESCE(s.model_id, 'default') AS model_id,
                    s.project_id,
                    COALESCE(p.name, 'Temporary') AS project_name,
                    s.bot_id,
                    t.status,
                    t.ttft_ms,
                    t.ended_at
             FROM turns t
             INNER JOIN sessions s ON s.id = t.session_id
             LEFT JOIN projects p ON p.id = s.project_id
             WHERE t.started_at >= ?1
             ORDER BY t.started_at ASC",
        )?;

        let mut total_in: i64 = 0;
        let mut total_out: i64 = 0;
        let mut total_think: i64 = 0;
        let mut total_cached_read: i64 = 0;
        let mut total_turns: i64 = 0;
        let mut total_cost: f64 = 0.0;

        let mut day_map = std::collections::BTreeMap::<String, TokenUsageDayRow>::new();
        let mut model_map = std::collections::BTreeMap::<String, TokenUsageModelRow>::new();
        let mut proj_map =
            std::collections::BTreeMap::<String, TokenUsageProjectRow>::new();
        struct BotClearAcc {
            row: TokenUsageBotRow,
            ttft_sum: i64,
            ttft_count: i64,
            dur_sum: i64,
            dur_count: i64,
        }
        let mut bot_map = std::collections::BTreeMap::<String, BotClearAcc>::new();

        let rows = stmt.query_map(params![cutoff_ms], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, String>(7)?,
                row.get::<_, Option<String>>(8)?,
                row.get::<_, String>(9)?,
                row.get::<_, Option<i64>>(10)?,
                row.get::<_, Option<i64>>(11)?,
            ))
        })?;

        for row in rows {
            let (
                started_at,
                inp,
                out,
                think,
                cached_read,
                model_id,
                project_id,
                project_name,
                bot_id,
                status,
                ttft_ms,
                ended_at,
            ) = row?;
            let cost = estimate_token_cost_usd(&model_id, inp, out, think, cached_read);
            total_in += inp;
            total_out += out;
            total_think += think;
            total_cached_read += cached_read;
            total_turns += 1;
            total_cost += cost;

            let day_key = chrono::DateTime::from_timestamp_millis(started_at)
                .map(|dt| match tz_offset {
                    Some(offset) => dt.with_timezone(&offset).format("%Y-%m-%d").to_string(),
                    None => dt.format("%Y-%m-%d").to_string(),
                })
                .unwrap_or_else(|| "1970-01-01".to_string());
            let day_entry = day_map.entry(day_key.clone()).or_insert(TokenUsageDayRow {
                day: day_key,
                input_tokens: 0,
                output_tokens: 0,
                thinking_tokens: 0,
                cached_read_tokens: 0,
                turns: 0,
                estimated_cost_usd: 0.0,
            });
            day_entry.input_tokens += inp;
            day_entry.output_tokens += out;
            day_entry.thinking_tokens += think;
            day_entry.cached_read_tokens += cached_read;
            day_entry.turns += 1;
            day_entry.estimated_cost_usd += cost;

            let model_entry = model_map
                .entry(model_id.clone())
                .or_insert(TokenUsageModelRow {
                    model_id,
                    input_tokens: 0,
                    output_tokens: 0,
                    thinking_tokens: 0,
                    cached_read_tokens: 0,
                    turns: 0,
                    estimated_cost_usd: 0.0,
                });
            model_entry.input_tokens += inp;
            model_entry.output_tokens += out;
            model_entry.thinking_tokens += think;
            model_entry.cached_read_tokens += cached_read;
            model_entry.turns += 1;
            model_entry.estimated_cost_usd += cost;

            let proj_key = project_id.clone().unwrap_or_else(|| "__temp__".to_string());
            let proj_entry = proj_map
                .entry(proj_key)
                .or_insert(TokenUsageProjectRow {
                    project_id,
                    project_name,
                    input_tokens: 0,
                    output_tokens: 0,
                    thinking_tokens: 0,
                    cached_read_tokens: 0,
                    turns: 0,
                    estimated_cost_usd: 0.0,
                });
            proj_entry.input_tokens += inp;
            proj_entry.output_tokens += out;
            proj_entry.thinking_tokens += think;
            proj_entry.cached_read_tokens += cached_read;
            proj_entry.turns += 1;
            proj_entry.estimated_cost_usd += cost;

            if let Some(clean_bot_id) = bot_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
            {
                let bot_acc = bot_map
                    .entry(clean_bot_id.clone())
                    .or_insert_with(|| BotClearAcc {
                        row: TokenUsageBotRow {
                            bot_id: Some(clean_bot_id),
                            input_tokens: 0,
                            output_tokens: 0,
                            thinking_tokens: 0,
                            cached_read_tokens: 0,
                            turns: 0,
                            estimated_cost_usd: 0.0,
                            completed_turns: 0,
                            failed_turns: 0,
                            cancelled_turns: 0,
                            avg_ttft_ms: None,
                            avg_duration_ms: None,
                        },
                        ttft_sum: 0,
                        ttft_count: 0,
                        dur_sum: 0,
                        dur_count: 0,
                    });
                bot_acc.row.input_tokens += inp;
                bot_acc.row.output_tokens += out;
                bot_acc.row.thinking_tokens += think;
                bot_acc.row.cached_read_tokens += cached_read;
                bot_acc.row.turns += 1;
                bot_acc.row.estimated_cost_usd += cost;
                match status.as_str() {
                    "completed" => bot_acc.row.completed_turns += 1,
                    "error" | "failed" => bot_acc.row.failed_turns += 1,
                    "cancelled" => bot_acc.row.cancelled_turns += 1,
                    _ => {}
                }
                if let Some(ttft) = ttft_ms.filter(|&v| v >= 0) {
                    bot_acc.ttft_sum += ttft;
                    bot_acc.ttft_count += 1;
                }
                if let Some(ended) = ended_at.filter(|&e| e >= started_at) {
                    bot_acc.dur_sum += ended - started_at;
                    bot_acc.dur_count += 1;
                }
            }
        }

        let earliest_cached_turn_at: Option<i64> = self
            .conn
            .query_row(
                "SELECT MIN(started_at) FROM turns WHERE cached_read_tokens > 0",
                [],
                |row| row.get(0),
            )
            .optional()?
            .flatten();

        let mut acp_session_model_map = std::collections::BTreeMap::<String, String>::new();
        {
            let mut sess_stmt = self.conn.prepare(
                "SELECT acp_session_id, COALESCE(model_id, 'default')
                 FROM sessions
                 WHERE acp_session_id IS NOT NULL AND TRIM(acp_session_id) != ''",
            )?;
            let sess_rows = sess_stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            for row in sess_rows {
                let (acp_sid, model_id) = row?;
                acp_session_model_map.insert(acp_sid, model_id);
            }
        }

        let mut by_model: Vec<TokenUsageModelRow> = model_map.into_values().collect();
        by_model.sort_by(|a, b| {
            (b.input_tokens + b.output_tokens + b.thinking_tokens)
                .cmp(&(a.input_tokens + a.output_tokens + a.thinking_tokens))
        });

        let mut by_project: Vec<TokenUsageProjectRow> = proj_map.into_values().collect();
        by_project.sort_by(|a, b| {
            (b.input_tokens + b.output_tokens + b.thinking_tokens)
                .cmp(&(a.input_tokens + a.output_tokens + a.thinking_tokens))
        });

        let mut by_bot: Vec<TokenUsageBotRow> = bot_map
            .into_values()
            .map(|mut acc| {
                if acc.ttft_count > 0 {
                    acc.row.avg_ttft_ms = Some(acc.ttft_sum / acc.ttft_count);
                }
                if acc.dur_count > 0 {
                    acc.row.avg_duration_ms = Some(acc.dur_sum / acc.dur_count);
                }
                acc.row
            })
            .collect();
        by_bot.sort_by(|a, b| {
            (b.input_tokens + b.output_tokens + b.thinking_tokens)
                .cmp(&(a.input_tokens + a.output_tokens + a.thinking_tokens))
        });

        Ok(TokenUsageStatsRow {
            days: clamped_days,
            total_input_tokens: total_in,
            total_output_tokens: total_out,
            total_thinking_tokens: total_think,
            total_cached_read_tokens: total_cached_read,
            total_turns,
            estimated_cost_usd: (total_cost * 10000.0).round() / 10000.0,
            by_day: day_map.into_values().collect(),
            by_model,
            by_project,
            by_bot,
            earliest_cached_turn_at,
            acp_session_model_map,
        })
    }

    pub fn stats_quota_summary(&self, backend_id: Option<&str>) -> Result<QuotaSummaryStatsRow> {
        let now = now_ms();
        let cutoff_5h = now - 5 * 60 * 60 * 1000;
        let cutoff_24h = now - 24 * 60 * 60 * 1000;
        let cutoff_7d = now - 7 * 24 * 60 * 60 * 1000;
        let normalized_backend = backend_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let mut stmt = self.conn.prepare(
            "SELECT t.started_at, t.input_tokens, t.output_tokens, t.thinking_tokens,
                    t.cached_read_tokens,
                    COALESCE(s.model_id, 'default') AS model_id
             FROM turns t
             INNER JOIN sessions s ON s.id = t.session_id
             WHERE t.started_at >= ?1
               AND (?2 IS NULL OR COALESCE(NULLIF(TRIM(s.backend_id), ''), 'antigravity') = ?2)
             ORDER BY t.started_at ASC",
        )?;

        let mut w5 = QuotaWindowSummaryRow {
            window_hours: 5,
            input_tokens: 0,
            output_tokens: 0,
            thinking_tokens: 0,
            total_tokens: 0,
            turns: 0,
            estimated_cost_usd: 0.0,
            oldest_turn_at: None,
        };
        let mut w24 = QuotaWindowSummaryRow {
            window_hours: 24,
            input_tokens: 0,
            output_tokens: 0,
            thinking_tokens: 0,
            total_tokens: 0,
            turns: 0,
            estimated_cost_usd: 0.0,
            oldest_turn_at: None,
        };
        let mut w7 = QuotaWindowSummaryRow {
            window_hours: 168,
            input_tokens: 0,
            output_tokens: 0,
            thinking_tokens: 0,
            total_tokens: 0,
            turns: 0,
            estimated_cost_usd: 0.0,
            oldest_turn_at: None,
        };

        let mut group_map = std::collections::BTreeMap::<String, QuotaModelGroupUsageRow>::new();

        let rows = stmt.query_map(params![cutoff_7d, normalized_backend.as_deref()], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
            ))
        })?;

        let add_window = |w: &mut QuotaWindowSummaryRow,
                          started_at: i64,
                          inp: i64,
                          out: i64,
                          think: i64,
                          cost: f64| {
            w.input_tokens += inp;
            w.output_tokens += out;
            w.thinking_tokens += think;
            w.total_tokens += inp + out + think;
            w.turns += 1;
            w.estimated_cost_usd += cost;
            if w.oldest_turn_at.is_none() || started_at < w.oldest_turn_at.unwrap_or(i64::MAX) {
                w.oldest_turn_at = Some(started_at);
            }
        };

        for row in rows {
            let (started_at, inp, out, think, cached_read, model_id) = row?;
            let tokens = inp + out + think;
            let cost = estimate_token_cost_usd(&model_id, inp, out, think, cached_read);

            add_window(&mut w7, started_at, inp, out, think, cost);
            if started_at >= cutoff_24h {
                add_window(&mut w24, started_at, inp, out, think, cost);
            }
            if started_at >= cutoff_5h {
                add_window(&mut w5, started_at, inp, out, think, cost);
            }

            let (group_key, group_label) = classify_quota_model_group(&model_id);
            let entry = group_map
                .entry(group_key.to_string())
                .or_insert_with(|| QuotaModelGroupUsageRow {
                    group: group_key.to_string(),
                    label: group_label.to_string(),
                    tokens_5h: 0,
                    turns_5h: 0,
                    tokens_24h: 0,
                    turns_24h: 0,
                    tokens_7d: 0,
                    turns_7d: 0,
                    estimated_cost_7d_usd: 0.0,
                    last_used_at: None,
                });
            entry.tokens_7d += tokens;
            entry.turns_7d += 1;
            entry.estimated_cost_7d_usd += cost;
            if started_at >= cutoff_24h {
                entry.tokens_24h += tokens;
                entry.turns_24h += 1;
            }
            if started_at >= cutoff_5h {
                entry.tokens_5h += tokens;
                entry.turns_5h += 1;
            }
            if entry.last_used_at.is_none_or(|prev| started_at > prev) {
                entry.last_used_at = Some(started_at);
            }
        }

        w5.estimated_cost_usd = (w5.estimated_cost_usd * 10000.0).round() / 10000.0;
        w24.estimated_cost_usd = (w24.estimated_cost_usd * 10000.0).round() / 10000.0;
        w7.estimated_cost_usd = (w7.estimated_cost_usd * 10000.0).round() / 10000.0;

        let mut by_model_group: Vec<QuotaModelGroupUsageRow> = group_map
            .into_values()
            .map(|mut g| {
                g.estimated_cost_7d_usd = (g.estimated_cost_7d_usd * 10000.0).round() / 10000.0;
                g
            })
            .collect();
        by_model_group.sort_by(|a, b| {
            b.tokens_5h
                .cmp(&a.tokens_5h)
                .then_with(|| b.tokens_7d.cmp(&a.tokens_7d))
        });

        Ok(QuotaSummaryStatsRow {
            window_5h: w5,
            window_24h: w24,
            window_7d: w7,
            by_model_group,
            scoped_backend_id: normalized_backend,
        })
    }

}

fn classify_quota_model_group(model_id: &str) -> (&'static str, &'static str) {
    let lower = model_id.trim().to_lowercase();
    if lower.is_empty()
        || lower == "default"
        || lower.contains("gemini")
        || lower.contains("imagen")
        || lower.contains("veo")
    {
        return ("gemini", "Gemini");
    }
    if lower.contains("claude")
        || lower.contains("anthropic")
        || lower.contains("sonnet")
        || lower.contains("opus")
        || lower.contains("haiku")
    {
        return ("claude", "Claude");
    }
    if lower.contains("gpt")
        || lower.contains("openai")
        || lower.contains("codex")
        || lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4")
    {
        return ("gpt", "GPT");
    }
    ("other", "Other")
}

fn estimate_token_cost_usd(
    model_id: &str,
    input: i64,
    output: i64,
    thinking: i64,
    cached_read: i64,
) -> f64 {
    let lower = model_id.to_lowercase();
    let (in_per_m, cache_per_m, out_per_m) = if lower.contains("opus") {
        (15.0, 1.50, 75.0)
    } else if lower.contains("haiku") {
        (0.80, 0.08, 4.00)
    } else if lower.contains("claude") || lower.contains("sonnet") {
        (3.00, 0.30, 15.0)
    } else if lower.contains("flash-lite") || lower.contains("lite") || lower.contains("hydrogen") {
        (0.10, 0.025, 0.40)
    } else if lower.contains("flash") || lower.contains("argon") {
        (0.30, 0.075, 2.50)
    } else if lower.contains("gpt") || lower.contains("openai") {
        (2.50, 0.25, 10.0)
    } else {
        // Default Pro / Neon / Antigravity tier estimate
        (1.25, 0.125, 10.00)
    };
    let in_cost = (input.max(0) as f64 / 1_000_000.0) * in_per_m;
    let cache_cost = (cached_read.max(0) as f64 / 1_000_000.0) * cache_per_m;
    let out_cost = ((output.max(0) + thinking.max(0)) as f64 / 1_000_000.0) * out_per_m;
    in_cost + cache_cost + out_cost
}

