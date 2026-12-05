import {
  type OfficialQuotaBucket,
  type OfficialQuotaGroup,
  type OfficialQuotaSnapshot,
  resolveAccountTierMultiple,
} from "@agy-desktop/shared";
import type { AcpAccountTier } from "./types.ts";

const AGY_SIGN_IN_PROMPT_RE = /Authentication required/i;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

/**
 * Returns `true` only for Google OAuth / Gemini Enterprise subscription sign-ins that support
 * `agy -p /usage` quota queries (API Key and Vertex AI are governed externally).
 */
export function isOAuthPlanAuthMethod(method: string | null | undefined): boolean {
  return method === "oauth-personal" || method === "oauth-business";
}

/**
 * Detects whether `agy` print-mode output is prompting to open a browser sign-in flow.
 */
export function isAgyAuthRequiredOutput(text: string): boolean {
  return AGY_SIGN_IN_PROMPT_RE.test(text);
}

/**
 * Extracts the official subscription tier metadata advertised by `agy acp` in
 * `session/new` (or `session/resume`) `_meta.antigravity.tier`.
 */
export function parseAcpAccountTier(meta: unknown): AcpAccountTier | null {
  if (!meta || typeof meta !== "object") return null;
  const antigravity = (meta as Record<string, unknown>).antigravity;
  if (!antigravity || typeof antigravity !== "object") return null;
  const tier = (antigravity as Record<string, unknown>).tier;
  if (!tier || typeof tier !== "object") return null;
  const tierObj = tier as Record<string, unknown>;
  const name = typeof tierObj.name === "string" ? tierObj.name.trim() : "";
  if (!name) return null;
  const id = typeof tierObj.id === "string" && tierObj.id.trim() ? tierObj.id.trim() : null;
  const description =
    typeof tierObj.description === "string" && tierObj.description.trim()
      ? tierObj.description.trim()
      : null;
  const upgradeUri =
    typeof tierObj.upgradeUri === "string" && tierObj.upgradeUri.trim()
      ? tierObj.upgradeUri.trim()
      : null;
  const multiple = resolveAccountTierMultiple({ id, name, description });
  return { name, id, multiple, upgradeUri };
}

function normalizeKnownQuotaWindow(rawWindow: string): string | null {
  const lower = rawWindow.trim().toLowerCase();
  if (!lower) return null;
  if (lower === "5h" || lower === "five_hour" || lower === "5-hour" || lower === "five-hour") {
    return "5h";
  }
  if (
    lower === "weekly" ||
    lower === "7d" ||
    lower === "1w" ||
    lower === "seven_day" ||
    lower === "seven-day"
  ) {
    return "weekly";
  }
  return rawWindow.trim();
}

function inferQuotaBucketWindow(
  bucket: Record<string, unknown>,
  parsedResetMs: number | null,
  fetchedAt: number,
): string {
  if (typeof bucket.window === "string") {
    const normalized = normalizeKnownQuotaWindow(bucket.window);
    if (normalized) return normalized;
  }
  const hints = [bucket.id, bucket.name]
    .filter((v): v is string => typeof v === "string" && v.trim() !== "")
    .join(" ");
  if (/\b(?:5h|five[\s_-]*hour|5[\s_-]*hour)\b/i.test(hints)) return "5h";
  if (/\b(?:weekly|7d|1w|seven[\s_-]*day)\b/i.test(hints)) return "weekly";
  if (parsedResetMs !== null && parsedResetMs > fetchedAt) {
    return parsedResetMs <= fetchedAt + SIX_HOURS_MS ? "5h" : "weekly";
  }
  return "unknown";
}

function extractUsageGroupModels(group: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (value: string) => {
    const cleaned = value.trim().replace(/(?<=[a-z0-9)])\.+$/i, "");
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    out.push(cleaned);
  };
  if (Array.isArray(group.models)) {
    for (const item of group.models) {
      if (typeof item === "string") {
        add(item);
      } else if (item && typeof item === "object") {
        const entry = item as Record<string, unknown>;
        const name = typeof entry.name === "string" ? entry.name : entry.id;
        if (typeof name === "string") add(name);
      }
    }
  }
  if (typeof group.description === "string") {
    const listed = /(?:^|\r?\n)\s*Models within this group:\s*([^\r\n]+)/i.exec(
      group.description.trim(),
    );
    if (listed?.[1]) {
      for (const m of listed[1].split(",")) {
        add(m);
      }
    }
  }
  return out;
}

/**
 * Parses the structured JSON output of `agy -p /usage --output-format json` into an
 * `OfficialQuotaSnapshot` for graphical display in the desktop UI.
 */
export function parseAgyUsageJson(
  rawStdout: string,
  fetchedAt = Date.now(),
  profileSlug: string | null = null,
): OfficialQuotaSnapshot | null {
  const trimmed = rawStdout.trim();
  if (!trimmed) return null;

  // Locate the JSON object even if proxy/env wrappers print prefix lines before `{`.
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const lines = trimmed.split(/\r?\n/).reverse();
    for (const line of lines) {
      const candidate = line.trim();
      if (!candidate.startsWith("{") || !candidate.endsWith("}")) continue;
      try {
        parsed = JSON.parse(candidate) as Record<string, unknown>;
        break;
      } catch {
        // continue scanning
      }
    }
  }
  if (!parsed || typeof parsed !== "object") return null;
  if (parsed.status === "ERROR") return null;

  const command = parsed.command as Record<string, unknown> | undefined;
  const data = (command?.data ?? parsed.data ?? parsed) as Record<string, unknown> | undefined;
  if (!data || !Array.isArray(data.groups)) return null;

  const groups: OfficialQuotaGroup[] = [];
  for (const rawGroup of data.groups) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const g = rawGroup as Record<string, unknown>;
    const name = typeof g.name === "string" ? g.name.trim() : "";
    if (!name) continue;
    const description =
      typeof g.description === "string" && g.description.trim() ? g.description.trim() : undefined;
    const models = extractUsageGroupModels(g);
    const rawBuckets = Array.isArray(g.buckets) ? g.buckets : [];
    const buckets: OfficialQuotaBucket[] = [];
    for (const rawBucket of rawBuckets) {
      if (!rawBucket || typeof rawBucket !== "object") continue;
      const b = rawBucket as Record<string, unknown>;

      const rawReset =
        typeof b.reset_time === "string" && b.reset_time.trim()
          ? b.reset_time.trim()
          : typeof b.resetTime === "string" && b.resetTime.trim()
            ? b.resetTime.trim()
            : null;
      const parsedResetMs = rawReset ? Date.parse(rawReset) : Number.NaN;
      // Filter Unix Epoch (`1970-01-01T00:00:00Z`) emitted for untouched buckets.
      const validResetMs =
        Number.isFinite(parsedResetMs) && parsedResetMs > 0 ? parsedResetMs : null;
      const resetTime = validResetMs !== null ? rawReset : null;

      const rawFraction =
        b.remaining_fraction !== undefined ? b.remaining_fraction : b.remainingFraction;
      let fractionRaw =
        typeof rawFraction === "number" && Number.isFinite(rawFraction) ? rawFraction : null;
      // Proto3 JSON omits zero-valued defaults; treat explicitly disabled buckets or omitted
      // fractions paired with an active future reset timestamp as 0% remaining.
      if (fractionRaw === null && (rawFraction === undefined || rawFraction === null)) {
        if (b.disabled === true || (validResetMs !== null && validResetMs > fetchedAt)) {
          fractionRaw = 0;
        }
      }
      if (fractionRaw === null) continue;
      const remainingFraction = Math.max(0, Math.min(1, fractionRaw));

      const windowVal = inferQuotaBucketWindow(b, validResetMs, fetchedAt);
      const id =
        typeof b.id === "string" && b.id.trim()
          ? b.id.trim()
          : `${name.toLowerCase()}-${windowVal}`;
      const bucketName =
        typeof b.name === "string" && b.name.trim() ? b.name.trim() : `${windowVal} limit`;
      const bucketDesc =
        typeof b.description === "string" && b.description.trim()
          ? b.description.trim()
          : undefined;
      buckets.push({
        id,
        name: bucketName,
        description: bucketDesc,
        window: windowVal,
        remainingFraction,
        resetTime,
      });
    }
    if (buckets.length > 0) {
      // Show 5h rolling window first, then weekly
      buckets.sort((a, b) => {
        const rank = (w: string) => (w === "5h" ? 0 : w === "weekly" ? 1 : 2);
        return rank(a.window) - rank(b.window);
      });
      groups.push({
        name,
        description,
        ...(models.length > 0 ? { models } : {}),
        buckets,
      });
    }
  }

  if (groups.length === 0) return null;
  const topDescription =
    typeof data.description === "string" && data.description.trim()
      ? data.description.trim()
      : undefined;
  return {
    description: topDescription,
    groups,
    fetchedAt,
    profileSlug,
  };
}
