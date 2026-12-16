import type { ChildProcess } from "node:child_process";
import type { AcpProcessHost, AcpSessionRuntime } from "@agy-desktop/antigravity-acp";
import type {
  AcpAuthMethod,
  AgentBackendConfig,
  BackendAuthFlowState,
  BackendAuthState,
  BackendNativeSessionCaps,
  EffectiveOrchestratorPair,
  MemoryAttribution,
  OfficialQuotaSnapshot,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
} from "@agy-desktop/shared";

export interface BackendAuthMetaEntry {
  authState: BackendAuthState;
  authMethods: AcpAuthMethod[];
  canLogout: boolean;
  agentVersion: string | null;
  nativeSessions?: BackendNativeSessionCaps;
}

export interface BackendAuthFlowEntry {
  attemptId: string;
  state: BackendAuthFlowState;
  host?: AcpProcessHost;
  pendingUrlPrompt?: {
    flowId: string;
    authUrl: string;
    resolve: (res: { action: "accept" | "decline" }) => void;
  };
  authChild?: ChildProcess;
  unsubTerminalExit?: () => void;
}

export interface AuthTerminalLauncher {
  create: (opts: { cwd: string; title: string; env: Record<string, string> }) =>
    | {
        id: string;
        cwd: string;
      }
    | Promise<{
        id: string;
        cwd: string;
      }>;
  onExit: (cb: (ev: { id: string; exitCode: number | null }) => void) => () => void;
}

export interface OfficialQuotaFetchResponse {
  ok: boolean;
  snapshot: OfficialQuotaSnapshot | null;
  cached?: boolean;
  cooldownUntil?: number | null;
  error?: string;
}

export interface PendingPermissionEntry {
  request: PendingPermissionRequest;
  resolve: (res: { decision: "allow_once" | "allow_session" | "deny"; optionId?: string }) => void;
}

export interface PendingAskEntry {
  request: PendingAskRequest;
  resolve: (res: { optionIds: string[]; customAnswer?: string }) => void;
}

export interface PendingBackendHandoffEntry {
  fromBackendId: string;
  fromLabel: string;
  toBackendId: string;
  toLabel: string;
  switchedAt: number;
}

export interface TurnToolState {
  blockId: string;
  postHookFired?: boolean;
  payload: {
    toolCallId: string;
    title: string;
    kind: string;
    status: "pending" | "in_progress" | "completed" | "failed";
    rawInput?: Record<string, unknown>;
    output?: string;
    changedPaths?: string[];
  };
}

export interface TurnRecoveryContext {
  policyDeniedTools: ReadonlyArray<{ toolKey: string; toolTitle: string; reason: string }>;
  userDeniedTools: ReadonlyArray<{ toolKey: string; toolTitle: string }>;
  failedTools: ReadonlyArray<{ toolTitle: string; output?: string }>;
  isPlanTurn: boolean;
  isWorkerSession: boolean;
  locale?: "zh-CN" | "en-US" | null;
}

export interface OrchestratorTurnState {
  pair: EffectiveOrchestratorPair;
  phase: "planning" | "executing";
  handoffCount: number;
  execToolCallsSinceReview: number;
  reviewDueTriggered: boolean;
  userSteeredDuringExec: boolean;
  planReadOnlyBlocked: boolean;
  planReadOnlyRecoveryCount: number;
  activeBackendId: string;
  plannerBackend: AgentBackendConfig;
  executorBackend: AgentBackendConfig;
  roleRuntimes: Map<string, AcpSessionRuntime>;
  initializedBackends: Set<string>;
  pendingHandoff:
    | { type: "exit_plan"; plan: string }
    | { type: "enter_plan"; reason: string }
    | null;
}

export interface TurnAccumulator {
  turnId: string;
  sessionId: string;
  modelId: string | null;
  projectPath: string | null;
  preTreeOid: string | null;
  preTreeOidPromise: Promise<string | null> | null;
  hasFileSystemMutation: boolean;
  isPlanTurn: boolean;
  planApprovalId: string | null;
  modeRunId: string | null;
  overridePermissionMode: PermissionMode | null;
  effectivePermissionMode?: PermissionMode;
  activeSubagentTools: string[] | null;
  orchestratorState?: OrchestratorTurnState;
  textBlockId: string | null;
  textContent: string;
  totalTextContent: string;
  thinkingBlockId: string | null;
  thinkingContent: string;
  totalThinkingContent: string;
  toolStates: Map<string, TurnToolState>;
  policyDeniedTools: Array<{ toolKey: string; toolTitle: string; reason: string }>;
  userDeniedTools: Array<{ toolKey: string; toolTitle: string }>;
  failedToolsInStage: Array<{ toolTitle: string; output?: string }>;
  autoRecoveryCount: number;
  pendingVisualOutputs?: Array<{ title: string; output: string }>;
  persistChain: Promise<void>;
  pendingSteerPromises: Array<Promise<{ stopReason: string; failed?: boolean }>>;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number;
  accumulatedInputTokens: number;
  accumulatedOutputTokens: number;
  accumulatedThinkingTokens: number;
  accumulatedCachedReadTokens: number;
  hasStageTurnUsageReport: boolean;
  ttftMs: number | null;
  activeDecodeMs: number;
  accumulatedActiveDecodeMs: number;
  autoTitleSeed?: {
    placeholderTitle: string;
    userPrompt: string;
    locale: "zh-CN" | "en-US" | null;
  };
  userPromptText?: string;
  memoryAttribution?: MemoryAttribution | null;
  memoryAttributionBlockId?: string | null;
  speakerBotId?: string | null;
  /** Bot billed for this turn (active Bot of the session, including plain single-Bot chats). */
  billingBotId?: string | null;
  speakerBotName?: string | null;
  startedAt?: number;
  cancelled?: boolean;
  finalized?: boolean;
  cancelForceTimer?: ReturnType<typeof setTimeout>;
  preserveQueueOnCancel?: boolean;
}

export interface TurnUsageAccumulatorTarget {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedReadTokens: number;
  hasStageTurnUsageReport: boolean;
  ttftMs: number | null;
  activeDecodeMs: number;
}
