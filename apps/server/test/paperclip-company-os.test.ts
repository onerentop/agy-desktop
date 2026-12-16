import {
  AppConfigSchema,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type Session,
  type TeamTaskItem,
} from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";
import type { TurnAccumulator } from "../src/agent/types.ts";
import { wakeAssignedBotForTask } from "../src/agentBridge/botWakeupService.ts";
import {
  enforceBotMonthlyBudgetAndPause,
  recordTurnEnterpriseTelemetry,
} from "../src/agentBridge/turnEnterpriseHooks.ts";
import type { RustHostClient } from "../src/hostClient.ts";
import type { SessionOrchestrationDeps } from "../src/mcp/orchestrationHelpers.ts";
import {
  executeTeamTaskCreate,
  executeTeamTaskUpdate,
} from "../src/mcp/orchestrationTeamHandlers.ts";
import { SESSION_ORCHESTRATION_MCP_TOOLS } from "../src/mcp/orchestrationToolSchemas.ts";
import type { CostGuardrailService } from "../src/security/costGuardrailService.ts";
import { sharedTurnTaintTracker } from "../src/security/taintGuard.ts";
import { TeamCoordinationService } from "../src/teamCoordinationService.ts";

function makeBot(overrides: Partial<MemoryBotProfile>): MemoryBotProfile {
  return {
    ...DEFAULT_MEMORY_BOT_PROFILE,
    isDefault: false,
    ...overrides,
  };
}

function makeSession(overrides: Partial<Session>): Session {
  const now = Date.now();
  return {
    id: "sess-1",
    projectId: "proj-1",
    title: "Session",
    acpSessionId: null,
    backendId: "antigravity",
    mode: "agent",
    permissionMode: "auto",
    modelId: null,
    thoughtLevel: null,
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
    botId: null,
    participantBotIds: [],
    memoryPaused: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Paperclip Company OS — Goal Ancestry, Wake-on-Assignment, and Bot Monthly Budget", () => {
  it("traces Goal Ancestry and triggers Wake-on-Assignment on creation and dependency unlock", () => {
    const team = new TeamCoordinationService();
    const wakeEvents: Array<{ ids: string[]; trigger: "assigned" | "unlocked" }> = [];
    team.setTaskWakeupHandler((tasks, trigger) => {
      wakeEvents.push({ ids: tasks.map((t) => t.id), trigger });
    });

    const t1 = team.createTask({
      projectId: "proj-1",
      title: "Scan P0 bugs",
      goalSummary: "Ship zero-crash v2.0 release",
      assigneeBotId: "dev-bug-hunter",
      autoWakeOnAssign: true,
    });
    expect(t1.status).toBe("open");
    expect(wakeEvents).toEqual([{ ids: [t1.id], trigger: "assigned" }]);

    // Dependent ticket starts blocked and MUST NOT wake until t1 completes
    const t2 = team.createTask({
      projectId: "proj-1",
      title: "Fix P0 bugs",
      goalSummary: "Ship zero-crash v2.0 release",
      parentGoalId: t1.id,
      blockedBy: [t1.id],
      assigneeBotId: "dev-fullstack-fixer",
      autoWakeOnAssign: true,
    });
    expect(t2.status).toBe("blocked");
    expect(wakeEvents).toHaveLength(1);

    // Completing t1 automatically unlocks t2 and triggers an "unlocked" wake event
    team.updateTaskWithEffects({
      taskId: t1.id,
      status: "completed",
      notes: "Found null deref in auth.ts:42",
    });
    expect(wakeEvents).toHaveLength(2);
    expect(wakeEvents[1]).toEqual({ ids: [t2.id], trigger: "unlocked" });

    const chain = team.buildGoalAncestryChain(t2.id);
    expect(chain.ancestors).toHaveLength(1);
    expect(chain.ancestors[0]?.goalSummary).toBe("Ship zero-crash v2.0 release");
    expect(chain.completedDependencies).toHaveLength(1);
    expect(chain.completedDependencies[0]?.notes).toContain("auth.ts:42");
  });

  it("wakes assigned Bot with atomic checkout, Goal Ancestry + manager escalation, and blocks paused Bots", async () => {
    const team = new TeamCoordinationService();
    const arbiter = makeBot({
      id: "dev-arbiter",
      name: "研发决策官",
      roleTitle: "CTO",
      reportsToBotId: null,
      maxPermissionMode: "auto",
    });
    const fixer = makeBot({
      id: "dev-fixer",
      name: "全栈主程",
      roleTitle: "Principal Engineer",
      reportsToBotId: "dev-arbiter",
      maxPermissionMode: "auto",
    });
    const pausedBot = makeBot({
      id: "dev-paused",
      name: "已暂停专家",
      paused: true,
    });
    const cfg = AppConfigSchema.parse({
      locale: "zh-CN",
      longTermMemory: {
        ...DEFAULT_LONG_TERM_MEMORY_CONFIG,
        bots: [arbiter, fixer, pausedBot],
      },
    });

    const createdSessions: Session[] = [];
    const sentPrompts: Array<{ sessionId: string; text: string }> = [];
    const fakeHost = {
      call: async (method: string, params: Record<string, unknown>) => {
        if (method === "session.list") return createdSessions;
        if (method === "session.create") {
          const s = makeSession({
            id: `sess-${createdSessions.length + 1}`,
            projectId: (params.projectId as string | null) ?? null,
            title: String(params.title ?? "Bot"),
            botId: String(params.botId ?? ""),
          });
          createdSessions.push(s);
          return s;
        }
        return null;
      },
    } as unknown as RustHostClient;

    const task: TeamTaskItem = team.createTask({
      projectId: "proj-1",
      title: "Fix memory leak",
      goalSummary: "Keep RSS below 250MB",
      files: ["src/leak.ts"],
      assigneeBotId: fixer.id,
      autoWakeOnAssign: true,
    });

    const res = await wakeAssignedBotForTask(
      {
        host: fakeHost,
        teamCoordination: team,
        getConfig: async () => cfg,
        sendPrompt: async (p) => {
          sentPrompts.push(p);
          return { turnId: "turn-wake-1" };
        },
      },
      { task, trigger: "assigned" },
    );

    expect(res.ok).toBe(true);
    expect(sentPrompts).toHaveLength(1);
    expect(sentPrompts[0]?.text).toContain("Keep RSS below 250MB");
    expect(sentPrompts[0]?.text).toContain("研发决策官");
    // Ticket was atomically claimed & moved to in_progress
    const snap = team.getSnapshot("proj-1");
    expect(snap.tasks[0]?.status).toBe("in_progress");
    expect(snap.fileClaims.some((c) => c.filePath === "src/leak.ts")).toBe(true);

    // Paused Bot must NOT be woken
    const pausedTask = team.createTask({
      projectId: "proj-1",
      title: "Paused task",
      assigneeBotId: pausedBot.id,
      autoWakeOnAssign: true,
    });
    const pausedRes = await wakeAssignedBotForTask(
      {
        host: fakeHost,
        teamCoordination: team,
        getConfig: async () => cfg,
        sendPrompt: async () => ({ turnId: "never" }),
      },
      { task: pausedTask, trigger: "assigned" },
    );
    expect(pausedRes.ok).toBe(false);
    expect(pausedRes.reason).toContain("已暂停");
  });

  it("enforces per-Bot monthly budget with 80% soft warning and 100% auto-pause circuit breaker", async () => {
    const bot = makeBot({
      id: "budget-bot",
      name: "预算受控主程",
      monthlyBudgetUsd: 10,
      paused: false,
    });
    const cfg = AppConfigSchema.parse({
      longTermMemory: {
        ...DEFAULT_LONG_TERM_MEMORY_CONFIG,
        bots: [bot],
      },
    });

    const notifications: Array<{ title: string; body: string }> = [];
    let currentDbSpent = 8.5; // 85% -> soft warning
    const fakeHost = {
      call: async (method: string, params: Record<string, unknown>) => {
        if (method === "stats.tokenUsage") {
          return {
            byBot: [{ botId: bot.id, estimatedCostUsd: currentDbSpent }],
          };
        }
        if (method === "notification.create") {
          notifications.push({
            title: String(params.title ?? ""),
            body: String(params.body ?? ""),
          });
        }
        return null;
      },
    } as unknown as RustHostClient;

    const updateConfig = vi.fn(async () => {});

    // 1. At 85% -> allows turn & emits soft warning notification
    const warnRes = await enforceBotMonthlyBudgetAndPause({
      activeBot: bot,
      cfg,
      host: fakeHost,
      sessionId: "sess-budget",
      updateConfig,
      nowMs: 1_780_000_000_000,
    });
    expect(warnRes.status).toBe("soft_warn");
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.title).toContain("80%");
    expect(updateConfig).not.toHaveBeenCalled();

    // 2. At 105% -> auto-pauses Bot in config and throws hard circuit breaker error
    currentDbSpent = 10.5;
    await expect(
      enforceBotMonthlyBudgetAndPause({
        activeBot: bot,
        cfg,
        host: fakeHost,
        sessionId: "sess-budget",
        updateConfig,
        nowMs: 1_780_000_010_000,
      }),
    ).rejects.toThrow(/月度预算上限|自动暂停/);
    expect(updateConfig).toHaveBeenCalledTimes(1);
    const patchArg = updateConfig.mock.calls[0]?.[0] as {
      longTermMemory?: { bots: MemoryBotProfile[] };
    };
    expect(patchArg.longTermMemory?.bots.find((b) => b.id === bot.id)?.paused).toBe(true);

    // 3. Once paused, rejects immediately without querying stats
    await expect(
      enforceBotMonthlyBudgetAndPause({
        activeBot: { ...bot, paused: true },
        cfg,
        host: fakeHost,
        sessionId: "sess-budget",
      }),
    ).rejects.toThrow(/暂停状态/);
  });
});

describe("Paperclip Company OS — regression: wake rollback, session race, unlock wake, billing", () => {
  function makeWakeEnv(options: { bots: MemoryBotProfile[]; createDelayMs?: number }) {
    const cfg = AppConfigSchema.parse({
      locale: "zh-CN",
      longTermMemory: { ...DEFAULT_LONG_TERM_MEMORY_CONFIG, bots: options.bots },
    });
    const createdSessions: Session[] = [];
    const createParams: Array<Record<string, unknown>> = [];
    const host = {
      call: async (method: string, params: Record<string, unknown>) => {
        if (method === "session.list") return [...createdSessions];
        if (method === "session.create") {
          createParams.push(params);
          if (options.createDelayMs) {
            await new Promise((r) => setTimeout(r, options.createDelayMs));
          }
          const s = makeSession({
            id: `sess-${createdSessions.length + 1}`,
            projectId: (params.projectId as string | null) ?? null,
            title: String(params.title ?? "Bot"),
            botId: String(params.botId ?? ""),
          });
          createdSessions.push(s);
          return s;
        }
        return null;
      },
    } as unknown as RustHostClient;
    return { cfg, host, createdSessions, createParams };
  }

  it("rolls back the atomic checkout and file locks when sendPrompt fails", async () => {
    const team = new TeamCoordinationService();
    const fixer = makeBot({ id: "fx", name: "Fixer", maxPermissionMode: "auto" });
    const env = makeWakeEnv({ bots: [fixer] });
    const task = team.createTask({
      projectId: "proj-1",
      title: "Fix leak",
      files: ["src/leak.ts"],
      assigneeBotId: fixer.id,
      autoWakeOnAssign: true,
    });

    const res = await wakeAssignedBotForTask(
      {
        host: env.host,
        teamCoordination: team,
        getConfig: async () => env.cfg,
        sendPrompt: async () => {
          throw new Error("Bot budget breaker tripped");
        },
      },
      { task, trigger: "assigned" },
    );

    expect(res.ok).toBe(false);
    expect(res.reason).toContain("budget breaker");
    const snap = team.getSnapshot("proj-1");
    expect(snap.tasks[0]?.status).toBe("open");
    expect(snap.tasks[0]?.ownerSessionId).toBeNull();
    expect(snap.fileClaims).toEqual([]);
    expect(snap.tasks[0]?.lastWakeError).toContain("budget breaker");
  });

  it("creates only one execution session when several tickets wake the same Bot concurrently", async () => {
    const team = new TeamCoordinationService();
    const fixer = makeBot({ id: "fx", name: "Fixer", maxPermissionMode: "auto" });
    const env = makeWakeEnv({ bots: [fixer], createDelayMs: 15 });
    const t1 = team.createTask({ projectId: "proj-1", title: "T1", assigneeBotId: fixer.id });
    const t2 = team.createTask({ projectId: "proj-1", title: "T2", assigneeBotId: fixer.id });
    const deps = {
      host: env.host,
      teamCoordination: team,
      getConfig: async () => env.cfg,
      sendPrompt: async () => ({ turnId: "turn-x" }),
    };

    const [r1, r2] = await Promise.all([
      wakeAssignedBotForTask(deps, { task: t1, trigger: "assigned" }),
      wakeAssignedBotForTask(deps, { task: t2, trigger: "assigned" }),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(env.createdSessions).toHaveLength(1);
    expect(r1.sessionId).toBe(r2.sessionId);
  });

  it("caps wake sessions of unbound (global) tickets at accept-edits but keeps auto inside a project", async () => {
    const fixer = makeBot({ id: "fx", name: "Fixer", maxPermissionMode: "auto" });

    const globalEnv = makeWakeEnv({ bots: [fixer] });
    const globalTeam = new TeamCoordinationService();
    const globalTask = globalTeam.createTask({
      projectId: null,
      title: "Global ticket",
      assigneeBotId: fixer.id,
    });
    await wakeAssignedBotForTask(
      {
        host: globalEnv.host,
        teamCoordination: globalTeam,
        getConfig: async () => globalEnv.cfg,
        sendPrompt: async () => ({ turnId: "t" }),
      },
      { task: globalTask, trigger: "assigned" },
    );
    expect(globalEnv.createParams[0]?.permissionMode).toBe("accept-edits");

    const projEnv = makeWakeEnv({ bots: [fixer] });
    const projTeam = new TeamCoordinationService();
    const projTask = projTeam.createTask({
      projectId: "proj-1",
      title: "Project ticket",
      assigneeBotId: fixer.id,
    });
    await wakeAssignedBotForTask(
      {
        host: projEnv.host,
        teamCoordination: projTeam,
        getConfig: async () => projEnv.cfg,
        sendPrompt: async () => ({ turnId: "t" }),
      },
      { task: projTask, trigger: "assigned" },
    );
    expect(projEnv.createParams[0]?.permissionMode).toBe("auto");
  });

  it("wakes the assignee when deleting or clearing the last blocker unlocks a ticket", () => {
    const team = new TeamCoordinationService();
    const events: Array<{ ids: string[]; trigger: string }> = [];
    team.setTaskWakeupHandler((tasks, trigger) => {
      events.push({ ids: tasks.map((t) => t.id), trigger });
    });

    const blocker = team.createTask({ projectId: "p", title: "Blocker" });
    const dependent = team.createTask({
      projectId: "p",
      title: "Dependent",
      blockedBy: [blocker.id],
      assigneeBotId: "dev-fixer",
      autoWakeOnAssign: true,
    });
    expect(dependent.status).toBe("blocked");
    expect(events).toEqual([]);

    expect(team.deleteTask(blocker.id)).toBe(true);
    expect(events).toEqual([{ ids: [dependent.id], trigger: "unlocked" }]);
    expect(team.getSnapshot("p").tasks.find((t) => t.id === dependent.id)?.status).toBe("open");

    events.length = 0;
    const blocker2 = team.createTask({ projectId: "p", title: "Blocker 2" });
    const dependent2 = team.createTask({
      projectId: "p",
      title: "Dependent 2",
      blockedBy: [blocker2.id],
      assigneeBotId: "dev-fixer",
      autoWakeOnAssign: true,
    });
    const { task: cleared } = team.updateTaskWithEffects({
      taskId: dependent2.id,
      blockedBy: [],
    });
    expect(cleared.status).toBe("open");
    expect(events).toEqual([{ ids: [dependent2.id], trigger: "unlocked" }]);
  });

  it("bills plain single-Bot turns to the active Bot in the live cost guardrail", () => {
    const recorded: Array<{ botId?: string | null; costUsd: number }> = [];
    const guardrail = {
      recordUsage: (input: { botId?: string | null; costUsd: number }) => recorded.push(input),
    } as unknown as CostGuardrailService;

    const baseAcc = {
      sessionId: "sess-solo",
      modelId: null,
      startedAt: 1_700_000_000_000,
      accumulatedActiveDecodeMs: 0,
      activeDecodeMs: 0,
    };
    const common = {
      costGuardrail: guardrail,
      otelExporter: null,
      cfg: null,
      status: "completed" as const,
      stopReason: "end_turn",
      inputTokens: 1000,
      outputTokens: 500,
      cachedReadTokens: 0,
    };

    recordTurnEnterpriseTelemetry({
      ...common,
      acc: {
        ...baseAcc,
        speakerBotId: null,
        billingBotId: "solo-bot",
      } as unknown as TurnAccumulator,
    });
    recordTurnEnterpriseTelemetry({
      ...common,
      acc: {
        ...baseAcc,
        speakerBotId: "group-speaker",
        billingBotId: "group-speaker",
      } as unknown as TurnAccumulator,
    });

    expect(recorded.map((r) => r.botId)).toEqual(["solo-bot", "group-speaker"]);
    expect(recorded.every((r) => r.costUsd > 0)).toBe(true);
  });

  it("exposes Goal Ancestry and Wake-on-Assignment fields in MCP team task schemas", () => {
    for (const toolName of ["team_task_create", "team_task_update"]) {
      const tool = SESSION_ORCHESTRATION_MCP_TOOLS.find((t) => t.name === toolName);
      const props = (tool?.inputSchema.properties ?? {}) as Record<string, unknown>;
      for (const field of ["goalSummary", "parentGoalId", "assigneeBotId", "autoWakeOnAssign"]) {
        expect(Object.keys(props), `${toolName}.${field}`).toContain(field);
      }
    }
  });

  it("wakes a ticket only once when one update both clears its blockers and reassigns it", () => {
    const team = new TeamCoordinationService();
    const events: Array<{ ids: string[]; trigger: string }> = [];
    team.setTaskWakeupHandler((tasks, trigger) => {
      events.push({ ids: tasks.map((t) => t.id), trigger });
    });
    const blocker = team.createTask({ projectId: "p", title: "Blocker" });
    const blocked = team.createTask({
      projectId: "p",
      title: "Blocked",
      blockedBy: [blocker.id],
      assigneeBotId: "bot-a",
      autoWakeOnAssign: true,
    });

    team.updateTaskWithEffects({ taskId: blocked.id, blockedBy: [], assigneeBotId: "bot-b" });

    expect(events).toEqual([{ ids: [blocked.id], trigger: "assigned" }]);
  });

  it("blocks tainted sessions from assigning or auto-waking Bots via MCP team tools", async () => {
    const team = new TeamCoordinationService();
    const wakes: string[] = [];
    team.setTaskWakeupHandler((tasks) => {
      for (const t of tasks) wakes.push(t.id);
    });
    const caller = makeSession({ id: "sess-tainted-caller", projectId: "proj-1" });
    const ctx = {
      deps: { teamCoordination: team } as unknown as SessionOrchestrationDeps,
      requireLiveCaller: async () => caller,
    };

    sharedTurnTaintTracker.markTainted(caller.id, "search_web");
    try {
      await expect(
        executeTeamTaskCreate(ctx, caller.id, { title: "Injected", assigneeBotId: "dev-fixer" }),
      ).rejects.toThrow(/taint guard/);
      const plain = await executeTeamTaskCreate(ctx, caller.id, { title: "Plain note" });
      const plainTask = plain.task as TeamTaskItem;
      await expect(
        executeTeamTaskUpdate(ctx, caller.id, { taskId: plainTask.id, assigneeBotId: "dev-fixer" }),
      ).rejects.toThrow(/taint guard/);
      expect(wakes).toEqual([]);
    } finally {
      sharedTurnTaintTracker.clear(caller.id);
    }

    // Once clean, the same session may assign normally
    await executeTeamTaskCreate(ctx, caller.id, { title: "Clean", assigneeBotId: "dev-fixer" });
    expect(wakes).toHaveLength(1);
  });
});
