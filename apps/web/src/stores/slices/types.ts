import type {
  AcpDistributionPreference,
  AcpNormalizedEvent,
  AcpRegistryAgentSummary,
  AgentBackendConfig,
  AgentBackendStatus,
  AgyBinaryStatus,
  AppConfig,
  AppNotification,
  AttachmentInput,
  AuthProfile,
  AuthStatus,
  BackendAuthFlowState,
  BackgroundTaskSummary,
  ComputerUsePolicyState,
  ContextCheckpoint,
  CustomMode,
  CustomSubagent,
  ExternalAcpSessionEntry,
  InstalledPlugin,
  LauncherAction,
  LocalAppInfo,
  McpServer,
  ModelOption,
  ModeRun,
  OfficialQuotaSnapshot,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  PluginCatalogEntry,
  PluginReview,
  Project,
  QueuedPromptItem,
  QuotaStatus,
  RemoteHost,
  ReviewStatusResult,
  ScheduledRun,
  ScheduledTask,
  Session,
  SessionArtifact,
  SessionMode,
  SessionTodo,
  SkillEntry,
  SlashCommand,
  ThemeMode,
  TodoStep,
  TranscriptBlock,
  Turn,
  WorkerMetricsSummary,
  WorktreeStatus,
} from "@agy-desktop/shared";
import type { StateCreator } from "zustand";
import type { SessionTelemetry } from "../../lib/contextUsageMetrics.ts";

export type WorkPanelTab =
  | "review"
  | "files"
  | "preview"
  | "workers"
  | "side-chat"
  | `plugin:${string}`;
export type MainView =
  | "chat"
  | "projects"
  | "extensions"
  | "scheduled"
  | "board"
  | "review-queue"
  | "multipane";
export type ReviewQueueTab = "queue" | "triggers";
export type ExtensionsTab = "mcp" | "skills" | "subagents" | "plugins";
export type SessionSortMode = "recent" | "created" | "oldest" | "name";
export type SettingsSectionId =
  | "appearance"
  | "conversation"
  | "voice"
  | "shortcuts"
  | "behavior"
  | "security-rules"
  | "subagents"
  | "modes"
  | "long-term-memory"
  | "computer-use"
  | "instructions"
  | "models-auth"
  | "projects"
  | "remote-hosts"
  | "import-sessions"
  | "network-proxy"
  | "lan-webui"
  | "backup-sync"
  | "storage"
  | "audit-budgets"
  | "bot-channels"
  | "system-info";

export interface SideChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  quote?: string | null;
  modelId?: string | null;
  error?: boolean;
}

export interface LiveToolCall {
  toolCallId: string;
  title: string;
  kind: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  rawInput?: Record<string, unknown>;
  output?: string;
  changedPaths?: string[];
}

export type LiveProcessItem =
  | { kind: "thinking"; id: string; text: string }
  | { kind: "tool"; id: string; tool: LiveToolCall };

export interface ToastItem {
  id: string;
  text: string;
  kind: "info" | "error" | "success";
  createdAt: number;
  durationMs: number;
}

export interface SessionDraft {
  text: string;
  attachments: AttachmentInput[];
}

export interface AskDraft {
  selected: string[];
  customText: string;
  useCustom: boolean;
}

export interface SessionWorkPanelState {
  open: boolean;
  activeTab: WorkPanelTab;
  selectedFile: string | null;
  previewUrl: string;
  maximized: boolean;
}

export interface NavEntry {
  sessionId: string | null;
}

export interface ConfigSlice {
  initialized: boolean;
  config: AppConfig;
  resolvedIsDark: boolean;
  binaryStatus: AgyBinaryStatus | null;
  authStatus: AuthStatus | null;
  models: ModelOption[];
  mcpServers: McpServer[];
  skills: SkillEntry[];
  subagents: CustomSubagent[];
  plugins: InstalledPlugin[];
  pluginCatalog: PluginCatalogEntry[];
  pluginReviewsById: Record<string, PluginReview>;
  authProfiles: AuthProfile[];
  quotaStatus: QuotaStatus | null;
  quotaStatusByBackend: Record<string, QuotaStatus>;
  localApps: LocalAppInfo[];
  remoteHosts: RemoteHost[];
  computerPolicy: ComputerUsePolicyState | null;

  bootstrap: () => Promise<void>;
  refreshAuthAndBinary: () => Promise<void>;
  refreshExtensions: () => Promise<void>;
  refreshSkillsForActiveProject: () => Promise<void>;
  refreshAuthProfiles: () => Promise<void>;
  refreshQuotaStatus: (backendId?: string) => Promise<void>;
  applyOfficialQuotaSnapshot: (snapshot: OfficialQuotaSnapshot, backendId?: string) => void;
  setActivePluginTheme: (themeKey: string | null) => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
  syncSystemTheme: () => void;
  updateConfig: (patch: Partial<AppConfig>) => Promise<void>;
  refreshRemoteHosts: () => Promise<void>;
  refreshComputerPolicy: () => Promise<void>;
  setComputerPolicy: (policy: ComputerUsePolicyState | null) => void;
  refreshLocalApps: (forceRefresh?: boolean) => Promise<void>;
  recordClipboardEntry: (text: string) => void;
}

export interface BackendSlice {
  backends: AgentBackendStatus[];
  backendModels: Record<string, ModelOption[]>;
  backendAuthFlows: Record<string, BackendAuthFlowState>;

  loadBackends: () => Promise<void>;
  probeBackends: (id?: string) => Promise<boolean>;
  refreshBackendModels: (backendId: string) => Promise<{
    ok: boolean;
    count: number;
    error?: string;
  }>;
  saveBackend: (cfg: AgentBackendConfig) => Promise<void>;
  removeBackend: (id: string) => Promise<void>;
  setDefaultBackend: (id: string) => Promise<void>;
  installBackendBridge: (id: string) => Promise<{
    ok: boolean;
    installedPath?: string;
    error?: string;
  }>;
  searchAcpRegistry: (query?: string) => Promise<{
    agents: AcpRegistryAgentSummary[];
    registryVersion: string | null;
  }>;
  installAcpRegistryAgent: (input: {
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
  uninstallAcpRegistryAgent: (backendId: string) => Promise<{ ok: boolean; error?: string }>;
  startBackendAuth: (input: {
    backendId: string;
    methodId?: string | null;
    discoverOnly?: boolean;
    preferExternalTerminal?: boolean;
  }) => Promise<BackendAuthFlowState>;
  respondBackendUrlAuth: (input: {
    backendId: string;
    flowId: string;
    accept: boolean;
  }) => Promise<BackendAuthFlowState>;
  submitBackendAuthCode: (input: {
    backendId: string;
    code: string;
  }) => Promise<BackendAuthFlowState>;
  saveBackendAuthCredentials: (input: {
    backendId: string;
    values: Record<string, string>;
  }) => Promise<BackendAuthFlowState>;
  verifyBackendAuth: (backendId: string) => Promise<BackendAuthFlowState>;
  cancelBackendAuth: (backendId: string) => Promise<void>;
  logoutBackend: (backendId: string) => Promise<{ ok: boolean; error?: string }>;
  listExternalBackendSessions: (input: {
    backendId: string;
    cwd?: string | null;
    cursor?: string | null;
  }) => Promise<{ sessions: ExternalAcpSessionEntry[]; nextCursor: string | null }>;
  importExternalBackendSession: (input: {
    backendId: string;
    projectId: string | null;
    cwd?: string | null;
    externalSessionId: string;
    title?: string | null;
    openSession?: boolean;
  }) => Promise<{ ok: boolean; session?: Session; alreadyImported?: boolean; error?: string }>;
  deleteExternalBackendSession: (input: {
    backendId: string;
    cwd?: string | null;
    externalSessionId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  toggleFavoriteBackendModel: (backendId: string, modelId: string) => Promise<void>;
  toggleHiddenBackendModel: (backendId: string, modelId: string) => Promise<void>;
}

export interface ProjectSlice {
  projects: Project[];
  allProjects: Project[];
  collapsedProjects: Record<string, boolean>;
  reviewStatus: ReviewStatusResult | null;
  reviewQueueCount: number;
  reviewQueueTab: ReviewQueueTab;
  worktreeStatusBySession: Record<string, WorktreeStatus>;
  worktreeMergeModalSessionId: string | null;
  worktreeDeleteModalSessionId: string | null;

  refreshProjectsAndSessions: () => Promise<void>;
  deleteProject: (projectId: string) => Promise<boolean>;
  openProjectDialog: () => Promise<void>;
  updateProject: (input: {
    id: string;
    name?: string;
    pinned?: boolean;
    archived?: boolean;
    instructionsEnabled?: boolean;
    longTermMemoryEnabled?: boolean;
    longTermMemoryBankId?: string | null;
    shareBotMemory?: boolean;
  }) => Promise<void>;
  revealProjectInFolder: (rootPath: string) => Promise<void>;
  toggleProjectCollapsed: (projectId: string) => void;
  refreshReviewStatus: (sessionId: string, effectivePath: string | null) => Promise<void>;
  refreshReviewQueueCount: () => Promise<void>;
  refreshWorktreeStatus: (sessionId: string) => Promise<WorktreeStatus | null>;
  refreshAllWorktreeStatuses: () => Promise<void>;
  openWorktreeMergeModal: (sessionId: string | null) => void;
  openWorktreeDeleteModal: (sessionId: string | null) => void;
  createIsolatedSession: (projectId: string) => Promise<Session | null>;
  openLocalHtmlInPreview: (workspacePath: string, relPath: string) => Promise<void>;
  openPreviewHtmlInWorkPanel: (input: {
    html?: string;
    filePath?: string;
    title?: string;
    newTab?: boolean;
    workspacePath?: string | null;
  }) => Promise<void>;
  previewDocumentInWorkPanel: (input: {
    filePath: string;
    workspacePath?: string | null;
    title?: string;
  }) => Promise<void>;
}

export interface SessionSlice {
  sessions: Session[];
  sessionSort: SessionSortMode;
  showArchivedSessions: boolean;
  activeSessionId: string | null;
  navHistory: NavEntry[];
  navIndex: number;
  splitSessionId: string | null;
  splitRatio: number;
  highlightBlockId: string | null;
  bookmarkedBlockIdsBySession: Record<string, string[]>;
  contextCheckpoints: ContextCheckpoint[];
  compactingSessions: Record<string, boolean>;

  selectSession: (sessionId: string, options?: { pushHistory?: boolean }) => Promise<void>;
  createSession: (
    projectId: string | null,
    options?: {
      reuseEmpty?: boolean;
      backendId?: string | null;
      botId?: string | null;
      title?: string;
      modelId?: string | null;
    },
  ) => Promise<Session>;
  deleteSession: (sessionId: string) => Promise<void>;
  forkSession: (sessionId: string) => Promise<Session | null>;
  updateSession: (patch: {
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
    memoryPaused?: boolean;
  }) => Promise<void>;
  switchSessionBackend: (sessionId: string, backendId: string) => Promise<Session>;
  setSessionSort: (sort: SessionSortMode) => void;
  setShowArchivedSessions: (show: boolean) => Promise<void>;
  navigateBack: () => void;
  navigateForward: () => void;
  openSplitSession: (sessionId: string) => void;
  closeSplitSession: () => void;
  swapSplitSession: () => void;
  setSplitRatio: (ratio: number) => void;
  jumpToSessionBlock: (sessionId: string, blockId?: string) => Promise<void>;
  exportSession: (sessionId: string, format: "markdown" | "json" | "pdf" | "png") => Promise<void>;
  copySessionRef: (sessionId: string, blockId?: string | null) => Promise<void>;
  copySessionContext: (sessionId: string, blockId?: string | null) => Promise<void>;
  toggleBookmarkBlock: (sessionId: string, blockId: string) => void;
  refreshContextCheckpoints: (sessionId: string) => Promise<void>;
  compactSession: (sessionId: string, options?: { focus?: string }) => Promise<void>;
}

export interface ChatSlice {
  turns: Turn[];
  blocks: TranscriptBlock[];
  transcriptHasMoreBlocks: boolean;
  transcriptTotalBlockCount: number;
  transcriptOldestSeq: number | null;
  transcriptLoadingOlder: boolean;
  planApprovals: PlanApproval[];
  runningSessions: Record<string, boolean>;
  /**
   * Sessions whose turn just finished and whose final streamed output is held on screen until
   * `refreshActiveTranscript()` atomically swaps in the persisted blocks (eliminating blank gaps).
   */
  settlingSessions: Record<string, boolean>;
  turnStartedAtBySession: Record<string, number>;
  telemetryBySession: Record<string, SessionTelemetry>;
  runtimeStatusBySession: Record<string, { status: string; message?: string }>;
  streamingTextBySession: Record<string, string>;
  streamingThinkingBySession: Record<string, string>;
  streamingToolsBySession: Record<string, LiveToolCall[]>;
  streamingTimelineBySession: Record<string, LiveProcessItem[]>;
  todoStepsBySession: Record<string, TodoStep[]>;
  pendingPermissionsBySession: Record<string, PendingPermissionRequest[]>;
  pendingAsksBySession: Record<string, PendingAskRequest[]>;
  queuedPromptsBySession: Record<string, QueuedPromptItem[]>;
  draftsBySession: Record<string, SessionDraft>;
  inputHistoryBySession: Record<string, string[]>;
  askDraftsByRequestId: Record<string, AskDraft>;
  availableCommands: SlashCommand[];
  pendingSideChatQuote: { sessionId: string; quote: string; nonce: number } | null;
  sideChatHistoryBySession: Record<string, SideChatMessage[]>;
  sideChatInputBySession: Record<string, string>;
  sideChatQuoteBySession: Record<string, string | null>;
  sideChatLoadingBySession: Record<string, boolean>;

  refreshActiveTranscript: () => Promise<void>;
  loadOlderTranscriptBlocks: (loadAll?: boolean) => Promise<void>;
  setSessionDraft: (sessionId: string, draft: Partial<SessionDraft>) => void;
  attachImageToActiveDraft: (attachment: AttachmentInput) => void;
  clearSessionDraft: (sessionId: string) => void;
  beginOptimisticSend: (sessionId: string, text: string, attachments: AttachmentInput[]) => string;
  rollbackOptimisticSend: (
    sessionId: string,
    tempBlockId: string,
    options?: { keepRunning?: boolean },
  ) => void;
  resetLiveStreamSegment: (sessionId: string) => void;
  pushInputHistory: (sessionId: string, text: string) => void;
  setAskDraft: (requestId: string, patch: Partial<AskDraft>) => void;
  clearAskDraft: (requestId: string) => void;
  removeQueuedPrompt: (sessionId: string, queueItemId: string) => Promise<void>;
  steerQueuedPrompt: (
    sessionId: string,
    queueItemId: string,
  ) => Promise<{ ok: boolean; turnId?: string; queued?: boolean; reason?: string }>;
  branchAndEditPrompt: (sessionId: string, blockId: string, newText: string) => Promise<void>;
  regenerateTurn: (
    sessionId: string,
    turnId: string,
    userText: string,
    options?: { modelId?: string },
  ) => Promise<void>;
  openSideChatWithQuote: (sessionId: string, quote: string) => void;
  clearPendingSideChatQuote: () => void;
  setSideChatInput: (sessionId: string, value: string) => void;
  setSideChatQuote: (sessionId: string, quote: string | null) => void;
  clearSideChatHistory: (sessionId: string) => void;
  sendSideChatQuestion: (sessionId: string, isZh: boolean) => Promise<void>;
}

export interface AgentSlice {
  scheduledTasks: ScheduledTask[];
  scheduledRunsByTask: Record<string, ScheduledRun[]>;
  selectedScheduledTaskId: string | null;
  scheduledReturnTaskId: string | null;
  workersByParent: Record<string, Session[]>;
  workerMetricsByParent: Record<string, WorkerMetricsSummary[]>;
  selectedWorkerId: string | null;
  customModes: CustomMode[];
  modeRunBySession: Record<string, ModeRun | null>;
  todosBySession: Record<string, SessionTodo[]>;
  bgTasksBySession: Record<string, BackgroundTaskSummary[]>;
  artifactsBySession: Record<string, SessionArtifact[]>;
  terminalOpen: boolean;
  pendingTerminalAttach: { terminalId: string; commandHint?: string | null } | null;

  openScheduled: (taskId?: string | null) => void;
  closeScheduled: () => void;
  setSelectedScheduledTaskId: (taskId: string | null) => void;
  refreshScheduledTasks: () => Promise<void>;
  refreshScheduledRuns: (taskId: string) => Promise<void>;
  openScheduledConversation: (taskId: string, sessionId: string) => Promise<void>;
  returnToScheduledTask: () => void;
  refreshWorkers: (parentSessionId: string) => Promise<void>;
  setSelectedWorkerId: (workerId: string | null) => void;
  inspectWorkerInPanel: (workerId: string) => void;
  refreshCustomModes: () => Promise<void>;
  refreshModeRun: (sessionId: string) => Promise<void>;
  refreshTodos: (sessionId: string) => Promise<void>;
  refreshBgTasks: (sessionId: string) => Promise<void>;
  refreshArtifacts: (sessionId: string) => Promise<void>;
  setTerminalOpen: (open: boolean) => void;
  toggleTerminalOpen: () => void;
  attachTerminalDrawer: (payload: { terminalId: string; commandHint?: string | null }) => void;
  clearPendingTerminalAttach: () => void;
  respondPermission: (
    sessionId: string,
    requestId: string,
    decision: "allow_once" | "allow_session" | "deny",
    optionId?: string,
  ) => Promise<void>;
  respondAsk: (
    sessionId: string,
    requestId: string,
    optionIds: string[],
    customAnswer?: string,
  ) => Promise<void>;
  resolvePlan: (
    approvalId: string,
    decision: "approved" | "rejected",
    permissionMode?: PermissionMode,
  ) => Promise<void>;
}

export interface UiSlice {
  mainView: MainView;
  boardTab: "activity" | "fleet" | "usage" | "autofix";
  extensionsTab: ExtensionsTab;
  openFloatingWidgets: Record<string, boolean>;
  projectEditorTarget: { mode: "create" } | { mode: "edit"; projectId: string } | null;
  instructionsModalProjectId: string | null | undefined;
  memoryModalProjectId: string | null;
  botMemoryModalBotId: string | null;
  createBotModalOpen: boolean;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  workPanelOpen: boolean;
  workPanelTab: WorkPanelTab;
  workPanelWidth: number;
  workPanelMaximized: boolean;
  workPanelSelectedFile: string | null;
  workPanelPreviewUrl: string;
  workPanelBySession: Record<string, SessionWorkPanelState>;
  workPanelFilesSearchFocusNonce: number;
  rewindRequestNonce: number;
  rewindModalOpen: boolean;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  settingsSection: SettingsSectionId;
  composerInsertText: string | null;
  toasts: ToastItem[];
  notifications: AppNotification[];
  notificationsOpen: boolean;
  closeModalOpen: boolean;
  lightboxCount: number;
  lightboxOpen: boolean;
  cloneModalOpen: boolean;
  onboardingOpen: boolean;
  liveVoiceOpen: boolean;
  releaseNotesOpen: boolean;

  openExtensions: (tab?: ExtensionsTab) => void;
  closeExtensions: () => void;
  setExtensionsTab: (tab: ExtensionsTab) => void;
  openProjectsPage: () => void;
  closeProjectsPage: () => void;
  openBoard: (tab?: "activity" | "fleet" | "usage" | "autofix") => void;
  closeBoard: () => void;
  setBoardTab: (tab: "activity" | "fleet" | "usage" | "autofix") => void;
  openReviewQueue: (tab?: ReviewQueueTab) => void;
  closeReviewQueue: () => void;
  setReviewQueueTab: (tab: ReviewQueueTab) => void;
  setCloneModalOpen: (open: boolean) => void;
  setOnboardingOpen: (open: boolean) => void;
  setLiveVoiceOpen: (open: boolean) => void;
  setReleaseNotesOpen: (open: boolean) => void;
  toggleFloatingWidget: (widgetId: string, force?: boolean) => void;
  openProjectEditor: (
    target: { mode: "create" } | { mode: "edit"; projectId: string } | null,
  ) => void;
  openInstructionsModal: (projectId: string | null | undefined) => void;
  openMemoryModal: (projectId: string | null) => void;
  openBotMemoryModal: (botId: string | null) => void;
  openCreateBotModal: (open: boolean) => void;
  setSidebarWidth: (width: number) => void;
  resetSidebarWidth: () => void;
  toggleSidebarCollapsed: () => void;
  setWorkPanelOpen: (open: boolean, tab?: WorkPanelTab) => void;
  setWorkPanelTab: (tab: WorkPanelTab) => void;
  setWorkPanelWidth: (width: number) => void;
  resetWorkPanelWidth: () => void;
  setWorkPanelMaximized: (maximized: boolean) => void;
  setWorkPanelSelectedFile: (relPath: string | null) => void;
  setWorkPanelPreviewUrl: (url: string) => void;
  openFileInWorkPanel: (relPath: string) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  openSettings: (section?: SettingsSectionId) => void;
  closeSettings: () => void;
  setSettingsSection: (section: SettingsSectionId) => void;
  insertComposerText: (text: string) => void;
  consumeComposerInsertText: () => void;
  showToast: (text: string, kind?: "info" | "error" | "success") => void;
  dismissToast: (id: string) => void;
  pushLightbox: () => void;
  popLightbox: () => void;
  refreshNotifications: () => Promise<void>;
  setNotificationsOpen: (open: boolean) => void;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  clearNotifications: () => Promise<void>;
  setCloseModalOpen: (open: boolean) => void;
  openWorkspaceContentSearch: () => void;
  requestRewindModal: () => void;
  setRewindModalOpen: (open: boolean) => void;
  executeLauncherAction: (action: LauncherAction) => Promise<void>;
}

export interface EventSlice {
  handleAgentEvent: (event: AcpNormalizedEvent) => void;
}

export type AppState = ConfigSlice &
  BackendSlice &
  ProjectSlice &
  SessionSlice &
  ChatSlice &
  AgentSlice &
  UiSlice &
  EventSlice;

export type AppSliceCreator<TSlice> = StateCreator<AppState, [], [], TSlice>;
