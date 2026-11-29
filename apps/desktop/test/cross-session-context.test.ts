import {
  formatSessionContextUri,
  type Project,
  parseSessionContextRefs,
  type Session,
  stripSessionContextRefTokens,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { buildEffectivePrompt } from "../electron/main/promptContext.ts";
import { buildSessionHandoffContext } from "../electron/main/sessionContextHandoff.ts";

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
