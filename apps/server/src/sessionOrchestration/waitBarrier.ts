import {
  DEFAULT_BARRIER_MAX_WAIT_MS,
  type DelegatedTaskRecord,
  type SessionOrchestrationDeps,
} from "../mcp/orchestrationHelpers.ts";

export interface OrchestrationBarrierContext {
  readonly deps: SessionOrchestrationDeps;
  readonly tasksById: Map<string, DelegatedTaskRecord>;
  readonly taskIdByChildSession: Map<string, string>;
  readonly cancelledTaskIds: Set<string>;
  readonly syncWaitTaskIds: Set<string>;
  readonly pendingSyncReservationsByParent: Map<string, number>;
  bumpParentCancelEpoch(parentSessionId: string): void;
  pruneOldCompletedTasks(): void;
}

/**
 * Engine-level Fan-In Barrier: waits until ALL synchronous (`mode="wait"`) delegated children
 * of `parentSessionId` have settled, marks them delivered so no post-hoc wakeups ever fire,
 * and returns a consolidated prompt for the parent session to synthesize the final conclusion
 * inside the exact same turn.
 */
export async function awaitPendingSyncChildrenForParent(
  ctx: OrchestrationBarrierContext,
  parentSessionId: string,
  options?: { isCancelled?: () => boolean; maxWaitMs?: number },
): Promise<{ count: number; summaryPrompt: string; timedOut?: boolean } | null> {
  const isCancelled = () => Boolean(options?.isCancelled?.());
  const maxWaitMs =
    typeof options?.maxWaitMs === "number" &&
    Number.isFinite(options.maxWaitMs) &&
    options.maxWaitMs > 0
      ? Math.round(options.maxWaitMs)
      : DEFAULT_BARRIER_MAX_WAIT_MS;
  const deadline = Date.now() + maxWaitMs;

  const collectPending = () =>
    [...ctx.tasksById.values()].filter(
      (t) =>
        t.parentSessionId === parentSessionId &&
        t.waitMode === "wait" &&
        (t.status === "running" || !t.deliveredToParent),
    );

  const hasInFlightReservations = () =>
    (ctx.pendingSyncReservationsByParent.get(parentSessionId) ?? 0) > 0;

  if (collectPending().length === 0 && !hasInFlightReservations()) return null;

  let timedOut = false;

  // Wait in a loop until every `mode="wait"` child (including any in-flight reservations
  // currently creating child sessions) has reached a terminal state, parent is cancelled,
  // or the overall safety deadline expires.
  for (;;) {
    if (isCancelled()) {
      await cancelWaitingTasksForParent(ctx, parentSessionId, {
        includeAsync: false,
        reason: "Cancelled because parent session was stopped",
      });
      return null;
    }
    const running = collectPending().filter((t) => t.status === "running");
    const inFlight = hasInFlightReservations();
    if (running.length === 0 && !inFlight) break;

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      timedOut = true;
      break;
    }

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelPromise = new Promise<"cancelled">((resolve) => {
      pollTimer = setInterval(() => {
        if (isCancelled()) resolve("cancelled");
      }, 250);
      pollTimer.unref?.();
    });
    const timeoutPromise = new Promise<"timeout">((resolve) => {
      timeoutTimer = setTimeout(() => resolve("timeout"), Math.min(remainingMs, 60_000));
      timeoutTimer.unref?.();
    });

    const workPromise: Promise<"done"> =
      running.length > 0
        ? Promise.allSettled(running.map((t) => t.completionPromise)).then(() => "done" as const)
        : new Promise<"done">((resolve) => {
            const t = setTimeout(() => resolve("done"), 50);
            t.unref?.();
          });

    const winner = await Promise.race([workPromise, cancelPromise, timeoutPromise]).finally(() => {
      if (pollTimer) clearInterval(pollTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
    });

    if (winner === "cancelled" || isCancelled()) {
      await cancelWaitingTasksForParent(ctx, parentSessionId, {
        includeAsync: false,
        reason: "Cancelled because parent session was stopped",
      });
      return null;
    }
    if (winner === "timeout" && Date.now() >= deadline) {
      timedOut = true;
      break;
    }
  }

  const undelivered = [...ctx.tasksById.values()].filter(
    (t) => t.parentSessionId === parentSessionId && t.waitMode === "wait" && !t.deliveredToParent,
  );
  if (undelivered.length === 0) return null;

  const settledItems = undelivered.filter((item) => item.status !== "running");
  const stillRunningItems = undelivered.filter((item) => item.status === "running");

  for (const item of settledItems) {
    item.deliveredToParent = true;
  }
  ctx.pruneOldCompletedTasks();

  if (
    stillRunningItems.length === 0 &&
    settledItems.every((item) => item.status === "cancelled")
  ) {
    return null;
  }

  const lines: string[] = [
    stillRunningItems.length > 0
      ? `[DELEGATED SUBAGENTS BARRIER TIMEOUT — ${settledItems.length} settled, ${stillRunningItems.length} still running]`
      : `[ALL DELEGATED SUBAGENTS SETTLED — ${settledItems.length} completed]`,
    stillRunningItems.length > 0
      ? "The safety barrier wait limit expired while some child subagents were still running. Summarize the completed results below and explicitly note which child subagents are still running or timed out:"
      : "All synchronous child subagents you delegated have now finished. Synthesize their full results below into one complete, coherent final conclusion without repeating earlier interim text:",
    "",
  ];
  for (const item of undelivered) {
    const body =
      item.status === "running"
        ? "(still running when safety barrier wait timed out)"
        : (item.summary ?? item.error ?? "(no output)");
    const capped = body.length > 4_000 ? `${body.slice(0, 4_000)}\n...[truncated]` : body;
    lines.push(
      `### ${item.role} (${item.title}) — status: ${item.status} [taskId=${item.taskId}, sessionId=${item.childSessionId}]`,
    );
    if (item.worktreePath) {
      lines.push(`Worktree: ${item.worktreePath}`);
    }
    lines.push(capped, "");
  }

  return {
    count: undelivered.length,
    summaryPrompt: lines.join("\n").trim(),
    ...(timedOut ? { timedOut: true } : {}),
  };
}

/**
 * Synchronizes orchestration memory state when a delegated child session is stopped
 * externally (e.g. Workers panel Stop button, `session_interrupt`, or direct `cancelTurn`).
 * Marks the record cancelled + delivered so it never lingers in concurrency quotas or
 * triggers a spurious `[DELEGATED TASKS SETTLED]` wakeup on an already-idle parent.
 */
export function markChildSessionCancelled(
  ctx: OrchestrationBarrierContext,
  childSessionId: string,
  reason = "Cancelled",
): { parentSessionId: string; taskId: string } | null {
  const taskId = ctx.taskIdByChildSession.get(childSessionId);
  if (!taskId) return null;
  const record = ctx.tasksById.get(taskId);
  if (record?.status !== "running") return null;

  ctx.cancelledTaskIds.add(record.taskId);
  ctx.syncWaitTaskIds.delete(record.taskId);
  record.deliveredToParent = true;
  record.status = "cancelled";
  record.summary = reason;
  record.finishedAt = record.finishedAt ?? Date.now();
  ctx.pruneOldCompletedTasks();
  void ctx.deps
    .updateWorkerStatus({
      sessionId: record.childSessionId,
      status: "cancelled",
      summary: record.summary,
    })
    .catch(() => {});
  ctx.deps.emitEvent({ type: "workers_updated", parentSessionId: record.parentSessionId });
  ctx.deps.emitEvent({ type: "sessions_updated", sessionId: record.childSessionId });
  return { parentSessionId: record.parentSessionId, taskId: record.taskId };
}

export function maybeAutoWakeParent(
  ctx: OrchestrationBarrierContext,
  parentSessionId: string,
): void {
  // Only explicit `mode="async"` delegated tasks are permitted to auto-wake a parent
  // session across turns. Synchronous `mode="wait"` tasks deliver results inline via
  // `delegate_task` or `session_wait`, and are cancelled when the parent turn settles.
  const asyncSiblings = [...ctx.tasksById.values()].filter(
    (t) => t.parentSessionId === parentSessionId && t.waitMode === "async",
  );
  const stillRunning = asyncSiblings.some((t) => t.status === "running");
  if (stillRunning) return;

  const undelivered = asyncSiblings.filter(
    (t) => !t.deliveredToParent && !ctx.syncWaitTaskIds.has(t.taskId),
  );
  if (undelivered.length === 0) return;

  for (const item of undelivered) {
    item.deliveredToParent = true;
  }
  ctx.pruneOldCompletedTasks();

  // If every undelivered async child was cancelled (e.g. externally interrupted), do not
  // wake an idle parent session with a spurious completion turn.
  if (undelivered.every((item) => item.status === "cancelled")) {
    return;
  }

  const lines: string[] = [
    `[DELEGATED TASKS SETTLED — ${undelivered.length} completed]`,
    "The delegated child session(s) you launched have finished. Review their results below and synthesize or continue:",
    "",
  ];
  for (const item of undelivered) {
    const body = item.summary ?? item.error ?? "(no output)";
    const capped = body.length > 4_000 ? `${body.slice(0, 4_000)}\n...[truncated]` : body;
    lines.push(
      `### ${item.role} (${item.title}) — status: ${item.status} [taskId=${item.taskId}, sessionId=${item.childSessionId}]`,
    );
    if (item.worktreePath) {
      lines.push(`Worktree: ${item.worktreePath}`);
    }
    lines.push(capped, "");
  }

  void ctx.deps
    .sendPrompt({
      sessionId: parentSessionId,
      text: lines.join("\n").trim(),
    })
    .catch(() => {
      // Parent may have been deleted or archived before wake
    });
}

export async function cancelSingleTask(
  ctx: OrchestrationBarrierContext,
  record: DelegatedTaskRecord,
  reason: string,
): Promise<void> {
  ctx.cancelledTaskIds.add(record.taskId);
  ctx.syncWaitTaskIds.delete(record.taskId);
  record.deliveredToParent = true;
  record.status = "cancelled";
  record.summary = reason;
  record.finishedAt = Date.now();
  // Persist cancelled workerStatus BEFORE awaiting runtime cancellation so a slow/wedged
  // child ACP process can never leave the DB/UI stuck in "running".
  await ctx.deps
    .updateWorkerStatus({
      sessionId: record.childSessionId,
      status: "cancelled",
      summary: record.summary,
    })
    .catch(() => {});
  ctx.deps.emitEvent({ type: "sessions_updated", sessionId: record.childSessionId });
  let cancelTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      ctx.deps.cancelTurn(record.childSessionId).catch(() => {}),
      new Promise<void>((resolve) => {
        cancelTimer = setTimeout(resolve, 4_000);
        cancelTimer.unref?.();
      }),
    ]);
  } finally {
    if (cancelTimer) clearTimeout(cancelTimer);
  }
}

export async function cancelWaitingTasksForParent(
  ctx: OrchestrationBarrierContext,
  parentSessionId: string,
  options?: { includeAsync?: boolean; reason?: string },
): Promise<void> {
  // Bump parent cancel epoch immediately so any in-flight `spawnWorkerSession` or
  // `createWorktreeSession` calls that have not yet registered into `tasksById` abort
  // instead of escaping as orphaned running workers.
  ctx.bumpParentCancelEpoch(parentSessionId);
  const includeAsync = options?.includeAsync === true;
  const reason = options?.reason ?? "Cancelled because parent session was stopped";

  const matchingTasks = [...ctx.tasksById.values()].filter(
    (t) =>
      t.parentSessionId === parentSessionId &&
      (includeAsync || t.waitMode === "wait" || ctx.syncWaitTaskIds.has(t.taskId)),
  );

  const runningChildren: DelegatedTaskRecord[] = [];
  for (const record of matchingTasks) {
    if (record.status === "running") {
      runningChildren.push(record);
    } else if (!record.deliveredToParent) {
      // Seal any already-finished undelivered sync children so they never trigger a ghost wakeup
      record.deliveredToParent = true;
    }
  }

  await Promise.all(runningChildren.map((record) => cancelSingleTask(ctx, record, reason)));
  if (runningChildren.length > 0) {
    ctx.deps.emitEvent({ type: "workers_updated", parentSessionId });
  }
  ctx.pruneOldCompletedTasks();
}
