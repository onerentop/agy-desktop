import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AcpNormalizedEvent, AgentBackendConfig } from "@agy-desktop/shared";
import { shell } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => os.tmpdir()),
    getVersion: vi.fn(() => "0.0.0-test"),
    isPackaged: false,
  },
  BrowserWindow: vi.fn(),
  Notification: { isSupported: () => false },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, "utf8"),
    decryptString: (b: Buffer) => b.toString("utf8"),
  },
  shell: {
    openExternal: vi.fn(async () => {}),
  },
  clipboard: {
    writeText: vi.fn(),
    readText: vi.fn(() => ""),
  },
}));

import { AgentBridge } from "../electron/main/agentBridge.ts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore transient Windows cleanup lock
    }
  }
});

function writeMockMultimodalAuthAgent(workDir: string, authFlagFile: string): string {
  const scriptPath = path.join(workDir, "mock-multimodal-auth-agent.mjs");
  fs.writeFileSync(
    scriptPath,
    `
import fs from "node:fs";
import readline from "node:readline";

const authFlagFile = ${JSON.stringify(authFlagFile)};
const rl = readline.createInterface({ input: process.stdin });
let nextReqId = 1;
const pending = new Map();
let deletedSessionIds = [];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}

function isAuthed() {
  return Boolean(process.env.ANTHROPIC_API_KEY) || fs.existsSync(authFlagFile);
}

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    const p = pending.get(msg.id);
    if (p) {
      pending.delete(msg.id);
      p.resolve(msg.result);
    }
    return;
  }

  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "mock-multimodal-acp", version: "2.0.0" },
        agentCapabilities: {
          auth: { logout: {} },
          sessionCapabilities: { delete: {} },
        },
        authMethods: [
          { id: "oauth", name: "Browser OAuth", type: "agent", description: "Sign in via browser" },
          { id: "cli-login", name: "CLI Terminal", type: "terminal", args: ["auth", "login"], env: { CLI_AUTH_MODE: "1" } },
          { id: "api-key", name: "Anthropic API Key", type: "env_var", vars: [{ name: "ANTHROPIC_API_KEY" }], link: "https://console.anthropic.com/keys" },
        ],
      },
    });
    return;
  }

  if (msg.method === "authenticate") {
    const reqId = "elicit-" + (nextReqId++);
    pending.set(reqId, {
      resolve: (res) => {
        if (res && res.action === "accept") {
          fs.writeFileSync(authFlagFile, "oauth-ok", "utf8");
          send({ jsonrpc: "2.0", id: msg.id, result: {} });
        } else {
          send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "User declined OAuth" } });
        }
      },
    });
    send({
      jsonrpc: "2.0",
      id: reqId,
      method: "elicitation/create",
      params: {
        mode: "url",
        requestId: msg.id,
        elicitationId: "url-flow-1",
        url: "https://auth.example.com/oauth/authorize",
        message: "请在浏览器中授权登录",
      },
    });
    return;
  }

  if (msg.method === "auth/logout") {
    try {
      fs.unlinkSync(authFlagFile);
    } catch {}
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
    return;
  }

  if (msg.method === "session/new") {
    if (!isAuthed()) {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32000, message: "Authentication required" },
      });
      return;
    }
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessionId: "acp-auth-probe-1",
        configOptions: [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: "claude-sonnet-5-5",
            options: [
              { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
              { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
            ],
          },
          {
            id: "thought_level",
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
    return;
  }

  if (msg.method === "session/delete") {
    deletedSessionIds.push(msg.params?.sessionId);
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
    return;
  }

  if (msg.id !== undefined) {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: "Method not found: " + String(msg.method) },
    });
  }
});
`,
    "utf8",
  );
  return scriptPath;
}

function createHarness(workDir: string, backendId: string, scriptPath: string) {
  const emitted: AcpNormalizedEvent[] = [];
  const secretMap = new Map<string, string>();
  let storedBackends: AgentBackendConfig[] = [
    {
      id: backendId,
      kind: "custom-acp",
      label: "Mock Multimodal ACP",
      enabled: true,
      command: process.execPath,
      args: [scriptPath],
    },
  ];
  let cachedBackendModels: Record<string, unknown> = {};

  const host = {
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "config.getAll") {
        return {
          defaultBackendId: "antigravity",
          agentBackends: storedBackends,
          cachedModels: [],
          cachedBackendModels,
          learnedBackendModelOptions: {},
        };
      }
      if (method === "config.set") {
        if (params?.key === "agentBackends") {
          storedBackends = params.value as AgentBackendConfig[];
        } else if (params?.key === "cachedBackendModels") {
          cachedBackendModels = params.value as Record<string, unknown>;
        }
        return {};
      }
      return {};
    }),
  };

  const bridge = new AgentBridge({
    userDataDir: workDir,
    host: host as never,
    secrets: {
      has: (k: string) => secretMap.has(k),
      get: (k: string) => secretMap.get(k) ?? null,
      set: (k: string, v: string) => {
        secretMap.set(k, v);
        return { encrypted: true };
      },
      delete: (k: string) => {
        secretMap.delete(k);
      },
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

  return {
    bridge,
    emitted,
    secretMap,
    getStoredBackends: () => storedBackends,
  };
}

describe("Multimodal ACP Authentication Flow", () => {
  it("completes Browser URL OAuth (mode=url), verifies models, and supports logout", async () => {
    const workDir = createTempDir("agy-auth-url-");
    const authFlagFile = path.join(workDir, "authed.flag");
    const scriptPath = writeMockMultimodalAuthAgent(workDir, authFlagFile);
    const { bridge, emitted } = createHarness(workDir, "mock-multi", scriptPath);

    try {
      const initial = await bridge.startBackendAuth({ backendId: "mock-multi" });
      expect(initial.availableMethods.map((m) => m.id)).toEqual(["oauth", "cli-login", "api-key"]);

      await vi.waitFor(
        () => {
          const waiting = emitted.find(
            (e) =>
              e.type === "backend_auth_updated" &&
              e.state.phase === "waiting" &&
              e.state.authUrl === "https://auth.example.com/oauth/authorize",
          );
          expect(waiting).toBeDefined();
        },
        { timeout: 10_000 },
      );

      const urlEvent = emitted.findLast(
        (e) =>
          e.type === "backend_auth_updated" &&
          e.state.phase === "waiting" &&
          Boolean(e.state.authUrl),
      );
      if (urlEvent?.type !== "backend_auth_updated" || !urlEvent.state.flowId) {
        throw new Error("Expected waiting URL auth flow event");
      }

      await bridge.respondBackendUrlAuth({
        backendId: "mock-multi",
        flowId: urlEvent.state.flowId,
        accept: true,
      });
      expect(shell.openExternal).toHaveBeenCalledWith("https://auth.example.com/oauth/authorize");

      await vi.waitFor(
        () => {
          const succeeded = emitted.find(
            (e) => e.type === "backend_auth_updated" && e.state.phase === "succeeded",
          );
          expect(succeeded).toBeDefined();
        },
        { timeout: 10_000 },
      );

      const statuses = await bridge.listBackends();
      const targetStatus = statuses.find((b) => b.id === "mock-multi");
      expect(targetStatus?.authState).toBe("ready");
      expect(targetStatus?.canLogout).toBe(true);

      const logoutRes = await bridge.logoutBackend("mock-multi");
      expect(logoutRes.ok).toBe(true);
      expect(fs.existsSync(authFlagFile)).toBe(false);

      const afterLogout = (await bridge.listBackends()).find((b) => b.id === "mock-multi");
      expect(afterLogout?.authState).toBe("auth_required");
    } finally {
      await bridge.shutdown();
    }
  }, 20_000);

  it("keeps phase=cancelled without race overwrite when cancelling pending URL OAuth", async () => {
    const workDir = createTempDir("agy-auth-cancel-");
    const authFlagFile = path.join(workDir, "authed.flag");
    const scriptPath = writeMockMultimodalAuthAgent(workDir, authFlagFile);
    const { bridge, emitted } = createHarness(workDir, "mock-cancel", scriptPath);

    try {
      await bridge.startBackendAuth({ backendId: "mock-cancel" });
      await vi.waitFor(
        () => {
          const waiting = emitted.find(
            (e) =>
              e.type === "backend_auth_updated" &&
              e.state.phase === "waiting" &&
              Boolean(e.state.authUrl),
          );
          expect(waiting).toBeDefined();
        },
        { timeout: 10_000 },
      );

      await bridge.cancelBackendAuth("mock-cancel");
      await new Promise((r) => setTimeout(r, 150));

      const authEvents = emitted.filter((e) => e.type === "backend_auth_updated");
      const lastEvent = authEvents[authEvents.length - 1];
      expect(lastEvent?.type === "backend_auth_updated" && lastEvent.state.phase).toBe("cancelled");
      expect(
        authEvents.some(
          (e) => e.type === "backend_auth_updated" && e.state.phase === "failed",
        ),
      ).toBe(false);
    } finally {
      await bridge.shutdown();
    }
  });

  it("launches managed terminal login and auto-verifies when terminal exits with 0", async () => {
    const workDir = createTempDir("agy-auth-term-");
    const authFlagFile = path.join(workDir, "authed.flag");
    const scriptPath = writeMockMultimodalAuthAgent(workDir, authFlagFile);
    const { bridge, emitted } = createHarness(workDir, "mock-term", scriptPath);

    let exitCb: ((ev: { id: string; exitCode: number | null }) => void) | null = null;
    const createdTerminals: Array<{ cwd: string; title: string; env: Record<string, string> }> = [];

    bridge.setAuthTerminalLauncher({
      create: (opts) => {
        createdTerminals.push(opts);
        return { id: "term-auth-1", cwd: opts.cwd };
      },
      onExit: (cb) => {
        exitCb = cb;
        return () => {
          exitCb = null;
        };
      },
    });

    try {
      const discovery = await bridge.startBackendAuth({
        backendId: "mock-term",
        discoverOnly: true,
      });
      expect(discovery.phase).toBe("idle");
      expect(discovery.availableMethods.map((m) => m.id)).toEqual(["oauth", "cli-login", "api-key"]);
      expect(createdTerminals).toHaveLength(0);

      const state = await bridge.startBackendAuth({
        backendId: "mock-term",
        methodId: "cli-login",
      });
      expect(state.phase).toBe("waiting");
      expect(state.terminalId).toBe("term-auth-1");
      expect(state.commandHint).toContain("auth login");
      expect(state.commandHint).not.toContain("cli-login");
      expect(createdTerminals[0]?.env.CLI_AUTH_MODE).toBe("1");

      fs.writeFileSync(authFlagFile, "terminal-ok", "utf8");
      exitCb?.({ id: "term-auth-1", exitCode: 0 });

      await vi.waitFor(
        () => {
          const succeeded = emitted.find(
            (e) => e.type === "backend_auth_updated" && e.state.phase === "succeeded",
          );
          expect(succeeded).toBeDefined();
        },
        { timeout: 10_000 },
      );
    } finally {
      await bridge.shutdown();
    }
  });

  it("encrypts env_var credentials in SecretStore, masks config, and verifies session/new", async () => {
    const workDir = createTempDir("agy-auth-env-");
    const authFlagFile = path.join(workDir, "authed.flag");
    const scriptPath = writeMockMultimodalAuthAgent(workDir, authFlagFile);
    const { bridge, secretMap, getStoredBackends } = createHarness(
      workDir,
      "mock-env",
      scriptPath,
    );

    try {
      const startState = await bridge.startBackendAuth({
        backendId: "mock-env",
        methodId: "api-key",
      });
      expect(startState.phase).toBe("waiting");
      expect(startState.requiredEnvVars).toEqual(["ANTHROPIC_API_KEY"]);
      expect(startState.link).toBe("https://console.anthropic.com/keys");

      const result = await bridge.saveBackendAuthCredentials({
        backendId: "mock-env",
        values: { ANTHROPIC_API_KEY: "sk-ant-test-secret-123" },
      });
      expect(result.phase).toBe("succeeded");
      expect(secretMap.get("backend-env-mock-env-ANTHROPIC_API_KEY")).toBe(
        "sk-ant-test-secret-123",
      );
      const persisted = getStoredBackends().find((b) => b.id === "mock-env");
      expect(persisted?.env?.ANTHROPIC_API_KEY).toBe("••••••••");
    } finally {
      await bridge.shutdown();
    }
  });
});
