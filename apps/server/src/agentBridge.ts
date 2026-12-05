import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AcpAccountTier,
  type AcpMcpServerInput,
  AcpRuntimeCoordinator,
  AcpSessionPool,
  type AcpSessionRuntime,
  type AgyProfile,
  AntigravityAuthManager,
  BUILTIN_AGENT_BACKENDS,
  cleanupCliQuotaHome,
  cleanupManagedAgentFiles,
  clearAgyBinaryCache,
  enrichNodeStdioMcpServers,
  getBackendCapabilities,
  hasBackendRuntimeConfigChanged,
  mergeBackendConfigs,
  prepareProfile,
  probeAgyBinaryStatus,
  probeSystemKeychainAgyAccount,
  resolveAgyBinary,
  resolveBackendSpawnSpec,
  snapshotKeychainTokenToProfile,
  sweepStaleTempDirsAsync,
} from "@agy-desktop/antigravity-acp";
import {
  type AcpNormalizedEvent,
  type AgentBackendConfig,
  type AgentBackendStatus,
  type AgyBinaryStatus,
  type AppConfig,
  AppConfigSchema,
  type AttachmentInput,
  type AuthProfile,
  type AuthStatus,
  type CustomMode,
  type CustomSubagent,
  extractToolCallImagePaths,
  type InstructionsSnapshot,
  isCloudOrchestratorModel,
  isCustomOrchestratorModel,
  isPreviewableImagePath,
  type ModelOption,
  mergeNormalizedModelCatalog,
  type NotificationKind,
  normalizeModelOption,
  type OfficialQuotaSnapshot,
  type PendingAskRequest,
  type PendingPermissionRequest,
  type PermissionMode,
  type PlanApproval,
  type Project,
  parseSessionContextRefs,
  type QueuedPromptItem,
  type RateLimitNotice,
  type SendPromptInput,
  type Session,
  type ToolImageSource,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import { shell } from "./hostPlatform.ts";
import { BackendAuthController } from "./agent/backendAuthFlow.ts";
import {
  BACKEND_HANDOFF_DEFAULT_MAX_CHARS,
  buildBackendHandoffContextBlock,
  extractTrailingBackendHandoff,
} from "./agent/backendHandoff.ts";
import { BackendManagementService } from "./agent/backendManagement.ts";
import {
  API_KEY_SECRET_NAME,
  CANCEL_FORCE_SETTLE_MS,
  HOT_CACHE_TTL_MS,
  MAX_IDLE_PREATTACHED_SESSIONS,
  MAX_ORCHESTRATOR_HANDOFFS,
  MAX_TURN_AUTO_RECOVERIES,
  ORCHESTRATOR_REVIEW_CADENCE_CALLS,
  PREATTACH_DEBOUNCE_MS,
} from "./agent/constants.ts";
import { ContextCompactionService } from "./agent/contextCompaction.ts";
import { ModelCatalogService } from "./agent/modelCatalog.ts";
import {
  buildToolFailureRecoveryPrompt,
  isOrchestratorHandoffToolCall,
  isOrchestratorPlanBlockedTool,
  resolveAutomaticOrchestratorHandoff,
} from "./agent/orchestratorHelpers.ts";
import { AgentQuotaService } from "./agent/quotaService.ts";
import { StreamPersistenceService } from "./agent/streamPersistence.ts";
import {
  applyUsageUpdatedToTurnAccumulator,
  buildOpenOfficialCliUsageSpawnSpec,
  extractBaseSessionIdFromSlot,
  isAcceptEditsAllowedToolCall,
  isDangerousAutoToolCall,
  isMutatingToolCall,
  resolveEffectiveSubagentPermissionMode,
  settleTodosOnTurnEnd,
} from "./agent/toolPolicies.ts";
import type {
  AuthTerminalLauncher,
  BackendAuthFlowEntry,
  BackendAuthMetaEntry,
  OfficialQuotaFetchResponse,
  PendingAskEntry,
  PendingBackendHandoffEntry,
  PendingPermissionEntry,
  TurnAccumulator,
  TurnRecoveryContext,
  TurnUsageAccumulatorTarget,
} from "./agent/types.ts";
import {
  buildCompactionLlmPrompt,
  buildCompactionSummary,
  buildPriorHistoryReplay,
  estimateTokens,
  sanitizeLlmCompactionSummary,
} from "./compaction.ts";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import type { ExtensionsService } from "./extensionsService.ts";
import type { RustHostClient } from "./hostClient.ts";
import { runLifecycleHooks } from "./lifecycleHooksService.ts";
import {
  buildEffectivePrompt,
  buildOrchestratorExecutionPrompt,
  buildOrchestratorPlanningDirective,
  deriveCleanAutoTitle,
  evaluateModeRunGate,
  inferModeRunStage,
  parseInvokedSkill,
  parseInvokedSubagent,
  resolveFileLineReferences,
  resolveGlobalSystemPrompt,
  resolvePostTurnModeRunAction,
} from "./promptContext.ts";
import type { SecretStore } from "./secrets.ts";
import { buildSessionHandoffContext } from "./sessionContextHandoff.ts";

export type { TurnRecoveryContext, TurnUsageAccumulatorTarget };
export {
  applyUsageUpdatedToTurnAccumulator,
  buildOpenOfficialCliUsageSpawnSpec,
  buildToolFailureRecoveryPrompt,
  extractBaseSessionIdFromSlot,
  isAcceptEditsAllowedToolCall,
  isDangerousAutoToolCall,
  isMutatingToolCall,
  isOrchestratorHandoffToolCall,
  isOrchestratorPlanBlockedTool,
  MAX_ORCHESTRATOR_HANDOFFS,
  MAX_TURN_AUTO_RECOVERIES,
  ORCHESTRATOR_REVIEW_CADENCE_CALLS,
  resolveAutomaticOrchestratorHandoff,
  resolveEffectiveSubagentPermissionMode,
  settleTodosOnTurnEnd,
};

export { buildBackendHandoffContextBlock };

export class AgentBridge {
  private readonly userDataDir: string;
  private readonly host: RustHostClient;
  private readonly secrets: SecretStore;
  private readonly extensions: ExtensionsService;
  private readonly pool = new AcpSessionPool();
  private readonly authManager = new AntigravityAuthManager();
  private readonly emitEvent: (event: AcpNormalizedEvent) => void;
  private readonly onNotify?: (input: {
    kind: NotificationKind;
    title: string;
    body: string;
    sessionId?: string | null;
    alwaysRecord?: boolean;
  }) => void;
  private readonly onRunningChanged?: () => void;
  private readonly getBuiltInMcpServers?: (sessionId: string) => AcpMcpServerInput[];
  private readonly onRebindPrewarmSession?: (fromSessionId: string, toSessionId: string) => void;
  private readonly onReleasePrewarmSession?: (prewarmSessionId: string) => void;
  private readonly onSessionClosed?: (sessionId: string) => void;
  private readonly turnSettledListeners = new Set<
    (info: {
      sessionId: string;
      status: "completed" | "cancelled" | "error";
      finalText: string;
      errorMessage?: string;
    }) => void
  >();
  private readonly turnFinishedListeners = new Set<
    (event: {
      sessionId: string;
      turnId: string;
      status: "completed" | "failed" | "cancelled";
    }) => void
  >();
  private cachedBackendStatuses: AgentBackendStatus[] | null = null;
  private cachedBackendStatusesAt = 0;
  private readonly permissionRequestListeners = new Set<
    (request: PendingPermissionRequest) => void
  >();
  private readonly onTurnCancelled?: (sessionId: string) => void;
  private readonly onTurnSettled?: (event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "cancelled" | "error";
    replyPreview: string;
    error?: string;
  }) => void;
  private readonly hasPendingSyncChildren?: (parentSessionId: string) => boolean;
  private readonly awaitPendingSyncChildren?: (
    parentSessionId: string,
    options?: { isCancelled?: () => boolean },
  ) => Promise<{ count: number; summaryPrompt: string } | null>;
  private readonly logger?: DiagnosticsLogger;
  private readonly compactionSummarizer?: (input: {
    sessionId: string;
    prompt: string;
    modelId: string | null;
  }) => Promise<{ summary: string; modelId: string | null }>;
  private readonly titleGenerator?: (input: {
    sessionId: string;
    prompt: string;
    modelId: string | null;
  }) => Promise<string | null>;

  private readonly pendingPermissions = new Map<string, PendingPermissionEntry>();
  private readonly pendingAsks = new Map<string, PendingAskEntry>();
  private readonly activeTurns = new Map<string, TurnAccumulator>();
  private readonly startingTurnSessions = new Set<string>();
  private readonly cancelledStartingSessions = new Set<string>();
  private readonly compactingSessions = new Set<string>();
  private readonly activePlanApprovalBySession = new Map<string, string>();
  private readonly promptQueues = new Map<string, QueuedPromptItem[]>();
  private readonly staleRuntimeSessions = new Set<string>();
  private readonly appliedSystemPromptBySession = new Map<string, string>();
  private readonly appliedSubagentRosterBySession = new Map<string, string>();
  private readonly appliedTurnDirectivesBySession = new Map<string, string>();
  private readonly pendingBackendHandoffBySession = new Map<string, PendingBackendHandoffEntry>();
  private readonly cleanedManagedProfiles = new Set<string>();
  private readonly notifiedUntrustedHooks = new Set<string>();
  private readonly approvedToolImagePaths = new Set<string>();
  private readonly runtimeCoordinator = new AcpRuntimeCoordinator();
  private readonly backendAuthMeta = new Map<string, BackendAuthMetaEntry>();
  private readonly authFlowsByBackend = new Map<string, BackendAuthFlowEntry>();
  private authTerminalLauncher: AuthTerminalLauncher | null = null;
  private readonly probeGraceWaiters = new Map<string, () => void>();

  setAuthTerminalLauncher(launcher: {
    create: (opts: { cwd: string; title: string; env: Record<string, string> }) => {
      id: string;
      cwd: string;
    };
    onExit: (cb: (ev: { id: string; exitCode: number | null }) => void) => () => void;
  }): void {
    this.authTerminalLauncher = launcher;
  }

  getApprovedToolImagePaths(): ReadonlySet<string> {
    return this.approvedToolImagePaths;
  }

  private recordApprovedToolImagePath(rawPath: string, workspacePath?: string | null): void {
    const trimmed = rawPath.trim();
    if (!trimmed || !isPreviewableImagePath(trimmed)) return;
    let decoded = trimmed.replace(/[?#].*$/, "");
    if (/^file:\/\//i.test(decoded)) {
      try {
        decoded = fileURLToPath(decoded);
      } catch {
        decoded = decoded.replace(/^file:\/\/\/?/i, "");
      }
    }
    if (/^\/[a-zA-Z]:[\\/]/.test(decoded)) {
      decoded = decoded.slice(1);
    }
    let resolved: string;
    if (path.isAbsolute(decoded) || /^[a-zA-Z]:[\\/]/.test(decoded)) {
      resolved = path.resolve(decoded);
    } else if (workspacePath?.trim()) {
      resolved = path.resolve(workspacePath.trim(), decoded);
    } else {
      return;
    }
    const MAX_APPROVED_TOOL_IMAGES = 500;
    if (this.approvedToolImagePaths.has(resolved)) {
      this.approvedToolImagePaths.delete(resolved);
    } else if (this.approvedToolImagePaths.size >= MAX_APPROVED_TOOL_IMAGES) {
      const oldest = this.approvedToolImagePaths.values().next().value;
      if (oldest !== undefined) {
        this.approvedToolImagePaths.delete(oldest);
      }
    }
    this.approvedToolImagePaths.add(resolved);
  }

  approveToolImagesFromToolCall(tool: ToolImageSource, workspacePath?: string | null): void {
    const paths = extractToolCallImagePaths(tool);
    for (const p of paths) {
      this.recordApprovedToolImagePath(p, workspacePath);
    }
  }

  private approveImageAttachments(
    attachments?: ReadonlyArray<AttachmentInput>,
    workspacePath?: string | null,
  ): void {
    if (!attachments || attachments.length === 0) return;
    for (const att of attachments) {
      if (att.type === "image" && typeof att.path === "string" && att.path.trim()) {
        this.recordApprovedToolImagePath(att.path, workspacePath);
      }
    }
  }

  approveToolImagesFromBlocks(
    blocks: ReadonlyArray<TranscriptBlock>,
    workspacePath?: string | null,
  ): void {
    for (const block of blocks) {
      if (!block.payload || typeof block.payload !== "object") {
        continue;
      }
      const p = block.payload as Record<string, unknown>;
      if (block.role === "user" && block.kind === "text" && Array.isArray(p.attachments)) {
        for (const rawAtt of p.attachments) {
          if (!rawAtt || typeof rawAtt !== "object") continue;
          const att = rawAtt as Record<string, unknown>;
          if (att.type === "image" && typeof att.path === "string" && att.path.trim()) {
            this.recordApprovedToolImagePath(att.path, workspacePath);
          }
        }
        continue;
      }
      if (block.kind !== "tool_call") {
        continue;
      }
      this.approveToolImagesFromToolCall(
        {
          title: typeof p.title === "string" ? p.title : undefined,
          kind: typeof p.kind === "string" ? p.kind : undefined,
          status: typeof p.status === "string" ? p.status : undefined,
          rawInput:
            p.rawInput && typeof p.rawInput === "object" && !Array.isArray(p.rawInput)
              ? (p.rawInput as Record<string, unknown>)
              : undefined,
          output: typeof p.output === "string" ? p.output : undefined,
          changedPaths: Array.isArray(p.changedPaths)
            ? p.changedPaths.filter((x): x is string => typeof x === "string")
            : undefined,
        },
        workspacePath,
      );
    }
  }
  private readonly accountTierByProfile = new Map<string, AcpAccountTier>();
  private readonly officialQuotaByProfile = new Map<string, OfficialQuotaSnapshot>();
  private readonly officialQuotaByBackend = new Map<string, OfficialQuotaSnapshot>();
  private readonly claudeQuotaCooldownByBackend = new Map<string, number>();
  private readonly claudeQuotaTierByBackend = new Map<string, string>();
  private readonly officialQuotaInFlight = new Map<string, Promise<OfficialQuotaFetchResponse>>();
  private readonly rateLimitedModels = new Map<string, RateLimitNotice>();
  private readonly turnCompletionWaiters = new Map<
    string,
    Array<(res: { status: "completed" | "cancelled" | "error"; error?: string }) => void>
  >();
  private cachedConfig: AppConfig | null = null;
  private cachedActiveProfile: AuthProfile | null = null;
  private cachedProjects: { value: Project[]; expiresAt: number } | null = null;
  private readonly cachedUserMcpByProject = new Map<
    string,
    { value: AcpMcpServerInput[]; expiresAt: number }
  >();
  private readonly cachedInstructionsByProject = new Map<
    string,
    { value: InstructionsSnapshot | null; expiresAt: number }
  >();
  private readonly cachedSubagentsByPath = new Map<
    string,
    { value: CustomSubagent[]; expiresAt: number }
  >();
  private preattachTimer: ReturnType<typeof setTimeout> | null = null;
  private preattachTargetSessionId: string | null = null;
  private readonly backendAuth: BackendAuthController;
  private readonly quotaService: AgentQuotaService;
  private readonly compactionService: ContextCompactionService;
  private readonly modelCatalog: ModelCatalogService;
  private readonly backendManagement: BackendManagementService;
  private readonly streamPersistence: StreamPersistenceService;

  constructor(options: {
    userDataDir: string;
    host: RustHostClient;
    secrets: SecretStore;
    extensions: ExtensionsService;
    emitEvent: (event: AcpNormalizedEvent) => void;
    onNotify?: (input: {
      kind: NotificationKind;
      title: string;
      body: string;
      sessionId?: string | null;
      alwaysRecord?: boolean;
    }) => void;
    onRunningChanged?: () => void;
    getBuiltInMcpServers?: (sessionId: string) => AcpMcpServerInput[];
    onRebindPrewarmSession?: (fromSessionId: string, toSessionId: string) => void;
    onReleasePrewarmSession?: (prewarmSessionId: string) => void;
    onSessionClosed?: (sessionId: string) => void;
    onTurnCancelled?: (sessionId: string) => void;
    onTurnSettled?: (event: {
      sessionId: string;
      turnId: string;
      status: "completed" | "cancelled" | "error";
      replyPreview: string;
      error?: string;
    }) => void;
    hasPendingSyncChildren?: (parentSessionId: string) => boolean;
    awaitPendingSyncChildren?: (
      parentSessionId: string,
      options?: { isCancelled?: () => boolean },
    ) => Promise<{ count: number; summaryPrompt: string } | null>;
    logger?: DiagnosticsLogger;
    compactionSummarizer?: (input: {
      sessionId: string;
      prompt: string;
      modelId: string | null;
    }) => Promise<{ summary: string; modelId: string | null }>;
    titleGenerator?: (input: {
      sessionId: string;
      prompt: string;
      modelId: string | null;
    }) => Promise<string | null>;
  }) {
    this.userDataDir = options.userDataDir;
    this.host = options.host;
    this.secrets = options.secrets;
    this.extensions = options.extensions;
    this.emitEvent = (event: AcpNormalizedEvent) => {
      options.emitEvent(event);
      if (event.type === "permission_request" && this.permissionRequestListeners.size > 0) {
        for (const listener of this.permissionRequestListeners) {
          try {
            listener(event.request);
          } catch {
            // Isolate listener errors
          }
        }
      }
    };
    this.onNotify = options.onNotify;
    this.onRunningChanged = options.onRunningChanged;
    this.getBuiltInMcpServers = options.getBuiltInMcpServers;
    this.onRebindPrewarmSession = options.onRebindPrewarmSession;
    this.onReleasePrewarmSession = options.onReleasePrewarmSession;
    this.onSessionClosed = options.onSessionClosed;
    this.onTurnCancelled = options.onTurnCancelled;
    this.onTurnSettled = options.onTurnSettled;
    this.hasPendingSyncChildren = options.hasPendingSyncChildren;
    this.awaitPendingSyncChildren = options.awaitPendingSyncChildren;
    this.logger = options.logger;
    this.compactionSummarizer = options.compactionSummarizer;
    this.titleGenerator = options.titleGenerator;
    prepareProfile(options.userDataDir, "default");
    // Run stale runtime temp-dir sweep asynchronously in the background (T3 Code pattern)
    // so main-process startup never blocks synchronously on os.tmpdir() traversal.
    void sweepStaleTempDirsAsync().catch(() => {});

    this.quotaService = new AgentQuotaService({
      userDataDir: this.userDataDir,
      host: this.host,
      secrets: this.secrets,
      logger: this.logger,
      accountTierByProfile: this.accountTierByProfile,
      officialQuotaByProfile: this.officialQuotaByProfile,
      officialQuotaByBackend: this.officialQuotaByBackend,
      claudeQuotaCooldownByBackend: this.claudeQuotaCooldownByBackend,
      claudeQuotaTierByBackend: this.claudeQuotaTierByBackend,
      officialQuotaInFlight: this.officialQuotaInFlight,
      rateLimitedModels: this.rateLimitedModels,
      backendAuthMeta: this.backendAuthMeta,
      apiKeySecretName: (slug) => this.apiKeySecretName(slug),
      resolveProfileDir: (slug) => this.resolveProfileDir(slug),
      resolveBackendById: (backendId, cfg) => this.resolveBackendById(backendId, cfg),
      hydrateBackendEnv: (backend) => this.hydrateBackendEnv(backend),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      updateConfig: (patch) => this.updateConfig(patch),
      getActiveProfileRecord: (forceRefresh) => this.getActiveProfileRecord(forceRefresh),
      getAuthStatus: () => this.getAuthStatus(),
    });

    this.backendAuth = new BackendAuthController({
      userDataDir: this.userDataDir,
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
      authFlowsByBackend: this.authFlowsByBackend,
      backendAuthMeta: this.backendAuthMeta,
      officialQuotaByBackend: this.officialQuotaByBackend,
      claudeQuotaCooldownByBackend: this.claudeQuotaCooldownByBackend,
      claudeQuotaTierByBackend: this.claudeQuotaTierByBackend,
      getAuthTerminalLauncher: () => this.authTerminalLauncher,
      clearBackendStatusCache: () => {
        this.cachedBackendStatuses = null;
      },
      emitEvent: (event) => this.emitEvent(event),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      updateConfig: (patch) => this.updateConfig(patch),
      resolveBackendById: (backendId, cfg) => this.resolveBackendById(backendId, cfg),
      resolveNonAgyBackendProfile: (backendId) => this.resolveNonAgyBackendProfile(backendId),
      prepareBackendAuthEnv: (backendId) => this.prepareBackendAuthEnv(backendId),
      saveBackend: (config) => this.saveBackend(config),
      invalidateRuntimes: (opts) => this.invalidateRuntimes(opts),
      verifyBackendAuth: (backendId) => this.verifyBackendAuth(backendId),
      refreshBackendModels: (backendId, opts) => this.refreshBackendModels(backendId, opts),
    });

    this.modelCatalog = new ModelCatalogService({
      userDataDir: this.userDataDir,
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
      secrets: this.secrets,
      pool: this.pool,
      runtimeCoordinator: this.runtimeCoordinator,
      logger: this.logger,
      backendAuthMeta: this.backendAuthMeta,
      probeGraceWaiters: this.probeGraceWaiters,
      getCachedConfig: () => this.cachedConfig,
      emitEvent: (event) => this.emitEvent(event),
      apiKeySecretName: (slug) => this.apiKeySecretName(slug),
      resolveProfileDir: (slug) => this.resolveProfileDir(slug),
      resolveNonAgyBackendProfile: (backendId) => this.resolveNonAgyBackendProfile(backendId),
      resolveBackendById: (backendId, cfg) => this.resolveBackendById(backendId, cfg),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      updateConfig: (patch) => this.updateConfig(patch),
      getActiveProfileRecord: (forceRefresh) => this.getActiveProfileRecord(forceRefresh),
      recordAccountTier: (slug, tier) => this.recordAccountTier(slug, tier),
      augmentBuiltinEnvAuthMethods: (kind, methods) =>
        this.backendAuth.processHelper.augmentBuiltinEnvAuthMethods(kind, methods),
      makeCallbacks: (allowedRoots, options) => this.makeCallbacks(allowedRoots, options),
    });

    this.compactionService = new ContextCompactionService({
      userDataDir: this.userDataDir,
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
      host: this.host,
      secrets: this.secrets,
      pool: this.pool,
      logger: this.logger,
      activeTurns: this.activeTurns,
      startingTurnSessions: this.startingTurnSessions,
      compactingSessions: this.compactingSessions,
      appliedSystemPromptBySession: this.appliedSystemPromptBySession,
      appliedSubagentRosterBySession: this.appliedSubagentRosterBySession,
      appliedTurnDirectivesBySession: this.appliedTurnDirectivesBySession,
      compactionSummarizer: this.compactionSummarizer,
      titleGenerator: this.titleGenerator,
      emitEvent: (event) => this.emitEvent(event),
      apiKeySecretName: (slug) => this.apiKeySecretName(slug),
      resolveProfileDir: (slug) => this.resolveProfileDir(slug),
      resolveNonAgyBackendProfile: (backendId) => this.resolveNonAgyBackendProfile(backendId),
      resolveBackendById: (backendId, cfg) => this.resolveBackendById(backendId, cfg),
      resolveSessionBackendConfig: (session, cfg) => this.resolveSessionBackendConfig(session, cfg),
      sanitizeSessionModelForBackend: (modelId, backend, cfg) =>
        this.sanitizeSessionModelForBackend(modelId, backend, cfg),
      resolveRealModelTarget: (
        desiredModelId,
        desiredThoughtLevel,
        cfg,
        sessionId,
        roleForBackground,
        sessionBackendId,
      ) =>
        this.resolveRealModelTarget(
          desiredModelId,
          desiredThoughtLevel,
          cfg,
          sessionId,
          roleForBackground,
          sessionBackendId,
        ),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      getActiveProfileRecord: (forceRefresh) => this.getActiveProfileRecord(forceRefresh),
    });

    this.backendManagement = new BackendManagementService({
      userDataDir: this.userDataDir,
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
      host: this.host,
      secrets: this.secrets,
      pool: this.pool,
      backendAuthMeta: this.backendAuthMeta,
      authFlowsByBackend: this.authFlowsByBackend,
      officialQuotaByBackend: this.officialQuotaByBackend,
      claudeQuotaCooldownByBackend: this.claudeQuotaCooldownByBackend,
      claudeQuotaTierByBackend: this.claudeQuotaTierByBackend,
      startingTurnSessions: this.startingTurnSessions,
      staleRuntimeSessions: this.staleRuntimeSessions,
      appliedSystemPromptBySession: this.appliedSystemPromptBySession,
      appliedSubagentRosterBySession: this.appliedSubagentRosterBySession,
      appliedTurnDirectivesBySession: this.appliedTurnDirectivesBySession,
      pendingBackendHandoffBySession: this.pendingBackendHandoffBySession,
      getCachedBackendStatuses: () => this.cachedBackendStatuses,
      getCachedBackendStatusesAt: () => this.cachedBackendStatusesAt,
      setCachedBackendStatuses: (statuses, at) => {
        this.cachedBackendStatuses = statuses;
        this.cachedBackendStatusesAt = at;
      },
      emitEvent: (event) => this.emitEvent(event),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      updateConfig: (patch) => this.updateConfig(patch),
      backendEnvSecretName: (backendId, envKey) => this.backendEnvSecretName(backendId, envKey),
      hydrateBackendEnv: (backend) => this.hydrateBackendEnv(backend),
      maskBackendStatus: (status) => this.maskBackendStatus(status),
      resolveBackendById: (backendId, cfg) => this.resolveBackendById(backendId, cfg),
      resolveNonAgyBackendProfile: (backendId) => this.resolveNonAgyBackendProfile(backendId),
      resolveSessionBackendConfig: (session, cfg) => this.resolveSessionBackendConfig(session, cfg),
      isSessionRunning: (sessionId) => this.isSessionRunning(sessionId),
      invalidateRuntimes: (opts) => this.invalidateRuntimes(opts),
      cleanupBackendAuthFlow: (backendId) => this.cleanupBackendAuthFlow(backendId),
    });

    this.streamPersistence = new StreamPersistenceService({
      host: this.host,
      logger: this.logger,
      activeTurns: this.activeTurns,
      pendingPermissions: this.pendingPermissions,
      pendingAsks: this.pendingAsks,
      probeGraceWaiters: this.probeGraceWaiters,
      onNotify: this.onNotify,
      getCachedConfig: () => this.cachedConfig,
      emitEvent: (event) => this.emitEvent(event),
      updateConfig: (patch) => this.updateConfig(patch),
      getActiveTurnRuntime: (sessionId) => this.getActiveTurnRuntime(sessionId),
      approveToolImagesFromToolCall: (tool, workspacePath) =>
        this.approveToolImagesFromToolCall(tool, workspacePath),
      recordRateLimitHit: (modelId, retryAttempt, message, backendId) =>
        this.recordRateLimitHit(modelId, retryAttempt, message, backendId),
      recordLearnedBackendModelOptions: (backendId, modelId, thoughtLevels) =>
        this.recordLearnedBackendModelOptions(backendId, modelId, thoughtLevels),
      notifyUntrustedProjectHooks: (sessionId, info) =>
        this.notifyUntrustedProjectHooks(sessionId, info),
      emitPermissionRequest: (request) => {
        for (const listener of this.permissionRequestListeners) {
          try {
            listener(request);
          } catch {
            // Isolate listener errors
          }
        }
      },
    });
  }

  listActiveSessionIds(): string[] {
    return [...this.activeTurns.keys()];
  }

  getActiveWorkspacePaths(): string[] {
    const paths = new Set<string>();
    for (const acc of this.activeTurns.values()) {
      if (acc.projectPath) {
        paths.add(acc.projectPath);
      }
    }
    return [...paths];
  }

  subscribeTurnSettled(
    listener: (info: {
      sessionId: string;
      status: "completed" | "cancelled" | "error";
      finalText: string;
      errorMessage?: string;
    }) => void,
  ): () => void {
    this.turnSettledListeners.add(listener);
    return () => {
      this.turnSettledListeners.delete(listener);
    };
  }

  onTurnFinished(
    listener: (event: {
      sessionId: string;
      turnId: string;
      status: "completed" | "failed" | "cancelled";
    }) => void,
  ): () => void {
    this.turnFinishedListeners.add(listener);
    return () => {
      this.turnFinishedListeners.delete(listener);
    };
  }

  private notifyTurnFinished(event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "failed" | "cancelled";
  }): void {
    if (this.turnFinishedListeners.size === 0) return;
    for (const listener of this.turnFinishedListeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener errors
      }
    }
  }

  subscribePermissionRequest(listener: (request: PendingPermissionRequest) => void): () => void {
    this.permissionRequestListeners.add(listener);
    return () => {
      this.permissionRequestListeners.delete(listener);
    };
  }

  isSessionRunning(sessionId: string): boolean {
    return this.activeTurns.has(sessionId);
  }

  isSessionActiveOrStarting(sessionId: string): boolean {
    return this.activeTurns.has(sessionId) || this.startingTurnSessions.has(sessionId);
  }

  getActiveSubagentTools(sessionId: string): string[] | null {
    const tools = this.activeTurns.get(sessionId)?.activeSubagentTools;
    return tools && tools.length > 0 ? [...tools] : null;
  }

  async waitForSessionIdle(
    sessionId: string,
    timeoutMs = 30_000,
  ): Promise<{ settled: boolean; status?: string; error?: string }> {
    const active = this.activeTurns.get(sessionId);
    if (!active) {
      return { settled: true, status: "idle" };
    }
    const safeTimeout = Number.isFinite(timeoutMs) ? timeoutMs : 30_000;
    const clamped = Math.max(200, Math.min(170_000, Math.round(safeTimeout)));
    return await new Promise<{ settled: boolean; status?: string; error?: string }>((resolve) => {
      let done = false;
      const waiter = (res: { status: "completed" | "cancelled" | "error"; error?: string }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ settled: true, status: res.status, error: res.error });
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        const list = this.turnCompletionWaiters.get(active.turnId);
        if (list) {
          const idx = list.indexOf(waiter);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) this.turnCompletionWaiters.delete(active.turnId);
        }
        resolve({ settled: false, status: "running" });
      }, clamped);
      const list = this.turnCompletionWaiters.get(active.turnId) ?? [];
      list.push(waiter);
      this.turnCompletionWaiters.set(active.turnId, list);
    });
  }

  async branchAndTruncate(input: {
    sessionId: string;
    fromBlockId?: string | null;
    fromTurnId?: string | null;
    branchTitle?: string | null;
  }): Promise<{ session: Session; branch: Session }> {
    if (this.activeTurns.has(input.sessionId)) {
      throw new Error("Cannot edit or regenerate while a turn is currently running.");
    }
    this.appliedSystemPromptBySession.delete(input.sessionId);
    this.appliedSubagentRosterBySession.delete(input.sessionId);
    this.appliedTurnDirectivesBySession.delete(input.sessionId);
    await this.pool.closeSession(input.sessionId).catch(() => {});
    return await this.host.call("session.branchAndTruncate", input);
  }

  private apiKeySecretName(slug: string): string {
    return slug === "default" ? API_KEY_SECRET_NAME : `${API_KEY_SECRET_NAME}:${slug}`;
  }

  private resolveProfileDir(slug: string): AgyProfile {
    return prepareProfile(this.userDataDir, slug);
  }

  invalidateCaches(): void {
    this.cachedConfig = null;
    this.cachedActiveProfile = null;
    this.cachedProjects = null;
    this.cachedUserMcpByProject.clear();
    this.cachedInstructionsByProject.clear();
    this.cachedSubagentsByPath.clear();
    clearAgyBinaryCache();
  }

  private ensureManagedAgentFilesCleaned(profileDir: AgyProfile): void {
    if (this.cleanedManagedProfiles.has(profileDir.geminiHome)) return;
    this.cleanedManagedProfiles.add(profileDir.geminiHome);
    cleanupManagedAgentFiles(profileDir);
  }

  private async getCachedProjects(): Promise<Project[]> {
    const now = Date.now();
    if (this.cachedProjects && this.cachedProjects.expiresAt > now) {
      return this.cachedProjects.value;
    }
    const projects = await this.host.call("project.list", { includeArchived: true });
    this.cachedProjects = { value: projects, expiresAt: now + HOT_CACHE_TTL_MS };
    return projects;
  }

  private async getCachedUserMcpServers(
    projectId: string | null | undefined,
  ): Promise<AcpMcpServerInput[]> {
    const key = projectId ?? "__global__";
    const now = Date.now();
    const hit = this.cachedUserMcpByProject.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
    const rawServers = await this.extensions
      .getEffectiveMcpServers(projectId ?? null)
      .catch(() => []);
    const compileCacheDir = path.join(this.userDataDir, "node-compile-cache");
    const servers = enrichNodeStdioMcpServers(rawServers, compileCacheDir);
    this.cachedUserMcpByProject.set(key, { value: servers, expiresAt: now + HOT_CACHE_TTL_MS });
    return servers;
  }

  private async getCachedInstructions(
    projectId: string | null | undefined,
  ): Promise<InstructionsSnapshot | null> {
    const key = projectId ?? "__global__";
    const now = Date.now();
    const hit = this.cachedInstructionsByProject.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
    const snap = await this.extensions.getInstructions(projectId ?? null).catch(() => null);
    this.cachedInstructionsByProject.set(key, { value: snap, expiresAt: now + HOT_CACHE_TTL_MS });
    return snap;
  }

  private async getCachedSubagents(
    projectPath: string | null | undefined,
  ): Promise<CustomSubagent[]> {
    const key = projectPath ?? "__global__";
    const now = Date.now();
    const hit = this.cachedSubagentsByPath.get(key);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
    const subs = await this.extensions.listSubagents(projectPath ?? null).catch(() => []);
    this.cachedSubagentsByPath.set(key, { value: subs, expiresAt: now + HOT_CACHE_TTL_MS });
    return subs;
  }

  private computeProjectStandbyKey(
    cwd: string,
    additionalDirs: string[],
    userMcpServers: AcpMcpServerInput[],
    systemPromptAppend?: string | null,
  ): string {
    const normalizedDirs = [...additionalDirs]
      .map((d) => d.trim())
      .filter(Boolean)
      .sort();
    const mcpFingerprint = [...userMcpServers]
      .filter((s) => s.enabled !== false)
      .map(
        (s) =>
          `${s.name}|${s.transport}|${s.command ?? ""}|${(s.args ?? []).join(",")}|${s.url ?? ""}`,
      )
      .sort()
      .join(";");
    const sysPromptHash = systemPromptAppend?.trim()
      ? crypto.createHash("sha256").update(systemPromptAppend.trim()).digest("hex").slice(0, 12)
      : "";
    return JSON.stringify({
      cwd,
      dirs: normalizedDirs,
      mcp: mcpFingerprint,
      builtIn: Boolean(this.getBuiltInMcpServers),
      sysPrompt: sysPromptHash,
    });
  }

  private async prewarmProjectWorkspace(params: {
    projectId: string | null;
    cwd: string;
    additionalDirs: string[];
    cfg: AppConfig;
    activeProfile: AuthProfile;
    binaryPath: string;
    userMcpServers?: AcpMcpServerInput[];
  }): Promise<void> {
    if (!this.onRebindPrewarmSession) return;
    const userMcpServers =
      params.userMcpServers ?? (await this.getCachedUserMcpServers(params.projectId));
    const profileDir = this.resolveProfileDir(params.activeProfile.slug);
    const systemPromptAppend = resolveGlobalSystemPrompt(
      this.extensions.getGlobalInstructionsContent(),
      params.cfg.systemPrompt,
    );
    const projectKey = this.computeProjectStandbyKey(
      params.cwd,
      params.additionalDirs,
      userMcpServers,
      systemPromptAppend,
    );
    if (this.pool.hasWarmProjectStandby(projectKey)) return;

    const prewarmSessionId = `prewarm:${crypto.randomUUID()}`;
    const builtInMcpServers = this.getBuiltInMcpServers?.(prewarmSessionId) ?? [];
    const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
    const mcpServers: AcpMcpServerInput[] = [
      ...userMcpServers,
      ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
    ];

    const prewarmTarget = this.resolveRealModelTarget(
      params.cfg.defaultModelId,
      params.cfg.defaultThoughtLevel,
      params.cfg,
      null,
      "planner",
    );
    await this.pool.prewarmProjectSession({
      prewarmSessionId,
      projectKey,
      cwd: params.cwd,
      additionalDirs: params.additionalDirs,
      mcpServers,
      systemPromptAppend,
      defaultModelId: prewarmTarget.modelId,
      defaultThoughtLevel: isCloudOrchestratorModel(
        params.cfg.cachedModels.find((m) => m.id === prewarmTarget.modelId) ??
          prewarmTarget.modelId,
      )
        ? null
        : (prewarmTarget.thoughtLevel ?? "medium"),
      binaryPath: params.binaryPath,
      profile: profileDir,
      authMethod: params.activeProfile.authMethod,
      apiKey: this.secrets.get(this.apiKeySecretName(params.activeProfile.slug)),
      vertexProject: params.activeProfile.vertexProject,
      vertexLocation: params.activeProfile.vertexLocation,
      vertexCredentialsPath: params.activeProfile.vertexCredentialsPath,
      networkProxy: params.cfg.networkProxy,
      includeDefaultCustomizations: true,
      onRelease: (id) => {
        this.onReleasePrewarmSession?.(id);
      },
    });
    if (this.pool.hasWarmProjectStandby(projectKey)) {
      this.logger?.log(
        "acp",
        "info",
        `Pre-warmed project-ready ACP session (cwd=${params.cwd}, warmStandby=${this.pool.warmStandbyCount()})`,
      );
    }
  }

  private cancelPendingPreattach(): void {
    if (this.preattachTimer) {
      clearTimeout(this.preattachTimer);
      this.preattachTimer = null;
    }
    this.preattachTargetSessionId = null;
  }

  async getActiveProfileRecord(forceRefresh = false): Promise<AuthProfile> {
    if (!forceRefresh && this.cachedActiveProfile) {
      return this.cachedActiveProfile;
    }
    const profile = await this.host.call("profile.getActive", {});
    this.cachedActiveProfile = profile;
    return profile;
  }

  async prewarm(): Promise<void> {
    try {
      const [cfg, authStatus] = await Promise.all([this.getConfig(), this.getAuthStatus()]);
      if (!authStatus.authenticated) return;
      const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
      if (!resolved.found || !resolved.path) return;

      const activeProfile = await this.getActiveProfileRecord();
      const profileDir = this.resolveProfileDir(activeProfile.slug);
      this.ensureManagedAgentFilesCleaned(profileDir);

      await this.pool.prewarmStandby({
        binaryPath: resolved.path,
        profile: profileDir,
        authMethod: activeProfile.authMethod,
        apiKey: this.secrets.get(this.apiKeySecretName(activeProfile.slug)),
        vertexProject: activeProfile.vertexProject,
        vertexLocation: activeProfile.vertexLocation,
        vertexCredentialsPath: activeProfile.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: true,
      });
      this.logger?.log(
        "acp",
        "info",
        `Pre-warmed standby ACP pool (profile=${activeProfile.slug}, warm=${this.pool.warmStandbyCount()})`,
      );
      // Note: Do NOT eagerly open an unclaimed Level-2 `prewarm:*` session on startup because
      // `agy acp` shares MCP registrations across multiplexed sessions; an unclaimed `prewarm:*`
      // session would claim the primary `agy-browser` alias before resumed user sessions attach.
      // Level-1 shared host prewarm already eliminates the 2.5-4s process/OAuth cold start.
    } catch {
      // Non-fatal background prewarm
    }
  }

  /**
   * Debounced speculative pre-attach when the user opens/selects a session in the UI.
   * Only claims an already-warm standby runtime (never triggers a cold 3-4s spawn) so
   * pressing Enter dispatches `session/prompt` with ~0ms connection wait.
   */
  schedulePreattachSession(sessionId: string): void {
    if (!sessionId) return;
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning
    ) {
      return;
    }
    this.cancelPendingPreattach();
    this.preattachTargetSessionId = sessionId;
    this.preattachTimer = setTimeout(() => {
      const target = this.preattachTargetSessionId;
      this.preattachTimer = null;
      this.preattachTargetSessionId = null;
      if (target) {
        void this.preattachSessionNow(target).catch(() => {});
      }
    }, PREATTACH_DEBOUNCE_MS);
  }

  private async preattachSessionNow(sessionId: string): Promise<void> {
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning
    ) {
      return;
    }
    // Never trigger a cold spawn solely from browsing sessions in the sidebar.
    if (!this.pool.hasWarmStandby()) {
      return;
    }

    const [cfg, session] = await Promise.all([
      this.getConfig(),
      this.host.call("session.get", { id: sessionId }),
    ]);
    if (!session) return;
    if (
      this.activeTurns.has(sessionId) ||
      this.startingTurnSessions.has(sessionId) ||
      this.pool.get(sessionId)?.isRunning ||
      !this.pool.hasWarmStandby()
    ) {
      return;
    }

    const backend = await this.resolveSessionBackendConfig(session, cfg);
    if (
      !session.parentSessionId &&
      session.mode !== "plan" &&
      isCustomOrchestratorModel(session.modelId ?? cfg.defaultModelId)
    ) {
      const preTarget = this.resolveRealModelTarget(
        session.modelId ?? cfg.defaultModelId,
        session.thoughtLevel ?? cfg.defaultThoughtLevel,
        cfg,
        session.id,
        "planner",
        backend.id,
      );
      const prePair = preTarget.orchestratorPair;
      if (
        prePair &&
        !prePair.isSingleModelDegenerate &&
        prePair.planner.backendId &&
        prePair.planner.backendId.trim() !== backend.id
      ) {
        return;
      }
    }
    const isAntigravityBackend = backend.kind === "antigravity";
    const backendCapabilities = getBackendCapabilities(backend.kind);
    if (!backendCapabilities.supportsPrewarmPool) {
      return;
    }

    let resolvedAgyPath: string | null = null;
    let activeProfile: AuthProfile | null = null;
    if (isAntigravityBackend) {
      const resolved = resolveAgyBinary(backend.command?.trim() || cfg.agyBinaryOverride);
      if (!resolved.found || !resolved.path) return;
      resolvedAgyPath = resolved.path;
      activeProfile = await this.getActiveProfileRecord();
    }

    let projectPath: string | null = null;
    let additionalDirs: string[] = [];
    let isRemoteWorkspace = false;
    if (session.projectId) {
      const projects = await this.getCachedProjects();
      const proj = projects.find((p) => p.id === session.projectId);
      if (proj) {
        if (proj.remoteHostId && proj.remotePath) {
          isRemoteWorkspace = true;
        } else {
          projectPath = proj.rootPath;
          additionalDirs = proj.roots.filter((r) => !r.isPrimary).map((r) => r.path);
        }
      }
    }

    const effectiveWorkspacePath = isRemoteWorkspace ? null : (session.worktreePath ?? projectPath);
    const cwd = effectiveWorkspacePath ?? os.tmpdir();
    const userMcpServers = await this.getCachedUserMcpServers(session.projectId);
    const builtInMcpServers = this.getBuiltInMcpServers?.(sessionId) ?? [];
    const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
    const mcpServers: AcpMcpServerInput[] = [
      ...userMcpServers,
      ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
    ];
    const systemPromptAppend = resolveGlobalSystemPrompt(
      this.extensions.getGlobalInstructionsContent(),
      cfg.systemPrompt,
    );

    const ensureResult = isAntigravityBackend
      ? await (() => {
          const profile = activeProfile!;
          const profileDir = this.resolveProfileDir(profile.slug);
          const canClaimProjectStandby =
            backendCapabilities.supportsPrewarmPool &&
            !session.acpSessionId &&
            !session.parentSessionId &&
            Boolean(this.onRebindPrewarmSession);
          const projectStandbyKey = canClaimProjectStandby
            ? this.computeProjectStandbyKey(cwd, additionalDirs, userMcpServers, systemPromptAppend)
            : null;
          return this.pool.ensureStarted({
            sessionId,
            cwd,
            additionalDirs,
            mcpServers,
            systemPromptAppend,
            backendId: backend.id,
            backendKind: backend.kind,
            binaryPath: resolvedAgyPath!,
            profile: profileDir,
            authMethod: profile.authMethod,
            apiKey: this.secrets.get(this.apiKeySecretName(profile.slug)),
            vertexProject: profile.vertexProject,
            vertexLocation: profile.vertexLocation,
            vertexCredentialsPath: profile.vertexCredentialsPath,
            networkProxy: cfg.networkProxy,
            includeDefaultCustomizations: true,
            resumeAcpSessionId: session.acpSessionId,
            projectStandbyKey,
            onRebindPrewarmSession: this.onRebindPrewarmSession,
            callbacks: this.makeCallbacks(
              effectiveWorkspacePath ? [effectiveWorkspacePath, ...additionalDirs] : [],
            ),
          });
        })()
      : await (() => {
          const spawnOverride = resolveBackendSpawnSpec(backend, {
            networkProxy: cfg.networkProxy,
            profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
            bridgesRootDir: this.bridgesRootDir,
            acpToolsRootDir: this.acpToolsRootDir,
          });
          return this.pool.ensureStarted({
            sessionId,
            cwd,
            additionalDirs,
            mcpServers,
            systemPromptAppend,
            backendId: backend.id,
            backendKind: backend.kind,
            spawnOverride,
            binaryPath: spawnOverride.command,
            profile: this.resolveNonAgyBackendProfile(backend.id),
            authMethod: "oauth-personal",
            networkProxy: cfg.networkProxy,
            includeDefaultCustomizations: false,
            resumeAcpSessionId: session.acpSessionId,
            projectStandbyKey: null,
            callbacks: this.makeCallbacks(
              effectiveWorkspacePath ? [effectiveWorkspacePath, ...additionalDirs] : [],
              { backendKind: backend.kind },
            ),
          });
        })();

    const { started, fromStandby } = ensureResult;

    // Always replenish Level-2 project standby in the background (whether this attach hit or
    // missed) so subsequent chats in this workspace consistently hit the ~10ms fast path.
    if (
      isAntigravityBackend &&
      backendCapabilities.supportsPrewarmPool &&
      activeProfile &&
      resolvedAgyPath &&
      effectiveWorkspacePath &&
      !session.parentSessionId
    ) {
      void this.prewarmProjectWorkspace({
        projectId: session.projectId,
        cwd,
        additionalDirs,
        cfg,
        activeProfile,
        binaryPath: resolvedAgyPath,
        userMcpServers,
      }).catch(() => {});
    }

    if (started) {
      if (isAntigravityBackend && activeProfile && started.accountTier) {
        this.recordAccountTier(activeProfile.slug, started.accountTier);
      }
      if (started.acpSessionId && started.acpSessionId !== session.acpSessionId) {
        void this.host
          .call("session.update", {
            id: session.id,
            acpSessionId: started.acpSessionId,
          })
          .catch(() => {});
      }
      this.logger?.log(
        "acp",
        "info",
        `Speculatively pre-attached session=${session.id} (standby=${String(Boolean(fromStandby))})`,
      );
    }

    await this.pool.evictIdleSessions(
      MAX_IDLE_PREATTACHED_SESSIONS,
      (slotId) => {
        const baseId = extractBaseSessionIdFromSlot(slotId);
        return this.activeTurns.has(baseId) || this.startingTurnSessions.has(baseId);
      },
      sessionId,
    );
  }

  hasPendingRuntimeRestart(sessionId: string): boolean {
    return this.staleRuntimeSessions.has(sessionId);
  }

  private isRuntimeSlotBusy(slotId: string): boolean {
    const baseId = extractBaseSessionIdFromSlot(slotId);
    return (
      this.activeTurns.has(baseId) ||
      this.startingTurnSessions.has(baseId) ||
      Boolean(this.pool.get(slotId)?.isTurnActive)
    );
  }

  async invalidateRuntimes(options?: { backendId?: string }): Promise<void> {
    const targetBackendId = options?.backendId?.trim();
    if (targetBackendId) {
      this.invalidateCaches();
      this.runtimeCoordinator.invalidateInstance(targetBackendId);
      const deferredBaseIds = new Set<string>();
      await this.pool.closeBackendRuntimes(targetBackendId, {
        isBusy: (slotId) => this.isRuntimeSlotBusy(slotId),
        onDeferred: (slotId) => {
          const baseId = extractBaseSessionIdFromSlot(slotId);
          deferredBaseIds.add(baseId);
          this.staleRuntimeSessions.add(baseId);
        },
      });
      for (const slotId of this.pool.listSessionIds()) {
        if (this.pool.getSessionBackendId(slotId) === targetBackendId) {
          const baseId = extractBaseSessionIdFromSlot(slotId);
          if (!deferredBaseIds.has(baseId) && !this.isRuntimeSlotBusy(slotId)) {
            this.staleRuntimeSessions.delete(baseId);
          }
        }
      }
      if (targetBackendId === "antigravity") {
        void this.prewarm().catch(() => {});
      }
      return;
    }

    this.cancelPendingPreattach();
    this.invalidateCaches();
    this.runtimeCoordinator.clear();
    const idleToClose: string[] = [];
    for (const slotId of this.pool.listSessionIds()) {
      const baseId = extractBaseSessionIdFromSlot(slotId);
      if (this.isRuntimeSlotBusy(slotId)) {
        this.staleRuntimeSessions.add(baseId);
      } else {
        this.staleRuntimeSessions.delete(baseId);
        idleToClose.push(slotId);
      }
    }
    await Promise.allSettled([
      this.pool.invalidateStandby(),
      ...idleToClose.map((id) => this.pool.closeSession(id)),
    ]);
    // Re-warm standby lazily with updated settings so the next new session stays instant
    void this.prewarm().catch(() => {});
  }

  private async emitOrchestratorPhaseNotice(
    acc: TurnAccumulator,
    plainLine: string,
  ): Promise<void> {
    await this.host
      .call("transcript.appendBlock", {
        sessionId: acc.sessionId,
        turnId: acc.turnId,
        role: "system",
        kind: "text",
        payload: { text: plainLine },
      })
      .catch(() => {});
  }

  private async snapshotAndResetStageTokens(acc: TurnAccumulator): Promise<void> {
    await acc.persistChain.catch(() => {});
    acc.accumulatedInputTokens += acc.inputTokens;
    acc.accumulatedOutputTokens += acc.outputTokens;
    acc.accumulatedThinkingTokens += acc.thinkingTokens;
    acc.accumulatedCachedReadTokens += acc.cachedReadTokens;
    acc.accumulatedActiveDecodeMs += acc.activeDecodeMs;
    acc.inputTokens = 0;
    acc.outputTokens = 0;
    acc.thinkingTokens = 0;
    acc.cachedReadTokens = 0;
    acc.activeDecodeMs = 0;
    acc.hasStageTurnUsageReport = false;
  }

  private async dispatchPromptAndWaitWithSteers<
    TFailure = unknown,
    TResult extends { stopReason: string; turnFailure?: TFailure | null } = {
      stopReason: string;
      turnFailure?: TFailure | null;
    },
  >(
    acc: TurnAccumulator,
    runtime: {
      sendPrompt(turnId: string, text: string, attachments?: AttachmentInput[]): Promise<TResult>;
    },
    turnId: string,
    promptText: string,
    attachments: AttachmentInput[] = [],
  ): Promise<TResult> {
    let res = await runtime.sendPrompt(turnId, promptText, attachments);
    while (acc.pendingSteerPromises.length > 0 && !acc.cancelled && !acc.finalized) {
      const batch = acc.pendingSteerPromises.splice(0, acc.pendingSteerPromises.length);
      const steerResults = await Promise.all(batch);
      const lastSteer = steerResults[steerResults.length - 1];
      if (lastSteer && !lastSteer.failed && lastSteer.stopReason) {
        res = {
          ...res,
          stopReason: lastSteer.stopReason,
        };
      }
    }
    return res;
  }

  private buildBackendModelsMap(cfg: AppConfig | null | undefined): Record<string, ModelOption[]> {
    return this.modelCatalog.buildBackendModelsMap(cfg);
  }

  private recordLearnedBackendModelOptions(
    ...args: Parameters<ModelCatalogService["recordLearnedBackendModelOptions"]>
  ): void {
    this.modelCatalog.recordLearnedBackendModelOptions(...args);
  }

  private sanitizeSessionModelForBackend(
    ...args: Parameters<ModelCatalogService["sanitizeSessionModelForBackend"]>
  ): string | null {
    return this.modelCatalog.sanitizeSessionModelForBackend(...args);
  }

  private resolveRealModelTarget(
    ...args: Parameters<ModelCatalogService["resolveRealModelTarget"]>
  ) {
    return this.modelCatalog.resolveRealModelTarget(...args);
  }

  handleOrchestratorHandoff(input: {
    sessionId: string;
    type: "exit_plan" | "enter_plan";
    payload: string;
  }): { ok: boolean; message: string } {
    const acc = this.activeTurns.get(input.sessionId);
    if (!acc?.orchestratorState) {
      return {
        ok: false,
        message:
          "Orchestrator handoff rejected: this session is not currently in an active Plan-and-Execute turn.",
      };
    }
    const st = acc.orchestratorState;
    if (input.type === "exit_plan") {
      if (st.phase !== "planning") {
        return {
          ok: false,
          message: "orchestrator_exit_plan can only be called during the Planner phase.",
        };
      }
      if (st.handoffCount >= MAX_ORCHESTRATOR_HANDOFFS) {
        return {
          ok: false,
          message:
            "Maximum Plan-and-Execute handoffs reached for this turn. Present your final response directly to the user.",
        };
      }
      st.pendingHandoff = { type: "exit_plan", plan: input.payload };
      return {
        ok: true,
        message:
          "Plan accepted. Stop immediately (call no more tools) so control hands off to the Executor model now.",
      };
    }
    if (st.phase !== "executing") {
      return {
        ok: false,
        message: "orchestrator_enter_plan can only be called during the Executor phase.",
      };
    }
    if (st.handoffCount >= MAX_ORCHESTRATOR_HANDOFFS - 1) {
      return {
        ok: false,
        message:
          "Maximum Plan-and-Execute handoffs reached for this turn. Summarize what is complete and any remaining blockers directly to the user.",
      };
    }
    st.pendingHandoff = { type: "enter_plan", reason: input.payload };
    return {
      ok: true,
      message:
        "Handback requested. Stop immediately (call no more tools) so control returns to the Planner model now.",
    };
  }

  async getConfig(forceRefresh = false): Promise<AppConfig> {
    if (!forceRefresh && this.cachedConfig) {
      return this.cachedConfig;
    }
    const raw = await this.host.call("config.getAll", {});
    const parsed = AppConfigSchema.parse(raw);
    if (parsed.cachedModels.length > 0) {
      parsed.cachedModels = parsed.cachedModels.map(normalizeModelOption);
    }
    this.cachedConfig = parsed;
    return parsed;
  }

  async updateConfig(patch: Partial<AppConfig>): Promise<AppConfig> {
    const hasBackendRuntimePatch =
      patch.agyBinaryOverride !== undefined || patch.agentBackends !== undefined;
    const prevConfig = hasBackendRuntimePatch
      ? (this.cachedConfig ?? (await this.getConfig().catch(() => null)))
      : null;

    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        await this.host.call("config.set", { key, value });
      }
    }
    this.cachedConfig = null;
    if (patch.agyBinaryOverride !== undefined) {
      clearAgyBinaryCache();
    }
    if (hasBackendRuntimePatch) {
      this.cachedBackendStatuses = null;
      this.cachedBackendStatusesAt = 0;
    }
    const nextConfig = await this.getConfig(true);
    if (hasBackendRuntimePatch) {
      await this.refreshRuntimesForBackendConfigChange(prevConfig, nextConfig, patch);
    }
    return nextConfig;
  }

  /**
   * Hot-refreshes live pooled ACP runtimes when `agyBinaryOverride` or `agentBackends[]` changes:
   * - Clears binary & backend status caches.
   * - Immediately stops/disposes idle runtimes whose backend was disabled or whose runtime config changed.
   * - Marks busy runtimes (`activeTurns` / `startingTurnSessions` / `isTurnActive`) as stale so they are
   *   gracefully released right after their current turn finishes without interrupting generation.
   */
  private async refreshRuntimesForBackendConfigChange(
    prevConfig: AppConfig | null,
    nextConfig: AppConfig,
    patch: Partial<AppConfig>,
  ): Promise<void> {
    const prevMerged = prevConfig ? mergeBackendConfigs(prevConfig.agentBackends) : [];
    const nextMerged = mergeBackendConfigs(nextConfig.agentBackends);
    const prevById = new Map(prevMerged.map((b) => [b.id, b] as const));
    const nextById = new Map(nextMerged.map((b) => [b.id, b] as const));

    const affectedBackendIds = new Set<string>();
    const prevOverride = prevConfig?.agyBinaryOverride?.trim() || null;
    const nextOverride = nextConfig.agyBinaryOverride?.trim() || null;
    const agyOverrideChanged =
      patch.agyBinaryOverride !== undefined &&
      (prevConfig === null || prevOverride !== nextOverride);

    if (agyOverrideChanged) {
      clearAgyBinaryCache();
      affectedBackendIds.add("antigravity");
      for (const backend of [...prevMerged, ...nextMerged]) {
        if (backend.kind === "antigravity") {
          affectedBackendIds.add(backend.id);
        }
      }
    }

    if (patch.agentBackends !== undefined) {
      if (prevConfig === null) {
        for (const backend of nextMerged) {
          affectedBackendIds.add(backend.id);
        }
        for (const slotId of this.pool.listSessionIds()) {
          const bId = this.pool.getSessionBackendId(slotId);
          if (bId) affectedBackendIds.add(bId);
        }
      } else {
        for (const [id, prevBackend] of prevById.entries()) {
          const nextBackend = nextById.get(id);
          if (!nextBackend || hasBackendRuntimeConfigChanged(prevBackend, nextBackend)) {
            affectedBackendIds.add(id);
          }
        }
        for (const [id, nextBackend] of nextById.entries()) {
          if (!prevById.has(id) || nextBackend.enabled === false) {
            // If a newly added or disabled backend somehow has a live runtime slot, refresh it
            for (const slotId of this.pool.listSessionIds()) {
              if (this.pool.getSessionBackendId(slotId) === id) {
                affectedBackendIds.add(id);
                break;
              }
            }
          }
        }
      }
    }

    if (affectedBackendIds.size === 0) {
      return;
    }

    this.cachedBackendStatuses = null;
    this.cachedBackendStatusesAt = 0;

    for (const backendId of affectedBackendIds) {
      const targetMeta = nextById.get(backendId) ?? prevById.get(backendId);
      if (backendId === "antigravity" || targetMeta?.kind === "antigravity") {
        clearAgyBinaryCache();
      }
      await this.invalidateRuntimes({ backendId });
    }
  }

  private get bridgesRootDir(): string {
    return path.join(this.userDataDir, "backend-bridges");
  }

  private get acpToolsRootDir(): string {
    return path.join(this.userDataDir, "acp-tools");
  }

  private resolveNonAgyBackendProfile(backendId: string): AgyProfile {
    const safeId = backendId.replace(/[^a-zA-Z0-9._-]/g, "_") || "custom";
    const base = path.join(this.userDataDir, "backends", safeId);
    return {
      geminiHome: base,
      acpDir: path.join(base, "acp"),
      tokenPath: path.join(base, "token.json"),
    };
  }

  private static readonly BACKEND_SECRET_MASK = "••••••••";
  private static readonly SENSITIVE_BACKEND_ENV_KEY_RE =
    /(key|token|secret|password|auth|credential)/i;

  private backendEnvSecretName(backendId: string, envKey: string): string {
    return `backend-env-${backendId}-${envKey}`;
  }

  private hydrateBackendEnv(backend: AgentBackendConfig): AgentBackendConfig {
    const rawEnv = backend.env ?? {};
    const hydrated: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawEnv)) {
      if (AgentBridge.SENSITIVE_BACKEND_ENV_KEY_RE.test(k)) {
        const stored = this.secrets.get(this.backendEnvSecretName(backend.id, k));
        if (stored !== null && stored !== "") {
          hydrated[k] = stored;
        } else if (v && v !== AgentBridge.BACKEND_SECRET_MASK) {
          hydrated[k] = v;
        }
      } else {
        hydrated[k] = v;
      }
    }
    return {
      ...backend,
      args: backend.args ? [...backend.args] : undefined,
      env: hydrated,
    };
  }

  private maskBackendEnv(env?: Record<string, string> | null): Record<string, string> {
    if (!env) return {};
    const masked: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) {
      if (AgentBridge.SENSITIVE_BACKEND_ENV_KEY_RE.test(k) && v) {
        masked[k] = AgentBridge.BACKEND_SECRET_MASK;
      } else {
        masked[k] = v;
      }
    }
    return masked;
  }

  private maskBackendStatus(status: AgentBackendStatus): AgentBackendStatus {
    const authMeta = this.backendAuthMeta.get(status.id);
    return {
      ...status,
      capabilities: status.capabilities
        ? { ...status.capabilities }
        : getBackendCapabilities(status.kind),
      args: status.args ? [...status.args] : [],
      env: this.maskBackendEnv(status.env),
      ...(status.isolationMode !== undefined ? { isolationMode: status.isolationMode } : {}),
      ...(status.shadowHomeDir !== undefined ? { shadowHomeDir: status.shadowHomeDir } : {}),
      ...(status.mirrorSharedConfig !== undefined
        ? { mirrorSharedConfig: status.mirrorSharedConfig }
        : {}),
      ...(authMeta
        ? {
            authState: authMeta.authState,
            authMethods: authMeta.authMethods.map((m) => ({ ...m })),
            canLogout: authMeta.canLogout,
            ...(authMeta.nativeSessions ? { nativeSessions: { ...authMeta.nativeSessions } } : {}),
          }
        : {}),
    };
  }

  private resolveBackendById(backendId: string, cfg: AppConfig): AgentBackendConfig {
    const trimmed = backendId.trim();
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const found = merged.find((item) => item.id === trimmed);
    if (!found) {
      throw new Error(`未找到目标 ACP 后端: ${trimmed}`);
    }
    if (found.enabled === false) {
      throw new Error(`目标 ACP 后端 "${found.label}" 当前已禁用`);
    }
    return this.hydrateBackendEnv(found);
  }

  private getActiveTurnRuntime(sessionId: string): AcpSessionRuntime | undefined {
    const active = this.activeTurns.get(sessionId);
    const orch = active?.orchestratorState;
    if (orch) {
      const slotRuntime = orch.roleRuntimes.get(orch.activeBackendId);
      if (slotRuntime) return slotRuntime;
    }
    return this.pool.get(sessionId);
  }

  private async ensureOrchestratorRoleRuntime(params: {
    sessionId: string;
    sessionBackendId: string;
    targetBackend: AgentBackendConfig;
    cwd: string;
    additionalDirs: string[];
    mcpServers: AcpMcpServerInput[];
    systemPromptAppend: string | null;
    cfg: AppConfig;
    activeProfile: AuthProfile | null;
    resolvedAgyPath: string | null;
    effectiveWorkspacePath: string | null;
  }): Promise<AcpSessionRuntime> {
    const {
      sessionId,
      sessionBackendId,
      targetBackend,
      cwd,
      additionalDirs,
      mcpServers,
      systemPromptAppend,
      cfg,
      activeProfile,
      resolvedAgyPath,
      effectiveWorkspacePath,
    } = params;
    const isPrimary = targetBackend.id === sessionBackendId;
    const runtimeSlotId = isPrimary ? sessionId : `${sessionId}::orch::${targetBackend.id}`;
    const allowedRoots = effectiveWorkspacePath ? [effectiveWorkspacePath, ...additionalDirs] : [];

    if (targetBackend.kind === "antigravity") {
      const effectiveProfile = activeProfile ?? (await this.getActiveProfileRecord());
      if (!effectiveProfile) {
        throw new Error("Antigravity 后端需要有效的账号配置");
      }
      const effectiveAgyPath =
        resolvedAgyPath ??
        (() => {
          const resolved = resolveAgyBinary(targetBackend.command?.trim() || cfg.agyBinaryOverride);
          if (!resolved.found || !resolved.path) {
            throw new Error("未找到 agy 可执行文件，请先在 Settings 中配置 Antigravity CLI 路径。");
          }
          return resolved.path;
        })();
      const profileDir = this.resolveProfileDir(effectiveProfile.slug);
      this.ensureManagedAgentFilesCleaned(profileDir);
      const started = await this.pool.ensureStarted({
        sessionId,
        runtimeSlotId,
        cwd,
        additionalDirs,
        mcpServers,
        systemPromptAppend,
        backendId: targetBackend.id,
        backendKind: targetBackend.kind,
        binaryPath: effectiveAgyPath,
        profile: profileDir,
        authMethod: effectiveProfile.authMethod,
        apiKey: this.secrets.get(this.apiKeySecretName(effectiveProfile.slug)),
        vertexProject: effectiveProfile.vertexProject,
        vertexLocation: effectiveProfile.vertexLocation,
        vertexCredentialsPath: effectiveProfile.vertexCredentialsPath,
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: true,
        resumeAcpSessionId: null,
        projectStandbyKey: null,
        callbacks: this.makeCallbacks(allowedRoots, {
          backendId: targetBackend.id,
          backendKind: targetBackend.kind,
          isAuxiliarySlot: !isPrimary,
        }),
      });
      return started.runtime;
    }

    const spawnOverride = resolveBackendSpawnSpec(targetBackend, {
      networkProxy: cfg.networkProxy,
      profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
      bridgesRootDir: this.bridgesRootDir,
      acpToolsRootDir: this.acpToolsRootDir,
    });
    const started = await this.runtimeCoordinator.withForegroundStartup(targetBackend.id, () =>
      this.pool.ensureStarted({
        sessionId,
        runtimeSlotId,
        cwd,
        additionalDirs,
        mcpServers,
        systemPromptAppend,
        backendId: targetBackend.id,
        backendKind: targetBackend.kind,
        spawnOverride,
        binaryPath: spawnOverride.command,
        profile: this.resolveNonAgyBackendProfile(targetBackend.id),
        authMethod: "oauth-personal",
        networkProxy: cfg.networkProxy,
        includeDefaultCustomizations: false,
        resumeAcpSessionId: null,
        projectStandbyKey: null,
        callbacks: this.makeCallbacks(allowedRoots, {
          backendId: targetBackend.id,
          backendKind: targetBackend.kind,
          isAuxiliarySlot: !isPrimary,
        }),
      }),
    );
    return started.runtime;
  }

  async resolveSessionBackendConfig(
    session?: Pick<Session, "backendId"> | null,
    cfgOverride?: AppConfig,
  ): Promise<AgentBackendConfig> {
    const cfg = cfgOverride ?? (await this.getConfig());
    const merged = mergeBackendConfigs(cfg.agentBackends);
    const targetId = session?.backendId?.trim() || cfg.defaultBackendId?.trim() || "antigravity";
    const selected = merged.find((item) => item.id === targetId) ??
      merged.find((item) => item.id === "antigravity") ?? {
        ...BUILTIN_AGENT_BACKENDS[0]!,
      };
    return this.hydrateBackendEnv(selected);
  }

  async listBackends() {
    return this.backendManagement.listBackends();
  }

  async probeBackends(...args: Parameters<BackendManagementService["probeBackends"]>) {
    return this.backendManagement.probeBackends(...args);
  }

  async saveBackend(...args: Parameters<BackendManagementService["saveBackend"]>) {
    return this.backendManagement.saveBackend(...args);
  }

  async installBackendBridge(
    ...args: Parameters<BackendManagementService["installBackendBridge"]>
  ) {
    return this.backendManagement.installBackendBridge(...args);
  }

  async searchAcpRegistry(...args: Parameters<BackendManagementService["searchAcpRegistry"]>) {
    return this.backendManagement.searchAcpRegistry(...args);
  }

  async installAcpRegistryAgent(
    ...args: Parameters<BackendManagementService["installAcpRegistryAgent"]>
  ) {
    return this.backendManagement.installAcpRegistryAgent(...args);
  }

  async uninstallAcpRegistryAgent(
    ...args: Parameters<BackendManagementService["uninstallAcpRegistryAgent"]>
  ) {
    return this.backendManagement.uninstallAcpRegistryAgent(...args);
  }

  private async cleanupBackendAuthFlow(backendId: string): Promise<void> {
    return this.backendAuth.cleanupBackendAuthFlow(backendId);
  }

  async startBackendAuth(...args: Parameters<BackendAuthController["startBackendAuth"]>) {
    return this.backendAuth.startBackendAuth(...args);
  }

  async respondBackendUrlAuth(...args: Parameters<BackendAuthController["respondBackendUrlAuth"]>) {
    return this.backendAuth.respondBackendUrlAuth(...args);
  }

  async submitBackendAuthCode(...args: Parameters<BackendAuthController["submitBackendAuthCode"]>) {
    return this.backendAuth.submitBackendAuthCode(...args);
  }

  async saveBackendAuthCredentials(
    ...args: Parameters<BackendAuthController["saveBackendAuthCredentials"]>
  ) {
    return this.backendAuth.saveBackendAuthCredentials(...args);
  }

  async verifyBackendAuth(...args: Parameters<BackendAuthController["verifyBackendAuth"]>) {
    return this.backendAuth.verifyBackendAuth(...args);
  }

  async cancelBackendAuth(...args: Parameters<BackendAuthController["cancelBackendAuth"]>) {
    return this.backendAuth.cancelBackendAuth(...args);
  }

  async logoutBackend(...args: Parameters<BackendAuthController["logoutBackend"]>) {
    return this.backendAuth.logoutBackend(...args);
  }

  async removeBackend(...args: Parameters<BackendManagementService["removeBackend"]>) {
    return this.backendManagement.removeBackend(...args);
  }

  async listExternalBackendSessions(
    ...args: Parameters<BackendManagementService["listExternalBackendSessions"]>
  ) {
    return this.backendManagement.listExternalBackendSessions(...args);
  }

  async importExternalBackendSession(
    ...args: Parameters<BackendManagementService["importExternalBackendSession"]>
  ) {
    return this.backendManagement.importExternalBackendSession(...args);
  }

  async deleteExternalBackendSession(
    ...args: Parameters<BackendManagementService["deleteExternalBackendSession"]>
  ) {
    return this.backendManagement.deleteExternalBackendSession(...args);
  }

  async setDefaultBackend(...args: Parameters<BackendManagementService["setDefaultBackend"]>) {
    return this.backendManagement.setDefaultBackend(...args);
  }

  async switchSessionBackend(
    ...args: Parameters<BackendManagementService["switchSessionBackend"]>
  ) {
    return this.backendManagement.switchSessionBackend(...args);
  }

  async prepareBackendAuthEnv(
    ...args: Parameters<BackendManagementService["prepareBackendAuthEnv"]>
  ) {
    return this.backendManagement.prepareBackendAuthEnv(...args);
  }

  async getBinaryStatus(): Promise<AgyBinaryStatus> {
    const cfg = await this.getConfig();
    return await probeAgyBinaryStatus(cfg.agyBinaryOverride);
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const active = await this.getActiveProfileRecord();
    const profileDir = this.resolveProfileDir(active.slug);
    const hasApiKey = this.secrets.has(this.apiKeySecretName(active.slug));
    const hasOAuth = this.authManager.hasOAuthToken(profileDir);
    const hasVertex = Boolean(active.vertexProject?.trim() && active.vertexLocation?.trim());
    const authenticated =
      active.authMethod === "gemini-api-key"
        ? hasApiKey
        : active.authMethod === "agent-platform"
          ? hasVertex
          : hasOAuth;
    return {
      method: active.authMethod,
      authenticated,
      hasApiKey,
      hasOAuthToken: hasOAuth,
      activeProfileId: active.id,
      activeProfileName: active.name,
      activeProfileSlug: active.slug,
      vertexProject: active.vertexProject,
      vertexLocation: active.vertexLocation,
      vertexCredentialsPath: active.vertexCredentialsPath,
      profileDir: profileDir.geminiHome,
      pendingAuthUrl: this.authManager.pendingAuthUrl,
      loginInProgress: this.authManager.isLoginInProgress,
    };
  }

  private recordAccountTier(profileSlug: string, tier: AcpAccountTier | null | undefined): void {
    this.quotaService.recordAccountTier(profileSlug, tier);
  }

  private recordRateLimitHit(...args: Parameters<AgentQuotaService["recordRateLimitHit"]>): void {
    this.quotaService.recordRateLimitHit(...args);
  }

  private clearRateLimitForModel(modelId: string | null | undefined, backendId?: string): void {
    this.quotaService.clearRateLimitForModel(modelId, backendId);
  }

  async fetchOfficialQuota(...args: Parameters<AgentQuotaService["fetchOfficialQuota"]>) {
    return this.quotaService.fetchOfficialQuota(...args);
  }

  async openOfficialCliUsage() {
    return this.quotaService.openOfficialCliUsage();
  }

  async getQuotaStatus(...args: Parameters<AgentQuotaService["getQuotaStatus"]>) {
    return this.quotaService.getQuotaStatus(...args);
  }

  private async finalizeOAuthLogin(
    profileSlug: string,
    mode: "oauth-personal" | "oauth-business",
    syncedFromKeychain = false,
  ): Promise<void> {
    this.accountTierByProfile.delete(profileSlug);
    this.officialQuotaByProfile.delete(profileSlug);
    await this.invalidateRuntimes().catch(() => {});
    await this.updateConfig({
      authMethod: mode,
      cachedAccountTier: null,
      cachedOfficialQuota: null,
    }).catch(() => {});
    this.logger?.log(
      "acp",
      "info",
      `Completed ${mode} login for profile=${profileSlug}${syncedFromKeychain ? " (synced from system keychain)" : ""}`,
    );
    void this.prewarm().catch(() => {});
    void this.fetchOfficialQuota({ force: true }).catch(() => {});
  }

  async startOAuthLogin(
    mode: "oauth-personal" | "oauth-business" = "oauth-personal",
  ): Promise<{ authUrl: string }> {
    const cfg = await this.getConfig();
    const resolved = resolveAgyBinary(cfg.agyBinaryOverride);
    if (!resolved.found || !resolved.path) {
      throw new Error("未找到 agy 可执行文件，请在设置中配置路径或先安装 Antigravity CLI。");
    }
    const active = await this.getActiveProfileRecord();
    await this.host.call("profile.update", { id: active.id, authMethod: mode });
    this.cachedActiveProfile = null;
    const profileDir = this.resolveProfileDir(active.slug);
    const res = await this.authManager.startOAuthLogin({
      binaryPath: resolved.path,
      profile: profileDir,
      authMethod: mode,
      networkProxy: cfg.networkProxy,
      onLoginComplete: async ({ ok, authMethod, syncedFromKeychain }) => {
        if (!ok) return;
        await this.finalizeOAuthLogin(active.slug, authMethod, syncedFromKeychain);
      },
    });
    this.logger?.log("acp", "info", `Started ${mode} login flow for profile=${active.slug}`);
    void this.host
      .call("audit.record", {
        category: "auth",
        action: "oauth.start",
        summary: `Started ${mode} login for profile ${active.name}`,
        detail: { profileId: active.id, mode },
      })
      .catch(() => {});
    let parsedAuthUrl: URL;
    try {
      parsedAuthUrl = new URL(res.authUrl);
    } catch {
      throw new Error("Refusing to open invalid OAuth authorization URL");
    }
    if (parsedAuthUrl.protocol !== "https:") {
      throw new Error(
        `Refusing to open non-HTTPS OAuth authorization URL: ${parsedAuthUrl.protocol}`,
      );
    }
    void shell.openExternal(parsedAuthUrl.href);
    return res;
  }

  async submitOAuthCode(codeOrUrl: string): Promise<{ ok: boolean; error?: string }> {
    const res = await this.authManager.submitOAuthCode(codeOrUrl);
    return res;
  }

  async cancelOAuthLogin(): Promise<void> {
    await this.authManager.cancelLogin();
  }

  async saveApiKey(apiKey: string): Promise<{ ok: true; encrypted: boolean }> {
    const active = await this.getActiveProfileRecord();
    const { encrypted } = this.secrets.set(this.apiKeySecretName(active.slug), apiKey);
    await this.host.call("profile.update", { id: active.id, authMethod: "gemini-api-key" });
    await this.invalidateRuntimes();
    if (!encrypted) {
      this.logger?.log(
        "main",
        "warn",
        `OS safeStorage encryption is unavailable; Gemini API key for profile ${active.name} was stored using plaintext fallback.`,
      );
    }
    void this.host
      .call("audit.record", {
        category: "auth",
        action: "api_key.save",
        summary: encrypted
          ? `Saved encrypted Gemini API key for profile ${active.name}`
          : `Saved Gemini API key using plaintext fallback (OS encryption unavailable) for profile ${active.name}`,
        detail: { profileId: active.id, encrypted },
        severity: encrypted ? "info" : "warn",
      })
      .catch(() => {});
    return { ok: true, encrypted };
  }

  async saveVertexConfig(input: {
    vertexProject: string;
    vertexLocation: string;
    vertexCredentialsPath?: string | null;
  }): Promise<AuthProfile> {
    if (!input.vertexProject.trim() || !input.vertexLocation.trim()) {
      throw new Error("Vertex AI requires both Project ID and Location.");
    }
    const active = await this.getActiveProfileRecord();
    const updated = await this.host.call("profile.update", {
      id: active.id,
      authMethod: "agent-platform",
      vertexProject: input.vertexProject.trim(),
      vertexLocation: input.vertexLocation.trim(),
      vertexCredentialsPath: input.vertexCredentialsPath?.trim() || null,
    });
    await this.invalidateRuntimes();
    void this.host
      .call("audit.record", {
        category: "auth",
        action: "vertex.save",
        summary: `Updated Vertex AI config (${updated.vertexProject ?? ""}/${updated.vertexLocation ?? ""}) for profile ${active.name}`,
        detail: { profileId: active.id, vertexProject: updated.vertexProject },
      })
      .catch(() => {});
    return updated;
  }

  private notifyUntrustedProjectHooks(
    sessionId: string,
    info: { projectPath: string; filePath: string; sha256: string },
  ): void {
    const dedupeKey = `${info.projectPath}::${info.sha256}`;
    if (this.notifiedUntrustedHooks.has(dedupeKey)) return;
    this.notifiedUntrustedHooks.add(dedupeKey);
    const isZh = (this.cachedConfig?.locale ?? "zh-CN") === "zh-CN";
    const logMsg = `Skipped untrusted repository hooks in ${info.projectPath}/.agy/hooks.json (SHA-256 ${info.sha256.slice(0, 12)}). Trust this workspace script explicitly to enable repo-defined hooks.`;
    this.logger?.log("main", "warn", logMsg);
    this.onNotify?.({
      kind: "permission_request",
      title: isZh ? "已拦截未信任的工作区钩子" : "Untrusted Workspace Hooks Blocked",
      body: isZh
        ? `已跳过未信任的仓库钩子 .agy/hooks.json（SHA-256 ${info.sha256.slice(0, 12)}），需显式信任后才会生效。`
        : logMsg.slice(0, 220),
      sessionId,
      alwaysRecord: true,
    });
  }

  async logout(): Promise<{ ok: true }> {
    const active = await this.getActiveProfileRecord();
    const profileDir = this.resolveProfileDir(active.slug);
    this.accountTierByProfile.delete(active.slug);
    this.officialQuotaByProfile.delete(active.slug);
    await this.invalidateRuntimes();
    await this.authManager.logout(profileDir);
    cleanupCliQuotaHome(profileDir);
    this.secrets.delete(this.apiKeySecretName(active.slug));
    void this.updateConfig({ cachedAccountTier: null, cachedOfficialQuota: null }).catch(() => {});
    if (active.vertexProject || active.vertexLocation || active.vertexCredentialsPath) {
      await this.host.call("profile.update", {
        id: active.id,
        vertexProject: null,
        vertexLocation: null,
        vertexCredentialsPath: null,
      });
      this.cachedActiveProfile = null;
    }
    void this.host
      .call("audit.record", {
        category: "auth",
        action: "auth.logout",
        summary: `Signed out and cleared credentials for profile ${active.name}`,
        detail: { profileId: active.id },
        severity: "warn",
      })
      .catch(() => {});
    return { ok: true };
  }

  async deleteProfile(id: string): Promise<void> {
    const profiles = await this.host.call("profile.list", {});
    const target = profiles.find((p) => p.id === id);
    await this.host.call("profile.delete", { id });
    this.cachedActiveProfile = null;
    if (target?.slug) {
      this.secrets.delete(this.apiKeySecretName(target.slug));
      const profileDir = path.join(this.userDataDir, "profiles", target.slug);
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of isolated directory
      }
    }
  }

  async probeSystemKeychainAccount(): Promise<{
    available: boolean;
    email: string | null;
    expired: boolean;
  }> {
    return await probeSystemKeychainAgyAccount();
  }

  async importSystemKeychainAccount(options?: {
    createProfileName?: string | null;
  }): Promise<{ ok: boolean; email: string | null; profileId?: string; error?: string }> {
    try {
      const probe = await probeSystemKeychainAgyAccount();
      if (!probe.available) {
        return {
          ok: false,
          email: probe.email,
          error: probe.expired
            ? "系统钥匙串中的登录凭证已过期，请重新登录。"
            : "未在当前系统的钥匙串中探测到 Antigravity 登录凭证。",
        };
      }

      const requestedName = options?.createProfileName?.trim();
      let targetProfile: AuthProfile;
      if (requestedName) {
        const createdProfile = await this.host.call("profile.create", {
          name: requestedName,
          authMethod: "oauth-personal",
        });
        const profileDir = this.resolveProfileDir(createdProfile.slug);
        const res = await snapshotKeychainTokenToProfile(profileDir);
        if (!res.ok) {
          await this.deleteProfile(createdProfile.id).catch(() => {});
          return { ok: false, email: res.email, error: res.error };
        }
        targetProfile = await this.host.call("profile.activate", { id: createdProfile.id });
        this.cachedActiveProfile = null;

        this.accountTierByProfile.delete(targetProfile.slug);
        this.officialQuotaByProfile.delete(targetProfile.slug);
        await this.invalidateRuntimes();
        void this.updateConfig({
          authMethod: "oauth-personal",
          cachedAccountTier: null,
          cachedOfficialQuota: null,
        }).catch(() => {});
        return { ok: true, email: res.email, profileId: targetProfile.id };
      }

      targetProfile = await this.getActiveProfileRecord();
      const profileDir = this.resolveProfileDir(targetProfile.slug);
      const res = await snapshotKeychainTokenToProfile(profileDir);
      if (!res.ok) {
        return { ok: false, email: res.email, error: res.error };
      }

      if (targetProfile.authMethod !== "oauth-personal") {
        targetProfile = await this.host.call("profile.update", {
          id: targetProfile.id,
          authMethod: "oauth-personal",
        });
        this.cachedActiveProfile = null;
      }

      this.accountTierByProfile.delete(targetProfile.slug);
      this.officialQuotaByProfile.delete(targetProfile.slug);
      await this.invalidateRuntimes();
      void this.updateConfig({
        authMethod: "oauth-personal",
        cachedAccountTier: null,
        cachedOfficialQuota: null,
      }).catch(() => {});
      return { ok: true, email: res.email, profileId: targetProfile.id };
    } catch (err) {
      return {
        ok: false,
        email: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async askSideChat(...args: Parameters<ContextCompactionService["askSideChat"]>) {
    return this.compactionService.askSideChat(...args);
  }

  private async summarizeContextWithLlm(
    ...args: Parameters<ContextCompactionService["summarizeContextWithLlm"]>
  ) {
    return this.compactionService.summarizeContextWithLlm(...args);
  }

  private async refineAutoTitleAsync(acc: TurnAccumulator): Promise<void> {
    return this.compactionService.refineAutoTitleAsync(acc);
  }

  async compactSession(...args: Parameters<ContextCompactionService["compactSession"]>) {
    return this.compactionService.compactSession(...args);
  }

  async refreshModels() {
    return this.modelCatalog.refreshModels();
  }

  async refreshBackendModels(...args: Parameters<ModelCatalogService["refreshBackendModels"]>) {
    return this.modelCatalog.refreshBackendModels(...args);
  }

  getPendingPermissionsForSession(sessionId: string): PendingPermissionRequest[] {
    return [...this.pendingPermissions.values()]
      .filter((e) => e.request.sessionId === sessionId)
      .map((e) => e.request);
  }

  getPendingAsksForSession(sessionId: string): PendingAskRequest[] {
    return [...this.pendingAsks.values()]
      .filter((e) => e.request.sessionId === sessionId)
      .map((e) => e.request);
  }

  getQueuedPromptsForSession(sessionId: string): QueuedPromptItem[] {
    return [...(this.promptQueues.get(sessionId) ?? [])];
  }

  removeQueuedPrompt(sessionId: string, queueItemId: string): void {
    const prev = this.promptQueues.get(sessionId);
    if (!prev) return;
    const next = prev.filter((item) => item.id !== queueItemId);
    if (next.length === 0) {
      this.promptQueues.delete(sessionId);
    } else {
      this.promptQueues.set(sessionId, next);
    }
    this.emitEvent({ type: "queue_updated", sessionId, queue: next });
  }

  /**
   * Atomically promotes an already-queued prompt to immediately steer the active turn
   * (or starts it directly if the session just became idle). Preserves the item in-place
   * if live steering is temporarily unavailable, and rolls back on unexpected error.
   */
  async steerQueuedPrompt(
    sessionId: string,
    queueItemId: string,
  ): Promise<{ ok: boolean; turnId?: string; queued?: boolean; reason?: string }> {
    const prev = this.promptQueues.get(sessionId);
    if (!prev || prev.length === 0) {
      return { ok: false, reason: "not_found" };
    }
    const idx = prev.findIndex((item) => item.id === queueItemId);
    if (idx < 0) {
      return { ok: false, reason: "not_found" };
    }
    const item = prev[idx];
    if (!item) {
      return { ok: false, reason: "not_found" };
    }

    const isSessionBusy =
      this.activeTurns.has(sessionId) || this.startingTurnSessions.has(sessionId);
    if (isSessionBusy) {
      const existingRuntime = this.getActiveTurnRuntime(sessionId);
      if (!existingRuntime?.isRunning || !existingRuntime.canSteer) {
        return { ok: false, queued: true, reason: "steer_unavailable" };
      }
    }

    // Atomically dequeue before sending so concurrent turn-drain can never double-send it.
    const next = [...prev.slice(0, idx), ...prev.slice(idx + 1)];
    if (next.length === 0) {
      this.promptQueues.delete(sessionId);
    } else {
      this.promptQueues.set(sessionId, next);
    }
    this.emitEvent({ type: "queue_updated", sessionId, queue: next });

    try {
      const res = await this.sendPrompt({
        sessionId,
        text: item.text,
        attachments: item.attachments,
        steer: true,
      });
      if (res.queued) {
        return { ok: false, turnId: res.turnId, queued: true, reason: "steer_unavailable" };
      }
      return { ok: true, turnId: res.turnId };
    } catch (err) {
      // Restore item at its original position so a transient error never drops user input.
      const current = this.promptQueues.get(sessionId) ?? [];
      if (!current.some((q) => q.id === item.id)) {
        const restored = [
          ...current.slice(0, Math.min(idx, current.length)),
          item,
          ...current.slice(Math.min(idx, current.length)),
        ];
        this.promptQueues.set(sessionId, restored);
        this.emitEvent({ type: "queue_updated", sessionId, queue: restored });
      }
      throw err;
    }
  }

  async respondPermission(input: {
    requestId: string;
    decision: "allow_once" | "allow_session" | "deny";
    optionId?: string;
  }): Promise<void> {
    const entry = this.pendingPermissions.get(input.requestId);
    if (!entry) return;
    this.pendingPermissions.delete(input.requestId);

    if (input.decision === "allow_session") {
      await this.host.call("permission.recordGrant", {
        sessionId: entry.request.sessionId,
        scope: "session",
        toolKey: entry.request.toolKey,
        decision: "allow",
      });
    }

    await this.host.call("transcript.appendBlock", {
      sessionId: entry.request.sessionId,
      turnId: this.activeTurns.get(entry.request.sessionId)?.turnId ?? null,
      role: "system",
      kind: "permission",
      payload: {
        toolTitle: entry.request.toolTitle,
        toolKind: entry.request.toolKind,
        toolKey: entry.request.toolKey,
        decision: input.decision,
      },
    });

    if (input.decision === "deny") {
      const activeAcc = this.activeTurns.get(entry.request.sessionId);
      if (activeAcc && activeAcc.userDeniedTools.length < 8) {
        activeAcc.userDeniedTools.push({
          toolKey: entry.request.toolKey,
          toolTitle: entry.request.toolTitle,
        });
      }
    }

    entry.resolve({ decision: input.decision, optionId: input.optionId });
  }

  async respondAsk(input: {
    requestId: string;
    optionIds: string[];
    customAnswer?: string;
  }): Promise<void> {
    const entry = this.pendingAsks.get(input.requestId);
    if (!entry) return;
    this.pendingAsks.delete(input.requestId);

    const trimmedCustom = input.customAnswer?.trim();
    const selectedLabels = input.optionIds
      .map((id) => entry.request.options.find((o) => o.optionId === id)?.label)
      .filter((label): label is string => Boolean(label));

    await this.host.call("transcript.appendBlock", {
      sessionId: entry.request.sessionId,
      turnId: this.activeTurns.get(entry.request.sessionId)?.turnId ?? null,
      role: "user",
      kind: "ask",
      payload: {
        title: entry.request.title,
        prompt: entry.request.prompt,
        selectedOptionIds: input.optionIds,
        ...(selectedLabels.length > 0 ? { selectedLabels } : {}),
        ...(trimmedCustom ? { customAnswer: trimmedCustom } : {}),
        declined: input.optionIds.length === 0 && !trimmedCustom,
      },
    });

    entry.resolve({ optionIds: input.optionIds, customAnswer: trimmedCustom });

    // For legacy permission-based `interaction_*` asks (which cannot carry free-text directly),
    // follow up with a steer/queued prompt so the agent receives the custom text.
    // Standard ACP `elicitation/create` delivers `customAnswer` directly inside its JSON-RPC response.
    if (entry.request.source !== "elicitation" && trimmedCustom && input.optionIds.length === 0) {
      const activeAcc = this.activeTurns.get(entry.request.sessionId);
      if (activeAcc) {
        activeAcc.preserveQueueOnCancel = true;
      }
      void this.sendPrompt({
        sessionId: entry.request.sessionId,
        text: trimmedCustom,
        steer: true,
      }).catch(() => {});
    }
  }

  async resolvePlan(input: {
    approvalId: string;
    decision: "approved" | "rejected";
    permissionMode?: PermissionMode;
  }): Promise<PlanApproval> {
    const resolved = await this.host.call("plan.resolve", {
      id: input.approvalId,
      status: input.decision,
      approvedPermissionMode: input.permissionMode ?? null,
    });

    if (input.decision === "approved") {
      this.activePlanApprovalBySession.set(resolved.sessionId, resolved.id);
      this.emitEvent({ type: "plan_updated", sessionId: resolved.sessionId });
      // Automatically trigger execution turn now that the session switched to Agent mode.
      void this.sendPrompt({
        sessionId: resolved.sessionId,
        text: `The plan "${resolved.title}" (v${resolved.version}) has been approved. Please proceed with implementing it now.`,
      });
    } else {
      this.emitEvent({ type: "plan_updated", sessionId: resolved.sessionId });
    }

    return resolved;
  }

  async sendPrompt(input: SendPromptInput): Promise<{ turnId: string; queued?: boolean }> {
    const session = await this.host.call("session.get", { id: input.sessionId });
    if (!session) {
      throw new Error(`Session not found: ${input.sessionId}`);
    }

    // If a turn is already active on this session, steer when explicitly requested (Alt+Enter),
    // otherwise enqueue into the visible prompt queue.
    const existingRuntime = this.getActiveTurnRuntime(input.sessionId);
    if (this.activeTurns.has(input.sessionId) || this.startingTurnSessions.has(input.sessionId)) {
      if (input.steer && existingRuntime?.isRunning && existingRuntime.canSteer) {
        const activeAcc = this.activeTurns.get(input.sessionId);
        const turnId = activeAcc?.turnId ?? null;
        const appendSteerBlock = async () => {
          if (activeAcc) {
            await this.sealActiveTextSegment(activeAcc);
            await this.sealActiveThinkingSegment(activeAcc);
          }
          await this.host.call("transcript.appendBlock", {
            sessionId: input.sessionId,
            turnId,
            role: "user",
            kind: "text",
            payload: { text: input.text, attachments: input.attachments ?? [], steered: true },
          });
          this.approveImageAttachments(input.attachments, session.worktreePath ?? null);
        };
        if (activeAcc) {
          if (activeAcc.orchestratorState?.phase === "executing") {
            activeAcc.orchestratorState.userSteeredDuringExec = true;
          }
          // Serialize pre-steer flush + steer user block behind in-flight stream writes so
          // chronological order stays: [pre-steer output] -> [steered guidance] -> [post-steer output].
          const writeOp = activeAcc.persistChain.then(appendSteerBlock, appendSteerBlock);
          activeAcc.persistChain = writeOp.catch(() => {});
          await writeOp;
        } else {
          await appendSteerBlock();
        }
        // Emit turn_steered BEFORE sending the prompt to ACP so the renderer resets its live
        // overlay and elapsed timer at the exact segment boundary without ever wiping post-steer thinking.
        this.emitEvent({
          type: "turn_steered",
          sessionId: input.sessionId,
          turnId: turnId ?? "steer",
          startedAt: Date.now(),
        });
        const cfg = await this.getConfig().catch(() => null);
        const isZh = (cfg?.locale ?? "zh-CN") === "zh-CN";
        const steerDirective = isZh
          ? "[插队引导 — 保持与当前会话一致]\n请先用简体中文思考分析新的引导要求（必要时调用工具/检索），思考完成后再输出结构化最终结果；不要跳过思考直接回答。\n\n---\n\n"
          : "[STEERED GUIDANCE — KEEP CONSISTENT WITH CURRENT TURN]\nThink through this new guidance first (calling tools if needed) before writing the final response; do not skip reasoning.\n\n---\n\n";
        const effectiveSteerText = `${steerDirective}${input.text}`;
        const steerPromise = existingRuntime
          .sendPrompt(turnId ?? "steer", effectiveSteerText, input.attachments, { isSteer: true })
          .then((r) => ({ stopReason: r.stopReason, failed: false }))
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            this.emitEvent({
              type: "error",
              sessionId: input.sessionId,
              message: `Steer failed: ${message}`,
              code: "steer_failed",
            });
            return { stopReason: "error", failed: true };
          });
        if (activeAcc) {
          activeAcc.pendingSteerPromises.push(steerPromise);
        }
        return { turnId: turnId ?? "steer" };
      }

      const queue = this.promptQueues.get(input.sessionId) ?? [];
      const item: QueuedPromptItem = {
        id: crypto.randomUUID(),
        text: input.text,
        attachments: input.attachments ?? [],
        createdAt: Date.now(),
      };
      const nextQueue = [...queue, item];
      this.promptQueues.set(input.sessionId, nextQueue);
      this.emitEvent({ type: "queue_updated", sessionId: input.sessionId, queue: nextQueue });
      return { turnId: item.id, queued: true };
    }

    return await this.executeTurn(input, undefined, undefined, session);
  }

  async runTurnAndWait(
    input: SendPromptInput,
    opts?: { overrideSubagent?: CustomSubagent | null },
  ): Promise<{
    turnId: string;
    status: "completed" | "cancelled" | "error";
    error?: string;
  }> {
    if (this.activeTurns.has(input.sessionId)) {
      throw new Error(
        `Session ${input.sessionId} already has an active running turn; skipping unattended run.`,
      );
    }
    let resolveCompletion!: (res: {
      status: "completed" | "cancelled" | "error";
      error?: string;
    }) => void;
    const completionPromise = new Promise<{
      status: "completed" | "cancelled" | "error";
      error?: string;
    }>((resolve) => {
      resolveCompletion = resolve;
    });
    const { turnId } = await this.executeTurn(input, resolveCompletion, opts);
    const completion = await completionPromise;
    return { turnId, ...completion };
  }

  private async executeTurn(
    input: SendPromptInput,
    onComplete?: (res: { status: "completed" | "cancelled" | "error"; error?: string }) => void,
    opts?: { overrideSubagent?: CustomSubagent | null },
    prefetchedSession?: Session,
  ): Promise<{ turnId: string }> {
    if (this.activeTurns.has(input.sessionId) || this.startingTurnSessions.has(input.sessionId)) {
      throw new Error(`Session ${input.sessionId} already has an active running turn.`);
    }
    if (this.compactingSessions.has(input.sessionId)) {
      throw new Error("Cannot send a prompt while context compaction is in progress.");
    }
    if (this.preattachTargetSessionId === input.sessionId) {
      this.cancelPendingPreattach();
    }
    this.startingTurnSessions.add(input.sessionId);
    this.cancelledStartingSessions.delete(input.sessionId);
    let turnEnteredActive = false;
    try {
      const [cfg, session] = await Promise.all([
        this.getConfig(),
        prefetchedSession
          ? Promise.resolve(prefetchedSession)
          : this.host.call("session.get", { id: input.sessionId }),
      ]);
      if (!session) throw new Error("Session not found");

      const sessionBackend = await this.resolveSessionBackendConfig(session, cfg);
      const isAntigravityBackend = sessionBackend.kind === "antigravity";
      const backendCapabilities = getBackendCapabilities(sessionBackend.kind);
      const skillMatch = parseInvokedSkill(input.text);
      const subMatch = !opts?.overrideSubagent ? parseInvokedSubagent(input.text) : null;
      const sanitizedSessionModelId = this.sanitizeSessionModelForBackend(
        session.modelId,
        sessionBackend,
        cfg,
      );
      const allowGlobalDefaultModel =
        isAntigravityBackend || isCustomOrchestratorModel(cfg.defaultModelId);
      const effectiveFallbackRawModel =
        sanitizedSessionModelId ?? (allowGlobalDefaultModel ? cfg.defaultModelId : null);

      const preIsCustomOrchTurn =
        !subMatch &&
        !opts?.overrideSubagent &&
        !session.parentSessionId &&
        session.mode !== "plan" &&
        isCustomOrchestratorModel(effectiveFallbackRawModel);
      const preOrchTarget = preIsCustomOrchTurn
        ? this.resolveRealModelTarget(
            effectiveFallbackRawModel,
            session.thoughtLevel ?? (isAntigravityBackend ? cfg.defaultThoughtLevel : null),
            cfg,
            session.id,
            "planner",
            sessionBackend.id,
          )
        : null;
      const preOrchPair =
        preOrchTarget?.orchestratorPair && !preOrchTarget.orchestratorPair.isSingleModelDegenerate
          ? preOrchTarget.orchestratorPair
          : null;
      const initialPlannerBackend = preOrchPair?.planner.backendId
        ? this.resolveBackendById(preOrchPair.planner.backendId, cfg)
        : sessionBackend;
      const isCrossBackendInitialStage = Boolean(
        preOrchPair && initialPlannerBackend.id !== sessionBackend.id,
      );
      const initialEffectiveBackend = isCrossBackendInitialStage
        ? initialPlannerBackend
        : sessionBackend;
      const needsInitialAntigravity = initialEffectiveBackend.kind === "antigravity";

      let resolvedAgyPath: string | null = null;
      if (needsInitialAntigravity) {
        const resolved = resolveAgyBinary(
          initialEffectiveBackend.command?.trim() || cfg.agyBinaryOverride,
        );
        if (!resolved.found || !resolved.path) {
          throw new Error("未找到 agy 可执行文件，请先在 Settings 中配置 Antigravity CLI 路径。");
        }
        resolvedAgyPath = resolved.path;
      }

      const [projects, allModes] = await Promise.all([
        session.projectId ? this.getCachedProjects() : Promise.resolve([]),
        session.customModeId
          ? this.host.call("modes.list", {}).catch(() => [])
          : Promise.resolve([]),
      ]);

      let projectPath: string | null = null;
      let additionalDirs: string[] = [];
      let projectInstructionsEnabled = true;
      let remoteWorkspace: { hostId: string; remotePath: string; label?: string } | null = null;
      if (session.projectId) {
        const proj = projects.find((p) => p.id === session.projectId);
        if (proj) {
          projectInstructionsEnabled = proj.instructionsEnabled;
          if (proj.remoteHostId && proj.remotePath) {
            remoteWorkspace = {
              hostId: proj.remoteHostId,
              remotePath: proj.remotePath,
              label: proj.name,
            };
            // Do not pass synthetic "ssh://..." URI as a local filesystem cwd to child processes.
            projectPath = null;
            additionalDirs = [];
          } else {
            projectPath = proj.rootPath;
            additionalDirs = proj.roots.filter((r) => !r.isPrimary).map((r) => r.path);
          }
        }
      }
      // Isolated worktree sessions strictly operate inside session.worktreePath, never touching main rootPath.
      const effectiveWorkspacePath = remoteWorkspace ? null : (session.worktreePath ?? projectPath);
      const cwd = effectiveWorkspacePath ?? os.tmpdir();
      const effectiveAdditionalDirs = additionalDirs;

      // 1. Check ModeRun budget gate BEFORE starting a turn so budget_exhausted never creates orphan turns or resets counts
      const activeCustomMode: CustomMode | null = session.customModeId
        ? (allModes.find((m) => m.id === session.customModeId) ?? null)
        : null;

      let modeRunId: string | null = null;
      if (session.mode === "goal" || activeCustomMode) {
        const existingRun = await this.host
          .call("modeRun.get", { sessionId: session.id })
          .catch(() => null);
        const gate = evaluateModeRunGate(existingRun);
        if (gate.action === "reject") {
          this.emitEvent({ type: "mode_run_updated", sessionId: session.id });
          throw new Error(gate.reason);
        }
        if (gate.action === "resume") {
          const resumed = await this.host.call("modeRun.resume", { id: gate.runId });
          modeRunId = resumed.id;
          this.emitEvent({ type: "mode_run_updated", sessionId: session.id });
        } else if (gate.action === "continue") {
          modeRunId = gate.runId;
        } else {
          const startedRun = await this.host.call("modeRun.start", {
            sessionId: session.id,
            modeId: activeCustomMode ? activeCustomMode.slug : "goal",
            input: input.text.slice(0, 500),
            maxTurns: activeCustomMode?.defaultMaxTurns ?? 12,
            maxTokens: activeCustomMode?.defaultMaxTokens ?? 250_000,
          });
          modeRunId = startedRun.id;
          this.emitEvent({ type: "mode_run_updated", sessionId: session.id });
        }
      }

      if (this.cancelledStartingSessions.delete(input.sessionId)) {
        const cancelledTurnId = `cancelled_${crypto.randomUUID().slice(0, 8)}`;
        onComplete?.({ status: "cancelled" });
        this.notifyTurnFinished({
          sessionId: input.sessionId,
          turnId: cancelledTurnId,
          status: "cancelled",
        });
        return { turnId: cancelledTurnId };
      }

      // 2. Start turn & persist user message block in a single atomic SQLite transaction RPC
      //    (falls back to legacy two-step RPC only if running against an older host-core/mock).
      const userPayload = {
        text: input.text,
        attachments: input.attachments ?? [],
      };
      const turn = await this.host
        .call("turn.startWithUserMessage", {
          sessionId: input.sessionId,
          preTreeOid: null,
          payload: userPayload,
        })
        .then((res) => res.turn)
        .catch(async () => {
          const fallbackTurn = await this.host.call("turn.start", {
            sessionId: input.sessionId,
            preTreeOid: null,
          });
          await this.host.call("transcript.appendBlock", {
            sessionId: input.sessionId,
            turnId: fallbackTurn.id,
            role: "user",
            kind: "text",
            payload: userPayload,
          });
          return fallbackTurn;
        });
      this.approveImageAttachments(input.attachments, effectiveWorkspacePath);

      // Auto-title first turn (instant placeholder + asynchronous semantic LLM refinement on completion)
      let autoTitleSeed: TurnAccumulator["autoTitleSeed"];
      if (session.titleSource !== "user" && session.title === "New Session" && input.text.trim()) {
        const autoTitle = deriveCleanAutoTitle(input.text);
        autoTitleSeed = {
          placeholderTitle: autoTitle,
          userPrompt: input.text,
          locale: cfg.locale ?? null,
        };
        void this.host
          .call("session.update", {
            id: session.id,
            title: autoTitle,
            titleSource: "auto",
          })
          .catch(() => {});
      }

      // Track queued plan approval execution transition -> running
      let planApprovalId: string | null = null;
      if (this.activePlanApprovalBySession.has(session.id)) {
        planApprovalId = this.activePlanApprovalBySession.get(session.id) ?? null;
        this.activePlanApprovalBySession.delete(session.id);
        if (planApprovalId) {
          await this.host
            .call("plan.updateExecutionState", { id: planApprovalId, executionState: "running" })
            .catch(() => {});
          this.emitEvent({ type: "plan_updated", sessionId: session.id });
        }
      }

      const acc: TurnAccumulator = {
        turnId: turn.id,
        sessionId: input.sessionId,
        modelId:
          sanitizedSessionModelId ??
          (allowGlobalDefaultModel ? (cfg.defaultModelId ?? null) : null),
        projectPath: effectiveWorkspacePath,
        preTreeOid: null,
        preTreeOidPromise: null,
        hasFileSystemMutation: false,
        isPlanTurn: session.mode === "plan",
        planApprovalId,
        modeRunId,
        overridePermissionMode:
          opts?.overrideSubagent?.permissionMode ?? activeCustomMode?.permissionMode ?? null,
        activeSubagentTools: opts?.overrideSubagent?.tools
          ? [...opts.overrideSubagent.tools]
          : null,
        textBlockId: null,
        textContent: "",
        totalTextContent: "",
        thinkingBlockId: null,
        thinkingContent: "",
        totalThinkingContent: "",
        toolStates: new Map(),
        policyDeniedTools: [],
        userDeniedTools: [],
        failedToolsInStage: [],
        autoRecoveryCount: 0,
        persistChain: Promise.resolve(),
        pendingSteerPromises: [],
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        cachedReadTokens: 0,
        accumulatedInputTokens: 0,
        accumulatedOutputTokens: 0,
        accumulatedThinkingTokens: 0,
        accumulatedCachedReadTokens: 0,
        hasStageTurnUsageReport: false,
        ttftMs: null,
        activeDecodeMs: 0,
        accumulatedActiveDecodeMs: 0,
        autoTitleSeed,
      };
      if (onComplete) {
        const list = this.turnCompletionWaiters.get(turn.id) ?? [];
        list.push(onComplete);
        this.turnCompletionWaiters.set(turn.id, list);
      }
      if (this.cancelledStartingSessions.delete(input.sessionId)) {
        acc.cancelled = true;
      }
      this.activeTurns.set(input.sessionId, acc);
      turnEnteredActive = true;
      this.onRunningChanged?.();

      // Emit immediate turn_started & preparing stage so UI updates at 0ms
      this.emitEvent({
        type: "turn_started",
        sessionId: input.sessionId,
        turnId: turn.id,
        startedAt: turn.startedAt || Date.now(),
      });

      // Short-circuit immediately if cancelTurn arrived during the pre-activeTurns setup window
      // so we never enter pool.ensureStarted without a 3s force-cancel timer.
      if (acc.cancelled) {
        await this.finalizeTurn(acc, "cancelled", undefined, "cancelled");
        return { turnId: turn.id };
      }

      this.emitEvent({
        type: "runtime_status",
        sessionId: input.sessionId,
        status: "preparing",
      });

      // 3. Run pre-turn Git snapshot, ACP startup, and prompt asynchronously so IPC returns immediately
      void (async () => {
        const dispatchStartedAt = Date.now();
        try {
          const instPromise = this.getCachedInstructions(session.projectId);
          const memoriesPromise = session.projectId
            ? this.host.call("memory.list", { projectId: session.projectId }).catch(() => [])
            : Promise.resolve([]);
          const checkpointsPromise =
            !session.acpSessionId || isCrossBackendInitialStage
              ? this.host.call("context.listCheckpoints", { sessionId: session.id }).catch(() => [])
              : Promise.resolve([]);
          const pendingBackendHandoff = this.pendingBackendHandoffBySession.get(session.id) ?? null;
          const priorBlocksPromise =
            !session.acpSessionId || isCrossBackendInitialStage || pendingBackendHandoff
              ? this.host.call("transcript.list", { sessionId: session.id }).catch(() => [])
              : Promise.resolve([]);
          const skillsPromise = skillMatch
            ? this.extensions.listSkills(effectiveWorkspacePath).catch(() => [])
            : Promise.resolve([]);
          const subagentsPromise = !opts?.overrideSubagent
            ? this.getCachedSubagents(effectiveWorkspacePath)
            : Promise.resolve([]);

          const [userMcpServers, activeProfile] = await Promise.all([
            this.getCachedUserMcpServers(session.projectId),
            needsInitialAntigravity ? this.getActiveProfileRecord() : Promise.resolve(null),
          ]);
          const builtInMcpServers = this.getBuiltInMcpServers?.(input.sessionId) ?? [];
          const existingMcpNames = new Set(userMcpServers.map((s) => s.name.trim().toLowerCase()));
          const mcpServers: AcpMcpServerInput[] = [
            ...userMcpServers,
            ...builtInMcpServers.filter((s) => !existingMcpNames.has(s.name.trim().toLowerCase())),
          ];

          const systemPromptAppend = resolveGlobalSystemPrompt(
            this.extensions.getGlobalInstructionsContent(),
            cfg.systemPrompt,
          );

          let ensureStartedPromise: Promise<{
            runtime: AcpSessionRuntime;
            started?: Awaited<ReturnType<AcpSessionPool["ensureStarted"]>>["started"] | null;
            fromStandby?: boolean;
            fromProjectStandby?: boolean;
          }>;
          if (isCrossBackendInitialStage) {
            ensureStartedPromise = this.ensureOrchestratorRoleRuntime({
              sessionId: session.id,
              sessionBackendId: sessionBackend.id,
              targetBackend: initialPlannerBackend,
              cwd,
              additionalDirs: effectiveAdditionalDirs,
              mcpServers,
              systemPromptAppend,
              cfg,
              activeProfile,
              resolvedAgyPath,
              effectiveWorkspacePath,
            }).then((rt) => ({
              runtime: rt,
              started: null,
              fromStandby: false,
              fromProjectStandby: false,
            }));
          } else if (isAntigravityBackend) {
            const profile = activeProfile!;
            const profileDir = this.resolveProfileDir(profile.slug);
            // Clean up any legacy managed agent manifests once per profile (avoids sync fs I/O on every turn).
            this.ensureManagedAgentFilesCleaned(profileDir);

            const canClaimProjectStandby =
              backendCapabilities.supportsPrewarmPool &&
              !session.acpSessionId &&
              !session.parentSessionId &&
              !opts?.overrideSubagent &&
              Boolean(this.onRebindPrewarmSession);
            const projectStandbyKey = canClaimProjectStandby
              ? this.computeProjectStandbyKey(
                  cwd,
                  effectiveAdditionalDirs,
                  userMcpServers,
                  systemPromptAppend,
                )
              : null;

            ensureStartedPromise = this.pool.ensureStarted({
              sessionId: input.sessionId,
              cwd,
              additionalDirs: effectiveAdditionalDirs,
              mcpServers,
              systemPromptAppend,
              backendId: sessionBackend.id,
              backendKind: sessionBackend.kind,
              binaryPath: resolvedAgyPath ?? "agy",
              profile: profileDir,
              authMethod: profile.authMethod,
              apiKey: this.secrets.get(this.apiKeySecretName(profile.slug)),
              vertexProject: profile.vertexProject,
              vertexLocation: profile.vertexLocation,
              vertexCredentialsPath: profile.vertexCredentialsPath,
              networkProxy: cfg.networkProxy,
              includeDefaultCustomizations: true,
              resumeAcpSessionId: session.acpSessionId,
              projectStandbyKey,
              onRebindPrewarmSession: this.onRebindPrewarmSession,
              callbacks: this.makeCallbacks(
                effectiveWorkspacePath ? [effectiveWorkspacePath, ...effectiveAdditionalDirs] : [],
              ),
            });
          } else {
            const spawnOverride = resolveBackendSpawnSpec(sessionBackend, {
              networkProxy: cfg.networkProxy,
              profilesRootDir: path.join(this.userDataDir, "backend-profiles"),
              bridgesRootDir: this.bridgesRootDir,
              acpToolsRootDir: this.acpToolsRootDir,
            });
            ensureStartedPromise = this.runtimeCoordinator.withForegroundStartup(
              sessionBackend.id,
              () =>
                this.pool.ensureStarted({
                  sessionId: input.sessionId,
                  cwd,
                  additionalDirs: effectiveAdditionalDirs,
                  mcpServers,
                  systemPromptAppend,
                  backendId: sessionBackend.id,
                  backendKind: sessionBackend.kind,
                  spawnOverride,
                  binaryPath: spawnOverride.command,
                  profile: this.resolveNonAgyBackendProfile(sessionBackend.id),
                  authMethod: "oauth-personal",
                  networkProxy: cfg.networkProxy,
                  includeDefaultCustomizations: false,
                  resumeAcpSessionId: session.acpSessionId,
                  projectStandbyKey: null,
                  callbacks: this.makeCallbacks(
                    effectiveWorkspacePath
                      ? [effectiveWorkspacePath, ...effectiveAdditionalDirs]
                      : [],
                    { backendId: sessionBackend.id, backendKind: sessionBackend.kind },
                  ),
                }),
            );
          }

          const [
            { runtime: primaryRuntime, started, fromStandby, fromProjectStandby },
            instSnap,
            memories,
            checkpoints,
            priorBlocks,
            allSkills,
            allSubs,
          ] = await Promise.all([
            ensureStartedPromise,
            instPromise,
            memoriesPromise,
            checkpointsPromise,
            priorBlocksPromise,
            skillsPromise,
            subagentsPromise,
          ]);

          // Start pre-turn Git snapshot NOW (after SQLite context queries have settled, BEFORE
          // dispatching `session/prompt`) so it runs in parallel with model/thought selection and
          // captures a clean pre-turn tree without racing the agent's first file edit.
          if (effectiveWorkspacePath) {
            const preTurnPromise = this.host
              .call("review.capturePreTurn", { projectPath: effectiveWorkspacePath })
              .then((snap) => snap.treeOid)
              .catch(() => null);
            acc.preTreeOidPromise = preTurnPromise;
            void preTurnPromise.then((oid) => {
              acc.preTreeOid = oid;
            });
          }

          if (started) {
            if (isAntigravityBackend && activeProfile && started.accountTier) {
              this.recordAccountTier(activeProfile.slug, started.accountTier);
            }
            this.logger?.log(
              "acp",
              "info",
              `ACP runtime started for session=${session.id} backend=${sessionBackend.id} (${sessionBackend.kind}) acpSessionId=${started.acpSessionId} (version=${started.agentVersion ?? "unknown"}, standby=${String(Boolean(fromStandby))}, projectStandby=${String(Boolean(fromProjectStandby))}, prePromptMs=${Date.now() - dispatchStartedAt})`,
            );
            // Replenish Level-2 project-ready standby in the background whenever the workspace slot
            // is vacant (not only on hits) so follow-up new chats avoid cold `session/new` waits.
            if (
              isAntigravityBackend &&
              backendCapabilities.supportsPrewarmPool &&
              activeProfile &&
              effectiveWorkspacePath &&
              !session.parentSessionId
            ) {
              void this.prewarmProjectWorkspace({
                projectId: session.projectId,
                cwd,
                additionalDirs: effectiveAdditionalDirs,
                cfg,
                activeProfile,
                binaryPath: resolvedAgyPath ?? "agy",
                userMcpServers,
              }).catch(() => {});
            }
            // Persist ACP session ID & updated model catalog without blocking session/prompt dispatch
            void this.host
              .call("session.update", {
                id: session.id,
                acpSessionId: started.acpSessionId,
              })
              .catch(() => {});
            if (isAntigravityBackend && started.models.length > 0) {
              const mergedModels = mergeNormalizedModelCatalog(started.models, cfg.cachedModels);
              const prevSig = cfg.cachedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              const nextSig = mergedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              if (prevSig !== nextSig) {
                void this.updateConfig({ cachedModels: mergedModels }).catch(() => {});
              }
            } else if (!isAntigravityBackend && started.models.length > 0) {
              const prevBackendModels = cfg.cachedBackendModels?.[sessionBackend.id] ?? [];
              const mergedModels = mergeNormalizedModelCatalog(started.models, prevBackendModels);
              const prevSig = prevBackendModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              const nextSig = mergedModels
                .map((m) => `${m.id}:${m.thoughtLevels.length}`)
                .join(",");
              if (prevSig !== nextSig) {
                void this.updateConfig({
                  cachedBackendModels: {
                    ...(cfg.cachedBackendModels ?? {}),
                    [sessionBackend.id]: mergedModels,
                  },
                }).catch(() => {});
              }
              this.emitEvent({
                type: "config_options_updated",
                sessionId: session.id,
                backendId: sessionBackend.id,
                models: mergedModels,
                currentModelId: started.currentModelId ?? null,
                currentThoughtLevel: started.currentThoughtLevel ?? null,
              });
            }
          }

          let workingText = input.text;
          let activeSkill = null;
          if (skillMatch) {
            activeSkill =
              allSkills.find(
                (s) => s.enabled && s.name.toLowerCase() === skillMatch.skillName.toLowerCase(),
              ) ?? null;
            if (activeSkill && skillMatch.restText) {
              workingText = skillMatch.restText;
            }
          }

          let activeSubagent: CustomSubagent | null = opts?.overrideSubagent ?? null;
          if (!activeSubagent && subMatch) {
            const scopeRank = (scope?: CustomSubagent["scope"]) =>
              scope === "project" ? 3 : scope === "global" ? 2 : 1;
            const matchingSubs = allSubs
              .filter((a) => a.enabled && a.slug.toLowerCase() === subMatch.slug)
              .sort((a, b) => scopeRank(b.scope) - scopeRank(a.scope));
            activeSubagent = matchingSubs[0] ?? null;
            if (activeSubagent && subMatch.cleanedText) {
              workingText = subMatch.cleanedText;
            }
          }
          if (activeSubagent?.permissionMode) {
            const effectiveSubagentPerm = resolveEffectiveSubagentPermissionMode(
              activeSubagent,
              cwd,
            );
            if (effectiveSubagentPerm) {
              acc.overridePermissionMode = effectiveSubagentPerm;
            }
          }
          if (activeSubagent?.tools && activeSubagent.tools.length > 0) {
            acc.activeSubagentTools = [...activeSubagent.tools];
          }

          // Apply model / thought level ONLY when different from the runtime's active selection
          // Honors inline `@agent:<slug>` subagent model override when specified (scoped to compatible backend).
          const subagentModelCompatible = Boolean(
            activeSubagent?.model &&
              (isAntigravityBackend ||
                Boolean(opts?.overrideSubagent) ||
                activeSubagent.backendId === sessionBackend.id),
          );
          const desiredRawModel = subagentModelCompatible
            ? activeSubagent?.model
            : effectiveFallbackRawModel;
          const isCustomOrchSessionTurn =
            !activeSubagent &&
            !session.parentSessionId &&
            session.mode !== "plan" &&
            isCustomOrchestratorModel(desiredRawModel);
          const realModelTarget = this.resolveRealModelTarget(
            desiredRawModel,
            session.thoughtLevel ?? (isAntigravityBackend ? cfg.defaultThoughtLevel : null),
            cfg,
            session.id,
            "planner",
            sessionBackend.id,
          );
          const orchPair = isCustomOrchSessionTurn ? realModelTarget.orchestratorPair : null;
          const orchestratorModeEnabled = Boolean(orchPair && !orchPair.isSingleModelDegenerate);
          let runtime = primaryRuntime;

          if (orchestratorModeEnabled && orchPair) {
            const plannerBackend = orchPair.planner.backendId
              ? this.resolveBackendById(orchPair.planner.backendId, cfg)
              : sessionBackend;
            const executorBackend = orchPair.executor.backendId
              ? this.resolveBackendById(orchPair.executor.backendId, cfg)
              : sessionBackend;
            const roleRuntimes = new Map<string, AcpSessionRuntime>(
              isCrossBackendInitialStage
                ? [[initialPlannerBackend.id, primaryRuntime]]
                : [[sessionBackend.id, primaryRuntime]],
            );
            if (plannerBackend.id !== sessionBackend.id && !roleRuntimes.has(plannerBackend.id)) {
              runtime = await this.ensureOrchestratorRoleRuntime({
                sessionId: session.id,
                sessionBackendId: sessionBackend.id,
                targetBackend: plannerBackend,
                cwd,
                additionalDirs: effectiveAdditionalDirs,
                mcpServers,
                systemPromptAppend,
                cfg,
                activeProfile,
                resolvedAgyPath,
                effectiveWorkspacePath,
              });
              roleRuntimes.set(plannerBackend.id, runtime);
            }
            acc.orchestratorState = {
              pair: orchPair,
              phase: "planning",
              handoffCount: 0,
              execToolCallsSinceReview: 0,
              reviewDueTriggered: false,
              userSteeredDuringExec: false,
              planReadOnlyBlocked: false,
              planReadOnlyRecoveryCount: 0,
              activeBackendId: plannerBackend.id,
              plannerBackend,
              executorBackend,
              roleRuntimes,
              initializedBackends: new Set<string>([plannerBackend.id]),
              pendingHandoff: null,
            };
          }

          const isActiveStageAgy =
            orchestratorModeEnabled && orchPair
              ? acc.orchestratorState?.plannerBackend.kind === "antigravity"
              : isAntigravityBackend;

          const desiredModel =
            orchestratorModeEnabled && orchPair
              ? orchPair.planner.modelId
              : realModelTarget.modelId;

          if (
            desiredModel &&
            desiredModel.trim().length > 0 &&
            desiredModel !== runtime.currentModel
          ) {
            await runtime.setModel(desiredModel).catch(() => {});
          }
          acc.modelId = runtime.currentModel ?? (desiredModel || acc.modelId);
          const discoveredModels =
            runtime.availableModels.length > 0 ? runtime.availableModels : (started?.models ?? []);
          const modelCatalog = isActiveStageAgy
            ? discoveredModels.length > 0
              ? mergeNormalizedModelCatalog(discoveredModels, cfg.cachedModels)
              : cfg.cachedModels.map(normalizeModelOption)
            : discoveredModels.map(normalizeModelOption);
          const activeModelObj = modelCatalog.find(
            (m) => m.id === (runtime.currentModel ?? desiredModel),
          );
          const isActiveOrch = isCloudOrchestratorModel(
            activeModelObj ?? runtime.currentModel ?? desiredModel,
          );
          const fastThought =
            activeModelObj?.thoughtLevels.find((lvl) => /low|minimal|none|off/i.test(lvl.value))
              ?.value ??
            activeModelObj?.thoughtLevels[0]?.value ??
            "low";
          const resolveModelThought = (wanted: string | null | undefined): string | null => {
            const norm = wanted?.trim();
            if (!norm) return null;
            if (!activeModelObj || activeModelObj.thoughtLevels.length === 0) return norm;
            const exact = activeModelObj.thoughtLevels.find(
              (lvl) => lvl.value.toLowerCase() === norm.toLowerCase(),
            );
            if (exact) return exact.value;
            if (norm.toLowerCase() === "low") return fastThought;
            return activeModelObj.thoughtLevels[0]?.value ?? norm;
          };
          const balancedDefaultThought = resolveModelThought("medium");
          const desiredThought =
            orchestratorModeEnabled && orchPair
              ? orchPair.planner.thoughtLevel
              : realModelTarget.isCustomOrch
                ? realModelTarget.thoughtLevel
                : isActiveOrch
                  ? null
                  : isActiveStageAgy
                    ? (resolveModelThought(activeSubagent?.thoughtLevel) ??
                      resolveModelThought(session.thoughtLevel) ??
                      resolveModelThought(cfg.defaultThoughtLevel) ??
                      balancedDefaultThought)
                    : (resolveModelThought(activeSubagent?.thoughtLevel) ??
                      resolveModelThought(session.thoughtLevel));
          if (!isActiveOrch && desiredThought && desiredThought !== runtime.currentThought) {
            await runtime.setThoughtLevel(desiredThought).catch(() => {});
            // Persist settled default thought level back to SQLite when not temporarily overridden
            // so resumed/subsequent turns don't repeat redundant `setThoughtLevel` RPC round-trips.
            if (
              !activeSubagent &&
              !isCustomOrchestratorModel(desiredRawModel) &&
              runtime.currentThought === desiredThought &&
              session.thoughtLevel !== desiredThought
            ) {
              void this.host
                .call("session.update", {
                  id: session.id,
                  thoughtLevel: desiredThought,
                })
                .catch(() => {});
            }
          }

          const referencedSnippets = resolveFileLineReferences(workingText, effectiveWorkspacePath);

          // T3-Code-inspired automatic cross-session context resolution (`agy-context://v1/session/...` or `@session:<id>`)
          let referencedSessionContexts = "";
          const crossSessionRefs = parseSessionContextRefs(workingText).filter(
            (ref) => ref.sessionId !== session.id,
          );
          if (crossSessionRefs.length > 0) {
            const perRefBudget = Math.max(2_500, Math.floor(14_000 / crossSessionRefs.length));
            const allProjects = await this.getCachedProjects().catch(() => []);
            const resolvedBlocks = await Promise.all(
              crossSessionRefs.map(async (ref) => {
                try {
                  const targetSess = await this.host.call("session.get", { id: ref.sessionId });
                  if (!targetSess) return null;
                  const targetBlocks = await this.host.call("transcript.list", {
                    sessionId: ref.sessionId,
                  });
                  const targetProj = targetSess.projectId
                    ? (allProjects.find((p) => p.id === targetSess.projectId) ?? null)
                    : null;
                  return buildSessionHandoffContext({
                    session: targetSess,
                    blocks: targetBlocks,
                    project: targetProj,
                    focusBlockId: ref.blockId ?? null,
                    isRunning: this.isSessionRunning(targetSess.id),
                    maxTotalChars: perRefBudget,
                    locale: cfg.locale,
                  }).promptBlock;
                } catch {
                  return null;
                }
              }),
            );
            referencedSessionContexts = resolvedBlocks
              .filter((item): item is string => Boolean(item))
              .join("\n\n---\n\n");
          }

          const resumedExistingSession = Boolean(
            !isCrossBackendInitialStage &&
              session.acpSessionId &&
              (!started || started.acpSessionId === session.acpSessionId),
          );
          const isSubsequentTurn = resumedExistingSession;
          // Always inject static context on first turn only and deduplicate workspace AGENTS.md
          // (Antigravity auto-discovers root AGENTS.md natively into <user_rules>).
          const skipStaticContext = isSubsequentTurn;
          const skipProjectInstructions = instSnap?.projectFile === "AGENTS.md";

          const desiredSysPrompt = systemPromptAppend?.trim() ?? "";
          const carriedNativelyByAcp =
            Boolean(desiredSysPrompt) && runtime.nativeSystemPromptApplied === desiredSysPrompt;
          const shouldInjectSystemPrompt =
            Boolean(desiredSysPrompt) &&
            !carriedNativelyByAcp &&
            (!isSubsequentTurn ||
              this.appliedSystemPromptBySession.get(session.id) !== desiredSysPrompt);
          if (desiredSysPrompt) {
            this.appliedSystemPromptBySession.set(session.id, desiredSysPrompt);
          } else {
            this.appliedSystemPromptBySession.delete(session.id);
          }

          const autoDelegateSubagents = cfg.autoDelegateSubagents !== false;
          const isWorkerSession = Boolean(session.parentSessionId);
          const rosterFingerprint =
            !activeSubagent && !isWorkerSession
              ? `${autoDelegateSubagents ? "auto" : "manual"}:${allSubs
                  .filter((s) => s.enabled)
                  .map((s) => `${s.slug}:${s.scope ?? ""}:${s.name}:${s.description}`)
                  .sort()
                  .join("|")}`
              : "";
          const forceSubagentRoster =
            Boolean(rosterFingerprint) &&
            this.appliedSubagentRosterBySession.get(session.id) !== rosterFingerprint;
          if (rosterFingerprint) {
            this.appliedSubagentRosterBySession.set(session.id, rosterFingerprint);
          } else {
            this.appliedSubagentRosterBySession.delete(session.id);
          }

          const directiveFingerprint = `${cfg.locale ?? ""}:${Boolean(cfg.showFollowUpSuggestions)}`;
          const compactSubsequentTurn =
            isSubsequentTurn &&
            this.appliedTurnDirectivesBySession.get(session.id) === directiveFingerprint;
          this.appliedTurnDirectivesBySession.set(session.id, directiveFingerprint);

          let effectiveCompactionSummary: string | null = !resumedExistingSession
            ? (checkpoints[0]?.summary ?? null)
            : null;
          let priorHistoryReplay: string | null = null;
          let backendHandoffContextBlock: string | null = null;

          const effectiveBackendHandoff =
            pendingBackendHandoff ??
            (!resumedExistingSession && priorBlocks.length > 0
              ? extractTrailingBackendHandoff(priorBlocks, turn.id)
              : null);

          if (effectiveBackendHandoff && priorBlocks.length > 0) {
            backendHandoffContextBlock = buildBackendHandoffContextBlock(
              priorBlocks,
              effectiveBackendHandoff,
              { excludeTurnId: turn.id, maxTotalChars: BACKEND_HANDOFF_DEFAULT_MAX_CHARS },
            );
          }

          if (!backendHandoffContextBlock && !resumedExistingSession && priorBlocks.length > 0) {
            const historyPlan = buildPriorHistoryReplay(priorBlocks, { excludeTurnId: turn.id });
            if (historyPlan.mode === "replay" && historyPlan.replayText) {
              priorHistoryReplay = historyPlan.replayText;
            } else if (historyPlan.mode === "needs_summary") {
              // Long forked / imported / restored session: synthesize a handoff checkpoint via LLM
              // with deterministic fallback so the model never wakes up amnesic.
              let restoredSummary = buildCompactionSummary(
                historyPlan.eligibleBlocks,
                effectiveCompactionSummary,
              ).summary;
              try {
                const handoffPrompt = buildCompactionLlmPrompt({
                  activeBlocks: historyPlan.eligibleBlocks,
                  priorCheckpointSummary: effectiveCompactionSummary,
                  locale: cfg.locale ?? null,
                });
                const llmRes = await this.summarizeContextWithLlm({
                  sessionId: session.id,
                  prompt: handoffPrompt,
                  desiredModelId: acc.modelId ?? cfg.defaultModelId ?? null,
                });
                const sanitized = sanitizeLlmCompactionSummary(llmRes.summary);
                if (sanitized) {
                  restoredSummary = sanitized;
                }
              } catch (err) {
                this.logger?.log(
                  "acp",
                  "warn",
                  `Auto history handoff summary fell back to deterministic mode for session=${session.id}: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
              effectiveCompactionSummary = restoredSummary;
              void this.host
                .call("context.createCheckpoint", {
                  sessionId: session.id,
                  summary: restoredSummary,
                  compactedBlockCount: historyPlan.eligibleBlocks.length,
                  estimatedTokensBefore: historyPlan.estimatedTokens,
                  estimatedTokensAfter: estimateTokens(restoredSummary),
                })
                .catch(() => {});
            }
          }

          const effectivePrompt = buildEffectivePrompt({
            userText: workingText,
            sessionMode: session.mode,
            systemPrompt: shouldInjectSystemPrompt ? desiredSysPrompt : null,
            // Global instructions are unified onto ACP systemPrompt.append (with single-copy fallback above)
            globalInstructions: undefined,
            projectInstructions: instSnap?.projectContent,
            instructionsEnabled: projectInstructionsEnabled,
            skipStaticContext,
            skipProjectInstructions,
            memories,
            activeSkill,
            activeSubagent,
            availableSubagents: allSubs,
            autoDelegateSubagents,
            isWorkerSession,
            forceSubagentRoster,
            activeCustomMode,
            referencedSnippets,
            referencedSessionContexts,
            preferredLocale: cfg.locale,
            showFollowUpSuggestions: Boolean(cfg.showFollowUpSuggestions),
            compactSubsequentTurn,
            compactionSummary: effectiveCompactionSummary,
            priorHistoryReplay,
            remoteWorkspace,
          });

          if (acc.cancelled) {
            await this.finalizeTurn(acc, "cancelled", undefined, "cancelled");
            return;
          }

          // Do NOT block `session/prompt` dispatch waiting on `review.capturePreTurn` (~1.3s on
          // Windows). The snapshot runs concurrently during LLM TTFT (2-4s) and is awaited lazily
          // right before the first mutating tool call in `evaluatePermission` (or on turn settle),
          // saving ~1.3s on every read-only/Q&A turn with zero loss of rollback safety.

          if (acc.cancelled || acc.finalized) {
            await this.finalizeTurn(acc, "cancelled", undefined, "cancelled");
            return;
          }

          const isZhLocale = (cfg.locale ?? "zh-CN") === "zh-CN";
          const promptWithHandoff = backendHandoffContextBlock
            ? `${backendHandoffContextBlock}\n\n${effectivePrompt}`
            : effectivePrompt;
          const initialPromptToSend = acc.orchestratorState
            ? `${buildOrchestratorPlanningDirective({
                plannerLabel: acc.orchestratorState.pair.planner.label,
                executorLabel: acc.orchestratorState.pair.executor.label,
                locale: cfg.locale,
                isReview: false,
              })}\n\n---\n\n${promptWithHandoff}`
            : promptWithHandoff;

          this.emitEvent({
            type: "runtime_status",
            sessionId: input.sessionId,
            status: "waiting_model",
            ...(acc.orchestratorState
              ? {
                  message: isZhLocale
                    ? `规划阶段 · ${acc.orchestratorState.pair.planner.label}`
                    : `Planning · ${acc.orchestratorState.pair.planner.label}`,
                }
              : {}),
          });

          let textLenBeforeStage = acc.totalTextContent.length;
          let res = await this.dispatchPromptAndWaitWithSteers(
            acc,
            runtime,
            turn.id,
            initialPromptToSend,
            input.attachments,
          );
          if (!res.turnFailure && !acc.cancelled) {
            this.pendingBackendHandoffBySession.delete(session.id);
          }
          if (acc.finalized) {
            return;
          }
          await acc.persistChain.catch(() => {});
          let lastStageHadText =
            acc.totalTextContent.length > textLenBeforeStage || acc.textContent.trim().length > 0;

          // Unified Plan-and-Execute + Fan-In Barrier loop inside the same turn & context
          const MAX_SYNC_BARRIER_PASSES = 3;
          let barrierPass = 0;
          while (!acc.cancelled && !acc.finalized) {
            if (
              res.turnFailure &&
              !acc.cancelled &&
              (!lastStageHadText || res.turnFailure.kind === "quota_exhausted")
            ) {
              break;
            }

            // Branch A: Orchestrator Planner <-> Executor handoffs
            if (acc.orchestratorState) {
              const st = acc.orchestratorState;
              let pending = st.pendingHandoff;
              st.pendingHandoff = null;

              if (!pending) {
                pending = resolveAutomaticOrchestratorHandoff({
                  phase: st.phase,
                  handoffCount: st.handoffCount,
                  maxHandoffs: MAX_ORCHESTRATOR_HANDOFFS,
                  userSteeredDuringExec: st.userSteeredDuringExec,
                  reviewDueTriggered: st.reviewDueTriggered,
                  lastStageHadText,
                  hasTurnFailure: Boolean(res.turnFailure),
                  locale: cfg.locale,
                });
              }

              if (
                !pending &&
                st.phase === "planning" &&
                st.planReadOnlyBlocked &&
                !lastStageHadText &&
                !res.turnFailure &&
                st.planReadOnlyRecoveryCount < 1
              ) {
                st.planReadOnlyBlocked = false;
                st.planReadOnlyRecoveryCount += 1;
                const recoveryPrompt = isZhLocale
                  ? "[规划阶段只读锁恢复]\n你刚才调用的写入/编辑/桌面操作工具因规划阶段只读锁被系统拦截。请勿在规划阶段直接修改文件，请立即调用 `orchestrator_exit_plan({ plan })` 将具体修改方案移交 Executor 执行（若纯属无需改动的问答，请直接回复用户）。"
                  : "[PLANNER READ-ONLY RECOVERY]\nYour previous mutating tool call was blocked by the Planner read-only lock. Do not edit files in the Planner phase; call `orchestrator_exit_plan({ plan })` now to hand off edits to the Executor (or answer the user directly if no edits are needed).";
                textLenBeforeStage = acc.totalTextContent.length;
                res = await this.dispatchPromptAndWaitWithSteers(
                  acc,
                  runtime,
                  turn.id,
                  recoveryPrompt,
                  [],
                );
                if (acc.finalized) {
                  return;
                }
                await acc.persistChain.catch(() => {});
                lastStageHadText =
                  acc.totalTextContent.length > textLenBeforeStage ||
                  acc.textContent.trim().length > 0;
                continue;
              }

              if (pending && st.handoffCount < MAX_ORCHESTRATOR_HANDOFFS) {
                st.handoffCount += 1;
                await this.snapshotAndResetStageTokens(acc);
                await this.sealActiveThinkingSegment(acc);
                await this.sealActiveTextSegment(acc);

                let nextPromptText = "";
                if (pending.type === "exit_plan") {
                  const noticeText = isZhLocale
                    ? `⚡ 规划完成，交棒执行：${st.pair.planner.label} → ${st.pair.executor.label}`
                    : `⚡ Plan ready — handing off to Executor: ${st.pair.planner.label} → ${st.pair.executor.label}`;
                  await this.emitOrchestratorPhaseNotice(acc, noticeText);

                  if (st.executorBackend.id !== st.activeBackendId) {
                    let nextRuntime = st.roleRuntimes.get(st.executorBackend.id);
                    if (!nextRuntime?.isRunning) {
                      nextRuntime = await this.ensureOrchestratorRoleRuntime({
                        sessionId: session.id,
                        sessionBackendId: sessionBackend.id,
                        targetBackend: st.executorBackend,
                        cwd,
                        additionalDirs: effectiveAdditionalDirs,
                        mcpServers,
                        systemPromptAppend,
                        cfg,
                        activeProfile,
                        resolvedAgyPath,
                        effectiveWorkspacePath,
                      });
                      st.roleRuntimes.set(st.executorBackend.id, nextRuntime);
                    }
                    runtime = nextRuntime;
                    st.activeBackendId = st.executorBackend.id;
                  }

                  if (
                    st.pair.executor.modelId &&
                    st.pair.executor.modelId.trim().length > 0 &&
                    st.pair.executor.modelId !== runtime.currentModel
                  ) {
                    await runtime.setModel(st.pair.executor.modelId).catch(() => {});
                  }
                  if (
                    st.pair.executor.thoughtLevel &&
                    st.pair.executor.thoughtLevel !== runtime.currentThought
                  ) {
                    await runtime.setThoughtLevel(st.pair.executor.thoughtLevel).catch(() => {});
                  }
                  st.phase = "executing";
                  st.execToolCallsSinceReview = 0;
                  st.reviewDueTriggered = false;
                  st.userSteeredDuringExec = false;
                  st.planReadOnlyBlocked = false;
                  acc.modelId =
                    runtime.currentModel ?? (st.pair.executor.modelId || st.executorBackend.label);

                  this.emitEvent({
                    type: "runtime_status",
                    sessionId: input.sessionId,
                    status: "waiting_model",
                    message: isZhLocale
                      ? `执行阶段 · ${st.pair.executor.label}`
                      : `Executing · ${st.pair.executor.label}`,
                  });
                  nextPromptText = buildOrchestratorExecutionPrompt({
                    plan: pending.plan,
                    plannerLabel: st.pair.planner.label,
                    executorLabel: st.pair.executor.label,
                    locale: cfg.locale,
                    reviewCadenceCalls: ORCHESTRATOR_REVIEW_CADENCE_CALLS,
                  });
                  if (!st.initializedBackends.has(st.executorBackend.id)) {
                    st.initializedBackends.add(st.executorBackend.id);
                    const contextHeader = isZhLocale
                      ? `[跨后端上下文接力]\n用户原始请求：${workingText}${
                          effectiveCompactionSummary
                            ? `\n前序会话摘要：${effectiveCompactionSummary.slice(0, 1500)}`
                            : ""
                        }\n\n---\n\n`
                      : `[CROSS-BACKEND HANDOFF CONTEXT]\nOriginal user request: ${workingText}${
                          effectiveCompactionSummary
                            ? `\nPrior session summary: ${effectiveCompactionSummary.slice(0, 1500)}`
                            : ""
                        }\n\n---\n\n`;
                    nextPromptText = `${contextHeader}${nextPromptText}`;
                  }
                } else {
                  const noticeText = isZhLocale
                    ? `🔄 交回规划复核：${st.pair.executor.label} → ${st.pair.planner.label}`
                    : `🔄 Returning to Planner for review: ${st.pair.executor.label} → ${st.pair.planner.label}`;
                  await this.emitOrchestratorPhaseNotice(acc, noticeText);

                  if (st.plannerBackend.id !== st.activeBackendId) {
                    let nextRuntime = st.roleRuntimes.get(st.plannerBackend.id);
                    if (!nextRuntime?.isRunning) {
                      nextRuntime = await this.ensureOrchestratorRoleRuntime({
                        sessionId: session.id,
                        sessionBackendId: sessionBackend.id,
                        targetBackend: st.plannerBackend,
                        cwd,
                        additionalDirs: effectiveAdditionalDirs,
                        mcpServers,
                        systemPromptAppend,
                        cfg,
                        activeProfile,
                        resolvedAgyPath,
                        effectiveWorkspacePath,
                      });
                      st.roleRuntimes.set(st.plannerBackend.id, nextRuntime);
                    }
                    runtime = nextRuntime;
                    st.activeBackendId = st.plannerBackend.id;
                  }

                  if (
                    st.pair.planner.modelId &&
                    st.pair.planner.modelId.trim().length > 0 &&
                    st.pair.planner.modelId !== runtime.currentModel
                  ) {
                    await runtime.setModel(st.pair.planner.modelId).catch(() => {});
                  }
                  if (
                    st.pair.planner.thoughtLevel &&
                    st.pair.planner.thoughtLevel !== runtime.currentThought
                  ) {
                    await runtime.setThoughtLevel(st.pair.planner.thoughtLevel).catch(() => {});
                  }
                  const hadUserSteer = st.userSteeredDuringExec;
                  st.phase = "planning";
                  st.execToolCallsSinceReview = 0;
                  st.reviewDueTriggered = false;
                  st.userSteeredDuringExec = false;
                  st.planReadOnlyBlocked = false;
                  acc.modelId =
                    runtime.currentModel ?? (st.pair.planner.modelId || st.plannerBackend.label);

                  this.emitEvent({
                    type: "runtime_status",
                    sessionId: input.sessionId,
                    status: "waiting_model",
                    message: isZhLocale
                      ? `复核规划 · ${st.pair.planner.label}`
                      : `Plan Review · ${st.pair.planner.label}`,
                  });
                  nextPromptText = buildOrchestratorPlanningDirective({
                    plannerLabel: st.pair.planner.label,
                    executorLabel: st.pair.executor.label,
                    locale: cfg.locale,
                    isReview: true,
                    reviewReason: pending.reason,
                    userSteered: hadUserSteer,
                  });
                  if (!st.initializedBackends.has(st.plannerBackend.id)) {
                    st.initializedBackends.add(st.plannerBackend.id);
                    const contextHeader = isZhLocale
                      ? `[跨后端上下文接力]\n用户原始请求：${workingText}${
                          effectiveCompactionSummary
                            ? `\n前序会话摘要：${effectiveCompactionSummary.slice(0, 1500)}`
                            : ""
                        }\n\n---\n\n`
                      : `[CROSS-BACKEND HANDOFF CONTEXT]\nOriginal user request: ${workingText}${
                          effectiveCompactionSummary
                            ? `\nPrior session summary: ${effectiveCompactionSummary.slice(0, 1500)}`
                            : ""
                        }\n\n---\n\n`;
                    nextPromptText = `${contextHeader}${nextPromptText}`;
                  }
                }

                if (acc.cancelled || acc.finalized) break;
                textLenBeforeStage = acc.totalTextContent.length;
                res = await this.dispatchPromptAndWaitWithSteers(
                  acc,
                  runtime,
                  turn.id,
                  nextPromptText,
                  [],
                );
                if (acc.finalized) {
                  return;
                }
                await acc.persistChain.catch(() => {});
                lastStageHadText =
                  acc.totalTextContent.length > textLenBeforeStage ||
                  acc.textContent.trim().length > 0;
                continue;
              }
            }

            // Branch A2: Universal recovery when upstream ACP terminates a stage without any
            // assistant text right after a policy denial, user denial, or tool execution failure.
            // Prevents turns (normal, plan mode, and delegated subagents) from silently halting.
            if (
              !res.turnFailure &&
              !lastStageHadText &&
              acc.autoRecoveryCount < MAX_TURN_AUTO_RECOVERIES &&
              (acc.policyDeniedTools.length > 0 ||
                acc.userDeniedTools.length > 0 ||
                acc.failedToolsInStage.length > 0)
            ) {
              const recoveryPrompt = buildToolFailureRecoveryPrompt({
                policyDeniedTools: acc.policyDeniedTools.splice(0),
                userDeniedTools: acc.userDeniedTools.splice(0),
                failedTools: acc.failedToolsInStage.splice(0),
                isPlanTurn: acc.isPlanTurn,
                isWorkerSession: Boolean(session.parentSessionId),
                locale: cfg.locale,
              });
              if (recoveryPrompt) {
                acc.autoRecoveryCount += 1;
                await this.snapshotAndResetStageTokens(acc);
                await this.sealActiveThinkingSegment(acc);
                await this.sealActiveTextSegment(acc);
                this.logger?.log(
                  "acp",
                  "info",
                  `Auto-recovering turn=${turn.id} session=${session.id} after tool denial/failure without assistant reply (attempt=${acc.autoRecoveryCount}/${MAX_TURN_AUTO_RECOVERIES}, prevStopReason=${res.stopReason})`,
                );
                this.emitEvent({
                  type: "runtime_status",
                  sessionId: input.sessionId,
                  status: "waiting_model",
                  message: isZhLocale
                    ? "部分工具执行受限或失败，正在自动切换方案继续..."
                    : "Tool execution was blocked or failed; automatically continuing with fallback...",
                });
                textLenBeforeStage = acc.totalTextContent.length;
                res = await this.dispatchPromptAndWaitWithSteers(
                  acc,
                  runtime,
                  turn.id,
                  recoveryPrompt,
                  [],
                );
                if (acc.finalized) {
                  return;
                }
                await acc.persistChain.catch(() => {});
                lastStageHadText =
                  acc.totalTextContent.length > textLenBeforeStage ||
                  acc.textContent.trim().length > 0;
                continue;
              }
            }

            // Branch B: Engine-level Fan-In Barrier Gate for synchronous delegated children
            if (
              barrierPass < MAX_SYNC_BARRIER_PASSES &&
              this.awaitPendingSyncChildren &&
              res.stopReason === "end_turn"
            ) {
              if (this.hasPendingSyncChildren?.(acc.sessionId)) {
                this.emitEvent({
                  type: "runtime_status",
                  sessionId: input.sessionId,
                  status: "waiting_model",
                  message: "正在等待全部子智能体执行完成并统一汇总...",
                });
              }
              const barrier = await this.awaitPendingSyncChildren(acc.sessionId, {
                isCancelled: () => Boolean(acc.cancelled || acc.finalized),
              });
              if (!barrier || acc.cancelled || acc.finalized) {
                break;
              }
              barrierPass += 1;
              await this.snapshotAndResetStageTokens(acc);
              await this.sealActiveThinkingSegment(acc);
              await this.sealActiveTextSegment(acc);
              this.emitEvent({
                type: "runtime_status",
                sessionId: input.sessionId,
                status: "waiting_model",
                message: `全部 ${barrier.count} 个子智能体已返回，正在综合生成最终结论...`,
              });
              textLenBeforeStage = acc.totalTextContent.length;
              res = await this.dispatchPromptAndWaitWithSteers(
                acc,
                runtime,
                turn.id,
                barrier.summaryPrompt,
                [],
              );
              if (acc.finalized) {
                return;
              }
              await acc.persistChain.catch(() => {});
              lastStageHadText =
                acc.totalTextContent.length > textLenBeforeStage ||
                acc.textContent.trim().length > 0;
              continue;
            }

            break;
          }

          this.logger?.log(
            "acp",
            "info",
            `Turn ${turn.id} finished for session=${session.id} (stopReason=${res.stopReason}${res.turnFailure ? `, nativeFailure=${res.turnFailure.kind}` : ""})`,
          );
          if (
            res.turnFailure &&
            !acc.cancelled &&
            (!lastStageHadText || res.turnFailure.kind === "quota_exhausted")
          ) {
            const failure = res.turnFailure;
            if (failure.kind === "quota_exhausted" && acc.modelId) {
              this.recordRateLimitHit(
                acc.modelId,
                1,
                failure.message,
                session.backendId?.trim() || "antigravity",
              );
            }
            this.emitEvent({
              type: "error",
              sessionId: input.sessionId,
              message: failure.message,
            });
            await this.host.call("transcript.appendBlock", {
              sessionId: input.sessionId,
              turnId: turn.id,
              role: "system",
              kind: "text",
              payload: { text: failure.message, isError: true, failureKind: failure.kind },
            });
            await this.finalizeTurn(acc, "error", failure.message, "error");
            return;
          }
          await this.finalizeTurn(
            acc,
            res.stopReason === "cancelled" || acc.cancelled ? "cancelled" : "completed",
            undefined,
            res.stopReason,
          );
        } catch (err) {
          if (acc.finalized) {
            return;
          }
          const message = err instanceof Error ? err.message : String(err);
          this.logger?.log(
            "acp",
            "error",
            `Turn ${turn.id} error (session=${session.id}): ${message}`,
          );
          this.emitEvent({
            type: "error",
            sessionId: input.sessionId,
            message,
          });
          await this.host.call("transcript.appendBlock", {
            sessionId: input.sessionId,
            turnId: turn.id,
            role: "system",
            kind: "text",
            payload: { text: `Error: ${message}`, isError: true },
          });
          await this.finalizeTurn(acc, "error", message, "error");
        }
      })();

      return { turnId: turn.id };
    } catch (err) {
      if (!turnEnteredActive) {
        this.notifyTurnFinished({
          sessionId: input.sessionId,
          turnId: `setup_failed_${crypto.randomUUID().slice(0, 8)}`,
          status: "failed",
        });
      }
      throw err;
    } finally {
      this.startingTurnSessions.delete(input.sessionId);
      this.cancelledStartingSessions.delete(input.sessionId);
    }
  }

  private async finalizeTurn(
    acc: TurnAccumulator,
    status: "completed" | "cancelled" | "error",
    errorMessage?: string,
    stopReason = status === "completed" ? "end_turn" : status,
  ): Promise<void> {
    if (acc.finalized) return;
    acc.finalized = true;
    if (acc.cancelForceTimer) {
      clearTimeout(acc.cancelForceTimer);
      acc.cancelForceTimer = undefined;
    }

    // Wait for all queued streaming writes to settle before finalizing blocks & turn status
    await acc.persistChain.catch(() => {});

    this.activeTurns.delete(acc.sessionId);
    this.clearPendingInteractionsForSession(acc.sessionId);
    const hadOrchState = Boolean(acc.orchestratorState);
    acc.orchestratorState = undefined;
    if (hadOrchState) {
      await this.pool.closeSessionSlotsByPrefix(`${acc.sessionId}::orch::`).catch(() => {});
    }
    if (status === "completed") {
      this.clearRateLimitForModel(acc.modelId);
    }
    this.onRunningChanged?.();

    // Settle any tool_call blocks that never received a terminal status update
    const terminalToolStatus = status === "completed" ? "completed" : "failed";
    for (const entry of acc.toolStates.values()) {
      if (entry.payload.status === "in_progress" || entry.payload.status === "pending") {
        entry.payload.status = terminalToolStatus;
        await this.host
          .call("transcript.updateBlock", {
            id: entry.blockId,
            payload: entry.payload,
          })
          .catch(() => {});
      }
    }

    // Flush final text/thinking blocks
    if (acc.textBlockId && acc.textContent) {
      await this.host
        .call("transcript.updateBlock", {
          id: acc.textBlockId,
          payload: { text: acc.textContent },
        })
        .catch(() => {});
    }
    await this.sealActiveThinkingSegment(acc);

    // Post-turn Git review snapshot optimization (P0-1):
    // 1. Pure Q&A / read-only turns (`!acc.hasFileSystemMutation`) cannot have modified workspace
    //    files, so skip `review.capturePostTurn` entirely and reuse `preTreeOid` (saves ~1.0-1.3s/turn).
    // 2. Mutating turns commit `turn.finish` and unlock the UI immediately via `turn_completed`,
    //    then capture Git diff snapshots asynchronously in the background and emit `artifacts_updated`.
    const postTreeOid: string | null = !acc.hasFileSystemMutation ? acc.preTreeOid : null;

    const estimateFallbackTokens = (text: string): number => {
      if (!text) return 0;
      let cjk = 0;
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (
          (code >= 0x4e00 && code <= 0x9fff) ||
          (code >= 0x3400 && code <= 0x4dbf) ||
          (code >= 0x3000 && code <= 0x303f) ||
          (code >= 0xff00 && code <= 0xffef)
        ) {
          cjk += 1;
        }
      }
      return Math.max(1, Math.ceil(cjk / 1.5 + (text.length - cjk) / 3.8));
    };

    const totalInputTokens = acc.accumulatedInputTokens + acc.inputTokens;
    const totalRawOutputTokens = acc.accumulatedOutputTokens + acc.outputTokens;
    const totalRawThinkingTokens = acc.accumulatedThinkingTokens + acc.thinkingTokens;
    const totalCachedReadTokens = acc.accumulatedCachedReadTokens + acc.cachedReadTokens;
    const totalActiveDecodeMs = acc.accumulatedActiveDecodeMs + acc.activeDecodeMs;

    const finalOutputTokens =
      totalRawOutputTokens > 0
        ? totalRawOutputTokens
        : estimateFallbackTokens(acc.totalTextContent || acc.textContent);
    const finalThinkingTokens =
      totalRawThinkingTokens > 0
        ? totalRawThinkingTokens
        : estimateFallbackTokens(acc.totalThinkingContent || acc.thinkingContent);

    await this.host
      .call("turn.finish", {
        turnId: acc.turnId,
        status,
        postTreeOid,
        inputTokens: totalInputTokens,
        outputTokens: finalOutputTokens,
        thinkingTokens: finalThinkingTokens,
        cachedReadTokens: totalCachedReadTokens,
        ttftMs: acc.ttftMs,
        activeDecodeMs: totalActiveDecodeMs > 0 ? totalActiveDecodeMs : null,
      })
      .catch(() => {});

    // Emit turn_completed STRICTLY AFTER all blocks and turn.finish are committed to SQLite
    // so renderer refreshActiveTranscript() never observes a stale status="running" turn.
    this.emitEvent({
      type: "turn_completed",
      sessionId: acc.sessionId,
      turnId: acc.turnId,
      stopReason,
      status,
      error: errorMessage,
      ttftMs: acc.ttftMs,
      activeDecodeMs: totalActiveDecodeMs > 0 ? totalActiveDecodeMs : undefined,
    });

    if (this.turnSettledListeners.size > 0) {
      const settledInfo = {
        sessionId: acc.sessionId,
        status,
        finalText: (acc.totalTextContent || acc.textContent || "").trim(),
        errorMessage,
      };
      for (const listener of this.turnSettledListeners) {
        try {
          listener(settledInfo);
        } catch {
          // Isolate listener errors
        }
      }
    }

    this.notifyTurnFinished({
      sessionId: acc.sessionId,
      turnId: acc.turnId,
      status: (status === "error" ? "failed" : status) as "completed" | "failed" | "cancelled",
    });

    // Fire deterministic Stop lifecycle hooks asynchronously after turn settlement
    void runLifecycleHooks(
      {
        event: "Stop",
        sessionId: acc.sessionId,
        projectPath: acc.projectPath,
        status,
        stopReason,
      },
      {
        onUntrustedSkipped: (info) => this.notifyUntrustedProjectHooks(acc.sessionId, info),
        onLog: (level, message) => this.logger?.log("main", level, message),
      },
    ).catch(() => {});

    // Asynchronously refine first-turn placeholder title via lightweight isolated LLM call
    if (
      status === "completed" &&
      acc.autoTitleSeed &&
      (acc.totalTextContent || acc.textContent).trim().length > 0
    ) {
      void this.refineAutoTitleAsync(acc).catch(() => {});
    }

    // Settle any lingering `in_progress` session todos in the background so TaskDock never stays spinning after idle
    void this.host
      .call("todo.list", { sessionId: acc.sessionId })
      .then(async (existingTodos) => {
        const settled = settleTodosOnTurnEnd(existingTodos, status);
        if (!settled) return;
        await this.host.call("todo.replace", { sessionId: acc.sessionId, todos: settled });
        this.emitEvent({ type: "todos_updated", sessionId: acc.sessionId });
      })
      .catch(() => {});

    if (acc.hasFileSystemMutation && acc.projectPath) {
      const capturedProjectPath = acc.projectPath;
      void (async () => {
        try {
          const resolvedPreTreeOid =
            acc.preTreeOid ??
            (acc.preTreeOidPromise ? await acc.preTreeOidPromise.catch(() => null) : null);
          if (!resolvedPreTreeOid) return;
          const res = await this.host.call("review.capturePostTurn", {
            sessionId: acc.sessionId,
            turnId: acc.turnId,
            projectPath: capturedProjectPath,
            preTreeOid: resolvedPreTreeOid,
          });
          if (res.snapshots.length > 0) {
            this.emitEvent({ type: "artifacts_updated", sessionId: acc.sessionId });
          }
        } catch {
          // non-fatal background review snapshot
        }
      })();
    }

    // Update Plan execution state if this turn executed an approved plan
    if (acc.planApprovalId) {
      const nextExec = status === "completed" ? "completed" : "interrupted";
      await this.host
        .call("plan.updateExecutionState", { id: acc.planApprovalId, executionState: nextExec })
        .catch(() => {});
      this.emitEvent({ type: "plan_updated", sessionId: acc.sessionId });
    }

    // Record structured ModeRun round & budget accounting, then transition out of "running"
    // so finished or idle turns never leave the Goal status bar stuck ticking as "执行中".
    if (acc.modeRunId) {
      const existingModeRun = await this.host
        .call("modeRun.get", { sessionId: acc.sessionId })
        .catch(() => null);
      const isAlreadyTerminalOrUserPaused =
        existingModeRun?.state === "completed" ||
        existingModeRun?.state === "stopped" ||
        existingModeRun?.state === "failed" ||
        (status === "cancelled" && existingModeRun?.state === "paused");

      if (!isAlreadyTerminalOrUserPaused) {
        const deltaTokens = totalInputTokens + finalOutputTokens + finalThinkingTokens;
        const toolEntries = [...acc.toolStates.values()];
        const nextStageId = inferModeRunStage({
          toolTitles: toolEntries.map((t) => t.payload.title),
          toolKinds: toolEntries.map((t) => t.payload.kind),
          status,
          assistantText: acc.textContent || acc.totalTextContent,
        });
        const recorded = await this.host
          .call("modeRun.recordRound", { id: acc.modeRunId, deltaTokens, stageId: nextStageId })
          .catch(() => null);
        const nextAction = resolvePostTurnModeRunAction({
          status,
          assistantText: acc.textContent || acc.totalTextContent,
          currentState: recorded?.state ?? existingModeRun?.state,
        });
        if (nextAction === "finish") {
          await this.host
            .call("modeRun.finish", {
              id: acc.modeRunId,
              completionReport: {
                summary: `Completed after ${recorded?.roundsCompleted ?? 1} round(s), ${(recorded?.tokensUsed ?? deltaTokens).toLocaleString()} tokens.`,
                roundsCompleted: recorded?.roundsCompleted ?? 1,
                tokensUsed: recorded?.tokensUsed ?? deltaTokens,
              },
            })
            .catch(() => {});
        } else if (nextAction === "stop") {
          await this.host.call("modeRun.stop", { id: acc.modeRunId }).catch(() => {});
        } else if (nextAction === "pause") {
          await this.host
            .call("modeRun.pause", {
              id: acc.modeRunId,
              waitReason: status === "error" ? "turn_error" : "waiting_user",
            })
            .catch(() => {});
        }
      }
      this.emitEvent({ type: "mode_run_updated", sessionId: acc.sessionId });
    }

    // If this was a Plan mode turn that produced a plan, create a pending PlanApproval
    if (acc.isPlanTurn && status === "completed" && acc.textContent.trim().length > 0) {
      await this.host
        .call("plan.createPending", {
          sessionId: acc.sessionId,
          turnId: acc.turnId,
          title: "Implementation Plan",
          planMarkdown: acc.textContent,
        })
        .catch(() => {});
      this.emitEvent({ type: "plan_updated", sessionId: acc.sessionId });
    }

    // Notify any background waiters (e.g., SchedulerService) that this turn has finalized
    const waiters = this.turnCompletionWaiters.get(acc.turnId);
    if (waiters) {
      this.turnCompletionWaiters.delete(acc.turnId);
      for (const resolve of waiters) {
        resolve({ status, error: errorMessage });
      }
    }

    if (this.onNotify && (status === "completed" || status === "error")) {
      const [sess, cfg] = await Promise.all([
        this.host.call("session.get", { id: acc.sessionId }).catch(() => null),
        this.getConfig().catch(() => null),
      ]);
      const isZh = (cfg?.locale ?? this.cachedConfig?.locale ?? "zh-CN") === "zh-CN";
      const sessTitle = sess?.title ?? (isZh ? "AGY 会话" : "AGY Session");
      if (status === "error") {
        this.onNotify({
          kind: "turn_error",
          title: isZh ? `执行失败 · ${sessTitle}` : `Turn failed · ${sessTitle}`,
          body: (
            errorMessage ??
            (isZh ? "智能体执行过程中发生错误。" : "An error occurred during agent execution.")
          ).slice(0, 180),
          sessionId: acc.sessionId,
          alwaysRecord: true,
        });
      } else {
        const preview = (acc.totalTextContent || acc.textContent).trim();
        this.onNotify({
          kind: "turn_completed",
          title: isZh ? `已完成 · ${sessTitle}` : `Completed · ${sessTitle}`,
          body: preview || (isZh ? "本轮回复已完成。" : "Agent turn finished."),
          sessionId: acc.sessionId,
          alwaysRecord: Boolean(sess?.isScheduled || sess?.parentSessionId),
        });
      }
    }

    // If config/MCP/plugins/roots changed mid-turn, tear down the old runtime now
    // so the next turn (including any queued prompt below) spawns with fresh settings.
    if (this.staleRuntimeSessions.delete(acc.sessionId)) {
      await this.pool.closeSession(acc.sessionId).catch(() => {});
      await this.pool.closeSessionSlotsByPrefix(`${acc.sessionId}::orch::`).catch(() => {});
    }

    // Drain queued prompts for this session; only fire `notify_when_idle` once the session
    // genuinely settles to idle (no remaining queued turn immediately starting).
    const queue = this.promptQueues.get(acc.sessionId);
    if (queue && queue.length > 0 && (status !== "cancelled" || acc.preserveQueueOnCancel)) {
      const [next, ...rest] = queue;
      if (rest.length === 0) {
        this.promptQueues.delete(acc.sessionId);
      } else {
        this.promptQueues.set(acc.sessionId, rest);
      }
      this.emitEvent({ type: "queue_updated", sessionId: acc.sessionId, queue: rest });
      if (next) {
        void this.executeTurn({
          sessionId: acc.sessionId,
          text: next.text,
          attachments: next.attachments,
        });
        return;
      }
    }

    this.onTurnSettled?.({
      sessionId: acc.sessionId,
      turnId: acc.turnId,
      status,
      replyPreview: (acc.totalTextContent || acc.textContent).trim(),
      error: errorMessage,
    });
  }

  private clearPendingInteractionsForSession(sessionId: string): void {
    for (const [reqId, entry] of this.pendingPermissions) {
      if (entry.request.sessionId === sessionId) {
        this.pendingPermissions.delete(reqId);
        entry.resolve({ decision: "deny" });
      }
    }
    for (const [reqId, entry] of this.pendingAsks) {
      if (entry.request.sessionId === sessionId) {
        this.pendingAsks.delete(reqId);
        entry.resolve({ optionIds: [] });
      }
    }
  }

  async cancelTurn(sessionId: string): Promise<void> {
    if (this.startingTurnSessions.has(sessionId)) {
      this.cancelledStartingSessions.add(sessionId);
    }
    const active = this.activeTurns.get(sessionId);
    if (active) {
      active.cancelled = true;
      if (!active.finalized && !active.cancelForceTimer) {
        const timer = setTimeout(() => {
          active.cancelForceTimer = undefined;
          if (active.finalized || this.activeTurns.get(sessionId) !== active) return;
          this.logger?.log(
            "acp",
            "warn",
            `Turn ${active.turnId} did not settle within ${CANCEL_FORCE_SETTLE_MS}ms after cancel (session=${sessionId}); force-closing ACP session handle and finalizing as cancelled.`,
          );
          void this.pool.closeSession(sessionId).catch(() => {});
          void this.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});
          void this.finalizeTurn(active, "cancelled", undefined, "cancelled").catch(() => {});
        }, CANCEL_FORCE_SETTLE_MS);
        timer.unref?.();
        active.cancelForceTimer = timer;
      }
    }
    this.onTurnCancelled?.(sessionId);
    if (this.promptQueues.has(sessionId)) {
      this.promptQueues.delete(sessionId);
      this.emitEvent({ type: "queue_updated", sessionId, queue: [] });
    }
    // Reject pending permissions/asks for this session so the runtime unblocks cleanly
    this.clearPendingInteractionsForSession(sessionId);
    const runtime = this.getActiveTurnRuntime(sessionId);
    if (runtime) {
      let cancelTimeout: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          runtime.cancel().catch(() => {}),
          new Promise<void>((resolve) => {
            cancelTimeout = setTimeout(resolve, CANCEL_FORCE_SETTLE_MS + 500);
            cancelTimeout.unref?.();
          }),
        ]);
      } finally {
        if (cancelTimeout) clearTimeout(cancelTimeout);
      }
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    this.staleRuntimeSessions.delete(sessionId);
    this.appliedSystemPromptBySession.delete(sessionId);
    this.appliedSubagentRosterBySession.delete(sessionId);
    this.appliedTurnDirectivesBySession.delete(sessionId);
    this.activePlanApprovalBySession.delete(sessionId);
    this.onSessionClosed?.(sessionId);
    await this.cancelTurn(sessionId);
    await this.pool.closeSession(sessionId);
    await this.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});
  }

  async shutdown(): Promise<void> {
    this.cancelPendingPreattach();
    await this.authManager.cancelLogin();
    const activeAuthBackendIds = [...this.authFlowsByBackend.keys()];
    await Promise.allSettled(activeAuthBackendIds.map((id) => this.cleanupBackendAuthFlow(id)));
    this.authFlowsByBackend.clear();
    await this.pool.stopAll();
  }

  recordRenderedVisual(
    sessionId: string,
    visualRender: { visualId: string; title: string; height: number },
  ): void {
    this.streamPersistence.recordRenderedVisual(sessionId, visualRender);
  }

  private makeCallbacks(...args: Parameters<StreamPersistenceService["makeCallbacks"]>) {
    return this.streamPersistence.makeCallbacks(...args);
  }

  private async sealActiveThinkingSegment(acc: TurnAccumulator): Promise<void> {
    return this.streamPersistence.sealActiveThinkingSegment(acc);
  }

  private async sealActiveTextSegment(acc: TurnAccumulator): Promise<void> {
    return this.streamPersistence.sealActiveTextSegment(acc);
  }
}
