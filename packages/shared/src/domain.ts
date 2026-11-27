import { z } from "zod";

export const SessionModeSchema = z.enum(["agent", "plan", "goal"]);
export type SessionMode = z.infer<typeof SessionModeSchema>;

export const PermissionModeSchema = z.enum(["ask", "accept-edits", "auto", "full-access"]);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

export const AuthMethodSchema = z.enum(["oauth-personal", "gemini-api-key"]);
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
]);
export type TranscriptBlockKind = z.infer<typeof TranscriptBlockKindSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  pinned: z.boolean(),
  archived: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Project = z.infer<typeof ProjectSchema>;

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
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Session = z.infer<typeof SessionSchema>;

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
});
export type AppConfig = z.infer<typeof AppConfigSchema>;
