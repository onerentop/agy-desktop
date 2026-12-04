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

export interface LocalAppInfo {
  id: string;
  name: string;
  category: "ide" | "terminal" | "explorer" | "app";
  supportsWorkspace: boolean;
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
