import {
  FLEET_PRIORITY_WEIGHT,
  type FleetPolicyMode,
  type FleetQueueReason,
  type FleetTaskPriority,
  type MemoryPressureLevel,
  resolveFleetPolicyMaxSlots,
} from "@agy-desktop/shared";

export interface FleetSlotLease {
  readonly leaseId: string;
  readonly taskId: string;
  readonly sessionId: string | null;
  readonly parentSessionId: string | null;
  readonly priority: FleetTaskPriority;
  readonly borrowed: boolean;
  readonly acquiredAt: number;
  bindSession(sessionId: string): void;
  release(): void;
}

export interface FleetQueuedTaskInfo {
  taskId: string;
  title: string;
  parentSessionId: string | null;
  priority: FleetTaskPriority;
  queueReason: FleetQueueReason;
  enqueuedAt: number;
}

export interface FleetSchedulerStats {
  policyMode: FleetPolicyMode;
  maxSlots: number;
  activeSlots: number;
  borrowedSlots: number;
  queuedCount: number;
  queuedTasks: FleetQueuedTaskInfo[];
}

interface ActiveSlotEntry {
  leaseId: string;
  taskId: string;
  sessionId: string | null;
  parentSessionId: string | null;
  priority: FleetTaskPriority;
  borrowed: boolean;
  borrowedFromLeaseId: string | null;
  acquiredAt: number;
}

interface QueuedWaiter {
  taskId: string;
  title: string;
  parentSessionId: string | null;
  priority: FleetTaskPriority;
  enqueuedAt: number;
  queueReason: FleetQueueReason;
  resolve: (lease: FleetSlotLease) => void;
  reject: (err: Error) => void;
  cleanupAbort?: () => void;
}

export interface FleetResourceGateState {
  pressure: MemoryPressureLevel;
  cpuUsagePercent: number;
  cpuThrottlePercent: number;
}

/**
 * Global Fleet concurrency scheduler modeled after Nomi's `fleet/policy.go`:
 * - Supports 3 policies: `saver` (<=5), `balanced` (<=10), `max` (<=16, resource-gated)
 * - Queues excess requests by priority (`urgent > high > medium > low`) with explicit `queueReason`
 * - Supports `borrowSlot`: a child task spawned by an already-active parent slot may borrow
 *   at most 1 slot from its parent so nested sync delegations never deadlock when the pool is full.
 */
export class FleetScheduler {
  private policyMode: FleetPolicyMode;
  private configuredMaxWorkers: number;
  private resourceGate: FleetResourceGateState = {
    pressure: "normal",
    cpuUsagePercent: 0,
    cpuThrottlePercent: 85,
  };
  private readonly activeLeases = new Map<string, ActiveSlotEntry>();
  private readonly borrowedByParentLease = new Map<string, string>();
  private readonly waiters: QueuedWaiter[] = [];
  private seq = 0;
  private readonly onChanged?: () => void;

  constructor(options?: {
    policyMode?: FleetPolicyMode;
    configuredMaxWorkers?: number;
    onChanged?: () => void;
  }) {
    this.policyMode = options?.policyMode ?? "balanced";
    this.configuredMaxWorkers = options?.configuredMaxWorkers ?? 10;
    this.onChanged = options?.onChanged;
  }

  getPolicyMode(): FleetPolicyMode {
    return this.policyMode;
  }

  getMaxSlots(): number {
    return resolveFleetPolicyMaxSlots(this.policyMode, this.configuredMaxWorkers);
  }

  setPolicy(policyMode: FleetPolicyMode, configuredMaxWorkers?: number): void {
    this.policyMode = policyMode;
    if (typeof configuredMaxWorkers === "number" && Number.isFinite(configuredMaxWorkers)) {
      this.configuredMaxWorkers = configuredMaxWorkers;
    }
    this.drainWaiters();
    this.onChanged?.();
  }

  updateResourceGate(next: Partial<FleetResourceGateState>): void {
    this.resourceGate = {
      ...this.resourceGate,
      ...next,
    };
    this.drainWaiters();
  }

  getStats(): FleetSchedulerStats {
    let normalActive = 0;
    let borrowed = 0;
    for (const entry of this.activeLeases.values()) {
      if (entry.borrowed) borrowed += 1;
      else normalActive += 1;
    }
    return {
      policyMode: this.policyMode,
      maxSlots: this.getMaxSlots(),
      activeSlots: normalActive,
      borrowedSlots: borrowed,
      queuedCount: this.waiters.length,
      queuedTasks: this.waiters.map((w) => ({
        taskId: w.taskId,
        title: w.title,
        parentSessionId: w.parentSessionId,
        priority: w.priority,
        queueReason: w.queueReason,
        enqueuedAt: w.enqueuedAt,
      })),
    };
  }

  getActiveLeaseForSession(sessionId: string): ActiveSlotEntry | null {
    for (const entry of this.activeLeases.values()) {
      if (entry.sessionId === sessionId) return entry;
    }
    return null;
  }

  private countNormalActiveSlots(): number {
    let count = 0;
    for (const entry of this.activeLeases.values()) {
      if (!entry.borrowed) count += 1;
    }
    return count;
  }

  /**
   * Returns null if a normal slot can be admitted immediately, or the specific `FleetQueueReason`
   * explaining why the task must wait.
   */
  private evaluateAdmissionBlocker(): FleetQueueReason | null {
    if (this.resourceGate.pressure === "critical") {
      return "memory";
    }
    if (this.countNormalActiveSlots() >= this.getMaxSlots()) {
      return "slot";
    }
    if (
      this.policyMode === "max" &&
      this.countNormalActiveSlots() >= 4 &&
      this.resourceGate.cpuUsagePercent >= this.resourceGate.cpuThrottlePercent
    ) {
      return "cpu";
    }
    if (this.resourceGate.pressure === "warning" && this.countNormalActiveSlots() >= 2) {
      return "memory";
    }
    return null;
  }

  private findBorrowableParentLease(parentSessionId: string | null): ActiveSlotEntry | null {
    if (!parentSessionId) return null;
    for (const entry of this.activeLeases.values()) {
      if (entry.sessionId === parentSessionId && !this.borrowedByParentLease.has(entry.leaseId)) {
        return entry;
      }
    }
    return null;
  }

  private createLease(entry: ActiveSlotEntry): FleetSlotLease {
    this.activeLeases.set(entry.leaseId, entry);
    if (entry.borrowed && entry.borrowedFromLeaseId) {
      this.borrowedByParentLease.set(entry.borrowedFromLeaseId, entry.leaseId);
    }
    let released = false;
    this.onChanged?.();
    return {
      leaseId: entry.leaseId,
      taskId: entry.taskId,
      get sessionId() {
        return entry.sessionId;
      },
      parentSessionId: entry.parentSessionId,
      priority: entry.priority,
      borrowed: entry.borrowed,
      acquiredAt: entry.acquiredAt,
      bindSession: (sessionId: string) => {
        entry.sessionId = sessionId;
        this.onChanged?.();
      },
      release: () => {
        if (released) return;
        released = true;
        this.activeLeases.delete(entry.leaseId);
        if (entry.borrowedFromLeaseId) {
          if (this.borrowedByParentLease.get(entry.borrowedFromLeaseId) === entry.leaseId) {
            this.borrowedByParentLease.delete(entry.borrowedFromLeaseId);
          }
        }
        // Clean up reverse map if this parent lease had loaned a slot that already finished
        if (this.borrowedByParentLease.has(entry.leaseId)) {
          const childLeaseId = this.borrowedByParentLease.get(entry.leaseId);
          if (childLeaseId && !this.activeLeases.has(childLeaseId)) {
            this.borrowedByParentLease.delete(entry.leaseId);
          }
        }
        this.drainWaiters();
        this.onChanged?.();
      },
    };
  }

  async acquireSlot(input: {
    taskId: string;
    title: string;
    parentSessionId?: string | null;
    priority?: FleetTaskPriority;
    allowBorrowFromParent?: boolean;
    signal?: AbortSignal;
  }): Promise<FleetSlotLease> {
    if (input.signal?.aborted) {
      throw new Error("Task cancelled before acquiring Fleet slot");
    }

    const priority = input.priority ?? "medium";
    const parentSessionId = input.parentSessionId?.trim() || null;

    const blocker = this.evaluateAdmissionBlocker();
    if (!blocker) {
      const leaseId = `lease-${++this.seq}`;
      return this.createLease({
        leaseId,
        taskId: input.taskId,
        sessionId: null,
        parentSessionId,
        priority,
        borrowed: false,
        borrowedFromLeaseId: null,
        acquiredAt: Date.now(),
      });
    }

    // Deadlock prevention: when blocked by slot cap (not critical memory), let a sync child
    // borrow its already-active parent's slot (max 1 borrowed child per parent lease).
    if (blocker === "slot" && input.allowBorrowFromParent !== false) {
      const parentLease = this.findBorrowableParentLease(parentSessionId);
      if (parentLease) {
        const leaseId = `lease-${++this.seq}`;
        return this.createLease({
          leaseId,
          taskId: input.taskId,
          sessionId: null,
          parentSessionId,
          priority,
          borrowed: true,
          borrowedFromLeaseId: parentLease.leaseId,
          acquiredAt: Date.now(),
        });
      }
    }

    return new Promise<FleetSlotLease>((resolve, reject) => {
      const waiter: QueuedWaiter = {
        taskId: input.taskId,
        title: input.title,
        parentSessionId,
        priority,
        enqueuedAt: Date.now(),
        queueReason: blocker,
        resolve,
        reject,
      };

      if (input.signal) {
        const onAbort = () => {
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) {
            this.waiters.splice(idx, 1);
            this.onChanged?.();
          }
          reject(new Error("Task cancelled while waiting in Fleet queue"));
        };
        input.signal.addEventListener("abort", onAbort, { once: true });
        waiter.cleanupAbort = () => input.signal?.removeEventListener("abort", onAbort);
      }

      this.waiters.push(waiter);
      this.sortWaiters();
      this.onChanged?.();
    });
  }

  private sortWaiters(): void {
    this.waiters.sort((a, b) => {
      const pDiff = FLEET_PRIORITY_WEIGHT[b.priority] - FLEET_PRIORITY_WEIGHT[a.priority];
      if (pDiff !== 0) return pDiff;
      return a.enqueuedAt - b.enqueuedAt;
    });
  }

  private drainWaiters(): void {
    if (this.waiters.length === 0) return;
    this.sortWaiters();

    let progressed = true;
    while (progressed && this.waiters.length > 0) {
      progressed = false;
      const blocker = this.evaluateAdmissionBlocker();
      if (!blocker) {
        const next = this.waiters.shift();
        if (!next) break;
        next.cleanupAbort?.();
        const lease = this.createLease({
          leaseId: `lease-${++this.seq}`,
          taskId: next.taskId,
          sessionId: null,
          parentSessionId: next.parentSessionId,
          priority: next.priority,
          borrowed: false,
          borrowedFromLeaseId: null,
          acquiredAt: Date.now(),
        });
        next.resolve(lease);
        progressed = true;
        continue;
      }

      // Refresh queueReason on all remaining waiters so UI accurately reflects current bottleneck
      for (const w of this.waiters) {
        w.queueReason = blocker;
      }

      // If blocked only on slots, check if any queued child can borrow its parent's slot
      if (blocker === "slot") {
        const borrowIdx = this.waiters.findIndex((w) =>
          Boolean(this.findBorrowableParentLease(w.parentSessionId)),
        );
        if (borrowIdx >= 0) {
          const [next] = this.waiters.splice(borrowIdx, 1);
          if (next) {
            const parentLease = this.findBorrowableParentLease(next.parentSessionId);
            if (parentLease) {
              next.cleanupAbort?.();
              const lease = this.createLease({
                leaseId: `lease-${++this.seq}`,
                taskId: next.taskId,
                sessionId: null,
                parentSessionId: next.parentSessionId,
                priority: next.priority,
                borrowed: true,
                borrowedFromLeaseId: parentLease.leaseId,
                acquiredAt: Date.now(),
              });
              next.resolve(lease);
              progressed = true;
            }
          }
        }
      }
    }
  }
}
