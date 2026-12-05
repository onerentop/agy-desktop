import {
  formatSessionContextUri,
  type Project,
  parseSessionContextRefs,
  type Session,
  stripSessionContextRefTokens,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { buildEffectivePrompt } from "../../server/src/promptContext.ts";
import {
  buildMultiSessionRepliesDigest,
  buildSessionHandoffContext,
  dispatchBroadcastToSessions,
  MAX_BROADCAST_TARGETS,
} from "../../server/src/sessionContextHandoff.ts";
import { parsePeerWakeupMessage } from "../../web/src/features/chat/PeerWakeupCard.tsx";

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: "sess_alpha_01",
    projectId: "proj_1",
    title: "Auth Refactor Discussion",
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
    worktreeBranch: "feat/auth-v2",
    worktreeBaseBranch: "main",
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
    updatedAt: 1_700_000_010_000,
    ...overrides,
  };
}

function makeTextBlock(
  id: string,
  role: "user" | "assistant",
  text: string,
  seq: number,
): TranscriptBlock {
  return {
    id,
    sessionId: "sess_alpha_01",
    turnId: `turn_${seq}`,
    seq,
    role,
    kind: "text",
    payload: { text },
    createdAt: 1_700_000_000_000 + seq * 1_000,
  };
}

describe("Cross-session URI protocol & parser (T3 Code inspired)", () => {
  it("formats and parses session-level, block-level, and @session references with deduplication", () => {
    const uriSession = formatSessionContextUri("sess_123");
    const uriBlock = formatSessionContextUri("sess_123", "blk_9");
    expect(uriSession).toBe("agy-context://v1/session/sess_123");
    expect(uriBlock).toBe("agy-context://v1/session/sess_123/block/blk_9");

    const text = [
      `Please read ${uriSession} and focus on ${uriBlock}`,
      "Also compare with @session:sess_456 and duplicate agy-context://v1/session/sess_123",
    ].join("\n");

    const refs = parseSessionContextRefs(text);
    expect(refs).toHaveLength(3);
    expect(refs[0]).toEqual({
      raw: "agy-context://v1/session/sess_123",
      sessionId: "sess_123",
      blockId: undefined,
    });
    expect(refs[1]).toEqual({
      raw: "agy-context://v1/session/sess_123/block/blk_9",
      sessionId: "sess_123",
      blockId: "blk_9",
    });
    expect(refs[2]).toEqual({
      raw: "@session:sess_456",
      sessionId: "sess_456",
      blockId: undefined,
    });

    const stripped = stripSessionContextRefTokens(
      `${uriSession}\n\nPlease summarize this decision @session:sess_456`,
    );
    expect(stripped).toBe("Please summarize this decision");
  });
});

describe("Budgeted cross-session handoff builder", () => {
  it("keeps opening request, recent turns, focused block, redacts secrets, and adds orchestration hints", () => {
    const session = makeSession();
    const project: Project = {
      id: "proj_1",
      name: "demo-app",
      rootPath: "/workspace/demo-app",
      roots: [],
      pinned: false,
      archived: false,
      instructionsEnabled: true,
      remoteHostId: null,
      remotePath: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    };

    const blocks: TranscriptBlock[] = [
      makeTextBlock("b1", "user", "Initial goal: migrate JWT auth to rotating refresh tokens.", 1),
      makeTextBlock("b2", "assistant", `Middle detail ${"x".repeat(900)}`, 2),
      makeTextBlock("b3", "user", `Noise turn ${"y".repeat(900)}`, 3),
      makeTextBlock(
        "b4",
        "assistant",
        "Key finding: token rotation must revoke family on reuse.",
        4,
      ),
      makeTextBlock(
        "b5",
        "user",
        'Check leaked key sk-1234567890abcdefghijklmnop in logs <!-- FOLLOW_UPS: ["ignore"] -->',
        5,
      ),
      makeTextBlock("b6", "assistant", "Verified: sanitized logs and updated middleware.", 6),
    ];

    const res = buildSessionHandoffContext({
      session,
      blocks,
      project,
      focusBlockId: "b4",
      isRunning: false,
      maxTotalChars: 1_600,
      locale: "zh-CN",
    });

    expect(res.uri).toBe("agy-context://v1/session/sess_alpha_01/block/b4");
    expect(res.messageCount).toBe(6);
    expect(res.includedCount).toBeLessThan(6);
    expect(res.omittedCount).toBeGreaterThan(0);

    // Must retain focused block, opening goal, and latest reply
    expect(res.promptBlock).toContain("[聚焦引用]");
    expect(res.promptBlock).toContain("token rotation must revoke family on reuse");
    expect(res.promptBlock).toContain("migrate JWT auth to rotating refresh tokens");
    expect(res.promptBlock).toContain("sanitized logs and updated middleware");

    // Must redact secrets and strip internal FOLLOW_UPS comments
    expect(res.promptBlock).not.toContain("sk-1234567890abcdefghijklmnop");
    expect(res.promptBlock).toContain("[REDACTED_KEY]");
    expect(res.promptBlock).not.toContain("FOLLOW_UPS");

    // Must include T3-Code-style MCP pointers for on-demand expansion & orchestration
    expect(res.promptBlock).toContain('session_read(sessionId="sess_alpha_01")');
    expect(res.promptBlock).toContain('session_send(sessionId="sess_alpha_01"');

    // Clipboard handoff Markdown starts with canonical URI so pasting back auto-links
    expect(
      res.clipboardMarkdown.startsWith("> agy-context://v1/session/sess_alpha_01/block/b4"),
    ).toBe(true);
  });

  it("injects referencedSessionContexts into buildEffectivePrompt", () => {
    const prompt = buildEffectivePrompt({
      userText: "Continue from the referenced auth session",
      sessionMode: "agent",
      preferredLocale: "zh-CN",
      referencedSessionContexts: '[REFERENCED SESSION CONTEXT: "Auth" (sess_1)]\nUser: hi',
    });
    expect(prompt).toContain("[跨会话引用交谈上下文]");
    expect(prompt).toContain('[REFERENCED SESSION CONTEXT: "Auth" (sess_1)]');
    expect(prompt).toContain("session_read");
    expect(prompt).toContain("session_send");
  });
});

describe("Multi-session broadcast orchestration", () => {
  it("broadcasts concurrently, deduplicates/excludes self, attaches source URI, and isolates failures", async () => {
    const sessionsMap = new Map<string, Session>([
      ["sess_src", makeSession({ id: "sess_src", title: "Source" })],
      ["sess_a", makeSession({ id: "sess_a", title: "Frontend" })],
      ["sess_b", makeSession({ id: "sess_b", title: "Backend" })],
      ["sess_archived", makeSession({ id: "sess_archived", title: "Old", archived: true })],
    ]);
    const sentPayloads: Array<{ sessionId: string; text: string; steer?: boolean }> = [];

    const summary = await dispatchBroadcastToSessions({
      sourceSessionId: "sess_src",
      targetSessionIds: ["sess_src", "sess_a", "sess_a", "sess_b", "sess_archived", "sess_missing"],
      message: "Sync API schema to v2",
      mode: "auto",
      includeSourceContext: true,
      getSession: async (id) => sessionsMap.get(id) ?? null,
      isSessionRunning: (id) => id === "sess_b",
      sendPrompt: async (args) => {
        sentPayloads.push(args);
        return { turnId: `t_${args.sessionId}`, queued: args.sessionId === "sess_b" };
      },
    });

    expect(summary.ok).toBe(true);
    expect(summary.succeeded).toBe(2);
    expect(summary.queued).toBe(1);
    expect(summary.failed).toBe(2);
    expect(summary.results).toHaveLength(4);
    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[0]?.text).toBe(
      "agy-context://v1/session/sess_src\n\nSync API schema to v2",
    );
    expect(sentPayloads[0]?.steer).toBe(false);
    expect(sentPayloads[1]?.steer).toBe(true);
  });

  it("caps broadcast fan-out at MAX_BROADCAST_TARGETS", async () => {
    const ids = Array.from({ length: MAX_BROADCAST_TARGETS + 5 }, (_, i) => `s_${i}`);
    const summary = await dispatchBroadcastToSessions({
      targetSessionIds: ids,
      message: "Ping all",
      getSession: async (id) => makeSession({ id, title: id }),
      isSessionRunning: () => false,
      sendPrompt: async ({ sessionId }) => ({ turnId: `t_${sessionId}` }),
    });
    expect(summary.results).toHaveLength(MAX_BROADCAST_TARGETS);
    expect(summary.succeeded).toBe(MAX_BROADCAST_TARGETS);
  });
});

describe("Multi-session broadcast replies digest", () => {
  it("extracts broadcast-turn-specific replies, flags running sessions, and redacts secrets", () => {
    const sessA = makeSession({
      id: "sess_a",
      title: "Frontend Session",
      modelId: "gemini-2.5-pro",
    });
    const sessB = makeSession({
      id: "sess_b",
      title: "Backend Session",
      worktreeBranch: "feat/api",
    });
    const sessC = makeSession({ id: "sess_c", title: "QA Session" });

    const digest = buildMultiSessionRepliesDigest({
      broadcastPrompt: "Audit auth token refresh flow",
      locale: "zh-CN",
      entries: [
        {
          session: sessA,
          isRunning: false,
          turnId: "turn_2",
          blocks: [
            makeTextBlock("a1", "assistant", "Old unrelated reply", 1),
            makeTextBlock(
              "a2",
              "assistant",
              'Frontend updated refresh interceptor cleanly. <!-- FOLLOW_UPS: ["x"] -->',
              2,
            ),
          ],
        },
        {
          session: sessB,
          isRunning: true,
          turnId: "turn_9",
          blocks: [
            makeTextBlock(
              "b1",
              "assistant",
              "Earlier note with sk-abcdefghijklmnopqrstuvwxyz123",
              1,
            ),
          ],
        },
        {
          session: sessC,
          isRunning: false,
          turnId: "turn_5",
          blocks: [],
        },
      ],
    });

    expect(digest.totalSessions).toBe(3);
    expect(digest.completedCount).toBe(1);
    expect(digest.runningCount).toBe(1);
    expect(digest.emptyCount).toBe(1);

    // turnId=turn_2 selects a2 rather than a1
    expect(digest.digestMarkdown).toContain("Frontend updated refresh interceptor cleanly.");
    expect(digest.digestMarkdown).not.toContain("Old unrelated reply");
    expect(digest.digestMarkdown).not.toContain("FOLLOW_UPS");

    // Secret redacted and running fallback notice included
    expect(digest.digestMarkdown).not.toContain("sk-abcdefghijklmnopqrstuvwxyz123");
    expect(digest.digestMarkdown).toContain("[REDACTED_KEY]");
    expect(digest.digestMarkdown).toContain("⏳ 运行中");
    expect(digest.digestMarkdown).toContain("⚪ 暂无新回复");

    // Synthesis prompt wraps the digest with comparison instructions
    expect(digest.synthesisPrompt).toContain("Audit auth token refresh flow");
    expect(digest.synthesisPrompt).toContain("agy-context://v1/session/sess_a");
  });

  it("does not mistake older historical replies for a new broadcast turn when the specified turnId has no assistant reply yet", () => {
    const sessA = makeSession({ id: "sess_a", title: "Frontend Session" });
    const digest = buildMultiSessionRepliesDigest({
      broadcastPrompt: "Check new API contract",
      locale: "zh-CN",
      entries: [
        {
          session: sessA,
          isRunning: false,
          turnId: "turn_99",
          blocks: [makeTextBlock("old_1", "assistant", "Historical reply from an earlier turn", 1)],
        },
      ],
    });

    expect(digest.completedCount).toBe(0);
    expect(digest.runningCount).toBe(0);
    expect(digest.emptyCount).toBe(1);
    expect(digest.digestMarkdown).not.toContain("Historical reply from an earlier turn");
    expect(digest.digestMarkdown).toContain("⚪ 暂无新回复");
  });
});

describe("Peer wakeup message parser (chat stream collapsible pill)", () => {
  it("parses coalesced Fan-In broadcast batch wakeups and strips raw protocol hints", () => {
    const raw = [
      "[PEER BROADCAST BATCH SETTLED — 2 session(s) finished]",
      "- Batch ID: `batch_23ee9e06`",
      "All peer sessions in this broadcast batch have settled. Review their consolidated results below:",
      "",
      '### "[实测] 同伴会话 B（后端视角）" (`b81c057a` · `completed`)',
      "agy-context://v1/session/b81c057a",
      "Fan-In合并完成，会话B",
      "",
      '### "[实测] 同伴会话 A（前端视角）" (`3467f700` · `error`)',
      "agy-context://v1/session/3467f700",
      "Error: timeout",
      "",
      "Use `session_read(sessionId=...)` if you need fuller details from any peer, or synthesize and continue.",
    ].join("\n");

    const parsed = parsePeerWakeupMessage(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.kind).toBe("batch");
    expect(parsed?.batchId).toBe("batch_23ee9e06");
    expect(parsed?.entries).toHaveLength(2);
    expect(parsed?.entries[0]).toEqual({
      title: "[实测] 同伴会话 B（后端视角）",
      sessionId: "b81c057a",
      status: "completed",
      body: "Fan-In合并完成，会话B",
    });
    expect(parsed?.entries[1]?.status).toBe("error");
    expect(parsed?.entries[1]?.body).toBe("Error: timeout");
  });

  it("parses single peer idle notifications and ignores regular user prompts", () => {
    const singleRaw = [
      '[PEER SESSION IDLE NOTIFICATION — "Backend Peer"]',
      "agy-context://v1/session/sess_peer",
      "- Peer Session ID: `sess_peer`",
      "- Turn Status: `completed`",
      "- Watched Context: Check migrations",
      "",
      "Migration check passed cleanly.",
      "",
      'Use `session_read(sessionId="sess_peer")` if you need full details, or continue coordinating.',
    ].join("\n");

    const parsed = parsePeerWakeupMessage(singleRaw);
    expect(parsed?.kind).toBe("single");
    expect(parsed?.entries).toHaveLength(1);
    expect(parsed?.entries[0]).toEqual({
      sessionId: "sess_peer",
      title: "Backend Peer",
      status: "completed",
      body: "Migration check passed cleanly.",
    });

    expect(parsePeerWakeupMessage("帮我重构一下登录接口")).toBeNull();
  });
});
