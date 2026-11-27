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

export const CustomSubagentSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  systemPrompt: z.string(),
  model: z.string().nullable(),
  permissionMode: PermissionModeSchema.nullable(),
  enabled: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type CustomSubagent = z.infer<typeof CustomSubagentSchema>;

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
  id: z.string(),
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

export const SessionSchema = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  title: z.string(),
  acpSessionId: z.string().nullable(),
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
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Session = z.infer<typeof SessionSchema>;

export const CloseBehaviorSchema = z.enum(["ask", "tray", "quit"]);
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
  | { kind: "open_plugin_view"; viewId: string }
  | { kind: "toggle_work_panel" }
  | { kind: "open_project_dialog" };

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
  turns: number;
  estimatedCostUsd: number;
}

export interface TokenUsageModel {
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  turns: number;
  estimatedCostUsd: number;
}

export interface TokenUsageProject {
  projectId: string | null;
  projectName: string;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  turns: number;
  estimatedCostUsd: number;
}

export interface TokenUsageStats {
  days: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalThinkingTokens: number;
  totalTurns: number;
  estimatedCostUsd: number;
  byDay: TokenUsageDay[];
  byModel: TokenUsageModel[];
  byProject: TokenUsageProject[];
}

export interface QuotaStatus {
  state: "available" | "degraded" | "unauthenticated";
  authMethod: AuthMethod;
  profileName: string;
  credentialSource: string;
  summary: string;
  details: string;
  checkedAt: number;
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

export const PlanApprovalStatusSchema = z.enum(["pending", "approved", "rejected", "interrupted"]);
export type PlanApprovalStatus = z.infer<typeof PlanApprovalStatusSchema>;

export const PlanApprovalSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  turnId: z.string(),
  title: z.string(),
  planMarkdown: z.string(),
  status: PlanApprovalStatusSchema,
  approvedPermissionMode: PermissionModeSchema.nullable(),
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

export const AppConfigSchema = z.object({
  theme: ThemeModeSchema.default("dark"),
  locale: z.enum(["zh-CN", "en-US"]).default("zh-CN"),
  defaultPermissionMode: PermissionModeSchema.default("ask"),
  defaultSessionMode: SessionModeSchema.default("agent"),
  agyBinaryOverride: z.string().default(""),
  authMethod: AuthMethodSchema.default("oauth-personal"),
  cachedModels: z.array(ModelOptionSchema).default([]),
  defaultModelId: z.string().nullable().default(null),
  defaultThoughtLevel: z.string().nullable().default(null),
  fontScale: z.number().min(0.8).max(1.5).default(1),
  showThinking: z.boolean().default(true),
  autoCollapseThinking: z.boolean().default(true),
  enterToSend: z.boolean().default(true),
  sidebarRunningIndicators: z.boolean().default(true),
  showScheduledNav: z.boolean().default(true),
  activePluginThemeId: z.string().nullable().default(null),
  closeBehavior: CloseBehaviorSchema.default("ask"),
  windowBounds: WindowBoundsSchema.nullable().default(null),
  keybindings: z.record(z.string(), z.string()).default({}),
  keepAwake: z.boolean().default(false),
  preventScreenSleep: z.boolean().default(false),
});
export type AppConfig = z.infer<typeof AppConfigSchema>;
