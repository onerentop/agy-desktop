import { describe, expect, it, vi } from "vitest";
import { VisualWorkflowService } from "../src/fleet/visualWorkflowService.ts";
import type { RustHostClient } from "../src/hostClient.ts";
import { RemoteSshService, validateRemoteWriteParams } from "../src/remoteSshService.ts";
import type { SecretStore } from "../src/secrets.ts";

async function waitForRunSettled(
  svc: VisualWorkflowService,
  workflowId: string,
  runId: string,
  timeoutMs = 1500,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const run = svc.listRuns(workflowId).find((r) => r.id === runId);
    if (run && run.status !== "running") return run;
    await new Promise((r) => setTimeout(r, 15));
  }
  return svc.listRuns(workflowId).find((r) => r.id === runId);
}

describe("VisualWorkflowService conditional edges, retries, and timeline", () => {
  it("routes failures along on_failure recovery branch, skips on_success branch, runs always node, and records timeline", async () => {
    const executedNodes: string[] = [];
    const receivedPrompts = new Map<string, string>();

    const svc = new VisualWorkflowService({
      persistPath: null,
      resolveOrCreateSessionForNode: async (_wf, node) => `sess-${node.id}`,
      runSessionPrompt: async ({ sessionId, prompt }) => {
        executedNodes.push(sessionId);
        receivedPrompts.set(sessionId, prompt);
        if (sessionId === "sess-n-build") {
          return { status: "error", outputText: "", error: "Build failed with exit code 1" };
        }
        return { status: "completed", outputText: `OK from ${sessionId}` };
      },
    });

    const wf = svc.upsert({
      name: "Conditional Recovery Pipeline",
      executionMode: "manual",
      nodes: [
        {
          id: "n-build",
          kind: "session",
          label: "Builder",
          sessionId: null,
          botId: null,
          x: 0,
          y: 0,
        },
        {
          id: "n-deploy",
          kind: "session",
          label: "Deployer",
          sessionId: null,
          botId: null,
          x: 240,
          y: 0,
        },
        {
          id: "n-recover",
          kind: "session",
          label: "Recovery",
          sessionId: null,
          botId: null,
          x: 240,
          y: 160,
        },
        {
          id: "n-notify",
          kind: "session",
          label: "Notifier",
          sessionId: null,
          botId: null,
          x: 480,
          y: 80,
        },
      ],
      edges: [
        {
          id: "e-ok",
          sourceId: "n-build",
          targetId: "n-deploy",
          relation: "handoff",
          condition: "on_success",
          instruction: "Deploy artifact",
          maxRounds: 1,
          maxRetries: 0,
        },
        {
          id: "e-fail",
          sourceId: "n-build",
          targetId: "n-recover",
          relation: "handoff",
          condition: "on_failure",
          instruction: "Diagnose and rollback",
          maxRounds: 1,
          maxRetries: 0,
        },
        {
          id: "e-always",
          sourceId: "n-build",
          targetId: "n-notify",
          relation: "handoff",
          condition: "always",
          instruction: "Send summary",
          maxRounds: 1,
          maxRetries: 0,
        },
      ],
    });

    const initial = await svc.startRun({ workflowId: wf.id, goal: "Release v1.2.0" });
    const settled = await waitForRunSettled(svc, wf.id, initial.id);

    expect(settled?.status).toBe("completed");
    expect(executedNodes).toContain("sess-n-build");
    expect(executedNodes).toContain("sess-n-recover");
    expect(executedNodes).toContain("sess-n-notify");
    expect(executedNodes).not.toContain("sess-n-deploy");

    // Recovery node should receive upstream error context
    expect(receivedPrompts.get("sess-n-recover")).toContain("Build failed with exit code 1");

    // Timeline should capture queued, started, failed, skipped, completed events
    const timeline = settled?.timeline ?? [];
    expect(timeline.some((e) => e.nodeId === "n-build" && e.event === "queued")).toBe(true);
    expect(timeline.some((e) => e.nodeId === "n-build" && e.event === "started")).toBe(true);
    expect(timeline.some((e) => e.nodeId === "n-build" && e.event === "failed")).toBe(true);
    expect(timeline.some((e) => e.nodeId === "n-deploy" && e.event === "skipped")).toBe(true);
    expect(timeline.some((e) => e.nodeId === "n-recover" && e.event === "completed")).toBe(true);
    expect(timeline.some((e) => e.nodeId === "n-notify" && e.event === "completed")).toBe(true);
  });

  it("retries a failing node up to maxRetries and records retry timeline events before succeeding", async () => {
    let flakyAttempts = 0;

    const svc = new VisualWorkflowService({
      persistPath: null,
      resolveOrCreateSessionForNode: async (_wf, node) => `sess-${node.id}`,
      runSessionPrompt: async ({ sessionId }) => {
        if (sessionId === "sess-n-flaky") {
          flakyAttempts += 1;
          if (flakyAttempts <= 2) {
            return { status: "error", outputText: "", error: `Transient error #${flakyAttempts}` };
          }
          return { status: "completed", outputText: "Recovered on attempt 3" };
        }
        return { status: "completed", outputText: "Seed output" };
      },
    });

    const wf = svc.upsert({
      name: "Retry Pipeline",
      executionMode: "manual",
      nodes: [
        {
          id: "n-start",
          kind: "session",
          label: "Start",
          sessionId: null,
          botId: null,
          x: 0,
          y: 0,
        },
        {
          id: "n-flaky",
          kind: "session",
          label: "FlakyStep",
          sessionId: null,
          botId: null,
          x: 200,
          y: 0,
        },
      ],
      edges: [
        {
          id: "e-retry",
          sourceId: "n-start",
          targetId: "n-flaky",
          relation: "handoff",
          condition: "on_success",
          instruction: "Run flaky task",
          maxRounds: 1,
          maxRetries: 2,
        },
      ],
    });

    const initial = await svc.startRun({ workflowId: wf.id, goal: "Run flaky job" });
    const settled = await waitForRunSettled(svc, wf.id, initial.id);

    expect(flakyAttempts).toBe(3);
    expect(settled?.status).toBe("completed");
    expect(settled?.nodeStates["n-flaky"]?.status).toBe("completed");
    expect(settled?.nodeStates["n-flaky"]?.outputPreview).toContain("Recovered on attempt 3");

    const retryEvents = (settled?.timeline ?? []).filter(
      (e) => e.nodeId === "n-flaky" && e.event === "retry",
    );
    expect(retryEvents).toHaveLength(2);
    expect(retryEvents[0]?.detail).toContain("Transient error #1");
    expect(retryEvents[1]?.detail).toContain("Transient error #2");
  });

  it("avoids redundant initial review when handoff and review_loop share source->target", async () => {
    let fixerRuns = 0;
    let qaRuns = 0;

    const svc = new VisualWorkflowService({
      persistPath: null,
      resolveOrCreateSessionForNode: async (_wf, node) => `sess-${node.id}`,
      runSessionPrompt: async ({ sessionId }) => {
        if (sessionId === "sess-n-fixer") {
          fixerRuns += 1;
          return { status: "completed", outputText: `Patch v${fixerRuns}` };
        }
        if (sessionId === "sess-n-qa") {
          qaRuns += 1;
          return {
            status: "completed",
            outputText:
              qaRuns === 1 ? "[CHANGES_REQUESTED] Fix edge case" : "[LGTM] All tests pass",
          };
        }
        return { status: "completed", outputText: "ok" };
      },
    });

    const wf = svc.upsert({
      name: "Handoff + Review Loop Dedup",
      projectId: "proj-1",
      executionMode: "manual",
      nodes: [
        { id: "n-fixer", kind: "bot", label: "Fixer", sessionId: null, botId: "b-fix", x: 0, y: 0 },
        { id: "n-qa", kind: "bot", label: "QA", sessionId: null, botId: "b-qa", x: 240, y: 0 },
      ],
      edges: [
        {
          id: "e-handoff",
          sourceId: "n-fixer",
          targetId: "n-qa",
          relation: "handoff",
          condition: "on_success",
          instruction: "Initial verification",
          maxRounds: 1,
          maxRetries: 0,
        },
        {
          id: "e-loop",
          sourceId: "n-fixer",
          targetId: "n-qa",
          relation: "review_loop",
          condition: "on_success",
          instruction: "Re-verify after rework",
          maxRounds: 4,
          maxRetries: 0,
        },
      ],
    });

    const initial = await svc.startRun({ workflowId: wf.id, goal: "Fix bug" });
    const settled = await waitForRunSettled(svc, wf.id, initial.id);

    expect(settled?.status).toBe("completed");
    expect(fixerRuns).toBe(2);
    expect(qaRuns).toBe(2);
  });

  it("clears a node's failed marker when review_loop re-runs it successfully so the run settles as completed", async () => {
    let qaRuns = 0;

    const svc = new VisualWorkflowService({
      persistPath: null,
      resolveOrCreateSessionForNode: async (_wf, node) => `sess-${node.id}`,
      runSessionPrompt: async ({ sessionId }) => {
        if (sessionId === "sess-n-qa") {
          qaRuns += 1;
          return qaRuns === 1
            ? { status: "error", outputText: "", error: "QA transient crash" }
            : { status: "completed", outputText: "[LGTM] All tests pass" };
        }
        return { status: "completed", outputText: "Patch v1" };
      },
    });

    const wf = svc.upsert({
      name: "Review Loop Recovers Failed Reviewer",
      projectId: "proj-1",
      executionMode: "manual",
      nodes: [
        { id: "n-fixer", kind: "bot", label: "Fixer", sessionId: null, botId: "b-fix", x: 0, y: 0 },
        { id: "n-qa", kind: "bot", label: "QA", sessionId: null, botId: "b-qa", x: 240, y: 0 },
      ],
      edges: [
        {
          id: "e-handoff",
          sourceId: "n-fixer",
          targetId: "n-qa",
          relation: "handoff",
          condition: "on_success",
          instruction: "Initial verification",
          maxRounds: 1,
          maxRetries: 0,
        },
        {
          id: "e-loop",
          sourceId: "n-fixer",
          targetId: "n-qa",
          relation: "review_loop",
          condition: "on_success",
          instruction: "Re-verify",
          maxRounds: 2,
          maxRetries: 0,
        },
      ],
    });

    const initial = await svc.startRun({ workflowId: wf.id, goal: "Fix bug" });
    const settled = await waitForRunSettled(svc, wf.id, initial.id);

    expect(qaRuns).toBe(2);
    expect(settled?.nodeStates["n-qa"]?.status).toBe("completed");
    expect(settled?.status).toBe("completed");
    expect(settled?.error).toBeUndefined();
  });
});

describe("RemoteSshService writeRemoteFile & bootstrap validation", () => {
  const hostCallMock = vi.fn(async () => null);
  const mockHost = { call: hostCallMock } as unknown as RustHostClient;
  const mockSecrets = {
    get: () => null,
    set: () => {},
    delete: () => {},
  } as unknown as SecretStore;

  it("rejects empty paths, control characters, path traversal, and oversized content (> 1 MiB)", async () => {
    const svc = new RemoteSshService({ host: mockHost, secrets: mockSecrets });

    const emptyRes = await svc.writeRemoteFile("h-1", "   ", "hello");
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.error).toMatch(/empty/i);

    const ctrlRes = await svc.writeRemoteFile("h-1", "/tmp/a.txt\nrm -rf /", "hello");
    expect(ctrlRes.ok).toBe(false);
    expect(ctrlRes.error).toMatch(/control/i);

    const nulRes = await svc.writeRemoteFile("h-1", "/tmp/a\u0000b.txt", "hello");
    expect(nulRes.ok).toBe(false);
    expect(nulRes.error).toMatch(/control/i);

    const traversalRes1 = await svc.writeRemoteFile("h-1", "../etc/passwd", "hello");
    expect(traversalRes1.ok).toBe(false);
    expect(traversalRes1.error).toMatch(/\.\./);

    const traversalRes2 = await svc.writeRemoteFile("h-1", "/home/user/../etc/shadow", "hello");
    expect(traversalRes2.ok).toBe(false);
    expect(traversalRes2.error).toMatch(/\.\./);

    const oversizedContent = "a".repeat(1024 * 1024 + 1);
    const sizeRes = await svc.writeRemoteFile("h-1", "/tmp/large.txt", oversizedContent);
    expect(sizeRes.ok).toBe(false);
    expect(sizeRes.error).toMatch(/1 MiB|too large/i);

    // Ensure none of the invalid inputs ever touched host lookup or ssh
    expect(hostCallMock).not.toHaveBeenCalled();

    // Valid parameters pass the pure validator
    const valid = validateRemoteWriteParams("/tmp/safe-file.json", '{"ok":true}');
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.bytes).toBe(11);
      expect(valid.cleanPath).toBe("/tmp/safe-file.json");
    }
  });

  it("rejects invalid port numbers in bootstrapRemoteAgyServer", async () => {
    const svc = new RemoteSshService({ host: mockHost, secrets: mockSecrets });
    const badPort = await svc.bootstrapRemoteAgyServer("h-1", { port: 70000 });
    expect(badPort.ok).toBe(false);
    expect(badPort.endpoint).toBeNull();
    expect(badPort.error).toMatch(/port/i);
  });
});
