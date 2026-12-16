import path from "node:path";
import { AgentBridge } from "@agy-desktop/server/agentBridge";
import { BuiltInBrowserMcpServer } from "@agy-desktop/server/builtInBrowserMcp";
import { ComputerUseService } from "@agy-desktop/server/computerUseService";
import type { DiagnosticsLogger } from "@agy-desktop/server/diagnosticsLogger";
import {
  createEnterpriseServices,
  type EnterpriseServicesBundle,
} from "@agy-desktop/server/enterpriseServicesFactory";
import { ExtensionsService } from "@agy-desktop/server/extensionsService";
import { createFleetGovernorService } from "@agy-desktop/server/fleet/createFleetGovernor";
import type { FleetGovernorService } from "@agy-desktop/server/fleet/fleetGovernorService";
import { RustHostClient } from "@agy-desktop/server/hostClient";
import type { LanWebUiServer } from "@agy-desktop/server/lanWebUiServer";
import { LongTermMemoryService } from "@agy-desktop/server/longTermMemoryService";
import { BotDelegationService } from "@agy-desktop/server/memory/botDelegationService";
import {
  createSessionBotKnowledgeHandler,
  resolveSessionKnowledgePaths,
} from "@agy-desktop/server/memory/botKnowledgeService";
import { OrchestratorService } from "@agy-desktop/server/orchestratorService";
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
import { runWorktreeSetup } from "@agy-desktop/server/worktreeSetupService";
import {
  type AcpNormalizedEvent,
  DEFAULT_COMMAND_SANDBOX_CONFIG,
  isCustomOrchestratorModel,
  type LauncherAction,
} from "@agy-desktop/shared";
import { app, net, session } from "electron";
import { AutostartService } from "../autostartService.ts";
import { DesktopAutoUpdateService } from "../autoUpdateService.ts";
import { ComputerUseOverlayHud } from "../computerUseOverlay.ts";
import { LauncherService } from "../launcherService.ts";
import { LocalAppsService } from "../localApps.ts";
import { NotificationService } from "../notificationService.ts";
import { PowerService } from "../powerService.ts";
import { PreviewArtifactRegistry } from "../previewArtifactProtocol.ts";
import { PreviewViewManager } from "../previewView.ts";
import { PREVIEW_SESSION_PARTITION } from "../security.ts";
import { TrayService } from "../trayService.ts";
import { createLanWebUiServer } from "./lanWebUiFactory.ts";
import type { MainRuntimeState } from "./runtimeState.ts";
import { refreshTray, showAndFocusMainWindow, syncTaskbarBadge } from "./windowLifecycle.ts";

export interface AssembledServices {
  hostClient: RustHostClient;
  secrets: SecretStore;
  extensions: ExtensionsService;
  notificationService: NotificationService;
  previewManager: PreviewViewManager;
  visualRenderStore: VisualRenderStore;
  builtInBrowserMcp: BuiltInBrowserMcpServer;
  mcpStartPromise: Promise<unknown>;
  teamCoordination: TeamCoordinationService;
  fleetGovernor: FleetGovernorService;
  disposeFleetGovernor: () => void;
  agentBridge: AgentBridge;
  schedulerService: SchedulerService;
  vaultSync: VaultSyncService;
  orchestrator: OrchestratorService;
  powerService: PowerService;
  trayService: TrayService;
  localApps: LocalAppsService;
  voiceService: VoiceService;
  longTermMemory: LongTermMemoryService;
  remoteSsh: RemoteSshService;
  computerUse: ComputerUseService;
  computerUseHydratePromise: Promise<unknown>;
  thoughtTranslator: ThoughtTranslatorService;
  terminalService: InteractiveTerminalService;
  lanWebUiServer: LanWebUiServer;
  launcherService: LauncherService;
  autostartService: AutostartService;
  enterpriseServices: EnterpriseServicesBundle;
  autoUpdater: DesktopAutoUpdateService;
}

export async function assembleCoreServices(params: {
  state: MainRuntimeState;
  userDataDir: string;
  remoteAttachmentsDir: string;
  dbPath: string;
  diagnosticsLogger: DiagnosticsLogger;
  emitEvent: (event: AcpNormalizedEvent) => void;
}): Promise<AssembledServices> {
  const { state, userDataDir, remoteAttachmentsDir, dbPath, diagnosticsLogger, emitEvent } = params;

  const hostClient = new RustHostClient({
    dbPath,
    onStderr: (text) => {
      diagnosticsLogger.log("host", "warn", text);
    },
  });
  state.hostClient = hostClient;
  hostClient.start();

  const secrets = new SecretStore(userDataDir);
  state.secretsInstance = secrets;
  await secrets.init();
  const extensions = new ExtensionsService({
    userDataDir,
    host: hostClient,
  });

  const onSyncTaskbarBadge = () => syncTaskbarBadge(state);
  const onRefreshTray = () => refreshTray(state);
  const onShowWindow = () => showAndFocusMainWindow(state);

  const notificationService = new NotificationService({
    host: hostClient,
    getWindow: () => state.mainWindow,
    onShowWindow,
    emitEvent,
    userDataDir,
    onUnreadChanged: () => {
      void onSyncTaskbarBadge();
    },
  });

  const previewArtifactRegistry = new PreviewArtifactRegistry(
    path.join(userDataDir, "preview-artifacts"),
    () => [path.join(userDataDir, "profiles"), path.join(userDataDir, "antigravity-acp")],
  );
  previewArtifactRegistry.installOnSession(session.fromPartition(PREVIEW_SESSION_PARTITION));

  const previewManager = new PreviewViewManager(
    () => state.mainWindow,
    (previewState) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send("preview:state", previewState);
      }
    },
    {
      artifactRegistry: previewArtifactRegistry,
      onElementPicked: (element) => {
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          state.mainWindow.webContents.send("preview:elementPicked", element);
        }
      },
      onChoiceSelected: (choice) => {
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          state.mainWindow.webContents.send("preview:choiceSelected", choice);
        }
      },
      onConsoleEntry: (tabId, entry) => {
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          state.mainWindow.webContents.send("preview:consoleEntry", tabId, entry);
        }
      },
    },
  );
  state.previewManager = previewManager;

  const visualRenderStore = new VisualRenderStore(userDataDir);
  const builtInBrowserMcp = new BuiltInBrowserMcpServer({
    browser: previewManager,
    screenshotsDir: path.join(userDataDir, "browser-screenshots"),
    visualRenderStore,
    deferSecondaryTools: true,
    onRevealPreview: () => {
      emitEvent({ type: "open_work_panel", tab: "preview" });
    },
    logger: diagnosticsLogger,
  });
  state.builtInBrowserMcp = builtInBrowserMcp;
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
  const agentBridge = new AgentBridge({
    userDataDir,
    host: hostClient,
    secrets,
    extensions,
    emitEvent,
    onNotify: (input) => {
      void notificationService.notify(input);
    },
    onRunningChanged: () => {
      void onRefreshTray();
    },
    getBuiltInMcpServers: (sessionId) => {
      const server = state.builtInBrowserMcp?.getAcpMcpServerInput(sessionId);
      return server ? [server] : [];
    },
    onRebindPrewarmSession: (fromSessionId, toSessionId) => {
      state.builtInBrowserMcp?.rebindSessionToken(fromSessionId, toSessionId);
    },
    onReleasePrewarmSession: (prewarmSessionId) => {
      state.builtInBrowserMcp?.revokeSessionToken(prewarmSessionId);
    },
    onSessionClosed: (sessionId) => {
      state.builtInBrowserMcp?.revokeSessionToken(sessionId);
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
  state.agentBridge = agentBridge;

  const { fleetGovernor, dispose: disposeFleetGovernor } = createFleetGovernorService({
    host: hostClient,
    agent: agentBridge,
    team: teamCoordination,
    emitEvent,
  });

  const sessionOrchestrationMcp = new SessionOrchestrationMcpService({
    getConfig: () => agentBridge.getConfig(),
    getSession: (id) => hostClient.call("session.get", { id }),
    listSessions: (input) => hostClient.call("session.list", input),
    createSession: (input) => hostClient.call("session.create", input),
    spawnWorkerSession: (input) => hostClient.call("orchestrator.spawnWorker", input),
    updateWorkerStatus: (input) => hostClient.call("orchestrator.updateWorkerStatus", input),
    updateSessionTitle: (id, title) =>
      hostClient.call("session.update", { id, title, titleSource: "user" }),
    listProjects: () => hostClient.call("project.list", { includeArchived: true }),
    listSubagents: (projectPath) => extensions.listSubagents(projectPath),
    createWorktreeSession: async (input) => {
      const res = await hostClient.call("worktree.create", input);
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
    listTranscript: (sessionId) => hostClient.call("transcript.list", { sessionId }),
    sendPrompt: (input) => agentBridge.sendPrompt(input),
    runTurnAndWait: (input, opts) => agentBridge.runTurnAndWait(input, opts),
    cancelTurn: (sessionId) => agentBridge.cancelTurn(sessionId),
    isSessionRunning: (sessionId) => agentBridge.isSessionRunning(sessionId),
    waitForSessionIdle: (sessionId, timeoutMs) =>
      agentBridge.waitForSessionIdle(sessionId, timeoutMs),
    teamCoordination,
    buildRepoMap: (input) => hostClient.call("files.repoMap", input),
    fleetGovernor,
    emitEvent,
  });
  sessionOrchestrationMcpRef = sessionOrchestrationMcp;
  builtInBrowserMcp.setSessionOrchestration(sessionOrchestrationMcp);

  const schedulerService = new SchedulerService({
    host: hostClient,
    agent: agentBridge,
    emitEvent,
    logger: diagnosticsLogger,
  });
  state.schedulerService = schedulerService;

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
    fleetGovernor,
    onWorkerStopped: (workerSessionId) => {
      sessionOrchestrationMcpRef?.markChildSessionCancelled(workerSessionId, "Stopped by user");
    },
    isWorkerTrackedActive: (workerSessionId) =>
      sessionOrchestrationMcpRef?.isChildTaskRunning(workerSessionId) ?? false,
  });

  const powerService = new PowerService();
  state.powerService = powerService;

  const trayService = new TrayService({
    onShowWindow,
    onEnterDaemonMode: () => {
      if (state.daemonRuntimeInstance) {
        void state.daemonRuntimeInstance.enterDaemonMode().catch(() => {});
      }
    },
    onSelectSession: (sessionId) => {
      onShowWindow();
      emitEvent({ type: "navigate_session", sessionId });
    },
    onQuit: () => {
      state.isForceQuitting = true;
      app.quit();
    },
  });
  state.trayService = trayService;

  const localApps = new LocalAppsService();

  const voiceService = new VoiceService({
    secrets,
    getConfig: () => agentBridge.getConfig(),
    userDataDir,
    onModelProgress: (ev) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send("voice:modelProgress", ev);
      }
      state.lanWebUiServer?.broadcastControlPlaneEvent("voice:modelProgress", ev);
    },
  });
  state.voiceServiceInstance = voiceService;

  const remoteSsh = new RemoteSshService({
    host: hostClient,
    secrets,
  });

  const longTermMemory = new LongTermMemoryService({
    host: hostClient,
    secrets,
    getAppConfig: () => agentBridge.getConfig(),
    logger: diagnosticsLogger,
  });
  agentBridge.setLongTermMemoryService(longTermMemory);

  const computerUse = new ComputerUseService({
    host: hostClient,
    settingsFilePath: path.join(userDataDir, "data", "computer-use-settings.json"),
    enableRuntimeOverlays: true,
    createOverlayHud: (hooks) => new ComputerUseOverlayHud(hooks),
  });
  computerUse.onPolicyChanged((ev) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send("computer:policyChanged", ev);
    }
    state.lanWebUiServer?.broadcastComputerPolicyChanged(ev);
    state.lanWebUiServer?.broadcastControlPlaneEvent("computer:policyChanged", ev);
  });
  computerUse.onGrantNeeded((ev) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send("computer:grantNeeded", ev);
    }
    state.lanWebUiServer?.broadcastComputerGrantNeeded(ev);
    state.lanWebUiServer?.broadcastControlPlaneEvent("computer:grantNeeded", ev);
  });
  const computerUseHydratePromise = computerUse.hydratePersistedSettings().catch(() => {});
  hostClient.setOnRespawn(() => {
    void computerUse.hydratePersistedSettings().catch(() => {});
  });

  builtInBrowserMcp.setComputerUse(computerUse);
  builtInBrowserMcp.setRemoteSsh(remoteSsh);
  builtInBrowserMcp.setLongTermMemoryService(longTermMemory);
  builtInBrowserMcp.setBotDelegationService(
    new BotDelegationService({ host: hostClient, agent: agentBridge }),
  );
  builtInBrowserMcp.setBotKnowledgeHandler(
    createSessionBotKnowledgeHandler({
      host: hostClient,
      getConfig: () => agentBridge.getConfig(),
    }),
  );
  builtInBrowserMcp.setOnVisualRendered(({ sessionId, visualRender }) => {
    state.agentBridge?.recordRenderedVisual(sessionId, visualRender);
  });
  builtInBrowserMcp.setOnOrchestratorHandoff((input) => {
    if (!state.agentBridge) {
      return { ok: false, message: "Agent bridge is not initialized." };
    }
    return state.agentBridge.handleOrchestratorHandoff(input);
  });
  builtInBrowserMcp.setSessionAllowedRootsResolver(async (sessionId) => {
    const roots: string[] = [];
    if (sessionId) {
      const sess = await hostClient.call("session.get", { id: sessionId }).catch(() => null);
      if (sess?.worktreePath) roots.push(sess.worktreePath);
      if (sess?.projectId) {
        const projects = await hostClient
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
    const activeIds = agentBridge.listActiveSessionIds();
    if (activeIds.length === 0) return null;
    const nonWorkerParents: string[] = [];
    for (const sid of activeIds) {
      if (sid.startsWith("prewarm:")) continue;
      const sess = await hostClient.call("session.get", { id: sid }).catch(() => null);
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
    const [sess, cfg, cuPolicy, sshHosts, longTermMemoryEnabled] = await Promise.all([
      sessionId
        ? hostClient.call("session.get", { id: sessionId }).catch(() => null)
        : Promise.resolve(null),
      agentBridge.getConfig().catch(() => null),
      computerUse.getPolicyState().catch(() => null),
      remoteSsh.listHosts().catch(() => []),
      longTermMemory.isMcpMemoryEnabledForSession(sessionId).catch(() => false),
    ]);
    const isWorker = Boolean(sess?.parentSessionId);
    const allowedSubagentTools = sessionId ? agentBridge.getActiveSubagentTools(sessionId) : null;
    const effectiveModelId = sess?.modelId ?? cfg?.defaultModelId ?? null;
    const orchestratorHandoffEnabled =
      !isWorker && sess?.mode !== "plan" && isCustomOrchestratorModel(effectiveModelId);
    const { knowledgePaths } = resolveSessionKnowledgePaths(cfg, sess?.botId);
    const botCount = cfg?.longTermMemory?.bots?.length ?? 0;
    return {
      isWorker,
      allowedSubagentTools,
      computerUseEnabled: Boolean(cuPolicy?.enabled),
      hasSshHosts: sshHosts.length > 0,
      orchestratorHandoffEnabled,
      longTermMemoryEnabled,
      botKnowledgeEnabled: knowledgePaths.length > 0,
      botDelegationEnabled: botCount > 1,
    };
  });
  builtInBrowserMcp.setAuditRecorder((input) => {
    void hostClient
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

  const thoughtTranslator = new ThoughtTranslatorService({
    fetcher: (url, init) => net.fetch(url, init),
    cacheFilePath: path.join(userDataDir, "thought-translations-cache.json"),
  });
  state.thoughtTranslatorInstance = thoughtTranslator;

  const terminalService = new InteractiveTerminalService({
    onData: (payload) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send("terminal:data", payload);
      }
      state.lanWebUiServer?.broadcastTerminalEvent({
        type: "terminal_data",
        id: payload.id,
        chunk: payload.chunk,
        seq: payload.seq,
      });
      state.lanWebUiServer?.broadcastControlPlaneEvent("terminal:data", payload);
    },
    onExit: (payload) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send("terminal:exit", payload);
      }
      state.lanWebUiServer?.broadcastTerminalEvent({
        type: "terminal_exit",
        id: payload.id,
        exitCode: payload.exitCode,
      });
      state.lanWebUiServer?.broadcastControlPlaneEvent("terminal:exit", payload);
    },
    onPortDetected: (payload) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send("terminal:portDetected", payload);
      }
      state.lanWebUiServer?.broadcastControlPlaneEvent("terminal:portDetected", payload);
    },
    ptyHost: hostClient,
    getSandboxConfig: async () =>
      (await agentBridge.getConfig()).commandSandbox ?? DEFAULT_COMMAND_SANDBOX_CONFIG,
  });
  state.terminalServiceInstance = terminalService;

  const enterpriseServices = createEnterpriseServices({
    userDataDir,
    secrets,
    agent: agentBridge,
    builtInBrowserMcp,
    onElicitation: (request) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send("mcp:elicitation", request);
      }
      state.lanWebUiServer?.broadcastControlPlaneEvent("mcp:elicitation", request);
    },
  });

  const autoUpdater = new DesktopAutoUpdateService({
    onStatusChanged: (status) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send("updater:status", status);
      }
      state.lanWebUiServer?.broadcastControlPlaneEvent("updater:status", status);
    },
  });

  const lanWebUiServer = createLanWebUiServer({
    state,
    userDataDir,
    remoteAttachmentsDir,
    activeHost: hostClient,
    activeAgent: agentBridge,
    extensions,
    activeThoughtTranslator: thoughtTranslator,
    activePreviewManager: previewManager,
    voiceService,
    visualRenderStore,
    computerUse,
    diagnosticsLogger,
    emitEvent,
    onRefreshTray,
  });
  state.lanWebUiServer = lanWebUiServer;

  const launcherService = new LauncherService({
    onExecuteAction: (action: LauncherAction) => {
      if (action.kind === "launch_local_app") {
        void localApps.launchApp(action.appId).catch(() => {});
        return;
      }
      onShowWindow();
      emitEvent({ type: "launcher_action", action });
    },
  });
  state.launcherService = launcherService;

  const autostartService = new AutostartService({
    electronApp: app,
  });
  state.autostartServiceInstance = autostartService;

  return {
    hostClient,
    secrets,
    extensions,
    notificationService,
    previewManager,
    visualRenderStore,
    builtInBrowserMcp,
    mcpStartPromise,
    teamCoordination,
    fleetGovernor,
    disposeFleetGovernor,
    agentBridge,
    schedulerService,
    vaultSync,
    orchestrator,
    powerService,
    trayService,
    localApps,
    voiceService,
    longTermMemory,
    remoteSsh,
    computerUse,
    computerUseHydratePromise,
    thoughtTranslator,
    terminalService,
    lanWebUiServer,
    launcherService,
    autostartService,
    enterpriseServices,
    autoUpdater,
  };
}
