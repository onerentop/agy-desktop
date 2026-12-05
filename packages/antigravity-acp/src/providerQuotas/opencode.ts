import os from "node:os";
import path from "node:path";
import type { OfficialQuotaBucket, OfficialQuotaSnapshot } from "@agy-desktop/shared";
import {
  clamp01,
  DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS,
  fetchWithTimeout,
  type ProviderQuotaContext,
  type ProviderQuotaFetchResult,
  parseRetryAfterMs,
  parseTimestampToIso,
  readJsonFileSafe,
  resolveShadowBaseDir,
} from "./shared.ts";

export const OPENCODE_GO_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";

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

export function resolveOpenCodeCredentials(
  ctx: ProviderQuotaContext,
): OpenCodeCredentialResolution {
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
    notice:
      "未在 OpenCode auth.json 中检测到 OpenCode Go 或支持查额度的 OAuth 上游凭据，以下展示本地 Token 统计。",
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
    obj.usage && typeof obj.usage === "object" ? (obj.usage as Record<string, unknown>) : obj;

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
    } else if (typeof rec.used === "number" && typeof rec.limit === "number" && rec.limit > 0) {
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
