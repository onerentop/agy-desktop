import type { PermissionMode } from "@agy-desktop/shared";
import type { IpcHandlerContext } from "./context.ts";
import { assertTrustedIpcSender } from "./context.ts";

export function registerOrchestrationHandlers(ctx: IpcHandlerContext): void {
  const { host, agent, orchestrator, terminalService, teamCoordination, handleTrusted } = ctx;

  // Session Orchestrator & Parallel Workers
  handleTrusted("orchestrator:listWorkers", (_ev, parentSessionId: string) =>
    orchestrator.listWorkers(parentSessionId),
  );
  handleTrusted("orchestrator:getWorkerMetrics", async (_ev, parentSessionId: string) => {
    const workers = await orchestrator.listWorkers(parentSessionId).catch(() => []);
    if (workers.length === 0) return [];
    const results = await Promise.all(
      workers.map(async (w) => {
        const [turns, blocks] = await Promise.all([
          host.call("turn.list", { sessionId: w.id }).catch(() => []),
          host.call("transcript.list", { sessionId: w.id }).catch(() => []),
        ]);
        let startedAt: number | null = null;
        let endedAt: number | null = null;
        let durationMs = 0;
        let inputTokens = 0;
        let outputTokens = 0;
        let thinkingTokens = 0;
        let hasRunningTurn = false;
        let activeTurnStartedAt: number | null = null;
        const turnIntervals: Array<[number, number]> = [];
        const isLiveRunning = agent.isSessionRunning(w.id);
        for (const tr of turns) {
          if (startedAt === null || tr.startedAt < startedAt) startedAt = tr.startedAt;
          if (tr.status === "running" && (isLiveRunning || w.workerStatus === "running")) {
            hasRunningTurn = true;
            if (activeTurnStartedAt === null || tr.startedAt > activeTurnStartedAt) {
              activeTurnStartedAt = tr.startedAt;
            }
          } else if (tr.endedAt && tr.endedAt > tr.startedAt) {
            durationMs += tr.endedAt - tr.startedAt;
            turnIntervals.push([tr.startedAt, tr.endedAt]);
            if (endedAt === null || tr.endedAt > endedAt) endedAt = tr.endedAt;
          }
          inputTokens += tr.inputTokens;
          outputTokens += tr.outputTokens;
          thinkingTokens += tr.thinkingTokens;
        }
        if (hasRunningTurn) {
          endedAt = null;
        }
        const stepsByCallId = new Map<
          string,
          {
            toolCallId: string;
            title: string;
            kind: string;
            status: "pending" | "in_progress" | "completed" | "failed";
          }
        >();
        for (const b of blocks) {
          if (b.kind !== "tool_call") continue;
          const p = b.payload as Record<string, unknown>;
          const toolCallId = typeof p.toolCallId === "string" && p.toolCallId ? p.toolCallId : b.id;
          const rawStatus = typeof p.status === "string" ? p.status : "completed";
          const status: "pending" | "in_progress" | "completed" | "failed" =
            rawStatus === "failed" || rawStatus === "in_progress" || rawStatus === "pending"
              ? rawStatus
              : "completed";
          const settledStatus =
            !hasRunningTurn && (status === "in_progress" || status === "pending")
              ? "completed"
              : status;
          stepsByCallId.set(toolCallId, {
            toolCallId,
            title: typeof p.title === "string" ? p.title : "Tool",
            kind: typeof p.kind === "string" ? p.kind : "other",
            status: settledStatus,
          });
        }
        const allSteps = [...stepsByCallId.values()];
        return {
          sessionId: w.id,
          parentSessionId,
          stepCount: allSteps.length,
          durationMs,
          startedAt,
          endedAt,
          turnIntervals,
          activeTurnStartedAt,
          inputTokens,
          outputTokens,
          thinkingTokens,
          totalTokens: inputTokens + outputTokens + thinkingTokens,
          modelId: w.modelId,
          recentSteps: allSteps,
        };
      }),
    );
    return results;
  });
  handleTrusted(
    "orchestrator:spawnWorkers",
    (
      _ev,
      input: {
        parentSessionId: string;
        workers: Array<{
          role: string;
          task: string;
          subagentId?: string | null;
          backendId?: string | null;
          modelId?: string | null;
          thoughtLevel?: string | null;
          permissionMode?: PermissionMode;
        }>;
      },
    ) => orchestrator.spawnWorkers(input),
  );
  handleTrusted("orchestrator:stopWorker", (_ev, workerSessionId: string) =>
    orchestrator.stopWorker(workerSessionId),
  );
  handleTrusted("orchestrator:rerunWorker", (_ev, workerSessionId: string) =>
    orchestrator.rerunWorker(workerSessionId),
  );
  handleTrusted(
    "orchestrator:summarizeToParent",
    (
      _ev,
      input: {
        parentSessionId: string;
        workerSessionIds?: string[];
        sendPromptToParent?: boolean;
      },
    ) => orchestrator.summarizeToParent(input),
  );

  handleTrusted("terminal:list", (ev) => {
    assertTrustedIpcSender(ev);
    return terminalService.list();
  });
  handleTrusted("terminal:listDetectedPorts", (ev) => {
    assertTrustedIpcSender(ev);
    return terminalService.listDetectedPorts();
  });
  handleTrusted(
    "terminal:create",
    async (
      ev,
      input?:
        | string
        | null
        | {
            cwd?: string | null;
            title?: string | null;
            projectId?: string | null;
            sessionId?: string | null;
          },
    ) => {
      assertTrustedIpcSender(ev);
      if (typeof input === "string" || input == null) {
        return terminalService.create(input);
      }
      let resolvedCwd = typeof input.cwd === "string" && input.cwd.trim() ? input.cwd.trim() : null;
      let resolvedProjectId =
        typeof input.projectId === "string" && input.projectId.trim()
          ? input.projectId.trim()
          : null;
      const resolvedSessionId =
        typeof input.sessionId === "string" && input.sessionId.trim()
          ? input.sessionId.trim()
          : null;
      if (!resolvedCwd && resolvedSessionId) {
        const sess = await host.call("session.get", { id: resolvedSessionId }).catch(() => null);
        if (sess) {
          if (!resolvedProjectId && sess.projectId) {
            resolvedProjectId = sess.projectId;
          }
          if (sess.worktreePath?.trim()) {
            resolvedCwd = sess.worktreePath.trim();
          } else if (sess.projectId) {
            const projects = await host
              .call("project.list", { includeArchived: true })
              .catch(() => []);
            resolvedCwd = projects.find((p) => p.id === sess.projectId)?.rootPath ?? null;
          }
        }
      } else if (!resolvedCwd && resolvedProjectId) {
        const projects = await host.call("project.list", { includeArchived: true }).catch(() => []);
        resolvedCwd = projects.find((p) => p.id === resolvedProjectId)?.rootPath ?? null;
      }
      return terminalService.create({
        cwd: resolvedCwd,
        title: typeof input.title === "string" ? input.title : null,
        projectId: resolvedProjectId,
        sessionId: resolvedSessionId,
      });
    },
  );
  handleTrusted("terminal:write", (ev, id: string, input: string) => {
    assertTrustedIpcSender(ev);
    return terminalService.write(id, input);
  });
  handleTrusted("terminal:writeRaw", (ev, id: string, data: string) => {
    assertTrustedIpcSender(ev);
    return terminalService.writeRaw(id, data);
  });
  handleTrusted("terminal:rename", (ev, id: string, title: string) => {
    assertTrustedIpcSender(ev);
    return terminalService.rename(id, title);
  });
  handleTrusted("terminal:interrupt", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    return terminalService.interrupt(id);
  });
  handleTrusted("terminal:getBuffer", (ev, id: string, options?: { sinceSeq?: number | null }) => {
    assertTrustedIpcSender(ev);
    return terminalService.getBuffer(id, options);
  });
  handleTrusted("terminal:clearBuffer", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    terminalService.clearBuffer(id);
  });
  handleTrusted("terminal:close", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    terminalService.close(id);
  });

  // --- Claude-Code-Agent-Teams-inspired Shared Task Board, File Claims & notify_when_idle ---
  handleTrusted("team:getSnapshot", (ev, projectId?: string | null) => {
    assertTrustedIpcSender(ev);
    return teamCoordination.getSnapshot(projectId);
  });
  handleTrusted(
    "team:createTask",
    async (
      ev,
      input: {
        projectId?: string | null;
        title: string;
        description?: string;
        files?: string[];
        blockedBy?: string[];
        ownerSessionId?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      let ownerTitle: string | null = null;
      if (input.ownerSessionId) {
        const owner = await host
          .call("session.get", { id: input.ownerSessionId })
          .catch(() => null);
        ownerTitle = owner?.title ?? input.ownerSessionId;
      }
      const task = teamCoordination.createTask({
        projectId: input.projectId,
        title: input.title,
        description: input.description,
        files: input.files,
        blockedBy: input.blockedBy,
        ownerSessionId: null,
        ownerTitle: null,
      });
      if (input.ownerSessionId && task.status !== "blocked") {
        const claimRes = teamCoordination.claimTask({
          taskId: task.id,
          sessionId: input.ownerSessionId,
          sessionTitle: ownerTitle ?? input.ownerSessionId,
          claimFiles: true,
        });
        return claimRes.task ?? task;
      }
      return task;
    },
  );
  handleTrusted(
    "team:claimTask",
    async (
      ev,
      input: { taskId: string; sessionId: string; force?: boolean; claimFiles?: boolean },
    ) => {
      assertTrustedIpcSender(ev);
      const sess = await host.call("session.get", { id: input.sessionId }).catch(() => null);
      return teamCoordination.claimTask({
        taskId: input.taskId,
        sessionId: input.sessionId,
        sessionTitle: sess?.title ?? input.sessionId,
        force: input.force,
        claimFiles: input.claimFiles,
      });
    },
  );
  handleTrusted(
    "team:updateTask",
    async (
      ev,
      input: {
        taskId: string;
        status?: "open" | "in_progress" | "completed" | "blocked";
        notes?: string;
        title?: string;
        description?: string;
        files?: string[];
        blockedBy?: string[];
        ownerSessionId?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      let ownerTitle: string | null | undefined;
      if (input.ownerSessionId !== undefined) {
        if (input.ownerSessionId) {
          const owner = await host
            .call("session.get", { id: input.ownerSessionId })
            .catch(() => null);
          ownerTitle = owner?.title ?? input.ownerSessionId;
        } else {
          ownerTitle = null;
        }
      }
      return teamCoordination.updateTask({
        ...input,
        ownerTitle,
        releaseFilesOnComplete: true,
      });
    },
  );
  handleTrusted("team:deleteTask", (ev, taskId: string) => {
    assertTrustedIpcSender(ev);
    return { ok: teamCoordination.deleteTask(taskId) };
  });
  handleTrusted(
    "team:claimFiles",
    async (
      ev,
      input: {
        projectId?: string | null;
        sessionId: string;
        files: string[];
        reason?: string;
        force?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const sess = await host.call("session.get", { id: input.sessionId }).catch(() => null);
      return teamCoordination.claimFiles({
        projectId: input.projectId,
        sessionId: input.sessionId,
        sessionTitle: sess?.title ?? input.sessionId,
        files: input.files,
        reason: input.reason,
        force: input.force,
      });
    },
  );
  handleTrusted(
    "team:releaseFiles",
    (
      ev,
      input: {
        projectId?: string | null;
        sessionId?: string | null;
        claimId?: string | null;
        files?: string[];
      },
    ) => {
      assertTrustedIpcSender(ev);
      return teamCoordination.releaseFiles(input);
    },
  );
  handleTrusted(
    "team:subscribeIdle",
    async (ev, input: { subscriberSessionId: string; targetSessionId: string; note?: string }) => {
      assertTrustedIpcSender(ev);
      const [subSess, targetSess] = await Promise.all([
        host.call("session.get", { id: input.subscriberSessionId }).catch(() => null),
        host.call("session.get", { id: input.targetSessionId }).catch(() => null),
      ]);
      return teamCoordination.subscribeWhenIdle({
        subscriberSessionId: input.subscriberSessionId,
        subscriberTitle: subSess?.title ?? input.subscriberSessionId,
        targetSessionId: input.targetSessionId,
        targetTitle: targetSess?.title ?? input.targetSessionId,
        note: input.note,
      });
    },
  );
  handleTrusted("team:unsubscribeIdle", (ev, subscriptionId: string) => {
    assertTrustedIpcSender(ev);
    return { ok: teamCoordination.unsubscribeIdle(subscriptionId) };
  });
}
