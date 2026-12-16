import type {
  AppUpdateStatus,
  CloseBehavior,
  NotificationKind,
  Session,
  TrackedIssueItem,
} from "@agy-desktop/shared";
import type { AgentBridge } from "../agentBridge.ts";
import type { BotGatewayService } from "../botGatewayService.ts";
import type { ComputerUseService } from "../computerUseService.ts";
import type { ControlPlaneRouter } from "../controlPlaneRouter.ts";
import type {
  DesktopAutostartPort,
  DesktopDaemonRuntimePort,
  DesktopLauncherPort,
  DesktopLocalAppsPort,
  DesktopPowerPort,
  DesktopPreviewManagerPort,
  DesktopRemoteProxyPort,
  DesktopSessionBinaryExporter,
  DesktopWindowThemeApplier,
} from "../desktopHostPorts.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { ExtensionsService } from "../extensionsService.ts";
import type { FleetGovernorService } from "../fleet/fleetGovernorService.ts";
import type { SwarmBoardService } from "../fleet/swarmBoardService.ts";
import type { RustHostClient } from "../hostClient.ts";
import type { HostIpcInvokeEvent, HostIpcMain, HostWindowLike } from "../hostPlatform.ts";
import type { IssueTrackerService } from "../issueTrackerService.ts";
import type { IssueTriggerService } from "../issueTriggerService.ts";
import type { LanWebUiServer } from "../lanWebUiServer.ts";
import type { McpInteractiveBridge } from "../mcp/mcpInteractiveBridge.ts";
import type { McpOAuthService } from "../mcp/mcpOAuthService.ts";
import type { McpRugPullGuard } from "../mcpRugPullGuard.ts";
import type { A2aRemoteClient } from "../memory/a2aRemoteClient.ts";
import type { LongTermMemoryService } from "../memory/longTermMemoryService.ts";
import type { SleepTimeDreamerService } from "../memory/sleepTimeDreamerService.ts";
import type { OrchestratorService } from "../orchestratorService.ts";
import type { PrAutoFixService } from "../prAutoFixService.ts";
import type { RelayTunnelClient } from "../relayClient.ts";
import type { RemoteSshService } from "../remoteSshService.ts";
import type { ReviewQueueService } from "../reviewQueueService.ts";
import type { SchedulerService } from "../schedulerService.ts";
import type { SecretStore } from "../secrets.ts";
import type { CostGuardrailService } from "../security/costGuardrailService.ts";
import { isAppRendererOrigin } from "../securityPolicy.ts";
import type { TeamCoordinationService } from "../teamCoordinationService.ts";
import type { OtelGenAiExporter } from "../telemetry/otelGenAiExporter.ts";
import type { InteractiveTerminalService } from "../terminalService.ts";

export interface DesktopAutoUpdaterPort {
  getStatus: () => AppUpdateStatus;
  checkNow: () => Promise<AppUpdateStatus>;
  downloadAndInstall: () => Promise<AppUpdateStatus>;
}

import type { ThoughtTranslatorService } from "../thoughtTranslator.ts";
import type { VaultSyncService } from "../vaultSyncService.ts";
import type { VisualRenderStore } from "../visualRenderStore.ts";
import type { VoiceService } from "../voiceService.ts";

export function assertTrustedIpcSender(
  ev?: {
    senderFrame?: { url?: string | null } | null;
    sender?: { getURL?: () => string } | null;
  } | null,
  expectedIndexFileUrl?: string,
): void {
  const url = ev?.senderFrame?.url || ev?.sender?.getURL?.() || "";
  if (!url || !isAppRendererOrigin(url, process.env.ELECTRON_RENDERER_URL, expectedIndexFileUrl)) {
    throw new Error(`Rejected IPC call from untrusted renderer origin: ${url || "<empty>"}`);
  }
}

export interface RegisterIpcHandlersDeps {
  /**
   * @deprecated Electron IPC channel binding now lives in `apps/desktop/electron/main/ipcBridge.ts`.
   * Kept as an optional no-op flag for call-site compatibility.
   */
  bindElectronIpc?: boolean;
  getWindow: () => HostWindowLike | null;
  host: RustHostClient;
  agent: AgentBridge;
  extensions: ExtensionsService;
  scheduler: SchedulerService;
  orchestrator: OrchestratorService;
  preview: DesktopPreviewManagerPort;
  launcher: DesktopLauncherPort;
  localApps: DesktopLocalAppsPort;
  power: DesktopPowerPort;
  vaultSync: VaultSyncService;
  secrets?: SecretStore;
  lanWebUi: LanWebUiServer;
  relayClient?: RelayTunnelClient;
  voiceService: VoiceService;
  longTermMemory?: LongTermMemoryService;
  remoteSsh: RemoteSshService;
  computerUse: ComputerUseService;
  teamCoordination: TeamCoordinationService;
  fleetGovernor?: FleetGovernorService;
  visualRenderStore?: VisualRenderStore;
  costGuardrail?: CostGuardrailService;
  otelExporter?: OtelGenAiExporter;
  mcpOAuth?: McpOAuthService;
  mcpInteractiveBridge?: McpInteractiveBridge;
  a2aClient?: A2aRemoteClient;
  swarmBoard?: SwarmBoardService;
  autoUpdater?: DesktopAutoUpdaterPort;
  openExternalUrl?: (url: string) => Promise<void>;
  diagnosticsLogger: DiagnosticsLogger;
  thoughtTranslator?: ThoughtTranslatorService;
  terminalService?: InteractiveTerminalService;
  daemonRuntime?: DesktopDaemonRuntimePort;
  autostartService?: DesktopAutostartPort;
  remoteControlPlaneProxy?: DesktopRemoteProxyPort | null;
  applyWindowTheme?: DesktopWindowThemeApplier;
  exportSessionBinary?: DesktopSessionBinaryExporter;
  defaultDataDir: string;
  activeDataDir: string;
  onRespondCloseRequest: (input: {
    action: "tray" | "daemon" | "quit" | "cancel";
    remember?: boolean;
    behavior?: CloseBehavior;
  }) => Promise<void>;
  onRefreshTray: () => Promise<void>;
  onSyncTaskbarBadge: () => Promise<void>;
  onNotify?: (input: {
    kind: NotificationKind;
    title: string;
    body: string;
    sessionId?: string | null;
    alwaysRecord?: boolean;
  }) => void;
}

export interface StartIssueWorktreeSessionInput {
  projectId: string;
  projectPath: string;
  issue: TrackedIssueItem;
  backendId?: string | null;
  modelId?: string | null;
  promptTemplate?: string | null;
  createWorktree?: boolean;
  autoSendPrompt?: boolean;
}

export interface StartIssueWorktreeSessionResult {
  session: Session;
  worktreeCreated: boolean;
  promptText: string;
  warning?: string;
}

export interface IpcHandlerContext {
  deps: RegisterIpcHandlersDeps;
  getWindow: () => HostWindowLike | null;
  host: RustHostClient;
  agent: AgentBridge;
  extensions: ExtensionsService;
  scheduler: SchedulerService;
  orchestrator: OrchestratorService;
  preview: DesktopPreviewManagerPort;
  launcher: DesktopLauncherPort;
  localApps: DesktopLocalAppsPort;
  power: DesktopPowerPort;
  vaultSync: VaultSyncService;
  secrets?: SecretStore;
  lanWebUi: LanWebUiServer;
  relayClient?: RelayTunnelClient;
  voiceService: VoiceService;
  longTermMemory: LongTermMemoryService;
  remoteSsh: RemoteSshService;
  computerUse: ComputerUseService;
  teamCoordination: TeamCoordinationService;
  fleetGovernor?: FleetGovernorService;
  visualRenderStore?: VisualRenderStore;
  costGuardrail?: CostGuardrailService;
  otelExporter?: OtelGenAiExporter;
  mcpOAuth?: McpOAuthService;
  mcpInteractiveBridge?: McpInteractiveBridge;
  a2aClient?: A2aRemoteClient;
  swarmBoard?: SwarmBoardService;
  autoUpdater?: DesktopAutoUpdaterPort;
  openExternalUrl?: (url: string) => Promise<void>;
  diagnosticsLogger: DiagnosticsLogger;
  defaultDataDir: string;
  activeDataDir: string;
  onRespondCloseRequest: RegisterIpcHandlersDeps["onRespondCloseRequest"];
  onRefreshTray: RegisterIpcHandlersDeps["onRefreshTray"];
  onSyncTaskbarBadge: RegisterIpcHandlersDeps["onSyncTaskbarBadge"];
  onNotify?: RegisterIpcHandlersDeps["onNotify"];
  applyWindowTheme?: DesktopWindowThemeApplier;
  exportSessionBinary?: DesktopSessionBinaryExporter;

  // Shared services created inside registerIpcHandlers
  mcpRugPullGuard: McpRugPullGuard;
  prAutoFix: PrAutoFixService;
  botGateway: BotGatewayService;
  thoughtTranslator: ThoughtTranslatorService;
  terminalService: InteractiveTerminalService;
  authTerminalExitListeners: Set<(ev: { id: string; exitCode: number | null }) => void>;
  issueTracker: IssueTrackerService;
  issueTriggerService: IssueTriggerService;
  reviewQueueService: ReviewQueueService;
  sleepTimeDreamer: SleepTimeDreamerService;

  // Shared approval sets
  approvedImageAttachmentPaths: Set<string>;
  approvedFileAttachmentPaths: Set<string>;

  // Shared helper functions
  handleTrusted: HostIpcMain["handle"];
  collectAllowedHookProjectRoots: () => Promise<string[]>;
  resolveVerifiedDeliveryWorkspace: (projectPath: string) => Promise<string>;
  recordAudit: (
    category: string,
    action: string,
    summary: string,
    detail?: Record<string, unknown>,
    severity?: "info" | "warn" | "error",
    sessionId?: string | null,
  ) => void;
  pickFolderDialog: (title: string) => Promise<string | null>;
  startIssueWorktreeSession: (
    input: StartIssueWorktreeSessionInput,
  ) => Promise<StartIssueWorktreeSessionResult>;
}

export function createTrustedHandler(router: ControlPlaneRouter): HostIpcMain["handle"] {
  return (channel, listener) => {
    router.register(channel, (ev, ...args) => {
      if (ev !== undefined) {
        assertTrustedIpcSender(ev);
      }
      return listener(ev as HostIpcInvokeEvent, ...args);
    });
  };
}
