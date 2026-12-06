import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import type {
  AppConfig,
  MemoryBotProfile,
  ScheduledRun,
  ScheduledTask,
  Session,
  TranscriptBlock,
} from "@agy-desktop/shared";
import {
  AppConfigSchema,
  MemoryBotProfileSchema,
  ScheduledTaskSchema,
  SessionSchema,
} from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";
import {
  dispatchMultiBotGroupPrompt,
  filterBuiltInMcpServersForBot,
  filterMcpServersForBot,
  filterSkillsForBot,
  resolveEffectiveBotSession,
  tryCreateBotWorktreeSession,
} from "../src/agentBridge/botTurnHelpers.ts";
import type { AgentBridge } from "../src/agentBridge.ts";
import type { RustHostClient } from "../src/hostClient.ts";
import { SchedulerService } from "../src/schedulerService.ts";

function createBot(
  overrides: Partial<MemoryBotProfile> & { id: string; name: string },
): MemoryBotProfile {
  return MemoryBotProfileSchema.parse(overrides);
}

function createConfig(bots: MemoryBotProfile[], locale = "zh-CN"): AppConfig {
  return AppConfigSchema.parse({
    locale,
    longTermMemory: {
      bots,
    },
  });
}

function createSession(overrides: Partial<Session> = {}): Session {
  return SessionSchema.parse({
    id: "session-1",
    projectId: null,
    title: "Test Session",
    acpSessionId: null,
    backendId: null,
    mode: "agent",
    permissionMode: "ask",
    modelId: null,
    thoughtLevel: null,
    pinned: false,
    archived: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  });
}

function createTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return ScheduledTaskSchema.parse({
    id: "task-routine-1",
    name: "每日架构巡检",
    projectId: null,
    botId: null,
    prompt: "检查今日提交并给出风险摘要",
    scheduleKind: "daily",
    intervalMinutes: null,
    timeOfDay: "09:00",
    weekdays: [],
    cronExpr: null,
    sessionMode: "agent",
    permissionMode: "auto",
    modelId: null,
    thoughtLevel: null,
    sessionStrategy: "new",
    boundSessionId: null,
    enabled: true,
    nextRunAt: null,
    lastRunAt: null,
    lastStatus: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  });
}

describe("Bot P0 & P1 server helpers and scheduler integration", () => {
  describe("resolveEffectiveBotSession", () => {
    const architectBot = createBot({
      id: "bot-arch",
      name: "技术架构师",
      backendId: "backend-claude",
      modelId: "claude-sonnet-4",
    });
    const reviewerBot = createBot({
      id: "bot-review",
      name: "代码评审员",
      backendId: "backend-codex",
      modelId: "gpt-5-codex",
    });
    const cfg = createConfig([architectBot, reviewerBot]);

    it("inherits Bot backendId and modelId when session has none", () => {
      const session = createSession({
        botId: architectBot.id,
        backendId: null,
        modelId: null,
      });

      const { effectiveSession, activeBot } = resolveEffectiveBotSession(session, cfg);
      expect(activeBot?.id).toBe(architectBot.id);
      expect(effectiveSession.botId).toBe(architectBot.id);
      expect(effectiveSession.backendId).toBe("backend-claude");
      expect(effectiveSession.modelId).toBe("claude-sonnet-4");
    });

    it("preserves explicit session modelId and backendId over Bot defaults", () => {
      const session = createSession({
        botId: architectBot.id,
        backendId: "backend-gemini",
        modelId: "gemini-2.5-pro",
      });

      const { effectiveSession, activeBot } = resolveEffectiveBotSession(session, cfg);
      expect(activeBot?.id).toBe(architectBot.id);
      expect(effectiveSession.backendId).toBe("backend-gemini");
      expect(effectiveSession.modelId).toBe("gemini-2.5-pro");
    });

    it("switches to speaking Bot modelId and backendId when overrideBotId is provided in group chat", () => {
      const groupSession = createSession({
        botId: architectBot.id,
        participantBotIds: [architectBot.id, reviewerBot.id],
        backendId: "backend-claude",
        modelId: "claude-sonnet-4",
      });

      const { effectiveSession, activeBot } = resolveEffectiveBotSession(
        groupSession,
        cfg,
        reviewerBot.id,
      );
      expect(activeBot?.id).toBe(reviewerBot.id);
      expect(effectiveSession.botId).toBe(reviewerBot.id);
      expect(effectiveSession.backendId).toBe("backend-codex");
      expect(effectiveSession.modelId).toBe("gpt-5-codex");
    });

    it("returns original session and null activeBot when no Bot matches", () => {
      const session = createSession({ botId: "non-existent", modelId: "custom-model" });
      const { effectiveSession, activeBot } = resolveEffectiveBotSession(session, cfg);
      expect(activeBot).toBeNull();
      expect(effectiveSession).toBe(session);
    });
  });

  describe("filterMcpServersForBot", () => {
    const servers: AcpMcpServerInput[] = [
      { name: "agy-browser", transport: "stdio", command: "node" },
      { name: "GitHub", transport: "http", url: "https://example.com/github" },
      { name: "postgres", transport: "stdio", command: "pg-mcp" },
      { name: "slack", transport: "sse", url: "https://example.com/slack" },
    ];

    it("allows all MCP servers when bot is null or enabledMcpServers is null", () => {
      expect(filterMcpServersForBot(servers, null).map((s) => s.name)).toEqual([
        "agy-browser",
        "GitHub",
        "postgres",
        "slack",
      ]);

      const unrestrictedBot = createBot({
        id: "bot-open",
        name: "开放助手",
        enabledMcpServers: null,
      });
      expect(filterMcpServersForBot(servers, unrestrictedBot).map((s) => s.name)).toEqual([
        "agy-browser",
        "GitHub",
        "postgres",
        "slack",
      ]);
    });

    it("keeps only allowlisted servers and always preserves builtin agy-browser", () => {
      const restrictedBot = createBot({
        id: "bot-strict",
        name: "受限助手",
        enabledMcpServers: ["  github ", "POSTGRES"],
      });
      expect(filterMcpServersForBot(servers, restrictedBot).map((s) => s.name)).toEqual([
        "agy-browser",
        "GitHub",
        "postgres",
      ]);

      const emptyAllowlistBot = createBot({
        id: "bot-minimal",
        name: "零外设助手",
        enabledMcpServers: [],
      });
      expect(filterMcpServersForBot(servers, emptyAllowlistBot).map((s) => s.name)).toEqual([
        "agy-browser",
      ]);
    });
  });

  describe("filterSkillsForBot", () => {
    const skills = [
      { name: "better-ui", path: "/skills/better-ui" },
      { name: "Trellis-Check", path: "/skills/trellis-check" },
      { name: "frontend-design", path: "/skills/frontend-design" },
    ];

    it("allows all skills when bot is null or enabledSkills is null", () => {
      expect(filterSkillsForBot(skills, null).map((s) => s.name)).toEqual([
        "better-ui",
        "Trellis-Check",
        "frontend-design",
      ]);

      const unrestrictedBot = createBot({
        id: "bot-all-skills",
        name: "全技能助手",
        enabledSkills: null,
      });
      expect(filterSkillsForBot(skills, unrestrictedBot).map((s) => s.name)).toEqual([
        "better-ui",
        "Trellis-Check",
        "frontend-design",
      ]);
    });

    it("filters skills case-insensitively using Bot allowlist", () => {
      const filteredBot = createBot({
        id: "bot-ui",
        name: "UI 专家",
        enabledSkills: ["  BETTER-UI ", "trellis-check"],
      });
      expect(filterSkillsForBot(skills, filteredBot).map((s) => s.name)).toEqual([
        "better-ui",
        "Trellis-Check",
      ]);
    });
  });

  describe("dispatchMultiBotGroupPrompt", () => {
    it("relays @all sequentially across 2 Bots and passes prior reply with skipUserMessageBlock", async () => {
      const botA = createBot({
        id: "bot-arch",
        name: "架构师",
        systemPrompt: "负责系统边界与扩展性评估",
      });
      const botB = createBot({
        id: "bot-qa",
        name: "测试专家",
        systemPrompt: "负责边界条件与回归风险评估",
      });
      const cfg = createConfig([botA, botB], "zh-CN");
      const session = createSession({
        id: "group-session-1",
        botId: botA.id,
        participantBotIds: [botA.id, botB.id],
      });

      const firstReplyText = "建议先拆分事件总线，避免调度层与存储层耦合。";
      const transcriptBlocks: TranscriptBlock[] = [
        {
          id: "blk-1",
          sessionId: session.id,
          turnId: "turn-1",
          role: "assistant",
          kind: "text",
          payload: { text: firstReplyText },
          seq: 1,
          createdAt: 10,
        },
      ];

      let capturedOnComplete:
        | ((res: { status: "completed" | "cancelled" | "error"; error?: string }) => void)
        | undefined;

      const executeTurn = vi.fn(
        async (
          _input: { sessionId: string; text: string },
          onComplete?: (res: {
            status: "completed" | "cancelled" | "error";
            error?: string;
          }) => void,
          _opts?: {
            overrideBotId?: string | null;
            skipUserMessageBlock?: boolean;
            extraPromptPrefix?: string;
          },
          _prefetchedSession?: Session,
        ) => {
          capturedOnComplete = onComplete;
          return { turnId: "turn-1" };
        },
      );

      const listTranscript = vi.fn(async (_sessionId: string) => transcriptBlocks);
      const getSession = vi.fn(async (_id: string) => session);
      const runTurnAndWait = vi.fn(
        async (
          _input: { sessionId: string; text: string },
          _opts?: {
            overrideBotId?: string | null;
            skipUserMessageBlock?: boolean;
            extraPromptPrefix?: string;
          },
        ) => ({
          turnId: "turn-2",
          status: "completed" as const,
        }),
      );

      const result = await dispatchMultiBotGroupPrompt({
        input: { sessionId: session.id, text: "@all 请评审新架构方案" },
        session,
        cfg,
        getSession,
        listTranscript,
        executeTurn,
        runTurnAndWait,
      });

      expect(result).toEqual({ turnId: "turn-1" });
      expect(executeTurn).toHaveBeenCalledTimes(1);
      const firstCallOpts = executeTurn.mock.calls[0]?.[2];
      expect(firstCallOpts?.overrideBotId).toBe(botA.id);
      expect(firstCallOpts?.skipUserMessageBlock).toBeUndefined();
      expect(firstCallOpts?.extraPromptPrefix).toContain(botA.name);
      expect(runTurnAndWait).not.toHaveBeenCalled();

      // Trigger completion of the first Bot turn to start the relay to Bot B
      capturedOnComplete?.({ status: "completed" });

      await vi.waitFor(() => {
        expect(runTurnAndWait).toHaveBeenCalledTimes(1);
      });

      expect(listTranscript).toHaveBeenCalledWith(session.id);
      expect(getSession).toHaveBeenCalledWith(session.id);
      const secondCallInput = runTurnAndWait.mock.calls[0]?.[0];
      const secondCallOpts = runTurnAndWait.mock.calls[0]?.[1];
      expect(secondCallInput).toEqual({
        sessionId: session.id,
        text: "@all 请评审新架构方案",
      });
      expect(secondCallOpts?.overrideBotId).toBe(botB.id);
      expect(secondCallOpts?.skipUserMessageBlock).toBe(true);
      expect(secondCallOpts?.extraPromptPrefix).toContain(botB.name);
      expect(secondCallOpts?.extraPromptPrefix).toContain(botA.name);
      expect(secondCallOpts?.extraPromptPrefix).toContain(firstReplyText);
    });
  });

  describe("SchedulerService Bot Routine integration", () => {
    it("creates a Routine session with botId, inherited backendId/modelId, and [Routine · <Bot名>] title", async () => {
      const boundBot = createBot({
        id: "bot-sentinel",
        name: "架构哨兵",
        backendId: "backend-claude",
        modelId: "claude-opus-4",
      });
      const task = createTask({
        id: "task-bot-1",
        name: "每日架构巡检",
        botId: boundBot.id,
        modelId: null,
        prompt: "巡检核心模块依赖变更",
      });
      const createdRun: ScheduledRun = {
        id: "run-1",
        taskId: task.id,
        sessionId: "routine-session-1",
        triggerKind: "manual",
        status: "running",
        errorCode: null,
        errorMessage: null,
        startedAt: 100,
        endedAt: null,
      };

      const hostCalls: Array<{ method: string; params: unknown }> = [];
      const mockHost = {
        call: vi.fn(async (method: string, params: unknown) => {
          hostCalls.push({ method, params });
          if (method === "schedule.get") return task;
          if (method === "session.create") {
            return createSession({
              id: "routine-session-1",
              botId: boundBot.id,
              backendId: boundBot.backendId,
              modelId: boundBot.modelId,
              title: `[Routine · ${boundBot.name}] ${task.name}`,
              isScheduled: true,
              scheduledTaskId: task.id,
            });
          }
          if (method === "schedule.createRun") return createdRun;
          if (method === "schedule.finishRun") return undefined;
          return null;
        }),
      };

      const mockAgent = {
        getConfig: vi.fn(async () => createConfig([boundBot])),
        runTurnAndWait: vi.fn(async () => ({
          turnId: "turn-routine-1",
          status: "completed" as const,
        })),
        cancelTurn: vi.fn(async () => {}),
      };

      const emitEvent = vi.fn();
      const scheduler = new SchedulerService({
        host: mockHost as unknown as RustHostClient,
        agent: mockAgent as unknown as AgentBridge,
        emitEvent,
      });

      const triggerResult = await scheduler.triggerTask(task.id, "manual");
      expect(triggerResult.ok).toBe(true);
      expect(triggerResult.run?.id).toBe("run-1");

      const sessionCreateCall = hostCalls.find((c) => c.method === "session.create");
      expect(sessionCreateCall).toBeDefined();
      expect(sessionCreateCall?.params).toMatchObject({
        botId: boundBot.id,
        backendId: "backend-claude",
        modelId: "claude-opus-4",
        title: `[Routine · ${boundBot.name}] ${task.name}`,
        isScheduled: true,
        scheduledTaskId: task.id,
      });

      await vi.waitFor(() => {
        expect(hostCalls.some((c) => c.method === "schedule.finishRun")).toBe(true);
      });

      expect(mockAgent.runTurnAndWait).toHaveBeenCalledWith(
        {
          sessionId: "routine-session-1",
          text: task.prompt,
        },
        expect.objectContaining({
          extraPromptPrefix: expect.stringContaining("NO_REPLY"),
        }),
      );
      const finishCall = hostCalls.find((c) => c.method === "schedule.finishRun");
      expect(finishCall?.params).toEqual({
        runId: "run-1",
        status: "completed",
      });
    });

    it("suppresses alerts on NO_REPLY heartbeat and dispatches proactive alerts on actionable summaries", async () => {
      const boundBot = createBot({ id: "bot-ops", name: "巡检官" });
      const task = createTask({
        id: "task-hb-1",
        name: "服务健康巡检",
        botId: boundBot.id,
        prompt: "检查服务健康状态",
      });

      const runWithReply = async (assistantReply: string) => {
        const hostCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
        const mockHost = {
          call: vi.fn(async (method: string, params: Record<string, unknown>) => {
            hostCalls.push({ method, params });
            if (method === "schedule.get") return task;
            if (method === "session.create") {
              return createSession({ id: "hb-session-1", botId: boundBot.id, isScheduled: true });
            }
            if (method === "schedule.createRun") {
              return {
                id: "hb-run-1",
                taskId: task.id,
                sessionId: "hb-session-1",
                triggerKind: "schedule",
                status: "running",
                errorCode: null,
                errorMessage: null,
                startedAt: 1,
                endedAt: null,
              } satisfies ScheduledRun;
            }
            if (method === "transcript.list") {
              return [
                {
                  id: "blk-hb",
                  sessionId: "hb-session-1",
                  turnId: "turn-hb",
                  role: "assistant",
                  kind: "text",
                  payload: { text: assistantReply },
                  seq: 1,
                  createdAt: 2,
                },
              ];
            }
            return {};
          }),
        };
        const mockAgent = {
          getConfig: vi.fn(async () => createConfig([boundBot])),
          runTurnAndWait: vi.fn(async () => ({ turnId: "turn-hb", status: "completed" as const })),
          cancelTurn: vi.fn(async () => {}),
        };
        const proactiveSpy = vi.fn();
        const scheduler = new SchedulerService({
          host: mockHost as unknown as RustHostClient,
          agent: mockAgent as unknown as AgentBridge,
          emitEvent: vi.fn(),
        });
        scheduler.setProactiveAlertHandler(proactiveSpy);
        await scheduler.triggerTask(task.id, "schedule");
        await vi.waitFor(() => {
          expect(hostCalls.some((c) => c.method === "schedule.finishRun")).toBe(true);
        });
        // Wait one microtask for post-finishRun alert dispatch
        await new Promise((r) => setTimeout(r, 10));
        return { hostCalls, proactiveSpy };
      };

      const silent = await runWithReply("NO_REPLY");
      expect(silent.hostCalls.some((c) => c.method === "notification.create")).toBe(false);
      expect(silent.proactiveSpy).not.toHaveBeenCalled();

      const actionable = await runWithReply(
        "检测到 3 个失败的 Hindsight retain 任务，请检查余额。",
      );
      expect(actionable.hostCalls.some((c) => c.method === "notification.create")).toBe(true);
      expect(actionable.proactiveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          botId: "bot-ops",
          botName: "巡检官",
          summary: expect.stringContaining("3 个失败"),
        }),
      );
    });
  });

  describe("Bot permission ceiling and built-in MCP isolation", () => {
    it("clamps session permissionMode down to Bot maxPermissionMode or read-only sandbox", () => {
      const strictBot = createBot({
        id: "bot-reader",
        name: "只读顾问",
        maxPermissionMode: "accept-edits",
        sandboxPolicy: "read-only",
        allowBuiltinMcp: false,
      });
      const cfg = createConfig([strictBot]);
      const session = createSession({
        botId: strictBot.id,
        permissionMode: "full-access",
      });
      const { effectiveSession } = resolveEffectiveBotSession(session, cfg);
      expect(effectiveSession.permissionMode).toBe("ask");

      const builtIn: AcpMcpServerInput[] = [{ name: "agy-browser", command: "node", args: [] }];
      expect(filterBuiltInMcpServersForBot(builtIn, strictBot)).toEqual([]);
      expect(
        filterBuiltInMcpServersForBot(
          builtIn,
          createBot({ id: "bot-open", name: "开放助手", allowBuiltinMcp: true }),
        ),
      ).toHaveLength(1);
    });

    it("provisions an isolated worktree session when Bot sandboxPolicy is 'worktree' and degrades gracefully for non-git repos", async () => {
      const wtBot = createBot({
        id: "bot-wt",
        name: "沙箱开发 Bot",
        sandboxPolicy: "worktree",
      });
      const createdWtSession = createSession({
        id: "wt-session-1",
        projectId: "proj-git",
        worktreePath: "/tmp/wt/bot-wt",
        worktreeBranch: "bot-wt-abcd",
      });

      const calls: Array<{ method: string; params: unknown }> = [];
      const mockHost = {
        call: vi.fn(async (method: string, params: unknown) => {
          calls.push({ method, params });
          if (method === "project.list") {
            return [
              { id: "proj-git", rootPath: "/repo/git" },
              { id: "proj-plain", rootPath: "/repo/plain" },
            ];
          }
          if (method === "worktree.probe") {
            const p = (params as { projectPath: string }).projectPath;
            return { isGitRepo: p === "/repo/git", canCreate: p === "/repo/git" };
          }
          if (method === "worktree.create") {
            return { session: createdWtSession, isDirty: false };
          }
          if (method === "session.update") {
            return { ...createdWtSession, botId: wtBot.id };
          }
          return null;
        }),
      };

      const onCreated = vi.fn();
      const wtRes = await tryCreateBotWorktreeSession({
        host: mockHost as unknown as RustHostClient,
        bot: wtBot,
        projectId: "proj-git",
        title: "Refactor Auth",
        onWorktreeCreated: onCreated,
      });
      expect(wtRes?.id).toBe("wt-session-1");
      expect(wtRes?.botId).toBe("bot-wt");
      expect(onCreated).toHaveBeenCalledWith({
        projectPath: "/repo/git",
        worktreePath: "/tmp/wt/bot-wt",
        branch: "bot-wt-abcd",
      });
      expect(calls.some((c) => c.method === "worktree.create")).toBe(true);

      // Non-git project gracefully returns null without calling worktree.create
      calls.length = 0;
      const plainRes = await tryCreateBotWorktreeSession({
        host: mockHost as unknown as RustHostClient,
        bot: wtBot,
        projectId: "proj-plain",
      });
      expect(plainRes).toBeNull();
      expect(calls.some((c) => c.method === "worktree.create")).toBe(false);
    });
  });
});
