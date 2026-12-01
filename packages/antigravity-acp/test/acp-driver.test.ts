import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AcpNormalizedEvent, classifyModelGroup } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpSessionPool,
  AcpSessionRuntime,
  ANTIGRAVITY_AUTH_STDOUT_PREFIX,
  buildAgyArgs,
  buildAgyEnv,
  classifyAntigravityVersion,
  cleanupCliQuotaHome,
  cleanupManagedAgentFiles,
  createAntigravityStdoutFilter,
  extractPlanTodoSteps,
  extractQuestionsFromElicitation,
  formatAcpMcpServers,
  isAgyAuthRequiredOutput,
  isCompatibleAntigravityVersion,
  isOAuthPlanAuthMethod,
  parseAcpAccountTier,
  parseAcpRuntimeRetryLine,
  parseAgyUsageJson,
  parseAuthorizationUrl,
  prepareCliQuotaEnv,
  prepareProfile,
  syncManagedAgentFile,
  validateLoginResponse,
} from "../src/index.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("antigravity-acp unit helpers", () => {
  it("validates version compatibility and env scrubbing", () => {
    expect(isCompatibleAntigravityVersion("1.5.17")).toBe(true);
    expect(isCompatibleAntigravityVersion("1.5.0")).toBe(false);

    const base = fs.mkdtempSync(path.join(os.tmpdir(), "agy-prof-test-"));
    tempDirs.push(base);
    const profile = prepareProfile(base);
    process.env.CHROME_CRASHPAD_PIPE_NAME = "should-be-stripped";
    process.env.GEMINI_API_KEY = "ambient-leak";

    const env = buildAgyEnv({
      profile,
      tempDir: base,
      authMethod: "oauth-personal",
    });

    expect(env.GEMINI_HOME).toBe(profile.geminiHome);
    expect(env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("true");
    expect(env.AGY_ACP_FORCE_FILE_STORAGE).toBe("1");
    expect(env.CHROME_CRASHPAD_PIPE_NAME).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.NO_PROXY).toContain("127.0.0.1");
    expect(env.NO_PROXY).toContain("localhost");
    expect(env.no_proxy).toBe(env.NO_PROXY);

    const customProxyEnv = buildAgyEnv({
      profile,
      tempDir: base,
      authMethod: "oauth-personal",
      networkProxy: { mode: "custom", url: "http://127.0.0.1:7897", bypass: "internal.corp" },
    });
    expect(customProxyEnv.NO_PROXY).toBe("internal.corp,127.0.0.1,localhost");
  });

  it("filters non-JSON auth prefix lines on stdout and validates OAuth login responses", async () => {
    const authUrl =
      "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fexample.com%2Fcb&state=xyz123";
    let captured = "";

    const filter = createAntigravityStdoutFilter({
      onAuthorizationUrl: (parsed) => {
        captured = parsed.authorizationUrl;
      },
    });

    const writer = filter.writable.getWriter();
    const reader = filter.readable.getReader();

    const encoder = new TextEncoder();
    void writer.write(
      encoder.encode(`${ANTIGRAVITY_AUTH_STDOUT_PREFIX}${authUrl}\n{"jsonrpc":"2.0","id":1}\n`),
    );
    void writer.close();

    const chunks: Uint8Array[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
    }

    const out = Buffer.concat(chunks).toString("utf8");
    expect(captured).toBe(authUrl);
    expect(out).toBe('{"jsonrpc":"2.0","id":1}\n');

    const parsed = parseAuthorizationUrl(authUrl);
    expect(validateLoginResponse(parsed, "4/0A-plain-code")).toBe("4/0A-plain-code");
    expect(validateLoginResponse(parsed, "https://example.com/cb?state=xyz123&code=abc")).toBe(
      "https://example.com/cb?state=xyz123&code=abc",
    );
    expect(validateLoginResponse(parsed, "https://example.com/cb?state=wrong&code=abc")).toBeNull();
    expect(validateLoginResponse(parsed, "line1\nline2")).toBeNull();
  });

  it("normalizes ACP standard plan entries into TodoStep checklist items", () => {
    const steps = extractPlanTodoSteps([
      { content: "Inspect FastAPI routes", priority: "high", status: "completed" },
      { content: "Run pytest suite", priority: "medium", status: "in_progress" },
      { content: "Document findings", priority: "low", status: "pending" },
      { content: "Legacy step", priority: "low", status: "cancelled" },
    ]);
    expect(steps).toEqual([
      { title: "Inspect FastAPI routes", status: "done" },
      { title: "Run pytest suite", status: "in_progress" },
      { title: "Document findings", status: "pending" },
      { title: "Legacy step", status: "skipped" },
    ]);
  });

  it("builds --add-dir flags for multi-root workspaces and filters disabled MCP servers", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "agy-args-test-"));
    tempDirs.push(base);
    const profile = prepareProfile(base);

    const args = buildAgyArgs(profile, [], ["/repo/backend", "/repo/shared", "/repo/backend", " "]);
    expect(args).toEqual([
      "acp",
      "--gemini-dir",
      profile.geminiHome,
      "--app-data-dir",
      "antigravity-acp",
      "--disable-telemetry",
      "--add-dir",
      "/repo/backend",
      "--add-dir",
      "/repo/shared",
    ]);

    const cleansedArgs = buildAgyArgs(profile, [], [], {
      includeDefaultCustomizations: false,
      logFilePath: "/tmp/acp-runtime.log",
    });
    expect(cleansedArgs).toEqual([
      "acp",
      "--gemini-dir",
      profile.geminiHome,
      "--app-data-dir",
      "antigravity-acp",
      "--disable-telemetry",
      "--include-default-customizations=false",
      "--log-file",
      "/tmp/acp-runtime.log",
    ]);

    const agentFile = syncManagedAgentFile(profile, "pi-default", "You are PI-Desktop.");
    const agentContent = fs.readFileSync(agentFile, "utf8");
    expect(agentContent).toContain("name: pi-default");
    expect(agentContent).toContain("mainAgent: true");
    expect(agentContent).toContain("You are PI-Desktop.");

    cleanupManagedAgentFiles(profile);
    expect(fs.existsSync(agentFile)).toBe(false);

    const retry429 = parseAcpRuntimeRetryLine(
      "I1126 23:56:24.339631 368 run.go:308] Run: attempt 2 failed (transport error (ResourceExhausted, HTTP 429): RESOURCE_EXHAUSTED (code 429)), retrying in 6.313024791s",
    );
    expect(retry429).not.toBeNull();
    expect(retry429?.attempt).toBe(2);
    expect(retry429?.isRateLimit).toBe(true);
    expect(retry429?.retrySeconds).toBe(6);
    expect(retry429?.summary).toContain("HTTP 429");
    expect(parseAcpRuntimeRetryLine("unrelated log line")).toBeNull();

    // Official ACP _meta.antigravity.tier parsing + model family grouping
    expect(
      parseAcpAccountTier({
        antigravity: {
          tier: { name: "Google AI Ultra", id: "g1-ultra-tier", upgradeUri: "" },
        },
      }),
    ).toEqual({
      name: "Google AI Ultra",
      id: "g1-ultra-tier",
      multiple: "20x",
      upgradeUri: null,
    });
    expect(
      parseAcpAccountTier({
        antigravity: {
          tier: { name: "Google AI Ultra Lite", id: "g1-ultra-lite-tier" },
        },
      })?.multiple,
    ).toBe("5x");
    expect(
      parseAcpAccountTier({
        antigravity: {
          tier: { name: "Google AI Pro", id: "g1-pro-tier" },
        },
      })?.multiple,
    ).toBeNull();
    expect(isOAuthPlanAuthMethod("oauth-personal")).toBe(true);
    expect(isOAuthPlanAuthMethod("oauth-business")).toBe(true);
    expect(isOAuthPlanAuthMethod("gemini-api-key")).toBe(false);
    expect(isOAuthPlanAuthMethod("agent-platform")).toBe(false);
    expect(isAgyAuthRequiredOutput("Authentication required. Opening browser...")).toBe(true);
    expect(isAgyAuthRequiredOutput('{"status":"SUCCESS"}')).toBe(false);
    expect(parseAcpAccountTier({ antigravity: { tier: { name: "  " } } })).toBeNull();
    expect(parseAcpAccountTier(null)).toBeNull();
    expect(classifyModelGroup("gemini-4-neon")).toBe("gemini");
    expect(classifyModelGroup("claude-sonnet-4-6")).toBe("claude");
    expect(classifyModelGroup("gpt-5.4")).toBe("gpt");
    expect(classifyModelGroup("o3-mini")).toBe("gpt");
    expect(classifyModelGroup("llama-4-scout")).toBe("other");

    // Official `agy -p /usage --output-format json` parser (handles leading proxy banner lines)
    const sampleUsageStdout = `[proxy] ON -> http://127.0.0.1:7897\n${JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          description: "Quota policy",
          groups: [
            {
              name: "Gemini Models",
              description: "Models within this group: Gemini 4 Neon",
              buckets: [
                {
                  id: "gemini-weekly",
                  name: "Weekly Limit Remaining",
                  window: "weekly",
                  remaining_fraction: 0.9055,
                  reset_time: "2026-12-03T07:05:23Z",
                },
                {
                  id: "gemini-5h",
                  name: "Five Hour Limit Remaining",
                  window: "5h",
                  remaining_fraction: 0.8983,
                  reset_time: "2026-11-27T11:47:08Z",
                },
              ],
            },
          ],
        },
      },
    })}`;
    const parsedUsage = parseAgyUsageJson(sampleUsageStdout, 1700000000000, "default");
    expect(parsedUsage).not.toBeNull();
    expect(parsedUsage?.groups).toHaveLength(1);
    expect(parsedUsage?.groups[0]?.name).toBe("Gemini Models");
    // 5h sorted before weekly
    expect(parsedUsage?.groups[0]?.buckets[0]?.window).toBe("5h");
    expect(parsedUsage?.groups[0]?.buckets[0]?.remainingFraction).toBeCloseTo(0.8983, 4);
    expect(parsedUsage?.groups[0]?.buckets[1]?.window).toBe("weekly");
    expect(parseAgyUsageJson("not json")).toBeNull();
    expect(parseAgyUsageJson(JSON.stringify({ status: "ERROR", error: "signed out" }))).toBeNull();

    // Edge cases: Proto3 omitted 0% remaining_fraction, 1970 epoch reset_time, window inference, models extraction
    const nowMs = Date.parse("2026-12-01T00:00:00Z");
    const edgeUsage = parseAgyUsageJson(
      JSON.stringify({
        status: "SUCCESS",
        command: {
          name: "usage",
          data: {
            groups: [
              {
                name: "Gemini Models",
                description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon.",
                models: ["Gemini 4 Neon", { name: "Gemini 4 Argon" }],
                buckets: [
                  {
                    id: "b-disabled",
                    name: "Five Hour Limit",
                    disabled: true,
                    reset_time: "1970-01-01T00:00:00Z",
                  },
                  {
                    id: "b-future-zero",
                    name: "Quota Bucket",
                    reset_time: "2026-12-01T03:00:00Z",
                  },
                  {
                    id: "b-weekly-zero",
                    name: "Weekly Quota",
                    reset_time: "2026-12-05T00:00:00Z",
                  },
                ],
              },
            ],
          },
        },
      }),
      nowMs,
      "default",
    );
    expect(edgeUsage).not.toBeNull();
    expect(edgeUsage?.groups[0]?.models).toEqual([
      "Gemini 4 Neon",
      "Gemini 4 Argon",
      "Gemini 4 Carbon",
    ]);
    const edgeBuckets = edgeUsage?.groups[0]?.buckets ?? [];
    expect(edgeBuckets.find((b) => b.id === "b-disabled")).toMatchObject({
      window: "5h",
      remainingFraction: 0,
      resetTime: null,
    });
    expect(edgeBuckets.find((b) => b.id === "b-future-zero")).toMatchObject({
      window: "5h",
      remainingFraction: 0,
      resetTime: "2026-12-01T03:00:00Z",
    });
    expect(edgeBuckets.find((b) => b.id === "b-weekly-zero")).toMatchObject({
      window: "weekly",
      remainingFraction: 0,
      resetTime: "2026-12-05T00:00:00Z",
    });

    // Isolated CLI quota env mirrors AGY Desktop's ACP OAuth token without requiring global `agy` CLI login
    fs.writeFileSync(profile.tokenPath, "fake-oauth-token-payload", "utf8");
    const quotaEnv = prepareCliQuotaEnv(
      profile,
      buildAgyEnv({ profile, tempDir: base, authMethod: "oauth-personal" }),
    );
    expect(quotaEnv.env.USERPROFILE).toBe(quotaEnv.cliHome);
    expect(quotaEnv.env.HOME).toBe(quotaEnv.cliHome);
    expect(fs.readFileSync(quotaEnv.cliTokenPath, "utf8")).toBe("fake-oauth-token-payload");
    cleanupCliQuotaHome(profile);
    expect(fs.existsSync(quotaEnv.cliHome)).toBe(false);

    const formatted = formatAcpMcpServers([
      {
        name: "fs-enabled",
        transport: "stdio",
        command: "npx",
        args: ["-y", "mcp-fs"],
        env: { ROOT: "/tmp" },
        enabled: true,
      },
      {
        name: "disabled-srv",
        transport: "stdio",
        command: "node",
        args: ["server.js"],
        enabled: false,
      },
      {
        name: "remote-http",
        transport: "http",
        url: "http://localhost:8080/mcp",
        headers: { Authorization: "Bearer tok" },
        enabled: true,
      },
    ]);
    expect(formatted).toHaveLength(2);
    expect(formatted[0]).toMatchObject({
      name: "fs-enabled",
      command: "npx",
      args: ["-y", "mcp-fs"],
      env: [{ name: "ROOT", value: "/tmp" }],
    });
    expect(formatted[1]).toMatchObject({
      type: "http",
      name: "remote-http",
      url: "http://localhost:8080/mcp",
      headers: [{ name: "Authorization", value: "Bearer tok" }],
    });
  });

  it("isolates multiple profiles and injects env cleanly for all 4 auth methods", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "agy-auth4-test-"));
    tempDirs.push(base);

    const profA = prepareProfile(base, "work-corp");
    const profB = prepareProfile(base, "personal-lab");
    expect(profA.geminiHome).not.toBe(profB.geminiHome);
    expect(profA.tokenPath).not.toBe(profB.tokenPath);
    expect(buildAgyArgs(profA)).toContain(profA.geminiHome);
    expect(buildAgyArgs(profB)).toContain(profB.geminiHome);

    // Seed ambient conflicting env vars to verify strict scrubbing
    process.env.GEMINI_API_KEY = "ambient-key";
    process.env.GOOGLE_CLOUD_PROJECT = "ambient-gcp";
    process.env.GOOGLE_GENAI_USE_VERTEXAI = "1";
    process.env.AGY_ACP_ENABLE_OAUTH = "1";

    // 1. oauth-personal
    const envPersonal = buildAgyEnv({
      profile: profB,
      tempDir: base,
      authMethod: "oauth-personal",
      apiKey: "should-not-leak",
      vertexProject: "should-not-leak",
    });
    expect(envPersonal.GEMINI_HOME).toBe(profB.geminiHome);
    expect(envPersonal.AGY_ACP_FORCE_FILE_STORAGE).toBe("1");
    expect(envPersonal.AGY_ACP_ENABLE_OAUTH).toBeUndefined();
    expect(envPersonal.GEMINI_API_KEY).toBeUndefined();
    expect(envPersonal.GOOGLE_GENAI_USE_VERTEXAI).toBeUndefined();

    // 2. oauth-business
    const envBusiness = buildAgyEnv({
      profile: profA,
      tempDir: base,
      authMethod: "oauth-business",
      apiKey: "should-not-leak",
    });
    expect(envBusiness.GEMINI_HOME).toBe(profA.geminiHome);
    expect(envBusiness.AGY_ACP_FORCE_FILE_STORAGE).toBe("1");
    expect(envBusiness.AGY_ACP_ENABLE_OAUTH).toBe("1");
    expect(envBusiness.GEMINI_API_KEY).toBeUndefined();
    expect(envBusiness.GOOGLE_GENAI_USE_VERTEXAI).toBeUndefined();

    // 3. gemini-api-key
    const envApiKey = buildAgyEnv({
      profile: profA,
      tempDir: base,
      authMethod: "gemini-api-key",
      apiKey: "sk-live-secret-123",
      vertexProject: "should-not-leak",
    });
    expect(envApiKey.GEMINI_API_KEY).toBe("sk-live-secret-123");
    expect(envApiKey.AGY_ACP_ENABLE_OAUTH).toBeUndefined();
    expect(envApiKey.GOOGLE_GENAI_USE_VERTEXAI).toBeUndefined();
    expect(envApiKey.GOOGLE_CLOUD_PROJECT).toBeUndefined();

    // 4. agent-platform (Vertex AI)
    const envVertex = buildAgyEnv({
      profile: profA,
      tempDir: base,
      authMethod: "agent-platform",
      apiKey: "should-not-leak",
      vertexProject: "prod-ai-proj",
      vertexLocation: "us-central1",
      vertexCredentialsPath: "/secure/sa.json",
    });
    expect(envVertex.GOOGLE_GENAI_USE_VERTEXAI).toBe("1");
    expect(envVertex.GOOGLE_CLOUD_PROJECT).toBe("prod-ai-proj");
    expect(envVertex.GOOGLE_CLOUD_LOCATION).toBe("us-central1");
    expect(envVertex.GOOGLE_APPLICATION_CREDENTIALS).toBe("/secure/sa.json");
    expect(envVertex.GEMINI_API_KEY).toBeUndefined();
    expect(envVertex.AGY_ACP_ENABLE_OAUTH).toBeUndefined();

    // Version classification
    expect(classifyAntigravityVersion(false, null)).toBe("missing");
    expect(classifyAntigravityVersion(true, "1.5.0")).toBe("outdated");
    expect(classifyAntigravityVersion(true, "1.5.1")).toBe("compatible");
    expect(classifyAntigravityVersion(true, "1.5.12")).toBe("recommended");
  });
});

describe("AcpSessionRuntime mock ACP integration", () => {
  it("completes initialize, streams text/thought/update_steps, and splits permission vs interaction_* ask", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mock-acp-"));
    tempDirs.push(dir);

    const mockAgentPath = path.join(dir, "mock-acp.mjs");
    fs.writeFileSync(
      mockAgentPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

// Emit a non-JSON auth prefix line first to verify stream-filter resilience
process.stdout.write("Open the following link to authenticate the ACP server: https://accounts.google.com/o/oauth2/v2/auth?state=s1\\n");

let nextServerId = 100;
const pending = new Map();

function callClient(method, params) {
  const id = nextServerId++;
  send({ jsonrpc: "2.0", id, method, params });
  return new Promise((resolve) => pending.set(id, resolve));
}

rl.on("line", async (line) => {
  const msg = JSON.parse(line);
  if (msg.id && !msg.method && pending.has(msg.id)) {
    const res = pending.get(msg.id);
    pending.delete(msg.id);
    res(msg.result);
    return;
  }
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        agentInfo: { name: "mock-agy", version: "1.5.17" },
        agentCapabilities: { promptCapabilities: { image: true } },
        authMethods: [],
      },
    });
  } else if (msg.method === "session/new") {
    globalThis.__receivedMcpServers = msg.params.mcpServers ?? [];
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessionId: "acp-sess-1",
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "gemini-pro",
            options: [{ value: "gemini-pro", name: "Gemini Pro" }],
          },
          {
            id: "thought_level",
            name: "Thinking",
            category: "thought_level",
            type: "select",
            currentValue: "high",
            options: [
              { value: "low", name: "Low" },
              { value: "high", name: "High" },
            ],
          },
        ],
      },
    });
  } else if (msg.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "acp-sess-1",
        update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking..." } },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "acp-sess-1",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "tc-steps",
          title: "Run update_steps",
          kind: "other",
          status: "completed",
          rawInput: { steps: [{ title: "Inspect repo", status: "done" }] },
        },
      },
    });

    // 1. Send an interaction_* ask question
    const askRes = await callClient("session/request_permission", {
      sessionId: "acp-sess-1",
      toolCall: {
        toolCallId: "interaction_q1",
        title: "Choose framework",
        rawInput: { question: "Which framework?" },
      },
      options: [
        { optionId: "opt_react", name: "React", kind: "allow_once" },
        { optionId: "opt_vue", name: "Vue", kind: "allow_once" },
      ],
    });

    // 2. Send a real write permission request
    const permRes = await callClient("session/request_permission", {
      sessionId: "acp-sess-1",
      toolCall: {
        toolCallId: "tc-write-1",
        title: "Write hello.ts",
        kind: "edit",
        rawInput: { Path: "hello.ts" },
      },
      options: [
        { optionId: "allow_once", name: "Allow", kind: "allow_once" },
        { optionId: "reject_once", name: "Deny", kind: "reject_once" },
      ],
    });

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "acp-sess-1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text:
              "Choice=" +
              askRes.outcome.optionId +
              ",Perm=" +
              permRes.outcome.optionId +
              ",MCP=" +
              (globalThis.__receivedMcpServers ?? []).map((s) => s.name).join(","),
          },
        },
      },
    });

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "acp-sess-1",
        update: {
          sessionUpdate: "usage_update",
          used: 396000,
          size: 1048576,
        },
      },
    });

    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        stopReason: "end_turn",
        usage: {
          inputTokens: 10900,
          outputTokens: 1100,
          cachedReadTokens: 1200000,
          totalTokens: 1300000,
        },
      },
    });
  }
});
`,
      "utf8",
    );

    const events: AcpNormalizedEvent[] = [];
    const profile = prepareProfile(dir);
    const runtime = new AcpSessionRuntime({
      sessionId: "local-s1",
      cwd: dir,
      binaryPath: process.execPath,
      customArgs: [mockAgentPath],
      mcpServers: [
        {
          name: "active-mcp",
          transport: "stdio",
          command: "npx",
          args: ["-y", "demo"],
          enabled: true,
        },
        {
          name: "inactive-mcp",
          transport: "http",
          url: "http://localhost:9999",
          enabled: false,
        },
      ],
      profile,
      authMethod: "oauth-personal",
      callbacks: {
        onEvent: (ev) => events.push(ev),
        evaluatePermission: async () => ({
          decision: "ask",
          toolKey: "edit:write_hello_ts",
          reason: "ask mode",
        }),
        awaitUserPermission: async () => ({ decision: "allow_once" }),
        awaitUserAsk: async () => ({ optionIds: ["opt_react"] }),
        readWorkspaceTextFile: async () => "file-content",
      },
    });

    const started = await runtime.start();
    expect(started.acpSessionId).toBe("acp-sess-1");
    expect(started.models[0]?.id).toBe("gemini-pro");
    expect(started.currentThoughtLevel).toBe("high");

    const promptRes = await runtime.sendPrompt("turn-1", "Hello");
    expect(promptRes.stopReason).toBe("end_turn");

    await runtime.stop();

    expect(events.some((e) => e.type === "auth_url")).toBe(true);
    expect(events.some((e) => e.type === "thinking_delta" && e.delta === "Thinking...")).toBe(true);
    expect(
      events.some((e) => e.type === "todo_steps_updated" && e.steps[0]?.title === "Inspect repo"),
    ).toBe(true);
    expect(
      events.some((e) => e.type === "ask_question" && e.request.title === "Choose framework"),
    ).toBe(true);
    expect(
      events.some(
        (e) => e.type === "permission_request" && e.request.toolTitle === "Write hello.ts",
      ),
    ).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === "text_delta" && e.delta === "Choice=opt_react,Perm=allow_once,MCP=active-mcp",
      ),
    ).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === "usage_updated" &&
          e.contextUsed === 396_000 &&
          e.contextWindow === 1_048_576 &&
          e.inputTokens === 0,
      ),
    ).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === "usage_updated" &&
          e.turnTotalTokens === 1_300_000 &&
          e.cachedReadTokens === 1_200_000 &&
          e.contextUsed === undefined,
      ),
    ).toBe(true);
  });

  it("claims a pre-warmed standby runtime in AcpSessionPool without re-running initialize", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-standby-acp-"));
    tempDirs.push(dir);

    const mockAgentPath = path.join(dir, "mock-standby.mjs");
    fs.writeFileSync(
      mockAgentPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
let initCount = 0;

rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    initCount += 1;
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        agentInfo: { name: "mock-standby", version: "1.5.17" },
        agentCapabilities: {},
        authMethods: [],
      },
    });
  } else if (msg.method === "session/new") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessionId: "warm-sess-" + initCount + "-" + msg.params.cwd,
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "gemini-4-neon",
            options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }],
          },
          {
            id: "thought_level",
            name: "Thinking",
            category: "thought_level",
            type: "select",
            currentValue: "high",
            options: [
              { value: "low", name: "Low" },
              { value: "high", name: "High" },
            ],
          },
        ],
      },
    });
  } else if (msg.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "initCount=" + initCount },
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
      "utf8",
    );

    const pool = new AcpSessionPool();
    const profile = prepareProfile(dir);
    try {
      await pool.prewarmStandby({
        binaryPath: process.execPath,
        customArgs: [mockAgentPath],
        profile,
        authMethod: "oauth-personal",
      });
      expect(pool.hasWarmStandby()).toBe(true);

      const events: AcpNormalizedEvent[] = [];
      const { runtime, started, fromStandby } = await pool.ensureStarted({
        sessionId: "sess-warm-1",
        cwd: dir,
        binaryPath: process.execPath,
        customArgs: [mockAgentPath],
        profile,
        authMethod: "oauth-personal",
        callbacks: {
          onEvent: (ev) => events.push(ev),
          evaluatePermission: async () => ({ decision: "allow", toolKey: "k", reason: "ok" }),
          awaitUserPermission: async () => ({ decision: "allow_once" }),
          awaitUserAsk: async () => ({ optionIds: [] }),
          readWorkspaceTextFile: async () => "",
        },
      });

      expect(fromStandby).toBe(true);
      expect(started?.acpSessionId).toBe(`warm-sess-1-${dir}`);
      expect(runtime.currentModel).toBe("gemini-4-neon");
      expect(runtime.currentThought).toBe("high");

      const res = await runtime.sendPrompt("turn-warm", "Hello warm");
      expect(res.stopReason).toBe("end_turn");
      expect(events.some((e) => e.type === "text_delta" && e.delta === "initCount=1")).toBe(true);
    } finally {
      await pool.stopAll();
      expect(pool.hasWarmStandby()).toBe(false);
    }
  });

  it("multiplexes sessions on a single shared host, negotiates additionalDirectories, and evicts LRU idle sessions via session/close", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-multislot-acp-"));
    const extraDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-extra-root-"));
    tempDirs.push(dir, extraDir);

    const mockWithAddDirs = path.join(dir, "mock-adddirs.mjs");
    fs.writeFileSync(
      mockWithAddDirs,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        agentInfo: { name: "mock-agy", version: "1.5.18" },
        agentCapabilities: {
          sessionCapabilities: { additionalDirectories: {}, close: {}, resume: {} },
        },
        authMethods: [],
      },
    });
  } else if (msg.method === "session/new") {
    const addDirs = Array.isArray(msg.params.additionalDirectories)
      ? msg.params.additionalDirectories.join("|")
      : "";
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessionId: "multi:" + addDirs,
        configOptions: [],
      },
    });
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  }
});
`,
      "utf8",
    );

    const mockWithoutAddDirs = path.join(dir, "mock-legacy.mjs");
    fs.writeFileSync(
      mockWithoutAddDirs,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        agentInfo: { name: "mock-legacy", version: "1.5.10" },
        agentCapabilities: {},
        authMethods: [],
      },
    });
  } else if (msg.method === "session/new") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { sessionId: "legacy-sess", configOptions: [] },
    });
  }
});
`,
      "utf8",
    );

    const makeCallbacks = () => ({
      onEvent: () => {},
      evaluatePermission: async () => ({ decision: "allow" as const, toolKey: "k", reason: "ok" }),
      awaitUserPermission: async () => ({ decision: "allow_once" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async () => "",
    });

    const pool = new AcpSessionPool({ standbyPoolSize: 2 });
    const profile = prepareProfile(dir);
    try {
      // 1. Prewarm maintains 1 shared long-lived host and survives invalidate + re-prewarm
      await pool.prewarmStandby({
        binaryPath: process.execPath,
        customArgs: [mockWithAddDirs],
        profile,
        authMethod: "oauth-personal",
      });
      expect(pool.warmStandbyCount()).toBe(1);
      expect(pool.sharedHostCount()).toBe(1);

      await pool.invalidateStandby();
      expect(pool.warmStandbyCount()).toBe(0);
      expect(pool.sharedHostCount()).toBe(0);

      await pool.prewarmStandby({
        binaryPath: process.execPath,
        customArgs: [mockWithAddDirs],
        profile,
        authMethod: "oauth-personal",
      });
      expect(pool.warmStandbyCount()).toBe(1);

      // 2. Two back-to-back sessions (including one with additionalDirs) share the exact same OS process
      const first = await pool.ensureStarted({
        sessionId: "slot-s1",
        cwd: dir,
        additionalDirs: [extraDir],
        binaryPath: process.execPath,
        customArgs: [mockWithAddDirs],
        profile,
        authMethod: "oauth-personal",
        callbacks: makeCallbacks(),
      });
      expect(first.fromStandby).toBe(true);
      expect(first.started?.acpSessionId).toBe(`multi:${extraDir}`);

      const second = await pool.ensureStarted({
        sessionId: "slot-s2",
        cwd: dir,
        binaryPath: process.execPath,
        customArgs: [mockWithAddDirs],
        profile,
        authMethod: "oauth-personal",
        callbacks: makeCallbacks(),
      });
      expect(second.fromStandby).toBe(true);
      expect(first.runtime.hostPid).not.toBeNull();
      expect(second.runtime.hostPid).toBe(first.runtime.hostPid);
      expect(pool.sharedHostCount()).toBe(1);

      // 3. LRU idle eviction closes slot-s1 via session/close without killing the shared host or slot-s2
      const evicted = await pool.evictIdleSessions(1, () => false, "slot-s2");
      expect(evicted).toBe(1);
      expect(pool.get("slot-s1")).toBeUndefined();
      expect(pool.get("slot-s2")?.isRunning).toBe(true);
      expect(pool.sharedHostCount()).toBe(1);

      // 4. Legacy server without `additionalDirectories` capability preserves shared host and falls back to dedicated process
      await pool.prewarmStandby({
        binaryPath: process.execPath,
        customArgs: [mockWithoutAddDirs],
        profile,
        authMethod: "oauth-personal",
      });
      expect(pool.warmStandbyCount()).toBe(1);

      const legacyMulti = await pool.ensureStarted({
        sessionId: "legacy-multi",
        cwd: dir,
        additionalDirs: [extraDir],
        binaryPath: process.execPath,
        customArgs: [mockWithoutAddDirs],
        profile,
        authMethod: "oauth-personal",
        callbacks: makeCallbacks(),
      });
      expect(legacyMulti.fromStandby).toBe(false);
      expect(pool.warmStandbyCount()).toBe(1);
    } finally {
      await pool.stopAll();
    }
  });

  it("handles ACP elicitation/create form questions with clickable choices and paired _other custom answers", async () => {
    const parsed = extractQuestionsFromElicitation({
      mode: "form",
      message: "The agent has a question.",
      requestedSchema: {
        type: "object",
        properties: {
          q1: {
            type: "string",
            title: "Pick commit scope",
            oneOf: [
              { const: "1", title: "All 55 files" },
              { const: "2", title: "Only 9 ACP files" },
            ],
          },
          q1_other: {
            type: "string",
            title: "Other",
            description: "Optional free-form answer to: Pick commit scope",
          },
          q2: {
            type: "array",
            title: "Pick checks",
            items: {
              oneOf: [
                { const: "1", title: "Rust tests" },
                { const: "2", title: "Lint" },
              ],
            },
          },
          q2_other: {
            type: "string",
            title: "Other",
          },
        },
      },
    });
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      fieldKey: "q1",
      otherFieldKey: "q1_other",
      multiSelect: false,
      title: "Pick commit scope",
    });
    expect(parsed[0]?.askOptions).toEqual([
      { optionId: "1", label: "All 55 files", description: undefined },
      { optionId: "2", label: "Only 9 ACP files", description: undefined },
    ]);
    expect(parsed[1]).toMatchObject({
      fieldKey: "q2",
      otherFieldKey: "q2_other",
      multiSelect: true,
    });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-elicit-acp-"));
    tempDirs.push(dir);
    const mockPath = path.join(dir, "mock-elicit.mjs");
    fs.writeFileSync(
      mockPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
let nextId = 200;
const pending = new Map();
function callClient(method, params) {
  const id = nextId++;
  send({ jsonrpc: "2.0", id, method, params });
  return new Promise((resolve) => pending.set(id, resolve));
}
rl.on("line", async (line) => {
  const msg = JSON.parse(line);
  if (msg.id && !msg.method && pending.has(msg.id)) {
    const res = pending.get(msg.id);
    pending.delete(msg.id);
    res(msg.result);
    return;
  }
  if (msg.method === "initialize") {
    globalThis.__hasFormElicitation = Boolean(msg.params?.clientCapabilities?.elicitation?.form);
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        agentInfo: { name: "mock-elicit", version: "1.5.18" },
        agentCapabilities: {},
        authMethods: [],
      },
    });
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "elicit-s1", configOptions: [] } });
  } else if (msg.method === "session/prompt") {
    const r1 = await callClient("elicitation/create", {
      sessionId: "elicit-s1",
      toolCallId: "call_q_1",
      mode: "form",
      message: "The agent has a question.",
      requestedSchema: {
        type: "object",
        properties: {
          q1: {
            type: "string",
            title: "Choose action",
            oneOf: [
              { const: "1", title: "Commit all" },
              { const: "2", title: "Commit ACP only" },
            ],
          },
          q1_other: { type: "string", title: "Other" },
        },
      },
    });
    const r2 = await callClient("elicitation/create", {
      sessionId: "elicit-s1",
      toolCallId: "call_q_2",
      mode: "form",
      message: "The agent has a question.",
      requestedSchema: {
        type: "object",
        properties: {
          q1: {
            type: "string",
            title: "Branch name",
            oneOf: [{ const: "1", title: "master" }],
          },
          q1_other: { type: "string", title: "Other" },
        },
      },
    });
    const r3 = await callClient("elicitation/create", {
      sessionId: "elicit-s1",
      toolCallId: "call_q_3",
      mode: "form",
      message: "The agent has a question.",
      requestedSchema: {
        type: "object",
        properties: {
          q1: {
            type: "array",
            title: "Select features",
            items: {
              anyOf: [
                { const: "1", title: "Timeline" },
                { const: "2", title: "Metrics" },
                { const: "3", title: "Cards" },
              ],
            },
          },
          q1_other: { type: "string", title: "Other" },
        },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "elicit-s1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text:
              "cap=" +
              String(globalThis.__hasFormElicitation) +
              ";r1=" +
              JSON.stringify(r1) +
              ";r2=" +
              JSON.stringify(r2) +
              ";r3=" +
              JSON.stringify(r3),
          },
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
      "utf8",
    );

    const events: AcpNormalizedEvent[] = [];
    let askCount = 0;
    const runtime = new AcpSessionRuntime({
      sessionId: "s-elicit",
      cwd: dir,
      binaryPath: process.execPath,
      customArgs: [mockPath],
      profile: prepareProfile(dir),
      authMethod: "oauth-personal",
      callbacks: {
        onEvent: (ev) => events.push(ev),
        evaluatePermission: async () => ({ decision: "allow", toolKey: "k", reason: "ok" }),
        awaitUserPermission: async () => ({ decision: "allow_once" }),
        awaitUserAsk: async (req) => {
          askCount += 1;
          expect(req.source).toBe("elicitation");
          if (askCount === 1) {
            return { optionIds: ["1"] };
          }
          if (askCount === 2) {
            return { optionIds: [], customAnswer: "feat/custom-branch" };
          }
          expect(req.multiSelect).toBe(true);
          return { optionIds: ["1", "3"], customAnswer: "plus dark mode" };
        },
        readWorkspaceTextFile: async () => "",
      },
    });

    try {
      await runtime.start();
      const res = await runtime.sendPrompt("turn-e1", "Ask me");
      expect(res.stopReason).toBe("end_turn");
      const text = events
        .filter((e) => e.type === "text_delta")
        .map((e) => e.delta)
        .join("");
      expect(text).toContain("cap=true");
      expect(text).toContain('r1={"action":"accept","content":{"q1":"1"}}');
      expect(text).toContain('r2={"action":"accept","content":{"q1_other":"feat/custom-branch"}}');
      expect(text).toContain(
        'r3={"action":"accept","content":{"q1":["1","3"],"q1_other":"plus dark mode"}}',
      );
    } finally {
      await runtime.stop();
    }
  });

  it("claims a Level-2 project-ready standby session in 0 RPCs without re-calling session/new", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-l2-standby-"));
    tempDirs.push(dir);

    const mockPath = path.join(dir, "mock-l2.mjs");
    fs.writeFileSync(
      mockPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
let sessionNewCount = 0;

rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        agentInfo: { name: "mock-l2", version: "1.5.18" },
        agentCapabilities: {
          sessionCapabilities: { additionalDirectories: {}, close: {}, resume: {} },
        },
        authMethods: [],
      },
    });
  } else if (msg.method === "session/new") {
    sessionNewCount += 1;
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessionId: "l2-sess-" + sessionNewCount,
        configOptions: [],
      },
    });
  } else if (msg.method === "session/resume") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { configOptions: [] },
    });
  } else if (msg.method === "session/set_config_option") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { configOptions: [] },
    });
  } else if (msg.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "newCount=" + sessionNewCount },
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
      "utf8",
    );

    const pool = new AcpSessionPool({ standbyPoolSize: 2 });
    const profile = prepareProfile(dir);
    const projectKey = JSON.stringify({ cwd: dir, dirs: [], mcp: "", builtIn: true });
    const released: string[] = [];
    const rebound: Array<[string, string]> = [];
    const events: AcpNormalizedEvent[] = [];
    const makeCallbacks = () => ({
      onEvent: (ev: AcpNormalizedEvent) => events.push(ev),
      evaluatePermission: async () => ({ decision: "allow" as const, toolKey: "k", reason: "ok" }),
      awaitUserPermission: async () => ({ decision: "allow_once" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async () => "",
    });

    try {
      await pool.prewarmProjectSession({
        prewarmSessionId: "prewarm:slot-1",
        projectKey,
        cwd: dir,
        defaultModelId: "gemini-4-neon",
        defaultThoughtLevel: "medium",
        binaryPath: process.execPath,
        customArgs: [mockPath],
        profile,
        authMethod: "oauth-personal",
        onRelease: (id) => released.push(id),
      });
      expect(pool.hasWarmProjectStandby(projectKey)).toBe(true);
      expect(pool.warmProjectStandbyCount()).toBe(1);

      // Resuming an existing session must NOT claim the brand-new project standby
      const resumed = await pool.ensureStarted({
        sessionId: "resumed-1",
        cwd: dir,
        binaryPath: process.execPath,
        customArgs: [mockPath],
        profile,
        authMethod: "oauth-personal",
        resumeAcpSessionId: "old-acp-id",
        projectStandbyKey: projectKey,
        onRebindPrewarmSession: (from, to) => rebound.push([from, to]),
        callbacks: makeCallbacks(),
      });
      expect(resumed.fromProjectStandby).toBeUndefined();
      expect(pool.hasWarmProjectStandby(projectKey)).toBe(true);
      expect(rebound).toHaveLength(0);

      // Brand-new session claims Level-2 standby directly without issuing a second session/new
      const claimed = await pool.ensureStarted({
        sessionId: "fresh-1",
        cwd: dir,
        binaryPath: process.execPath,
        customArgs: [mockPath],
        profile,
        authMethod: "oauth-personal",
        projectStandbyKey: projectKey,
        onRebindPrewarmSession: (from, to) => rebound.push([from, to]),
        callbacks: makeCallbacks(),
      });
      expect(claimed.fromStandby).toBe(true);
      expect(claimed.fromProjectStandby).toBe(true);
      expect(claimed.started?.acpSessionId).toBe("l2-sess-1");
      expect(claimed.runtime.currentModel).toBe("gemini-4-neon");
      expect(claimed.runtime.currentThought).toBe("medium");
      expect(rebound).toEqual([["prewarm:slot-1", "fresh-1"]]);
      expect(pool.hasWarmProjectStandby(projectKey)).toBe(false);

      const promptRes = await claimed.runtime.sendPrompt("turn-l2", "hi");
      expect(promptRes.stopReason).toBe("end_turn");
      const text = events
        .filter((e) => e.type === "text_delta")
        .filter((e) => e.sessionId === "fresh-1")
        .map((e) => e.delta)
        .join("");
      expect(text).toBe("newCount=1");

      // Invalidating standby releases unclaimed placeholder token
      await pool.prewarmProjectSession({
        prewarmSessionId: "prewarm:slot-2",
        projectKey,
        cwd: dir,
        binaryPath: process.execPath,
        customArgs: [mockPath],
        profile,
        authMethod: "oauth-personal",
        onRelease: (id) => released.push(id),
      });
      await pool.invalidateStandby();
      expect(released).toContain("prewarm:slot-2");
      expect(pool.warmProjectStandbyCount()).toBe(0);
    } finally {
      await pool.stopAll();
    }
  });

  it("multiplexes concurrent prompts, permissions, file reads, and session/close with strict isolation and crash recovery", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mux-conc-"));
    const cwdA = path.join(dir, "proj-a");
    const cwdB = path.join(dir, "proj-b");
    fs.mkdirSync(cwdA, { recursive: true });
    fs.mkdirSync(cwdB, { recursive: true });
    tempDirs.push(dir);

    const mockPath = path.join(dir, "mock-mux.mjs");
    fs.writeFileSync(
      mockPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
let nextSessionSeq = 0;
let nextClientReqId = 500;
const pendingClient = new Map();
const closedSessions = [];
const sessionCwds = new Map();

function callClient(method, params) {
  const id = nextClientReqId++;
  send({ jsonrpc: "2.0", id, method, params });
  return new Promise((resolve) => pendingClient.set(id, resolve));
}

rl.on("line", async (line) => {
  const msg = JSON.parse(line);
  if (msg.id && !msg.method && pendingClient.has(msg.id)) {
    const res = pendingClient.get(msg.id);
    pendingClient.delete(msg.id);
    res(msg.result);
    return;
  }
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        agentInfo: { name: "mock-mux", version: "1.5.18" },
        agentCapabilities: {
          sessionCapabilities: { additionalDirectories: {}, close: {}, resume: {} },
          _meta: { antigravity: { systemPrompt: { append: true } } },
        },
        authMethods: [],
      },
    });
  } else if (msg.method === "session/new") {
    nextSessionSeq += 1;
    const sid = "mux-acp-" + nextSessionSeq;
    sessionCwds.set(sid, msg.params.cwd);
    // Immediately emit an early available_commands_update notification to test host buffering
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: sid,
        update: {
          sessionUpdate: "available_commands_update",
          availableCommands: [{ name: "plan", description: "Plan mode" }],
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: sid, configOptions: [] } });
  } else if (msg.method === "session/resume") {
    sessionCwds.set(msg.params.sessionId, msg.params.cwd);
    send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } });
  } else if (msg.method === "session/close") {
    closedSessions.push(msg.params.sessionId);
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "session/prompt") {
    const sid = msg.params.sessionId;
    const promptText = msg.params.prompt?.[0]?.text ?? "";
    const perm = await callClient("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: "tc-" + sid, title: "Read file", kind: "read" },
      options: [{ optionId: "allow_1", name: "Allow", kind: "allow_once" }],
    });
    const fileRes = await callClient("fs/read_text_file", {
      sessionId: sid,
      path: "marker.txt",
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: sid,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text:
              "sid=" +
              sid +
              "|file=" +
              (fileRes?.content ?? "") +
              "|perm=" +
              (perm?.outcome?.optionId ?? "") +
              "|closed=" +
              closedSessions.join(",") +
              "|prompt=" +
              promptText,
          },
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
      "utf8",
    );

    const pool = new AcpSessionPool({ standbyPoolSize: 1 });
    const profile = prepareProfile(dir);
    const eventsA: AcpNormalizedEvent[] = [];
    const eventsB: AcpNormalizedEvent[] = [];
    const permsA: string[] = [];
    const permsB: string[] = [];

    const makeCbs = (events: AcpNormalizedEvent[], perms: string[], fileContent: string) => ({
      onEvent: (ev: AcpNormalizedEvent) => events.push(ev),
      evaluatePermission: async (input: { sessionId: string; toolTitle: string }) => {
        perms.push(`${input.sessionId}:${input.toolTitle}`);
        return { decision: "allow" as const, toolKey: "read", reason: "ok" };
      },
      awaitUserPermission: async () => ({ decision: "allow_once" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async (input: { cwd: string }) =>
        `${fileContent}@${path.basename(input.cwd)}`,
    });

    try {
      const [a, b] = await Promise.all([
        pool.ensureStarted({
          sessionId: "desktop-a",
          cwd: cwdA,
          binaryPath: process.execPath,
          customArgs: [mockPath],
          profile,
          authMethod: "oauth-personal",
          callbacks: makeCbs(eventsA, permsA, "DATA_A"),
        }),
        pool.ensureStarted({
          sessionId: "desktop-b",
          cwd: cwdB,
          binaryPath: process.execPath,
          customArgs: [mockPath],
          profile,
          authMethod: "oauth-personal",
          callbacks: makeCbs(eventsB, permsB, "DATA_B"),
        }),
      ]);

      // Both sessions share the exact same OS process
      expect(a.runtime.hostPid).not.toBeNull();
      expect(b.runtime.hostPid).toBe(a.runtime.hostPid);
      expect(pool.sharedHostCount()).toBe(1);
      // Buffered early `available_commands_update` delivered to both sessions
      expect(a.runtime.availableCommands.map((c) => c.name)).toContain("plan");
      expect(b.runtime.availableCommands.map((c) => c.name)).toContain("plan");

      // Concurrent prompts on the same shared host must isolate events, permissions, and file reads
      const [resA, resB] = await Promise.all([
        a.runtime.sendPrompt("turn-a1", "hello-a"),
        b.runtime.sendPrompt("turn-b1", "hello-b"),
      ]);
      expect(resA.stopReason).toBe("end_turn");
      expect(resB.stopReason).toBe("end_turn");

      const textA = eventsA
        .filter((e) => e.type === "text_delta")
        .map((e) => e.delta)
        .join("");
      const textB = eventsB
        .filter((e) => e.type === "text_delta")
        .map((e) => e.delta)
        .join("");
      expect(textA).toContain("file=DATA_A@proj-a");
      expect(textA).toContain("prompt=hello-a");
      expect(textA).not.toContain("DATA_B");
      expect(textB).toContain("file=DATA_B@proj-b");
      expect(textB).toContain("prompt=hello-b");
      expect(textB).not.toContain("DATA_A");
      expect(permsA).toEqual(["desktop-a:Read file"]);
      expect(permsB).toEqual(["desktop-b:Read file"]);

      // Closing desktop-a issues session/close without killing desktop-b or the shared host
      const closedAcpId = a.runtime.nativeSessionId;
      await pool.closeSession("desktop-a");
      expect(pool.get("desktop-a")).toBeUndefined();
      expect(b.runtime.isRunning).toBe(true);
      expect(pool.sharedHostCount()).toBe(1);

      eventsB.length = 0;
      const resB2 = await b.runtime.sendPrompt("turn-b2", "after-close-a");
      expect(resB2.stopReason).toBe("end_turn");
      const textB2 = eventsB
        .filter((e) => e.type === "text_delta")
        .map((e) => e.delta)
        .join("");
      expect(textB2).toContain(`closed=${closedAcpId ?? ""}`);
      expect(textB2).toContain("prompt=after-close-a");

      // Crash recovery: killing the shared OS process marks existing handle down and auto-spawns a fresh host
      const crashedPid = b.runtime.hostPid;
      expect(crashedPid).not.toBeNull();
      process.kill(crashedPid as number);

      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(b.runtime.isRunning).toBe(false);
      expect(eventsB.some((e) => e.type === "runtime_status" && e.status === "error")).toBe(true);
      expect(pool.sharedHostCount()).toBe(0);

      // Re-starting desktop-b seamlessly spawns a new shared host and resumes
      const recovered = await pool.ensureStarted({
        sessionId: "desktop-b",
        cwd: cwdB,
        resumeAcpSessionId: b.started?.acpSessionId,
        binaryPath: process.execPath,
        customArgs: [mockPath],
        profile,
        authMethod: "oauth-personal",
        callbacks: makeCbs(eventsB, permsB, "DATA_B_RECOVERED"),
      });
      expect(recovered.runtime.hostPid).not.toBeNull();
      expect(recovered.runtime.hostPid).not.toBe(crashedPid);
      expect(pool.sharedHostCount()).toBe(1);

      eventsB.length = 0;
      const resRecovered = await recovered.runtime.sendPrompt("turn-b3", "recovered-ok");
      expect(resRecovered.stopReason).toBe("end_turn");
      const textRecovered = eventsB
        .filter((e) => e.type === "text_delta")
        .map((e) => e.delta)
        .join("");
      expect(textRecovered).toContain("file=DATA_B_RECOVERED@proj-b");
      expect(textRecovered).toContain("prompt=recovered-ok");
    } finally {
      await pool.stopAll();
    }
  });

  it("keeps turn active and emits usage/completion only after overlapping mid-turn steer prompt finishes", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-steer-acp-"));
    tempDirs.push(dir);
    const mockPath = path.join(dir, "mock-steer.mjs");
    fs.writeFileSync(
      mockPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
let primaryReqId = null;

rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        agentInfo: { name: "mock-steer", version: "1.0.0" },
        agentCapabilities: {},
        authMethods: [],
      },
    });
  } else if (msg.method === "session/new") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { sessionId: "steer-acp-1", configOptions: [] },
    });
  } else if (msg.method === "session/prompt") {
    const text = (msg.params.prompt || []).map((b) => b.text || "").join("");
    if (text === "initial-turn") {
      primaryReqId = msg.id;
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "steer-acp-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "pre-steer-chunk " },
          },
        },
      });
    } else if (text === "steer-guidance") {
      // Simulate ACP resolving the initial prompt early while continuing the guided response
      // under the steer prompt request.
      if (primaryReqId !== null) {
        send({
          jsonrpc: "2.0",
          id: primaryReqId,
          result: { stopReason: "end_turn" },
        });
        primaryReqId = null;
      }
      setTimeout(() => {
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: "steer-acp-1",
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "post-steer-final-answer" },
            },
          },
        });
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            stopReason: "end_turn",
            usage: { inputTokens: 120, outputTokens: 45, thoughtTokens: 15, totalTokens: 180 },
          },
        });
      }, 60);
    }
  }
});
`,
      "utf8",
    );

    const events: AcpNormalizedEvent[] = [];
    const profile = prepareProfile(dir);
    const runtime = new AcpSessionRuntime({
      sessionId: "desktop-steer-1",
      cwd: dir,
      binaryPath: process.execPath,
      customArgs: [mockPath],
      profile,
      authMethod: "oauth-personal",
      callbacks: {
        onEvent: (ev) => events.push(ev),
        evaluatePermission: async () => ({
          decision: "allow",
          toolKey: "read:test",
          reason: "ok",
        }),
        awaitUserPermission: async () => ({ decision: "allow_once" }),
        awaitUserAsk: async () => ({ optionIds: [] }),
        readWorkspaceTextFile: async () => "",
      },
    });

    await runtime.start();
    const primaryPromise = runtime.sendPrompt("turn-steer-1", "initial-turn");

    // Wait until initial chunk arrives, then issue concurrent mid-turn steer
    await new Promise<void>((resolve) => {
      const check = () => {
        if (events.some((e) => e.type === "text_delta" && e.delta.includes("pre-steer-chunk"))) {
          resolve();
          return;
        }
        setTimeout(check, 10);
      };
      check();
    });

    const steerPromise = runtime.sendPrompt("turn-steer-1", "steer-guidance", [], {
      isSteer: true,
    });
    const primaryRes = await primaryPromise;
    expect(primaryRes.stopReason).toBe("end_turn");

    // Immediately after primary resolves, steer is still running: turn MUST remain active
    // and `turn_completed` must NOT have fired yet.
    expect(runtime.isTurnActive).toBe(true);
    expect(events.some((e) => e.type === "turn_completed")).toBe(false);

    const steerRes = await steerPromise;
    expect(steerRes.stopReason).toBe("end_turn");
    expect(runtime.isTurnActive).toBe(false);

    await runtime.stop();

    const fullText = events
      .filter((e) => e.type === "text_delta")
      .map((e) => e.delta)
      .join("");
    expect(fullText).toBe("pre-steer-chunk post-steer-final-answer");
    expect(
      events.some(
        (e) =>
          e.type === "usage_updated" &&
          e.turnId === "turn-steer-1" &&
          e.outputTokens === 45 &&
          e.thinkingTokens === 15,
      ),
    ).toBe(true);
    expect(events.filter((e) => e.type === "turn_completed")).toHaveLength(1);
  });
});
