import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_APP_CONFIG,
  type ExternalCliProcess,
  type SystemResourceSnapshot,
} from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelPricingSyncService } from "../src/agent/modelPricingSync.ts";
import {
  type ExternalCliSettledItem,
  FleetGovernorService,
} from "../src/fleet/fleetGovernorService.ts";
import { SwarmBoardService } from "../src/fleet/swarmBoardService.ts";
import { TeamCoordinationService } from "../src/teamCoordinationService.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SwarmBoardService", () => {
  it("posts messages, normalizes targets, truncates long content, persists across reloads, and clears", () => {
    const tmpDir = makeTempDir("agy-swarm-board-");
    const persistPath = path.join(tmpDir, "swarm-board.json");
    const changedProjects: string[] = [];

    const board = new SwarmBoardService({
      persistPath,
      onChanged: (projectKey) => changedProjects.push(projectKey),
    });

    // Empty content must be rejected
    const emptyRes = board.post({
      projectId: "proj-alpha",
      fromSessionId: "sess-1",
      fromRole: "coordinator",
      toTarget: "",
      kind: "brief",
      content: "   ",
    });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.error).toBeTruthy();

    // Valid post with empty target -> @all, and > 4000 chars truncated to 4000
    const longBody = "A".repeat(4_500);
    const first = board.post({
      projectId: "proj-alpha",
      fromSessionId: "sess-1",
      fromRole: "coordinator",
      toTarget: "",
      kind: "brief",
      content: longBody,
    });
    expect(first.ok).toBe(true);
    expect(first.message?.toTarget).toBe("@all");
    expect(first.message?.content.length).toBe(4_000);
    expect(changedProjects).toEqual(["proj-alpha"]);

    // Target without leading @ gets normalized
    const second = board.post({
      projectId: "proj-alpha",
      fromSessionId: "sess-2",
      fromRole: "worker-1",
      toTarget: "reviewer",
      kind: "handoff",
      content: "PR ready for review",
    });
    expect(second.ok).toBe(true);
    expect(second.message?.toTarget).toBe("@reviewer");

    // Reload from disk verifies persistence
    const reloaded = new SwarmBoardService({ persistPath });
    const snap = reloaded.list("proj-alpha");
    expect(snap.projectKey).toBe("proj-alpha");
    expect(snap.messages).toHaveLength(2);
    expect(snap.messages[0]?.toTarget).toBe("@all");
    expect(snap.messages[1]?.toTarget).toBe("@reviewer");

    // Clear removes all messages for project
    const cleared = reloaded.clear("proj-alpha");
    expect(cleared).toEqual({ ok: true, removedCount: 2 });
    expect(reloaded.list("proj-alpha").messages).toHaveLength(0);
  });

  it("enforces bidirectional maxRounds limit for review/question/handoff and 3-hop hopDepth guard", () => {
    const board = new SwarmBoardService();

    // 3-hop boundary: hopDepth 3 allowed, hopDepth 4 rejected
    const hop3 = board.post({
      projectId: "proj-loop",
      fromSessionId: "s1",
      fromRole: "worker-a",
      toTarget: "@worker-b",
      kind: "brief",
      content: "hop 3 ok",
      hopDepth: 3,
    });
    expect(hop3.ok).toBe(true);

    const hop4 = board.post({
      projectId: "proj-loop",
      fromSessionId: "s2",
      fromRole: "worker-b",
      toTarget: "@worker-c",
      kind: "handoff",
      content: "hop 4 should fail",
      hopDepth: 4,
    });
    expect(hop4.ok).toBe(false);
    expect(hop4.error).toContain("3 跳");

    // Bidirectional pair (coder <-> reviewer) with maxRounds = 2
    const r1 = board.post({
      projectId: "proj-loop",
      fromSessionId: "s-coder",
      fromRole: "coder",
      toTarget: "@reviewer",
      kind: "review",
      content: "Round 1 review request",
      maxRounds: 2,
    });
    expect(r1.ok).toBe(true);
    expect(r1.message?.round).toBe(1);

    const r2 = board.post({
      projectId: "proj-loop",
      fromSessionId: "s-rev",
      fromRole: "reviewer",
      toTarget: "coder",
      kind: "question",
      content: "Round 2 follow-up question",
      maxRounds: 2,
    });
    expect(r2.ok).toBe(true);
    expect(r2.message?.round).toBe(2);

    // 3rd round between same pair must be rejected
    const r3 = board.post({
      projectId: "proj-loop",
      fromSessionId: "s-coder",
      fromRole: "coder",
      toTarget: "@reviewer",
      kind: "handoff",
      content: "Round 3 ping-pong",
      maxRounds: 2,
    });
    expect(r3.ok).toBe(false);
    expect(r3.error).toContain("2 轮");

    // Decision messages are still allowed to converge
    const decision = board.post({
      projectId: "proj-loop",
      fromSessionId: "s-rev",
      fromRole: "reviewer",
      toTarget: "@coder",
      kind: "decision",
      content: "Approved with minor follow-up",
    });
    expect(decision.ok).toBe(true);
  });
});

describe("ModelPricingSyncService", () => {
  it("syncs pricing from models.dev JSON, caches to disk, filters rates, and estimates costs", async () => {
    const tmpDir = makeTempDir("agy-pricing-");
    const mockPayload = {
      anthropic: {
        id: "anthropic",
        models: {
          "claude-sonnet-4-5": {
            id: "claude-sonnet-4-5",
            cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
          },
          "broken-model": {
            id: "broken-model",
            cost: { input: -1, output: "invalid" },
          },
        },
      },
      openai: {
        id: "openai",
        models: {
          "gpt-4o": {
            id: "gpt-4o",
            cost: { input: 2.5, output: 10, cache_read: 1.25 },
          },
        },
      },
    };

    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify(mockPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const svc = new ModelPricingSyncService({ userDataDir: tmpDir, fetchImpl: fetchMock });
    expect(svc.getStatus().source).toBe("builtin");
    expect(svc.getRates("deepseek").length).toBeGreaterThan(0);

    const status = await svc.syncNow();
    expect(status.source).toBe("synced");
    expect(status.modelCount).toBe(2);
    expect(status.error).toBeNull();
    expect(status.syncedAt).not.toBeNull();
    expect(fs.existsSync(path.join(tmpDir, "pricing-cache.json"))).toBe(true);

    // Filtering by model or provider
    const anthropicRates = svc.getRates("anthropic");
    expect(anthropicRates).toHaveLength(1);
    expect(anthropicRates[0]?.modelId).toBe("claude-sonnet-4-5");

    // Cost estimation with cached read tokens:
    // 1M total input (600k uncached * $3 + 400k cached * $0.3) + 500k output * $15 = 1.8 + 0.12 + 7.5 = 9.42
    const cost = svc.estimateCostUsd("anthropic/claude-sonnet-4-5", {
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cachedReadTokens: 400_000,
    });
    expect(cost).not.toBeNull();
    expect(cost ?? 0).toBeCloseTo(9.42, 6);
    expect(
      svc.estimateCostUsd("unknown-model-xyz", { inputTokens: 1000, outputTokens: 1000 }),
    ).toBeNull();

    // New instance loads from cache and syncIfStale skips network when fresh
    const fetchMock2 = vi.fn(async () => {
      throw new Error("should not be called when fresh");
    }) as unknown as typeof fetch;
    const reloaded = new ModelPricingSyncService({ userDataDir: tmpDir, fetchImpl: fetchMock2 });
    expect(reloaded.getStatus().source).toBe("synced");
    expect(reloaded.getStatus().modelCount).toBe(2);

    const freshStatus = await reloaded.syncIfStale(60_000);
    expect(freshStatus.source).toBe("synced");
    expect(fetchMock2).not.toHaveBeenCalled();

    // Failed sync retains old cache and records error
    const failStatus = await reloaded.syncNow();
    expect(failStatus.source).toBe("synced");
    expect(failStatus.modelCount).toBe(2);
    expect(failStatus.error).toContain("should not be called");
  });
});

describe("FleetGovernorService external CLI settle debounce", () => {
  it("ignores baseline historical processes and batches settled external CLIs within 1.5s", async () => {
    vi.useFakeTimers();
    const settledBatches: ExternalCliSettledItem[][] = [];

    let externalList: ExternalCliProcess[] = [
      {
        pid: 1001,
        name: "claude.exe",
        cliKind: "claude",
        commandLine: "claude",
        cwd: "D:\\repo-a",
        rssBytes: 1024,
        cpuPercent: 12,
        startedAt: 1_000,
        idle: false,
        managedByAgy: false,
      },
      {
        pid: 1002,
        name: "codex.exe",
        cliKind: "codex",
        commandLine: "codex",
        cwd: "D:\\repo-b",
        rssBytes: 2048,
        cpuPercent: 8,
        startedAt: 1_000,
        idle: false,
        managedByAgy: false,
      },
    ];

    const fakeResources: SystemResourceSnapshot = {
      sampledAt: 1_000,
      totalMemoryBytes: 16_000_000_000,
      availableMemoryBytes: 8_000_000_000,
      usedMemoryBytes: 8_000_000_000,
      memoryUsedPercent: 50,
      memoryFreePercent: 50,
      cpuUsagePercent: 10,
      pressure: "normal",
    };

    const governor = new FleetGovernorService({
      host: {
        systemResources: async () => fakeResources,
        listExternalCliProcesses: async () => externalList,
        suspendProcessTree: async () => ({ ok: true, affectedPids: [] }),
        resumeProcessTree: async () => ({ ok: true, affectedPids: [] }),
        terminateExternalProcess: async () => ({ ok: true }),
      },
      team: new TeamCoordinationService(),
      getConfig: async () => DEFAULT_APP_CONFIG,
      updateConfig: async () => DEFAULT_APP_CONFIG,
      listSessions: async () => [],
      listProjects: async () => [],
      isSessionRunning: () => false,
      getSessionProcessPid: () => null,
      getManagedProcessPids: () => [],
      recycleIdleSessionRuntime: async () => false,
      steerSession: async () => {},
      onExternalCliSettled: (items) => {
        settledBatches.push(items);
      },
    });

    // Baseline scan only registers existing processes without alerting
    await governor.sampleAndGovernOnce(10_000);
    vi.advanceTimersByTime(2_000);
    expect(settledBatches).toHaveLength(0);

    // Next scan: pid 1001 transitions active -> idle, pid 1002 exits
    const firstProc = externalList[0];
    expect(firstProc).toBeDefined();
    if (firstProc) {
      externalList = [
        {
          ...firstProc,
          idle: true,
          cpuPercent: 0,
        },
      ];
    }
    await governor.sampleAndGovernOnce(20_000);

    // Not fired yet before 1.5s debounce
    vi.advanceTimersByTime(1_000);
    expect(settledBatches).toHaveLength(0);

    // Fires once with both settled CLIs merged
    vi.advanceTimersByTime(600);
    expect(settledBatches).toHaveLength(1);
    const batch = settledBatches[0] ?? [];
    expect(batch).toHaveLength(2);
    expect(batch.find((i) => i.pid === 1001)?.reason).toBe("idle");
    expect(batch.find((i) => i.pid === 1002)?.reason).toBe("exited");

    governor.stop();
  });
});
