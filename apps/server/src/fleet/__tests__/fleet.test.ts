import { AppConfigSchema, type Session, type SystemResourceSnapshot } from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";
import { TeamCoordinationService } from "../../teamCoordinationService.ts";
import { AdaptiveIsolationTracker } from "../adaptiveIsolation.ts";
import { extractWriteToolTargetPaths, FleetConflictGuard } from "../fleetConflictGuard.ts";
import { FleetGovernorService } from "../fleetGovernorService.ts";
import { FleetScheduler } from "../fleetScheduler.ts";
import { WorkerReusePool } from "../workerReusePool.ts";

describe("FleetScheduler", () => {
  it("queues tasks above slot cap by priority and drains on release", async () => {
    const scheduler = new FleetScheduler({ policyMode: "saver", configuredMaxWorkers: 2 });
    const l1 = await scheduler.acquireSlot({ taskId: "t1", title: "Task 1" });
    const l2 = await scheduler.acquireSlot({ taskId: "t2", title: "Task 2" });
    expect(scheduler.getStats().activeSlots).toBe(2);

    const order: string[] = [];
    const lowPromise = scheduler
      .acquireSlot({ taskId: "t-low", title: "Low", priority: "low" })
      .then((lease) => {
        order.push("low");
        return lease;
      });
    const urgentPromise = scheduler
      .acquireSlot({ taskId: "t-urgent", title: "Urgent", priority: "urgent" })
      .then((lease) => {
        order.push("urgent");
        return lease;
      });

    const stats = scheduler.getStats();
    expect(stats.queuedCount).toBe(2);
    expect(stats.queuedTasks[0]?.taskId).toBe("t-urgent");
    expect(stats.queuedTasks[0]?.queueReason).toBe("slot");

    l1.release();
    const urgentLease = await urgentPromise;
    l2.release();
    const lowLease = await lowPromise;

    expect(order).toEqual(["urgent", "low"]);
    urgentLease.release();
    lowLease.release();
    expect(scheduler.getStats().activeSlots).toBe(0);
  });

  it("prevents nested sync delegation deadlock via borrowSlot (max 1 per parent)", async () => {
    const scheduler = new FleetScheduler({ policyMode: "saver", configuredMaxWorkers: 1 });
    const parentLease = await scheduler.acquireSlot({ taskId: "parent", title: "Parent" });
    parentLease.bindSession("sess-parent");

    // Pool is full (1/1), yet child spawned by sess-parent borrows parent's slot immediately
    const childLease = await scheduler.acquireSlot({
      taskId: "child-1",
      title: "Child 1",
      parentSessionId: "sess-parent",
      allowBorrowFromParent: true,
    });
    expect(childLease.borrowed).toBe(true);
    expect(scheduler.getStats().borrowedSlots).toBe(1);

    // Second child from same parent cannot borrow a 2nd slot; it must queue
    let secondAcquired = false;
    const child2Promise = scheduler
      .acquireSlot({
        taskId: "child-2",
        title: "Child 2",
        parentSessionId: "sess-parent",
        allowBorrowFromParent: true,
      })
      .then((lease) => {
        secondAcquired = true;
        return lease;
      });

    await Promise.resolve();
    expect(secondAcquired).toBe(false);
    expect(scheduler.getStats().queuedCount).toBe(1);

    childLease.release();
    const child2Lease = await child2Promise;
    expect(secondAcquired).toBe(true);
    expect(child2Lease.borrowed).toBe(true);

    child2Lease.release();
    parentLease.release();
    expect(scheduler.getStats().activeSlots).toBe(0);
    expect(scheduler.getStats().borrowedSlots).toBe(0);
  });

  it("rejects queued tasks cleanly when aborted via AbortSignal", async () => {
    const scheduler = new FleetScheduler({ policyMode: "saver", configuredMaxWorkers: 1 });
    const l1 = await scheduler.acquireSlot({ taskId: "t1", title: "T1" });
    const controller = new AbortController();
    const queued = scheduler.acquireSlot({
      taskId: "t2",
      title: "T2",
      signal: controller.signal,
    });
    expect(scheduler.getStats().queuedCount).toBe(1);
    controller.abort();
    await expect(queued).rejects.toThrow(/cancelled/i);
    expect(scheduler.getStats().queuedCount).toBe(0);
    l1.release();
  });
});

describe("AdaptiveIsolationTracker", () => {
  it("runs sole writer in-place, keeps read-only shared, and auto-upgrades concurrent writer to worktree", () => {
    const tracker = new AdaptiveIsolationTracker();

    // Read-only specialist stays shared and does not count as a writer
    const explorer = tracker.decide({
      taskId: "t-exp",
      repoRoot: "/repo/demo",
      requestedIsolation: "auto",
      canCreateWorktree: true,
      mode: "agent",
      subagentSlug: "explorer",
    });
    expect(explorer.resolvedIsolation).toBe("shared");
    expect(tracker.getActiveWriterCount("/repo/demo")).toBe(0);

    // First writable task runs in-place
    const w1 = tracker.decide({
      taskId: "t-w1",
      repoRoot: "/repo/demo",
      requestedIsolation: "auto",
      canCreateWorktree: true,
      mode: "agent",
      subagentSlug: "fixer",
    });
    expect(w1.resolvedIsolation).toBe("shared");
    expect(w1.upgradedFromAuto).toBe(false);
    expect(tracker.getActiveWriterCount("/repo/demo")).toBe(1);

    // Concurrent writable task auto-upgrades to worktree
    const w2 = tracker.decide({
      taskId: "t-w2",
      repoRoot: "/repo/demo",
      requestedIsolation: "auto",
      canCreateWorktree: true,
      mode: "agent",
      subagentSlug: "fixer",
    });
    expect(w2.resolvedIsolation).toBe("worktree");
    expect(w2.upgradedFromAuto).toBe(true);

    // Once w1 finishes, next writer goes back to in-place
    w1.releaseInPlaceClaim();
    expect(tracker.getActiveWriterCount("/repo/demo")).toBe(0);
    const w3 = tracker.decide({
      taskId: "t-w3",
      repoRoot: "/repo/demo",
      requestedIsolation: "auto",
      canCreateWorktree: true,
      mode: "agent",
    });
    expect(w3.resolvedIsolation).toBe("shared");
    w3.releaseInPlaceClaim();
  });
});

describe("WorkerReusePool", () => {
  it("reuses warm idle workers within TTL and evicts expired or idle-aged sessions", () => {
    const pool = new WorkerReusePool();
    const fp = {
      parentSessionId: "p1",
      backendId: "antigravity",
      cwd: "/repo/demo",
      subagentSlug: "explorer",
      modelId: "gemini-3-flash",
      thoughtLevel: "medium",
      isolation: "shared" as const,
    };

    const t0 = 1_000_000;
    pool.releaseToPool({ fp, sessionId: "w1", title: "Explorer 1", ttlMs: 60_000, now: t0 });
    expect(pool.listAvailable(t0 + 10_000)).toHaveLength(1);

    // Evictable check for idle >= 1 min
    expect(pool.listEvictableIdleSessions(60_000, t0 + 30_000)).toEqual([]);
    expect(pool.listEvictableIdleSessions(60_000, t0 + 59_000)).toEqual([]);

    const claimed = pool.claim(fp, t0 + 15_000);
    expect(claimed).toEqual({ sessionId: "w1", reuseCount: 1 });
    // Already in-use so second claim returns null
    expect(pool.claim(fp, t0 + 16_000)).toBeNull();

    // Release again and verify expiry after TTL
    pool.releaseToPool({
      fp,
      sessionId: "w1",
      title: "Explorer 1",
      ttlMs: 60_000,
      now: t0 + 20_000,
    });
    expect(pool.claim(fp, t0 + 90_000)).toBeNull();
  });
});

describe("FleetConflictGuard", () => {
  it("extracts paths, resolves conflict by priority, auto-steers loser, and filters foreign diffs", async () => {
    expect(
      extractWriteToolTargetPaths({
        title: "edit_file",
        kind: "edit",
        rawInput: { Path: "/repo/src/app.ts" },
        projectRoot: "/repo",
      }),
    ).toEqual(["src/app.ts"]);
    // Read-only tools must never claim file write locks even if locations/changedPaths are populated
    expect(
      extractWriteToolTargetPaths({
        title: "read_file",
        kind: "read",
        rawInput: { Path: "/repo/src/app.ts" },
        changedPaths: ["/repo/src/app.ts"],
        projectRoot: "/repo",
      }),
    ).toEqual([]);

    const team = new TeamCoordinationService();
    const steered: Array<{ sessionId: string; message: string }> = [];
    const guard = new FleetConflictGuard({
      team,
      steerSession: async (sessionId, message) => {
        steered.push({ sessionId, message });
      },
    });

    guard.registerActiveSession({
      sessionId: "s-low",
      title: "Low Worker",
      projectId: "proj-1",
      projectRoot: "/repo",
      priority: "low",
      startedAt: 100,
    });
    guard.registerActiveSession({
      sessionId: "s-urgent",
      title: "Urgent Worker",
      projectId: "proj-1",
      projectRoot: "/repo",
      priority: "urgent",
      startedAt: 200,
    });

    // Low worker edits shared.ts first
    const c1 = await guard.observeToolCall({
      sessionId: "s-low",
      title: "edit_file",
      kind: "edit",
      rawInput: { Path: "/repo/src/shared.ts" },
      autoSteerEnabled: true,
    });
    expect(c1).toHaveLength(0);

    // Urgent worker edits shared.ts -> preempts low worker and auto-steers s-low to yield
    const c2 = await guard.observeToolCall({
      sessionId: "s-urgent",
      title: "edit_file",
      kind: "edit",
      rawInput: { Path: "/repo/src/shared.ts" },
      autoSteerEnabled: true,
    });
    expect(c2).toHaveLength(1);
    expect(c2[0]?.winnerSessionId).toBe("s-urgent");
    expect(c2[0]?.loserSessionId).toBe("s-low");
    expect(c2[0]?.steered).toBe(true);
    expect(steered).toHaveLength(1);
    expect(steered[0]?.sessionId).toBe("s-low");

    // Low worker also edits its own file
    await guard.observeToolCall({
      sessionId: "s-low",
      title: "write_file",
      kind: "write",
      rawInput: { Path: "/repo/src/low-only.ts" },
      autoSteerEnabled: true,
    });

    // Diff attribution filtering excludes foreign file touched exclusively by s-low
    const filteredForUrgent = guard.filterOwnedChangedFiles("s-urgent", [
      "src/shared.ts",
      "src/low-only.ts",
      "src/unrelated.ts",
    ]);
    expect(filteredForUrgent).toEqual(["src/shared.ts", "src/unrelated.ts"]);
  });
});

describe("FleetGovernorService", () => {
  it("recycles idle workers on warning, freezes background worker on critical, and thaws after stable recovery", async () => {
    const team = new TeamCoordinationService();
    let pressure: SystemResourceSnapshot["pressure"] = "warning";
    const suspendedPids: number[] = [];
    const resumedPids: number[] = [];
    const recycledSessions: string[] = [];

    const cfg = AppConfigSchema.parse({});
    const sessions: Session[] = [
      {
        id: "main-1",
        projectId: "p1",
        title: "Main",
        mode: "agent",
        permissionMode: "auto",
        modelId: null,
        thoughtLevel: null,
        backendId: "antigravity",
        acpSessionId: null,
        botId: null,
        participantBotIds: [],
        memoryPaused: false,
        pinned: false,
        archived: false,
        fastMode: false,
        isScheduled: false,
        scheduledTaskId: null,
        parentSessionId: null,
        workerRole: null,
        workerTask: null,
        workerStatus: null,
        workerSummary: null,
        worktreePath: null,
        worktreeBranch: null,
        worktreeBaseBranch: null,
        worktreeStatus: null,
        importSource: null,
        importExternalId: null,
        customModeId: null,
        issueRef: null,
        titleSource: "auto",
        createdAt: 1,
        updatedAt: Date.now(),
      },
      {
        id: "worker-bg",
        projectId: "p1",
        title: "BG Worker",
        mode: "agent",
        permissionMode: "auto",
        modelId: null,
        thoughtLevel: null,
        backendId: "antigravity",
        acpSessionId: null,
        botId: null,
        participantBotIds: [],
        memoryPaused: false,
        pinned: false,
        archived: false,
        fastMode: false,
        isScheduled: false,
        scheduledTaskId: null,
        parentSessionId: "main-1",
        workerRole: "fixer",
        workerTask: "Fix bug",
        workerStatus: "running",
        workerSummary: null,
        worktreePath: null,
        worktreeBranch: null,
        worktreeBaseBranch: null,
        worktreeStatus: null,
        importSource: null,
        importExternalId: null,
        customModeId: null,
        issueRef: null,
        titleSource: "auto",
        createdAt: 2,
        updatedAt: Date.now(),
      },
    ];

    const governor = new FleetGovernorService({
      host: {
        systemResources: async () => ({
          sampledAt: Date.now(),
          totalMemoryBytes: 16 * 1024 ** 3,
          availableMemoryBytes: pressure === "critical" ? 512 * 1024 ** 2 : 2 * 1024 ** 3,
          usedMemoryBytes: 14 * 1024 ** 3,
          memoryUsedPercent: pressure === "critical" ? 96 : pressure === "warning" ? 88 : 55,
          memoryFreePercent: pressure === "critical" ? 4 : pressure === "warning" ? 12 : 45,
          cpuUsagePercent: 30,
          pressure,
        }),
        listExternalCliProcesses: async () => [],
        suspendProcessTree: async ({ pid }) => {
          suspendedPids.push(pid);
          return { ok: true, affectedPids: [pid] };
        },
        resumeProcessTree: async ({ pid }) => {
          resumedPids.push(pid);
          return { ok: true, affectedPids: [pid] };
        },
        terminateExternalProcess: async () => ({ ok: true }),
      },
      team,
      getConfig: async () => cfg,
      updateConfig: async () => cfg,
      listSessions: async () => sessions,
      listProjects: async () => [],
      isSessionRunning: (sid) => sid === "main-1" || sid === "worker-bg",
      getSessionProcessPid: (sid) => (sid === "main-1" ? 1001 : sid === "worker-bg" ? 2002 : null),
      getManagedProcessPids: () => [1001, 2002],
      recycleIdleSessionRuntime: async (sid) => {
        recycledSessions.push(sid);
        return true;
      },
      steerSession: vi.fn(async () => {}),
      getFocusedSessionId: () => "main-1",
    });

    // Seed an idle reusable worker older than 60s
    const t0 = 10_000_000;
    governor.reusePool.releaseToPool({
      fp: {
        parentSessionId: "main-1",
        backendId: "antigravity",
        cwd: "/repo",
        subagentSlug: "explorer",
        modelId: null,
        thoughtLevel: null,
        isolation: "shared",
      },
      sessionId: "idle-worker",
      title: "Idle Explorer",
      ttlMs: 3_600_000,
      now: t0 - 120_000,
    });

    // 1. Warning pressure -> recycles idle worker, does not freeze active workers
    await governor.sampleAndGovernOnce(t0);
    expect(recycledSessions).toEqual(["idle-worker"]);
    expect(suspendedPids).toEqual([]);

    // 2. Critical pressure -> freezes background worker PID 2002 (never focused main-1 PID 1001)
    pressure = "critical";
    await governor.sampleAndGovernOnce(t0 + 15_000);
    expect(suspendedPids).toEqual([2002]);
    expect(governor.isSessionFrozen("worker-bg")).toBe(true);
    expect(governor.isSessionFrozen("main-1")).toBe(false);

    // 3. Normal pressure: first sample starts 30s stabilization timer, next after 31s thaws PID 2002
    pressure = "normal";
    await governor.sampleAndGovernOnce(t0 + 25_000);
    expect(resumedPids).toEqual([]);
    await governor.sampleAndGovernOnce(t0 + 60_000);
    expect(resumedPids).toEqual([2002]);
    expect(governor.isSessionFrozen("worker-bg")).toBe(false);
  });
});
