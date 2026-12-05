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

export const COPILOT_INTERNAL_USER_URL = "https://api.github.com/copilot_internal/user";
export const COPILOT_INTERNAL_TOKEN_URL = "https://api.github.com/copilot_internal/v2/token";

export interface CopilotCredentialResolution {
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
      if (
        typeof rec.token === "string" &&
        rec.token.trim() &&
        key.toLowerCase().includes("github")
      ) {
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
    notice:
      "未检测到 GitHub Copilot OAuth 凭据（apps.json / hosts.json / GH_TOKEN），请先登录 Copilot。",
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
