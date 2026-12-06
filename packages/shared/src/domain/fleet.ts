import { z } from "zod";
import type { ModelOption } from "./common.ts";

export const FleetPolicyModeSchema = z.enum(["saver", "balanced", "max"]);
export type FleetPolicyMode = z.infer<typeof FleetPolicyModeSchema>;

export const FleetIsolationModeSchema = z.enum(["auto", "shared", "worktree"]);
export type FleetIsolationMode = z.infer<typeof FleetIsolationModeSchema>;

export const FleetTaskPrioritySchema = z.enum(["urgent", "high", "medium", "low"]);
export type FleetTaskPriority = z.infer<typeof FleetTaskPrioritySchema>;

export const FleetQueueReasonSchema = z.enum(["slot", "memory", "cpu", "retry"]);
export type FleetQueueReason = z.infer<typeof FleetQueueReasonSchema>;

export const MemoryPressureLevelSchema = z.enum(["normal", "warning", "critical"]);
export type MemoryPressureLevel = z.infer<typeof MemoryPressureLevelSchema>;

export const FleetAgentKindSchema = z.enum(["main", "worker", "background", "external"]);
export type FleetAgentKind = z.infer<typeof FleetAgentKindSchema>;

export const FleetBoardStatusSchema = z.enum(["todo", "running", "paused", "done"]);
export type FleetBoardStatus = z.infer<typeof FleetBoardStatusSchema>;

export const ModelDifficultyTierSchema = z.enum(["fast", "balanced", "deep"]);
export type ModelDifficultyTier = z.infer<typeof ModelDifficultyTierSchema>;

export const FleetConfigSchema = z.object({
  policyMode: FleetPolicyModeSchema.default("balanced"),
  defaultIsolation: FleetIsolationModeSchema.default("auto"),
  cloneIgnoredDepsOnWorktree: z.boolean().default(true),
  workerReuseEnabled: z.boolean().default(true),
  workerReuseTtlMinutes: z.number().int().min(5).max(240).default(60),
  autoSteerOnFileConflict: z.boolean().default(true),
  memoryGovernorEnabled: z.boolean().default(true),
  cpuThrottlePercent: z.number().int().min(50).max(99).default(85),
  memoryWarningFreePercent: z.number().int().min(5).max(40).default(15),
  memoryCriticalFreePercent: z.number().int().min(2).max(25).default(7),
  autoRouteModelByDifficulty: z.boolean().default(false),
});
export type FleetConfig = z.infer<typeof FleetConfigSchema>;

export const DEFAULT_FLEET_CONFIG: FleetConfig = {
  policyMode: "balanced",
  defaultIsolation: "auto",
  cloneIgnoredDepsOnWorktree: true,
  workerReuseEnabled: true,
  workerReuseTtlMinutes: 60,
  autoSteerOnFileConflict: true,
  memoryGovernorEnabled: true,
  cpuThrottlePercent: 85,
  memoryWarningFreePercent: 15,
  memoryCriticalFreePercent: 7,
  autoRouteModelByDifficulty: false,
};

export const SystemResourceSnapshotSchema = z.object({
  sampledAt: z.number().int(),
  totalMemoryBytes: z.number().nonnegative(),
  availableMemoryBytes: z.number().nonnegative(),
  usedMemoryBytes: z.number().nonnegative(),
  memoryUsedPercent: z.number().min(0).max(100),
  memoryFreePercent: z.number().min(0).max(100),
  cpuUsagePercent: z.number().min(0).max(100),
  pressure: MemoryPressureLevelSchema,
});
export type SystemResourceSnapshot = z.infer<typeof SystemResourceSnapshotSchema>;

export const ExternalCliProcessSchema = z.object({
  pid: z.number().int().positive(),
  name: z.string(),
  cliKind: z.string(),
  commandLine: z.string().default(""),
  cwd: z.string().nullable().default(null),
  rssBytes: z.number().nonnegative().default(0),
  cpuPercent: z.number().min(0).max(100).default(0),
  startedAt: z.number().int().nullable().default(null),
  idle: z.boolean().default(true),
  managedByAgy: z.boolean().default(false),
});
export type ExternalCliProcess = z.infer<typeof ExternalCliProcessSchema>;

export const FleetFileConflictEventSchema = z.object({
  id: z.string(),
  path: z.string(),
  winnerSessionId: z.string(),
  winnerTitle: z.string(),
  winnerPriority: FleetTaskPrioritySchema,
  loserSessionId: z.string(),
  loserTitle: z.string(),
  loserPriority: FleetTaskPrioritySchema,
  steered: z.boolean(),
  createdAt: z.number().int(),
});
export type FleetFileConflictEvent = z.infer<typeof FleetFileConflictEventSchema>;

export const FleetAgentItemSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  title: z.string(),
  kind: FleetAgentKindSchema,
  status: FleetBoardStatusSchema,
  rawStatus: z.string(),
  projectId: z.string().nullable().default(null),
  projectName: z.string().nullable().default(null),
  parentSessionId: z.string().nullable().default(null),
  backendId: z.string().nullable().default(null),
  modelId: z.string().nullable().default(null),
  worktreePath: z.string().nullable().default(null),
  isWorktree: z.boolean().default(false),
  priority: FleetTaskPrioritySchema.default("medium"),
  queueReason: FleetQueueReasonSchema.nullable().default(null),
  needsAttention: z.boolean().default(false),
  attentionReason: z.string().nullable().default(null),
  frozen: z.boolean().default(false),
  pid: z.number().int().nullable().default(null),
  rssBytes: z.number().nonnegative().default(0),
  startedAt: z.number().int().nullable().default(null),
  updatedAt: z.number().int(),
  reusableUntil: z.number().int().nullable().default(null),
  borrowedSlot: z.boolean().default(false),
  claimedFiles: z.array(z.string()).default([]),
  lastSteerMessage: z.string().nullable().default(null),
});
export type FleetAgentItem = z.infer<typeof FleetAgentItemSchema>;

export const FleetReusableWorkerInfoSchema = z.object({
  key: z.string(),
  sessionId: z.string(),
  parentSessionId: z.string(),
  title: z.string(),
  backendId: z.string().nullable(),
  modelId: z.string().nullable(),
  subagentSlug: z.string().nullable(),
  cwd: z.string(),
  idleSince: z.number().int(),
  expiresAt: z.number().int(),
  reuseCount: z.number().int().nonnegative(),
});
export type FleetReusableWorkerInfo = z.infer<typeof FleetReusableWorkerInfoSchema>;

export const FleetSnapshotSchema = z.object({
  policyMode: FleetPolicyModeSchema,
  maxSlots: z.number().int().positive(),
  activeSlots: z.number().int().nonnegative(),
  queuedCount: z.number().int().nonnegative(),
  borrowedSlots: z.number().int().nonnegative(),
  frozenCount: z.number().int().nonnegative(),
  reusableWorkersCount: z.number().int().nonnegative(),
  resources: SystemResourceSnapshotSchema,
  agents: z.array(FleetAgentItemSchema),
  externalProcesses: z.array(ExternalCliProcessSchema),
  recentConflicts: z.array(FleetFileConflictEventSchema),
  updatedAt: z.number().int(),
});
export type FleetSnapshot = z.infer<typeof FleetSnapshotSchema>;

export const FLEET_PRIORITY_WEIGHT: Record<FleetTaskPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Resolves the hard concurrency cap for a given Fleet policy mode.
 */
export function resolveFleetPolicyMaxSlots(
  policyMode: FleetPolicyMode,
  configuredMaxWorkers?: number,
): number {
  const configured =
    typeof configuredMaxWorkers === "number" && Number.isFinite(configuredMaxWorkers)
      ? Math.max(1, Math.min(16, Math.trunc(configuredMaxWorkers)))
      : 10;
  switch (policyMode) {
    case "saver":
      return Math.min(5, configured);
    case "balanced":
      return Math.max(4, Math.min(10, Math.max(configured, 10)));
    case "max":
      return 16;
  }
}

/**
 * Evaluates system memory pressure level from free memory percentage and thresholds.
 */
export function evaluateMemoryPressure(
  memoryFreePercent: number,
  options?: { warningFreePercent?: number; criticalFreePercent?: number },
): MemoryPressureLevel {
  const critical = options?.criticalFreePercent ?? 7;
  const warning = Math.max(critical + 1, options?.warningFreePercent ?? 15);
  if (!Number.isFinite(memoryFreePercent)) return "normal";
  if (memoryFreePercent <= critical) return "critical";
  if (memoryFreePercent <= warning) return "warning";
  return "normal";
}

/**
 * Classifies a model option into a capability tier (higher score = deeper reasoning/flagship).
 */
export function scoreModelCapability(model: Pick<ModelOption, "id" | "name">): number {
  const text = `${model.id} ${model.name}`.toLowerCase();
  let score = 50;
  if (/\b(opus|o1|o3|pro-ultra|neon|hydrogen|deep|reasoner|r1)\b/.test(text)) score += 35;
  else if (/\b(sonnet|pro|gpt-5|gpt-4\.1|codex|kimi|qwen3-coder)\b/.test(text)) score += 18;
  else if (/\b(flash|haiku|mini|nano|lite|fast|turbo|small)\b/.test(text)) score -= 25;

  if (/\b(lite|nano|8b|7b|mini)\b/.test(text)) score -= 12;
  if (/\b(max|ultra|high|4\.6|5\.5|2\.5-pro|3-pro)\b/.test(text)) score += 8;
  return score;
}

/**
 * Automatically selects the most fitting model + thought level from the available catalog
 * for a requested task difficulty tier (`fast` | `balanced` | `deep`).
 */
export function selectModelForDifficulty(
  difficulty: ModelDifficultyTier,
  models: readonly ModelOption[],
): { modelId: string; thoughtLevel: string | null } | null {
  const candidates = models.filter(
    (m) =>
      m.id.trim().length > 0 && !/orchestrator/i.test(m.id) && !/^orchestrator\b/i.test(m.name),
  );
  if (candidates.length === 0) return null;

  const ranked = [...candidates].sort((a, b) => scoreModelCapability(a) - scoreModelCapability(b));
  let chosen: ModelOption | undefined;
  let preferredEffort: string;
  if (difficulty === "fast") {
    chosen = ranked[0];
    preferredEffort = "low";
  } else if (difficulty === "deep") {
    chosen = ranked[ranked.length - 1];
    preferredEffort = "high";
  } else {
    chosen = ranked[Math.floor((ranked.length - 1) / 2)];
    preferredEffort = "medium";
  }
  if (!chosen) return null;

  const supported = (chosen.thoughtLevels ?? []).map((lvl) => lvl.value.trim().toLowerCase());
  const thoughtLevel =
    supported.length === 0
      ? preferredEffort
      : supported.includes(preferredEffort)
        ? preferredEffort
        : (supported[0] ?? null);

  return { modelId: chosen.id, thoughtLevel };
}
