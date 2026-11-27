import path from "node:path";
import type { AcpNormalizedEvent, CloseBehavior, LauncherAction } from "@agy-desktop/shared";
import { app, type BrowserWindow } from "electron";
import { AgentBridge } from "./agentBridge.ts";
import { ExtensionsService } from "./extensionsService.ts";
import { RustHostClient } from "./hostClient.ts";
import { registerIpcHandlers } from "./ipc.ts";
import { LauncherService } from "./launcherService.ts";
import { NotificationService } from "./notificationService.ts";
import { OrchestratorService } from "./orchestratorService.ts";
import { PowerService } from "./powerService.ts";
import { PreviewViewManager } from "./previewView.ts";
import { SchedulerService } from "./schedulerService.ts";
import { SecretStore } from "./secrets.ts";
import { TrayService } from "./trayService.ts";
import { createMainWindow } from "./window.ts";

let mainWindow: BrowserWindow | null = null;
let hostClient: RustHostClient | null = null;
let agentBridge: AgentBridge | null = null;
let schedulerService: SchedulerService | null = null;
let previewManager: PreviewViewManager | null = null;
let trayService: TrayService | null = null;
let launcherService: LauncherService | null = null;
let powerService: PowerService | null = null;
let isForceQuitting = false;

function showAndFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath("userData");
  const dbPath = path.join(userDataDir, "data", "agy-desktop.sqlite");

  hostClient = new RustHostClient({ dbPath });
  hostClient.start();

  const secrets = new SecretStore(userDataDir);
  const extensions = new ExtensionsService({
    userDataDir,
    host: hostClient,
  });

  const emitEvent = (event: AcpNormalizedEvent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("agent:event", event);
    }
  };

  const notificationService = new NotificationService({
    host: hostClient,
    getWindow: () => mainWindow,
    onShowWindow: showAndFocusMainWindow,
    emitEvent,
  });

  const refreshTray = async () => {
    if (!trayService || !hostClient || !agentBridge) return;
    try {
      const [cfg, allSessions] = await Promise.all([
        agentBridge.getConfig(),
        hostClient.call("session.list", { includeArchived: false }),
      ]);
      const runningIds = new Set(agentBridge.listActiveSessionIds());
      const runningSessions = allSessions
        .filter((s) => runningIds.has(s.id))
        .map((s) => ({ id: s.id, title: s.title }));
      const pinnedSessions = allSessions
        .filter((s) => s.pinned && !s.isScheduled && !s.parentSessionId)
        .map((s) => ({ id: s.id, title: s.title }));
      trayService.refreshMenu({
        locale: cfg.locale,
        runningSessions,
        pinnedSessions,
      });
    } catch {
      // Non-fatal tray refresh
    }
  };

  agentBridge = new AgentBridge({
    userDataDir,
    host: hostClient,
    secrets,
    extensions,
    emitEvent,
    onNotify: (input) => {
      void notificationService.notify(input);
    },
    onRunningChanged: () => {
      void refreshTray();
    },
  });

  schedulerService = new SchedulerService({
    host: hostClient,
    agent: agentBridge,
    emitEvent,
  });

  const orchestrator = new OrchestratorService({
    host: hostClient,
    agent: agentBridge,
    emitEvent,
  });

  previewManager = new PreviewViewManager(
    () => mainWindow,
    (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("preview:state", state);
      }
    },
  );

  powerService = new PowerService();

  trayService = new TrayService({
    onShowWindow: showAndFocusMainWindow,
    onSelectSession: (sessionId) => {
      emitEvent({ type: "navigate_session", sessionId });
    },
    onQuit: () => {
      isForceQuitting = true;
      app.quit();
    },
  });

  launcherService = new LauncherService({
    onExecuteAction: (action: LauncherAction) => {
      showAndFocusMainWindow();
      emitEvent({ type: "launcher_action", action });
    },
  });

  const onRespondCloseRequest = async (input: {
    action: "tray" | "quit" | "cancel";
    remember?: boolean;
    behavior?: CloseBehavior;
  }) => {
    if (input.remember && (input.action === "tray" || input.action === "quit")) {
      await agentBridge?.updateConfig({ closeBehavior: input.behavior ?? input.action });
    }
    if (input.action === "tray") {
      mainWindow?.hide();
    } else if (input.action === "quit") {
      isForceQuitting = true;
      app.quit();
    }
  };

  registerIpcHandlers({
    getWindow: () => mainWindow,
    host: hostClient,
    agent: agentBridge,
    extensions,
    scheduler: schedulerService,
    orchestrator,
    preview: previewManager,
    launcher: launcherService,
    power: powerService,
    onRespondCloseRequest,
    onRefreshTray: refreshTray,
  });

  schedulerService.start();

  const cfg = await agentBridge.getConfig().catch(() => null);
  const attachMainWindow = () => {
    const win = createMainWindow(cfg?.theme ?? "dark", {
      savedBounds: cfg?.windowBounds ?? null,
      onBoundsChange: (bounds) => {
        void agentBridge?.updateConfig({ windowBounds: bounds }).catch(() => {});
      },
    });
    win.on("close", (ev) => {
      if (isForceQuitting) return;
      ev.preventDefault();
      void (async () => {
        const latest = await agentBridge?.getConfig().catch(() => null);
        const behavior: CloseBehavior = latest?.closeBehavior ?? "ask";
        if (behavior === "tray") {
          win.hide();
        } else if (behavior === "quit") {
          isForceQuitting = true;
          app.quit();
        } else {
          emitEvent({ type: "close_requested" });
        }
      })();
    });
    return win;
  };

  mainWindow = attachMainWindow();

  trayService.init(cfg?.locale ?? "zh-CN");
  void refreshTray();

  powerService.apply({
    keepAwake: cfg?.keepAwake ?? false,
    preventScreenSleep: cfg?.preventScreenSleep ?? false,
  });
  launcherService.registerShortcut(cfg?.keybindings?.launcher);

  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      mainWindow = attachMainWindow();
    } else {
      showAndFocusMainWindow();
    }
  });
});

let shuttingDown = false;
app.on("before-quit", (event) => {
  isForceQuitting = true;
  if (shuttingDown) return;
  shuttingDown = true;
  event.preventDefault();
  void (async () => {
    try {
      schedulerService?.stop();
      previewManager?.destroy();
      launcherService?.destroy();
      trayService?.destroy();
      powerService?.dispose();
      await agentBridge?.shutdown();
      await hostClient?.stop();
    } finally {
      app.exit(0);
    }
  })();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
