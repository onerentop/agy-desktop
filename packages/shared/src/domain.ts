import { z } from "zod";

export const SessionModeSchema = z.enum(["agent", "plan", "goal"]);
export type SessionMode = z.infer<typeof SessionModeSchema>;

export const PermissionModeSchema = z.enum(["ask", "accept-edits", "auto", "full-access"]);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

export const AuthMethodSchema = z.enum([
  "oauth-personal",
  "oauth-business",
  "gemini-api-key",
  "agent-platform",
]);
export type AuthMethod = z.infer<typeof AuthMethodSchema>;

export const ThemeModeSchema = z.enum(["dark", "light", "system"]);
export type ThemeMode = z.infer<typeof ThemeModeSchema>;

export const QUIET_LUXURY_PALETTES = [
  "porcelain-air",
  "linen-ecru",
  "celadon-sage",
  "titanium-slate",
] as const;
export type QuietLuxuryPalette = (typeof QUIET_LUXURY_PALETTES)[number];

export function isQuietLuxuryPalette(palette: string): palette is QuietLuxuryPalette {
  return (QUIET_LUXURY_PALETTES as readonly string[]).includes(palette);
}

export const PrismPaletteSchema = z.enum([
  "default",
  "deep-obsidian",
  "warm-charcoal",
  "light-crystal",
  "warm-alabaster",
  ...QUIET_LUXURY_PALETTES,
]);
export type PrismPalette = z.infer<typeof PrismPaletteSchema>;

export const TurnStatusSchema = z.enum(["running", "completed", "cancelled", "error"]);
export type TurnStatus = z.infer<typeof TurnStatusSchema>;

export const TranscriptRoleSchema = z.enum(["user", "assistant", "system"]);
export type TranscriptRole = z.infer<typeof TranscriptRoleSchema>;

export const TranscriptBlockKindSchema = z.enum([
  "text",
  "thinking",
  "tool_call",
  "permission",
  "ask",
  "plan",
  "attachment",
  "compaction",
]);
export type TranscriptBlockKind = z.infer<typeof TranscriptBlockKindSchema>;

export const ProjectRootSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  path: z.string(),
  isPrimary: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.number().int(),
});
export type ProjectRoot = z.infer<typeof ProjectRootSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  pinned: z.boolean(),
  archived: z.boolean(),
  sortOrder: z.number().int(),
  instructionsEnabled: z.boolean().default(true),
  remoteHostId: z.string().nullable().default(null),
  remotePath: z.string().nullable().default(null),
  roots: z.array(ProjectRootSchema).default([]),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const McpScopeSchema = z.enum(["global", "project"]);
export type McpScope = z.infer<typeof McpScopeSchema>;

export const McpTransportSchema = z.enum(["stdio", "http", "sse"]);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const McpServerSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: McpScopeSchema,
  projectId: z.string().nullable(),
  transport: McpTransportSchema,
  command: z.string().nullable(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  url: z.string().nullable(),
  headers: z.record(z.string(), z.string()).default({}),
  enabled: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type McpServer = z.infer<typeof McpServerSchema>;

export interface McpTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  toolsCount?: number;
  rugPullDrift?: McpToolDriftReport | null;
}

export interface McpToolSignature {
  name: string;
  description: string;
  digest: string;
}

export interface McpToolDriftReport {
  hasDrift: boolean;
  added: string[];
  removed: string[];
  modified: string[];
  baselineHash: string;
  currentHash: string;
}

export interface McpServerSecurityStatus {
  serverId: string;
  baselineCount: number;
  baselineUpdatedAt: number;
  lastCheckedAt: number;
  drift: McpToolDriftReport | null;
  pendingToolsCount?: number;
}

export interface PrCheckItem {
  name: string;
  state: string;
  bucket: "pass" | "fail" | "pending" | "skipping" | "cancel" | string;
  link?: string;
}

export interface PrAutoFixWatch {
  id: string;
  projectId: string;
  repoPath: string;
  prNumber: number | null;
  enabled: boolean;
  intervalSec: number;
  maxConsecutiveFailures: number;
  consecutiveFailures: number;
  circuitOpen: boolean;
  lastCheckedAt: number | null;
  lastStatus: "idle" | "passing" | "fixing" | "blocked" | "error";
  lastSummary: string | null;
  lastSessionId: string | null;
}

export interface PrAutoFixRunRecord {
  id: string;
  watchId: string;
  startedAt: number;
  outcome: "fixed_dispatched" | "passing" | "blocked" | "error";
  summary: string;
  sessionId?: string | null;
}

export interface PrAutoFixState {
  watches: PrAutoFixWatch[];
  recentRuns: PrAutoFixRunRecord[];
}

export type BotChannelKind = "feishu" | "telegram";

export interface TelegramBotConfig {
  enabled: boolean;
  botToken: string;
  allowedChatIds: string[];
  defaultProjectId: string | null;
  pollIntervalSec: number;
}

export interface FeishuBotConfig {
  enabled: boolean;
  appId: string;
  appSecret: string;
  verificationToken: string;
  webhookUrl: string;
  allowedChatIds: string[];
  defaultProjectId: string | null;
}

export interface BotGatewayConfig {
  telegram: TelegramBotConfig;
  feishu: FeishuBotConfig;
}

export interface BotInboundMessage {
  channel: BotChannelKind;
  chatId: string;
  senderId: string;
  senderName?: string;
  text: string;
  messageId: string;
  receivedAt: number;
}

export interface BotChannelRuntimeStatus {
  channel: BotChannelKind;
  enabled: boolean;
  connected: boolean;
  lastPollAt: number | null;
  lastError: string | null;
  messagesHandled: number;
}

export interface BotGatewayStatus {
  telegram: BotChannelRuntimeStatus;
  feishu: BotChannelRuntimeStatus;
}

export interface BotTestResult {
  ok: boolean;
  channel: BotChannelKind;
  message: string;
}

export const SkillStateSchema = z.object({
  skillKey: z.string(),
  enabled: z.boolean(),
  updatedAt: z.number().int(),
});
export type SkillState = z.infer<typeof SkillStateSchema>;

export const SkillEntrySchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  scope: z.enum(["global", "project"]),
  sourceDir: z.string(),
  filePath: z.string(),
  relPath: z.string().nullable(),
  content: z.string(),
  enabled: z.boolean(),
});
export type SkillEntry = z.infer<typeof SkillEntrySchema>;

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

export const ProjectMemorySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  content: z.string(),
  enabled: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ProjectMemory = z.infer<typeof ProjectMemorySchema>;

export const PluginCommandContributionSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  action: z.enum(["toast", "insertPrompt", "openWorkPanelView", "toggleWidget"]).default("toast"),
  payload: z.string().optional(),
});
export type PluginCommandContribution = z.infer<typeof PluginCommandContributionSchema>;

export const PluginWorkPanelViewContributionSchema = z.object({
  id: z.string(),
  title: z.string(),
  htmlFile: z.string().optional(),
  html: z.string().optional(),
});
export type PluginWorkPanelViewContribution = z.infer<typeof PluginWorkPanelViewContributionSchema>;

export const PluginThemeContributionSchema = z.object({
  id: z.string(),
  name: z.string(),
  appearance: z.enum(["dark", "light"]).default("dark"),
  tokens: z.record(z.string(), z.string()),
});
export type PluginThemeContribution = z.infer<typeof PluginThemeContributionSchema>;

export const PluginMcpContributionSchema = z.object({
  name: z.string(),
  transport: McpTransportSchema.default("stdio"),
  command: z.string().optional(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).default({}),
});
export type PluginMcpContribution = z.infer<typeof PluginMcpContributionSchema>;

export const PluginFloatingWidgetContributionSchema = z.object({
  id: z.string(),
  title: z.string(),
  width: z.number().int().min(180).max(600).default(280),
  height: z.number().int().min(120).max(500).default(200),
  htmlFile: z.string().optional(),
  html: z.string().optional(),
});
export type PluginFloatingWidgetContribution = z.infer<
  typeof PluginFloatingWidgetContributionSchema
>;

export const PluginManifestSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/i, "Invalid plugin id"),
  name: z.string(),
  version: z.string().default("1.0.0"),
  description: z.string().default(""),
  permissions: z.array(z.string()).default([]),
  contributes: z
    .object({
      commands: z.array(PluginCommandContributionSchema).default([]),
      workPanelViews: z.array(PluginWorkPanelViewContributionSchema).default([]),
      themes: z.array(PluginThemeContributionSchema).default([]),
      mcpServers: z.array(PluginMcpContributionSchema).default([]),
      floatingWidgets: z.array(PluginFloatingWidgetContributionSchema).default([]),
    })
    .default({
      commands: [],
      workPanelViews: [],
      themes: [],
      mcpServers: [],
      floatingWidgets: [],
    }),
});
export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export interface PluginState {
  pluginId: string;
  path: string;
  enabled: boolean;
  updatedAt: number;
}

export interface InstalledPlugin {
  manifest: PluginManifest;
  rootPath: string;
  enabled: boolean;
  isManaged: boolean;
  resolvedViews: Array<{ id: string; title: string; html: string }>;
  resolvedWidgets: Array<{
    id: string;
    title: string;
    width: number;
    height: number;
    html: string;
  }>;
}

export interface PluginCatalogEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  category: "productivity" | "focus" | "theme" | "notes";
  permissions: string[];
  highlights: string[];
}

export interface PluginReview {
  pluginId: string;
  rating: number;
  notes: string;
  updatedAt: number;
}

export interface LocalAppInfo {
  id: string;
  name: string;
  category: "ide" | "terminal" | "explorer" | "app";
  supportsWorkspace: boolean;
}

export interface InstructionsSnapshot {
  globalPath: string;
  globalContent: string;
  projectId: string | null;
  projectEnabled: boolean;
  projectFile: "AGENTS.md" | ".agy/instructions.md";
  projectPath: string | null;
  projectContent: string;
}

export const WorktreeStatusTagSchema = z.enum(["active", "merged", "cleaned"]);
export type WorktreeStatusTag = z.infer<typeof WorktreeStatusTagSchema>;

export const WorkerStatusSchema = z.enum(["idle", "running", "completed", "failed", "cancelled"]);
export type WorkerStatus = z.infer<typeof WorkerStatusSchema>;

export const SessionIssueRefSchema = z.object({
  provider: z.enum(["github", "linear"]),
  id: z.string(),
  number: z.number().int().optional(),
  key: z.string().optional(),
  title: z.string(),
  url: z.string(),
  repo: z.string().optional(),
});
export type SessionIssueRef = z.infer<typeof SessionIssueRefSchema>;

export type IssueTrackerProvider = "github" | "linear";

export interface TrackedIssueItem {
  provider: IssueTrackerProvider;
  id: string;
  number?: number;
  key: string;
  title: string;
  body: string;
  state: string;
  url: string;
  labels: string[];
  assignees?: string[];
  author: string | null;
  updatedAt: string | null;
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

export const ProviderAccentKeySchema = z.enum(["default", "running", "success", "warning", "error"]);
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

export const ManagedTerminalSummarySchema = z.object({
  id: z.string(),
  cwd: z.string(),
  shell: z.string(),
  running: z.boolean(),
  startedAt: z.number().int(),
  title: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  exitCode: z.number().int().nullable().optional(),
  seq: z.number().int().optional(),
  detectedPorts: z.array(z.number().int()).optional(),
});
export type ManagedTerminalSummary = z.infer<typeof ManagedTerminalSummarySchema>;

export const SessionSchema = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  title: z.string(),
  acpSessionId: z.string().nullable(),
  backendId: z.string().nullable().optional(),
  mode: SessionModeSchema,
  permissionMode: PermissionModeSchema,
  modelId: z.string().nullable(),
  thoughtLevel: z.string().nullable(),
  pinned: z.boolean(),
  archived: z.boolean(),
  isScheduled: z.boolean().default(false),
  scheduledTaskId: z.string().nullable().default(null),
  worktreePath: z.string().nullable().default(null),
  worktreeBranch: z.string().nullable().default(null),
  worktreeBaseBranch: z.string().nullable().default(null),
  worktreeStatus: WorktreeStatusTagSchema.nullable().default(null),
  parentSessionId: z.string().nullable().default(null),
  workerRole: z.string().nullable().default(null),
  workerStatus: WorkerStatusSchema.nullable().default(null),
  workerTask: z.string().nullable().default(null),
  workerSummary: z.string().nullable().default(null),
  importSource: z.string().nullable().default(null),
  importExternalId: z.string().nullable().default(null),
  fastMode: z.boolean().default(false),
  titleSource: z.enum(["auto", "user"]).default("auto"),
  customModeId: z.string().nullable().default(null),
  forkedFromSessionId: z.string().nullable().optional(),
  forkedFromTurnId: z.string().nullable().optional(),
  issueRef: SessionIssueRefSchema.nullable().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Session = z.infer<typeof SessionSchema>;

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

export const SessionTodoStatusSchema = z.enum(["pending", "in_progress", "completed", "cancelled"]);
export type SessionTodoStatus = z.infer<typeof SessionTodoStatusSchema>;

export const SessionTodoPrioritySchema = z.enum(["high", "medium", "low"]);
export type SessionTodoPriority = z.infer<typeof SessionTodoPrioritySchema>;

export const SessionTodoSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  content: z.string(),
  status: SessionTodoStatusSchema,
  priority: SessionTodoPrioritySchema,
  sortOrder: z.number().int(),
  updatedAt: z.number().int(),
});
export type SessionTodo = z.infer<typeof SessionTodoSchema>;

export interface TodoInput {
  id?: string;
  content: string;
  status?: SessionTodoStatus | "done" | "skipped" | "failed";
  priority?: SessionTodoPriority;
}

export interface BackgroundTaskSummary {
  id: string;
  sessionId: string;
  command: string;
  cwd: string;
  status: "running" | "completed" | "stopped" | "failed";
  exitCode: number | null;
  startedAt: number;
  endedAt: number | null;
  outputBytes: number;
  truncated?: boolean;
  outputTruncated?: boolean;
}

export interface BackgroundTaskOutput {
  id?: string;
  status?: "running" | "completed" | "stopped" | "failed";
  exitCode?: number | null;
  elapsedMs?: number;
  summary?: BackgroundTaskSummary;
  output: string;
  truncated: boolean;
}

export interface SessionArtifact {
  sessionId: string;
  path: string;
  op: string;
  turnId: string | null;
  updatedAt: number;
}

export const CloseBehaviorSchema = z.enum(["ask", "tray", "daemon", "quit"]);
export type CloseBehavior = z.infer<typeof CloseBehaviorSchema>;

export const WindowBoundsSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().min(600),
  height: z.number().int().min(400),
  maximized: z.boolean().default(false),
});
export type WindowBounds = z.infer<typeof WindowBoundsSchema>;

export interface TranscriptSearchHit {
  blockId: string;
  sessionId: string;
  sessionTitle: string;
  projectId: string | null;
  projectName: string | null;
  role: TranscriptRole;
  kind: TranscriptBlockKind;
  snippet: string;
  createdAt: number;
}

export const NotificationKindSchema = z.enum([
  "turn_completed",
  "turn_error",
  "permission_request",
  "ask_question",
  "scheduled_run",
  "info",
]);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

export interface AppNotification {
  id: string;
  kind: NotificationKind | string;
  title: string;
  body: string;
  sessionId: string | null;
  read: boolean;
  createdAt: number;
}

export const ImportSourceKindSchema = z.enum([
  "claude-code",
  "codex",
  "opencode",
  "pi",
  "antigravity-cli",
]);
export type ImportSourceKind = z.infer<typeof ImportSourceKindSchema>;

export interface ScannedExternalSession {
  source: ImportSourceKind;
  externalId: string;
  filePath: string;
  title: string;
  cwd: string | null;
  messageCount: number;
  createdAt: number;
  alreadyImported?: boolean;
}

export interface SessionImportSummary {
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  errors: string[];
  sessions: Session[];
}

export type LauncherAction =
  | { kind: "open_session"; sessionId: string; blockId?: string }
  | { kind: "new_session"; projectId: string | null }
  | { kind: "open_settings"; section?: string }
  | { kind: "open_extensions" }
  | { kind: "open_scheduled" }
  | { kind: "open_projects" }
  | { kind: "open_plugin_view"; viewId: string }
  | { kind: "toggle_work_panel" }
  | { kind: "open_project_dialog" }
  | { kind: "launch_local_app"; appId: string };

export interface LauncherStatus {
  accelerator: string;
  registered: boolean;
  error?: string;
}

export const AuthProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  authMethod: AuthMethodSchema,
  vertexProject: z.string().nullable(),
  vertexLocation: z.string().nullable(),
  vertexCredentialsPath: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type AuthProfile = z.infer<typeof AuthProfileSchema>;

export const ContextCheckpointSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  summary: z.string(),
  compactedBlockCount: z.number().int(),
  estimatedTokensBefore: z.number().int(),
  estimatedTokensAfter: z.number().int(),
  createdAt: z.number().int(),
});
export type ContextCheckpoint = z.infer<typeof ContextCheckpointSchema>;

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

export const ScheduleKindSchema = z.enum([
  "manual",
  "interval",
  "hourly",
  "daily",
  "weekly",
  "cron",
]);
export type ScheduleKind = z.infer<typeof ScheduleKindSchema>;

export const SessionStrategySchema = z.enum(["new", "reuse"]);
export type SessionStrategy = z.infer<typeof SessionStrategySchema>;

export const ScheduledRunStatusSchema = z.enum(["running", "completed", "failed", "rejected"]);
export type ScheduledRunStatus = z.infer<typeof ScheduledRunStatusSchema>;

export const ScheduledTaskSchema = z.object({
  id: z.string(),
  name: z.string(),
  projectId: z.string().nullable(),
  prompt: z.string(),
  scheduleKind: ScheduleKindSchema,
  intervalMinutes: z.number().int().nullable(),
  timeOfDay: z.string().nullable(),
  weekdays: z.array(z.number().int()).default([]),
  cronExpr: z.string().nullable(),
  sessionMode: SessionModeSchema,
  permissionMode: PermissionModeSchema,
  modelId: z.string().nullable(),
  thoughtLevel: z.string().nullable(),
  sessionStrategy: SessionStrategySchema,
  boundSessionId: z.string().nullable(),
  enabled: z.boolean(),
  nextRunAt: z.number().int().nullable(),
  lastRunAt: z.number().int().nullable(),
  lastStatus: ScheduledRunStatusSchema.nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ScheduledTask = z.infer<typeof ScheduledTaskSchema>;

export const ScheduledRunSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  sessionId: z.string().nullable(),
  triggerKind: z.enum(["schedule", "manual"]),
  status: ScheduledRunStatusSchema,
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  startedAt: z.number().int(),
  endedAt: z.number().int().nullable(),
});
export type ScheduledRun = z.infer<typeof ScheduledRunSchema>;

export interface ScheduledTriggerResult {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
  run?: ScheduledRun;
}

export interface WorktreeProbeResult {
  isGitRepo: boolean;
  hasCommits: boolean;
  isDetachedHead: boolean;
  isDirty: boolean;
  currentBranch: string | null;
  canCreate: boolean;
  reason: string | null;
}

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  head: string | null;
  isBare: boolean;
  isMain: boolean;
}

export interface WorktreeStatus {
  exists: boolean;
  branch: string | null;
  baseBranch: string;
  ahead: number;
  behind: number;
  dirtyCount: number;
  conflictFiles: string[];
}

export interface WorktreeSyncResult {
  ok: boolean;
  conflicted: boolean;
  conflictFiles: string[];
  message: string;
}

export interface WorktreeMergeCommit {
  hash: string;
  subject: string;
}

export interface WorktreeMergeFile {
  status: string;
  path: string;
}

export interface WorktreeMergeResult {
  ok: boolean;
  previewOnly: boolean;
  conflicted: boolean;
  conflictFiles: string[];
  commits: WorktreeMergeCommit[];
  changedFiles: WorktreeMergeFile[];
  ahead: number;
  behind: number;
  mainDirty: boolean;
  mainBranch: string | null;
  message: string;
}

export interface WorktreeCleanupResult {
  ok: boolean;
  removedWorktree: boolean;
  removedBranch: boolean;
}

export const TurnSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  seq: z.number().int(),
  status: TurnStatusSchema,
  preTreeOid: z.string().nullable(),
  postTreeOid: z.string().nullable(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  thinkingTokens: z.number().int(),
  cachedReadTokens: z.number().int().optional(),
  ttftMs: z.number().int().nullable().optional(),
  activeDecodeMs: z.number().int().nullable().optional(),
  startedAt: z.number().int(),
  endedAt: z.number().int().nullable(),
});
export type Turn = z.infer<typeof TurnSchema>;

export const TranscriptBlockSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  turnId: z.string().nullable(),
  role: TranscriptRoleSchema,
  kind: TranscriptBlockKindSchema,
  payload: z.record(z.string(), z.unknown()),
  seq: z.number().int(),
  createdAt: z.number().int(),
});
export type TranscriptBlock = z.infer<typeof TranscriptBlockSchema>;

export const ReviewFileOpSchema = z.enum(["added", "modified", "deleted"]);
export type ReviewFileOp = z.infer<typeof ReviewFileOpSchema>;

export const ReviewSnapshotSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  turnId: z.string(),
  relPath: z.string(),
  op: ReviewFileOpSchema,
  preHash: z.string().nullable(),
  postHash: z.string().nullable(),
  preBlobOid: z.string().nullable(),
  diffHunks: z.array(z.string()),
  rolledBack: z.boolean(),
  createdAt: z.number().int(),
});
export type ReviewSnapshot = z.infer<typeof ReviewSnapshotSchema>;

export const PermissionDecisionSchema = z.enum(["allow", "deny", "ask"]);
export type PermissionDecision = z.infer<typeof PermissionDecisionSchema>;

export const PermissionGrantSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  scope: z.enum(["session", "project"]),
  toolKey: z.string(),
  decision: z.enum(["allow", "deny"]),
  createdAt: z.number().int(),
});
export type PermissionGrant = z.infer<typeof PermissionGrantSchema>;

export const PermissionRuleScopeSchema = z.enum(["global", "project"]);
export type PermissionRuleScope = z.infer<typeof PermissionRuleScopeSchema>;

export const PermissionRuleEffectSchema = z.enum(["deny", "ask", "allow"]);
export type PermissionRuleEffect = z.infer<typeof PermissionRuleEffectSchema>;

export const PermissionRuleToolKindSchema = z.enum([
  "*",
  "read",
  "edit",
  "execute",
  "search",
  "other",
]);
export type PermissionRuleToolKind = z.infer<typeof PermissionRuleToolKindSchema>;

export const PermissionRuleSchema = z.object({
  id: z.string(),
  scope: PermissionRuleScopeSchema,
  projectId: z.string().nullable(),
  effect: PermissionRuleEffectSchema,
  toolKind: PermissionRuleToolKindSchema,
  pattern: z.string(),
  description: z.string().nullable(),
  enabled: z.boolean(),
  priority: z.number().int(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type PermissionRule = z.infer<typeof PermissionRuleSchema>;

export interface PermissionRuleUpsertInput {
  id?: string | null;
  scope: PermissionRuleScope;
  projectId?: string | null;
  effect: PermissionRuleEffect;
  toolKind: PermissionRuleToolKind;
  pattern: string;
  description?: string | null;
  enabled?: boolean;
  priority?: number;
}

export interface PermissionEvaluationResult {
  decision: PermissionDecision;
  toolKey: string;
  reason: string;
  matchedRuleId?: string;
  matchedRuleScope?: PermissionRuleScope;
  matchedRuleEffect?: PermissionRuleEffect;
  matchedRulePattern?: string;
}

export interface PermissionDryRunInput {
  sessionId?: string | null;
  projectId?: string | null;
  sessionMode?: SessionMode | null;
  permissionMode?: PermissionMode | null;
  toolKind: string;
  toolTitle?: string;
  rawInput?: Record<string, unknown>;
}

export const LifecycleHookEventSchema = z.enum(["PreToolUse", "PostToolUse", "Stop"]);
export type LifecycleHookEvent = z.infer<typeof LifecycleHookEventSchema>;

export const LifecycleHookRuleSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    event: LifecycleHookEventSchema,
    matcher: z.string().max(256).optional(),
    command: z.string().trim().min(1).max(2000),
    timeoutMs: z.number().int().min(500).max(60000).optional(),
    enabled: z.boolean().optional(),
    failClosed: z.boolean().optional(),
  })
  .strict();
export type LifecycleHookRuleConfig = z.infer<typeof LifecycleHookRuleSchema>;

export const LifecycleHookConfigFileSchema = z
  .object({
    hooks: z.array(LifecycleHookRuleSchema).max(100),
  })
  .strict();
export type LifecycleHookConfigFile = z.infer<typeof LifecycleHookConfigFileSchema>;

export interface LifecycleHookTemplate {
  id: string;
  name: string;
  description: string;
  rule: LifecycleHookRuleConfig;
}

export interface HooksConfigSnapshot {
  globalPath: string;
  globalExists: boolean;
  globalConfig: LifecycleHookConfigFile;
  projectPath: string | null;
  projectHooksPath: string | null;
  projectExists: boolean;
  projectTrusted: boolean;
  projectSha256: string | null;
  projectConfig: LifecycleHookConfigFile;
  templates: LifecycleHookTemplate[];
}

// --- P0-2: Git Delivery Loop & Merge Readiness Checks ---

export interface GitBranchEntry {
  name: string;
  isCurrent: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface GitBranchesResult {
  isGitRepo: boolean;
  current: string | null;
  branches: GitBranchEntry[];
  originUrl: string | null;
}

export interface GitBranchCheckoutResult {
  ok: boolean;
  branch: string;
  created: boolean;
  error?: string;
}

export interface GitCommitEntry {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  timestamp: number;
  filesChanged: number;
}

export interface GitCommitDiffResult {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  timestamp: number;
  diff: string;
  truncated: boolean;
}

export interface GitPushResult {
  ok: boolean;
  remote: string;
  branch: string;
  summary: string;
  error?: string;
}

export type WorkspaceCheckRunner = "pnpm" | "npm" | "yarn" | "cargo";

export interface WorkspaceCheckDescriptor {
  id: string;
  label: string;
  commandPreview: string;
  runner: WorkspaceCheckRunner;
}

export interface WorkspaceCheckRunItem {
  id: string;
  label: string;
  commandPreview: string;
  runner: WorkspaceCheckRunner;
  status: "pass" | "fail" | "timeout";
  exitCode: number | null;
  durationMs: number;
  output: string;
}

export interface WorkspaceChecksRunResult {
  projectPath: string;
  allPassed: boolean;
  results: WorkspaceCheckRunItem[];
}

export interface PrCheckRollupItem {
  name: string;
  status: string;
  conclusion: string | null;
  detailsUrl?: string | null;
}

export interface PrReviewCommentItem {
  author: string;
  body: string;
  state?: string | null;
  createdAt?: string | null;
}

export interface GitPrInfo {
  number: number;
  title: string;
  url: string;
  state: string;
  isDraft: boolean;
  mergeable?: string | null;
  reviewDecision?: string | null;
  checks: PrCheckRollupItem[];
  feedback: PrReviewCommentItem[];
}

export interface GitPrStatusResult {
  ghAvailable: boolean;
  ghAuthenticated: boolean;
  currentBranch: string | null;
  originUrl: string | null;
  compareUrl: string | null;
  pr: GitPrInfo | null;
  error?: string;
}

export interface GitCreatePrInput {
  projectPath: string;
  title: string;
  body: string;
  base?: string | null;
  draft?: boolean;
}

export interface GitCreatePrResult {
  ok: boolean;
  url?: string | null;
  fallbackCompareUrl?: string | null;
  error?: string;
}

export const PlanApprovalStatusSchema = z.enum(["pending", "approved", "rejected", "interrupted"]);
export type PlanApprovalStatus = z.infer<typeof PlanApprovalStatusSchema>;

export const PlanExecutionStateSchema = z.enum(["queued", "running", "completed", "interrupted"]);
export type PlanExecutionState = z.infer<typeof PlanExecutionStateSchema>;

export const PlanApprovalSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  turnId: z.string(),
  kind: z.string().default("plan"),
  version: z.number().int().default(1),
  title: z.string(),
  planMarkdown: z.string(),
  status: PlanApprovalStatusSchema,
  approvedPermissionMode: PermissionModeSchema.nullable(),
  artifactRelPath: z.string().nullable().default(null),
  artifactSha256: z.string().nullable().default(null),
  executionState: PlanExecutionStateSchema.nullable().default(null),
  createdAt: z.number().int(),
  resolvedAt: z.number().int().nullable(),
});
export type PlanApproval = z.infer<typeof PlanApprovalSchema>;

export const ThoughtLevelOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
  description: z.string().optional(),
});
export type ThoughtLevelOption = z.infer<typeof ThoughtLevelOptionSchema>;

export const ModelOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  thoughtLevels: z.array(ThoughtLevelOptionSchema).default([]),
});
export type ModelOption = z.infer<typeof ModelOptionSchema>;

export const CliModelLabelSchema = z.object({
  id: z.string(),
  label: z.string(),
});
export type CliModelLabel = z.infer<typeof CliModelLabelSchema>;

export const OrchestratorSettingsSchema = z.object({
  plannerBackendId: z.string().nullable().default(null),
  plannerModelId: z.string().nullable().default(null),
  plannerThoughtLevel: z.string().nullable().default(null),
  executorBackendId: z.string().nullable().default(null),
  executorModelId: z.string().nullable().default(null),
  executorThoughtLevel: z.string().nullable().default(null),
});
export type OrchestratorSettings = z.infer<typeof OrchestratorSettingsSchema>;

export const DEFAULT_ORCHESTRATOR_SETTINGS: OrchestratorSettings = {
  plannerBackendId: null,
  plannerModelId: null,
  plannerThoughtLevel: null,
  executorBackendId: null,
  executorModelId: null,
  executorThoughtLevel: null,
};

export const SessionOrchestratorOverrideSchema = z.object({
  plannerBackendId: z.string().nullable().optional(),
  plannerModelId: z.string().nullable().default(null),
  plannerThoughtLevel: z.string().nullable().default(null),
});
export type SessionOrchestratorOverride = z.infer<typeof SessionOrchestratorOverrideSchema>;

export const CUSTOM_ORCHESTRATOR_MODEL_ID = "agy-custom-orchestrator";

const EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"] as const;
const EFFORT_DISPLAY_MAP: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra (XHigh)",
  max: "Max",
};

/**
 * Formats an internal reasoning effort value into the exact capitalized suffix
 * expected by `agy` CLI model labels (notably mapping `xhigh` -> `"XHigh"`).
 */
export function formatAgyEffortLabel(effort: string): string {
  const norm = effort.trim().toLowerCase();
  if (norm === "low") return "Low";
  if (norm === "medium") return "Medium";
  if (norm === "high") return "High";
  if (norm === "xhigh") return "XHigh";
  if (norm === "max") return "Max";
  return norm ? norm.charAt(0).toUpperCase() + norm.slice(1) : "High";
}

/**
 * Parses `agy models` stdout (`<id>\t<label>` lines), ignoring status lines and deduplicating by id.
 */
export function parseAgyModelsOutput(raw: string): CliModelLabel[] {
  const seen = new Set<string>();
  const out: CliModelLabel[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const tabIdx = rawLine.indexOf("\t");
    if (tabIdx <= 0) continue;
    const id = rawLine.slice(0, tabIdx).trim();
    const label = rawLine.slice(tabIdx + 1).trim();
    if (!id || !label || /\s/.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label });
  }
  return out;
}

/**
 * Returns supported reasoning efforts for a base model, preferring probed CLI `<id>-<effort>`
 * labels when available and filtering spurious `xhigh` from models other than Neon/Hydrogen.
 */
export function getSupportedEffortsForModel(
  model: ModelOption,
  cliLabels?: readonly CliModelLabel[],
): Array<{ value: string; label: string }> {
  if (cliLabels && cliLabels.length > 0) {
    const prefix = `${model.id.toLowerCase()}-`;
    const matched = new Set<string>();
    for (const item of cliLabels) {
      const lowerId = item.id.toLowerCase();
      if (!lowerId.startsWith(prefix)) continue;
      const suffix = lowerId.slice(prefix.length);
      if ((EFFORT_ORDER as readonly string[]).includes(suffix)) {
        matched.add(suffix);
      }
    }
    if (matched.size > 0) {
      return EFFORT_ORDER.filter((eff) => matched.has(eff)).map((eff) => ({
        value: eff,
        label: EFFORT_DISPLAY_MAP[eff] ?? formatAgyEffortLabel(eff),
      }));
    }
  }

  const allowsXHigh = /(?:^|-)neon(?:$|-)|(?:^|-)hydrogen(?:$|-)/i.test(model.id);
  const filteredLevels = (model.thoughtLevels ?? [])
    .filter((lvl) => {
      const v = lvl.value.trim().toLowerCase();
      if (!v) return false;
      if (v === "xhigh" && !allowsXHigh) return false;
      return true;
    })
    .map((lvl) => {
      const v = lvl.value.trim().toLowerCase();
      return {
        value: v,
        label: EFFORT_DISPLAY_MAP[v] ?? lvl.label,
      };
    });

  if (filteredLevels.length > 0) {
    return filteredLevels;
  }

  return [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
  ];
}

/**
 * Resolves a Planner/Executor role selection into the exact CLI model label required
 * by `settings.json`'s `"orchestrator"` block (e.g. `"Claude Opus 5.5 (High)"`).
 */
export function resolveOrchestratorRoleLabel(
  modelId: string | null | undefined,
  thoughtLevel: string | null | undefined,
  models: readonly ModelOption[],
  cliLabels?: readonly CliModelLabel[],
): string | null {
  const trimmed = modelId?.trim() ?? "";
  if (!trimmed) return null;
  if (isAnyOrchestratorModel(trimmed)) return null;

  const matchedModel = models.find((m) => m.id === trimmed);
  if (matchedModel && isAnyOrchestratorModel(matchedModel)) return null;

  if (/\([^)]+\)\s*$/.test(trimmed)) {
    return trimmed;
  }

  const wantedEffort = thoughtLevel?.trim().toLowerCase() || "high";
  const lowerId = trimmed.toLowerCase();

  if (cliLabels && cliLabels.length > 0) {
    const exactId = `${lowerId}-${wantedEffort}`;
    const exact = cliLabels.find((item) => item.id.toLowerCase() === exactId);
    if (exact) return exact.label;

    const prefix = `${lowerId}-`;
    const familyMatches = cliLabels.filter((item) => item.id.toLowerCase().startsWith(prefix));
    if (familyMatches.length > 0) {
      const highFallback = familyMatches.find((item) => item.id.toLowerCase() === `${prefix}high`);
      return (highFallback ?? familyMatches[0])?.label ?? null;
    }
  }

  const fallbackModel: ModelOption = matchedModel ?? {
    id: trimmed,
    name: trimmed,
    thoughtLevels: [],
  };
  const supported = getSupportedEffortsForModel(fallbackModel, cliLabels);
  const chosenEffort = supported.some((e) => e.value === wantedEffort)
    ? wantedEffort
    : (supported.find((e) => e.value === "high")?.value ?? supported[0]?.value ?? "high");
  const baseName = fallbackModel.name.replace(/\s*\([^)]+\)\s*$/, "").trim() || trimmed;
  return `${baseName} (${formatAgyEffortLabel(chosenEffort)})`;
}

/**
 * Builds the `"orchestrator"` object for `agy`'s `settings.json`, omitting unset roles and
 * returning `null` when both Planner and Executor fall back to Antigravity defaults.
 */
export function buildAgyOrchestratorSettingsPayload(
  settings: OrchestratorSettings | null | undefined,
  models: readonly ModelOption[],
  cliLabels?: readonly CliModelLabel[],
): { planner?: string; executor?: string } | null {
  if (!settings) return null;
  const planner = resolveOrchestratorRoleLabel(
    settings.plannerModelId,
    settings.plannerThoughtLevel,
    models,
    cliLabels,
  );
  const executor = resolveOrchestratorRoleLabel(
    settings.executorModelId,
    settings.executorThoughtLevel,
    models,
    cliLabels,
  );
  if (!planner && !executor) return null;
  return {
    ...(planner ? { planner } : {}),
    ...(executor ? { executor } : {}),
  };
}

/**
 * Returns true for Antigravity server-managed cloud orchestrator models
 * (e.g. `gemini-pro-orchestrator-neon`, `gemini-pro-orchestrator`, `gemini-pro-orchestrator-argon`),
 * whose routing and reasoning depth are managed automatically server-side without a `thought_level` option.
 */
export function isCloudOrchestratorModel(
  modelOrId: { id?: string | null; name?: string | null } | string | null | undefined,
): boolean {
  if (!modelOrId) return false;
  if (isCustomOrchestratorModel(modelOrId)) return false;
  if (typeof modelOrId === "string") {
    return /orchestrator/i.test(modelOrId);
  }
  const id = modelOrId.id ?? "";
  const name = modelOrId.name ?? "";
  return /orchestrator/i.test(id) || /^orchestrator\b/i.test(name.trim());
}

/**
 * Returns true for the AGY Desktop locally coordinated Custom Orchestrator model (`agy-custom-orchestrator`).
 */
export function isCustomOrchestratorModel(
  modelOrId: { id?: string | null; name?: string | null } | string | null | undefined,
): boolean {
  if (!modelOrId) return false;
  if (typeof modelOrId === "string") {
    return modelOrId.trim() === CUSTOM_ORCHESTRATOR_MODEL_ID;
  }
  return (modelOrId.id?.trim() ?? "") === CUSTOM_ORCHESTRATOR_MODEL_ID;
}

/**
 * Returns true for any orchestrator model (either custom local Plan-and-Execute or server-side cloud preset).
 */
export function isAnyOrchestratorModel(
  modelOrId: { id?: string | null; name?: string | null } | string | null | undefined,
): boolean {
  return isCustomOrchestratorModel(modelOrId) || isCloudOrchestratorModel(modelOrId);
}

/**
 * Builds the virtual `ModelOption` representing AGY Desktop's configurable Plan-and-Execute Orchestrator.
 */
export function createCustomOrchestratorModelOption(pairSummary?: string | null): ModelOption {
  return {
    id: CUSTOM_ORCHESTRATOR_MODEL_ID,
    name: "Orchestrator",
    description: pairSummary?.trim() || "Plan-and-Execute (Planner → Executor)",
    thoughtLevels: [],
  };
}

export interface ResolvedOrchestratorRole {
  backendId: string | null;
  modelId: string;
  thoughtLevel: string | null;
  modelName: string;
  label: string;
}

export interface EffectiveOrchestratorPair {
  planner: ResolvedOrchestratorRole;
  executor: ResolvedOrchestratorRole;
  isSingleModelDegenerate: boolean;
  hasCustomPlanner: boolean;
  hasCustomExecutor: boolean;
  hasSessionOverride: boolean;
}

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
  const hiddenSet = new Set(
    (options?.hiddenModels ?? []).map((id) => id.trim()).filter(Boolean),
  );
  const favSet = new Set(
    (options?.favoriteModels ?? []).map((id) => id.trim()).filter(Boolean),
  );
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

/**
 * Resolves the effective Planner and Executor backends, models & reasoning levels for
 * `agy-custom-orchestrator`, applying per-session Planner override first, then global
 * `orchestratorSettings`, then platform defaults (`Gemini 4 Neon High` / `Gemini 4 Hydrogen Medium`).
 */
export function resolveEffectiveOrchestratorPair(input: {
  settings?: OrchestratorSettings | null;
  sessionOverride?: SessionOrchestratorOverride | null;
  models: readonly ModelOption[];
  cliLabels?: readonly CliModelLabel[];
  sessionBackendId?: string | null;
  backendLabels?: Readonly<Record<string, string>>;
  backendModels?: Readonly<Record<string, readonly ModelOption[]>>;
}): EffectiveOrchestratorPair | null {
  const normalizeBackendId = (val: string | null | undefined): string | null => {
    const trimmed = val?.trim();
    return trimmed ? trimmed : null;
  };
  const sessionBackend = normalizeBackendId(input.sessionBackendId) ?? "antigravity";
  const overridePlannerBackendId = normalizeBackendId(input.sessionOverride?.plannerBackendId);
  const customPlannerBackendId = normalizeBackendId(input.settings?.plannerBackendId);
  const customExecutorBackendId = normalizeBackendId(input.settings?.executorBackendId);

  const plannerBackendId = overridePlannerBackendId ?? customPlannerBackendId;
  const executorBackendId = customExecutorBackendId;
  const effPlannerBackend = plannerBackendId ?? sessionBackend;
  const effExecutorBackend = executorBackendId ?? sessionBackend;

  const standardModels = input.models.filter((m) => !isAnyOrchestratorModel(m));
  if (
    standardModels.length === 0 &&
    effPlannerBackend === "antigravity" &&
    effExecutorBackend === "antigravity"
  ) {
    return null;
  }

  const findPreferred = (preferredIds: readonly string[]): ModelOption | null => {
    for (const id of preferredIds) {
      const hit = standardModels.find((m) => m.id === id);
      if (hit) return hit;
    }
    return standardModels[0] ?? null;
  };

  const defaultPlannerModel = findPreferred([
    "gemini-4-neon",
    "gemini-4-carbon",
    "claude-opus-5-5",
  ]);
  const defaultExecutorModel = findPreferred(["gemini-4-hydrogen", "claude-sonnet-5-5"]);

  const overridePlannerModelId = input.sessionOverride?.plannerModelId?.trim() || null;
  const customPlannerModelId = input.settings?.plannerModelId?.trim() || null;
  const customExecutorModelId = input.settings?.executorModelId?.trim() || null;

  const hasSessionOverride = Boolean(overridePlannerBackendId || overridePlannerModelId);
  const hasCustomPlanner = Boolean(customPlannerBackendId || customPlannerModelId);
  const hasCustomExecutor = Boolean(customExecutorBackendId || customExecutorModelId);

  const pickEffort = (
    model: ModelOption | null,
    wanted: string | null | undefined,
    fallback: string,
  ): string | null => {
    if (!model) {
      const req = wanted?.trim().toLowerCase();
      return req || null;
    }
    const supported = getSupportedEffortsForModel(model, input.cliLabels);
    if (supported.length === 0) return null;
    const req = wanted?.trim().toLowerCase() ?? "";
    if (req && supported.some((s) => s.value === req)) return req;
    if (supported.some((s) => s.value === fallback)) return fallback;
    if (supported.some((s) => s.value === "high")) return "high";
    return supported[0]?.value ?? null;
  };

  const resolveRole = (role: {
    effectiveBackend: string;
    configuredBackendId: string | null;
    explicitModelId: string | null;
    fallbackModel: ModelOption | null;
    wantedEffort: string | null | undefined;
    fallbackEffort: string;
  }): ResolvedOrchestratorRole | null => {
    const backendDisplayName =
      input.backendLabels?.[role.effectiveBackend]?.trim() || role.effectiveBackend;
    if (role.effectiveBackend !== "antigravity") {
      const backendCatalog = input.backendModels?.[role.effectiveBackend] ?? [];
      const explicit = role.explicitModelId?.trim() || "";
      const matched = explicit ? backendCatalog.find((m) => m.id === explicit) : undefined;
      const modelId = explicit;
      const modelName = matched?.name ?? (explicit || "Default");
      const reqEffort = role.wantedEffort?.trim().toLowerCase() || null;
      let thoughtLevel: string | null = null;
      if (matched && matched.thoughtLevels.length > 0) {
        if (
          reqEffort &&
          matched.thoughtLevels.some((lvl) => lvl.value.toLowerCase() === reqEffort)
        ) {
          thoughtLevel = reqEffort;
        } else if (reqEffort) {
          thoughtLevel = reqEffort;
        } else if (explicit) {
          const fallbackMatch = matched.thoughtLevels.find(
            (lvl) => lvl.value.toLowerCase() === role.fallbackEffort.toLowerCase(),
          );
          thoughtLevel = fallbackMatch?.value ?? matched.thoughtLevels[0]?.value ?? null;
        }
      } else if (reqEffort) {
        thoughtLevel = reqEffort;
      }
      const modelSuffix = thoughtLevel
        ? `${modelName} (${formatAgyEffortLabel(thoughtLevel)})`
        : modelName;
      const label = `${backendDisplayName} · ${modelSuffix}`;
      return {
        backendId: role.configuredBackendId,
        modelId,
        thoughtLevel,
        modelName,
        label,
      };
    }

    const matched = role.explicitModelId
      ? standardModels.find((m) => m.id === role.explicitModelId)
      : undefined;
    const model = matched ?? role.fallbackModel;
    if (!model) return null;
    const thoughtLevel = pickEffort(model, role.wantedEffort, role.fallbackEffort);
    const label = thoughtLevel
      ? `${model.name} (${formatAgyEffortLabel(thoughtLevel)})`
      : model.name;
    return {
      backendId: role.configuredBackendId,
      modelId: model.id,
      thoughtLevel,
      modelName: model.name,
      label,
    };
  };

  const plannerExplicitModel =
    overridePlannerModelId ?? (overridePlannerBackendId ? null : customPlannerModelId);
  const rawPlannerEffort = hasSessionOverride
    ? input.sessionOverride?.plannerThoughtLevel
    : input.settings?.plannerThoughtLevel;

  const planner = resolveRole({
    effectiveBackend: effPlannerBackend,
    configuredBackendId: plannerBackendId,
    explicitModelId: plannerExplicitModel,
    fallbackModel: defaultPlannerModel,
    wantedEffort: rawPlannerEffort,
    fallbackEffort: "high",
  });
  const executor = resolveRole({
    effectiveBackend: effExecutorBackend,
    configuredBackendId: executorBackendId,
    explicitModelId: customExecutorModelId,
    fallbackModel: defaultExecutorModel,
    wantedEffort: input.settings?.executorThoughtLevel,
    fallbackEffort: "medium",
  });

  if (!planner || !executor) {
    return null;
  }

  const isSingleModelDegenerate =
    effPlannerBackend === effExecutorBackend &&
    planner.modelId === executor.modelId &&
    (planner.thoughtLevel ?? "") === (executor.thoughtLevel ?? "");

  return {
    planner,
    executor,
    isSingleModelDegenerate,
    hasCustomPlanner,
    hasCustomExecutor,
    hasSessionOverride,
  };
}

/**
 * Returns the UI-selectable model catalog including AGY Desktop's configurable `Orchestrator`
 * option before any server-managed cloud presets, without mutating `cachedModels`.
 */
export function buildSelectableModelCatalog(
  models: readonly ModelOption[],
  orchestratorSettings?: OrchestratorSettings | null,
  sessionOverride?: SessionOrchestratorOverride | null,
  cliLabels?: readonly CliModelLabel[],
  options?: {
    sessionBackendId?: string | null;
    backendLabels?: Readonly<Record<string, string>>;
  },
): ModelOption[] {
  const withoutCustom = models.filter((m) => m.id !== CUSTOM_ORCHESTRATOR_MODEL_ID);
  const standardModels = withoutCustom.filter((m) => !isAnyOrchestratorModel(m));

  const pair = resolveEffectiveOrchestratorPair({
    settings: orchestratorSettings,
    sessionOverride,
    models: withoutCustom,
    cliLabels,
    sessionBackendId: options?.sessionBackendId,
    backendLabels: options?.backendLabels,
  });

  if (standardModels.length === 0 && !pair) {
    return [...withoutCustom];
  }

  const summary = pair ? `${pair.planner.label} → ${pair.executor.label}` : null;
  const customOpt = createCustomOrchestratorModelOption(summary);
  const firstCloudIdx = withoutCustom.findIndex((m) => isCloudOrchestratorModel(m));
  if (firstCloudIdx < 0) {
    return [customOpt, ...withoutCustom];
  }
  return [
    ...withoutCustom.slice(0, firstCloudIdx),
    customOpt,
    ...withoutCustom.slice(firstCloudIdx),
  ];
}

/**
 * Normalizes a ModelOption so cloud orchestrator models never inherit stale/misapplied `thoughtLevels`.
 */
export function normalizeModelOption(model: ModelOption): ModelOption {
  if (isAnyOrchestratorModel(model)) {
    return Array.isArray(model.thoughtLevels) && model.thoughtLevels.length > 0
      ? { ...model, thoughtLevels: [] }
      : model;
  }
  return model;
}

/**
 * Merges freshly discovered ACP models with previously cached models:
 * - Cloud orchestrator models always have `thoughtLevels: []`;
 * - Standard models preserve previously known `thoughtLevels` if the current ACP session
 *   was on an orchestrator model (which omits `thought_level` from configOptions).
 */
export function mergeNormalizedModelCatalog(
  incoming: ModelOption[],
  previous: ModelOption[] = [],
): ModelOption[] {
  const prevById = new Map(previous.map((m) => [m.id, m]));
  return incoming.map((raw) => {
    const normalized = normalizeModelOption(raw);
    if (isAnyOrchestratorModel(normalized)) {
      return normalized;
    }
    if (normalized.thoughtLevels.length === 0) {
      const prevLevels = prevById.get(normalized.id)?.thoughtLevels ?? [];
      if (prevLevels.length > 0) {
        return { ...normalized, thoughtLevels: [...prevLevels] };
      }
    }
    return normalized;
  });
}

export const SlashCommandSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
});
export type SlashCommand = z.infer<typeof SlashCommandSchema>;

export const TodoStepSchema = z.object({
  title: z.string(),
  status: z.enum(["pending", "in_progress", "done", "skipped", "failed"]),
});
export type TodoStep = z.infer<typeof TodoStepSchema>;

export const FileTreeNodeSchema: z.ZodType<FileTreeNode> = z.lazy(() =>
  z.object({
    name: z.string(),
    relPath: z.string(),
    isDir: z.boolean(),
    size: z.number().int().optional(),
    children: z.array(FileTreeNodeSchema).optional(),
  }),
);

export interface FileTreeNode {
  name: string;
  relPath: string;
  isDir: boolean;
  size?: number;
  children?: FileTreeNode[];
}

export const AttachmentInputSchema = z.object({
  name: z.string(),
  path: z.string(),
  mimeType: z.string(),
  type: z.enum(["image", "file"]),
});
export type AttachmentInput = z.infer<typeof AttachmentInputSchema>;

export const NetworkProxyModeSchema = z.enum(["system", "direct", "custom"]);
export type NetworkProxyMode = z.infer<typeof NetworkProxyModeSchema>;

export const NetworkProxyConfigSchema = z.object({
  mode: NetworkProxyModeSchema.default("system"),
  url: z.string().default(""),
  bypass: z.string().default("localhost,127.0.0.1,::1"),
});
export type NetworkProxyConfig = z.infer<typeof NetworkProxyConfigSchema>;

export const S3SyncConfigSchema = z.object({
  endpoint: z.string().default(""),
  region: z.string().default("us-east-1"),
  bucket: z.string().default(""),
  prefix: z.string().default("agy-desktop/"),
  accessKeyId: z.string().default(""),
  forcePathStyle: z.boolean().default(true),
});
export type S3SyncConfig = z.infer<typeof S3SyncConfigSchema>;

export interface ProxyValidationResult {
  ok: boolean;
  normalizedUrl: string;
  maskedUrl: string;
  bypass: string;
  error?: string | null;
}

export interface ProxyTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface VaultKdfParams {
  memoryKib: number;
  iterations: number;
  parallelism: number;
}

export interface VaultEnvelope {
  version: number;
  kdf: string;
  kdfParams: VaultKdfParams;
  salt: string;
  nonce: string;
  ciphertext: string;
  createdAt: number;
  appVersion: string;
}

export interface VaultPreviewSummary {
  createdAt: number;
  appVersion: string;
  mcpCount: number;
  subagentCount: number;
  customModeCount: number;
  hasGlobalInstructions: boolean;
  keybindingCount: number;
  profileCount: number;
}

export interface StorageInfo {
  dataDir: string;
  defaultDataDir: string;
  isRelocated: boolean;
  dbSizeBytes: number;
  pluginsSizeBytes: number;
  logsSizeBytes: number;
  totalSizeBytes: number;
}

export interface StorageRelocateResult {
  ok: boolean;
  newDataDir: string;
  requiresRestart: boolean;
}

export interface StorageCleanupResult {
  ok: boolean;
  freedBytes: number;
  removedFiles: number;
  removedDirs: number;
  details: {
    stepFragmentsDirs: number;
    emptyBrainSessions: number;
    nestedProfileDirs: number;
    oldScreenshots: number;
    oldCrashLogs: number;
  };
}

export type AuditSeverity = "info" | "warn" | "error";

export interface AuditLogEntry {
  id: string;
  category: string;
  action: string;
  actor: string;
  sessionId: string | null;
  summary: string;
  detail: Record<string, unknown>;
  severity: AuditSeverity;
  createdAt: number;
}

export type LogChannel = "main" | "host" | "acp" | "scheduler";

export interface CrashDumpInfo {
  name: string;
  path: string;
  sizeBytes: number;
  modifiedAt: number;
}

export interface DiagnosticsSnapshot {
  appVersion: string;
  platform: string;
  arch: string;
  electronVersion: string;
  nodeVersion: string;
  logsDir: string;
  crashDumps: CrashDumpInfo[];
}

export const VoiceSttProviderSchema = z.enum(["local", "browser", "custom"]);
export type VoiceSttProvider = z.infer<typeof VoiceSttProviderSchema>;

export interface VoiceLocalModelInfo {
  id: string;
  name: string;
  description: string;
  languages: string[];
  sizeBytes: number;
  hfRepo: string;
  hfFilename: string;
  recommended: boolean;
}

export type VoiceLocalModelStatus =
  | "not-downloaded"
  | "downloading"
  | "downloaded"
  | "loading"
  | "loaded"
  | "error";

export interface VoiceLocalModelState {
  info: VoiceLocalModelInfo;
  status: VoiceLocalModelStatus;
  downloadProgress?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  localPath?: string;
  error?: string;
}

export interface VoiceModelProgressEvent {
  modelId: string;
  status: VoiceLocalModelStatus;
  progress: number;
  downloadedBytes?: number;
  totalBytes?: number;
  error?: string;
}

export interface PresetNeuralTtsVoice {
  /** Stored in VoiceConfig.ttsVoice, prefixed with `edge:` */
  id: string;
  /** ShortName expected by Microsoft Edge Neural TTS */
  shortName: string;
  /** Display name in Simplified Chinese */
  labelZh: string;
  /** Display name in English */
  labelEn: string;
  /** Short style hint in Chinese */
  descZh: string;
  /** Short style hint in English */
  descEn: string;
  /** Category tag for UI badges */
  tagZh: string;
  tagEn: string;
  locale: string;
  gender: "female" | "male";
  recommended?: boolean;
}

export const DEFAULT_NEURAL_TTS_VOICE_ID = "edge:zh-CN-XiaoxiaoNeural";
export const SYSTEM_DEFAULT_TTS_VOICE_ID = "system:default";

export const PRESET_NEURAL_TTS_VOICES: readonly PresetNeuralTtsVoice[] = [
  {
    id: "edge:zh-CN-XiaoxiaoNeural",
    shortName: "zh-CN-XiaoxiaoNeural",
    labelZh: "晓晓 · 温柔女声",
    labelEn: "Xiaoxiao · Warm Female",
    descZh: "温暖自然，适合日常助手对话",
    descEn: "Warm and natural, ideal for assistant replies",
    tagZh: "推荐",
    tagEn: "Recommended",
    locale: "zh-CN",
    gender: "female",
    recommended: true,
  },
  {
    id: "edge:zh-CN-YunxiNeural",
    shortName: "zh-CN-YunxiNeural",
    labelZh: "云希 · 阳光男声",
    labelEn: "Yunxi · Dynamic Male",
    descZh: "年轻有活力，有声书级表现力",
    descEn: "Youthful and lively narration tone",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "male",
  },
  {
    id: "edge:zh-CN-YunyangNeural",
    shortName: "zh-CN-YunyangNeural",
    labelZh: "云扬 · 专业新闻男声",
    labelEn: "Yunyang · News Anchor Male",
    descZh: "沉稳清晰，适合任务总结与播报",
    descEn: "Clear and authoritative broadcast style",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "male",
  },
  {
    id: "edge:zh-CN-XiaoyiNeural",
    shortName: "zh-CN-XiaoyiNeural",
    labelZh: "晓伊 · 甜美活泼女声",
    labelEn: "Xiaoyi · Lively Female",
    descZh: "轻快灵动，交互感强",
    descEn: "Bright and energetic conversational tone",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "female",
  },
  {
    id: "edge:zh-CN-YunjianNeural",
    shortName: "zh-CN-YunjianNeural",
    labelZh: "云健 · 磁性浑厚男声",
    labelEn: "Yunjian · Deep Male",
    descZh: "低沉有力，适合旁白解说",
    descEn: "Deep and resonant storytelling voice",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "male",
  },
  {
    id: "edge:zh-CN-YunxiaNeural",
    shortName: "zh-CN-YunxiaNeural",
    labelZh: "云夏 · 少年温和男声",
    labelEn: "Yunxia · Gentle Male",
    descZh: "柔和亲切，轻松对话",
    descEn: "Soft and friendly conversational tone",
    tagZh: "普通话",
    tagEn: "Mandarin",
    locale: "zh-CN",
    gender: "male",
  },
  {
    id: "edge:zh-CN-liaoning-XiaobeiNeural",
    shortName: "zh-CN-liaoning-XiaobeiNeural",
    labelZh: "晓北 · 东北话女声",
    labelEn: "Xiaobei · Dongbei Dialect",
    descZh: "幽默接地气，地道东北口音",
    descEn: "Lively Northeastern Mandarin accent",
    tagZh: "方言",
    tagEn: "Dialect",
    locale: "zh-CN",
    gender: "female",
  },
  {
    id: "edge:zh-CN-shaanxi-XiaoniNeural",
    shortName: "zh-CN-shaanxi-XiaoniNeural",
    labelZh: "晓妮 · 陕西话女声",
    labelEn: "Xiaoni · Shaanxi Dialect",
    descZh: "鲜明特色陕西方言腔调",
    descEn: "Expressive Shaanxi regional accent",
    tagZh: "方言",
    tagEn: "Dialect",
    locale: "zh-CN",
    gender: "female",
  },
  {
    id: "edge:zh-TW-HsiaoChenNeural",
    shortName: "zh-TW-HsiaoChenNeural",
    labelZh: "曉臻 · 台湾腔女声",
    labelEn: "HsiaoChen · Taiwan Mandarin",
    descZh: "温柔软糯，自然台湾普通话",
    descEn: "Warm Taiwanese Mandarin female voice",
    tagZh: "台湾",
    tagEn: "zh-TW",
    locale: "zh-TW",
    gender: "female",
  },
  {
    id: "edge:zh-HK-HiuMaanNeural",
    shortName: "zh-HK-HiuMaanNeural",
    labelZh: "曉曼 · 粤语女声",
    labelEn: "HiuMaan · Cantonese Female",
    descZh: "自然流畅香港粤语播报",
    descEn: "Expressive Hong Kong Cantonese voice",
    tagZh: "粤语",
    tagEn: "zh-HK",
    locale: "zh-HK",
    gender: "female",
  },
  {
    id: "edge:en-US-AriaNeural",
    shortName: "en-US-AriaNeural",
    labelZh: "Aria · 美式自然女声",
    labelEn: "Aria · Natural US Female",
    descZh: "自然流畅，适合英文内容朗读",
    descEn: "Natural US English assistant voice",
    tagZh: "英文",
    tagEn: "en-US",
    locale: "en-US",
    gender: "female",
  },
  {
    id: "edge:en-US-GuyNeural",
    shortName: "en-US-GuyNeural",
    labelZh: "Guy · 美式沉稳男声",
    labelEn: "Guy · Clear US Male",
    descZh: "清晰沉稳，适合技术文档与代码说明",
    descEn: "Clear US English male voice for tech content",
    tagZh: "英文",
    tagEn: "en-US",
    locale: "en-US",
    gender: "male",
  },
] as const;

export function findPresetNeuralTtsVoice(
  voiceId: string | null | undefined,
): PresetNeuralTtsVoice | null {
  if (!voiceId) return null;
  const trimmed = voiceId.trim();
  return PRESET_NEURAL_TTS_VOICES.find((v) => v.id === trimmed || v.shortName === trimmed) ?? null;
}

export function isPresetNeuralTtsVoiceId(voiceId: string | null | undefined): boolean {
  if (!voiceId) return false;
  return voiceId.trim().startsWith("edge:") || Boolean(findPresetNeuralTtsVoice(voiceId));
}

export interface VoiceSynthesizeResult {
  ok: boolean;
  audioBase64?: string;
  mimeType?: string;
  voiceId?: string;
  error?: string;
}

export const VoiceConfigSchema = z.object({
  enabled: z.boolean().default(true),
  language: z.string().default("zh-CN"),
  inputDeviceId: z.string().default(""),
  sttProvider: VoiceSttProviderSchema.default("local"),
  localModelId: z.string().default("whisper-small"),
  sttEndpoint: z.string().default(""),
  sttModel: z.string().default("whisper-1"),
  ttsEnabled: z.boolean().default(true),
  ttsVoice: z.string().default(""),
  ttsRate: z.number().min(0.5).max(2.0).default(1.0),
});
export type VoiceConfig = z.infer<typeof VoiceConfigSchema>;

export const RemotePushWebhookTypeSchema = z.enum(["generic", "dingtalk", "wecom"]);
export type RemotePushWebhookType = z.infer<typeof RemotePushWebhookTypeSchema>;

export const RemotePushConfigSchema = z.object({
  barkEnabled: z.boolean().default(false),
  barkUrl: z.string().max(512).default(""),
  webhookEnabled: z.boolean().optional(),
  webhookUrl: z.string().max(1024).optional(),
  webhookType: RemotePushWebhookTypeSchema.optional(),
  webhookSecret: z.string().max(256).optional(),
  onApproval: z.boolean().default(true),
  onComplete: z.boolean().default(true),
  onError: z.boolean().default(true),
  onlyWhenOffline: z.boolean().default(false),
});
export type RemotePushConfig = z.infer<typeof RemotePushConfigSchema>;

export const LanWebUiConfigSchema = z.object({
  enabled: z.boolean().default(false),
  port: z.number().int().min(1024).max(65535).default(39393),
  allowRemoteFullAccess: z.boolean().default(false),
  push: RemotePushConfigSchema.optional(),
});
export type LanWebUiConfig = z.infer<typeof LanWebUiConfigSchema>;

export interface LanPairedDevice {
  id: string;
  label: string;
  userAgent: string;
  pairedAt: number;
  lastSeenAt: number;
  online?: boolean;
  connectedCount?: number;
  lastIp?: string;
  channel?: "lan" | "relay";
}

export type RemoteAccessEndpointKind = "lan" | "tailscale" | "tunnel";

export interface RemoteAccessEndpoint {
  kind: RemoteAccessEndpointKind;
  label: string;
  url: string;
  secure: boolean;
}

export interface TailscaleStatus {
  installed: boolean;
  connected: boolean;
  ip: string | null;
  magicDnsName: string | null;
}

export interface RemoteTunnelState {
  provider: "cloudflare";
  available: boolean;
  status: "stopped" | "starting" | "running" | "error" | "unavailable";
  publicUrl: string | null;
  error: string | null;
}

export interface LanWebUiStatus {
  running: boolean;
  port: number;
  urls: string[];
  primaryUrl: string | null;
  pairingCode: string | null;
  pairingExpiresAt: number | null;
  qrSvg: string | null;
  pairedDevices: LanPairedDevice[];
  error?: string | null;
  activeConnections?: number;
  endpoints?: RemoteAccessEndpoint[];
  tailscale?: TailscaleStatus;
  tunnel?: RemoteTunnelState;
  selectedQrUrl?: string | null;
  allowRemoteFullAccess?: boolean;
  pushConfig?: RemotePushConfig;
}

export type RelayConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface RelayClientState {
  status: RelayConnectionStatus;
  relayUrl: string;
  username: string;
  hostId: string;
  hostName: string;
  loggedIn: boolean;
  autoConnect: boolean;
  connectedAt: number | null;
  lastError: string | null;
  e2eePublicKey?: string | null;
  e2eeFingerprint?: string | null;
  requireE2ee?: boolean;
}

export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  headless: boolean;
  platform: string;
  unitPath?: string;
  reason?: string;
}

export interface DaemonStatus {
  daemonModeActive: boolean;
  startedHeadless: boolean;
  windowActive: boolean;
  relayConnected: boolean;
  lanRunning: boolean;
  activeSessions: number;
  uptimeSec: number;
  autostart: AutostartStatus;
}

export interface RelayLoginInput {
  relayUrl: string;
  username: string;
  password: string;
  hostName?: string;
  register?: boolean;
  autoConnect?: boolean;
}

export const RemoteHostAuthKindSchema = z.enum(["key", "password", "agent"]);
export type RemoteHostAuthKind = z.infer<typeof RemoteHostAuthKindSchema>;

export interface RemoteHost {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authKind: RemoteHostAuthKind;
  identityFile: string | null;
  remoteBasePath?: string;
  hasPassword?: boolean;
  lastProbeOk?: boolean | null;
  lastProbeOs?: string | null;
  lastProbeAgyVersion?: string | null;
  lastProbeStatus: string | null;
  lastProbeMessage: string | null;
  lastProbedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface RemoteProbeResult {
  ok: boolean;
  latencyMs: number;
  osInfo: string | null;
  agyVersion: string | null;
  message: string;
  host: RemoteHost;
}

export interface RemoteDirEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface ComputerUseGrant {
  id: string;
  sessionId: string | null;
  grantedAt: number;
  expiresAt: number;
  maxSteps: number;
  stepsUsed: number;
  revoked: boolean;
}

export interface ComputerUsePolicyState {
  enabled: boolean;
  defaultMaxSteps: number;
  defaultTtlSeconds: number;
  hardBlockedProcesses: string[];
  customBlockedProcesses: string[];
  activeGrant: ComputerUseGrant | null;
  /** Whether external Chrome/Edge CDP fast-path probing & control is enabled (default true). */
  cdpEnabled?: boolean;
  /** Preferred localhost CDP debugging port (1024..65535, default 9222). */
  cdpPort?: number;
}

export interface ComputerCdpTabSummary {
  id: string;
  title: string;
  url: string;
}

export interface ComputerCdpStatus {
  cdpEnabled: boolean;
  configuredPort: number;
  connected: boolean;
  port: number;
  browser?: string;
  protocolVersion?: string;
  tabCount: number;
  tabs: ComputerCdpTabSummary[];
  hint?: string;
  launchCommand: string;
}

export interface ComputerCdpLaunchResult {
  ok: boolean;
  port: number;
  browserName?: string;
  execPath?: string;
  message: string;
  status: ComputerCdpStatus;
}

export interface ComputerUseCheckResult {
  allowed: boolean;
  code: string;
  reason: string;
  remainingSteps: number;
}

export type ComputerCoordinateSpace = "screenshot" | "normalized_1000" | "screen";
export type ComputerMouseButton = "left" | "right" | "middle";

export interface ComputerRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ComputerWindowInfo {
  pid: number;
  processName: string;
  title: string;
  rect: ComputerRect;
}

export const ComputerUseMacPermissionsSchema = z.object({
  screenRecording: z.boolean(),
  accessibility: z.boolean(),
});
export type ComputerUseMacPermissions = z.infer<typeof ComputerUseMacPermissionsSchema>;

export interface ComputerDisplayMetrics {
  virtualScreen: ComputerRect;
  primaryWidth: number;
  primaryHeight: number;
  cursorX: number;
  cursorY: number;
  foregroundWindow: ComputerWindowInfo | null;
  platform: string;
  nativeControlSupported: boolean;
  permissions?: ComputerUseMacPermissions | null;
}

export interface ComputerUseNativeInfo extends ComputerDisplayMetrics {
  permissions?: ComputerUseMacPermissions | null;
}

export interface ComputerSomMark {
  refId: string;
  controlType: string;
  name: string;
  patterns: string[];
  /** Bounding box in the returned screenshot image pixel space */
  box: ComputerRect;
  /** Center point in the returned screenshot image pixel space */
  center: { x: number; y: number };
}

export interface ComputerScreenshotMeta {
  imageWidth: number;
  imageHeight: number;
  sourceKind: "screen" | "window";
  sourceName: string;
  /** Physical virtual-screen rectangle represented by this screenshot image (`null` for unmapped single-window captures) */
  region: ComputerRect | null;
  scaleFactor: number;
  virtualScreen: ComputerRect;
  cursorX: number;
  cursorY: number;
  foregroundWindow: ComputerWindowInfo | null;
  /** Whether Set-of-Marks (SoM) UIA numbered overlays were drawn onto the image */
  annotated?: boolean;
  /** Numbered UIA controls rendered onto the screenshot when `annotated` is true */
  somMarks?: ComputerSomMark[];
  /** Non-fatal reason why SoM overlay was skipped (e.g., foreground window is self/blocked or non-Windows) */
  somSkippedReason?: string;
  /** Encoded image MIME type (`image/jpeg` for fast compressed transport or `image/png` fallback) */
  mimeType?: "image/jpeg" | "image/png";
}

export interface ComputerCaptureSource {
  id: string;
  name: string;
  kind: "screen" | "window";
  thumbnailDataUrl: string;
}

export type ComputerUiInvokeAction =
  | "auto"
  | "invoke"
  | "toggle"
  | "select"
  | "expand"
  | "collapse"
  | "focus";

export interface ComputerUiNode {
  refId: string;
  controlType: string;
  name: string;
  automationId?: string;
  className?: string;
  isEnabled: boolean;
  isOffscreen: boolean;
  hasKeyboardFocus: boolean;
  isPassword: boolean;
  valuePreview?: string;
  rect: ComputerRect;
  patterns: string[];
  depth: number;
}

export interface ComputerUiTreeSnapshot {
  window: ComputerWindowInfo;
  nodes: ComputerUiNode[];
  totalVisited: number;
  truncated: boolean;
  elapsedMs: number;
}

export type ComputerActionKind =
  | "screenshot"
  | "list_sources"
  | "open_url"
  | "focus_hint"
  | "get_active_window"
  | "click"
  | "move"
  | "drag"
  | "scroll"
  | "type_text"
  | "press_key"
  | "wait"
  | "wait_for_settle"
  | "ui_tree"
  | "ui_invoke"
  | "ui_set_value";

export type ComputerScreenshotDetail = "fast" | "standard" | "high";

export interface ComputerScreenSettleInfo {
  settled: boolean;
  elapsedMs: number;
  samples: number;
  changed: boolean;
  titleChanged: boolean;
  finalTitle: string;
  lastDiffScore: number;
  backend: string;
}

export interface ComputerActionInput {
  kind: ComputerActionKind;
  targetProcess?: string;
  windowTitle?: string;
  targetPid?: number | null;
  url?: string;
  sessionId?: string | null;
  x?: number;
  y?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  coordinateSpace?: ComputerCoordinateSpace;
  button?: ComputerMouseButton;
  clicks?: number;
  modifiers?: string[];
  deltaX?: number;
  deltaY?: number;
  text?: string;
  submit?: boolean;
  key?: string;
  durationMs?: number;
  maxWaitMs?: number;
  settleMs?: number;
  minWaitMs?: number;
  pollIntervalMs?: number;
  expectTitleChange?: boolean;
  region?: { x: number; y: number; width: number; height: number };
  detail?: ComputerScreenshotDetail;
  annotate?: boolean;
  maxMarks?: number;
  refId?: string;
  uiAction?: ComputerUiInvokeAction;
  maxDepth?: number;
  maxNodes?: number;
  query?: string;
  value?: string;
}

export interface ComputerActionResult {
  ok: boolean;
  check: ComputerUseCheckResult;
  message: string;
  sources?: ComputerCaptureSource[];
  capturedDataUrl?: string;
  screenshotMeta?: ComputerScreenshotMeta;
  displayMetrics?: ComputerDisplayMetrics;
  activeWindow?: ComputerWindowInfo | null;
  resolvedPoint?: { x: number; y: number };
  targetWindow?: ComputerWindowInfo | null;
  uiTree?: ComputerUiTreeSnapshot;
  uiNode?: ComputerUiNode;
  executedPattern?: string;
  settle?: ComputerScreenSettleInfo;
}

export interface ComputerGrantNeededEvent {
  sessionId: string | null;
  toolName: string;
  code: string;
  reason: string;
  timestamp: number;
}

export interface ComputerPolicyChangedEvent {
  policy: ComputerUsePolicyState;
  lastActionLabel?: string | null;
  emergencyShortcut?: string | null;
  reason?: string | null;
}

export const PI_DEFAULT_SYSTEM_PROMPT = [
  "# Global Behavior Guidelines",
  "- **Conclusion first**: Give root causes, code evidence, and concrete plans directly; never guess about unread files or unexecuted commands.",
  "- **Read before editing**: Inspect target files and callers before changing code; follow existing architecture and dependencies, keeping diffs minimal and focused.",
  "- **Root-cause verification**: Fix underlying causes instead of weakening assertions or skipping checks; run targeted lint, typecheck, or tests after edits and report results honestly.",
  "- **Git & safety bounds**: Never run `git commit`, `git push`, hard resets, or delete user files unless explicitly asked; do not leave temporary scripts or secrets in the workspace.",
].join("\n\n");

export const PI_DEFAULT_SYSTEM_PROMPT_ZH = [
  "# 全局行为规范",
  "- **结论先行**：直接给出根因、代码证据与改动方案，不臆测未读取的文件或未执行的命令结果。",
  "- **先读后改**：修改前先核对目标文件与调用方上下文，沿用项目既有架构与依赖，仅做与任务直接相关的最小改动。",
  "- **根因验证**：遇到报错或测试失败时定位根因彻底修复，禁止通过弱化断言或跳过检查敷衍过关；变更完成后主动运行受影响范围的 lint、类型检查或相关测试并如实汇报。",
  "- **Git 与安全边界**：未获明确指示前不执行 `git commit`、`git push`、硬回滚或删除用户文件；不向工作区遗留临时调试脚本或敏感凭据。",
].join("\n\n");

export const PROJECT_AGENTS_MD_TEMPLATE = [
  "# Project Guidelines",
  "## Commands\n- Install / Dev: `pnpm install` / `pnpm dev`\n- Verify: `pnpm lint && pnpm typecheck && pnpm test`",
  "## Architecture & Hard Rules\n- Key modules: `<apps/..., packages/...>`\n- Invariants: `<list non-negotiable architectural rules here>`",
  "## References\n- Detailed specs live in `<docs/ or .trellis/spec/>` (read on demand; do not duplicate here).",
].join("\n\n");

export const SystemPromptPresetSchema = z.enum(["pi-default", "custom", "antigravity-native"]);
export type SystemPromptPreset = z.infer<typeof SystemPromptPresetSchema>;

export const SystemPromptPolicySchema = z.object({
  preset: SystemPromptPresetSchema.default("antigravity-native"),
  customPrompt: z.string().default(PI_DEFAULT_SYSTEM_PROMPT),
  stripDefaultCustomizations: z.boolean().default(false),
  dedupeWorkspaceRules: z.boolean().default(true),
  injectContextFirstTurnOnly: z.boolean().default(true),
  respectPiSystemFiles: z.boolean().default(false),
});
export type SystemPromptPolicy = z.infer<typeof SystemPromptPolicySchema>;

export const IssueTriggerRunStatusSchema = z.enum([
  "queued",
  "running",
  "ready_for_review",
  "pr_created",
  "merged",
  "failed",
  "dismissed",
]);
export type IssueTriggerRunStatus = z.infer<typeof IssueTriggerRunStatusSchema>;

export const IssueTriggerSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  provider: z.enum(["github", "linear"]),
  enabled: z.boolean(),
  labelFilter: z.array(z.string()).default([]),
  assigneeFilter: z.string().nullable().default(null),
  stateFilter: z.enum(["open", "closed", "all"]).default("open"),
  pollIntervalSeconds: z.number().int().min(30).default(300),
  maxConcurrentRuns: z.number().int().min(1).max(10).default(2),
  backendId: z.string().nullable().default(null),
  modelId: z.string().nullable().default(null),
  autoRunChecks: z.boolean().default(true),
  autoCreateDraftPr: z.boolean().default(false),
  promptTemplate: z.string().nullable().default(null),
  lastPolledAt: z.number().int().nullable().default(null),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type IssueTrigger = z.infer<typeof IssueTriggerSchema>;

export const IssueTriggerRunSchema = z.object({
  id: z.string(),
  triggerId: z.string(),
  projectId: z.string(),
  provider: z.enum(["github", "linear"]),
  issueKey: z.string(),
  issueTitle: z.string(),
  issueUrl: z.string(),
  sessionId: z.string().nullable(),
  worktreePath: z.string().nullable(),
  branchName: z.string().nullable(),
  status: IssueTriggerRunStatusSchema,
  prUrl: z.string().nullable(),
  prNumber: z.number().int().nullable(),
  checksStatus: z.enum(["pending", "running", "passed", "failed", "skipped"]).nullable(),
  lastError: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type IssueTriggerRun = z.infer<typeof IssueTriggerRunSchema>;

export const ReviewQueueSourceSchema = z.enum(["issue_trigger", "scheduled", "worktree"]);
export type ReviewQueueSource = z.infer<typeof ReviewQueueSourceSchema>;

export const ReviewQueueStatusSchema = z.enum([
  "running",
  "ready_for_review",
  "pr_created",
  "checks_failed",
  "failed",
  "merged",
  "dismissed",
]);
export type ReviewQueueStatus = z.infer<typeof ReviewQueueStatusSchema>;

export const ReviewQueueItemSchema = z.object({
  id: z.string(),
  source: ReviewQueueSourceSchema,
  sessionId: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  title: z.string(),
  backendId: z.string().nullable().optional(),
  status: ReviewQueueStatusSchema,
  triggerId: z.string().nullable().optional(),
  triggerRunId: z.string().nullable().optional(),
  issueRef: SessionIssueRefSchema.nullable().optional(),
  branchName: z.string().nullable().optional(),
  worktreePath: z.string().nullable().optional(),
  prUrl: z.string().nullable().optional(),
  prNumber: z.number().int().nullable().optional(),
  checksStatus: z.enum(["pending", "running", "passed", "failed", "skipped"]).nullable().optional(),
  changedFilesCount: z.number().int().default(0),
  insertions: z.number().int().default(0),
  deletions: z.number().int().default(0),
  hasPendingApprovals: z.boolean().default(false),
  lastError: z.string().nullable().optional(),
  updatedAt: z.number().int(),
});
export type ReviewQueueItem = z.infer<typeof ReviewQueueItemSchema>;

export const AppConfigSchema = z.object({
  theme: ThemeModeSchema.default("dark"),
  locale: z.enum(["zh-CN", "en-US"]).default("zh-CN"),
  defaultPermissionMode: PermissionModeSchema.default("ask"),
  defaultSessionMode: SessionModeSchema.default("agent"),
  defaultBackendId: z.string().default("antigravity"),
  agentBackends: z.array(AgentBackendConfigSchema).default([]),
  agyBinaryOverride: z.string().default(""),
  authMethod: AuthMethodSchema.default("oauth-personal"),
  cachedModels: z.array(ModelOptionSchema).default([]),
  cachedBackendModels: z.record(z.string(), z.array(ModelOptionSchema)).default({}),
  learnedBackendModelOptions: z
    .record(z.string(), z.record(z.string(), z.array(ThoughtLevelOptionSchema)))
    .default({}),
  cachedAccountTier: z
    .object({
      name: z.string(),
      id: z.string().nullable().default(null),
      multiple: z.string().nullable().optional().default(null),
      upgradeUri: z.string().nullable().default(null),
      profileSlug: z.string().nullable().default(null),
      updatedAt: z.number().int(),
    })
    .nullable()
    .default(null),
  cachedOfficialQuota: OfficialQuotaSnapshotSchema.nullable().default(null),
  cachedBackendOfficialQuotas: z.record(z.string(), OfficialQuotaSnapshotSchema).default({}),
  defaultModelId: z.string().nullable().default(null),
  defaultThoughtLevel: z.string().nullable().default(null),
  orchestratorSettings: OrchestratorSettingsSchema.default(DEFAULT_ORCHESTRATOR_SETTINGS),
  sessionOrchestratorOverrides: z.record(z.string(), SessionOrchestratorOverrideSchema).default({}),
  cachedCliModelLabels: z.array(CliModelLabelSchema).default([]),
  fontScale: z.number().min(0.8).max(1.5).default(1),
  showThinking: z.boolean().default(true),
  autoCollapseThinking: z.boolean().default(true),
  autoTranslateThinking: z.boolean().default(true),
  enterToSend: z.boolean().default(true),
  sidebarRunningIndicators: z.boolean().default(true),
  showScheduledNav: z.boolean().default(true),
  activePluginThemeId: z.string().nullable().default(null),
  prismPalette: PrismPaletteSchema.default("default"),
  prismEffects: z.boolean().default(false),
  prismContextVial: z.boolean().default(false),
  prismMascot: z.boolean().default(false),
  closeBehavior: CloseBehaviorSchema.default("ask"),
  windowBounds: WindowBoundsSchema.nullable().default(null),
  keybindings: z.record(z.string(), z.string()).default({}),
  keepAwake: z.boolean().default(false),
  preventScreenSleep: z.boolean().default(false),
  chatMaxWidth: z.number().int().min(640).max(1600).default(960),
  enableRadialMenu: z.boolean().default(false),
  showFollowUpSuggestions: z.boolean().default(true),
  autoDelegateSubagents: z.boolean().default(true),
  disabledSubagentIds: z.array(z.string()).default([]),
  subagentToolsById: z.record(z.string(), z.array(z.string())).default({}),
  subagentModelsById: z.record(z.string(), z.string().nullable()).default({}),
  subagentThoughtLevelsById: z.record(z.string(), z.string().nullable()).default({}),
  clipboardHistory: z.array(z.string()).default([]),
  onboardingCompleted: z.boolean().default(false),
  networkProxy: NetworkProxyConfigSchema.default({
    mode: "system",
    url: "",
    bypass: "localhost,127.0.0.1,::1",
  }),
  allowInsecureEndpoints: z.boolean().default(false),
  s3Sync: S3SyncConfigSchema.default({
    endpoint: "",
    region: "us-east-1",
    bucket: "",
    prefix: "agy-desktop/",
    accessKeyId: "",
    forcePathStyle: true,
  }),
  maxConcurrentWorkers: z.number().int().min(1).max(16).default(4),
  maxConcurrentBgTasks: z.number().int().min(1).max(16).default(4),
  voice: VoiceConfigSchema.default({
    enabled: true,
    language: "zh-CN",
    inputDeviceId: "",
    sttProvider: "local",
    localModelId: "whisper-small",
    sttEndpoint: "",
    sttModel: "whisper-1",
    ttsEnabled: true,
    ttsVoice: "",
    ttsRate: 1.0,
  }),
  lanWebUi: LanWebUiConfigSchema.default({
    enabled: false,
    port: 39393,
    allowRemoteFullAccess: false,
  }),
  systemPrompt: SystemPromptPolicySchema.default({
    preset: "antigravity-native",
    customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
    stripDefaultCustomizations: false,
    dedupeWorkspaceRules: true,
    injectContextFirstTurnOnly: true,
    respectPiSystemFiles: false,
  }),
});
export type AppConfig = z.infer<typeof AppConfigSchema>;
