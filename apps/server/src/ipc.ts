import path from "node:path";
import {
  buildA2aAgentCard,
  buildA2aAgentCatalog,
  type NotificationKind,
  type Session,
} from "@agy-desktop/shared";
import { ModelPricingSyncService } from "./agent/modelPricingSync.ts";
import { wakeAssignedBotForTask } from "./agentBridge/botWakeupService.ts";
import { BotGatewayService } from "./botGatewayService.ts";
import { ControlPlaneRouter } from "./controlPlaneRouter.ts";
import { EventTriggerService } from "./eventTriggerService.ts";
import { createFleetGovernorService } from "./fleet/createFleetGovernor.ts";
import { SwarmBoardService } from "./fleet/swarmBoardService.ts";
import { VisualWorkflowService } from "./fleet/visualWorkflowService.ts";
import { resolveWorkflowNodePermissionMode } from "./fleet/workflowNodePermission.ts";
import {
  assertAllowedWorkspaceRoot,
  cancelAllWorkspaceChecks,
  createGitPullRequest,
  getGitPrStatus,
  runWorkspaceChecks,
} from "./gitDeliveryService.ts";
import { dialog, net } from "./hostPlatform.ts";
import { registerAgentHandlers } from "./ipc/agentHandlers.ts";
import { registerBackendHandlers } from "./ipc/backendHandlers.ts";
import { registerConfigHandlers } from "./ipc/configHandlers.ts";
import {
  assertTrustedIpcSender,
  createTrustedHandler,
  type IpcHandlerContext,
  type RegisterIpcHandlersDeps,
  type StartIssueWorktreeSessionInput,
  type StartIssueWorktreeSessionResult,
} from "./ipc/context.ts";
import { registerEventTriggerHandlers } from "./ipc/eventTriggerHandlers.ts";
import { registerExtensionsHandlers } from "./ipc/extensionsHandlers.ts";
import { registerFileHandlers } from "./ipc/fileHandlers.ts";
import { registerFleetHandlers } from "./ipc/fleetHandlers.ts";
import { registerGitReviewHandlers } from "./ipc/gitReviewHandlers.ts";
import {
  resolveLocalImageToDataUrl,
  revertSingleGitHunk,
  sanitizeGenUiExternalHtml,
  validateWorktreeFolderPath,
} from "./ipc/helpers.ts";
import { registerLongTermMemoryHandlers } from "./ipc/longTermMemoryHandlers.ts";
import { registerOrchestrationHandlers } from "./ipc/orchestrationHandlers.ts";
import { registerProjectHandlers } from "./ipc/projectHandlers.ts";
import { registerRemoteHandlers } from "./ipc/remoteHandlers.ts";
import { registerSecurityAndPricingHandlers } from "./ipc/securityAndPricingHandlers.ts";
import { registerSessionHandlers } from "./ipc/sessionHandlers.ts";
import { registerWorkflowHandlers } from "./ipc/workflowHandlers.ts";
import {
  buildIssueBootstrapPrompt,
  buildIssueBranchSlug,
  IssueTrackerService,
} from "./issueTrackerService.ts";
import { buildTriggeredIssuePrompt, IssueTriggerService } from "./issueTriggerService.ts";
import { McpRugPullGuard } from "./mcpRugPullGuard.ts";
import { LongTermMemoryService } from "./memory/longTermMemoryService.ts";
import { SleepTimeDreamerService } from "./memory/sleepTimeDreamerService.ts";
import { PrAutoFixService } from "./prAutoFixService.ts";
import { ReviewQueueService } from "./reviewQueueService.ts";
import { SecretStore } from "./secrets.ts";
import { InteractiveTerminalService } from "./terminalService.ts";
import { ThoughtTranslatorService } from "./thoughtTranslator.ts";
import { runWorktreeSetup } from "./worktreeSetupService.ts";

export type { RegisterIpcHandlersDeps };
export {
  assertTrustedIpcSender,
  resolveLocalImageToDataUrl,
  revertSingleGitHunk,
  sanitizeGenUiExternalHtml,
  validateWorktreeFolderPath,
};

export function registerIpcHandlers(deps: RegisterIpcHandlersDeps): {
  router: ControlPlaneRouter;
  startIssueTriggers: () => void;
  stopIssueTriggers: () => void;
  dispose: () => void;
} {
  const {
    getWindow,
    host,
    agent,
    extensions,
    scheduler,
    orchestrator,
    preview,
    launcher,
    localApps,
    power,
    vaultSync,
    secrets,
    lanWebUi,
    relayClient,
    voiceService,
    remoteSsh,
    computerUse,
    teamCoordination,
    visualRenderStore,
    diagnosticsLogger,
    defaultDataDir,
    activeDataDir,
    onRespondCloseRequest,
    onRefreshTray,
    onSyncTaskbarBadge,
    onNotify,
  } = deps;

  const mcpRugPullGuard = new McpRugPullGuard(activeDataDir);
  extensions.setMcpRugPullGuard(mcpRugPullGuard);

  // Paperclip-inspired Wake-on-Assignment: automatically wake assigned Bots when a ticket is
  // created/assigned or when all its `blockedBy` dependencies complete.
  teamCoordination.setTaskWakeupHandler((readyTasks, trigger) => {
    for (const readyTask of readyTasks) {
      void wakeAssignedBotForTask(
        {
          host,
          teamCoordination,
          getConfig: () => agent.getConfig(),
          sendPrompt: (p) => agent.sendPrompt(p),
          emitEvent: (ev) => agent.emitSessionsUpdated(ev.sessionId),
        },
        { task: readyTask, trigger },
      ).catch(() => {});
    }
  });

  const prAutoFix = new PrAutoFixService({
    activeDataDir,
    host,
    agent,
    getActiveRunningPaths: () => agent.getActiveWorkspacePaths(),
  });
  prAutoFix.start();

  const botGateway = new BotGatewayService({ activeDataDir, host, agent, secrets });
  botGateway.start();
  lanWebUi.setBotInboundHandler((kind, payload) => botGateway.handleInbound(kind, payload));
  scheduler.setProactiveAlertHandler(async ({ task, botId, botName, summary }) => {
    await botGateway.pushProactiveBotMessage({
      botId,
      title: botName ? `${botName} · ${task.name}` : `Routine · ${task.name}`,
      body: summary,
    });
  });

  const eventTriggers = new EventTriggerService({
    activeDataDir,
    host,
    agent,
    secrets,
    onNotify: onNotify
      ? (title, body, sessionId) => {
          onNotify({
            kind: "scheduled_run",
            title,
            body,
            sessionId: sessionId ?? null,
          });
        }
      : undefined,
    onProactiveAlert: async ({ trigger, botId, botName, summary }) => {
      await botGateway.pushProactiveBotMessage({
        botId,
        title: botName ? `${botName} · ${trigger.name}` : `Event · ${trigger.name}`,
        body: summary,
      });
    },
  });
  eventTriggers.start();
  lanWebUi.setBotWebhookHandler((input) => eventTriggers.handleWebhookRequest(input));
  lanWebUi.setAgentCardHandler(async ({ botId, catalog, baseUrl }) => {
    const cfg = await agent.getConfig().catch(() => null);
    const bots = cfg?.longTermMemory?.bots ?? [];
    if (catalog) {
      return buildA2aAgentCatalog(bots, { baseUrl });
    }
    const targetId = botId?.trim() || cfg?.longTermMemory?.defaultBotId || bots[0]?.id || null;
    const targetBot = targetId ? (bots.find((b) => b.id === targetId) ?? null) : (bots[0] ?? null);
    if (!targetBot) return null;
    return buildA2aAgentCard(targetBot, { baseUrl });
  });

  const collectAllowedHookProjectRoots = async (): Promise<string[]> => {
    const roots = new Set<string>();
    // Fail-closed: never swallow host RPC errors into an empty allowlist
    const [projects, sessions] = await Promise.all([
      host.call("project.list", { includeArchived: true }),
      host.call("session.list", { includeArchived: true }),
    ]);
    for (const p of projects) {
      if (p.rootPath) roots.add(p.rootPath);
      for (const r of p.roots ?? []) {
        if (r.path) roots.add(r.path);
      }
    }
    for (const s of sessions) {
      if (s.worktreePath) roots.add(s.worktreePath);
    }
    return [...roots];
  };

  const resolveVerifiedDeliveryWorkspace = async (projectPath: string): Promise<string> => {
    const allowedRoots = await collectAllowedHookProjectRoots();
    return assertAllowedWorkspaceRoot(projectPath, allowedRoots);
  };

  const recordAudit = (
    category: string,
    action: string,
    summary: string,
    detail: Record<string, unknown> = {},
    severity: "info" | "warn" | "error" = "info",
    sessionId?: string | null,
  ) => {
    void host
      .call("audit.record", {
        category,
        action,
        summary,
        detail,
        severity,
        sessionId: sessionId ?? null,
      })
      .catch(() => {});
  };

  const pickFolderDialog = async (title: string): Promise<string | null> => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ["openDirectory"], title })
      : await dialog.showOpenDialog({ properties: ["openDirectory"], title });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0] ?? null;
  };

  const router = new ControlPlaneRouter({
    onWarning: (msg) => diagnosticsLogger?.log("main", "warn", msg),
  });
  const handleTrusted = createTrustedHandler(router);

  const approvedImageAttachmentPaths = new Set<string>();
  const approvedFileAttachmentPaths = new Set<string>();

  const thoughtTranslator =
    deps.thoughtTranslator ??
    new ThoughtTranslatorService({
      fetcher: (url, init) => net.fetch(url, init),
    });

  const authTerminalExitListeners = new Set<
    (ev: { id: string; exitCode: number | null }) => void
  >();
  const terminalService =
    deps.terminalService ??
    new InteractiveTerminalService({
      onData: (payload) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
          win.webContents.send("terminal:data", payload);
        }
        lanWebUi?.broadcastTerminalEvent({
          type: "terminal_data",
          id: payload.id,
          chunk: payload.chunk,
          seq: payload.seq,
        });
        lanWebUi?.broadcastControlPlaneEvent("terminal:data", payload);
      },
      onExit: (payload) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
          win.webContents.send("terminal:exit", payload);
        }
        lanWebUi?.broadcastTerminalEvent({
          type: "terminal_exit",
          id: payload.id,
          exitCode: payload.exitCode,
        });
        lanWebUi?.broadcastControlPlaneEvent("terminal:exit", payload);
        for (const listener of authTerminalExitListeners) {
          try {
            listener(payload);
          } catch {
            // ignore listener error
          }
        }
      },
      onPortDetected: (payload) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
          win.webContents.send("terminal:portDetected", payload);
        }
        lanWebUi?.broadcastControlPlaneEvent("terminal:portDetected", payload);
      },
    });

  const issueTracker = new IssueTrackerService({ secrets });

  const startIssueWorktreeSession = async (
    input: StartIssueWorktreeSessionInput,
  ): Promise<StartIssueWorktreeSessionResult> => {
    const allowedRoots = await collectAllowedHookProjectRoots();
    const verifiedPath = assertAllowedWorkspaceRoot(input.projectPath, allowedRoots);
    const sessionTitle = `${input.issue.key} ${input.issue.title}`.trim().slice(0, 80);
    let createdSession: Session;
    let worktreeCreated = false;
    let warning: string | undefined;

    if (input.createWorktree !== false) {
      try {
        const wtRes = await host.call("worktree.create", {
          projectId: input.projectId,
          projectPath: verifiedPath,
          sessionTitle,
          branchName: buildIssueBranchSlug(input.issue),
          ...(input.backendId !== undefined ? { backendId: input.backendId } : {}),
          ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
        });
        createdSession = wtRes.session;
        worktreeCreated = Boolean(wtRes.session.worktreePath);
        if (wtRes.session.worktreePath) {
          void runWorktreeSetup({
            projectPath: verifiedPath,
            worktreePath: wtRes.session.worktreePath,
            branch: wtRes.session.worktreeBranch,
            onLog: (level, msg) => diagnosticsLogger?.log("main", level, msg),
          }).catch(() => {});
        }
      } catch (err) {
        warning = `创建隔离 Worktree 失败，已回退为普通会话：${err instanceof Error ? err.message : String(err)}`;
        createdSession = await host.call("session.create", {
          projectId: input.projectId,
          title: sessionTitle,
          ...(input.backendId !== undefined ? { backendId: input.backendId } : {}),
          ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
        });
      }
    } else {
      createdSession = await host.call("session.create", {
        projectId: input.projectId,
        title: sessionTitle,
        ...(input.backendId !== undefined ? { backendId: input.backendId } : {}),
        ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
      });
    }

    const issueRef = {
      provider: input.issue.provider,
      id: input.issue.id,
      ...(typeof input.issue.number === "number" ? { number: input.issue.number } : {}),
      key: input.issue.key,
      title: input.issue.title,
      url: input.issue.url,
    };
    createdSession = await host.call("session.setIssueRef", {
      id: createdSession.id,
      issueRef,
    });

    const promptText = input.promptTemplate?.trim()
      ? buildTriggeredIssuePrompt(input.issue, input.promptTemplate)
      : buildIssueBootstrapPrompt(input.issue);
    if (input.autoSendPrompt !== false) {
      void agent.sendPrompt({ sessionId: createdSession.id, text: promptText }).catch((err) => {
        diagnosticsLogger?.log(
          "main",
          "warn",
          `Issue auto-send prompt failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }
    void onRefreshTray();
    return {
      session: createdSession,
      worktreeCreated,
      promptText,
      ...(warning ? { warning } : {}),
    };
  };

  const issueTriggerService = new IssueTriggerService({
    host,
    issueTracker,
    startIssueWorktreeSession,
    sendPromptToSession: (sessionId, prompt) => agent.sendPrompt({ sessionId, text: prompt }),
    runWorkspaceChecks,
    createPullRequest: createGitPullRequest,
    onNotify: (note) => {
      const mappedKind: NotificationKind =
        note.kind === "warning" || note.kind === "error"
          ? "turn_error"
          : note.kind === "success"
            ? "turn_completed"
            : "info";
      onNotify?.({
        kind: mappedKind,
        title: note.title,
        body: note.body,
        sessionId: note.sessionId ?? null,
        alwaysRecord: true,
      });
    },
    logger: diagnosticsLogger,
  });

  const unsubIssueTriggerTurnFinished = agent.onTurnFinished((ev) => {
    void issueTriggerService.handleSessionTurnFinished(ev).catch((err) => {
      diagnosticsLogger?.log(
        "issue-trigger",
        "error",
        `handleSessionTurnFinished failed for session=${ev.sessionId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  });

  const reviewQueueService = new ReviewQueueService({
    host,
    runWorkspaceChecks,
    createPullRequest: createGitPullRequest,
    getPrStatus: getGitPrStatus,
    sendPromptToSession: (sessionId, prompt) => agent.sendPrompt({ sessionId, text: prompt }),
    hasPendingApprovals: (sessionId) =>
      agent.getPendingPermissionsForSession(sessionId).length > 0 ||
      agent.getPendingAsksForSession(sessionId).length > 0,
    logger: diagnosticsLogger,
  });

  const longTermMemory =
    deps.longTermMemory ??
    new LongTermMemoryService({
      host,
      secrets: secrets ?? new SecretStore(activeDataDir),
      getAppConfig: () => agent.getConfig(),
      logger: diagnosticsLogger,
    });

  const sleepTimeDreamer = new SleepTimeDreamerService({
    host,
    teamCoordination,
    longTermMemory,
    getAppConfig: () => agent.getConfig(),
    hasActiveSessions: () => agent.listActiveSessionIds().length > 0,
  });
  sleepTimeDreamer.start();
  agent.setLongTermMemoryService(longTermMemory);

  const ctx: IpcHandlerContext = {
    deps,
    getWindow,
    host,
    agent,
    extensions,
    scheduler,
    orchestrator,
    preview,
    launcher,
    localApps,
    power,
    vaultSync,
    secrets,
    lanWebUi,
    relayClient,
    voiceService,
    longTermMemory,
    remoteSsh,
    computerUse,
    teamCoordination,
    visualRenderStore,
    costGuardrail: deps.costGuardrail,
    otelExporter: deps.otelExporter,
    mcpOAuth: deps.mcpOAuth,
    mcpInteractiveBridge: deps.mcpInteractiveBridge,
    a2aClient: deps.a2aClient,
    swarmBoard: deps.swarmBoard,
    autoUpdater: deps.autoUpdater,
    openExternalUrl: deps.openExternalUrl,
    diagnosticsLogger,
    defaultDataDir,
    activeDataDir,
    onRespondCloseRequest,
    onRefreshTray,
    onSyncTaskbarBadge,
    onNotify,
    applyWindowTheme: deps.applyWindowTheme,
    exportSessionBinary: deps.exportSessionBinary,
    mcpRugPullGuard,
    prAutoFix,
    botGateway,
    thoughtTranslator,
    terminalService,
    authTerminalExitListeners,
    issueTracker,
    issueTriggerService,
    reviewQueueService,
    sleepTimeDreamer,
    approvedImageAttachmentPaths,
    approvedFileAttachmentPaths,
    handleTrusted,
    collectAllowedHookProjectRoots,
    resolveVerifiedDeliveryWorkspace,
    recordAudit,
    pickFolderDialog,
    startIssueWorktreeSession,
  };

  registerConfigHandlers(ctx);
  registerBackendHandlers(ctx);
  registerProjectHandlers(ctx);
  registerGitReviewHandlers(ctx);
  registerFileHandlers(ctx);
  registerSessionHandlers(ctx);
  registerAgentHandlers(ctx);
  registerOrchestrationHandlers(ctx);
  registerExtensionsHandlers(ctx);
  registerEventTriggerHandlers(ctx, eventTriggers);
  const ownedFleet = deps.fleetGovernor
    ? null
    : createFleetGovernorService({
        host,
        agent,
        team: teamCoordination,
        onExternalCliSettled: (items) => {
          if (items.length === 0) return;
          const summary =
            items.length === 1
              ? `${items[0]?.cliKind ?? "外部 CLI"}（PID ${items[0]?.pid ?? ""}）${items[0]?.reason === "idle" ? "已进入等待回复状态" : "已结束运行"}`
              : `${items.length} 个外部 CLI 会话已完成（${items
                  .slice(0, 3)
                  .map((i) => i.cliKind)
                  .join("、")}）`;
          onNotify?.({
            kind: "turn_completed",
            title: "外部 CLI 状态更新",
            body: summary,
          });
        },
      });
  const effectiveFleetGovernor = deps.fleetGovernor ?? ownedFleet?.fleetGovernor;
  if (effectiveFleetGovernor) {
    registerFleetHandlers(ctx, effectiveFleetGovernor);
  }
  const swarmBoard =
    deps.swarmBoard ??
    new SwarmBoardService({
      persistPath: path.join(activeDataDir, "swarm-board.json"),
    });
  const pricingSync = new ModelPricingSyncService({ userDataDir: activeDataDir });
  registerSecurityAndPricingHandlers(ctx, { swarmBoard, pricingSync });

  const visualWorkflows = new VisualWorkflowService({
    persistPath: path.join(activeDataDir, "visual-workflows.json"),
    resolveOrCreateSessionForNode: async (wf, node) => {
      if (node.sessionId) {
        const existing = await host.call("session.get", { id: node.sessionId }).catch(() => null);
        if (existing && !existing.archived) return existing.id;
      }
      const cfg = await agent.getConfig().catch(() => null);
      const botProfile = node.botId
        ? (cfg?.longTermMemory?.bots?.find((b) => b.id === node.botId) ?? null)
        : null;
      const resolvedPermMode = resolveWorkflowNodePermissionMode(botProfile, wf.projectId);
      const created = await host.call("session.create", {
        projectId: wf.projectId ?? null,
        title: `${wf.name} · ${node.label}`.slice(0, 80),
        botId: node.botId ?? null,
        mode: "agent",
        permissionMode: resolvedPermMode,
        backendId: botProfile?.backendId ?? undefined,
        modelId: botProfile?.modelId ?? undefined,
      });
      return created.id;
    },
    runSessionPrompt: async ({ sessionId, prompt }) => {
      let resolveTurn!: (res: {
        status: "completed" | "cancelled" | "error";
        error?: string;
      }) => void;
      const donePromise = new Promise<{
        status: "completed" | "cancelled" | "error";
        error?: string;
      }>((resolve) => {
        resolveTurn = resolve;
      });
      let targetTurnId = "";
      const unsub =
        typeof agent.onTurnFinished === "function"
          ? agent.onTurnFinished((ev) => {
              if (ev.sessionId !== sessionId) return;
              if (targetTurnId && ev.turnId && ev.turnId !== targetTurnId) return;
              unsub();
              resolveTurn({
                status: ev.status === "failed" ? "error" : ev.status,
              });
            })
          : () => {};
      const started = await agent.sendPrompt({ sessionId, text: prompt });
      targetTurnId = started.turnId;
      if (typeof agent.onTurnFinished !== "function") {
        resolveTurn({ status: "completed" });
      }
      const settled = await donePromise;
      const blocks = await host.call("transcript.list", { sessionId }).catch(() => []);
      const outputText = blocks
        .filter((b) => b.turnId === started.turnId && b.role === "assistant" && b.kind === "text")
        .map((b) => (typeof b.payload.text === "string" ? b.payload.text : ""))
        .join("\n")
        .trim();
      return {
        status: settled.status,
        outputText,
        error: settled.error,
      };
    },
    cancelSession: async (sessionId) => {
      await agent.cancelTurn(sessionId).catch(() => {});
    },
  });
  registerWorkflowHandlers(ctx, visualWorkflows);
  const unsubWorkflowWatch =
    typeof agent.onTurnFinished === "function"
      ? agent.onTurnFinished((ev) => {
          if (ev.status !== "completed") return;
          void (async () => {
            const sess = await host.call("session.get", { id: ev.sessionId }).catch(() => null);
            if (sess?.projectId) {
              sleepTimeDreamer.recordProjectTurnCompleted(sess.projectId);
            }
            const blocks = await host
              .call("transcript.list", { sessionId: ev.sessionId })
              .catch(() => []);
            const outputText = blocks
              .filter((b) => b.turnId === ev.turnId && b.role === "assistant" && b.kind === "text")
              .map((b) => (typeof b.payload.text === "string" ? b.payload.text : ""))
              .join("\n")
              .trim();
            if (outputText) {
              await visualWorkflows.handleWatchedSessionTurnCompleted({
                sessionId: ev.sessionId,
                outputText,
              });
            }
          })().catch(() => {});
        })
      : () => {};
  registerRemoteHandlers(ctx);
  registerLongTermMemoryHandlers(ctx);

  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unsubIssueTriggerTurnFinished();
    unsubWorkflowWatch();
    sleepTimeDreamer.stop();
    issueTriggerService.stop();
    terminalService.disposeAll();
    cancelAllWorkspaceChecks();
    computerUse.dispose();
    prAutoFix.dispose();
    botGateway.dispose();
    eventTriggers.dispose();
    ownedFleet?.dispose();
  };

  return {
    router,
    startIssueTriggers: () => {
      issueTriggerService.start();
    },
    stopIssueTriggers: () => {
      unsubIssueTriggerTurnFinished();
      issueTriggerService.stop();
    },
    dispose,
  };
}
