import fs from "node:fs";
import { enableCompileCache } from "node:module";
import os from "node:os";
import path from "node:path";
import { mergeBackendConfigs } from "@agy-desktop/antigravity-acp";
import { AgentBridge } from "@agy-desktop/server/agentBridge";
import { BuiltInBrowserMcpServer } from "@agy-desktop/server/builtInBrowserMcp";
import { ComputerUseService } from "@agy-desktop/server/computerUseService";
import { readEffectiveDataDir } from "@agy-desktop/server/dataRelocation";
import { DiagnosticsLogger } from "@agy-desktop/server/diagnosticsLogger";
import { ExtensionsService } from "@agy-desktop/server/extensionsService";
import { RustHostClient } from "@agy-desktop/server/hostClient";
import { registerIpcHandlers, resolveLocalImageToDataUrl } from "@agy-desktop/server/ipc";
import { LanWebUiServer, type RemotePreviewTarget } from "@agy-desktop/server/lanWebUiServer";
import { configureGlobalHooksDir } from "@agy-desktop/server/lifecycleHooksService";
import { applyElectronProxy } from "@agy-desktop/server/networkProxy";
import { OrchestratorService } from "@agy-desktop/server/orchestratorService";
import { RelayTunnelClient } from "@agy-desktop/server/relayClient";
import { RemoteSshService } from "@agy-desktop/server/remoteSshService";
import { SchedulerService } from "@agy-desktop/server/schedulerService";
import { SecretStore } from "@agy-desktop/server/secrets";
import { SessionOrchestrationMcpService } from "@agy-desktop/server/sessionOrchestrationMcp";
import { TeamCoordinationService } from "@agy-desktop/server/teamCoordinationService";
import { InteractiveTerminalService } from "@agy-desktop/server/terminalService";
import { ThoughtTranslatorService } from "@agy-desktop/server/thoughtTranslator";
import { VaultSyncService } from "@agy-desktop/server/vaultSyncService";
import { VisualRenderStore } from "@agy-desktop/server/visualRenderStore";
import { VoiceService } from "@agy-desktop/server/voiceService";
import { configureWorkspaceTrustStore } from "@agy-desktop/server/workspaceTrustService";
import { runWorktreeSetup } from "@agy-desktop/server/worktreeSetupService";
import {
  type AcpNormalizedEvent,
  type CloseBehavior,
  isCustomOrchestratorModel,
  type LauncherAction,
  type ModelOption,
  type PrismPalette,
  resolveBackendModelCatalog,
} from "@agy-desktop/shared";
import { app, type BrowserWindow, crashReporter, net, protocol, session } from "electron";
import {
  APP_DISPLAY_NAME,
  APP_USER_MODEL_ID,
  registerWindowsAppUserModelIdentity,
} from "./appBranding.ts";
import { AutostartService, parseHeadlessCliFlag } from "./autostartService.ts";
import { ComputerUseOverlayHud } from "./computerUseOverlay.ts";
import { DaemonRuntimeController } from "./daemonRuntime.ts";
import { bindDesktopControlPlaneIpc, initDesktopHostPlatformRuntime } from "./ipcBridge.ts";
import { LauncherService } from "./launcherService.ts";
import { LocalAppsService } from "./localApps.ts";
import { NotificationService } from "./notificationService.ts";
import { PowerService } from "./powerService.ts";
import { PREVIEW_ARTIFACT_SCHEME, PreviewArtifactRegistry } from "./previewArtifactProtocol.ts";
import { PreviewViewManager } from "./previewView.ts";
import { RemoteControlPlaneProxy } from "./remoteControlPlaneProxy.ts";
import { installSessionSecurityPolicies, PREVIEW_SESSION_PARTITION } from "./security.ts";
import { buildSessionExportHtml, exportSessionHtmlToBinary } from "./sessionExportRender.ts";
import { applyTaskbarUnreadBadge } from "./taskbarBadge.ts";
import { TrayService } from "./trayService.ts";
import { applyWindowTheme, createMainWindow } from "./window.ts";

// Inject real Electron platform capabilities into the pure-Node server runtime before any service boots
initDesktopHostPlatformRuntime();

// Persist V8 bytecode compilation cache across launches (Node 22+ / Electron 45+)
try {
  enableCompileCache?.();
} catch {
  // Ignore on read-only or unsupported environments
}

// Enable Chromium GPU hardware rasterization & zero-copy compositing for smoother streaming UI
// (skipped when AGY_DISABLE_GPU=1 is set for headless or software-rendered environments).
if (process.env.AGY_DISABLE_GPU !== "1") {
  try {
    app.commandLine.appendSwitch("enable-gpu-rasterization");
    app.commandLine.appendSwitch("enable-zero-copy");
    app.commandLine.appendSwitch("ignore-gpu-blocklist");
  } catch {
    // Non-fatal if commandLine is unavailable in test harnesses
  }
}

// Enable strictly local crash dump capture (never uploaded externally)
try {
  crashReporter.start({
    submitURL: "http://127.0.0.1:0/disabled",
    uploadToServer: false,
  });
} catch {
  // Non-fatal in restricted environments
}

let mainWindow: BrowserWindow | null = null;
let hostClient: RustHostClient | null = null;
let agentBridge: AgentBridge | null = null;
let schedulerService: SchedulerService | null = null;
let stopIssueTriggerService: (() => void) | null = null;
let previewManager: PreviewViewManager | null = null;
let builtInBrowserMcp: BuiltInBrowserMcpServer | null = null;
let trayService: TrayService | null = null;
let launcherService: LauncherService | null = null;
let powerService: PowerService | null = null;
let lanWebUiServer: LanWebUiServer | null = null;
let relayClientInstance: RelayTunnelClient | null = null;
let thoughtTranslatorInstance: ThoughtTranslatorService | null = null;
let voiceServiceInstance: VoiceService | null = null;
let terminalServiceInstance: InteractiveTerminalService | null = null;
let daemonRuntimeInstance: DaemonRuntimeController | null = null;
let autostartServiceInstance: AutostartService | null = null;
let secretsInstance: SecretStore | null = null;
let wakeMainWindowFn: (() => Promise<void>) | null = null;
let isForceQuitting = false;

// Enforce single instance so waking an active headless daemon restores/rebuilds the main window
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_ev, argv) => {
    if (!parseHeadlessCliFlag(argv)) {
      if (daemonRuntimeInstance) {
        void daemonRuntimeInstance.wakeMainWindow().catch(() => {});
      } else {
        showAndFocusMainWindow();
      }
    }
  });
}

const REMOTE_ATTACHMENTS_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const REMOTE_ATTACHMENTS_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const REMOTE_ATTACHMENTS_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastRemoteAttachmentsPruneAt = 0;
let remoteAttachmentsPruneInFlight: Promise<void> | null = null;

async function pruneRemoteAttachmentsDir(dir: string): Promise<void> {
  if (remoteAttachmentsPruneInFlight) {
    return remoteAttachmentsPruneInFlight;
  }
  const now = Date.now();
  if (
    lastRemoteAttachmentsPruneAt > 0 &&
    now - lastRemoteAttachmentsPruneAt < REMOTE_ATTACHMENTS_PRUNE_INTERVAL_MS
  ) {
    return;
  }
  lastRemoteAttachmentsPruneAt = now;

  const run = (async () => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const survivors: Array<{ filePath: string; size: number; mtimeMs: number }> = [];
    let totalBytes = 0;

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(dir, entry.name);
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(filePath);
      } catch {
        continue;
      }
      if (now - stat.mtimeMs > REMOTE_ATTACHMENTS_MAX_AGE_MS) {
        await fs.promises.unlink(filePath).catch(() => {});
      } else {
        survivors.push({ filePath, size: stat.size, mtimeMs: stat.mtimeMs });
        totalBytes += stat.size;
      }
    }

    if (totalBytes > REMOTE_ATTACHMENTS_MAX_TOTAL_BYTES) {
      survivors.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const item of survivors) {
        if (totalBytes <= REMOTE_ATTACHMENTS_MAX_TOTAL_BYTES) break;
        try {
          await fs.promises.unlink(item.filePath);
          totalBytes -= item.size;
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
            totalBytes -= item.size;
          }
        }
      }
    }
  })().finally(() => {
    remoteAttachmentsPruneInFlight = null;
  });

  remoteAttachmentsPruneInFlight = run;
  return run;
}

function showAndFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (daemonRuntimeInstance) {
      void daemonRuntimeInstance.wakeMainWindow().catch(() => {});
    } else if (wakeMainWindowFn) {
      void wakeMainWindowFn().catch(() => {});
    }
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Register secure custom protocol for built-in interactive HTML previews (no open TCP port)
protocol.registerSchemesAsPrivileged([
  {
    scheme: PREVIEW_ARTIFACT_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

// Preserve existing userData directory before setting display name / Windows AUMID
const preservedDefaultUserDataDir = app.getPath("userData");
app.setName(APP_DISPLAY_NAME);
app.setPath("userData", preservedDefaultUserDataDir);
if (process.platform === "win32") {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

app
  .whenReady()
  .then(async () => {
    if (!gotSingleInstanceLock) {
      return;
    }
    installSessionSecurityPolicies({
      app,
      defaultSession: session.defaultSession,
      previewSession: session.fromPartition(PREVIEW_SESSION_PARTITION),
      devRendererUrl: process.env.ELECTRON_RENDERER_URL,
    });

    const defaultUserDataDir = app.getPath("userData");
    const { dataDir: userDataDir } = readEffectiveDataDir(defaultUserDataDir);
    const remoteAttachmentsDir = path.join(userDataDir, "remote-attachments");
    void pruneRemoteAttachmentsDir(remoteAttachmentsDir).catch(() => {});
    configureWorkspaceTrustStore(userDataDir);
    configureGlobalHooksDir(userDataDir);
    void registerWindowsAppUserModelIdentity(userDataDir).catch(() => {});
    const dbPath = path.join(userDataDir, "data", "agy-desktop.sqlite");
    const diagnosticsLogger = new DiagnosticsLogger(userDataDir);
    diagnosticsLogger.log("main", "info", `AGY Desktop starting (dataDir=${userDataDir})`);

    process.on("uncaughtException", (err) => {
      diagnosticsLogger.log("main", "error", `Uncaught exception: ${err.stack ?? err.message}`);
    });
    process.on("unhandledRejection", (reason) => {
      const msg = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
      diagnosticsLogger.log("main", "error", `Unhandled rejection: ${msg}`);
    });

    hostClient = new RustHostClient({
      dbPath,
      onStderr: (text) => {
        diagnosticsLogger.log("host", "warn", text);
      },
    });
    hostClient.start();

    const secrets = new SecretStore(userDataDir);
    secretsInstance = secrets;
    await secrets.init();
    const extensions = new ExtensionsService({
      userDataDir,
      host: hostClient,
    });

    // Coalesce high-frequency streaming text/thinking deltas per 16ms frame (~60fps) while
    // flushing immediately before any non-delta or different-session event to preserve strict ordering.
    const DELTA_COALESCE_WINDOW_MS = 16;
    type CoalesceableDeltaEvent = Extract<
      AcpNormalizedEvent,
      { type: "text_delta" | "thinking_delta" }
    >;
    let pendingDelta: CoalesceableDeltaEvent | null = null;
    let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null;

    const dispatchEventNow = (event: AcpNormalizedEvent) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("agent:event", event);
      }
      lanWebUiServer?.broadcastEvent(event);
      lanWebUiServer?.broadcastControlPlaneEvent("agent:event", event);
    };

    const flushPendingDelta = () => {
      if (deltaFlushTimer) {
        clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      }
      if (pendingDelta) {
        const toSend = pendingDelta;
        pendingDelta = null;
        dispatchEventNow(toSend);
      }
    };

    const emitEvent = (event: AcpNormalizedEvent) => {
      if (event.type === "text_delta" || event.type === "thinking_delta") {
        if (
          pendingDelta &&
          pendingDelta.type === event.type &&
          pendingDelta.sessionId === event.sessionId &&
          pendingDelta.turnId === event.turnId
        ) {
          pendingDelta = { ...pendingDelta, delta: pendingDelta.delta + event.delta };
          return;
        }
        flushPendingDelta();
        pendingDelta = event;
        deltaFlushTimer = setTimeout(flushPendingDelta, DELTA_COALESCE_WINDOW_MS);
        return;
      }
      flushPendingDelta();
      dispatchEventNow(event);
    };

    const syncTaskbarBadge = async () => {
      if (!hostClient) return;
      try {
        const unread = await hostClient.call("notification.list", {
          unreadOnly: true,
          limit: 100,
        });
        applyTaskbarUnreadBadge(mainWindow, unread.length);
      } catch {
        // Non-fatal badge refresh
      }
    };

    const notificationService = new NotificationService({
      host: hostClient,
      getWindow: () => mainWindow,
      onShowWindow: showAndFocusMainWindow,
      emitEvent,
      userDataDir,
      onUnreadChanged: () => {
        void syncTaskbarBadge();
      },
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
          daemonMode: daemonRuntimeInstance?.isDaemonModeActive() ?? false,
        });
      } catch {
        // Non-fatal tray refresh
      }
    };

    const previewArtifactRegistry = new PreviewArtifactRegistry(
      path.join(userDataDir, "preview-artifacts"),
      () => [path.join(userDataDir, "profiles"), path.join(userDataDir, "antigravity-acp")],
    );
    previewArtifactRegistry.installOnSession(session.fromPartition(PREVIEW_SESSION_PARTITION));

    previewManager = new PreviewViewManager(
      () => mainWindow,
      (state) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("preview:state", state);
        }
      },
      {
        artifactRegistry: previewArtifactRegistry,
        onElementPicked: (element) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("preview:elementPicked", element);
          }
        },
        onChoiceSelected: (choice) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("preview:choiceSelected", choice);
          }
        },
        onConsoleEntry: (tabId, entry) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("preview:consoleEntry", tabId, entry);
          }
        },
      },
    );

    const visualRenderStore = new VisualRenderStore(userDataDir);
    builtInBrowserMcp = new BuiltInBrowserMcpServer({
      browser: previewManager,
      screenshotsDir: path.join(userDataDir, "browser-screenshots"),
      visualRenderStore,
      deferSecondaryTools: true,
      onRevealPreview: () => {
        emitEvent({ type: "open_work_panel", tab: "preview" });
      },
      logger: diagnosticsLogger,
    });
    const mcpStartPromise = builtInBrowserMcp.start().catch((err) => {
      diagnosticsLogger.log(
        "main",
        "warn",
        `Failed to start Built-in Browser MCP server: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    let sessionOrchestrationMcpRef: SessionOrchestrationMcpService | null = null;
    const teamCoordination = new TeamCoordinationService({
      persistPath: path.join(userDataDir, "team-coordination.json"),
      onChanged: () => {
        emitEvent({ type: "sessions_updated", sessionId: "" });
      },
    });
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
      getBuiltInMcpServers: (sessionId) => {
        const server = builtInBrowserMcp?.getAcpMcpServerInput(sessionId);
        return server ? [server] : [];
      },
      onRebindPrewarmSession: (fromSessionId, toSessionId) => {
        builtInBrowserMcp?.rebindSessionToken(fromSessionId, toSessionId);
      },
      onReleasePrewarmSession: (prewarmSessionId) => {
        builtInBrowserMcp?.revokeSessionToken(prewarmSessionId);
      },
      onSessionClosed: (sessionId) => {
        builtInBrowserMcp?.revokeSessionToken(sessionId);
        teamCoordination.releaseAllForSession(sessionId);
        sessionOrchestrationMcpRef?.markChildSessionCancelled(
          sessionId,
          "Cancelled because session was closed",
        );
        void sessionOrchestrationMcpRef?.cancelWaitingTasksForParent(sessionId, {
          includeAsync: true,
          reason: "Cancelled because parent session was closed",
        });
      },
      onTurnCancelled: (sessionId) => {
        sessionOrchestrationMcpRef?.markChildSessionCancelled(sessionId, "Cancelled");
        void sessionOrchestrationMcpRef?.cancelWaitingTasksForParent(sessionId);
      },
      onTurnSettled: (event) => {
        void sessionOrchestrationMcpRef?.handleSessionTurnSettled(event);
      },
      hasPendingSyncChildren: (parentSessionId) =>
        sessionOrchestrationMcpRef?.hasPendingSyncChildrenForParent(parentSessionId) ?? false,
      awaitPendingSyncChildren: async (parentSessionId, options) =>
        (await sessionOrchestrationMcpRef?.awaitPendingSyncChildrenForParent(
          parentSessionId,
          options,
        )) ?? null,
      logger: diagnosticsLogger,
    });

    const activeHostRef = hostClient;
    const activeAgentRef = agentBridge;
    const sessionOrchestrationMcp = new SessionOrchestrationMcpService({
      getConfig: () => activeAgentRef.getConfig(),
      getSession: (id) => activeHostRef.call("session.get", { id }),
      listSessions: (input) => activeHostRef.call("session.list", input),
      createSession: (input) => activeHostRef.call("session.create", input),
      spawnWorkerSession: (input) => activeHostRef.call("orchestrator.spawnWorker", input),
      updateWorkerStatus: (input) => activeHostRef.call("orchestrator.updateWorkerStatus", input),
      updateSessionTitle: (id, title) =>
        activeHostRef.call("session.update", { id, title, titleSource: "user" }),
      listProjects: () => activeHostRef.call("project.list", { includeArchived: true }),
      listSubagents: (projectPath) => extensions.listSubagents(projectPath),
      createWorktreeSession: async (input) => {
        const res = await activeHostRef.call("worktree.create", input);
        if (res.session.worktreePath) {
          await runWorktreeSetup({
            projectPath: input.projectPath,
            worktreePath: res.session.worktreePath,
            branch: res.session.worktreeBranch,
            onLog: (level, msg) => diagnosticsLogger.log("main", level, msg),
          }).catch(() => {});
        }
        return res;
      },
      listTranscript: (sessionId) => activeHostRef.call("transcript.list", { sessionId }),
      sendPrompt: (input) => activeAgentRef.sendPrompt(input),
      runTurnAndWait: (input, opts) => activeAgentRef.runTurnAndWait(input, opts),
      cancelTurn: (sessionId) => activeAgentRef.cancelTurn(sessionId),
      isSessionRunning: (sessionId) => activeAgentRef.isSessionRunning(sessionId),
      waitForSessionIdle: (sessionId, timeoutMs) =>
        activeAgentRef.waitForSessionIdle(sessionId, timeoutMs),
      teamCoordination,
      emitEvent,
    });
    sessionOrchestrationMcpRef = sessionOrchestrationMcp;
    builtInBrowserMcp.setSessionOrchestration(sessionOrchestrationMcp);

    schedulerService = new SchedulerService({
      host: hostClient,
      agent: agentBridge,
      emitEvent,
      logger: diagnosticsLogger,
    });

    const vaultSync = new VaultSyncService({
      host: hostClient,
      agent: agentBridge,
      extensions,
      secrets,
    });

    const orchestrator = new OrchestratorService({
      host: hostClient,
      agent: agentBridge,
      emitEvent,
      listSubagents: (projectPath) => extensions.listSubagents(projectPath),
      onWorkerStopped: (workerSessionId) => {
        sessionOrchestrationMcpRef?.markChildSessionCancelled(workerSessionId, "Stopped by user");
      },
      isWorkerTrackedActive: (workerSessionId) =>
        sessionOrchestrationMcpRef?.isChildTaskRunning(workerSessionId) ?? false,
    });

    powerService = new PowerService();

    trayService = new TrayService({
      onShowWindow: showAndFocusMainWindow,
      onEnterDaemonMode: () => {
        if (daemonRuntimeInstance) {
          void daemonRuntimeInstance.enterDaemonMode().catch(() => {});
        }
      },
      onSelectSession: (sessionId) => {
        showAndFocusMainWindow();
        emitEvent({ type: "navigate_session", sessionId });
      },
      onQuit: () => {
        isForceQuitting = true;
        app.quit();
      },
    });

    const localApps = new LocalAppsService();
    const activeHost = hostClient;
    const activeAgent = agentBridge;

    const voiceService = new VoiceService({
      secrets,
      getConfig: () => activeAgent.getConfig(),
      userDataDir,
      onModelProgress: (ev) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("voice:modelProgress", ev);
        }
        lanWebUiServer?.broadcastControlPlaneEvent("voice:modelProgress", ev);
      },
    });
    voiceServiceInstance = voiceService;
    const remoteSsh = new RemoteSshService({
      host: activeHost,
      secrets,
    });
    const computerUse = new ComputerUseService({
      host: activeHost,
      settingsFilePath: path.join(userDataDir, "data", "computer-use-settings.json"),
      enableRuntimeOverlays: true,
      createOverlayHud: (hooks) => new ComputerUseOverlayHud(hooks),
    });
    computerUse.onPolicyChanged((ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("computer:policyChanged", ev);
      }
      lanWebUiServer?.broadcastComputerPolicyChanged(ev);
      lanWebUiServer?.broadcastControlPlaneEvent("computer:policyChanged", ev);
    });
    computerUse.onGrantNeeded((ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("computer:grantNeeded", ev);
      }
      lanWebUiServer?.broadcastComputerGrantNeeded(ev);
      lanWebUiServer?.broadcastControlPlaneEvent("computer:grantNeeded", ev);
    });
    const computerUseHydratePromise = computerUse.hydratePersistedSettings().catch(() => {});
    hostClient.setOnRespawn(() => {
      void computerUse.hydratePersistedSettings().catch(() => {});
    });
    builtInBrowserMcp.setComputerUse(computerUse);
    builtInBrowserMcp.setRemoteSsh(remoteSsh);
    builtInBrowserMcp.setOnVisualRendered(({ sessionId, visualRender }) => {
      agentBridge?.recordRenderedVisual(sessionId, visualRender);
    });
    builtInBrowserMcp.setOnOrchestratorHandoff((input) => {
      if (!agentBridge) {
        return { ok: false, message: "Agent bridge is not initialized." };
      }
      return agentBridge.handleOrchestratorHandoff(input);
    });
    builtInBrowserMcp.setSessionAllowedRootsResolver(async (sessionId) => {
      const roots: string[] = [];
      if (sessionId) {
        const sess = await activeHost.call("session.get", { id: sessionId }).catch(() => null);
        if (sess?.worktreePath) roots.push(sess.worktreePath);
        if (sess?.projectId) {
          const projects = await activeHost
            .call("project.list", { includeArchived: true })
            .catch(() => []);
          const proj = projects.find((p) => p.id === sess.projectId);
          if (proj?.rootPath) roots.push(proj.rootPath);
          for (const root of proj?.roots ?? []) {
            if (root?.path) roots.push(root.path);
          }
        }
      }
      return roots;
    });
    builtInBrowserMcp.setPrewarmFallbackSessionResolver(async () => {
      const activeIds = activeAgent.listActiveSessionIds();
      if (activeIds.length === 0) return null;
      const nonWorkerParents: string[] = [];
      for (const sid of activeIds) {
        if (sid.startsWith("prewarm:")) continue;
        const sess = await activeHost.call("session.get", { id: sid }).catch(() => null);
        if (!sess) continue;
        if (sess.parentSessionId) {
          // Refuse blind prewarm remapping whenever any worker sub-session is active
          // so a scoped worker cannot escalate privileges to its parent session.
          return null;
        }
        if (!sess.archived) {
          nonWorkerParents.push(sess.id);
        }
      }
      return nonWorkerParents.length === 1 ? (nonWorkerParents[0] ?? null) : null;
    });
    builtInBrowserMcp.setSessionToolPolicyResolver(async (sessionId) => {
      const [sess, cfg, cuPolicy, sshHosts] = await Promise.all([
        sessionId
          ? activeHost.call("session.get", { id: sessionId }).catch(() => null)
          : Promise.resolve(null),
        activeAgent.getConfig().catch(() => null),
        computerUse.getPolicyState().catch(() => null),
        remoteSsh.listHosts().catch(() => []),
      ]);
      const isWorker = Boolean(sess?.parentSessionId);
      const allowedSubagentTools = sessionId ? activeAgent.getActiveSubagentTools(sessionId) : null;
      const effectiveModelId = sess?.modelId ?? cfg?.defaultModelId ?? null;
      const orchestratorHandoffEnabled =
        !isWorker && sess?.mode !== "plan" && isCustomOrchestratorModel(effectiveModelId);
      return {
        isWorker,
        allowedSubagentTools,
        computerUseEnabled: Boolean(cuPolicy?.enabled),
        hasSshHosts: sshHosts.length > 0,
        orchestratorHandoffEnabled,
      };
    });
    builtInBrowserMcp.setAuditRecorder((input) => {
      void activeHost
        .call("audit.record", {
          category: input.category,
          action: input.action,
          sessionId: input.sessionId ?? null,
          summary: input.summary,
          detail: input.detail ?? {},
          severity: input.severity ?? "info",
        })
        .catch(() => {});
    });
    thoughtTranslatorInstance = new ThoughtTranslatorService({
      fetcher: (url, init) => net.fetch(url, init),
      cacheFilePath: path.join(userDataDir, "thought-translations-cache.json"),
    });
    const activeThoughtTranslator = thoughtTranslatorInstance;
    const activePreviewManager = previewManager;

    const resolveProjectRootPath = async (projectId: string): Promise<string | null> => {
      const projects = await activeHost
        .call("project.list", { includeArchived: true })
        .catch(() => []);
      const matched = projects.find((p) => p.id === projectId);
      return matched?.rootPath ?? null;
    };

    const resolveSessionProjectPath = async (sessionId: string): Promise<string | null> => {
      const session = await activeHost.call("session.get", { id: sessionId }).catch(() => null);
      if (!session) return null;
      if (session.worktreePath) return session.worktreePath;
      if (!session.projectId) return null;
      return resolveProjectRootPath(session.projectId);
    };

    terminalServiceInstance = new InteractiveTerminalService({
      onData: (payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("terminal:data", payload);
        }
        lanWebUiServer?.broadcastTerminalEvent({
          type: "terminal_data",
          id: payload.id,
          chunk: payload.chunk,
          seq: payload.seq,
        });
        lanWebUiServer?.broadcastControlPlaneEvent("terminal:data", payload);
      },
      onExit: (payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("terminal:exit", payload);
        }
        lanWebUiServer?.broadcastTerminalEvent({
          type: "terminal_exit",
          id: payload.id,
          exitCode: payload.exitCode,
        });
        lanWebUiServer?.broadcastControlPlaneEvent("terminal:exit", payload);
      },
      onPortDetected: (payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("terminal:portDetected", payload);
        }
        lanWebUiServer?.broadcastControlPlaneEvent("terminal:portDetected", payload);
      },
    });

    lanWebUiServer = new LanWebUiServer({
      devicesFilePath: path.join(userDataDir, "data", "lan-paired-devices.json"),
      onPushConfigChanged: async (push) => {
        const curCfg = await activeAgent.getConfig();
        await activeAgent.updateConfig({
          lanWebUi: {
            enabled: curCfg.lanWebUi?.enabled ?? Boolean(lanWebUiServer?.getStatus().running),
            port: curCfg.lanWebUi?.port ?? lanWebUiServer?.getStatus().port ?? 39393,
            allowRemoteFullAccess: curCfg.lanWebUi?.allowRemoteFullAccess ?? false,
            push,
          },
        });
      },
      translateThought: (text, targetLang) =>
        activeThoughtTranslator.translateThought(text, targetLang),
      transcribeVoice: (input) =>
        voiceService.transcribe({
          audioBase64: input.audioBase64,
          mimeType: input.mimeType ?? "audio/wav",
          language: input.language,
          prompt: input.prompt,
        }),
      synthesizeSpeech: (input) => voiceService.synthesizeSpeech(input),
      listSessions: (opts) =>
        activeHost.call("session.list", { includeArchived: Boolean(opts?.includeArchived) }),
      getSessionTranscript: async (sessionId) => {
        const [session, blocks, allPlans, todos, projectPath] = await Promise.all([
          activeHost.call("session.get", { id: sessionId }),
          activeHost.call("transcript.list", { sessionId }),
          activeHost.call("plan.list", { sessionId }).catch(() => []),
          activeHost.call("todo.list", { sessionId }).catch(() => []),
          resolveSessionProjectPath(sessionId),
        ]);
        activeAgent.approveToolImagesFromBlocks(blocks, projectPath);
        const activeIds = new Set(activeAgent.listActiveSessionIds());
        return {
          session,
          blocks,
          pendingPermissions: activeAgent.getPendingPermissionsForSession(sessionId),
          pendingAsks: activeAgent.getPendingAsksForSession(sessionId),
          pendingPlans: allPlans.filter((p) => p.status === "pending"),
          plans: allPlans,
          queuedPrompts: activeAgent.getQueuedPromptsForSession(sessionId),
          todos,
          isRunning: activeIds.has(sessionId),
        };
      },
      sendPrompt: (sessionId, text, attachments) =>
        activeAgent.sendPrompt({
          sessionId,
          text,
          ...(attachments && attachments.length > 0 ? { attachments } : {}),
        }),
      saveRemoteAttachment: async ({ name, mimeType, bytes, type }) => {
        void pruneRemoteAttachmentsDir(remoteAttachmentsDir).catch(() => {});
        const dir = remoteAttachmentsDir;
        await fs.promises.mkdir(dir, { recursive: true });
        const extFromName = path
          .extname(name)
          .replace(/[^a-zA-Z0-9.]/g, "")
          .slice(0, 12);
        const ext =
          extFromName ||
          (mimeType.includes("png")
            ? ".png"
            : mimeType.includes("webp")
              ? ".webp"
              : mimeType.includes("jpeg") || mimeType.includes("jpg")
                ? ".jpg"
                : mimeType.includes("pdf")
                  ? ".pdf"
                  : ".txt");
        const base =
          path
            .basename(name, path.extname(name))
            .replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, "_")
            .slice(0, 40) || "attachment";
        const filePath = path.join(
          dir,
          `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${base}${ext}`,
        );
        await fs.promises.writeFile(filePath, bytes);
        return {
          name: `${base}${ext}`,
          path: filePath,
          mimeType,
          type,
        };
      },
      deleteRemoteAttachment: async (filePath) => {
        if (!filePath) return;
        const resolvedDir = path.resolve(remoteAttachmentsDir);
        const resolvedFile = path.resolve(filePath);
        const rel = path.relative(resolvedDir, resolvedFile);
        if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
          return;
        }
        await fs.promises.unlink(resolvedFile).catch(() => {});
      },
      getQuotaStatus: async (opts) => {
        if (opts?.force) {
          await activeAgent.fetchOfficialQuota({ force: true }).catch(() => {});
        }
        const status = await activeAgent.getQuotaStatus();
        if (!status.officialQuota && !opts?.force) {
          await activeAgent.fetchOfficialQuota({ force: false }).catch(() => {});
          return activeAgent.getQuotaStatus();
        }
        return status;
      },
      cancelTurn: (sessionId) => activeAgent.cancelTurn(sessionId),
      respondPermission: (input) => activeAgent.respondPermission(input),
      respondAsk: (input) => activeAgent.respondAsk(input),
      listProjects: () => activeHost.call("project.list", { includeArchived: false }),
      listModels: async () => {
        const latestCfg = await activeAgent.getConfig();
        const mergedBackends = mergeBackendConfigs(latestCfg.agentBackends);
        const backendModels: Record<string, ModelOption[]> = {};
        for (const b of mergedBackends) {
          backendModels[b.id] = resolveBackendModelCatalog({
            backendId: b.id,
            backendKind: b.kind,
            agyModels: latestCfg.cachedModels ?? [],
            cachedBackendModels: latestCfg.cachedBackendModels ?? {},
            customModels: b.customModels,
            learnedOptions: latestCfg.learnedBackendModelOptions?.[b.id],
          });
        }
        return {
          models: latestCfg.cachedModels ?? [],
          backendModels,
          defaultModelId: latestCfg.defaultModelId ?? null,
          defaultThoughtLevel: latestCfg.defaultThoughtLevel ?? null,
          orchestratorSettings: latestCfg.orchestratorSettings,
          sessionOrchestratorOverrides: latestCfg.sessionOrchestratorOverrides ?? {},
          cliModelLabels: latestCfg.cachedCliModelLabels ?? [],
          backends: mergedBackends.map((b) => ({
            id: b.id,
            kind: b.kind,
            label: b.label,
            enabled: b.enabled !== false,
          })),
        };
      },
      updateOrchestratorSettings: async (input) => {
        const latestCfg = await activeAgent.getConfig();
        const knownBackendIds = new Set(
          mergeBackendConfigs(latestCfg.agentBackends).map((b) => b.id),
        );
        const assertKnownBackendId = (id: string | null | undefined, field: string) => {
          const trimmed = id?.trim();
          if (trimmed && !knownBackendIds.has(trimmed)) {
            throw Object.assign(new Error(`Unknown ${field}: ${trimmed}`), {
              statusCode: 400,
            });
          }
        };
        const nextOrchestrator = input.orchestratorSettings
          ? {
              ...latestCfg.orchestratorSettings,
              ...input.orchestratorSettings,
            }
          : latestCfg.orchestratorSettings;
        assertKnownBackendId(nextOrchestrator.plannerBackendId, "plannerBackendId");
        assertKnownBackendId(nextOrchestrator.executorBackendId, "executorBackendId");
        let nextOverrides = latestCfg.sessionOrchestratorOverrides ?? {};
        if (input.sessionId && input.sessionOverride !== undefined) {
          if (input.sessionOverride === null) {
            const copy = { ...nextOverrides };
            delete copy[input.sessionId];
            nextOverrides = copy;
          } else {
            const prevOv = nextOverrides[input.sessionId];
            const effectivePlannerBackendId =
              input.sessionOverride.plannerBackendId !== undefined
                ? input.sessionOverride.plannerBackendId
                : (prevOv?.plannerBackendId ?? null);
            assertKnownBackendId(effectivePlannerBackendId, "sessionOverride.plannerBackendId");
            const nextPlannerModelId = input.sessionOverride.plannerModelId ?? null;
            const nextPlannerThoughtLevel = input.sessionOverride.plannerThoughtLevel ?? null;
            if (!effectivePlannerBackendId && !nextPlannerModelId && !nextPlannerThoughtLevel) {
              const copy = { ...nextOverrides };
              delete copy[input.sessionId];
              nextOverrides = copy;
            } else {
              const existingSession = await activeHost
                .call("session.get", { id: input.sessionId })
                .catch(() => null);
              if (!existingSession) {
                throw Object.assign(new Error(`Session not found: ${input.sessionId}`), {
                  statusCode: 404,
                });
              }
              nextOverrides = {
                ...nextOverrides,
                [input.sessionId]: {
                  ...(effectivePlannerBackendId
                    ? { plannerBackendId: effectivePlannerBackendId }
                    : {}),
                  plannerModelId: nextPlannerModelId,
                  plannerThoughtLevel: nextPlannerThoughtLevel,
                },
              };
            }
          }
        }
        const updated = await activeAgent.updateConfig({
          orchestratorSettings: nextOrchestrator,
          sessionOrchestratorOverrides: nextOverrides,
        });
        return {
          orchestratorSettings: updated.orchestratorSettings,
          sessionOrchestratorOverrides: updated.sessionOrchestratorOverrides ?? {},
        };
      },
      createSession: async (input) => {
        const created = await activeHost.call("session.create", input);
        void activeAgent.prewarm().catch(() => {});
        emitEvent({ type: "sessions_updated", sessionId: created.id });
        void refreshTray();
        return created;
      },
      updateSession: async (input) => {
        const normalized =
          input.title !== undefined ? { ...input, titleSource: "user" as const } : input;
        const updated = await activeHost.call("session.update", normalized);
        emitEvent({ type: "sessions_updated", sessionId: updated.id });
        void refreshTray();
        return updated;
      },
      deleteSession: async (sessionId) => {
        await activeAgent.closeSession(sessionId);
        await activeHost.call("session.delete", { id: sessionId });
        emitEvent({ type: "sessions_updated", sessionId });
        void refreshTray();
      },
      forkSession: async (sessionId, title) => {
        const forked = await activeHost.call(
          "session.fork",
          title ? { id: sessionId, title } : { id: sessionId },
        );
        emitEvent({ type: "sessions_updated", sessionId: forked.id });
        void refreshTray();
        return forked;
      },
      switchSessionBackend: (input) => activeAgent.switchSessionBackend(input),
      resolvePlan: (input) => activeAgent.resolvePlan(input),
      getSessionDiff: async (sessionId) => {
        const projectPath = await resolveSessionProjectPath(sessionId);
        if (!projectPath) {
          return {
            status: { isGitRepo: false, branch: null, dirtyCount: 0 },
            entries: [],
            projectPath: null,
          };
        }
        const [status, entries] = await Promise.all([
          activeHost
            .call("review.status", { projectPath })
            .catch(() => ({ isGitRepo: false, branch: null, dirtyCount: 0 })),
          activeHost.call("review.workingTreeDiff", { projectPath }).catch(() => []),
        ]);
        return { status, entries, projectPath };
      },
      getQueuedPrompts: (sessionId) => activeAgent.getQueuedPromptsForSession(sessionId),
      removeQueuedPrompt: (sessionId, itemId) => activeAgent.removeQueuedPrompt(sessionId, itemId),
      steerQueuedPrompt: (sessionId, itemId) => activeAgent.steerQueuedPrompt(sessionId, itemId),
      searchSessionFiles: async (sessionId, query, limit) => {
        const projectPath = await resolveSessionProjectPath(sessionId);
        if (!projectPath) {
          return { projectPath: null, files: [] };
        }
        const files = await activeHost
          .call("files.searchNames", { projectPath, query, limit })
          .catch(() => []);
        return { projectPath, files };
      },
      listSessionSkills: async (sessionId) => {
        const projectPath = await resolveSessionProjectPath(sessionId);
        const allSkills = await extensions.listSkills(projectPath).catch(() => []);
        return allSkills
          .filter((s) => s.enabled)
          .map((s) => ({
            id: s.key,
            name: s.name,
            description: s.description,
            scope: s.scope,
            slug: path.basename(path.dirname(s.filePath)) || s.key,
          }));
      },
      compactSession: (sessionId, options) => activeAgent.compactSession(sessionId, options),
      listSessionSnapshots: (sessionId) =>
        activeHost.call("review.listTurnSnapshots", { sessionId }).catch(() => []),
      rollbackSessionTurn: async (sessionId, turnId) => {
        const snapshots = await activeHost
          .call("review.listTurnSnapshots", { sessionId })
          .catch(() => []);
        if (!snapshots.some((snap) => snap.turnId === turnId)) {
          throw new Error("Snapshot turn does not belong to this session");
        }
        const projectPath = await resolveSessionProjectPath(sessionId);
        if (!projectPath) {
          return {
            ok: false,
            reason: "Session is not bound to a workspace",
            rolledBackPaths: [],
          };
        }
        return activeHost.call("review.rollbackTurn", { projectPath, turnId });
      },
      listSessionTodos: (sessionId) => activeHost.call("todo.list", { sessionId }).catch(() => []),
      listSessionFileTree: async (sessionId, relDir, maxDepth) => {
        const projectPath = await resolveSessionProjectPath(sessionId);
        if (!projectPath) {
          return { projectPath: null, entries: [] };
        }
        const entries = await activeHost.call("files.listTree", {
          projectPath,
          relDir: relDir || undefined,
          maxDepth,
        });
        return { projectPath, entries };
      },
      readSessionFile: async (sessionId, relPath) => {
        const projectPath = await resolveSessionProjectPath(sessionId);
        if (!projectPath) {
          throw new Error("Session is not bound to a workspace");
        }
        return activeHost.call("files.readText", { projectPath, relPath });
      },
      readSessionImage: async (sessionId, rawPath) => {
        const sess = await activeHost.call("session.get", { id: sessionId }).catch(() => null);
        if (!sess) {
          throw Object.assign(new Error(`Session not found: ${sessionId}`), { statusCode: 404 });
        }
        const [projectPath, projects] = await Promise.all([
          resolveSessionProjectPath(sessionId),
          activeHost.call("project.list", { includeArchived: true }).catch(() => []),
        ]);
        const projectRoots = projects.flatMap((p) => [p.rootPath, ...p.roots.map((r) => r.path)]);
        const resolved = resolveLocalImageToDataUrl(rawPath, {
          workspacePath: projectPath ?? null,
          allowedRoots: [
            path.join(userDataDir, "browser-screenshots"),
            path.join(userDataDir, "pasted-images"),
            path.join(userDataDir, "profiles"),
            remoteAttachmentsDir,
            ...projectRoots,
          ],
          approvedFiles: activeAgent.getApprovedToolImagePaths(),
          maxBytes: 10 * 1024 * 1024,
        });
        if (!resolved.ok || !resolved.dataUrl) {
          return { ok: false, error: resolved.error || "Image not found or outside allowed scope" };
        }
        const mimeMatch = /^data:([^;]+);base64,/i.exec(resolved.dataUrl);
        return {
          ok: true,
          dataUrl: resolved.dataUrl,
          mimeType: mimeMatch?.[1] ?? "image/png",
          fileName: path.basename(resolved.resolvedPath || rawPath),
        };
      },
      listBgProcesses: async (sessionId, options) => {
        if (options?.all) {
          return activeHost.call("bg.list", {}).catch(() => []);
        }
        const sessionProcs = await activeHost.call("bg.list", { sessionId }).catch(() => []);
        if (sessionProcs.length > 0) {
          return sessionProcs;
        }
        const allProcs = await activeHost.call("bg.list", {}).catch(() => []);
        return allProcs.filter((p) => p.status === "running");
      },
      getBgProcessOutput: (id) => activeHost.call("bg.getOutput", { id }),
      stopBgProcess: (id) => activeHost.call("bg.stop", { id }),
      probeProjectWorktree: async (projectId) => {
        const projectPath = await resolveProjectRootPath(projectId);
        if (!projectPath) return null;
        return activeHost.call("worktree.probe", { projectPath });
      },
      createWorktreeSession: async (input) => {
        const projectPath = await resolveProjectRootPath(input.projectId);
        if (!projectPath) {
          throw new Error("Project not found");
        }
        const created = await activeHost.call("worktree.create", {
          projectId: input.projectId,
          projectPath,
          sessionTitle: input.title,
          baseBranch: input.baseBranch ?? null,
          mode: input.mode,
          permissionMode: input.permissionMode,
          modelId: input.modelId,
          thoughtLevel: input.thoughtLevel,
        });
        if (created.session.worktreePath) {
          await runWorktreeSetup({
            projectPath,
            worktreePath: created.session.worktreePath,
            branch: created.session.worktreeBranch,
            onLog: (level, msg) => diagnosticsLogger.log("main", level, msg),
          }).catch(() => null);
        }
        void activeAgent.prewarm().catch(() => {});
        emitEvent({ type: "sessions_updated", sessionId: created.session.id });
        void refreshTray();
        return created.session;
      },
      commitSessionChanges: async (sessionId, input) => {
        const projectPath = await resolveSessionProjectPath(sessionId);
        if (!projectPath) {
          return { ok: false, error: "Session is not bound to a workspace" };
        }
        return activeHost.call("review.commit", {
          projectPath,
          message: input.message,
          ...(input.relPaths && input.relPaths.length > 0 ? { relPaths: input.relPaths } : {}),
        });
      },
      listPreviewTargets: async (sessionId) => {
        const targets: RemotePreviewTarget[] = [];
        const seen = new Set<string>();
        const lanServerPort = lanWebUiServer?.getStatus().port ?? null;

        const addTarget = (target: RemotePreviewTarget) => {
          if (
            !Number.isInteger(target.port) ||
            target.port < 1024 ||
            target.port > 65535 ||
            (lanServerPort !== null && target.port === lanServerPort)
          ) {
            return;
          }
          const normalizedPath = target.path.startsWith("/") ? target.path : `/${target.path}`;
          const key = `${target.port}:${normalizedPath}`;
          if (seen.has(key)) return;
          seen.add(key);
          targets.push({ ...target, path: normalizedPath });
        };

        const previewState = activePreviewManager?.getState();
        for (const tab of previewState?.tabs ?? []) {
          if (!tab.url) continue;
          try {
            const parsed = new URL(tab.url);
            if (parsed.protocol !== "http:") continue;
            const host = parsed.hostname.toLowerCase();
            if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1") continue;
            const port = parsed.port ? Number.parseInt(parsed.port, 10) : 80;
            if (!Number.isInteger(port) || port < 1024 || port > 65535) continue;
            const targetPath = `${parsed.pathname || "/"}${parsed.search || ""}`;
            addTarget({
              id: `tab:${tab.tabId}`,
              title: tab.title?.trim() || `localhost:${port}`,
              url: `http://127.0.0.1:${port}${targetPath}`,
              port,
              path: targetPath,
              source: "preview_tab",
            });
          } catch {
            // Ignore non-URL tabs
          }
        }

        const allProcs = await activeHost.call("bg.list", {}).catch(() => []);
        const runningProcs = allProcs
          .filter((p) => p.status === "running")
          .sort((a, b) => {
            const aMine = a.sessionId === sessionId ? 0 : 1;
            const bMine = b.sessionId === sessionId ? 0 : 1;
            if (aMine !== bMine) return aMine - bMine;
            return b.startedAt - a.startedAt;
          })
          .slice(0, 12);

        const outputs = await Promise.all(
          runningProcs.map(async (proc) => {
            const out = await activeHost
              .call("bg.getOutput", { id: proc.id })
              .catch(() => ({ output: "", truncated: false }));
            return { proc, output: out.output ?? "" };
          }),
        );

        const localUrlRe = /https?:\/\/(localhost|127\.0\.0\.1):(\d{2,5})(\/[^\s"'<>)\]`]*)?/gi;
        for (const { proc, output } of outputs) {
          if (!output) continue;
          const tail = output.length > 32_000 ? output.slice(-32_000) : output;
          let match: RegExpExecArray | null = localUrlRe.exec(tail);
          while (match !== null) {
            const port = Number.parseInt(match[2] ?? "", 10);
            const rawPath = (match[3] ?? "/").replace(/[.,;!?]+$/, "") || "/";
            if (Number.isInteger(port) && port >= 1024 && port <= 65535) {
              addTarget({
                id: `bg:${proc.id}:${port}`,
                title: proc.command.trim().slice(0, 48) || `localhost:${port}`,
                url: `http://127.0.0.1:${port}${rawPath}`,
                port,
                path: rawPath,
                source: "bg_process",
              });
            }
            match = localUrlRe.exec(tail);
          }
          localUrlRe.lastIndex = 0;
        }

        for (const detected of terminalServiceInstance?.listDetectedPorts() ?? []) {
          try {
            const parsed = new URL(detected.url);
            const rawPath = `${parsed.pathname || "/"}${parsed.search || ""}`;
            addTarget({
              id: `term:${detected.terminalId}:${detected.port}`,
              title: `Terminal :${detected.port}`,
              url: detected.url,
              port: detected.port,
              path: rawPath,
              source: "bg_process",
            });
          } catch {
            // ignore malformed url
          }
        }

        return targets;
      },
      readVisualRender: (visualId) => visualRenderStore.readVisualRender(visualId),
      getAllPendingApprovals: async () => {
        const sessions = await activeHost.call("session.list", { includeArchived: false });
        const permissions = sessions.flatMap((s) =>
          activeAgent.getPendingPermissionsForSession(s.id),
        );
        const asks = sessions.flatMap((s) => activeAgent.getPendingAsksForSession(s.id));
        const planLists = await Promise.all(
          sessions.map((s) =>
            activeHost
              .call("plan.list", { sessionId: s.id })
              .then((list) => list.filter((p) => p.status === "pending"))
              .catch(() => []),
          ),
        );
        const plans = planLists.flat();
        return { permissions, asks, plans };
      },
      getComputerPolicy: () => computerUse.getPolicyState(),
      grantComputerLease: async (input) => {
        const current = await computerUse.getPolicyState();
        if (!current.enabled) {
          throw new Error(
            "Computer Use is disabled in Desktop Settings. Enable it on the desktop first.",
          );
        }
        await computerUse.requestGrant({
          sessionId: input?.sessionId ?? null,
          maxSteps: input?.maxSteps,
          ttlSeconds: input?.ttlSeconds,
        });
        return await computerUse.getPolicyState();
      },
      emergencyStopComputer: () => computerUse.emergencyStop("remote_emergency_stop"),
      getComputerEmergencyShortcut: () => computerUse.getEmergencyShortcutLabel(),
      listTerminals: () => terminalServiceInstance?.list() ?? [],
      createTerminal: (input) => {
        if (!terminalServiceInstance) {
          throw new Error("Terminal service not ready");
        }
        return terminalServiceInstance.create(input ?? os.homedir());
      },
      getTerminalBuffer: (id, options) =>
        terminalServiceInstance?.getBuffer(id, options) ?? {
          ok: false,
          buffer: "",
          delta: "",
          reset: true,
          seq: 0,
          running: false,
          exitCode: null,
        },
      getTerminalOutput: (id, options) =>
        terminalServiceInstance?.getBuffer(id, options) ?? {
          ok: false,
          buffer: "",
          delta: "",
          reset: true,
          seq: 0,
          running: false,
          exitCode: null,
        },
      writeTerminal: (id, input, options) =>
        (options?.raw
          ? terminalServiceInstance?.writeRaw(id, input)
          : terminalServiceInstance?.write(id, input)) ?? {
          ok: false,
          error: "Terminal service not ready",
        },
      writeRawTerminal: (id, rawData) =>
        terminalServiceInstance?.writeRaw(id, rawData) ?? {
          ok: false,
          error: "Terminal service not ready",
        },
      renameTerminal: (id, title) => terminalServiceInstance?.rename(id, title) ?? { ok: false },
      interruptTerminal: (id) => terminalServiceInstance?.interrupt(id) ?? { ok: false },
      clearTerminalBuffer: (id) => {
        terminalServiceInstance?.clearBuffer(id);
      },
      closeTerminal: (id) => {
        terminalServiceInstance?.close(id);
      },
      onAudit: (action, summary, detail, severity) => {
        void activeHost
          .call("audit.record", {
            category: "lan",
            action,
            summary,
            detail: detail ?? {},
            severity: severity ?? "info",
          })
          .catch(() => {});
      },
    });

    launcherService = new LauncherService({
      onExecuteAction: (action: LauncherAction) => {
        if (action.kind === "launch_local_app") {
          void localApps.launchApp(action.appId).catch(() => {});
          return;
        }
        showAndFocusMainWindow();
        emitEvent({ type: "launcher_action", action });
      },
    });

    const startedHeadless = parseHeadlessCliFlag(process.argv);
    autostartServiceInstance = new AutostartService({
      electronApp: app,
    });

    const onRespondCloseRequest = async (input: {
      action: "tray" | "daemon" | "quit" | "cancel";
      remember?: boolean;
      behavior?: CloseBehavior;
    }) => {
      if (
        input.remember &&
        (input.action === "tray" || input.action === "daemon" || input.action === "quit")
      ) {
        await agentBridge?.updateConfig({ closeBehavior: input.behavior ?? input.action });
      }
      if (input.action === "tray") {
        mainWindow?.hide();
      } else if (input.action === "daemon") {
        await daemonRuntimeInstance?.enterDaemonMode();
      } else if (input.action === "quit") {
        isForceQuitting = true;
        app.quit();
      }
    };

    const attachMainWindow = (
      themeOverride?: "dark" | "light" | "system",
      prismPaletteOverride?: PrismPalette,
      savedBoundsOverride?: import("@agy-desktop/shared").WindowBounds | null,
    ) => {
      const win = createMainWindow(themeOverride ?? "dark", {
        prismPalette: prismPaletteOverride ?? "default",
        savedBounds: savedBoundsOverride ?? null,
        onBoundsChange: (bounds) => {
          void agentBridge?.updateConfig({ windowBounds: bounds }).catch(() => {});
        },
      });
      win.on("close", (ev) => {
        if (isForceQuitting) return;
        // Allow programmatic window destroy when transitioning into headless daemon mode
        if (daemonRuntimeInstance?.isDaemonModeActive()) return;
        ev.preventDefault();
        void (async () => {
          const latest = await agentBridge?.getConfig().catch(() => null);
          const behavior: CloseBehavior = latest?.closeBehavior ?? "ask";
          if (behavior === "tray") {
            win.hide();
          } else if (behavior === "daemon") {
            await daemonRuntimeInstance?.enterDaemonMode();
          } else if (behavior === "quit") {
            isForceQuitting = true;
            app.quit();
          } else {
            emitEvent({ type: "close_requested" });
          }
        })();
      });
      win.on("closed", () => {
        if (mainWindow === win) {
          mainWindow = null;
        }
      });
      return win;
    };

    wakeMainWindowFn = async () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        return;
      }
      const latest = await agentBridge?.getConfig().catch(() => null);
      mainWindow = attachMainWindow(
        latest?.theme ?? "dark",
        latest?.prismPalette ?? "default",
        latest?.windowBounds ?? null,
      );
      mainWindow.show();
      mainWindow.focus();
    };

    daemonRuntimeInstance = new DaemonRuntimeController({
      startedHeadless,
      hooks: {
        hasLiveMainWindow: () => Boolean(mainWindow && !mainWindow.isDestroyed()),
        destroyMainWindowForDaemon: () => {
          try {
            previewManager?.destroy();
          } catch {
            // ignore
          }
          if (mainWindow && !mainWindow.isDestroyed()) {
            const targetWin = mainWindow;
            mainWindow = null;
            targetWin.destroy();
          }
        },
        ensureMainWindowVisible: async () => {
          await wakeMainWindowFn?.();
        },
        getRelayConnected: () => relayClientInstance?.getStatus().status === "connected",
        getLanRunning: () => Boolean(lanWebUiServer?.getStatus().running),
        getActiveSessionCount: () => agentBridge?.listActiveSessionIds().length ?? 0,
        getAutostartStatus: () =>
          autostartServiceInstance?.getStatus() ?? {
            supported: false,
            enabled: false,
            headless: true,
            platform: process.platform,
          },
        onStateChanged: () => {
          void refreshTray();
        },
      },
    });

    const remoteControlPlaneProxy = new RemoteControlPlaneProxy({
      secrets,
      getWindow: () => mainWindow,
      diagnosticsLogger,
    });
    const ipcHandles = registerIpcHandlers({
      getWindow: () => mainWindow,
      host: hostClient,
      agent: agentBridge,
      extensions,
      scheduler: schedulerService,
      orchestrator,
      preview: previewManager,
      launcher: launcherService,
      localApps,
      power: powerService,
      vaultSync,
      secrets,
      lanWebUi: lanWebUiServer,
      relayClient: (relayClientInstance = new RelayTunnelClient({
        stateFilePath: path.join(userDataDir, "data", "relay-client.json"),
        secrets,
        desktopVersion: app.getVersion(),
        ensureLocalBackend: async () => {
          if (!lanWebUiServer) {
            throw new Error("LAN WebUI server is not initialized");
          }
          const existing = lanWebUiServer.getRelayBridgeCredentials();
          if (existing) return existing;
          const currentCfg = await agentBridge?.getConfig().catch(() => null);
          await lanWebUiServer.start(currentCfg?.lanWebUi?.port ?? 39393);
          const started = lanWebUiServer.getRelayBridgeCredentials();
          if (!started) {
            throw new Error("Failed to obtain local LAN WebUI bridge credentials");
          }
          return started;
        },
        onLog: (level, message) => diagnosticsLogger.log("main", level, message),
      })),
      voiceService,
      remoteSsh,
      computerUse,
      teamCoordination,
      visualRenderStore,
      diagnosticsLogger,
      terminalService: terminalServiceInstance,
      daemonRuntime: daemonRuntimeInstance,
      autostartService: autostartServiceInstance,
      remoteControlPlaneProxy,
      applyWindowTheme: (_win, theme, prismPalette) => {
        applyWindowTheme(mainWindow, theme, prismPalette);
      },
      exportSessionBinary: async (session, blocks, format, outPath) => {
        const html = buildSessionExportHtml(session, blocks);
        await exportSessionHtmlToBinary(html, format, outPath);
      },
      thoughtTranslator: activeThoughtTranslator,
      defaultDataDir: defaultUserDataDir,
      activeDataDir: userDataDir,
      onRespondCloseRequest,
      onRefreshTray: refreshTray,
      onSyncTaskbarBadge: syncTaskbarBadge,
      onNotify: (input) => {
        void notificationService.notify(input);
      },
    });
    bindDesktopControlPlaneIpc({
      router: ipcHandles.router,
      remoteControlPlaneProxy,
      onDispose: ipcHandles.dispose,
    });
    lanWebUiServer.setControlPlaneRouter(ipcHandles.router);
    stopIssueTriggerService = ipcHandles.stopIssueTriggers;

    // Wait only for config + MCP port binding in parallel before proxy/prewarm & window creation
    const [cfg] = await Promise.all([agentBridge.getConfig().catch(() => null), mcpStartPromise]);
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
    void agentBridge.prewarm().catch(() => {});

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
      schedulerService?.start();
      ipcHandles.startIssueTriggers();
      trayService?.init(cfg?.locale ?? "zh-CN");
      void refreshTray();
      void syncTaskbarBadge();
      void computerUseHydratePromise;

      if (cfg?.lanWebUi?.allowRemoteFullAccess !== undefined) {
        lanWebUiServer?.setAllowRemoteFullAccess(Boolean(cfg.lanWebUi.allowRemoteFullAccess), {
          audit: false,
        });
      }
      if (cfg?.lanWebUi?.push) {
        try {
          lanWebUiServer?.setPushConfig(cfg.lanWebUi.push, { audit: false });
        } catch (err) {
          diagnosticsLogger.log(
            "main",
            "warn",
            `Failed to apply saved Bark push config: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      if (cfg?.lanWebUi?.enabled) {
        void lanWebUiServer?.start(cfg.lanWebUi.port).catch((err) => {
          diagnosticsLogger.log(
            "main",
            "warn",
            `Failed to auto-start LAN WebUI: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      }
      void relayClientInstance?.autoConnectIfConfigured();

      powerService?.apply({
        keepAwake: cfg?.keepAwake ?? false,
        preventScreenSleep: cfg?.preventScreenSleep ?? false,
      });
      launcherService?.registerShortcut(cfg?.keybindings?.launcher);
    };

    if (startedHeadless) {
      diagnosticsLogger.log(
        "main",
        "info",
        "Started AGY Desktop in --headless daemon mode (no BrowserWindow created).",
      );
      startDeferredServices();
    } else {
      mainWindow = attachMainWindow(
        cfg?.theme ?? "dark",
        cfg?.prismPalette ?? "default",
        cfg?.windowBounds ?? null,
      );
      mainWindow.once("ready-to-show", () => {
        setImmediate(startDeferredServices);
      });
      deferredBootFallback = setTimeout(startDeferredServices, 1_500);
      deferredBootFallback.unref?.();
    }

    app.on("activate", () => {
      if (daemonRuntimeInstance) {
        void daemonRuntimeInstance.wakeMainWindow().catch(() => {});
      } else {
        showAndFocusMainWindow();
      }
    });
  })
  .catch((err) => {
    console.error("[main] Fatal startup error:", err);
    app.quit();
  });

let shuttingDown = false;
app.on("before-quit", (event) => {
  if (!gotSingleInstanceLock) return;
  isForceQuitting = true;
  if (shuttingDown) return;
  shuttingDown = true;
  event.preventDefault();
  void (async () => {
    const safeRun = async (fn: () => unknown) => {
      try {
        await fn();
      } catch (err) {
        console.error("[main] Shutdown step failed:", err);
      }
    };
    try {
      await safeRun(() => schedulerService?.stop());
      await safeRun(() => stopIssueTriggerService?.());
      // Shut down agentBridge BEFORE HTTP servers so agy acp keep-alive sockets close first
      await safeRun(() => agentBridge?.shutdown());
      await safeRun(() => builtInBrowserMcp?.stop());
      await safeRun(() => relayClientInstance?.dispose());
      await safeRun(() => lanWebUiServer?.stop());
      await safeRun(() => previewManager?.destroy());
      await safeRun(() => launcherService?.destroy());
      await safeRun(() => trayService?.destroy());
      await safeRun(() => powerService?.dispose());
      await safeRun(() => voiceServiceInstance?.dispose());
      await safeRun(() => thoughtTranslatorInstance?.flushCacheToDisk());
      await safeRun(() => secretsInstance?.flush());
      await safeRun(() => hostClient?.stop());
    } finally {
      app.exit(0);
    }
  })();
});

app.on("window-all-closed", () => {
  if (daemonRuntimeInstance?.shouldPreventQuitOnAllWindowsClosed(isForceQuitting)) {
    return;
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});
