import type {
  AcpNormalizedEvent,
  BackgroundTaskSummary,
  CliModelLabel,
  FileTreeNode,
  LanPairedDevice,
  ModelOption,
  OrchestratorSettings,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  QueuedPromptItem,
  QuotaStatus,
  ReviewSnapshot,
  ReviewStatusResult,
  RollbackResult,
  Session,
  SessionMode,
  SessionOrchestratorOverride,
  SessionTodo,
  TranscriptBlock,
  VisualRenderReference,
  WorkingTreeDiffEntry,
  WorktreeProbeResult,
} from "@agy-desktop/shared";

export type {
  BackgroundTaskSummary,
  CliModelLabel,
  FileTreeNode,
  OrchestratorSettings,
  QueuedPromptItem,
  ReviewSnapshot,
  RollbackResult,
  SessionOrchestratorOverride,
  SessionTodo,
  VisualRenderReference,
  WorktreeProbeResult,
};

export type HostConnectionKind = "lan" | "tailscale" | "tunnel" | "local";

export interface HostProfile {
  id: string;
  name: string;
  baseUrl: string;
  connectionKind: HostConnectionKind;
  token: string | null;
  deviceId: string | null;
  deviceLabel: string | null;
  relayHostId?: string | null;
  e2eePublicKey?: string | null;
  directUrls?: string[];
  directToken?: string | null;
  directDeviceId?: string | null;
  preferDirectLan?: boolean;
  lastConnectedAt: number | null;
  latencyMs: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface HostProfileInput {
  id?: string;
  name?: string;
  baseUrl: string;
  connectionKind?: HostConnectionKind;
  token?: string | null;
  deviceId?: string | null;
  deviceLabel?: string | null;
  relayHostId?: string | null;
  e2eePublicKey?: string | null;
}

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "live"
  | "reconnecting"
  | "unauthorized"
  | "offline";

export interface RemoteServerCapabilities {
  projects: boolean;
  models: boolean;
  createSession: boolean;
  updateSession: boolean;
  deleteSession?: boolean;
  forkSession?: boolean;
  diff: boolean;
  plans: boolean;
  approvals: boolean;
  translateThought?: boolean;
  voiceTranscribe?: boolean;
  voiceSynthesize?: boolean;
  attachments?: boolean;
  quota?: boolean;
  promptQueue?: boolean;
  contextPicker?: boolean;
  compact?: boolean;
  snapshots?: boolean;
  todos?: boolean;
  files?: boolean;
  bgProcesses?: boolean;
  worktree?: boolean;
  gitCommit?: boolean;
  preview?: boolean;
  visualRenders?: boolean;
  computerUse?: boolean;
  terminals?: boolean;
  orchestratorSettings?: boolean;
  toolImages?: boolean;
  remotePush?: boolean;
  directBootstrap?: boolean;
}

export const DEFAULT_REMOTE_CAPABILITIES: RemoteServerCapabilities = {
  projects: false,
  models: false,
  createSession: false,
  updateSession: false,
  deleteSession: false,
  forkSession: false,
  diff: false,
  plans: false,
  approvals: false,
  translateThought: false,
  voiceTranscribe: false,
  voiceSynthesize: false,
  attachments: false,
  quota: false,
  promptQueue: false,
  contextPicker: false,
  compact: false,
  snapshots: false,
  todos: false,
  files: false,
  bgProcesses: false,
  worktree: false,
  orchestratorSettings: false,
  toolImages: false,
  gitCommit: false,
  preview: false,
  visualRenders: false,
  computerUse: false,
  terminals: false,
};

export interface RemoteTerminalSummary {
  id: string;
  cwd: string;
  shell: string;
  running: boolean;
  startedAt: number;
  title?: string | null;
  projectId?: string | null;
  sessionId?: string | null;
  exitCode?: number | null;
  seq?: number;
  detectedPorts?: number[];
}

export type CreateRemoteTerminalInput =
  | string
  | {
      cwd?: string | null;
      title?: string | null;
      projectId?: string | null;
      sessionId?: string | null;
    };

export interface RemoteTerminalOutputResponse {
  id: string;
  output: string;
  delta?: string;
  reset?: boolean;
  seq?: number;
  running: boolean;
  exitCode?: number | null;
  cwd: string | null;
  detectedPorts?: number[];
}

export interface MobileTerminalDataSseEvent {
  type: "terminal_data";
  id: string;
  chunk: string;
  seq?: number;
}

export interface MobileTerminalExitSseEvent {
  type: "terminal_exit";
  id: string;
  exitCode: number | null;
}

export interface MobileComputerUseGrant {
  id: string;
  sessionId: string | null;
  grantedAt: number;
  expiresAt: number;
  maxSteps: number;
  stepsUsed: number;
  revoked: boolean;
}

export interface MobileComputerUsePolicyState {
  enabled: boolean;
  defaultMaxSteps: number;
  defaultTtlSeconds: number;
  activeGrant: MobileComputerUseGrant | null;
}

export interface MobileComputerGrantNeededEvent {
  sessionId: string | null;
  toolName: string;
  code: string;
  reason: string;
  timestamp: number;
}

export interface MobileComputerStatusResponse {
  policy: MobileComputerUsePolicyState;
  pendingGrantPrompt: MobileComputerGrantNeededEvent | null;
  lastActionLabel: string | null;
  emergencyShortcut: string;
}

export interface MobileComputerPolicyChangedSseEvent {
  type: "computer_policy_changed";
  policy: MobileComputerUsePolicyState;
  lastActionLabel?: string | null;
  emergencyShortcut?: string;
  reason?: string;
}

export interface MobileComputerGrantNeededSseEvent extends MobileComputerGrantNeededEvent {
  type: "computer_grant_needed";
}

export type MobileSseEvent =
  | AcpNormalizedEvent
  | MobileComputerPolicyChangedSseEvent
  | MobileComputerGrantNeededSseEvent
  | MobileTerminalDataSseEvent
  | MobileTerminalExitSseEvent;

export interface VisualRenderContentResponse {
  ok: boolean;
  visualId: string;
  html: string;
  title?: string;
  height?: number;
  createdAt?: number;
}

export interface UploadedAttachmentResult {
  id: string;
  name: string;
  mimeType: string;
  type: "image" | "file";
  sizeBytes: number;
}

export interface QuotaViewState {
  data: QuotaStatus | null;
  loading: boolean;
  error: string | null;
  fetchedAt: number | null;
}

export type VoiceEngineMode = "desktop" | "device";
export type VoiceLanguageCode = "auto" | "zh-CN" | "en-US" | "ja-JP";

export interface VoiceTranscribeResponse {
  text: string;
  provider?: string;
}

export interface TranslateThoughtResponse {
  text: string;
  translated: boolean;
}

export interface RemoteStatusResponse {
  ok: boolean;
  deviceId: string;
  label: string;
  pairedAt: number;
  allowRemoteFullAccess: boolean;
  directUrls?: string[];
  capabilities: RemoteServerCapabilities;
}

export interface DirectBootstrapResponse {
  ok: boolean;
  directUrls: string[];
  reuseCurrentToken: boolean;
  directToken?: string;
  deviceId?: string;
}

export interface PairResponse {
  token: string;
  device: LanPairedDevice;
}

export interface SseTicketResponse {
  ticket: string;
  expiresInMs: number;
}

export interface RemoteBackendOption {
  id: string;
  kind: string;
  label: string;
  enabled: boolean;
}

export interface ModelsResponse {
  models: ModelOption[];
  backendModels?: Record<string, ModelOption[]>;
  defaultModelId: string | null;
  defaultThoughtLevel: string | null;
  orchestratorSettings?: OrchestratorSettings;
  sessionOrchestratorOverrides?: Record<string, SessionOrchestratorOverride>;
  cliModelLabels?: CliModelLabel[];
  backends?: RemoteBackendOption[];
}

export interface UpdateOrchestratorSettingsPayload {
  orchestratorSettings?: Partial<OrchestratorSettings>;
  sessionId?: string | null;
  sessionOverride?: SessionOrchestratorOverride | null;
}

export interface UpdateOrchestratorSettingsResponse {
  orchestratorSettings: OrchestratorSettings;
  sessionOrchestratorOverrides: Record<string, SessionOrchestratorOverride>;
}

export interface SessionTranscriptResponse {
  session: Session | null;
  blocks: TranscriptBlock[];
  pendingPermissions: PendingPermissionRequest[];
  pendingAsks: PendingAskRequest[];
  pendingPlans: PlanApproval[];
  plans?: PlanApproval[];
  queuedPrompts?: QueuedPromptItem[];
  todos?: SessionTodo[];
  isRunning: boolean;
}

export interface RemoteSkillSummary {
  id: string;
  name: string;
  description: string;
  scope: "global" | "project";
  slug?: string;
}

export interface RemotePreviewTarget {
  id: string;
  title: string;
  url: string;
  port: number;
  path: string;
  source: "preview_tab" | "bg_process";
}

export interface MobileSnippetItem {
  id: string;
  title: string;
  content: string;
  isBuiltin?: boolean;
}

export interface NotificationPrefs {
  onApproval: boolean;
  onComplete: boolean;
  onError: boolean;
  liveActivity?: boolean;
}

export type LiveActivityPhase = "thinking" | "running" | "approval" | "completed" | "error";

export interface LiveActivityUpdateOptions {
  phase: LiveActivityPhase;
  title: string;
  subtitle: string;
  shortText: string;
  sessionId?: string | null;
  tab?: "chat" | "approvals" | "diff" | "hosts";
  progress: number;
  indeterminate?: boolean;
  keepAlive: boolean;
  startedAt?: number | null;
  autoDismissMs?: number;
  requestPermission?: boolean;
}

export interface LiveActivityUpdateResult {
  ok: boolean;
  reason?: string;
  apiLevel?: number;
  promotedSupported?: boolean;
  canPostPromoted?: boolean;
  foregroundActive?: boolean;
}

export interface LiveActivityStatusResult {
  supported: boolean;
  apiLevel: number;
  promotedSupported: boolean;
  canPostNotifications: boolean;
  canPostPromoted: boolean;
  active: boolean;
  foregroundActive: boolean;
  manufacturer: string;
  model: string;
}

export interface SteerPromptResponse {
  ok: boolean;
  turnId?: string;
  queued?: boolean;
  reason?: string;
}

export interface SessionFileSearchResponse {
  projectPath: string | null;
  files: string[];
}

export interface SessionFileTreeResponse {
  projectPath: string | null;
  entries: FileTreeNode[];
}

export interface SessionFileReadResponse {
  path: string;
  content: string;
  truncated: boolean;
  language?: string;
}

export interface SessionImageReadResponse {
  ok: boolean;
  dataUrl: string;
  mimeType: string;
  fileName: string;
}

export interface BgOutputResponse {
  id: string;
  output: string;
  truncated: boolean;
}

export interface GitCommitResponse {
  ok: boolean;
  commitHash?: string;
  error?: string;
}

export interface PreviewContentResponse {
  status: number;
  contentType: string;
  body: string;
  url: string;
}

export interface SessionDiffResponse {
  status: ReviewStatusResult;
  entries: WorkingTreeDiffEntry[];
  projectPath: string | null;
}

export interface ApprovalsSnapshot {
  permissions: PendingPermissionRequest[];
  asks: PendingAskRequest[];
  plans: PlanApproval[];
}

export interface SendPromptResponse {
  ok: true;
  turnId: string;
  queued?: boolean;
}

export interface CreateSessionPayload {
  projectId: string | null;
  title?: string;
  backendId?: string | null;
  mode?: SessionMode;
  permissionMode?: PermissionMode;
  modelId?: string | null;
  thoughtLevel?: string | null;
  botId?: string | null;
  participantBotIds?: string[];
  worktree?: boolean;
  worktreeBranch?: string;
}

export interface UpdateSessionPayload {
  title?: string;
  mode?: SessionMode;
  permissionMode?: PermissionMode;
  modelId?: string | null;
  thoughtLevel?: string | null;
  pinned?: boolean;
  archived?: boolean;
  botId?: string | null;
  participantBotIds?: string[];
  memoryPaused?: boolean;
}

export interface RespondPermissionPayload {
  decision: "allow_once" | "allow_session" | "deny";
  optionId?: string;
}

export interface RespondAskPayload {
  optionIds: string[];
  customAnswer?: string;
}

export interface ResolvePlanPayload {
  decision: "approved" | "rejected";
  permissionMode?: PermissionMode;
}

export interface LiveToolCallItem {
  toolCallId: string;
  title: string;
  kind: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  rawInput?: Record<string, unknown>;
  output?: string;
  changedPaths?: string[];
}

export type LiveProcessTimelineItem =
  | { kind: "thinking"; id: string; text: string }
  | { kind: "tool"; id: string; tool: LiveToolCallItem };

export interface LiveStreamState {
  active: boolean;
  /** True between turn_completed and the subsequent transcript sync to prevent flicker. */
  settling: boolean;
  turnId: string | null;
  startedAt?: number | null;
  text: string;
  thinking: string;
  toolCalls: LiveToolCallItem[];
  /** Unified chronological process timeline matching Desktop's streamingTimeline. */
  timeline?: LiveProcessTimelineItem[];
  runtimeStatus: string | null;
  runtimeMessage: string | null;
}

export interface TranscriptViewState {
  session: Session | null;
  blocks: TranscriptBlock[];
  pendingPermissions: PendingPermissionRequest[];
  pendingAsks: PendingAskRequest[];
  pendingPlans: PlanApproval[];
  plans?: PlanApproval[];
  queuedPrompts?: QueuedPromptItem[];
  todos?: SessionTodo[];
  isRunning: boolean;
  loading: boolean;
  error: string | null;
}

export interface SessionDiffState {
  status: ReviewStatusResult | null;
  entries: WorkingTreeDiffEntry[];
  projectPath: string | null;
  loading: boolean;
  error: string | null;
  fetchedAt: number | null;
}

export interface ParsedPairInput {
  baseUrl: string | null;
  code: string | null;
  connectionKind: HostConnectionKind | null;
  raw: string;
}

export type MobileApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "conflict"
  | "rate_limited"
  | "bad_request"
  | "not_found"
  | "not_implemented"
  | "server_error"
  | "network"
  | "timeout"
  | "unknown";
