import { AppConfigSchema, type Session, type TranscriptBlock } from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";
import {
  buildToolFailureRecoveryPrompt,
  MAX_TURN_AUTO_RECOVERIES,
} from "../electron/main/agentBridge.ts";
import { SessionOrchestrationMcpService } from "../electron/main/sessionOrchestrationMcp.ts";

function makeSession(overrides: Partial<Session> & { id: string }): Session {
  const now = Date.now();
  return {
    projectId: "proj-1",
    title: `Session ${overrides.id}`,
    acpSessionId: null,
    mode: "plan",
    permissionMode: "auto",
    modelId: "gemini-4-neon",
    thoughtLevel: "high",
    pinned: false,
    archived: false,
    isScheduled: false,
    scheduledTaskId: null,
    worktreePath: null,
    worktreeBranch: null,
    worktreeBaseBranch: null,
    worktreeStatus: null,
    parentSessionId: null,
    workerRole: null,
    workerStatus: null,
    workerTask: null,
    workerSummary: null,
    importSource: null,
    importExternalId: null,
    fastMode: false,
    titleSource: "auto",
    customModeId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("tool denial & empty-reply auto-recovery", () => {
  it("returns null when there are no denials or failed tools", () => {
    expect(MAX_TURN_AUTO_RECOVERIES).toBeGreaterThanOrEqual(2);
    expect(
      buildToolFailureRecoveryPrompt({
        policyDeniedTools: [],
        userDeniedTools: [],
        failedTools: [],
        isPlanTurn: false,
        isWorkerSession: false,
        locale: "zh-CN",
      }),
    ).toBeNull();
  });

  it("builds a read-only Plan Mode continuation prompt when policy denies a tool", () => {
    const prompt = buildToolFailureRecoveryPrompt({
      policyDeniedTools: [
        {
          toolKey: "execute:compound:rg:abc123",
          toolTitle: "run_command",
          reason: "plan mode is read-only and blocks execute:compound:rg:abc123 until approved",
        },
      ],
      userDeniedTools: [],
      failedTools: [],
      isPlanTurn: true,
      isWorkerSession: false,
      locale: "zh-CN",
    });

    expect(prompt).not.toBeNull();
    expect(prompt).toContain("Plan Mode");
    expect(prompt).toContain("run_command");
    expect(prompt).toContain("请勿重试被禁止的写操作或受限命令");
    expect(prompt).toContain("read_file");
  });

  it("respects user denials without re-requesting the denied action", () => {
    const prompt = buildToolFailureRecoveryPrompt({
      policyDeniedTools: [],
      userDeniedTools: [{ toolKey: "execute:rm", toolTitle: "run_command" }],
      failedTools: [],
      isPlanTurn: false,
      isWorkerSession: false,
      locale: "en-US",
    });

    expect(prompt).not.toBeNull();
    expect(prompt).toContain("USER DENIED TOOL EXECUTION");
    expect(prompt).toContain("do NOT re-request the denied action");
  });

  it("recovers from failed/canceled tool batches when no assistant reply was emitted", () => {
    const prompt = buildToolFailureRecoveryPrompt({
      policyDeniedTools: [],
      userDeniedTools: [],
      failedTools: [
        { toolTitle: "run_command", output: "Tool execution was canceled" },
      ],
      isPlanTurn: false,
      isWorkerSession: true,
      locale: "zh-CN",
    });

    expect(prompt).not.toBeNull();
    expect(prompt).toContain("工具执行失败恢复");
    expect(prompt).toContain("Tool execution was canceled");
  });

  it("marks delegated child tasks as failed with diagnostics instead of silent completed/null summary", async () => {
    const sessions = new Map<string, Session>();
    const transcripts = new Map<string, TranscriptBlock[]>();
    const caller = makeSession({ id: "parent-plan", mode: "plan" });
    sessions.set(caller.id, caller);

    const svc = new SessionOrchestrationMcpService({
      getConfig: async () => AppConfigSchema.parse({}),
      getSession: async (id) => sessions.get(id) ?? null,
      listSessions: async () => [...sessions.values()],
      createSession: async (input) => {
        const s = makeSession({ id: "child-created", ...input });
        sessions.set(s.id, s);
        return s;
      },
      spawnWorkerSession: async (input) => {
        const child = makeSession({
          id: "child-explorer-1",
          parentSessionId: input.parentSessionId,
          workerRole: input.role,
          workerTask: input.task,
          mode: input.mode ?? "plan",
          permissionMode: input.permissionMode ?? "auto",
        });
        sessions.set(child.id, child);
        return child;
      },
      updateWorkerStatus: vi.fn().mockResolvedValue(undefined),
      listProjects: async () => [],
      listTranscript: async (sid) => transcripts.get(sid) ?? [],
      sendPrompt: vi.fn().mockResolvedValue({ turnId: "t-wake" }),
      runTurnAndWait: async ({ sessionId }) => {
        // Simulate an aborted child turn that only recorded a failed tool_call and no assistant text
        transcripts.set(sessionId, [
          {
            id: "b-1",
            sessionId,
            turnId: "turn-1",
            seq: 1,
            role: "assistant",
            kind: "tool_call",
            payload: {
              toolCallId: "tc-1",
              title: "run_command",
              kind: "execute",
              status: "failed",
              output: "user denied permission to run command",
            },
            createdAt: Date.now(),
          },
        ]);
        return { turnId: "turn-1", status: "completed" };
      },
      cancelTurn: vi.fn().mockResolvedValue(undefined),
      isSessionRunning: () => false,
      waitForSessionIdle: async () => ({ settled: true, status: "idle" }),
      emitEvent: vi.fn(),
    });

    const result = await svc.handleToolCall(
      "delegate_task",
      {
        task: "Inspect relay architecture",
        role: "explorer",
        mode: "wait",
      },
      caller.id,
    );

    const payload = JSON.parse(result.content[0]?.text ?? "{}") as {
      status?: string;
      summary?: string | null;
      error?: string | null;
    };
    expect(payload.status).toBe("failed");
    expect(payload.error).toContain("run_command");
    expect(payload.error).toContain("user denied permission");
    expect(payload.summary).toContain("run_command");
  });
});
