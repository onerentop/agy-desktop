import crypto from "node:crypto";
import type { Session } from "@agy-desktop/shared";
import type { IdleWakeupDelivery } from "../teamCoordinationService.ts";
import {
  asBoolean,
  asNumber,
  asPermissionMode,
  asSessionMode,
  asString,
  assertTargetWithinCallerLimits,
  clampTimeout,
  DEFAULT_MAX_CHARS_PER_MSG,
  DEFAULT_READ_LIMIT,
  type DelegatedTaskRecord,
  extractLatestAssistantReply,
  MAX_READ_LIMIT,
  MAX_READ_TOTAL_BYTES,
  resolveDelegatedModes,
  type SessionOrchestrationDeps,
  stripInternalHtmlComments,
} from "./orchestrationHelpers.ts";

export interface OrchestrationSessionContext {
  deps: SessionOrchestrationDeps;
  tasksById: Map<string, DelegatedTaskRecord>;
  taskIdByChildSession: Map<string, string>;
  syncWaitTaskIds: Set<string>;
  activeSyncIdleWaitPairs: Map<string, number>;
  requireLiveCaller: (callerSessionId: string | null) => Promise<Session>;
  pruneOldCompletedTasks: () => void;
  maybeAutoWakeParent: (parentSessionId: string) => void;
  markChildSessionCancelled: (
    childSessionId: string,
    reason?: string,
  ) => { parentSessionId: string; taskId: string } | null;
  dispatchIdleWakeupDeliveries: (deliveries: IdleWakeupDelivery[]) => Promise<void>;
}

export async function executeSessionList(
  ctx: OrchestrationSessionContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const allProjects = asBoolean(args.allProjects) ?? false;
  const includeWorkers = asBoolean(args.includeWorkers) ?? true;
  const includeArchived = asBoolean(args.includeArchived) ?? false;
  const limit = Math.max(1, Math.min(100, Math.round(asNumber(args.limit) ?? 20)));
  const projectId = allProjects
    ? undefined
    : (asString(args.projectId)?.trim() ?? caller.projectId ?? undefined);

  const all = await ctx.deps.listSessions({
    projectId,
    includeArchived,
  });

  const filtered = all
    .filter((s) => (includeWorkers ? true : !s.parentSessionId))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);

  return {
    currentSessionId: caller.id,
    totalMatched: all.length,
    sessions: filtered.map((s) => ({
      sessionId: s.id,
      title: s.title,
      projectId: s.projectId,
      mode: s.mode,
      permissionMode: s.permissionMode,
      modelId: s.modelId,
      status: ctx.deps.isSessionRunning(s.id) ? "running" : "idle",
      isCurrent: s.id === caller.id,
      parentSessionId: s.parentSessionId,
      workerRole: s.workerRole,
      workerStatus: s.workerStatus,
      worktreeBranch: s.worktreeBranch,
      updatedAt: s.updatedAt,
    })),
  };
}
export async function executeSessionRead(
  ctx: OrchestrationSessionContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const sessionId = asString(args.sessionId)?.trim();
  if (!sessionId) throw new Error("'sessionId' is required.");

  const target = await ctx.deps.getSession(sessionId);
  if (!target) {
    throw new Error(`Session not found: ${sessionId}`);
  }
  const isSameProject = caller.projectId !== null && caller.projectId === target.projectId;
  const isRelated =
    target.id === caller.id ||
    target.parentSessionId === caller.id ||
    caller.parentSessionId === target.id;
  if ((caller.mode === "plan" || caller.permissionMode === "ask") && !isSameProject && !isRelated) {
    throw new Error(
      `Session "${caller.title}" (${caller.mode}/${caller.permissionMode}) cannot read sessions from another workspace.`,
    );
  }

  const limit = Math.max(
    1,
    Math.min(MAX_READ_LIMIT, Math.round(asNumber(args.limit) ?? DEFAULT_READ_LIMIT)),
  );
  const maxChars = Math.max(
    200,
    Math.min(12_000, Math.round(asNumber(args.maxCharsPerMessage) ?? DEFAULT_MAX_CHARS_PER_MSG)),
  );
  const includeTools = asBoolean(args.includeTools) ?? false;

  const blocks = await ctx.deps.listTranscript(sessionId);
  const relevant = blocks.filter((b) => {
    if (b.kind === "text") return true;
    if (includeTools && b.kind === "tool_call") return true;
    return false;
  });

  const tail = relevant.slice(-limit);
  const messages: Array<Record<string, unknown>> = [];
  let totalBytes = 0;
  let truncatedByBudget = false;

  // Collect from newest to oldest under byte budget, then reverse to chronological order
  for (let i = tail.length - 1; i >= 0; i -= 1) {
    const block = tail[i];
    if (!block) continue;
    let text = "";
    if (block.kind === "text" && typeof block.payload.text === "string") {
      text = stripInternalHtmlComments(block.payload.text);
    } else if (block.kind === "tool_call") {
      const title = typeof block.payload.title === "string" ? block.payload.title : "tool";
      const status = typeof block.payload.status === "string" ? block.payload.status : "";
      const out = typeof block.payload.output === "string" ? block.payload.output : "";
      text = `[tool:${title} (${status})] ${out}`.trim();
    }
    if (!text) continue;
    const clipped = text.length > maxChars ? `${text.slice(0, maxChars)}...[truncated]` : text;
    const bytes = Buffer.byteLength(clipped, "utf8");
    if (totalBytes + bytes > MAX_READ_TOTAL_BYTES && messages.length > 0) {
      truncatedByBudget = true;
      break;
    }
    totalBytes += bytes;
    messages.push({
      id: block.id,
      role: block.role,
      kind: block.kind,
      text: clipped,
      createdAt: block.createdAt,
    });
  }
  messages.reverse();

  // Mark delegated task delivered if caller read a finished child session directly
  const mappedTaskId = ctx.taskIdByChildSession.get(sessionId);
  if (mappedTaskId) {
    const rec = ctx.tasksById.get(mappedTaskId);
    if (rec && rec.parentSessionId === callerSessionId && rec.status !== "running") {
      rec.deliveredToParent = true;
    }
  }

  return {
    sessionId: target.id,
    title: target.title,
    mode: target.mode,
    permissionMode: target.permissionMode,
    modelId: target.modelId,
    isRunning: ctx.deps.isSessionRunning(target.id),
    totalBlocks: relevant.length,
    truncatedByBudget,
    messages,
  };
}
export async function executeSessionSend(
  ctx: OrchestrationSessionContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const message = asString(args.message)?.trim();
  if (!message) throw new Error("'message' is required and must be non-empty.");

  const dispatchMode =
    args.mode === "queue" || args.mode === "steer" || args.mode === "restart" ? args.mode : "auto";
  const notifyWhenIdle = asBoolean(args.notifyWhenIdle) ?? false;

  const batchIds = new Set<string>();
  const singleId = asString(args.sessionId)?.trim();
  if (singleId) batchIds.add(singleId);
  if (Array.isArray(args.sessionIds)) {
    for (const raw of args.sessionIds) {
      if (typeof raw === "string" && raw.trim()) {
        batchIds.add(raw.trim());
        if (batchIds.size >= 12) break;
      }
    }
  }

  if (batchIds.size === 0) {
    throw new Error("Provide 'sessionId' or 'sessionIds' to session_send.");
  }

  const isMultiTarget = batchIds.size > 1 || Array.isArray(args.sessionIds);
  const effectiveNotifyMode: "all" | "each" =
    args.notifyMode === "each" || args.notifyMode === "all"
      ? args.notifyMode
      : batchIds.size > 1
        ? "all"
        : "each";
  const broadcastBatchId =
    notifyWhenIdle && effectiveNotifyMode === "all" && batchIds.size > 1
      ? `batch_${crypto.randomBytes(4).toString("hex")}`
      : null;

  const sendSingle = async (targetSessionId: string): Promise<Record<string, unknown>> => {
    if (targetSessionId === caller.id) {
      throw new Error("Cannot send a message to the calling session itself.");
    }
    const target = await ctx.deps.getSession(targetSessionId);
    if (!target) {
      throw new Error(`Target session not found: ${targetSessionId}`);
    }
    if (target.archived) {
      throw new Error(
        `Target session "${targetSessionId}" is archived and cannot receive messages.`,
      );
    }

    assertTargetWithinCallerLimits(caller, target);

    const running = ctx.deps.isSessionRunning(targetSessionId);
    if (dispatchMode === "steer" && !running) {
      throw new Error(
        `Session "${targetSessionId}" is idle and has no active turn to steer. Use mode="auto" or mode="queue" instead.`,
      );
    }
    if (dispatchMode === "restart" && running) {
      await ctx.deps.cancelTurn(targetSessionId);
      await ctx.deps.waitForSessionIdle(targetSessionId, 5_000);
    }

    let idleSubscriptionId: string | undefined;
    if (notifyWhenIdle && ctx.deps.teamCoordination) {
      const sub = ctx.deps.teamCoordination.subscribeWhenIdle({
        subscriberSessionId: caller.id,
        subscriberTitle: caller.title,
        targetSessionId: target.id,
        targetTitle: target.title,
        note: message.slice(0, 120),
        batchId: broadcastBatchId,
        notifyMode: broadcastBatchId ? "all" : "each",
      });
      idleSubscriptionId = sub.id;
    }

    let res: { turnId: string; queued?: boolean };
    try {
      res = await ctx.deps.sendPrompt({
        sessionId: targetSessionId,
        text: message,
        steer: dispatchMode === "steer" || (dispatchMode === "auto" && running),
      });
    } catch (err) {
      if (idleSubscriptionId) {
        ctx.deps.teamCoordination?.unsubscribeIdle(idleSubscriptionId);
      }
      throw err;
    }

    ctx.deps.emitEvent({ type: "sessions_updated", sessionId: targetSessionId });

    return {
      sessionId: target.id,
      title: target.title,
      turnId: res.turnId,
      queued: Boolean(res.queued),
      dispatchedMode: dispatchMode,
      status: res.queued ? "queued" : "running",
      ...(idleSubscriptionId
        ? {
            notifyWhenIdle: true,
            notifyMode: broadcastBatchId ? "all" : "each",
            subscriptionId: idleSubscriptionId,
            ...(broadcastBatchId ? { batchId: broadcastBatchId } : {}),
          }
        : {}),
    };
  };

  // Preserve exact single-target return payload when only `sessionId` is supplied
  if (!isMultiTarget) {
    const onlyId = [...batchIds][0];
    if (!onlyId) throw new Error("'sessionId' is required.");
    return await sendSingle(onlyId);
  }

  const results = await Promise.all(
    [...batchIds].map(async (tid) => {
      try {
        return { ok: true, ...(await sendSingle(tid)) };
      } catch (err) {
        return {
          ok: false,
          sessionId: tid,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  const succeeded = results.filter((r) => r.ok).length;
  return {
    broadcast: true,
    dispatchedMode: dispatchMode,
    ...(broadcastBatchId ? { batchId: broadcastBatchId, notifyMode: effectiveNotifyMode } : {}),
    total: results.length,
    succeeded,
    failed: results.length - succeeded,
    results,
  };
}
export async function executeSessionWait(
  ctx: OrchestrationSessionContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const ids = new Set<string>();
  const single = asString(args.sessionId)?.trim();
  if (single) ids.add(single);
  if (Array.isArray(args.sessionIds)) {
    for (const item of args.sessionIds) {
      if (typeof item === "string" && item.trim()) {
        ids.add(item.trim());
      }
    }
  }
  if (ids.size === 0) {
    throw new Error("Provide 'sessionId' or 'sessionIds' to session_wait.");
  }
  if (ids.has(caller.id)) {
    throw new Error("Cannot wait on the calling session itself (would deadlock).");
  }

  const timeoutMs = clampTimeout(asNumber(args.timeoutMs));
  const targetList = [...ids];

  // Hold caller-owned delegated tasks in syncWaitTaskIds AND mark (caller, target) pairs
  // in activeSyncIdleWaitPairs so neither maybeAutoWakeParent nor notify_when_idle races
  // ahead with duplicate wakeups while session_wait is actively waiting.
  const heldSyncTaskIds: string[] = [];
  const heldIdleWaitKeys: string[] = [];
  for (const id of targetList) {
    const pairKey = `${caller.id}::${id}`;
    ctx.activeSyncIdleWaitPairs.set(pairKey, (ctx.activeSyncIdleWaitPairs.get(pairKey) ?? 0) + 1);
    heldIdleWaitKeys.push(pairKey);

    const mappedTaskId = ctx.taskIdByChildSession.get(id);
    if (!mappedTaskId) continue;
    const rec = ctx.tasksById.get(mappedTaskId);
    if (rec && rec.parentSessionId === caller.id && !ctx.syncWaitTaskIds.has(mappedTaskId)) {
      ctx.syncWaitTaskIds.add(mappedTaskId);
      heldSyncTaskIds.push(mappedTaskId);
    }
  }

  let results: Array<Record<string, unknown>> = [];
  try {
    results = await Promise.all(
      targetList.map(async (id) => {
        const sess = await ctx.deps.getSession(id);
        if (!sess) {
          return {
            sessionId: id,
            found: false,
            settled: true,
            isRunning: false,
            error: "Session not found",
          };
        }
        const waitRes = await ctx.deps.waitForSessionIdle(id, timeoutMs);
        const mappedTaskId = ctx.taskIdByChildSession.get(id);
        const mappedRecord = mappedTaskId ? ctx.tasksById.get(mappedTaskId) : undefined;
        // If the child session settled during this wait, allow its completionPromise finalizer
        // a microtask tick to populate record.summary/status, and mark it delivered to parent.
        if (waitRes.settled && mappedRecord && mappedRecord.parentSessionId === caller.id) {
          if (mappedRecord.status === "running") {
            await Promise.race([
              mappedRecord.completionPromise,
              new Promise((resolve) => setTimeout(resolve, 100)),
            ]);
          }
          mappedRecord.deliveredToParent = true;
        }

        const blocks = await ctx.deps.listTranscript(id).catch(() => []);
        const latestReply =
          extractLatestAssistantReply(blocks) ??
          (waitRes.settled && mappedRecord?.summary ? mappedRecord.summary : null);
        const clippedReply =
          latestReply && latestReply.length > 4_000
            ? `${latestReply.slice(0, 4_000)}...[truncated]`
            : latestReply;

        return {
          sessionId: sess.id,
          title: sess.title,
          found: true,
          settled: waitRes.settled,
          isRunning: ctx.deps.isSessionRunning(id),
          status: waitRes.status ?? (ctx.deps.isSessionRunning(id) ? "running" : "idle"),
          latestReply: clippedReply,
          ...(mappedRecord ? { taskId: mappedRecord.taskId } : {}),
          ...(waitRes.error ? { error: waitRes.error } : {}),
        };
      }),
    );
  } finally {
    // Deduplicate notify_when_idle subscriptions for every target that settled during this wait
    const settledTargetIds = results
      .filter((r) => Boolean(r.settled) && typeof r.sessionId === "string")
      .map((r) => r.sessionId as string);
    let flushedDeliveries: IdleWakeupDelivery[] = [];
    if (settledTargetIds.length > 0 && ctx.deps.teamCoordination) {
      const res = ctx.deps.teamCoordination.cancelIdleSubscriptionsForSubscriber(
        caller.id,
        settledTargetIds,
      );
      flushedDeliveries = res.flushedDeliveries;
    }

    for (const pairKey of heldIdleWaitKeys) {
      const nextCount = (ctx.activeSyncIdleWaitPairs.get(pairKey) ?? 1) - 1;
      if (nextCount <= 0) {
        ctx.activeSyncIdleWaitPairs.delete(pairKey);
      } else {
        ctx.activeSyncIdleWaitPairs.set(pairKey, nextCount);
      }
    }

    if (flushedDeliveries.length > 0) {
      void ctx.dispatchIdleWakeupDeliveries(flushedDeliveries);
    }

    let hasUndeliveredSettled = false;
    for (const taskId of heldSyncTaskIds) {
      ctx.syncWaitTaskIds.delete(taskId);
      const rec = ctx.tasksById.get(taskId);
      if (rec && rec.status !== "running" && !rec.deliveredToParent) {
        hasUndeliveredSettled = true;
      }
    }
    if (hasUndeliveredSettled) {
      ctx.maybeAutoWakeParent(caller.id);
    }
    ctx.pruneOldCompletedTasks();
  }

  const allSettled = results.every((r) => Boolean(r.settled));
  return {
    settled: allSettled,
    timedOut: !allSettled,
    sessions: results,
  };
}
export async function executeSessionLaunch(
  ctx: OrchestrationSessionContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const { permissionMode, mode } = resolveDelegatedModes(caller, {
    permissionMode: asPermissionMode(args.permissionMode),
    mode: asSessionMode(args.mode),
  });

  const projectId = asString(args.projectId)?.trim() ?? caller.projectId ?? null;
  const title = asString(args.title)?.trim() || "New Session";
  const modelId = asString(args.modelId)?.trim() || caller.modelId || null;
  const initialMessage = asString(args.message)?.trim();
  const useWorktree = asBoolean(args.worktree) ?? false;

  let session: Session;
  let worktreePath: string | null = null;
  let branch: string | null = null;

  if (useWorktree) {
    if (!projectId || !ctx.deps.createWorktreeSession) {
      throw new Error("worktree=true requires a valid Git project.");
    }
    const projects = await ctx.deps.listProjects();
    const proj = projects.find((p) => p.id === projectId);
    if (!proj) {
      throw new Error(`Project not found: ${projectId}`);
    }
    const created = await ctx.deps.createWorktreeSession({
      projectId: proj.id,
      projectPath: proj.rootPath,
      sessionTitle: title,
      baseBranch: asString(args.baseBranch)?.trim() || null,
      mode,
      permissionMode,
      modelId,
    });
    session = created.session;
    worktreePath = created.session.worktreePath;
    branch = created.session.worktreeBranch;
  } else {
    session = await ctx.deps.createSession({
      projectId,
      title,
      mode,
      permissionMode,
      modelId,
    });
  }

  let turnId: string | null = null;
  if (initialMessage) {
    const sent = await ctx.deps.sendPrompt({
      sessionId: session.id,
      text: initialMessage,
    });
    turnId = sent.turnId;
  }

  ctx.deps.emitEvent({ type: "sessions_updated", sessionId: session.id });

  return {
    sessionId: session.id,
    title: session.title,
    projectId: session.projectId,
    mode: session.mode,
    permissionMode: session.permissionMode,
    modelId: session.modelId,
    ...(worktreePath ? { worktreePath, branch } : {}),
    status: turnId ? "running" : "idle",
    turnId,
  };
}
export async function executeSessionInterrupt(
  ctx: OrchestrationSessionContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const sessionId = asString(args.sessionId)?.trim();
  if (!sessionId) throw new Error("'sessionId' is required.");
  if (sessionId === caller.id) {
    throw new Error("Cannot interrupt the calling session itself.");
  }
  const target = await ctx.deps.getSession(sessionId);
  if (!target) {
    throw new Error(`Session not found: ${sessionId}`);
  }
  assertTargetWithinCallerLimits(caller, target);

  const wasRunning = ctx.deps.isSessionRunning(sessionId);
  const cancelledDelegation = ctx.markChildSessionCancelled(
    sessionId,
    "Interrupted via session_interrupt",
  );
  if (wasRunning || cancelledDelegation) {
    await ctx.deps.cancelTurn(sessionId);
    if (cancelledDelegation) {
      await ctx.deps
        .updateWorkerStatus({
          sessionId,
          status: "cancelled",
          summary: "Interrupted via session_interrupt",
        })
        .catch(() => {});
    }
  }
  return {
    sessionId: target.id,
    interrupted: wasRunning || Boolean(cancelledDelegation),
    status: "idle",
  };
}
