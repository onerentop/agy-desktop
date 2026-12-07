import { z } from "zod";
import type {
  AppNotification,
  AuditLogEntry,
  AuditSeverity,
  AuthMethod,
  AuthProfile,
  BackgroundTaskOutput,
  BackgroundTaskSummary,
  ComputerDisplayMetrics,
  ComputerRect,
  ComputerUiInvokeAction,
  ComputerUiNode,
  ComputerUiTreeSnapshot,
  ComputerUseCheckResult,
  ComputerUseGrant,
  ComputerUsePolicyState,
  ComputerWindowInfo,
  ContextCheckpoint,
  CustomMode,
  CustomSubagent,
  ExternalCliProcess,
  FileTreeNode,
  GitBranchCheckoutResult,
  GitBranchesResult,
  GitCommitDiffResult,
  GitCommitEntry,
  GitPushResult,
  IssueTrackerProvider,
  IssueTrigger,
  IssueTriggerRun,
  IssueTriggerRunStatus,
  McpScope,
  McpServer,
  McpTransport,
  ModeRun,
  PermissionDecision,
  PermissionDryRunInput,
  PermissionEvaluationResult,
  PermissionGrant,
  PermissionMode,
  PermissionRule,
  PermissionRuleUpsertInput,
  PlanApproval,
  PlanExecutionState,
  PluginReview,
  PluginState,
  Project,
  ProjectMemory,
  ProxyValidationResult,
  PtyCreateParams,
  PtyCreateResult,
  PtyReadResult,
  PtyResizeParams,
  PtyWriteParams,
  QuotaSummaryStats,
  RemoteHost,
  RemoteHostAuthKind,
  ReviewSnapshot,
  ScheduledRun,
  ScheduledRunStatus,
  ScheduledTask,
  ScheduleKind,
  Session,
  SessionArtifact,
  SessionIssueRef,
  SessionMode,
  SessionStrategy,
  SessionTodo,
  SkillState,
  SystemResourceSnapshot,
  TodoInput,
  TokenUsageStats,
  TranscriptBlock,
  TranscriptBlockKind,
  TranscriptRole,
  TranscriptSearchHit,
  Turn,
  TurnStatus,
  VaultEnvelope,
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
  "host.systemResources": {
    params: { warningFreePercent?: number; criticalFreePercent?: number };
    result: SystemResourceSnapshot;
  };
  "host.listExternalCliProcesses": {
    params: { excludePids?: number[] };
    result: ExternalCliProcess[];
  };
  "host.suspendProcessTree": {
    params: { pid: number };
    result: { ok: boolean; affectedPids: number[]; error?: string };
  };
  "host.resumeProcessTree": {
    params: { pid: number };
    result: { ok: boolean; affectedPids: number[]; error?: string };
  };
  "host.terminateExternalProcess": {
    params: { pid: number; expectedName: string };
    result: { ok: boolean; error?: string };
  };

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
      longTermMemoryEnabled?: boolean;
      longTermMemoryBankId?: string | null;
      shareBotMemory?: boolean;
    };
    result: Project;
  };
  "project.archive": { params: { id: string; archived: boolean }; result: Project };
  "project.addRoot": { params: { projectId: string; path: string }; result: Project };
  "project.removeRoot": { params: { projectId: string; rootId: string }; result: Project };
  "project.setPrimaryRoot": { params: { projectId: string; rootId: string }; result: Project };
  "project.delete": { params: { id: string }; result: { ok: true } };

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
      backendId?: string | null;
      botId?: string | null;
      participantBotIds?: string[];
      memoryPaused?: boolean;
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
      backendId?: string | null;
      pinned?: boolean;
      archived?: boolean;
      fastMode?: boolean;
      titleSource?: "auto" | "user";
      customModeId?: string | null;
      botId?: string | null;
      participantBotIds?: string[];
      memoryPaused?: boolean;
    };
    result: Session;
  };
  "session.delete": { params: { id: string }; result: { ok: true } };
  "session.fork": { params: { id: string; title?: string }; result: Session };
  "session.forkAtTurn": {
    params: {
      sessionId: string;
      turnId: string;
      title?: string;
      worktreePath?: string | null;
      worktreeBranch?: string | null;
      worktreeBaseBranch?: string | null;
    };
    result: Session;
  };
  "session.setIssueRef": {
    params: { id: string; issueRef: SessionIssueRef | null };
    result: Session;
  };

  "turn.start": { params: { sessionId: string; preTreeOid?: string | null }; result: Turn };
  "turn.startWithUserMessage": {
    params: {
      sessionId: string;
      preTreeOid?: string | null;
      payload: Record<string, unknown>;
    };
    result: { turn: Turn; block: TranscriptBlock };
  };
  "turn.finish": {
    params: {
      turnId: string;
      status: TurnStatus;
      postTreeOid?: string | null;
      inputTokens?: number;
      outputTokens?: number;
      thinkingTokens?: number;
      cachedReadTokens?: number;
      ttftMs?: number | null;
      activeDecodeMs?: number | null;
    };
    result: Turn;
  };
  "turn.list": { params: { sessionId: string }; result: Turn[] };

  "transcript.list": { params: { sessionId: string }; result: TranscriptBlock[] };
  "transcript.listPage": {
    params: { sessionId: string; limit?: number; beforeSeq?: number | null };
    result: {
      blocks: TranscriptBlock[];
      totalCount: number;
      hasMore: boolean;
      oldestSeq: number | null;
    };
  };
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
    result: PermissionEvaluationResult;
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
  "permission.listRules": {
    params: { projectId?: string | null };
    result: PermissionRule[];
  };
  "permission.upsertRule": {
    params: PermissionRuleUpsertInput;
    result: PermissionRule;
  };
  "permission.deleteRule": {
    params: { id: string };
    result: { ok: boolean };
  };
  "permission.toggleRule": {
    params: { id: string; enabled: boolean };
    result: PermissionRule;
  };
  "permission.dryRunRule": {
    params: PermissionDryRunInput;
    result: PermissionEvaluationResult;
  };

  "plan.createPending": {
    params: {
      sessionId: string;
      turnId: string;
      title: string;
      planMarkdown: string;
      kind?: string;
    };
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
  "plan.updateExecutionState": {
    params: {
      id: string;
      executionState: PlanExecutionState | null;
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
  "files.searchDirs": {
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
  "review.applyTreeSnapshotToDir": {
    params: { targetDir: string; treeOid: string };
    result: { ok: true };
  };
  "review.commit": {
    params: { projectPath: string; message: string; relPaths?: string[] };
    result: { ok: boolean; commitHash?: string; error?: string };
  };
  "review.listBranches": {
    params: { projectPath: string };
    result: GitBranchesResult;
  };
  "review.checkoutBranch": {
    params: { projectPath: string; branch: string; create?: boolean };
    result: GitBranchCheckoutResult;
  };
  "review.commitLog": {
    params: { projectPath: string; limit?: number };
    result: GitCommitEntry[];
  };
  "review.commitDiff": {
    params: { projectPath: string; hash: string };
    result: GitCommitDiffResult;
  };
  "review.pushBranch": {
    params: { projectPath: string; remote?: string | null; branch?: string | null };
    result: GitPushResult;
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
  "plugin.listReviews": { params: Record<string, never>; result: PluginReview[] };
  "plugin.upsertReview": {
    params: { pluginId: string; rating: number; notes: string };
    result: PluginReview;
  };

  "schedule.list": { params: Record<string, never>; result: ScheduledTask[] };
  "schedule.get": { params: { id: string }; result: ScheduledTask | null };
  "schedule.create": {
    params: {
      name: string;
      projectId?: string | null;
      botId?: string | null;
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
      botId?: string | null;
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
  "worktree.provisionDir": {
    params: {
      projectPath: string;
      baseBranch?: string | null;
      branchName?: string | null;
      cloneIgnoredDeps?: boolean;
    };
    result: {
      worktreePath: string;
      branch: string;
      baseBranch: string;
      isDirty: boolean;
    };
  };
  "worktree.create": {
    params: {
      projectId: string;
      projectPath: string;
      sessionTitle?: string;
      baseBranch?: string | null;
      branchName?: string | null;
      cloneIgnoredDeps?: boolean;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      backendId?: string | null;
      parentSessionId?: string | null;
      workerRole?: string | null;
      workerTask?: string | null;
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
      backendId?: string | null;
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

  "stats.tokenUsage": {
    params: { days?: number; tzOffsetMinutes?: number };
    result: TokenUsageStats;
  };
  "stats.quotaSummary": { params: { backendId?: string | null }; result: QuotaSummaryStats };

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

  "modes.list": { params: Record<string, never>; result: CustomMode[] };
  "modes.create": {
    params: {
      slug: string;
      name: string;
      description?: string;
      systemPrompt?: string;
      defaultMaxTurns?: number;
      defaultMaxTokens?: number;
      permissionMode?: PermissionMode | null;
    };
    result: CustomMode;
  };
  "modes.update": {
    params: {
      id: string;
      slug?: string;
      name?: string;
      description?: string;
      systemPrompt?: string;
      defaultMaxTurns?: number;
      defaultMaxTokens?: number;
      permissionMode?: PermissionMode | null;
    };
    result: CustomMode;
  };
  "modes.delete": { params: { id: string }; result: { ok: true } };

  "modeRun.get": { params: { sessionId: string }; result: ModeRun | null };
  "modeRun.start": {
    params: {
      sessionId: string;
      modeId: string;
      input?: string;
      maxTurns?: number | null;
      maxTokens?: number | null;
    };
    result: ModeRun;
  };
  "modeRun.pause": { params: { id: string; waitReason?: string | null }; result: ModeRun };
  "modeRun.resume": { params: { id: string }; result: ModeRun };
  "modeRun.stop": { params: { id: string }; result: ModeRun };
  "modeRun.updateBudget": {
    params: { id: string; maxTurns?: number | null; maxTokens?: number | null };
    result: ModeRun;
  };
  "modeRun.recordRound": {
    params: { id: string; deltaTokens?: number; stageId?: string | null };
    result: ModeRun;
  };
  "modeRun.finish": {
    params: { id: string; completionReport: Record<string, unknown> };
    result: ModeRun;
  };

  "todo.list": { params: { sessionId: string }; result: SessionTodo[] };
  "todo.replace": { params: { sessionId: string; todos: TodoInput[] }; result: SessionTodo[] };
  "todo.toggle": { params: { sessionId: string; todoId: string }; result: SessionTodo[] };
  "todo.clear": { params: { sessionId: string }; result: { ok: true } };

  "bg.start": {
    params: { sessionId: string; cwd: string; command: string };
    result: BackgroundTaskSummary;
  };
  "bg.list": { params: { sessionId?: string }; result: BackgroundTaskSummary[] };
  "bg.getOutput": { params: { id: string }; result: BackgroundTaskOutput };
  "bg.stop": { params: { id: string }; result: BackgroundTaskSummary };
  "bg.remove": { params: { id: string }; result: { ok: true } };

  "artifacts.list": {
    params: { sessionId?: string; limit?: number };
    result: SessionArtifact[];
  };
  "artifacts.upsert": {
    params: { sessionId: string; path: string; op?: string; turnId?: string | null };
    result: SessionArtifact;
  };

  // Batch 8: Network Proxy, Crypto Vault, Audit Log, WAL Checkpoint
  "network.validateProxy": {
    params: { mode: string; url?: string; bypass?: string };
    result: ProxyValidationResult;
  };
  "vault.encrypt": {
    params: { payload: Record<string, unknown>; passphrase: string; appVersion?: string };
    result: VaultEnvelope;
  };
  "vault.decrypt": {
    params: { envelope: VaultEnvelope; passphrase: string };
    result: { payload: Record<string, unknown> };
  };
  "audit.record": {
    params: {
      category: string;
      action: string;
      actor?: string;
      sessionId?: string | null;
      summary: string;
      detail?: Record<string, unknown>;
      severity?: AuditSeverity;
    };
    result: AuditLogEntry;
  };
  "audit.list": {
    params: { category?: string | null; query?: string | null; limit?: number };
    result: AuditLogEntry[];
  };
  "audit.clear": {
    params: Record<string, never>;
    result: { ok: true; removedCount: number };
  };
  "db.checkpoint": {
    params: Record<string, never>;
    result: { ok: true };
  };

  // Batch 9: Remote SSH Hosts & Computer Use Safety Engine
  "remoteHost.list": { params: Record<string, never>; result: RemoteHost[] };
  "remoteHost.get": { params: { id: string }; result: RemoteHost | null };
  "remoteHost.create": {
    params: {
      name: string;
      host: string;
      port?: number;
      username: string;
      authKind?: RemoteHostAuthKind;
      identityFile?: string | null;
    };
    result: RemoteHost;
  };
  "remoteHost.update": {
    params: {
      id: string;
      name?: string;
      host?: string;
      port?: number;
      username?: string;
      authKind?: RemoteHostAuthKind;
      identityFile?: string | null;
    };
    result: RemoteHost;
  };
  "remoteHost.updateProbe": {
    params: {
      id: string;
      ok: boolean;
      osInfo?: string | null;
      agyVersion?: string | null;
    };
    result: RemoteHost;
  };
  "remoteHost.delete": { params: { id: string }; result: { ok: true } };
  "project.bindRemote": {
    params: {
      id?: string;
      remoteHostId: string;
      remotePath: string;
      name?: string;
    };
    result: Project;
  };
  "computer.getPolicyState": {
    params: Record<string, never>;
    result: ComputerUsePolicyState;
  };
  "computer.updateSettings": {
    params: {
      enabled?: boolean;
      defaultMaxSteps?: number;
      defaultTtlSeconds?: number;
      customBlockedProcesses?: string[];
    };
    result: ComputerUsePolicyState;
  };
  "computer.requestGrant": {
    params: {
      sessionId?: string | null;
      maxSteps?: number;
      ttlSeconds?: number;
    };
    result: ComputerUseGrant;
  };
  "computer.checkAction": {
    params: {
      actionKind: string;
      sessionId?: string | null;
      targetProcess?: string;
      targetWindowTitle?: string;
      targetPid?: number | null;
      selfPid?: number | null;
    };
    result: ComputerUseCheckResult;
  };
  "computer.emergencyStop": {
    params: Record<string, never>;
    result: ComputerUsePolicyState;
  };
  "computer.nativeInfo": {
    params: Record<string, never>;
    result: ComputerDisplayMetrics;
  };
  "computer.nativeExecute": {
    params: {
      actionKind: string;
      sessionId?: string | null;
      selfPid?: number | null;
      x?: number;
      y?: number;
      fromX?: number;
      fromY?: number;
      toX?: number;
      toY?: number;
      button?: string;
      clicks?: number;
      modifiers?: string[];
      deltaX?: number;
      deltaY?: number;
      text?: string;
      submit?: boolean;
      key?: string;
      windowTitle?: string;
      targetProcess?: string;
      refId?: string;
      uiAction?: ComputerUiInvokeAction;
      maxDepth?: number;
      maxNodes?: number;
      query?: string;
      value?: string;
      srcRect?: ComputerRect;
      dstWidth?: number;
      dstHeight?: number;
      maxEdge?: number;
      annotate?: boolean;
      maxWaitMs?: number;
      settleMs?: number;
      minWaitMs?: number;
      pollIntervalMs?: number;
      expectTitleChange?: boolean;
    };
    result: {
      ok: boolean;
      check: ComputerUseCheckResult;
      message: string;
      displayMetrics?: ComputerDisplayMetrics;
      activeWindow?: ComputerWindowInfo | null;
      targetWindow?: ComputerWindowInfo | null;
      resolvedPoint?: { x: number; y: number };
      cornerAbortTriggered?: boolean;
      uiTree?: ComputerUiTreeSnapshot;
      uiNode?: ComputerUiNode;
      executedPattern?: string;
      blockedWindow?: string | null;
      somSkippedReason?: string | null;
      settle?: {
        settled: boolean;
        elapsedMs: number;
        samples: number;
        changed: boolean;
        titleChanged: boolean;
        finalTitle: string;
        lastDiffScore: number;
        backend: string;
      };
      nativeCapture?: {
        bgraPath: string;
        width: number;
        height: number;
        region: ComputerRect;
        elapsedMs: number;
        backend?: string;
        dirtyRects?: number;
        reusedCachedFrame?: boolean;
      };
    };
  };

  "issueTrigger.list": {
    params: { projectId?: string | null };
    result: IssueTrigger[];
  };
  "issueTrigger.get": {
    params: { id: string };
    result: IssueTrigger | null;
  };
  "issueTrigger.create": {
    params: {
      projectId: string;
      name: string;
      provider: IssueTrackerProvider;
      enabled?: boolean;
      labelFilter?: string[];
      assigneeFilter?: string | null;
      stateFilter?: "open" | "closed" | "all";
      pollIntervalSeconds?: number;
      maxConcurrentRuns?: number;
      backendId?: string | null;
      modelId?: string | null;
      autoRunChecks?: boolean;
      autoCreateDraftPr?: boolean;
      promptTemplate?: string | null;
    };
    result: IssueTrigger;
  };
  "issueTrigger.update": {
    params: {
      id: string;
      name?: string;
      enabled?: boolean;
      labelFilter?: string[];
      assigneeFilter?: string | null;
      stateFilter?: "open" | "closed" | "all";
      pollIntervalSeconds?: number;
      maxConcurrentRuns?: number;
      backendId?: string | null;
      modelId?: string | null;
      autoRunChecks?: boolean;
      autoCreateDraftPr?: boolean;
      promptTemplate?: string | null;
    };
    result: IssueTrigger | null;
  };
  "issueTrigger.delete": {
    params: { id: string };
    result: { ok: boolean };
  };
  "issueTrigger.markPolled": {
    params: { id: string; polledAt?: number };
    result: { ok: true };
  };
  "issueTrigger.listRuns": {
    params: { triggerId?: string | null; projectId?: string | null; limit?: number };
    result: IssueTriggerRun[];
  };
  "issueTrigger.getRun": {
    params: { id: string };
    result: IssueTriggerRun | null;
  };
  "issueTrigger.countRunning": {
    params: { triggerId: string };
    result: { count: number };
  };
  "issueTrigger.hasIssue": {
    params: { triggerId: string; provider: IssueTrackerProvider; issueKey: string };
    result: { exists: boolean; run: IssueTriggerRun | null };
  };
  "issueTrigger.interruptStaleRunning": {
    params: Record<string, never>;
    result: { interruptedCount: number };
  };
  "issueTrigger.retryRun": {
    params: { id: string };
    result: IssueTriggerRun | null;
  };
  "issueTrigger.findRunBySession": {
    params: { sessionId: string };
    result: IssueTriggerRun | null;
  };
  "issueTrigger.createRun": {
    params: {
      triggerId: string;
      projectId: string;
      provider: IssueTrackerProvider;
      issueKey: string;
      issueTitle: string;
      issueUrl: string;
      sessionId?: string | null;
      worktreePath?: string | null;
      branchName?: string | null;
      status: IssueTriggerRunStatus;
    };
    result: IssueTriggerRun;
  };
  "issueTrigger.updateRun": {
    params: {
      id: string;
      sessionId?: string | null;
      worktreePath?: string | null;
      branchName?: string | null;
      status?: IssueTriggerRunStatus;
      prUrl?: string | null;
      prNumber?: number | null;
      checksStatus?: "pending" | "running" | "passed" | "failed" | "skipped" | null;
      lastError?: string | null;
    };
    result: IssueTriggerRun | null;
  };
  "pty.create": { params: PtyCreateParams; result: PtyCreateResult };
  "pty.write": { params: PtyWriteParams; result: { ok: boolean } };
  "pty.resize": { params: PtyResizeParams; result: { ok: boolean } };
  "pty.read": { params: { id: string }; result: PtyReadResult };
  "pty.kill": { params: { id: string }; result: { ok: boolean } };
}

export type HostRpcMethod = keyof HostRpcMethods;
