import type {
  AcpNormalizedEvent,
  PendingAskRequest,
  PendingPermissionRequest,
  QueuedPromptItem,
} from "../acp-events.ts";
import type {
  AttachmentInput,
  BackgroundTaskOutput,
  BackgroundTaskSummary,
  ContextCheckpoint,
  CustomMode,
  FleetPolicyMode,
  FleetReusableWorkerInfo,
  FleetSnapshot,
  ImportSourceKind,
  ModeRun,
  PermissionMode,
  PlanApproval,
  ScannedExternalSession,
  Session,
  SessionArtifact,
  SessionImportSummary,
  SessionMode,
  SessionTodo,
  TodoInput,
  TranscriptBlock,
  TranscriptSearchHit,
  Turn,
  WorkerMetricsSummary,
} from "../domain.ts";
import type {
  IdleNotifyMode,
  IdleNotifySubscription,
  TeamBoardSnapshot,
  TeamFileClaim,
  TeamFileClaimConflict,
  TeamTaskItem,
  TeamTaskStatus,
} from "../teamBoard.ts";
import type { SendPromptInput } from "./channels.ts";

export interface AgyDesktopSessionApi {
  context: {
    listCheckpoints: (sessionId: string) => Promise<ContextCheckpoint[]>;
    compact: (
      sessionId: string,
      options?: { focus?: string },
    ) => Promise<{
      checkpoint: ContextCheckpoint;
      block: TranscriptBlock;
      strategy: "llm" | "fallback";
      modelId?: string | null;
      fallbackReason?: string | null;
    }>;
  };
  orchestrator: {
    listWorkers: (parentSessionId: string) => Promise<Session[]>;
    getWorkerMetrics: (parentSessionId: string) => Promise<WorkerMetricsSummary[]>;
    spawnWorkers: (input: {
      parentSessionId: string;
      workers: Array<{
        role: string;
        task: string;
        subagentId?: string | null;
        modelId?: string | null;
        permissionMode?: PermissionMode;
      }>;
    }) => Promise<Session[]>;
    stopWorker: (workerSessionId: string) => Promise<void>;
    rerunWorker: (workerSessionId: string) => Promise<void>;
    summarizeToParent: (input: {
      parentSessionId: string;
      workerSessionIds?: string[];
      sendPromptToParent?: boolean;
    }) => Promise<{ summaryMarkdown: string; workerCount: number; block: TranscriptBlock }>;
  };
  sessions: {
    list: (projectId?: string | null, includeArchived?: boolean) => Promise<Session[]>;
    create: (input: {
      projectId: string | null;
      title?: string;
      backendId?: string | null;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      botId?: string | null;
      participantBotIds?: string[];
      memoryPaused?: boolean;
    }) => Promise<Session>;
    update: (input: {
      id: string;
      title?: string;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      pinned?: boolean;
      archived?: boolean;
      fastMode?: boolean;
      titleSource?: "auto" | "user";
      customModeId?: string | null;
      botId?: string | null;
      participantBotIds?: string[];
      memoryPaused?: boolean;
    }) => Promise<Session>;
    switchBackend: (input: { sessionId: string; backendId: string }) => Promise<Session>;
    delete: (id: string) => Promise<void>;
    fork: (id: string, title?: string) => Promise<Session>;
    forkAtTurn: (input: {
      sessionId: string;
      turnId: string;
      title?: string;
      createWorktree?: boolean;
      snapshotTarget?: "pre_turn" | "post_turn";
    }) => Promise<{
      session: Session;
      worktreeApplied?: boolean;
      restoredTreeOid?: string | null;
      rewoundPrompt?: string | null;
      warning?: string;
    }>;
    branchAndTruncate: (input: {
      sessionId: string;
      fromBlockId?: string | null;
      fromTurnId?: string | null;
      branchTitle?: string | null;
    }) => Promise<{ session: Session; branch: Session }>;
    exportSession: (
      sessionId: string,
      format: "markdown" | "json" | "pdf" | "png",
    ) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean; error?: string }>;
    buildContextPayload: (input: {
      sessionId: string;
      blockId?: string | null;
      maxChars?: number;
    }) => Promise<{
      uri: string;
      title: string;
      messageCount: number;
      includedCount: number;
      omittedCount: number;
      clipboardMarkdown: string;
      previewText: string;
    }>;
    dispatchToSession: (input: {
      sourceSessionId?: string | null;
      targetSessionId: string;
      message: string;
      mode?: "auto" | "queue" | "steer";
      includeSourceContext?: boolean;
      notifyWhenIdle?: boolean;
    }) => Promise<{ ok: boolean; turnId?: string; queued?: boolean; error?: string }>;
    broadcastToSessions: (input: {
      sourceSessionId?: string | null;
      targetSessionIds: string[];
      message: string;
      mode?: "auto" | "queue" | "steer";
      includeSourceContext?: boolean;
      notifyWhenIdle?: boolean;
      notifyMode?: IdleNotifyMode;
    }) => Promise<{
      ok: boolean;
      succeeded: number;
      queued: number;
      failed: number;
      results: Array<{
        sessionId: string;
        title?: string;
        ok: boolean;
        turnId?: string;
        queued?: boolean;
        error?: string;
      }>;
    }>;
    collectRepliesSummary: (input: {
      targetSessionId?: string | null;
      sourceSessionIds: string[];
      turnIdBySession?: Record<string, string>;
      broadcastPrompt?: string | null;
      action: "preview" | "insert_record" | "synthesize_with_ai";
    }) => Promise<{
      ok: boolean;
      totalSessions: number;
      completedCount: number;
      runningCount: number;
      emptyCount: number;
      digestMarkdown: string;
      synthesisPrompt: string;
      turnId?: string;
      queued?: boolean;
      error?: string;
    }>;
    scanImportSources: () => Promise<ScannedExternalSession[]>;
    importSessions: (
      items: Array<{ source: ImportSourceKind; filePath: string; externalId?: string }>,
    ) => Promise<SessionImportSummary>;
    importFile: (source?: ImportSourceKind | "auto") => Promise<SessionImportSummary | null>;
    getTranscript: (
      sessionId: string,
      options?: { limit?: number; beforeSeq?: number | null },
    ) => Promise<{
      turns: Turn[];
      blocks: TranscriptBlock[];
      hasMoreBlocks?: boolean;
      totalBlockCount?: number;
      oldestBlockSeq?: number | null;
      planApprovals: PlanApproval[];
      pendingPermissions: PendingPermissionRequest[];
      pendingAsks: PendingAskRequest[];
      queuedPrompts: QueuedPromptItem[];
    }>;
    loadOlderBlocks: (
      sessionId: string,
      beforeSeq: number,
      limit?: number,
    ) => Promise<{
      blocks: TranscriptBlock[];
      totalCount: number;
      hasMore: boolean;
      oldestSeq: number | null;
    }>;
    askSideChat: (input: {
      sessionId: string;
      question: string;
      quote?: string | null;
      history?: Array<{ role: "user" | "assistant"; text: string }>;
      modelId?: string | null;
    }) => Promise<{ ok: boolean; answer: string; modelId: string | null; error?: string }>;
  };
  search: {
    transcripts: (
      query: string,
      projectId?: string | null,
      limit?: number,
    ) => Promise<TranscriptSearchHit[]>;
  };
  agent: {
    sendPrompt: (input: SendPromptInput) => Promise<{ turnId: string; queued?: boolean }>;
    preattachSession: (sessionId: string) => Promise<void>;
    removeQueuedPrompt: (sessionId: string, queueItemId: string) => Promise<void>;
    steerQueuedPrompt: (
      sessionId: string,
      queueItemId: string,
    ) => Promise<{ ok: boolean; turnId?: string; queued?: boolean; reason?: string }>;
    cancelTurn: (sessionId: string) => Promise<void>;
    respondPermission: (input: {
      requestId: string;
      decision: "allow_once" | "allow_session" | "deny";
      optionId?: string;
    }) => Promise<void>;
    respondAsk: (input: {
      requestId: string;
      optionIds: string[];
      customAnswer?: string;
    }) => Promise<void>;
    resolvePlan: (input: {
      approvalId: string;
      decision: "approved" | "rejected";
      permissionMode?: PermissionMode;
    }) => Promise<PlanApproval>;
    pickAttachments: () => Promise<AttachmentInput[]>;
    savePastedImage: (input: {
      dataBase64: string;
      mimeType: string;
      name?: string;
    }) => Promise<AttachmentInput>;
    inspectDroppedFiles: (filePaths: string[]) => Promise<AttachmentInput[]>;
    onEvent: (listener: (event: AcpNormalizedEvent) => void) => () => void;
  };
  modes: {
    list: () => Promise<CustomMode[]>;
    create: (input: {
      slug: string;
      name: string;
      description?: string;
      systemPrompt?: string;
      defaultMaxTurns?: number;
      defaultMaxTokens?: number;
      permissionMode?: PermissionMode | null;
    }) => Promise<CustomMode>;
    update: (input: {
      id: string;
      slug?: string;
      name?: string;
      description?: string;
      systemPrompt?: string;
      defaultMaxTurns?: number;
      defaultMaxTokens?: number;
      permissionMode?: PermissionMode | null;
    }) => Promise<CustomMode>;
    delete: (id: string) => Promise<void>;
  };
  modeRun: {
    get: (sessionId: string) => Promise<ModeRun | null>;
    start: (input: {
      sessionId: string;
      modeId: string;
      input?: string;
      maxTurns?: number | null;
      maxTokens?: number | null;
    }) => Promise<ModeRun>;
    pause: (id: string, waitReason?: string | null) => Promise<ModeRun>;
    resume: (id: string) => Promise<ModeRun>;
    stop: (id: string) => Promise<ModeRun>;
    updateBudget: (input: {
      id: string;
      maxTurns?: number | null;
      maxTokens?: number | null;
    }) => Promise<ModeRun>;
    finish: (id: string, completionReport: Record<string, unknown>) => Promise<ModeRun>;
  };
  todos: {
    list: (sessionId: string) => Promise<SessionTodo[]>;
    replace: (sessionId: string, todos: TodoInput[]) => Promise<SessionTodo[]>;
    toggle: (sessionId: string, todoId: string) => Promise<SessionTodo[]>;
    clear: (sessionId: string) => Promise<void>;
  };
  bg: {
    start: (input: {
      sessionId: string;
      cwd: string;
      command: string;
    }) => Promise<BackgroundTaskSummary>;
    list: (sessionId?: string) => Promise<BackgroundTaskSummary[]>;
    getOutput: (id: string) => Promise<BackgroundTaskOutput>;
    stop: (id: string) => Promise<BackgroundTaskSummary>;
    remove: (id: string) => Promise<void>;
  };
  artifacts: {
    list: (sessionId?: string, limit?: number) => Promise<SessionArtifact[]>;
    upsert: (input: {
      sessionId: string;
      path: string;
      op?: string;
      turnId?: string | null;
    }) => Promise<SessionArtifact>;
  };
  translate: {
    thought: (text: string, targetLang?: string) => Promise<{ text: string; translated: boolean }>;
  };
  team: {
    getSnapshot: (projectId?: string | null) => Promise<TeamBoardSnapshot>;
    createTask: (input: {
      projectId?: string | null;
      title: string;
      description?: string;
      files?: string[];
      blockedBy?: string[];
      ownerSessionId?: string | null;
      goalSummary?: string;
      parentGoalId?: string | null;
      assigneeBotId?: string | null;
      autoWakeOnAssign?: boolean;
      verificationCommand?: string;
    }) => Promise<TeamTaskItem>;
    claimTask: (input: {
      taskId: string;
      sessionId: string;
      force?: boolean;
      claimFiles?: boolean;
    }) => Promise<{
      ok: boolean;
      task?: TeamTaskItem;
      conflicts?: TeamFileClaimConflict[];
      error?: string;
    }>;
    updateTask: (input: {
      taskId: string;
      status?: TeamTaskStatus;
      notes?: string;
      title?: string;
      description?: string;
      files?: string[];
      blockedBy?: string[];
      ownerSessionId?: string | null;
      goalSummary?: string;
      parentGoalId?: string | null;
      assigneeBotId?: string | null;
      autoWakeOnAssign?: boolean;
      verificationCommand?: string;
    }) => Promise<TeamTaskItem>;
    deleteTask: (taskId: string) => Promise<{ ok: boolean }>;
    claimFiles: (input: {
      projectId?: string | null;
      sessionId: string;
      files: string[];
      reason?: string;
      force?: boolean;
    }) => Promise<{
      ok: boolean;
      claimed: TeamFileClaim[];
      conflicts: TeamFileClaimConflict[];
    }>;
    releaseFiles: (input: {
      projectId?: string | null;
      sessionId?: string | null;
      claimId?: string | null;
      files?: string[];
    }) => Promise<{ releasedCount: number }>;
    subscribeIdle: (input: {
      subscriberSessionId: string;
      targetSessionId: string;
      note?: string;
    }) => Promise<IdleNotifySubscription>;
    unsubscribeIdle: (subscriptionId: string) => Promise<{ ok: boolean }>;
  };
  fleet: {
    getSnapshot: (options?: { includeExternalProcesses?: boolean }) => Promise<FleetSnapshot>;
    setPolicy: (policyMode: FleetPolicyMode) => Promise<FleetSnapshot>;
    pauseAgent: (sessionId: string) => Promise<{ ok: boolean; frozen?: boolean; error?: string }>;
    resumeAgent: (sessionId: string) => Promise<{ ok: boolean; error?: string }>;
    listReusableWorkers: () => Promise<FleetReusableWorkerInfo[]>;
    clearReusableWorkers: () => Promise<{ cleared: number }>;
    cleanupExternalProcesses: (targets: Array<{ pid: number; expectedName: string }>) => Promise<{
      terminated: number[];
      failed: Array<{ pid: number; error: string }>;
    }>;
  };
}
