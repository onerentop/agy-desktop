import type {
  AcpNormalizedEvent,
  PendingAskRequest,
  PendingPermissionRequest,
  QueuedPromptItem,
} from "./acp-events.ts";
import type {
  AppConfig,
  AttachmentInput,
  AuthMethod,
  FileTreeNode,
  ModelOption,
  PermissionMode,
  PlanApproval,
  Project,
  ReviewSnapshot,
  Session,
  SessionMode,
  SlashCommand,
  ThemeMode,
  TranscriptBlock,
  Turn,
} from "./domain.ts";
import type {
  HostPingResult,
  ReviewStatusResult,
  RollbackResult,
  WorkingTreeDiffEntry,
} from "./rpc.ts";

export interface AgyBinaryStatus {
  found: boolean;
  path: string | null;
  source: "override" | "path" | "default" | null;
  version: string | null;
  compatible: boolean;
  warning?: string;
}

export interface AuthStatus {
  method: AuthMethod;
  authenticated: boolean;
  hasApiKey: boolean;
  hasOAuthToken: boolean;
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

export interface PreviewState {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
}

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
    startOAuthLogin: () => Promise<{ authUrl: string }>;
    submitOAuthCode: (codeOrUrl: string) => Promise<{ ok: boolean; error?: string }>;
    cancelOAuthLogin: () => Promise<void>;
    saveApiKey: (apiKey: string) => Promise<{ ok: true }>;
    logout: () => Promise<{ ok: true }>;
    refreshModels: () => Promise<{ models: ModelOption[]; commands: SlashCommand[] }>;
  };
  projects: {
    list: (includeArchived?: boolean) => Promise<Project[]>;
    pickAndOpen: () => Promise<Project | null>;
    openPath: (rootPath: string) => Promise<Project>;
    revealInFolder: (rootPath: string) => Promise<void>;
    update: (input: {
      id: string;
      name?: string;
      pinned?: boolean;
      archived?: boolean;
    }) => Promise<Project>;
  };
  sessions: {
    list: (projectId?: string | null, includeArchived?: boolean) => Promise<Session[]>;
    create: (input: {
      projectId: string | null;
      title?: string;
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
    }) => Promise<Session>;
    delete: (id: string) => Promise<void>;
    fork: (id: string, title?: string) => Promise<Session>;
    getTranscript: (sessionId: string) => Promise<{
      turns: Turn[];
      blocks: TranscriptBlock[];
      planApprovals: PlanApproval[];
      pendingPermissions: PendingPermissionRequest[];
      pendingAsks: PendingAskRequest[];
      queuedPrompts: QueuedPromptItem[];
    }>;
  };
  agent: {
    sendPrompt: (input: SendPromptInput) => Promise<{ turnId: string; queued?: boolean }>;
    removeQueuedPrompt: (sessionId: string, queueItemId: string) => Promise<void>;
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
    searchNames: (projectPath: string, query: string, limit?: number) => Promise<string[]>;
    getPathForFile: (file: File) => string;
  };
  review: {
    status: (projectPath: string) => Promise<ReviewStatusResult>;
    listTurnSnapshots: (sessionId: string) => Promise<ReviewSnapshot[]>;
    workingTreeDiff: (projectPath: string) => Promise<WorkingTreeDiffEntry[]>;
    rollbackSnapshot: (projectPath: string, snapshotId: string) => Promise<RollbackResult>;
    rollbackTurn: (projectPath: string, turnId: string) => Promise<RollbackResult>;
    commit: (
      projectPath: string,
      message: string,
      relPaths?: string[],
    ) => Promise<{ ok: boolean; commitHash?: string; error?: string }>;
  };
  preview: {
    mount: (bounds: PreviewBounds, initialUrl?: string) => Promise<PreviewState>;
    unmount: () => Promise<void>;
    setBounds: (bounds: PreviewBounds) => Promise<void>;
    navigate: (url: string) => Promise<PreviewState>;
    goBack: () => Promise<void>;
    goForward: () => Promise<void>;
    reload: () => Promise<void>;
    openExternal: (url: string) => Promise<void>;
    onStateChange: (listener: (state: PreviewState) => void) => () => void;
  };
}
