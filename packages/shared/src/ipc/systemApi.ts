import type {
  A2aInvokeResult,
  AcpDistributionPreference,
  AcpRegistryAgentSummary,
  AgentBackendConfig,
  AgentBackendStatus,
  AppConfig,
  AppNotification,
  AppUpdateStatus,
  AuditLogEntry,
  AuthMethod,
  AuthProfile,
  AutostartStatus,
  BackendAuthFlowState,
  BotChannelKind,
  BotEventTrigger,
  BotEventTriggerFireResult,
  BotEventTriggerUpsertInput,
  BotGatewayConfig,
  BotGatewayStatus,
  BotTestResult,
  CostGuardrailStatus,
  CreateMentalModelInput,
  CustomSecretMeta,
  DaemonStatus,
  DeleteMentalModelInput,
  DiagnosticsSnapshot,
  ExternalAcpSessionEntry,
  GenerateBotDraftResult,
  LanWebUiStatus,
  LogChannel,
  LongTermMemoryBankHealth,
  LongTermMemoryBudget,
  LongTermMemoryListResult,
  LongTermMemoryMentalModel,
  LongTermMemoryRecallItem,
  LongTermMemoryReflectResult,
  LongTermMemoryTestResult,
  MemoryBotDisposition,
  ModelOption,
  ModelPricingEntry,
  ModelPricingSyncState,
  NetworkProxyConfig,
  OfficialQuotaSnapshot,
  OutboundRedactionTestResult,
  PermissionMode,
  Project,
  ProxyTestResult,
  ProxyValidationResult,
  QuotaStatus,
  RelayClientState,
  RelayLoginInput,
  RemoteA2aAgentEntry,
  RemoteDirEntry,
  RemoteHost,
  RemoteHostAuthKind,
  RemoteProbeResult,
  RemotePushConfig,
  S3SyncConfig,
  SandboxCapabilityStatus,
  ScheduledRun,
  ScheduledTask,
  ScheduledTriggerResult,
  ScheduleKind,
  SecurityPrivacyConfig,
  Session,
  SessionLongTermMemoryState,
  SessionMode,
  SessionStrategy,
  SlashCommand,
  StorageCleanupResult,
  StorageInfo,
  StorageRelocateResult,
  TelemetryTestResult,
  ThemeMode,
  TokenUsageStats,
  TurnTaintState,
  UnifiedUsageReport,
  VaultPreviewSummary,
  VisualWorkflow,
  VisualWorkflowUpsertInput,
  WorkflowRunRecord,
} from "../domain.ts";
import type { HostPingResult } from "../rpc.ts";
import type { PostSwarmMessageInput, SwarmBoardMessage, SwarmBoardSnapshot } from "../teamBoard.ts";
import type { AgyBinaryStatus, AuthStatus } from "./channels.ts";

export interface AgyDesktopSystemApi {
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
    getQuotaStatus: (options?: { backendId?: string }) => Promise<QuotaStatus>;
    fetchOfficialQuota: (options?: { force?: boolean; backendId?: string }) => Promise<{
      ok: boolean;
      snapshot: OfficialQuotaSnapshot | null;
      cached?: boolean;
      cooldownUntil?: number | null;
      error?: string;
    }>;
    openCliUsage: () => Promise<{ ok: boolean; command: string; error?: string }>;
    startOAuthLogin: (mode?: "oauth-personal" | "oauth-business") => Promise<{ authUrl: string }>;
    submitOAuthCode: (codeOrUrl: string) => Promise<{ ok: boolean; error?: string }>;
    cancelOAuthLogin: () => Promise<void>;
    saveApiKey: (apiKey: string) => Promise<{ ok: true }>;
    saveVertexConfig: (input: {
      vertexProject: string;
      vertexLocation: string;
      vertexCredentialsPath?: string | null;
    }) => Promise<AuthProfile>;
    pickCredentialsFile: () => Promise<string | null>;
    logout: () => Promise<{ ok: true }>;
    refreshModels: () => Promise<{ models: ModelOption[]; commands: SlashCommand[] }>;
    probeSystemKeychain: () => Promise<{
      available: boolean;
      email: string | null;
      expired: boolean;
    }>;
    importSystemKeychain: (options?: {
      createProfileName?: string | null;
    }) => Promise<{ ok: boolean; email: string | null; profileId?: string; error?: string }>;
  };
  profiles: {
    list: () => Promise<AuthProfile[]>;
    create: (input: {
      name: string;
      authMethod: AuthMethod;
      vertexProject?: string | null;
      vertexLocation?: string | null;
      vertexCredentialsPath?: string | null;
    }) => Promise<AuthProfile>;
    update: (input: {
      id: string;
      name?: string;
      authMethod?: AuthMethod;
      vertexProject?: string | null;
      vertexLocation?: string | null;
      vertexCredentialsPath?: string | null;
    }) => Promise<AuthProfile>;
    activate: (id: string) => Promise<AuthProfile>;
    delete: (id: string) => Promise<void>;
  };
  stats: {
    tokenUsage: (days?: number) => Promise<TokenUsageStats>;
    unifiedUsage: (days?: number) => Promise<UnifiedUsageReport>;
  };
  notifications: {
    list: (unreadOnly?: boolean, limit?: number) => Promise<AppNotification[]>;
    markRead: (id: string) => Promise<AppNotification>;
    markAllRead: () => Promise<{ ok: true; updatedCount: number }>;
    clear: () => Promise<{ ok: true; removedCount: number }>;
  };
  scheduled: {
    list: () => Promise<ScheduledTask[]>;
    create: (input: {
      name: string;
      projectId?: string | null;
      botId?: string | null;
      prompt: string;
      scheduleKind: ScheduleKind;
      intervalMinutes?: number | null;
      timeOfDay?: string | null;
      weekdays?: number[];
      cronExpr?: string | null;
      sessionMode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      sessionStrategy?: SessionStrategy;
      enabled?: boolean;
    }) => Promise<ScheduledTask>;
    update: (input: {
      id: string;
      name?: string;
      projectId?: string | null;
      botId?: string | null;
      prompt?: string;
      scheduleKind?: ScheduleKind;
      intervalMinutes?: number | null;
      timeOfDay?: string | null;
      weekdays?: number[];
      cronExpr?: string | null;
      sessionMode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      sessionStrategy?: SessionStrategy;
      enabled?: boolean;
    }) => Promise<ScheduledTask>;
    delete: (id: string) => Promise<void>;
    listRuns: (taskId: string, limit?: number) => Promise<ScheduledRun[]>;
    runNow: (taskId: string) => Promise<ScheduledTriggerResult>;
    previewNextRun: (input: {
      scheduleKind: ScheduleKind;
      intervalMinutes?: number | null;
      timeOfDay?: string | null;
      weekdays?: number[];
      cronExpr?: string | null;
      enabled?: boolean;
    }) => Promise<{ ok: boolean; nextRunAt: number | null; error?: string }>;
  };
  network: {
    validateProxy: (proxy: NetworkProxyConfig) => Promise<ProxyValidationResult>;
    testProxy: (proxy: NetworkProxyConfig) => Promise<ProxyTestResult>;
    applyProxy: (proxy: NetworkProxyConfig, allowInsecureEndpoints?: boolean) => Promise<AppConfig>;
  };
  vaultSync: {
    exportLocal: (
      passphrase: string,
    ) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
    inspectLocal: (passphrase: string) => Promise<{
      ok: boolean;
      canceled?: boolean;
      filePath?: string;
      preview?: VaultPreviewSummary;
    }>;
    restoreLocal: (
      filePath: string,
      passphrase: string,
    ) => Promise<{
      ok: boolean;
      preview: VaultPreviewSummary;
    }>;
    getS3State: () => Promise<{ config: S3SyncConfig; hasSecretAccessKey: boolean }>;
    saveS3Config: (input: {
      config: S3SyncConfig;
      secretAccessKey?: string;
      clearSecret?: boolean;
    }) => Promise<{ config: S3SyncConfig; hasSecretAccessKey: boolean }>;
    testS3: () => Promise<{ ok: boolean; latencyMs: number; message: string }>;
    pushS3: (passphrase: string) => Promise<{ ok: boolean; objectKey: string; message: string }>;
    pullS3: (passphrase: string) => Promise<{ ok: boolean; preview: VaultPreviewSummary }>;
  };
  storage: {
    getInfo: (options?: { force?: boolean }) => Promise<StorageInfo>;
    pickTargetDir: () => Promise<string | null>;
    relocate: (targetDir: string) => Promise<StorageRelocateResult>;
    resetToDefault: () => Promise<StorageRelocateResult>;
    cleanupFragments: () => Promise<StorageCleanupResult>;
    openDataDir: () => Promise<void>;
    relaunch: () => Promise<void>;
  };
  audit: {
    list: (input?: {
      category?: string;
      query?: string;
      limit?: number;
    }) => Promise<AuditLogEntry[]>;
    clear: () => Promise<{ ok: true; removedCount: number }>;
    exportJson: () => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
  };
  diagnostics: {
    getSnapshot: () => Promise<DiagnosticsSnapshot>;
    readLogChannel: (channel: LogChannel, maxLines?: number) => Promise<string>;
    exportBundle: () => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
    openLogsDir: () => Promise<void>;
  };
  lanWebUi: {
    getStatus: () => Promise<LanWebUiStatus>;
    start: (port?: number) => Promise<LanWebUiStatus>;
    stop: () => Promise<LanWebUiStatus>;
    refreshPairingCode: () => Promise<LanWebUiStatus>;
    revokeDevice: (deviceId: string) => Promise<LanWebUiStatus>;
    revokeAll: () => Promise<LanWebUiStatus>;
    setQrTarget: (url: string | null) => Promise<LanWebUiStatus>;
    startTunnel: () => Promise<LanWebUiStatus>;
    stopTunnel: () => Promise<LanWebUiStatus>;
    updateSettings: (patch: {
      allowRemoteFullAccess?: boolean;
      push?: Partial<RemotePushConfig>;
    }) => Promise<LanWebUiStatus>;
    testPush: (override?: {
      barkUrl?: string;
      webhookUrl?: string;
      webhookType?: "generic" | "dingtalk" | "wecom";
      webhookSecret?: string;
      ntfyUrl?: string;
      ntfyToken?: string;
      privacySilentMode?: boolean;
    }) => Promise<{ ok: boolean; error?: string }>;
  };
  relay: {
    getStatus: () => Promise<RelayClientState>;
    loginAndConnect: (input: RelayLoginInput) => Promise<RelayClientState>;
    connect: () => Promise<RelayClientState>;
    disconnect: () => Promise<RelayClientState>;
    logout: () => Promise<RelayClientState>;
    rotateE2eeKey: () => Promise<RelayClientState>;
    setRequireE2ee: (requireE2ee: boolean) => Promise<RelayClientState>;
  };
  remoteHosts: {
    list: () => Promise<RemoteHost[]>;
    create: (input: {
      name: string;
      host: string;
      port?: number;
      username: string;
      authKind: RemoteHostAuthKind;
      identityFile?: string | null;
      password?: string;
    }) => Promise<RemoteHost>;
    update: (input: {
      id: string;
      name?: string;
      host?: string;
      port?: number;
      username?: string;
      authKind?: RemoteHostAuthKind;
      identityFile?: string | null;
      password?: string;
      clearPassword?: boolean;
    }) => Promise<RemoteHost>;
    delete: (id: string) => Promise<void>;
    probe: (id: string) => Promise<RemoteProbeResult>;
    listRemoteDirs: (id: string, remotePath?: string) => Promise<RemoteDirEntry[]>;
    bindRemoteProject: (input: {
      remoteHostId: string;
      remotePath: string;
      name?: string;
    }) => Promise<Project>;
    writeFile?: (input: {
      id: string;
      remotePath: string;
      content: string;
    }) => Promise<{ ok: boolean; bytesWritten?: number; error?: string }>;
    bootstrapServer?: (input: {
      id: string;
      port?: number;
    }) => Promise<{ ok: boolean; output: string; endpoint?: string | null; error?: string }>;
  };
  bots: {
    getConfig: () => Promise<BotGatewayConfig>;
    updateConfig: (patch: {
      telegram?: Partial<BotGatewayConfig["telegram"]>;
      feishu?: Partial<BotGatewayConfig["feishu"]>;
    }) => Promise<BotGatewayConfig>;
    getStatus: () => Promise<BotGatewayStatus>;
    testChannel: (kind: BotChannelKind) => Promise<BotTestResult>;
  };
  daemon: {
    getStatus: () => Promise<DaemonStatus>;
    enterDaemonMode: () => Promise<DaemonStatus>;
    getAutostart: () => Promise<AutostartStatus>;
    setAutostart: (input: { enabled: boolean; headless?: boolean }) => Promise<AutostartStatus>;
  };
  backends: {
    list: () => Promise<AgentBackendStatus[]>;
    probe: (id?: string) => Promise<AgentBackendStatus[]>;
    save: (config: AgentBackendConfig) => Promise<AgentBackendStatus>;
    remove: (id: string) => Promise<{ ok: boolean }>;
    setDefault: (id: string) => Promise<AppConfig>;
    openAuthTerminal: (backendId: string) => Promise<{
      ok: boolean;
      launchedExternal?: boolean;
      terminalId?: string;
      cwd?: string;
      commandHint?: string;
      error?: string;
    }>;
    installBridge: (backendId: string) => Promise<{
      ok: boolean;
      status?: AgentBackendStatus;
      installedPath?: string;
      error?: string;
    }>;
    refreshModels: (backendId: string) => Promise<{
      models: ModelOption[];
      commands: SlashCommand[];
      currentModelId: string | null;
      currentThoughtLevel: string | null;
    }>;
    searchRegistry: (query?: string) => Promise<{
      agents: AcpRegistryAgentSummary[];
      registryVersion: string | null;
    }>;
    installRegistryAgent: (input: {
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
    uninstallRegistryAgent: (backendId: string) => Promise<{ ok: boolean; error?: string }>;
    startAuth: (input: {
      backendId: string;
      methodId?: string | null;
      discoverOnly?: boolean;
      preferExternalTerminal?: boolean;
    }) => Promise<BackendAuthFlowState>;
    respondUrlAuth: (input: {
      backendId: string;
      flowId: string;
      accept: boolean;
    }) => Promise<BackendAuthFlowState>;
    submitAuthCode: (input: { backendId: string; code: string }) => Promise<BackendAuthFlowState>;
    saveAuthCredentials: (input: {
      backendId: string;
      values: Record<string, string>;
    }) => Promise<BackendAuthFlowState>;
    verifyAuth: (backendId: string) => Promise<BackendAuthFlowState>;
    cancelAuth: (backendId: string) => Promise<void>;
    logout: (backendId: string) => Promise<{ ok: boolean; error?: string }>;
    listExternalSessions: (input: {
      backendId: string;
      cwd?: string | null;
      cursor?: string | null;
    }) => Promise<{ sessions: ExternalAcpSessionEntry[]; nextCursor: string | null }>;
    importExternalSession: (input: {
      backendId: string;
      projectId: string | null;
      cwd?: string | null;
      externalSessionId: string;
      title?: string | null;
    }) => Promise<{ ok: boolean; session?: Session; alreadyImported?: boolean; error?: string }>;
    deleteExternalSession: (input: {
      backendId: string;
      cwd?: string | null;
      externalSessionId: string;
    }) => Promise<{ ok: boolean; error?: string }>;
  };
  longTermMemory: {
    getSecretState: () => Promise<{ hasApiKey: boolean }>;
    saveApiKey: (apiKey: string) => Promise<{ ok: boolean; hasApiKey: boolean }>;
    clearApiKey: () => Promise<{ ok: boolean; hasApiKey: boolean }>;
    testConnection: (override?: {
      baseUrl?: string;
      apiKey?: string;
    }) => Promise<LongTermMemoryTestResult>;
    getSessionState: (sessionId: string) => Promise<SessionLongTermMemoryState>;
    getBankHealth: (input: { bankId: string }) => Promise<LongTermMemoryBankHealth>;
    recall: (input: {
      bankId: string;
      query: string;
      maxTokens?: number;
      budget?: LongTermMemoryBudget;
      tags?: string[];
    }) => Promise<{ bankId: string; items: LongTermMemoryRecallItem[] }>;
    reflect: (input: {
      bankId: string;
      query: string;
      budget?: LongTermMemoryBudget;
      context?: string;
    }) => Promise<LongTermMemoryReflectResult>;
    retain: (input: {
      bankId: string;
      content: string;
      context?: string;
      documentId?: string;
      tags?: string[];
      async?: boolean;
    }) => Promise<{ ok: boolean; async?: boolean; operationId?: string | null; error?: string }>;
    listMemories: (input: {
      bankId: string;
      q?: string;
      type?: string;
      limit?: number;
    }) => Promise<LongTermMemoryListResult>;
    invalidateMemory: (input: {
      bankId: string;
      memoryId: string;
    }) => Promise<{ ok: boolean; error?: string }>;
    listMentalModels: (input: {
      bankId: string;
    }) => Promise<{ bankId: string; items: LongTermMemoryMentalModel[] }>;
    createMentalModel: (input: CreateMentalModelInput) => Promise<{
      ok: boolean;
      mentalModelId?: string | null;
      operationId?: string | null;
      error?: string;
    }>;
    deleteMentalModel: (input: DeleteMentalModelInput) => Promise<{ ok: boolean; error?: string }>;
    refreshMentalModel: (input: {
      bankId: string;
      mentalModelId: string;
    }) => Promise<{ ok: boolean; operationId?: string | null; error?: string }>;
    syncBankProfile: (input: {
      bankId: string;
      mission?: string;
      disposition?: MemoryBotDisposition;
    }) => Promise<{ ok: boolean; error?: string }>;
    syncProjectMemories: (
      projectId: string,
    ) => Promise<{ ok: boolean; syncedCount: number; bankId: string; error?: string }>;
    generateBotDraft: (input: {
      name: string;
      description?: string;
      locale?: string;
    }) => Promise<GenerateBotDraftResult>;
  };
  eventTriggers: {
    list: () => Promise<BotEventTrigger[]>;
    upsert: (input: BotEventTriggerUpsertInput) => Promise<{
      trigger: BotEventTrigger;
      /** Plaintext secret returned once on creation or explicit rotation. */
      plainSecret?: string;
    }>;
    delete: (id: string) => Promise<{ ok: boolean }>;
    testFire: (input: { id: string; payload?: string }) => Promise<BotEventTriggerFireResult>;
  };
  securityPrivacy: {
    testOutboundRedaction: (input: {
      text: string;
      configOverride?: Partial<SecurityPrivacyConfig>;
    }) => Promise<OutboundRedactionTestResult>;
    addCustomSecret: (input: { label: string; value: string }) => Promise<CustomSecretMeta>;
    removeCustomSecret: (id: string) => Promise<{ ok: boolean }>;
    getTurnTaintState: (sessionId: string) => Promise<TurnTaintState>;
    clearTurnTaintState: (sessionId: string) => Promise<{ ok: boolean }>;
    getSandboxStatus?: () => Promise<SandboxCapabilityStatus>;
    getCostGuardrailStatus?: () => Promise<CostGuardrailStatus>;
    testTelemetry?: (override?: {
      otlpEndpoint?: string;
      headers?: Record<string, string>;
    }) => Promise<TelemetryTestResult>;
  };
  updater?: {
    getStatus: () => Promise<AppUpdateStatus>;
    checkNow: () => Promise<AppUpdateStatus>;
    downloadAndInstall: () => Promise<AppUpdateStatus>;
  };
  a2a?: {
    discover: (url: string) => Promise<{
      ok: boolean;
      agent?: RemoteA2aAgentEntry;
      error?: string;
    }>;
    invoke: (input: {
      url: string;
      agentName?: string;
      message: string;
      timeoutMs?: number;
    }) => Promise<A2aInvokeResult>;
  };
  swarmBoard: {
    list: (projectId?: string | null) => Promise<SwarmBoardSnapshot>;
    post: (input: PostSwarmMessageInput) => Promise<{
      ok: boolean;
      message?: SwarmBoardMessage;
      error?: string;
    }>;
    clear: (projectId?: string | null) => Promise<{ ok: boolean; removedCount: number }>;
  };
  pricing: {
    getStatus: () => Promise<ModelPricingSyncState>;
    syncNow: () => Promise<ModelPricingSyncState>;
    getRates: (query?: string) => Promise<ModelPricingEntry[]>;
  };
  workflows: {
    list: (projectId?: string | null) => Promise<VisualWorkflow[]>;
    upsert: (input: VisualWorkflowUpsertInput) => Promise<VisualWorkflow>;
    delete: (id: string) => Promise<{ ok: boolean }>;
    run: (input: { workflowId: string; goal: string }) => Promise<WorkflowRunRecord>;
    stop: (runId: string) => Promise<{ ok: boolean }>;
    listRuns: (workflowId?: string | null) => Promise<WorkflowRunRecord[]>;
  };
}
