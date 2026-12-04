import type {
  AcpNormalizedEvent,
  PendingAskRequest,
  PendingPermissionRequest,
  QueuedPromptItem,
} from "./acp-events.ts";
import type {
  AcpDistributionPreference,
  AcpRegistryAgentSummary,
  AgentBackendConfig,
  AgentBackendStatus,
  AppConfig,
  AppNotification,
  AttachmentInput,
  AuditLogEntry,
  AuthMethod,
  AuthProfile,
  BackendAuthFlowState,
  BackgroundTaskOutput,
  BackgroundTaskSummary,
  BotChannelKind,
  BotGatewayConfig,
  BotGatewayStatus,
  BotTestResult,
  CloseBehavior,
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerCdpLaunchResult,
  ComputerCdpStatus,
  ComputerDisplayMetrics,
  ComputerGrantNeededEvent,
  ComputerPolicyChangedEvent,
  ComputerUseGrant,
  ComputerUsePolicyState,
  ContextCheckpoint,
  CustomMode,
  CustomSubagent,
  DiagnosticsSnapshot,
  ExternalAcpSessionEntry,
  FileTreeNode,
  GitBranchCheckoutResult,
  GitBranchesResult,
  GitCommitDiffResult,
  GitCommitEntry,
  GitCreatePrInput,
  GitCreatePrResult,
  GitPrStatusResult,
  GitPushResult,
  HooksConfigSnapshot,
  ImportSourceKind,
  InstalledPlugin,
  InstructionsSnapshot,
  IssueTrackerProvider,
  IssueTrigger,
  IssueTriggerRun,
  LanWebUiStatus,
  LauncherAction,
  LauncherStatus,
  LifecycleHookConfigFile,
  LocalAppInfo,
  LogChannel,
  ManagedTerminalSummary,
  McpScope,
  McpServer,
  McpServerSecurityStatus,
  McpTestResult,
  McpTransport,
  ModelOption,
  ModeRun,
  NetworkProxyConfig,
  OfficialQuotaSnapshot,
  PermissionDryRunInput,
  PermissionEvaluationResult,
  PermissionMode,
  PermissionRule,
  PermissionRuleUpsertInput,
  PlanApproval,
  PluginCatalogEntry,
  PluginReview,
  PrAutoFixState,
  PrAutoFixWatch,
  Project,
  ProjectMemory,
  ProxyTestResult,
  ProxyValidationResult,
  QuotaStatus,
  RelayClientState,
  RelayLoginInput,
  RemoteDirEntry,
  RemoteHost,
  RemoteHostAuthKind,
  RemoteProbeResult,
  ReviewQueueItem,
  ReviewSnapshot,
  S3SyncConfig,
  ScannedExternalSession,
  ScheduledRun,
  ScheduledTask,
  ScheduledTriggerResult,
  ScheduleKind,
  Session,
  SessionArtifact,
  SessionImportSummary,
  SessionMode,
  SessionStrategy,
  SessionTodo,
  SkillEntry,
  SlashCommand,
  StorageCleanupResult,
  StorageInfo,
  StorageRelocateResult,
  ThemeMode,
  TodoInput,
  TokenUsageStats,
  TranscriptBlock,
  TranscriptSearchHit,
  Turn,
  UnifiedUsageReport,
  VaultPreviewSummary,
  VoiceLocalModelState,
  VoiceModelProgressEvent,
  WorkerMetricsSummary,
  WorkspaceCheckDescriptor,
  WorkspaceChecksRunResult,
  WorktreeCleanupResult,
  WorktreeInfo,
  WorktreeMergeResult,
  WorktreeProbeResult,
  WorktreeStatus,
  WorktreeSyncResult,
} from "./domain.ts";
import type {
  HostPingResult,
  ReviewStatusResult,
  RollbackResult,
  WorkingTreeDiffEntry,
} from "./rpc.ts";
import type {
  IdleNotifyMode,
  IdleNotifySubscription,
  TeamBoardSnapshot,
  TeamFileClaim,
  TeamFileClaimConflict,
  TeamTaskItem,
  TeamTaskStatus,
} from "./teamBoard.ts";

export interface AgyBinaryStatus {
  found: boolean;
  path: string | null;
  source: "override" | "path" | "default" | null;
  version: string | null;
  compatible: boolean;
  minSupportedVersion: string;
  recommendedVersion: string;
  versionStatus: "missing" | "outdated" | "compatible" | "recommended";
  warning?: string;
}

export interface AuthStatus {
  method: AuthMethod;
  authenticated: boolean;
  hasApiKey: boolean;
  hasOAuthToken: boolean;
  activeProfileId: string;
  activeProfileName: string;
  activeProfileSlug: string;
  vertexProject: string | null;
  vertexLocation: string | null;
  vertexCredentialsPath: string | null;
  profileDir: string;
  pendingAuthUrl: string | null;
  loginInProgress: boolean;
}

export interface PreviewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreviewConsoleEntry {
  id: string;
  level: "error" | "warn" | "info";
  message: string;
  sourceId?: string;
  line?: number;
  timestamp: number;
}

export interface PreviewPickedElement {
  tabId: string;
  url: string;
  title: string;
  selector: string;
  tag: string;
  id?: string;
  classes: string[];
  text: string;
  rect: { x: number; y: number; width: number; height: number };
  styles: Record<string, string>;
  outerHtmlSnippet: string;
}

export interface PreviewChoiceSelection {
  tabId: string;
  url: string;
  title: string;
  choiceId: string;
  label: string;
  prompt?: string;
  autoSend?: boolean;
}

export interface OpenPreviewHtmlInput {
  html?: string;
  filePath?: string;
  title?: string;
  newTab?: boolean;
  tabId?: string;
  workspacePath?: string | null;
}

export type PreviewViewportPreset =
  | "desktop"
  | "mobile"
  | "mobile-landscape"
  | "tablet"
  | "tablet-landscape";

export interface DetectedTerminalPort {
  terminalId: string;
  port: number;
  url: string;
  cwd: string;
  detectedAt: number;
}

export interface PreviewTabState {
  tabId: string;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  isLocalHtml: boolean;
  localFilePath: string | null;
  consoleErrorCount?: number;
  pickerActive?: boolean;
  viewportPreset?: PreviewViewportPreset;
}

export interface PreviewTabsState {
  activeTabId: string | null;
  tabs: PreviewTabState[];
}

export type PreviewState = PreviewTabsState;

export interface SendPromptInput {
  sessionId: string;
  text: string;
  attachments?: AttachmentInput[];
  steer?: boolean;
}

export interface AgyDesktopApi {
  platform: string;
  host: {
    ping: () => Promise<HostPingResult>;
  };
  config: {
    get: () => Promise<AppConfig>;
    update: (patch: Partial<AppConfig>) => Promise<AppConfig>;
    setTheme: (theme: ThemeMode) => Promise<void>;
  };
  auth: {
    getBinaryStatus: () => Promise<AgyBinaryStatus>;
    getStatus: () => Promise<AuthStatus>;
    getQuotaStatus: (options?: { backendId?: string }) => Promise<QuotaStatus>;
    fetchOfficialQuota: (options?: { force?: boolean; backendId?: string }) => Promise<{
      ok: boolean;
      snapshot: OfficialQuotaSnapshot | null;
      cached?: boolean;
      cooldownUntil?: number | null;
      error?: string;
    }>;
    openCliUsage: () => Promise<{ ok: boolean; command: string; error?: string }>;
    startOAuthLogin: (mode?: "oauth-personal" | "oauth-business") => Promise<{ authUrl: string }>;
    submitOAuthCode: (codeOrUrl: string) => Promise<{ ok: boolean; error?: string }>;
    cancelOAuthLogin: () => Promise<void>;
    saveApiKey: (apiKey: string) => Promise<{ ok: true }>;
    saveVertexConfig: (input: {
      vertexProject: string;
      vertexLocation: string;
      vertexCredentialsPath?: string | null;
    }) => Promise<AuthProfile>;
    pickCredentialsFile: () => Promise<string | null>;
    logout: () => Promise<{ ok: true }>;
    refreshModels: () => Promise<{ models: ModelOption[]; commands: SlashCommand[] }>;
    probeSystemKeychain: () => Promise<{
      available: boolean;
      email: string | null;
      expired: boolean;
    }>;
    importSystemKeychain: (options?: {
      createProfileName?: string | null;
    }) => Promise<{ ok: boolean; email: string | null; profileId?: string; error?: string }>;
  };
  profiles: {
    list: () => Promise<AuthProfile[]>;
    create: (input: {
      name: string;
      authMethod: AuthMethod;
      vertexProject?: string | null;
      vertexLocation?: string | null;
      vertexCredentialsPath?: string | null;
    }) => Promise<AuthProfile>;
    update: (input: {
      id: string;
      name?: string;
      authMethod?: AuthMethod;
      vertexProject?: string | null;
      vertexLocation?: string | null;
      vertexCredentialsPath?: string | null;
    }) => Promise<AuthProfile>;
    activate: (id: string) => Promise<AuthProfile>;
    delete: (id: string) => Promise<void>;
  };
  stats: {
    tokenUsage: (days?: number) => Promise<TokenUsageStats>;
    unifiedUsage: (days?: number) => Promise<UnifiedUsageReport>;
  };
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
  projects: {
    list: (includeArchived?: boolean) => Promise<Project[]>;
    pickAndOpen: () => Promise<Project | null>;
    pickDirectory: () => Promise<string | null>;
    openPath: (rootPath: string, name?: string) => Promise<Project>;
    revealInFolder: (rootPath: string) => Promise<void>;
    update: (input: {
      id: string;
      name?: string;
      pinned?: boolean;
      archived?: boolean;
      instructionsEnabled?: boolean;
    }) => Promise<Project>;
    addRoot: (projectId: string, rootPath: string) => Promise<Project>;
    removeRoot: (projectId: string, rootId: string) => Promise<Project>;
    setPrimaryRoot: (projectId: string, rootId: string) => Promise<Project>;
    delete: (id: string) => Promise<void>;
    pickCloneParentDir: () => Promise<string | null>;
    cloneFromUrl: (input: {
      url: string;
      parentDir: string;
      folderName?: string;
    }) => Promise<Project>;
    getInstructions: (
      projectId: string | null,
      preferredFile?: "AGENTS.md" | ".agy/instructions.md",
    ) => Promise<InstructionsSnapshot>;
    saveInstructions: (input: {
      scope: "global" | "project";
      projectId?: string | null;
      projectFile?: "AGENTS.md" | ".agy/instructions.md";
      content: string;
    }) => Promise<InstructionsSnapshot>;
  };
  memories: {
    list: (projectId: string) => Promise<ProjectMemory[]>;
    create: (input: {
      projectId: string;
      title: string;
      content: string;
      enabled?: boolean;
    }) => Promise<ProjectMemory>;
    update: (input: {
      id: string;
      title?: string;
      content?: string;
      enabled?: boolean;
    }) => Promise<ProjectMemory>;
    delete: (id: string) => Promise<void>;
  };
  mcp: {
    list: (projectId?: string) => Promise<McpServer[]>;
    create: (input: {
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
    }) => Promise<McpServer>;
    update: (input: {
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
    }) => Promise<McpServer>;
    toggle: (id: string, enabled: boolean) => Promise<McpServer>;
    delete: (id: string) => Promise<void>;
    test: (id: string) => Promise<McpTestResult>;
    getSecurityStatus: () => Promise<Record<string, McpServerSecurityStatus>>;
    trustBaseline: (serverId: string) => Promise<McpServerSecurityStatus | null>;
  };
  skills: {
    list: (projectPath?: string | null) => Promise<SkillEntry[]>;
    toggle: (skillKey: string, enabled: boolean) => Promise<void>;
    save: (input: {
      scope: "global" | "project";
      projectPath?: string | null;
      filePath: string;
      relPath?: string | null;
      content: string;
    }) => Promise<void>;
    create: (input: {
      scope: "global" | "project";
      projectPath?: string | null;
      name: string;
      description: string;
      body: string;
    }) => Promise<SkillEntry>;
    importFolder: (
      scope: "global" | "project",
      projectPath?: string | null,
    ) => Promise<SkillEntry | null>;
  };
  subagents: {
    list: (projectPath?: string | null) => Promise<CustomSubagent[]>;
    create: (input: {
      slug: string;
      name: string;
      description?: string;
      systemPrompt?: string;
      model?: string | null;
      permissionMode?: PermissionMode | null;
      tools?: string[];
      enabled?: boolean;
    }) => Promise<CustomSubagent>;
    update: (input: {
      id: string;
      slug?: string;
      name?: string;
      description?: string;
      systemPrompt?: string;
      model?: string | null;
      permissionMode?: PermissionMode | null;
      tools?: string[];
      enabled?: boolean;
    }) => Promise<CustomSubagent>;
    toggle: (id: string, enabled: boolean, projectPath?: string | null) => Promise<CustomSubagent>;
    setModel: (
      id: string,
      model: string | null,
      projectPath?: string | null,
    ) => Promise<CustomSubagent>;
    setThoughtLevel: (
      id: string,
      thoughtLevel: string | null,
      projectPath?: string | null,
    ) => Promise<CustomSubagent>;
    delete: (id: string) => Promise<void>;
  };
  plugins: {
    list: () => Promise<InstalledPlugin[]>;
    toggle: (pluginId: string, enabled: boolean) => Promise<InstalledPlugin[]>;
    importFolder: () => Promise<InstalledPlugin | null>;
    importArchive: () => Promise<InstalledPlugin | null>;
    createSample: () => Promise<InstalledPlugin>;
    listCatalog: () => Promise<PluginCatalogEntry[]>;
    installCatalog: (templateId: string) => Promise<InstalledPlugin>;
    listReviews: () => Promise<PluginReview[]>;
    upsertReview: (input: {
      pluginId: string;
      rating: number;
      notes: string;
    }) => Promise<PluginReview>;
    uninstall: (pluginId: string) => Promise<InstalledPlugin[]>;
  };
  localApps: {
    list: (forceRefresh?: boolean) => Promise<LocalAppInfo[]>;
    openWorkspace: (appId: string, workspacePath: string) => Promise<void>;
    launch: (appId: string) => Promise<void>;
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
    }) => Promise<Session>;
    switchBackend: (input: { sessionId: string; backendId: string }) => Promise<Session>;
    delete: (id: string) => Promise<void>;
    fork: (id: string, title?: string) => Promise<Session>;
    forkAtTurn: (input: {
      sessionId: string;
      turnId: string;
      title?: string;
      createWorktree?: boolean;
    }) => Promise<{ session: Session; worktreeApplied?: boolean; warning?: string }>;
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
  notifications: {
    list: (unreadOnly?: boolean, limit?: number) => Promise<AppNotification[]>;
    markRead: (id: string) => Promise<AppNotification>;
    markAllRead: () => Promise<{ ok: true; updatedCount: number }>;
    clear: () => Promise<{ ok: true; removedCount: number }>;
  };
  native: {
    respondCloseRequest: (input: {
      action: "tray" | "daemon" | "quit" | "cancel";
      remember?: boolean;
      behavior?: CloseBehavior;
    }) => Promise<void>;
    getLauncherStatus: () => Promise<LauncherStatus>;
    launcherExecute: (action: LauncherAction) => Promise<void>;
    launcherHide: () => Promise<void>;
    refreshTray: () => Promise<void>;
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
  files: {
    listTree: (projectPath: string, relDir?: string, maxDepth?: number) => Promise<FileTreeNode[]>;
    readText: (
      projectPath: string,
      relPath: string,
    ) => Promise<{ content: string; truncated: boolean; byteLength: number }>;
    writeText: (
      projectPath: string,
      relPath: string,
      content: string,
    ) => Promise<{ ok: boolean; byteLength?: number; error?: string }>;
    searchContent: (input: {
      projectPath: string;
      query: string;
      isRegex?: boolean;
      caseSensitive?: boolean;
      maxMatches?: number;
    }) => Promise<{
      matches: Array<{
        relPath: string;
        lineNo: number;
        lineText: string;
        matchStart: number;
        matchEnd: number;
      }>;
      truncated: boolean;
      scannedFiles: number;
      error?: string;
    }>;
    readImageDataUrl: (
      src: string,
      workspacePath?: string | null,
    ) => Promise<{ ok: boolean; dataUrl?: string; resolvedPath?: string; error?: string }>;
    copyRichMessage: (input: {
      text: string;
      imagePaths?: string[];
      workspacePath?: string | null;
    }) => Promise<{ ok: boolean; copiedImages: number }>;
    copyImageDataUrl: (dataUrl: string) => Promise<{ ok: boolean; error?: string }>;
    saveImageAs: (input: {
      dataUrl: string;
      defaultName?: string;
    }) => Promise<{ ok: boolean; savedPath?: string; canceled?: boolean; error?: string }>;
    previewDocument: (input: {
      filePath: string;
      workspacePath?: string | null;
      title?: string;
      isDark?: boolean;
    }) => Promise<{ ok: boolean; url?: string; title?: string; kind?: string; error?: string }>;
    openWithSystemApp: (
      filePath: string,
      workspacePath?: string | null,
    ) => Promise<{ ok: boolean; error?: string }>;
    saveDocumentAs: (input: {
      filePath: string;
      workspacePath?: string | null;
      defaultName?: string;
    }) => Promise<{ ok: boolean; savedPath?: string; canceled?: boolean; error?: string }>;
    searchNames: (projectPath: string, query: string, limit?: number) => Promise<string[]>;
    searchDirs: (projectPath: string, query: string, limit?: number) => Promise<string[]>;
    getPathForFile: (file: File) => string;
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
  genUi: {
    openExternal: (html: string, title?: string) => Promise<void>;
  };
  review: {
    status: (projectPath: string) => Promise<ReviewStatusResult>;
    listTurnSnapshots: (sessionId: string) => Promise<ReviewSnapshot[]>;
    workingTreeDiff: (projectPath: string) => Promise<WorkingTreeDiffEntry[]>;
    rollbackSnapshot: (projectPath: string, snapshotId: string) => Promise<RollbackResult>;
    rollbackTurn: (projectPath: string, turnId: string) => Promise<RollbackResult>;
    revertHunk: (input: {
      projectPath: string;
      relPath: string;
      patch: string;
    }) => Promise<{ ok: boolean; error?: string }>;
    commit: (
      projectPath: string,
      message: string,
      relPaths?: string[],
    ) => Promise<{ ok: boolean; commitHash?: string; error?: string }>;
  };
  preview: {
    getState: () => Promise<PreviewTabsState>;
    mount: (bounds: PreviewBounds, initialUrl?: string) => Promise<PreviewTabsState>;
    unmount: () => Promise<void>;
    setBounds: (bounds: PreviewBounds) => Promise<void>;
    createTab: (initialUrl?: string) => Promise<PreviewTabsState>;
    activateTab: (tabId: string) => Promise<PreviewTabsState>;
    closeTab: (tabId: string) => Promise<PreviewTabsState>;
    navigate: (url: string, tabId?: string) => Promise<PreviewTabsState>;
    openLocalHtml: (
      workspacePath: string,
      relPath: string,
      tabId?: string,
    ) => Promise<PreviewTabsState>;
    openPreviewHtml: (input: OpenPreviewHtmlInput) => Promise<PreviewTabsState>;
    goBack: (tabId?: string) => Promise<void>;
    goForward: (tabId?: string) => Promise<void>;
    reload: (tabId?: string) => Promise<void>;
    openExternal: (url: string) => Promise<void>;
    setElementPicker: (enabled: boolean, tabId?: string) => Promise<{ active: boolean }>;
    setViewportPreset: (preset: PreviewViewportPreset, tabId?: string) => Promise<PreviewTabsState>;
    getConsoleEntries: (tabId?: string) => Promise<PreviewConsoleEntry[]>;
    clearConsoleEntries: (tabId?: string) => Promise<void>;
    onStateChange: (listener: (state: PreviewTabsState) => void) => () => void;
    onElementPicked: (listener: (element: PreviewPickedElement) => void) => () => void;
    onChoiceSelected: (listener: (choice: PreviewChoiceSelection) => void) => () => void;
    onConsoleEntry: (listener: (tabId: string, entry: PreviewConsoleEntry) => void) => () => void;
  };
  scheduled: {
    list: () => Promise<ScheduledTask[]>;
    create: (input: {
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
    }) => Promise<ScheduledTask>;
    update: (input: {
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
      enabled?: boolean;
    }) => Promise<ScheduledTask>;
    delete: (id: string) => Promise<void>;
    listRuns: (taskId: string, limit?: number) => Promise<ScheduledRun[]>;
    runNow: (taskId: string) => Promise<ScheduledTriggerResult>;
    previewNextRun: (input: {
      scheduleKind: ScheduleKind;
      intervalMinutes?: number | null;
      timeOfDay?: string | null;
      weekdays?: number[];
      cronExpr?: string | null;
      enabled?: boolean;
    }) => Promise<{ ok: boolean; nextRunAt: number | null; error?: string }>;
  };
  worktree: {
    probe: (projectPath: string) => Promise<WorktreeProbeResult>;
    create: (input: {
      projectId: string;
      projectPath: string;
      sessionTitle?: string;
      baseBranch?: string | null;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
    }) => Promise<{ session: Session; isDirty: boolean }>;
    list: (projectPath: string) => Promise<WorktreeInfo[]>;
    status: (
      projectPath: string,
      worktreePath: string,
      baseBranch: string,
    ) => Promise<WorktreeStatus>;
    sync: (
      projectPath: string,
      worktreePath: string,
      baseBranch: string,
    ) => Promise<WorktreeSyncResult>;
    merge: (input: {
      projectPath: string;
      worktreePath: string;
      branch: string;
      baseBranch: string;
      previewOnly?: boolean;
      sessionId?: string | null;
    }) => Promise<WorktreeMergeResult>;
    cleanup: (input: {
      projectPath: string;
      worktreePath: string;
      branch: string;
      sessionId?: string | null;
      force?: boolean;
    }) => Promise<WorktreeCleanupResult>;
    openFolder: (worktreePath: string) => Promise<void>;
  };
  network: {
    validateProxy: (proxy: NetworkProxyConfig) => Promise<ProxyValidationResult>;
    testProxy: (proxy: NetworkProxyConfig) => Promise<ProxyTestResult>;
    applyProxy: (proxy: NetworkProxyConfig, allowInsecureEndpoints?: boolean) => Promise<AppConfig>;
  };
  vaultSync: {
    exportLocal: (
      passphrase: string,
    ) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
    inspectLocal: (passphrase: string) => Promise<{
      ok: boolean;
      canceled?: boolean;
      filePath?: string;
      preview?: VaultPreviewSummary;
    }>;
    restoreLocal: (
      filePath: string,
      passphrase: string,
    ) => Promise<{
      ok: boolean;
      preview: VaultPreviewSummary;
    }>;
    getS3State: () => Promise<{ config: S3SyncConfig; hasSecretAccessKey: boolean }>;
    saveS3Config: (input: {
      config: S3SyncConfig;
      secretAccessKey?: string;
      clearSecret?: boolean;
    }) => Promise<{ config: S3SyncConfig; hasSecretAccessKey: boolean }>;
    testS3: () => Promise<{ ok: boolean; latencyMs: number; message: string }>;
    pushS3: (passphrase: string) => Promise<{ ok: boolean; objectKey: string; message: string }>;
    pullS3: (passphrase: string) => Promise<{ ok: boolean; preview: VaultPreviewSummary }>;
  };
  storage: {
    getInfo: (options?: { force?: boolean }) => Promise<StorageInfo>;
    pickTargetDir: () => Promise<string | null>;
    relocate: (targetDir: string) => Promise<StorageRelocateResult>;
    resetToDefault: () => Promise<StorageRelocateResult>;
    cleanupFragments: () => Promise<StorageCleanupResult>;
    openDataDir: () => Promise<void>;
    relaunch: () => Promise<void>;
  };
  audit: {
    list: (input?: {
      category?: string;
      query?: string;
      limit?: number;
    }) => Promise<AuditLogEntry[]>;
    clear: () => Promise<{ ok: true; removedCount: number }>;
    exportJson: () => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
  };
  diagnostics: {
    getSnapshot: () => Promise<DiagnosticsSnapshot>;
    readLogChannel: (channel: LogChannel, maxLines?: number) => Promise<string>;
    exportBundle: () => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
    openLogsDir: () => Promise<void>;
  };
  lanWebUi: {
    getStatus: () => Promise<LanWebUiStatus>;
    start: (port?: number) => Promise<LanWebUiStatus>;
    stop: () => Promise<LanWebUiStatus>;
    refreshPairingCode: () => Promise<LanWebUiStatus>;
    revokeDevice: (deviceId: string) => Promise<LanWebUiStatus>;
    revokeAll: () => Promise<LanWebUiStatus>;
    setQrTarget: (url: string | null) => Promise<LanWebUiStatus>;
    startTunnel: () => Promise<LanWebUiStatus>;
    stopTunnel: () => Promise<LanWebUiStatus>;
    updateSettings: (patch: {
      allowRemoteFullAccess?: boolean;
      push?: Partial<import("./domain.ts").RemotePushConfig>;
    }) => Promise<LanWebUiStatus>;
    testPush: (override?: {
      barkUrl?: string;
      webhookUrl?: string;
      webhookType?: "generic" | "dingtalk" | "wecom";
      webhookSecret?: string;
    }) => Promise<{ ok: boolean; error?: string }>;
  };
  relay: {
    getStatus: () => Promise<RelayClientState>;
    loginAndConnect: (input: RelayLoginInput) => Promise<RelayClientState>;
    connect: () => Promise<RelayClientState>;
    disconnect: () => Promise<RelayClientState>;
    logout: () => Promise<RelayClientState>;
    rotateE2eeKey: () => Promise<RelayClientState>;
    setRequireE2ee: (requireE2ee: boolean) => Promise<RelayClientState>;
  };
  voice: {
    getSecretState: () => Promise<{ hasApiKey: boolean }>;
    saveApiKey: (apiKey: string) => Promise<{ hasApiKey: boolean }>;
    clearApiKey: () => Promise<{ hasApiKey: boolean }>;
    listModels: () => Promise<VoiceLocalModelState[]>;
    downloadModel: (modelId: string) => Promise<VoiceLocalModelState>;
    cancelDownload: (modelId: string) => Promise<void>;
    deleteModel: (modelId: string) => Promise<VoiceLocalModelState[]>;
    onModelProgress: (listener: (event: VoiceModelProgressEvent) => void) => () => void;
    transcribe: (input: {
      audioBase64: string;
      mimeType: string;
      language?: string;
    }) => Promise<{ text: string; provider: string }>;
    synthesizeSpeech: (input: { text: string; voice?: string; rate?: number }) => Promise<{
      ok: boolean;
      audioBase64?: string;
      mimeType?: string;
      voiceId?: string;
      error?: string;
    }>;
  };
  remoteHosts: {
    list: () => Promise<RemoteHost[]>;
    create: (input: {
      name: string;
      host: string;
      port?: number;
      username: string;
      authKind: RemoteHostAuthKind;
      identityFile?: string | null;
      password?: string;
    }) => Promise<RemoteHost>;
    update: (input: {
      id: string;
      name?: string;
      host?: string;
      port?: number;
      username?: string;
      authKind?: RemoteHostAuthKind;
      identityFile?: string | null;
      password?: string;
      clearPassword?: boolean;
    }) => Promise<RemoteHost>;
    delete: (id: string) => Promise<void>;
    probe: (id: string) => Promise<RemoteProbeResult>;
    listRemoteDirs: (id: string, remotePath?: string) => Promise<RemoteDirEntry[]>;
    bindRemoteProject: (input: {
      remoteHostId: string;
      remotePath: string;
      name?: string;
    }) => Promise<Project>;
  };
  computer: {
    getPolicyState: () => Promise<ComputerUsePolicyState>;
    getDisplayMetrics: () => Promise<ComputerDisplayMetrics>;
    updateSettings: (input: {
      enabled?: boolean;
      defaultMaxSteps?: number;
      defaultTtlSeconds?: number;
      customBlockedProcesses?: string[];
      cdpEnabled?: boolean;
      cdpPort?: number;
    }) => Promise<ComputerUsePolicyState>;
    getCdpStatus: (port?: number) => Promise<ComputerCdpStatus>;
    launchCdpBrowser: (port?: number) => Promise<ComputerCdpLaunchResult>;
    requestGrant: (input?: {
      sessionId?: string | null;
      maxSteps?: number;
      ttlSeconds?: number;
    }) => Promise<ComputerUseGrant>;
    emergencyStop: () => Promise<ComputerUsePolicyState>;
    listCaptureSources: () => Promise<ComputerCaptureSource[]>;
    executeAction: (input: ComputerActionInput) => Promise<ComputerActionResult>;
    onPolicyChanged: (listener: (event: ComputerPolicyChangedEvent) => void) => () => void;
    onGrantNeeded: (listener: (event: ComputerGrantNeededEvent) => void) => () => void;
  };
  translate: {
    thought: (text: string, targetLang?: string) => Promise<{ text: string; translated: boolean }>;
  };
  workspaceTrust: {
    list: () => Promise<
      Array<{
        projectPath: string;
        fileRelPath: string;
        sha256: string;
        trustedAt: number;
      }>
    >;
    trust: (input: { projectPath: string; fileRelPath: string }) => Promise<{
      projectPath: string;
      fileRelPath: string;
      sha256: string;
      trustedAt: number;
    }>;
    revoke: (input: { projectPath: string; fileRelPath?: string }) => Promise<{ ok: true }>;
  };
  terminal: {
    list: () => Promise<ManagedTerminalSummary[]>;
    listDetectedPorts: () => Promise<DetectedTerminalPort[]>;
    create: (
      input?:
        | string
        | null
        | {
            cwd?: string | null;
            title?: string | null;
            projectId?: string | null;
            sessionId?: string | null;
          },
    ) => Promise<ManagedTerminalSummary>;
    write: (id: string, input: string) => Promise<{ ok: boolean; error?: string }>;
    writeRaw?: (id: string, data: string) => Promise<{ ok: boolean; error?: string }>;
    rename?: (id: string, title: string) => Promise<{ ok: boolean }>;
    interrupt: (id: string) => Promise<{ ok: boolean }>;
    getBuffer: (
      id: string,
      options?: { sinceSeq?: number | null },
    ) => Promise<{
      ok: boolean;
      buffer: string;
      delta?: string;
      reset?: boolean;
      seq?: number;
      running: boolean;
      exitCode?: number | null;
      cwd?: string;
      detectedPorts?: number[];
    }>;
    clearBuffer: (id: string) => Promise<void>;
    close: (id: string) => Promise<void>;
    onData: (listener: (event: { id: string; chunk: string; seq?: number }) => void) => () => void;
    onExit: (listener: (event: { id: string; exitCode: number | null }) => void) => () => void;
    onPortDetected: (listener: (event: DetectedTerminalPort) => void) => () => void;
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
  visuals: {
    read: (
      visualId: string,
    ) => Promise<
      | { ok: true; visualId: string; html: string; title?: string; height?: number }
      | { ok: false; error: string; status: number }
    >;
  };
  permissions: {
    listRules: (projectId?: string | null) => Promise<PermissionRule[]>;
    upsertRule: (input: PermissionRuleUpsertInput) => Promise<PermissionRule>;
    deleteRule: (id: string) => Promise<{ ok: boolean }>;
    toggleRule: (id: string, enabled: boolean) => Promise<PermissionRule>;
    dryRun: (input: PermissionDryRunInput) => Promise<PermissionEvaluationResult>;
  };
  hooks: {
    getSnapshot: (projectPath?: string | null) => Promise<HooksConfigSnapshot>;
    saveConfig: (input: {
      scope: "global" | "project";
      projectPath?: string | null;
      config: LifecycleHookConfigFile;
    }) => Promise<HooksConfigSnapshot>;
    trustProject: (projectPath: string) => Promise<HooksConfigSnapshot>;
    revokeProjectTrust: (projectPath: string) => Promise<HooksConfigSnapshot>;
  };
  gitDelivery: {
    listBranches: (projectPath: string) => Promise<GitBranchesResult>;
    checkoutBranch: (input: {
      projectPath: string;
      branch: string;
      create?: boolean;
    }) => Promise<GitBranchCheckoutResult>;
    commitLog: (projectPath: string, limit?: number) => Promise<GitCommitEntry[]>;
    commitDiff: (projectPath: string, hash: string) => Promise<GitCommitDiffResult>;
    pushBranch: (input: {
      projectPath: string;
      remote?: string | null;
      branch?: string | null;
    }) => Promise<GitPushResult>;
    detectChecks: (projectPath: string) => Promise<WorkspaceCheckDescriptor[]>;
    runChecks: (
      projectPath: string,
      checkIds?: string[] | null,
    ) => Promise<WorkspaceChecksRunResult>;
    cancelChecks: (projectPath: string) => Promise<{ cancelled: boolean }>;
    getPrStatus: (projectPath: string, baseBranch?: string | null) => Promise<GitPrStatusResult>;
    createPr: (input: GitCreatePrInput) => Promise<GitCreatePrResult>;
    openExternalUrl: (url: string) => Promise<{ ok: boolean }>;
  };
  autofix: {
    getState: () => Promise<PrAutoFixState>;
    upsertWatch: (input: {
      id?: string;
      projectId: string;
      repoPath: string;
      prNumber?: number | null;
      enabled?: boolean;
      intervalSec?: number;
      maxConsecutiveFailures?: number;
    }) => Promise<PrAutoFixWatch>;
    removeWatch: (id: string) => Promise<{ ok: true }>;
    resetCircuit: (id: string) => Promise<PrAutoFixWatch | null>;
    checkNow: (id: string) => Promise<PrAutoFixWatch | null>;
  };
  bots: {
    getConfig: () => Promise<BotGatewayConfig>;
    updateConfig: (patch: {
      telegram?: Partial<BotGatewayConfig["telegram"]>;
      feishu?: Partial<BotGatewayConfig["feishu"]>;
    }) => Promise<BotGatewayConfig>;
    getStatus: () => Promise<BotGatewayStatus>;
    testChannel: (kind: BotChannelKind) => Promise<BotTestResult>;
  };
  issues: {
    list: (input: {
      projectPath?: string | null;
      provider?: IssueTrackerProvider;
      state?: "open" | "closed" | "all";
      limit?: number;
      search?: string;
    }) => Promise<{
      provider: IssueTrackerProvider;
      items: import("./domain.ts").TrackedIssueItem[];
      configured: boolean;
      error?: string;
    }>;
    get: (input: {
      projectPath?: string | null;
      provider: IssueTrackerProvider;
      key: string;
    }) => Promise<import("./domain.ts").TrackedIssueItem | null>;
    saveLinearApiKey: (apiKey: string) => Promise<{ ok: true; hasKey: boolean }>;
    getLinearStatus: () => Promise<{ hasKey: boolean }>;
    startWorktreeSession: (input: {
      projectId: string;
      projectPath: string;
      issue: import("./domain.ts").TrackedIssueItem;
      createWorktree?: boolean;
      autoSendPrompt?: boolean;
    }) => Promise<{
      session: Session;
      worktreeCreated: boolean;
      promptText: string;
      warning?: string;
    }>;
  };
  daemon: {
    getStatus: () => Promise<import("./domain.ts").DaemonStatus>;
    enterDaemonMode: () => Promise<import("./domain.ts").DaemonStatus>;
    getAutostart: () => Promise<import("./domain.ts").AutostartStatus>;
    setAutostart: (input: {
      enabled: boolean;
      headless?: boolean;
    }) => Promise<import("./domain.ts").AutostartStatus>;
  };
  backends: {
    list: () => Promise<AgentBackendStatus[]>;
    probe: (id?: string) => Promise<AgentBackendStatus[]>;
    save: (config: AgentBackendConfig) => Promise<AgentBackendStatus>;
    remove: (id: string) => Promise<{ ok: boolean }>;
    setDefault: (id: string) => Promise<AppConfig>;
    openAuthTerminal: (backendId: string) => Promise<{
      ok: boolean;
      launchedExternal?: boolean;
      terminalId?: string;
      cwd?: string;
      commandHint?: string;
      error?: string;
    }>;
    installBridge: (backendId: string) => Promise<{
      ok: boolean;
      status?: AgentBackendStatus;
      installedPath?: string;
      error?: string;
    }>;
    refreshModels: (backendId: string) => Promise<{
      models: ModelOption[];
      commands: SlashCommand[];
      currentModelId: string | null;
      currentThoughtLevel: string | null;
    }>;
    searchRegistry: (query?: string) => Promise<{
      agents: AcpRegistryAgentSummary[];
      registryVersion: string | null;
    }>;
    installRegistryAgent: (input: {
      agentId: string;
      distribution?: AcpDistributionPreference;
      customLabel?: string;
      instanceId?: string;
    }) => Promise<{
      ok: boolean;
      status?: AgentBackendStatus;
      installedPath?: string;
      error?: string;
    }>;
    uninstallRegistryAgent: (backendId: string) => Promise<{ ok: boolean; error?: string }>;
    startAuth: (input: {
      backendId: string;
      methodId?: string | null;
      discoverOnly?: boolean;
      preferExternalTerminal?: boolean;
    }) => Promise<BackendAuthFlowState>;
    respondUrlAuth: (input: {
      backendId: string;
      flowId: string;
      accept: boolean;
    }) => Promise<BackendAuthFlowState>;
    submitAuthCode: (input: {
      backendId: string;
      code: string;
    }) => Promise<BackendAuthFlowState>;
    saveAuthCredentials: (input: {
      backendId: string;
      values: Record<string, string>;
    }) => Promise<BackendAuthFlowState>;
    verifyAuth: (backendId: string) => Promise<BackendAuthFlowState>;
    cancelAuth: (backendId: string) => Promise<void>;
    logout: (backendId: string) => Promise<{ ok: boolean; error?: string }>;
    listExternalSessions: (input: {
      backendId: string;
      cwd?: string | null;
      cursor?: string | null;
    }) => Promise<{ sessions: ExternalAcpSessionEntry[]; nextCursor: string | null }>;
    importExternalSession: (input: {
      backendId: string;
      projectId: string | null;
      cwd?: string | null;
      externalSessionId: string;
      title?: string | null;
    }) => Promise<{ ok: boolean; session?: Session; alreadyImported?: boolean; error?: string }>;
    deleteExternalSession: (input: {
      backendId: string;
      cwd?: string | null;
      externalSessionId: string;
    }) => Promise<{ ok: boolean; error?: string }>;
  };
  issueTriggers: {
    list: (projectId?: string | null) => Promise<IssueTrigger[]>;
    create: (input: {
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
    }) => Promise<IssueTrigger>;
    update: (input: {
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
    }) => Promise<IssueTrigger>;
    remove: (id: string) => Promise<{ ok: boolean }>;
    pollNow: (triggerId: string) => Promise<{
      ok: boolean;
      triggeredCount: number;
      runs: IssueTriggerRun[];
      error?: string;
    }>;
    listRuns: (triggerId?: string | null, limit?: number) => Promise<IssueTriggerRun[]>;
    retryRun: (runId: string) => Promise<{
      ok: boolean;
      run?: IssueTriggerRun | null;
      error?: string;
    }>;
  };
  reviewQueue: {
    count: (projectId?: string | null) => Promise<{ count: number }>;
    list: (options?: {
      projectId?: string | null;
      includeDismissed?: boolean;
    }) => Promise<ReviewQueueItem[]>;
    runChecks: (itemId: string) => Promise<{
      ok: boolean;
      result?: WorkspaceChecksRunResult;
      error?: string;
    }>;
    createPr: (input: {
      itemId: string;
      title?: string;
      body?: string;
      base?: string | null;
      draft?: boolean;
    }) => Promise<GitCreatePrResult>;
    mergeWorktree: (input: {
      itemId: string;
      previewOnly?: boolean;
    }) => Promise<WorktreeMergeResult>;
    fixChecksWithAi: (itemId: string) => Promise<{
      ok: boolean;
      sessionId?: string;
      turnId?: string;
      error?: string;
    }>;
    dismiss: (itemId: string) => Promise<{ ok: boolean }>;
  };
}
