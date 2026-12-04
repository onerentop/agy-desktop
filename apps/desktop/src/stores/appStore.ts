import {
  type AcpDistributionPreference,
  type AcpNormalizedEvent,
  type AcpRegistryAgentSummary,
  type AgentBackendConfig,
  type AgentBackendStatus,
  type AgyBinaryStatus,
  type AppConfig,
  type AppNotification,
  type AttachmentInput,
  type AuthProfile,
  type AuthStatus,
  type BackendAuthFlowState,
  type BackgroundTaskSummary,
  type ComputerUsePolicyState,
  type ContextCheckpoint,
  type CustomMode,
  type CustomSubagent,
  type ExternalAcpSessionEntry,
  type InstalledPlugin,
  isCustomOrchestratorModel,
  type LauncherAction,
  type LocalAppInfo,
  type McpServer,
  type ModelOption,
  type ModeRun,
  mergeNormalizedModelCatalog,
  type OfficialQuotaSnapshot,
  type PendingAskRequest,
  type PendingPermissionRequest,
  type PermissionMode,
  PI_DEFAULT_SYSTEM_PROMPT,
  type PlanApproval,
  type PluginCatalogEntry,
  type PluginReview,
  type PrismPalette,
  type Project,
  type QueuedPromptItem,
  type QuotaStatus,
  type RemoteHost,
  type ReviewStatusResult,
  type ScheduledRun,
  type ScheduledTask,
  type Session,
  type SessionArtifact,
  type SessionMode,
  type SessionTodo,
  type SkillEntry,
  type SlashCommand,
  type ThemeMode,
  type TodoStep,
  type TranscriptBlock,
  type Turn,
  type WorkerMetricsSummary,
  type WorktreeStatus,
} from "@agy-desktop/shared";
import { create } from "zustand";
import {
  closeTelemetryWaitWindowIfIdle,
  createEmptySessionTelemetry,
  openTelemetryWaitWindow,
  type SessionTelemetry,
  settleCompletedTurnTelemetry,
  settlePostToolNetworkWait,
} from "../lib/contextUsageMetrics.ts";
import { i18n } from "../lib/i18n.ts";

export type WorkPanelTab =
  | "review"
  | "files"
  | "preview"
  | "workers"
  | "side-chat"
  | `plugin:${string}`;
export type MainView = "chat" | "projects" | "extensions" | "scheduled" | "board" | "review-queue";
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

const DEFAULT_WORK_PANEL_STATE: SessionWorkPanelState = {
  open: false,
  activeTab: "review",
  selectedFile: null,
  previewUrl: "",
  maximized: false,
};

const MAX_CACHED_INACTIVE_SESSIONS = 10;

function pruneRecordBySession<T>(
  record: Record<string, T>,
  keepIds: Set<string>,
  maxInactive = MAX_CACHED_INACTIVE_SESSIONS,
): Record<string, T> {
  const entries = Object.entries(record);
  if (entries.length <= maxInactive + keepIds.size) return record;
  const inactiveKeys = entries.filter(([k]) => !keepIds.has(k)).map(([k]) => k);
  if (inactiveKeys.length <= maxInactive) return record;
  const toDrop = new Set(inactiveKeys.slice(0, inactiveKeys.length - maxInactive));
  const next: Record<string, T> = {};
  for (const [k, v] of entries) {
    if (!toDrop.has(k)) next[k] = v;
  }
  return next;
}

interface NavEntry {
  sessionId: string | null;
}

interface AppState {
  initialized: boolean;
  config: AppConfig;
  resolvedIsDark: boolean;
  binaryStatus: AgyBinaryStatus | null;
  authStatus: AuthStatus | null;

  projects: Project[];
  allProjects: Project[];
  sessions: Session[];
  collapsedProjects: Record<string, boolean>;
  sessionSort: SessionSortMode;
  showArchivedSessions: boolean;

  activeSessionId: string | null;
  navHistory: NavEntry[];
  navIndex: number;

  // Active session transcript
  turns: Turn[];
  blocks: TranscriptBlock[];
  transcriptHasMoreBlocks: boolean;
  transcriptTotalBlockCount: number;
  transcriptOldestSeq: number | null;
  transcriptLoadingOlder: boolean;
  planApprovals: PlanApproval[];
  reviewStatus: ReviewStatusResult | null;

  // Live streaming state (keyed by sessionId)
  runningSessions: Record<string, boolean>;
  /**
   * Sessions whose turn just finished and whose final streamed output is held on screen until
   * `refreshActiveTranscript()` atomically swaps in the persisted blocks (eliminating blank gaps).
   */
  settlingSessions: Record<string, boolean>;
  compactingSessions: Record<string, boolean>;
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

  // Drafts & History (session / request scoped)
  draftsBySession: Record<string, SessionDraft>;
  inputHistoryBySession: Record<string, string[]>;
  askDraftsByRequestId: Record<string, AskDraft>;

  // Discovered models, commands & extensions
  models: ModelOption[];
  backendModels: Record<string, ModelOption[]>;
  backendAuthFlows: Record<string, BackendAuthFlowState>;
  availableCommands: SlashCommand[];
  mcpServers: McpServer[];
  skills: SkillEntry[];
  subagents: CustomSubagent[];
  plugins: InstalledPlugin[];

  // Scheduled Automations & Git Worktrees (Batch 3)
  scheduledTasks: ScheduledTask[];
  scheduledRunsByTask: Record<string, ScheduledRun[]>;
  selectedScheduledTaskId: string | null;
  scheduledReturnTaskId: string | null;
  worktreeStatusBySession: Record<string, WorktreeStatus>;
  worktreeMergeModalSessionId: string | null;
  worktreeDeleteModalSessionId: string | null;

  // Orchestrator, Profiles, Quota & Context Checkpoints (Batch 4)
  workersByParent: Record<string, Session[]>;
  workerMetricsByParent: Record<string, WorkerMetricsSummary[]>;
  contextCheckpoints: ContextCheckpoint[];
  authProfiles: AuthProfile[];
  quotaStatus: QuotaStatus | null;
  quotaStatusByBackend: Record<string, QuotaStatus>;

  // Notifications, Close Modal, Block Jump Highlight (Batch 5)
  notifications: AppNotification[];
  notificationsOpen: boolean;
  closeModalOpen: boolean;
  highlightBlockId: string | null;

  // Batch 6: Custom Modes, Mode Runs, Persistent Todos, Background Tasks, Artifacts & Lightbox
  customModes: CustomMode[];
  modeRunBySession: Record<string, ModeRun | null>;
  todosBySession: Record<string, SessionTodo[]>;
  bgTasksBySession: Record<string, BackgroundTaskSummary[]>;
  artifactsBySession: Record<string, SessionArtifact[]>;
  lightboxCount: number;
  lightboxOpen: boolean;

  // Batch 7: Projects Workbench, Git Clone, Local Apps, Onboarding, Plugin Catalog/Reviews
  cloneModalOpen: boolean;
  onboardingOpen: boolean;
  localApps: LocalAppInfo[];
  pluginCatalog: PluginCatalogEntry[];
  pluginReviewsById: Record<string, PluginReview>;

  // Batch 9: Remote SSH Hosts, Computer Use Safety, Live Voice, Release Notes
  remoteHosts: RemoteHost[];
  computerPolicy: ComputerUsePolicyState | null;
  liveVoiceOpen: boolean;
  releaseNotesOpen: boolean;

  // Multi-ACP Backends & Review Queue
  backends: AgentBackendStatus[];
  reviewQueueCount: number;
  reviewQueueTab: ReviewQueueTab;

  // UI shell
  mainView: MainView;
  boardTab: "activity" | "usage" | "autofix";
  splitSessionId: string | null;
  splitRatio: number;
  extensionsTab: ExtensionsTab;
  openFloatingWidgets: Record<string, boolean>;
  projectEditorTarget: { mode: "create" } | { mode: "edit"; projectId: string } | null;
  instructionsModalProjectId: string | null | undefined;
  memoryModalProjectId: string | null;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  workPanelOpen: boolean;
  workPanelTab: WorkPanelTab;
  workPanelWidth: number;
  workPanelMaximized: boolean;
  workPanelSelectedFile: string | null;
  workPanelPreviewUrl: string;
  selectedWorkerId: string | null;
  workPanelBySession: Record<string, SessionWorkPanelState>;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  settingsSection: SettingsSectionId;
  composerInsertText: string | null;
  pendingSideChatQuote: { sessionId: string; quote: string; nonce: number } | null;
  sideChatHistoryBySession: Record<string, SideChatMessage[]>;
  sideChatInputBySession: Record<string, string>;
  sideChatQuoteBySession: Record<string, string | null>;
  sideChatLoadingBySession: Record<string, boolean>;
  toasts: ToastItem[];

  // Actions
  bootstrap: () => Promise<void>;
  refreshAuthAndBinary: () => Promise<void>;
  refreshProjectsAndSessions: () => Promise<void>;
  refreshExtensions: () => Promise<void>;
  refreshSkillsForActiveProject: () => Promise<void>;
  openExtensions: (tab?: ExtensionsTab) => void;
  closeExtensions: () => void;
  setExtensionsTab: (tab: ExtensionsTab) => void;
  openProjectsPage: () => void;
  closeProjectsPage: () => void;
  openBoard: (tab?: "activity" | "usage" | "autofix") => void;
  closeBoard: () => void;
  setBoardTab: (tab: "activity" | "usage" | "autofix") => void;
  openReviewQueue: (tab?: ReviewQueueTab) => void;
  closeReviewQueue: () => void;
  setReviewQueueTab: (tab: ReviewQueueTab) => void;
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
  }) => Promise<{ ok: boolean; status?: AgentBackendStatus; installedPath?: string; error?: string }>;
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
  switchSessionBackend: (sessionId: string, backendId: string) => Promise<Session>;
  refreshReviewQueueCount: () => Promise<void>;
  openSplitSession: (sessionId: string) => void;
  closeSplitSession: () => void;
  swapSplitSession: () => void;
  setSplitRatio: (ratio: number) => void;
  setCloneModalOpen: (open: boolean) => void;
  setOnboardingOpen: (open: boolean) => void;
  setLiveVoiceOpen: (open: boolean) => void;
  setReleaseNotesOpen: (open: boolean) => void;
  refreshRemoteHosts: () => Promise<void>;
  refreshComputerPolicy: () => Promise<void>;
  setComputerPolicy: (policy: ComputerUsePolicyState | null) => void;
  refreshLocalApps: (forceRefresh?: boolean) => Promise<void>;
  deleteProject: (projectId: string) => Promise<boolean>;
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
  openScheduled: (taskId?: string | null) => void;
  closeScheduled: () => void;
  setSelectedScheduledTaskId: (taskId: string | null) => void;
  refreshScheduledTasks: () => Promise<void>;
  refreshScheduledRuns: (taskId: string) => Promise<void>;
  openScheduledConversation: (taskId: string, sessionId: string) => Promise<void>;
  returnToScheduledTask: () => void;
  refreshWorktreeStatus: (sessionId: string) => Promise<WorktreeStatus | null>;
  refreshAllWorktreeStatuses: () => Promise<void>;
  openWorktreeMergeModal: (sessionId: string | null) => void;
  openWorktreeDeleteModal: (sessionId: string | null) => void;
  createIsolatedSession: (projectId: string) => Promise<Session | null>;
  refreshWorkers: (parentSessionId: string) => Promise<void>;
  refreshContextCheckpoints: (sessionId: string) => Promise<void>;
  compactSession: (sessionId: string, options?: { focus?: string }) => Promise<void>;
  refreshAuthProfiles: () => Promise<void>;
  refreshQuotaStatus: (backendId?: string) => Promise<void>;
  applyOfficialQuotaSnapshot: (snapshot: OfficialQuotaSnapshot, backendId?: string) => void;
  refreshNotifications: () => Promise<void>;
  setNotificationsOpen: (open: boolean) => void;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  clearNotifications: () => Promise<void>;
  setCloseModalOpen: (open: boolean) => void;
  jumpToSessionBlock: (sessionId: string, blockId?: string) => Promise<void>;
  branchAndEditPrompt: (sessionId: string, blockId: string, newText: string) => Promise<void>;
  regenerateTurn: (
    sessionId: string,
    turnId: string,
    userText: string,
    options?: { modelId?: string },
  ) => Promise<void>;
  exportSession: (sessionId: string, format: "markdown" | "json" | "pdf" | "png") => Promise<void>;
  copySessionRef: (sessionId: string, blockId?: string | null) => Promise<void>;
  copySessionContext: (sessionId: string, blockId?: string | null) => Promise<void>;
  bookmarkedBlockIdsBySession: Record<string, string[]>;
  toggleBookmarkBlock: (sessionId: string, blockId: string) => void;
  terminalOpen: boolean;
  pendingTerminalAttach: { terminalId: string; commandHint?: string | null } | null;
  setTerminalOpen: (open: boolean) => void;
  toggleTerminalOpen: () => void;
  attachTerminalDrawer: (payload: { terminalId: string; commandHint?: string | null }) => void;
  clearPendingTerminalAttach: () => void;
  workPanelFilesSearchFocusNonce: number;
  openWorkspaceContentSearch: () => void;
  rewindRequestNonce: number;
  requestRewindModal: () => void;
  executeLauncherAction: (action: LauncherAction) => Promise<void>;
  toggleFloatingWidget: (widgetId: string, force?: boolean) => void;
  setActivePluginTheme: (themeKey: string | null) => Promise<void>;
  openProjectEditor: (
    target: { mode: "create" } | { mode: "edit"; projectId: string } | null,
  ) => void;
  openInstructionsModal: (projectId: string | null | undefined) => void;
  openMemoryModal: (projectId: string | null) => void;
  selectSession: (sessionId: string, options?: { pushHistory?: boolean }) => Promise<void>;
  createSession: (
    projectId: string | null,
    options?: { reuseEmpty?: boolean; backendId?: string | null },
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
  }) => Promise<void>;
  refreshCustomModes: () => Promise<void>;
  refreshModeRun: (sessionId: string) => Promise<void>;
  refreshTodos: (sessionId: string) => Promise<void>;
  refreshBgTasks: (sessionId: string) => Promise<void>;
  refreshArtifacts: (sessionId: string) => Promise<void>;
  pushLightbox: () => void;
  popLightbox: () => void;
  recordClipboardEntry: (text: string) => void;
  openProjectDialog: () => Promise<void>;
  updateProject: (input: {
    id: string;
    name?: string;
    pinned?: boolean;
    archived?: boolean;
    instructionsEnabled?: boolean;
  }) => Promise<void>;
  revealProjectInFolder: (rootPath: string) => Promise<void>;
  toggleProjectCollapsed: (projectId: string) => void;
  setSessionSort: (sort: SessionSortMode) => void;
  setShowArchivedSessions: (show: boolean) => Promise<void>;
  navigateBack: () => void;
  navigateForward: () => void;
  setTheme: (theme: ThemeMode) => Promise<void>;
  syncSystemTheme: () => void;
  updateConfig: (patch: Partial<AppConfig>) => Promise<void>;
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
  setSelectedWorkerId: (workerId: string | null) => void;
  inspectWorkerInPanel: (workerId: string) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  openSettings: (section?: SettingsSectionId) => void;
  closeSettings: () => void;
  setSettingsSection: (section: SettingsSectionId) => void;
  insertComposerText: (text: string) => void;
  openSideChatWithQuote: (sessionId: string, quote: string) => void;
  clearPendingSideChatQuote: () => void;
  setSideChatInput: (sessionId: string, value: string) => void;
  setSideChatQuote: (sessionId: string, quote: string | null) => void;
  clearSideChatHistory: (sessionId: string) => void;
  sendSideChatQuestion: (sessionId: string, isZh: boolean) => Promise<void>;
  consumeComposerInsertText: () => void;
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
  showToast: (text: string, kind?: "info" | "error" | "success") => void;
  dismissToast: (id: string) => void;
  handleAgentEvent: (event: AcpNormalizedEvent) => void;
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
  refreshActiveTranscript: () => Promise<void>;
  loadOlderTranscriptBlocks: (loadAll?: boolean) => Promise<void>;
  refreshReviewStatus: (sessionId: string, effectivePath: string | null) => Promise<void>;
}

const DEFAULT_CONFIG: AppConfig = {
  theme: "dark",
  locale: "zh-CN",
  defaultPermissionMode: "ask",
  defaultSessionMode: "agent",
  defaultBackendId: "antigravity",
  agentBackends: [],
  agyBinaryOverride: "",
  authMethod: "oauth-personal",
  cachedModels: [],
  cachedBackendModels: {},
  learnedBackendModelOptions: {},
  cachedAccountTier: null,
  cachedOfficialQuota: null,
  cachedBackendOfficialQuotas: {},
  defaultModelId: null,
  defaultThoughtLevel: null,
  orchestratorSettings: {
    plannerBackendId: null,
    plannerModelId: null,
    plannerThoughtLevel: null,
    executorBackendId: null,
    executorModelId: null,
    executorThoughtLevel: null,
  },
  sessionOrchestratorOverrides: {},
  cachedCliModelLabels: [],
  fontScale: 1,
  showThinking: true,
  autoCollapseThinking: true,
  autoTranslateThinking: true,
  enterToSend: true,
  sidebarRunningIndicators: true,
  showScheduledNav: true,
  activePluginThemeId: null,
  prismPalette: "default",
  prismEffects: false,
  prismContextVial: false,
  prismMascot: false,
  closeBehavior: "ask",
  windowBounds: null,
  keybindings: {},
  keepAwake: false,
  preventScreenSleep: false,
  chatMaxWidth: 960,
  enableRadialMenu: false,
  showFollowUpSuggestions: true,
  autoDelegateSubagents: true,
  disabledSubagentIds: [],
  subagentToolsById: {},
  subagentModelsById: {},
  subagentThoughtLevelsById: {},
  clipboardHistory: [],
  onboardingCompleted: false,
  networkProxy: {
    mode: "system",
    url: "",
    bypass: "localhost,127.0.0.1,::1",
  },
  allowInsecureEndpoints: false,
  s3Sync: {
    endpoint: "",
    region: "us-east-1",
    bucket: "",
    prefix: "agy-desktop/",
    accessKeyId: "",
    forcePathStyle: true,
  },
  maxConcurrentWorkers: 4,
  maxConcurrentBgTasks: 4,
  voice: {
    enabled: true,
    language: "zh-CN",
    inputDeviceId: "",
    sttProvider: "local",
    localModelId: "whisper-small",
    sttEndpoint: "",
    sttModel: "whisper-1",
    ttsEnabled: true,
    ttsVoice: "",
    ttsRate: 1.0,
  },
  lanWebUi: {
    enabled: false,
    port: 39393,
    allowRemoteFullAccess: false,
  },
  systemPrompt: {
    preset: "antigravity-native",
    customPrompt: PI_DEFAULT_SYSTEM_PROMPT,
    stripDefaultCustomizations: false,
    dedupeWorkspaceRules: true,
    injectContextFirstTurnOnly: true,
    respectPiSystemFiles: false,
  },
};

let appliedPluginTokenKeys: string[] = [];

interface PendingStreamDelta {
  text: string;
  thinking: string;
  firstAt: number;
  lastAt: number;
}

const pendingStreamDeltas = new Map<string, PendingStreamDelta>();
const workerRefreshSeqByParent = new Map<string, number>();
const contextCheckpointsRefreshSeqBySession = new Map<string, number>();
const modeRunRefreshSeqBySession = new Map<string, number>();
const todosRefreshSeqBySession = new Map<string, number>();
const bgTasksRefreshSeqBySession = new Map<string, number>();
const artifactsRefreshSeqBySession = new Map<string, number>();
const sideChatReqSeqBySession = new Map<string, number>();
const MAX_SIDE_CHAT_HISTORY_PER_SESSION = 30;
let pendingStreamFlushHandle: number | null = null;
let pendingStreamFlushUsesTimeout = false;

function scheduleStreamDeltaFlush(flushFn: () => void): void {
  if (pendingStreamFlushHandle !== null) return;
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    pendingStreamFlushUsesTimeout = false;
    pendingStreamFlushHandle = window.requestAnimationFrame(() => {
      pendingStreamFlushHandle = null;
      flushFn();
    });
  } else {
    pendingStreamFlushUsesTimeout = true;
    pendingStreamFlushHandle = setTimeout(() => {
      pendingStreamFlushHandle = null;
      flushFn();
    }, 16) as unknown as number;
  }
}

function cancelScheduledStreamDeltaFlush(): void {
  if (pendingStreamFlushHandle === null) return;
  if (
    !pendingStreamFlushUsesTimeout &&
    typeof window !== "undefined" &&
    typeof window.cancelAnimationFrame === "function"
  ) {
    window.cancelAnimationFrame(pendingStreamFlushHandle);
  } else {
    clearTimeout(pendingStreamFlushHandle);
  }
  pendingStreamFlushHandle = null;
}

function applyPluginThemeTokens(
  plugins: InstalledPlugin[],
  activePluginThemeId: string | null,
): "dark" | "light" | null {
  const rootStyle = document.documentElement.style;
  for (const key of appliedPluginTokenKeys) {
    rootStyle.removeProperty(key);
  }
  appliedPluginTokenKeys = [];
  if (!activePluginThemeId) return null;

  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    for (const theme of plugin.manifest.contributes.themes) {
      const fullId = `${plugin.manifest.id}:${theme.id}`;
      if (fullId === activePluginThemeId) {
        const applied: string[] = [];
        for (const [k, v] of Object.entries(theme.tokens)) {
          if (k.startsWith("--")) {
            rootStyle.setProperty(k, v);
            applied.push(k);
          }
        }
        appliedPluginTokenKeys = applied;
        if (theme.appearance === "dark" || theme.appearance === "light") {
          const isDark = theme.appearance === "dark";
          document.documentElement.classList.toggle("dark", isDark);
          document.documentElement.dataset.theme = theme.appearance;
          return theme.appearance;
        }
        return null;
      }
    }
  }
  return null;
}

function resolveDark(theme: ThemeMode): boolean {
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  return theme === "dark" || (theme === "system" && prefersDark);
}

function resolvePrismDark(palette: PrismPalette): boolean | null {
  if (palette === "deep-obsidian" || palette === "warm-charcoal") return true;
  if (palette === "light-crystal" || palette === "warm-alabaster") return false;
  return null;
}

function withThemeTransitionSuppression(fn: () => void): void {
  if (typeof document === "undefined" || !document.head) {
    fn();
    return;
  }
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none !important}";
  document.head.appendChild(style);
  try {
    fn();
    void document.body?.offsetHeight;
  } finally {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          style.remove();
        });
      });
    } else {
      style.remove();
    }
  }
}

function applyDocumentTheme(theme: ThemeMode, prismPalette: PrismPalette = "default"): boolean {
  const prismDark = resolvePrismDark(prismPalette);
  const isDark = prismDark !== null ? prismDark : resolveDark(theme);
  if (typeof document === "undefined") return isDark;
  const nextTheme = isDark ? "dark" : "light";
  const prevTheme = document.documentElement.dataset.theme;
  const apply = () => {
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.dataset.theme = nextTheme;
  };
  if (prevTheme !== undefined && prevTheme !== nextTheme) {
    withThemeTransitionSuppression(apply);
  } else {
    apply();
  }
  return isDark;
}

function applyPrismAppearance(palette: PrismPalette, effects: boolean): void {
  if (typeof document === "undefined") return;
  const prevPalette = document.documentElement.dataset.prismPalette;
  const apply = () => {
    document.documentElement.dataset.prismPalette = palette;
    document.documentElement.dataset.prismEffects = effects ? "on" : "off";
  };
  if (prevPalette !== undefined && prevPalette !== palette) {
    withThemeTransitionSuppression(apply);
  } else {
    apply();
  }
}

function applyFontScale(scale: number): void {
  const clamped = Math.min(1.5, Math.max(0.8, Number.isFinite(scale) ? scale : 1));
  document.documentElement.style.setProperty("--font-scale", String(clamped));
}

function persistWorkPanelForSession(
  state: AppState,
  patch: Partial<SessionWorkPanelState>,
): Partial<AppState> {
  const sid = state.activeSessionId;
  const current: SessionWorkPanelState = {
    open: state.workPanelOpen,
    activeTab: state.workPanelTab,
    selectedFile: state.workPanelSelectedFile,
    previewUrl: state.workPanelPreviewUrl,
    maximized: state.workPanelMaximized,
    ...patch,
  };
  return {
    workPanelOpen: current.open,
    workPanelTab: current.activeTab,
    workPanelSelectedFile: current.selectedFile,
    workPanelPreviewUrl: current.previewUrl,
    workPanelMaximized: current.maximized,
    ...(sid
      ? {
          workPanelBySession: {
            ...state.workPanelBySession,
            [sid]: current,
          },
        }
      : {}),
  };
}

const MAX_NAV_HISTORY = 100;

function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

function pushNavHistory(
  history: NavEntry[],
  navIndex: number,
  sessionId: string | null,
): { navHistory: NavEntry[]; navIndex: number } {
  const base = history.slice(0, navIndex + 1);
  const current = base[base.length - 1];
  if (current?.sessionId !== sessionId) {
    base.push({ sessionId });
  }
  const trimmed = base.length > MAX_NAV_HISTORY ? base.slice(base.length - MAX_NAV_HISTORY) : base;
  return {
    navHistory: trimmed,
    navIndex: trimmed.length - 1,
  };
}

let transcriptLoadSeq = 0;
let olderBlocksLoadSeq = 0;
let sessionsListSeq = 0;
let reviewStatusLoadSeq = 0;
let skillsLoadSeq = 0;
let highlightTimerId: ReturnType<typeof setTimeout> | null = null;

function isSessionKnown(state: AppState, sessionId: string): boolean {
  if (state.activeSessionId === sessionId || state.splitSessionId === sessionId) {
    return true;
  }
  if (state.sessions.length === 0) {
    return true;
  }
  return state.sessions.some((item) => item.id === sessionId);
}

const BOOKMARKED_BLOCKS_STORAGE_KEY = "agy-bookmarked-blocks";

function loadBookmarkedBlocks(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(BOOKMARKED_BLOCKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const result: Record<string, string[]> = {};
    for (const [sid, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list)) {
        const clean = list.filter((x): x is string => typeof x === "string" && x.length > 0);
        if (clean.length > 0) result[sid] = clean;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function saveBookmarkedBlocks(map: Record<string, string[]>): void {
  try {
    window.localStorage.setItem(BOOKMARKED_BLOCKS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota failures
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  config: DEFAULT_CONFIG,
  resolvedIsDark: true,
  binaryStatus: null,
  authStatus: null,

  projects: [],
  allProjects: [],
  sessions: [],
  collapsedProjects: {},
  sessionSort: "recent",
  showArchivedSessions: false,

  activeSessionId: null,
  navHistory: [{ sessionId: null }],
  navIndex: 0,

  turns: [],
  blocks: [],
  transcriptHasMoreBlocks: false,
  transcriptTotalBlockCount: 0,
  transcriptOldestSeq: null,
  transcriptLoadingOlder: false,
  planApprovals: [],
  reviewStatus: null,

  runningSessions: {},
  settlingSessions: {},
  compactingSessions: {},
  turnStartedAtBySession: {},
  telemetryBySession: {},
  runtimeStatusBySession: {},
  streamingTextBySession: {},
  streamingThinkingBySession: {},
  streamingToolsBySession: {},
  streamingTimelineBySession: {},
  todoStepsBySession: {},
  pendingPermissionsBySession: {},
  pendingAsksBySession: {},
  queuedPromptsBySession: {},

  draftsBySession: {},
  inputHistoryBySession: {},
  askDraftsByRequestId: {},

  models: [],
  backendModels: {},
  backendAuthFlows: {},
  availableCommands: [
    { name: "new", description: "Start a new session" },
    { name: "plan", description: "Switch to Plan mode and draft an implementation plan" },
    { name: "goal", description: "Run an autonomous Goal-driven workflow" },
    { name: "agent", description: "Switch back to standard Agent mode" },
    { name: "clear", description: "Start a fresh session context" },
  ],
  mcpServers: [],
  skills: [],
  subagents: [],
  plugins: [],

  scheduledTasks: [],
  scheduledRunsByTask: {},
  selectedScheduledTaskId: null,
  scheduledReturnTaskId: null,
  worktreeStatusBySession: {},
  worktreeMergeModalSessionId: null,
  worktreeDeleteModalSessionId: null,

  workersByParent: {},
  workerMetricsByParent: {},
  contextCheckpoints: [],
  authProfiles: [],
  quotaStatus: null,
  quotaStatusByBackend: {},

  notifications: [],
  notificationsOpen: false,
  closeModalOpen: false,
  highlightBlockId: null,

  customModes: [],
  modeRunBySession: {},
  todosBySession: {},
  bgTasksBySession: {},
  artifactsBySession: {},
  lightboxCount: 0,
  lightboxOpen: false,

  cloneModalOpen: false,
  onboardingOpen: false,
  localApps: [],
  pluginCatalog: [],
  pluginReviewsById: {},

  remoteHosts: [],
  computerPolicy: null,
  liveVoiceOpen: false,
  releaseNotesOpen: false,

  backends: [],
  reviewQueueCount: 0,
  reviewQueueTab: "queue",

  mainView: "chat",
  boardTab: "activity",
  splitSessionId: null,
  splitRatio: 0.45,
  extensionsTab: "mcp",
  openFloatingWidgets: {},
  projectEditorTarget: null,
  instructionsModalProjectId: undefined,
  memoryModalProjectId: null,
  sidebarWidth: 275,
  sidebarCollapsed: false,
  workPanelOpen: false,
  workPanelTab: "review",
  workPanelWidth: 360,
  workPanelMaximized: false,
  workPanelSelectedFile: null,
  workPanelPreviewUrl: "",
  selectedWorkerId: null,
  bookmarkedBlockIdsBySession: loadBookmarkedBlocks(),
  terminalOpen: false,
  pendingTerminalAttach: null,
  workPanelFilesSearchFocusNonce: 0,
  rewindRequestNonce: 0,
  workPanelBySession: {},
  commandPaletteOpen: false,
  settingsOpen: false,
  settingsSection: "appearance",
  composerInsertText: null,
  pendingSideChatQuote: null,
  sideChatHistoryBySession: {},
  sideChatInputBySession: {},
  sideChatQuoteBySession: {},
  sideChatLoadingBySession: {},
  toasts: [],

  bootstrap: async () => {
    try {
      const listSeq = ++sessionsListSeq;
      const [config, authStatus, allProjects, sessions] = await Promise.all([
        window.agyDesktop.config.get(),
        window.agyDesktop.auth.getStatus(),
        window.agyDesktop.projects.list(true),
        window.agyDesktop.sessions.list(undefined, false),
      ]);

      const projects = allProjects.filter((p) => !p.archived);
      const resolvedIsDark = applyDocumentTheme(config.theme, config.prismPalette);
      applyPrismAppearance(config.prismPalette, config.prismEffects);
      applyFontScale(config.fontScale);
      void i18n.changeLanguage(config.locale);

      const firstSession = sessions.find((s) => !s.isScheduled && !s.parentSessionId)?.id ?? null;
      set((s) => ({
        initialized: true,
        config,
        resolvedIsDark,
        authStatus,
        ...(listSeq === sessionsListSeq
          ? { projects, allProjects, sessions }
          : {
              projects: s.projects,
              allProjects: s.allProjects,
              sessions: s.sessions,
            }),
        models: config.cachedModels,
        backendModels: config.cachedBackendModels ?? {},
        activeSessionId: firstSession,
        navHistory: [{ sessionId: firstSession }],
        navIndex: 0,
        onboardingOpen: !config.onboardingCompleted,
      }));

      if (firstSession) {
        await get().selectSession(firstSession);
      }

      // Load extensions catalog, scheduled tasks, worktree statuses & auth profiles
      await get().refreshExtensions();
      void get().refreshScheduledTasks();
      void get().refreshAllWorktreeStatuses();
      void get().refreshAuthProfiles();
      void get().refreshQuotaStatus();
      void get().refreshNotifications();
      void get().refreshCustomModes();
      void get().refreshLocalApps();
      void get().refreshRemoteHosts();
      void get().refreshComputerPolicy();
      void get().loadBackends();
      void get().refreshReviewQueueCount();

      // Probe binary lazily in background after initial paint
      void window.agyDesktop.auth
        .getBinaryStatus()
        .then((binaryStatus) => {
          set({ binaryStatus });
        })
        .catch((err) => {
          get().showToast(err instanceof Error ? err.message : String(err), "error");
        });
    } catch (err) {
      set({ initialized: true });
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  refreshExtensions: async () => {
    const state = get();
    const sid = state.activeSessionId;
    const reqSeq = ++skillsLoadSeq;
    const activeSession = state.sessions.find((s) => s.id === sid) ?? null;
    const activeProject = activeSession?.projectId
      ? (state.allProjects.find((p) => p.id === activeSession.projectId) ?? null)
      : null;
    const effectivePath = activeSession?.worktreePath ?? activeProject?.rootPath ?? null;

    const [mcpServers, skills, subagents, plugins, pluginCatalog, pluginReviews] =
      await Promise.all([
        window.agyDesktop.mcp.list().catch(() => []),
        window.agyDesktop.skills.list(effectivePath).catch(() => []),
        window.agyDesktop.subagents.list(effectivePath).catch(() => []),
        window.agyDesktop.plugins.list().catch(() => []),
        window.agyDesktop.plugins.listCatalog().catch(() => []),
        window.agyDesktop.plugins.listReviews().catch(() => []),
      ]);
    const pluginReviewsById: Record<string, PluginReview> = {};
    for (const r of pluginReviews) pluginReviewsById[r.pluginId] = r;

    const currentThemeId = get().config.activePluginThemeId;
    const themeStillInstalled =
      !currentThemeId ||
      plugins.some(
        (p) =>
          p.enabled &&
          p.manifest.contributes.themes.some(
            (th) => `${p.manifest.id}:${th.id}` === currentThemeId,
          ),
      );
    if (currentThemeId && !themeStillInstalled) {
      applyPluginThemeTokens(plugins, null);
      const resolvedIsDark = applyDocumentTheme(get().config.theme, get().config.prismPalette);
      applyPrismAppearance(get().config.prismPalette, get().config.prismEffects);
      set({ resolvedIsDark });
      void get().updateConfig({ activePluginThemeId: null });
    } else {
      const appearance = applyPluginThemeTokens(plugins, currentThemeId);
      if (appearance) {
        set({ resolvedIsDark: appearance === "dark" });
      }
    }

    // Clean up open floating widgets or work panel tabs from disabled/uninstalled plugins
    const validWidgetIds = new Set<string>();
    const validViewTabs = new Set<string>();
    for (const p of plugins) {
      if (!p.enabled) continue;
      for (const w of p.resolvedWidgets) validWidgetIds.add(w.id);
      for (const v of p.resolvedViews) validViewTabs.add(`plugin:${v.id}`);
    }

    set((s) => {
      const nextWidgets: Record<string, boolean> = {};
      for (const [wid, isOpen] of Object.entries(s.openFloatingWidgets)) {
        if (isOpen && validWidgetIds.has(wid)) nextWidgets[wid] = true;
      }
      const nextWorkPanelTab =
        s.workPanelTab.startsWith("plugin:") && !validViewTabs.has(s.workPanelTab)
          ? ("review" as const)
          : s.workPanelTab;
      const projectScopedFresh = reqSeq === skillsLoadSeq && s.activeSessionId === sid;
      return {
        mcpServers,
        ...(projectScopedFresh ? { skills, subagents } : {}),
        plugins,
        pluginCatalog,
        pluginReviewsById,
        openFloatingWidgets: nextWidgets,
        workPanelTab: nextWorkPanelTab,
      };
    });
  },

  refreshSkillsForActiveProject: async () => {
    const state = get();
    const sid = state.activeSessionId;
    const reqSeq = ++skillsLoadSeq;
    const activeSession = state.sessions.find((s) => s.id === sid) ?? null;
    const activeProject = activeSession?.projectId
      ? (state.allProjects.find((p) => p.id === activeSession.projectId) ?? null)
      : null;
    const effectivePath = activeSession?.worktreePath ?? activeProject?.rootPath ?? null;
    const skills = await window.agyDesktop.skills.list(effectivePath).catch(() => []);
    if (reqSeq !== skillsLoadSeq || get().activeSessionId !== sid) return;
    set({ skills });
  },

  openExtensions: (tab) =>
    set((s) => ({
      mainView: "extensions",
      extensionsTab: tab ?? s.extensionsTab,
    })),

  closeExtensions: () => set({ mainView: "chat" }),

  setExtensionsTab: (tab) => set({ extensionsTab: tab }),

  openProjectsPage: () => {
    set({ mainView: "projects" });
    void get().refreshProjectsAndSessions();
    void get().refreshLocalApps();
  },

  closeProjectsPage: () => set({ mainView: "chat" }),

  openBoard: (tab) =>
    set((s) => ({
      mainView: "board",
      boardTab: tab ?? s.boardTab,
    })),

  closeBoard: () => set({ mainView: "chat" }),

  setBoardTab: (tab) => set({ boardTab: tab }),

  openReviewQueue: (tab) => {
    set((s) => ({
      mainView: "review-queue",
      reviewQueueTab: tab ?? s.reviewQueueTab,
    }));
    void get().refreshReviewQueueCount();
  },

  closeReviewQueue: () => set({ mainView: "chat" }),

  setReviewQueueTab: (tab) => set({ reviewQueueTab: tab }),

  loadBackends: async () => {
    try {
      const backends = await window.agyDesktop.backends.list();
      set({ backends });
    } catch {
      // Ignore if backend IPC is not available
    }
  },

  probeBackends: async (id) => {
    try {
      const backends = await window.agyDesktop.backends.probe(id);
      set({ backends });
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
      return false;
    }
  },

  refreshBackendModels: async (backendId) => {
    try {
      const res = await window.agyDesktop.backends.refreshModels(backendId);
      if (backendId === "antigravity") {
        if (res.models.length > 0) {
          set((s) => ({
            models: mergeNormalizedModelCatalog(res.models, s.models),
          }));
        }
      } else if (res.models.length > 0) {
        set((s) => ({
          backendModels: {
            ...s.backendModels,
            [backendId]: mergeNormalizedModelCatalog(
              res.models,
              s.backendModels[backendId] ?? [],
            ),
          },
        }));
      }
      return { ok: true, count: res.models.length };
    } catch (err) {
      return {
        ok: false,
        count: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  saveBackend: async (cfg) => {
    await window.agyDesktop.backends.save(cfg);
    const [backends, config] = await Promise.all([
      window.agyDesktop.backends.list().catch(() => get().backends),
      window.agyDesktop.config.get().catch(() => get().config),
    ]);
    set({ backends, config });
  },

  removeBackend: async (id) => {
    await window.agyDesktop.backends.remove(id);
    const [backends, config] = await Promise.all([
      window.agyDesktop.backends.list().catch(() => get().backends),
      window.agyDesktop.config.get().catch(() => get().config),
    ]);
    set({
      backends,
      config,
      backendModels: config.cachedBackendModels ?? {},
    });
  },

  installBackendBridge: async (id) => {
    try {
      const res = await window.agyDesktop.backends.installBridge(id);
      if (res.ok) {
        const backends = await window.agyDesktop.backends.list().catch(() => get().backends);
        set({ backends });
      }
      return {
        ok: res.ok,
        installedPath: res.installedPath,
        error: res.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  searchAcpRegistry: async (query) => {
    return await window.agyDesktop.backends.searchRegistry(query);
  },

  installAcpRegistryAgent: async (input) => {
    const res = await window.agyDesktop.backends.installRegistryAgent(input);
    if (res.ok) {
      await get().loadBackends();
    }
    return res;
  },

  uninstallAcpRegistryAgent: async (backendId) => {
    const res = await window.agyDesktop.backends.uninstallRegistryAgent(backendId);
    if (res.ok) {
      await get().loadBackends();
    }
    return res;
  },

  startBackendAuth: async (input) => {
    const state = await window.agyDesktop.backends.startAuth(input);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [input.backendId]: state,
      },
    }));
    return state;
  },

  respondBackendUrlAuth: async (input) => {
    const state = await window.agyDesktop.backends.respondUrlAuth(input);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [input.backendId]: state,
      },
    }));
    return state;
  },

  submitBackendAuthCode: async (input) => {
    if (typeof window.agyDesktop.backends.submitAuthCode !== "function") {
      throw new Error("当前主进程尚未重载最新代码，请先点击「立即重启应用生效」。");
    }
    const state = await window.agyDesktop.backends.submitAuthCode(input);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [input.backendId]: state,
      },
    }));
    return state;
  },

  saveBackendAuthCredentials: async (input) => {
    const state = await window.agyDesktop.backends.saveAuthCredentials(input);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [input.backendId]: state,
      },
    }));
    await get().loadBackends();
    return state;
  },

  verifyBackendAuth: async (backendId) => {
    const state = await window.agyDesktop.backends.verifyAuth(backendId);
    set((s) => ({
      backendAuthFlows: {
        ...s.backendAuthFlows,
        [backendId]: state,
      },
    }));
    await get().loadBackends();
    return state;
  },

  cancelBackendAuth: async (backendId) => {
    await window.agyDesktop.backends.cancelAuth(backendId);
    set((s) => {
      const next = { ...s.backendAuthFlows };
      delete next[backendId];
      return { backendAuthFlows: next };
    });
  },

  logoutBackend: async (backendId) => {
    const res = await window.agyDesktop.backends.logout(backendId);
    await get().loadBackends();
    return res;
  },

  listExternalBackendSessions: async (input) => {
    return await window.agyDesktop.backends.listExternalSessions(input);
  },

  importExternalBackendSession: async ({ openSession, ...input }) => {
    const res = await window.agyDesktop.backends.importExternalSession(input);
    if (res.ok && res.session) {
      await get().refreshProjectsAndSessions();
      if (openSession) {
        await get().selectSession(res.session.id);
      }
    }
    return res;
  },

  deleteExternalBackendSession: async (input) => {
    return await window.agyDesktop.backends.deleteExternalSession(input);
  },

  toggleFavoriteBackendModel: async (backendId, modelId) => {
    const state = get();
    const target = state.backends.find((b) => b.id === backendId);
    const persisted = state.config.agentBackends?.find((b) => b.id === backendId);
    const currentFavs = persisted?.favoriteModels ?? target?.favoriteModels ?? [];
    const exists = currentFavs.includes(modelId);
    const nextFavs = exists
      ? currentFavs.filter((id) => id !== modelId)
      : [...currentFavs, modelId];
    const baseConfig: AgentBackendConfig = persisted ?? {
      id: target?.id ?? backendId,
      kind: target?.kind ?? (backendId === "antigravity" ? "antigravity" : "custom-acp"),
      label: target?.label ?? (backendId === "antigravity" ? "Antigravity (Built-in)" : backendId),
      enabled: target?.enabled ?? true,
      command: target?.command ?? null,
      args: target?.args,
      env: target?.env,
      builtin: target?.builtin ?? backendId === "antigravity",
      configured: true,
      accentColor: target?.accentColor ?? null,
      hiddenModels: target?.hiddenModels,
    };
    await get().saveBackend({
      ...baseConfig,
      configured: true,
      favoriteModels: nextFavs,
    });
  },

  toggleHiddenBackendModel: async (backendId, modelId) => {
    const state = get();
    const target = state.backends.find((b) => b.id === backendId);
    const persisted = state.config.agentBackends?.find((b) => b.id === backendId);
    const currentHidden = persisted?.hiddenModels ?? target?.hiddenModels ?? [];
    const exists = currentHidden.includes(modelId);
    const nextHidden = exists
      ? currentHidden.filter((id) => id !== modelId)
      : [...currentHidden, modelId];
    const baseConfig: AgentBackendConfig = persisted ?? {
      id: target?.id ?? backendId,
      kind: target?.kind ?? (backendId === "antigravity" ? "antigravity" : "custom-acp"),
      label: target?.label ?? (backendId === "antigravity" ? "Antigravity (Built-in)" : backendId),
      enabled: target?.enabled ?? true,
      command: target?.command ?? null,
      args: target?.args,
      env: target?.env,
      builtin: target?.builtin ?? backendId === "antigravity",
      configured: true,
      accentColor: target?.accentColor ?? null,
      favoriteModels: target?.favoriteModels,
    };
    await get().saveBackend({
      ...baseConfig,
      configured: true,
      hiddenModels: nextHidden,
    });
  },

  setDefaultBackend: async (id) => {
    const config = await window.agyDesktop.backends.setDefault(id);
    set({ config });
    await get().loadBackends();
  },

  switchSessionBackend: async (sessionId, backendId) => {
    const updated = await window.agyDesktop.sessions.switchBackend({ sessionId, backendId });
    set((s) => ({
      sessions: s.sessions.map((item) => (item.id === updated.id ? updated : item)),
    }));
    return updated;
  },

  refreshReviewQueueCount: async () => {
    try {
      const reviewQueueApi = window.agyDesktop.reviewQueue;
      if (typeof reviewQueueApi.count === "function") {
        const res = await reviewQueueApi.count();
        set({ reviewQueueCount: res.count });
        return;
      }
      const list = await reviewQueueApi.list();
      const count = list.filter(
        (item) => item.status === "ready_for_review" || item.status === "checks_failed",
      ).length;
      set({ reviewQueueCount: count });
    } catch {
      // Ignore if review queue IPC is not available
    }
  },

  openSplitSession: (sessionId) =>
    set((s) => {
      if (!sessionId || sessionId === s.activeSessionId) {
        return { mainView: "chat" };
      }
      return {
        mainView: "chat",
        splitSessionId: sessionId,
      };
    }),

  closeSplitSession: () => set({ splitSessionId: null }),

  swapSplitSession: () => {
    const { activeSessionId, splitSessionId } = get();
    if (!splitSessionId || !activeSessionId || splitSessionId === activeSessionId) return;
    set({ splitSessionId: activeSessionId });
    void get().selectSession(splitSessionId);
  },

  setSplitRatio: (ratio) =>
    set({
      splitRatio: Math.min(0.68, Math.max(0.28, ratio)),
    }),

  setCloneModalOpen: (open) => set({ cloneModalOpen: open }),

  setOnboardingOpen: (open) => set({ onboardingOpen: open }),

  setLiveVoiceOpen: (open) => set({ liveVoiceOpen: open }),

  setReleaseNotesOpen: (open) => set({ releaseNotesOpen: open }),

  refreshRemoteHosts: async () => {
    const remoteHosts = await window.agyDesktop.remoteHosts.list().catch(() => []);
    set({ remoteHosts });
  },

  refreshComputerPolicy: async () => {
    const computerPolicy = await window.agyDesktop.computer.getPolicyState().catch(() => null);
    set({ computerPolicy });
  },
  setComputerPolicy: (computerPolicy) => {
    set({ computerPolicy });
  },

  refreshLocalApps: async (forceRefresh = false) => {
    const localApps = await window.agyDesktop.localApps.list(forceRefresh).catch(() => []);
    set({ localApps });
  },

  deleteProject: async (projectId) => {
    const state = get();
    const hasRunning = state.sessions.some(
      (s) => s.projectId === projectId && state.runningSessions[s.id] === true,
    );
    if (hasRunning) {
      state.showToast(i18n.t("projectsDeleteRunningBlocked"), "error");
      return false;
    }
    try {
      await window.agyDesktop.projects.delete(projectId);
      await get().refreshProjectsAndSessions();
      get().showToast(i18n.t("projectsDeletedToast"), "info");
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
      return false;
    }
  },

  openLocalHtmlInPreview: async (workspacePath, relPath) => {
    try {
      get().setWorkPanelOpen(true, "preview");
      await window.agyDesktop.preview.openLocalHtml(workspacePath, relPath);
      get().showToast(i18n.t("previewLocalHtmlOpened"), "success");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  openPreviewHtmlInWorkPanel: async (input) => {
    try {
      get().setWorkPanelOpen(true, "preview");
      await window.agyDesktop.preview.openPreviewHtml(input);
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  previewDocumentInWorkPanel: async (input) => {
    try {
      const res = await window.agyDesktop.files.previewDocument({
        filePath: input.filePath,
        workspacePath: input.workspacePath ?? null,
        title: input.title,
        isDark: get().resolvedIsDark,
      });
      if (!res.ok) {
        get().showToast(res.error ?? "Failed to preview document", "error");
        return;
      }
      get().setWorkPanelOpen(true, "preview");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  openScheduled: (taskId) => {
    set((s) => ({
      mainView: "scheduled",
      selectedScheduledTaskId: taskId !== undefined ? taskId : s.selectedScheduledTaskId,
    }));
    void get().refreshScheduledTasks();
  },

  closeScheduled: () => set({ mainView: "chat" }),

  setSelectedScheduledTaskId: (taskId) => {
    set({ selectedScheduledTaskId: taskId });
    if (taskId) {
      void get().refreshScheduledRuns(taskId);
    }
  },

  refreshScheduledTasks: async () => {
    const tasks = await window.agyDesktop.scheduled.list().catch(() => []);
    set((s) => ({
      scheduledTasks: tasks,
      selectedScheduledTaskId:
        s.selectedScheduledTaskId && tasks.some((t) => t.id === s.selectedScheduledTaskId)
          ? s.selectedScheduledTaskId
          : (tasks[0]?.id ?? null),
    }));
    const activeTaskId = get().selectedScheduledTaskId;
    if (activeTaskId) {
      void get().refreshScheduledRuns(activeTaskId);
    }
  },

  refreshScheduledRuns: async (taskId) => {
    const runs = await window.agyDesktop.scheduled.listRuns(taskId, 50).catch(() => []);
    set((s) => ({
      scheduledRunsByTask: {
        ...s.scheduledRunsByTask,
        [taskId]: runs,
      },
    }));
  },

  openScheduledConversation: async (taskId, sessionId) => {
    await get().refreshProjectsAndSessions();
    set({ scheduledReturnTaskId: taskId });
    await get().selectSession(sessionId);
  },

  returnToScheduledTask: () => {
    const taskId = get().scheduledReturnTaskId;
    set({
      mainView: "scheduled",
      selectedScheduledTaskId: taskId ?? get().selectedScheduledTaskId,
    });
    void get().refreshScheduledTasks();
  },

  refreshWorktreeStatus: async (sessionId) => {
    const state = get();
    const sess = state.sessions.find((s) => s.id === sessionId);
    if (!sess?.worktreePath || !sess.worktreeBaseBranch || !sess.projectId) return null;
    const proj = state.allProjects.find((p) => p.id === sess.projectId);
    if (!proj) return null;
    const st = await window.agyDesktop.worktree
      .status(proj.rootPath, sess.worktreePath, sess.worktreeBaseBranch)
      .catch(() => null);
    if (st) {
      set((s) => ({
        worktreeStatusBySession: { ...s.worktreeStatusBySession, [sessionId]: st },
      }));
    }
    return st;
  },

  refreshAllWorktreeStatuses: async () => {
    const state = get();
    const wtSessions = state.sessions.filter(
      (s) =>
        s.worktreePath && s.worktreeBaseBranch && s.worktreeStatus !== "cleaned" && s.projectId,
    );
    await Promise.all(wtSessions.map((s) => get().refreshWorktreeStatus(s.id)));
  },

  openWorktreeMergeModal: (sessionId) => set({ worktreeMergeModalSessionId: sessionId }),

  openWorktreeDeleteModal: (sessionId) => set({ worktreeDeleteModalSessionId: sessionId }),

  createIsolatedSession: async (projectId) => {
    const state = get();
    const proj = state.allProjects.find((p) => p.id === projectId);
    if (!proj) return null;
    try {
      const cfg = state.config;
      const targetBackendId = cfg.defaultBackendId ?? "antigravity";
      const isAgyBackend = targetBackendId === "antigravity";
      const createPayload = {
        projectId: proj.id,
        projectPath: proj.rootPath,
        backendId: targetBackendId,
        mode: cfg.defaultSessionMode,
        permissionMode: cfg.defaultPermissionMode,
        modelId:
          isAgyBackend || isCustomOrchestratorModel(cfg.defaultModelId)
            ? cfg.defaultModelId
            : null,
        thoughtLevel: isAgyBackend ? cfg.defaultThoughtLevel : null,
      };
      const res = await window.agyDesktop.worktree.create(createPayload);
      await get().refreshProjectsAndSessions();
      await get().selectSession(res.session.id);
      void get().refreshWorktreeStatus(res.session.id);
      if (res.isDirty) {
        get().showToast(i18n.t("wtDirtyWarningToast"), "info");
      }
      return res.session;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
      return null;
    }
  },

  refreshWorkers: async (parentSessionId) => {
    const seq = (workerRefreshSeqByParent.get(parentSessionId) ?? 0) + 1;
    workerRefreshSeqByParent.set(parentSessionId, seq);
    const [workers, metrics] = await Promise.all([
      window.agyDesktop.orchestrator.listWorkers(parentSessionId).catch(() => []),
      window.agyDesktop.orchestrator.getWorkerMetrics(parentSessionId).catch(() => []),
    ]);
    if (workerRefreshSeqByParent.get(parentSessionId) !== seq) {
      return;
    }
    set((s) => {
      if (!isSessionKnown(s, parentSessionId)) {
        return s;
      }
      let nextRunning = s.runningSessions;
      let nextStarted = s.turnStartedAtBySession;
      let nextStatus = s.runtimeStatusBySession;
      for (const w of workers) {
        const isTerminal =
          w.workerStatus === "completed" ||
          w.workerStatus === "failed" ||
          w.workerStatus === "cancelled";
        if (isTerminal && nextRunning[w.id] === true) {
          pendingStreamDeltas.delete(w.id);
          if (nextRunning === s.runningSessions) {
            nextRunning = { ...s.runningSessions };
          }
          nextRunning[w.id] = false;
          if (nextStarted[w.id] !== undefined) {
            if (nextStarted === s.turnStartedAtBySession) {
              nextStarted = { ...s.turnStartedAtBySession };
            }
            delete nextStarted[w.id];
          }
          if (nextStatus[w.id] !== undefined) {
            if (nextStatus === s.runtimeStatusBySession) {
              nextStatus = { ...s.runtimeStatusBySession };
            }
            delete nextStatus[w.id];
          }
        }
      }
      return {
        workersByParent: { ...s.workersByParent, [parentSessionId]: workers },
        workerMetricsByParent: { ...s.workerMetricsByParent, [parentSessionId]: metrics },
        ...(nextRunning !== s.runningSessions ? { runningSessions: nextRunning } : {}),
        ...(nextStarted !== s.turnStartedAtBySession
          ? { turnStartedAtBySession: nextStarted }
          : {}),
        ...(nextStatus !== s.runtimeStatusBySession ? { runtimeStatusBySession: nextStatus } : {}),
      };
    });
  },

  refreshContextCheckpoints: async (sessionId) => {
    const seq = (contextCheckpointsRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    contextCheckpointsRefreshSeqBySession.set(sessionId, seq);
    const checkpoints = await window.agyDesktop.context.listCheckpoints(sessionId).catch(() => []);
    if (contextCheckpointsRefreshSeqBySession.get(sessionId) !== seq) {
      return;
    }
    set((s) => {
      if (s.activeSessionId !== sessionId || !isSessionKnown(s, sessionId)) {
        return s;
      }
      return { contextCheckpoints: checkpoints };
    });
  },

  compactSession: async (sessionId, options) => {
    if (get().compactingSessions[sessionId]) return;
    set((s) => ({
      compactingSessions: { ...s.compactingSessions, [sessionId]: true },
    }));
    try {
      const { checkpoint, strategy } = await window.agyDesktop.context.compact(sessionId, options);
      set((s) => {
        const prevTel = s.telemetryBySession[sessionId];
        if (!prevTel) return s;
        return {
          telemetryBySession: {
            ...s.telemetryBySession,
            [sessionId]: {
              ...prevTel,
              contextUsed: null,
              lastTurnInputTokens: 0,
              lastTurnOutputTokens: 0,
              lastTurnThinkingTokens: 0,
              lastTurnCachedReadTokens: undefined,
              lastTurnCachedWriteTokens: undefined,
              lastTurnTotalTokens: undefined,
            },
          },
        };
      });
      await get().refreshActiveTranscript();
      await get().refreshContextCheckpoints(sessionId);
      const toastKey = strategy === "llm" ? "compactDoneLlmToast" : "compactDoneFallbackToast";
      get().showToast(
        i18n.t(toastKey, {
          before: checkpoint.estimatedTokensBefore,
          after: checkpoint.estimatedTokensAfter,
        }),
        strategy === "llm" ? "success" : "info",
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      set((s) => {
        if (!s.compactingSessions[sessionId]) return s;
        const next = { ...s.compactingSessions };
        delete next[sessionId];
        return { compactingSessions: next };
      });
    }
  },

  refreshAuthProfiles: async () => {
    const authProfiles = await window.agyDesktop.profiles.list().catch(() => []);
    set({ authProfiles });
  },

  refreshQuotaStatus: async (backendId) => {
    const targetId = backendId?.trim() || "antigravity";
    const status = await window.agyDesktop.auth
      .getQuotaStatus(targetId === "antigravity" ? undefined : { backendId: targetId })
      .catch(() => null);
    if (!status) {
      if (targetId === "antigravity") {
        set({ quotaStatus: null });
      }
      return;
    }
    set((s) => ({
      ...(targetId === "antigravity" ? { quotaStatus: status } : {}),
      quotaStatusByBackend: {
        ...s.quotaStatusByBackend,
        [targetId]: status,
      },
    }));
  },

  applyOfficialQuotaSnapshot: (snapshot, backendId) =>
    set((s) => {
      const targetId = backendId?.trim() || "antigravity";
      const prevScoped =
        s.quotaStatusByBackend[targetId] ?? (targetId === "antigravity" ? s.quotaStatus : null);
      if (!prevScoped) return s;
      const updated: QuotaStatus = {
        ...prevScoped,
        officialQuota: snapshot,
        checkedAt: Date.now(),
      };
      return {
        ...(targetId === "antigravity" ? { quotaStatus: updated } : {}),
        quotaStatusByBackend: {
          ...s.quotaStatusByBackend,
          [targetId]: updated,
        },
      };
    }),

  toggleFloatingWidget: (widgetId, force) =>
    set((s) => ({
      openFloatingWidgets: {
        ...s.openFloatingWidgets,
        [widgetId]: force !== undefined ? force : !s.openFloatingWidgets[widgetId],
      },
    })),

  setActivePluginTheme: async (themeKey) => {
    await get().updateConfig({ activePluginThemeId: themeKey });
    const appearance = applyPluginThemeTokens(get().plugins, themeKey);
    if (appearance) {
      set({ resolvedIsDark: appearance === "dark" });
    } else {
      const resolvedIsDark = applyDocumentTheme(get().config.theme, get().config.prismPalette);
      applyPrismAppearance(get().config.prismPalette, get().config.prismEffects);
      set({ resolvedIsDark });
    }
  },

  openProjectEditor: (target) => set({ projectEditorTarget: target }),

  openInstructionsModal: (projectId) => set({ instructionsModalProjectId: projectId }),

  openMemoryModal: (projectId) => set({ memoryModalProjectId: projectId }),

  refreshAuthAndBinary: async () => {
    const [authStatus, binaryStatus] = await Promise.all([
      window.agyDesktop.auth.getStatus(),
      window.agyDesktop.auth.getBinaryStatus(),
    ]);
    set({ authStatus, binaryStatus });
    void get().refreshQuotaStatus();
  },

  refreshProjectsAndSessions: async () => {
    const listSeq = ++sessionsListSeq;
    const includeArchived = get().showArchivedSessions;
    const [allProjects, sessions] = await Promise.all([
      window.agyDesktop.projects.list(true),
      window.agyDesktop.sessions.list(undefined, includeArchived),
    ]);
    if (listSeq !== sessionsListSeq) return;
    const projects = allProjects.filter((p) => !p.archived);
    set({ projects, allProjects, sessions });
    void get().refreshAllWorktreeStatuses();
  },

  selectSession: async (sessionId, options) => {
    const state = get();
    const reqSeq = ++transcriptLoadSeq;
    olderBlocksLoadSeq += 1;
    reviewStatusLoadSeq += 1;
    const pushHistory = options?.pushHistory ?? true;
    const navPatch = pushHistory ? pushNavHistory(state.navHistory, state.navIndex, sessionId) : {};

    const savedPanel = state.workPanelBySession[sessionId] ?? {
      ...DEFAULT_WORK_PANEL_STATE,
    };

    const keepSessionIds = new Set<string>([sessionId]);
    for (const [sid, active] of Object.entries(state.runningSessions)) {
      if (active) keepSessionIds.add(sid);
    }
    for (const [sid, settling] of Object.entries(state.settlingSessions)) {
      if (settling) keepSessionIds.add(sid);
    }

    set({
      mainView: "chat",
      activeSessionId: sessionId,
      ...navPatch,
      turns: [],
      blocks: [],
      planApprovals: [],
      contextCheckpoints: [],
      transcriptHasMoreBlocks: false,
      transcriptTotalBlockCount: 0,
      transcriptOldestSeq: null,
      transcriptLoadingOlder: false,
      reviewStatus: null,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
      streamingTextBySession: pruneRecordBySession(state.streamingTextBySession, keepSessionIds, 2),
      streamingThinkingBySession: pruneRecordBySession(
        state.streamingThinkingBySession,
        keepSessionIds,
        2,
      ),
      streamingToolsBySession: pruneRecordBySession(
        state.streamingToolsBySession,
        keepSessionIds,
        2,
      ),
      streamingTimelineBySession: pruneRecordBySession(
        state.streamingTimelineBySession,
        keepSessionIds,
        2,
      ),
      artifactsBySession: pruneRecordBySession(state.artifactsBySession, keepSessionIds),
      todosBySession: pruneRecordBySession(state.todosBySession, keepSessionIds),
      bgTasksBySession: pruneRecordBySession(state.bgTasksBySession, keepSessionIds),
      worktreeStatusBySession: pruneRecordBySession(state.worktreeStatusBySession, keepSessionIds),
    });

    const INITIAL_TRANSCRIPT_BLOCK_LIMIT = 120;
    let data: Awaited<ReturnType<typeof window.agyDesktop.sessions.getTranscript>>;
    try {
      data = await window.agyDesktop.sessions.getTranscript(sessionId, {
        limit: INITIAL_TRANSCRIPT_BLOCK_LIMIT,
      });
    } catch (err) {
      if (reqSeq !== transcriptLoadSeq || get().activeSessionId !== sessionId) return;
      const msg = err instanceof Error ? err.message : String(err);
      get().showToast(msg || "Failed to load session transcript", "error");
      return;
    }
    // Guard against stale response if user switched again quickly (including A -> B -> A)
    if (reqSeq !== transcriptLoadSeq || get().activeSessionId !== sessionId) return;

    // Speculatively pre-attach a warm standby ACP process while the user reads or types
    void window.agyDesktop.agent.preattachSession?.(sessionId)?.catch?.(() => {});

    const session = get().sessions.find((s) => s.id === sessionId);
    const proj = session?.projectId
      ? get().allProjects.find((p) => p.id === session.projectId)
      : null;
    const effectivePath = session?.worktreePath ?? proj?.rootPath ?? null;

    // Commit transcript immediately without blocking on git review.status
    set((s) => ({
      turns: data.turns,
      blocks: data.blocks,
      transcriptHasMoreBlocks: Boolean(data.hasMoreBlocks),
      transcriptTotalBlockCount: data.totalBlockCount ?? data.blocks.length,
      transcriptOldestSeq: data.oldestBlockSeq ?? data.blocks[0]?.seq ?? null,
      transcriptLoadingOlder: false,
      planApprovals: data.planApprovals,
      reviewStatus: null,
      pendingPermissionsBySession: {
        ...s.pendingPermissionsBySession,
        [sessionId]: data.pendingPermissions,
      },
      pendingAsksBySession: {
        ...s.pendingAsksBySession,
        [sessionId]: data.pendingAsks,
      },
      queuedPromptsBySession: {
        ...s.queuedPromptsBySession,
        [sessionId]: data.queuedPrompts,
      },
    }));

    if (effectivePath) {
      const reviewSeq = ++reviewStatusLoadSeq;
      void window.agyDesktop.review
        .status(effectivePath)
        .then((reviewStatus) => {
          if (reviewSeq === reviewStatusLoadSeq && get().activeSessionId === sessionId) {
            set({ reviewStatus });
          }
        })
        .catch(() => {});
    }
    if (session?.worktreePath) {
      void get().refreshWorktreeStatus(session.id);
    }
    void get().refreshWorkers(sessionId);
    void get().refreshContextCheckpoints(sessionId);
    void get().refreshSkillsForActiveProject();
    void get().refreshModeRun(sessionId);
    void get().refreshTodos(sessionId);
    void get().refreshBgTasks(sessionId);
    void get().refreshArtifacts(sessionId);
  },

  refreshActiveTranscript: async () => {
    const sid = get().activeSessionId;
    if (!sid) return;
    const reqSeq = ++transcriptLoadSeq;
    const listSeq = ++sessionsListSeq;
    const includeArchived = get().showArchivedSessions;
    const keepPaged = get().transcriptHasMoreBlocks;
    const pageLimit = keepPaged ? Math.max(120, get().blocks.length + 24) : undefined;
    const [data, sessions] = await Promise.all([
      window.agyDesktop.sessions.getTranscript(sid, pageLimit ? { limit: pageLimit } : undefined),
      window.agyDesktop.sessions.list(undefined, includeArchived),
    ]);
    if (reqSeq !== transcriptLoadSeq || get().activeSessionId !== sid) {
      set((s) => {
        const shouldClearSettling = Boolean(s.settlingSessions[sid]) && !s.runningSessions[sid];
        const canUpdateSessions = listSeq === sessionsListSeq;
        if (!shouldClearSettling && !canUpdateSessions) return s;
        return {
          ...(canUpdateSessions ? { sessions } : {}),
          ...(shouldClearSettling
            ? {
                settlingSessions: omitKey(s.settlingSessions, sid),
                streamingTextBySession: { ...s.streamingTextBySession, [sid]: "" },
                streamingThinkingBySession: { ...s.streamingThinkingBySession, [sid]: "" },
                streamingToolsBySession: { ...s.streamingToolsBySession, [sid]: [] },
                streamingTimelineBySession: { ...s.streamingTimelineBySession, [sid]: [] },
              }
            : {}),
        };
      });
      return;
    }
    const session = sessions.find((s) => s.id === sid) ?? get().sessions.find((s) => s.id === sid);
    const proj = session?.projectId
      ? get().allProjects.find((p) => p.id === session.projectId)
      : null;
    const effectivePath = session?.worktreePath ?? proj?.rootPath ?? null;

    set((s) => {
      const shouldClearSettling = Boolean(s.settlingSessions[sid]) && !s.runningSessions[sid];
      return {
        ...(listSeq === sessionsListSeq ? { sessions } : {}),
        turns: data.turns,
        blocks: data.blocks,
        transcriptHasMoreBlocks: Boolean(data.hasMoreBlocks),
        transcriptTotalBlockCount: data.totalBlockCount ?? data.blocks.length,
        transcriptOldestSeq: data.oldestBlockSeq ?? data.blocks[0]?.seq ?? null,
        planApprovals: data.planApprovals,
        pendingPermissionsBySession: {
          ...s.pendingPermissionsBySession,
          [sid]: data.pendingPermissions,
        },
        pendingAsksBySession: {
          ...s.pendingAsksBySession,
          [sid]: data.pendingAsks,
        },
        queuedPromptsBySession: {
          ...s.queuedPromptsBySession,
          [sid]: data.queuedPrompts,
        },
        ...(shouldClearSettling
          ? {
              settlingSessions: omitKey(s.settlingSessions, sid),
              streamingTextBySession: { ...s.streamingTextBySession, [sid]: "" },
              streamingThinkingBySession: { ...s.streamingThinkingBySession, [sid]: "" },
              streamingToolsBySession: { ...s.streamingToolsBySession, [sid]: [] },
              streamingTimelineBySession: { ...s.streamingTimelineBySession, [sid]: [] },
            }
          : {}),
      };
    });

    if (effectivePath) {
      void get().refreshReviewStatus(sid, effectivePath);
    }
    if (session?.worktreePath) {
      void get().refreshWorktreeStatus(session.id);
    }
  },

  refreshReviewStatus: async (sessionId, effectivePath) => {
    const reviewSeq = ++reviewStatusLoadSeq;
    if (!effectivePath) {
      if (get().activeSessionId === sessionId) {
        set({ reviewStatus: null });
      }
      return;
    }
    const reviewStatus = await window.agyDesktop.review.status(effectivePath).catch(() => null);
    if (reviewSeq === reviewStatusLoadSeq && get().activeSessionId === sessionId && reviewStatus) {
      set({ reviewStatus });
    }
  },

  loadOlderTranscriptBlocks: async (loadAll = false) => {
    const sid = get().activeSessionId;
    if (!sid || get().transcriptLoadingOlder || !get().transcriptHasMoreBlocks) return;
    const oldestSeq = get().transcriptOldestSeq;
    if (!loadAll && oldestSeq === null) return;
    const olderSeq = ++olderBlocksLoadSeq;

    set({ transcriptLoadingOlder: true });
    try {
      if (loadAll) {
        const full = await window.agyDesktop.sessions.getTranscript(sid);
        if (olderSeq !== olderBlocksLoadSeq || get().activeSessionId !== sid) return;
        set((s) => {
          const seen = new Set(full.blocks.map((b) => b.id));
          const trailingOptimistic = s.blocks.filter(
            (b) =>
              !seen.has(b.id) &&
              Boolean((b.payload as Record<string, unknown> | undefined)?.optimistic),
          );
          const mergedBlocks =
            trailingOptimistic.length > 0 ? [...full.blocks, ...trailingOptimistic] : full.blocks;
          return {
            turns: full.turns,
            blocks: mergedBlocks,
            transcriptHasMoreBlocks: false,
            transcriptTotalBlockCount: full.blocks.length,
            transcriptOldestSeq: full.blocks[0]?.seq ?? null,
            transcriptLoadingOlder: false,
          };
        });
        return;
      }

      const page = await window.agyDesktop.sessions.loadOlderBlocks(sid, oldestSeq as number, 120);
      if (olderSeq !== olderBlocksLoadSeq || get().activeSessionId !== sid) return;
      set((s) => {
        const seen = new Set(s.blocks.map((b) => b.id));
        const prepended = page.blocks.filter((b) => !seen.has(b.id));
        const merged = prepended.length > 0 ? [...prepended, ...s.blocks] : s.blocks;
        return {
          blocks: merged,
          transcriptHasMoreBlocks: page.hasMore,
          transcriptTotalBlockCount: page.totalCount,
          transcriptOldestSeq: page.oldestSeq ?? merged[0]?.seq ?? null,
          transcriptLoadingOlder: false,
        };
      });
    } catch {
      if (olderSeq === olderBlocksLoadSeq && get().activeSessionId === sid) {
        set({ transcriptLoadingOlder: false });
      }
    }
  },

  createSession: async (projectId, options) => {
    const reuseEmpty = options?.reuseEmpty ?? true;
    const resolvedBackendId = options?.backendId ?? get().config.defaultBackendId ?? "antigravity";
    if (reuseEmpty) {
      const candidates = get()
        .sessions.filter(
          (s) =>
            !s.archived &&
            !s.isScheduled &&
            !s.parentSessionId &&
            !s.worktreePath &&
            s.projectId === projectId &&
            s.title === "New Session" &&
            !get().runningSessions[s.id] &&
            (s.backendId ?? get().config.defaultBackendId ?? "antigravity") === resolvedBackendId,
        )
        .sort((a, b) => b.updatedAt - a.updatedAt);

      const latest = candidates[0];
      if (latest) {
        const transcript = await window.agyDesktop.sessions
          .getTranscript(latest.id)
          .catch(() => null);
        if (transcript && transcript.blocks.length === 0 && transcript.turns.length === 0) {
          await get().selectSession(latest.id);
          return latest;
        }
      }
    }

    const cfg = get().config;
    const isAgyBackend = resolvedBackendId === "antigravity";
    const created = await window.agyDesktop.sessions.create({
      projectId,
      mode: cfg.defaultSessionMode,
      permissionMode: cfg.defaultPermissionMode,
      modelId:
        isAgyBackend || isCustomOrchestratorModel(cfg.defaultModelId)
          ? cfg.defaultModelId
          : null,
      thoughtLevel: isAgyBackend ? cfg.defaultThoughtLevel : null,
      backendId: resolvedBackendId,
    });
    await get().refreshProjectsAndSessions();
    await get().selectSession(created.id);
    return created;
  },

  deleteSession: async (sessionId) => {
    await window.agyDesktop.sessions.delete(sessionId);
    sessionsListSeq += 1;
    pendingStreamDeltas.delete(sessionId);
    workerRefreshSeqByParent.delete(sessionId);
    contextCheckpointsRefreshSeqBySession.delete(sessionId);
    modeRunRefreshSeqBySession.delete(sessionId);
    todosRefreshSeqBySession.delete(sessionId);
    bgTasksRefreshSeqBySession.delete(sessionId);
    artifactsRefreshSeqBySession.delete(sessionId);
    sideChatReqSeqBySession.delete(sessionId);
    if (pendingStreamDeltas.size === 0) {
      cancelScheduledStreamDeltaFlush();
    }
    set((s) => {
      let nextAskDrafts = s.askDraftsByRequestId;
      const pendingAsks = s.pendingAsksBySession[sessionId];
      if (pendingAsks && pendingAsks.length > 0) {
        nextAskDrafts = { ...s.askDraftsByRequestId };
        for (const ask of pendingAsks) {
          delete nextAskDrafts[ask.requestId];
        }
      }

      const nextBookmarks = omitKey(s.bookmarkedBlockIdsBySession, sessionId);
      if (nextBookmarks !== s.bookmarkedBlockIdsBySession) {
        saveBookmarkedBlocks(nextBookmarks);
      }

      let removedAtOrBeforeIndex = 0;
      const filteredHistory: NavEntry[] = [];
      for (let i = 0; i < s.navHistory.length; i += 1) {
        const entry = s.navHistory[i];
        if (!entry || entry.sessionId === sessionId) {
          if (i <= s.navIndex) removedAtOrBeforeIndex += 1;
          continue;
        }
        filteredHistory.push(entry);
      }
      const nextNavHistory = filteredHistory.length > 0 ? filteredHistory : [{ sessionId: null }];
      const nextNavIndex = Math.max(
        0,
        Math.min(nextNavHistory.length - 1, s.navIndex - removedAtOrBeforeIndex),
      );

      return {
        sessions: s.sessions.filter((item) => item.id !== sessionId),
        splitSessionId: s.splitSessionId === sessionId ? null : s.splitSessionId,
        navHistory: nextNavHistory,
        navIndex: nextNavIndex,
        runningSessions: omitKey(s.runningSessions, sessionId),
        settlingSessions: omitKey(s.settlingSessions, sessionId),
        compactingSessions: omitKey(s.compactingSessions, sessionId),
        bookmarkedBlockIdsBySession: nextBookmarks,
        pendingSideChatQuote:
          s.pendingSideChatQuote?.sessionId === sessionId ? null : s.pendingSideChatQuote,
        sideChatHistoryBySession: omitKey(s.sideChatHistoryBySession, sessionId),
        sideChatInputBySession: omitKey(s.sideChatInputBySession, sessionId),
        sideChatQuoteBySession: omitKey(s.sideChatQuoteBySession, sessionId),
        sideChatLoadingBySession: omitKey(s.sideChatLoadingBySession, sessionId),
        turnStartedAtBySession: omitKey(s.turnStartedAtBySession, sessionId),
        telemetryBySession: omitKey(s.telemetryBySession, sessionId),
        runtimeStatusBySession: omitKey(s.runtimeStatusBySession, sessionId),
        streamingTextBySession: omitKey(s.streamingTextBySession, sessionId),
        streamingThinkingBySession: omitKey(s.streamingThinkingBySession, sessionId),
        streamingToolsBySession: omitKey(s.streamingToolsBySession, sessionId),
        streamingTimelineBySession: omitKey(s.streamingTimelineBySession, sessionId),
        todoStepsBySession: omitKey(s.todoStepsBySession, sessionId),
        pendingPermissionsBySession: omitKey(s.pendingPermissionsBySession, sessionId),
        pendingAsksBySession: omitKey(s.pendingAsksBySession, sessionId),
        queuedPromptsBySession: omitKey(s.queuedPromptsBySession, sessionId),
        draftsBySession: omitKey(s.draftsBySession, sessionId),
        inputHistoryBySession: omitKey(s.inputHistoryBySession, sessionId),
        askDraftsByRequestId: nextAskDrafts,
        worktreeStatusBySession: omitKey(s.worktreeStatusBySession, sessionId),
        workersByParent: omitKey(s.workersByParent, sessionId),
        workerMetricsByParent: omitKey(s.workerMetricsByParent, sessionId),
        modeRunBySession: omitKey(s.modeRunBySession, sessionId),
        todosBySession: omitKey(s.todosBySession, sessionId),
        bgTasksBySession: omitKey(s.bgTasksBySession, sessionId),
        artifactsBySession: omitKey(s.artifactsBySession, sessionId),
        workPanelBySession: omitKey(s.workPanelBySession, sessionId),
      };
    });
    await get().refreshProjectsAndSessions();
    if (get().activeSessionId === sessionId) {
      const next = get().sessions.find((s) => !s.isScheduled && !s.parentSessionId)?.id ?? null;
      if (next) {
        await get().selectSession(next);
      } else {
        transcriptLoadSeq += 1;
        olderBlocksLoadSeq += 1;
        reviewStatusLoadSeq += 1;
        set({
          activeSessionId: null,
          turns: [],
          blocks: [],
          transcriptHasMoreBlocks: false,
          transcriptTotalBlockCount: 0,
          transcriptOldestSeq: null,
          transcriptLoadingOlder: false,
          planApprovals: [],
          reviewStatus: null,
          contextCheckpoints: [],
        });
      }
    }
  },

  forkSession: async (sessionId) => {
    if (get().runningSessions[sessionId]) return null;
    const forked = await window.agyDesktop.sessions.fork(sessionId);
    await get().refreshProjectsAndSessions();
    await get().selectSession(forked.id);
    get().showToast(i18n.t("sessionForked"), "success");
    return forked;
  },

  updateSession: async (patch) => {
    const updated = await window.agyDesktop.sessions.update(patch);
    const includeArchived = get().showArchivedSessions;
    set((s) => {
      let nextSessions = s.sessions.map((item) => (item.id === updated.id ? updated : item));
      if (!includeArchived && updated.archived) {
        nextSessions = nextSessions.filter((item) => item.id !== updated.id);
      }
      return { sessions: nextSessions };
    });
    if (!includeArchived && updated.archived && get().activeSessionId === updated.id) {
      const next = get().sessions.find((s) => !s.isScheduled && !s.parentSessionId)?.id ?? null;
      if (next) {
        await get().selectSession(next);
      } else {
        reviewStatusLoadSeq += 1;
        set({
          activeSessionId: null,
          turns: [],
          blocks: [],
          planApprovals: [],
          reviewStatus: null,
          contextCheckpoints: [],
        });
      }
    }
  },

  openProjectDialog: async () => {
    const proj = await window.agyDesktop.projects.pickAndOpen();
    if (!proj) return;
    await get().refreshProjectsAndSessions();
    await get().createSession(proj.id, { reuseEmpty: true });
  },

  updateProject: async (input) => {
    await window.agyDesktop.projects.update(input);
    await get().refreshProjectsAndSessions();
  },

  revealProjectInFolder: async (rootPath) => {
    await window.agyDesktop.projects.revealInFolder(rootPath);
  },

  toggleProjectCollapsed: (projectId) => {
    set((s) => ({
      collapsedProjects: {
        ...s.collapsedProjects,
        [projectId]: !s.collapsedProjects[projectId],
      },
    }));
  },

  setSessionSort: (sort) => set({ sessionSort: sort }),

  setShowArchivedSessions: async (show) => {
    set({ showArchivedSessions: show });
    await get().refreshProjectsAndSessions();
  },

  navigateBack: () => {
    const { navIndex, navHistory } = get();
    if (navIndex <= 0) return;
    const target = navHistory[navIndex - 1];
    if (!target) return;
    if (target.sessionId) {
      set({ navIndex: navIndex - 1 });
      void get().selectSession(target.sessionId, { pushHistory: false });
      return;
    }
    transcriptLoadSeq += 1;
    olderBlocksLoadSeq += 1;
    reviewStatusLoadSeq += 1;
    const savedPanel = { ...DEFAULT_WORK_PANEL_STATE };
    set({
      mainView: "chat",
      navIndex: navIndex - 1,
      activeSessionId: null,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
      turns: [],
      blocks: [],
      transcriptHasMoreBlocks: false,
      transcriptTotalBlockCount: 0,
      transcriptOldestSeq: null,
      transcriptLoadingOlder: false,
      planApprovals: [],
      reviewStatus: null,
      contextCheckpoints: [],
    });
  },

  navigateForward: () => {
    const { navIndex, navHistory } = get();
    if (navIndex >= navHistory.length - 1) return;
    const target = navHistory[navIndex + 1];
    if (!target) return;
    if (target.sessionId) {
      set({ navIndex: navIndex + 1 });
      void get().selectSession(target.sessionId, { pushHistory: false });
      return;
    }
    transcriptLoadSeq += 1;
    olderBlocksLoadSeq += 1;
    reviewStatusLoadSeq += 1;
    const savedPanel = { ...DEFAULT_WORK_PANEL_STATE };
    set({
      mainView: "chat",
      navIndex: navIndex + 1,
      activeSessionId: null,
      workPanelOpen: savedPanel.open,
      workPanelTab: savedPanel.activeTab,
      workPanelSelectedFile: savedPanel.selectedFile,
      workPanelPreviewUrl: savedPanel.previewUrl,
      workPanelMaximized: savedPanel.maximized,
      turns: [],
      blocks: [],
      transcriptHasMoreBlocks: false,
      transcriptTotalBlockCount: 0,
      transcriptOldestSeq: null,
      transcriptLoadingOlder: false,
      planApprovals: [],
      reviewStatus: null,
      contextCheckpoints: [],
    });
  },

  setTheme: async (theme) => {
    // Clear any active plugin theme inline token overrides so Light/Dark/System always applies cleanly
    const hadPluginTheme = Boolean(get().config.activePluginThemeId);
    const currentPalette = get().config.prismPalette;
    const isFixedPolarityPrism = resolvePrismDark(currentPalette) !== null;
    const effectivePalette: PrismPalette = isFixedPolarityPrism ? "default" : currentPalette;
    applyPluginThemeTokens([], null);
    const resolvedIsDark = applyDocumentTheme(theme, effectivePalette);
    if (isFixedPolarityPrism) {
      applyPrismAppearance("default", get().config.prismEffects);
    }
    await window.agyDesktop.config.setTheme(theme);
    if (hadPluginTheme || isFixedPolarityPrism) {
      await window.agyDesktop.config
        .update({
          ...(hadPluginTheme ? { activePluginThemeId: null } : {}),
          ...(isFixedPolarityPrism ? { prismPalette: "default" } : {}),
        })
        .catch(() => {});
    }
    set((s) => ({
      config: {
        ...s.config,
        theme,
        activePluginThemeId: null,
        ...(isFixedPolarityPrism ? { prismPalette: "default" } : {}),
      },
      resolvedIsDark,
    }));
  },

  syncSystemTheme: () => {
    const cfg = get().config;
    if (cfg.theme === "system" && resolvePrismDark(cfg.prismPalette) === null) {
      const resolvedIsDark = applyDocumentTheme("system", cfg.prismPalette);
      set({ resolvedIsDark });
    }
  },

  updateConfig: async (patch) => {
    const updated = await window.agyDesktop.config.update(patch);
    const merged: AppConfig = {
      ...get().config,
      ...updated,
      ...(patch.systemPrompt !== undefined && !updated.systemPrompt
        ? { systemPrompt: patch.systemPrompt }
        : {}),
    };
    let resolvedIsDark = get().resolvedIsDark;
    if (patch.prismPalette !== undefined && patch.prismPalette !== "default") {
      applyPluginThemeTokens([], null);
    }
    if (patch.theme !== undefined || patch.prismPalette !== undefined) {
      resolvedIsDark = applyDocumentTheme(merged.theme, merged.prismPalette);
    }
    if (patch.prismPalette !== undefined || patch.prismEffects !== undefined) {
      applyPrismAppearance(merged.prismPalette, merged.prismEffects);
    }
    if (patch.fontScale !== undefined) applyFontScale(merged.fontScale);
    if (patch.locale) void i18n.changeLanguage(patch.locale);
    set({
      config: merged,
      resolvedIsDark,
      models: merged.cachedModels.length > 0 ? merged.cachedModels : get().models,
    });
  },

  setSidebarWidth: (width) => {
    if (width < 160) {
      set({ sidebarCollapsed: true });
    } else {
      set({ sidebarCollapsed: false, sidebarWidth: Math.min(520, Math.max(240, width)) });
    }
  },

  resetSidebarWidth: () => set({ sidebarCollapsed: false, sidebarWidth: 275 }),

  toggleSidebarCollapsed: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setWorkPanelOpen: (open, tab) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, {
        open,
        activeTab: tab ?? s.workPanelTab,
        maximized: open ? s.workPanelMaximized : false,
      }),
    })),

  setWorkPanelTab: (tab) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, { open: true, activeTab: tab }),
    })),

  setWorkPanelWidth: (width) => {
    const state = get();
    const minMainWidth = 340;
    const currentSidebar = state.sidebarCollapsed ? 48 : state.sidebarWidth;
    const availableForPanel = window.innerWidth - currentSidebar - minMainWidth;
    let collapseSidebar = state.sidebarCollapsed;
    let maxPanel = Math.max(300, availableForPanel);

    if (width > availableForPanel && !state.sidebarCollapsed) {
      const availableCollapsed = window.innerWidth - 48 - minMainWidth;
      if (width > maxPanel) {
        collapseSidebar = true;
        maxPanel = Math.max(300, availableCollapsed);
      }
    }

    const clamped = Math.min(maxPanel, Math.max(300, width));
    set({ workPanelWidth: clamped, sidebarCollapsed: collapseSidebar });
  },

  resetWorkPanelWidth: () => set({ workPanelWidth: 360 }),

  setWorkPanelMaximized: (maximized) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, { open: true, maximized }),
    })),

  setWorkPanelSelectedFile: (relPath) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, { selectedFile: relPath }),
    })),

  setWorkPanelPreviewUrl: (url) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, { previewUrl: url }),
    })),

  openFileInWorkPanel: (relPath) =>
    set((s) => ({
      ...persistWorkPanelForSession(s, {
        open: true,
        activeTab: "files",
        selectedFile: relPath,
      }),
    })),

  setSelectedWorkerId: (workerId) => set({ selectedWorkerId: workerId }),

  inspectWorkerInPanel: (workerId) =>
    set((s) => ({
      selectedWorkerId: workerId,
      ...persistWorkPanelForSession(s, {
        open: true,
        activeTab: "workers",
      }),
    })),

  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  openSettings: (section) =>
    set((s) => ({
      settingsOpen: true,
      settingsSection: section ?? s.settingsSection,
    })),

  closeSettings: () => set({ settingsOpen: false }),

  setSettingsSection: (section) => set({ settingsSection: section }),

  insertComposerText: (text) => set({ composerInsertText: text }),

  openSideChatWithQuote: (sessionId, quote) =>
    set((s) => {
      const nextNonce = (s.pendingSideChatQuote?.nonce ?? 0) + 1;
      const nextPanels = {
        ...s.workPanelBySession,
        [sessionId]: {
          ...(s.workPanelBySession[sessionId] ?? DEFAULT_WORK_PANEL_STATE),
          open: true,
          activeTab: "side-chat" as WorkPanelTab,
        },
      };
      return {
        workPanelOpen: true,
        workPanelTab: "side-chat",
        workPanelBySession: nextPanels,
        pendingSideChatQuote: { sessionId, quote, nonce: nextNonce },
      };
    }),

  clearPendingSideChatQuote: () => set({ pendingSideChatQuote: null }),

  setSideChatInput: (sessionId, value) =>
    set((s) => ({
      sideChatInputBySession: { ...s.sideChatInputBySession, [sessionId]: value },
    })),

  setSideChatQuote: (sessionId, quote) =>
    set((s) => ({
      sideChatQuoteBySession: { ...s.sideChatQuoteBySession, [sessionId]: quote },
    })),

  clearSideChatHistory: (sessionId) => {
    const nextSeq = (sideChatReqSeqBySession.get(sessionId) ?? 0) + 1;
    sideChatReqSeqBySession.set(sessionId, nextSeq);
    set((s) => ({
      sideChatHistoryBySession: omitKey(s.sideChatHistoryBySession, sessionId),
      sideChatLoadingBySession: { ...s.sideChatLoadingBySession, [sessionId]: false },
    }));
  },

  sendSideChatQuestion: async (sessionId, isZh) => {
    const state = get();
    const q = (state.sideChatInputBySession[sessionId] ?? "").trim();
    if (!q || state.sideChatLoadingBySession[sessionId]) return;
    const reqSeq = (sideChatReqSeqBySession.get(sessionId) ?? 0) + 1;
    sideChatReqSeqBySession.set(sessionId, reqSeq);
    const quoteToSend = state.sideChatQuoteBySession[sessionId] ?? null;
    const priorHistory = (state.sideChatHistoryBySession[sessionId] ?? [])
      .filter((m) => !m.error)
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));

    const userMsg: SideChatMessage = {
      id: `sc-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      text: q,
      quote: quoteToSend,
    };

    set((s) => ({
      sideChatHistoryBySession: {
        ...s.sideChatHistoryBySession,
        [sessionId]: [...(s.sideChatHistoryBySession[sessionId] ?? []), userMsg].slice(
          -MAX_SIDE_CHAT_HISTORY_PER_SESSION,
        ),
      },
      sideChatInputBySession: { ...s.sideChatInputBySession, [sessionId]: "" },
      sideChatQuoteBySession: { ...s.sideChatQuoteBySession, [sessionId]: null },
      sideChatLoadingBySession: { ...s.sideChatLoadingBySession, [sessionId]: true },
    }));

    try {
      const res = await window.agyDesktop.sessions.askSideChat({
        sessionId,
        question: q,
        quote: quoteToSend,
        history: priorHistory,
      });
      if (sideChatReqSeqBySession.get(sessionId) !== reqSeq) return;
      const assistantMsg: SideChatMessage = {
        id: `sc-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: "assistant",
        text: res.ok
          ? res.answer || (isZh ? "（未返回有效内容）" : "(Empty response)")
          : res.error || (isZh ? "侧边追问失败，请重试。" : "Side chat request failed."),
        modelId: res.modelId,
        error: !res.ok,
      };
      set((s) => {
        if (!isSessionKnown(s, sessionId)) return s;
        return {
          sideChatHistoryBySession: {
            ...s.sideChatHistoryBySession,
            [sessionId]: [...(s.sideChatHistoryBySession[sessionId] ?? []), assistantMsg].slice(
              -MAX_SIDE_CHAT_HISTORY_PER_SESSION,
            ),
          },
          sideChatLoadingBySession: { ...s.sideChatLoadingBySession, [sessionId]: false },
        };
      });
    } catch (err) {
      if (sideChatReqSeqBySession.get(sessionId) !== reqSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      set((s) => {
        if (!isSessionKnown(s, sessionId)) return s;
        return {
          sideChatHistoryBySession: {
            ...s.sideChatHistoryBySession,
            [sessionId]: [
              ...(s.sideChatHistoryBySession[sessionId] ?? []),
              {
                id: `sc-e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                role: "assistant" as const,
                text: msg,
                error: true,
              },
            ].slice(-MAX_SIDE_CHAT_HISTORY_PER_SESSION),
          },
          sideChatLoadingBySession: { ...s.sideChatLoadingBySession, [sessionId]: false },
        };
      });
    }
  },

  consumeComposerInsertText: () => set({ composerInsertText: null }),

  setSessionDraft: (sessionId, patch) =>
    set((s) => {
      const prev = s.draftsBySession[sessionId] ?? { text: "", attachments: [] };
      return {
        draftsBySession: {
          ...s.draftsBySession,
          [sessionId]: { ...prev, ...patch },
        },
      };
    }),

  attachImageToActiveDraft: (attachment) =>
    set((s) => {
      const sid = s.activeSessionId;
      if (!sid) return s;
      const prev = s.draftsBySession[sid] ?? { text: "", attachments: [] };
      const exists = prev.attachments.some((a) => a.path && a.path === attachment.path);
      if (exists) return s;
      return {
        draftsBySession: {
          ...s.draftsBySession,
          [sid]: { ...prev, attachments: [...prev.attachments, attachment] },
        },
      };
    }),

  clearSessionDraft: (sessionId) =>
    set((s) => ({
      draftsBySession: {
        ...s.draftsBySession,
        [sessionId]: { text: "", attachments: [] },
      },
    })),

  beginOptimisticSend: (sessionId, text, attachments) => {
    pendingStreamDeltas.delete(sessionId);
    if (pendingStreamDeltas.size === 0) {
      cancelScheduledStreamDeltaFlush();
    }
    const now = Date.now();
    const tempBlockId = `optimistic-${now}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => {
      const prevTel = s.telemetryBySession[sessionId] ?? createEmptySessionTelemetry();
      const nextBlocks =
        s.activeSessionId === sessionId
          ? [
              ...s.blocks,
              {
                id: tempBlockId,
                sessionId,
                turnId: null,
                role: "user" as const,
                kind: "text" as const,
                payload: { text, attachments, optimistic: true },
                seq: (s.blocks[s.blocks.length - 1]?.seq ?? 0) + 1,
                createdAt: now,
              },
            ]
          : s.blocks;
      return {
        blocks: nextBlocks,
        runningSessions: { ...s.runningSessions, [sessionId]: true },
        settlingSessions: omitKey(s.settlingSessions, sessionId),
        turnStartedAtBySession: { ...s.turnStartedAtBySession, [sessionId]: now },
        runtimeStatusBySession: {
          ...s.runtimeStatusBySession,
          [sessionId]: { status: "preparing" },
        },
        streamingTextBySession: { ...s.streamingTextBySession, [sessionId]: "" },
        streamingThinkingBySession: { ...s.streamingThinkingBySession, [sessionId]: "" },
        streamingToolsBySession: { ...s.streamingToolsBySession, [sessionId]: [] },
        streamingTimelineBySession: { ...s.streamingTimelineBySession, [sessionId]: [] },
        telemetryBySession: {
          ...s.telemetryBySession,
          [sessionId]: {
            ...prevTel,
            activeTurnStartedAt: now,
            activeFirstTokenAt: null,
            activeLastTokenAt: null,
            activeLiveOutputChars: 0,
            activeLiveThinkingChars: 0,
            activeToolStarts: {},
            activeToolWindowStartedAt: null,
            activeToolElapsedMs: 0,
            activeNetworkElapsedMs: 0,
            activePostToolWaitStartedAt: null,
            activeTurnOutputTokens: 0,
            activeTurnThinkingTokens: 0,
          },
        },
      };
    });
    return tempBlockId;
  },

  rollbackOptimisticSend: (sessionId, tempBlockId, options) =>
    set((s) => {
      if (options?.keepRunning) {
        return {
          blocks: s.blocks.filter((b) => b.id !== tempBlockId),
        };
      }
      const nextStarted = { ...s.turnStartedAtBySession };
      delete nextStarted[sessionId];
      const nextStatus = { ...s.runtimeStatusBySession };
      delete nextStatus[sessionId];
      const prevTel = s.telemetryBySession[sessionId];
      return {
        blocks: s.blocks.filter((b) => b.id !== tempBlockId),
        runningSessions: { ...s.runningSessions, [sessionId]: false },
        turnStartedAtBySession: nextStarted,
        runtimeStatusBySession: nextStatus,
        ...(prevTel
          ? {
              telemetryBySession: {
                ...s.telemetryBySession,
                [sessionId]: {
                  ...prevTel,
                  activeTurnStartedAt: null,
                  activeFirstTokenAt: null,
                  activeLastTokenAt: null,
                  activeToolStarts: {},
                  activeToolWindowStartedAt: null,
                  activeToolElapsedMs: 0,
                  activeNetworkElapsedMs: 0,
                  activePostToolWaitStartedAt: null,
                  activeTurnOutputTokens: 0,
                  activeTurnThinkingTokens: 0,
                },
              },
            }
          : {}),
      };
    }),

  resetLiveStreamSegment: (sessionId) => {
    pendingStreamDeltas.delete(sessionId);
    set((s) => ({
      streamingTextBySession: { ...s.streamingTextBySession, [sessionId]: "" },
      streamingThinkingBySession: { ...s.streamingThinkingBySession, [sessionId]: "" },
      streamingToolsBySession: { ...s.streamingToolsBySession, [sessionId]: [] },
      streamingTimelineBySession: { ...s.streamingTimelineBySession, [sessionId]: [] },
    }));
  },

  pushInputHistory: (sessionId, text) =>
    set((s) => {
      const trimmed = text.trim();
      if (!trimmed) return s;
      const prev = s.inputHistoryBySession[sessionId] ?? [];
      if (prev[prev.length - 1] === trimmed) return s;
      return {
        inputHistoryBySession: {
          ...s.inputHistoryBySession,
          [sessionId]: [...prev.slice(-49), trimmed],
        },
      };
    }),

  setAskDraft: (requestId, patch) =>
    set((s) => {
      const prev = s.askDraftsByRequestId[requestId] ?? {
        selected: [],
        customText: "",
        useCustom: false,
      };
      return {
        askDraftsByRequestId: {
          ...s.askDraftsByRequestId,
          [requestId]: { ...prev, ...patch },
        },
      };
    }),

  clearAskDraft: (requestId) =>
    set((s) => {
      const next = { ...s.askDraftsByRequestId };
      delete next[requestId];
      return { askDraftsByRequestId: next };
    }),

  removeQueuedPrompt: async (sessionId, queueItemId) => {
    await window.agyDesktop.agent.removeQueuedPrompt(sessionId, queueItemId);
  },

  steerQueuedPrompt: async (sessionId, queueItemId) => {
    const res = await window.agyDesktop.agent.steerQueuedPrompt(sessionId, queueItemId);
    if (res.ok && get().activeSessionId === sessionId) {
      await get().refreshActiveTranscript();
    }
    return res;
  },

  showToast: (text, kind = "info") => {
    const durationMs = kind === "error" ? 8000 : 4000;
    const now = Date.now();
    set((s) => {
      const existing = s.toasts.find((item) => item.text === text && item.kind === kind);
      if (existing) {
        return {
          toasts: s.toasts.map((item) =>
            item.id === existing.id ? { ...item, createdAt: now, durationMs } : item,
          ),
        };
      }
      const next: ToastItem = {
        id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
        text,
        kind,
        createdAt: now,
        durationMs,
      };
      return { toasts: [...s.toasts, next].slice(-4) };
    });
  },

  dismissToast: (id) =>
    set((s) => ({
      toasts: s.toasts.filter((item) => item.id !== id),
    })),

  handleAgentEvent: (event) => {
    const flushPendingDeltas = (onlySessionId?: string) => {
      if (pendingStreamDeltas.size === 0) return;
      if (onlySessionId && !pendingStreamDeltas.has(onlySessionId)) return;

      const batch: Array<[string, PendingStreamDelta]> = [];
      if (onlySessionId) {
        const entry = pendingStreamDeltas.get(onlySessionId);
        if (entry) {
          pendingStreamDeltas.delete(onlySessionId);
          batch.push([onlySessionId, entry]);
        }
        if (pendingStreamDeltas.size === 0) {
          cancelScheduledStreamDeltaFlush();
        }
      } else {
        cancelScheduledStreamDeltaFlush();
        for (const pair of pendingStreamDeltas.entries()) {
          batch.push(pair);
        }
        pendingStreamDeltas.clear();
      }
      if (batch.length === 0) return;

      set((s) => {
        const nextRunning = { ...s.runningSessions };
        let nextTurnStarted = s.turnStartedAtBySession;
        let nextStreamText = s.streamingTextBySession;
        let nextStreamThinking = s.streamingThinkingBySession;
        let nextStreamTimeline = s.streamingTimelineBySession;
        const nextTelemetry = { ...s.telemetryBySession };

        for (const [sid, delta] of batch) {
          const prevTel = nextTelemetry[sid] ?? createEmptySessionTelemetry();
          const turnStart = prevTel.activeTurnStartedAt ?? nextTurnStarted[sid] ?? delta.firstAt;
          nextRunning[sid] = true;
          if (!nextTurnStarted[sid]) {
            if (nextTurnStarted === s.turnStartedAtBySession) {
              nextTurnStarted = { ...s.turnStartedAtBySession };
            }
            nextTurnStarted[sid] = turnStart;
          }

          if (delta.text) {
            if (nextStreamText === s.streamingTextBySession) {
              nextStreamText = { ...s.streamingTextBySession };
            }
            nextStreamText[sid] = (nextStreamText[sid] ?? "") + delta.text;
          }

          if (delta.thinking) {
            if (nextStreamThinking === s.streamingThinkingBySession) {
              nextStreamThinking = { ...s.streamingThinkingBySession };
            }
            nextStreamThinking[sid] = (nextStreamThinking[sid] ?? "") + delta.thinking;

            if (nextStreamTimeline === s.streamingTimelineBySession) {
              nextStreamTimeline = { ...s.streamingTimelineBySession };
            }
            const prevTimeline = nextStreamTimeline[sid] ?? [];
            const lastItem = prevTimeline[prevTimeline.length - 1];
            nextStreamTimeline[sid] =
              lastItem && lastItem.kind === "thinking"
                ? [
                    ...prevTimeline.slice(0, -1),
                    { ...lastItem, text: lastItem.text + delta.thinking },
                  ]
                : [
                    ...prevTimeline,
                    {
                      kind: "thinking",
                      id: `live-think-${prevTimeline.length}`,
                      text: delta.thinking,
                    },
                  ];
          }

          const settledTel = settlePostToolNetworkWait(prevTel, delta.firstAt);
          nextTelemetry[sid] = {
            ...settledTel,
            activeTurnStartedAt: turnStart,
            activeFirstTokenAt: settledTel.activeFirstTokenAt ?? delta.firstAt,
            activeLastTokenAt: Math.max(settledTel.activeLastTokenAt ?? 0, delta.lastAt),
            activeLiveOutputChars: settledTel.activeLiveOutputChars + delta.text.length,
            activeLiveThinkingChars: settledTel.activeLiveThinkingChars + delta.thinking.length,
          };
        }

        return {
          runningSessions: nextRunning,
          turnStartedAtBySession: nextTurnStarted,
          streamingTextBySession: nextStreamText,
          streamingThinkingBySession: nextStreamThinking,
          streamingTimelineBySession: nextStreamTimeline,
          telemetryBySession: nextTelemetry,
        };
      });
    };

    // Preserve strict ordering: flush any buffered text/thinking deltas for this session
    // synchronously before applying non-delta boundary events (tool calls, approvals, turn end).
    if (event.type !== "text_delta" && event.type !== "thinking_delta") {
      const targetSid =
        "sessionId" in event && typeof event.sessionId === "string"
          ? event.sessionId
          : "request" in event &&
              event.request &&
              typeof event.request === "object" &&
              "sessionId" in event.request &&
              typeof event.request.sessionId === "string"
            ? event.request.sessionId
            : undefined;
      if (targetSid) {
        flushPendingDeltas(targetSid);
      }
    }

    switch (event.type) {
      case "turn_started":
        pendingStreamDeltas.delete(event.sessionId);
        set((s) => {
          const prevTel = s.telemetryBySession[event.sessionId] ?? createEmptySessionTelemetry();
          const startedAt = s.turnStartedAtBySession[event.sessionId] ?? event.startedAt;
          return {
            runningSessions: { ...s.runningSessions, [event.sessionId]: true },
            settlingSessions: omitKey(s.settlingSessions, event.sessionId),
            turnStartedAtBySession: {
              ...s.turnStartedAtBySession,
              [event.sessionId]: startedAt,
            },
            streamingTextBySession: {
              ...s.streamingTextBySession,
              [event.sessionId]: "",
            },
            streamingThinkingBySession: {
              ...s.streamingThinkingBySession,
              [event.sessionId]: "",
            },
            streamingToolsBySession: {
              ...s.streamingToolsBySession,
              [event.sessionId]: [],
            },
            streamingTimelineBySession: {
              ...s.streamingTimelineBySession,
              [event.sessionId]: [],
            },
            telemetryBySession: {
              ...s.telemetryBySession,
              [event.sessionId]: {
                ...prevTel,
                activeTurnStartedAt: startedAt,
                activeFirstTokenAt: null,
                activeLastTokenAt: null,
                activeLiveOutputChars: 0,
                activeLiveThinkingChars: 0,
                activeToolStarts: {},
                activeToolWindowStartedAt: null,
                activeToolElapsedMs: 0,
                activeNetworkElapsedMs: 0,
                activePostToolWaitStartedAt: null,
                activeTurnOutputTokens: 0,
                activeTurnThinkingTokens: 0,
              },
            },
          };
        });
        break;
      case "turn_steered":
        pendingStreamDeltas.delete(event.sessionId);
        set((s) => ({
          runningSessions: { ...s.runningSessions, [event.sessionId]: true },
          settlingSessions: omitKey(s.settlingSessions, event.sessionId),
          turnStartedAtBySession: {
            ...s.turnStartedAtBySession,
            [event.sessionId]: event.startedAt,
          },
          runtimeStatusBySession: {
            ...s.runtimeStatusBySession,
            [event.sessionId]: { status: "preparing" },
          },
          streamingTextBySession: {
            ...s.streamingTextBySession,
            [event.sessionId]: "",
          },
          streamingThinkingBySession: {
            ...s.streamingThinkingBySession,
            [event.sessionId]: "",
          },
          streamingToolsBySession: {
            ...s.streamingToolsBySession,
            [event.sessionId]: [],
          },
          streamingTimelineBySession: {
            ...s.streamingTimelineBySession,
            [event.sessionId]: [],
          },
        }));
        if (get().activeSessionId === event.sessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      case "runtime_status":
        set((s) => ({
          runtimeStatusBySession: {
            ...s.runtimeStatusBySession,
            [event.sessionId]: { status: event.status, message: event.message },
          },
        }));
        if (event.isRateLimit) {
          const hitSession = get().sessions.find((s) => s.id === event.sessionId);
          void get().refreshQuotaStatus(hitSession?.backendId ?? "antigravity");
        }
        break;
      case "text_delta":
      case "thinking_delta": {
        if (event.turnId === "post-settle" && !get().runningSessions[event.sessionId]) {
          break;
        }
        const now = Date.now();
        const existing = pendingStreamDeltas.get(event.sessionId);
        if (existing) {
          if (event.type === "text_delta") existing.text += event.delta;
          else existing.thinking += event.delta;
          existing.lastAt = now;
        } else {
          pendingStreamDeltas.set(event.sessionId, {
            text: event.type === "text_delta" ? event.delta : "",
            thinking: event.type === "thinking_delta" ? event.delta : "",
            firstAt: now,
            lastAt: now,
          });
        }
        scheduleStreamDeltaFlush(() => flushPendingDeltas());
        break;
      }
      case "tool_call":
        set((s) => {
          if (event.turnId === "post-settle" && !s.runningSessions[event.sessionId]) {
            return s;
          }
          const now = Date.now();
          const prev = s.streamingToolsBySession[event.sessionId] ?? [];
          const idx = prev.findIndex((t) => t.toolCallId === event.toolCallId);
          const existing = idx === -1 ? null : prev[idx];
          const mergedPaths = new Set<string>([
            ...(existing?.changedPaths ?? []),
            ...(event.changedPaths ?? []),
          ]);
          const item: LiveToolCall = {
            toolCallId: event.toolCallId,
            title:
              event.title && event.title !== "Tool Call"
                ? event.title
                : (existing?.title ?? event.title),
            kind:
              event.kind && event.kind !== "other" ? event.kind : (existing?.kind ?? event.kind),
            status: event.status,
            rawInput: event.rawInput ?? existing?.rawInput,
            output: event.output ?? existing?.output,
            changedPaths: mergedPaths.size > 0 ? [...mergedPaths] : undefined,
          };
          const next = idx === -1 ? [...prev, item] : prev.map((t, i) => (i === idx ? item : t));

          const prevTimeline = s.streamingTimelineBySession[event.sessionId] ?? [];
          const tlIdx = prevTimeline.findIndex(
            (entry) => entry.kind === "tool" && entry.tool.toolCallId === event.toolCallId,
          );
          const nextTimeline: LiveProcessItem[] =
            tlIdx === -1
              ? [...prevTimeline, { kind: "tool", id: `live-${item.toolCallId}`, tool: item }]
              : prevTimeline.map((entry, i) =>
                  i === tlIdx && entry.kind === "tool" ? { ...entry, tool: item } : entry,
                );

          const prevTel = s.telemetryBySession[event.sessionId] ?? createEmptySessionTelemetry();
          const turnStart =
            prevTel.activeTurnStartedAt ?? s.turnStartedAtBySession[event.sessionId] ?? now;
          const nextToolStarts = { ...prevTel.activeToolStarts };
          const isToolStarting = event.status === "in_progress" || event.status === "pending";
          let updatedTel: SessionTelemetry = {
            ...prevTel,
            activeTurnStartedAt: turnStart,
            activeFirstTokenAt: prevTel.activeFirstTokenAt ?? now,
            // Only advance `activeLastTokenAt` when the model invokes a tool, NOT when tool
            // execution finishes later (which would attribute tool/idle lag to decode duration).
            activeLastTokenAt: isToolStarting
              ? Math.max(prevTel.activeLastTokenAt ?? 0, now)
              : prevTel.activeLastTokenAt,
            activeToolStarts: nextToolStarts,
          };
          if (isToolStarting) {
            if (nextToolStarts[event.toolCallId] === undefined) {
              nextToolStarts[event.toolCallId] = now;
            }
            updatedTel = openTelemetryWaitWindow(updatedTel, now);
          } else {
            if (nextToolStarts[event.toolCallId] !== undefined) {
              delete nextToolStarts[event.toolCallId];
            }
            const hasRemainingWaits =
              Object.keys(nextToolStarts).length > 0 ||
              (s.pendingPermissionsBySession[event.sessionId]?.length ?? 0) > 0 ||
              (s.pendingAsksBySession[event.sessionId]?.length ?? 0) > 0;
            updatedTel = closeTelemetryWaitWindowIfIdle(updatedTel, now, hasRemainingWaits);
          }

          return {
            runningSessions: { ...s.runningSessions, [event.sessionId]: true },
            turnStartedAtBySession: s.turnStartedAtBySession[event.sessionId]
              ? s.turnStartedAtBySession
              : { ...s.turnStartedAtBySession, [event.sessionId]: turnStart },
            streamingToolsBySession: {
              ...s.streamingToolsBySession,
              [event.sessionId]: next,
            },
            streamingTimelineBySession: {
              ...s.streamingTimelineBySession,
              [event.sessionId]: nextTimeline,
            },
            telemetryBySession: {
              ...s.telemetryBySession,
              [event.sessionId]: updatedTel,
            },
          };
        });
        break;
      case "usage_updated":
        set((s) => {
          const prevTel = s.telemetryBySession[event.sessionId] ?? createEmptySessionTelemetry();
          const nextSessionCost =
            event.costAmount !== undefined ? event.costAmount : prevTel.sessionCostAmount;
          const isTurnUsageReport =
            event.contextUsed === undefined || event.turnTotalTokens !== undefined;
          const prevUsed = prevTel.contextUsed;
          const detectedAutoCompaction =
            prevUsed !== null &&
            event.contextUsed !== undefined &&
            event.contextUsed > 0 &&
            prevUsed >= 80_000 &&
            event.contextUsed < prevUsed * 0.45 &&
            prevUsed - event.contextUsed >= 50_000;
          return {
            telemetryBySession: {
              ...s.telemetryBySession,
              [event.sessionId]: {
                ...prevTel,
                contextWindow: event.contextWindow ?? prevTel.contextWindow,
                contextUsed: event.contextUsed ?? prevTel.contextUsed,
                autoCompactionCount: detectedAutoCompaction
                  ? (prevTel.autoCompactionCount ?? 0) + 1
                  : (prevTel.autoCompactionCount ?? 0),
                lastAutoCompactionAt: detectedAutoCompaction
                  ? Date.now()
                  : (prevTel.lastAutoCompactionAt ?? null),
                lastAutoCompactionBeforeTokens: detectedAutoCompaction
                  ? prevUsed
                  : (prevTel.lastAutoCompactionBeforeTokens ?? null),
                lastAutoCompactionAfterTokens: detectedAutoCompaction
                  ? (event.contextUsed ?? null)
                  : (prevTel.lastAutoCompactionAfterTokens ?? null),
                lastTurnInputTokens:
                  event.inputTokens > 0 ? event.inputTokens : prevTel.lastTurnInputTokens,
                lastTurnOutputTokens:
                  event.outputTokens > 0 ? event.outputTokens : prevTel.lastTurnOutputTokens,
                lastTurnThinkingTokens:
                  event.thinkingTokens > 0 ? event.thinkingTokens : prevTel.lastTurnThinkingTokens,
                activeTurnOutputTokens:
                  event.outputTokens > 0
                    ? Math.max(prevTel.activeTurnOutputTokens ?? 0, event.outputTokens)
                    : (prevTel.activeTurnOutputTokens ?? 0),
                activeTurnThinkingTokens:
                  event.thinkingTokens > 0
                    ? Math.max(prevTel.activeTurnThinkingTokens ?? 0, event.thinkingTokens)
                    : (prevTel.activeTurnThinkingTokens ?? 0),
                lastTurnCachedReadTokens:
                  event.cachedReadTokens !== undefined
                    ? event.cachedReadTokens
                    : isTurnUsageReport
                      ? undefined
                      : prevTel.lastTurnCachedReadTokens,
                lastTurnCachedWriteTokens:
                  event.cachedWriteTokens !== undefined
                    ? event.cachedWriteTokens
                    : isTurnUsageReport
                      ? undefined
                      : prevTel.lastTurnCachedWriteTokens,
                lastTurnTotalTokens:
                  event.turnTotalTokens !== undefined
                    ? event.turnTotalTokens
                    : isTurnUsageReport
                      ? undefined
                      : prevTel.lastTurnTotalTokens,
                lastTurnCostAmount: event.costAmount ?? prevTel.lastTurnCostAmount,
                sessionCostAmount: nextSessionCost,
                costCurrency: event.costCurrency ?? prevTel.costCurrency,
              },
            },
          };
        });
        break;
      case "todo_steps_updated":
        set((s) => ({
          todoStepsBySession: {
            ...s.todoStepsBySession,
            [event.sessionId]: event.steps,
          },
        }));
        break;
      case "permission_request":
        set((s) => {
          const sid = event.request.sessionId;
          const prev = s.pendingPermissionsBySession[sid] ?? [];
          const prevTel = s.telemetryBySession[sid];
          const now = Date.now();
          return {
            pendingPermissionsBySession: {
              ...s.pendingPermissionsBySession,
              [sid]: [...prev, event.request],
            },
            ...(prevTel && s.runningSessions[sid]
              ? {
                  telemetryBySession: {
                    ...s.telemetryBySession,
                    [sid]: openTelemetryWaitWindow(prevTel, now),
                  },
                }
              : {}),
          };
        });
        break;
      case "ask_question":
        set((s) => {
          const sid = event.request.sessionId;
          const prev = s.pendingAsksBySession[sid] ?? [];
          const prevTel = s.telemetryBySession[sid];
          const now = Date.now();
          return {
            pendingAsksBySession: {
              ...s.pendingAsksBySession,
              [sid]: [...prev, event.request],
            },
            ...(prevTel && s.runningSessions[sid]
              ? {
                  telemetryBySession: {
                    ...s.telemetryBySession,
                    [sid]: openTelemetryWaitWindow(prevTel, now),
                  },
                }
              : {}),
          };
        });
        break;
      case "queue_updated":
        set((s) => ({
          queuedPromptsBySession: {
            ...s.queuedPromptsBySession,
            [event.sessionId]: event.queue,
          },
        }));
        break;
      case "config_options_updated":
        set((s) => {
          if (!event.backendId || event.backendId === "antigravity") {
            return {
              models:
                event.models.length > 0
                  ? mergeNormalizedModelCatalog(event.models, s.models)
                  : s.models,
            };
          }
          if (event.models.length === 0) return s;
          const prev = s.backendModels[event.backendId] ?? [];
          return {
            backendModels: {
              ...s.backendModels,
              [event.backendId]: mergeNormalizedModelCatalog(event.models, prev),
            },
          };
        });
        break;
      case "backend_auth_updated":
        set((s) => ({
          backendAuthFlows: {
            ...s.backendAuthFlows,
            [event.state.backendId]: event.state,
          },
        }));
        if (event.state.phase === "succeeded" || event.state.phase === "failed") {
          void get().loadBackends();
          void window.agyDesktop.config
            .get()
            .then((config) =>
              set({
                config,
                backendModels: config.cachedBackendModels ?? get().backendModels,
              }),
            )
            .catch(() => {});
        }
        break;
      case "backends_updated":
        void get().loadBackends();
        break;
      case "available_commands_updated":
        if (!event.sessionId || get().activeSessionId === event.sessionId) {
          set({ availableCommands: event.commands });
        }
        break;
      case "turn_completed": {
        const isActiveCompleted = get().activeSessionId === event.sessionId;
        set((s) => {
          const now = Date.now();
          const nextStarted = { ...s.turnStartedAtBySession };
          delete nextStarted[event.sessionId];
          const nextRuntimeStatus = { ...s.runtimeStatusBySession };
          delete nextRuntimeStatus[event.sessionId];

          const liveText = s.streamingTextBySession[event.sessionId] ?? "";
          const liveThinking = s.streamingThinkingBySession[event.sessionId] ?? "";
          const liveTools = s.streamingToolsBySession[event.sessionId] ?? [];
          const liveTimeline = s.streamingTimelineBySession[event.sessionId] ?? [];
          const hasLiveContent =
            liveText.length > 0 ||
            liveThinking.length > 0 ||
            liveTools.length > 0 ||
            liveTimeline.length > 0;
          const deferClearUntilTranscript = isActiveCompleted && hasLiveContent;

          const prevTel = s.telemetryBySession[event.sessionId] ?? createEmptySessionTelemetry();
          const settledTel = settleCompletedTurnTelemetry({
            prevTel,
            turnStart: s.turnStartedAtBySession[event.sessionId],
            nowMs: now,
            liveText,
            liveThinking,
            liveTools,
            protocolActiveDecodeMs: event.activeDecodeMs,
          });

          return {
            runningSessions: { ...s.runningSessions, [event.sessionId]: false },
            settlingSessions: deferClearUntilTranscript
              ? { ...s.settlingSessions, [event.sessionId]: true }
              : omitKey(s.settlingSessions, event.sessionId),
            turnStartedAtBySession: nextStarted,
            runtimeStatusBySession: nextRuntimeStatus,
            ...(deferClearUntilTranscript
              ? {}
              : {
                  streamingTextBySession: { ...s.streamingTextBySession, [event.sessionId]: "" },
                  streamingThinkingBySession: {
                    ...s.streamingThinkingBySession,
                    [event.sessionId]: "",
                  },
                  streamingToolsBySession: { ...s.streamingToolsBySession, [event.sessionId]: [] },
                  streamingTimelineBySession: {
                    ...s.streamingTimelineBySession,
                    [event.sessionId]: [],
                  },
                }),
            telemetryBySession: {
              ...s.telemetryBySession,
              [event.sessionId]: {
                ...settledTel,
                lastTurnEndedAt: now,
              },
            },
          };
        });
        if (isActiveCompleted) {
          void get()
            .refreshActiveTranscript()
            .catch(() => {
              // Safety fallback: if transcript refresh fails, clear settling buffers so UI never stalls
              set((s) => {
                if (!s.settlingSessions[event.sessionId] || s.runningSessions[event.sessionId]) {
                  return s;
                }
                return {
                  settlingSessions: omitKey(s.settlingSessions, event.sessionId),
                  streamingTextBySession: { ...s.streamingTextBySession, [event.sessionId]: "" },
                  streamingThinkingBySession: {
                    ...s.streamingThinkingBySession,
                    [event.sessionId]: "",
                  },
                  streamingToolsBySession: { ...s.streamingToolsBySession, [event.sessionId]: [] },
                  streamingTimelineBySession: {
                    ...s.streamingTimelineBySession,
                    [event.sessionId]: [],
                  },
                };
              });
            });
        }
        const finishedSession = get().sessions.find((s) => s.id === event.sessionId);
        void get().refreshQuotaStatus(finishedSession?.backendId ?? "antigravity");
        break;
      }
      case "error":
        get().showToast(event.message, "error");
        if (event.code !== "steer_failed") {
          set((s) => {
            const nextStarted = { ...s.turnStartedAtBySession };
            delete nextStarted[event.sessionId];
            const nextStatus = { ...s.runtimeStatusBySession };
            delete nextStatus[event.sessionId];
            const nextText = { ...s.streamingTextBySession };
            delete nextText[event.sessionId];
            const nextThink = { ...s.streamingThinkingBySession };
            delete nextThink[event.sessionId];
            const nextTools = { ...s.streamingToolsBySession };
            delete nextTools[event.sessionId];
            const nextTimeline = { ...s.streamingTimelineBySession };
            delete nextTimeline[event.sessionId];
            const prevTel = s.telemetryBySession[event.sessionId];
            return {
              runningSessions: { ...s.runningSessions, [event.sessionId]: false },
              settlingSessions: omitKey(s.settlingSessions, event.sessionId),
              turnStartedAtBySession: nextStarted,
              runtimeStatusBySession: nextStatus,
              streamingTextBySession: nextText,
              streamingThinkingBySession: nextThink,
              streamingToolsBySession: nextTools,
              streamingTimelineBySession: nextTimeline,
              ...(prevTel
                ? {
                    telemetryBySession: {
                      ...s.telemetryBySession,
                      [event.sessionId]: {
                        ...prevTel,
                        activeTurnStartedAt: null,
                        activeFirstTokenAt: null,
                        activeLastTokenAt: null,
                        activeLiveOutputChars: 0,
                        activeLiveThinkingChars: 0,
                        activeToolStarts: {},
                        activeToolWindowStartedAt: null,
                        activeToolElapsedMs: 0,
                        activeNetworkElapsedMs: 0,
                        activePostToolWaitStartedAt: null,
                        activeTurnOutputTokens: 0,
                        activeTurnThinkingTokens: 0,
                      },
                    },
                  }
                : {}),
            };
          });
        }
        break;
      case "auth_url":
        set((s) => ({
          authStatus: s.authStatus ? { ...s.authStatus, pendingAuthUrl: event.url } : s.authStatus,
        }));
        get().showToast(i18n.t("heroSetupBanner"), "info");
        break;
      case "scheduled_updated":
        void get().refreshScheduledTasks();
        if (event.taskId) {
          void get().refreshScheduledRuns(event.taskId);
        }
        break;
      case "workers_updated":
        void get().refreshWorkers(event.parentSessionId);
        void get().refreshProjectsAndSessions();
        if (get().activeSessionId === event.parentSessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      case "sessions_updated":
        void get().refreshProjectsAndSessions();
        if (event.sessionId && get().activeSessionId === event.sessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      case "notification_created":
        set((s) => ({
          notifications: [
            event.notification,
            ...s.notifications.filter((n) => n.id !== event.notification.id),
          ].slice(0, 100),
        }));
        break;
      case "navigate_session":
        void get().jumpToSessionBlock(event.sessionId, event.blockId);
        break;
      case "open_work_panel":
        set({ mainView: "chat" });
        get().setWorkPanelOpen(true, event.tab);
        break;
      case "close_requested":
        set({ closeModalOpen: true });
        break;
      case "launcher_action":
        void get().executeLauncherAction(event.action);
        break;
      case "mode_run_updated":
        void get().refreshModeRun(event.sessionId);
        break;
      case "todos_updated":
        void get().refreshTodos(event.sessionId);
        break;
      case "artifacts_updated":
        void get().refreshArtifacts(event.sessionId);
        if (get().activeSessionId === event.sessionId) {
          const activeSess = get().sessions.find((s) => s.id === event.sessionId);
          const activeProj = activeSess?.projectId
            ? get().allProjects.find((p) => p.id === activeSess.projectId)
            : null;
          const reviewPath = activeSess?.worktreePath ?? activeProj?.rootPath ?? null;
          if (reviewPath) {
            const reviewSeq = ++reviewStatusLoadSeq;
            void window.agyDesktop.review
              .status(reviewPath)
              .then((reviewStatus) => {
                if (
                  reviewSeq === reviewStatusLoadSeq &&
                  get().activeSessionId === event.sessionId
                ) {
                  set({ reviewStatus });
                }
              })
              .catch(() => {});
          }
        }
        break;
      case "plan_updated":
        if (get().activeSessionId === event.sessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      default:
        break;
    }
  },

  refreshCustomModes: async () => {
    const customModes = await window.agyDesktop.modes.list().catch(() => []);
    set({ customModes });
  },

  refreshModeRun: async (sessionId) => {
    const seq = (modeRunRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    modeRunRefreshSeqBySession.set(sessionId, seq);
    const run = await window.agyDesktop.modeRun.get(sessionId).catch(() => null);
    if (modeRunRefreshSeqBySession.get(sessionId) !== seq) return;
    set((s) => {
      if (!isSessionKnown(s, sessionId)) return s;
      return {
        modeRunBySession: { ...s.modeRunBySession, [sessionId]: run },
      };
    });
  },

  refreshTodos: async (sessionId) => {
    const seq = (todosRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    todosRefreshSeqBySession.set(sessionId, seq);
    const todos = await window.agyDesktop.todos.list(sessionId).catch(() => []);
    if (todosRefreshSeqBySession.get(sessionId) !== seq) return;
    set((s) => {
      if (!isSessionKnown(s, sessionId)) return s;
      return {
        todosBySession: { ...s.todosBySession, [sessionId]: todos },
      };
    });
  },

  refreshBgTasks: async (sessionId) => {
    const seq = (bgTasksRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    bgTasksRefreshSeqBySession.set(sessionId, seq);
    const tasks = await window.agyDesktop.bg.list(sessionId).catch(() => []);
    if (bgTasksRefreshSeqBySession.get(sessionId) !== seq) return;
    set((s) => {
      if (!isSessionKnown(s, sessionId)) return s;
      return {
        bgTasksBySession: { ...s.bgTasksBySession, [sessionId]: tasks },
      };
    });
  },

  refreshArtifacts: async (sessionId) => {
    const seq = (artifactsRefreshSeqBySession.get(sessionId) ?? 0) + 1;
    artifactsRefreshSeqBySession.set(sessionId, seq);
    const artifacts = await window.agyDesktop.artifacts.list(sessionId, 100).catch(() => []);
    if (artifactsRefreshSeqBySession.get(sessionId) !== seq) return;
    set((s) => {
      if (!isSessionKnown(s, sessionId)) return s;
      return {
        artifactsBySession: { ...s.artifactsBySession, [sessionId]: artifacts },
      };
    });
  },

  pushLightbox: () =>
    set((s) => {
      const next = s.lightboxCount + 1;
      return { lightboxCount: next, lightboxOpen: next > 0 };
    }),

  popLightbox: () =>
    set((s) => {
      const next = Math.max(0, s.lightboxCount - 1);
      return { lightboxCount: next, lightboxOpen: next > 0 };
    }),

  recordClipboardEntry: (rawText) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    const capped = trimmed.slice(0, 4000);
    const prev = get().config.clipboardHistory ?? [];
    const next = [capped, ...prev.filter((item) => item !== capped)].slice(0, 15);
    void get().updateConfig({ clipboardHistory: next });
  },

  refreshNotifications: async () => {
    const list = await window.agyDesktop.notifications.list(false, 80).catch(() => []);
    set({ notifications: list });
  },

  setNotificationsOpen: (open) => set({ notificationsOpen: open }),

  markNotificationRead: async (id) => {
    const updated = await window.agyDesktop.notifications.markRead(id).catch(() => null);
    if (updated) {
      set((s) => ({
        notifications: s.notifications.map((n) => (n.id === id ? updated : n)),
      }));
    }
  },

  markAllNotificationsRead: async () => {
    await window.agyDesktop.notifications.markAllRead().catch(() => {});
    set((s) => ({
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    }));
  },

  clearNotifications: async () => {
    await window.agyDesktop.notifications.clear().catch(() => {});
    set({ notifications: [] });
  },

  setCloseModalOpen: (open) => set({ closeModalOpen: open }),

  jumpToSessionBlock: async (sessionId, blockId) => {
    set({ mainView: "chat", notificationsOpen: false });
    await get().selectSession(sessionId);
    if (get().activeSessionId !== sessionId) return;
    if (blockId && get().transcriptHasMoreBlocks && !get().blocks.some((b) => b.id === blockId)) {
      await get().loadOlderTranscriptBlocks(true);
      if (get().activeSessionId !== sessionId) return;
    }
    if (blockId) {
      if (highlightTimerId !== null) {
        clearTimeout(highlightTimerId);
        highlightTimerId = null;
      }
      set({ highlightBlockId: blockId });
      highlightTimerId = setTimeout(() => {
        highlightTimerId = null;
        if (get().highlightBlockId === blockId) {
          set({ highlightBlockId: null });
        }
      }, 2600);
    }
  },

  branchAndEditPrompt: async (sessionId, blockId, newText) => {
    const trimmed = newText.trim();
    if (!trimmed) return;
    try {
      const { branch } = await window.agyDesktop.sessions.branchAndTruncate({
        sessionId,
        fromBlockId: blockId,
      });
      await get().refreshProjectsAndSessions();
      await get().refreshActiveTranscript();
      get().showToast(i18n.t("editBranchPreserved", { title: branch.title }), "info");
      await window.agyDesktop.agent.sendPrompt({ sessionId, text: trimmed });
      await get().refreshActiveTranscript();
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  regenerateTurn: async (sessionId, turnId, userText, options) => {
    const trimmed = userText.trim();
    if (!trimmed) return;
    try {
      if (options?.modelId) {
        await get().updateSession({ id: sessionId, modelId: options.modelId });
      }
      const { branch } = await window.agyDesktop.sessions.branchAndTruncate({
        sessionId,
        fromTurnId: turnId,
      });
      await get().refreshProjectsAndSessions();
      await get().refreshActiveTranscript();
      get().showToast(i18n.t("regenerateBranchPreserved", { title: branch.title }), "info");
      await window.agyDesktop.agent.sendPrompt({ sessionId, text: trimmed });
      await get().refreshActiveTranscript();
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  exportSession: async (sessionId, format) => {
    try {
      const res = await window.agyDesktop.sessions.exportSession(sessionId, format);
      if (res.ok && res.filePath) {
        get().showToast(i18n.t("exportSuccess", { path: res.filePath }), "success");
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : i18n.t("exportFailed"), "error");
    }
  },

  copySessionRef: async (sessionId, blockId) => {
    try {
      const uri = blockId
        ? `agy-context://v1/session/${sessionId}/block/${blockId}`
        : `agy-context://v1/session/${sessionId}`;
      await navigator.clipboard.writeText(uri);
      get().showToast(i18n.t("sessionRefCopiedToast"), "success");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  copySessionContext: async (sessionId, blockId) => {
    try {
      const payload = await window.agyDesktop.sessions.buildContextPayload({
        sessionId,
        blockId: blockId ?? null,
      });
      await navigator.clipboard.writeText(payload.clipboardMarkdown);
      get().showToast(
        i18n.t("sessionContextCopiedToast", {
          title: payload.title,
          count: payload.includedCount,
        }),
        "success",
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  toggleBookmarkBlock: (sessionId, blockId) => {
    set((state) => {
      const current = state.bookmarkedBlockIdsBySession[sessionId] ?? [];
      const exists = current.includes(blockId);
      const nextList = exists ? current.filter((id) => id !== blockId) : [...current, blockId];
      const nextMap = { ...state.bookmarkedBlockIdsBySession };
      if (nextList.length > 0) {
        nextMap[sessionId] = nextList;
      } else {
        delete nextMap[sessionId];
      }
      saveBookmarkedBlocks(nextMap);
      return { bookmarkedBlockIdsBySession: nextMap };
    });
  },

  setTerminalOpen: (open) => {
    set({ terminalOpen: open });
  },

  toggleTerminalOpen: () => {
    set((state) => ({ terminalOpen: !state.terminalOpen }));
  },

  attachTerminalDrawer: (payload) => {
    set({
      pendingTerminalAttach: payload,
      settingsOpen: false,
      terminalOpen: true,
    });
  },

  clearPendingTerminalAttach: () => {
    set({ pendingTerminalAttach: null });
  },

  openWorkspaceContentSearch: () => {
    set((state) => ({
      mainView: "chat",
      workPanelOpen: true,
      workPanelTab: "files",
      workPanelFilesSearchFocusNonce: state.workPanelFilesSearchFocusNonce + 1,
    }));
  },

  requestRewindModal: () => {
    set((state) => ({
      mainView: "chat",
      rewindRequestNonce: state.rewindRequestNonce + 1,
    }));
  },

  executeLauncherAction: async (action) => {
    const state = get();
    switch (action.kind) {
      case "open_session":
        await state.jumpToSessionBlock(action.sessionId, action.blockId);
        break;
      case "new_session":
        set({ mainView: "chat" });
        await state.createSession(action.projectId, { reuseEmpty: true });
        break;
      case "open_settings":
        state.openSettings((action.section as SettingsSectionId | undefined) ?? "appearance");
        break;
      case "open_extensions":
        state.openExtensions();
        break;
      case "open_scheduled":
        state.openScheduled();
        break;
      case "open_projects":
        state.openProjectsPage();
        break;
      case "open_plugin_view":
        set({ mainView: "chat" });
        state.setWorkPanelOpen(true, `plugin:${action.viewId}`);
        break;
      case "toggle_work_panel":
        state.setWorkPanelOpen(!state.workPanelOpen);
        break;
      case "open_project_dialog":
        await state.openProjectDialog();
        break;
      default:
        break;
    }
  },

  respondPermission: async (sessionId, requestId, decision, optionId) => {
    const prevList = get().pendingPermissionsBySession[sessionId] ?? [];
    const removedIdx = prevList.findIndex((r) => r.requestId === requestId);
    const removedItem = removedIdx >= 0 ? prevList[removedIdx] : undefined;

    set((s) => {
      const nextPerms = (s.pendingPermissionsBySession[sessionId] ?? []).filter(
        (r) => r.requestId !== requestId,
      );
      const prevTel = s.telemetryBySession[sessionId];
      const hasRemainingWaits =
        nextPerms.length > 0 ||
        (s.pendingAsksBySession[sessionId]?.length ?? 0) > 0 ||
        Object.keys(prevTel?.activeToolStarts ?? {}).length > 0;
      return {
        pendingPermissionsBySession: {
          ...s.pendingPermissionsBySession,
          [sessionId]: nextPerms,
        },
        ...(prevTel && s.runningSessions[sessionId]
          ? {
              telemetryBySession: {
                ...s.telemetryBySession,
                [sessionId]: closeTelemetryWaitWindowIfIdle(prevTel, Date.now(), hasRemainingWaits),
              },
            }
          : {}),
      };
    });

    try {
      await window.agyDesktop.agent.respondPermission({ requestId, decision, optionId });
    } catch (err) {
      if (removedItem) {
        set((s) => {
          const current = s.pendingPermissionsBySession[sessionId] ?? [];
          if (current.some((r) => r.requestId === requestId)) return s;
          const restored = [...current];
          restored.splice(Math.min(removedIdx, restored.length), 0, removedItem);
          const prevTel = s.telemetryBySession[sessionId];
          return {
            pendingPermissionsBySession: {
              ...s.pendingPermissionsBySession,
              [sessionId]: restored,
            },
            ...(prevTel && s.runningSessions[sessionId]
              ? {
                  telemetryBySession: {
                    ...s.telemetryBySession,
                    [sessionId]: openTelemetryWaitWindow(prevTel, Date.now()),
                  },
                }
              : {}),
          };
        });
      }
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  respondAsk: async (sessionId, requestId, optionIds, customAnswer) => {
    const prevList = get().pendingAsksBySession[sessionId] ?? [];
    const removedIdx = prevList.findIndex((r) => r.requestId === requestId);
    const removedItem = removedIdx >= 0 ? prevList[removedIdx] : undefined;
    const removedDraft = get().askDraftsByRequestId[requestId];

    set((s) => {
      const nextAskDrafts = { ...s.askDraftsByRequestId };
      delete nextAskDrafts[requestId];
      const nextAsks = (s.pendingAsksBySession[sessionId] ?? []).filter(
        (r) => r.requestId !== requestId,
      );
      const prevTel = s.telemetryBySession[sessionId];
      const hasRemainingWaits =
        nextAsks.length > 0 ||
        (s.pendingPermissionsBySession[sessionId]?.length ?? 0) > 0 ||
        Object.keys(prevTel?.activeToolStarts ?? {}).length > 0;
      return {
        pendingAsksBySession: {
          ...s.pendingAsksBySession,
          [sessionId]: nextAsks,
        },
        askDraftsByRequestId: nextAskDrafts,
        ...(prevTel && s.runningSessions[sessionId]
          ? {
              telemetryBySession: {
                ...s.telemetryBySession,
                [sessionId]: closeTelemetryWaitWindowIfIdle(prevTel, Date.now(), hasRemainingWaits),
              },
            }
          : {}),
      };
    });

    try {
      await window.agyDesktop.agent.respondAsk({ requestId, optionIds, customAnswer });
    } catch (err) {
      if (removedItem) {
        set((s) => {
          const current = s.pendingAsksBySession[sessionId] ?? [];
          if (current.some((r) => r.requestId === requestId)) return s;
          const restored = [...current];
          restored.splice(Math.min(removedIdx, restored.length), 0, removedItem);
          const prevTel = s.telemetryBySession[sessionId];
          return {
            pendingAsksBySession: {
              ...s.pendingAsksBySession,
              [sessionId]: restored,
            },
            ...(removedDraft
              ? {
                  askDraftsByRequestId: {
                    ...s.askDraftsByRequestId,
                    [requestId]: removedDraft,
                  },
                }
              : {}),
            ...(prevTel && s.runningSessions[sessionId]
              ? {
                  telemetryBySession: {
                    ...s.telemetryBySession,
                    [sessionId]: openTelemetryWaitWindow(prevTel, Date.now()),
                  },
                }
              : {}),
          };
        });
      }
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  resolvePlan: async (approvalId, decision, permissionMode) => {
    await window.agyDesktop.agent.resolvePlan({ approvalId, decision, permissionMode });
    await get().refreshActiveTranscript();
  },
}));
