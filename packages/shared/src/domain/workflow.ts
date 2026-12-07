import { z } from "zod";

export const GroupDiscussionModeSchema = z.enum([
  "relay",
  "parallel",
  "independent_review",
  "roundtable",
]);
export type GroupDiscussionMode = z.infer<typeof GroupDiscussionModeSchema>;

export const GroupDiscussionPolicySchema = z.object({
  mode: GroupDiscussionModeSchema.default("relay"),
  maxRounds: z.number().int().min(1).max(5).default(2),
});
export type GroupDiscussionPolicy = z.infer<typeof GroupDiscussionPolicySchema>;

export const DEFAULT_GROUP_DISCUSSION_POLICY: GroupDiscussionPolicy = {
  mode: "relay",
  maxRounds: 2,
};

export const WorkflowEdgeRelationSchema = z.enum(["handoff", "broadcast", "merge", "review_loop"]);
export type WorkflowEdgeRelation = z.infer<typeof WorkflowEdgeRelationSchema>;

export const WorkflowEdgeConditionSchema = z.enum(["on_success", "on_failure", "always"]);
export type WorkflowEdgeCondition = z.infer<typeof WorkflowEdgeConditionSchema>;

export const WorkflowExecutionModeSchema = z.enum(["manual", "watch"]);
export type WorkflowExecutionMode = z.infer<typeof WorkflowExecutionModeSchema>;

export const WorkflowNodeKindSchema = z.enum(["session", "bot"]);
export type WorkflowNodeKind = z.infer<typeof WorkflowNodeKindSchema>;

export const WorkflowNodeSchema = z.object({
  id: z.string().min(1).max(80),
  kind: WorkflowNodeKindSchema,
  label: z.string().min(1).max(120),
  sessionId: z.string().nullable().default(null),
  botId: z.string().nullable().default(null),
  x: z.number().finite().default(80),
  y: z.number().finite().default(80),
});
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;

export const WorkflowEdgeSchema = z.object({
  id: z.string().min(1).max(80),
  sourceId: z.string().min(1).max(80),
  targetId: z.string().min(1).max(80),
  relation: WorkflowEdgeRelationSchema.default("handoff"),
  condition: WorkflowEdgeConditionSchema.default("on_success"),
  instruction: z.string().max(4000).default(""),
  maxRounds: z.number().int().min(1).max(6).default(2),
  maxRetries: z.number().int().min(0).max(3).default(0),
});
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;

export const VisualWorkflowSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(""),
  projectId: z.string().nullable().default(null),
  executionMode: WorkflowExecutionModeSchema.default("manual"),
  nodes: z.array(WorkflowNodeSchema).max(32).default([]),
  edges: z.array(WorkflowEdgeSchema).max(64).default([]),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type VisualWorkflow = z.infer<typeof VisualWorkflowSchema>;

export interface VisualWorkflowUpsertInput {
  id?: string;
  name: string;
  description?: string;
  projectId?: string | null;
  executionMode?: WorkflowExecutionMode;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export type WorkflowNodeRunStatus =
  | "idle"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "stopped";

export interface WorkflowNodeRunState {
  nodeId: string;
  sessionId: string | null;
  status: WorkflowNodeRunStatus;
  roundsExecuted: number;
  outputPreview: string;
  error?: string;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface WorkflowRunTimelineEvent {
  at: number;
  nodeId: string;
  label: string;
  event: "queued" | "started" | "retry" | "completed" | "failed" | "skipped" | "stopped";
  detail?: string;
}

export interface WorkflowRunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  goal: string;
  status: "running" | "completed" | "failed" | "stopped";
  nodeStates: Record<string, WorkflowNodeRunState>;
  timeline?: WorkflowRunTimelineEvent[];
  startedAt: number;
  finishedAt: number | null;
  error?: string;
}
