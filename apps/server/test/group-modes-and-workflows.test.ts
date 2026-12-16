import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AppConfigSchema, type Session, type TranscriptBlock } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  detectRoundtableConvergence,
  dispatchMultiBotGroupPrompt,
  mirrorGroupTurnToBotDialog,
} from "../src/agentBridge/botTurnHelpers.ts";
import { dispatchGroupPromptWithRuntime } from "../src/agentBridge/groupParallelRunner.ts";
import { VisualWorkflowService } from "../src/fleet/visualWorkflowService.ts";
import type { RustHostClient } from "../src/hostClient.ts";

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

  it("mirrors every group chat reply into each participating Bot's dedicated direct dialog", async () => {
    const session = makeGroupSession("sess-mirror-group");
    const cfg = makeGroupConfig(session.id, { mode: "roundtable", maxRounds: 1 });
    const blocks: TranscriptBlock[] = [];
    const createdSessions: Session[] = [];
    const mirroredBlocks: Array<{ sessionId: string; role: string; text: string }> = [];
    const emittedSessionUpdates: string[] = [];
    let seq = 0;

    const fakeHost = {
      call: async (method: string, params: Record<string, unknown>) => {
        if (method === "session.list") {
          return [session, ...createdSessions];
        }
        if (method === "session.create") {
          const now = Date.now();
          const created: Session = {
            ...makeGroupSession(`direct-${String(params.botId)}`),
            projectId: (params.projectId as string | null) ?? null,
            title: String(params.title ?? "Bot"),
            botId: String(params.botId ?? ""),
            participantBotIds: [],
            createdAt: now,
            updatedAt: now,
          };
          createdSessions.push(created);
          return created;
        }
        if (method === "transcript.appendBlock") {
          const payload = (params.payload ?? {}) as Record<string, unknown>;
          mirroredBlocks.push({
            sessionId: String(params.sessionId),
            role: String(params.role),
            text: String(payload.text ?? ""),
          });
          return { id: `mb-${mirroredBlocks.length}` };
        }
        return null;
      },
    } as unknown as RustHostClient;

    await dispatchMultiBotGroupPrompt({
      input: { sessionId: session.id, text: "请排查登录竞态并修复" },
      session,
      cfg,
      getSession: async () => session,
      listTranscript: async () => blocks,
      onBotReplyMirror: (entry) =>
        mirrorGroupTurnToBotDialog(
          {
            host: fakeHost,
            emitEvent: (ev) => {
              if (ev.sessionId) emittedSessionUpdates.push(ev.sessionId);
            },
          },
          entry,
        ),
      executeTurn: async (_input, onComplete) => {
        seq += 1;
        const turnId = `mt-${seq}`;
        blocks.push({
          id: `mb-src-${seq}`,
          sessionId: session.id,
          turnId,
          seq,
          role: "assistant",
          kind: "text",
          payload: { text: `Architect finding ${seq}` },
          createdAt: Date.now(),
        });
        onComplete?.({ status: "completed" });
        return { turnId };
      },
      runTurnAndWait: async (_input, opts) => {
        seq += 1;
        const turnId = `mt-${seq}`;
        blocks.push({
          id: `mb-src-${seq}`,
          sessionId: session.id,
          turnId,
          seq,
          role: "assistant",
          kind: "text",
          payload: { text: `Reply from ${String(opts?.overrideBotId)}` },
          createdAt: Date.now(),
        });
        return { turnId, status: "completed" };
      },
    });

    await new Promise((r) => setTimeout(r, 40));

    // Both participating Bots received dedicated direct dialogs + mirrored user/assistant blocks
    expect(createdSessions.map((s) => s.botId)).toEqual(["bot-a", "bot-b"]);
    expect(emittedSessionUpdates).toEqual(["direct-bot-a", "direct-bot-b"]);
    expect(mirroredBlocks.filter((b) => b.sessionId === "direct-bot-a")).toHaveLength(2);
    expect(mirroredBlocks.filter((b) => b.sessionId === "direct-bot-b")).toHaveLength(2);
    expect(mirroredBlocks[0]?.text).toContain("群聊同步");
    expect(mirroredBlocks[1]?.text).toContain("Architect finding 1");
    expect(mirroredBlocks[3]?.text).toContain("Reply from bot-b");
  });

  it("ignores hidden parallel blind-review worker child sessions when mirroring to a Bot's top-level dialog", async () => {
    const groupSession = makeGroupSession("sess-group-worker-filter");
    const cfg = makeGroupConfig(groupSession.id, { mode: "independent_review" });
    const botB = cfg.longTermMemory.bots[1];
    if (!botB) throw new Error("missing botB");

    const now = Date.now();
    const hiddenWorkerSession: Session = {
      ...makeGroupSession("worker-blind-bot-b"),
      projectId: groupSession.projectId,
      title: "Reviewer · 并发盲审",
      botId: botB.id,
      participantBotIds: [],
      parentSessionId: groupSession.id,
      workerRole: `blind-review:${botB.id}`,
      createdAt: now,
      updatedAt: now + 5_000, // Even if newer than top-level dialog, must be ignored
    };
    const topLevelDirectDialog: Session = {
      ...makeGroupSession("top-direct-bot-b"),
      projectId: null,
      title: botB.name,
      botId: botB.id,
      participantBotIds: [],
      parentSessionId: null,
      workerRole: null,
      createdAt: now,
      updatedAt: now,
    };

    const appendedToSessionIds: string[] = [];
    const fakeHost = {
      call: async (method: string, params: Record<string, unknown>) => {
        if (method === "session.list") {
          return [groupSession, hiddenWorkerSession, topLevelDirectDialog];
        }
        if (method === "transcript.appendBlock") {
          appendedToSessionIds.push(String(params.sessionId));
          return { id: `blk-${appendedToSessionIds.length}` };
        }
        throw new Error(`Unexpected RPC call: ${method}`);
      },
    } as unknown as RustHostClient;

    const targetId = await mirrorGroupTurnToBotDialog(
      { host: fakeHost },
      {
        groupSession,
        bot: botB,
        userPromptText: "你好",
        assistantReplyText: "我是独立评审员，已完成盲审",
        roundLabel: "第 1/2 轮",
        isZh: true,
      },
    );

    expect(targetId).toBe("top-direct-bot-b");
    expect(appendedToSessionIds).toEqual(["top-direct-bot-b", "top-direct-bot-b"]);
  });

  it("stops roundtable early on [LGTM] / [NO_BLOCKING_BUGS] / [ESCALATE_HUMAN] while continuing on [CONTINUE_FIX]", async () => {
    expect(
      detectRoundtableConvergence("还有 1 个空指针未修 [CONTINUE_FIX]，修完后再出 [LGTM]")
        .converged,
    ).toBe(false);
    expect(detectRoundtableConvergence("全部门禁通过 [LGTM]").signal).toBe("[LGTM]");
    expect(detectRoundtableConvergence("[NO_BLOCKING_BUGS] 当前无阻塞缺陷").stopImmediately).toBe(
      true,
    );
    expect(detectRoundtableConvergence("达到 4 轮上限 [ESCALATE_HUMAN]").stopImmediately).toBe(
      true,
    );

    const session = makeGroupSession("sess-roundtable-early-stop");
    const cfg = makeGroupConfig(session.id, { mode: "roundtable", maxRounds: 4 });
    const speakers: string[] = [];
    const blocks: TranscriptBlock[] = [];
    const convergedEvents: Array<{ round: number; signal: string }> = [];
    let seq = 0;

    await dispatchMultiBotGroupPrompt({
      input: { sessionId: session.id, text: "全仓排雷并修复" },
      session,
      cfg,
      getSession: async () => session,
      listTranscript: async () => blocks,
      onRoundtableConverged: async (info) => {
        convergedEvents.push({ round: info.round, signal: info.signal });
      },
      executeTurn: async (_input, onComplete, opts) => {
        seq += 1;
        speakers.push(String(opts?.overrideBotId));
        blocks.push({
          id: `es-${seq}`,
          sessionId: session.id,
          turnId: `est-${seq}`,
          seq,
          role: "assistant",
          kind: "text",
          payload: { text: "已完成最小修复，移交验收" },
          createdAt: Date.now(),
        });
        onComplete?.({ status: "completed" });
        return { turnId: `est-${seq}` };
      },
      runTurnAndWait: async (_input, opts) => {
        seq += 1;
        speakers.push(String(opts?.overrideBotId));
        blocks.push({
          id: `es-${seq}`,
          sessionId: session.id,
          turnId: `est-${seq}`,
          seq,
          role: "assistant",
          kind: "text",
          payload: { text: "全部确定性测试通过 [LGTM]" },
          createdAt: Date.now(),
        });
        return { turnId: `est-${seq}`, status: "completed" };
      },
    });

    await new Promise((r) => setTimeout(r, 40));
    // Stopped cleanly after Round 1 (2 turns instead of 8 turns across 4 rounds)
    expect(speakers).toEqual(["bot-a", "bot-b"]);
    expect(convergedEvents).toEqual([{ round: 1, signal: "[LGTM]" }]);
  });

  it("launches independent_review blind Round 1 peers concurrently via runParallelBlindPeers before Round 2 reveal", async () => {
    const session = makeGroupSession("sess-parallel-blind");
    const cfg = makeGroupConfig(session.id, { mode: "independent_review" });
    const blocks: TranscriptBlock[] = [];
    const round2Prompts: string[] = [];
    let parallelInvoked = false;
    let seq = 0;

    await dispatchMultiBotGroupPrompt({
      input: { sessionId: session.id, text: "Blind review security changes" },
      session,
      cfg,
      getSession: async () => session,
      listTranscript: async () => blocks,
      runParallelBlindPeers: async (peers, buildPrefix) => {
        parallelInvoked = true;
        return peers.map((peer) => {
          expect(buildPrefix(peer)).toContain("背靠背");
          return { bot: peer, ok: true, replyText: `Parallel blind answer from ${peer.id}` };
        });
      },
      executeTurn: async (_input, onComplete) => {
        seq += 1;
        blocks.push({
          id: `pb-${seq}`,
          sessionId: session.id,
          turnId: `pbt-${seq}`,
          seq,
          role: "assistant",
          kind: "text",
          payload: { text: "Primary blind answer from bot-a" },
          createdAt: Date.now(),
        });
        onComplete?.({ status: "completed" });
        return { turnId: `pbt-${seq}` };
      },
      runTurnAndWait: async (_input, opts) => {
        seq += 1;
        round2Prompts.push(opts?.extraPromptPrefix ?? "");
        blocks.push({
          id: `pb-${seq}`,
          sessionId: session.id,
          turnId: `pbt-${seq}`,
          seq,
          role: "assistant",
          kind: "text",
          payload: { text: `Round 2 critique from ${String(opts?.overrideBotId)}` },
          createdAt: Date.now(),
        });
        return { turnId: `pbt-${seq}`, status: "completed" };
      },
    });

    await new Promise((r) => setTimeout(r, 40));
    expect(parallelInvoked).toBe(true);
    // Round 2 executed for both bots with both blind answers revealed
    expect(round2Prompts).toHaveLength(2);
    expect(round2Prompts[0]).toContain("Primary blind answer from bot-a");
    expect(round2Prompts[0]).toContain("Parallel blind answer from bot-b");
  });

  describe("parallel blind-review worker runtime (dispatchGroupPromptWithRuntime)", () => {
    function setupParallelRuntime(sessionId: string) {
      const session = makeGroupSession(sessionId);
      const cfg = makeGroupConfig(sessionId, { mode: "independent_review" });
      const groupBlocks: TranscriptBlock[] = [];
      const appended: Array<{ sessionId: string; payload: Record<string, unknown> }> = [];
      const workerStatuses: Array<{ sessionId: string; status: string }> = [];
      const workerBlocks: TranscriptBlock[] = [
        {
          id: "wb-1",
          sessionId: "worker-blind-review:bot-b",
          turnId: "wt-1",
          seq: 1,
          role: "assistant",
          kind: "text",
          payload: { text: "PARTIAL_WORKER_OUTPUT" },
          createdAt: Date.now(),
        },
      ];
      const host = {
        call: async (method: string, params: Record<string, unknown>) => {
          switch (method) {
            case "orchestrator.listWorkers":
              return [];
            case "orchestrator.spawnWorker":
              return {
                ...makeGroupSession(`worker-${String(params.role)}`),
                parentSessionId: sessionId,
                workerRole: String(params.role),
                participantBotIds: [],
              };
            case "orchestrator.updateWorkerStatus":
              workerStatuses.push({
                sessionId: String(params.sessionId),
                status: String(params.status),
              });
              return null;
            case "transcript.list":
              return String(params.sessionId).startsWith("worker-") ? workerBlocks : groupBlocks;
            case "transcript.appendBlock":
              appended.push({
                sessionId: String(params.sessionId),
                payload: (params.payload ?? {}) as Record<string, unknown>,
              });
              return { id: `ab-${appended.length}` };
            case "session.get":
              return session;
            case "session.list":
              return [session];
            case "session.create":
              return {
                ...makeGroupSession(`direct-${String(params.botId)}`),
                botId: String(params.botId),
                participantBotIds: [],
              };
            default:
              return null;
          }
        },
      } as unknown as RustHostClient;
      return { session, cfg, groupBlocks, appended, workerStatuses, host };
    }

    it("treats a failed blind worker as ok:false and never leaks its partial output", async () => {
      const ctx = setupParallelRuntime("sess-blind-worker-fail");
      const round2Prefixes: string[] = [];

      await dispatchGroupPromptWithRuntime({
        host: ctx.host,
        emitEvent: () => {},
        input: { sessionId: ctx.session.id, text: "Blind review the diff" },
        session: ctx.session,
        cfg: ctx.cfg,
        executeTurn: async (_input, onComplete) => {
          ctx.groupBlocks.push({
            id: "gb-1",
            sessionId: ctx.session.id,
            turnId: "gt-1",
            seq: 1,
            role: "assistant",
            kind: "text",
            payload: { text: "Primary answer" },
            createdAt: Date.now(),
          });
          onComplete?.({ status: "completed" });
          return { turnId: "gt-1" };
        },
        runTurnAndWait: async (input, opts) => {
          if (input.sessionId.startsWith("worker-")) {
            return { turnId: "wt-1", status: "error", error: "backend exploded" };
          }
          round2Prefixes.push(opts?.extraPromptPrefix ?? "");
          return { turnId: `gt-r2-${round2Prefixes.length}`, status: "completed" };
        },
      });

      await new Promise((r) => setTimeout(r, 60));

      expect(ctx.workerStatuses.map((s) => s.status)).toEqual(["running", "failed"]);
      expect(ctx.appended.filter((a) => a.payload.parallelBlindPass === true)).toEqual([]);
      expect(round2Prefixes.length).toBeGreaterThan(0);
      for (const prefix of round2Prefixes) {
        expect(prefix).not.toContain("PARTIAL_WORKER_OUTPUT");
      }
    });

    it("cancels in-flight blind workers and writes no ghost replies when the primary turn is cancelled", async () => {
      const ctx = setupParallelRuntime("sess-blind-cancel");
      const cancelled: string[] = [];
      let releaseWorker!: () => void;
      const workerGate = new Promise<void>((resolve) => {
        releaseWorker = resolve;
      });

      await dispatchGroupPromptWithRuntime({
        host: ctx.host,
        emitEvent: () => {},
        input: { sessionId: ctx.session.id, text: "Blind review the diff" },
        session: ctx.session,
        cfg: ctx.cfg,
        cancelTurn: async (sessionId) => {
          cancelled.push(sessionId);
        },
        executeTurn: async (_input, onComplete) => {
          setTimeout(() => onComplete?.({ status: "cancelled" }), 20);
          return { turnId: "gt-cancel" };
        },
        runTurnAndWait: async (input) => {
          if (input.sessionId.startsWith("worker-")) {
            // Simulates a worker that finishes anyway after the cancel signal was delivered.
            await workerGate;
            return { turnId: "wt-1", status: "completed" };
          }
          return { turnId: "gt-never", status: "completed" };
        },
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(cancelled).toEqual(["worker-blind-review:bot-b"]);
      releaseWorker();
      await new Promise((r) => setTimeout(r, 50));

      expect(ctx.appended).toEqual([]);
      expect(ctx.workerStatuses.at(-1)?.status).toBe("cancelled");
    });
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
