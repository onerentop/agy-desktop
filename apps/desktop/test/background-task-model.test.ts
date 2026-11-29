import type { BackgroundTaskSummary, Session, TranscriptBlock } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  buildUnifiedBackgroundTasks,
  extractCommandText,
} from "../src/features/composer/backgroundTaskModel.ts";
import type { LiveToolCall } from "../src/stores/appStore.ts";

describe("backgroundTaskModel", () => {
  it("extracts shell command strings from rawInput before falling back to title", () => {
    expect(
      extractCommandText("Run command", { CommandLine: "pnpm --filter @agy-desktop/desktop test" }),
    ).toBe("pnpm --filter @agy-desktop/desktop test");
    expect(extractCommandText("Run shell", { command: "git status --short" })).toBe(
      "git status --short",
    );
    expect(extractCommandText("npm run build", {})).toBe("npm run build");
  });

  it("merges manual tasks, AI command calls, and workers with running items prioritized first", () => {
    const manualTasks: BackgroundTaskSummary[] = [
      {
        id: "m1",
        sessionId: "s1",
        cwd: "D:/repo",
        command: "pnpm dev",
        status: "running",
        exitCode: null,
        startedAt: 1000,
        endedAt: null,
        outputBytes: 120,
      },
    ];

    const blocks: TranscriptBlock[] = [
      {
        id: "b-read",
        sessionId: "s1",
        turnId: "t1",
        role: "assistant",
        kind: "tool_call",
        payload: { toolCallId: "tc-read", kind: "read", title: "read_file README.md" },
        seq: 1,
        createdAt: 100,
      },
      {
        id: "b-cmd",
        sessionId: "s1",
        turnId: "t1",
        role: "assistant",
        kind: "tool_call",
        payload: {
          toolCallId: "tc-build",
          kind: "execute",
          title: "Run build",
          rawInput: { CommandLine: "pnpm build", toolSummary: "Package build" },
          output: "built in 2.4s",
          status: "completed",
        },
        seq: 2,
        createdAt: 2000,
      },
    ];

    const streamingTools: LiveToolCall[] = [
      {
        toolCallId: "tc-live",
        kind: "execute",
        title: "Run tests",
        status: "in_progress",
        rawInput: { CommandLine: "vitest run", toolSummary: "Unit tests" },
        output: "Running 28 test files...",
      },
      // Duplicate of persisted tc-build with updated output should merge cleanly
      {
        toolCallId: "tc-build",
        kind: "execute",
        title: "Run build",
        status: "completed",
        rawInput: { CommandLine: "pnpm build" },
        output: "built in 2.4s (fresh)",
      },
    ];

    const workers = [
      {
        id: "w1",
        title: "UI Audit Worker",
        workerRole: "reviewer",
        workerStatus: "completed",
        createdAt: 1500,
        updatedAt: 3000,
      } as unknown as Session,
    ];

    const unified = buildUnifiedBackgroundTasks({
      manualTasks,
      streamingTools,
      blocks,
      workers,
      runningSessions: {},
    });

    // Should exclude non-execute read_file tool and deduplicate tc-build
    expect(unified).toHaveLength(4);
    // First two must be the two running items (streaming AI command + manual pnpm dev)
    expect(unified.slice(0, 2).every((t) => t.status === "running")).toBe(true);
    expect(unified.map((t) => t.id)).toContain("agent:tc-live");
    expect(unified.map((t) => t.id)).toContain("manual:m1");
    expect(unified.map((t) => t.id)).toContain("worker:w1");

    const buildEntry = unified.find((t) => t.id === "agent:tc-build");
    expect(buildEntry?.output).toBe("built in 2.4s (fresh)");
    expect(buildEntry?.subtitle).toBe("Package build");
  });
});
