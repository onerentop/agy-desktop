import type {
  CustomSubagent,
  DistillSkillFromSessionInput,
  DistillSkillFromSessionResult,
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
  InstalledPlugin,
  InstructionsSnapshot,
  IssueTrackerProvider,
  IssueTrigger,
  IssueTriggerRun,
  LifecycleHookConfigFile,
  ManagedTerminalSummary,
  McpElicitationRequest,
  McpElicitationResponse,
  McpOAuthStatus,
  McpScope,
  McpServer,
  McpServerSecurityStatus,
  McpTestResult,
  McpTransport,
  PermissionDryRunInput,
  PermissionEvaluationResult,
  PermissionMode,
  PermissionRule,
  PermissionRuleUpsertInput,
  PluginCatalogEntry,
  PluginReview,
  PrAutoFixState,
  PrAutoFixWatch,
  Project,
  ProjectMemory,
  ProjectMemoryCategory,
  RepoMapResult,
  ReviewQueueItem,
  ReviewSnapshot,
  Session,
  SessionMode,
  SkillEntry,
  SleepTimeDreamResult,
  TrackedIssueItem,
  WorkspaceCheckDescriptor,
  WorkspaceChecksRunResult,
  WorktreeCleanupResult,
  WorktreeInfo,
  WorktreeMergeResult,
  WorktreeProbeResult,
  WorktreeStatus,
  WorktreeSyncResult,
} from "../domain.ts";
import type { ReviewStatusResult, RollbackResult, WorkingTreeDiffEntry } from "../rpc.ts";
import type { DetectedTerminalPort } from "./channels.ts";

export interface AgyDesktopWorkspaceApi {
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
      longTermMemoryEnabled?: boolean;
      longTermMemoryBankId?: string | null;
      shareBotMemory?: boolean;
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
    list: (projectId: string, includeInvalidated?: boolean) => Promise<ProjectMemory[]>;
    create: (input: {
      projectId: string;
      title: string;
      content: string;
      enabled?: boolean;
      category?: ProjectMemoryCategory;
    }) => Promise<ProjectMemory>;
    update: (input: {
      id: string;
      title?: string;
      content?: string;
      enabled?: boolean;
      category?: ProjectMemoryCategory;
      invalidatedAt?: number | null;
    }) => Promise<ProjectMemory>;
    supersede: (input: {
      oldId: string;
      title: string;
      content: string;
      category?: ProjectMemoryCategory;
      enabled?: boolean;
    }) => Promise<{ superseded: ProjectMemory; created: ProjectMemory }>;
    dreamNow: (projectId: string) => Promise<SleepTimeDreamResult>;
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
    getOAuthStatus?: (serverId: string) => Promise<McpOAuthStatus>;
    startOAuth?: (serverId: string) => Promise<McpOAuthStatus>;
    revokeOAuth?: (serverId: string) => Promise<{ ok: boolean }>;
    respondElicitation?: (input: McpElicitationResponse) => Promise<{ ok: boolean }>;
    onElicitation?: (listener: (req: McpElicitationRequest) => void) => () => void;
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
    distillFromSession: (
      input: DistillSkillFromSessionInput,
    ) => Promise<DistillSkillFromSessionResult>;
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
    repoMap: (input: {
      projectPath: string;
      focusFiles?: string[];
      maxTokens?: number;
    }) => Promise<RepoMapResult>;
    getPathForFile: (file: File) => string;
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
    resize?: (id: string, cols: number, rows: number) => Promise<{ ok: boolean }>;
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
  issues: {
    list: (input: {
      projectPath?: string | null;
      provider?: IssueTrackerProvider;
      state?: "open" | "closed" | "all";
      limit?: number;
      search?: string;
    }) => Promise<{
      provider: IssueTrackerProvider;
      items: TrackedIssueItem[];
      configured: boolean;
      error?: string;
    }>;
    get: (input: {
      projectPath?: string | null;
      provider: IssueTrackerProvider;
      key: string;
    }) => Promise<TrackedIssueItem | null>;
    saveLinearApiKey: (apiKey: string) => Promise<{ ok: true; hasKey: boolean }>;
    getLinearStatus: () => Promise<{ hasKey: boolean }>;
    startWorktreeSession: (input: {
      projectId: string;
      projectPath: string;
      issue: TrackedIssueItem;
      createWorktree?: boolean;
      autoSendPrompt?: boolean;
    }) => Promise<{
      session: Session;
      worktreeCreated: boolean;
      promptText: string;
      warning?: string;
    }>;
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
