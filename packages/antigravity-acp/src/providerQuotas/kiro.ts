import fs from "node:fs";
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
  resolveShadowBaseDir,
} from "./shared.ts";

export const KIRO_US_EAST_URL = "https://codewhisperer.us-east-1.amazonaws.com/";
export const KIRO_EU_CENTRAL_URL = "https://q.eu-central-1.amazonaws.com/";

export interface KiroCredentialResolution {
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
      prepare: (sql: string) => {
        get: (...params: unknown[]) => Record<string, unknown> | undefined;
      };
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
