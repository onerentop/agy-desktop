import type { Session } from "@agy-desktop/shared";
import {
  assertTargetWithinCallerLimits,
  type DelegatedTaskRecord,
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
  executeWorkspaceRepoMap,
  type OrchestrationTeamContext,
} from "./mcp/orchestrationTeamHandlers.ts";
import {
  type McpToolSpec,
  SESSION_ORCHESTRATION_MCP_TOOLS,
} from "./mcp/orchestrationToolSchemas.ts";
import {
  type OrchestrationBarrierContext,
  awaitPendingSyncChildrenForParent as runAwaitPendingSyncChildrenForParent,
  cancelWaitingTasksForParent as runCancelWaitingTasksForParent,
  markChildSessionCancelled as runMarkChildSessionCancelled,
  maybeAutoWakeParent as runMaybeAutoWakeParent,
} from "./sessionOrchestration/waitBarrier.ts";
import {
  executeDelegateTask,
  executeTaskCancel,
  executeTaskStatus,
  type OrchestrationDispatchContext,
} from "./sessionOrchestration/workerDispatch.ts";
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

  private getBarrierContext(): OrchestrationBarrierContext {
    return {
      deps: this.deps,
      tasksById: this.tasksById,
      taskIdByChildSession: this.taskIdByChildSession,
      cancelledTaskIds: this.cancelledTaskIds,
      syncWaitTaskIds: this.syncWaitTaskIds,
      pendingSyncReservationsByParent: this.pendingSyncReservationsByParent,
      bumpParentCancelEpoch: (id) => this.bumpParentCancelEpoch(id),
      pruneOldCompletedTasks: () => this.pruneOldCompletedTasks(),
    };
  }

  private getDispatchContext(): OrchestrationDispatchContext {
    return {
      ...this.getBarrierContext(),
      delegationDepthBySession: this.delegationDepthBySession,
      getActiveTaskCount: () => this.activeTaskCount(),
      getParentCancelEpoch: (id) => this.getParentCancelEpoch(id),
      adjustPendingReservations: (delta) => {
        this.pendingReservations = Math.max(0, this.pendingReservations + delta);
      },
      adjustPendingSyncReservation: (id, delta) => this.adjustPendingSyncReservation(id, delta),
      requireLiveCaller: (id) => this.requireLiveCaller(id),
      computeDelegationDepth: (session) => this.computeDelegationDepth(session),
    };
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

  async awaitPendingSyncChildrenForParent(
    parentSessionId: string,
    options?: { isCancelled?: () => boolean; maxWaitMs?: number },
  ): Promise<{ count: number; summaryPrompt: string; timedOut?: boolean } | null> {
    return runAwaitPendingSyncChildrenForParent(this.getBarrierContext(), parentSessionId, options);
  }

  markChildSessionCancelled(
    childSessionId: string,
    reason = "Cancelled",
  ): { parentSessionId: string; taskId: string } | null {
    return runMarkChildSessionCancelled(this.getBarrierContext(), childSessionId, reason);
  }

  private maybeAutoWakeParent(parentSessionId: string): void {
    runMaybeAutoWakeParent(this.getBarrierContext(), parentSessionId);
  }

  async cancelWaitingTasksForParent(
    parentSessionId: string,
    options?: { includeAsync?: boolean; reason?: string },
  ): Promise<void> {
    return runCancelWaitingTasksForParent(this.getBarrierContext(), parentSessionId, options);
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
          return this.ok(
            await executeDelegateTask(this.getDispatchContext(), callerSessionId, args, signal),
          );
        case "task_status":
          return this.ok(await executeTaskStatus(this.getDispatchContext(), callerSessionId, args));
        case "task_cancel":
          return this.ok(await executeTaskCancel(this.getDispatchContext(), callerSessionId, args));
        case "session_list":
          return this.ok(
            await executeSessionList(this.getSessionControlContext(), callerSessionId, args),
          );
        case "session_read":
          return this.ok(
            await executeSessionRead(this.getSessionControlContext(), callerSessionId, args),
          );
        case "session_send":
          return this.ok(
            await executeSessionSend(this.getSessionControlContext(), callerSessionId, args),
          );
        case "session_wait":
          return this.ok(
            await executeSessionWait(this.getSessionControlContext(), callerSessionId, args),
          );
        case "session_launch":
          return this.ok(
            await executeSessionLaunch(this.getSessionControlContext(), callerSessionId, args),
          );
        case "session_interrupt":
          return this.ok(
            await executeSessionInterrupt(this.getSessionControlContext(), callerSessionId, args),
          );
        case "team_task_create":
          return this.ok(await executeTeamTaskCreate(this.getTeamContext(), callerSessionId, args));
        case "team_task_list":
          return this.ok(await executeTeamTaskList(this.getTeamContext(), callerSessionId, args));
        case "team_task_claim":
          return this.ok(await executeTeamTaskClaim(this.getTeamContext(), callerSessionId, args));
        case "team_task_update":
          return this.ok(await executeTeamTaskUpdate(this.getTeamContext(), callerSessionId, args));
        case "team_claim_files":
          return this.ok(await executeTeamClaimFiles(this.getTeamContext(), callerSessionId, args));
        case "team_release_files":
          return this.ok(
            await executeTeamReleaseFiles(this.getTeamContext(), callerSessionId, args),
          );
        case "workspace_repo_map":
          return this.ok(
            await executeWorkspaceRepoMap(this.getTeamContext(), callerSessionId, args),
          );
        case "fleet_status": {
          await this.requireLiveCaller(callerSessionId);
          if (!this.deps.fleetGovernor) {
            return this.ok({ available: false, message: "Fleet governor is not initialized." });
          }
          const includeExternalProcesses = args.includeExternalProcesses === true;
          return this.ok(await this.deps.fleetGovernor.getSnapshot({ includeExternalProcesses }));
        }
        case "fleet_pause_agent": {
          const caller = await this.requireLiveCaller(callerSessionId);
          const targetId = typeof args.sessionId === "string" ? args.sessionId.trim() : "";
          if (!targetId) throw new Error("'sessionId' is required.");
          if (targetId === caller.id) {
            throw new Error("Cannot suspend the currently executing caller session itself.");
          }
          if (!this.deps.fleetGovernor) {
            throw new Error("Fleet governor is not initialized.");
          }
          return this.ok(await this.deps.fleetGovernor.pauseAgent(targetId));
        }
        case "fleet_resume_agent": {
          await this.requireLiveCaller(callerSessionId);
          const targetId = typeof args.sessionId === "string" ? args.sessionId.trim() : "";
          if (!targetId) throw new Error("'sessionId' is required.");
          if (!this.deps.fleetGovernor) {
            throw new Error("Fleet governor is not initialized.");
          }
          return this.ok(await this.deps.fleetGovernor.resumeAgent(targetId));
        }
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
