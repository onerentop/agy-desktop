import type {
  AcpNormalizedEvent,
  CustomSubagent,
  PermissionMode,
  Session,
  SessionMode,
  TranscriptBlock,
} from "@agy-desktop/shared";
import { DEFAULT_FLEET_CONFIG } from "@agy-desktop/shared";
import type { AgentBridge } from "./agentBridge.ts";
import type { FleetGovernorService } from "./fleet/fleetGovernorService.ts";
import type { FleetSlotLease } from "./fleet/fleetScheduler.ts";
import type { RustHostClient } from "./hostClient.ts";
import { PERMISSION_MODE_RANK, resolveDelegatedModes } from "./mcp/orchestrationHelpers.ts";
import { runWorktreeSetup } from "./worktreeSetupService.ts";

export interface SpawnWorkerSpec {
  role: string;
  task: string;
  subagentId?: string | null;
  backendId?: string | null;
  modelId?: string | null;
  thoughtLevel?: string | null;
  permissionMode?: PermissionMode;
}

export interface OrchestratorCreateWorktreeInput {
  projectId: string;
  projectPath: string;
  sessionTitle?: string;
  cloneIgnoredDeps?: boolean;
  mode?: SessionMode;
  permissionMode?: PermissionMode;
  modelId?: string | null;
  thoughtLevel?: string | null;
  backendId?: string | null;
  parentSessionId?: string | null;
  workerRole?: string | null;
  workerTask?: string | null;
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
  private readonly fleetGovernor?: FleetGovernorService;
  private readonly createWorktreeSessionFn?: (
    input: OrchestratorCreateWorktreeInput,
  ) => Promise<{ session: Session }>;
  private readonly workerSubagentBySession = new Map<string, CustomSubagent>();
  private readonly runningWorkers = new Set<string>();
  private readonly manuallyCancelledWorkers = new Set<string>();
  private readonly launchAbortByWorker = new Map<string, AbortController>();
  private readonly slotLeaseByWorker = new Map<string, FleetSlotLease>();
  private readonly inPlaceClaimReleaseByWorker = new Map<string, () => void>();
  private readonly reconcilingWorkers = new Set<string>();
  private pendingReservations = 0;

  constructor(options: {
    host: RustHostClient;
    agent: AgentBridge;
    emitEvent: (event: AcpNormalizedEvent) => void;
    listSubagents?: (projectPath?: string | null) => Promise<CustomSubagent[]>;
    onWorkerStopped?: (workerSessionId: string) => void;
    isWorkerTrackedActive?: (workerSessionId: string) => boolean;
    fleetGovernor?: FleetGovernorService;
    createWorktreeSession?: (
      input: OrchestratorCreateWorktreeInput,
    ) => Promise<{ session: Session }>;
  }) {
    this.host = options.host;
    this.agent = options.agent;
    this.emitEvent = options.emitEvent;
    this.listSubagentsFn = options.listSubagents;
    this.onWorkerStopped = options.onWorkerStopped;
    this.isWorkerTrackedActive = options.isWorkerTrackedActive;
    this.fleetGovernor = options.fleetGovernor;
    this.createWorktreeSessionFn = options.createWorktreeSession;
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
    const fleetCfg = cfg.fleet ?? DEFAULT_FLEET_CONFIG;
    if (this.fleetGovernor) {
      this.fleetGovernor.scheduler.setPolicy(fleetCfg.policyMode, cfg.maxConcurrentWorkers);
    }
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

    const created: Array<{
      session: Session;
      subagent: CustomSubagent | null;
      projectRoot: string | null;
    }> = [];
    const pendingReleases: Array<() => void> = [];
    try {
      const [allSubagents, parentSession, projects] = await Promise.all([
        this.listSubagentsFn
          ? this.listSubagentsFn().catch(() => [])
          : this.host.call("subagent.list", {}).catch(() => []),
        this.host.call("session.get", { id: input.parentSessionId }).catch(() => null),
        this.fleetGovernor
          ? this.host.call("project.list", { includeArchived: true }).catch(() => [])
          : Promise.resolve([]),
      ]);
      const subagentById = new Map(allSubagents.map((s) => [s.id, s]));
      const parentBackendId = parentSession?.backendId?.trim() || null;
      const callerLimits: Pick<Session, "id" | "permissionMode" | "mode"> = {
        id: parentSession?.id ?? input.parentSessionId,
        permissionMode: parentSession?.permissionMode ?? "ask",
        mode: parentSession?.mode ?? "agent",
      };
      const parentProject = parentSession?.projectId
        ? (projects.find((p) => p.id === parentSession.projectId) ?? null)
        : null;
      const effectiveRepoRoot = parentSession?.worktreePath ?? parentProject?.rootPath ?? null;
      const createWorktreeSession =
        this.createWorktreeSessionFn ??
        (async (wtInput: OrchestratorCreateWorktreeInput) => {
          const res = await this.host.call("worktree.create", wtInput);
          if (res.session.worktreePath) {
            await runWorktreeSetup({
              projectPath: wtInput.projectPath,
              worktreePath: res.session.worktreePath,
              branch: res.session.worktreeBranch,
            }).catch(() => {});
          }
          return res;
        });
      const canCreateWorktree = Boolean(parentSession?.projectId && parentProject);

      // Phase 1: Validate all requested permissions & modes against caller ceiling before mutating SQLite
      const preparedSpecs = validSpecs.map((spec) => {
        const subagent = spec.subagentId ? (subagentById.get(spec.subagentId) ?? null) : null;
        const subagentClampedPerm =
          !spec.permissionMode && subagent?.permissionMode
            ? PERMISSION_MODE_RANK[subagent.permissionMode] <=
              PERMISSION_MODE_RANK[callerLimits.permissionMode]
              ? subagent.permissionMode
              : callerLimits.permissionMode
            : undefined;
        const resolvedModes = resolveDelegatedModes(callerLimits, {
          permissionMode: spec.permissionMode ?? subagentClampedPerm,
        });
        const role = spec.role.trim() || subagent?.name || "Worker";
        const targetBackendId =
          spec.backendId?.trim() || subagent?.backendId?.trim() || parentBackendId;
        const isNonAgyInheritedModel =
          Boolean(targetBackendId && targetBackendId !== "antigravity") &&
          !spec.modelId &&
          !subagent?.backendId;
        const effectiveModelId = isNonAgyInheritedModel
          ? undefined
          : (spec.modelId ?? subagent?.model ?? undefined);
        const effectiveThoughtLevel = spec.thoughtLevel ?? subagent?.thoughtLevel ?? undefined;
        return {
          spec,
          subagent,
          role,
          resolvedModes,
          targetBackendId,
          effectiveModelId,
          effectiveThoughtLevel,
        };
      });

      // Phase 2: Create worker sessions (upgrading concurrent writers to isolated worktrees when enabled)
      let batchSeq = 0;
      for (const item of preparedSpecs) {
        batchSeq += 1;
        let releaseInPlaceClaim: () => void = () => {};
        let useWorktree = false;

        if (this.fleetGovernor) {
          const isoDecision = this.fleetGovernor.isolation.decide({
            taskId: `orch-${Date.now()}-${batchSeq}`,
            repoRoot: effectiveRepoRoot,
            requestedIsolation: fleetCfg.defaultIsolation,
            canCreateWorktree,
            mode: item.resolvedModes.mode,
            subagentSlug: item.subagent?.slug ?? null,
          });
          useWorktree = isoDecision.resolvedIsolation === "worktree";
          releaseInPlaceClaim = isoDecision.releaseInPlaceClaim;
          pendingReleases.push(releaseInPlaceClaim);
        }

        let session: Session | null = null;
        if (useWorktree && parentProject) {
          try {
            const wtRes = await createWorktreeSession({
              projectId: parentProject.id,
              projectPath: parentProject.rootPath,
              sessionTitle: `[Worker] ${item.role}`,
              cloneIgnoredDeps: fleetCfg.cloneIgnoredDepsOnWorktree,
              mode: item.resolvedModes.mode,
              permissionMode: item.resolvedModes.permissionMode,
              modelId: item.effectiveModelId ?? null,
              thoughtLevel: item.effectiveThoughtLevel ?? null,
              backendId: item.targetBackendId ?? null,
              parentSessionId: input.parentSessionId,
              workerRole: item.role,
              workerTask: item.spec.task.trim(),
            });
            session = wtRes.session;
          } catch {
            // Fall back to shared workspace if the directory is not a valid Git repository
            if (this.fleetGovernor && effectiveRepoRoot) {
              const fallbackIso = this.fleetGovernor.isolation.decide({
                taskId: `orch-fb-${Date.now()}-${batchSeq}`,
                repoRoot: effectiveRepoRoot,
                requestedIsolation: "shared",
                canCreateWorktree: false,
                mode: item.resolvedModes.mode,
                subagentSlug: item.subagent?.slug ?? null,
              });
              releaseInPlaceClaim = fallbackIso.releaseInPlaceClaim;
              pendingReleases.push(releaseInPlaceClaim);
            }
          }
        }

        if (!session) {
          session = await this.host.call("orchestrator.spawnWorker", {
            parentSessionId: input.parentSessionId,
            role: item.role,
            task: item.spec.task.trim(),
            mode: item.resolvedModes.mode,
            permissionMode: item.resolvedModes.permissionMode,
            modelId: item.effectiveModelId,
            thoughtLevel: item.effectiveThoughtLevel,
            ...(item.targetBackendId ? { backendId: item.targetBackendId } : {}),
          });
        }

        this.manuallyCancelledWorkers.delete(session.id);
        this.inPlaceClaimReleaseByWorker.set(session.id, releaseInPlaceClaim);
        if (item.subagent) {
          this.workerSubagentBySession.set(session.id, item.subagent);
        }
        created.push({
          session,
          subagent: item.subagent,
          projectRoot: session.worktreePath ?? effectiveRepoRoot,
        });
      }
    } catch (err) {
      for (const release of pendingReleases) {
        release();
      }
      throw err;
    } finally {
      this.pendingReservations = Math.max(0, this.pendingReservations - validSpecs.length);
    }

    this.emitEvent({ type: "workers_updated", parentSessionId: input.parentSessionId });

    // Launch all workers concurrently — each gets its own AcpSessionRuntime & Fleet slot lease
    for (const item of created) {
      void this.launchWorker(item.session, item.subagent, item.projectRoot);
    }

    return created.map((c) => c.session);
  }

  private releaseInPlaceClaim(workerSessionId: string): void {
    const release = this.inPlaceClaimReleaseByWorker.get(workerSessionId);
    if (release) {
      this.inPlaceClaimReleaseByWorker.delete(workerSessionId);
      release();
    }
  }

  private async launchWorker(
    worker: Session,
    subagent: CustomSubagent | null,
    projectRoot: string | null = null,
  ): Promise<void> {
    const parentSessionId = worker.parentSessionId ?? worker.id;
    const taskPrompt = worker.workerTask?.trim();
    if (!taskPrompt) {
      this.releaseInPlaceClaim(worker.id);
      return;
    }
    if (this.runningWorkers.has(worker.id)) return;
    if (this.manuallyCancelledWorkers.has(worker.id)) {
      this.releaseInPlaceClaim(worker.id);
      return;
    }
    this.runningWorkers.add(worker.id);

    const abortController = new AbortController();
    this.launchAbortByWorker.set(worker.id, abortController);
    let slotLease: FleetSlotLease | null = null;

    try {
      if (this.fleetGovernor) {
        slotLease = await this.fleetGovernor.scheduler.acquireSlot({
          taskId: `worker:${worker.id}`,
          title: worker.title,
          parentSessionId,
          priority: "medium",
          allowBorrowFromParent: false,
          signal: abortController.signal,
        });
        slotLease.bindSession(worker.id);
        this.slotLeaseByWorker.set(worker.id, slotLease);
        this.fleetGovernor.conflictGuard.registerActiveSession({
          sessionId: worker.id,
          title: worker.title,
          projectId: worker.projectId,
          projectRoot: worker.worktreePath ?? projectRoot,
          priority: "medium",
          startedAt: Date.now(),
        });
      }

      if (this.manuallyCancelledWorkers.has(worker.id)) {
        return;
      }

      await this.host
        .call("orchestrator.updateWorkerStatus", {
          sessionId: worker.id,
          status: "running",
        })
        .catch(() => {});
      this.emitEvent({ type: "workers_updated", parentSessionId });

      const result = await this.agent.runTurnAndWait(
        {
          sessionId: worker.id,
          text: taskPrompt,
        },
        { overrideSubagent: subagent },
      );

      if (this.manuallyCancelledWorkers.has(worker.id)) {
        await this.host
          .call("orchestrator.updateWorkerStatus", {
            sessionId: worker.id,
            status: "cancelled",
          })
          .catch(() => {});
        return;
      }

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
      if (this.manuallyCancelledWorkers.has(worker.id)) {
        await this.host
          .call("orchestrator.updateWorkerStatus", {
            sessionId: worker.id,
            status: "cancelled",
          })
          .catch(() => {});
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        await this.host
          .call("orchestrator.updateWorkerStatus", {
            sessionId: worker.id,
            status: "failed",
            summary: msg,
          })
          .catch(() => {});
      }
    } finally {
      slotLease?.release();
      this.slotLeaseByWorker.delete(worker.id);
      this.fleetGovernor?.conflictGuard.unregisterActiveSession(worker.id);
      this.releaseInPlaceClaim(worker.id);
      this.launchAbortByWorker.delete(worker.id);
      this.runningWorkers.delete(worker.id);
      this.emitEvent({ type: "workers_updated", parentSessionId });
    }
  }

  async stopWorker(workerSessionId: string): Promise<void> {
    this.manuallyCancelledWorkers.add(workerSessionId);
    this.launchAbortByWorker.get(workerSessionId)?.abort();
    const activeLease = this.slotLeaseByWorker.get(workerSessionId);
    if (activeLease) {
      this.slotLeaseByWorker.delete(workerSessionId);
      activeLease.release();
    }
    const worker = await this.host.call("session.get", { id: workerSessionId });
    if (this.fleetGovernor?.isSessionFrozen(workerSessionId)) {
      await this.fleetGovernor.resumeAgent(workerSessionId).catch(() => {});
    }
    this.fleetGovernor?.conflictGuard.unregisterActiveSession(workerSessionId);
    this.releaseInPlaceClaim(workerSessionId);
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
    this.manuallyCancelledWorkers.delete(workerSessionId);
    const subagent = this.workerSubagentBySession.get(worker.id) ?? null;
    void this.launchWorker(worker, subagent, worker.worktreePath ?? null);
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
