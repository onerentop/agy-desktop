import type { TranscriptBlock, Turn } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { alignSegmentWindowStartToTurn } from "../src/features/chat/hooks/useChatScrollSync.ts";
import {
  buildProcessEntries,
  extractToolDiffSummary,
  extractUniqueRelativePaths,
  filterSupersededLiveBlocks,
  formatCompactToolLabel,
  isSubagentPlumbingTool,
  mergePersistedAndLiveProcessEntries,
  normalizeToolPath,
  projectTranscriptSegments,
  resolveProcessDisclosureState,
  splitPathForDisplay,
  toProjectRelativePath,
} from "../src/features/chat/turnProcessModel.ts";
import { computeTranscriptWindow } from "../src/lib/markdownStreaming.ts";

describe("Turn process presentation & deduplication", () => {
  it("normalizes Windows leading-slash and file:/// paths and deduplicates relative chips", () => {
    expect(normalizeToolPath("/E:/workspace/projects/account/README.md")).toBe(
      "E:/workspace/projects/account/README.md",
    );
    expect(normalizeToolPath("file:///E:/workspace/projects/account/README.md")).toBe(
      "E:/workspace/projects/account/README.md",
    );
    expect(
      toProjectRelativePath(
        "/E:/workspace/projects/account/src/account_pool/main.py",
        "E:\\workspace\\projects\\account",
      ),
    ).toBe("src/account_pool/main.py");

    const paths = extractUniqueRelativePaths(
      {
        changedPaths: ["/E:/workspace/projects/account/README.md", "README.md"],
        rawInput: { path: "E:\\workspace\\projects\\account\\README.md" },
      },
      "E:/workspace/projects/account",
    );
    expect(paths).toEqual(["README.md"]);
  });

  it("folds contiguous thinking/permission/tool blocks into one process segment, deduplicates raced reads, and batches consecutive reads", () => {
    const turn: Turn = {
      id: "turn-1",
      sessionId: "sess-1",
      status: "completed",
      startedAt: 1000,
      endedAt: 6000,
      inputTokens: 100,
      outputTokens: 50,
      thinkingTokens: 20,
      preTreeOid: null,
      postTreeOid: null,
    };

    const mkBlock = (
      id: string,
      role: TranscriptBlock["role"],
      kind: TranscriptBlock["kind"],
      payload: Record<string, unknown>,
    ): TranscriptBlock => ({
      id,
      sessionId: "sess-1",
      turnId: "turn-1",
      role,
      kind,
      payload,
      createdAt: 1000,
    });

    const blocks: TranscriptBlock[] = [
      mkBlock("b0", "user", "text", { text: "分析下这个项目" }),
      mkBlock("b1", "assistant", "thinking", { text: "Let me inspect the repository structure." }),
      mkBlock("b2", "assistant", "tool_call", {
        toolCallId: "tc-cmd",
        title: "Get-ChildItem -Force",
        kind: "execute",
        status: "in_progress",
      }),
      mkBlock("b3", "system", "permission", {
        toolTitle: "Get-ChildItem -Force",
        decision: "allow_session",
      }),
      // Simulate legacy raced duplicate rows for .env.example and main.py
      mkBlock("b4", "assistant", "tool_call", {
        toolCallId: "tc-env",
        title: "File .env.example",
        kind: "read",
        status: "in_progress",
        rawInput: { path: ".env.example" },
      }),
      mkBlock("b5", "assistant", "tool_call", {
        toolCallId: "tc-env",
        title: "File /E:/workspace/projects/account/.env.example",
        kind: "read",
        status: "completed",
        changedPaths: ["/E:/workspace/projects/account/.env.example", ".env.example"],
      }),
      mkBlock("b6", "assistant", "tool_call", {
        toolCallId: "tc-main-1",
        title: "File src/account_pool/main.py",
        kind: "read",
        status: "in_progress",
        rawInput: { path: "src/account_pool/main.py" },
      }),
      mkBlock("b7", "assistant", "tool_call", {
        toolCallId: "tc-main-2",
        title: "File /E:/workspace/projects/account/src/account_pool/main.py",
        kind: "read",
        status: "completed",
        changedPaths: ["/E:/workspace/projects/account/src/account_pool/main.py"],
      }),
      mkBlock("b8", "assistant", "text", { text: "这是一个账号池服务项目..." }),
    ];

    const segments = projectTranscriptSegments(blocks, {
      projectPath: "E:/workspace/projects/account",
      turnById: new Map([[turn.id, turn]]),
      showThinking: true,
    });

    // User prompt + ONE single TurnProcess segment + Assistant answer
    expect(segments).toHaveLength(3);
    expect(segments[0]?.type).toBe("block");
    expect(segments[1]?.type).toBe("process");
    expect(segments[2]?.type).toBe("block");

    if (segments[1]?.type === "process") {
      expect(segments[1].summary.readCount).toBe(2);
      expect(segments[1].summary.execCount).toBe(1);
      expect(segments[1].summary.thinkingCount).toBe(1);
      // Settled turn has 0 stuck running tools
      expect(segments[1].summary.runningCount).toBe(0);
      // Consecutive reads are grouped into a single tool_batch
      const readBatch = segments[1].entries.find((e) => e.kind === "tool_batch");
      expect(readBatch?.kind).toBe("tool_batch");
      if (readBatch?.kind === "tool_batch") {
        expect(readBatch.items.map((it) => it.displayLabel)).toEqual([
          ".env.example",
          "src/account_pool/main.py",
        ]);
      }
    }
  });

  it("preserves interleaved thinking -> tools -> thinking -> tools chronological order without merging across thinking boundaries", () => {
    const turn: Turn = {
      id: "turn-2",
      sessionId: "sess-1",
      status: "completed",
      startedAt: 1000,
      endedAt: 8000,
      inputTokens: 200,
      outputTokens: 80,
      thinkingTokens: 40,
      preTreeOid: null,
      postTreeOid: null,
    };

    const mkBlock = (
      id: string,
      role: TranscriptBlock["role"],
      kind: TranscriptBlock["kind"],
      payload: Record<string, unknown>,
    ): TranscriptBlock => ({
      id,
      sessionId: "sess-1",
      turnId: "turn-2",
      role,
      kind,
      payload,
      createdAt: 1000,
    });

    const blocks: TranscriptBlock[] = [
      mkBlock("u1", "user", "text", { text: "Fix image preview" }),
      mkBlock("th1", "assistant", "thinking", { text: "Step 1: inspect ChatPane and Composer." }),
      mkBlock("t1", "assistant", "tool_call", {
        toolCallId: "tc-1",
        title: "Read ChatPane.tsx",
        kind: "read",
        status: "completed",
        rawInput: { path: "src/ChatPane.tsx" },
      }),
      mkBlock("t2", "assistant", "tool_call", {
        toolCallId: "tc-2",
        title: "Read Composer.tsx",
        kind: "read",
        status: "completed",
        rawInput: { path: "src/Composer.tsx" },
      }),
      mkBlock("th2", "assistant", "thinking", {
        text: "Step 2: check ipc.ts and add ImageAttachmentThumb.",
      }),
      mkBlock("t3", "assistant", "tool_call", {
        toolCallId: "tc-3",
        title: "Read ipc.ts",
        kind: "read",
        status: "completed",
        rawInput: { path: "electron/ipc.ts" },
      }),
      mkBlock("t4", "assistant", "tool_call", {
        toolCallId: "tc-4",
        title: "Edit ChatPane.tsx",
        kind: "edit",
        status: "completed",
        rawInput: { path: "src/ChatPane.tsx" },
      }),
      mkBlock("th3", "assistant", "thinking", { text: "Step 3: run verification tests." }),
      mkBlock("t5", "assistant", "tool_call", {
        toolCallId: "tc-5",
        title: "pnpm test",
        kind: "execute",
        status: "completed",
      }),
      mkBlock("a1", "assistant", "text", { text: "Done." }),
    ];

    const segments = projectTranscriptSegments(blocks, {
      projectPath: null,
      turnById: new Map([[turn.id, turn]]),
      showThinking: true,
    });

    expect(segments).toHaveLength(3);
    const proc = segments[1];
    expect(proc?.type).toBe("process");
    if (proc?.type === "process") {
      expect(proc.summary.thinkingCount).toBe(3);
      expect(proc.summary.readCount).toBe(3);
      expect(proc.summary.editCount).toBe(1);
      expect(proc.summary.execCount).toBe(1);
      expect(proc.entries.map((e) => e.kind)).toEqual([
        "thinking",
        "tool_batch", // t1 + t2
        "thinking",
        "tool", // t3 (NOT merged with t1+t2 because th2 separates them!)
        "tool", // t4
        "thinking",
        "tool", // t5
      ]);
      expect(proc.entries[0]?.kind === "thinking" && proc.entries[0].text).toContain("Step 1");
      expect(proc.entries[2]?.kind === "thinking" && proc.entries[2].text).toContain("Step 2");
      expect(proc.entries[5]?.kind === "thinking" && proc.entries[5].text).toContain("Step 3");
    }
  });

  it("hoists trailing process blocks before the single assistant text block for legacy inverted turns", () => {
    const turn: Turn = {
      id: "turn-legacy",
      sessionId: "sess-1",
      status: "completed",
      startedAt: 1000,
      endedAt: 5000,
      inputTokens: 100,
      outputTokens: 50,
      thinkingTokens: 20,
      preTreeOid: null,
      postTreeOid: null,
    };
    const mkBlock = (
      id: string,
      role: TranscriptBlock["role"],
      kind: TranscriptBlock["kind"],
      payload: Record<string, unknown>,
    ): TranscriptBlock => ({
      id,
      sessionId: "sess-1",
      turnId: "turn-legacy",
      role,
      kind,
      payload,
      createdAt: 1000,
    });

    const blocks: TranscriptBlock[] = [
      mkBlock("u1", "user", "text", { text: "Check network" }),
      mkBlock("th1", "assistant", "thinking", { text: "Initial thought" }),
      mkBlock("a1", "assistant", "text", { text: "Final summary appended into early block" }),
      mkBlock("t1", "assistant", "tool_call", {
        toolCallId: "tc-1",
        title: "Read Info.plist",
        kind: "read",
        status: "completed",
        rawInput: { path: "Info.plist" },
      }),
      mkBlock("th2", "assistant", "thinking", { text: "Second thought after tool" }),
    ];

    const segments = projectTranscriptSegments(blocks, {
      projectPath: null,
      turnById: new Map([[turn.id, turn]]),
      showThinking: true,
    });

    expect(segments).toHaveLength(3);
    expect(segments[0]?.type).toBe("block");
    expect(segments[1]?.type).toBe("process");
    expect(segments[2]?.type).toBe("block");
    if (segments[1]?.type === "process") {
      expect(segments[1].summary.thinkingCount).toBe(2);
      expect(segments[1].summary.readCount).toBe(1);
    }
  });

  it("suppresses persisted process/text blocks of the active running turn when liveProcess is rendered", () => {
    const mk = (
      id: string,
      turnId: string,
      role: TranscriptBlock["role"],
      kind: TranscriptBlock["kind"],
    ): TranscriptBlock => ({
      id,
      sessionId: "s1",
      turnId,
      seq: 1,
      role,
      kind,
      payload: { text: id },
      createdAt: 1000,
    });

    const blocks: TranscriptBlock[] = [
      mk("u1", "t1", "user", "text"),
      mk("th1", "t1", "assistant", "thinking"),
      mk("tc1", "t1", "assistant", "tool_call"),
      mk("a1", "t1", "assistant", "text"),
      mk("u2", "t2", "user", "text"),
      mk("th2", "t2", "assistant", "thinking"),
      mk("tc2", "t2", "assistant", "tool_call"),
      mk("perm2", "t2", "system", "permission"),
      mk("a2", "t2", "assistant", "text"),
    ];

    const filtered = filterSupersededLiveBlocks(blocks, {
      activeRunningTurnId: "t2",
      hasLiveProcess: true,
      hasLiveText: false,
    });
    expect(filtered.map((b) => b.id)).toEqual(["u1", "th1", "tc1", "a1", "u2", "a2"]);

    const filteredAll = filterSupersededLiveBlocks(blocks, {
      activeRunningTurnId: "t2",
      hasLiveProcess: true,
      hasLiveText: true,
    });
    expect(filteredAll.map((b) => b.id)).toEqual(["u1", "th1", "tc1", "a1", "u2"]);

    // When live overlay is absent (e.g., after cold reload), persisted blocks remain intact
    const kept = filterSupersededLiveBlocks(blocks, {
      activeRunningTurnId: "t2",
      hasLiveProcess: false,
      hasLiveText: false,
    });
    expect(kept).toHaveLength(blocks.length);
  });

  it("merges persisted earlier steps with partial live stream without losing earlier steps or distinct completed reads", () => {
    const mk = (
      id: string,
      kind: TranscriptBlock["kind"],
      payload: Record<string, unknown>,
    ): TranscriptBlock => ({
      id,
      sessionId: "s1",
      turnId: "t-live",
      seq: 1,
      role: kind === "permission" ? "system" : "assistant",
      kind,
      payload,
      createdAt: 1000,
    });

    // Persisted DB already has earlier steps 1..3 + a permission record (e.g. before session switch/reload)
    const persisted: TranscriptBlock[] = [
      mk("p1", "thinking", { text: "Inspecting step 1" }),
      mk("p2", "tool_call", {
        toolCallId: "tc-1",
        title: "Read src/app.ts",
        kind: "read",
        status: "completed",
        rawInput: { path: "src/app.ts", StartLine: 1, EndLine: 200 },
      }),
      mk("p3", "tool_call", {
        toolCallId: "tc-2",
        title: "Read src/app.ts",
        kind: "read",
        status: "completed",
        rawInput: { path: "src/app.ts", StartLine: 201, EndLine: 400 },
      }),
      mk("p4", "permission", { toolTitle: "pnpm test", decision: "allow_once" }),
      mk("p5", "tool_call", {
        toolCallId: "tc-3",
        title: "pnpm test",
        kind: "execute",
        status: "in_progress",
      }),
    ];

    // Live in-memory timeline only caught the update to tc-3 and a brand new tc-4
    const liveTimeline = [
      {
        kind: "tool" as const,
        id: "live-tc-3",
        tool: {
          toolCallId: "tc-3",
          title: "pnpm test",
          kind: "execute",
          status: "completed" as const,
          output: "All tests passed",
        },
      },
      {
        kind: "tool" as const,
        id: "live-tc-4",
        tool: {
          toolCallId: "tc-4",
          title: "pnpm lint",
          kind: "execute",
          status: "in_progress" as const,
        },
      },
    ];

    const merged = mergePersistedAndLiveProcessEntries(persisted, "t-live", liveTimeline);
    const built = buildProcessEntries(merged, {
      projectPath: null,
      turnSettled: false,
      showThinking: true,
    });

    // Both distinct completed reads of src/app.ts (tc-1 and tc-2) are preserved!
    expect(built.summary.readCount).toBe(2);
    // tc-3 updated in place (not duplicated), tc-4 appended -> total 2 exec calls
    expect(built.summary.execCount).toBe(2);
    expect(built.summary.thinkingCount).toBe(1);
    expect(built.entries.some((e) => e.kind === "permission")).toBe(true);
    expect(built.summary.runningCount).toBe(1);
  });

  it("keeps process disclosure in working state when tools run after intermediate answer text", () => {
    // Regression: multi-step turns emit narration text before running later tools; the header
    // must remain "running" (never "completed") and stay expanded while any tool is running.
    expect(
      resolveProcessDisclosureState({
        isActive: true,
        hasAnswerText: true,
        runningToolCount: 1,
        autoCollapseThinking: true,
        thinkingCount: 2,
        hasSubagentDelegation: false,
      }),
    ).toEqual({ isWorking: true, defaultOpen: true });

    // Once all tools finish and the final answer is streaming, keep status running while allowing
    // auto-collapse to yield reading space.
    expect(
      resolveProcessDisclosureState({
        isActive: true,
        hasAnswerText: true,
        runningToolCount: 0,
        autoCollapseThinking: true,
        thinkingCount: 2,
        hasSubagentDelegation: false,
      }),
    ).toEqual({ isWorking: true, defaultOpen: false });

    // Settled turn with no running tools switches cleanly to completed and collapses.
    expect(
      resolveProcessDisclosureState({
        isActive: false,
        hasAnswerText: true,
        runningToolCount: 0,
        autoCollapseThinking: true,
        thinkingCount: 2,
        hasSubagentDelegation: false,
      }),
    ).toEqual({ isWorking: false, defaultOpen: false });

    // Defensive: even if isActive is false, any lingering running tool row prevents premature "completed".
    expect(
      resolveProcessDisclosureState({
        isActive: false,
        hasAnswerText: true,
        runningToolCount: 1,
        autoCollapseThinking: true,
        thinkingCount: 0,
        hasSubagentDelegation: false,
      }),
    ).toEqual({ isWorking: true, defaultOpen: true });
  });

  it("identifies subagent plumbing tools and humanizes deferred MCP tool_call labels", () => {
    expect(
      isSubagentPlumbingTool({
        title: "Run mcp_agy-browser_tool_call",
        rawInput: { name: "session_wait", arguments: { sessionId: "s-1" } },
      }),
    ).toBe(true);
    expect(
      isSubagentPlumbingTool({
        title: "session_wait",
        rawInput: { sessionIds: ["s-1", "s-2"] },
      }),
    ).toBe(true);
    expect(
      isSubagentPlumbingTool({
        title: "Run mcp_agy-browser_tool_call",
        rawInput: { name: "browser_snapshot", toolSummary: "Capture page snapshot" },
      }),
    ).toBe(false);

    expect(
      formatCompactToolLabel(
        {
          title: "Run mcp_agy-browser_tool_call",
          kind: "other",
          rawInput: { name: "browser_snapshot", toolSummary: "Capture page snapshot" },
        },
        "other",
        [],
        null,
      ),
    ).toBe("Capture page snapshot");
  });

  it("keeps pre-steer blocks anchored above steered guidance while overlaying only post-steer live blocks", () => {
    const mk = (
      id: string,
      role: TranscriptBlock["role"],
      kind: TranscriptBlock["kind"],
      payload: Record<string, unknown> = {},
    ): TranscriptBlock => ({
      id,
      sessionId: "s1",
      turnId: "t1",
      seq: 1,
      role,
      kind,
      payload,
      createdAt: 1000,
    });

    const blocks: TranscriptBlock[] = [
      mk("u1", "user", "text", { text: "Check token speed" }),
      mk("tc-pre", "assistant", "tool_call", {
        toolCallId: "tc-pre",
        title: "Read contextUsageMetrics.ts",
        kind: "read",
        status: "completed",
      }),
      mk("a-pre", "assistant", "text", { text: "Initial local findings." }),
      mk("u-steer", "user", "text", { text: "Search web too", steered: true }),
      mk("tc-post", "assistant", "tool_call", {
        toolCallId: "tc-post",
        title: "Web search",
        kind: "search",
        status: "in_progress",
      }),
      mk("a-post", "assistant", "text", { text: "Online review conclusions." }),
    ];

    // Pre-steer tool & text MUST stay visible above `u-steer`; only post-steer blocks are superseded.
    const visible = filterSupersededLiveBlocks(blocks, {
      activeRunningTurnId: "t1",
      hasLiveProcess: true,
      hasLiveText: true,
    });
    expect(visible.map((b) => b.id)).toEqual(["u1", "tc-pre", "a-pre", "u-steer"]);

    // Live process overlay merges only post-steer process entries, never pulling `tc-pre` below `u-steer`.
    const mergedLive = mergePersistedAndLiveProcessEntries(blocks, "t1", [
      {
        kind: "tool",
        id: "live-tc-post",
        tool: {
          toolCallId: "tc-post",
          title: "Web search",
          kind: "search",
          status: "completed",
        },
      },
    ]);
    expect(mergedLive.map((e) => (e.kind === "tool" ? e.tool.toolCallId : e.id))).toEqual([
      "tc-post",
    ]);
  });

  it("splits file paths for scannable display and extracts edit diff line counts", () => {
    expect(splitPathForDisplay("apps/desktop/src/features/chat/ChatPane.tsx")).toEqual({
      dir: "apps/desktop/src/features/chat/",
      file: "ChatPane.tsx",
    });
    expect(splitPathForDisplay("README.md")).toEqual({ dir: "", file: "README.md" });

    expect(
      extractToolDiffSummary({
        output: "Made 1 replacement in ChatPane.tsx starting at line 1507 (+0/-54 lines).",
      }),
    ).toEqual({ added: 0, removed: 54 });

    expect(
      extractToolDiffSummary({
        rawInput: {
          Target: "const a = 1;\nconst b = 2;\nconst c = 3;",
          Replacement: "const a = 1;\nconst b = 20;\nconst d = 4;\nconst c = 3;",
        },
      }),
    ).toEqual({ added: 2, removed: 1 });

    expect(
      extractToolDiffSummary({
        rawInput: {
          Content: "line1\nline2\nline3",
        },
      }),
    ).toEqual({ added: 3, removed: 0 });
  });

  it("marks pre-steer process segments as sealedBySteer so earlier segments stop spinning mid-turn", () => {
    const runningTurn: Turn = {
      id: "turn-steered-live",
      sessionId: "sess-1",
      status: "running",
      startedAt: 1000,
      endedAt: null,
      inputTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      preTreeOid: null,
      postTreeOid: null,
    };
    const mkBlock = (
      id: string,
      role: TranscriptBlock["role"],
      kind: TranscriptBlock["kind"],
      payload: Record<string, unknown>,
    ): TranscriptBlock => ({
      id,
      sessionId: "sess-1",
      turnId: runningTurn.id,
      role,
      kind,
      payload,
      createdAt: 1000,
    });

    const blocks: TranscriptBlock[] = [
      mkBlock("u1", "user", "text", { text: "Initial task" }),
      mkBlock("th1", "assistant", "thinking", { text: "Pre-steer thought" }),
      mkBlock("t1", "assistant", "tool_call", {
        toolCallId: "tc-pre",
        title: "Read a.ts",
        kind: "read",
        status: "in_progress",
      }),
      mkBlock("u2", "user", "text", { text: "Steered guidance", steered: true }),
      mkBlock("th2", "assistant", "thinking", { text: "Post-steer thought" }),
    ];

    const segments = projectTranscriptSegments(blocks, {
      projectPath: null,
      turnById: new Map([[runningTurn.id, runningTurn]]),
      showThinking: true,
    });

    const processSegments = segments.filter((s) => s.type === "process");
    expect(processSegments).toHaveLength(2);
    // Pre-steer process segment is sealed and settled (no spinning tools)
    expect(processSegments[0]?.sealedBySteer).toBe(true);
    expect(processSegments[0]?.summary.runningCount).toBe(0);
    // Post-steer process segment remains active (not sealed)
    expect(processSegments[1]?.sealedBySteer).toBeUndefined();
  });

  it("computes per-segment durations for multi-segment turns and deduplicates file counts across repeated normalized paths", () => {
    const turn: Turn = {
      id: "turn-multi",
      sessionId: "sess-1",
      status: "completed",
      startedAt: 1_000,
      endedAt: 763_000, // 12m 42s total turn duration
      inputTokens: 1000,
      outputTokens: 500,
      thinkingTokens: 100,
      preTreeOid: null,
      postTreeOid: null,
    };
    const mk = (
      id: string,
      role: TranscriptBlock["role"],
      kind: TranscriptBlock["kind"],
      createdAt: number,
      payload: Record<string, unknown>,
    ): TranscriptBlock => ({
      id,
      sessionId: "sess-1",
      turnId: turn.id,
      role,
      kind,
      payload,
      createdAt,
    });

    const blocks: TranscriptBlock[] = [
      mk("u1", "user", "text", 1_000, { text: "Fix bug" }),
      // Segment 1: repeated reads & edits on the same file with both `D:/...` and `/D:/...` variants
      mk("r1", "assistant", "tool_call", 2_000, {
        toolCallId: "tc-r1",
        title: "Read VisualRenderCard.tsx",
        kind: "read",
        status: "completed",
        changedPaths: ["D:/repo/src/VisualRenderCard.tsx", "/D:/repo/src/VisualRenderCard.tsx"],
      }),
      mk("r2", "assistant", "tool_call", 5_000, {
        toolCallId: "tc-r2",
        title: "Read VisualRenderCard.tsx again",
        kind: "read",
        status: "completed",
        rawInput: { Path: "D:\\repo\\src\\VisualRenderCard.tsx" },
      }),
      mk("r3", "assistant", "tool_call", 8_000, {
        toolCallId: "tc-r3",
        title: "Read ChatPane.tsx",
        kind: "read",
        status: "completed",
        rawInput: { Path: "D:/repo/src/ChatPane.tsx" },
      }),
      mk("e1", "assistant", "tool_call", 12_000, {
        toolCallId: "tc-e1",
        title: "Edit VisualRenderCard.tsx",
        kind: "edit",
        status: "completed",
        changedPaths: ["D:/repo/src/VisualRenderCard.tsx", "/D:/repo/src/VisualRenderCard.tsx"],
      }),
      mk("e2", "assistant", "tool_call", 18_000, {
        toolCallId: "tc-e2",
        title: "Edit VisualRenderCard.tsx second hunk",
        kind: "edit",
        status: "completed",
        changedPaths: ["/D:/repo/src/VisualRenderCard.tsx"],
      }),
      mk("a1", "assistant", "text", 22_000, { text: "Progress update 1" }),
      // Segment 2: a single command taking 30s
      mk("c1", "assistant", "tool_call", 30_000, {
        toolCallId: "tc-c1",
        title: "pnpm test",
        kind: "execute",
        status: "completed",
      }),
      mk("a2", "assistant", "text", 60_000, { text: "Progress update 2" }),
      // Segment 3: short thinking before final reply
      mk("th3", "assistant", "thinking", 760_000, { text: "Final wrap-up" }),
      mk("a3", "assistant", "text", 763_000, { text: "All done." }),
    ];

    const segments = projectTranscriptSegments(blocks, {
      projectPath: "D:/repo",
      turnById: new Map([[turn.id, turn]]),
      showThinking: true,
    });

    const procSegs = segments.filter((s) => s.type === "process");
    expect(procSegs).toHaveLength(3);

    // Segment 1: 3 read calls across 2 unique read files, 2 edit calls across 1 unique edited file; duration 20s (not 762s)
    expect(procSegs[0]?.summary.readCount).toBe(3);
    expect(procSegs[0]?.summary.readFileCount).toBe(2);
    expect(procSegs[0]?.summary.editCount).toBe(2);
    expect(procSegs[0]?.summary.editFileCount).toBe(1);
    expect(procSegs[0]?.startedAt).toBe(2_000);
    expect(procSegs[0]?.endedAt).toBe(22_000);

    // Segment 2: duration 30s (30_000 -> 60_000), not 762s
    expect(procSegs[1]?.summary.execCount).toBe(1);
    expect(procSegs[1]?.startedAt).toBe(30_000);
    expect(procSegs[1]?.endedAt).toBe(60_000);

    // Segment 3: duration 3s (760_000 -> 763_000), not 762s
    expect(procSegs[2]?.summary.thinkingCount).toBe(1);
    expect(procSegs[2]?.startedAt).toBe(760_000);
    expect(procSegs[2]?.endedAt).toBe(763_000);
  });

  it("aligns collapsed transcript window start to the beginning of a Turn so user prompts are never clipped", () => {
    const mk = (
      id: string,
      turnId: string,
      role: TranscriptBlock["role"],
      kind: TranscriptBlock["kind"],
      seq: number,
      payload: Record<string, unknown>,
    ): TranscriptBlock => ({
      id,
      sessionId: "s-win",
      turnId,
      seq,
      role,
      kind,
      payload,
      createdAt: seq * 1000,
    });

    const turns = new Map<string, Turn>([
      [
        "t1",
        {
          id: "t1",
          sessionId: "s-win",
          seq: 1,
          mode: "agent",
          status: "completed",
          startedAt: 1000,
          endedAt: 3000,
          inputTokens: 0,
          outputTokens: 0,
        },
      ],
      [
        "t2",
        {
          id: "t2",
          sessionId: "s-win",
          seq: 2,
          mode: "agent",
          status: "running",
          startedAt: 4000,
          endedAt: null,
          inputTokens: 0,
          outputTokens: 0,
        },
      ],
    ]);

    const blocks: TranscriptBlock[] = [
      mk("u1", "t1", "user", "text", 1, { text: "First question" }),
      mk("a1", "t1", "assistant", "text", 2, { text: "First answer" }),
      mk("u2", "t2", "user", "text", 3, { text: "Long running request" }),
      mk("p2", "t2", "assistant", "tool_call", 4, {
        toolCallId: "tc-a",
        title: "Read a.ts",
        kind: "read",
        status: "completed",
      }),
      mk("a2", "t2", "assistant", "text", 5, { text: "Working update" }),
    ];

    const segments = projectTranscriptSegments(blocks, {
      projectPath: null,
      turnById: turns,
      showThinking: true,
    });
    expect(segments).toHaveLength(5);

    // Asking for only 2 trailing segments would slice turn 2 at index 3 (dropping u2 at index 2).
    // Turn alignment must snap startIndex back to index 2 so u2 + p2 + a2 stay intact.
    const win = computeTranscriptWindow(segments, 2, null, alignSegmentWindowStartToTurn);
    expect(win.startIndex).toBe(2);
    expect(win.hiddenCount).toBe(2);
    expect(win.visibleSegments).toHaveLength(3);
    expect(win.visibleSegments[0]?.type).toBe("block");
    if (win.visibleSegments[0]?.type === "block") {
      expect(win.visibleSegments[0].block.id).toBe("u2");
    }
  });
});
