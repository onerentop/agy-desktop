import { z } from "zod";
import { type ModelOption, PermissionModeSchema, type ThoughtLevelOption } from "./common.ts";

export const SubagentScopeSchema = z.enum(["builtin", "global", "project"]);
export type SubagentScope = z.infer<typeof SubagentScopeSchema>;

export const CustomSubagentSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  systemPrompt: z.string(),
  model: z.string().nullable(),
  thoughtLevel: z.string().nullable().optional(),
  backendId: z.string().nullable().optional(),
  preferFastModel: z.boolean().optional(),
  permissionMode: PermissionModeSchema.nullable(),
  enabled: z.boolean(),
  scope: SubagentScopeSchema.optional(),
  tools: z.array(z.string()).optional(),
  sourcePath: z.string().nullable().optional(),
  readonly: z.boolean().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type CustomSubagent = z.infer<typeof CustomSubagentSchema>;

export const WorkerStatusSchema = z.enum(["idle", "running", "completed", "failed", "cancelled"]);
export type WorkerStatus = z.infer<typeof WorkerStatusSchema>;

export interface WorkerStepPreview {
  toolCallId: string;
  title: string;
  kind: string;
  status: "pending" | "in_progress" | "completed" | "failed";
}

export interface WorkerMetricsSummary {
  sessionId: string;
  parentSessionId: string;
  stepCount: number;
  durationMs: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Completed per-turn `[startedAt, endedAt]` execution intervals so multi-turn idle gaps are excluded. */
  turnIntervals?: Array<[number, number]>;
  /** Start timestamp of the currently running turn, if any. */
  activeTurnStartedAt?: number | null;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  modelId: string | null;
  recentSteps: WorkerStepPreview[];
}

export const AgentBackendKindSchema = z.enum([
  "antigravity",
  "claude-code",
  "codex",
  "opencode",
  "gemini-cli",
  "copilot",
  "cursor",
  "kiro",
  "custom-acp",
]);
export type AgentBackendKind = z.infer<typeof AgentBackendKindSchema>;

const NATIVE_AGENTS_MD_KINDS = new Set<AgentBackendKind>([
  "antigravity",
  "codex",
  "opencode",
  "copilot",
  "cursor",
]);

/**
 * Whether the backend natively discovers and injects workspace-root `AGENTS.md` on its own.
 * Backends defaulting to other instruction files (e.g. `claude-code` -> `CLAUDE.md`,
 * `gemini-cli` -> `GEMINI.md`, `kiro` -> `.kiro/steering/`, or `custom-acp`) return `false`
 * so AGY Desktop explicitly injects `AGENTS.md` into `[PROJECT INSTRUCTIONS]`.
 */
export function backendNativelyReadsAgentsMd(kind: AgentBackendKind | null | undefined): boolean {
  return Boolean(kind && NATIVE_AGENTS_MD_KINDS.has(kind));
}

export const AgentBackendCapabilitiesSchema = z.object({
  supportsProfileIsolation: z.boolean(),
  supportsQuota: z.boolean(),
  supportsPrewarmPool: z.boolean(),
  supportsMcpServers: z.boolean(),
  supportsCustomAuth: z.boolean(),
});
export type AgentBackendCapabilities = z.infer<typeof AgentBackendCapabilitiesSchema>;

export const BackendIsolationModeSchema = z.enum(["inherit", "shadow"]);
export type BackendIsolationMode = z.infer<typeof BackendIsolationModeSchema>;

export const AcpDistributionKindSchema = z.enum(["binary", "npx", "uvx"]);
export type AcpDistributionKind = z.infer<typeof AcpDistributionKindSchema>;

export const AcpDistributionPreferenceSchema = z.enum(["auto", "binary", "npx", "uvx"]);
export type AcpDistributionPreference = z.infer<typeof AcpDistributionPreferenceSchema>;

export const AcpAuthMethodTypeSchema = z.enum(["agent", "terminal", "env_var"]);
export type AcpAuthMethodType = z.infer<typeof AcpAuthMethodTypeSchema>;

export const AcpAuthMethodSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().default(null),
  type: AcpAuthMethodTypeSchema.default("agent"),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  envVarNames: z.array(z.string()).optional(),
  commandHint: z.string().nullable().optional(),
  link: z.string().nullable().optional(),
});
export type AcpAuthMethod = z.infer<typeof AcpAuthMethodSchema>;

export const BackendAuthStateSchema = z.enum(["ready", "auth_required", "unverified"]);
export type BackendAuthState = z.infer<typeof BackendAuthStateSchema>;

export const BackendAuthFlowPhaseSchema = z.enum([
  "idle",
  "starting",
  "waiting",
  "verifying",
  "succeeded",
  "failed",
  "cancelled",
]);
export type BackendAuthFlowPhase = z.infer<typeof BackendAuthFlowPhaseSchema>;

export const BackendAuthFlowStateSchema = z.object({
  backendId: z.string(),
  phase: BackendAuthFlowPhaseSchema,
  flowId: z.string().nullable().default(null),
  methodId: z.string().nullable().default(null),
  authUrl: z.string().nullable().default(null),
  terminalId: z.string().nullable().default(null),
  commandHint: z.string().nullable().default(null),
  acceptsAuthCode: z.boolean().optional().default(false),
  requiredEnvVars: z.array(z.string()).default([]),
  availableMethods: z.array(AcpAuthMethodSchema).default([]),
  link: z.string().nullable().default(null),
  message: z.string().nullable().default(null),
});
export type BackendAuthFlowState = z.infer<typeof BackendAuthFlowStateSchema>;

export const AcpRegistryAgentSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  description: z.string().default(""),
  authors: z.array(z.string()).default([]),
  license: z.string().nullable().default(null),
  website: z.string().nullable().default(null),
  repository: z.string().nullable().default(null),
  icon: z.string().nullable().default(null),
  distributions: z.array(AcpDistributionKindSchema).default([]),
  installedVersion: z.string().nullable().default(null),
  compatible: z.boolean().default(true),
});
export type AcpRegistryAgentSummary = z.infer<typeof AcpRegistryAgentSummarySchema>;

export const AgentBackendSourceSchema = z.enum(["builtin", "registry", "local"]);
export type AgentBackendSource = z.infer<typeof AgentBackendSourceSchema>;

export const ProviderAccentKeySchema = z.enum([
  "default",
  "running",
  "success",
  "warning",
  "error",
]);
export type ProviderAccentKey = z.infer<typeof ProviderAccentKeySchema>;

export const BackendNativeSessionCapsSchema = z.object({
  canList: z.boolean().default(false),
  canLoad: z.boolean().default(false),
  canResume: z.boolean().default(false),
  canDelete: z.boolean().default(false),
});
export type BackendNativeSessionCaps = z.infer<typeof BackendNativeSessionCapsSchema>;

export const ExternalAcpSessionEntrySchema = z.object({
  sessionId: z.string(),
  title: z.string().nullable().default(null),
  cwd: z.string().nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  importedSessionId: z.string().nullable().default(null),
});
export type ExternalAcpSessionEntry = z.infer<typeof ExternalAcpSessionEntrySchema>;

export const AgentBackendConfigSchema = z.object({
  id: z.string().min(1),
  kind: AgentBackendKindSchema,
  label: z.string().min(1),
  enabled: z.boolean().default(true),
  command: z.string().nullable().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  builtin: z.boolean().optional(),
  configured: z.boolean().optional(),
  accentColor: z.string().nullable().optional(),
  favoriteModels: z.array(z.string()).optional(),
  hiddenModels: z.array(z.string()).optional(),
  source: AgentBackendSourceSchema.optional(),
  registryAgentId: z.string().nullable().optional(),
  distribution: AcpDistributionPreferenceSchema.optional(),
  authMethodId: z.string().nullable().optional(),
  customModels: z.array(z.string()).optional(),
  isolationMode: BackendIsolationModeSchema.optional(),
  shadowHomeDir: z.string().nullable().optional(),
  mirrorSharedConfig: z.boolean().optional(),
});
export type AgentBackendConfig = z.infer<typeof AgentBackendConfigSchema>;

export const AgentBackendStatusSchema = z.object({
  id: z.string(),
  kind: AgentBackendKindSchema,
  label: z.string(),
  enabled: z.boolean(),
  builtin: z.boolean(),
  configured: z.boolean().optional(),
  accentColor: z.string().nullable().optional(),
  favoriteModels: z.array(z.string()).optional(),
  hiddenModels: z.array(z.string()).optional(),
  available: z.boolean(),
  resolvedPath: z.string().nullable(),
  version: z.string().nullable(),
  error: z.string().nullable(),
  capabilities: AgentBackendCapabilitiesSchema,
  command: z.string().nullable().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  source: AgentBackendSourceSchema.optional(),
  registryAgentId: z.string().nullable().optional(),
  distribution: AcpDistributionPreferenceSchema.optional(),
  authMethodId: z.string().nullable().optional(),
  customModels: z.array(z.string()).optional(),
  authState: BackendAuthStateSchema.optional(),
  authMethods: z.array(AcpAuthMethodSchema).optional(),
  canLogout: z.boolean().optional(),
  nativeSessions: BackendNativeSessionCapsSchema.optional(),
  installedVersion: z.string().nullable().optional(),
  compatibilityWarning: z.string().nullable().optional(),
  isolationMode: BackendIsolationModeSchema.optional(),
  shadowHomeDir: z.string().nullable().optional(),
  mirrorSharedConfig: z.boolean().optional(),
  bridgeMode: z.enum(["native", "managed", "npx-fallback"]).nullable().optional(),
  canInstallBridge: z.boolean().optional(),
});
export type AgentBackendStatus = z.infer<typeof AgentBackendStatusSchema>;

/**
 * Returns true if the backend represents an explicitly configured ProviderInstance
 * (always true for `antigravity`, custom user instances, or persisted builtin overrides).
 */
export function isConfiguredProviderInstance(
  backend: Pick<AgentBackendConfig | AgentBackendStatus, "id" | "builtin" | "configured">,
  persistedIds?: ReadonlySet<string>,
): boolean {
  if (backend.id === "antigravity") return true;
  if (backend.configured === true) return true;
  if (backend.configured === false) return false;
  if (!backend.builtin) return true;
  return Boolean(persistedIds?.has(backend.id));
}

export const CustomModeSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  systemPrompt: z.string(),
  defaultMaxTurns: z.number().int(),
  defaultMaxTokens: z.number().int(),
  permissionMode: PermissionModeSchema.nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type CustomMode = z.infer<typeof CustomModeSchema>;

export const ModeRunStateSchema = z.enum([
  "running",
  "paused",
  "waiting_user",
  "budget_exhausted",
  "completed",
  "stopped",
  "failed",
]);
export type ModeRunState = z.infer<typeof ModeRunStateSchema>;

export const ModeRunSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  modeId: z.string(),
  input: z.string(),
  stageId: z.string(),
  state: ModeRunStateSchema,
  waitReason: z.string().nullable(),
  roundsCompleted: z.number().int(),
  maxTurns: z.number().int(),
  tokensUsed: z.number().int(),
  maxTokens: z.number().int(),
  elapsedMs: z.number().int(),
  activeSinceMs: z.number().int().nullable(),
  completionReport: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  finishedAt: z.number().int().nullable(),
});
export type ModeRun = z.infer<typeof ModeRunSchema>;

const CLAUDE_EFFORT_LEVELS: readonly ThoughtLevelOption[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "XHigh" },
  { value: "max", label: "Max" },
];

const CODEX_EFFORT_LEVELS: readonly ThoughtLevelOption[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "XHigh" },
];

/**
 * Built-in curated preset models & reasoning effort options per third-party ACP backend kind
 * so users can select models & effort levels out-of-the-box before the first live probe.
 */
export function getBuiltinBackendPresetModels(kind: AgentBackendKind): ModelOption[] {
  switch (kind) {
    case "claude-code":
      return [
        {
          id: "sonnet",
          name: "Claude Sonnet",
          description: "Claude Code default balanced model",
          thoughtLevels: [...CLAUDE_EFFORT_LEVELS],
        },
        {
          id: "opus",
          name: "Claude Opus",
          description: "Flagship model for complex reasoning",
          thoughtLevels: [...CLAUDE_EFFORT_LEVELS],
        },
        {
          id: "opus[1m]",
          name: "Claude Opus (1M Context)",
          description: "Extended 1M context window",
          thoughtLevels: [...CLAUDE_EFFORT_LEVELS],
        },
        {
          id: "haiku",
          name: "Claude Haiku",
          description: "Fast lightweight model",
          thoughtLevels: [],
        },
        {
          id: "claude-opus-5-5",
          name: "Claude Opus 5.5",
          description: "Next-gen flagship reasoning model",
          thoughtLevels: [...CLAUDE_EFFORT_LEVELS],
        },
        {
          id: "claude-sonnet-5-5",
          name: "Claude Sonnet 5.5",
          description: "Next-gen balanced coding model",
          thoughtLevels: [...CLAUDE_EFFORT_LEVELS],
        },
        {
          id: "claude-fable-5-2",
          name: "Claude Fable 5.2",
          description: "Creative & architectural synthesis model",
          thoughtLevels: [...CLAUDE_EFFORT_LEVELS],
        },
        {
          id: "claude-haiku-5-5",
          name: "Claude Haiku 5.5",
          description: "Next-gen fast lightweight model",
          thoughtLevels: [],
        },
        {
          id: "claude-opus-4-6",
          name: "Claude Opus 4.6",
          description: "Pinned Claude Opus 4.6 release",
          thoughtLevels: [...CLAUDE_EFFORT_LEVELS],
        },
        {
          id: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          description: "Pinned Claude Sonnet 4.6 release",
          thoughtLevels: [...CLAUDE_EFFORT_LEVELS],
        },
        {
          id: "claude-haiku-4-5",
          name: "Claude Haiku 4.5",
          description: "Pinned Claude Haiku 4.5 release",
          thoughtLevels: [],
        },
      ];
    case "codex":
      return [
        {
          id: "gpt-6.1-sol",
          name: "GPT-6.1 Sol",
          description: "Flagship next-gen Codex reasoning model",
          thoughtLevels: [...CODEX_EFFORT_LEVELS],
        },
        {
          id: "gpt-6-astra",
          name: "GPT-6 Astra",
          description: "High-capability general & coding model",
          thoughtLevels: [...CODEX_EFFORT_LEVELS],
        },
        {
          id: "gpt-6-luna",
          name: "GPT-6 Luna",
          description: "Fast responsive Codex model",
          thoughtLevels: [...CODEX_EFFORT_LEVELS],
        },
        {
          id: "gpt-5.4",
          name: "GPT-5.4",
          description: "Flagship Codex model",
          thoughtLevels: [...CODEX_EFFORT_LEVELS],
        },
        {
          id: "gpt-5.3-codex",
          name: "GPT-5.3 Codex",
          description: "Specialized coding model",
          thoughtLevels: [...CODEX_EFFORT_LEVELS],
        },
        {
          id: "gpt-5.4-mini",
          name: "GPT-5.4 Mini",
          description: "Fast lightweight Codex model",
          thoughtLevels: [...CODEX_EFFORT_LEVELS],
        },
      ];
    case "gemini-cli":
      return [
        { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", thoughtLevels: [] },
        { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", thoughtLevels: [] },
      ];
    case "copilot":
      return [
        { id: "claude-sonnet-4.5", name: "Claude Sonnet 4.5", thoughtLevels: [] },
        { id: "gpt-5", name: "GPT-5", thoughtLevels: [] },
        { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", thoughtLevels: [] },
      ];
    default:
      return [];
  }
}

/**
 * Resolves the effective model catalog for a given ACP backend ID/kind, preferring live-probed
 * `cachedBackendModels[backendId]` over built-in preset models for non-Antigravity backends,
 * appending user-defined `customModels` and overlaying per-model `learnedOptions`.
 */
export function resolveBackendModelCatalog(params: {
  backendId: string;
  backendKind?: AgentBackendKind | null;
  agyModels: readonly ModelOption[];
  cachedBackendModels?: Readonly<Record<string, readonly ModelOption[]>> | null;
  customModels?: readonly string[] | null;
  learnedOptions?: Readonly<Record<string, readonly ThoughtLevelOption[]>> | null;
}): ModelOption[] {
  if (params.backendId === "antigravity" || params.backendKind === "antigravity") {
    return [...params.agyModels];
  }
  const cached = params.cachedBackendModels?.[params.backendId];
  const baseModels: ModelOption[] =
    cached && cached.length > 0
      ? [...cached]
      : params.backendKind
        ? getBuiltinBackendPresetModels(params.backendKind)
        : [];

  const seen = new Set(baseModels.map((m) => m.id));
  const merged = [...baseModels];
  if (Array.isArray(params.customModels)) {
    for (const rawId of params.customModels) {
      const id = typeof rawId === "string" ? rawId.trim() : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      merged.push({
        id,
        name: id,
        description: "Custom model",
        thoughtLevels: [],
      });
    }
  }

  const learned = params.learnedOptions;
  if (!learned) {
    return merged;
  }
  return merged.map((model) => {
    const learnedLevels = learned[model.id];
    if (!learnedLevels || learnedLevels.length === 0) {
      return model;
    }
    return {
      ...model,
      thoughtLevels: learnedLevels.map((lvl) => ({ ...lvl })),
    };
  });
}

/**
 * Filters out hidden models (unless currently active) and stably floats favorite models to the top.
 */
export function filterVisibleProviderModels(
  models: readonly ModelOption[],
  options?: {
    hiddenModels?: readonly string[] | null;
    favoriteModels?: readonly string[] | null;
    activeModelId?: string | null;
  },
): ModelOption[] {
  const hiddenSet = new Set((options?.hiddenModels ?? []).map((id) => id.trim()).filter(Boolean));
  const favSet = new Set((options?.favoriteModels ?? []).map((id) => id.trim()).filter(Boolean));
  const activeId = options?.activeModelId?.trim() || null;

  const visible = models.filter((m) => !hiddenSet.has(m.id) || m.id === activeId);
  if (favSet.size === 0) {
    return visible;
  }
  const favorites: ModelOption[] = [];
  const rest: ModelOption[] = [];
  for (const m of visible) {
    if (favSet.has(m.id)) {
      favorites.push(m);
    } else {
      rest.push(m);
    }
  }
  return [...favorites, ...rest];
}
