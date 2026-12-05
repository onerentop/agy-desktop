import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentBackendConfig, OfficialQuotaSnapshot, QuotaStatus } from "@agy-desktop/shared";

export const DEFAULT_PROVIDER_QUOTA_CACHE_TTL_MS = 5 * 60_000;
export const DEFAULT_PROVIDER_QUOTA_429_COOLDOWN_MS = 5 * 60_000;
export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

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

export function resolveShadowBaseDir(
  backendConfig: AgentBackendConfig,
  profilesRootDir?: string | null,
): string {
  const customShadow = backendConfig.shadowHomeDir?.trim();
  if (customShadow) return path.resolve(customShadow);
  const root = profilesRootDir?.trim() || path.join(os.tmpdir(), "agy-backend-profiles");
  return path.join(path.resolve(root), safeShadowSlug(backendConfig.id));
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
}

export function parseTimestampToIso(raw: unknown, _nowMs = Date.now()): string | null {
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

export function parseRelativeResetSeconds(seconds: unknown, nowMs = Date.now()): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(nowMs + Math.round(seconds * 1000)).toISOString();
}

export function parseRetryAfterMs(headerVal: string | null): number {
  if (!headerVal?.trim()) return 0;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000);
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return 0;
}

export function readJsonFileSafe(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function fetchWithTimeout(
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
