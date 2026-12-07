import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AppConfigSchema, type Session, type TranscriptBlock } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { dispatchMultiBotGroupPrompt } from "../src/agentBridge/botTurnHelpers.ts";
import { VisualWorkflowService } from "../src/fleet/visualWorkflowService.ts";

function makeGroupSession(id: string): Session {
  const now = Date.now();
  return {
    id,
    projectId: "proj-1",
    title: "Multi-Bot Room",
    mode: "agent",
    permissionMode: "ask",
    modelId: null,
    thoughtLevel: null,
    backendId: "antigravity",
    acpSessionId: null,
    worktreePath: null,
    worktreeBranch: null,
    worktreeBaseBranch: null,
    parentSessionId: null,
    workerRole: null,
    workerTask: null,
    workerStatus: null,
    botId: null,
    participantBotIds: ["bot-a", "bot-b"],
    memoryPaused: false,
    pinned: false,
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
}

function makeGroupConfig(
  sessionId: string,
  policy: { mode: "relay" | "parallel" | "independent_review" | "roundtable"; maxRounds?: number },
) {
  return AppConfigSchema.parse({
    locale: "zh-CN",
    longTermMemory: {
      bots: [
        { id: "bot-a", name: "Architect", bankId: "bank-a", systemPrompt: "System architect" },
        { id: "bot-b", name: "Reviewer", bankId: "bank-b", systemPrompt: "Code reviewer" },
      ],
    },
    groupChatPolicies: {
      [sessionId]: { mode: policy.mode, maxRounds: policy.maxRounds ?? 2 },
    },
  });
}

describe("Multi-Bot group discussion modes", () => {
  it("runs independent_review with blind Round 1 followed by revealed Round 2 cross-critique", async () => {
    const session = makeGroupSession("sess-ind-review");
    const cfg = makeGroupConfig(session.id, { mode: "independent_review" });
    const calls: Array<{ botId: string | null | undefined; prefix: string }> = [];
    const blocks: TranscriptBlock[] = [];
    let seq = 0;

    const recordTurn = (botId: string | null | undefined, prefix: string) => {
      seq += 1;
      const turnId = `t-${seq}`;
      calls.push({ botId, prefix });
      blocks.push({
        id: `b-${seq}`,
        sessionId: session.id,
        turnId,
        seq,
        role: "assistant",
        kind: "text",
        payload: { text: `Reply from ${botId} on turn ${turnId}` },
        createdAt: Date.now(),
      });
      return turnId;
    };

    await dispatchMultiBotGroupPrompt({
      input: { sessionId: session.id, text: "Evaluate option A vs B" },
      session,
      cfg,
      getSession: async () => session,
      listTranscript: async () => blocks,
      executeTurn: async (_input, onComplete, opts) => {
        const turnId = recordTurn(opts?.overrideBotId, opts?.extraPromptPrefix ?? "");
        onComplete?.({ status: "completed" });
        return { turnId };
      },
      runTurnAndWait: async (_input, opts) => {
        const turnId = recordTurn(opts?.overrideBotId, opts?.extraPromptPrefix ?? "");
        return { turnId, status: "completed" };
      },
    });

    await new Promise((r) => setTimeout(r, 30));

    // 2 Bots * 2 rounds = 4 turns
    expect(calls).toHaveLength(4);
    // Round 1 turns are blind and must NOT include peer Round 1 replies
    expect(calls[0]?.prefix).toContain("背靠背");
    expect(calls[1]?.prefix).toContain("背靠背");
    expect(calls[1]?.prefix).not.toContain("Reply from bot-a");
    // Round 2 turns reveal both blind Round 1 replies
    expect(calls[2]?.prefix).toContain("Reply from bot-a");
    expect(calls[2]?.prefix).toContain("Reply from bot-b");
    expect(calls[3]?.prefix).toContain("第 2 轮交叉收敛");
  });

  it("runs roundtable mode for configured maxRounds across all participants", async () => {
    const session = makeGroupSession("sess-roundtable");
    const cfg = makeGroupConfig(session.id, { mode: "roundtable", maxRounds: 2 });
    const speakers: string[] = [];
    const blocks: TranscriptBlock[] = [];
    let seq = 0;

    await dispatchMultiBotGroupPrompt({
      input: { sessionId: session.id, text: "Debate architecture" },
      session,
      cfg,
      getSession: async () => session,
      listTranscript: async () => blocks,
      executeTurn: async (_input, onComplete, opts) => {
        seq += 1;
        speakers.push(String(opts?.overrideBotId));
        blocks.push({
          id: `rb-${seq}`,
          sessionId: session.id,
          turnId: `rt-${seq}`,
          seq,
          role: "assistant",
          kind: "text",
          payload: { text: `Roundtable note ${seq}` },
          createdAt: Date.now(),
        });
        onComplete?.({ status: "completed" });
        return { turnId: `rt-${seq}` };
      },
      runTurnAndWait: async (_input, opts) => {
        seq += 1;
        speakers.push(String(opts?.overrideBotId));
        blocks.push({
          id: `rb-${seq}`,
          sessionId: session.id,
          turnId: `rt-${seq}`,
          seq,
          role: "assistant",
          kind: "text",
          payload: { text: `Roundtable note ${seq}` },
          createdAt: Date.now(),
        });
        return { turnId: `rt-${seq}`, status: "completed" };
      },
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(speakers).toEqual(["bot-a", "bot-b", "bot-a", "bot-b"]);
  });
});

describe("VisualWorkflowService", () => {
  it("persists workflows and executes broadcast -> merge -> bounded review_loop DAG", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-wf-test-"));
    const persistPath = path.join(tmpDir, "visual-workflows.json");
    const executionLog: Array<{ sessionId: string; prompt: string }> = [];
    let reviewCount = 0;

    const svc = new VisualWorkflowService({
      persistPath,
      resolveOrCreateSessionForNode: async (_wf, node) => node.sessionId ?? `sess-${node.id}`,
      runSessionPrompt: async ({ sessionId, prompt }) => {
        executionLog.push({ sessionId, prompt });
        if (sessionId === "sess-reviewer") {
          reviewCount += 1;
          return {
            status: "completed",
            outputText: reviewCount === 1 ? "Need minor fix" : "LGTM 审核通过",
          };
        }
        return { status: "completed", outputText: `Output from ${sessionId}` };
      },
    });

    const wf = svc.upsert({
      name: "Feature Pipeline",
      projectId: "proj-1",
      executionMode: "manual",
      nodes: [
        {
          id: "n-plan",
          kind: "session",
          label: "Planner",
          sessionId: "sess-plan",
          botId: null,
          x: 40,
          y: 120,
        },
        {
          id: "n-fe",
          kind: "bot",
          label: "Frontend",
          sessionId: null,
          botId: "bot-fe",
          x: 320,
          y: 40,
        },
        {
          id: "n-be",
          kind: "bot",
          label: "Backend",
          sessionId: null,
          botId: "bot-be",
          x: 320,
          y: 200,
        },
        {
          id: "n-merge",
          kind: "session",
          label: "Integrator",
          sessionId: "sess-merge",
          botId: null,
          x: 600,
          y: 120,
        },
        {
          id: "n-rev",
          kind: "session",
          label: "Reviewer",
          sessionId: "sess-reviewer",
          botId: null,
          x: 860,
          y: 120,
        },
      ],
      edges: [
        {
          id: "e1",
          sourceId: "n-plan",
          targetId: "n-fe",
          relation: "broadcast",
          instruction: "Build UI",
          maxRounds: 1,
        },
        {
          id: "e2",
          sourceId: "n-plan",
          targetId: "n-be",
          relation: "broadcast",
          instruction: "Build API",
          maxRounds: 1,
        },
        {
          id: "e3",
          sourceId: "n-fe",
          targetId: "n-merge",
          relation: "merge",
          instruction: "Integrate FE",
          maxRounds: 1,
        },
        {
          id: "e4",
          sourceId: "n-be",
          targetId: "n-merge",
          relation: "merge",
          instruction: "Integrate BE",
          maxRounds: 1,
        },
        {
          id: "e5",
          sourceId: "n-merge",
          targetId: "n-rev",
          relation: "review_loop",
          instruction: "Review PR",
          maxRounds: 3,
        },
      ],
    });

    // Reload from disk to verify persistence
    const reloaded = new VisualWorkflowService({
      persistPath,
      resolveOrCreateSessionForNode: async (_w, n) => n.sessionId ?? `sess-${n.id}`,
      runSessionPrompt: async () => ({ status: "completed", outputText: "ok" }),
    });
    expect(reloaded.list("proj-1")).toHaveLength(1);
    expect(reloaded.list("proj-1")[0]?.edges).toHaveLength(5);

    const run = await svc.startRun({ workflowId: wf.id, goal: "Ship login flow" });
    await new Promise((r) => setTimeout(r, 60));

    const latestRun = svc.listRuns(wf.id).find((r) => r.id === run.id);
    expect(latestRun?.status).toBe("completed");
    // Merge node received both FE and BE outputs
    const mergeCalls = executionLog.filter((c) => c.sessionId === "sess-merge");
    expect(mergeCalls[0]?.prompt).toContain("Output from sess-n-fe");
    expect(mergeCalls[0]?.prompt).toContain("Output from sess-n-be");
    // Review loop ran twice (Round 1 requested rework -> Round 2 LGTM stopped early before round 3)
    expect(reviewCount).toBe(2);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
