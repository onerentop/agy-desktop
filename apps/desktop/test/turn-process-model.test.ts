import type { TranscriptBlock, Turn } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  extractUniqueRelativePaths,
  normalizeToolPath,
  projectTranscriptSegments,
  toProjectRelativePath,
} from "../src/features/chat/turnProcessModel.ts";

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
});
