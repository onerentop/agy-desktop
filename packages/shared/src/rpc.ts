import { z } from "zod";
import type {
  AppNotification,
  AuthMethod,
  AuthProfile,
  ContextCheckpoint,
  CustomSubagent,
  FileTreeNode,
  McpScope,
  McpServer,
  McpTransport,
  PermissionDecision,
  PermissionGrant,
  PermissionMode,
  PlanApproval,
  PluginState,
  Project,
  ProjectMemory,
  ReviewSnapshot,
  ScheduledRun,
  ScheduledRunStatus,
  ScheduledTask,
  ScheduleKind,
  Session,
  SessionMode,
  SessionStrategy,
  SkillState,
  TokenUsageStats,
  TranscriptBlock,
  TranscriptBlockKind,
  TranscriptRole,
  TranscriptSearchHit,
  Turn,
  TurnStatus,
  WorkerStatus,
  WorktreeCleanupResult,
  WorktreeInfo,
  WorktreeMergeResult,
  WorktreeProbeResult,
  WorktreeStatus,
  WorktreeSyncResult,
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
    params: {
      id: string;
      name?: string;
      pinned?: boolean;
      archived?: boolean;
      sortOrder?: number;
      instructionsEnabled?: boolean;
    };
    result: Project;
  };
  "project.archive": { params: { id: string; archived: boolean }; result: Project };
  "project.addRoot": { params: { projectId: string; path: string }; result: Project };
  "project.removeRoot": { params: { projectId: string; rootId: string }; result: Project };
  "project.setPrimaryRoot": { params: { projectId: string; rootId: string }; result: Project };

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
      isScheduled?: boolean;
      scheduledTaskId?: string | null;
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
  "files.writeText": {
    params: { projectPath: string; relPath: string; content: string };
    result: { ok: true; byteLength: number };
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

  "mcp.list": { params: { projectId?: string }; result: McpServer[] };
  "mcp.create": {
    params: {
      name: string;
      scope: McpScope;
      projectId?: string | null;
      transport: McpTransport;
      command?: string | null;
      args?: string[];
      env?: Record<string, string>;
      url?: string | null;
      headers?: Record<string, string>;
      enabled?: boolean;
    };
    result: McpServer;
  };
  "mcp.update": {
    params: {
      id: string;
      name?: string;
      scope?: McpScope;
      projectId?: string | null;
      transport?: McpTransport;
      command?: string | null;
      args?: string[];
      env?: Record<string, string>;
      url?: string | null;
      headers?: Record<string, string>;
      enabled?: boolean;
    };
    result: McpServer;
  };
  "mcp.toggle": { params: { id: string; enabled: boolean }; result: McpServer };
  "mcp.delete": { params: { id: string }; result: { ok: true } };

  "skills.listStates": { params: Record<string, never>; result: SkillState[] };
  "skills.setState": { params: { skillKey: string; enabled: boolean }; result: SkillState };

  "subagent.list": { params: Record<string, never>; result: CustomSubagent[] };
  "subagent.create": {
    params: {
      slug: string;
      name: string;
      description?: string;
      systemPrompt?: string;
      model?: string | null;
      permissionMode?: PermissionMode | null;
      enabled?: boolean;
    };
    result: CustomSubagent;
  };
  "subagent.update": {
    params: {
      id: string;
      slug?: string;
      name?: string;
      description?: string;
      systemPrompt?: string;
      model?: string | null;
      permissionMode?: PermissionMode | null;
      enabled?: boolean;
    };
    result: CustomSubagent;
  };
  "subagent.toggle": { params: { id: string; enabled: boolean }; result: CustomSubagent };
  "subagent.delete": { params: { id: string }; result: { ok: true } };

  "memory.list": { params: { projectId: string }; result: ProjectMemory[] };
  "memory.create": {
    params: { projectId: string; title: string; content: string; enabled?: boolean };
    result: ProjectMemory;
  };
  "memory.update": {
    params: { id: string; title?: string; content?: string; enabled?: boolean };
    result: ProjectMemory;
  };
  "memory.delete": { params: { id: string }; result: { ok: true } };

  "plugin.listStates": { params: Record<string, never>; result: PluginState[] };
  "plugin.upsertState": {
    params: { pluginId: string; path: string; enabled: boolean };
    result: PluginState;
  };
  "plugin.deleteState": { params: { pluginId: string }; result: { ok: true } };

  "schedule.list": { params: Record<string, never>; result: ScheduledTask[] };
  "schedule.get": { params: { id: string }; result: ScheduledTask | null };
  "schedule.create": {
    params: {
      name: string;
      projectId?: string | null;
      prompt: string;
      scheduleKind: ScheduleKind;
      intervalMinutes?: number | null;
      timeOfDay?: string | null;
      weekdays?: number[];
      cronExpr?: string | null;
      sessionMode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      sessionStrategy?: SessionStrategy;
      enabled?: boolean;
      nextRunAt?: number | null;
    };
    result: ScheduledTask;
  };
  "schedule.update": {
    params: {
      id: string;
      name?: string;
      projectId?: string | null;
      prompt?: string;
      scheduleKind?: ScheduleKind;
      intervalMinutes?: number | null;
      timeOfDay?: string | null;
      weekdays?: number[];
      cronExpr?: string | null;
      sessionMode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      sessionStrategy?: SessionStrategy;
      boundSessionId?: string | null;
      enabled?: boolean;
      nextRunAt?: number | null;
      lastRunAt?: number | null;
      lastStatus?: ScheduledRunStatus | null;
    };
    result: ScheduledTask;
  };
  "schedule.delete": { params: { id: string }; result: { ok: true } };
  "schedule.listRuns": { params: { taskId: string; limit?: number }; result: ScheduledRun[] };
  "schedule.createRun": {
    params: {
      taskId: string;
      sessionId?: string | null;
      triggerKind: "schedule" | "manual";
      status: ScheduledRunStatus;
      errorCode?: string | null;
      errorMessage?: string | null;
    };
    result: ScheduledRun;
  };
  "schedule.finishRun": {
    params: {
      runId: string;
      status: ScheduledRunStatus;
      errorCode?: string | null;
      errorMessage?: string | null;
    };
    result: ScheduledRun;
  };

  "worktree.probe": { params: { projectPath: string }; result: WorktreeProbeResult };
  "worktree.create": {
    params: {
      projectId: string;
      projectPath: string;
      sessionTitle?: string;
      baseBranch?: string | null;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
    };
    result: { session: Session; isDirty: boolean };
  };
  "worktree.list": { params: { projectPath: string }; result: WorktreeInfo[] };
  "worktree.status": {
    params: { projectPath: string; worktreePath: string; baseBranch: string };
    result: WorktreeStatus;
  };
  "worktree.sync": {
    params: { projectPath: string; worktreePath: string; baseBranch: string };
    result: WorktreeSyncResult;
  };
  "worktree.merge": {
    params: {
      projectPath: string;
      worktreePath: string;
      branch: string;
      baseBranch: string;
      previewOnly?: boolean;
      sessionId?: string | null;
    };
    result: WorktreeMergeResult;
  };
  "worktree.cleanup": {
    params: {
      projectPath: string;
      worktreePath: string;
      branch: string;
      sessionId?: string | null;
      force?: boolean;
    };
    result: WorktreeCleanupResult;
  };

  "orchestrator.listWorkers": { params: { parentSessionId: string }; result: Session[] };
  "orchestrator.spawnWorker": {
    params: {
      parentSessionId: string;
      role: string;
      task: string;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
    };
    result: Session;
  };
  "orchestrator.updateWorkerStatus": {
    params: { sessionId: string; status: WorkerStatus; summary?: string | null };
    result: Session;
  };
  "orchestrator.summarizeToParent": {
    params: { parentSessionId: string; workerSessionIds?: string[] };
    result: { summaryMarkdown: string; workerCount: number; block: TranscriptBlock };
  };

  "profile.list": { params: Record<string, never>; result: AuthProfile[] };
  "profile.getActive": { params: Record<string, never>; result: AuthProfile };
  "profile.create": {
    params: {
      name: string;
      authMethod: AuthMethod;
      vertexProject?: string | null;
      vertexLocation?: string | null;
      vertexCredentialsPath?: string | null;
    };
    result: AuthProfile;
  };
  "profile.update": {
    params: {
      id: string;
      name?: string;
      authMethod?: AuthMethod;
      vertexProject?: string | null;
      vertexLocation?: string | null;
      vertexCredentialsPath?: string | null;
    };
    result: AuthProfile;
  };
  "profile.activate": { params: { id: string }; result: AuthProfile };
  "profile.delete": { params: { id: string }; result: { ok: true } };

  "stats.tokenUsage": { params: { days?: number }; result: TokenUsageStats };

  "context.listCheckpoints": { params: { sessionId: string }; result: ContextCheckpoint[] };
  "context.createCheckpoint": {
    params: {
      sessionId: string;
      summary: string;
      compactedBlockCount: number;
      estimatedTokensBefore: number;
      estimatedTokensAfter: number;
    };
    result: ContextCheckpoint;
  };

  "session.branchAndTruncate": {
    params: {
      sessionId: string;
      fromBlockId?: string | null;
      fromTurnId?: string | null;
      branchTitle?: string | null;
    };
    result: { session: Session; branch: Session };
  };
  "session.importCreate": {
    params: {
      projectId: string | null;
      title: string;
      importSource: string;
      importExternalId: string;
      createdAt?: number | null;
      blocks: Array<{
        role: TranscriptRole;
        kind: TranscriptBlockKind;
        payload: Record<string, unknown>;
        createdAt?: number | null;
      }>;
    };
    result: { session: Session; skippedDuplicate: boolean };
  };

  "search.transcripts": {
    params: { query: string; projectId?: string | null; limit?: number };
    result: TranscriptSearchHit[];
  };

  "notification.list": {
    params: { unreadOnly?: boolean; limit?: number };
    result: AppNotification[];
  };
  "notification.create": {
    params: { kind: string; title: string; body: string; sessionId?: string | null };
    result: AppNotification;
  };
  "notification.markRead": { params: { id: string }; result: AppNotification };
  "notification.markAllRead": {
    params: Record<string, never>;
    result: { ok: true; updatedCount: number };
  };
  "notification.clear": {
    params: Record<string, never>;
    result: { ok: true; removedCount: number };
  };
}

export type HostRpcMethod = keyof HostRpcMethods;
