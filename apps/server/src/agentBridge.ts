import {
  type AcpAccountTier,
  type AcpMcpServerInput,
  AcpRuntimeCoordinator,
  AcpSessionPool,
  type AcpSessionRuntime,
  AntigravityAuthManager,
  prepareProfile,
  sweepStaleTempDirsAsync,
} from "@agy-desktop/antigravity-acp";
import type {
  AcpNormalizedEvent,
  AgentBackendConfig,
  AgyBinaryStatus,
  AppConfig,
  AuthProfile,
  AuthStatus,
  CustomSubagent,
  NotificationKind,
  OfficialQuotaSnapshot,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  QueuedPromptItem,
  RateLimitNotice,
  SendPromptInput,
  Session,
  ToolImageSource,
  TranscriptBlock,
} from "@agy-desktop/shared";
import { BackendAuthController } from "./agent/backendAuthFlow.ts";
import { buildBackendHandoffContextBlock } from "./agent/backendHandoff.ts";
import { BackendManagementService } from "./agent/backendManagement.ts";
import {
  MAX_ORCHESTRATOR_HANDOFFS,
  MAX_TURN_AUTO_RECOVERIES,
  ORCHESTRATOR_REVIEW_CADENCE_CALLS,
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
import { AuthAndQuotaFacade } from "./agentBridge/authAndQuotaFacade.ts";
import { BackendConfigVault } from "./agentBridge/backendConfigVault.ts";
import { RuntimePrewarmController } from "./agentBridge/runtimePrewarm.ts";
import { ToolImageApprovalTracker } from "./agentBridge/toolImageApproval.ts";
import { TurnExecutionRunner } from "./agentBridge/turnExecutionRunner.ts";
import { finalizeTurnExecution } from "./agentBridge/turnFinalizer.ts";
import { TurnInteractionController } from "./agentBridge/turnInteractionController.ts";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import type { ExtensionsService } from "./extensionsService.ts";
import type { RustHostClient } from "./hostClient.ts";
import type { LongTermMemoryService } from "./memory/longTermMemoryService.ts";
import type { SecretStore } from "./secrets.ts";
import type { CostGuardrailService } from "./security/costGuardrailService.ts";
import type { OtelGenAiExporter } from "./telemetry/otelGenAiExporter.ts";

export type { TurnRecoveryContext, TurnUsageAccumulatorTarget };
export {
  applyUsageUpdatedToTurnAccumulator,
  buildBackendHandoffContextBlock,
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
  private readonly permissionRequestListeners = new Set<
    (request: PendingPermissionRequest) => void
  >();
  private readonly toolCallListeners = new Set<
    (event: Extract<AcpNormalizedEvent, { type: "tool_call" }>) => void
  >();
  private readonly onTurnSettled?: (event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "cancelled" | "error";
    replyPreview: string;
    error?: string;
  }) => void;
  private readonly logger?: DiagnosticsLogger;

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
  private readonly runtimeCoordinator = new AcpRuntimeCoordinator();
  private readonly backendAuthMeta = new Map<string, BackendAuthMetaEntry>();
  private readonly authFlowsByBackend = new Map<string, BackendAuthFlowEntry>();
  private authTerminalLauncher: AuthTerminalLauncher | null = null;
  private longTermMemoryService: LongTermMemoryService | null = null;
  private costGuardrailService: CostGuardrailService | null = null;
  private otelExporter: OtelGenAiExporter | null = null;
  private readonly probeGraceWaiters = new Map<string, () => void>();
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

  private readonly toolImageApproval = new ToolImageApprovalTracker();
  private readonly vault: BackendConfigVault;
  private readonly authFacade: AuthAndQuotaFacade;
  private readonly prewarmController: RuntimePrewarmController;
  private readonly turnRunner: TurnExecutionRunner;
  private readonly interactions: TurnInteractionController;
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
      if (event.type === "tool_call" && this.toolCallListeners.size > 0) {
        for (const listener of this.toolCallListeners) {
          try {
            listener(event);
          } catch {
            // Isolate listener errors
          }
        }
      }
    };
    this.onNotify = options.onNotify;
    this.onRunningChanged = options.onRunningChanged;
    this.onSessionClosed = options.onSessionClosed;
    this.onTurnSettled = options.onTurnSettled;
    this.logger = options.logger;
    prepareProfile(options.userDataDir, "default");
    void sweepStaleTempDirsAsync().catch(() => {});

    this.vault = new BackendConfigVault({
      userDataDir: this.userDataDir,
      host: this.host,
      secrets: this.secrets,
      extensions: this.extensions,
      pool: this.pool,
      backendAuthMeta: this.backendAuthMeta,
      invalidateRuntimes: (opts) => this.invalidateRuntimes(opts),
    });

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
      apiKeySecretName: (slug) => this.vault.apiKeySecretName(slug),
      resolveProfileDir: (slug) => this.vault.resolveProfileDir(slug),
      resolveBackendById: (backendId, cfg) => this.vault.resolveBackendById(backendId, cfg),
      hydrateBackendEnv: (backend) => this.vault.hydrateBackendEnv(backend),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      updateConfig: (patch) => this.updateConfig(patch),
      getActiveProfileRecord: (forceRefresh) => this.getActiveProfileRecord(forceRefresh),
      getAuthStatus: () => this.getAuthStatus(),
    });

    this.authFacade = new AuthAndQuotaFacade({
      userDataDir: this.userDataDir,
      host: this.host,
      secrets: this.secrets,
      authManager: this.authManager,
      vault: this.vault,
      accountTierByProfile: this.accountTierByProfile,
      officialQuotaByProfile: this.officialQuotaByProfile,
      logger: this.logger,
      onNotify: this.onNotify,
      invalidateRuntimes: (opts) => this.invalidateRuntimes(opts),
      prewarm: () => this.prewarm(),
      fetchOfficialQuota: (opts) => this.fetchOfficialQuota(opts),
    });

    this.backendAuth = new BackendAuthController({
      userDataDir: this.userDataDir,
      bridgesRootDir: this.vault.bridgesRootDir,
      acpToolsRootDir: this.vault.acpToolsRootDir,
      authFlowsByBackend: this.authFlowsByBackend,
      backendAuthMeta: this.backendAuthMeta,
      officialQuotaByBackend: this.officialQuotaByBackend,
      claudeQuotaCooldownByBackend: this.claudeQuotaCooldownByBackend,
      claudeQuotaTierByBackend: this.claudeQuotaTierByBackend,
      getAuthTerminalLauncher: () => this.authTerminalLauncher,
      clearBackendStatusCache: () => {
        this.vault.cachedBackendStatuses = null;
      },
      emitEvent: (event) => this.emitEvent(event),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      updateConfig: (patch) => this.updateConfig(patch),
      resolveBackendById: (backendId, cfg) => this.vault.resolveBackendById(backendId, cfg),
      resolveNonAgyBackendProfile: (backendId) => this.vault.resolveNonAgyBackendProfile(backendId),
      prepareBackendAuthEnv: (backendId) => this.prepareBackendAuthEnv(backendId),
      saveBackend: (config) => this.saveBackend(config),
      invalidateRuntimes: (opts) => this.invalidateRuntimes(opts),
      verifyBackendAuth: (backendId) => this.verifyBackendAuth(backendId),
      refreshBackendModels: (backendId, opts) => this.refreshBackendModels(backendId, opts),
    });

    this.modelCatalog = new ModelCatalogService({
      userDataDir: this.userDataDir,
      bridgesRootDir: this.vault.bridgesRootDir,
      acpToolsRootDir: this.vault.acpToolsRootDir,
      secrets: this.secrets,
      pool: this.pool,
      runtimeCoordinator: this.runtimeCoordinator,
      logger: this.logger,
      backendAuthMeta: this.backendAuthMeta,
      probeGraceWaiters: this.probeGraceWaiters,
      getCachedConfig: () => this.vault.cachedConfig,
      emitEvent: (event) => this.emitEvent(event),
      apiKeySecretName: (slug) => this.vault.apiKeySecretName(slug),
      resolveProfileDir: (slug) => this.vault.resolveProfileDir(slug),
      resolveNonAgyBackendProfile: (backendId) => this.vault.resolveNonAgyBackendProfile(backendId),
      resolveBackendById: (backendId, cfg) => this.vault.resolveBackendById(backendId, cfg),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      updateConfig: (patch) => this.updateConfig(patch),
      getActiveProfileRecord: (forceRefresh) => this.getActiveProfileRecord(forceRefresh),
      recordAccountTier: (slug, tier) => this.quotaService.recordAccountTier(slug, tier),
      augmentBuiltinEnvAuthMethods: (kind, methods) =>
        this.backendAuth.processHelper.augmentBuiltinEnvAuthMethods(kind, methods),
      makeCallbacks: (allowedRoots, opts) => this.makeCallbacks(allowedRoots, opts),
    });

    this.compactionService = new ContextCompactionService({
      userDataDir: this.userDataDir,
      bridgesRootDir: this.vault.bridgesRootDir,
      acpToolsRootDir: this.vault.acpToolsRootDir,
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
      compactionSummarizer: options.compactionSummarizer,
      titleGenerator: options.titleGenerator,
      emitEvent: (event) => this.emitEvent(event),
      apiKeySecretName: (slug) => this.vault.apiKeySecretName(slug),
      resolveProfileDir: (slug) => this.vault.resolveProfileDir(slug),
      resolveNonAgyBackendProfile: (backendId) => this.vault.resolveNonAgyBackendProfile(backendId),
      resolveBackendById: (backendId, cfg) => this.vault.resolveBackendById(backendId, cfg),
      resolveSessionBackendConfig: (session, cfg) => this.resolveSessionBackendConfig(session, cfg),
      sanitizeSessionModelForBackend: (modelId, backend, cfg) =>
        this.modelCatalog.sanitizeSessionModelForBackend(modelId, backend, cfg),
      resolveRealModelTarget: (...args) => this.modelCatalog.resolveRealModelTarget(...args),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      getActiveProfileRecord: (forceRefresh) => this.getActiveProfileRecord(forceRefresh),
    });

    this.backendManagement = new BackendManagementService({
      userDataDir: this.userDataDir,
      bridgesRootDir: this.vault.bridgesRootDir,
      acpToolsRootDir: this.vault.acpToolsRootDir,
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
      getCachedBackendStatuses: () => this.vault.cachedBackendStatuses,
      getCachedBackendStatusesAt: () => this.vault.cachedBackendStatusesAt,
      setCachedBackendStatuses: (statuses, at) => {
        this.vault.cachedBackendStatuses = statuses;
        this.vault.cachedBackendStatusesAt = at;
      },
      emitEvent: (event) => this.emitEvent(event),
      getConfig: (forceRefresh) => this.getConfig(forceRefresh),
      updateConfig: (patch) => this.updateConfig(patch),
      backendEnvSecretName: (backendId, envKey) =>
        this.vault.backendEnvSecretName(backendId, envKey),
      hydrateBackendEnv: (backend) => this.vault.hydrateBackendEnv(backend),
      maskBackendStatus: (status) => this.vault.maskBackendStatus(status),
      resolveBackendById: (backendId, cfg) => this.vault.resolveBackendById(backendId, cfg),
      resolveNonAgyBackendProfile: (backendId) => this.vault.resolveNonAgyBackendProfile(backendId),
      resolveSessionBackendConfig: (session, cfg) => this.resolveSessionBackendConfig(session, cfg),
      isSessionRunning: (sessionId) => this.isSessionRunning(sessionId),
      invalidateRuntimes: (opts) => this.invalidateRuntimes(opts),
      cleanupBackendAuthFlow: (backendId) => this.backendAuth.cleanupBackendAuthFlow(backendId),
    });

    this.streamPersistence = new StreamPersistenceService({
      host: this.host,
      logger: this.logger,
      activeTurns: this.activeTurns,
      pendingPermissions: this.pendingPermissions,
      pendingAsks: this.pendingAsks,
      probeGraceWaiters: this.probeGraceWaiters,
      onNotify: this.onNotify,
      getCachedConfig: () => this.vault.cachedConfig,
      emitEvent: (event) => this.emitEvent(event),
      updateConfig: (patch) => this.updateConfig(patch),
      getActiveTurnRuntime: (sessionId) => this.getActiveTurnRuntime(sessionId),
      approveToolImagesFromToolCall: (tool, workspacePath) =>
        this.approveToolImagesFromToolCall(tool, workspacePath),
      recordRateLimitHit: (modelId, retryAttempt, message, backendId) =>
        this.quotaService.recordRateLimitHit(modelId, retryAttempt, message, backendId),
      recordLearnedBackendModelOptions: (backendId, modelId, thoughtLevels) =>
        this.modelCatalog.recordLearnedBackendModelOptions(backendId, modelId, thoughtLevels),
      notifyUntrustedProjectHooks: (sessionId, info) =>
        this.authFacade.notifyUntrustedProjectHooks(sessionId, info, this.vault.cachedConfig),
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

    this.prewarmController = new RuntimePrewarmController({
      userDataDir: this.userDataDir,
      host: this.host,
      secrets: this.secrets,
      extensions: this.extensions,
      pool: this.pool,
      runtimeCoordinator: this.runtimeCoordinator,
      vault: this.vault,
      activeTurns: this.activeTurns,
      startingTurnSessions: this.startingTurnSessions,
      staleRuntimeSessions: this.staleRuntimeSessions,
      logger: this.logger,
      getBuiltInMcpServers: options.getBuiltInMcpServers,
      onRebindPrewarmSession: options.onRebindPrewarmSession,
      onReleasePrewarmSession: options.onReleasePrewarmSession,
      getAuthStatus: () => this.getAuthStatus(),
      recordAccountTier: (slug, tier) => this.quotaService.recordAccountTier(slug, tier),
      resolveRealModelTarget: (...args) => this.modelCatalog.resolveRealModelTarget(...args),
      makeCallbacks: (...args) => this.makeCallbacks(...args),
    });

    this.turnRunner = new TurnExecutionRunner({
      userDataDir: this.userDataDir,
      host: this.host,
      secrets: this.secrets,
      extensions: this.extensions,
      pool: this.pool,
      runtimeCoordinator: this.runtimeCoordinator,
      vault: this.vault,
      prewarmController: this.prewarmController,
      toolImageApproval: this.toolImageApproval,
      logger: this.logger,
      activeTurns: this.activeTurns,
      startingTurnSessions: this.startingTurnSessions,
      cancelledStartingSessions: this.cancelledStartingSessions,
      compactingSessions: this.compactingSessions,
      activePlanApprovalBySession: this.activePlanApprovalBySession,
      promptQueues: this.promptQueues,
      appliedSystemPromptBySession: this.appliedSystemPromptBySession,
      appliedSubagentRosterBySession: this.appliedSubagentRosterBySession,
      appliedTurnDirectivesBySession: this.appliedTurnDirectivesBySession,
      pendingBackendHandoffBySession: this.pendingBackendHandoffBySession,
      turnCompletionWaiters: this.turnCompletionWaiters,
      getBuiltInMcpServers: options.getBuiltInMcpServers,
      getLongTermMemoryService: () => this.longTermMemoryService,
      getCostGuardrailService: () => this.costGuardrailService,
      onRebindPrewarmSession: options.onRebindPrewarmSession,
      onRunningChanged: this.onRunningChanged,
      hasPendingSyncChildren: options.hasPendingSyncChildren,
      awaitPendingSyncChildren: options.awaitPendingSyncChildren,
      emitEvent: (event) => this.emitEvent(event),
      notifyTurnFinished: (event) => this.notifyTurnFinished(event),
      isSessionRunning: (sessionId) => this.isSessionRunning(sessionId),
      cancelTurn: (sessionId) => this.cancelTurn(sessionId),
      getActiveTurnRuntime: (sessionId) => this.getActiveTurnRuntime(sessionId),
      recordAccountTier: (slug, tier) => this.quotaService.recordAccountTier(slug, tier),
      recordRateLimitHit: (...args) => this.quotaService.recordRateLimitHit(...args),
      sanitizeSessionModelForBackend: (...args) =>
        this.modelCatalog.sanitizeSessionModelForBackend(...args),
      resolveRealModelTarget: (...args) => this.modelCatalog.resolveRealModelTarget(...args),
      summarizeContextWithLlm: (...args) => this.compactionService.summarizeContextWithLlm(...args),
      makeCallbacks: (...args) => this.makeCallbacks(...args),
      sealActiveThinkingSegment: (acc) => this.streamPersistence.sealActiveThinkingSegment(acc),
      sealActiveTextSegment: (acc) => this.streamPersistence.sealActiveTextSegment(acc),
      finalizeTurn: (acc, status, errorMessage, stopReason) =>
        this.finalizeTurn(acc, status, errorMessage, stopReason),
    });

    this.interactions = new TurnInteractionController({
      host: this.host,
      pool: this.pool,
      logger: this.logger,
      activeTurns: this.activeTurns,
      startingTurnSessions: this.startingTurnSessions,
      cancelledStartingSessions: this.cancelledStartingSessions,
      activePlanApprovalBySession: this.activePlanApprovalBySession,
      promptQueues: this.promptQueues,
      pendingPermissions: this.pendingPermissions,
      pendingAsks: this.pendingAsks,
      onTurnCancelled: options.onTurnCancelled,
      emitEvent: (event) => this.emitEvent(event),
      getActiveTurnRuntime: (sessionId) => this.getActiveTurnRuntime(sessionId),
      sendPrompt: (input) => this.sendPrompt(input),
      finalizeTurn: (acc, status, errorMessage, stopReason) =>
        this.finalizeTurn(acc, status, errorMessage, stopReason),
    });
  }

  setLongTermMemoryService(service: LongTermMemoryService | null): void {
    this.longTermMemoryService = service;
  }

  setCostGuardrailService(service: CostGuardrailService | null): void {
    this.costGuardrailService = service;
  }

  setOtelExporter(exporter: OtelGenAiExporter | null): void {
    this.otelExporter = exporter;
  }

  setAuthTerminalLauncher(launcher: AuthTerminalLauncher): void {
    this.authTerminalLauncher = launcher;
  }

  getApprovedToolImagePaths(): ReadonlySet<string> {
    return this.toolImageApproval.getApprovedToolImagePaths();
  }

  approveToolImagesFromToolCall(tool: ToolImageSource, workspacePath?: string | null): void {
    this.toolImageApproval.approveToolImagesFromToolCall(tool, workspacePath);
  }

  approveToolImagesFromBlocks(
    blocks: ReadonlyArray<TranscriptBlock>,
    workspacePath?: string | null,
  ): void {
    this.toolImageApproval.approveToolImagesFromBlocks(blocks, workspacePath);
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

  invalidateCaches(): void {
    this.vault.invalidateCaches();
  }

  async getActiveProfileRecord(forceRefresh = false): Promise<AuthProfile> {
    return this.vault.getActiveProfileRecord(forceRefresh);
  }

  async prewarm(): Promise<void> {
    return this.prewarmController.prewarm();
  }

  schedulePreattachSession(sessionId: string): void {
    this.prewarmController.schedulePreattachSession(sessionId);
  }

  hasPendingRuntimeRestart(sessionId: string): boolean {
    return this.prewarmController.hasPendingRuntimeRestart(sessionId);
  }

  async invalidateRuntimes(options?: { backendId?: string }): Promise<void> {
    return this.prewarmController.invalidateRuntimes(options);
  }

  handleOrchestratorHandoff(input: {
    sessionId: string;
    type: "exit_plan" | "enter_plan";
    payload: string;
  }): { ok: boolean; message: string } {
    return this.interactions.handleOrchestratorHandoff(input);
  }

  async getConfig(forceRefresh = false): Promise<AppConfig> {
    return this.vault.getConfig(forceRefresh);
  }

  async updateConfig(patch: Partial<AppConfig>): Promise<AppConfig> {
    return this.vault.updateConfig(patch);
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

  async resolveSessionBackendConfig(
    session?: Pick<Session, "backendId"> | null,
    cfgOverride?: AppConfig,
  ): Promise<AgentBackendConfig> {
    return this.vault.resolveSessionBackendConfig(session, cfgOverride);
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
    return this.authFacade.getBinaryStatus();
  }

  async getAuthStatus(): Promise<AuthStatus> {
    return this.authFacade.getAuthStatus();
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

  async startOAuthLogin(
    mode: "oauth-personal" | "oauth-business" = "oauth-personal",
  ): Promise<{ authUrl: string }> {
    return this.authFacade.startOAuthLogin(mode);
  }

  async submitOAuthCode(codeOrUrl: string): Promise<{ ok: boolean; error?: string }> {
    return this.authFacade.submitOAuthCode(codeOrUrl);
  }

  async cancelOAuthLogin(): Promise<void> {
    return this.authFacade.cancelOAuthLogin();
  }

  async saveApiKey(apiKey: string): Promise<{ ok: true; encrypted: boolean }> {
    return this.authFacade.saveApiKey(apiKey);
  }

  async saveVertexConfig(input: {
    vertexProject: string;
    vertexLocation: string;
    vertexCredentialsPath?: string | null;
  }): Promise<AuthProfile> {
    return this.authFacade.saveVertexConfig(input);
  }

  async logout(): Promise<{ ok: true }> {
    return this.authFacade.logout();
  }

  async deleteProfile(id: string): Promise<void> {
    return this.authFacade.deleteProfile(id);
  }

  async probeSystemKeychainAccount(): Promise<{
    available: boolean;
    email: string | null;
    expired: boolean;
  }> {
    return this.authFacade.probeSystemKeychainAccount();
  }

  async importSystemKeychainAccount(options?: {
    createProfileName?: string | null;
  }): Promise<{ ok: boolean; email: string | null; profileId?: string; error?: string }> {
    return this.authFacade.importSystemKeychainAccount(options);
  }

  async askSideChat(...args: Parameters<ContextCompactionService["askSideChat"]>) {
    return this.compactionService.askSideChat(...args);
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
    return this.interactions.getPendingPermissionsForSession(sessionId);
  }

  getPendingAsksForSession(sessionId: string): PendingAskRequest[] {
    return this.interactions.getPendingAsksForSession(sessionId);
  }

  getQueuedPromptsForSession(sessionId: string): QueuedPromptItem[] {
    return this.interactions.getQueuedPromptsForSession(sessionId);
  }

  removeQueuedPrompt(sessionId: string, queueItemId: string): void {
    this.interactions.removeQueuedPrompt(sessionId, queueItemId);
  }

  async steerQueuedPrompt(
    sessionId: string,
    queueItemId: string,
  ): Promise<{ ok: boolean; turnId?: string; queued?: boolean; reason?: string }> {
    return this.interactions.steerQueuedPrompt(sessionId, queueItemId);
  }

  async respondPermission(input: {
    requestId: string;
    decision: "allow_once" | "allow_session" | "deny";
    optionId?: string;
  }): Promise<void> {
    return this.interactions.respondPermission(input);
  }

  async respondAsk(input: {
    requestId: string;
    optionIds: string[];
    customAnswer?: string;
  }): Promise<void> {
    return this.interactions.respondAsk(input);
  }

  async resolvePlan(input: {
    approvalId: string;
    decision: "approved" | "rejected";
    permissionMode?: PermissionMode;
  }): Promise<PlanApproval> {
    return this.interactions.resolvePlan(input);
  }

  async sendPrompt(input: SendPromptInput): Promise<{ turnId: string; queued?: boolean }> {
    return this.turnRunner.sendPrompt(input);
  }

  async runTurnAndWait(
    input: SendPromptInput,
    opts?: {
      overrideSubagent?: CustomSubagent | null;
      overrideBotId?: string | null;
      skipUserMessageBlock?: boolean;
      extraPromptPrefix?: string;
    },
  ): Promise<{
    turnId: string;
    status: "completed" | "cancelled" | "error";
    error?: string;
  }> {
    return this.turnRunner.runTurnAndWait(input, opts);
  }

  async runEphemeralPrompt(input: {
    prompt: string;
    timeoutMs?: number;
    sessionPrefix?: string;
  }): Promise<{ text: string; modelId: string | null }> {
    const res = await this.compactionService.summarizeContextWithLlm({
      sessionId: "__ephemeral__",
      prompt: input.prompt,
      desiredModelId: null,
      timeoutMs: input.timeoutMs,
      sessionPrefix: input.sessionPrefix ?? "__ephemeral__",
      skipCustomHook: true,
    });
    return {
      text: res.summary,
      modelId: res.modelId,
    };
  }

  private async finalizeTurn(
    acc: TurnAccumulator,
    status: "completed" | "cancelled" | "error",
    errorMessage?: string,
    stopReason = status === "completed" ? "end_turn" : status,
  ): Promise<void> {
    await finalizeTurnExecution(
      {
        host: this.host,
        pool: this.pool,
        logger: this.logger,
        activeTurns: this.activeTurns,
        staleRuntimeSessions: this.staleRuntimeSessions,
        promptQueues: this.promptQueues,
        turnSettledListeners: this.turnSettledListeners,
        turnCompletionWaiters: this.turnCompletionWaiters,
        getCachedConfig: () => this.vault.cachedConfig,
        getConfig: (forceRefresh) => this.getConfig(forceRefresh),
        emitEvent: (event) => this.emitEvent(event),
        onNotify: this.onNotify,
        onRunningChanged: this.onRunningChanged,
        onTurnSettled: this.onTurnSettled,
        notifyTurnFinished: (event) => this.notifyTurnFinished(event),
        clearPendingInteractionsForSession: (sessionId) =>
          this.interactions.clearPendingInteractionsForSession(sessionId),
        clearRateLimitForModel: (modelId, backendId) =>
          this.quotaService.clearRateLimitForModel(modelId, backendId),
        sealActiveThinkingSegment: (targetAcc) =>
          this.streamPersistence.sealActiveThinkingSegment(targetAcc),
        notifyUntrustedProjectHooks: (sessionId, info) =>
          this.authFacade.notifyUntrustedProjectHooks(sessionId, info, this.vault.cachedConfig),
        refineAutoTitleAsync: (targetAcc) => this.compactionService.refineAutoTitleAsync(targetAcc),
        executeTurn: (input) => this.turnRunner.executeTurn(input),
        getLongTermMemoryService: () => this.longTermMemoryService,
        getCostGuardrailService: () => this.costGuardrailService,
        getOtelExporter: () => this.otelExporter,
      },
      acc,
      status,
      errorMessage,
      stopReason,
    );
  }

  onToolCall(
    listener: (event: Extract<AcpNormalizedEvent, { type: "tool_call" }>) => void,
  ): () => void {
    this.toolCallListeners.add(listener);
    return () => {
      this.toolCallListeners.delete(listener);
    };
  }

  getSessionProcessPid(sessionId: string): number | null {
    const rt = this.getActiveTurnRuntime(sessionId) ?? this.pool.get(sessionId);
    return rt?.hostPid ?? null;
  }

  getManagedProcessPids(): number[] {
    const pids = new Set<number>([process.pid]);
    for (const pid of this.pool.getAllManagedPids()) {
      pids.add(pid);
    }
    return [...pids];
  }

  async recycleIdleSessionRuntime(sessionId: string): Promise<boolean> {
    if (this.isSessionActiveOrStarting(sessionId)) return false;
    if (!this.pool.get(sessionId)) return false;
    await this.pool.closeSession(sessionId);
    return true;
  }

  getPendingAttentionForSession(sessionId: string): string | null {
    for (const entry of this.pendingPermissions.values()) {
      if (entry.request.sessionId === sessionId) {
        return `Pending permission: ${entry.request.toolTitle}`;
      }
    }
    for (const entry of this.pendingAsks.values()) {
      if (entry.request.sessionId === sessionId) {
        return `Waiting for answer: ${entry.request.title}`;
      }
    }
    return null;
  }

  async cancelTurn(sessionId: string): Promise<void> {
    return this.interactions.cancelTurn(sessionId);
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
    this.prewarmController.cancelPendingPreattach();
    await this.authManager.cancelLogin();
    const activeAuthBackendIds = [...this.authFlowsByBackend.keys()];
    await Promise.allSettled(
      activeAuthBackendIds.map((id) => this.backendAuth.cleanupBackendAuthFlow(id)),
    );
    this.authFlowsByBackend.clear();
    await this.pool.stopAll();
  }

  recordRenderedVisual(
    sessionId: string,
    visualRender: { visualId: string; title: string; height: number },
  ): void {
    this.streamPersistence.recordRenderedVisual(sessionId, visualRender);
  }

  emitSessionsUpdated(sessionId?: string): void {
    this.emitEvent(
      sessionId ? { type: "sessions_updated", sessionId } : { type: "sessions_updated" },
    );
  }

  private makeCallbacks(...args: Parameters<StreamPersistenceService["makeCallbacks"]>) {
    return this.streamPersistence.makeCallbacks(...args);
  }
}
