import type {
  CloseBehavior,
  NotificationKind,
  Session,
  TrackedIssueItem,
} from "@agy-desktop/shared";
import { type BrowserWindow, ipcMain } from "electron";
import type { AgentBridge } from "../agentBridge.ts";
import type { AutostartService } from "../autostartService.ts";
import type { BotGatewayService } from "../botGatewayService.ts";
import type { ComputerUseService } from "../computerUseService.ts";
import type { DaemonRuntimeController } from "../daemonRuntime.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { ExtensionsService } from "../extensionsService.ts";
import type { RustHostClient } from "../hostClient.ts";
import type { IssueTrackerService } from "../issueTrackerService.ts";
import type { IssueTriggerService } from "../issueTriggerService.ts";
import type { LanWebUiServer } from "../lanWebUiServer.ts";
import type { LauncherService } from "../launcherService.ts";
import type { LocalAppsService } from "../localApps.ts";
import type { McpRugPullGuard } from "../mcpRugPullGuard.ts";
import type { OrchestratorService } from "../orchestratorService.ts";
import type { PowerService } from "../powerService.ts";
import type { PrAutoFixService } from "../prAutoFixService.ts";
import type { PreviewViewManager } from "../previewView.ts";
import type { RelayTunnelClient } from "../relayClient.ts";
import type { RemoteSshService } from "../remoteSshService.ts";
import type { ReviewQueueService } from "../reviewQueueService.ts";
import type { SchedulerService } from "../schedulerService.ts";
import type { SecretStore } from "../secrets.ts";
import { isAppRendererOrigin } from "../security.ts";
import type { TeamCoordinationService } from "../teamCoordinationService.ts";
import type { InteractiveTerminalService } from "../terminalService.ts";
import type { ThoughtTranslatorService } from "../thoughtTranslator.ts";
import type { VaultSyncService } from "../vaultSyncService.ts";
import type { VisualRenderStore } from "../visualRenderStore.ts";
import type { VoiceService } from "../voiceService.ts";

export function assertTrustedIpcSender(
  ev?: {
    senderFrame?: { url?: string } | null;
    sender?: { getURL?: () => string } | null;
  } | null,
): void {
  const url = ev?.senderFrame?.url || ev?.sender?.getURL?.() || "";
  if (!isAppRendererOrigin(url)) {
    throw new Error(`Rejected IPC call from untrusted renderer origin: ${url || "<empty>"}`);
  }
}

export interface RegisterIpcHandlersDeps {
  getWindow: () => BrowserWindow | null;
  host: RustHostClient;
  agent: AgentBridge;
  extensions: ExtensionsService;
  scheduler: SchedulerService;
  orchestrator: OrchestratorService;
  preview: PreviewViewManager;
  launcher: LauncherService;
  localApps: LocalAppsService;
  power: PowerService;
  vaultSync: VaultSyncService;
  secrets?: SecretStore;
  lanWebUi: LanWebUiServer;
  relayClient?: RelayTunnelClient;
  voiceService: VoiceService;
  remoteSsh: RemoteSshService;
  computerUse: ComputerUseService;
  teamCoordination: TeamCoordinationService;
  visualRenderStore?: VisualRenderStore;
  diagnosticsLogger: DiagnosticsLogger;
  thoughtTranslator?: ThoughtTranslatorService;
  terminalService?: InteractiveTerminalService;
  daemonRuntime?: DaemonRuntimeController;
  autostartService?: AutostartService;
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
  getWindow: () => BrowserWindow | null;
  host: RustHostClient;
  agent: AgentBridge;
  extensions: ExtensionsService;
  scheduler: SchedulerService;
  orchestrator: OrchestratorService;
  preview: PreviewViewManager;
  launcher: LauncherService;
  localApps: LocalAppsService;
  power: PowerService;
  vaultSync: VaultSyncService;
  secrets?: SecretStore;
  lanWebUi: LanWebUiServer;
  relayClient?: RelayTunnelClient;
  voiceService: VoiceService;
  remoteSsh: RemoteSshService;
  computerUse: ComputerUseService;
  teamCoordination: TeamCoordinationService;
  visualRenderStore?: VisualRenderStore;
  diagnosticsLogger: DiagnosticsLogger;
  defaultDataDir: string;
  activeDataDir: string;
  onRespondCloseRequest: RegisterIpcHandlersDeps["onRespondCloseRequest"];
  onRefreshTray: RegisterIpcHandlersDeps["onRefreshTray"];
  onSyncTaskbarBadge: RegisterIpcHandlersDeps["onSyncTaskbarBadge"];
  onNotify?: RegisterIpcHandlersDeps["onNotify"];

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

  // Shared approval sets
  approvedImageAttachmentPaths: Set<string>;
  approvedFileAttachmentPaths: Set<string>;

  // Shared helper functions
  handleTrusted: typeof ipcMain.handle;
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

export function createTrustedHandler(): typeof ipcMain.handle {
  return (channel, listener) => {
    ipcMain.handle(channel, (ev, ...args) => {
      assertTrustedIpcSender(ev);
      return listener(ev, ...args);
    });
  };
}
