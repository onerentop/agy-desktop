import { z } from "zod";
import { PermissionModeSchema, SessionModeSchema } from "./common.ts";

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
  botId: z.string().nullable().optional().default(null),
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
