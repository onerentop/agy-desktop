import type { BackgroundTaskSummary, Session } from "@agy-desktop/shared";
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

  it("includes only actively running manual tasks, AI commands, and workers", () => {
    const manualTasks: BackgroundTaskSummary[] = [
      {
        id: "m-running",
        sessionId: "s1",
        cwd: "D:/repo",
        command: "pnpm dev",
        status: "running",
        exitCode: null,
        startedAt: 1000,
        endedAt: null,
        outputBytes: 120,
      },
      {
        id: "m-done",
        sessionId: "s1",
        cwd: "D:/repo",
        command: "pnpm build",
        status: "completed",
        exitCode: 0,
        startedAt: 900,
        endedAt: 950,
        outputBytes: 60,
      },
    ];

    const streamingTools: LiveToolCall[] = [
      {
        toolCallId: "tc-read",
        kind: "read",
        title: "read_file README.md",
        status: "in_progress",
      },
      {
        toolCallId: "tc-live",
        kind: "execute",
        title: "Run tests",
        status: "in_progress",
        rawInput: { CommandLine: "vitest run", toolSummary: "Unit tests" },
        output: "Running 30 test files...",
      },
      {
        toolCallId: "tc-done",
        kind: "execute",
        title: "Run lint",
        status: "completed",
        rawInput: { CommandLine: "pnpm lint" },
      },
    ];

    const workers = [
      {
        id: "w-running",
        title: "Code Reviewer",
        workerRole: "reviewer",
        workerStatus: "running",
        createdAt: 1500,
        updatedAt: 3000,
      } as unknown as Session,
      {
        id: "w-done",
        title: "Finished Worker",
        workerRole: "explorer",
        workerStatus: "completed",
        createdAt: 1200,
        updatedAt: 2000,
      } as unknown as Session,
    ];

    const unified = buildUnifiedBackgroundTasks({
      manualTasks,
      streamingTools,
      workers,
      runningSessions: {},
    });

    // Only the 3 actively running tasks remain; finished/non-execute items are excluded
    expect(unified).toHaveLength(3);
    expect(unified.every((t) => t.status === "running")).toBe(true);
    expect(unified.map((t) => t.id)).toContain("agent:tc-live");
    expect(unified.map((t) => t.id)).toContain("manual:m-running");
    expect(unified.map((t) => t.id)).toContain("worker:w-running");
    expect(unified.find((t) => t.id === "agent:tc-live")?.subtitle).toBe("Unit tests");
  });
});
