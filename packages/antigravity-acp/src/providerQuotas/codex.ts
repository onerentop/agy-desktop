import os from "node:os";
import path from "node:path";
import type {
  OfficialQuotaBucket,
  OfficialQuotaGroup,
  OfficialQuotaSnapshot,
} from "@agy-desktop/shared";
import {
  clamp01,
  DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
  fetchWithTimeout,
  type ProviderQuotaContext,
  type ProviderQuotaFetchResult,
  parseRelativeResetSeconds,
  parseRetryAfterMs,
  parseTimestampToIso,
  readJsonFileSafe,
  resolveShadowBaseDir,
} from "./shared.ts";

export const CODEX_WHAM_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

export interface CodexCredentialResolution {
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
      notice:
        "当前 Codex 使用 OpenAI API Key 按量计费（无 ChatGPT 5h/周订阅窗口），以下展示本地 Token 统计。",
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
