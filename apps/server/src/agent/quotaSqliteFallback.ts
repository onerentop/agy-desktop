import fs from "node:fs";
import path from "node:path";
import {
  classifyModelGroup,
  type QuotaModelGroupUsage,
  type QuotaSummaryStats,
  type QuotaWindowSummary,
} from "@agy-desktop/shared";

export function emptyQuotaSummary(backendId: string): QuotaSummaryStats {
  const emptyWindow = (windowHours: number): QuotaWindowSummary => ({
    windowHours,
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
    turns: 0,
    estimatedCostUsd: 0,
    oldestTurnAt: null,
  });
  return {
    window5h: emptyWindow(5),
    window24h: emptyWindow(24),
    window7d: emptyWindow(168),
    byModelGroup: [],
    scopedBackendId: backendId,
  };
}

export async function queryQuotaSummaryFromSqliteFallback(
  userDataDir: string,
  backendId: string,
): Promise<QuotaSummaryStats | null> {
  const dbPath = path.join(userDataDir, "data", "agy-desktop.sqlite");
  if (!fs.existsSync(dbPath)) {
    return null;
  }
  let db: {
    prepare: (sql: string) => { all: (...params: unknown[]) => Array<Record<string, unknown>> };
    close: () => void;
  } | null = null;
  try {
    const sqlite = (await import("node:sqlite")) as unknown as {
      DatabaseSync: new (
        filename: string,
        options?: { readOnly?: boolean; timeout?: number },
      ) => {
        prepare: (sql: string) => { all: (...params: unknown[]) => Array<Record<string, unknown>> };
        close: () => void;
      };
    };
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
    const now = Date.now();
    const cutoff5h = now - 5 * 60 * 60 * 1000;
    const cutoff24h = now - 24 * 60 * 60 * 1000;
    const cutoff7d = now - 7 * 24 * 60 * 60 * 1000;

    const rows = db
      .prepare(
        `SELECT t.started_at AS startedAt,
                t.input_tokens AS inputTokens,
                t.output_tokens AS outputTokens,
                t.thinking_tokens AS thinkingTokens,
                COALESCE(s.model_id, 'default') AS modelId
         FROM turns t
         INNER JOIN sessions s ON s.id = t.session_id
         WHERE t.started_at >= ?
           AND COALESCE(NULLIF(TRIM(s.backend_id), ''), 'antigravity') = ?
         ORDER BY t.started_at ASC`,
      )
      .all(cutoff7d, backendId);

    const result = emptyQuotaSummary(backendId);
    const groupMap = new Map<string, QuotaModelGroupUsage>();
    const groupLabels: Record<string, string> = {
      gemini: "Gemini",
      claude: "Claude",
      gpt: "GPT / Codex",
      other: "Other",
    };

    const addToWindow = (
      win: QuotaWindowSummary,
      startedAt: number,
      inp: number,
      out: number,
      think: number,
    ) => {
      win.inputTokens += inp;
      win.outputTokens += out;
      win.thinkingTokens += think;
      win.totalTokens += inp + out + think;
      win.turns += 1;
      if (win.oldestTurnAt === null || startedAt < win.oldestTurnAt) {
        win.oldestTurnAt = startedAt;
      }
    };

    for (const row of rows) {
      const startedAt = Number(row.startedAt ?? 0);
      const inp = Number(row.inputTokens ?? 0);
      const out = Number(row.outputTokens ?? 0);
      const think = Number(row.thinkingTokens ?? 0);
      const modelId = typeof row.modelId === "string" ? row.modelId : "default";
      const tokens = inp + out + think;

      addToWindow(result.window7d, startedAt, inp, out, think);
      if (startedAt >= cutoff24h) addToWindow(result.window24h, startedAt, inp, out, think);
      if (startedAt >= cutoff5h) addToWindow(result.window5h, startedAt, inp, out, think);

      const group = classifyModelGroup(modelId);
      let entry = groupMap.get(group);
      if (!entry) {
        entry = {
          group,
          label: groupLabels[group] ?? "Other",
          tokens5h: 0,
          turns5h: 0,
          tokens24h: 0,
          turns24h: 0,
          tokens7d: 0,
          turns7d: 0,
          estimatedCost7dUsd: 0,
          lastUsedAt: null,
        };
        groupMap.set(group, entry);
      }
      entry.tokens7d += tokens;
      entry.turns7d += 1;
      if (startedAt >= cutoff24h) {
        entry.tokens24h += tokens;
        entry.turns24h += 1;
      }
      if (startedAt >= cutoff5h) {
        entry.tokens5h += tokens;
        entry.turns5h += 1;
      }
      if (entry.lastUsedAt === null || startedAt > entry.lastUsedAt) {
        entry.lastUsedAt = startedAt;
      }
    }

    result.byModelGroup = Array.from(groupMap.values()).sort(
      (a, b) => b.tokens5h - a.tokens5h || b.tokens7d - a.tokens7d,
    );
    return result;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close error
    }
  }
}
