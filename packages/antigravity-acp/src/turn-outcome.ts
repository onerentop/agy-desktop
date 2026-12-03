import fs from "node:fs";
import path from "node:path";
import type { AgyProfile } from "./profile.ts";

// CORTEX_STEP_TYPE_ERROR_MESSAGE & CORTEX_STEP_TYPE_PLANNER_RESPONSE in Antigravity's native trajectory DB.
const ERROR_STEP_TYPE = 17;
const PLANNER_RESPONSE_STEP_TYPE = 15;
const MAX_ERROR_PAYLOAD_BYTES = 16_384;
const NATIVE_SESSION_ID = /^[\w-]+$/;

const API_ERROR =
  /Error (\d{3}), Message: ((?:(?!, Status: |Error \d{3}, Message: ).)+), Status: ([A-Z_]+|\d{3}[^,\n]*)/s;
const STATUS_ERROR = /(?<![A-Z_])([A-Z_]+) \(code (\d{3})\): ([^\r\n]+)/u;
const ERROR_JSON_START = /\{\s*"error"\s*:/g;
const QUOTA_EXHAUSTED = /\breason:QUOTA_EXHAUSTED\b/;
const INVALID_THINKING_SIGNATURE =
  /\bmessages\.\d+\.content\.\d+(?:\.thinking\.signature: Field required|: Invalid `signature` in `thinking` block)/;
const RESET_TIMESTAMP = /\bquotaResetTimeStamp:([^\s\],;]+)/;
const RESET_DELAY = /\bquotaResetDelay:((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?=[\s\],;]|$)/;
const RETRY_DELAY = /\bretryDelay:((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?=[\s\],;]|$)/;
const RESETS_IN = /\bResets in ((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?!\w|\.\d)/;
const GO_DURATION_PART = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|h|m|s)/g;

const GO_DURATION_UNIT_MS: Record<string, number> = {
  ns: 1e-6,
  us: 1e-3,
  µs: 1e-3,
  μs: 1e-3,
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
};

export interface AntigravityTurnFailure {
  kind: "validation_required" | "quota_exhausted" | "invalid_thinking_signature" | "upstream_error";
  message: string;
  statusCode?: number;
  resetAt?: string;
  validationUrl?: string;
  reachedModel: boolean;
}

const OUT_OF_CREDIT_PHRASES = [
  "ai credits balance is too low",
  "credit balance is too low",
  "insufficient balance",
  "insufficient_quota",
  "exceeded your current quota",
  "quota_exhausted",
  "resource_exhausted",
  "http 402",
] as const;

/**
 * Detects whether an upstream error text or HTTP status code represents an out-of-credit /
 * quota-exhausted refusal so the UI can offer one-click profile switching.
 */
export function isOutOfCreditErrorText(text: string, statusCode?: number): boolean {
  if (statusCode === 402) return true;
  if (!text) return false;
  const lower = text.toLowerCase();
  return OUT_OF_CREDIT_PHRASES.some((phrase) => lower.includes(phrase));
}

export function parseGoDurationMs(raw: string): number {
  let total = 0;
  for (const [, amount, unit] of raw.matchAll(GO_DURATION_PART)) {
    const num = Number(amount);
    const mult = unit ? (GO_DURATION_UNIT_MS[unit] ?? 0) : 0;
    if (Number.isFinite(num) && mult > 0) {
      total += num * mult;
    }
  }
  return Math.round(total);
}

export function extractQuotaResetAt(text: string, nowMs = Date.now()): string | undefined {
  const ts = RESET_TIMESTAMP.exec(text)?.[1];
  if (ts) {
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  const delayRaw =
    RESET_DELAY.exec(text)?.[1] ?? RETRY_DELAY.exec(text)?.[1] ?? RESETS_IN.exec(text)?.[1];
  if (!delayRaw) return undefined;
  const delayMs = parseGoDurationMs(delayRaw);
  return delayMs > 0 ? new Date(nowMs + delayMs).toISOString() : undefined;
}

function balancedJsonObject(text: string, start: number): string | undefined {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return undefined;
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function extractValidationUrl(text: string): string | undefined {
  for (const match of text.matchAll(ERROR_JSON_START)) {
    if (match.index === undefined) continue;
    const rawJson = balancedJsonObject(text, match.index);
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson) as {
        error?: { code?: number; status?: string; details?: Array<Record<string, unknown>> };
      };
      if (parsed.error?.code !== 403 || parsed.error?.status !== "PERMISSION_DENIED") continue;
      for (const detail of parsed.error.details ?? []) {
        if (
          detail?.["@type"] === "type.googleapis.com/google.rpc.ErrorInfo" &&
          detail?.domain === "cloudcode-pa.googleapis.com" &&
          detail?.reason === "VALIDATION_REQUIRED"
        ) {
          const meta = detail.metadata as Record<string, unknown> | undefined;
          const rawUrl = typeof meta?.validation_url === "string" ? meta.validation_url.trim() : "";
          return rawUrl && isSafeHttpsUrl(rawUrl) ? rawUrl : "";
        }
      }
    } catch {
      // ignore malformed embedded JSON
    }
  }
  return undefined;
}

/**
 * Parses raw UTF-8 text from an Antigravity `CORTEX_STEP_TYPE_ERROR_MESSAGE` (step_type = 17)
 * payload into a structured, user-actionable turn failure (aligned with T3 Code's AntigravityTurnOutcome).
 */
export function parseNativeErrorStepPayload(
  rawText: string,
  reachedModel: boolean,
  nowMs = Date.now(),
): AntigravityTurnFailure | null {
  const text = rawText.trim();
  if (!text) return null;

  const validationUrl = extractValidationUrl(text);
  if (validationUrl !== undefined) {
    return {
      kind: "validation_required",
      statusCode: 403,
      validationUrl: validationUrl || undefined,
      reachedModel,
      message: validationUrl
        ? `Google 账号需要安全验证后才能继续使用 Antigravity，请打开验证链接：${validationUrl}`
        : "Google 账号需要安全验证后才能继续使用 Antigravity（HTTP 403 VALIDATION_REQUIRED）。",
    };
  }

  if (INVALID_THINKING_SIGNATURE.test(text)) {
    return {
      kind: "invalid_thinking_signature",
      statusCode: 400,
      reachedModel,
      message:
        "当前会话历史中的思维链签名校验失败（Invalid thinking signature），建议新建会话或切换模型后重试。",
    };
  }

  const resetAt = extractQuotaResetAt(text, nowMs);
  if (
    QUOTA_EXHAUSTED.test(text) ||
    isOutOfCreditErrorText(text) ||
    (resetAt && /429|RESOURCE_EXHAUSTED|quota/i.test(text))
  ) {
    const is402 = /\b402\b/.test(text) || /credits balance is too low/i.test(text);
    const resetHint = resetAt ? `（预计重置时间：${new Date(resetAt).toLocaleString()}）` : "";
    return {
      kind: "quota_exhausted",
      statusCode: is402 ? 402 : 429,
      resetAt,
      reachedModel,
      message: `当前模型配额已耗尽（HTTP ${is402 ? 402 : 429} QUOTA_EXHAUSTED）${resetHint}，请切换账号或模型后重试。`,
    };
  }

  const apiMatch = API_ERROR.exec(text);
  if (apiMatch) {
    const code = Number.parseInt(apiMatch[1] ?? "", 10);
    const msg = (apiMatch[2] ?? "").trim();
    const status = (apiMatch[3] ?? "").trim();
    return {
      kind: code === 429 ? "quota_exhausted" : "upstream_error",
      statusCode: Number.isFinite(code) ? code : undefined,
      resetAt,
      reachedModel,
      message: `上游模型返回错误 (${status || code}): ${msg}`,
    };
  }

  const statusMatch = STATUS_ERROR.exec(text);
  if (statusMatch) {
    const status = (statusMatch[1] ?? "").trim();
    const code = Number.parseInt(statusMatch[2] ?? "", 10);
    const msg = (statusMatch[3] ?? "").trim();
    return {
      kind: code === 429 ? "quota_exhausted" : "upstream_error",
      statusCode: Number.isFinite(code) ? code : undefined,
      resetAt,
      reachedModel,
      message: `上游模型返回错误 (${status} ${code}): ${msg}`,
    };
  }

  return null;
}

type NodeSqliteModule = {
  DatabaseSync: new (
    path: string,
    options?: { readOnly?: boolean; timeout?: number },
  ) => {
    exec: (sql: string) => void;
    prepare: (sql: string) => {
      get: (...params: unknown[]) => Record<string, unknown> | undefined;
    };
    close: () => void;
  };
};

let sqliteModulePromise: Promise<NodeSqliteModule | null> | null = null;

async function loadNodeSqlite(): Promise<NodeSqliteModule | null> {
  if (!sqliteModulePromise) {
    sqliteModulePromise = import("node:sqlite")
      .then((mod) => mod as unknown as NodeSqliteModule)
      .catch(() => null);
  }
  return await sqliteModulePromise;
}

function resolveNativeSessionDbPath(
  profile: AgyProfile,
  acpSessionId: string | null | undefined,
): string | null {
  if (!acpSessionId || !NATIVE_SESSION_ID.test(acpSessionId)) return null;
  const dbPath = path.join(profile.acpDir, "conversations", `${acpSessionId}.db`);
  if (!fs.existsSync(dbPath)) return null;
  return dbPath;
}

export async function readLastNativeStepIndex(
  profile: AgyProfile,
  acpSessionId: string | null | undefined,
): Promise<number> {
  const dbPath = resolveNativeSessionDbPath(profile, acpSessionId);
  if (!dbPath) return -1;
  const sqlite = await loadNodeSqlite();
  if (!sqlite) return -1;
  let db: InstanceType<NodeSqliteModule["DatabaseSync"]> | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
    try {
      db.exec("PRAGMA busy_timeout = 1000");
    } catch {
      // Read-only SQLite handles may reject PRAGMA writes on locked WAL files; constructor timeout still applies.
    }
    const hasSteps = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'steps'")
      .get();
    if (!hasSteps) return -1;
    const row = db.prepare("SELECT max(idx) AS idx FROM steps").get();
    return typeof row?.idx === "number" ? row.idx : -1;
  } catch {
    return -1;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

export async function inspectNativeTurnOutcome(
  profile: AgyProfile,
  acpSessionId: string | null | undefined,
  afterStepIdx: number,
  nowMs = Date.now(),
): Promise<AntigravityTurnFailure | null> {
  const dbPath = resolveNativeSessionDbPath(profile, acpSessionId);
  if (!dbPath) return null;
  const sqlite = await loadNodeSqlite();
  if (!sqlite) return null;
  let db: InstanceType<NodeSqliteModule["DatabaseSync"]> | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
    try {
      db.exec("PRAGMA busy_timeout = 1000");
    } catch {
      // Read-only SQLite handles may reject PRAGMA writes on locked WAL files; constructor timeout still applies.
    }
    const hasSteps = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'steps'")
      .get();
    if (!hasSteps) return null;
    const row = db
      .prepare(
        "SELECT step_type AS type, substr(step_payload, 1, ?) AS payload FROM steps WHERE idx > ? ORDER BY idx DESC LIMIT 1",
      )
      .get(MAX_ERROR_PAYLOAD_BYTES, afterStepIdx);
    if (typeof row?.type !== "number" || row.type !== ERROR_STEP_TYPE) {
      return null;
    }
    const reachedModel =
      db
        .prepare("SELECT 1 FROM steps WHERE idx > ? AND step_type = ? LIMIT 1")
        .get(afterStepIdx, PLANNER_RESPONSE_STEP_TYPE) !== undefined;
    const payload = row.payload;
    const rawText =
      payload instanceof Uint8Array
        ? Buffer.from(payload).toString("utf8")
        : typeof payload === "string"
          ? payload
          : "";
    return parseNativeErrorStepPayload(rawText, reachedModel, nowMs);
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}
