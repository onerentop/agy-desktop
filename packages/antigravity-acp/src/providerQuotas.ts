import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AgentBackendConfig,
  OfficialQuotaBucket,
  OfficialQuotaGroup,
  OfficialQuotaSnapshot,
  QuotaStatus,
} from "@agy-desktop/shared";
import {
  CLAUDE_QUOTA_429_COOLDOWN_MS,
  CLAUDE_QUOTA_CACHE_TTL_MS,
  fetchClaudeOAuthQuota,
  formatClaudeSubscriptionTierName,
  resolveClaudeOAuthCredentials,
} from "./claudeQuota.ts";

export const CODEX_WHAM_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
export const GEMINI_CLI_QUOTA_URL =
  "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota";
export const COPILOT_INTERNAL_USER_URL = "https://api.github.com/copilot_internal/user";
export const COPILOT_INTERNAL_TOKEN_URL = "https://api.github.com/copilot_internal/v2/token";
export const OPENCODE_GO_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
export const KIRO_US_EAST_URL = "https://codewhisperer.us-east-1.amazonaws.com/";
export const KIRO_EU_CENTRAL_URL = "https://q.eu-central-1.amazonaws.com/";

export const DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS = 5 * 60_000;
export const DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS = 5 * 60_000;
const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

export type OfficialQuotaSourceId = NonNullable<QuotaStatus["officialQuotaSource"]>;

export interface ProviderQuotaCapabilityProbe {
  supportsOfficialQuota: boolean;
  source: OfficialQuotaSourceId;
  credentialSource: string;
  tierName: string | null;
  authMode: "oauth" | "api-key" | "expired" | "missing" | "unsupported";
  notice: string | null;
  cacheTtlMs: number;
  minForceRefreshMs: number;
}

export interface ProviderQuotaFetchResult {
  ok: boolean;
  source: OfficialQuotaSourceId;
  snapshot: OfficialQuotaSnapshot | null;
  tierName: string | null;
  rateLimited?: boolean;
  retryAfterMs?: number;
  authExpired?: boolean;
  error?: string;
}

export interface ProviderQuotaContext {
  backendConfig: AgentBackendConfig;
  profilesRootDir?: string | null;
  baseEnv?: NodeJS.ProcessEnv;
  homeDir?: string;
  platform?: NodeJS.Platform;
  nowMs?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function safeShadowSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "backend";
}

function resolveShadowBaseDir(
  backendConfig: AgentBackendConfig,
  profilesRootDir?: string | null,
): string {
  const customShadow = backendConfig.shadowHomeDir?.trim();
  if (customShadow) return path.resolve(customShadow);
  const root = profilesRootDir?.trim() || path.join(os.tmpdir(), "agy-backend-profiles");
  return path.join(path.resolve(root), safeShadowSlug(backendConfig.id));
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
}

function parseTimestampToIso(raw: unknown, nowMs = Date.now()): string | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      const ms = num < 1e12 ? num * 1000 : num;
      return new Date(ms).toISOString();
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return new Date(parsed).toISOString();
    }
  }
  return null;
}

function parseRelativeResetSeconds(seconds: unknown, nowMs = Date.now()): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(nowMs + Math.round(seconds * 1000)).toISOString();
}

function parseRetryAfterMs(headerVal: string | null): number {
  if (!headerVal?.trim()) return 0;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000);
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return 0;
}

function readJsonFileSafe(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl?: typeof fetch,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const fetchFn = fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("当前运行环境不支持 fetch，无法查询远端额度。");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 1. OpenAI Codex (`chatgpt.com/backend-api/wham/usage`)
// ---------------------------------------------------------------------------

interface CodexCredentialResolution {
  mode: "oauth" | "api-key" | "missing";
  accessToken?: string;
  accountId?: string | null;
  credentialSource: string;
  notice?: string;
}

export function resolveCodexCredentials(ctx: ProviderQuotaContext): CodexCredentialResolution {
  const { backendConfig } = ctx;
  const baseEnv = ctx.baseEnv ?? process.env;
  const homeDir = ctx.homeDir ?? os.homedir();
  const cfgEnv = backendConfig.env ?? {};
  const isShadow = backendConfig.isolationMode === "shadow";

  const codexHome = isShadow
    ? resolveShadowBaseDir(backendConfig, ctx.profilesRootDir)
    : cfgEnv.CODEX_HOME?.trim() || baseEnv.CODEX_HOME?.trim() || path.join(homeDir, ".codex");

  const authPath = path.join(codexHome, "auth.json");
  const authObj = readJsonFileSafe(authPath);
  const tokensObj =
    authObj?.tokens && typeof authObj.tokens === "object"
      ? (authObj.tokens as Record<string, unknown>)
      : null;

  const accessToken =
    (typeof tokensObj?.access_token === "string" && tokensObj.access_token.trim()) ||
    (typeof authObj?.access_token === "string" && authObj.access_token.trim()) ||
    "";
  const accountId =
    (typeof tokensObj?.account_id === "string" && tokensObj.account_id.trim()) ||
    (typeof authObj?.account_id === "string" && authObj.account_id.trim()) ||
    null;

  if (accessToken) {
    return {
      mode: "oauth",
      accessToken,
      accountId,
      credentialSource: "auth.json",
    };
  }

  const hasApiKey = Boolean(
    cfgEnv.OPENAI_API_KEY?.trim() ||
      (!isShadow && baseEnv.OPENAI_API_KEY?.trim()) ||
      (typeof authObj?.OPENAI_API_KEY === "string" && authObj.OPENAI_API_KEY.trim()),
  );
  if (hasApiKey) {
    return {
      mode: "api-key",
      credentialSource: "OPENAI_API_KEY",
      notice: "当前 Codex 使用 OpenAI API Key 按量计费（无 ChatGPT 5h/周订阅窗口），以下展示本地 Token 统计。",
    };
  }

  return {
    mode: "missing",
    credentialSource: "none",
    notice: `未在 ${codexHome} 找到 Codex OAuth 凭据 (auth.json)，请先运行 codex login 或在设置中登录。`,
  };
}

function formatCodexPlanTier(planType: unknown): string | null {
  if (typeof planType !== "string" || !planType.trim()) return null;
  const p = planType.trim().toLowerCase();
  if (p === "pro") return "ChatGPT Pro";
  if (p === "plus") return "ChatGPT Plus";
  if (p === "team") return "ChatGPT Team";
  if (p === "enterprise") return "ChatGPT Enterprise";
  if (p === "free") return "ChatGPT Free";
  return `ChatGPT ${planType.trim()}`;
}

export function parseCodexWhamUsagePayload(
  payload: unknown,
  options?: { fetchedAt?: number; profileSlug?: string | null },
): { snapshot: OfficialQuotaSnapshot | null; tierName: string | null } {
  if (!payload || typeof payload !== "object") return { snapshot: null, tierName: null };
  const obj = payload as Record<string, unknown>;
  const nowMs = options?.fetchedAt ?? Date.now();
  const tierName = formatCodexPlanTier(obj.plan_type);
  const groups: OfficialQuotaGroup[] = [];

  const toCodexBucket = (
    rawWin: unknown,
    id: string,
    defaultWindow: "5h" | "weekly",
    defaultName: string,
  ): OfficialQuotaBucket | null => {
    if (!rawWin || typeof rawWin !== "object") return null;
    const win = rawWin as Record<string, unknown>;
    if (typeof win.used_percent !== "number" || !Number.isFinite(win.used_percent)) return null;
    const remainingFraction = clamp01(1 - win.used_percent / 100);
    const limitSecs =
      typeof win.limit_window_seconds === "number" ? win.limit_window_seconds : null;
    const windowTag =
      limitSecs !== null && limitSecs >= 5 * 86_400
        ? "weekly"
        : limitSecs !== null && limitSecs <= 24 * 3_600
          ? "5h"
          : defaultWindow;
    const resetTime =
      parseTimestampToIso(win.reset_at, nowMs) ??
      parseRelativeResetSeconds(win.reset_after_seconds, nowMs);
    return {
      id,
      name: defaultName,
      window: windowTag,
      remainingFraction,
      resetTime,
    };
  };

  if (obj.rate_limit && typeof obj.rate_limit === "object") {
    const rl = obj.rate_limit as Record<string, unknown>;
    const buckets: OfficialQuotaBucket[] = [];
    const primary = toCodexBucket(rl.primary_window, "codex-5h", "5h", "5h Window");
    if (primary) buckets.push(primary);
    const secondary = toCodexBucket(rl.secondary_window, "codex-7d", "weekly", "7d Weekly");
    if (secondary) buckets.push(secondary);
    if (buckets.length > 0) {
      groups.push({
        name: tierName ? `${tierName} (Codex)` : "Codex Subscription",
        description: "OpenAI Codex rolling session and weekly limits",
        buckets,
      });
    }
  }

  if (Array.isArray(obj.additional_rate_limits)) {
    for (const item of obj.additional_rate_limits) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const title =
        (typeof rec.title === "string" && rec.title.trim()) ||
        (typeof rec.limit_name === "string" && rec.limit_name.trim()) ||
        (typeof rec.id === "string" && rec.id.trim()) ||
        "Additional Limit";
      const buckets: OfficialQuotaBucket[] = [];
      const p = toCodexBucket(rec.primary_window, `codex-add-${title}-5h`, "5h", "5h Window");
      if (p) buckets.push(p);
      const s = toCodexBucket(rec.secondary_window, `codex-add-${title}-7d`, "weekly", "7d Weekly");
      if (s) buckets.push(s);
      if (buckets.length > 0) {
        groups.push({ name: title, buckets });
      }
    }
  }

  if (groups.length === 0) return { snapshot: null, tierName };
  return {
    tierName,
    snapshot: {
      description: "Codex OAuth Usage",
      groups,
      fetchedAt: nowMs,
      profileSlug: options?.profileSlug ?? null,
    },
  };
}

export async function fetchCodexWhamQuota(options: {
  accessToken: string;
  accountId?: string | null;
  profileSlug?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<ProviderQuotaFetchResult> {
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.accessToken}`,
      Accept: "application/json",
      "User-Agent": "codex-cli",
    };
    if (options.accountId?.trim()) {
      headers["ChatGPT-Account-Id"] = options.accountId.trim();
    }
    const res = await fetchWithTimeout(
      CODEX_WHAM_USAGE_URL,
      { method: "GET", headers },
      options.fetchImpl,
      options.timeoutMs,
    );
    if (res.status === 429) {
      return {
        ok: false,
        source: "codex-oauth",
        snapshot: null,
        tierName: null,
        rateLimited: true,
        retryAfterMs: Math.max(
          DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
          parseRetryAfterMs(res.headers?.get?.("retry-after") ?? null),
        ),
        error: "OpenAI Codex 额度接口触发频率限制 (HTTP 429)，已自动进入冷却期。",
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        source: "codex-oauth",
        snapshot: null,
        tierName: null,
        authExpired: true,
        error: `Codex OAuth 令牌无效或已过期 (HTTP ${res.status})，请重新运行 codex login。`,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        source: "codex-oauth",
        snapshot: null,
        tierName: null,
        error: `查询 Codex 额度失败 (HTTP ${res.status})`,
      };
    }
    const payload = (await res.json()) as unknown;
    const { snapshot, tierName } = parseCodexWhamUsagePayload(payload, {
      fetchedAt: options.nowMs ?? Date.now(),
      profileSlug: options.profileSlug,
    });
    if (!snapshot) {
      return {
        ok: false,
        source: "codex-oauth",
        snapshot: null,
        tierName,
        error: "Codex 接口返回数据中未包含有效的速率窗口信息。",
      };
    }
    return { ok: true, source: "codex-oauth", snapshot, tierName };
  } catch (err) {
    return {
      ok: false,
      source: "codex-oauth",
      snapshot: null,
      tierName: null,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "查询 Codex 额度超时 (10s)，请检查网络或代理设置。"
          : err instanceof Error
            ? err.message
            : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// 2. Gemini CLI (`cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota`)
// ---------------------------------------------------------------------------

interface GeminiCliCredentialResolution {
  mode: "oauth" | "api-key" | "expired" | "missing";
  accessToken?: string;
  project?: string | null;
  credentialSource: string;
  notice?: string;
}

export function resolveGeminiCliCredentials(ctx: ProviderQuotaContext): GeminiCliCredentialResolution {
  const { backendConfig } = ctx;
  const baseEnv = ctx.baseEnv ?? process.env;
  const homeDir = ctx.homeDir ?? os.homedir();
  const nowMs = ctx.nowMs ?? Date.now();
  const cfgEnv = backendConfig.env ?? {};
  const isShadow = backendConfig.isolationMode === "shadow";

  const hasApiKey = Boolean(
    cfgEnv.GEMINI_API_KEY?.trim() ||
      cfgEnv.GOOGLE_API_KEY?.trim() ||
      (!isShadow && (baseEnv.GEMINI_API_KEY?.trim() || baseEnv.GOOGLE_API_KEY?.trim())),
  );
  if (hasApiKey) {
    return {
      mode: "api-key",
      credentialSource: "GEMINI_API_KEY",
      notice: "当前 Gemini CLI 使用 API Key 按量模式（遵循 Google AI Studio RPM/RPD 限制），以下展示本地 Token 统计。",
    };
  }

  const geminiDir = isShadow
    ? path.join(resolveShadowBaseDir(backendConfig, ctx.profilesRootDir), ".gemini")
    : path.join(
        cfgEnv.GEMINI_CLI_HOME?.trim() || baseEnv.GEMINI_CLI_HOME?.trim() || homeDir,
        ".gemini",
      );
  const credsPath = path.join(geminiDir, "oauth_creds.json");
  const credsObj = readJsonFileSafe(credsPath);
  const accessToken =
    typeof credsObj?.access_token === "string" ? credsObj.access_token.trim() : "";

  if (!accessToken) {
    return {
      mode: "missing",
      credentialSource: "none",
      notice: `未在 ${geminiDir} 找到 Gemini CLI OAuth 凭据 (oauth_creds.json)，请先登录 Gemini CLI。`,
    };
  }

  const expiryRaw = credsObj?.expiry_date;
  const expiryMs =
    typeof expiryRaw === "number" && Number.isFinite(expiryRaw)
      ? expiryRaw < 1e12
        ? expiryRaw * 1000
        : expiryRaw
      : null;
  if (expiryMs !== null && expiryMs < nowMs - 60_000) {
    return {
      mode: "expired",
      credentialSource: "oauth_creds.json",
      notice: "Gemini CLI 本地 OAuth 令牌已过期，请先发起一次对话或重新登录刷新凭据。",
    };
  }

  const project =
    cfgEnv.GOOGLE_CLOUD_PROJECT?.trim() ||
    (!isShadow ? baseEnv.GOOGLE_CLOUD_PROJECT?.trim() : undefined) ||
    null;

  return {
    mode: "oauth",
    accessToken,
    project,
    credentialSource: "oauth_creds.json",
  };
}

export function parseGeminiCliQuotaPayload(
  payload: unknown,
  options?: { fetchedAt?: number; profileSlug?: string | null },
): OfficialQuotaSnapshot | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const nowMs = options?.fetchedAt ?? Date.now();
  const groups: OfficialQuotaGroup[] = [];

  // Variant A: grouped response `{ groups: [{ displayName, buckets: [...] }] }`
  if (Array.isArray(obj.groups)) {
    for (const rawGroup of obj.groups) {
      if (!rawGroup || typeof rawGroup !== "object") continue;
      const g = rawGroup as Record<string, unknown>;
      const rawBuckets = Array.isArray(g.buckets) ? g.buckets : [];
      const buckets: OfficialQuotaBucket[] = [];
      for (const rawB of rawBuckets) {
        if (!rawB || typeof rawB !== "object") continue;
        const b = rawB as Record<string, unknown>;
        if (typeof b.remainingFraction !== "number" || !Number.isFinite(b.remainingFraction)) {
          continue;
        }
        const win =
          typeof b.window === "string" && b.window.trim() ? b.window.trim() : "daily";
        const modelName =
          typeof b.modelId === "string" && b.modelId.trim() ? b.modelId.trim() : win;
        buckets.push({
          id: typeof b.bucketId === "string" ? b.bucketId : `gem-${modelName}-${win}`,
          name: modelName,
          window: win,
          remainingFraction: clamp01(b.remainingFraction),
          resetTime: parseTimestampToIso(b.resetTime, nowMs),
        });
      }
      if (buckets.length > 0) {
        groups.push({
          name:
            (typeof g.displayName === "string" && g.displayName.trim()) ||
            (typeof g.name === "string" && g.name.trim()) ||
            "Gemini Quota",
          buckets,
        });
      }
    }
  }

  // Variant B: flat `{ buckets: [{ modelId, remainingFraction, resetTime }] }`
  if (groups.length === 0 && Array.isArray(obj.buckets)) {
    const proBuckets: OfficialQuotaBucket[] = [];
    const flashBuckets: OfficialQuotaBucket[] = [];
    const otherBuckets: OfficialQuotaBucket[] = [];
    const seen = new Set<string>();

    for (const rawB of obj.buckets) {
      if (!rawB || typeof rawB !== "object") continue;
      const b = rawB as Record<string, unknown>;
      if (typeof b.remainingFraction !== "number" || !Number.isFinite(b.remainingFraction)) {
        continue;
      }
      const modelId =
        typeof b.modelId === "string" && b.modelId.trim() ? b.modelId.trim() : "gemini";
      const key = `${modelId}::${String(b.tokenType ?? "")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const bucket: OfficialQuotaBucket = {
        id: `gem-cli-${modelId}`,
        name: modelId,
        window: "daily",
        remainingFraction: clamp01(b.remainingFraction),
        resetTime: parseTimestampToIso(b.resetTime, nowMs),
      };
      if (/flash/i.test(modelId)) {
        flashBuckets.push(bucket);
      } else if (/pro/i.test(modelId)) {
        proBuckets.push(bucket);
      } else {
        otherBuckets.push(bucket);
      }
    }

    const pickLowest = (arr: OfficialQuotaBucket[]): OfficialQuotaBucket | null => {
      if (arr.length === 0) return null;
      return arr.reduce((min, cur) =>
        cur.remainingFraction < min.remainingFraction ? cur : min,
      );
    };

    const lowestPro = pickLowest(proBuckets);
    if (lowestPro) {
      groups.push({
        name: "Gemini Pro",
        models: proBuckets.map((b) => b.name),
        buckets: [{ ...lowestPro, id: "gem-cli-pro", name: "Daily Quota", window: "daily" }],
      });
    }
    const lowestFlash = pickLowest(flashBuckets);
    if (lowestFlash) {
      groups.push({
        name: "Gemini Flash",
        models: flashBuckets.map((b) => b.name),
        buckets: [{ ...lowestFlash, id: "gem-cli-flash", name: "Daily Quota", window: "daily" }],
      });
    }
    const lowestOther = pickLowest(otherBuckets);
    if (lowestOther) {
      groups.push({
        name: "Gemini Models",
        models: otherBuckets.map((b) => b.name),
        buckets: [{ ...lowestOther, id: "gem-cli-other", name: "Daily Quota", window: "daily" }],
      });
    }
  }

  if (groups.length === 0) return null;
  return {
    description: "Gemini CLI Quota",
    groups,
    fetchedAt: nowMs,
    profileSlug: options?.profileSlug ?? null,
  };
}

export async function fetchGeminiCliQuota(options: {
  accessToken: string;
  project?: string | null;
  profileSlug?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<ProviderQuotaFetchResult> {
  try {
    const body = options.project?.trim() ? { project: options.project.trim() } : {};
    const res = await fetchWithTimeout(
      GEMINI_CLI_QUOTA_URL,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
      options.fetchImpl,
      options.timeoutMs,
    );
    if (res.status === 429) {
      return {
        ok: false,
        source: "gemini-oauth",
        snapshot: null,
        tierName: null,
        rateLimited: true,
        retryAfterMs: Math.max(
          DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
          parseRetryAfterMs(res.headers?.get?.("retry-after") ?? null),
        ),
        error: "Gemini CLI 额度接口触发频率限制 (HTTP 429)，已自动冷却。",
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        source: "gemini-oauth",
        snapshot: null,
        tierName: null,
        authExpired: true,
        error: `Gemini CLI OAuth 令牌无权限或已过期 (HTTP ${res.status})，请重新登录 Gemini CLI。`,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        source: "gemini-oauth",
        snapshot: null,
        tierName: null,
        error: `查询 Gemini CLI 额度失败 (HTTP ${res.status})`,
      };
    }
    const payload = (await res.json()) as unknown;
    const snapshot = parseGeminiCliQuotaPayload(payload, {
      fetchedAt: options.nowMs ?? Date.now(),
      profileSlug: options.profileSlug,
    });
    if (!snapshot) {
      return {
        ok: false,
        source: "gemini-oauth",
        snapshot: null,
        tierName: null,
        error: "Gemini CLI 额度接口未返回有效的模型配额桶。",
      };
    }
    return { ok: true, source: "gemini-oauth", snapshot, tierName: "Gemini Code Assist" };
  } catch (err) {
    return {
      ok: false,
      source: "gemini-oauth",
      snapshot: null,
      tierName: null,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "查询 Gemini CLI 额度超时 (10s)。"
          : err instanceof Error
            ? err.message
            : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// 3. GitHub Copilot (`api.github.com/copilot_internal/user`)
// ---------------------------------------------------------------------------

interface CopilotCredentialResolution {
  mode: "oauth" | "missing";
  oauthToken?: string;
  oauthTokens?: string[];
  credentialSource: string;
  notice?: string;
}

function extractCopilotTokensFromObject(obj: Record<string, unknown> | null): string[] {
  if (!obj) return [];
  const tokens: string[] = [];
  const pushUnique = (tok: string) => {
    const trimmed = tok.trim();
    if (trimmed && !tokens.includes(trimmed)) {
      tokens.push(trimmed);
    }
  };
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val === "string" && (key === "oauth_token" || key === "token") && val.trim()) {
      pushUnique(val);
    }
    if (val && typeof val === "object") {
      const rec = val as Record<string, unknown>;
      if (typeof rec.oauth_token === "string" && rec.oauth_token.trim()) {
        pushUnique(rec.oauth_token);
      }
      if (typeof rec.token === "string" && rec.token.trim() && key.toLowerCase().includes("github")) {
        pushUnique(rec.token);
      }
    }
  }
  return tokens;
}

export function resolveCopilotCredentials(ctx: ProviderQuotaContext): CopilotCredentialResolution {
  const { backendConfig } = ctx;
  const baseEnv = ctx.baseEnv ?? process.env;
  const homeDir = ctx.homeDir ?? os.homedir();
  const cfgEnv = backendConfig.env ?? {};
  const isShadow = backendConfig.isolationMode === "shadow";

  const collectedTokens: string[] = [];
  const sources: string[] = [];
  const addTokens = (toks: string[], sourceLabel: string) => {
    let added = false;
    for (const tok of toks) {
      const trimmed = tok.trim();
      if (trimmed && !collectedTokens.includes(trimmed)) {
        collectedTokens.push(trimmed);
        added = true;
      }
    }
    if (added && !sources.includes(sourceLabel)) {
      sources.push(sourceLabel);
    }
  };

  const envToken =
    cfgEnv.COPILOT_GITHUB_TOKEN?.trim() ||
    cfgEnv.GH_TOKEN?.trim() ||
    cfgEnv.GITHUB_TOKEN?.trim() ||
    (!isShadow
      ? baseEnv.COPILOT_GITHUB_TOKEN?.trim() ||
        baseEnv.GH_TOKEN?.trim() ||
        baseEnv.GITHUB_TOKEN?.trim()
      : "");
  if (envToken) {
    addTokens([envToken], "GitHub Token (env)");
  }

  const candidates: string[] = [];
  if (isShadow) {
    const shadowBase = resolveShadowBaseDir(backendConfig, ctx.profilesRootDir);
    candidates.push(
      path.join(shadowBase, "apps.json"),
      path.join(shadowBase, "hosts.json"),
      path.join(shadowBase, "config.json"),
    );
  } else {
    const localAppData = baseEnv.LOCALAPPDATA?.trim();
    const appData = baseEnv.APPDATA?.trim();
    const xdgConfig = baseEnv.XDG_CONFIG_HOME?.trim();
    if (localAppData) {
      candidates.push(
        path.join(localAppData, "github-copilot", "apps.json"),
        path.join(localAppData, "github-copilot", "hosts.json"),
      );
    }
    if (appData) {
      candidates.push(
        path.join(appData, "github-copilot", "apps.json"),
        path.join(appData, "github-copilot", "hosts.json"),
      );
    }
    if (xdgConfig) {
      candidates.push(
        path.join(xdgConfig, "github-copilot", "apps.json"),
        path.join(xdgConfig, "github-copilot", "hosts.json"),
      );
    }
    candidates.push(
      path.join(homeDir, ".config", "github-copilot", "apps.json"),
      path.join(homeDir, ".config", "github-copilot", "hosts.json"),
      path.join(homeDir, ".copilot", "config.json"),
    );
  }

  for (const filePath of candidates) {
    const parsed = readJsonFileSafe(filePath);
    const tokens = extractCopilotTokensFromObject(parsed);
    if (tokens.length > 0) {
      addTokens(tokens, path.basename(filePath));
    }
  }

  if (collectedTokens.length > 0) {
    return {
      mode: "oauth",
      oauthToken: collectedTokens[0],
      oauthTokens: collectedTokens,
      credentialSource: sources.join(", "),
    };
  }

  return {
    mode: "missing",
    credentialSource: "none",
    notice: "未检测到 GitHub Copilot OAuth 凭据（apps.json / hosts.json / GH_TOKEN），请先登录 Copilot。",
  };
}

export function parseCopilotQuotaPayload(
  payload: unknown,
  options?: { fetchedAt?: number; profileSlug?: string | null },
): { snapshot: OfficialQuotaSnapshot | null; tierName: string | null } {
  if (!payload || typeof payload !== "object") return { snapshot: null, tierName: null };
  const obj = payload as Record<string, unknown>;
  const nowMs = options?.fetchedAt ?? Date.now();
  const rawPlan = typeof obj.copilot_plan === "string" ? obj.copilot_plan.trim() : "";
  const tierName = rawPlan
    ? `Copilot ${rawPlan.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`
    : null;
  const resetTime = parseTimestampToIso(obj.quota_reset_date_utc ?? obj.quota_reset_date, nowMs);
  const snapshots =
    obj.quota_snapshots && typeof obj.quota_snapshots === "object"
      ? (obj.quota_snapshots as Record<string, unknown>)
      : null;
  if (!snapshots) return { snapshot: null, tierName };

  const parseSnapBucket = (
    raw: unknown,
    id: string,
    name: string,
    window: string,
  ): OfficialQuotaBucket | null => {
    if (!raw || typeof raw !== "object") return null;
    const rec = raw as Record<string, unknown>;
    if (rec.unlimited === true) {
      return {
        id,
        name: `${name} (Unlimited)`,
        window,
        remainingFraction: 1,
        resetTime,
      };
    }
    if (typeof rec.entitlement === "number" && rec.entitlement <= 0) {
      // Skip 0/0 buckets (e.g. Premium Interactions on Free tier) to avoid false 0% alerts
      return null;
    }
    let remainingFraction: number | null = null;
    if (typeof rec.percent_remaining === "number" && Number.isFinite(rec.percent_remaining)) {
      remainingFraction = clamp01(rec.percent_remaining / 100);
    } else if (
      typeof rec.remaining === "number" &&
      typeof rec.entitlement === "number" &&
      rec.entitlement > 0
    ) {
      remainingFraction = clamp01(rec.remaining / rec.entitlement);
    }
    if (remainingFraction === null) return null;
    const desc =
      typeof rec.remaining === "number" && typeof rec.entitlement === "number"
        ? `${Math.round(rec.remaining)} / ${Math.round(rec.entitlement)}`
        : undefined;
    return {
      id,
      name,
      ...(desc ? { description: desc } : {}),
      window,
      remainingFraction,
      resetTime,
    };
  };

  const buckets: OfficialQuotaBucket[] = [];
  const premium = parseSnapBucket(
    snapshots.premium_interactions,
    "copilot-premium",
    "Premium Requests",
    "premium",
  );
  if (premium) buckets.push(premium);
  const chat = parseSnapBucket(snapshots.chat, "copilot-chat", "Chat", "chat");
  if (chat && !chat.name.includes("Unlimited")) buckets.push(chat);
  const completions = parseSnapBucket(
    snapshots.completions,
    "copilot-completions",
    "Completions",
    "completions",
  );
  if (completions && !completions.name.includes("Unlimited")) buckets.push(completions);

  if (buckets.length === 0) return { snapshot: null, tierName };
  return {
    tierName,
    snapshot: {
      description: "GitHub Copilot Quota",
      groups: [
        {
          name: tierName ?? "GitHub Copilot",
          buckets,
        },
      ],
      fetchedAt: nowMs,
      profileSlug: options?.profileSlug ?? null,
    },
  };
}

export async function fetchCopilotUserQuota(options: {
  oauthToken: string;
  oauthTokens?: string[];
  profileSlug?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<ProviderQuotaFetchResult> {
  const baseHeaders = {
    Accept: "application/json",
    "Editor-Version": "vscode/1.96.0",
    "Editor-Plugin-Version": "copilot-chat/0.26.7",
    "User-Agent": "GitHubCopilotChat/0.26.7",
  };
  const tokenList =
    options.oauthTokens && options.oauthTokens.length > 0
      ? options.oauthTokens
      : [options.oauthToken];
  let lastAuthError: ProviderQuotaFetchResult | null = null;

  try {
    for (const candidateToken of tokenList) {
      let res = await fetchWithTimeout(
        COPILOT_INTERNAL_USER_URL,
        {
          method: "GET",
          headers: {
            ...baseHeaders,
            Authorization: `token ${candidateToken}`,
          },
        },
        options.fetchImpl,
        options.timeoutMs,
      );

      if (res.status === 401 || res.status === 403) {
        // Exchange OAuth token for scoped Copilot session token and retry once
        const exchangeRes = await fetchWithTimeout(
          COPILOT_INTERNAL_TOKEN_URL,
          {
            method: "GET",
            headers: {
              ...baseHeaders,
              Authorization: `token ${candidateToken}`,
            },
          },
          options.fetchImpl,
          options.timeoutMs,
        );
        if (exchangeRes.ok) {
          const exData = (await exchangeRes.json()) as Record<string, unknown>;
          const scopedToken = typeof exData.token === "string" ? exData.token.trim() : "";
          if (scopedToken) {
            res = await fetchWithTimeout(
              COPILOT_INTERNAL_USER_URL,
              {
                method: "GET",
                headers: {
                  ...baseHeaders,
                  Authorization: `Bearer ${scopedToken}`,
                },
              },
              options.fetchImpl,
              options.timeoutMs,
            );
          }
        }
      }

      if (res.status === 429) {
        return {
          ok: false,
          source: "copilot-oauth",
          snapshot: null,
          tierName: null,
          rateLimited: true,
          retryAfterMs: Math.max(
            DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
            parseRetryAfterMs(res.headers?.get?.("retry-after") ?? null),
          ),
          error: "GitHub Copilot 额度接口触发频率限制 (HTTP 429)，已自动冷却。",
        };
      }
      if (res.status === 401 || res.status === 403) {
        lastAuthError = {
          ok: false,
          source: "copilot-oauth",
          snapshot: null,
          tierName: null,
          authExpired: true,
          error: `GitHub Copilot 令牌无效或已过期 (HTTP ${res.status})，请重新登录 Copilot。`,
        };
        continue;
      }
      if (!res.ok) {
        return {
          ok: false,
          source: "copilot-oauth",
          snapshot: null,
          tierName: null,
          error: `查询 GitHub Copilot 额度失败 (HTTP ${res.status})`,
        };
      }
      const payload = (await res.json()) as unknown;
      const { snapshot, tierName } = parseCopilotQuotaPayload(payload, {
        fetchedAt: options.nowMs ?? Date.now(),
        profileSlug: options.profileSlug,
      });
      if (!snapshot) {
        return {
          ok: false,
          source: "copilot-oauth",
          snapshot: null,
          tierName,
          error: "GitHub Copilot 接口未返回 quota_snapshots 额度数据。",
        };
      }
      return { ok: true, source: "copilot-oauth", snapshot, tierName };
    }
    return (
      lastAuthError ?? {
        ok: false,
        source: "copilot-oauth",
        snapshot: null,
        tierName: null,
        authExpired: true,
        error: "GitHub Copilot 令牌无效或已过期，请重新登录 Copilot。",
      }
    );
  } catch (err) {
    return {
      ok: false,
      source: "copilot-oauth",
      snapshot: null,
      tierName: null,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "查询 GitHub Copilot 额度超时 (10s)。"
          : err instanceof Error
            ? err.message
            : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// 4. OpenCode (`opencode.ai/zen/go/v1/usage` + upstream OAuth auto-reuse)
// ---------------------------------------------------------------------------

export type OpenCodeCredentialResolution =
  | { mode: "opencode-go"; apiKey: string; credentialSource: string }
  | {
      mode: "upstream-claude";
      accessToken: string;
      credentialSource: string;
    }
  | {
      mode: "upstream-codex";
      accessToken: string;
      accountId?: string | null;
      credentialSource: string;
    }
  | {
      mode: "upstream-copilot";
      oauthToken: string;
      credentialSource: string;
    }
  | { mode: "missing"; credentialSource: string; notice: string };

export function resolveOpenCodeCredentials(ctx: ProviderQuotaContext): OpenCodeCredentialResolution {
  const { backendConfig } = ctx;
  const baseEnv = ctx.baseEnv ?? process.env;
  const homeDir = ctx.homeDir ?? os.homedir();
  const cfgEnv = backendConfig.env ?? {};
  const isShadow = backendConfig.isolationMode === "shadow";

  const explicitKey =
    cfgEnv.OPENCODE_API_KEY?.trim() || (!isShadow ? baseEnv.OPENCODE_API_KEY?.trim() : "");
  if (explicitKey) {
    return {
      mode: "opencode-go",
      apiKey: explicitKey,
      credentialSource: "OPENCODE_API_KEY",
    };
  }

  const authCandidates: string[] = [];
  if (isShadow) {
    const shadowBase = resolveShadowBaseDir(backendConfig, ctx.profilesRootDir);
    authCandidates.push(
      path.join(shadowBase, "data", "opencode", "auth.json"),
      path.join(shadowBase, "config", "opencode", "auth.json"),
    );
  } else {
    const xdgData = cfgEnv.XDG_DATA_HOME?.trim() || baseEnv.XDG_DATA_HOME?.trim();
    if (xdgData) authCandidates.push(path.join(xdgData, "opencode", "auth.json"));
    authCandidates.push(path.join(homeDir, ".local", "share", "opencode", "auth.json"));
    if (baseEnv.LOCALAPPDATA?.trim()) {
      authCandidates.push(path.join(baseEnv.LOCALAPPDATA.trim(), "opencode", "auth.json"));
    }
    if (baseEnv.APPDATA?.trim()) {
      authCandidates.push(path.join(baseEnv.APPDATA.trim(), "opencode", "auth.json"));
    }
  }

  for (const filePath of authCandidates) {
    const authObj = readJsonFileSafe(filePath);
    if (!authObj) continue;

    // Priority 1: OpenCode Go / Zen key
    for (const keyName of ["opencode-go", "opencode"]) {
      const entry = authObj[keyName];
      if (entry && typeof entry === "object") {
        const rec = entry as Record<string, unknown>;
        const k =
          (typeof rec.key === "string" && rec.key.trim()) ||
          (typeof rec.access === "string" && rec.access.trim()) ||
          (typeof rec.token === "string" && rec.token.trim()) ||
          "";
        if (k) {
          return {
            mode: "opencode-go",
            apiKey: k,
            credentialSource: `opencode/auth.json (${keyName})`,
          };
        }
      }
    }

    // Priority 2: Reuse upstream OAuth tokens stored inside OpenCode auth.json
    const anthropic = authObj.anthropic as Record<string, unknown> | undefined;
    if (
      anthropic &&
      anthropic.type === "oauth" &&
      typeof anthropic.access === "string" &&
      anthropic.access.trim()
    ) {
      return {
        mode: "upstream-claude",
        accessToken: anthropic.access.trim(),
        credentialSource: "opencode/auth.json (anthropic)",
      };
    }

    const openai = authObj.openai as Record<string, unknown> | undefined;
    if (
      openai &&
      openai.type === "oauth" &&
      typeof openai.access === "string" &&
      openai.access.trim()
    ) {
      return {
        mode: "upstream-codex",
        accessToken: openai.access.trim(),
        accountId: typeof openai.accountId === "string" ? openai.accountId.trim() : null,
        credentialSource: "opencode/auth.json (openai)",
      };
    }

    const copilot = authObj["github-copilot"] as Record<string, unknown> | undefined;
    if (copilot && typeof copilot === "object") {
      const tok =
        (typeof copilot.access === "string" && copilot.access.trim()) ||
        (typeof copilot.oauth_token === "string" && copilot.oauth_token.trim()) ||
        "";
      if (tok) {
        return {
          mode: "upstream-copilot",
          oauthToken: tok,
          credentialSource: "opencode/auth.json (github-copilot)",
        };
      }
    }
  }

  return {
    mode: "missing",
    credentialSource: "none",
    notice: "未在 OpenCode auth.json 中检测到 OpenCode Go 或支持查额度的 OAuth 上游凭据，以下展示本地 Token 统计。",
  };
}

export function parseOpenCodeGoUsagePayload(
  payload: unknown,
  options?: { fetchedAt?: number; profileSlug?: string | null },
): OfficialQuotaSnapshot | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const nowMs = options?.fetchedAt ?? Date.now();
  const usageObj =
    obj.usage && typeof obj.usage === "object"
      ? (obj.usage as Record<string, unknown>)
      : obj;

  const parseWin = (
    raw: unknown,
    id: string,
    name: string,
    window: string,
  ): OfficialQuotaBucket | null => {
    if (!raw || typeof raw !== "object") return null;
    const rec = raw as Record<string, unknown>;
    let remainingFraction: number | null = null;
    if (typeof rec.percent === "number" && Number.isFinite(rec.percent)) {
      remainingFraction = clamp01(1 - rec.percent / 100);
    } else if (typeof rec.used_percent === "number" && Number.isFinite(rec.used_percent)) {
      remainingFraction = clamp01(1 - rec.used_percent / 100);
    } else if (
      typeof rec.used === "number" &&
      typeof rec.limit === "number" &&
      rec.limit > 0
    ) {
      remainingFraction = clamp01(1 - rec.used / rec.limit);
    }
    if (remainingFraction === null) return null;
    const resetTime = parseTimestampToIso(rec.resetsAt ?? rec.resets_at ?? rec.resetAt, nowMs);
    return { id, name, window, remainingFraction, resetTime };
  };

  const buckets: OfficialQuotaBucket[] = [];
  const rolling = parseWin(
    usageObj.rolling ?? usageObj.five_hour ?? usageObj.fiveHour,
    "opencode-5h",
    "5h Rolling",
    "5h",
  );
  if (rolling) buckets.push(rolling);
  const weekly = parseWin(
    usageObj.weekly ?? usageObj.seven_day ?? usageObj.sevenDay,
    "opencode-7d",
    "Weekly",
    "weekly",
  );
  if (weekly) buckets.push(weekly);
  const monthly = parseWin(usageObj.monthly, "opencode-30d", "Monthly", "monthly");
  if (monthly) buckets.push(monthly);

  if (buckets.length === 0) return null;
  return {
    description: "OpenCode Go Usage",
    groups: [
      {
        name: "OpenCode Go",
        description: "OpenCode Go rolling 5h, weekly, and monthly limits",
        buckets,
      },
    ],
    fetchedAt: nowMs,
    profileSlug: options?.profileSlug ?? null,
  };
}

export async function fetchOpenCodeGoQuota(options: {
  apiKey: string;
  profileSlug?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<ProviderQuotaFetchResult> {
  try {
    const res = await fetchWithTimeout(
      OPENCODE_GO_USAGE_URL,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          Accept: "application/json",
        },
      },
      options.fetchImpl,
      options.timeoutMs,
    );
    if (res.status === 429) {
      return {
        ok: false,
        source: "opencode-go",
        snapshot: null,
        tierName: "OpenCode Go",
        rateLimited: true,
        retryAfterMs: Math.max(
          DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
          parseRetryAfterMs(res.headers?.get?.("retry-after") ?? null),
        ),
        error: "OpenCode Go 额度接口触发频率限制 (HTTP 429)，已自动冷却。",
      };
    }
    if (res.status === 401 || res.status === 403) {
      let detail = `OpenCode Go 凭据无权限或未订阅 Go 套餐 (HTTP ${res.status})。`;
      try {
        const body = (await res.json()) as {
          error?: { code?: string; type?: string; message?: string };
        };
        const code = body?.error?.code ?? body?.error?.type ?? "";
        const msg = body?.error?.message?.trim() ?? "";
        if (code === "api_key_expired") {
          detail =
            "OpenCode Go API Key 已过期，请在 OpenCode Console 重新生成 Key 并更新到 auth.json。";
        } else if (msg) {
          detail = `OpenCode Go 鉴权未通过 (HTTP ${res.status}): ${msg}`;
        }
      } catch {
        // ignore body parse failure
      }
      return {
        ok: false,
        source: "opencode-go",
        snapshot: null,
        tierName: null,
        authExpired: true,
        error: detail,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        source: "opencode-go",
        snapshot: null,
        tierName: null,
        error: `查询 OpenCode Go 额度失败 (HTTP ${res.status})`,
      };
    }
    const payload = (await res.json()) as unknown;
    const snapshot = parseOpenCodeGoUsagePayload(payload, {
      fetchedAt: options.nowMs ?? Date.now(),
      profileSlug: options.profileSlug,
    });
    if (!snapshot) {
      return {
        ok: false,
        source: "opencode-go",
        snapshot: null,
        tierName: "OpenCode Go",
        error: "OpenCode Go 接口未返回有效的用量窗口。",
      };
    }
    return { ok: true, source: "opencode-go", snapshot, tierName: "OpenCode Go" };
  } catch (err) {
    return {
      ok: false,
      source: "opencode-go",
      snapshot: null,
      tierName: null,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "查询 OpenCode Go 额度超时 (10s)。"
          : err instanceof Error
            ? err.message
            : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// 5. Kiro CLI (`AmazonCodeWhispererService.GetUsageLimits`)
// ---------------------------------------------------------------------------

interface KiroCredentialResolution {
  mode: "oauth" | "missing";
  accessToken?: string;
  profileArn?: string | null;
  credentialSource: string;
  notice?: string;
}

export async function resolveKiroCredentials(
  ctx: ProviderQuotaContext,
): Promise<KiroCredentialResolution> {
  const { backendConfig } = ctx;
  const baseEnv = ctx.baseEnv ?? process.env;
  const homeDir = ctx.homeDir ?? os.homedir();
  const platform = ctx.platform ?? process.platform;
  const isShadow = backendConfig.isolationMode === "shadow";

  const dbCandidates: string[] = [];
  if (isShadow) {
    const shadowBase = resolveShadowBaseDir(backendConfig, ctx.profilesRootDir);
    dbCandidates.push(path.join(shadowBase, "data.sqlite3"));
  } else if (platform === "darwin") {
    dbCandidates.push(
      path.join(homeDir, "Library", "Application Support", "kiro-cli", "data.sqlite3"),
    );
  } else if (platform === "win32") {
    if (baseEnv.LOCALAPPDATA?.trim()) {
      dbCandidates.push(path.join(baseEnv.LOCALAPPDATA.trim(), "kiro-cli", "data.sqlite3"));
    }
    if (baseEnv.APPDATA?.trim()) {
      dbCandidates.push(path.join(baseEnv.APPDATA.trim(), "kiro-cli", "data.sqlite3"));
    }
  } else {
    const xdgData = baseEnv.XDG_DATA_HOME?.trim();
    if (xdgData) dbCandidates.push(path.join(xdgData, "kiro-cli", "data.sqlite3"));
    dbCandidates.push(path.join(homeDir, ".local", "share", "kiro-cli", "data.sqlite3"));
  }

  for (const dbPath of dbCandidates) {
    if (!fs.existsSync(dbPath)) continue;
    let db: {
      prepare: (sql: string) => { get: (...params: unknown[]) => Record<string, unknown> | undefined };
      close: () => void;
    } | null = null;
    try {
      const sqlite = (await import("node:sqlite")) as unknown as {
        DatabaseSync: new (
          filename: string,
          options?: { readOnly?: boolean; timeout?: number },
        ) => {
          prepare: (sql: string) => {
            get: (...params: unknown[]) => Record<string, unknown> | undefined;
          };
          close: () => void;
        };
      };
      db = new sqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
      const tokenRow = db
        .prepare("SELECT value FROM auth_kv WHERE key = ? LIMIT 1")
        .get("kirocli:odic:token");
      const rawTokenVal = typeof tokenRow?.value === "string" ? tokenRow.value : "";
      if (!rawTokenVal) continue;
      const tokenJson = JSON.parse(rawTokenVal) as Record<string, unknown>;
      const accessToken =
        typeof tokenJson.access_token === "string" ? tokenJson.access_token.trim() : "";
      if (!accessToken) continue;

      let profileArn: string | null = null;
      try {
        const profileRow = db
          .prepare("SELECT value FROM state WHERE key = ? LIMIT 1")
          .get("api.codewhisperer.profile");
        if (typeof profileRow?.value === "string" && profileRow.value.trim()) {
          const parsedProfile = JSON.parse(profileRow.value) as Record<string, unknown>;
          if (typeof parsedProfile.arn === "string" && parsedProfile.arn.trim()) {
            profileArn = parsedProfile.arn.trim();
          }
        }
      } catch {
        // Builder ID login may omit profile row
      }
      return {
        mode: "oauth",
        accessToken,
        profileArn,
        credentialSource: "kiro-cli/data.sqlite3",
      };
    } catch {
      // try next candidate
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  return {
    mode: "missing",
    credentialSource: "none",
    notice: "未检测到 Kiro CLI 本地凭据数据库 (kiro-cli/data.sqlite3)，请先执行 kiro-cli login。",
  };
}

export function parseKiroUsageLimitsPayload(
  payload: unknown,
  options?: { fetchedAt?: number; profileSlug?: string | null },
): { snapshot: OfficialQuotaSnapshot | null; tierName: string | null } {
  if (!payload || typeof payload !== "object") return { snapshot: null, tierName: null };
  const obj = payload as Record<string, unknown>;
  const nowMs = options?.fetchedAt ?? Date.now();
  const subInfo =
    obj.subscriptionInfo && typeof obj.subscriptionInfo === "object"
      ? (obj.subscriptionInfo as Record<string, unknown>)
      : null;
  const tierName =
    typeof subInfo?.subscriptionTitle === "string" && subInfo.subscriptionTitle.trim()
      ? subInfo.subscriptionTitle.trim()
      : null;
  const topReset = parseTimestampToIso(obj.nextDateReset, nowMs);
  const rawList = Array.isArray(obj.usageBreakdownList) ? obj.usageBreakdownList : [];

  const buckets: OfficialQuotaBucket[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const raw = rawList[i];
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const used =
      typeof rec.currentUsageWithPrecision === "number"
        ? rec.currentUsageWithPrecision
        : typeof rec.currentUsage === "number"
          ? rec.currentUsage
          : null;
    const limit =
      typeof rec.usageLimitWithPrecision === "number"
        ? rec.usageLimitWithPrecision
        : typeof rec.usageLimit === "number"
          ? rec.usageLimit
          : null;
    if (used === null || limit === null || limit <= 0) continue;
    const remainingFraction = clamp01(1 - used / limit);
    const displayName =
      (typeof rec.displayNamePlural === "string" && rec.displayNamePlural.trim()) ||
      (typeof rec.displayName === "string" && rec.displayName.trim()) ||
      "Credits";
    const resetTime = parseTimestampToIso(rec.nextDateReset, nowMs) ?? topReset;
    buckets.push({
      id: `kiro-${i}-${displayName.toLowerCase()}`,
      name: displayName,
      description: `${Math.max(0, Math.round(limit - used))} / ${Math.round(limit)}`,
      window: "credits",
      remainingFraction,
      resetTime,
    });
  }

  if (buckets.length === 0) return { snapshot: null, tierName };
  return {
    tierName,
    snapshot: {
      description: "Kiro Usage Limits",
      groups: [
        {
          name: tierName ?? "Kiro Credits",
          buckets,
        },
      ],
      fetchedAt: nowMs,
      profileSlug: options?.profileSlug ?? null,
    },
  };
}

export async function fetchKiroUsageLimits(options: {
  accessToken: string;
  profileArn?: string | null;
  profileSlug?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<ProviderQuotaFetchResult> {
  const endpoint = options.profileArn?.includes("eu-central-1")
    ? KIRO_EU_CENTRAL_URL
    : KIRO_US_EAST_URL;
  const body = options.profileArn?.trim() ? { profileArn: options.profileArn.trim() } : {};
  try {
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.accessToken}`,
          "Content-Type": "application/x-amz-json-1.0",
          "X-Amz-Target": "AmazonCodeWhispererService.GetUsageLimits",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
      options.fetchImpl,
      options.timeoutMs,
    );
    if (res.status === 429) {
      return {
        ok: false,
        source: "kiro-aws",
        snapshot: null,
        tierName: null,
        rateLimited: true,
        retryAfterMs: Math.max(
          DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
          parseRetryAfterMs(res.headers?.get?.("retry-after") ?? null),
        ),
        error: "Kiro AWS 额度接口触发频率限制 (HTTP 429)，已自动冷却。",
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        source: "kiro-aws",
        snapshot: null,
        tierName: null,
        authExpired: true,
        error: `Kiro OAuth 令牌无效或已过期 (HTTP ${res.status})，请重新执行 kiro-cli login。`,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        source: "kiro-aws",
        snapshot: null,
        tierName: null,
        error: `查询 Kiro 额度失败 (HTTP ${res.status})`,
      };
    }
    const payload = (await res.json()) as unknown;
    const { snapshot, tierName } = parseKiroUsageLimitsPayload(payload, {
      fetchedAt: options.nowMs ?? Date.now(),
      profileSlug: options.profileSlug,
    });
    if (!snapshot) {
      return {
        ok: false,
        source: "kiro-aws",
        snapshot: null,
        tierName,
        error: "Kiro 接口未返回有效的 usageBreakdownList 额度数据。",
      };
    }
    return { ok: true, source: "kiro-aws", snapshot, tierName };
  } catch (err) {
    return {
      ok: false,
      source: "kiro-aws",
      snapshot: null,
      tierName: null,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "查询 Kiro 额度超时 (10s)。"
          : err instanceof Error
            ? err.message
            : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// Unified Multi-Provider Dispatcher (Zero-network capability probe + Live fetch)
// ---------------------------------------------------------------------------

/**
 * Performs a fast local-only capability & credential probe (zero network calls)
 * for any non-Antigravity ACP backend instance.
 */
export async function probeProviderOfficialQuotaCapability(
  ctx: ProviderQuotaContext,
): Promise<ProviderQuotaCapabilityProbe> {
  const kind = ctx.backendConfig.kind;

  if (kind === "claude-code") {
    const cred = await resolveClaudeOAuthCredentials(ctx);
    const tierName =
      cred.mode === "oauth"
        ? formatClaudeSubscriptionTierName(cred.subscriptionType, cred.rateLimitTier)
        : cred.mode === "oauth-expired"
          ? formatClaudeSubscriptionTierName(cred.subscriptionType, null)
          : null;
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "claude-oauth" : "none",
      credentialSource: cred.credentialSource,
      tierName,
      authMode:
        cred.mode === "oauth"
          ? "oauth"
          : cred.mode === "api-key"
            ? "api-key"
            : cred.mode === "oauth-expired"
              ? "expired"
              : "missing",
      notice: cred.mode === "oauth" ? null : cred.notice,
      cacheTtlMs: CLAUDE_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 60_000,
    };
  }

  if (kind === "codex") {
    const cred = resolveCodexCredentials(ctx);
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "codex-oauth" : "none",
      credentialSource: cred.credentialSource,
      tierName: null,
      authMode: cred.mode,
      notice: cred.notice ?? null,
      cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 30_000,
    };
  }

  if (kind === "gemini-cli") {
    const cred = resolveGeminiCliCredentials(ctx);
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "gemini-oauth" : "none",
      credentialSource: cred.credentialSource,
      tierName: cred.mode === "oauth" ? "Gemini Code Assist" : null,
      authMode: cred.mode,
      notice: cred.notice ?? null,
      cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 30_000,
    };
  }

  if (kind === "copilot") {
    const cred = resolveCopilotCredentials(ctx);
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "copilot-oauth" : "none",
      credentialSource: cred.credentialSource,
      tierName: null,
      authMode: cred.mode,
      notice: cred.notice ?? null,
      cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 30_000,
    };
  }

  if (kind === "opencode") {
    const cred = resolveOpenCodeCredentials(ctx);
    const source: OfficialQuotaSourceId =
      cred.mode === "opencode-go"
        ? "opencode-go"
        : cred.mode === "upstream-claude"
          ? "claude-oauth"
          : cred.mode === "upstream-codex"
            ? "codex-oauth"
            : cred.mode === "upstream-copilot"
              ? "copilot-oauth"
              : "none";
    return {
      supportsOfficialQuota: cred.mode !== "missing",
      source,
      credentialSource: cred.credentialSource,
      tierName: cred.mode === "opencode-go" ? "OpenCode Go" : null,
      authMode: cred.mode === "missing" ? "missing" : "oauth",
      notice: cred.mode === "missing" ? cred.notice : null,
      cacheTtlMs:
        cred.mode === "upstream-claude"
          ? CLAUDE_QUOTA_CACHE_TTL_MS
          : DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: cred.mode === "upstream-claude" ? 60_000 : 30_000,
    };
  }

  if (kind === "kiro") {
    const cred = await resolveKiroCredentials(ctx);
    return {
      supportsOfficialQuota: cred.mode === "oauth",
      source: cred.mode === "oauth" ? "kiro-aws" : "none",
      credentialSource: cred.credentialSource,
      tierName: null,
      authMode: cred.mode,
      notice: cred.notice ?? null,
      cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
      minForceRefreshMs: 30_000,
    };
  }

  return {
    supportsOfficialQuota: false,
    source: "none",
    credentialSource: kind,
    tierName: null,
    authMode: "unsupported",
    notice:
      kind === "cursor"
        ? "Cursor 账号额度接口依赖浏览器登录态 Cookie，暂不提供独立 CLI Token 直查，以下展示本地 Token 统计。"
        : `当前 ACP 后端 (${ctx.backendConfig.label}) 暂不提供官方账号剩余百分比接口，以下展示本地 5h/24h/7d Token 统计。`,
    cacheTtlMs: DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS,
    minForceRefreshMs: 30_000,
  };
}

/**
 * Fetches live official quota percentage snapshot for any supported non-Antigravity
 * ACP backend (`claude-code`, `codex`, `gemini-cli`, `copilot`, `opencode`, `kiro`).
 */
export async function fetchProviderOfficialQuota(
  ctx: ProviderQuotaContext,
): Promise<ProviderQuotaFetchResult> {
  const { backendConfig } = ctx;
  const kind = backendConfig.kind;
  const profileSlug = backendConfig.id;

  if (kind === "claude-code") {
    const cred = await resolveClaudeOAuthCredentials(ctx);
    if (cred.mode !== "oauth") {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice,
      };
    }
    const res = await fetchClaudeOAuthQuota({
      accessToken: cred.accessToken,
      profileSlug,
      subscriptionType: cred.subscriptionType,
      rateLimitTier: cred.rateLimitTier,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
    return {
      ...res,
      source: "claude-oauth",
      ...(res.rateLimited
        ? { retryAfterMs: res.retryAfterMs ?? CLAUDE_QUOTA_429_COOLDOWN_MS }
        : {}),
    };
  }

  if (kind === "codex") {
    const cred = resolveCodexCredentials(ctx);
    if (cred.mode !== "oauth" || !cred.accessToken) {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice ?? "未找到 Codex OAuth 凭据。",
      };
    }
    return await fetchCodexWhamQuota({
      accessToken: cred.accessToken,
      accountId: cred.accountId,
      profileSlug,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
  }

  if (kind === "gemini-cli") {
    const cred = resolveGeminiCliCredentials(ctx);
    if (cred.mode !== "oauth" || !cred.accessToken) {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice ?? "未找到 Gemini CLI OAuth 凭据。",
      };
    }
    return await fetchGeminiCliQuota({
      accessToken: cred.accessToken,
      project: cred.project,
      profileSlug,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
  }

  if (kind === "copilot") {
    const cred = resolveCopilotCredentials(ctx);
    if (cred.mode !== "oauth" || !cred.oauthToken) {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice ?? "未找到 GitHub Copilot OAuth 凭据。",
      };
    }
    return await fetchCopilotUserQuota({
      oauthToken: cred.oauthToken,
      oauthTokens: cred.oauthTokens,
      profileSlug,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
  }

  if (kind === "opencode") {
    const cred = resolveOpenCodeCredentials(ctx);
    if (cred.mode === "opencode-go") {
      return await fetchOpenCodeGoQuota({
        apiKey: cred.apiKey,
        profileSlug,
        fetchImpl: ctx.fetchImpl,
        timeoutMs: ctx.timeoutMs,
        nowMs: ctx.nowMs,
      });
    }
    if (cred.mode === "upstream-claude") {
      const res = await fetchClaudeOAuthQuota({
        accessToken: cred.accessToken,
        profileSlug,
        fetchImpl: ctx.fetchImpl,
        timeoutMs: ctx.timeoutMs,
        nowMs: ctx.nowMs,
      });
      return { ...res, source: "claude-oauth" };
    }
    if (cred.mode === "upstream-codex") {
      return await fetchCodexWhamQuota({
        accessToken: cred.accessToken,
        accountId: cred.accountId,
        profileSlug,
        fetchImpl: ctx.fetchImpl,
        timeoutMs: ctx.timeoutMs,
        nowMs: ctx.nowMs,
      });
    }
    if (cred.mode === "upstream-copilot") {
      return await fetchCopilotUserQuota({
        oauthToken: cred.oauthToken,
        profileSlug,
        fetchImpl: ctx.fetchImpl,
        timeoutMs: ctx.timeoutMs,
        nowMs: ctx.nowMs,
      });
    }
    return {
      ok: false,
      source: "none",
      snapshot: null,
      tierName: null,
      error: cred.notice,
    };
  }

  if (kind === "kiro") {
    const cred = await resolveKiroCredentials(ctx);
    if (cred.mode !== "oauth" || !cred.accessToken) {
      return {
        ok: false,
        source: "none",
        snapshot: null,
        tierName: null,
        error: cred.notice ?? "未找到 Kiro CLI 凭据。",
      };
    }
    return await fetchKiroUsageLimits({
      accessToken: cred.accessToken,
      profileArn: cred.profileArn,
      profileSlug,
      fetchImpl: ctx.fetchImpl,
      timeoutMs: ctx.timeoutMs,
      nowMs: ctx.nowMs,
    });
  }

  return {
    ok: false,
    source: "none",
    snapshot: null,
    tierName: null,
    error: `当前后端 (${backendConfig.label}) 暂不提供官方账号剩余百分比接口，以下展示本地 Token 统计。`,
  };
}
