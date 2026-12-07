import path from "node:path";
import type { DiagnosticsLogger } from "@agy-desktop/server/diagnosticsLogger";
import { registerIpcHandlers } from "@agy-desktop/server/ipc";
import { applyElectronProxy } from "@agy-desktop/server/networkProxy";
import { RelayTunnelClient } from "@agy-desktop/server/relayClient";
import { app, shell } from "electron";
import { bindDesktopControlPlaneIpc } from "../ipcBridge.ts";
import { RemoteControlPlaneProxy } from "../remoteControlPlaneProxy.ts";
import { buildSessionExportHtml, exportSessionHtmlToBinary } from "../sessionExportRender.ts";
import { applyWindowTheme } from "../window.ts";
import type { MainRuntimeState } from "./runtimeState.ts";
import type { AssembledServices } from "./serviceAssembly.ts";
import {
  refreshTray,
  showAndFocusMainWindow,
  syncTaskbarBadge,
  type WindowAndDaemonController,
} from "./windowLifecycle.ts";

export interface WiredIpcHandles {
  startIssueTriggers: () => void;
}

export function wireDesktopIpcAndRelay(params: {
  state: MainRuntimeState;
  services: AssembledServices;
  windowController: WindowAndDaemonController;
  defaultUserDataDir: string;
  userDataDir: string;
  diagnosticsLogger: DiagnosticsLogger;
}): WiredIpcHandles {
  const { state, services, windowController, defaultUserDataDir, userDataDir, diagnosticsLogger } =
    params;

  if (!state.daemonRuntimeInstance) {
    throw new Error("Daemon runtime controller must be initialized before wiring IPC");
  }

  const remoteControlPlaneProxy = new RemoteControlPlaneProxy({
    secrets: services.secrets,
    getWindow: () => state.mainWindow,
    diagnosticsLogger,
  });

  const relayClient = new RelayTunnelClient({
    stateFilePath: path.join(userDataDir, "data", "relay-client.json"),
    secrets: services.secrets,
    desktopVersion: app.getVersion(),
    ensureLocalBackend: async () => {
      if (!state.lanWebUiServer) {
        throw new Error("LAN WebUI server is not initialized");
      }
      const existing = state.lanWebUiServer.getRelayBridgeCredentials();
      if (existing) return existing;
      const currentCfg = await state.agentBridge?.getConfig().catch(() => null);
      await state.lanWebUiServer.start(currentCfg?.lanWebUi?.port ?? 39393);
      const started = state.lanWebUiServer.getRelayBridgeCredentials();
      if (!started) {
        throw new Error("Failed to obtain local LAN WebUI bridge credentials");
      }
      return started;
    },
    onLog: (level, message) => diagnosticsLogger.log("main", level, message),
  });
  state.relayClientInstance = relayClient;

  const ipcHandles = registerIpcHandlers({
    getWindow: () => state.mainWindow,
    host: services.hostClient,
    agent: services.agentBridge,
    extensions: services.extensions,
    scheduler: services.schedulerService,
    orchestrator: services.orchestrator,
    preview: services.previewManager,
    launcher: services.launcherService,
    localApps: services.localApps,
    power: services.powerService,
    vaultSync: services.vaultSync,
    secrets: services.secrets,
    lanWebUi: services.lanWebUiServer,
    relayClient,
    voiceService: services.voiceService,
    longTermMemory: services.longTermMemory,
    remoteSsh: services.remoteSsh,
    computerUse: services.computerUse,
    teamCoordination: services.teamCoordination,
    fleetGovernor: services.fleetGovernor,
    visualRenderStore: services.visualRenderStore,
    costGuardrail: services.enterpriseServices.costGuardrail,
    otelExporter: services.enterpriseServices.otelExporter,
    mcpOAuth: services.enterpriseServices.mcpOAuth,
    mcpInteractiveBridge: services.enterpriseServices.mcpInteractiveBridge,
    a2aClient: services.enterpriseServices.a2aClient,
    swarmBoard: services.enterpriseServices.swarmBoard,
    autoUpdater: services.autoUpdater,
    openExternalUrl: (url) => shell.openExternal(url),
    diagnosticsLogger,
    terminalService: services.terminalService,
    daemonRuntime: state.daemonRuntimeInstance,
    autostartService: services.autostartService,
    remoteControlPlaneProxy,
    applyWindowTheme: (_win, theme, prismPalette) => {
      applyWindowTheme(state.mainWindow, theme, prismPalette);
    },
    exportSessionBinary: async (session, blocks, format, outPath) => {
      const html = buildSessionExportHtml(session, blocks);
      await exportSessionHtmlToBinary(html, format, outPath);
    },
    thoughtTranslator: services.thoughtTranslator,
    defaultDataDir: defaultUserDataDir,
    activeDataDir: userDataDir,
    onRespondCloseRequest: windowController.onRespondCloseRequest,
    onRefreshTray: () => refreshTray(state),
    onSyncTaskbarBadge: () => syncTaskbarBadge(state),
    onNotify: (input) => {
      void services.notificationService.notify(input);
    },
  });

  bindDesktopControlPlaneIpc({
    router: ipcHandles.router,
    remoteControlPlaneProxy,
    onDispose: () => {
      services.enterpriseServices.dispose();
      services.disposeFleetGovernor();
      ipcHandles.dispose();
    },
  });
  services.lanWebUiServer.setControlPlaneRouter(ipcHandles.router);
  state.stopIssueTriggerService = ipcHandles.stopIssueTriggers;

  return {
    startIssueTriggers: ipcHandles.startIssueTriggers,
  };
}

export async function runPostReadyStartup(params: {
  state: MainRuntimeState;
  services: AssembledServices;
  windowController: WindowAndDaemonController;
  ipcHandles: WiredIpcHandles;
  startedHeadless: boolean;
  diagnosticsLogger: DiagnosticsLogger;
}): Promise<void> {
  const { state, services, windowController, ipcHandles, startedHeadless, diagnosticsLogger } =
    params;

  // Wait only for config + MCP port binding in parallel before proxy/prewarm & window creation
  const [cfg] = await Promise.all([
    services.agentBridge.getConfig().catch(() => null),
    services.mcpStartPromise,
  ]);
  if (cfg?.networkProxy) {
    await applyElectronProxy(cfg.networkProxy).catch((err) => {
      diagnosticsLogger.log(
        "main",
        "warn",
        `Failed to apply startup proxy: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  // Start pre-warming standby ACP processes IMMEDIATELY after proxy setup so OAuth
  // handshakes overlap with BrowserWindow creation and renderer hydration.
  void services.agentBridge.prewarm().catch(() => {});

  // Defer non-critical background services until after the main window finishes first paint
  // (or start immediately when launched in --headless daemon mode).
  let deferredBootStarted = false;
  let deferredBootFallback: ReturnType<typeof setTimeout> | null = null;
  const startDeferredServices = () => {
    if (deferredBootStarted) return;
    deferredBootStarted = true;
    if (deferredBootFallback) {
      clearTimeout(deferredBootFallback);
      deferredBootFallback = null;
    }
    state.schedulerService?.start();
    ipcHandles.startIssueTriggers();
    state.trayService?.init(cfg?.locale ?? "zh-CN");
    void refreshTray(state);
    void syncTaskbarBadge(state);
    void services.computerUseHydratePromise;

    if (cfg?.lanWebUi?.allowRemoteFullAccess !== undefined) {
      state.lanWebUiServer?.setAllowRemoteFullAccess(Boolean(cfg.lanWebUi.allowRemoteFullAccess), {
        audit: false,
      });
    }
    if (cfg?.lanWebUi?.push) {
      try {
        state.lanWebUiServer?.setPushConfig(cfg.lanWebUi.push, { audit: false });
      } catch (err) {
        diagnosticsLogger.log(
          "main",
          "warn",
          `Failed to apply saved Bark push config: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (cfg?.lanWebUi?.enabled) {
      void state.lanWebUiServer?.start(cfg.lanWebUi.port).catch((err) => {
        diagnosticsLogger.log(
          "main",
          "warn",
          `Failed to auto-start LAN WebUI: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }
    void state.relayClientInstance?.autoConnectIfConfigured();

    state.powerService?.apply({
      keepAwake: cfg?.keepAwake ?? false,
      preventScreenSleep: cfg?.preventScreenSleep ?? false,
    });
    state.launcherService?.registerShortcut(cfg?.keybindings?.launcher);
  };

  if (startedHeadless) {
    diagnosticsLogger.log(
      "main",
      "info",
      "Started AGY Desktop in --headless daemon mode (no BrowserWindow created).",
    );
    startDeferredServices();
  } else {
    state.mainWindow = windowController.attachMainWindow(
      cfg?.theme ?? "dark",
      cfg?.prismPalette ?? "default",
      cfg?.windowBounds ?? null,
    );
    state.mainWindow.once("ready-to-show", () => {
      setImmediate(startDeferredServices);
    });
    deferredBootFallback = setTimeout(startDeferredServices, 1_500);
    deferredBootFallback.unref?.();
  }

  app.on("activate", () => {
    if (state.daemonRuntimeInstance) {
      void state.daemonRuntimeInstance.wakeMainWindow().catch(() => {});
    } else {
      showAndFocusMainWindow(state);
    }
  });
}
