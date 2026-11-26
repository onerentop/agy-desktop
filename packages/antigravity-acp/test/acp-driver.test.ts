import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AcpNormalizedEvent } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpSessionRuntime,
  ANTIGRAVITY_AUTH_STDOUT_PREFIX,
  buildAgyEnv,
  createAntigravityStdoutFilter,
  isCompatibleAntigravityVersion,
  parseAuthorizationUrl,
  prepareProfile,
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
    expect(env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("1");
    expect(env.AGY_ACP_FORCE_FILE_STORAGE).toBe("1");
    expect(env.CHROME_CRASHPAD_PIPE_NAME).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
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
            text: "Choice=" + askRes.outcome.optionId + ",Perm=" + permRes.outcome.optionId,
          },
        },
      },
    });

    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { stopReason: "end_turn" },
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
      events.some((e) => e.type === "text_delta" && e.delta === "Choice=opt_react,Perm=allow_once"),
    ).toBe(true);
  });
});
