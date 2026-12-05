import type { Session } from "@agy-desktop/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  assignChildSessionsToDelegations,
  expandDelegationTools,
  isSubagentDelegationTool,
} from "../src/features/chat/SubagentChatCard.tsx";
import {
  DelegationFlowGraph,
  SessionForestGraph,
} from "../src/features/subagents/AgentTopologyGraph.tsx";
import {
  buildSessionTree,
  collectAncestorIds,
  filterSessionTree,
  flattenVisibleSessionTree,
} from "../src/features/subagents/sessionTreeUtils.ts";
import {
  computeDelegationFlowLayout,
  computeSessionForestLayout,
  type TopologyWorkerItem,
} from "../src/features/subagents/topologyLayout.ts";

function makeSession(overrides: Partial<Session> & { id: string }): Session {
  const now = Date.now();
  return {
    projectId: "proj-1",
    title: `Session ${overrides.id}`,
    acpSessionId: null,
    mode: "agent",
    permissionMode: "auto",
    modelId: "gemini-4-neon",
    thoughtLevel: "high",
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
    titleSource: "auto",
    customModeId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Parent-child session tree & multi-agent topology visualization", () => {
  it("builds multi-level parent->child->grandchild session trees, bubbles running/approval counts, and guards cycles", () => {
    const root = makeSession({ id: "root", title: "Main Task", createdAt: 100, updatedAt: 500 });
    const childA = makeSession({
      id: "child-a",
      title: "Frontend Audit",
      parentSessionId: "root",
      workerRole: "explorer",
      workerStatus: "completed",
      createdAt: 110,
      updatedAt: 200,
    });
    const childB = makeSession({
      id: "child-b",
      title: "Backend Audit",
      parentSessionId: "root",
      workerRole: "debugger",
      workerStatus: "running",
      createdAt: 120,
      updatedAt: 300,
    });
    const grandchild = makeSession({
      id: "grand-1",
      title: "SQLite Check",
      parentSessionId: "child-b",
      workerRole: "test-runner",
      workerStatus: "running",
      createdAt: 130,
      updatedAt: 350,
    });
    const orphan = makeSession({
      id: "orphan-1",
      title: "Orphan Worker",
      parentSessionId: "missing-parent",
      createdAt: 140,
      updatedAt: 400,
    });
    // Cycle pair should degrade safely without infinite recursion
    const cycA = makeSession({ id: "cyc-a", parentSessionId: "cyc-b", updatedAt: 10 });
    const cycB = makeSession({ id: "cyc-b", parentSessionId: "cyc-a", updatedAt: 20 });

    const all = [root, childA, childB, grandchild, orphan, cycA, cycB];
    const forest = buildSessionTree({
      sessions: all,
      runningSessions: { "child-b": true, "grand-1": true },
      pendingApprovalCountBySession: { "grand-1": 2 },
    });

    const rootNode = forest.find((n) => n.session.id === "root");
    expect(rootNode).toBeDefined();
    expect(rootNode?.depth).toBe(0);
    expect(rootNode?.children.map((c) => c.session.id)).toEqual(["child-a", "child-b"]);
    expect(rootNode?.descendantCount).toBe(3);
    expect(rootNode?.runningDescendantCount).toBe(2);
    expect(rootNode?.pendingApprovalDescendantCount).toBe(2);

    const childBNode = rootNode?.children[1];
    expect(childBNode?.depth).toBe(1);
    expect(childBNode?.children[0]?.session.id).toBe("grand-1");
    expect(childBNode?.children[0]?.depth).toBe(2);

    // Orphan parent degrades to root
    expect(forest.some((n) => n.session.id === "orphan-1")).toBe(true);

    // Ancestor chain collection
    expect([...collectAncestorIds(all, "grand-1")]).toEqual(["child-b", "root"]);

    // Filtering retains ancestor path when deep child matches
    const filtered = filterSessionTree(forest, (s) => s.title.includes("SQLite"));
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.session.id).toBe("root");
    expect(filtered[0]?.children[0]?.session.id).toBe("child-b");
    expect(filtered[0]?.children[0]?.children[0]?.session.id).toBe("grand-1");

    // Flattening respects expandedIds
    const collapsedFlat = flattenVisibleSessionTree(filtered, new Set());
    expect(collapsedFlat.map((n) => n.session.id)).toEqual(["root"]);
    const expandedFlat = flattenVisibleSessionTree(filtered, new Set(["root", "child-b"]));
    expect(expandedFlat.map((n) => n.session.id)).toEqual(["root", "child-b", "grand-1"]);
  });

  it("computes non-overlapping Fan-Out -> Workers -> Barrier layout and SessionForest layout with valid SVG cubic paths", () => {
    const workers: TopologyWorkerItem[] = [
      {
        id: "w1",
        childSessionId: "s-w1",
        title: "Frontend Scan",
        role: "explorer",
        status: "completed",
        stepCount: 5,
        durationLabel: "12s",
      },
      {
        id: "w2",
        childSessionId: "s-w2",
        title: "Backend Fix",
        role: "fixer",
        status: "running",
        stepCount: 3,
        durationLabel: "28s",
        worktreeBranch: "wt/fix-sync",
        needsApproval: true,
        children: [
          {
            id: "w2-sub",
            childSessionId: "s-w2-sub",
            title: "Run Unit Tests",
            role: "test-runner",
            status: "running",
          },
        ],
      },
    ];

    const flow = computeDelegationFlowLayout({ workers });
    expect(flow.workerBoxes).toHaveLength(3);
    const firstBox = flow.workerBoxes[0];
    const thirdBox = flow.workerBoxes[2];
    expect(firstBox).toBeDefined();
    expect(thirdBox).toBeDefined();
    if (firstBox && thirdBox) {
      expect(flow.parentBox.x).toBeLessThan(firstBox.x);
      expect(thirdBox.x).toBeLessThan(flow.barrierBox.x);
    }
    // Parent->w1, w1->barrier, Parent->w2, w2->w2-sub, w2-sub->barrier = 5 edges
    expect(flow.edges).toHaveLength(5);
    for (const edge of flow.edges) {
      expect(edge.path).toMatch(/^M \d+ \d+(\.\d+)? C /);
    }

    const flowHtml = renderToStaticMarkup(
      createElement(DelegationFlowGraph, {
        workers,
        parentTitle: "Main Coordinator",
        labels: {
          barrierWaitingTitle: "等待全员返回汇总",
          barrierProgress: (settled, total) => `${settled}/${total} 已返回`,
        },
      }),
    );
    expect(flowHtml).toContain("Main Coordinator");
    expect(flowHtml).toContain("Frontend Scan");
    expect(flowHtml).toContain("wt/fix-sync");
    expect(flowHtml).toContain("等待全员返回汇总");
    expect(flowHtml).toContain("1/3 已返回");

    // Forest graph smoke test
    const root = makeSession({ id: "p1", title: "Root Session" });
    const child = makeSession({
      id: "c1",
      title: "Child Worker",
      parentSessionId: "p1",
      workerRole: "reviewer",
      workerStatus: "completed",
    });
    const roots = buildSessionTree({ sessions: [root, child], runningSessions: {} });
    const forestLayout = computeSessionForestLayout({ roots, runningSessions: {} });
    expect(forestLayout.placements).toHaveLength(2);
    expect(forestLayout.edges).toHaveLength(1);
    const rootPlacement = forestLayout.placements[0];
    const childPlacement = forestLayout.placements[1];
    expect(rootPlacement).toBeDefined();
    expect(childPlacement).toBeDefined();
    if (rootPlacement && childPlacement) {
      expect(rootPlacement.box.x).toBeLessThan(childPlacement.box.x);
    }

    const forestHtml = renderToStaticMarkup(
      createElement(SessionForestGraph, {
        roots,
        runningSessions: {},
        activeSessionId: "p1",
        onSelectSession: () => {},
      }),
    );
    expect(forestHtml).toContain("Root Session");
    expect(forestHtml).toContain("Child Worker");
  });

  it("expands batched delegate_task({ tasks: [...] }) tool calls for both running and settled states", () => {
    const runningBatch = {
      toolCallId: "tc-batch-1",
      title: "mcp_agy-browser_delegate_task",
      status: "in_progress" as const,
      rawInput: {
        mode: "wait",
        tasks: [
          { subagent: "explorer", title: "Scan UI", role: "frontend", task: "Check UI" },
          { subagent: "code-reviewer", title: "Audit IPC", role: "backend", task: "Check IPC" },
        ],
      },
    };
    expect(isSubagentDelegationTool(runningBatch)).toBe(true);
    const expandedRunning = expandDelegationTools([runningBatch]);
    expect(expandedRunning).toHaveLength(2);
    expect(expandedRunning[0]?.toolCallId).toBe("tc-batch-1#0");
    expect(expandedRunning[0]?.title).toBe("Scan UI");
    expect(expandedRunning[0]?.status).toBe("in_progress");
    expect(expandedRunning[1]?.toolCallId).toBe("tc-batch-1#1");
    expect(expandedRunning[1]?.title).toBe("Audit IPC");

    const settledBatch = {
      ...runningBatch,
      status: "completed" as const,
      output: JSON.stringify({
        batch: true,
        totalCount: 2,
        completedCount: 1,
        failedCount: 1,
        results: [
          {
            taskId: "t-1",
            childSessionId: "s-1",
            title: "Scan UI",
            role: "frontend",
            status: "completed",
            summary: "UI ok",
          },
          {
            taskId: "t-2",
            childSessionId: "s-2",
            title: "Audit IPC",
            role: "backend",
            status: "failed",
            error: "Boom",
          },
        ],
      }),
    };
    const expandedSettled = expandDelegationTools([settledBatch]);
    expect(expandedSettled).toHaveLength(2);
    expect(expandedSettled[0]?.status).toBe("completed");
    expect(expandedSettled[0]?.output).toContain('"childSessionId":"s-1"');
    expect(expandedSettled[1]?.status).toBe("failed");
    expect(expandedSettled[1]?.output).toContain('"error":"Boom"');
  });

  it("assigns unique child sessions 1-to-1 across in-flight batch subagent cards without collisions", () => {
    const parentId = "parent-dedupe";
    const batchTool = {
      toolCallId: "tc-batch-collision",
      title: "mcp_agy-browser_delegate_task",
      status: "in_progress" as const,
      rawInput: {
        mode: "wait",
        tasks: [
          { subagent: "explorer", role: "Explorer", task: "Inspect module A" },
          { subagent: "explorer", role: "Explorer", task: "Inspect module B" },
          { subagent: "explorer", role: "Explorer", task: "Inspect module C" },
        ],
      },
    };
    const expanded = expandDelegationTools([batchTool]);
    expect(expanded).toHaveLength(3);

    // All 3 live workers share the same fallback title "Explorer" and role "Explorer"
    const w1 = makeSession({
      id: "w-1",
      parentSessionId: parentId,
      title: "Explorer",
      workerRole: "Explorer",
      workerTask: "Inspect module A",
      workerStatus: "running",
    });
    const w2 = makeSession({
      id: "w-2",
      parentSessionId: parentId,
      title: "Explorer",
      workerRole: "Explorer",
      workerTask: "Inspect module B",
      workerStatus: "running",
    });
    const w3 = makeSession({
      id: "w-3",
      parentSessionId: parentId,
      title: "Explorer",
      workerRole: "Explorer",
      workerTask: "Inspect module C",
      workerStatus: "running",
    });

    const assigned = assignChildSessionsToDelegations(
      expanded,
      [],
      [w1, w2, w3],
      { [parentId]: [w1, w2, w3] },
      parentId,
      { "w-1": true, "w-2": true, "w-3": true },
    );

    const ids = expanded.map((t) => assigned.get(t.toolCallId)?.childSession?.id);
    expect(ids).toEqual(["w-1", "w-2", "w-3"]);
    expect(new Set(ids).size).toBe(3);

    // Even when workerTask is truncated/differs and only title matches, each card still gets a distinct worker
    const sameTitleWorkers = [
      makeSession({
        id: "wt-a",
        parentSessionId: parentId,
        title: "Explorer",
        workerRole: "Explorer",
        workerTask: "different-a",
        workerStatus: "running",
      }),
      makeSession({
        id: "wt-b",
        parentSessionId: parentId,
        title: "Explorer",
        workerRole: "Explorer",
        workerTask: "different-b",
        workerStatus: "running",
      }),
      makeSession({
        id: "wt-c",
        parentSessionId: parentId,
        title: "Explorer",
        workerRole: "Explorer",
        workerTask: "different-c",
        workerStatus: "running",
      }),
    ];
    const assignedFallback = assignChildSessionsToDelegations(
      expanded,
      [],
      sameTitleWorkers,
      { [parentId]: sameTitleWorkers },
      parentId,
      { "wt-a": true, "wt-b": true, "wt-c": true },
    );
    const fallbackIds = expanded.map((t) => assignedFallback.get(t.toolCallId)?.childSession?.id);
    expect(fallbackIds).toEqual(["wt-a", "wt-b", "wt-c"]);
    expect(new Set(fallbackIds).size).toBe(3);
  });
});
