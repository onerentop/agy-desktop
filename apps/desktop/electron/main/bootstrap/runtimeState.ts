import type { AgentBridge } from "@agy-desktop/server/agentBridge";
import type { BuiltInBrowserMcpServer } from "@agy-desktop/server/builtInBrowserMcp";
import type { RustHostClient } from "@agy-desktop/server/hostClient";
import type { LanWebUiServer } from "@agy-desktop/server/lanWebUiServer";
import type { RelayTunnelClient } from "@agy-desktop/server/relayClient";
import type { SchedulerService } from "@agy-desktop/server/schedulerService";
import type { SecretStore } from "@agy-desktop/server/secrets";
import type { InteractiveTerminalService } from "@agy-desktop/server/terminalService";
import type { ThoughtTranslatorService } from "@agy-desktop/server/thoughtTranslator";
import type { VoiceService } from "@agy-desktop/server/voiceService";
import type { BrowserWindow } from "electron";
import type { AutostartService } from "../autostartService.ts";
import type { DaemonRuntimeController } from "../daemonRuntime.ts";
import type { LauncherService } from "../launcherService.ts";
import type { PowerService } from "../powerService.ts";
import type { PreviewViewManager } from "../previewView.ts";
import type { TrayService } from "../trayService.ts";

export interface MainRuntimeState {
  mainWindow: BrowserWindow | null;
  hostClient: RustHostClient | null;
  agentBridge: AgentBridge | null;
  schedulerService: SchedulerService | null;
  stopIssueTriggerService: (() => void) | null;
  previewManager: PreviewViewManager | null;
  builtInBrowserMcp: BuiltInBrowserMcpServer | null;
  trayService: TrayService | null;
  launcherService: LauncherService | null;
  powerService: PowerService | null;
  lanWebUiServer: LanWebUiServer | null;
  relayClientInstance: RelayTunnelClient | null;
  thoughtTranslatorInstance: ThoughtTranslatorService | null;
  voiceServiceInstance: VoiceService | null;
  terminalServiceInstance: InteractiveTerminalService | null;
  daemonRuntimeInstance: DaemonRuntimeController | null;
  autostartServiceInstance: AutostartService | null;
  secretsInstance: SecretStore | null;
  wakeMainWindowFn: (() => Promise<void>) | null;
  isForceQuitting: boolean;
}

export function createMainRuntimeState(): MainRuntimeState {
  return {
    mainWindow: null,
    hostClient: null,
    agentBridge: null,
    schedulerService: null,
    stopIssueTriggerService: null,
    previewManager: null,
    builtInBrowserMcp: null,
    trayService: null,
    launcherService: null,
    powerService: null,
    lanWebUiServer: null,
    relayClientInstance: null,
    thoughtTranslatorInstance: null,
    voiceServiceInstance: null,
    terminalServiceInstance: null,
    daemonRuntimeInstance: null,
    autostartServiceInstance: null,
    secretsInstance: null,
    wakeMainWindowFn: null,
    isForceQuitting: false,
  };
}
