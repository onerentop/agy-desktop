import type {
  LanPairedDevice,
  ModelOption,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  QuotaStatus,
  ReviewStatusResult,
  Session,
  SessionMode,
  TranscriptBlock,
  WorkingTreeDiffEntry,
} from "@agy-desktop/shared";

export type HostConnectionKind = "lan" | "tailscale" | "tunnel" | "local";

export interface HostProfile {
  id: string;
  name: string;
  baseUrl: string;
  connectionKind: HostConnectionKind;
  token: string | null;
  deviceId: string | null;
  deviceLabel: string | null;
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
  attachments?: boolean;
  quota?: boolean;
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
  attachments: false,
  quota: false,
};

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
  capabilities: RemoteServerCapabilities;
}

export interface PairResponse {
  token: string;
  device: LanPairedDevice;
}

export interface SseTicketResponse {
  ticket: string;
  expiresInMs: number;
}

export interface ModelsResponse {
  models: ModelOption[];
  defaultModelId: string | null;
  defaultThoughtLevel: string | null;
}

export interface SessionTranscriptResponse {
  session: Session | null;
  blocks: TranscriptBlock[];
  pendingPermissions: PendingPermissionRequest[];
  pendingAsks: PendingAskRequest[];
  pendingPlans: PlanApproval[];
  isRunning: boolean;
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
  mode?: SessionMode;
  permissionMode?: PermissionMode;
  modelId?: string | null;
  thoughtLevel?: string | null;
}

export interface UpdateSessionPayload {
  title?: string;
  mode?: SessionMode;
  permissionMode?: PermissionMode;
  modelId?: string | null;
  thoughtLevel?: string | null;
  pinned?: boolean;
  archived?: boolean;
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
