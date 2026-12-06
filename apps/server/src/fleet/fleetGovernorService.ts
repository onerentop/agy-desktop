import {
  type AppConfig,
  DEFAULT_FLEET_CONFIG,
  type ExternalCliProcess,
  type FleetAgentItem,
  type FleetBoardStatus,
  type FleetConfig,
  type FleetPolicyMode,
  type FleetReusableWorkerInfo,
  type FleetSnapshot,
  type Project,
  type Session,
  type SystemResourceSnapshot,
} from "@agy-desktop/shared";
import type { TeamCoordinationService } from "../teamCoordinationService.ts";
import { AdaptiveIsolationTracker } from "./adaptiveIsolation.ts";
import { FleetConflictGuard } from "./fleetConflictGuard.ts";
import { FleetScheduler } from "./fleetScheduler.ts";
import { WorkerReusePool } from "./workerReusePool.ts";

export interface FleetGovernorHostPort {
  systemResources: (params: {
    warningFreePercent?: number;
    criticalFreePercent?: number;
  }) => Promise<SystemResourceSnapshot>;
  listExternalCliProcesses: (params: { excludePids?: number[] }) => Promise<ExternalCliProcess[]>;
  suspendProcessTree: (params: {
    pid: number;
  }) => Promise<{ ok: boolean; affectedPids: number[]; error?: string }>;
  resumeProcessTree: (params: {
    pid: number;
  }) => Promise<{ ok: boolean; affectedPids: number[]; error?: string }>;
  terminateExternalProcess: (params: {
    pid: number;
    expectedName: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export interface ExternalCliSettledItem {
  pid: number;
  name: string;
  cliKind: string;
  cwd: string | null;
  reason: "idle" | "exited";
}

export interface FleetGovernorDeps {
  host: FleetGovernorHostPort;
  team: TeamCoordinationService;
  getConfig: () => Promise<AppConfig>;
  updateConfig: (patch: Partial<AppConfig>) => Promise<AppConfig>;
  listSessions: () => Promise<Session[]>;
  listProjects: () => Promise<Project[]>;
  isSessionRunning: (sessionId: string) => boolean;
  getSessionProcessPid: (sessionId: string) => number | null;
  getManagedProcessPids: () => number[];
  recycleIdleSessionRuntime: (sessionId: string) => Promise<boolean>;
  steerSession: (sessionId: string, message: string) => Promise<void>;
  getPendingAttentionForSession?: (sessionId: string) => string | null;
  getFocusedSessionId?: () => string | null;
  onFleetChanged?: () => void;
  onExternalCliSettled?: (items: ExternalCliSettledItem[]) => void;
}

interface FrozenSessionEntry {
  sessionId: string;
  pid: number;
  frozenAt: number;
  autoFrozen: boolean;
}

interface ObservedExternalCli {
  name: string;
  cliKind: string;
  cwd: string | null;
  idle: boolean;
  lastSeenAt: number;
}

const DEFAULT_SAMPLE_INTERVAL_MS = 5_000;
const CRITICAL_FREEZE_COOLDOWN_MS = 10_000;
const NORMAL_THAW_STABLE_MS = 30_000;
const THAW_STEP_INTERVAL_MS = 20_000;
const WARNING_IDLE_RECYCLE_MS = 60_000;
const EXTERNAL_CACHE_TTL_MS = 8_000;
const EXTERNAL_CLI_SETTLE_DEBOUNCE_MS = 1_500;

const EMPTY_RESOURCES: SystemResourceSnapshot = {
  sampledAt: 0,
  totalMemoryBytes: 0,
  availableMemoryBytes: 0,
  usedMemoryBytes: 0,
  memoryUsedPercent: 0,
  memoryFreePercent: 100,
  cpuUsagePercent: 0,
  pressure: "normal",
};

/**
 * Central Fleet orchestration & OS memory-pressure governor service.
 * Combines:
 * - Global concurrency scheduler (`saver` / `balanced` / `max` + `borrowSlot`)
 * - Adaptive Worktree isolation tracker
 * - 60-minute Prompt Cache worker reuse pool
 * - Live file-conflict auto-steer guard
 * - 5s OS memory pressure monitor with lossless process-tree freeze/thaw
 * - External CLI process observation & safe PID-verified cleanup
 */
export class FleetGovernorService {
  readonly scheduler: FleetScheduler;
  readonly isolation: AdaptiveIsolationTracker;
  readonly reusePool: WorkerReusePool;
  readonly conflictGuard: FleetConflictGuard;

  private readonly deps: FleetGovernorDeps;
  private readonly frozenSessions = new Map<string, FrozenSessionEntry>();
  private readonly observedExternalClis = new Map<number, ObservedExternalCli>();
  private readonly pendingSettledExternalClis = new Map<number, ExternalCliSettledItem>();
  private hasBaselineExternalScan = false;
  private externalSettledTimer: ReturnType<typeof setTimeout> | null = null;
  private lastResources: SystemResourceSnapshot = EMPTY_RESOURCES;
  private lastExternalProcesses: ExternalCliProcess[] = [];
  private lastExternalSampledAt = 0;
  private lastCriticalFreezeAt = 0;
  private normalStableSince: number | null = null;
  private lastThawAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private tickInFlight = false;

  constructor(deps: FleetGovernorDeps) {
    this.deps = deps;
    const notify = () => this.deps.onFleetChanged?.();
    this.scheduler = new FleetScheduler({ onChanged: notify });
    this.isolation = new AdaptiveIsolationTracker();
    this.reusePool = new WorkerReusePool({ onChanged: notify });
    this.conflictGuard = new FleetConflictGuard({
      team: deps.team,
      steerSession: deps.steerSession,
      onChanged: notify,
    });
  }

  start(intervalMs = DEFAULT_SAMPLE_INTERVAL_MS): void {
    if (this.timer) return;
    void this.sampleAndGovernOnce();
    this.timer = setInterval(
      () => {
        void this.sampleAndGovernOnce();
      },
      Math.max(1_000, intervalMs),
    );
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.externalSettledTimer) {
      clearTimeout(this.externalSettledTimer);
      this.externalSettledTimer = null;
    }
    this.pendingSettledExternalClis.clear();
    // Best-effort resume any processes we auto-froze so no orphaned suspended children remain on shutdown
    for (const entry of [...this.frozenSessions.values()]) {
      void this.deps.host.resumeProcessTree({ pid: entry.pid }).catch(() => {});
    }
    this.frozenSessions.clear();
  }

  isSessionFrozen(sessionId: string): boolean {
    return this.frozenSessions.has(sessionId);
  }

  async getFleetConfig(): Promise<FleetConfig> {
    const cfg = await this.deps.getConfig().catch(() => null);
    return cfg?.fleet ?? DEFAULT_FLEET_CONFIG;
  }

  async syncPolicyFromConfig(): Promise<FleetConfig> {
    const cfg = await this.deps.getConfig().catch(() => null);
    const fleet = cfg?.fleet ?? DEFAULT_FLEET_CONFIG;
    this.scheduler.setPolicy(fleet.policyMode, cfg?.maxConcurrentWorkers ?? 10);
    return fleet;
  }

  async setPolicy(policyMode: FleetPolicyMode): Promise<FleetSnapshot> {
    const currentCfg = await this.deps.getConfig();
    const nextFleet: FleetConfig = {
      ...(currentCfg.fleet ?? DEFAULT_FLEET_CONFIG),
      policyMode,
    };
    await this.deps.updateConfig({ fleet: nextFleet });
    this.scheduler.setPolicy(policyMode, currentCfg.maxConcurrentWorkers);
    this.deps.onFleetChanged?.();
    return this.getSnapshot({ includeExternalProcesses: false });
  }

  async pauseAgent(sessionId: string): Promise<{ ok: boolean; frozen?: boolean; error?: string }> {
    const existing = this.frozenSessions.get(sessionId);
    if (existing) {
      return { ok: true, frozen: true };
    }
    const pid = this.deps.getSessionProcessPid(sessionId);
    if (!pid) {
      return {
        ok: false,
        error: "Session has no active OS process to suspend (it may already be idle or shared).",
      };
    }
    // Safety: refuse to freeze a shared process hosting other active non-target sessions
    const allSessions = await this.deps.listSessions().catch(() => []);
    const sharingSessions = allSessions.filter(
      (s) =>
        s.id !== sessionId &&
        this.deps.isSessionRunning(s.id) &&
        this.deps.getSessionProcessPid(s.id) === pid,
    );
    if (sharingSessions.length > 0) {
      return {
        ok: false,
        error: `Cannot freeze PID ${pid} because it is shared with ${sharingSessions.length} other running session(s).`,
      };
    }

    const res = await this.deps.host.suspendProcessTree({ pid });
    if (!res.ok) {
      return { ok: false, error: res.error ?? `Failed to suspend PID ${pid}` };
    }
    this.frozenSessions.set(sessionId, {
      sessionId,
      pid,
      frozenAt: Date.now(),
      autoFrozen: false,
    });
    this.deps.onFleetChanged?.();
    return { ok: true, frozen: true };
  }

  async resumeAgent(sessionId: string): Promise<{ ok: boolean; error?: string }> {
    const entry = this.frozenSessions.get(sessionId);
    if (!entry) {
      return { ok: false, error: "Session is not currently frozen." };
    }
    const res = await this.deps.host.resumeProcessTree({ pid: entry.pid });
    this.frozenSessions.delete(sessionId);
    this.deps.onFleetChanged?.();
    if (!res.ok) {
      return { ok: false, error: res.error ?? `Failed to resume PID ${entry.pid}` };
    }
    return { ok: true };
  }

  listReusableWorkers(): FleetReusableWorkerInfo[] {
    return this.reusePool.listAvailable();
  }

  clearReusableWorkers(): { cleared: number } {
    const cleared = this.reusePool.clear();
    return { cleared };
  }

  async cleanupExternalProcesses(targets: Array<{ pid: number; expectedName: string }>): Promise<{
    terminated: number[];
    failed: Array<{ pid: number; error: string }>;
  }> {
    const terminated: number[] = [];
    const failed: Array<{ pid: number; error: string }> = [];
    for (const target of targets) {
      try {
        const res = await this.deps.host.terminateExternalProcess({
          pid: target.pid,
          expectedName: target.expectedName,
        });
        if (res.ok) {
          terminated.push(target.pid);
          this.observedExternalClis.delete(target.pid);
          this.pendingSettledExternalClis.delete(target.pid);
        } else {
          failed.push({ pid: target.pid, error: res.error ?? "Termination failed" });
        }
      } catch (err) {
        failed.push({
          pid: target.pid,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    this.lastExternalSampledAt = 0;
    this.deps.onFleetChanged?.();
    return { terminated, failed };
  }

  async sampleAndGovernOnce(now = Date.now()): Promise<SystemResourceSnapshot> {
    if (this.tickInFlight) return this.lastResources;
    this.tickInFlight = true;
    try {
      const cfg = await this.deps.getConfig().catch(() => null);
      const fleet = cfg?.fleet ?? DEFAULT_FLEET_CONFIG;
      this.scheduler.setPolicy(fleet.policyMode, cfg?.maxConcurrentWorkers ?? 10);

      const sampled = await this.deps.host.systemResources({
        warningFreePercent: fleet.memoryWarningFreePercent,
        criticalFreePercent: fleet.memoryCriticalFreePercent,
      });
      this.lastResources = sampled;
      this.scheduler.updateResourceGate({
        pressure: sampled.pressure,
        cpuUsagePercent: sampled.cpuUsagePercent,
        cpuThrottlePercent: fleet.cpuThrottlePercent,
      });

      if (
        this.deps.onExternalCliSettled &&
        now - this.lastExternalSampledAt >= EXTERNAL_CACHE_TTL_MS
      ) {
        await this.refreshExternalProcesses(now);
      }

      if (!fleet.memoryGovernorEnabled) {
        return sampled;
      }

      if (sampled.pressure === "warning" || sampled.pressure === "critical") {
        this.normalStableSince = null;
        // Step 1 (Warning & Critical): losslessly recycle idle reusable worker ACP runtimes
        const evictable = this.reusePool.listEvictableIdleSessions(WARNING_IDLE_RECYCLE_MS, now);
        for (const sid of evictable) {
          const recycled = await this.deps.recycleIdleSessionRuntime(sid).catch(() => false);
          if (recycled) {
            this.reusePool.removeSession(sid);
          }
        }
      }

      if (
        sampled.pressure === "critical" &&
        now - this.lastCriticalFreezeAt >= CRITICAL_FREEZE_COOLDOWN_MS
      ) {
        // Step 2 (Critical): freeze one background worker process tree (never the user's focused foreground session)
        const focusedId = this.deps.getFocusedSessionId?.() ?? null;
        const sessions = await this.deps.listSessions().catch(() => []);
        const candidates = sessions.filter(
          (s) =>
            Boolean(s.parentSessionId) &&
            s.id !== focusedId &&
            this.deps.isSessionRunning(s.id) &&
            !this.frozenSessions.has(s.id),
        );
        for (const candidate of candidates) {
          const pid = this.deps.getSessionProcessPid(candidate.id);
          if (!pid) continue;
          // Ensure we do not suspend a PID shared with the focused foreground session
          if (focusedId && this.deps.getSessionProcessPid(focusedId) === pid) continue;
          const suspended = await this.deps.host.suspendProcessTree({ pid }).catch(() => ({
            ok: false,
            affectedPids: [],
          }));
          if (suspended.ok) {
            this.frozenSessions.set(candidate.id, {
              sessionId: candidate.id,
              pid,
              frozenAt: now,
              autoFrozen: true,
            });
            this.lastCriticalFreezeAt = now;
            this.deps.onFleetChanged?.();
            break;
          }
        }
      } else if (sampled.pressure === "normal") {
        if (this.normalStableSince === null) {
          this.normalStableSince = now;
        }
        // Step 3 (Recovery): once normal for >= 30s, thaw one auto-frozen process every 20s
        if (
          now - this.normalStableSince >= NORMAL_THAW_STABLE_MS &&
          now - this.lastThawAt >= THAW_STEP_INTERVAL_MS
        ) {
          const nextAutoFrozen = [...this.frozenSessions.values()]
            .filter((e) => e.autoFrozen)
            .sort((a, b) => a.frozenAt - b.frozenAt)[0];
          if (nextAutoFrozen) {
            await this.deps.host.resumeProcessTree({ pid: nextAutoFrozen.pid }).catch(() => {});
            this.frozenSessions.delete(nextAutoFrozen.sessionId);
            this.lastThawAt = now;
            this.deps.onFleetChanged?.();
          }
        }
      }

      return sampled;
    } catch {
      return this.lastResources;
    } finally {
      this.tickInFlight = false;
    }
  }

  async getSnapshot(options?: { includeExternalProcesses?: boolean }): Promise<FleetSnapshot> {
    const now = Date.now();
    if (this.lastResources.sampledAt === 0 || now - this.lastResources.sampledAt > 10_000) {
      await this.sampleAndGovernOnce(now);
    }

    const [sessions, projects] = await Promise.all([
      this.deps.listSessions().catch(() => [] as Session[]),
      this.deps.listProjects().catch(() => [] as Project[]),
    ]);
    const projectNameById = new Map(projects.map((p) => [p.id, p.name]));

    let externalProcesses = this.lastExternalProcesses;
    if (
      options?.includeExternalProcesses !== false &&
      now - this.lastExternalSampledAt >= EXTERNAL_CACHE_TTL_MS
    ) {
      externalProcesses = await this.refreshExternalProcesses(now);
    }

    const stats = this.scheduler.getStats();
    const agents: FleetAgentItem[] = [];

    // 1. Add currently queued tasks (not yet bound to a session)
    for (const q of stats.queuedTasks) {
      agents.push({
        id: `queued:${q.taskId}`,
        sessionId: q.parentSessionId ?? q.taskId,
        title: q.title,
        kind: "worker",
        status: "todo",
        rawStatus: "queued",
        projectId: null,
        projectName: null,
        parentSessionId: q.parentSessionId,
        backendId: null,
        modelId: null,
        worktreePath: null,
        isWorktree: false,
        priority: q.priority,
        queueReason: q.queueReason,
        needsAttention: false,
        attentionReason: null,
        frozen: false,
        pid: null,
        rssBytes: 0,
        startedAt: null,
        updatedAt: q.enqueuedAt,
        reusableUntil: null,
        borrowedSlot: false,
        claimedFiles: [],
        lastSteerMessage: null,
      });
    }

    // 2. Map non-archived sessions (running, frozen, needing attention, or recent workers/mains)
    const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
    for (const s of sessions) {
      if (s.archived) continue;
      const isRunning = this.deps.isSessionRunning(s.id) || s.workerStatus === "running";
      const isFrozen = this.frozenSessions.has(s.id);
      const attentionReason = this.deps.getPendingAttentionForSession?.(s.id) ?? null;
      const needsAttention = Boolean(attentionReason);
      const reusableUntil = this.reusePool.getReusableExpiry(s.id, now);
      const isRecent = now - s.updatedAt <= RECENT_WINDOW_MS;

      if (!isRunning && !isFrozen && !needsAttention && !reusableUntil && !isRecent) {
        continue;
      }

      let boardStatus: FleetBoardStatus;
      let rawStatus: string;
      if (isFrozen) {
        boardStatus = "paused";
        rawStatus = "frozen";
      } else if (isRunning) {
        boardStatus = "running";
        rawStatus = "running";
      } else if (needsAttention) {
        boardStatus = "todo";
        rawStatus = "awaiting_approval";
      } else if (s.workerStatus === "failed") {
        boardStatus = "paused";
        rawStatus = "failed";
      } else {
        boardStatus = "done";
        rawStatus = s.workerStatus ?? "idle";
      }

      const lease = this.scheduler.getActiveLeaseForSession(s.id);
      const pid = this.deps.getSessionProcessPid(s.id);

      agents.push({
        id: s.id,
        sessionId: s.id,
        title: s.title,
        kind: s.parentSessionId ? "worker" : s.isScheduled ? "background" : "main",
        status: boardStatus,
        rawStatus,
        projectId: s.projectId,
        projectName: s.projectId ? (projectNameById.get(s.projectId) ?? null) : null,
        parentSessionId: s.parentSessionId,
        backendId: s.backendId ?? null,
        modelId: s.modelId ?? null,
        worktreePath: s.worktreePath ?? null,
        isWorktree: Boolean(s.worktreePath),
        priority: lease?.priority ?? "medium",
        queueReason: null,
        needsAttention,
        attentionReason,
        frozen: isFrozen,
        pid,
        rssBytes: 0,
        startedAt: lease?.acquiredAt ?? (isRunning ? s.updatedAt : null),
        updatedAt: s.updatedAt,
        reusableUntil,
        borrowedSlot: lease?.borrowed ?? false,
        claimedFiles: this.conflictGuard.getClaimedFilesForSession(s.id),
        lastSteerMessage: this.conflictGuard.getLastSteerMessage(s.id),
      });
    }

    // Sort: needsAttention first, then running/paused/todo/done, then newest updatedAt
    const statusOrder: Record<FleetBoardStatus, number> = {
      running: 0,
      todo: 1,
      paused: 2,
      done: 3,
    };
    agents.sort((a, b) => {
      if (a.needsAttention !== b.needsAttention) return a.needsAttention ? -1 : 1;
      const stDiff = statusOrder[a.status] - statusOrder[b.status];
      if (stDiff !== 0) return stDiff;
      return b.updatedAt - a.updatedAt;
    });

    return {
      policyMode: stats.policyMode,
      maxSlots: stats.maxSlots,
      activeSlots: stats.activeSlots,
      queuedCount: stats.queuedCount,
      borrowedSlots: stats.borrowedSlots,
      frozenCount: this.frozenSessions.size,
      reusableWorkersCount: this.reusePool.listAvailable(now).length,
      resources: this.lastResources,
      agents: agents.slice(0, 120),
      externalProcesses,
      recentConflicts: this.conflictGuard.getRecentConflicts(),
      updatedAt: now,
    };
  }

  private async refreshExternalProcesses(now: number): Promise<ExternalCliProcess[]> {
    const managedPids = this.deps.getManagedProcessPids();
    try {
      const externalProcesses = await this.deps.host.listExternalCliProcesses({
        excludePids: managedPids,
      });
      this.lastExternalProcesses = externalProcesses;
      this.lastExternalSampledAt = now;
      this.reconcileExternalProcesses(externalProcesses, now);
      return externalProcesses;
    } catch {
      return this.lastExternalProcesses;
    }
  }

  private reconcileExternalProcesses(processes: ExternalCliProcess[], now: number): void {
    const unmanaged = processes.filter((p) => !p.managedByAgy);
    if (!this.hasBaselineExternalScan) {
      this.observedExternalClis.clear();
      for (const proc of unmanaged) {
        this.observedExternalClis.set(proc.pid, {
          name: proc.name,
          cliKind: proc.cliKind,
          cwd: proc.cwd ?? null,
          idle: proc.idle,
          lastSeenAt: now,
        });
      }
      this.hasBaselineExternalScan = true;
      return;
    }

    const currentPids = new Set<number>();
    const settled: ExternalCliSettledItem[] = [];

    for (const proc of unmanaged) {
      currentPids.add(proc.pid);
      const prev = this.observedExternalClis.get(proc.pid);
      if (prev && !prev.idle && proc.idle) {
        settled.push({
          pid: proc.pid,
          name: proc.name,
          cliKind: proc.cliKind,
          cwd: proc.cwd ?? prev.cwd,
          reason: "idle",
        });
      }
      this.observedExternalClis.set(proc.pid, {
        name: proc.name,
        cliKind: proc.cliKind,
        cwd: proc.cwd ?? null,
        idle: proc.idle,
        lastSeenAt: now,
      });
    }

    for (const [pid, prev] of [...this.observedExternalClis.entries()]) {
      if (currentPids.has(pid)) continue;
      this.observedExternalClis.delete(pid);
      if (!prev.idle) {
        settled.push({
          pid,
          name: prev.name,
          cliKind: prev.cliKind,
          cwd: prev.cwd,
          reason: "exited",
        });
      }
    }

    if (settled.length > 0) {
      this.enqueueSettledExternalClis(settled);
    }
  }

  private enqueueSettledExternalClis(items: ExternalCliSettledItem[]): void {
    for (const item of items) {
      this.pendingSettledExternalClis.set(item.pid, item);
    }
    if (this.externalSettledTimer) {
      clearTimeout(this.externalSettledTimer);
    }
    this.externalSettledTimer = setTimeout(() => {
      this.externalSettledTimer = null;
      const batch = [...this.pendingSettledExternalClis.values()];
      this.pendingSettledExternalClis.clear();
      if (batch.length > 0) {
        this.deps.onExternalCliSettled?.(batch);
      }
    }, EXTERNAL_CLI_SETTLE_DEBOUNCE_MS);
    this.externalSettledTimer.unref?.();
  }
}
