import { z } from "zod";
import type { AgentBackendKind } from "./agent.ts";
import type { AuthMethod } from "./common.ts";

export interface TokenUsageDay {
  day: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens?: number;
  turns: number;
  estimatedCostUsd: number;
}

export interface TokenUsageModel {
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens?: number;
  turns: number;
  estimatedCostUsd: number;
}

export interface TokenUsageProject {
  projectId: string | null;
  projectName: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens?: number;
  turns: number;
  estimatedCostUsd: number;
}

export interface TokenUsageBot {
  botId: string | null;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens?: number;
  turns: number;
  estimatedCostUsd: number;
  completedTurns?: number;
  failedTurns?: number;
  cancelledTurns?: number;
  avgTtftMs?: number | null;
  avgDurationMs?: number | null;
}

export interface TokenUsageStats {
  days: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalThinkingTokens: number;
  totalCachedReadTokens?: number;
  totalTurns: number;
  estimatedCostUsd: number;
  byDay: TokenUsageDay[];
  byModel: TokenUsageModel[];
  byProject: TokenUsageProject[];
  byBot?: TokenUsageBot[];
  /** Earliest turn `startedAt` (epoch ms) in SQLite that persisted `cached_read_tokens > 0`. */
  earliestCachedTurnAt?: number | null;
  /** Mapping from `sessions.acp_session_id` (brain conversation id) to `sessions.model_id`. */
  acpSessionModelMap?: Record<string, string>;
}

export type UnifiedUsageSource = "desktop-db" | "desktop-transcript" | "cli" | "ide";

export interface UnifiedUsageDay {
  day: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number;
  turns: number;
  estimatedCostUsd: number;
}

export interface UnifiedUsageBySource {
  source: UnifiedUsageSource;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number;
  turns: number;
  estimatedCostUsd: number;
  filesScanned: number;
}

export interface UnifiedUsageByModel {
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number;
  turns: number;
  estimatedCostUsd: number;
}

export interface UnifiedUsageByHour {
  hour: number;
  totalTokens: number;
  turns: number;
}

export interface UnifiedUsageReport {
  days: number;
  generatedAt: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalThinkingTokens: number;
  totalCachedReadTokens: number;
  totalTurns: number;
  estimatedCostUsd: number;
  cacheHitRatePct: number;
  byDay: UnifiedUsageDay[];
  bySource: UnifiedUsageBySource[];
  byModel: UnifiedUsageByModel[];
  byHour: UnifiedUsageByHour[];
  scannedPaths: string[];
}

export type QuotaModelGroup = "gemini" | "claude" | "gpt" | "other";

export function classifyModelGroup(modelId: string | null | undefined): QuotaModelGroup {
  const m = (modelId ?? "").toLowerCase();
  if (!m || m === "default" || m.includes("gemini") || m.includes("imagen") || m.includes("veo")) {
    return "gemini";
  }
  if (
    m.includes("claude") ||
    m.includes("anthropic") ||
    m.includes("sonnet") ||
    m.includes("opus") ||
    m.includes("haiku")
  ) {
    return "claude";
  }
  if (
    m.includes("gpt") ||
    m.includes("openai") ||
    /\bo[134](?:-|$)/.test(m) ||
    m.includes("codex")
  ) {
    return "gpt";
  }
  return "other";
}

export interface QuotaWindowSummary {
  windowHours: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  turns: number;
  estimatedCostUsd: number;
  oldestTurnAt: number | null;
}

export interface QuotaModelGroupUsage {
  group: QuotaModelGroup;
  label: string;
  tokens5h: number;
  turns5h: number;
  tokens24h: number;
  turns24h: number;
  tokens7d: number;
  turns7d: number;
  estimatedCost7dUsd: number;
  lastUsedAt: number | null;
}

export interface QuotaSummaryStats {
  window5h: QuotaWindowSummary;
  window24h: QuotaWindowSummary;
  window7d: QuotaWindowSummary;
  byModelGroup: QuotaModelGroupUsage[];
  scopedBackendId?: string | null;
}

export interface RateLimitNotice {
  modelId: string;
  modelGroup: QuotaModelGroup;
  hitAt: number;
  expiresAt: number;
  retryAttempt: number;
  message?: string;
  backendId?: string;
}

export const OfficialQuotaBucketSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  window: z.string(),
  remainingFraction: z.number().min(0).max(1),
  resetTime: z.string().nullable().default(null),
});
export type OfficialQuotaBucket = z.infer<typeof OfficialQuotaBucketSchema>;

export const OfficialQuotaGroupSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  models: z.array(z.string()).optional(),
  buckets: z.array(OfficialQuotaBucketSchema).default([]),
});
export type OfficialQuotaGroup = z.infer<typeof OfficialQuotaGroupSchema>;

export const OfficialQuotaSnapshotSchema = z.object({
  description: z.string().optional(),
  groups: z.array(OfficialQuotaGroupSchema).default([]),
  fetchedAt: z.number().int(),
  profileSlug: z.string().nullable().default(null),
});
export type OfficialQuotaSnapshot = z.infer<typeof OfficialQuotaSnapshotSchema>;

export interface QuotaStatus {
  state: "available" | "degraded" | "unauthenticated";
  authMethod: AuthMethod;
  profileName: string;
  credentialSource: string;
  summary: string;
  details: string;
  checkedAt: number;
  backendId?: string;
  backendKind?: AgentBackendKind;
  backendLabel?: string;
  supportsOfficialQuota?: boolean;
  officialQuotaSource?:
    | "agy-cli"
    | "claude-oauth"
    | "codex-oauth"
    | "gemini-oauth"
    | "copilot-oauth"
    | "opencode-go"
    | "kiro-aws"
    | "none"
    | null;
  officialQuotaNotice?: string | null;
  tierName?: string | null;
  tierId?: string | null;
  tierMultiple?: string | null;
  tierUpgradeUri?: string | null;
  window5h?: QuotaWindowSummary;
  window24h?: QuotaWindowSummary;
  window7d?: QuotaWindowSummary;
  byModelGroup?: QuotaModelGroupUsage[];
  rateLimitedModels?: RateLimitNotice[];
  officialQuota?: OfficialQuotaSnapshot | null;
}

/**
 * Extracts the Ultra tier multiplier (`5x` / `20x`) from subscription tier metadata,
 * or `null` when the plan does not advertise one.
 */
export function resolveAccountTierMultiple(
  tier:
    | { id?: string | null; name?: string | null; description?: string | null }
    | null
    | undefined,
): "5x" | "20x" | null {
  if (!tier) return null;
  const id = typeof tier.id === "string" ? tier.id.trim().toLowerCase() : "";
  const name = typeof tier.name === "string" ? tier.name.trim() : "";
  const description = typeof tier.description === "string" ? tier.description.trim() : "";
  const text = `${id} ${name} ${description}`;
  if (/(?:^|[-_\s])5x(?:$|[-_\s])|ultra[-_]?lite/i.test(text)) {
    return "5x";
  }
  if (
    /(?:^|[-_\s])20x(?:$|[-_\s])/i.test(text) ||
    id === "g1-ultra-tier" ||
    (/^g1-ultra(?:-[a-z0-9]+)?-tier$/i.test(id) && !/lite|5x/i.test(id))
  ) {
    return "20x";
  }
  return null;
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
  "配额已耗尽",
] as const;

/**
 * Checks whether an error message or provider payload indicates account credits/quota exhaustion.
 */
export function isOutOfCreditMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return OUT_OF_CREDIT_PHRASES.some((phrase) => lower.includes(phrase));
}
