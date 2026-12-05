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
  parseRetryAfterMs,
  parseTimestampToIso,
  readJsonFileSafe,
  resolveShadowBaseDir,
} from "./shared.ts";

export const GEMINI_CLI_QUOTA_URL =
  "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota";

export interface GeminiCliCredentialResolution {
  mode: "oauth" | "api-key" | "expired" | "missing";
  accessToken?: string;
  project?: string | null;
  credentialSource: string;
  notice?: string;
}

export function resolveGeminiCliCredentials(
  ctx: ProviderQuotaContext,
): GeminiCliCredentialResolution {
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
      notice:
        "当前 Gemini CLI 使用 API Key 按量模式（遵循 Google AI Studio RPM/RPD 限制），以下展示本地 Token 统计。",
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
        const win = typeof b.window === "string" && b.window.trim() ? b.window.trim() : "daily";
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
      return arr.reduce((min, cur) => (cur.remainingFraction < min.remainingFraction ? cur : min));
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
