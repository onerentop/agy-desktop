import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  AttachmentInput,
  BackgroundTaskOutput,
  BackgroundTaskSummary,
  CliModelLabel,
  ComputerUsePolicyState,
  FileTreeNode,
  ManagedTerminalSummary,
  ModelOption,
  OrchestratorSettings,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  Project,
  QueuedPromptItem,
  QuotaStatus,
  RemotePushConfig,
  ReviewSnapshot,
  ReviewStatusResult,
  RollbackResult,
  Session,
  SessionMode,
  SessionOrchestratorOverride,
  SessionTodo,
  TranscriptBlock,
  VoiceSynthesizeResult,
  WorkingTreeDiffEntry,
  WorktreeProbeResult,
} from "@agy-desktop/shared";
import type { CloudflareTunnelController } from "../remoteNetwork.ts";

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

export interface LanWebUiDelegate {
  listSessions: (options?: { includeArchived?: boolean }) => Promise<Session[]>;
  getSessionTranscript: (sessionId: string) => Promise<{
    session: Session | null;
    blocks: TranscriptBlock[];
    pendingPermissions: PendingPermissionRequest[];
    pendingAsks: PendingAskRequest[];
    pendingPlans?: PlanApproval[];
    plans?: PlanApproval[];
    queuedPrompts?: QueuedPromptItem[];
    todos?: SessionTodo[];
    isRunning: boolean;
  }>;
  sendPrompt: (
    sessionId: string,
    text: string,
    attachments?: AttachmentInput[],
  ) => Promise<{ turnId: string; queued?: boolean }>;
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
  onAudit?: (
    action: string,
    summary: string,
    detail?: Record<string, unknown>,
    severity?: "info" | "warn" | "error",
  ) => void;

  // Optional extended capabilities for mobile remote control
  listProjects?: () => Promise<Project[]>;
  listModels?: () => Promise<{
    models: ModelOption[];
    backendModels?: Record<string, ModelOption[]>;
    defaultModelId: string | null;
    defaultThoughtLevel: string | null;
    orchestratorSettings: OrchestratorSettings;
    sessionOrchestratorOverrides: Record<string, SessionOrchestratorOverride>;
    cliModelLabels: CliModelLabel[];
    backends?: Array<{ id: string; kind: string; label: string; enabled: boolean }>;
  }>;
  updateOrchestratorSettings?: (input: {
    orchestratorSettings?: Partial<OrchestratorSettings>;
    sessionId?: string | null;
    sessionOverride?: {
      plannerBackendId?: string | null;
      plannerModelId?: string | null;
      plannerThoughtLevel?: string | null;
    } | null;
  }) => Promise<{
    orchestratorSettings: OrchestratorSettings;
    sessionOrchestratorOverrides: Record<string, SessionOrchestratorOverride>;
  }>;
  createSession?: (input: {
    projectId: string | null;
    title?: string;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
  }) => Promise<Session>;
  updateSession?: (input: {
    id: string;
    title?: string;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
    pinned?: boolean;
    archived?: boolean;
  }) => Promise<Session>;
  deleteSession?: (sessionId: string) => Promise<void>;
  forkSession?: (sessionId: string, title?: string) => Promise<Session>;
  switchSessionBackend?: (input: { sessionId: string; backendId: string }) => Promise<Session>;
  resolvePlan?: (input: {
    approvalId: string;
    decision: "approved" | "rejected";
    permissionMode?: PermissionMode;
  }) => Promise<PlanApproval>;
  getSessionDiff?: (sessionId: string) => Promise<{
    status: ReviewStatusResult;
    entries: WorkingTreeDiffEntry[];
    projectPath: string | null;
  }>;
  getAllPendingApprovals?: () => Promise<{
    permissions: PendingPermissionRequest[];
    asks: PendingAskRequest[];
    plans: PlanApproval[];
  }>;
  translateThought?: (
    text: string,
    targetLang?: string,
  ) => Promise<{ text: string; translated: boolean }>;
  transcribeVoice?: (input: {
    audioBase64: string;
    mimeType?: string;
    language?: string;
    prompt?: string;
  }) => Promise<{ text: string; provider: string }>;
  synthesizeSpeech?: (input: {
    text: string;
    voice?: string;
    rate?: number;
  }) => Promise<VoiceSynthesizeResult>;
  saveRemoteAttachment?: (input: {
    name: string;
    mimeType: string;
    bytes: Buffer;
    type: "image" | "file";
  }) => Promise<AttachmentInput>;
  deleteRemoteAttachment?: (filePath: string) => Promise<void> | void;
  getQuotaStatus?: (options?: { force?: boolean }) => Promise<QuotaStatus>;
  isRemoteFullAccessAllowed?: () => boolean;

  // Top 1-8 extended mobile remote control capabilities
  getQueuedPrompts?: (sessionId: string) => Promise<QueuedPromptItem[]> | QueuedPromptItem[];
  removeQueuedPrompt?: (sessionId: string, itemId: string) => Promise<void> | void;
  steerQueuedPrompt?: (
    sessionId: string,
    itemId: string,
  ) => Promise<{ ok: boolean; turnId?: string; queued?: boolean; reason?: string }>;
  searchSessionFiles?: (
    sessionId: string,
    query: string,
    limit: number,
  ) => Promise<{ projectPath: string | null; files: string[] }>;
  listSessionSkills?: (sessionId: string) => Promise<RemoteSkillSummary[]>;
  compactSession?: (sessionId: string, options?: { focus?: string }) => Promise<unknown>;
  listSessionSnapshots?: (sessionId: string) => Promise<ReviewSnapshot[]>;
  rollbackSessionTurn?: (sessionId: string, turnId: string) => Promise<RollbackResult>;
  listSessionTodos?: (sessionId: string) => Promise<SessionTodo[]>;
  listSessionFileTree?: (
    sessionId: string,
    relDir: string,
    maxDepth: number,
  ) => Promise<{ projectPath: string | null; entries: FileTreeNode[] }>;
  readSessionFile?: (
    sessionId: string,
    relPath: string,
  ) => Promise<{ content: string; truncated: boolean; byteLength?: number }>;
  readSessionImage?: (
    sessionId: string,
    rawPath: string,
  ) => Promise<{
    ok: boolean;
    dataUrl?: string;
    mimeType?: string;
    fileName?: string;
    error?: string;
  }>;
  listBgProcesses?: (
    sessionId: string,
    options?: { all?: boolean },
  ) => Promise<BackgroundTaskSummary[]>;
  getBgProcessOutput?: (id: string) => Promise<BackgroundTaskOutput>;
  stopBgProcess?: (id: string) => Promise<BackgroundTaskSummary | undefined>;
  probeProjectWorktree?: (projectId: string) => Promise<WorktreeProbeResult | null>;
  createWorktreeSession?: (input: {
    projectId: string;
    title?: string;
    baseBranch?: string | null;
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
  }) => Promise<Session>;
  commitSessionChanges?: (
    sessionId: string,
    input: { message: string; relPaths?: string[] },
  ) => Promise<{ ok: boolean; commitHash?: string; error?: string }>;
  listPreviewTargets?: (sessionId: string) => Promise<RemotePreviewTarget[]>;
  readVisualRender?: (
    visualId: string,
  ) =>
    | Promise<
        | { ok: true; visualId: string; html: string; title?: string; height?: number }
        | { ok: false; error: string; status: number }
      >
    | { ok: true; visualId: string; html: string; title?: string; height?: number }
    | { ok: false; error: string; status: number };
  getComputerPolicy?: () => Promise<ComputerUsePolicyState>;
  grantComputerLease?: (input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }) => Promise<ComputerUsePolicyState>;
  emergencyStopComputer?: () => Promise<ComputerUsePolicyState>;
  getComputerEmergencyShortcut?: () => string;
  onPushConfigChanged?: (push: RemotePushConfig) => void | Promise<void>;
  // Interactive terminal remote bridge
  listTerminals?: () => ManagedTerminalSummary[];
  createTerminal?: (
    input?:
      | string
      | {
          cwd?: string | null;
          title?: string | null;
          projectId?: string | null;
          sessionId?: string | null;
        },
  ) => ManagedTerminalSummary | Promise<ManagedTerminalSummary>;
  getTerminalBuffer?: (
    id: string,
    options?: { sinceSeq?: number | null },
  ) => {
    ok: boolean;
    buffer: string;
    delta?: string;
    reset?: boolean;
    seq?: number;
    running: boolean;
    exitCode?: number | null;
    cwd?: string;
    detectedPorts?: number[];
  };
  getTerminalOutput?: (
    id: string,
    options?: { sinceSeq?: number | null },
  ) => {
    ok: boolean;
    buffer: string;
    delta?: string;
    reset?: boolean;
    seq?: number;
    running: boolean;
    exitCode?: number | null;
    cwd?: string;
    detectedPorts?: number[];
  };
  writeTerminal?: (
    id: string,
    input: string,
    options?: { raw?: boolean },
  ) => { ok: boolean; error?: string };
  writeRawTerminal?: (id: string, rawData: string) => { ok: boolean; error?: string };
  renameTerminal?: (id: string, title: string) => { ok: boolean };
  interruptTerminal?: (id: string) => { ok: boolean };
  clearTerminalBuffer?: (id: string) => void;
  closeTerminal?: (id: string) => void;
}

export type LanWebUiServerOptions = LanWebUiDelegate & {
  devicesFilePath?: string;
  allowRemoteFullAccess?: boolean;
  tunnelController?: CloudflareTunnelController;
  pushConfig?: Partial<RemotePushConfig>;
  pushFetchImpl?: typeof fetch;
  mobileWebDistDir?: string;
  preferMobileWebDist?: boolean;
  desktopWebDistDir?: string;
  /** Optional explicit CORS origins allowed to access `/api/*` (never supports `*`). */
  allowedOrigins?: string[];
  /** Optional pre-routing HTTP middleware attached before `server.listen()`. Return true if response was handled. */
  requestMiddleware?: (req: IncomingMessage, res: ServerResponse) => boolean | Promise<boolean>;
};
