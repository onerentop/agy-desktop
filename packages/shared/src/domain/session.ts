import { z } from "zod";
import { WorkerStatusSchema } from "./agent.ts";
import {
  PermissionModeSchema,
  SessionModeSchema,
  type TranscriptBlockKind,
  TranscriptBlockKindSchema,
  type TranscriptRole,
  TranscriptRoleSchema,
  TurnStatusSchema,
} from "./common.ts";
import { SessionIssueRefSchema, WorktreeStatusTagSchema } from "./project.ts";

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
  isPty: z.boolean().optional(),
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
  botId: z.string().nullable().optional(),
  participantBotIds: z.array(z.string()).optional().default([]),
  memoryPaused: z.boolean().optional(),
  forkedFromSessionId: z.string().nullable().optional(),
  forkedFromTurnId: z.string().nullable().optional(),
  issueRef: SessionIssueRefSchema.nullable().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Session = z.infer<typeof SessionSchema>;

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
