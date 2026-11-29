import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Session } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { SessionOrchestrationMcpService } from "../electron/main/sessionOrchestrationMcp.ts";
import {
  doClaimPathsOverlap,
  normalizeClaimFilePath,
  TeamCoordinationService,
} from "../electron/main/teamCoordinationService.ts";

function makeSession(id: string, title: string, projectId = "proj_1"): Session {
  return {
    id,
    projectId,
    title,
    acpSessionId: null,
    mode: "agent",
    permissionMode: "auto",
    modelId: "gemini-2.5-pro",
    thoughtLevel: "medium",
    pinned: false,
    archived: false,
    isScheduled: false,
    scheduledTaskId: null,
    worktreePath: null,
    worktreeBranch: null,
    worktreeBaseBranch: null,
    worktreeStatus: null,
    parentSessionId: null,
    workerRole: null,
    workerStatus: null,
    workerTask: null,
    workerSummary: null,
    importSource: null,
    importExternalId: null,
    fastMode: false,
    titleSource: "user",
    customModeId: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

describe("Claude Code Agent Teams: Shared Task Board & Cooperative File Claims", () => {
  it("normalizes paths and detects exact as well as parent/child directory claim overlaps", () => {
    expect(normalizeClaimFilePath(".\\src\\api\\auth.ts")).toBe("src/api/auth.ts");
    expect(doClaimPathsOverlap("src/api/", "src/api/auth.ts")).toBe(true);
    expect(doClaimPathsOverlap("src/api/auth.ts", "src/api")).toBe(true);
    expect(doClaimPathsOverlap("src/api/auth.ts", "src/api-v2/auth.ts")).toBe(false);
  });

  it("prevents duplicate task claiming, guards overlapping file locks, and releases files on completion", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-team-test-"));
    const persistPath = path.join(tmpDir, "team-coordination.json");
    try {
      const svc = new TeamCoordinationService({ persistPath });
      const task = svc.createTask({
        projectId: "proj_1",
        title: "Refactor auth middleware",
        files: ["src/api/auth.ts"],
      });
      expect(task.status).toBe("open");

      // Session A claims the task and automatically locks src/api/auth.ts
      const claimA = svc.claimTask({
        taskId: task.id,
        sessionId: "sess_a",
        sessionTitle: "Session A",
      });
      expect(claimA.ok).toBe(true);
      expect(claimA.task?.status).toBe("in_progress");

      // Session B cannot double-claim the same task
      const claimB = svc.claimTask({
        taskId: task.id,
        sessionId: "sess_b",
        sessionTitle: "Session B",
      });
      expect(claimB.ok).toBe(false);
      expect(claimB.error).toContain("Session A");

      // Session B cannot claim parent directory src/api/ while Session A owns src/api/auth.ts
      const dirConflict = svc.claimFiles({
        projectId: "proj_1",
        sessionId: "sess_b",
        sessionTitle: "Session B",
        files: ["src/api/"],
        reason: "Broad API cleanup",
      });
      expect(dirConflict.ok).toBe(false);
      expect(dirConflict.conflicts).toHaveLength(1);
      expect(dirConflict.conflicts[0]?.ownerSessionId).toBe("sess_a");

      // Completing the task automatically releases its owned files
      svc.updateTask({ taskId: task.id, status: "completed", notes: "All tests green" });
      const snapAfter = svc.getSnapshot("proj_1");
      expect(snapAfter.fileClaims).toHaveLength(0);

      // Reload from disk confirms persistence
      const reloaded = new TeamCoordinationService({ persistPath });
      expect(reloaded.getSnapshot("proj_1").tasks).toHaveLength(1);
      expect(reloaded.getSnapshot("proj_1").tasks[0]?.status).toBe("completed");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("expires stale locks by TTL and releases all claims when a session closes", () => {
    const svc = new TeamCoordinationService();
    const t0 = 1_700_000_000_000;
    const claimed = svc.claimFiles({
      projectId: "proj_1",
      sessionId: "sess_a",
      sessionTitle: "Session A",
      files: ["src/a.ts", "src/b.ts"],
      ttlMs: 120_000,
      now: t0,
    });
    expect(claimed.ok).toBe(true);
    expect(svc.getSnapshot("proj_1", t0 + 130_000).fileClaims).toHaveLength(0);

    svc.claimFiles({
      projectId: "proj_1",
      sessionId: "sess_c",
      sessionTitle: "Session C",
      files: ["src/c.ts"],
    });
    svc.subscribeWhenIdle({
      subscriberSessionId: "sess_c",
      subscriberTitle: "Session C",
      targetSessionId: "sess_d",
      targetTitle: "Session D",
    });
    const released = svc.releaseAllForSession("sess_c");
    expect(released.releasedClaims).toBe(1);
    expect(released.removedSubscriptions).toBe(1);
  });

  it("delivers one-shot notify_when_idle completion receipt automatically via SessionOrchestrationMcpService", async () => {
    const team = new TeamCoordinationService();
    const sessions = new Map<string, Session>([
      ["sess_lead", makeSession("sess_lead", "Lead Session")],
      ["sess_peer", makeSession("sess_peer", "Backend Peer")],
    ]);
    const dispatched: Array<{ sessionId: string; text: string }> = [];

    const mcp = new SessionOrchestrationMcpService({
      getConfig: async () => ({ maxConcurrentWorkers: 4 }) as never,
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async () => makeSession("new", "New"),
      spawnWorkerSession: async () => makeSession("w", "W"),
      updateWorkerStatus: async () => {},
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async (input) => {
        dispatched.push({ sessionId: input.sessionId, text: input.text });
        return { turnId: "t_1" };
      },
      runTurnAndWait: async () => ({ turnId: "t_1", status: "completed" }),
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true }),
      teamCoordination: team,
      emitEvent: () => {},
    });

    // Lead sends instruction to peer with notifyWhenIdle=true
    const sendRes = await mcp.handleToolCall(
      "session_send",
      {
        sessionId: "sess_peer",
        message: "Run migration check",
        notifyWhenIdle: true,
      },
      "sess_lead",
    );
    expect(sendRes.isError).toBeUndefined();
    expect(team.getSnapshot("proj_1").idleSubscriptions).toHaveLength(1);

    // Peer turn finishes -> Lead receives automatic completion notification with URI
    await mcp.handleSessionTurnSettled({
      sessionId: "sess_peer",
      turnId: "t_1",
      status: "completed",
      replyPreview: "Migration check passed cleanly.",
    });

    expect(team.getSnapshot("proj_1").idleSubscriptions).toHaveLength(0);
    expect(dispatched).toHaveLength(2);
    expect(dispatched[1]?.sessionId).toBe("sess_lead");
    expect(dispatched[1]?.text).toContain("[PEER SESSION IDLE NOTIFICATION");
    expect(dispatched[1]?.text).toContain("agy-context://v1/session/sess_peer");
    expect(dispatched[1]?.text).toContain("Migration check passed cleanly.");
  });

  it("releases only the target claimId, frees locks on reopening, normalizes .. segments, and enforces project isolation", async () => {
    const svc = new TeamCoordinationService();

    // Path traversal normalization prevents bypassing overlap checks
    expect(normalizeClaimFilePath("src/api/../api/auth.ts")).toBe("src/api/auth.ts");
    expect(doClaimPathsOverlap("src/sub/../api/auth.ts", "src/api/auth.ts")).toBe(true);

    // P0 regression: releasing a single claimId must NOT wipe other claims (same or cross project)
    const c1 = svc.claimFiles({
      projectId: "proj_1",
      sessionId: "sess_a",
      sessionTitle: "Session A",
      files: ["src/a.ts"],
    });
    const c2 = svc.claimFiles({
      projectId: "proj_1",
      sessionId: "sess_b",
      sessionTitle: "Session B",
      files: ["src/b.ts"],
    });
    const c3 = svc.claimFiles({
      projectId: "proj_2",
      sessionId: "sess_c",
      sessionTitle: "Session C",
      files: ["src/c.ts"],
    });
    expect(c1.ok && c2.ok && c3.ok).toBe(true);
    const removed = svc.releaseFiles({ claimId: c1.claimed[0]?.id });
    expect(removed.releasedCount).toBe(1);
    expect(svc.getSnapshot("proj_1").fileClaims.map((c) => c.filePath)).toEqual(["src/b.ts"]);
    expect(svc.getSnapshot("proj_2").fileClaims.map((c) => c.filePath)).toEqual(["src/c.ts"]);

    // Reopening a task (status -> open) must release its previous owner's file lock
    const task = svc.createTask({
      projectId: "proj_1",
      title: "Fix billing hook",
      files: ["src/billing.ts"],
    });
    expect(
      svc.claimTask({ taskId: task.id, sessionId: "sess_a", sessionTitle: "Session A" }).ok,
    ).toBe(true);
    expect(svc.updateTask({ taskId: task.id, status: "open" })?.status).toBe("open");
    expect(
      svc.claimTask({ taskId: task.id, sessionId: "sess_b", sessionTitle: "Session B" }).ok,
    ).toBe(true);

    // Cross-project claimTask / updateTask guarded by expectedProjectKey
    const crossClaim = svc.claimTask({
      taskId: task.id,
      sessionId: "sess_c",
      sessionTitle: "Session C",
      expectedProjectKey: "proj_2",
    });
    expect(crossClaim.ok).toBe(false);
    expect(crossClaim.error).toContain("another workspace");
    expect(() =>
      svc.updateTask({ taskId: task.id, status: "completed", expectedProjectKey: "proj_2" }),
    ).toThrow("another workspace");
  });

  it("enforces DAG blockedBy dependencies, rejects cycles, and auto-unlocks downstream tasks on completion or deletion", async () => {
    const team = new TeamCoordinationService();
    const sessions = new Map<string, Session>([
      ["sess_lead", makeSession("sess_lead", "Lead Session")],
      ["sess_peer", makeSession("sess_peer", "Frontend Peer")],
    ]);

    const mcp = new SessionOrchestrationMcpService({
      getConfig: async () => ({ maxConcurrentWorkers: 4 }) as never,
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async () => makeSession("new", "New"),
      spawnWorkerSession: async () => makeSession("w", "W"),
      updateWorkerStatus: async () => {},
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t_1" }),
      runTurnAndWait: async () => ({ turnId: "t_1", status: "completed" }),
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true }),
      teamCoordination: team,
      emitEvent: () => {},
    });

    const t1 = team.createTask({
      projectId: "proj_1",
      title: "Define API v2 schema",
      files: ["packages/shared/src/api.ts"],
    });
    const t2 = team.createTask({
      projectId: "proj_1",
      title: "Implement frontend integration",
      files: ["apps/desktop/src/apiClient.ts"],
      blockedBy: [t1.id],
    });
    expect(t2.status).toBe("blocked");
    expect(t2.blockedBy).toEqual([t1.id]);

    // Blocked downstream task cannot be claimed while prerequisite is unfinished
    const blockedClaim = team.claimTask({
      taskId: t2.id,
      sessionId: "sess_peer",
      sessionTitle: "Frontend Peer",
    });
    expect(blockedClaim.ok).toBe(false);
    expect(blockedClaim.error).toContain("blocked by unfinished prerequisite");

    // Circular dependency guard rejects t1 depending on t2
    expect(() => team.updateTask({ taskId: t1.id, blockedBy: [t2.id] })).toThrow(
      "Circular task dependency",
    );

    // Completing t1 via MCP automatically unlocks t2 to open and reports unlockedTasks
    const updateRes = await mcp.handleToolCall(
      "team_task_update",
      { taskId: t1.id, status: "completed", notes: "Schema finalized" },
      "sess_lead",
    );
    expect(updateRes.isError).toBeUndefined();
    const parsed = JSON.parse(updateRes.content[0]?.text ?? "{}") as {
      unlockedTasks?: Array<{ id: string; status: string }>;
    };
    expect(parsed.unlockedTasks).toHaveLength(1);
    expect(parsed.unlockedTasks?.[0]?.id).toBe(t2.id);
    expect(parsed.unlockedTasks?.[0]?.status).toBe("open");

    // Now t2 can be cleanly claimed by Frontend Peer
    const unlockedClaim = team.claimTask({
      taskId: t2.id,
      sessionId: "sess_peer",
      sessionTitle: "Frontend Peer",
    });
    expect(unlockedClaim.ok).toBe(true);
    expect(unlockedClaim.task?.status).toBe("in_progress");

    // Deleting a sole prerequisite task also unblocks downstream blocked task
    const t3 = team.createTask({ projectId: "proj_1", title: "Temp prereq" });
    const t4 = team.createTask({
      projectId: "proj_1",
      title: "Waits on temp prereq",
      blockedBy: [t3.id],
    });
    expect(t4.status).toBe("blocked");
    expect(team.deleteTask(t3.id)).toBe(true);
    const snap = team.getSnapshot("proj_1");
    expect(snap.tasks.find((t) => t.id === t4.id)?.status).toBe("open");
    expect(snap.tasks.find((t) => t.id === t4.id)?.blockedBy).toEqual([]);
  });

  it("coalesces multi-session broadcast notify_when_idle into a single Fan-In wakeup and deduplicates against session_wait", async () => {
    const team = new TeamCoordinationService();
    const sessions = new Map<string, Session>([
      ["sess_lead", makeSession("sess_lead", "Lead Session")],
      ["sess_a", makeSession("sess_a", "Peer A")],
      ["sess_b", makeSession("sess_b", "Peer B")],
      ["sess_c", makeSession("sess_c", "Peer C")],
    ]);
    const dispatched: Array<{ sessionId: string; text: string }> = [];
    let waitResolvers: Record<string, () => void> = {};

    const mcp = new SessionOrchestrationMcpService({
      getConfig: async () => ({ maxConcurrentWorkers: 4 }) as never,
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async () => makeSession("new", "New"),
      spawnWorkerSession: async () => makeSession("w", "W"),
      updateWorkerStatus: async () => {},
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async (input) => {
        dispatched.push({ sessionId: input.sessionId, text: input.text });
        return { turnId: `t_${input.sessionId}` };
      },
      runTurnAndWait: async () => ({ turnId: "t_1", status: "completed" }),
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async (id) => {
        await new Promise<void>((resolve) => {
          waitResolvers[id] = resolve;
        });
        return { settled: true, status: "completed" };
      },
      teamCoordination: team,
      emitEvent: () => {},
    });

    // 1) Broadcast to Peer A + Peer B with default Fan-In coalescing (notifyMode="all")
    const broadcastRes = await mcp.handleToolCall(
      "session_send",
      {
        sessionIds: ["sess_a", "sess_b"],
        message: "Audit module X",
        notifyWhenIdle: true,
      },
      "sess_lead",
    );
    expect(broadcastRes.isError).toBeUndefined();
    const bData = JSON.parse(broadcastRes.content[0]?.text ?? "{}") as {
      batchId?: string;
      notifyMode?: string;
    };
    expect(bData.notifyMode).toBe("all");
    expect(bData.batchId).toMatch(/^batch_/);
    expect(dispatched).toHaveLength(2);

    // Peer A finishes first -> buffered, NO premature wakeup sent to Lead
    await mcp.handleSessionTurnSettled({
      sessionId: "sess_a",
      turnId: "t_sess_a",
      status: "completed",
      replyPreview: "Peer A found 0 issues.",
    });
    expect(dispatched).toHaveLength(2);

    // Peer B finishes -> ONE consolidated Fan-In wakeup delivered containing both peers
    await mcp.handleSessionTurnSettled({
      sessionId: "sess_b",
      turnId: "t_sess_b",
      status: "completed",
      replyPreview: "Peer B fixed 1 edge case.",
    });
    expect(dispatched).toHaveLength(3);
    expect(dispatched[2]?.sessionId).toBe("sess_lead");
    expect(dispatched[2]?.text).toContain("[PEER BROADCAST BATCH SETTLED — 2 session(s) finished]");
    expect(dispatched[2]?.text).toContain("agy-context://v1/session/sess_a");
    expect(dispatched[2]?.text).toContain("agy-context://v1/session/sess_b");
    expect(dispatched[2]?.text).toContain("Peer A found 0 issues.");
    expect(dispatched[2]?.text).toContain("Peer B fixed 1 edge case.");

    // 2) Deduplication when caller actively uses session_wait on subscribed targets
    waitResolvers = {};
    dispatched.length = 0;
    await mcp.handleToolCall(
      "session_send",
      {
        sessionIds: ["sess_a", "sess_c"],
        message: "Run checks",
        notifyWhenIdle: true,
      },
      "sess_lead",
    );
    expect(dispatched).toHaveLength(2);

    const waitPromise = mcp.handleToolCall(
      "session_wait",
      { sessionIds: ["sess_a", "sess_c"], timeoutMs: 5_000 },
      "sess_lead",
    );
    // Allow session_wait to register activeSyncIdleWaitPairs and enter waitForSessionIdle
    await new Promise((r) => setTimeout(r, 10));

    // Peers settle while session_wait is active -> suppressed & deduplicated
    await mcp.handleSessionTurnSettled({
      sessionId: "sess_a",
      turnId: "t_a2",
      status: "completed",
      replyPreview: "A done",
    });
    await mcp.handleSessionTurnSettled({
      sessionId: "sess_c",
      turnId: "t_c2",
      status: "completed",
      replyPreview: "C done",
    });
    waitResolvers.sess_a?.();
    waitResolvers.sess_c?.();

    const waitRes = await waitPromise;
    expect(waitRes.isError).toBeUndefined();
    // Zero duplicate notify_when_idle wakeup pushed to Lead!
    expect(dispatched).toHaveLength(2);
    expect(team.getSnapshot("proj_1").idleSubscriptions).toHaveLength(0);
  });
});
