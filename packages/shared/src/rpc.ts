import { z } from "zod";
import type {
  FileTreeNode,
  PermissionDecision,
  PermissionGrant,
  PermissionMode,
  PlanApproval,
  Project,
  ReviewSnapshot,
  Session,
  SessionMode,
  TranscriptBlock,
  TranscriptBlockKind,
  TranscriptRole,
  Turn,
  TurnStatus,
} from "./domain.ts";

export const RpcErrorSchema = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});
export type RpcError = z.infer<typeof RpcErrorSchema>;

export const RpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.number().int(), z.string()]),
  method: z.string(),
  params: z.unknown().optional(),
});
export type RpcRequest = z.infer<typeof RpcRequestSchema>;

export const RpcResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.number().int(), z.string()]).nullable(),
  result: z.unknown().optional(),
  error: RpcErrorSchema.optional(),
});
export type RpcResponse = z.infer<typeof RpcResponseSchema>;

export interface HostPingResult {
  ok: true;
  version: string;
  protocolVersion: number;
  pid: number;
  dbPath: string;
}

export interface ReviewStatusResult {
  isGitRepo: boolean;
  branch: string | null;
  dirtyCount: number;
}

export interface WorkingTreeDiffEntry {
  relPath: string;
  status: "added" | "modified" | "deleted" | "untracked";
  diff: string;
}

export interface RollbackResult {
  ok: boolean;
  conflict?: boolean;
  reason?: string;
  rolledBackPaths: string[];
}

export interface HostRpcMethods {
  "host.ping": { params: Record<string, never>; result: HostPingResult };
  "host.shutdown": { params: Record<string, never>; result: { ok: true } };

  "config.getAll": { params: Record<string, never>; result: Record<string, unknown> };
  "config.set": { params: { key: string; value: unknown }; result: { ok: true } };

  "project.list": { params: { includeArchived?: boolean }; result: Project[] };
  "project.openOrCreate": { params: { rootPath: string; name?: string }; result: Project };
  "project.update": {
    params: { id: string; name?: string; pinned?: boolean; archived?: boolean; sortOrder?: number };
    result: Project;
  };
  "project.archive": { params: { id: string; archived: boolean }; result: Project };

  "session.list": {
    params: { projectId?: string | null; includeArchived?: boolean };
    result: Session[];
  };
  "session.create": {
    params: {
      projectId: string | null;
      title?: string;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
    };
    result: Session;
  };
  "session.get": { params: { id: string }; result: Session | null };
  "session.update": {
    params: {
      id: string;
      title?: string;
      acpSessionId?: string | null;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      pinned?: boolean;
      archived?: boolean;
    };
    result: Session;
  };
  "session.delete": { params: { id: string }; result: { ok: true } };
  "session.fork": { params: { id: string; title?: string }; result: Session };

  "turn.start": { params: { sessionId: string; preTreeOid?: string | null }; result: Turn };
  "turn.finish": {
    params: {
      turnId: string;
      status: TurnStatus;
      postTreeOid?: string | null;
      inputTokens?: number;
      outputTokens?: number;
      thinkingTokens?: number;
    };
    result: Turn;
  };
  "turn.list": { params: { sessionId: string }; result: Turn[] };

  "transcript.list": { params: { sessionId: string }; result: TranscriptBlock[] };
  "transcript.appendBlock": {
    params: {
      sessionId: string;
      turnId?: string | null;
      role: TranscriptRole;
      kind: TranscriptBlockKind;
      payload: Record<string, unknown>;
    };
    result: TranscriptBlock;
  };
  "transcript.updateBlock": {
    params: { id: string; payload: Record<string, unknown> };
    result: TranscriptBlock;
  };

  "permission.evaluate": {
    params: {
      sessionId: string;
      toolKind: string;
      toolTitle: string;
      rawInput?: Record<string, unknown>;
    };
    result: { decision: PermissionDecision; toolKey: string; reason: string };
  };
  "permission.recordGrant": {
    params: {
      sessionId: string;
      scope: "session" | "project";
      toolKey: string;
      decision: "allow" | "deny";
    };
    result: PermissionGrant;
  };
  "permission.listGrants": { params: { sessionId: string }; result: PermissionGrant[] };
  "permission.clearSessionGrants": { params: { sessionId: string }; result: { ok: true } };

  "plan.createPending": {
    params: { sessionId: string; turnId: string; title: string; planMarkdown: string };
    result: PlanApproval;
  };
  "plan.resolve": {
    params: {
      id: string;
      status: "approved" | "rejected";
      approvedPermissionMode?: PermissionMode | null;
    };
    result: PlanApproval;
  };
  "plan.list": { params: { sessionId: string }; result: PlanApproval[] };
  "plan.interruptStaleOnStartup": {
    params: Record<string, never>;
    result: { interruptedCount: number };
  };

  "files.listTree": {
    params: { projectPath: string; relDir?: string; maxDepth?: number };
    result: FileTreeNode[];
  };
  "files.readText": {
    params: { projectPath: string; relPath: string; maxBytes?: number };
    result: { content: string; truncated: boolean; byteLength: number };
  };
  "files.searchNames": {
    params: { projectPath: string; query: string; limit?: number };
    result: string[];
  };

  "review.status": { params: { projectPath: string }; result: ReviewStatusResult };
  "review.capturePreTurn": {
    params: { projectPath: string };
    result: { isGitRepo: boolean; treeOid: string | null };
  };
  "review.capturePostTurn": {
    params: {
      sessionId: string;
      turnId: string;
      projectPath: string;
      preTreeOid: string | null;
    };
    result: { postTreeOid: string | null; snapshots: ReviewSnapshot[] };
  };
  "review.listTurnSnapshots": { params: { sessionId: string }; result: ReviewSnapshot[] };
  "review.workingTreeDiff": { params: { projectPath: string }; result: WorkingTreeDiffEntry[] };
  "review.rollbackSnapshot": {
    params: { projectPath: string; snapshotId: string };
    result: RollbackResult;
  };
  "review.rollbackTurn": {
    params: { projectPath: string; turnId: string };
    result: RollbackResult;
  };
  "review.commit": {
    params: { projectPath: string; message: string; relPaths?: string[] };
    result: { ok: boolean; commitHash?: string; error?: string };
  };
}

export type HostRpcMethod = keyof HostRpcMethods;
