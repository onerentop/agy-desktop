import crypto from "node:crypto";
import { mergeBackendConfigs } from "@agy-desktop/antigravity-acp";
import type {
  AppConfig,
  CustomSubagent,
  PermissionMode,
  Project,
  Session,
  SessionMode,
} from "@agy-desktop/shared";
import { resolveSubagentExecutionSpec } from "../builtinSubagents.ts";
import {
  asNumber,
  asPermissionMode,
  asString,
  clampDelegateTimeout,
  type DelegatedTaskRecord,
  extractEmptyReplyDiagnostics,
  extractLatestAssistantReply,
  formatTaskRecord,
  MAX_BATCH_DELEGATE_TASKS,
  MAX_DELEGATION_DEPTH,
  PERMISSION_MODE_RANK,
  resolveDelegatedModes,
} from "../mcp/orchestrationHelpers.ts";
import { checkConcurrencyBudget } from "../orchestratorService.ts";
import {
  cancelSingleTask,
  maybeAutoWakeParent,
  type OrchestrationBarrierContext,
} from "./waitBarrier.ts";

export interface OrchestrationDispatchContext extends OrchestrationBarrierContext {
  readonly delegationDepthBySession: Map<string, number>;
  getActiveTaskCount(): number;
  getParentCancelEpoch(parentSessionId: string): number;
  adjustPendingReservations(delta: number): void;
  adjustPendingSyncReservation(parentSessionId: string, delta: number): void;
  requireLiveCaller(callerSessionId: string | null): Promise<Session>;
  computeDelegationDepth(session: Session): Promise<number>;
}

async function launchSingleDelegatedTask(
  ctx: OrchestrationDispatchContext,
  params: {
    caller: Session;
    depth: number;
    cfg: AppConfig;
    callerProject: Project | null;
    allSubagents: CustomSubagent[];
    waitMode: "wait" | "async";
    itemArgs: Record<string, unknown>;
    defaultPermissionMode?: PermissionMode;
    defaultIsolation?: "shared" | "worktree";
    releaseOneReservation: () => void;
    emitOpenWorkPanel?: boolean;
    signal?: AbortSignal;
    startCancelEpoch?: number;
  },
): Promise<DelegatedTaskRecord> {
  const {
    caller,
    depth,
    cfg,
    callerProject,
    allSubagents,
    waitMode,
    itemArgs,
    defaultPermissionMode,
    defaultIsolation,
    releaseOneReservation,
    emitOpenWorkPanel = true,
    signal,
    startCancelEpoch,
  } = params;

  const isLaunchCancelled = () =>
    Boolean(signal?.aborted) ||
    (waitMode === "wait" &&
      startCancelEpoch !== undefined &&
      ctx.getParentCancelEpoch(caller.id) !== startCancelEpoch);

  const task = asString(itemArgs.task)?.trim();
  if (!task) {
    releaseOneReservation();
    throw new Error("'task' is required and must be non-empty.");
  }

  if (isLaunchCancelled()) {
    releaseOneReservation();
    throw new Error("Cancelled before child session creation");
  }

  let matchedSubagent: CustomSubagent | null = null;
  let permissionMode: PermissionMode;
  let mode: SessionMode;
  let role: string;
  let title: string;
  let modelId: string | null;
  let effectiveSubagentOverride: CustomSubagent | null;
  let isolation: "shared" | "worktree";
  let childSession: Session;
  let worktreePath: string | null = null;
  let isWorkerRecord = false;
  const requestedSubagent = asString(itemArgs.subagent)?.trim();

  try {
    if (requestedSubagent && allSubagents.length > 0) {
      const needle = requestedSubagent.toLowerCase();
      const scopeRank = (scope?: CustomSubagent["scope"]) =>
        scope === "project" ? 3 : scope === "global" ? 2 : 1;
      const matches = allSubagents
        .filter(
          (s) =>
            s.enabled &&
            (s.slug.toLowerCase() === needle ||
              s.id.toLowerCase() === needle ||
              s.name.toLowerCase() === needle),
        )
        .sort((a, b) => scopeRank(b.scope) - scopeRank(a.scope));
      matchedSubagent = matches[0] ?? null;
    }

    const explicitPerm = asPermissionMode(itemArgs.permissionMode) ?? defaultPermissionMode;
    const subagentClampedPerm =
      !explicitPerm && matchedSubagent?.permissionMode
        ? PERMISSION_MODE_RANK[matchedSubagent.permissionMode] <=
          PERMISSION_MODE_RANK[caller.permissionMode]
          ? matchedSubagent.permissionMode
          : caller.permissionMode
        : undefined;

    const resolvedModes = resolveDelegatedModes(caller, {
      permissionMode: explicitPerm ?? subagentClampedPerm,
    });
    permissionMode = resolvedModes.permissionMode;
    mode = resolvedModes.mode;

    role =
      asString(itemArgs.role)?.trim() ||
      (matchedSubagent ? `${matchedSubagent.name} (${matchedSubagent.slug})` : "Worker");
    const explicitTitle = asString(itemArgs.title)?.trim();
    const derivedTaskTitle =
      task
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0)
        ?.replace(/^#+\s*/, "")
        .replace(/[`*_~]+/g, "")
        .slice(0, 36)
        .trim() || role;
    title =
      explicitTitle ||
      (matchedSubagent ? `${matchedSubagent.name} · ${derivedTaskTitle}` : derivedTaskTitle);
    const executionSpec = resolveSubagentExecutionSpec({
      explicitModelId: asString(itemArgs.modelId)?.trim() || null,
      subagent: matchedSubagent,
      catalogModels: cfg.cachedModels,
      fallbackModelId: caller.modelId,
      fallbackThoughtLevel: caller.thoughtLevel ?? cfg.defaultThoughtLevel,
    });
    const mergedBackends = mergeBackendConfigs(cfg.agentBackends);
    const requestedBackendId =
      asString(itemArgs.backendId)?.trim() ||
      asString(itemArgs.__defaultBackendId)?.trim() ||
      matchedSubagent?.backendId?.trim() ||
      null;
    let resolvedBackendId: string | null = null;
    if (requestedBackendId) {
      const foundBackend = mergedBackends.find((b) => b.id === requestedBackendId);
      if (!foundBackend) {
        throw new Error(`Unknown ACP backend '${requestedBackendId}' for delegated worker.`);
      }
      if (foundBackend.enabled === false) {
        throw new Error(
          `ACP backend '${foundBackend.label}' (${foundBackend.id}) is currently disabled.`,
        );
      }
      resolvedBackendId = foundBackend.id;
    }
    const callerEffectiveBackend =
      caller.backendId?.trim() || cfg.defaultBackendId?.trim() || "antigravity";
    const effectiveWorkerBackendId = resolvedBackendId ?? callerEffectiveBackend;
    const targetBackendCfg = mergedBackends.find((b) => b.id === effectiveWorkerBackendId);
    const isTargetNonAgy = targetBackendCfg
      ? targetBackendCfg.kind !== "antigravity"
      : effectiveWorkerBackendId !== "antigravity";
    const hasExplicitCompatibleModel = Boolean(
      asString(itemArgs.modelId)?.trim() ||
        (matchedSubagent?.model?.trim() &&
          (!isTargetNonAgy || Boolean(matchedSubagent.backendId?.trim()))),
    );
    modelId = isTargetNonAgy && !hasExplicitCompatibleModel ? null : executionSpec.modelId;
    const effectiveThoughtLevel =
      isTargetNonAgy && !hasExplicitCompatibleModel
        ? null
        : (executionSpec.thoughtLevel ?? matchedSubagent?.thoughtLevel ?? null);
    effectiveSubagentOverride = matchedSubagent
      ? {
          ...matchedSubagent,
          model: modelId,
          thoughtLevel: effectiveThoughtLevel,
          backendId: effectiveWorkerBackendId,
        }
      : null;
    isolation =
      itemArgs.isolation === "worktree"
        ? "worktree"
        : itemArgs.isolation === "shared"
          ? "shared"
          : (defaultIsolation ?? "shared");

    if (isLaunchCancelled()) {
      throw new Error("Cancelled before child session creation");
    }

    if (isolation === "worktree") {
      if (!caller.projectId || !ctx.deps.createWorktreeSession) {
        throw new Error(
          "Worktree isolation requires the caller session to belong to a Git project.",
        );
      }
      const proj = callerProject;
      if (!proj) {
        throw new Error(`Project not found for worktree isolation: ${caller.projectId}`);
      }
      const createdWt = await ctx.deps.createWorktreeSession({
        projectId: proj.id,
        projectPath: proj.rootPath,
        sessionTitle: title,
        mode,
        permissionMode,
        modelId,
        thoughtLevel: effectiveThoughtLevel,
        backendId: effectiveWorkerBackendId,
        parentSessionId: caller.id,
        workerRole: role,
        workerTask: task,
      });
      childSession = createdWt.session;
      worktreePath = createdWt.session.worktreePath;
      isWorkerRecord = true;
    } else {
      childSession = await ctx.deps.spawnWorkerSession({
        parentSessionId: caller.id,
        role,
        task,
        mode,
        permissionMode,
        modelId,
        thoughtLevel: effectiveThoughtLevel ?? undefined,
        backendId: effectiveWorkerBackendId,
      });
      if (ctx.deps.updateSessionTitle && title) {
        await ctx.deps.updateSessionTitle(childSession.id, title).catch(() => {});
        childSession = { ...childSession, title };
      }
      isWorkerRecord = true;
    }
  } catch (err) {
    releaseOneReservation();
    throw err;
  }

  const taskId = `task_${crypto.randomUUID().slice(0, 12)}`;
  const now = Date.now();

  // Window-A guard: if parent was stopped or MCP HTTP signal aborted while the child session
  // was being created asynchronously, seal the record as cancelled and NEVER start runTurnAndWait.
  if (isLaunchCancelled()) {
    const cancelReason = "Cancelled because parent session was stopped during child creation";
    const cancelledRecord: DelegatedTaskRecord = {
      taskId,
      parentSessionId: caller.id,
      childSessionId: childSession.id,
      subagentSlug: matchedSubagent?.slug ?? requestedSubagent?.toLowerCase() ?? null,
      subagentName: matchedSubagent?.name ?? null,
      subagentTools: matchedSubagent?.tools ? [...matchedSubagent.tools] : [],
      modelId,
      role,
      title: childSession.title || title,
      task,
      isolation,
      waitMode,
      worktreePath,
      status: "cancelled",
      summary: cancelReason,
      error: null,
      deliveredToParent: true,
      startedAt: now,
      finishedAt: now,
      completionPromise: Promise.resolve(),
    };
    ctx.cancelledTaskIds.add(taskId);
    ctx.tasksById.set(taskId, cancelledRecord);
    ctx.taskIdByChildSession.set(childSession.id, taskId);
    ctx.delegationDepthBySession.set(childSession.id, depth + 1);
    releaseOneReservation();
    if (isWorkerRecord) {
      await ctx.deps
        .updateWorkerStatus({
          sessionId: childSession.id,
          status: "cancelled",
          summary: cancelReason,
        })
        .catch(() => {});
    }
    ctx.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
    ctx.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
    ctx.pruneOldCompletedTasks();
    return cancelledRecord;
  }

  const record: DelegatedTaskRecord = {
    taskId,
    parentSessionId: caller.id,
    childSessionId: childSession.id,
    subagentSlug: matchedSubagent?.slug ?? requestedSubagent?.toLowerCase() ?? null,
    subagentName: matchedSubagent?.name ?? null,
    subagentTools: matchedSubagent?.tools ? [...matchedSubagent.tools] : [],
    modelId,
    role,
    title: childSession.title || title,
    task,
    isolation,
    waitMode,
    worktreePath,
    status: "running",
    summary: null,
    error: null,
    deliveredToParent: false,
    startedAt: now,
    finishedAt: null,
    completionPromise: Promise.resolve(),
  };

  ctx.tasksById.set(taskId, record);
  ctx.taskIdByChildSession.set(childSession.id, taskId);
  ctx.delegationDepthBySession.set(childSession.id, depth + 1);
  releaseOneReservation();

  if (waitMode === "wait") {
    ctx.syncWaitTaskIds.add(taskId);
  }

  ctx.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
  ctx.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
  if (isWorkerRecord && emitOpenWorkPanel) {
    ctx.deps.emitEvent({ type: "open_work_panel", tab: "workers" });
  }

  record.completionPromise = (async () => {
    try {
      if (ctx.cancelledTaskIds.has(taskId)) {
        return;
      }
      if (isWorkerRecord) {
        await ctx.deps
          .updateWorkerStatus({ sessionId: childSession.id, status: "running" })
          .catch(() => {});
      }
      if (ctx.cancelledTaskIds.has(taskId)) {
        if (isWorkerRecord) {
          await ctx.deps
            .updateWorkerStatus({
              sessionId: childSession.id,
              status: "cancelled",
              summary: record.summary,
            })
            .catch(() => {});
        }
        return;
      }
      const res = await ctx.deps.runTurnAndWait(
        {
          sessionId: childSession.id,
          text: task,
        },
        effectiveSubagentOverride ? { overrideSubagent: effectiveSubagentOverride } : undefined,
      );
      if (!ctx.cancelledTaskIds.has(taskId)) {
        const blocks = await ctx.deps.listTranscript(childSession.id).catch(() => []);
        const summary = extractLatestAssistantReply(blocks);
        const emptyDiag = !summary ? extractEmptyReplyDiagnostics(blocks) : null;
        if (res.status === "completed" && !summary && emptyDiag) {
          record.summary = emptyDiag;
          record.error = emptyDiag;
          record.status = "failed";
        } else {
          record.summary = summary ?? res.error ?? emptyDiag ?? null;
          record.error =
            res.status === "error" ? (res.error ?? emptyDiag ?? "Child turn failed") : null;
          record.status =
            res.status === "completed"
              ? "completed"
              : res.status === "cancelled"
                ? "cancelled"
                : "failed";
        }
      }
    } catch (err) {
      if (!ctx.cancelledTaskIds.has(taskId)) {
        const msg = err instanceof Error ? err.message : String(err);
        record.status = "failed";
        record.error = msg;
        record.summary = msg;
      }
    } finally {
      record.finishedAt = record.finishedAt ?? Date.now();
      if (isWorkerRecord && !ctx.cancelledTaskIds.has(taskId)) {
        await ctx.deps
          .updateWorkerStatus({
            sessionId: childSession.id,
            status: record.status,
            summary: record.summary,
          })
          .catch(() => {});
      }
      ctx.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
      ctx.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
      if (!ctx.syncWaitTaskIds.has(taskId)) {
        maybeAutoWakeParent(ctx, caller.id);
      }
    }
  })();

  return record;
}

export async function executeDelegateTask(
  ctx: OrchestrationDispatchContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const rawBatch = Array.isArray(args.tasks) ? args.tasks : null;
  if (rawBatch !== null) {
    return await executeDelegateTaskBatch(ctx, caller, rawBatch, args, signal);
  }

  const task = asString(args.task)?.trim();
  if (!task) {
    throw new Error("'task' (or a non-empty 'tasks' array) is required.");
  }

  const depth = await ctx.computeDelegationDepth(caller);
  if (depth >= MAX_DELEGATION_DEPTH) {
    throw new Error(
      `Delegation depth limit (${MAX_DELEGATION_DEPTH}) reached. Complete this task directly instead of spawning deeper child sessions.`,
    );
  }

  const waitMode: "wait" | "async" = args.mode === "async" ? "async" : "wait";
  const timeoutMs = clampDelegateTimeout(asNumber(args.timeoutMs));
  const startCancelEpoch = ctx.getParentCancelEpoch(caller.id);

  const cfg = await ctx.deps.getConfig();
  const budget = checkConcurrencyBudget({
    activeCount: ctx.getActiveTaskCount(),
    requestedCount: 1,
    maxAllowed: cfg.maxConcurrentWorkers,
    resourceLabel: "Delegated worker",
  });
  if (!budget.ok) {
    throw new Error(budget.error);
  }

  // Synchronously reserve a slot before any async/throwing validation to eliminate TOCTOU races
  // and track pending synchronous reservations per parent for the Fan-In Barrier.
  ctx.adjustPendingReservations(1);
  if (waitMode === "wait") {
    ctx.adjustPendingSyncReservation(caller.id, 1);
  }
  let reservationReleased = false;
  const releaseReservation = () => {
    if (!reservationReleased) {
      reservationReleased = true;
      ctx.adjustPendingReservations(-1);
      if (waitMode === "wait") {
        ctx.adjustPendingSyncReservation(caller.id, -1);
      }
    }
  };

  let callerProject: Project | null = null;
  let allSubagents: CustomSubagent[] = [];
  try {
    const projects = caller.projectId ? await ctx.deps.listProjects().catch(() => []) : [];
    callerProject = caller.projectId
      ? (projects.find((p) => p.id === caller.projectId) ?? null)
      : null;
    const effectiveProjectPath = caller.worktreePath ?? callerProject?.rootPath ?? null;
    if (asString(args.subagent)?.trim() && ctx.deps.listSubagents) {
      allSubagents = await ctx.deps.listSubagents(effectiveProjectPath).catch(() => []);
    }
  } catch (err) {
    releaseReservation();
    throw err;
  }

  const record = await launchSingleDelegatedTask(ctx, {
    caller,
    depth,
    cfg,
    callerProject,
    allSubagents,
    waitMode,
    itemArgs: args,
    releaseOneReservation: releaseReservation,
    emitOpenWorkPanel: true,
    signal,
    startCancelEpoch,
  });

  let waitTimedOut = false;
  if (waitMode === "wait" && record.status === "running") {
    let waitTimer: NodeJS.Timeout | null = null;
    let onAbort: (() => void) | null = null;
    const races: Array<Promise<"done" | "timeout" | "aborted">> = [
      record.completionPromise.then(() => "done" as const),
      new Promise<"timeout">((resolve) => {
        waitTimer = setTimeout(() => resolve("timeout"), timeoutMs);
      }),
    ];
    if (signal) {
      races.push(
        new Promise<"aborted">((resolve) => {
          if (signal.aborted) {
            resolve("aborted");
            return;
          }
          onAbort = () => resolve("aborted");
          signal.addEventListener("abort", onAbort, { once: true });
        }),
      );
    }
    const winner = await Promise.race(races).finally(() => {
      if (waitTimer) clearTimeout(waitTimer);
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
    });
    ctx.syncWaitTaskIds.delete(record.taskId);
    if (winner === "done") {
      record.deliveredToParent = true;
      ctx.pruneOldCompletedTasks();
    } else if (winner === "aborted") {
      if (record.status === "running") {
        await cancelSingleTask(ctx, record, "Cancelled because caller tool call was aborted");
        ctx.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
      }
      ctx.pruneOldCompletedTasks();
    } else {
      waitTimedOut = winner === "timeout";
      if (record.status !== "running" && !record.deliveredToParent) {
        maybeAutoWakeParent(ctx, caller.id);
      }
    }
  }

  return formatTaskRecord(record, waitTimedOut);
}

async function executeDelegateTaskBatch(
  ctx: OrchestrationDispatchContext,
  caller: Session,
  rawBatch: unknown[],
  topArgs: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  if (rawBatch.length === 0) {
    throw new Error("'tasks' must be a non-empty array.");
  }
  if (rawBatch.length > MAX_BATCH_DELEGATE_TASKS) {
    throw new Error(
      `Too many parallel tasks (${rawBatch.length}). At most ${MAX_BATCH_DELEGATE_TASKS} tasks can be delegated in a single batch.`,
    );
  }

  const items: Record<string, unknown>[] = rawBatch.map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`tasks[${idx}] must be an object with a non-empty 'task' string.`);
    }
    const obj = entry as Record<string, unknown>;
    const text = asString(obj.task)?.trim();
    if (!text) {
      throw new Error(`tasks[${idx}].task is required and must be non-empty.`);
    }
    return obj;
  });

  const depth = await ctx.computeDelegationDepth(caller);
  if (depth >= MAX_DELEGATION_DEPTH) {
    throw new Error(
      `Delegation depth limit (${MAX_DELEGATION_DEPTH}) reached. Complete this task directly instead of spawning deeper child sessions.`,
    );
  }

  const waitMode: "wait" | "async" = topArgs.mode === "async" ? "async" : "wait";
  const timeoutMs = clampDelegateTimeout(asNumber(topArgs.timeoutMs));
  const startCancelEpoch = ctx.getParentCancelEpoch(caller.id);
  const defaultPermissionMode = asPermissionMode(topArgs.permissionMode);
  const defaultBackendId = asString(topArgs.backendId)?.trim() || undefined;
  const defaultIsolation: "shared" | "worktree" | undefined =
    topArgs.isolation === "worktree"
      ? "worktree"
      : topArgs.isolation === "shared"
        ? "shared"
        : undefined;

  const cfg = await ctx.deps.getConfig();
  const budget = checkConcurrencyBudget({
    activeCount: ctx.getActiveTaskCount(),
    requestedCount: items.length,
    maxAllowed: cfg.maxConcurrentWorkers,
    resourceLabel: "Delegated worker",
  });
  if (!budget.ok) {
    throw new Error(budget.error);
  }

  // Reserve all slots synchronously up front so concurrent callers respect maxConcurrentWorkers
  // and the Fan-In Barrier sees all in-flight synchronous launches.
  ctx.adjustPendingReservations(items.length);
  if (waitMode === "wait") {
    ctx.adjustPendingSyncReservation(caller.id, items.length);
  }
  const releasedFlags = new Array<boolean>(items.length).fill(false);
  const releaseSlot = (index: number) => {
    if (!releasedFlags[index]) {
      releasedFlags[index] = true;
      ctx.adjustPendingReservations(-1);
      if (waitMode === "wait") {
        ctx.adjustPendingSyncReservation(caller.id, -1);
      }
    }
  };
  const releaseAllRemaining = () => {
    for (let i = 0; i < items.length; i += 1) {
      releaseSlot(i);
    }
  };

  const isBatchCancelled = () =>
    Boolean(signal?.aborted) ||
    (waitMode === "wait" && ctx.getParentCancelEpoch(caller.id) !== startCancelEpoch);

  let callerProject: Project | null = null;
  let allSubagents: CustomSubagent[] = [];
  try {
    const projects = caller.projectId ? await ctx.deps.listProjects().catch(() => []) : [];
    callerProject = caller.projectId
      ? (projects.find((p) => p.id === caller.projectId) ?? null)
      : null;
    const effectiveProjectPath = caller.worktreePath ?? callerProject?.rootPath ?? null;
    const needsSubagents = items.some((it) => Boolean(asString(it.subagent)?.trim()));
    if (needsSubagents && ctx.deps.listSubagents) {
      allSubagents = await ctx.deps.listSubagents(effectiveProjectPath).catch(() => []);
    }
  } catch (err) {
    releaseAllRemaining();
    throw err;
  }

  if (isBatchCancelled()) {
    releaseAllRemaining();
    const cancelledResults = items.map((item, idx) => ({
      taskId: null,
      childSessionId: null,
      parentSessionId: caller.id,
      ...(asString(item.subagent)?.trim()
        ? { subagentSlug: asString(item.subagent)?.trim()?.toLowerCase() }
        : {}),
      role: asString(item.role)?.trim() || "Worker",
      title: asString(item.title)?.trim() || `Subtask ${idx + 1}`,
      status: "cancelled",
      workState: "result_available",
      summary: "Cancelled before child sessions were created",
      error: null,
      waitTimedOut: false,
    }));
    return {
      batch: true,
      mode: waitMode,
      totalCount: cancelledResults.length,
      completedCount: 0,
      runningCount: 0,
      failedCount: 0,
      cancelledCount: cancelledResults.length,
      waitTimedOut: false,
      runningSessionIds: [],
      results: cancelledResults,
    };
  }

  // Launch ALL child subagents concurrently in parallel via Promise.allSettled.
  // Pass `signal` & `startCancelEpoch` so any sibling still in async spawn/worktree creation
  // aborts cleanly if parent is stopped or HTTP connection drops mid-launch.
  const launchResults = await Promise.allSettled(
    items.map((itemArgs, idx) =>
      launchSingleDelegatedTask(ctx, {
        caller,
        depth,
        cfg,
        callerProject,
        allSubagents,
        waitMode,
        itemArgs: defaultBackendId
          ? { ...itemArgs, __defaultBackendId: defaultBackendId }
          : itemArgs,
        defaultPermissionMode,
        defaultIsolation,
        releaseOneReservation: () => releaseSlot(idx),
        emitOpenWorkPanel: idx === 0,
        signal,
        startCancelEpoch,
      }),
    ),
  );
  releaseAllRemaining();

  const launchedRecords: DelegatedTaskRecord[] = [];
  for (const r of launchResults) {
    if (r.status === "fulfilled") {
      launchedRecords.push(r.value);
    }
  }

  // If cancellation occurred during parallel launch, immediately cancel any siblings
  // that finished spawning right before the epoch bump / signal abort.
  if (isBatchCancelled()) {
    const stillRunning = launchedRecords.filter((r) => r.status === "running");
    if (stillRunning.length > 0) {
      await Promise.allSettled(
        stillRunning.map((r) =>
          cancelSingleTask(ctx, r, "Cancelled because parent session was stopped during launch"),
        ),
      );
      ctx.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
    }
  }

  let waitTimedOut = false;
  const runningToAwait = launchedRecords.filter((r) => r.status === "running");
  if (waitMode === "wait" && runningToAwait.length > 0) {
    let waitTimer: NodeJS.Timeout | null = null;
    let onAbort: (() => void) | null = null;
    const races: Array<Promise<"done" | "timeout" | "aborted">> = [
      Promise.allSettled(runningToAwait.map((r) => r.completionPromise)).then(
        () => "done" as const,
      ),
      new Promise<"timeout">((resolve) => {
        waitTimer = setTimeout(() => resolve("timeout"), timeoutMs);
      }),
    ];
    if (signal) {
      races.push(
        new Promise<"aborted">((resolve) => {
          if (signal.aborted) {
            resolve("aborted");
            return;
          }
          onAbort = () => resolve("aborted");
          signal.addEventListener("abort", onAbort, { once: true });
        }),
      );
    }
    const winner = await Promise.race(races).finally(() => {
      if (waitTimer) clearTimeout(waitTimer);
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
    });

    for (const rec of launchedRecords) {
      ctx.syncWaitTaskIds.delete(rec.taskId);
    }

    if (winner === "done") {
      for (const rec of launchedRecords) {
        rec.deliveredToParent = true;
      }
      ctx.pruneOldCompletedTasks();
    } else if (winner === "timeout") {
      waitTimedOut = launchedRecords.some((r) => r.status === "running");
      for (const rec of launchedRecords) {
        if (rec.status !== "running") {
          rec.deliveredToParent = true;
        }
      }
      ctx.pruneOldCompletedTasks();
    } else if (winner === "aborted") {
      // Cancel still-running sync tasks from this aborted batch and refresh UI immediately.
      const toCancel = launchedRecords.filter((r) => r.status === "running");
      await Promise.allSettled(
        toCancel.map((r) =>
          cancelSingleTask(ctx, r, "Cancelled because caller tool call was aborted"),
        ),
      );
      if (toCancel.length > 0) {
        ctx.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
      }
      ctx.pruneOldCompletedTasks();
    }
  }

  const results: Array<Record<string, unknown>> = launchResults.map((settled, idx) => {
    if (settled.status === "fulfilled") {
      const rec = settled.value;
      return formatTaskRecord(rec, waitTimedOut && rec.status === "running");
    }
    const item = items[idx] ?? {};
    const msg = settled.reason instanceof Error ? settled.reason.message : String(settled.reason);
    return {
      taskId: null,
      childSessionId: null,
      parentSessionId: caller.id,
      ...(asString(item.subagent)?.trim()
        ? { subagentSlug: asString(item.subagent)?.trim()?.toLowerCase() }
        : {}),
      role: asString(item.role)?.trim() || "Worker",
      title: asString(item.title)?.trim() || `Subtask ${idx + 1}`,
      status: "failed",
      workState: "result_available",
      summary: null,
      error: msg,
      waitTimedOut: false,
    };
  });

  const completedCount = results.filter((r) => r.status === "completed").length;
  const runningSessionIds = launchedRecords
    .filter((r) => r.status === "running")
    .map((r) => r.childSessionId);
  const failedCount = results.filter((r) => r.status === "failed").length;
  const cancelledCount = results.filter((r) => r.status === "cancelled").length;

  return {
    batch: true,
    mode: waitMode,
    totalCount: results.length,
    completedCount,
    runningCount: runningSessionIds.length,
    failedCount,
    cancelledCount,
    waitTimedOut,
    runningSessionIds,
    results,
    ...(runningSessionIds.length > 0 && waitTimedOut
      ? {
          next: `Some parallel child subagents are still running after the wait slice. Do NOT conclude yet — call session_wait(sessionIds=${JSON.stringify(runningSessionIds)}, timeoutMs=150000) to wait for the remaining subagents to settle.`,
        }
      : {}),
  };
}

export async function executeTaskStatus(
  ctx: OrchestrationDispatchContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const id = asString(args.taskId)?.trim();
  if (!id) throw new Error("'taskId' is required.");

  const record =
    ctx.tasksById.get(id) ??
    (() => {
      const mapped = ctx.taskIdByChildSession.get(id);
      return mapped ? ctx.tasksById.get(mapped) : undefined;
    })();

  if (!record) {
    throw new Error(`Delegated task not found: ${id}`);
  }
  if (record.parentSessionId !== caller.id) {
    throw new Error(`Task "${id}" does not belong to the calling session.`);
  }
  if (record.status !== "running") {
    record.deliveredToParent = true;
  }
  return formatTaskRecord(record, false);
}

export async function executeTaskCancel(
  ctx: OrchestrationDispatchContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const id = asString(args.taskId)?.trim();
  if (!id) throw new Error("'taskId' is required.");

  const record =
    ctx.tasksById.get(id) ??
    (() => {
      const mapped = ctx.taskIdByChildSession.get(id);
      return mapped ? ctx.tasksById.get(mapped) : undefined;
    })();
  if (!record) {
    throw new Error(`Delegated task not found: ${id}`);
  }
  if (record.parentSessionId !== caller.id) {
    throw new Error(`Task "${id}" does not belong to the calling session.`);
  }
  if (record.status !== "running") {
    return { taskId: record.taskId, status: record.status };
  }

  ctx.cancelledTaskIds.add(record.taskId);
  record.deliveredToParent = true;
  record.status = "cancelled";
  record.summary = asString(args.reason)?.trim() || "Cancelled by parent session";
  record.finishedAt = Date.now();
  await ctx.deps.cancelTurn(record.childSessionId);
  await ctx.deps
    .updateWorkerStatus({
      sessionId: record.childSessionId,
      status: "cancelled",
      summary: record.summary,
    })
    .catch(() => {});
  ctx.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
  return { taskId: record.taskId, status: "cancelled" };
}
