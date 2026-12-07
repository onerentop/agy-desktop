import type {
  BackgroundTaskSummary,
  CliModelLabel,
  CreateMentalModelInput,
  DeleteMentalModelInput,
  DistillSkillFromSessionInput,
  DistillSkillFromSessionResult,
  GenerateBotDraftResult,
  LongTermMemoryBankHealth,
  LongTermMemoryBudget,
  LongTermMemoryConfig,
  LongTermMemoryListResult,
  LongTermMemoryMentalModel,
  LongTermMemoryRecallItem,
  LongTermMemoryReflectResult,
  LongTermMemoryTestResult,
  MemoryBotDisposition,
  MemoryBotProfile,
  ModelOption,
  OrchestratorSettings,
  PlanApproval,
  Project,
  ProjectMemory,
  ReviewSnapshot,
  RollbackResult,
  ScheduledTask,
  ScheduledTriggerResult,
  Session,
  SessionOrchestratorOverride,
  SessionTodo,
  WorktreeProbeResult,
} from "@agy-desktop/shared";
import type { StateCreator } from "zustand";
import type { RelayAccountSession, RelayRemoteHost } from "../../services/relayClient.ts";
import type { CreateScheduledTaskInput } from "../../services/scheduledApi.ts";
import type {
  ApprovalsSnapshot,
  BgOutputResponse,
  ConnectionStatus,
  CreateRemoteTerminalInput,
  CreateSessionPayload,
  GitCommitResponse,
  HostConnectionKind,
  HostProfile,
  HostProfileInput,
  LiveStreamState,
  MobileComputerGrantNeededEvent,
  MobileComputerStatusResponse,
  MobileComputerUsePolicyState,
  MobileSnippetItem,
  MobileSseEvent,
  NotificationPrefs,
  PreviewContentResponse,
  QuotaViewState,
  RemoteBackendOption,
  RemotePreviewTarget,
  RemoteServerCapabilities,
  RemoteSkillSummary,
  RemoteTerminalOutputResponse,
  RemoteTerminalSummary,
  ResolvePlanPayload,
  RespondAskPayload,
  RespondPermissionPayload,
  SendPromptResponse,
  SessionDiffState,
  SessionFileReadResponse,
  SessionFileSearchResponse,
  SessionFileTreeResponse,
  SessionImageReadResponse,
  SteerPromptResponse,
  TranscriptViewState,
  TranslateThoughtResponse,
  UpdateOrchestratorSettingsPayload,
  UpdateOrchestratorSettingsResponse,
  UpdateSessionPayload,
  UploadedAttachmentResult,
  VisualRenderContentResponse,
  VoiceEngineMode,
  VoiceLanguageCode,
  VoiceTranscribeResponse,
} from "../../types/mobile.ts";

export interface ComposerAttachmentDraft {
  localId: string;
  remoteId: string | null;
  name: string;
  type: "image" | "file";
  sizeBytes: number;
  previewDataUrl?: string;
  uploading: boolean;
  error?: string;
}

export interface PersistedVoicePrefs {
  voiceEngine: VoiceEngineMode;
  voiceLanguage: VoiceLanguageCode;
  voiceTtsRate: number;
  voiceTtsVoice: string;
}

export interface PersistedHostStorage {
  hosts: HostProfile[];
  activeHostId: string | null;
}

export interface LiveTerminalHint {
  phase: "completed" | "error";
  sessionId: string | null;
  title: string;
  subtitle: string;
  at: number;
}

export interface HostSlice {
  // Multi-host profiles
  hosts: HostProfile[];
  activeHostId: string | null;

  // Cloud Relay account & discovered hosts
  relayAccount: RelayAccountSession | null;
  relayHosts: RelayRemoteHost[];
  relayLoading: boolean;
  relayError: string | null;

  // Actions: Hosts & Relay
  addOrUpdateHost: (input: HostProfileInput) => HostProfile;
  removeHost: (hostId: string) => void;
  selectHost: (hostId: string | null, options?: { autoConnect?: boolean }) => Promise<void>;
  setHostPreferDirectLan: (hostId: string, enabled: boolean) => void;
  loginRelay: (input: {
    relayUrl: string;
    username: string;
    password: string;
    register?: boolean;
  }) => Promise<RelayRemoteHost[]>;
  refreshRelayHosts: () => Promise<RelayRemoteHost[]>;
  connectRelayHost: (host: RelayRemoteHost) => Promise<boolean>;
  logoutRelay: () => void;
}

export interface ConnectionSlice {
  // Connection & server metadata
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  activeRouteUrl: string | null;
  activeRouteKind: HostConnectionKind | null;
  activeRouteUpgraded: boolean;
  capabilities: RemoteServerCapabilities;
  allowRemoteFullAccess: boolean;
  deviceId: string | null;
  deviceLabel: string | null;

  // Actions: Pairing, Connection, Direct Upgrade & SSE
  probeHostLatency: (hostId?: string) => Promise<number | null>;
  pairHost: (input: {
    baseUrl: string;
    code: string;
    name?: string;
    deviceLabel?: string;
    connectionKind?: HostConnectionKind;
  }) => Promise<HostProfile>;
  connectActiveHost: (options?: { forcePrimary?: boolean }) => Promise<boolean>;
  disconnectHost: () => void;
  logoutActiveHost: (revoke?: boolean) => Promise<void>;
  reconnectSse: () => void;
}

export interface SessionSlice {
  // Workspace metadata & sessions
  projects: Project[];
  models: ModelOption[];
  backendModels: Record<string, ModelOption[]>;
  defaultModelId: string | null;
  defaultThoughtLevel: string | null;
  orchestratorSettings: OrchestratorSettings | null;
  sessionOrchestratorOverrides: Record<string, SessionOrchestratorOverride>;
  cliModelLabels: CliModelLabel[];
  backends: RemoteBackendOption[];
  longTermMemoryConfig: LongTermMemoryConfig | null;
  sessions: Session[];
  activeSessionId: string | null;
  syncing: boolean;

  // Actions: Sessions & Sync
  syncAll: () => Promise<void>;
  loadSessions: () => Promise<Session[]>;
  loadLongTermMemoryConfig: () => Promise<LongTermMemoryConfig | null>;
  updateLongTermMemoryConfig: (
    patch: Partial<LongTermMemoryConfig>,
  ) => Promise<LongTermMemoryConfig>;
  updateProjectMemorySettings: (
    projectId: string,
    patch: {
      longTermMemoryEnabled?: boolean;
      longTermMemoryBankId?: string | null;
      shareBotMemory?: boolean;
    },
  ) => Promise<Project>;
  testLongTermMemoryConnection: (override?: {
    baseUrl?: string;
    apiKey?: string;
  }) => Promise<LongTermMemoryTestResult>;
  getLongTermMemorySecretState: () => Promise<{ hasApiKey: boolean }>;
  saveLongTermMemoryApiKey: (apiKey: string) => Promise<{ hasApiKey: boolean }>;
  clearLongTermMemoryApiKey: () => Promise<{ hasApiKey: boolean }>;
  syncLongTermMemoryBankProfile: (input: {
    bankId: string;
    mission?: string;
    disposition?: MemoryBotDisposition;
  }) => Promise<{ ok: boolean; error?: string }>;
  generateLongTermMemoryBotDraft: (input: {
    name: string;
    description?: string;
    locale?: string;
  }) => Promise<GenerateBotDraftResult>;
  listLongTermMemories: (input: {
    bankId: string;
    q?: string;
    type?: string;
    limit?: number;
  }) => Promise<LongTermMemoryListResult>;
  recallLongTermMemories: (input: {
    bankId: string;
    query: string;
    maxTokens?: number;
    budget?: LongTermMemoryBudget;
    tags?: string[];
  }) => Promise<{ items: LongTermMemoryRecallItem[] }>;
  reflectLongTermMemory: (input: {
    bankId: string;
    query: string;
    budget?: LongTermMemoryBudget;
    context?: string;
  }) => Promise<LongTermMemoryReflectResult>;
  retainLongTermMemory: (input: {
    bankId: string;
    content: string;
    context?: string;
    documentId?: string;
    tags?: string[];
    async?: boolean;
  }) => Promise<{ ok: boolean; async?: boolean; operationId?: string | null; error?: string }>;
  invalidateLongTermMemory: (input: {
    bankId: string;
    memoryId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  listLongTermMentalModels: (input: {
    bankId: string;
  }) => Promise<{ items: LongTermMemoryMentalModel[] }>;
  createLongTermMentalModel: (input: CreateMentalModelInput) => Promise<{
    ok: boolean;
    mentalModelId?: string | null;
    operationId?: string | null;
    error?: string;
  }>;
  deleteLongTermMentalModel: (
    input: DeleteMentalModelInput,
  ) => Promise<{ ok: boolean; error?: string }>;
  refreshLongTermMentalModel: (input: {
    bankId: string;
    mentalModelId: string;
  }) => Promise<{ ok: boolean; operationId?: string | null; error?: string }>;
  listProjectMemories: (projectId: string) => Promise<ProjectMemory[]>;
  createProjectMemory: (input: {
    projectId: string;
    title: string;
    content: string;
    enabled?: boolean;
  }) => Promise<ProjectMemory>;
  getLongTermMemoryBankHealth: (bankId: string) => Promise<LongTermMemoryBankHealth>;
  openOrCreateBotSession: (bot: MemoryBotProfile) => Promise<Session>;
  resetBotConversation: (bot: MemoryBotProfile) => Promise<Session>;
  selectSession: (sessionId: string | null) => Promise<void>;
  createSession: (input: CreateSessionPayload) => Promise<Session>;
  updateSession: (sessionId: string, patch: UpdateSessionPayload) => Promise<Session>;
  updateOrchestratorSettings: (
    payload: UpdateOrchestratorSettingsPayload,
  ) => Promise<UpdateOrchestratorSettingsResponse>;
  deleteSession: (sessionId: string) => Promise<void>;
  forkSession: (sessionId: string, title?: string) => Promise<Session>;
  switchSessionBackend: (sessionId: string, backendId: string) => Promise<Session>;
  fetchSessionMarkdown: (sessionId: string) => Promise<{ title: string; markdown: string }>;
  compactSession: (focus?: string, sessionId?: string) => Promise<void>;
  listSessionSkills: (sessionId?: string) => Promise<RemoteSkillSummary[]>;
  listTurnSnapshots: (sessionId?: string) => Promise<ReviewSnapshot[]>;
  rollbackTurnSnapshot: (turnId: string, sessionId?: string) => Promise<RollbackResult>;
  listSessionTodos: (sessionId?: string) => Promise<SessionTodo[]>;
  listScheduledTasks: () => Promise<ScheduledTask[]>;
  createScheduledTask: (input: CreateScheduledTaskInput) => Promise<ScheduledTask>;
  runScheduledTaskNow: (taskId: string) => Promise<ScheduledTriggerResult>;
  distillSkillFromSession: (
    input: DistillSkillFromSessionInput,
  ) => Promise<DistillSkillFromSessionResult>;
}

export interface ChatSlice {
  // Active session views & composer drafts/attachments
  transcript: TranscriptViewState;
  liveStream: LiveStreamState;
  draftsBySession: Record<string, string>;
  attachmentsBySession: Record<string, ComposerAttachmentDraft[]>;
  speakingBlockId: string | null;

  // Actions: Composer, Transcript, Queue, Voice runtime & SSE dispatch
  setSessionDraft: (sessionKey: string, value: string | ((prev: string) => string)) => void;
  setSessionAttachments: (
    sessionKey: string,
    updater:
      | ComposerAttachmentDraft[]
      | ((prev: ComposerAttachmentDraft[]) => ComposerAttachmentDraft[]),
  ) => void;
  clearSessionComposer: (sessionKey: string) => void;
  loadTranscript: (sessionId?: string) => Promise<void>;
  sendPrompt: (
    text: string,
    sessionId?: string,
    attachmentIds?: string[],
  ) => Promise<SendPromptResponse>;
  uploadAttachment: (input: {
    name: string;
    mimeType: string;
    dataBase64: string;
    type: "image" | "file";
  }) => Promise<UploadedAttachmentResult>;
  cancelTurn: (sessionId?: string) => Promise<void>;
  removeQueuedPrompt: (itemId: string, sessionId?: string) => Promise<void>;
  steerQueuedPrompt: (itemId: string, sessionId?: string) => Promise<SteerPromptResponse>;
  transcribeVoice: (input: {
    audioBase64: string;
    mimeType?: string;
    language?: string;
    prompt?: string;
  }) => Promise<VoiceTranscribeResponse>;
  speakBlock: (blockId: string, text: string, overrideVoice?: string) => Promise<void>;
  stopSpeaking: () => Promise<void>;
  translateThought: (text: string, targetLang?: string) => Promise<TranslateThoughtResponse>;
}

export interface EventSlice {
  handleAgyEvent: (event: MobileSseEvent) => void;
}

export interface WorkspaceSlice {
  // Diff, Approvals, Quota, Computer Use & Terminals
  diff: SessionDiffState;
  approvals: ApprovalsSnapshot;
  pendingApprovalCount: number;
  quota: QuotaViewState;
  computerPolicy: MobileComputerUsePolicyState | null;
  computerGrantPrompt: MobileComputerGrantNeededEvent | null;
  computerLastAction: string | null;
  computerBusy: boolean;
  terminalBuffers: Record<string, string>;
  terminalSeqs: Record<string, number>;

  // Actions: Diff, Quota & Approvals
  loadDiff: (options?: { sessionId?: string; silent?: boolean }) => Promise<void>;
  loadQuota: (options?: { force?: boolean; silent?: boolean }) => Promise<void>;
  loadApprovals: () => Promise<ApprovalsSnapshot>;
  respondPermission: (requestId: string, payload: RespondPermissionPayload) => Promise<void>;
  respondAsk: (requestId: string, payload: RespondAskPayload) => Promise<void>;
  resolvePlan: (approvalId: string, payload: ResolvePlanPayload) => Promise<PlanApproval>;

  // Actions: Computer Use
  refreshComputerStatus: () => Promise<MobileComputerStatusResponse | null>;
  grantComputerLease: (input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }) => Promise<MobileComputerUsePolicyState>;
  emergencyStopComputer: () => Promise<MobileComputerUsePolicyState>;
  dismissComputerGrantPrompt: () => void;

  // Actions: Files, BgProcesses, Git, Preview, VisualRender & Terminals
  searchSessionFiles: (
    query: string,
    limit?: number,
    sessionId?: string,
  ) => Promise<SessionFileSearchResponse>;
  listSessionFileTree: (
    dir?: string,
    depth?: number,
    sessionId?: string,
  ) => Promise<SessionFileTreeResponse>;
  readSessionFile: (path: string, sessionId?: string) => Promise<SessionFileReadResponse>;
  readSessionImage: (path: string, sessionId?: string) => Promise<SessionImageReadResponse>;
  listBgProcesses: (all?: boolean, sessionId?: string) => Promise<BackgroundTaskSummary[]>;
  getBgOutput: (id: string) => Promise<BgOutputResponse>;
  stopBgProcess: (id: string) => Promise<{ ok: true; id: string }>;
  probeProjectWorktree: (projectId: string) => Promise<WorktreeProbeResult>;
  commitSessionGit: (
    message: string,
    relPaths?: string[],
    sessionId?: string,
  ) => Promise<GitCommitResponse>;
  listPreviewTargets: (sessionId?: string) => Promise<RemotePreviewTarget[]>;
  issuePreviewProxyUrl: (port: number, path?: string) => Promise<string>;
  fetchPreviewContent: (port: number, path?: string) => Promise<PreviewContentResponse>;
  getVisualRender: (visualId: string) => Promise<VisualRenderContentResponse>;
  listTerminals: () => Promise<{ terminals: RemoteTerminalSummary[]; allowWrite: boolean }>;
  createTerminal: (input?: CreateRemoteTerminalInput) => Promise<RemoteTerminalSummary>;
  getTerminalOutput: (
    id: string,
    options?: { incremental?: boolean },
  ) => Promise<RemoteTerminalOutputResponse>;
  writeTerminal: (id: string, data: string) => Promise<void>;
  writeTerminalRaw: (id: string, data: string) => Promise<void>;
  interruptTerminal: (id: string) => Promise<void>;
  clearTerminalBuffer: (id: string) => Promise<void>;
  closeTerminal: (id: string) => Promise<void>;
}

export interface UiSlice {
  // Voice preferences, snippets, notification prefs & transient error
  voiceEngine: VoiceEngineMode;
  voiceLanguage: VoiceLanguageCode;
  voiceTtsRate: number;
  voiceTtsVoice: string;
  autoSpeakApprovals: boolean;
  handsFreeApproval: boolean;
  snippets: MobileSnippetItem[];
  notificationPrefs: NotificationPrefs;
  lastError: string | null;

  // Actions
  hydrateFromStorage: () => void;
  setVoiceEngine: (engine: VoiceEngineMode) => void;
  setVoiceLanguage: (language: VoiceLanguageCode) => void;
  setVoiceTtsRate: (rate: number) => void;
  setVoiceTtsVoice: (voice: string) => void;
  setAutoSpeakApprovals: (enabled: boolean) => void;
  setHandsFreeApproval: (enabled: boolean) => void;
  addSnippet: (input: { title: string; content: string }) => MobileSnippetItem;
  updateSnippet: (id: string, patch: { title?: string; content?: string }) => void;
  removeSnippet: (id: string) => void;
  setNotificationPrefs: (patch: Partial<NotificationPrefs>) => void;
  clearError: () => void;
}

export type MobileStoreState = HostSlice &
  ConnectionSlice &
  SessionSlice &
  ChatSlice &
  EventSlice &
  WorkspaceSlice &
  UiSlice;

export type MobileState = MobileStoreState;

export type MobileSliceCreator<T> = StateCreator<MobileStoreState, [], [], T>;
