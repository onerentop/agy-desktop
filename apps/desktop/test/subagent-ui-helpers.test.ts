import type { CustomSubagent, Session, TranscriptBlock, Turn } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { evaluateSubagentToolPolicy } from "../../server/src/builtinSubagents.ts";
import {
  extractInlineSubagentMention,
  parseDelegatedWakeupMessage,
  parseSubagentDelegation,
  resolveEffectiveSubagentStatus,
} from "../../web/src/features/chat/SubagentChatCard.tsx";
import {
  createDuplicateSlug,
  normalizeSubagentSlug,
  sanitizeSubagentSlugInput,
} from "../../web/src/features/settings/SubagentsSection.tsx";
import {
  dedupeSubagentsByScope,
  extractWorkerInspectorData,
} from "../../web/src/features/work-panel/workerInspectorUtils.ts";
import type { LiveToolCall } from "../../web/src/stores/appStore.ts";

function makeTool(overrides: Partial<LiveToolCall> = {}): LiveToolCall {
  return {
    toolCallId: "tc-1",
    title: "delegate_task",
    status: "completed",
    rawInput: {
      subagent: "fixer",
      task: "Fix the bug",
    },
    ...overrides,
  };
}

function makeSubagent(overrides: Partial<CustomSubagent> = {}): CustomSubagent {
  return {
    id: "sub-1",
    slug: "fixer",
    name: "Fixer",
    description: "Fixes bugs",
    systemPrompt: "Fix bugs carefully.",
    model: "model-a",
    permissionMode: "auto",
    tools: ["Read", "Edit"],
    enabled: true,
    scope: "global",
    sourcePath: null,
    readonly: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("SubagentChatCard delegation parsing and status resolution", () => {
  it("preserves non-JSON plain text error output when delegate_task fails", () => {
    const parsed = parseSubagentDelegation(
      makeTool({
        status: "failed",
        output: "  MCP error: permission denied to spawn child session  \n",
      }),
      [makeSubagent()],
    );

    expect(parsed.status).toBe("failed");
    expect(parsed.error).toBe("MCP error: permission denied to spawn child session");
    expect(parsed.summary).toBeNull();
  });

  it("preserves non-JSON plain text output as summary when tool did not fail", () => {
    const parsed = parseSubagentDelegation(
      makeTool({
        status: "completed",
        output: "  Delegation finished with plain text output  ",
      }),
      [makeSubagent()],
    );

    expect(parsed.status).toBe("completed");
    expect(parsed.summary).toBe("Delegation finished with plain text output");
    expect(parsed.error).toBeNull();
  });

  it("does not stick in running state when child session is missing, archived, or idle/null", () => {
    const baseParsed = {
      childSessionId: "child-1",
      status: "running" as const,
      error: null,
    };

    expect(
      resolveEffectiveSubagentStatus({
        toolStatus: "completed",
        parsed: baseParsed,
        childSession: null,
        childRunning: false,
      }),
    ).toBe("completed");

    expect(
      resolveEffectiveSubagentStatus({
        toolStatus: "completed",
        parsed: { ...baseParsed, error: "Worktree launch failed" },
        childSession: null,
        childRunning: false,
      }),
    ).toBe("failed");

    expect(
      resolveEffectiveSubagentStatus({
        toolStatus: "completed",
        parsed: baseParsed,
        childSession: { workerStatus: null, archived: false } as Pick<
          Session,
          "workerStatus" | "archived"
        >,
        childRunning: false,
      }),
    ).toBe("completed");

    expect(
      resolveEffectiveSubagentStatus({
        toolStatus: "completed",
        parsed: baseParsed,
        childSession: { workerStatus: "idle", archived: false },
        childRunning: false,
      }),
    ).toBe("completed");

    expect(
      resolveEffectiveSubagentStatus({
        toolStatus: "completed",
        parsed: baseParsed,
        childSession: { workerStatus: "running", archived: true },
        childRunning: false,
      }),
    ).toBe("completed");
  });

  it("stays running while child is actively running or tool call is still in progress", () => {
    const baseParsed = {
      childSessionId: "child-1",
      status: "running" as const,
      error: null,
    };

    expect(
      resolveEffectiveSubagentStatus({
        toolStatus: "completed",
        parsed: baseParsed,
        childSession: null,
        childRunning: true,
      }),
    ).toBe("running");

    expect(
      resolveEffectiveSubagentStatus({
        toolStatus: "completed",
        parsed: baseParsed,
        childSession: { workerStatus: "running", archived: false },
        childRunning: false,
      }),
    ).toBe("running");

    expect(
      resolveEffectiveSubagentStatus({
        toolStatus: "in_progress",
        parsed: baseParsed,
        childSession: null,
        childRunning: false,
      }),
    ).toBe("running");
  });
});

describe("SubagentsSection slug helpers", () => {
  it("normalizes and constrains slugs to [a-z0-9_-] compatible with @agent and Task mentions", () => {
    expect(normalizeSubagentSlug("Security Auditor")).toBe("security-auditor");
    expect(normalizeSubagentSlug("  My_Agent 2.0!!  ")).toBe("my_agent-2-0");
    expect(normalizeSubagentSlug("---")).toBe("");
    expect(normalizeSubagentSlug("中文名称")).toBe("");
    expect(sanitizeSubagentSlugInput("My_Slug-1!@# 中文")).toBe("my_slug-1");

    const slug = normalizeSubagentSlug("Code Reviewer");
    const sub = makeSubagent({ slug, name: "Code Reviewer" });
    expect(extractInlineSubagentMention(`@agent:${slug} review this`, [sub], [])?.slug).toBe(slug);
    expect(extractInlineSubagentMention(`Task(${slug}) review this`, [sub], [])?.slug).toBe(slug);
  });

  it("generates random valid duplicate slugs without millisecond collisions", () => {
    const slugs = new Set(Array.from({ length: 20 }, () => createDuplicateSlug("Code Reviewer")));
    expect(slugs.size).toBe(20);
    for (const slug of slugs) {
      expect(slug).toMatch(/^code-reviewer-custom-[a-z0-9]{6}$/);
    }
  });

  it("parses internal delegated task wake-up messages into compact summaries", () => {
    const wakeup = parseDelegatedWakeupMessage(
      "[DELEGATED TASKS SETTLED — 2 completed]\nThe delegated child session(s) you launched have finished.\n\n### 代码探索者 (梳理架构) — status: completed [taskId=t1]\nDone\n\n### 代码审查员 (只读审查) — status: completed [taskId=t2]\nLGTM",
    );
    expect(wakeup).not.toBeNull();
    expect(wakeup?.count).toBe(2);
    expect(wakeup?.titles).toEqual(["代码探索者 (梳理架构)", "代码审查员 (只读审查)"]);
    expect(parseDelegatedWakeupMessage("Normal user prompt")).toBeNull();
  });

  it("enforces subagent tool allowlists at runtime (denies Bash/Edit for read-only reviewers, auto-allows Read)", () => {
    const readOnlyTools = ["Read", "Glob", "Grep"];
    expect(evaluateSubagentToolPolicy("execute", "rm -rf /tmp/x", readOnlyTools)?.decision).toBe(
      "deny",
    );
    expect(evaluateSubagentToolPolicy("edit", "edit_file foo.ts", readOnlyTools)?.decision).toBe(
      "deny",
    );
    expect(evaluateSubagentToolPolicy("read", "read_file foo.ts", readOnlyTools)?.decision).toBe(
      "allow",
    );
    expect(
      evaluateSubagentToolPolicy("execute", "pnpm test", ["Read", "Glob", "Grep", "Bash"]),
    ).toBeNull();
  });

  it("deduplicates enabled subagents by slug using project > global > builtin precedence", () => {
    const deduped = dedupeSubagentsByScope([
      makeSubagent({
        id: "builtin:explorer",
        slug: "explorer",
        name: "Built-in Explorer",
        scope: "builtin",
      }),
      makeSubagent({
        id: "fs:global:explorer",
        slug: "explorer",
        name: "Global Explorer",
        scope: "global",
      }),
      makeSubagent({
        id: "builtin:code-reviewer",
        slug: "code-reviewer",
        name: "Built-in Reviewer",
        scope: "builtin",
      }),
      makeSubagent({
        id: "fs:project:code-reviewer",
        slug: "code-reviewer",
        name: "Project Reviewer",
        scope: "project",
      }),
      makeSubagent({
        id: "fs:global:disabled",
        slug: "disabled-one",
        enabled: false,
        scope: "global",
      }),
    ]);

    expect(deduped.map((s) => `${s.slug}:${s.id}`)).toEqual([
      "explorer:fs:global:explorer",
      "code-reviewer:fs:project:code-reviewer",
    ]);
  });

  it("extracts structured worker inspector summary, changed files, steps, and isolated task prompt", () => {
    const turns: Turn[] = [
      {
        id: "t1",
        sessionId: "w1",
        seq: 1,
        status: "completed",
        startedAt: 1_000,
        endedAt: 16_000,
        inputTokens: 800,
        outputTokens: 200,
        thinkingTokens: 100,
        preTreeOid: null,
        postTreeOid: null,
      },
    ];
    const blocks: TranscriptBlock[] = [
      {
        id: "u1",
        sessionId: "w1",
        turnId: "t1",
        seq: 1,
        role: "user",
        kind: "text",
        payload: { text: "Refactor WorkersTab and fix duplicate chips" },
        createdAt: 1_000,
      },
      {
        id: "tc1",
        sessionId: "w1",
        turnId: "t1",
        seq: 2,
        role: "assistant",
        kind: "tool_call",
        payload: {
          toolCallId: "call-1",
          title: "Edit apps/desktop/src/features/work-panel/WorkersTab.tsx",
          kind: "edit",
          status: "completed",
          changedPaths: ["D:/repo/apps/desktop/src/features/work-panel/WorkersTab.tsx"],
        },
        createdAt: 2_000,
      },
      {
        id: "a1",
        sessionId: "w1",
        turnId: "t1",
        seq: 3,
        role: "assistant",
        kind: "text",
        payload: {
          text: 'Completed UI refactor. <!-- FOLLOW_UPS: ["next"] -->',
        },
        createdAt: 15_000,
      },
    ];

    const data = extractWorkerInspectorData({
      worker: {
        workerTask: "Refactor WorkersTab and fix duplicate chips",
        workerSummary: null,
      },
      blocks,
      turns,
      liveTools: [],
      streamText: "",
      isRunning: false,
      projectPath: "D:/repo",
    });

    expect(data.summaryText).toBe("Completed UI refactor.");
    expect(data.taskPrompt).toBe("Refactor WorkersTab and fix duplicate chips");
    expect(data.changedFiles).toEqual(["apps/desktop/src/features/work-panel/WorkersTab.tsx"]);
    expect(data.steps).toHaveLength(1);
    expect(data.steps[0]?.category).toBe("edit");
    expect(data.totalTokens).toBe(1_100);
    expect(data.durationMs).toBe(15_000);
  });
});
