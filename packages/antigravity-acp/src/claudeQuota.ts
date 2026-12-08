import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AgentBackendConfig,
  OfficialQuotaBucket,
  OfficialQuotaGroup,
  OfficialQuotaSnapshot,
} from "@agy-desktop/shared";

const execFileAsync = promisify(execFile);

export const CLAUDE_OAUTH_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
export const CLAUDE_OAUTH_BETA_HEADER = "oauth-2025-04-20";
export const CLAUDE_OAUTH_USER_AGENT = "claude-code/2.1.69";
export const CLAUDE_QUOTA_CACHE_TTL_MS = 15 * 60_000;
export const CLAUDE_QUOTA_429_COOLDOWN_MS = 15 * 60_000;
const CLAUDE_QUOTA_FETCH_TIMEOUT_MS = 10_000;

export type ClaudeQuotaCredentialResolution =
  | {
      mode: "api-key";
      credentialSource: string;
      notice: string;
    }
  | {
      mode: "oauth";
      accessToken: string;
      credentialSource: string;
      subscriptionType: string | null;
      rateLimitTier: string | null;
      expiresAt: number | null;
    }
  | {
      mode: "oauth-expired";
      credentialSource: string;
      subscriptionType: string | null;
      notice: string;
    }
  | {
      mode: "missing";
      credentialSource: string;
      configDir: string;
      notice: string;
    };

export interface ResolveClaudeOAuthCredentialsOptions {
  backendConfig: AgentBackendConfig;
  profilesRootDir?: string | null;
  baseEnv?: NodeJS.ProcessEnv;
  homeDir?: string;
  platform?: NodeJS.Platform;
  nowMs?: number;
  readMacKeychainFn?: () => Promise<string | null>;
}

interface RawClaudeOAuthRecord {
  accessToken?: unknown;
  expiresAt?: unknown;
  subscriptionType?: unknown;
  rateLimitTier?: unknown;
}

function safeShadowSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "backend";
}

function isCustomAnthropicBaseUrl(rawUrl: string | undefined): boolean {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname.toLowerCase() !== "api.anthropic.com";
  } catch {
    return true;
  }
}

function extractOAuthRecordFromJson(rawText: string): {
  accessToken: string;
  expiresAt: number | null;
  subscriptionType: string | null;
  rateLimitTier: string | null;
} | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = (
      parsed.claudeAiOauth && typeof parsed.claudeAiOauth === "object"
        ? parsed.claudeAiOauth
        : parsed
    ) as RawClaudeOAuthRecord;
    const accessToken =
      typeof candidate.accessToken === "string" ? candidate.accessToken.trim() : "";
    if (!accessToken) return null;
    let expiresAt: number | null = null;
    if (typeof candidate.expiresAt === "number" && Number.isFinite(candidate.expiresAt)) {
      // Handle both epoch ms and epoch seconds defensively
      expiresAt = candidate.expiresAt < 1e12 ? candidate.expiresAt * 1000 : candidate.expiresAt;
    } else if (typeof candidate.expiresAt === "string" && candidate.expiresAt.trim()) {
      const parsedTs = Date.parse(candidate.expiresAt.trim());
      if (Number.isFinite(parsedTs)) expiresAt = parsedTs;
    }
    const subscriptionType =
      typeof candidate.subscriptionType === "string" && candidate.subscriptionType.trim()
        ? candidate.subscriptionType.trim()
        : null;
    const rateLimitTier =
      typeof candidate.rateLimitTier === "string" && candidate.rateLimitTier.trim()
        ? candidate.rateLimitTier.trim()
        : null;
    return { accessToken, expiresAt, subscriptionType, rateLimitTier };
  } catch {
    return null;
  }
}

async function readDefaultMacClaudeKeychain(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "security",
      ["find-generic-password", "-s", "Claude Code-credentials", "-w"],
      { timeout: 4_000, maxBuffer: 256 * 1024 },
    );
    const trimmed = stdout.trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

/**
 * Resolves the active Claude Code authentication source for a specific backend instance
 * (respecting `isolationMode === "shadow"` and API Key / custom gateway overrides).
 * Never logs or exposes raw tokens in user-facing strings.
 */
export async function resolveClaudeOAuthCredentials(
  options: ResolveClaudeOAuthCredentialsOptions,
): Promise<ClaudeQuotaCredentialResolution> {
  const { backendConfig } = options;
  const baseEnv = options.baseEnv ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const nowMs = options.nowMs ?? Date.now();
  const cfgEnv = backendConfig.env ?? {};
  const isShadow = backendConfig.isolationMode === "shadow";

  const configuredApiKey = cfgEnv.ANTHROPIC_API_KEY?.trim() || cfgEnv.ANTHROPIC_AUTH_TOKEN?.trim();
  const inheritedApiKey = !isShadow
    ? baseEnv.ANTHROPIC_API_KEY?.trim() || baseEnv.ANTHROPIC_AUTH_TOKEN?.trim()
    : undefined;
  const configuredBaseUrl =
    cfgEnv.ANTHROPIC_BASE_URL?.trim() ||
    (!isShadow ? baseEnv.ANTHROPIC_BASE_URL?.trim() : undefined);

  if (configuredApiKey || inheritedApiKey || isCustomAnthropicBaseUrl(configuredBaseUrl)) {
    const isCustomGateway = isCustomAnthropicBaseUrl(configuredBaseUrl);
    return {
      mode: "api-key",
      credentialSource: isCustomGateway
        ? "Custom Anthropic Endpoint"
        : configuredApiKey
          ? "Anthropic API Key (instance)"
          : "Anthropic API Key (env)",
      notice: isCustomGateway
        ? "当前 Claude Code 使用自定义 API 端点，无官方订阅 5h/7d 百分比接口，以下展示本地 Token 统计。"
        : "当前 Claude Code 使用 API Key 按量计费（遵循 RPM/TPM 速率限制，无 5h/7d 订阅窗口），以下展示本地 Token 统计。",
    };
  }

  const directEnvToken =
    cfgEnv.CLAUDE_CODE_OAUTH_TOKEN?.trim() ||
    (!isShadow ? baseEnv.CLAUDE_CODE_OAUTH_TOKEN?.trim() : undefined);
  if (directEnvToken) {
    return {
      mode: "oauth",
      accessToken: directEnvToken,
      credentialSource: "CLAUDE_CODE_OAUTH_TOKEN",
      subscriptionType: null,
      rateLimitTier: null,
      expiresAt: null,
    };
  }

  let claudeConfigDir: string;
  if (isShadow) {
    const customShadow = backendConfig.shadowHomeDir?.trim();
    const root = options.profilesRootDir?.trim() || path.join(os.tmpdir(), "agy-backend-profiles");
    claudeConfigDir = customShadow
      ? path.resolve(customShadow)
      : path.join(path.resolve(root), safeShadowSlug(backendConfig.id));
  } else {
    const explicitConfigDir = cfgEnv.CLAUDE_CONFIG_DIR?.trim() || baseEnv.CLAUDE_CONFIG_DIR?.trim();
    claudeConfigDir = explicitConfigDir
      ? path.resolve(explicitConfigDir)
      : path.join(homeDir, ".claude");
  }

  const candidateFiles = [
    path.join(claudeConfigDir, ".credentials.json"),
    path.join(claudeConfigDir, "credentials.json"),
  ];
  if (!isShadow && baseEnv.XDG_CONFIG_HOME?.trim()) {
    candidateFiles.push(path.join(baseEnv.XDG_CONFIG_HOME.trim(), "claude", ".credentials.json"));
  }

  for (const filePath of candidateFiles) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, "utf8");
      const record = extractOAuthRecordFromJson(raw);
      if (!record) continue;
      if (record.expiresAt !== null && record.expiresAt < nowMs - 60_000) {
        return {
          mode: "oauth-expired",
          credentialSource: path.basename(filePath),
          subscriptionType: record.subscriptionType,
          notice:
            "检测到本地 Claude OAuth 令牌已过期，请先发起一次对话或重新登录 Claude Code 以刷新凭据。",
        };
      }
      return {
        mode: "oauth",
        accessToken: record.accessToken,
        credentialSource: path.basename(filePath),
        subscriptionType: record.subscriptionType,
        rateLimitTier: record.rateLimitTier,
        expiresAt: record.expiresAt,
      };
    } catch {
      // try next candidate
    }
  }

  if (!isShadow && platform === "darwin") {
    const rawKeychain = await (options.readMacKeychainFn ?? readDefaultMacClaudeKeychain)();
    if (rawKeychain) {
      const record = extractOAuthRecordFromJson(rawKeychain);
      if (record) {
        if (record.expiresAt !== null && record.expiresAt < nowMs - 60_000) {
          return {
            mode: "oauth-expired",
            credentialSource: "macOS Keychain",
            subscriptionType: record.subscriptionType,
            notice: "检测到 macOS Keychain 中的 Claude OAuth 令牌已过期，请重新登录 Claude Code。",
          };
        }
        return {
          mode: "oauth",
          accessToken: record.accessToken,
          credentialSource: "macOS Keychain",
          subscriptionType: record.subscriptionType,
          rateLimitTier: record.rateLimitTier,
          expiresAt: record.expiresAt,
        };
      }
    }
  }

  return {
    mode: "missing",
    credentialSource: "none",
    configDir: claudeConfigDir,
    notice: `未在 ${claudeConfigDir} 检测到本地 OAuth 凭据文件 (.credentials.json)，当前展示本地 5h/24h/7d Token 统计。`,
  };
}

export function formatClaudeSubscriptionTierName(
  subscriptionType?: string | null,
  rateLimitTier?: string | null,
): string | null {
  const combined = `${subscriptionType ?? ""} ${rateLimitTier ?? ""}`.toLowerCase();
  if (combined.includes("enterprise")) return "Claude Enterprise";
  if (combined.includes("team")) return "Claude Team";
  if (combined.includes("max_20x") || combined.includes("20x")) return "Claude Max 20x";
  if (combined.includes("max_5x") || combined.includes("5x")) return "Claude Max 5x";
  if (combined.includes("max")) return "Claude Max";
  if (combined.includes("pro")) return "Claude Pro";
  if (subscriptionType?.trim()) return `Claude ${subscriptionType.trim()}`;
  return null;
}

interface RawClaudeUsageWindow {
  utilization?: unknown;
  resets_at?: unknown;
  is_enabled?: unknown;
}

function parseUtilizationToRemaining(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  // Anthropic's /api/oauth/usage always reports `utilization` on a 0..100 percentage scale
  const usedFraction = Math.min(1, Math.max(0, raw / 100));
  return Math.round((1 - usedFraction) * 10000) / 10000;
}

function parseResetTime(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : null;
}

function toBucket(
  raw: unknown,
  spec: { id: string; name: string; window: string; description?: string },
): OfficialQuotaBucket | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as RawClaudeUsageWindow;
  const remainingFraction = parseUtilizationToRemaining(rec.utilization);
  if (remainingFraction === null) return null;
  return {
    id: spec.id,
    name: spec.name,
    ...(spec.description ? { description: spec.description } : {}),
    window: spec.window,
    remainingFraction,
    resetTime: parseResetTime(rec.resets_at),
  };
}

/**
 * Converts Anthropic's `/api/oauth/usage` JSON payload into AGY Desktop's shared
 * `OfficialQuotaSnapshot` format for unified rendering in `OfficialQuotaBars`.
 */
export function parseClaudeOAuthUsagePayload(
  payload: unknown,
  options?: {
    fetchedAt?: number;
    profileSlug?: string | null;
    tierName?: string | null;
  },
): OfficialQuotaSnapshot | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const groups: OfficialQuotaGroup[] = [];

  const mainBuckets: OfficialQuotaBucket[] = [];
  const fiveHour = toBucket(obj.five_hour, {
    id: "claude-5h",
    name: "5h Window",
    window: "5h",
  });
  if (fiveHour) mainBuckets.push(fiveHour);

  const sevenDay = toBucket(obj.seven_day, {
    id: "claude-7d",
    name: "7d Weekly",
    window: "weekly",
  });
  if (sevenDay) mainBuckets.push(sevenDay);

  if (mainBuckets.length > 0) {
    groups.push({
      name: options?.tierName ? `${options.tierName} (5h / 7d)` : "Claude Subscription",
      description: "Anthropic OAuth rolling 5-hour session and 7-day weekly limits",
      buckets: mainBuckets,
    });
  }

  const modelBuckets: OfficialQuotaBucket[] = [];
  const opus = toBucket(obj.seven_day_opus, {
    id: "claude-7d-opus",
    name: "Opus (7d)",
    window: "opus-7d",
  });
  if (opus) modelBuckets.push(opus);

  const sonnet = toBucket(obj.seven_day_sonnet, {
    id: "claude-7d-sonnet",
    name: "Sonnet (7d)",
    window: "sonnet-7d",
  });
  if (sonnet) modelBuckets.push(sonnet);

  const cowork = toBucket(obj.seven_day_cowork, {
    id: "claude-7d-cowork",
    name: "Cowork (7d)",
    window: "cowork-7d",
  });
  if (cowork) modelBuckets.push(cowork);

  if (modelBuckets.length > 0) {
    groups.push({
      name: "Claude Model Caps (7d)",
      models: modelBuckets.map((b) => b.name),
      buckets: modelBuckets,
    });
  }

  if (obj.extra_usage && typeof obj.extra_usage === "object") {
    const extra = obj.extra_usage as RawClaudeUsageWindow;
    if (extra.is_enabled === true) {
      const extraBucket = toBucket(extra, {
        id: "claude-extra",
        name: "Extra Usage",
        window: "extra",
      });
      if (extraBucket) {
        groups.push({
          name: "Extra Usage",
          buckets: [extraBucket],
        });
      }
    }
  }

  if (groups.length === 0) return null;

  return {
    description: "Claude OAuth Usage",
    groups,
    fetchedAt: options?.fetchedAt ?? Date.now(),
    profileSlug: options?.profileSlug ?? null,
  };
}

function parseRetryAfterMs(headerVal: string | null): number {
  if (!headerVal?.trim()) return 0;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return 0;
}

export interface FetchClaudeOAuthQuotaResult {
  ok: boolean;
  snapshot: OfficialQuotaSnapshot | null;
  tierName: string | null;
  rateLimited?: boolean;
  retryAfterMs?: number;
  authExpired?: boolean;
  error?: string;
}

/**
 * Fetches Claude Code 5h/7d official subscription quota via Anthropic's OAuth usage endpoint
 * with a strict 10s timeout and explicit HTTP 429 cooldown signaling.
 */
export async function fetchClaudeOAuthQuota(options: {
  accessToken: string;
  profileSlug?: string | null;
  subscriptionType?: string | null;
  rateLimitTier?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<FetchClaudeOAuthQuotaResult> {
  const tierName = formatClaudeSubscriptionTierName(
    options.subscriptionType,
    options.rateLimitTier,
  );
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    return {
      ok: false,
      snapshot: null,
      tierName,
      error: "当前运行环境不支持 fetch，无法查询 Claude OAuth 额度。",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? CLAUDE_QUOTA_FETCH_TIMEOUT_MS,
  );
  try {
    const res = await fetchFn(CLAUDE_OAUTH_USAGE_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${options.accessToken}`,
        "anthropic-beta": CLAUDE_OAUTH_BETA_HEADER,
        "User-Agent": CLAUDE_OAUTH_USER_AGENT,
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (res.status === 429) {
      const retryAfterMs = Math.max(
        CLAUDE_QUOTA_429_COOLDOWN_MS,
        parseRetryAfterMs(res.headers?.get?.("retry-after") ?? null),
      );
      return {
        ok: false,
        snapshot: null,
        tierName,
        rateLimited: true,
        retryAfterMs,
        error: "Anthropic 额度接口触发频率限制 (HTTP 429)，已自动冷却 15 分钟以避免限流。",
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        snapshot: null,
        tierName,
        authExpired: true,
        error: `Claude OAuth 令牌无效或已过期 (HTTP ${res.status})，请重新登录 Claude Code。`,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        snapshot: null,
        tierName,
        error: `查询 Claude 额度失败 (HTTP ${res.status})`,
      };
    }

    const payload = (await res.json()) as unknown;
    const snapshot = parseClaudeOAuthUsagePayload(payload, {
      fetchedAt: options.nowMs ?? Date.now(),
      profileSlug: options.profileSlug ?? null,
      tierName,
    });
    if (!snapshot) {
      return {
        ok: false,
        snapshot: null,
        tierName,
        error: "Claude 额度接口返回数据中未包含有效的 5h/7d 窗口信息。",
      };
    }

    return {
      ok: true,
      snapshot,
      tierName,
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "查询 Claude 额度超时 (10s)，请检查网络或代理设置。"
        : err instanceof Error
          ? err.message
          : String(err);
    return {
      ok: false,
      snapshot: null,
      tierName,
      error: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}
