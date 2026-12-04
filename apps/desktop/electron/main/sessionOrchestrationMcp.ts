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
import { resolveSubagentExecutionSpec } from "./builtinSubagents.ts";
import {
  asNumber,
  asPermissionMode,
  asString,
  assertTargetWithinCallerLimits,
  clampDelegateTimeout,
  DEFAULT_BARRIER_MAX_WAIT_MS,
  type DelegatedTaskRecord,
  extractEmptyReplyDiagnostics,
  extractLatestAssistantReply,
  formatTaskRecord,
  MAX_BATCH_DELEGATE_TASKS,
  MAX_DELEGATION_DEPTH,
  McpSessionTokenRegistry,
  PERMISSION_MODE_RANK,
  RUNNING_DELEGATED_TASK_NEXT,
  resolveDelegatedModes,
  SESSION_MODE_WRITE_RANK,
  type SessionOrchestrationDeps,
} from "./mcp/orchestrationHelpers.ts";
import {
  executeSessionInterrupt,
  executeSessionLaunch,
  executeSessionList,
  executeSessionRead,
  executeSessionSend,
  executeSessionWait,
  type OrchestrationSessionContext,
} from "./mcp/orchestrationSessionHandlers.ts";
import {
  dispatchIdleWakeupDeliveries as dispatchTeamIdleWakeupDeliveries,
  executeTeamClaimFiles,
  executeTeamReleaseFiles,
  executeTeamTaskClaim,
  executeTeamTaskCreate,
  executeTeamTaskList,
  executeTeamTaskUpdate,
  type OrchestrationTeamContext,
} from "./mcp/orchestrationTeamHandlers.ts";
import {
  type McpToolSpec,
  SESSION_ORCHESTRATION_MCP_TOOLS,
} from "./mcp/orchestrationToolSchemas.ts";
import { checkConcurrencyBudget } from "./orchestratorService.ts";
import type { IdleWakeupDelivery } from "./teamCoordinationService.ts";

export type { McpToolSpec, SessionOrchestrationDeps };
export {
  assertTargetWithinCallerLimits,
  McpSessionTokenRegistry,
  PERMISSION_MODE_RANK,
  RUNNING_DELEGATED_TASK_NEXT,
  resolveDelegatedModes,
  SESSION_MODE_WRITE_RANK,
  SESSION_ORCHESTRATION_MCP_TOOLS,
};

export class SessionOrchestrationMcpService {
  private readonly deps: SessionOrchestrationDeps;
  private readonly tasksById = new Map<string, DelegatedTaskRecord>();
  private readonly taskIdByChildSession = new Map<string, string>();
  private readonly delegationDepthBySession = new Map<string, number>();
  private readonly cancelledTaskIds = new Set<string>();
  private readonly syncWaitTaskIds = new Set<string>();
  private readonly activeSyncIdleWaitPairs = new Map<string, number>();
  private readonly pendingSyncReservationsByParent = new Map<string, number>();
  private readonly parentCancelEpoch = new Map<string, number>();
  private pendingReservations = 0;
  private readonly activeTaskCount = () =>
    [...this.tasksById.values()].filter((t) => t.status === "running").length +
    this.pendingReservations;

  private getParentCancelEpoch(parentSessionId: string): number {
    return this.parentCancelEpoch.get(parentSessionId) ?? 0;
  }

  private bumpParentCancelEpoch(parentSessionId: string): void {
    this.parentCancelEpoch.set(parentSessionId, this.getParentCancelEpoch(parentSessionId) + 1);
  }

  private adjustPendingSyncReservation(parentSessionId: string, delta: number): void {
    const next = Math.max(
      0,
      (this.pendingSyncReservationsByParent.get(parentSessionId) ?? 0) + delta,
    );
    if (next === 0) {
      this.pendingSyncReservationsByParent.delete(parentSessionId);
    } else {
      this.pendingSyncReservationsByParent.set(parentSessionId, next);
    }
  }

  constructor(deps: SessionOrchestrationDeps) {
    this.deps = deps;
  }

  private pruneOldCompletedTasks(): void {
    const MAX_RETAINED_TASKS = 200;
    if (this.tasksById.size <= MAX_RETAINED_TASKS) return;
    const completed = [...this.tasksById.values()]
      .filter((t) => t.status !== "running" && t.deliveredToParent)
      .sort((a, b) => (a.finishedAt ?? a.startedAt) - (b.finishedAt ?? b.startedAt));
    const excess = this.tasksById.size - MAX_RETAINED_TASKS;
    for (const item of completed.slice(0, excess)) {
      this.tasksById.delete(item.taskId);
      this.taskIdByChildSession.delete(item.childSessionId);
      this.cancelledTaskIds.delete(item.taskId);
    }
  }

  async assertCallerCanExecRemote(callerSessionId: string): Promise<void> {
    const caller = await this.requireLiveCaller(callerSessionId);
    if (caller.mode === "plan" || caller.permissionMode === "ask") {
      throw new Error(
        `Session "${caller.title}" is in ${caller.mode}/${caller.permissionMode} mode and cannot execute remote shell commands via ssh_exec.`,
      );
    }
  }

  isOrchestrationTool(name: string): boolean {
    return SESSION_ORCHESTRATION_MCP_TOOLS.some((t) => t.name === name);
  }

  private async requireLiveCaller(callerSessionId: string | null): Promise<Session> {
    if (!callerSessionId) {
      throw new Error("Cross-session tools require a session-scoped MCP credential.");
    }
    const caller = await this.deps.getSession(callerSessionId);
    if (!caller) {
      throw new Error(`Calling session not found: ${callerSessionId}`);
    }
    if (caller.archived) {
      throw new Error("Archived sessions cannot orchestrate other sessions.");
    }
    return caller;
  }

  private async computeDelegationDepth(session: Session): Promise<number> {
    const tracked = this.delegationDepthBySession.get(session.id) ?? 0;
    let depth = 0;
    let current: Session | null = session;
    const visited = new Set<string>([session.id]);
    while (current?.parentSessionId && depth < MAX_DELEGATION_DEPTH + 2) {
      if (visited.has(current.parentSessionId)) break;
      visited.add(current.parentSessionId);
      depth += 1;
      current = await this.deps.getSession(current.parentSessionId);
    }
    return Math.max(depth, tracked);
  }

  isChildTaskRunning(childSessionId: string): boolean {
    const taskId = this.taskIdByChildSession.get(childSessionId);
    if (!taskId) return false;
    const record = this.tasksById.get(taskId);
    return record?.status === "running";
  }

  hasPendingSyncChildrenForParent(parentSessionId: string): boolean {
    if ((this.pendingSyncReservationsByParent.get(parentSessionId) ?? 0) > 0) {
      return true;
    }
    for (const t of this.tasksById.values()) {
      if (
        t.parentSessionId === parentSessionId &&
        t.waitMode === "wait" &&
        (t.status === "running" || !t.deliveredToParent)
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Engine-level Fan-In Barrier: waits until ALL synchronous (`mode="wait"`) delegated children
   * of `parentSessionId` have settled, marks them delivered so no post-hoc wakeups ever fire,
   * and returns a consolidated prompt for the parent session to synthesize the final conclusion
   * inside the exact same turn.
   */
  async awaitPendingSyncChildrenForParent(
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
      [...this.tasksById.values()].filter(
        (t) =>
          t.parentSessionId === parentSessionId &&
          t.waitMode === "wait" &&
          (t.status === "running" || !t.deliveredToParent),
      );

    const hasInFlightReservations = () =>
      (this.pendingSyncReservationsByParent.get(parentSessionId) ?? 0) > 0;

    if (collectPending().length === 0 && !hasInFlightReservations()) return null;

    let timedOut = false;

    // Wait in a loop until every `mode="wait"` child (including any in-flight reservations
    // currently creating child sessions) has reached a terminal state, parent is cancelled,
    // or the overall safety deadline expires.
    for (;;) {
      if (isCancelled()) {
        await this.cancelWaitingTasksForParent(parentSessionId, {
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

      const winner = await Promise.race([workPromise, cancelPromise, timeoutPromise]).finally(
        () => {
          if (pollTimer) clearInterval(pollTimer);
          if (timeoutTimer) clearTimeout(timeoutTimer);
        },
      );

      if (winner === "cancelled" || isCancelled()) {
        await this.cancelWaitingTasksForParent(parentSessionId, {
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

    const undelivered = [...this.tasksById.values()].filter(
      (t) => t.parentSessionId === parentSessionId && t.waitMode === "wait" && !t.deliveredToParent,
    );
    if (undelivered.length === 0) return null;

    const settledItems = undelivered.filter((item) => item.status !== "running");
    const stillRunningItems = undelivered.filter((item) => item.status === "running");

    for (const item of settledItems) {
      item.deliveredToParent = true;
    }
    this.pruneOldCompletedTasks();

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
  markChildSessionCancelled(
    childSessionId: string,
    reason = "Cancelled",
  ): { parentSessionId: string; taskId: string } | null {
    const taskId = this.taskIdByChildSession.get(childSessionId);
    if (!taskId) return null;
    const record = this.tasksById.get(taskId);
    if (record?.status !== "running") return null;

    this.cancelledTaskIds.add(record.taskId);
    this.syncWaitTaskIds.delete(record.taskId);
    record.deliveredToParent = true;
    record.status = "cancelled";
    record.summary = reason;
    record.finishedAt = record.finishedAt ?? Date.now();
    this.pruneOldCompletedTasks();
    void this.deps
      .updateWorkerStatus({
        sessionId: record.childSessionId,
        status: "cancelled",
        summary: record.summary,
      })
      .catch(() => {});
    this.deps.emitEvent({ type: "workers_updated", parentSessionId: record.parentSessionId });
    this.deps.emitEvent({ type: "sessions_updated", sessionId: record.childSessionId });
    return { parentSessionId: record.parentSessionId, taskId: record.taskId };
  }

  private maybeAutoWakeParent(parentSessionId: string): void {
    // Only explicit `mode="async"` delegated tasks are permitted to auto-wake a parent
    // session across turns. Synchronous `mode="wait"` tasks deliver results inline via
    // `delegate_task` or `session_wait`, and are cancelled when the parent turn settles.
    const asyncSiblings = [...this.tasksById.values()].filter(
      (t) => t.parentSessionId === parentSessionId && t.waitMode === "async",
    );
    const stillRunning = asyncSiblings.some((t) => t.status === "running");
    if (stillRunning) return;

    const undelivered = asyncSiblings.filter(
      (t) => !t.deliveredToParent && !this.syncWaitTaskIds.has(t.taskId),
    );
    if (undelivered.length === 0) return;

    for (const item of undelivered) {
      item.deliveredToParent = true;
    }
    this.pruneOldCompletedTasks();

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

    void this.deps
      .sendPrompt({
        sessionId: parentSessionId,
        text: lines.join("\n").trim(),
      })
      .catch(() => {
        // Parent may have been deleted or archived before wake
      });
  }

  private async cancelSingleTask(record: DelegatedTaskRecord, reason: string): Promise<void> {
    this.cancelledTaskIds.add(record.taskId);
    this.syncWaitTaskIds.delete(record.taskId);
    record.deliveredToParent = true;
    record.status = "cancelled";
    record.summary = reason;
    record.finishedAt = Date.now();
    // Persist cancelled workerStatus BEFORE awaiting runtime cancellation so a slow/wedged
    // child ACP process can never leave the DB/UI stuck in "running".
    await this.deps
      .updateWorkerStatus({
        sessionId: record.childSessionId,
        status: "cancelled",
        summary: record.summary,
      })
      .catch(() => {});
    this.deps.emitEvent({ type: "sessions_updated", sessionId: record.childSessionId });
    let cancelTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        this.deps.cancelTurn(record.childSessionId).catch(() => {}),
        new Promise<void>((resolve) => {
          cancelTimer = setTimeout(resolve, 4_000);
          cancelTimer.unref?.();
        }),
      ]);
    } finally {
      if (cancelTimer) clearTimeout(cancelTimer);
    }
  }

  async cancelWaitingTasksForParent(
    parentSessionId: string,
    options?: { includeAsync?: boolean; reason?: string },
  ): Promise<void> {
    // Bump parent cancel epoch immediately so any in-flight `spawnWorkerSession` or
    // `createWorktreeSession` calls that have not yet registered into `tasksById` abort
    // instead of escaping as orphaned running workers.
    this.bumpParentCancelEpoch(parentSessionId);
    const includeAsync = options?.includeAsync === true;
    const reason = options?.reason ?? "Cancelled because parent session was stopped";

    const matchingTasks = [...this.tasksById.values()].filter(
      (t) =>
        t.parentSessionId === parentSessionId &&
        (includeAsync || t.waitMode === "wait" || this.syncWaitTaskIds.has(t.taskId)),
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

    await Promise.all(runningChildren.map((record) => this.cancelSingleTask(record, reason)));
    if (runningChildren.length > 0) {
      this.deps.emitEvent({ type: "workers_updated", parentSessionId });
    }
    this.pruneOldCompletedTasks();
  }

  async handleToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null,
    signal?: AbortSignal,
  ): Promise<{
    content: Array<{ type: "text"; text: string }>;
    isError?: boolean;
  }> {
    try {
      switch (name) {
        case "delegate_task":
          return this.ok(await this.delegateTask(callerSessionId, args, signal));
        case "task_status":
          return this.ok(await this.taskStatus(callerSessionId, args));
        case "task_cancel":
          return this.ok(await this.taskCancel(callerSessionId, args));
        case "session_list":
          return this.ok(await this.sessionList(callerSessionId, args));
        case "session_read":
          return this.ok(await this.sessionRead(callerSessionId, args));
        case "session_send":
          return this.ok(await this.sessionSend(callerSessionId, args));
        case "session_wait":
          return this.ok(await this.sessionWait(callerSessionId, args));
        case "session_launch":
          return this.ok(await this.sessionLaunch(callerSessionId, args));
        case "session_interrupt":
          return this.ok(await this.sessionInterrupt(callerSessionId, args));
        case "team_task_create":
          return this.ok(await this.teamTaskCreate(callerSessionId, args));
        case "team_task_list":
          return this.ok(await this.teamTaskList(callerSessionId, args));
        case "team_task_claim":
          return this.ok(await this.teamTaskClaim(callerSessionId, args));
        case "team_task_update":
          return this.ok(await this.teamTaskUpdate(callerSessionId, args));
        case "team_claim_files":
          return this.ok(await this.teamClaimFiles(callerSessionId, args));
        case "team_release_files":
          return this.ok(await this.teamReleaseFiles(callerSessionId, args));
        default:
          return {
            content: [{ type: "text", text: `Unknown orchestration tool: ${name}` }],
            isError: true,
          };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: "text", text: `Orchestration tool "${name}" error: ${message}` }],
        isError: true,
      };
    }
  }

  private ok(payload: unknown): { content: Array<{ type: "text"; text: string }> } {
    return {
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    };
  }

  private async launchSingleDelegatedTask(params: {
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
  }): Promise<DelegatedTaskRecord> {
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
        this.getParentCancelEpoch(caller.id) !== startCancelEpoch);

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
        if (!caller.projectId || !this.deps.createWorktreeSession) {
          throw new Error(
            "Worktree isolation requires the caller session to belong to a Git project.",
          );
        }
        const proj = callerProject;
        if (!proj) {
          throw new Error(`Project not found for worktree isolation: ${caller.projectId}`);
        }
        const createdWt = await this.deps.createWorktreeSession({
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
        childSession = await this.deps.spawnWorkerSession({
          parentSessionId: caller.id,
          role,
          task,
          mode,
          permissionMode,
          modelId,
          thoughtLevel: effectiveThoughtLevel ?? undefined,
          backendId: effectiveWorkerBackendId,
        });
        if (this.deps.updateSessionTitle && title) {
          await this.deps.updateSessionTitle(childSession.id, title).catch(() => {});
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
      this.cancelledTaskIds.add(taskId);
      this.tasksById.set(taskId, cancelledRecord);
      this.taskIdByChildSession.set(childSession.id, taskId);
      this.delegationDepthBySession.set(childSession.id, depth + 1);
      releaseOneReservation();
      if (isWorkerRecord) {
        await this.deps
          .updateWorkerStatus({
            sessionId: childSession.id,
            status: "cancelled",
            summary: cancelReason,
          })
          .catch(() => {});
      }
      this.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
      this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
      this.pruneOldCompletedTasks();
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

    this.tasksById.set(taskId, record);
    this.taskIdByChildSession.set(childSession.id, taskId);
    this.delegationDepthBySession.set(childSession.id, depth + 1);
    releaseOneReservation();

    if (waitMode === "wait") {
      this.syncWaitTaskIds.add(taskId);
    }

    this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
    this.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
    if (isWorkerRecord && emitOpenWorkPanel) {
      this.deps.emitEvent({ type: "open_work_panel", tab: "workers" });
    }

    record.completionPromise = (async () => {
      try {
        if (this.cancelledTaskIds.has(taskId)) {
          return;
        }
        if (isWorkerRecord) {
          await this.deps
            .updateWorkerStatus({ sessionId: childSession.id, status: "running" })
            .catch(() => {});
        }
        if (this.cancelledTaskIds.has(taskId)) {
          if (isWorkerRecord) {
            await this.deps
              .updateWorkerStatus({
                sessionId: childSession.id,
                status: "cancelled",
                summary: record.summary,
              })
              .catch(() => {});
          }
          return;
        }
        const res = await this.deps.runTurnAndWait(
          {
            sessionId: childSession.id,
            text: task,
          },
          effectiveSubagentOverride ? { overrideSubagent: effectiveSubagentOverride } : undefined,
        );
        if (!this.cancelledTaskIds.has(taskId)) {
          const blocks = await this.deps.listTranscript(childSession.id).catch(() => []);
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
        if (!this.cancelledTaskIds.has(taskId)) {
          const msg = err instanceof Error ? err.message : String(err);
          record.status = "failed";
          record.error = msg;
          record.summary = msg;
        }
      } finally {
        record.finishedAt = record.finishedAt ?? Date.now();
        if (isWorkerRecord && !this.cancelledTaskIds.has(taskId)) {
          await this.deps
            .updateWorkerStatus({
              sessionId: childSession.id,
              status: record.status,
              summary: record.summary,
            })
            .catch(() => {});
        }
        this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
        this.deps.emitEvent({ type: "sessions_updated", sessionId: childSession.id });
        if (!this.syncWaitTaskIds.has(taskId)) {
          this.maybeAutoWakeParent(caller.id);
        }
      }
    })();

    return record;
  }

  private async delegateTask(
    callerSessionId: string | null,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const rawBatch = Array.isArray(args.tasks) ? args.tasks : null;
    if (rawBatch !== null) {
      return await this.delegateTaskBatch(caller, rawBatch, args, signal);
    }

    const task = asString(args.task)?.trim();
    if (!task) {
      throw new Error("'task' (or a non-empty 'tasks' array) is required.");
    }

    const depth = await this.computeDelegationDepth(caller);
    if (depth >= MAX_DELEGATION_DEPTH) {
      throw new Error(
        `Delegation depth limit (${MAX_DELEGATION_DEPTH}) reached. Complete this task directly instead of spawning deeper child sessions.`,
      );
    }

    const waitMode: "wait" | "async" = args.mode === "async" ? "async" : "wait";
    const timeoutMs = clampDelegateTimeout(asNumber(args.timeoutMs));
    const startCancelEpoch = this.getParentCancelEpoch(caller.id);

    const cfg = await this.deps.getConfig();
    const budget = checkConcurrencyBudget({
      activeCount: this.activeTaskCount(),
      requestedCount: 1,
      maxAllowed: cfg.maxConcurrentWorkers,
      resourceLabel: "Delegated worker",
    });
    if (!budget.ok) {
      throw new Error(budget.error);
    }

    // Synchronously reserve a slot before any async/throwing validation to eliminate TOCTOU races
    // and track pending synchronous reservations per parent for the Fan-In Barrier.
    this.pendingReservations += 1;
    if (waitMode === "wait") {
      this.adjustPendingSyncReservation(caller.id, 1);
    }
    let reservationReleased = false;
    const releaseReservation = () => {
      if (!reservationReleased) {
        reservationReleased = true;
        this.pendingReservations = Math.max(0, this.pendingReservations - 1);
        if (waitMode === "wait") {
          this.adjustPendingSyncReservation(caller.id, -1);
        }
      }
    };

    let callerProject: Project | null = null;
    let allSubagents: CustomSubagent[] = [];
    try {
      const projects = caller.projectId ? await this.deps.listProjects().catch(() => []) : [];
      callerProject = caller.projectId
        ? (projects.find((p) => p.id === caller.projectId) ?? null)
        : null;
      const effectiveProjectPath = caller.worktreePath ?? callerProject?.rootPath ?? null;
      if (asString(args.subagent)?.trim() && this.deps.listSubagents) {
        allSubagents = await this.deps.listSubagents(effectiveProjectPath).catch(() => []);
      }
    } catch (err) {
      releaseReservation();
      throw err;
    }

    const record = await this.launchSingleDelegatedTask({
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
      this.syncWaitTaskIds.delete(record.taskId);
      if (winner === "done") {
        record.deliveredToParent = true;
        this.pruneOldCompletedTasks();
      } else if (winner === "aborted") {
        if (record.status === "running") {
          await this.cancelSingleTask(record, "Cancelled because caller tool call was aborted");
          this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
        }
        this.pruneOldCompletedTasks();
      } else {
        waitTimedOut = winner === "timeout";
        if (record.status !== "running" && !record.deliveredToParent) {
          this.maybeAutoWakeParent(caller.id);
        }
      }
    }

    return formatTaskRecord(record, waitTimedOut);
  }

  private async delegateTaskBatch(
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

    const depth = await this.computeDelegationDepth(caller);
    if (depth >= MAX_DELEGATION_DEPTH) {
      throw new Error(
        `Delegation depth limit (${MAX_DELEGATION_DEPTH}) reached. Complete this task directly instead of spawning deeper child sessions.`,
      );
    }

    const waitMode: "wait" | "async" = topArgs.mode === "async" ? "async" : "wait";
    const timeoutMs = clampDelegateTimeout(asNumber(topArgs.timeoutMs));
    const startCancelEpoch = this.getParentCancelEpoch(caller.id);
    const defaultPermissionMode = asPermissionMode(topArgs.permissionMode);
    const defaultBackendId = asString(topArgs.backendId)?.trim() || undefined;
    const defaultIsolation: "shared" | "worktree" | undefined =
      topArgs.isolation === "worktree"
        ? "worktree"
        : topArgs.isolation === "shared"
          ? "shared"
          : undefined;

    const cfg = await this.deps.getConfig();
    const budget = checkConcurrencyBudget({
      activeCount: this.activeTaskCount(),
      requestedCount: items.length,
      maxAllowed: cfg.maxConcurrentWorkers,
      resourceLabel: "Delegated worker",
    });
    if (!budget.ok) {
      throw new Error(budget.error);
    }

    // Reserve all slots synchronously up front so concurrent callers respect maxConcurrentWorkers
    // and the Fan-In Barrier sees all in-flight synchronous launches.
    this.pendingReservations += items.length;
    if (waitMode === "wait") {
      this.adjustPendingSyncReservation(caller.id, items.length);
    }
    const releasedFlags = new Array<boolean>(items.length).fill(false);
    const releaseSlot = (index: number) => {
      if (!releasedFlags[index]) {
        releasedFlags[index] = true;
        this.pendingReservations = Math.max(0, this.pendingReservations - 1);
        if (waitMode === "wait") {
          this.adjustPendingSyncReservation(caller.id, -1);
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
      (waitMode === "wait" && this.getParentCancelEpoch(caller.id) !== startCancelEpoch);

    let callerProject: Project | null = null;
    let allSubagents: CustomSubagent[] = [];
    try {
      const projects = caller.projectId ? await this.deps.listProjects().catch(() => []) : [];
      callerProject = caller.projectId
        ? (projects.find((p) => p.id === caller.projectId) ?? null)
        : null;
      const effectiveProjectPath = caller.worktreePath ?? callerProject?.rootPath ?? null;
      const needsSubagents = items.some((it) => Boolean(asString(it.subagent)?.trim()));
      if (needsSubagents && this.deps.listSubagents) {
        allSubagents = await this.deps.listSubagents(effectiveProjectPath).catch(() => []);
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
        this.launchSingleDelegatedTask({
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
            this.cancelSingleTask(r, "Cancelled because parent session was stopped during launch"),
          ),
        );
        this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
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
        this.syncWaitTaskIds.delete(rec.taskId);
      }

      if (winner === "done") {
        for (const rec of launchedRecords) {
          rec.deliveredToParent = true;
        }
        this.pruneOldCompletedTasks();
      } else if (winner === "timeout") {
        waitTimedOut = launchedRecords.some((r) => r.status === "running");
        for (const rec of launchedRecords) {
          if (rec.status !== "running") {
            rec.deliveredToParent = true;
          }
        }
        this.pruneOldCompletedTasks();
      } else if (winner === "aborted") {
        // Cancel still-running sync tasks from this aborted batch and refresh UI immediately.
        const toCancel = launchedRecords.filter((r) => r.status === "running");
        await Promise.allSettled(
          toCancel.map((r) =>
            this.cancelSingleTask(r, "Cancelled because caller tool call was aborted"),
          ),
        );
        if (toCancel.length > 0) {
          this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
        }
        this.pruneOldCompletedTasks();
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

  private async taskStatus(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const id = asString(args.taskId)?.trim();
    if (!id) throw new Error("'taskId' is required.");

    const record =
      this.tasksById.get(id) ??
      (() => {
        const mapped = this.taskIdByChildSession.get(id);
        return mapped ? this.tasksById.get(mapped) : undefined;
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

  private async taskCancel(
    callerSessionId: string | null,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const caller = await this.requireLiveCaller(callerSessionId);
    const id = asString(args.taskId)?.trim();
    if (!id) throw new Error("'taskId' is required.");

    const record =
      this.tasksById.get(id) ??
      (() => {
        const mapped = this.taskIdByChildSession.get(id);
        return mapped ? this.tasksById.get(mapped) : undefined;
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

    this.cancelledTaskIds.add(record.taskId);
    record.deliveredToParent = true;
    record.status = "cancelled";
    record.summary = asString(args.reason)?.trim() || "Cancelled by parent session";
    record.finishedAt = Date.now();
    await this.deps.cancelTurn(record.childSessionId);
    await this.deps
      .updateWorkerStatus({
        sessionId: record.childSessionId,
        status: "cancelled",
        summary: record.summary,
      })
      .catch(() => {});
    this.deps.emitEvent({ type: "workers_updated", parentSessionId: caller.id });
    return { taskId: record.taskId, status: "cancelled" };
  }

  private getSessionControlContext(): OrchestrationSessionContext {
    return {
      deps: this.deps,
      tasksById: this.tasksById,
      taskIdByChildSession: this.taskIdByChildSession,
      syncWaitTaskIds: this.syncWaitTaskIds,
      activeSyncIdleWaitPairs: this.activeSyncIdleWaitPairs,
      requireLiveCaller: (id) => this.requireLiveCaller(id),
      pruneOldCompletedTasks: () => this.pruneOldCompletedTasks(),
      maybeAutoWakeParent: (id) => this.maybeAutoWakeParent(id),
      markChildSessionCancelled: (id, reason) => this.markChildSessionCancelled(id, reason),
      dispatchIdleWakeupDeliveries: (deliveries) => this.dispatchIdleWakeupDeliveries(deliveries),
    };
  }

  private getTeamContext(): OrchestrationTeamContext {
    return {
      deps: this.deps,
      requireLiveCaller: (id) => this.requireLiveCaller(id),
    };
  }

  private async sessionList(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeSessionList(this.getSessionControlContext(), callerSessionId, args);
  }

  private async sessionRead(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeSessionRead(this.getSessionControlContext(), callerSessionId, args);
  }

  private async sessionSend(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeSessionSend(this.getSessionControlContext(), callerSessionId, args);
  }

  private async sessionWait(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeSessionWait(this.getSessionControlContext(), callerSessionId, args);
  }

  private async sessionLaunch(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeSessionLaunch(this.getSessionControlContext(), callerSessionId, args);
  }

  private async sessionInterrupt(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeSessionInterrupt(this.getSessionControlContext(), callerSessionId, args);
  }

  private async teamTaskCreate(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeTeamTaskCreate(this.getTeamContext(), callerSessionId, args);
  }

  private async teamTaskList(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeTeamTaskList(this.getTeamContext(), callerSessionId, args);
  }

  private async teamTaskClaim(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeTeamTaskClaim(this.getTeamContext(), callerSessionId, args);
  }

  private async teamTaskUpdate(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeTeamTaskUpdate(this.getTeamContext(), callerSessionId, args);
  }

  private async teamClaimFiles(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeTeamClaimFiles(this.getTeamContext(), callerSessionId, args);
  }

  private async teamReleaseFiles(callerSessionId: string | null, args: Record<string, unknown>) {
    return executeTeamReleaseFiles(this.getTeamContext(), callerSessionId, args);
  }

  private async dispatchIdleWakeupDeliveries(deliveries: IdleWakeupDelivery[]): Promise<void> {
    return dispatchTeamIdleWakeupDeliveries(this.deps, deliveries);
  }

  /**
   * Event-driven settlement handler called by AgentBridge whenever a session's turn genuinely
   * settles to idle:
   *   1. Cancels any orphaned synchronous (`mode="wait"`) delegated child tasks owned by this
   *      parent session (e.g. a child that exceeded the 150s wait slice while the parent went on
   *      to finish its turn without calling `session_wait`). Explicit `mode="async"` children
   *      are preserved and will auto-wake the parent once settled.
   *   2. Dispatches `notify_when_idle` peer subscriptions (with Fan-In coalescing for broadcast
   *      batches) while skipping subscribers actively waiting via `session_wait`.
   */
  async handleSessionTurnSettled(event: {
    sessionId: string;
    turnId: string;
    status: "completed" | "cancelled" | "error";
    replyPreview: string;
    error?: string;
  }): Promise<void> {
    // 1. Reap orphaned synchronous (`mode="wait"`) children once their parent turn has settled.
    const orphanReason =
      event.status === "cancelled"
        ? "Cancelled because parent session was stopped"
        : event.status === "error"
          ? "Cancelled because parent turn ended with an error"
          : "Cancelled because parent turn finished without waiting";
    await this.cancelWaitingTasksForParent(event.sessionId, {
      includeAsync: false,
      reason: orphanReason,
    });

    const team = this.deps.teamCoordination;
    if (!team) return;

    const skipSubscribers = new Set<string>();
    const suffix = `::${event.sessionId}`;
    for (const [pairKey, count] of this.activeSyncIdleWaitPairs.entries()) {
      if (count > 0 && pairKey.endsWith(suffix)) {
        skipSubscribers.add(pairKey.slice(0, pairKey.length - suffix.length));
      }
    }

    const target = await this.deps.getSession(event.sessionId).catch(() => null);
    const targetTitle = target?.title ?? event.sessionId;
    const deliveries = team.recordAndResolveIdleSettlement(
      {
        targetSessionId: event.sessionId,
        targetTitle,
        turnId: event.turnId,
        status: event.status,
        replyPreview: event.replyPreview,
        error: event.error,
      },
      { skipSubscribers },
    );
    if (deliveries.length === 0) return;

    await this.dispatchIdleWakeupDeliveries(deliveries);
  }
}
