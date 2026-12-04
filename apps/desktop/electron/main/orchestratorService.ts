import type {
  AcpNormalizedEvent,
  CustomSubagent,
  PermissionMode,
  Session,
  TranscriptBlock,
} from "@agy-desktop/shared";
import type { AgentBridge } from "./agentBridge.ts";
import type { RustHostClient } from "./hostClient.ts";

export interface SpawnWorkerSpec {
  role: string;
  task: string;
  subagentId?: string | null;
  backendId?: string | null;
  modelId?: string | null;
  thoughtLevel?: string | null;
  permissionMode?: PermissionMode;
}

/**
 * Pure concurrency budget guard shared by Worker Orchestrator & Background Tasks (B8-AUDIT-1).
 */
export function checkConcurrencyBudget(input: {
  activeCount: number;
  requestedCount: number;
  maxAllowed: number;
  resourceLabel: string;
}): { ok: true } | { ok: false; error: string } {
  const limit = Math.max(1, Math.min(16, Math.trunc(input.maxAllowed)));
  if (input.activeCount + input.requestedCount > limit) {
    return {
      ok: false,
      error: `${input.resourceLabel} concurrency budget exceeded (${input.activeCount} running + ${input.requestedCount} requested > max ${limit}). Adjust the limit in Settings → Audit & Budgets or wait for active tasks to finish.`,
    };
  }
  return { ok: true };
}

export class OrchestratorService {
  private readonly host: RustHostClient;
  private readonly agent: AgentBridge;
  private readonly emitEvent: (event: AcpNormalizedEvent) => void;
  private readonly listSubagentsFn?: (projectPath?: string | null) => Promise<CustomSubagent[]>;
  private readonly onWorkerStopped?: (workerSessionId: string) => void;
  private readonly isWorkerTrackedActive?: (workerSessionId: string) => boolean;
  private readonly workerSubagentBySession = new Map<string, CustomSubagent>();
  private readonly runningWorkers = new Set<string>();
  private readonly reconcilingWorkers = new Set<string>();
  private pendingReservations = 0;

  constructor(options: {
    host: RustHostClient;
    agent: AgentBridge;
    emitEvent: (event: AcpNormalizedEvent) => void;
    listSubagents?: (projectPath?: string | null) => Promise<CustomSubagent[]>;
    onWorkerStopped?: (workerSessionId: string) => void;
    isWorkerTrackedActive?: (workerSessionId: string) => boolean;
  }) {
    this.host = options.host;
    this.agent = options.agent;
    this.emitEvent = options.emitEvent;
    this.listSubagentsFn = options.listSubagents;
    this.onWorkerStopped = options.onWorkerStopped;
    this.isWorkerTrackedActive = options.isWorkerTrackedActive;
  }

  async listWorkers(parentSessionId: string): Promise<Session[]> {
    const workers = await this.host.call("orchestrator.listWorkers", { parentSessionId });
    const now = Date.now();
    const STALE_RUNNING_GRACE_MS = 5_000;

    // Self-heal stale SQLite `worker_status = 'running'` rows whose underlying turn is no longer
    // active in AgentBridge / OrchestratorService / SessionOrchestrationMcpService.
    const reconciled = await Promise.all(
      workers.map(async (w) => {
        if (w.workerStatus !== "running") return w;
        if (
          this.agent.isSessionActiveOrStarting(w.id) ||
          this.runningWorkers.has(w.id) ||
          this.isWorkerTrackedActive?.(w.id)
        ) {
          return w;
        }
        if (now - w.updatedAt < STALE_RUNNING_GRACE_MS) {
          return w;
        }
        if (this.reconcilingWorkers.has(w.id)) {
          return w;
        }
        this.reconcilingWorkers.add(w.id);
        try {
          const turns = await this.host.call("turn.list", { sessionId: w.id }).catch(() => []);
          const latestTurn = turns[turns.length - 1];
          const nextStatus: "completed" | "failed" | "cancelled" =
            latestTurn?.status === "completed"
              ? "completed"
              : latestTurn?.status === "error"
                ? "failed"
                : "cancelled";
          const updated = await this.host
            .call("orchestrator.updateWorkerStatus", {
              sessionId: w.id,
              status: nextStatus,
              summary:
                w.workerSummary ??
                (nextStatus === "cancelled" ? "Worker is no longer active (reconciled)" : null),
            })
            .catch(() => null);
          return updated ?? { ...w, workerStatus: nextStatus };
        } finally {
          this.reconcilingWorkers.delete(w.id);
        }
      }),
    );

    return reconciled;
  }

  async spawnWorkers(input: {
    parentSessionId: string;
    workers: SpawnWorkerSpec[];
  }): Promise<Session[]> {
    const validSpecs = input.workers.filter((w) => w.task.trim().length > 0);
    if (validSpecs.length === 0) return [];

    const cfg = await this.agent.getConfig();
    const budget = checkConcurrencyBudget({
      activeCount: this.runningWorkers.size + this.pendingReservations,
      requestedCount: validSpecs.length,
      maxAllowed: cfg.maxConcurrentWorkers,
      resourceLabel: "Parallel worker",
    });
    if (!budget.ok) {
      throw new Error(budget.error);
    }
    this.pendingReservations += validSpecs.length;

    const created: Array<{ session: Session; subagent: CustomSubagent | null }> = [];
    try {
      const [allSubagents, parentSession] = await Promise.all([
        this.listSubagentsFn
          ? this.listSubagentsFn().catch(() => [])
          : this.host.call("subagent.list", {}).catch(() => []),
        this.host.call("session.get", { id: input.parentSessionId }).catch(() => null),
      ]);
      const subagentById = new Map(allSubagents.map((s) => [s.id, s]));
      const parentBackendId = parentSession?.backendId?.trim() || null;

      for (const spec of validSpecs) {
        const subagent = spec.subagentId ? (subagentById.get(spec.subagentId) ?? null) : null;
        const role = spec.role.trim() || subagent?.name || "Worker";
        const targetBackendId =
          spec.backendId?.trim() || subagent?.backendId?.trim() || parentBackendId;
        const isNonAgyInheritedModel =
          Boolean(targetBackendId && targetBackendId !== "antigravity") &&
          !spec.modelId &&
          !subagent?.backendId;
        const session = await this.host.call("orchestrator.spawnWorker", {
          parentSessionId: input.parentSessionId,
          role,
          task: spec.task.trim(),
          mode: "agent",
          permissionMode: spec.permissionMode ?? subagent?.permissionMode ?? undefined,
          modelId: isNonAgyInheritedModel
            ? undefined
            : (spec.modelId ?? subagent?.model ?? undefined),
          thoughtLevel: spec.thoughtLevel ?? subagent?.thoughtLevel ?? undefined,
          ...(targetBackendId ? { backendId: targetBackendId } : {}),
        });
        if (subagent) {
          this.workerSubagentBySession.set(session.id, subagent);
        }
        created.push({ session, subagent });
      }
    } finally {
      this.pendingReservations = Math.max(0, this.pendingReservations - validSpecs.length);
    }

    this.emitEvent({ type: "workers_updated", parentSessionId: input.parentSessionId });

    // Launch all workers concurrently — each gets its own AcpSessionRuntime
    for (const item of created) {
      void this.launchWorker(item.session, item.subagent);
    }

    return created.map((c) => c.session);
  }

  private async launchWorker(worker: Session, subagent: CustomSubagent | null): Promise<void> {
    const parentSessionId = worker.parentSessionId ?? worker.id;
    const taskPrompt = worker.workerTask?.trim();
    if (!taskPrompt) return;
    if (this.runningWorkers.has(worker.id)) return;
    this.runningWorkers.add(worker.id);

    await this.host
      .call("orchestrator.updateWorkerStatus", {
        sessionId: worker.id,
        status: "running",
      })
      .catch(() => {});
    this.emitEvent({ type: "workers_updated", parentSessionId });

    try {
      const result = await this.agent.runTurnAndWait(
        {
          sessionId: worker.id,
          text: taskPrompt,
        },
        { overrideSubagent: subagent },
      );

      let summaryText: string | null = null;
      const blocks = await this.host
        .call("transcript.list", { sessionId: worker.id })
        .catch(() => []);
      const lastAssistant = [...blocks]
        .reverse()
        .find((b) => b.role === "assistant" && b.kind === "text");
      if (lastAssistant && typeof lastAssistant.payload.text === "string") {
        summaryText = lastAssistant.payload.text.trim();
      }

      const nextStatus =
        result.status === "completed"
          ? "completed"
          : result.status === "cancelled"
            ? "cancelled"
            : "failed";
      await this.host.call("orchestrator.updateWorkerStatus", {
        sessionId: worker.id,
        status: nextStatus,
        summary: summaryText ?? result.error ?? null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.host
        .call("orchestrator.updateWorkerStatus", {
          sessionId: worker.id,
          status: "failed",
          summary: msg,
        })
        .catch(() => {});
    } finally {
      this.runningWorkers.delete(worker.id);
      this.emitEvent({ type: "workers_updated", parentSessionId });
    }
  }

  async stopWorker(workerSessionId: string): Promise<void> {
    const worker = await this.host.call("session.get", { id: workerSessionId });
    this.onWorkerStopped?.(workerSessionId);
    await this.agent.cancelTurn(workerSessionId);
    await this.host
      .call("orchestrator.updateWorkerStatus", {
        sessionId: workerSessionId,
        status: "cancelled",
      })
      .catch(() => {});
    if (worker?.parentSessionId) {
      this.emitEvent({ type: "workers_updated", parentSessionId: worker.parentSessionId });
    }
  }

  async rerunWorker(workerSessionId: string): Promise<void> {
    const worker = await this.host.call("session.get", { id: workerSessionId });
    if (!worker?.parentSessionId) {
      throw new Error(`Worker session not found: ${workerSessionId}`);
    }
    if (worker.workerStatus === "running" || this.runningWorkers.has(workerSessionId)) {
      throw new Error(`Worker session is already running: ${workerSessionId}`);
    }
    const cfg = await this.agent.getConfig();
    const budget = checkConcurrencyBudget({
      activeCount: this.runningWorkers.size,
      requestedCount: 1,
      maxAllowed: cfg.maxConcurrentWorkers,
      resourceLabel: "Parallel worker",
    });
    if (!budget.ok) {
      throw new Error(budget.error);
    }
    const subagent = this.workerSubagentBySession.get(worker.id) ?? null;
    void this.launchWorker(worker, subagent);
  }

  async summarizeToParent(input: {
    parentSessionId: string;
    workerSessionIds?: string[];
    sendPromptToParent?: boolean;
  }): Promise<{ summaryMarkdown: string; workerCount: number; block: TranscriptBlock }> {
    const res = await this.host.call("orchestrator.summarizeToParent", {
      parentSessionId: input.parentSessionId,
      workerSessionIds: input.workerSessionIds,
    });
    if (input.sendPromptToParent) {
      await this.agent.sendPrompt({
        sessionId: input.parentSessionId,
        text: `Here is the consolidated report from our parallel worker sessions. Please synthesize these findings and continue:\n\n${res.summaryMarkdown}`,
      });
    }
    this.emitEvent({ type: "workers_updated", parentSessionId: input.parentSessionId });
    return res;
  }
}
