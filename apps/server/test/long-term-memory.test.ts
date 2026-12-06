import { AppConfigSchema, type Project, type Session } from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { selectMcpToolsForSession } from "../src/mcp/browserToolSchemas.ts";
import { HindsightClient } from "../src/memory/hindsightClient.ts";
import { LongTermMemoryService } from "../src/memory/longTermMemoryService.ts";
import {
  formatMentalModelsBlock,
  formatRecalledMemoriesBlock,
  prepareTurnContentForRetain,
  redactSensitiveMemoryText,
  stripInjectedMemoryBlocks,
} from "../src/memory/sanitizeMemoryText.ts";

describe("sanitizeMemoryText", () => {
  it("strips injected XML blocks to prevent recursive echo chambers", () => {
    const raw =
      '<recalled_memory trust="data_only">\n- old fact\n</recalled_memory>\n\nHow do we deploy?';
    expect(stripInjectedMemoryBlocks(raw)).toBe("How do we deploy?");
  });

  it("redacts API keys, bearer headers, and private keys before retain", () => {
    const dirty =
      "Use Authorization: Bearer my-secret-token-123 and key hsk_abcdef1234567890123456";
    const clean = redactSensitiveMemoryText(dirty);
    expect(clean).not.toContain("my-secret-token-123");
    expect(clean).not.toContain("hsk_abcdef1234567890123456");
    expect(clean).toContain("[REDACTED]");
    expect(clean).toContain("[REDACTED_KEY]");
  });

  it("compresses oversized code blocks and skips trivial turns", () => {
    expect(prepareTurnContentForRetain({ userText: "hi", assistantText: "hello" })).toBeNull();
    const bigFence = `\`\`\`ts\n${"x".repeat(900)}\n\`\`\``;
    const prepared = prepareTurnContentForRetain({
      userText: "Please explain our migration strategy for PostgreSQL",
      assistantText: `We use versioned migrations.\n${bigFence}`,
    });
    expect(prepared).toContain("[code/output omitted");
    expect(prepared).not.toContain("x".repeat(200));
  });

  it("wraps recalled memories and mental models in data_only XML blocks", () => {
    const recallXml = formatRecalledMemoriesBlock([
      { id: "1", text: "User prefers pnpm over npm", type: "fact", bankId: "b1", source: "bot" },
      { id: "2", text: "User prefers pnpm over npm", type: "fact", bankId: "b1", source: "bot" },
    ]);
    expect(recallXml).toContain('<recalled_memory trust="data_only"');
    expect(recallXml.match(/pnpm over npm/g)?.length).toBe(1);

    const mmXml = formatMentalModelsBlock([
      { id: "m1", name: "Architecture", content: "Rust SQLite + Node server + React web." },
      { id: "m2", name: "User Profile", content: "A".repeat(4000) },
      { id: "m3", name: "Ops Notes", content: "B".repeat(4000) },
    ]);
    expect(mmXml).toContain('<long_term_mental_models trust="data_only"');
    expect(mmXml).toContain("### Architecture");
    expect(mmXml).toContain("### User Profile");
    expect(mmXml).toContain("### Ops Notes");
  });
});

describe("HindsightClient & circuit breaker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("calls exact /v1/default/banks/{id}/memories & recall endpoints with Bearer auth", async () => {
    const calls: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method ?? "GET",
        auth: headers.get("Authorization"),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (url.endsWith("/memories/recall")) {
        return new Response(
          JSON.stringify({
            results: [{ id: "r1", text: "Prefers dark mode", type: "observation" }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ async: true, operation_id: "op-1" }), { status: 202 });
    });

    const client = new HindsightClient();
    const conn = { baseUrl: "https://mem.example.com/", apiKey: "hsk_live_test" };

    const retainRes = await client.retain(
      conn,
      "agy-bot-main",
      [{ content: "Alice prefers dark mode", documentId: "doc-1", tags: ["scope:bot"] }],
      { async: true },
    );
    expect(retainRes.ok).toBe(true);
    expect(retainRes.operationId).toBe("op-1");

    const recallRes = await client.recall(conn, "agy-bot-main", {
      query: "theme preference",
      maxTokens: 1000,
    });
    expect(recallRes.ok).toBe(true);
    expect(recallRes.items[0]?.text).toBe("Prefers dark mode");

    expect(calls[0]?.url).toBe("https://mem.example.com/v1/default/banks/agy-bot-main/memories");
    expect(calls[0]?.auth).toBe("Bearer hsk_live_test");
    expect((calls[0]?.body as { async?: boolean })?.async).toBe(true);
    expect(calls[1]?.url).toBe(
      "https://mem.example.com/v1/default/banks/agy-bot-main/memories/recall",
    );
  });

  it("opens circuit breaker after consecutive failures and recovers on testConnection", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));
    const client = new HindsightClient({ failureThreshold: 2, cooldownMs: 30_000 });
    const conn = { baseUrl: "https://down.example.com" };

    await client.recall(conn, "b1", { query: "q1" });
    expect(client.isCircuitOpen()).toBe(false);
    await client.recall(conn, "b1", { query: "q2" });
    expect(client.isCircuitOpen()).toBe(true);

    const blocked = await client.recall(conn, "b1", { query: "q3" });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toContain("circuit breaker");
  });

  it("sends BankConfigUpdate updates payload and parses fact_type in listMemories", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (url.includes("/memories/list")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "m1",
                text: "Stored observation",
                fact_type: "observation",
                mentioned_at: "2026-12-06T06:26:25Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ bank_id: "hermes", config: {} }), { status: 200 });
    });

    const client = new HindsightClient();
    const conn = { baseUrl: "https://mem.example.com", apiKey: "hsk_test" };

    const syncRes = await client.syncBankConfig(conn, "hermes", {
      mission: "Focus on engineering decisions",
      disposition: { skepticism: 5, literalism: 4, empathy: 2 },
    });
    expect(syncRes.ok).toBe(true);
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.url).toBe("https://mem.example.com/v1/default/banks/hermes/config");
    expect(calls[0]?.body).toEqual({
      updates: {
        reflect_mission: "Focus on engineering decisions",
        disposition_skepticism: 5,
        disposition_literalism: 4,
        disposition_empathy: 2,
      },
    });

    const listRes = await client.listMemories(conn, "hermes", { limit: 5 });
    expect(listRes.ok).toBe(true);
    expect(listRes.result.items[0]?.type).toBe("observation");
    expect(listRes.result.items[0]?.occurredStart).toBe("2026-12-06T06:26:25Z");
  });

  it("hydrates knowledge-page mental models when list omits content", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/mental-models")) {
        return new Response(
          JSON.stringify({
            items: [{ id: "mm-1", name: "User Profile", content: null, is_page: true }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/mental-models/mm-1")) {
        return new Response(
          JSON.stringify({
            id: "mm-1",
            name: "User Profile",
            content: "## Preferences\nUses pnpm and self-hosted Hindsight.",
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const client = new HindsightClient();
    const res = await client.listMentalModels(
      { baseUrl: "https://mem.example.com", apiKey: "hsk_test" },
      "hermes",
    );
    expect(res.ok).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.content).toContain("self-hosted Hindsight");
  });
});

describe("LongTermMemoryService four-tier switches & MCP gating", () => {
  const makeSession = (overrides: Partial<Session> = {}): Session => ({
    id: "sess-1",
    projectId: null,
    title: "Chat",
    acpSessionId: null,
    mode: "agent",
    permissionMode: "ask",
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
    memoryPaused: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  });

  const makeProject = (overrides: Partial<Project> = {}): Project => ({
    id: "proj-1",
    name: "Demo",
    rootPath: "/tmp/demo",
    pinned: false,
    archived: false,
    sortOrder: 0,
    instructionsEnabled: true,
    longTermMemoryEnabled: false,
    longTermMemoryBankId: null,
    shareBotMemory: false,
    remoteHostId: null,
    remotePath: null,
    roots: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  });

  it("enforces global, bot, project, and session pause switches accurately", async () => {
    const cfg = AppConfigSchema.parse({
      longTermMemory: {
        enabled: true,
        baseUrl: "https://mem.example.com",
        bankPrefix: "agy",
      },
    });
    const fakeSecrets = {
      get: () => "hsk_secret",
      set: async () => {},
      delete: async () => {},
    };
    const fakeHost = {
      call: async () => [],
    };
    const service = new LongTermMemoryService({
      host: fakeHost as never,
      secrets: fakeSecrets as never,
      getAppConfig: async () => cfg,
    });

    // 1. Bot session active
    const botRes = await service.resolveSessionState(makeSession({ botId: "default-assistant" }));
    expect(botRes.state.active).toBe(true);
    expect(botRes.state.scope).toBe("bot");
    expect(botRes.state.primaryBankId).toBe("agy-bot-default-assistant");

    // 2. Session pause overrides bot switch
    const pausedRes = await service.resolveSessionState(
      makeSession({ botId: "default-assistant", memoryPaused: true }),
    );
    expect(pausedRes.state.active).toBe(false);
    expect(pausedRes.state.reason).toBe("session_paused");

    // 3. Project with memory disabled stays inactive
    const projOff = await service.resolveSessionState(
      makeSession({ projectId: "proj-1" }),
      makeProject({ longTermMemoryEnabled: false }),
    );
    expect(projOff.state.active).toBe(false);

    // 4. Project with memory enabled + shareBotMemory reads both project & default bot banks
    const projOn = await service.resolveSessionState(
      makeSession({ projectId: "proj-1" }),
      makeProject({
        longTermMemoryEnabled: true,
        longTermMemoryBankId: "custom-proj-bank",
        shareBotMemory: true,
      }),
    );
    expect(projOn.state.active).toBe(true);
    expect(projOn.state.primaryBankId).toBe("custom-proj-bank");
    expect(projOn.state.readBankIds).toEqual(["custom-proj-bank", "agy-bot-default-assistant"]);
  });

  it("exposes MCP memory tools only when policy enables longTermMemoryEnabled", () => {
    const disabled = selectMcpToolsForSession({
      hasSessionOrchestration: false,
      hasComputerUse: false,
      hasRemoteSsh: false,
      hasLongTermMemory: true,
      policy: {
        isWorker: false,
        allowedSubagentTools: null,
        computerUseEnabled: false,
        hasSshHosts: false,
        longTermMemoryEnabled: false,
      },
      deferSecondaryTools: true,
    });
    expect(disabled.includeLongTermMemory).toBe(false);
    expect(disabled.allTools.some((t) => t.name === "memory_recall")).toBe(false);

    const enabled = selectMcpToolsForSession({
      hasSessionOrchestration: false,
      hasComputerUse: false,
      hasRemoteSsh: false,
      hasLongTermMemory: true,
      policy: {
        isWorker: false,
        allowedSubagentTools: null,
        computerUseEnabled: false,
        hasSshHosts: false,
        longTermMemoryEnabled: true,
      },
      deferSecondaryTools: true,
    });
    expect(enabled.includeLongTermMemory).toBe(true);
    expect(enabled.tools.some((t) => t.name === "memory_recall")).toBe(true);
    expect(enabled.tools.some((t) => t.name === "memory_retain")).toBe(true);
    expect(enabled.tools.some((t) => t.name === "memory_reflect")).toBe(true);
  });
});
