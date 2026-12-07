import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type AcpNormalizedEvent,
  type AgentBackendConfig,
  type AppConfig,
  buildSelectableModelCatalog,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  DEFAULT_ORCHESTRATOR_SETTINGS,
  resolveBackendModelCatalog,
  resolveEffectiveOrchestratorPair,
  type Session,
} from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentBridge } from "../src/agentBridge.ts";
import { parseSubagentMarkdown } from "../src/builtinSubagents.ts";
import { FleetGovernorService } from "../src/fleet/fleetGovernorService.ts";
import { OrchestratorService } from "../src/orchestratorService.ts";
import { SessionOrchestrationMcpService } from "../src/sessionOrchestrationMcp.ts";
import { TeamCoordinationService } from "../src/teamCoordinationService.ts";

const { probeKeychainMock } = vi.hoisted(() => ({
  probeKeychainMock:
    vi.fn<() => Promise<{ available: boolean; email: string | null; expired: boolean }>>(),
}));

vi.mock("@agy-desktop/antigravity-acp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@agy-desktop/antigravity-acp")>();
  return {
    ...actual,
    probeSystemKeychainAgyAccount: async () => {
      if (probeKeychainMock.getMockImplementation()) {
        return await probeKeychainMock();
      }
      return await actual.probeSystemKeychainAgyAccount();
    },
  };
});

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Cross-backend Orchestrator & delegate_task", () => {
  it("resolves heterogeneous backend pairs in resolveEffectiveOrchestratorPair even without AGY models", () => {
    const pair = resolveEffectiveOrchestratorPair({
      settings: {
        ...DEFAULT_ORCHESTRATOR_SETTINGS,
        plannerBackendId: "claude-code",
        plannerModelId: null,
        executorBackendId: "codex",
        executorModelId: "gpt-5.4",
      },
      models: [],
      backendLabels: {
        "claude-code": "Claude Code",
        codex: "OpenAI Codex",
      },
    });

    expect(pair).not.toBeNull();
    expect(pair?.planner.backendId).toBe("claude-code");
    expect(pair?.planner.modelId).toBe("");
    expect(pair?.planner.modelName).toBe("Default");
    expect(pair?.planner.label).toBe("Claude Code · Default");

    expect(pair?.executor.backendId).toBe("codex");
    expect(pair?.executor.modelId).toBe("gpt-5.4");
    expect(pair?.executor.label).toBe("OpenAI Codex · gpt-5.4");
    expect(pair?.isSingleModelDegenerate).toBe(false);
    expect(pair?.hasCustomPlanner).toBe(true);
    expect(pair?.hasCustomExecutor).toBe(true);

    // Two different non-AGY backends both using Default are NOT degenerate
    const bothDefaultPair = resolveEffectiveOrchestratorPair({
      settings: {
        ...DEFAULT_ORCHESTRATOR_SETTINGS,
        plannerBackendId: "claude-code",
        executorBackendId: "codex",
      },
      models: [],
      backendLabels: {
        "claude-code": "Claude Code",
        codex: "OpenAI Codex",
      },
    });
    expect(bothDefaultPair?.isSingleModelDegenerate).toBe(false);
  });

  it("routes Plan-and-Execute handoffs across two distinct ACP backends and cleans up auxiliary slots", async () => {
    const workDir = createTempDir("agy-cross-orch-");
    const mockBackendA = path.join(workDir, "backend-a.mjs");
    const mockBackendB = path.join(workDir, "backend-b.mjs");

    const makeMockAgent = (tag: string, inputTokens: number, outputTokens: number) => `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "${tag}", version: "1.0.0" } } });
  }
  if (req.method === "session/new") {
    return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-${tag}" } });
  }
  if (req.method === "session/prompt") {
    const text = req.params?.prompt?.[0]?.text ?? "";
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "acp-${tag}",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "[${tag}] handled prompt (len=" + text.length + ")" },
        },
      },
    });
    return send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        stopReason: "end_turn",
        usage: { inputTokens: ${inputTokens}, outputTokens: ${outputTokens} },
      },
    });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`;

    fs.writeFileSync(mockBackendA, makeMockAgent("planner-backend", 100, 40), "utf8");
    fs.writeFileSync(mockBackendB, makeMockAgent("executor-backend", 200, 80), "utf8");

    const sessionId = "sess-cross-1";
    const turnId = "turn-cross-1";
    let finishPayload: Record<string, unknown> | null = null;
    const emittedEvents: AcpNormalizedEvent[] = [];

    const customBackends: AgentBackendConfig[] = [
      {
        id: "mock-planner",
        kind: "custom-acp",
        label: "Mock Planner Backend",
        enabled: true,
        command: process.execPath,
        args: [mockBackendA],
        env: {},
      },
      {
        id: "mock-executor",
        kind: "custom-acp",
        label: "Mock Executor Backend",
        enabled: true,
        command: process.execPath,
        args: [mockBackendB],
        env: {},
      },
    ];

    const sessionObj: Session = {
      id: sessionId,
      projectId: "proj-1",
      title: "Cross Backend Session",
      acpSessionId: null,
      mode: "agent",
      permissionMode: "auto",
      modelId: "agy-custom-orchestrator",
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "mock-planner",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const host = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        if (method === "config.getAll") {
          return {
            defaultBackendId: "mock-planner",
            agentBackends: customBackends,
            orchestratorSettings: {
              plannerBackendId: "mock-planner",
              plannerModelId: null,
              plannerThoughtLevel: null,
              executorBackendId: "mock-executor",
              executorModelId: null,
              executorThoughtLevel: null,
            },
          };
        }
        if (method === "session.get") return sessionObj;
        if (method === "project.list") {
          return [
            {
              id: "proj-1",
              name: "Proj",
              rootPath: workDir,
              roots: [],
              pinned: false,
              archived: false,
              sortOrder: 0,
              instructionsEnabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ];
        }
        if (method === "turn.startWithUserMessage") {
          return {
            turn: {
              id: turnId,
              sessionId,
              seq: 1,
              status: "running",
              preTreeOid: null,
              postTreeOid: null,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              startedAt: 1000,
              endedAt: null,
            },
            block: {
              id: "blk-u1",
              sessionId,
              turnId,
              role: "user",
              kind: "text",
              payload: {},
              seq: 1,
              createdAt: 1000,
            },
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: `blk-${Math.random().toString(36).slice(2)}`,
            sessionId,
            turnId,
            role: "assistant",
            kind: "text",
            payload: {},
            seq: 2,
            createdAt: 1000,
          };
        }
        if (method === "turn.finish") {
          finishPayload = params ?? null;
          return {
            id: turnId,
            sessionId,
            seq: 1,
            status: "completed",
            preTreeOid: null,
            postTreeOid: null,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            startedAt: 1000,
            endedAt: 2000,
          };
        }
        if (method === "profile.getActive") {
          return {
            id: "default",
            name: "Default",
            slug: "default",
            authMethod: "oauth-personal",
            vertexProject: null,
            vertexLocation: null,
            vertexCredentialsPath: null,
            isActive: true,
            createdAt: 1000,
            updatedAt: 1000,
          };
        }
        if (
          method === "mcp.list" ||
          method === "memory.list" ||
          method === "memory.listEnabled" ||
          method === "context.listCheckpoints" ||
          method === "transcript.list"
        ) {
          return [];
        }
        if (method === "review.capturePreTurn") return { treeOid: null };
        return {};
      }),
    };

    let handoffStep = 0;
    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: (ev) => {
        emittedEvents.push(ev);
        if (
          ev.type === "text_delta" &&
          ev.delta.includes("[planner-backend]") &&
          handoffStep === 0
        ) {
          handoffStep = 1;
          bridge.handleOrchestratorHandoff({
            sessionId,
            type: "exit_plan",
            payload: "1. Execute on backend B",
          });
        } else if (
          ev.type === "text_delta" &&
          ev.delta.includes("[executor-backend]") &&
          handoffStep === 1
        ) {
          handoffStep = 2;
          bridge.handleOrchestratorHandoff({
            sessionId,
            type: "enter_plan",
            payload: "Executor finished step, returning to Planner for final summary.",
          });
        }
      },
    });

    const turnRes = await bridge.runTurnAndWait({
      sessionId,
      text: "Implement cross-backend feature",
    });
    expect(turnRes.error).toBeUndefined();
    expect(turnRes.status).toBe("completed");

    // Verify both backends executed and tokens were summed across all 3 stages:
    // Stage 1 (planner): 100/40 + Stage 2 (executor): 200/80 + Stage 3 (planner review): 100/40 = 400/160
    expect(finishPayload).not.toBeNull();
    expect(finishPayload?.inputTokens).toBe(400);
    expect(finishPayload?.outputTokens).toBe(160);
    expect(
      emittedEvents.some((e) => e.type === "text_delta" && e.delta.includes("[planner-backend]")),
    ).toBe(true);
    expect(
      emittedEvents.some((e) => e.type === "text_delta" && e.delta.includes("[executor-backend]")),
    ).toBe(true);

    await bridge.shutdown();
  });

  it("supports cross-backend override on delegate_task single and batch items without leaking parent modelId", async () => {
    const spawnedCalls: Array<Record<string, unknown>> = [];
    const runTurnCalls: Array<Record<string, unknown>> = [];

    const callerSession: Session = {
      id: "parent-1",
      projectId: "proj-1",
      title: "Parent Session",
      acpSessionId: "acp-parent",
      mode: "agent",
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "antigravity",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const mcp = new SessionOrchestrationMcpService({
      getConfig: async () =>
        ({
          maxConcurrentWorkers: 4,
          cachedModels: [{ id: "gemini-4-neon", name: "Gemini 4 Neon", thoughtLevels: [] }],
          agentBackends: [
            { id: "codex", kind: "codex", label: "OpenAI Codex", enabled: true },
            { id: "claude-code", kind: "claude-code", label: "Claude Code", enabled: true },
          ],
        }) as unknown as AppConfig,
      getSession: async (id) => (id === "parent-1" ? callerSession : null),
      listSessions: async () => [callerSession],
      createSession: async () => callerSession,
      spawnWorkerSession: async (input) => {
        spawnedCalls.push(input as unknown as Record<string, unknown>);
        return {
          ...callerSession,
          id: `child-${spawnedCalls.length}`,
          parentSessionId: input.parentSessionId,
          backendId: input.backendId ?? "antigravity",
          modelId: input.modelId ?? null,
          thoughtLevel: input.thoughtLevel ?? null,
        };
      },
      updateWorkerStatus: async () => ({}),
      listProjects: async () => [],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t1" }),
      runTurnAndWait: async (input) => {
        runTurnCalls.push(input as unknown as Record<string, unknown>);
        return { turnId: "t-child", status: "completed" };
      },
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => true,
      emitEvent: () => {},
    });

    const batchRes = await mcp.handleToolCall(
      "delegate_task",
      {
        backendId: "codex",
        tasks: [
          { task: "Audit backend with default codex", role: "Codex Auditor" },
          {
            task: "Review UI with Claude",
            role: "Claude Reviewer",
            backendId: "claude-code",
            modelId: "claude-opus-4-6",
          },
        ],
      },
      "parent-1",
    );
    expect(batchRes.isError).toBeUndefined();
    expect(spawnedCalls).toHaveLength(2);
    expect(spawnedCalls[0]?.backendId).toBe("codex");
    expect(spawnedCalls[0]?.modelId).toBeNull();
    expect(spawnedCalls[1]?.backendId).toBe("claude-code");
    expect(spawnedCalls[1]?.modelId).toBe("claude-opus-4-6");
    expect(runTurnCalls).toHaveLength(2);
  });

  it("buildSelectableModelCatalog resolves backendLabels for cross-backend pairs even when AGY models are empty", () => {
    expect(buildSelectableModelCatalog([], DEFAULT_ORCHESTRATOR_SETTINGS)).toEqual([]);

    const catalog = buildSelectableModelCatalog(
      [],
      {
        plannerBackendId: "claude-code",
        plannerModelId: null,
        plannerThoughtLevel: null,
        executorBackendId: "codex",
        executorModelId: null,
        executorThoughtLevel: null,
      },
      null,
      undefined,
      {
        sessionBackendId: "codex",
        backendLabels: {
          "claude-code": "Claude Code (ACP)",
          codex: "OpenAI Codex",
        },
      },
    );
    expect(catalog).toHaveLength(1);
    expect(catalog[0]?.id).toBe(CUSTOM_ORCHESTRATOR_MODEL_ID);
    expect(catalog[0]?.description).toContain(
      "Claude Code (ACP) · Default → OpenAI Codex · Default",
    );
  });

  it("skips idle primary backend, replays prior history, and avoids overwriting acpSessionId when initial planner differs from session backend", async () => {
    const workDir = createTempDir("agy-cross-initial-skip-");
    const primaryMarker = path.join(workDir, "primary-spawned.flag");
    const primaryScript = path.join(workDir, "mock-primary.mjs");
    const plannerScript = path.join(workDir, "mock-planner.mjs");
    const promptLogPath = path.join(workDir, "planner-prompts.json");

    fs.writeFileSync(
      primaryScript,
      `
import fs from "node:fs";
fs.writeFileSync(${JSON.stringify(primaryMarker)}, "spawned");
process.exit(1);
`,
      "utf8",
    );
    fs.writeFileSync(
      plannerScript,
      `
import fs from "node:fs";
import readline from "node:readline";
const prompts = [];
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "planner", version: "0.1.0" } } });
  }
  if (req.method === "session/new") {
    return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-planner-new" } });
  }
  if (req.method === "session/prompt") {
    const text = (req.params?.prompt ?? []).map((p) => p.text ?? "").join("");
    prompts.push(text);
    fs.writeFileSync(${JSON.stringify(promptLogPath)}, JSON.stringify(prompts), "utf8");
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Direct answer" } } } });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const sessionId = "sess-legacy-cross";
    const turnId = "turn-legacy-cross";
    const sessionUpdateCalls: Array<Record<string, unknown>> = [];
    const customBackends: AgentBackendConfig[] = [
      {
        id: "mock-primary",
        kind: "custom-acp",
        label: "Legacy Primary",
        enabled: true,
        command: process.execPath,
        args: [primaryScript],
        env: {},
      },
      {
        id: "mock-planner",
        kind: "custom-acp",
        label: "Cross Planner",
        enabled: true,
        command: process.execPath,
        args: [plannerScript],
        env: {},
      },
      {
        id: "mock-executor",
        kind: "custom-acp",
        label: "Cross Executor",
        enabled: true,
        command: process.execPath,
        args: [plannerScript],
        env: {},
      },
    ];
    const sessionObj: Session = {
      id: sessionId,
      projectId: "proj-1",
      title: "Legacy Session",
      acpSessionId: "legacy-acp-id-123",
      mode: "agent",
      permissionMode: "auto",
      modelId: "agy-custom-orchestrator",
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "mock-primary",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const host = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        if (method === "config.getAll") {
          return {
            defaultBackendId: "mock-primary",
            agentBackends: customBackends,
            orchestratorSettings: {
              plannerBackendId: "mock-planner",
              plannerModelId: null,
              plannerThoughtLevel: null,
              executorBackendId: "mock-executor",
              executorModelId: null,
              executorThoughtLevel: null,
            },
          };
        }
        if (method === "session.get") return sessionObj;
        if (method === "session.update") {
          sessionUpdateCalls.push(params ?? {});
          return sessionObj;
        }
        if (method === "project.list") {
          return [
            {
              id: "proj-1",
              name: "Proj",
              rootPath: workDir,
              roots: [],
              pinned: false,
              archived: false,
              sortOrder: 0,
              instructionsEnabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ];
        }
        if (method === "turn.startWithUserMessage") {
          return {
            turn: {
              id: turnId,
              sessionId,
              seq: 2,
              status: "running",
              preTreeOid: null,
              postTreeOid: null,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              startedAt: 1000,
              endedAt: null,
            },
            block: {
              id: "blk-u2",
              sessionId,
              turnId,
              role: "user",
              kind: "text",
              payload: {},
              seq: 3,
              createdAt: 1000,
            },
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: `blk-${Math.random().toString(36).slice(2)}`,
            sessionId,
            turnId,
            role: "assistant",
            kind: "text",
            payload: {},
            seq: 4,
            createdAt: 1000,
          };
        }
        if (method === "transcript.list") {
          return [
            {
              id: "blk-u1",
              sessionId,
              turnId: "t1",
              role: "user",
              kind: "text",
              payload: { text: "Previous user question about auth" },
              seq: 1,
              createdAt: 900,
            },
            {
              id: "blk-a1",
              sessionId,
              turnId: "t1",
              role: "assistant",
              kind: "text",
              payload: { text: "Previous assistant answer about JWT" },
              seq: 2,
              createdAt: 950,
            },
          ];
        }
        if (method === "turn.finish") {
          return {
            id: turnId,
            sessionId,
            seq: 2,
            status: "completed",
            preTreeOid: null,
            postTreeOid: null,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            startedAt: 1000,
            endedAt: 2000,
          };
        }
        if (
          method === "mcp.list" ||
          method === "memory.list" ||
          method === "memory.listEnabled" ||
          method === "context.listCheckpoints"
        )
          return [];
        if (method === "review.capturePreTurn") return { treeOid: null };
        return {};
      }),
    };

    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: () => {},
    });

    const res = await bridge.runTurnAndWait({ sessionId, text: "Continue from earlier" });
    expect(res.status).toBe("completed");
    expect(fs.existsSync(primaryMarker)).toBe(false);
    expect(sessionUpdateCalls.some((c) => "acpSessionId" in c)).toBe(false);

    const prompts = JSON.parse(fs.readFileSync(promptLogPath, "utf8")) as string[];
    expect(prompts[0]).toContain("Previous user question about auth");
    expect(prompts[0]).toContain("Previous assistant answer about JWT");

    await bridge.shutdown();
  });

  it("routes steer and cancelTurn to the active ::orch:: runtime slot during cross-backend execution", async () => {
    const workDir = createTempDir("agy-cross-steer-cancel-");
    const plannerScript = path.join(workDir, "mock-planner.mjs");
    const executorScript = path.join(workDir, "mock-executor.mjs");
    const executorLogPath = path.join(workDir, "executor-events.json");

    fs.writeFileSync(
      plannerScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "planner", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-planner" } });
  if (req.method === "session/prompt") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "[planner-ready]" } } } });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );
    fs.writeFileSync(
      executorScript,
      `
import fs from "node:fs";
import readline from "node:readline";
const log = [];
let firstPromptReqId = null;
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "executor", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-executor" } });
  if (req.method === "session/prompt") {
    const text = (req.params?.prompt ?? []).map((p) => p.text ?? "").join("");
    log.push({ type: "prompt", text });
    fs.writeFileSync(${JSON.stringify(executorLogPath)}, JSON.stringify(log), "utf8");
    if (firstPromptReqId === null) {
      firstPromptReqId = req.id;
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "[exec-started]" } } } });
      return;
    }
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.method === "session/cancel") {
    log.push({ type: "cancel" });
    fs.writeFileSync(${JSON.stringify(executorLogPath)}, JSON.stringify(log), "utf8");
    if (firstPromptReqId !== null) {
      const id = firstPromptReqId;
      firstPromptReqId = null;
      send({ jsonrpc: "2.0", id, result: { stopReason: "cancelled" } });
    }
    if (req.id !== undefined) return send({ jsonrpc: "2.0", id: req.id, result: {} });
    return;
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const sessionId = "sess-steer-cancel";
    const turnId = "turn-steer-cancel";
    const customBackends: AgentBackendConfig[] = [
      {
        id: "mock-planner",
        kind: "custom-acp",
        label: "Mock Planner",
        enabled: true,
        command: process.execPath,
        args: [plannerScript],
        env: {},
      },
      {
        id: "mock-executor",
        kind: "custom-acp",
        label: "Mock Executor",
        enabled: true,
        command: process.execPath,
        args: [executorScript],
        env: {},
      },
    ];
    const sessionObj: Session = {
      id: sessionId,
      projectId: "proj-1",
      title: "Steer Cancel Session",
      acpSessionId: null,
      mode: "agent",
      permissionMode: "auto",
      modelId: "agy-custom-orchestrator",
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "mock-planner",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "config.getAll") {
          return {
            defaultBackendId: "mock-planner",
            agentBackends: customBackends,
            orchestratorSettings: {
              plannerBackendId: "mock-planner",
              plannerModelId: null,
              plannerThoughtLevel: null,
              executorBackendId: "mock-executor",
              executorModelId: null,
              executorThoughtLevel: null,
            },
          };
        }
        if (method === "session.get") return sessionObj;
        if (method === "project.list")
          return [
            {
              id: "proj-1",
              name: "Proj",
              rootPath: workDir,
              roots: [],
              pinned: false,
              archived: false,
              sortOrder: 0,
              instructionsEnabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ];
        if (method === "turn.startWithUserMessage") {
          return {
            turn: {
              id: turnId,
              sessionId,
              seq: 1,
              status: "running",
              preTreeOid: null,
              postTreeOid: null,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              startedAt: 1000,
              endedAt: null,
            },
            block: {
              id: "blk-u1",
              sessionId,
              turnId,
              role: "user",
              kind: "text",
              payload: {},
              seq: 1,
              createdAt: 1000,
            },
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: `blk-${Math.random().toString(36).slice(2)}`,
            sessionId,
            turnId,
            role: "assistant",
            kind: "text",
            payload: {},
            seq: 2,
            createdAt: 1000,
          };
        }
        if (method === "turn.finish") {
          return {
            id: turnId,
            sessionId,
            seq: 1,
            status: "cancelled",
            preTreeOid: null,
            postTreeOid: null,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            startedAt: 1000,
            endedAt: 2000,
          };
        }
        if (
          method === "mcp.list" ||
          method === "memory.list" ||
          method === "memory.listEnabled" ||
          method === "context.listCheckpoints" ||
          method === "transcript.list"
        )
          return [];
        if (method === "review.capturePreTurn") return { treeOid: null };
        return {};
      }),
    };

    let bridge!: AgentBridge;
    let handedOff = false;
    let execActionStarted = false;
    bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: (ev) => {
        if (ev.type === "text_delta" && ev.delta.includes("[planner-ready]") && !handedOff) {
          handedOff = true;
          bridge.handleOrchestratorHandoff({
            sessionId,
            type: "exit_plan",
            payload: "1. Run on executor",
          });
        } else if (
          ev.type === "text_delta" &&
          ev.delta.includes("[exec-started]") &&
          !execActionStarted
        ) {
          execActionStarted = true;
          void (async () => {
            const activeRt = (
              bridge as unknown as {
                getActiveTurnRuntime(id: string): { canSteer?: boolean } | undefined;
              }
            ).getActiveTurnRuntime(sessionId);
            if (activeRt) {
              Object.defineProperty(activeRt, "canSteer", { value: true, configurable: true });
            }
            await bridge.sendPrompt({ sessionId, text: "Steer executor now", steer: true });
            await bridge.cancelTurn(sessionId);
          })();
        }
      },
    });

    const turnRes = await bridge.runTurnAndWait({ sessionId, text: "Execute and cancel" });
    expect(turnRes.status).toBe("cancelled");

    const events = JSON.parse(fs.readFileSync(executorLogPath, "utf8")) as Array<{
      type: string;
      text?: string;
    }>;
    expect(
      events.some((e) => e.type === "prompt" && (e.text ?? "").includes("Steer executor now")),
    ).toBe(true);
    expect(events.some((e) => e.type === "cancel")).toBe(true);

    await bridge.shutdown();
  });

  it("lazy-loads activeProfile and agy binary when non-AGY primary session hands off to antigravity role", async () => {
    const workDir = createTempDir("agy-non-agy-to-agy-");
    const plannerScript = path.join(workDir, "mock-planner.mjs");
    fs.writeFileSync(
      plannerScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "planner", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-planner" } });
  if (req.method === "session/prompt") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "[planner-handoff-agy]" } } } });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const sessionId = "sess-non-agy-to-agy";
    const turnId = "turn-non-agy-to-agy";
    let profileGetActiveCalls = 0;
    const customBackends: AgentBackendConfig[] = [
      {
        id: "mock-planner",
        kind: "custom-acp",
        label: "Mock Planner",
        enabled: true,
        command: process.execPath,
        args: [plannerScript],
        env: {},
      },
      {
        id: "antigravity",
        kind: "antigravity",
        label: "Antigravity",
        enabled: true,
        command: "definitely-missing-agy-binary-xyz-999",
        args: [],
        env: {},
      },
    ];
    const sessionObj: Session = {
      id: sessionId,
      projectId: "proj-1",
      title: "Non-AGY to AGY",
      acpSessionId: null,
      mode: "agent",
      permissionMode: "auto",
      modelId: "agy-custom-orchestrator",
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "mock-planner",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "config.getAll") {
          return {
            defaultBackendId: "mock-planner",
            cachedModels: [
              { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", thoughtLevels: [] },
            ],
            agentBackends: customBackends,
            orchestratorSettings: {
              plannerBackendId: "mock-planner",
              plannerModelId: null,
              plannerThoughtLevel: null,
              executorBackendId: "antigravity",
              executorModelId: null,
              executorThoughtLevel: null,
            },
          };
        }
        if (method === "session.get") return sessionObj;
        if (method === "project.list")
          return [
            {
              id: "proj-1",
              name: "Proj",
              rootPath: workDir,
              roots: [],
              pinned: false,
              archived: false,
              sortOrder: 0,
              instructionsEnabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ];
        if (method === "profile.getActive") {
          profileGetActiveCalls += 1;
          return {
            id: "default",
            name: "Default",
            slug: "default",
            authMethod: "oauth-personal",
            vertexProject: null,
            vertexLocation: null,
            vertexCredentialsPath: null,
            isActive: true,
            createdAt: 1000,
            updatedAt: 1000,
          };
        }
        if (method === "turn.startWithUserMessage") {
          return {
            turn: {
              id: turnId,
              sessionId,
              seq: 1,
              status: "running",
              preTreeOid: null,
              postTreeOid: null,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              startedAt: 1000,
              endedAt: null,
            },
            block: {
              id: "blk-u1",
              sessionId,
              turnId,
              role: "user",
              kind: "text",
              payload: {},
              seq: 1,
              createdAt: 1000,
            },
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: `blk-${Math.random().toString(36).slice(2)}`,
            sessionId,
            turnId,
            role: "assistant",
            kind: "text",
            payload: {},
            seq: 2,
            createdAt: 1000,
          };
        }
        if (method === "turn.finish") {
          return {
            id: turnId,
            sessionId,
            seq: 1,
            status: "failed",
            preTreeOid: null,
            postTreeOid: null,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            startedAt: 1000,
            endedAt: 2000,
          };
        }
        if (
          method === "mcp.list" ||
          method === "memory.list" ||
          method === "memory.listEnabled" ||
          method === "context.listCheckpoints" ||
          method === "transcript.list"
        )
          return [];
        if (method === "review.capturePreTurn") return { treeOid: null };
        return {};
      }),
    };

    let bridge!: AgentBridge;
    let handedOff = false;
    bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: (ev) => {
        if (ev.type === "text_delta" && ev.delta.includes("[planner-handoff-agy]") && !handedOff) {
          handedOff = true;
          bridge.handleOrchestratorHandoff({
            sessionId,
            type: "exit_plan",
            payload: "1. Hand off to AGY",
          });
        }
      },
    });

    try {
      const turnRes = await bridge.runTurnAndWait({
        sessionId,
        text: "Plan on non-AGY then hand off to AGY",
      });
      expect(profileGetActiveCalls).toBe(1);
      expect(turnRes.status).toBe("error");
      expect(turnRes.error).toBeTruthy();
    } finally {
      await bridge.shutdown();
    }
  }, 15_000);

  it("cleans up ::orch:: slots on normal turn completion and protects active ::orch:: slots during invalidateRuntimes", async () => {
    const workDir = createTempDir("agy-slot-lifecycle-");
    const plannerScript = path.join(workDir, "mock-planner.mjs");
    const executorScript = path.join(workDir, "mock-executor.mjs");

    fs.writeFileSync(
      plannerScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "planner", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-planner" } });
  if (req.method === "session/prompt") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "[planner-done]" } } } });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );
    fs.writeFileSync(
      executorScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "executor", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-executor" } });
  if (req.method === "session/prompt") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "[exec-done]" } } } });
    setTimeout(() => send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } }), 80);
    return;
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const sessionId = "sess-slot-cleanup";
    let turnSeq = 0;
    const customBackends: AgentBackendConfig[] = [
      {
        id: "mock-planner",
        kind: "custom-acp",
        label: "Mock Planner",
        enabled: true,
        command: process.execPath,
        args: [plannerScript],
        env: {},
      },
      {
        id: "mock-executor",
        kind: "custom-acp",
        label: "Mock Executor",
        enabled: true,
        command: process.execPath,
        args: [executorScript],
        env: {},
      },
    ];
    const sessionObj: Session = {
      id: sessionId,
      projectId: "proj-1",
      title: "Slot Cleanup Session",
      acpSessionId: null,
      mode: "agent",
      permissionMode: "auto",
      modelId: "agy-custom-orchestrator",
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "mock-planner",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "config.getAll") {
          return {
            defaultBackendId: "mock-planner",
            agentBackends: customBackends,
            orchestratorSettings: {
              plannerBackendId: "mock-planner",
              plannerModelId: null,
              plannerThoughtLevel: null,
              executorBackendId: "mock-executor",
              executorModelId: null,
              executorThoughtLevel: null,
            },
          };
        }
        if (method === "session.get") return sessionObj;
        if (method === "project.list")
          return [
            {
              id: "proj-1",
              name: "Proj",
              rootPath: workDir,
              roots: [],
              pinned: false,
              archived: false,
              sortOrder: 0,
              instructionsEnabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ];
        if (method === "turn.startWithUserMessage") {
          turnSeq += 1;
          return {
            turn: {
              id: `turn-${turnSeq}`,
              sessionId,
              seq: turnSeq,
              status: "running",
              preTreeOid: null,
              postTreeOid: null,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              startedAt: 1000,
              endedAt: null,
            },
            block: {
              id: `blk-u-${turnSeq}`,
              sessionId,
              turnId: `turn-${turnSeq}`,
              role: "user",
              kind: "text",
              payload: {},
              seq: turnSeq * 2 - 1,
              createdAt: 1000,
            },
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: `blk-${Math.random().toString(36).slice(2)}`,
            sessionId,
            turnId: `turn-${turnSeq}`,
            role: "assistant",
            kind: "text",
            payload: {},
            seq: turnSeq * 2,
            createdAt: 1000,
          };
        }
        if (method === "turn.finish") {
          return {
            id: `turn-${turnSeq}`,
            sessionId,
            seq: turnSeq,
            status: "completed",
            preTreeOid: null,
            postTreeOid: null,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            startedAt: 1000,
            endedAt: 2000,
          };
        }
        if (
          method === "mcp.list" ||
          method === "memory.list" ||
          method === "memory.listEnabled" ||
          method === "context.listCheckpoints" ||
          method === "transcript.list"
        )
          return [];
        if (method === "review.capturePreTurn") return { treeOid: null };
        return {};
      }),
    };

    let bridge!: AgentBridge;
    let handoffCount = 0;
    let invalidatedDuringExec = false;
    bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: (ev) => {
        if (ev.type === "text_delta" && ev.delta.includes("[planner-done]")) {
          handoffCount += 1;
          bridge.handleOrchestratorHandoff({
            sessionId,
            type: "exit_plan",
            payload: `Step ${handoffCount}`,
          });
        } else if (
          ev.type === "text_delta" &&
          ev.delta.includes("[exec-done]") &&
          !invalidatedDuringExec
        ) {
          invalidatedDuringExec = true;
          void bridge.invalidateRuntimes();
        }
      },
    });

    try {
      const turn1 = await bridge.runTurnAndWait({ sessionId, text: "First cross-backend turn" });
      expect(turn1.status).toBe("completed");
      const pool = (bridge as unknown as { pool: { listSessionIds(): string[] } }).pool;
      expect(pool.listSessionIds().some((id) => id.includes("::orch::"))).toBe(false);

      const turn2 = await bridge.runTurnAndWait({ sessionId, text: "Second cross-backend turn" });
      expect(turn2.status).toBe("completed");
      expect(pool.listSessionIds().some((id) => id.includes("::orch::"))).toBe(false);
    } finally {
      await bridge.shutdown();
    }
  });

  it("clears dangling orchestratorSettings and sessionOrchestratorOverrides when removeBackend deletes a referenced backend", async () => {
    const workDir = createTempDir("agy-remove-backend-cleanup-");
    let configState: Record<string, unknown> = {
      defaultBackendId: "custom-a",
      agentBackends: [
        {
          id: "custom-a",
          kind: "custom-acp",
          label: "Custom A",
          enabled: true,
          command: process.execPath,
          args: [],
          env: {},
        },
        {
          id: "custom-b",
          kind: "custom-acp",
          label: "Custom B",
          enabled: true,
          command: process.execPath,
          args: [],
          env: {},
        },
      ],
      orchestratorSettings: {
        plannerBackendId: "custom-a",
        plannerModelId: "m1",
        plannerThoughtLevel: "high",
        executorBackendId: "custom-a",
        executorModelId: "m2",
        executorThoughtLevel: "low",
      },
      sessionOrchestratorOverrides: {
        "sess-1": { plannerBackendId: "custom-a" },
        "sess-2": {
          plannerBackendId: "custom-a",
          plannerModelId: "m-keep",
          plannerThoughtLevel: "medium",
        },
        "sess-3": { plannerBackendId: "custom-b" },
      },
    };
    const updateCalls: Array<Record<string, unknown>> = [];
    const host = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        if (method === "config.getAll") return configState;
        if (method === "config.set") {
          const { key, value } = (params ?? {}) as { key?: string; value?: unknown };
          if (key) {
            updateCalls.push({ [key]: value });
            configState = { ...configState, [key]: value };
          }
          return configState;
        }
        return {};
      }),
    };

    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: () => {},
    });

    await bridge.removeBackend("custom-a");
    expect(updateCalls.length).toBeGreaterThan(0);
    expect(configState.defaultBackendId).toBe("antigravity");
    expect(configState.orchestratorSettings).toEqual({
      plannerBackendId: null,
      plannerModelId: null,
      plannerThoughtLevel: null,
      executorBackendId: null,
      executorModelId: null,
      executorThoughtLevel: null,
    });
    expect(configState.sessionOrchestratorOverrides).toEqual({
      "sess-2": { plannerBackendId: null, plannerModelId: "m-keep", plannerThoughtLevel: "medium" },
      "sess-3": { plannerBackendId: "custom-b", plannerModelId: null, plannerThoughtLevel: null },
    });

    await bridge.shutdown();
  });

  it("runs askSideChat and compactSession on non-AGY session backend without agy binary or AGY defaultModelId", async () => {
    const workDir = createTempDir("agy-non-agy-sidechat-compact-");
    const mockScript = path.join(workDir, "mock-non-agy.mjs");
    const logPath = path.join(workDir, "non-agy-log.json");

    fs.writeFileSync(
      mockScript,
      `
import fs from "node:fs";
import readline from "node:readline";
const log = [];
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    return send({
      jsonrpc: "2.0",
      id: req.id,
      result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "custom-non-agy", version: "0.1.0" } },
    });
  }
  if (req.method === "session/new") {
    return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-non-agy-1" } });
  }
  if (req.method === "session/set_model") {
    log.push({ type: "set_model", modelId: req.params?.modelId ?? null });
    fs.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify(log), "utf8");
    return send({ jsonrpc: "2.0", id: req.id, result: {} });
  }
  if (req.method === "session/prompt") {
    const text = (req.params?.prompt ?? []).map((p) => p.text ?? "").join("");
    log.push({ type: "prompt", text });
    fs.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify(log), "utf8");
    const reply = text.includes("侧边追问") || text.includes("side-chat")
      ? "Side answer from non-AGY backend"
      : "## Summary\\n- Compaction from non-AGY backend";
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } } },
    });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const sessionId = "sess-non-agy-utils";
    const sessionObj: Session = {
      id: sessionId,
      projectId: "proj-1",
      title: "Non-AGY Session",
      acpSessionId: null,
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "mock-non-agy",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const customBackends: AgentBackendConfig[] = [
      {
        id: "mock-non-agy",
        kind: "custom-acp",
        label: "Mock Non-AGY",
        enabled: true,
        command: process.execPath,
        args: [mockScript],
        env: {},
      },
    ];

    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "config.getAll") {
          return {
            agyBinaryOverride: "definitely-missing-agy-binary-xyz-999",
            defaultBackendId: "antigravity",
            defaultModelId: "gemini-4-hydrogen",
            cachedModels: [
              { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", thoughtLevels: [] },
            ],
            agentBackends: customBackends,
          };
        }
        if (method === "session.get") return sessionObj;
        if (method === "transcript.list") {
          return [
            {
              id: "b1",
              sessionId,
              turnId: "t1",
              role: "user",
              kind: "text",
              payload: { text: "Explain module A" },
              seq: 1,
              createdAt: 1000,
            },
            {
              id: "b2",
              sessionId,
              turnId: "t1",
              role: "assistant",
              kind: "text",
              payload: { text: "Module A handles auth." },
              seq: 2,
              createdAt: 1001,
            },
          ];
        }
        if (method === "context.listCheckpoints") return [];
        if (method === "context.createCheckpoint") {
          return {
            id: "cp-1",
            sessionId,
            summary: "## Summary\n- Compaction from non-AGY backend",
            compactedBlockCount: 2,
            estimatedTokensBefore: 100,
            estimatedTokensAfter: 30,
            createdAt: 2000,
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: "blk-cp",
            sessionId,
            turnId: null,
            role: "system",
            kind: "context_compacted",
            payload: {},
            seq: 3,
            createdAt: 2000,
          };
        }
        return {};
      }),
    };

    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: () => {},
    });

    try {
      const sideRes = await bridge.askSideChat({ sessionId, question: "What does module A do?" });
      expect(sideRes.ok).toBe(true);
      expect(sideRes.answer).toContain("Side answer from non-AGY backend");

      const compactRes = await bridge.compactSession(sessionId);
      expect(compactRes.strategy).toBe("llm");
      expect(compactRes.checkpoint.summary).toContain("Compaction from non-AGY backend");

      const logged = JSON.parse(fs.readFileSync(logPath, "utf8")) as Array<{
        type: string;
        modelId?: string | null;
      }>;
      expect(logged.some((e) => e.type === "set_model" && e.modelId === "gemini-4-hydrogen")).toBe(
        false,
      );
    } finally {
      await bridge.shutdown();
    }
  }, 15_000);

  it("isolates non-AGY config_options_updated and auxiliary ::orch:: available_commands_updated events", async () => {
    const workDir = createTempDir("agy-callback-isolation-");
    const emitted: AcpNormalizedEvent[] = [];
    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: { call: vi.fn(async () => ({})) } as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: (ev) => emitted.push(ev),
    });

    const makeCallbacks = (
      bridge as unknown as {
        makeCallbacks(
          allowedRoots?: string[],
          options?: {
            backendId?: string;
            backendKind?: AgentBackendConfig["kind"];
            isAuxiliarySlot?: boolean;
          },
        ): { onEvent: (ev: AcpNormalizedEvent) => void };
      }
    ).makeCallbacks.bind(bridge);

    const anonNonAgyCb = makeCallbacks([], { backendKind: "custom-acp", isAuxiliarySlot: false });
    anonNonAgyCb.onEvent({
      type: "config_options_updated",
      sessionId: "s-anon",
      models: [{ id: "should-drop", name: "Should Drop", thoughtLevels: [] }],
      currentModelId: "should-drop",
      currentThoughtLevel: null,
    });

    const boundNonAgyCb = makeCallbacks([], {
      backendId: "claude-code",
      backendKind: "claude-code",
      isAuxiliarySlot: false,
    });
    boundNonAgyCb.onEvent({
      type: "config_options_updated",
      sessionId: "s-claude",
      models: [{ id: "claude-sonnet-4", name: "Claude Sonnet 4", thoughtLevels: [] }],
      currentModelId: "claude-sonnet-4",
      currentThoughtLevel: null,
    });

    const auxAgyCb = makeCallbacks([], { backendKind: "antigravity", isAuxiliarySlot: true });
    auxAgyCb.onEvent({
      type: "available_commands_updated",
      sessionId: "s-main",
      commands: [{ name: "aux-only", description: "Should be blocked" }],
    });

    const primaryAgyCb = makeCallbacks([], { backendKind: "antigravity", isAuxiliarySlot: false });
    primaryAgyCb.onEvent({
      type: "available_commands_updated",
      sessionId: "s-main",
      commands: [{ name: "compact", description: "Allowed primary command" }],
    });

    const configEvents = emitted.filter((e) => e.type === "config_options_updated");
    expect(configEvents).toHaveLength(1);
    expect(configEvents[0]).toMatchObject({
      type: "config_options_updated",
      sessionId: "s-claude",
      backendId: "claude-code",
    });
    expect(emitted.filter((e) => e.type === "available_commands_updated")).toEqual([
      {
        type: "available_commands_updated",
        sessionId: "s-main",
        commands: [{ name: "compact", description: "Allowed primary command" }],
      },
    ]);

    await bridge.shutdown();
  });

  it("validates system keychain probe before creating/activating or mutating profiles in importSystemKeychainAccount", async () => {
    const workDir = createTempDir("agy-keychain-guard-");
    const hostCalls: string[] = [];
    const activeProfile = {
      id: "prof-api",
      name: "API Key Profile",
      slug: "api-key-profile",
      authMethod: "api-key",
      vertexProject: null,
      vertexLocation: null,
      vertexCredentialsPath: null,
      isActive: true,
      createdAt: 1000,
      updatedAt: 1000,
    };

    const host = {
      call: vi.fn(async (method: string) => {
        hostCalls.push(method);
        if (method === "profile.getActive") return activeProfile;
        if (method === "config.getAll") return {};
        return {};
      }),
    };

    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: () => {},
    });

    probeKeychainMock.mockImplementation(async () => ({
      available: false,
      email: null,
      expired: false,
    }));

    try {
      const resNew = await bridge.importSystemKeychainAccount({
        createProfileName: "New Keychain Profile",
      });
      expect(resNew.ok).toBe(false);
      expect(hostCalls).not.toContain("profile.create");
      expect(hostCalls).not.toContain("profile.activate");

      const resExisting = await bridge.importSystemKeychainAccount();
      expect(resExisting.ok).toBe(false);
      expect(hostCalls).not.toContain("profile.update");
    } finally {
      probeKeychainMock.mockReset();
      await bridge.shutdown();
    }
  });

  it("inherits parentSession.backendId in OrchestratorService.spawnWorkers and parses backend frontmatter in parseSubagentMarkdown", async () => {
    const parsed = parseSubagentMarkdown(
      `---
name: Claude Reviewer
backend: claude-code
tools: [Read, Grep]
---
Review carefully.`,
      "claude-reviewer",
    );
    expect(parsed.backendId).toBe("claude-code");

    const spawnCalls: Array<Record<string, unknown>> = [];
    const orch = new OrchestratorService({
      host: {
        call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
          if (method === "session.get") {
            return { id: "parent-1", backendId: "claude-code", projectId: "proj-1" };
          }
          if (method === "orchestrator.spawnWorker") {
            spawnCalls.push(params ?? {});
            return {
              id: "worker-1",
              projectId: "proj-1",
              title: "Worker",
              acpSessionId: null,
              mode: "agent",
              permissionMode: "auto",
              modelId: (params?.modelId as string | undefined) ?? null,
              thoughtLevel: null,
              pinned: false,
              archived: false,
              isScheduled: false,
              scheduledTaskId: null,
              worktreePath: null,
              worktreeBranch: null,
              worktreeBaseBranch: null,
              worktreeStatus: null,
              parentSessionId: "parent-1",
              workerRole: "Reviewer",
              workerStatus: "running",
              workerTask: "Check code",
              workerSummary: null,
              importSource: null,
              importExternalId: null,
              fastMode: false,
              titleSource: "auto",
              customModeId: null,
              forkedFromSessionId: null,
              forkedFromTurnId: null,
              issueRef: null,
              backendId: (params?.backendId as string | undefined) ?? null,
              createdAt: 1000,
              updatedAt: 1000,
            };
          }
          return [];
        }),
      } as never,
      agent: {
        getConfig: async () => ({ maxConcurrentWorkers: 4 }),
        runTurnAndWait: vi.fn(async () => ({ status: "completed", text: "done" })),
      } as never,
      listSubagents: async () => [
        {
          id: "builtin-explorer",
          slug: "explorer",
          name: "Explorer",
          description: "Builtin",
          systemPrompt: "Explore",
          model: "gemini-4-hydrogen",
          permissionMode: "ask",
          enabled: true,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      emitEvent: () => {},
    });

    await orch.spawnWorkers({
      parentSessionId: "parent-1",
      workers: [{ role: "Explorer", task: "Inspect repo", subagentId: "builtin-explorer" }],
    });

    expect(spawnCalls).toHaveLength(1);
    expect(spawnCalls[0]?.backendId).toBe("claude-code");
    expect(spawnCalls[0]?.modelId).toBeUndefined();
  });

  it("runs cross-backend Orchestrator on default session without agy binary when planner and executor are non-AGY", async () => {
    const workDir = createTempDir("agy-default-sess-no-agy-");
    const plannerScript = path.join(workDir, "mock-planner.mjs");
    const executorScript = path.join(workDir, "mock-executor.mjs");

    fs.writeFileSync(
      plannerScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "planner", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-planner" } });
  if (req.method === "session/prompt") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "[plan-no-agy]" } } } });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );
    fs.writeFileSync(
      executorScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "executor", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-executor" } });
  if (req.method === "session/prompt") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "[exec-no-agy]" } } } });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const sessionId = "sess-default-no-agy";
    const sessionObj: Session = {
      id: sessionId,
      projectId: "proj-1",
      title: "Default Session No Agy",
      acpSessionId: null,
      mode: "agent",
      permissionMode: "auto",
      modelId: CUSTOM_ORCHESTRATOR_MODEL_ID,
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };

    const customBackends: AgentBackendConfig[] = [
      {
        id: "mock-planner",
        kind: "custom-acp",
        label: "Mock Planner",
        enabled: true,
        command: process.execPath,
        args: [plannerScript],
        env: {},
      },
      {
        id: "mock-executor",
        kind: "custom-acp",
        label: "Mock Executor",
        enabled: true,
        command: process.execPath,
        args: [executorScript],
        env: {},
      },
    ];

    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "config.getAll") {
          return {
            agyBinaryOverride: "definitely-missing-agy-binary-xyz-999",
            defaultBackendId: "antigravity",
            agentBackends: customBackends,
            orchestratorSettings: {
              plannerBackendId: "mock-planner",
              plannerModelId: null,
              plannerThoughtLevel: null,
              executorBackendId: "mock-executor",
              executorModelId: null,
              executorThoughtLevel: null,
            },
          };
        }
        if (method === "session.get") return sessionObj;
        if (method === "project.list")
          return [
            {
              id: "proj-1",
              name: "Proj",
              rootPath: workDir,
              roots: [],
              pinned: false,
              archived: false,
              sortOrder: 0,
              instructionsEnabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ];
        if (method === "turn.startWithUserMessage") {
          return {
            turn: {
              id: "turn-no-agy",
              sessionId,
              seq: 1,
              status: "running",
              preTreeOid: null,
              postTreeOid: null,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              startedAt: 1000,
              endedAt: null,
            },
            block: {
              id: "blk-u",
              sessionId,
              turnId: "turn-no-agy",
              role: "user",
              kind: "text",
              payload: {},
              seq: 1,
              createdAt: 1000,
            },
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: `blk-${Math.random().toString(36).slice(2)}`,
            sessionId,
            turnId: "turn-no-agy",
            role: "assistant",
            kind: "text",
            payload: {},
            seq: 2,
            createdAt: 1000,
          };
        }
        if (method === "turn.finish") {
          return {
            id: "turn-no-agy",
            sessionId,
            seq: 1,
            status: "completed",
            preTreeOid: null,
            postTreeOid: null,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            startedAt: 1000,
            endedAt: 2000,
          };
        }
        if (
          method === "mcp.list" ||
          method === "memory.list" ||
          method === "memory.listEnabled" ||
          method === "context.listCheckpoints" ||
          method === "transcript.list"
        )
          return [];
        if (method === "review.capturePreTurn") return { treeOid: null };
        return {};
      }),
    };

    let bridge!: AgentBridge;
    let handedOff = false;
    bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: (ev) => {
        if (ev.type === "text_delta" && ev.delta.includes("[plan-no-agy]") && !handedOff) {
          handedOff = true;
          bridge.handleOrchestratorHandoff({ sessionId, type: "exit_plan", payload: "1. Execute" });
        }
      },
    });

    try {
      const res = await bridge.runTurnAndWait({ sessionId, text: "Plan and execute without agy" });
      expect(res.status).toBe("completed");
    } finally {
      await bridge.shutdown();
    }
  }, 15_000);

  it("does not leak AGY defaultModelId or defaultThoughtLevel into regular non-AGY session turns", async () => {
    const workDir = createTempDir("agy-non-agy-no-leak-");
    const mockScript = path.join(workDir, "mock-non-agy-turn.mjs");
    const rpcLogPath = path.join(workDir, "rpc-log.json");

    fs.writeFileSync(
      mockScript,
      `
import fs from "node:fs";
import readline from "node:readline";
const calls = [];
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "non-agy", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-non-agy" } });
  if (req.method === "session/set_config_option") {
    calls.push({ configId: req.params?.configId, value: req.params?.value });
    fs.writeFileSync(${JSON.stringify(rpcLogPath)}, JSON.stringify(calls), "utf8");
    return send({ jsonrpc: "2.0", id: req.id, result: { configOptions: [] } });
  }
  if (req.method === "session/prompt") {
    fs.writeFileSync(${JSON.stringify(rpcLogPath)}, JSON.stringify(calls), "utf8");
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } } } });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const sessionId = "sess-non-agy-clean";
    const sessionObj: Session = {
      id: sessionId,
      projectId: "proj-1",
      title: "Non-AGY Clean",
      acpSessionId: null,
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "mock-non-agy",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "config.getAll") {
          return {
            defaultBackendId: "antigravity",
            defaultModelId: "gemini-4-hydrogen",
            defaultThoughtLevel: "high",
            cachedModels: [
              {
                id: "gemini-4-hydrogen",
                name: "Gemini 4 Hydrogen",
                thoughtLevels: [{ value: "high", label: "High" }],
              },
            ],
            agentBackends: [
              {
                id: "mock-non-agy",
                kind: "custom-acp",
                label: "Mock Non-AGY",
                enabled: true,
                command: process.execPath,
                args: [mockScript],
                env: {},
              },
            ],
          };
        }
        if (method === "session.get") return sessionObj;
        if (method === "project.list")
          return [
            {
              id: "proj-1",
              name: "Proj",
              rootPath: workDir,
              roots: [],
              pinned: false,
              archived: false,
              sortOrder: 0,
              instructionsEnabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ];
        if (method === "turn.startWithUserMessage") {
          return {
            turn: {
              id: "turn-clean",
              sessionId,
              seq: 1,
              status: "running",
              preTreeOid: null,
              postTreeOid: null,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              startedAt: 1000,
              endedAt: null,
            },
            block: {
              id: "blk-u",
              sessionId,
              turnId: "turn-clean",
              role: "user",
              kind: "text",
              payload: {},
              seq: 1,
              createdAt: 1000,
            },
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: `blk-${Math.random().toString(36).slice(2)}`,
            sessionId,
            turnId: "turn-clean",
            role: "assistant",
            kind: "text",
            payload: {},
            seq: 2,
            createdAt: 1000,
          };
        }
        if (method === "turn.finish") {
          return {
            id: "turn-clean",
            sessionId,
            seq: 1,
            status: "completed",
            preTreeOid: null,
            postTreeOid: null,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            startedAt: 1000,
            endedAt: 2000,
          };
        }
        if (
          method === "mcp.list" ||
          method === "memory.list" ||
          method === "memory.listEnabled" ||
          method === "context.listCheckpoints" ||
          method === "transcript.list"
        )
          return [];
        if (method === "review.capturePreTurn") return { treeOid: null };
        return {};
      }),
    };

    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: () => {},
    });

    try {
      const res = await bridge.runTurnAndWait({ sessionId, text: "Hello non-AGY" });
      expect(res.status).toBe("completed");
      const calls = JSON.parse(fs.readFileSync(rpcLogPath, "utf8")) as Array<{
        configId: string;
        value: string;
      }>;
      expect(calls).toEqual([]);
    } finally {
      await bridge.shutdown();
    }
  });

  it("inherits parent non-AGY backendId in delegate_task (including worktree mode) without leaking AGY cachedModels", async () => {
    const spawnedCalls: Array<Record<string, unknown>> = [];
    const worktreeCalls: Array<Record<string, unknown>> = [];
    const callerSession: Session = {
      id: "parent-claude",
      projectId: "proj-1",
      title: "Claude Parent",
      acpSessionId: null,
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
      forkedFromSessionId: null,
      forkedFromTurnId: null,
      issueRef: null,
      backendId: "claude-code",
      createdAt: 1000,
      updatedAt: 1000,
    };

    const mcp = new SessionOrchestrationMcpService({
      getConfig: async () =>
        ({
          maxConcurrentWorkers: 4,
          defaultBackendId: "antigravity",
          cachedModels: [{ id: "gemini-3-flash", name: "Gemini 3 Flash", thoughtLevels: [] }],
          agentBackends: [
            { id: "claude-code", kind: "claude-code", label: "Claude Code", enabled: true },
          ],
        }) as unknown as AppConfig,
      getSession: async (id) => (id === "parent-claude" ? callerSession : null),
      listSessions: async () => [callerSession],
      createSession: async () => callerSession,
      createWorktreeSession: async (input) => {
        worktreeCalls.push(input as unknown as Record<string, unknown>);
        return {
          session: {
            ...callerSession,
            id: "wt-child-1",
            parentSessionId: input.parentSessionId ?? "parent-claude",
            worktreePath: "/tmp/wt-1",
            backendId: input.backendId ?? "antigravity",
            modelId: input.modelId ?? null,
          },
        };
      },
      spawnWorkerSession: async (input) => {
        spawnedCalls.push(input as unknown as Record<string, unknown>);
        return {
          ...callerSession,
          id: "child-1",
          parentSessionId: input.parentSessionId,
          backendId: input.backendId ?? "antigravity",
          modelId: input.modelId ?? null,
        };
      },
      updateWorkerStatus: async () => ({}),
      listProjects: async () => [
        {
          id: "proj-1",
          name: "Proj",
          rootPath: "/tmp/proj",
          roots: [],
          pinned: false,
          archived: false,
          sortOrder: 0,
          instructionsEnabled: true,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      listTranscript: async () => [],
      sendPrompt: async () => ({ turnId: "t1" }),
      runTurnAndWait: async () => ({ turnId: "t-child", status: "completed" }),
      cancelTurn: async () => {},
      isSessionRunning: () => false,
      waitForSessionIdle: async () => true,
      emitEvent: () => {},
    });

    const resShared = await mcp.handleToolCall(
      "delegate_task",
      {
        subagent: "explorer",
        task: "Inspect codebase",
        role: "Explorer",
      },
      "parent-claude",
    );
    expect(resShared.isError).toBeUndefined();
    expect(spawnedCalls).toHaveLength(1);
    expect(spawnedCalls[0]?.backendId).toBe("claude-code");
    expect(spawnedCalls[0]?.modelId).toBeNull();

    const resWt = await mcp.handleToolCall(
      "delegate_task",
      {
        task: "Fix in worktree",
        role: "Fixer",
        isolation: "worktree",
      },
      "parent-claude",
    );
    expect(resWt.isError).toBeUndefined();
    expect(worktreeCalls).toHaveLength(1);
    expect(worktreeCalls[0]?.backendId).toBe("claude-code");
    expect(worktreeCalls[0]?.modelId).toBeNull();
  });

  it("ignores stale AGY-only session.modelId on non-AGY sessions while preserving explicit third-party models", async () => {
    const workDir = createTempDir("agy-sanitize-model-");
    const claudeScript = path.join(workDir, "mock-claude.mjs");
    const logPath = path.join(workDir, "claude-calls.json");
    fs.writeFileSync(
      claudeScript,
      `
import fs from "node:fs";
import readline from "node:readline";
const setModels = [];
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "claude", version: "0.1.0" } } });
  if (req.method === "session/new") return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-claude" } });
  if (req.method === "session/set_config_option") {
    setModels.push(req.params?.value);
    fs.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify(setModels), "utf8");
    return send({ jsonrpc: "2.0", id: req.id, result: { configOptions: [] } });
  }
  if (req.method === "session/prompt") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: req.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } } } });
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    let currentModelId: string | null = "gemini-4-neon";
    const sessionId = "sess-claude-stale-agy-model";
    const host = {
      call: vi.fn(async (method: string) => {
        if (method === "config.getAll") {
          return {
            defaultBackendId: "claude-code",
            defaultModelId: "gemini-4-neon",
            cachedModels: [
              {
                id: "gemini-4-neon",
                name: "Gemini 4 Neon",
                thoughtLevels: [{ value: "high", label: "High" }],
              },
            ],
            agentBackends: [
              {
                id: "claude-code",
                kind: "claude-code",
                label: "Claude Code (ACP)",
                enabled: true,
                command: process.execPath,
                args: [claudeScript],
                env: {},
              },
            ],
          };
        }
        if (method === "session.get") {
          return {
            id: sessionId,
            projectId: "proj-1",
            title: "Claude Session",
            acpSessionId: null,
            mode: "agent",
            permissionMode: "auto",
            modelId: currentModelId,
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
            forkedFromSessionId: null,
            forkedFromTurnId: null,
            issueRef: null,
            backendId: "claude-code",
            createdAt: 1000,
            updatedAt: 1000,
          };
        }
        if (method === "project.list")
          return [
            {
              id: "proj-1",
              name: "Proj",
              rootPath: workDir,
              roots: [],
              pinned: false,
              archived: false,
              sortOrder: 0,
              instructionsEnabled: true,
              createdAt: 1000,
              updatedAt: 1000,
            },
          ];
        if (method === "turn.startWithUserMessage") {
          return {
            turn: {
              id: `turn-${Date.now()}`,
              sessionId,
              seq: 1,
              status: "running",
              preTreeOid: null,
              postTreeOid: null,
              inputTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              startedAt: 1000,
              endedAt: null,
            },
            block: {
              id: "blk-u1",
              sessionId,
              turnId: "t1",
              role: "user",
              kind: "text",
              payload: {},
              seq: 1,
              createdAt: 1000,
            },
          };
        }
        if (method === "transcript.appendBlock") {
          return {
            id: `blk-${Math.random().toString(36).slice(2)}`,
            sessionId,
            turnId: "t1",
            role: "assistant",
            kind: "text",
            payload: {},
            seq: 2,
            createdAt: 1000,
          };
        }
        if (method === "turn.finish") {
          return {
            id: "t1",
            sessionId,
            seq: 1,
            status: "completed",
            preTreeOid: null,
            postTreeOid: null,
            inputTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            startedAt: 1000,
            endedAt: 2000,
          };
        }
        if (
          method === "mcp.list" ||
          method === "memory.list" ||
          method === "memory.listEnabled" ||
          method === "context.listCheckpoints" ||
          method === "transcript.list"
        )
          return [];
        if (method === "review.capturePreTurn") return { treeOid: null };
        return {};
      }),
    };

    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: () => {},
    });

    const res1 = await bridge.runTurnAndWait({ sessionId, text: "hi" });
    expect(res1.status).toBe("completed");
    expect(fs.existsSync(logPath)).toBe(false);

    currentModelId = "claude-sonnet-4-5";
    const res2 = await bridge.runTurnAndWait({ sessionId, text: "hi again" });
    expect(res2.status).toBe("completed");
    expect(JSON.parse(fs.readFileSync(logPath, "utf8"))).toEqual(["claude-sonnet-4-5"]);

    await bridge.shutdown();
  });

  it("probes and persists per-backend models via refreshBackendModels without touching AGY cachedModels", async () => {
    const workDir = createTempDir("agy-refresh-backend-models-");
    const claudeProbeScript = path.join(workDir, "mock-claude-probe.mjs");
    fs.writeFileSync(
      claudeProbeScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "claude-agent-acp", version: "0.1.0" } } });
  }
  if (req.method === "session/new") {
    return send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        sessionId: "acp-probe-claude",
        configOptions: [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: "opus",
            options: [
              { value: "sonnet", name: "Claude Sonnet 4.6" },
              { value: "opus", name: "Claude Opus 4.6" },
            ],
          },
          {
            id: "effort",
            category: "thought_level",
            type: "select",
            currentValue: "high",
            options: [
              { value: "low", name: "Low" },
              { value: "high", name: "High" },
              { value: "max", name: "Max" },
            ],
          },
        ],
      },
    });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const configSets: Array<{ key?: string; value?: unknown }> = [];
    const emitted: AcpNormalizedEvent[] = [];
    const host = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        if (method === "config.getAll") {
          return {
            cachedModels: [{ id: "gemini-4-neon", name: "Gemini 4 Neon", thoughtLevels: [] }],
            cachedBackendModels: {},
            agentBackends: [
              {
                id: "claude-code",
                kind: "claude-code",
                label: "Claude Code (ACP)",
                enabled: true,
                command: process.execPath,
                args: [claudeProbeScript],
                env: {},
              },
            ],
          };
        }
        if (method === "config.set") {
          configSets.push({
            key: typeof params?.key === "string" ? params.key : undefined,
            value: params?.value,
          });
          return {};
        }
        return {};
      }),
    };

    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: (ev) => emitted.push(ev),
    });

    const res = await bridge.refreshBackendModels("claude-code");
    expect(res.models.map((m) => m.id)).toEqual(["sonnet", "opus"]);
    expect(res.models[0]?.thoughtLevels.map((l) => l.value)).toEqual(["low", "high", "max"]);
    expect(res.currentModelId).toBe("opus");
    expect(res.currentThoughtLevel).toBe("high");
    expect(
      configSets.some(
        (u) =>
          u.key === "cachedBackendModels" &&
          Array.isArray((u.value as Record<string, unknown>)?.["claude-code"]),
      ),
    ).toBe(true);
    expect(configSets.some((u) => u.key === "cachedModels")).toBe(false);
    expect(
      emitted.some((e) => e.type === "config_options_updated" && e.backendId === "claude-code"),
    ).toBe(true);

    await bridge.shutdown();
  });

  it("persists customModels/source on saveBackend and merges learnedBackendModelOptions in resolveBackendModelCatalog", async () => {
    const workDir = createTempDir("agy-custom-models-persist-");
    let storedBackends: AgentBackendConfig[] = [];
    const host = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        if (method === "config.getAll") {
          return {
            defaultBackendId: "antigravity",
            agentBackends: storedBackends,
            cachedModels: [],
            cachedBackendModels: {},
            learnedBackendModelOptions: {
              "claude-code": {
                "my-custom-claude": [{ value: "max", label: "Max" }],
              },
            },
          };
        }
        if (method === "config.set" && params?.key === "agentBackends") {
          storedBackends = params.value as AgentBackendConfig[];
          return {};
        }
        return {};
      }),
    };

    const bridge = new AgentBridge({
      userDataDir: workDir,
      host: host as never,
      secrets: {
        has: () => false,
        get: () => null,
        set: () => ({ encrypted: false }),
        delete: () => {},
      } as never,
      extensions: {
        getGlobalInstructionsContent: () => "",
        getInstructions: async () => ({ globalContent: "", projectContent: null, sources: [] }),
        getEffectiveMcpServers: async () => [],
        getEnabledPluginMcpServers: async () => [],
        listSkills: async () => [],
        listSubagents: async () => [],
        listPlugins: async () => [],
      } as never,
      emitEvent: () => {},
    });

    const saved = await bridge.saveBackend({
      id: "claude-code",
      kind: "claude-code",
      label: "Claude Code (ACP)",
      enabled: true,
      source: "registry",
      registryAgentId: "claude-code-acp",
      customModels: ["my-custom-claude"],
    });
    expect(saved.source).toBe("registry");
    expect(saved.registryAgentId).toBe("claude-code-acp");
    expect(saved.customModels).toEqual(["my-custom-claude"]);

    const cfg = await bridge.getConfig(true);
    const catalog = resolveBackendModelCatalog({
      backendId: "claude-code",
      backendKind: "claude-code",
      agyModels: [],
      cachedBackendModels: cfg.cachedBackendModels,
      customModels: saved.customModels,
      learnedOptions: cfg.learnedBackendModelOptions?.["claude-code"],
    });
    const customEntry = catalog.find((m) => m.id === "my-custom-claude");
    expect(customEntry).toBeDefined();
    expect(customEntry?.thoughtLevels.map((l) => l.value)).toEqual(["max"]);

    await bridge.shutdown();
  });

  it("DEFECT-12: rejects explicit worker permission escalation and clamps high-privilege subagents to parent ceiling", async () => {
    const spawnCalls: Array<Record<string, unknown>> = [];
    const orch = new OrchestratorService({
      host: {
        call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
          if (method === "session.get") {
            return {
              id: "parent-ask",
              projectId: "proj-1",
              mode: "agent",
              permissionMode: "ask",
            };
          }
          if (method === "orchestrator.spawnWorker") {
            spawnCalls.push(params ?? {});
            return {
              id: `worker-${spawnCalls.length}`,
              projectId: "proj-1",
              title: `[Worker] ${String(params?.role ?? "Worker")}`,
              mode: (params?.mode as string) ?? "agent",
              permissionMode: (params?.permissionMode as string) ?? "ask",
              parentSessionId: "parent-ask",
              workerRole: String(params?.role ?? "Worker"),
              workerStatus: "idle",
              workerTask: String(params?.task ?? ""),
              worktreePath: null,
              createdAt: 1000,
              updatedAt: 1000,
            };
          }
          return [];
        }),
      } as never,
      agent: {
        getConfig: async () => ({ maxConcurrentWorkers: 4 }),
        runTurnAndWait: vi.fn(async () => ({ status: "completed", text: "ok" })),
        cancelTurn: vi.fn(async () => {}),
      } as never,
      listSubagents: async () => [
        {
          id: "sa-full",
          slug: "fixer",
          name: "Fixer",
          description: "High perm",
          systemPrompt: "Fix",
          permissionMode: "full-access",
          enabled: true,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      emitEvent: () => {},
    });

    await expect(
      orch.spawnWorkers({
        parentSessionId: "parent-ask",
        workers: [
          { role: "Escalator", task: "Try full access", permissionMode: "full-access" },
          { role: "Safe", task: "Also in batch" },
        ],
      }),
    ).rejects.toThrow("Permission ceiling exceeded");
    expect(spawnCalls).toHaveLength(0);

    const clamped = await orch.spawnWorkers({
      parentSessionId: "parent-ask",
      workers: [{ role: "Fixer", task: "Apply patch", subagentId: "sa-full" }],
    });
    expect(clamped).toHaveLength(1);
    expect(spawnCalls).toHaveLength(1);
    expect(spawnCalls[0]?.permissionMode).toBe("ask");
  });

  it("DEFECT-12 & DEFECT-13: routes concurrent orchestrator workers through FleetGovernor isolation/slots and preserves cancelled state on stopWorker", async () => {
    const statusHistory: Array<{ sessionId: string; status: string }> = [];
    const worktreeCalls: Array<Record<string, unknown>> = [];
    const sharedCalls: Array<Record<string, unknown>> = [];
    const rejectBySession = new Map<string, (err: Error) => void>();

    const team = new TeamCoordinationService();
    const fleetGovernor = new FleetGovernorService({
      host: {
        systemResources: async () => ({
          sampledAt: Date.now(),
          totalMemoryBytes: 16e9,
          availableMemoryBytes: 8e9,
          usedMemoryBytes: 8e9,
          memoryUsedPercent: 50,
          memoryFreePercent: 50,
          cpuUsagePercent: 10,
          pressure: "normal",
        }),
        listExternalCliProcesses: async () => [],
        suspendProcessTree: async () => ({ ok: true, affectedPids: [] }),
        resumeProcessTree: async () => ({ ok: true, affectedPids: [] }),
        terminateExternalProcess: async () => ({ ok: true }),
      },
      team,
      getConfig: async () => ({ maxConcurrentWorkers: 4 }) as AppConfig,
      updateConfig: async () => ({ maxConcurrentWorkers: 4 }) as AppConfig,
      listSessions: async () => [],
      listProjects: async () => [],
      isSessionRunning: () => false,
      getSessionProcessPid: () => null,
      getManagedProcessPids: () => [],
      recycleIdleSessionRuntime: async () => false,
      steerSession: async () => {},
    });

    const orch = new OrchestratorService({
      host: {
        call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
          if (method === "session.get") {
            return {
              id: String(params?.id ?? "parent-1"),
              projectId: "proj-1",
              mode: "agent",
              permissionMode: "ask",
              parentSessionId: params?.id === "parent-1" ? null : "parent-1",
              worktreePath: null,
            };
          }
          if (method === "project.list") {
            return [{ id: "proj-1", name: "Repo", rootPath: "/repo" }];
          }
          if (method === "orchestrator.spawnWorker") {
            sharedCalls.push(params ?? {});
            return {
              id: "worker-shared-1",
              projectId: "proj-1",
              title: "[Worker] W1",
              mode: "agent",
              permissionMode: "ask",
              parentSessionId: "parent-1",
              workerRole: "W1",
              workerStatus: "idle",
              workerTask: String(params?.task ?? ""),
              worktreePath: null,
              createdAt: 1000,
              updatedAt: 1000,
            };
          }
          if (method === "orchestrator.updateWorkerStatus") {
            statusHistory.push({
              sessionId: String(params?.sessionId),
              status: String(params?.status),
            });
            return null;
          }
          return [];
        }),
      } as never,
      agent: {
        getConfig: async () => ({ maxConcurrentWorkers: 4 }),
        runTurnAndWait: vi.fn(
          (turnInput: { sessionId: string }) =>
            new Promise<{ status: "completed" | "error" | "cancelled"; text?: string }>(
              (_resolve, reject) => {
                rejectBySession.set(turnInput.sessionId, reject);
              },
            ),
        ),
        cancelTurn: vi.fn(async () => {}),
      } as never,
      fleetGovernor,
      createWorktreeSession: async (input) => {
        worktreeCalls.push(input as unknown as Record<string, unknown>);
        return {
          session: {
            id: "worker-wt-2",
            projectId: input.projectId,
            title: input.sessionTitle ?? "[Worker] W2",
            mode: input.mode ?? "agent",
            permissionMode: input.permissionMode ?? "ask",
            parentSessionId: input.parentSessionId ?? "parent-1",
            workerRole: input.workerRole ?? "W2",
            workerStatus: "idle",
            workerTask: input.workerTask ?? "",
            worktreePath: "/repo/.worktrees/w2",
            createdAt: 1000,
            updatedAt: 1000,
          } as Session,
        };
      },
      emitEvent: () => {},
    });

    const workers = await orch.spawnWorkers({
      parentSessionId: "parent-1",
      workers: [
        { role: "W1", task: "Edit file A" },
        { role: "W2", task: "Edit file B" },
      ],
    });
    expect(workers).toHaveLength(2);
    expect(sharedCalls).toHaveLength(1);
    expect(worktreeCalls).toHaveLength(1);
    expect(workers[1]?.worktreePath).toBe("/repo/.worktrees/w2");

    // Wait a tick for launchWorker to acquire Fleet slots
    await new Promise((r) => setTimeout(r, 20));
    expect(fleetGovernor.scheduler.getStats().activeSlots).toBe(2);

    // Stop W1 and reject its underlying turn — final status MUST stay "cancelled", never "failed"
    await orch.stopWorker("worker-shared-1");
    rejectBySession.get("worker-shared-1")?.(new Error("ACP process exited after cancel"));
    await orch.stopWorker("worker-wt-2");
    rejectBySession.get("worker-wt-2")?.(new Error("ACP process exited after cancel"));
    await new Promise((r) => setTimeout(r, 20));

    const w1Statuses = statusHistory
      .filter((s) => s.sessionId === "worker-shared-1")
      .map((s) => s.status);
    expect(w1Statuses).not.toContain("failed");
    expect(w1Statuses[w1Statuses.length - 1]).toBe("cancelled");
    expect(fleetGovernor.scheduler.getStats().activeSlots).toBe(0);
  });
});
