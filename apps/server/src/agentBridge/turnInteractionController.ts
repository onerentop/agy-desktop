import type { AcpSessionPool, AcpSessionRuntime } from "@agy-desktop/antigravity-acp";
import type {
  AcpNormalizedEvent,
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
  QueuedPromptItem,
  SendPromptInput,
} from "@agy-desktop/shared";
import { CANCEL_FORCE_SETTLE_MS, MAX_ORCHESTRATOR_HANDOFFS } from "../agent/constants.ts";
import type { PendingAskEntry, PendingPermissionEntry, TurnAccumulator } from "../agent/types.ts";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";

export interface TurnInteractionDeps {
  host: RustHostClient;
  pool: AcpSessionPool;
  logger?: DiagnosticsLogger;
  activeTurns: Map<string, TurnAccumulator>;
  startingTurnSessions: Set<string>;
  cancelledStartingSessions: Set<string>;
  activePlanApprovalBySession: Map<string, string>;
  promptQueues: Map<string, QueuedPromptItem[]>;
  pendingPermissions: Map<string, PendingPermissionEntry>;
  pendingAsks: Map<string, PendingAskEntry>;
  onTurnCancelled?: (sessionId: string) => void;
  emitEvent: (event: AcpNormalizedEvent) => void;
  getActiveTurnRuntime: (sessionId: string) => AcpSessionRuntime | undefined;
  sendPrompt: (input: SendPromptInput) => Promise<{ turnId: string; queued?: boolean }>;
  finalizeTurn: (
    acc: TurnAccumulator,
    status: "completed" | "cancelled" | "error",
    errorMessage?: string,
    stopReason?: string,
  ) => Promise<void>;
}

export class TurnInteractionController {
  private readonly deps: TurnInteractionDeps;

  constructor(deps: TurnInteractionDeps) {
    this.deps = deps;
  }

  handleOrchestratorHandoff(input: {
    sessionId: string;
    type: "exit_plan" | "enter_plan";
    payload: string;
  }): { ok: boolean; message: string } {
    const acc = this.deps.activeTurns.get(input.sessionId);
    if (!acc?.orchestratorState) {
      return {
        ok: false,
        message:
          "Orchestrator handoff rejected: this session is not currently in an active Plan-and-Execute turn.",
      };
    }
    const st = acc.orchestratorState;
    if (input.type === "exit_plan") {
      if (st.phase !== "planning") {
        return {
          ok: false,
          message: "orchestrator_exit_plan can only be called during the Planner phase.",
        };
      }
      if (st.handoffCount >= MAX_ORCHESTRATOR_HANDOFFS) {
        return {
          ok: false,
          message:
            "Maximum Plan-and-Execute handoffs reached for this turn. Present your final response directly to the user.",
        };
      }
      st.pendingHandoff = { type: "exit_plan", plan: input.payload };
      return {
        ok: true,
        message:
          "Plan accepted. Stop immediately (call no more tools) so control hands off to the Executor model now.",
      };
    }
    if (st.phase !== "executing") {
      return {
        ok: false,
        message: "orchestrator_enter_plan can only be called during the Executor phase.",
      };
    }
    if (st.handoffCount >= MAX_ORCHESTRATOR_HANDOFFS - 1) {
      return {
        ok: false,
        message:
          "Maximum Plan-and-Execute handoffs reached for this turn. Summarize what is complete and any remaining blockers directly to the user.",
      };
    }
    st.pendingHandoff = { type: "enter_plan", reason: input.payload };
    return {
      ok: true,
      message:
        "Handback requested. Stop immediately (call no more tools) so control returns to the Planner model now.",
    };
  }

  getPendingPermissionsForSession(sessionId: string): PendingPermissionRequest[] {
    return [...this.deps.pendingPermissions.values()]
      .filter((e) => e.request.sessionId === sessionId)
      .map((e) => e.request);
  }

  getPendingAsksForSession(sessionId: string): PendingAskRequest[] {
    return [...this.deps.pendingAsks.values()]
      .filter((e) => e.request.sessionId === sessionId)
      .map((e) => e.request);
  }

  getQueuedPromptsForSession(sessionId: string): QueuedPromptItem[] {
    return [...(this.deps.promptQueues.get(sessionId) ?? [])];
  }

  removeQueuedPrompt(sessionId: string, queueItemId: string): void {
    const prev = this.deps.promptQueues.get(sessionId);
    if (!prev) return;
    const next = prev.filter((item) => item.id !== queueItemId);
    if (next.length === 0) {
      this.deps.promptQueues.delete(sessionId);
    } else {
      this.deps.promptQueues.set(sessionId, next);
    }
    this.deps.emitEvent({ type: "queue_updated", sessionId, queue: next });
  }

  async steerQueuedPrompt(
    sessionId: string,
    queueItemId: string,
  ): Promise<{ ok: boolean; turnId?: string; queued?: boolean; reason?: string }> {
    const { deps } = this;
    const prev = deps.promptQueues.get(sessionId);
    if (!prev || prev.length === 0) {
      return { ok: false, reason: "not_found" };
    }
    const idx = prev.findIndex((item) => item.id === queueItemId);
    if (idx < 0) {
      return { ok: false, reason: "not_found" };
    }
    const item = prev[idx];
    if (!item) {
      return { ok: false, reason: "not_found" };
    }

    const isSessionBusy =
      deps.activeTurns.has(sessionId) || deps.startingTurnSessions.has(sessionId);
    if (isSessionBusy) {
      const existingRuntime = deps.getActiveTurnRuntime(sessionId);
      if (!existingRuntime?.isRunning || !existingRuntime.canSteer) {
        return { ok: false, queued: true, reason: "steer_unavailable" };
      }
    }

    const next = [...prev.slice(0, idx), ...prev.slice(idx + 1)];
    if (next.length === 0) {
      deps.promptQueues.delete(sessionId);
    } else {
      deps.promptQueues.set(sessionId, next);
    }
    deps.emitEvent({ type: "queue_updated", sessionId, queue: next });

    try {
      const res = await deps.sendPrompt({
        sessionId,
        text: item.text,
        attachments: item.attachments,
        steer: true,
      });
      if (res.queued) {
        return { ok: false, turnId: res.turnId, queued: true, reason: "steer_unavailable" };
      }
      return { ok: true, turnId: res.turnId };
    } catch (err) {
      const current = deps.promptQueues.get(sessionId) ?? [];
      if (!current.some((q) => q.id === item.id)) {
        const restored = [
          ...current.slice(0, Math.min(idx, current.length)),
          item,
          ...current.slice(Math.min(idx, current.length)),
        ];
        deps.promptQueues.set(sessionId, restored);
        deps.emitEvent({ type: "queue_updated", sessionId, queue: restored });
      }
      throw err;
    }
  }

  async respondPermission(input: {
    requestId: string;
    decision: "allow_once" | "allow_session" | "deny";
    optionId?: string;
  }): Promise<void> {
    const { deps } = this;
    const entry = deps.pendingPermissions.get(input.requestId);
    if (!entry) return;
    deps.pendingPermissions.delete(input.requestId);

    if (input.decision === "allow_session") {
      await deps.host.call("permission.recordGrant", {
        sessionId: entry.request.sessionId,
        scope: "session",
        toolKey: entry.request.toolKey,
        decision: "allow",
      });
    }

    await deps.host.call("transcript.appendBlock", {
      sessionId: entry.request.sessionId,
      turnId: deps.activeTurns.get(entry.request.sessionId)?.turnId ?? null,
      role: "system",
      kind: "permission",
      payload: {
        toolTitle: entry.request.toolTitle,
        toolKind: entry.request.toolKind,
        toolKey: entry.request.toolKey,
        decision: input.decision,
      },
    });

    if (input.decision === "deny") {
      const activeAcc = deps.activeTurns.get(entry.request.sessionId);
      if (activeAcc && activeAcc.userDeniedTools.length < 8) {
        activeAcc.userDeniedTools.push({
          toolKey: entry.request.toolKey,
          toolTitle: entry.request.toolTitle,
        });
      }
    }

    entry.resolve({ decision: input.decision, optionId: input.optionId });
  }

  async respondAsk(input: {
    requestId: string;
    optionIds: string[];
    customAnswer?: string;
  }): Promise<void> {
    const { deps } = this;
    const entry = deps.pendingAsks.get(input.requestId);
    if (!entry) return;
    deps.pendingAsks.delete(input.requestId);

    const trimmedCustom = input.customAnswer?.trim();
    const selectedLabels = input.optionIds
      .map((id) => entry.request.options.find((o) => o.optionId === id)?.label)
      .filter((label): label is string => Boolean(label));

    await deps.host.call("transcript.appendBlock", {
      sessionId: entry.request.sessionId,
      turnId: deps.activeTurns.get(entry.request.sessionId)?.turnId ?? null,
      role: "user",
      kind: "ask",
      payload: {
        title: entry.request.title,
        prompt: entry.request.prompt,
        selectedOptionIds: input.optionIds,
        ...(selectedLabels.length > 0 ? { selectedLabels } : {}),
        ...(trimmedCustom ? { customAnswer: trimmedCustom } : {}),
        declined: input.optionIds.length === 0 && !trimmedCustom,
      },
    });

    entry.resolve({ optionIds: input.optionIds, customAnswer: trimmedCustom });

    if (entry.request.source !== "elicitation" && trimmedCustom && input.optionIds.length === 0) {
      const activeAcc = deps.activeTurns.get(entry.request.sessionId);
      if (activeAcc) {
        activeAcc.preserveQueueOnCancel = true;
      }
      void deps
        .sendPrompt({
          sessionId: entry.request.sessionId,
          text: trimmedCustom,
          steer: true,
        })
        .catch(() => {});
    }
  }

  async resolvePlan(input: {
    approvalId: string;
    decision: "approved" | "rejected";
    permissionMode?: PermissionMode;
  }): Promise<PlanApproval> {
    const { deps } = this;
    const resolved = await deps.host.call("plan.resolve", {
      id: input.approvalId,
      status: input.decision,
      approvedPermissionMode: input.permissionMode ?? null,
    });

    if (input.decision === "approved") {
      deps.activePlanApprovalBySession.set(resolved.sessionId, resolved.id);
      deps.emitEvent({ type: "plan_updated", sessionId: resolved.sessionId });
      void deps.sendPrompt({
        sessionId: resolved.sessionId,
        text: `The plan "${resolved.title}" (v${resolved.version}) has been approved. Please proceed with implementing it now.`,
      });
    } else {
      deps.emitEvent({ type: "plan_updated", sessionId: resolved.sessionId });
    }

    return resolved;
  }

  clearPendingInteractionsForSession(sessionId: string): void {
    for (const [reqId, entry] of this.deps.pendingPermissions) {
      if (entry.request.sessionId === sessionId) {
        this.deps.pendingPermissions.delete(reqId);
        entry.resolve({ decision: "deny" });
      }
    }
    for (const [reqId, entry] of this.deps.pendingAsks) {
      if (entry.request.sessionId === sessionId) {
        this.deps.pendingAsks.delete(reqId);
        entry.resolve({ optionIds: [] });
      }
    }
  }

  async cancelTurn(sessionId: string): Promise<void> {
    const { deps } = this;
    if (deps.startingTurnSessions.has(sessionId)) {
      deps.cancelledStartingSessions.add(sessionId);
    }
    const active = deps.activeTurns.get(sessionId);
    if (active) {
      active.cancelled = true;
      if (!active.finalized && !active.cancelForceTimer) {
        const timer = setTimeout(() => {
          active.cancelForceTimer = undefined;
          if (active.finalized || deps.activeTurns.get(sessionId) !== active) return;
          deps.logger?.log(
            "acp",
            "warn",
            `Turn ${active.turnId} did not settle within ${CANCEL_FORCE_SETTLE_MS}ms after cancel (session=${sessionId}); force-closing ACP session handle and finalizing as cancelled.`,
          );
          void deps.pool.closeSession(sessionId).catch(() => {});
          void deps.pool.closeSessionSlotsByPrefix(`${sessionId}::orch::`).catch(() => {});
          void deps.finalizeTurn(active, "cancelled", undefined, "cancelled").catch(() => {});
        }, CANCEL_FORCE_SETTLE_MS);
        timer.unref?.();
        active.cancelForceTimer = timer;
      }
    }
    deps.onTurnCancelled?.(sessionId);
    if (deps.promptQueues.has(sessionId)) {
      deps.promptQueues.delete(sessionId);
      deps.emitEvent({ type: "queue_updated", sessionId, queue: [] });
    }
    this.clearPendingInteractionsForSession(sessionId);
    const runtime = deps.getActiveTurnRuntime(sessionId);
    if (runtime) {
      let cancelTimeout: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          runtime.cancel().catch(() => {}),
          new Promise<void>((resolve) => {
            cancelTimeout = setTimeout(resolve, CANCEL_FORCE_SETTLE_MS + 500);
            cancelTimeout.unref?.();
          }),
        ]);
      } finally {
        if (cancelTimeout) clearTimeout(cancelTimeout);
      }
    }
  }
}
