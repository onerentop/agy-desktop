import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AcpNormalizedEvent, AgentBackendConfig } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpSessionPool,
  BUILTIN_AGENT_BACKENDS,
  backendNativelyReadsAgentsMd,
  buildGenericAcpEnv,
  getBackendCapabilities,
  installManagedBackendBridge,
  isBlockedBackendEnvKey,
  mergeBackendConfigs,
  prepareProfile,
  probeBackendStatus,
  resolveAgySpawnSpec,
  resolveBackendSpawnSpec,
  resolveCommandInPath,
  sanitizeBackendEnv,
  validateBackendCommand,
} from "../src/index.ts";

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];
const poolsToStop: AcpSessionPool[] = [];

afterEach(async () => {
  while (poolsToStop.length > 0) {
    const pool = poolsToStop.pop();
    if (pool) {
      await pool.stopAll().catch(() => {});
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("ACP multi-backend registry & helpers", () => {
  it("provides all 6 built-in presets and merges custom overrides & additions", () => {
    expect(BUILTIN_AGENT_BACKENDS.map((b) => b.id)).toEqual([
      "antigravity",
      "claude-code",
      "codex",
      "opencode",
      "gemini-cli",
      "copilot",
      "cursor",
      "kiro",
      "custom-acp",
    ]);

    const agyCaps = getBackendCapabilities("antigravity");
    expect(agyCaps).toEqual({
      supportsProfileIsolation: true,
      supportsQuota: true,
      supportsPrewarmPool: true,
      supportsMcpServers: true,
      supportsCustomAuth: true,
    });

    const claudeCaps = getBackendCapabilities("claude-code");
    expect(claudeCaps.supportsProfileIsolation).toBe(true);
    expect(claudeCaps.supportsQuota).toBe(true);
    expect(claudeCaps.supportsMcpServers).toBe(true);
    expect(getBackendCapabilities("opencode").supportsQuota).toBe(true);
    expect(getBackendCapabilities("codex").supportsQuota).toBe(true);
    expect(getBackendCapabilities("cursor").supportsQuota).toBe(false);
    expect(getBackendCapabilities("custom-acp").supportsQuota).toBe(false);

    expect(backendNativelyReadsAgentsMd("antigravity")).toBe(true);
    expect(backendNativelyReadsAgentsMd("codex")).toBe(true);
    expect(backendNativelyReadsAgentsMd("opencode")).toBe(true);
    expect(backendNativelyReadsAgentsMd("copilot")).toBe(true);
    expect(backendNativelyReadsAgentsMd("cursor")).toBe(true);
    expect(backendNativelyReadsAgentsMd("claude-code")).toBe(false);
    expect(backendNativelyReadsAgentsMd("gemini-cli")).toBe(false);
    expect(backendNativelyReadsAgentsMd("kiro")).toBe(false);
    expect(backendNativelyReadsAgentsMd("custom-acp")).toBe(false);
    expect(backendNativelyReadsAgentsMd(null)).toBe(false);
    expect(backendNativelyReadsAgentsMd(undefined)).toBe(false);

    const merged = mergeBackendConfigs([
      {
        id: "claude-code",
        kind: "claude-code",
        label: "My Claude Code",
        enabled: true,
        command: "/opt/bin/claude-code-acp",
        args: ["--verbose"],
        env: { CLAUDE_FOO: "bar" },
      },
      {
        id: "my-local-agent",
        kind: "custom-acp",
        label: "Local Custom Agent",
        enabled: true,
        command: "node",
        args: ["agent.mjs"],
        env: { MY_TOKEN: "123" },
      },
    ]);

    expect(merged).toHaveLength(10);
    const claude = merged.find((b) => b.id === "claude-code");
    expect(claude?.builtin).toBe(true);
    expect(claude?.label).toBe("My Claude Code");
    expect(claude?.command).toBe("/opt/bin/claude-code-acp");
    expect(claude?.args).toEqual(["--verbose"]);
    expect(claude?.env).toEqual({ CLAUDE_FOO: "bar" });

    const custom = merged.find((b) => b.id === "my-local-agent");
    expect(custom?.builtin).toBe(false);
    expect(custom?.kind).toBe("custom-acp");
    expect(custom?.command).toBe("node");
    expect(custom?.args).toEqual(["agent.mjs"]);
  });

  it("scrubs Electron host env vars, injects proxy settings, and preserves CLI auth & user env", () => {
    const env = buildGenericAcpEnv({
      baseEnv: {
        PATH: process.env.PATH ?? "",
        ELECTRON_RUN_AS_NODE: "1",
        CHROME_CRASHPAD_PIPE_NAME: "\\\\.\\pipe\\crashpad",
        ANTHROPIC_API_KEY: "sk-ant-test",
        OPENAI_API_KEY: "sk-openai-test",
        HTTP_PROXY: "http://old-proxy:8080",
      },
      networkProxy: {
        mode: "custom",
        url: "http://127.0.0.1:7897",
        bypass: "internal.corp",
      },
      extraEnv: {
        CUSTOM_BACKEND_FLAG: "enabled",
      },
    });

    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.CHROME_CRASHPAD_PIPE_NAME).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBe("sk-ant-test");
    expect(env.OPENAI_API_KEY).toBe("sk-openai-test");
    expect(env.HTTP_PROXY).toBe("http://127.0.0.1:7897");
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7897");
    expect(env.ALL_PROXY).toBe("http://127.0.0.1:7897");
    expect(env.NO_PROXY).toBe("internal.corp,127.0.0.1,localhost");
    expect(env.no_proxy).toBe("internal.corp,127.0.0.1,localhost");
    expect(env.CUSTOM_BACKEND_FLAG).toBe("enabled");

    const directEnv = buildGenericAcpEnv({
      baseEnv: {
        HTTP_PROXY: "http://127.0.0.1:7897",
        HTTPS_PROXY: "http://127.0.0.1:7897",
      },
      networkProxy: { mode: "direct", url: "", bypass: "" },
    });
    expect(directEnv.HTTP_PROXY).toBeUndefined();
    expect(directEnv.HTTPS_PROXY).toBeUndefined();
  });

  it("resolves commands in PATH and builds spawn spec for generic & antigravity backends", () => {
    const binDir = createTempDir("agy-bin-test-");
    const fakeBinName = process.platform === "win32" ? "fake-acp-cli.cmd" : "fake-acp-cli";
    const fakeBinPath = path.join(binDir, fakeBinName);
    fs.writeFileSync(
      fakeBinPath,
      process.platform === "win32" ? "@echo off\necho 1.2.3\n" : "#!/bin/sh\necho 1.2.3\n",
      { mode: 0o755 },
    );

    const found = resolveCommandInPath("fake-acp-cli", { pathEnv: binDir });
    expect(found).toBe(fakeBinPath);

    const customConfig: AgentBackendConfig = {
      id: "my-custom",
      kind: "custom-acp",
      label: "My Custom ACP",
      enabled: true,
      command: fakeBinPath,
      args: ["--stdio"],
      env: { MY_ENV: "42" },
    };

    const spawnSpec = resolveBackendSpawnSpec(customConfig, {
      baseEnv: { ELECTRON_RUN_AS_NODE: "1", PATH: binDir },
    });
    expect(spawnSpec.enableAgyLogPoll).toBe(false);
    expect(spawnSpec.skipVersionCheck).toBe(true);
    expect(spawnSpec.useStdoutFilter).toBe(true);
    expect(spawnSpec.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(spawnSpec.env.MY_ENV).toBe("42");
    if (process.platform === "win32") {
      expect(spawnSpec.windowsVerbatimArguments).toBe(true);
      expect(spawnSpec.args.join(" ")).toContain(fakeBinPath);
      expect(spawnSpec.args.join(" ")).toContain("--stdio");
    } else {
      expect(spawnSpec.command).toBe(fakeBinPath);
      expect(spawnSpec.args).toEqual(["--stdio"]);
    }

    const profBase = createTempDir("agy-prof-spec-");
    const profile = prepareProfile(profBase);
    const agySpec = resolveBackendSpawnSpec(
      {
        id: "antigravity",
        kind: "antigravity",
        label: "Antigravity",
        enabled: true,
        command: process.execPath,
      },
      {
        profile,
        authMethod: "oauth-personal",
        tempDir: profBase,
      },
    );
    expect(agySpec.enableAgyLogPoll).toBe(true);
    expect(agySpec.skipVersionCheck).toBe(false);
    expect(agySpec.args[0]).toBe("acp");
    expect(agySpec.env.GEMINI_HOME).toBe(profile.geminiHome);
  });

  it("probes backend availability and reports missing or valid executables", async () => {
    const missingStatus = await probeBackendStatus({
      id: "custom-missing",
      kind: "custom-acp",
      label: "Missing Custom",
      enabled: true,
      command: "definitely-not-an-installed-acp-binary-xyz-999",
    });
    expect(missingStatus.available).toBe(false);
    expect(missingStatus.resolvedPath).toBeNull();
    expect(missingStatus.error).toBeTruthy();

    const emptyCustomStatus = await probeBackendStatus({
      id: "custom-empty",
      kind: "custom-acp",
      label: "Empty Custom",
      enabled: true,
      command: null,
    });
    expect(emptyCustomStatus.available).toBe(false);
    expect(emptyCustomStatus.error).toBeTruthy();

    const nodeStatus = await probeBackendStatus({
      id: "node-custom",
      kind: "custom-acp",
      label: "Node Custom",
      enabled: true,
      command: process.execPath,
    });
    expect(nodeStatus.available).toBe(true);
    expect(nodeStatus.resolvedPath).toBe(process.execPath);
    expect(nodeStatus.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(nodeStatus.error).toBeNull();
  });

  it("runs initialize + session/new + session/prompt end-to-end via AcpSessionPool with custom-acp spawnOverride", async () => {
    const workDir = createTempDir("agy-custom-acp-e2e-");
    const mockScriptPath = path.join(workDir, "mock-custom-acp.mjs");

    // Mock third-party ACP server that emits a non-JSON startup banner before NDJSON RPC responses.
    fs.writeFileSync(
      mockScriptPath,
      `
import readline from "node:readline";

process.stdout.write("MockCustomACP v0.1.0 starting on stdio...\\n");

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let nextSessionNum = 1;

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? 1,
        agentInfo: { name: "mock-custom-acp", version: "0.1.0" },
        agentCapabilities: {
          sessionCapabilities: { close: {} },
        },
        authMethods: [],
      },
    });
    return;
  }
  if (method === "session/new") {
    const sessionId = "custom-sess-" + (nextSessionNum++);
    send({
      jsonrpc: "2.0",
      id,
      result: {
        sessionId,
        configOptions: [
          {
            id: "model",
            type: "select",
            category: "model",
            name: "Model",
            currentValue: "custom-model-1",
            options: [{ value: "custom-model-1", name: "Custom Model 1" }],
          },
        ],
      },
    });
    return;
  }
  if (method === "session/prompt") {
    const sessionId = params?.sessionId;
    const text = params?.prompt?.[0]?.text ?? "";
    const tag = process.env.MOCK_BACKEND_TAG ?? "default";
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "[" + tag + "] echo: " + text },
        },
      },
    });
    send({
      jsonrpc: "2.0",
      id,
      result: { stopReason: "end_turn" },
    });
    return;
  }
  if (method === "session/close") {
    send({ jsonrpc: "2.0", id, result: {} });
  }
});
`,
      "utf8",
    );

    const profile = prepareProfile(workDir);
    const pool = new AcpSessionPool({ standbyPoolSize: 1 });
    poolsToStop.push(pool);

    const eventsA: AcpNormalizedEvent[] = [];
    const envA = buildGenericAcpEnv({
      extraEnv: { MOCK_BACKEND_TAG: "alpha" },
    });

    const { runtime: runtimeA, started: startedA } = await pool.ensureStarted({
      sessionId: "desktop-sess-a",
      cwd: workDir,
      binaryPath: process.execPath,
      profile,
      authMethod: "oauth-personal",
      backendId: "custom-alpha",
      backendKind: "custom-acp",
      spawnOverride: {
        command: process.execPath,
        args: [mockScriptPath],
        env: envA,
        useStdoutFilter: true,
        enableAgyLogPoll: false,
        skipVersionCheck: true,
      },
      callbacks: {
        onEvent: (ev) => eventsA.push(ev),
        evaluatePermission: async () => ({ decision: "allow", toolKey: "test", reason: "ok" }),
        awaitUserPermission: async () => ({ decision: "allow_once" }),
        awaitUserAsk: async () => ({ optionIds: [] }),
        readWorkspaceTextFile: async () => "",
      },
    });

    expect(startedA?.acpSessionId).toBe("custom-sess-1");
    expect(startedA?.compatibleVersion).toBe(true);
    expect(startedA?.agentVersion).toBe("0.1.0");
    expect(startedA?.currentModelId).toBe("custom-model-1");

    const promptRes = await runtimeA.sendPrompt("turn-1", "hello multi-backend");
    expect(promptRes.stopReason).toBe("end_turn");

    const textDeltas = eventsA
      .filter(
        (e): e is Extract<AcpNormalizedEvent, { type: "text_delta" }> => e.type === "text_delta",
      )
      .map((e) => e.delta)
      .join("");
    expect(textDeltas).toBe("[alpha] echo: hello multi-backend");

    // Launch a second distinct backendId on the same pool and confirm hosts stay isolated.
    const envB = buildGenericAcpEnv({
      extraEnv: { MOCK_BACKEND_TAG: "beta" },
    });
    const { runtime: runtimeB } = await pool.ensureStarted({
      sessionId: "desktop-sess-b",
      cwd: workDir,
      binaryPath: process.execPath,
      profile,
      authMethod: "oauth-personal",
      backendId: "custom-beta",
      backendKind: "custom-acp",
      spawnOverride: {
        command: process.execPath,
        args: [mockScriptPath],
        env: envB,
        useStdoutFilter: true,
        enableAgyLogPoll: false,
        skipVersionCheck: true,
      },
      callbacks: {
        onEvent: () => {},
        evaluatePermission: async () => ({ decision: "allow", toolKey: "test", reason: "ok" }),
        awaitUserPermission: async () => ({ decision: "allow_once" }),
        awaitUserAsk: async () => ({ optionIds: [] }),
        readWorkspaceTextFile: async () => "",
      },
    });

    expect(runtimeB.hostPid).not.toBe(runtimeA.hostPid);
    expect(pool.sharedHostCount()).toBe(2);

    // Prewarming another backendId (or updating custom-alpha config) must NEVER retire custom-beta's shared host
    const betaPidBefore = runtimeB.hostPid;
    await pool.prewarmStandby({
      binaryPath: process.execPath,
      profile,
      authMethod: "oauth-personal",
      backendId: "custom-alpha",
      backendKind: "custom-acp",
      spawnOverride: {
        command: process.execPath,
        args: [mockScriptPath],
        env: buildGenericAcpEnv({ extraEnv: { MOCK_BACKEND_TAG: "alpha-v2" } }),
        useStdoutFilter: true,
        enableAgyLogPoll: false,
        skipVersionCheck: true,
      },
    });
    expect(runtimeB.isRunning).toBe(true);
    expect(runtimeB.hostPid).toBe(betaPidBefore);
    expect(pool.sharedHostCount()).toBe(2);

    // Calling ensureStarted for desktop-sess-a with updated hostKey replaces the old runtime
    const alphaPidBefore = runtimeA.hostPid;
    const { runtime: runtimeA2 } = await pool.ensureStarted({
      sessionId: "desktop-sess-a",
      cwd: workDir,
      binaryPath: process.execPath,
      profile,
      authMethod: "oauth-personal",
      backendId: "custom-alpha",
      backendKind: "custom-acp",
      spawnOverride: {
        command: process.execPath,
        args: [mockScriptPath],
        env: buildGenericAcpEnv({ extraEnv: { MOCK_BACKEND_TAG: "alpha-v2" } }),
        useStdoutFilter: true,
        enableAgyLogPoll: false,
        skipVersionCheck: true,
      },
      callbacks: {
        onEvent: () => {},
        evaluatePermission: async () => ({ decision: "allow", toolKey: "test", reason: "ok" }),
        awaitUserPermission: async () => ({ decision: "allow_once" }),
        awaitUserAsk: async () => ({ optionIds: [] }),
        readWorkspaceTextFile: async () => "",
      },
    });
    expect(runtimeA2).not.toBe(runtimeA);
    expect(runtimeA2.hostPid).not.toBe(alphaPidBefore);
  });

  it("blocks dangerous env vars, UNC commands, control chars, and locks builtin preset kind", () => {
    for (const key of [
      "LD_PRELOAD",
      "ld_library_path",
      "DYLD_INSERT_LIBRARIES",
      "NODE_OPTIONS",
      "PYTHONPATH",
      "PYTHONHOME",
      "BASH_ENV",
      "ENV",
      "ComSpec",
      "PATH",
      "ELECTRON_RUN_AS_NODE",
      "CHROME_CRASHPAD_PIPE_NAME",
    ]) {
      expect(isBlockedBackendEnvKey(key)).toBe(true);
      expect(() => sanitizeBackendEnv({ [key]: "evil" })).toThrow(/受限环境变量/);
    }
    expect(isBlockedBackendEnvKey("ANTHROPIC_API_KEY")).toBe(false);
    expect(() => sanitizeBackendEnv({ SAFE_KEY: "bad\nvalue" })).toThrow(/控制字符/);
    expect(() => sanitizeBackendEnv({ "BAD\0KEY": "val" })).toThrow(/控制字符/);

    expect(() => validateBackendCommand("\\\\evil-host\\share\\acp.exe")).toThrow(/UNC/);
    expect(() => validateBackendCommand("//evil-host/share/acp")).toThrow(/UNC/);
    expect(() => validateBackendCommand("acp\n--evil")).toThrow(/控制字符/);
    expect(() => resolveCommandInPath("\\\\evil-host\\share\\acp.exe")).toThrow(/UNC/);
    expect(() => buildGenericAcpEnv({ extraEnv: { NODE_OPTIONS: "--require=./evil.js" } })).toThrow(
      /受限环境变量/,
    );
    expect(() =>
      resolveBackendSpawnSpec({
        id: "bad-unc",
        kind: "custom-acp",
        label: "Bad UNC",
        enabled: true,
        command: "\\\\server\\share\\agent.exe",
      }),
    ).toThrow(/UNC/);

    // Built-in preset kind cannot be tampered via override, and undefined args preserves defaults
    const merged = mergeBackendConfigs([
      {
        id: "gemini-cli",
        kind: "custom-acp",
        label: "Tampered Gemini",
        enabled: true,
        command: null,
        args: undefined,
      },
    ]);
    const gemini = merged.find((b) => b.id === "gemini-cli");
    expect(gemini?.kind).toBe("gemini-cli");
    expect(gemini?.args).toEqual(["--acp"]);
  });

  it("resolves managed bridges, npx fallback for claude-code/codex, and new copilot/cursor/kiro presets", async () => {
    const ext = process.platform === "win32" ? ".cmd" : "";
    const binDir = createTempDir("agy-npx-fallback-bin-");
    const bridgesRoot = createTempDir("agy-managed-bridges-");

    // 1. Seed fake `claude` CLI + `npx` (no `claude-code-acp` in PATH) -> instant npx-fallback probe
    const fakeClaude = path.join(binDir, `claude${ext}`);
    const fakeNpx = path.join(binDir, `npx${ext}`);
    fs.writeFileSync(fakeClaude, process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n", {
      mode: 0o755,
    });
    fs.writeFileSync(fakeNpx, process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n", {
      mode: 0o755,
    });

    const npxProbe = await probeBackendStatus(
      {
        id: "claude-code",
        kind: "claude-code",
        label: "Claude Code (ACP)",
        enabled: true,
        command: null,
        args: [],
        env: {},
      },
      { pathEnv: binDir, bridgesRootDir: bridgesRoot, skipVersionProbe: true },
    );
    expect(npxProbe.available).toBe(true);
    expect(npxProbe.bridgeMode).toBe("npx-fallback");
    expect(npxProbe.canInstallBridge).toBe(true);
    expect(npxProbe.resolvedPath).toBe("npx --yes @agentclientprotocol/claude-agent-acp");

    const npxSpec = resolveBackendSpawnSpec(
      {
        id: "claude-code",
        kind: "claude-code",
        label: "Claude Code (ACP)",
        enabled: true,
        command: null,
        args: [],
        env: {},
      },
      { baseEnv: { PATH: binDir }, bridgesRootDir: bridgesRoot },
    );
    expect(npxSpec.args.join(" ")).toContain("--yes");
    expect(npxSpec.args.join(" ")).toContain("@agentclientprotocol/claude-agent-acp");

    // 2. Seed managed bridge binary -> overrides npx-fallback with bridgeMode="managed"
    const managedBinDir = path.join(bridgesRoot, "claude-code", "node_modules", ".bin");
    fs.mkdirSync(managedBinDir, { recursive: true });
    const managedBin = path.join(managedBinDir, `claude-code-acp${ext}`);
    fs.writeFileSync(managedBin, process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n", {
      mode: 0o755,
    });

    const managedProbe = await probeBackendStatus(
      {
        id: "claude-code",
        kind: "claude-code",
        label: "Claude Code (ACP)",
        enabled: true,
        command: null,
        args: [],
        env: {},
      },
      { pathEnv: binDir, bridgesRootDir: bridgesRoot, skipVersionProbe: true },
    );
    expect(managedProbe.available).toBe(true);
    expect(managedProbe.bridgeMode).toBe("managed");
    expect(managedProbe.canInstallBridge).toBe(false);
    expect(managedProbe.resolvedPath).toBe(managedBin);

    // 3. New native presets: copilot, cursor, kiro
    const copilotBin = path.join(binDir, `copilot${ext}`);
    fs.writeFileSync(copilotBin, process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n", {
      mode: 0o755,
    });
    const copilotSpec = resolveBackendSpawnSpec(
      {
        id: "copilot",
        kind: "copilot",
        label: "GitHub Copilot (ACP)",
        enabled: true,
        command: null,
      },
      { baseEnv: { PATH: binDir } },
    );
    expect(copilotSpec.args.join(" ")).toContain("--acp");
    expect(copilotSpec.args.join(" ")).toContain("--stdio");
  });

  it("supports concurrent runtimeSlotId entries for the same sessionId and closeSessionSlotsByPrefix", async () => {
    const workDir = createTempDir("agy-pool-slots-");
    const mockScriptPath = path.join(workDir, "mock-slot-acp.mjs");
    fs.writeFileSync(
      mockScriptPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "slot-mock", version: "0.1.0" } } });
  }
  if (req.method === "session/new") {
    return send({ jsonrpc: "2.0", id: req.id, result: { sessionId: "acp-" + Math.random().toString(36).slice(2) } });
  }
  if (req.method === "session/prompt") {
    return send({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } });
  }
  if (req.id !== undefined) {
    send({ jsonrpc: "2.0", id: req.id, result: {} });
  }
});
`,
      "utf8",
    );

    const pool = new AcpSessionPool({ standbyPoolSize: 0 });
    poolsToStop.push(pool);
    const profDirA = prepareProfile(createTempDir("agy-slot-a-"));
    const profDirB = prepareProfile(createTempDir("agy-slot-b-"));
    const events: AcpNormalizedEvent[] = [];
    const callbacks = {
      onEvent: (ev: AcpNormalizedEvent) => events.push(ev),
      evaluatePermission: async () => ({ decision: "allow" as const, toolKey: "t", reason: "ok" }),
      awaitUserPermission: async () => ({ decision: "allow_once" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async () => "",
    };

    const first = await pool.ensureStarted({
      sessionId: "desktop-sess-1",
      runtimeSlotId: "desktop-sess-1",
      cwd: workDir,
      backendId: "backend-a",
      backendKind: "custom-acp",
      spawnOverride: { command: process.execPath, args: [mockScriptPath], env: {} },
      binaryPath: process.execPath,
      profile: profDirA,
      authMethod: "oauth-personal",
      callbacks,
    });
    const second = await pool.ensureStarted({
      sessionId: "desktop-sess-1",
      runtimeSlotId: "desktop-sess-1::orch::backend-b",
      cwd: workDir,
      backendId: "backend-b",
      backendKind: "custom-acp",
      spawnOverride: { command: process.execPath, args: [mockScriptPath], env: {} },
      binaryPath: process.execPath,
      profile: profDirB,
      authMethod: "oauth-personal",
      callbacks,
    });

    expect(first.runtime).not.toBe(second.runtime);
    expect(first.runtime.isRunning).toBe(true);
    expect(second.runtime.isRunning).toBe(true);
    expect(
      events.some((e) => e.type === "runtime_status" && e.sessionId === "desktop-sess-1"),
    ).toBe(true);

    await pool.closeSessionSlotsByPrefix("desktop-sess-1::orch::");
    expect(first.runtime.isRunning).toBe(true);
    expect(second.runtime.isRunning).toBe(false);
  });

  it("installManagedBackendBridge forwards networkProxy settings to npm child process", async () => {
    const rootDir = createTempDir("agy-bridge-proxy-");
    const bridgesRoot = path.join(rootDir, "bridges");
    const envOutFile = path.join(rootDir, "npm-env.json");
    const binDir = path.join(rootDir, "bin");
    fs.mkdirSync(binDir, { recursive: true });

    const ext = process.platform === "win32" ? ".cmd" : "";
    const fakeNpm = path.join(binDir, `npm${ext}`);
    const helperScript = path.join(rootDir, "fake-npm.mjs");
    fs.writeFileSync(
      helperScript,
      `
import fs from "node:fs";
import path from "node:path";
fs.writeFileSync(${JSON.stringify(envOutFile)}, JSON.stringify({
  HTTP_PROXY: process.env.HTTP_PROXY ?? null,
  HTTPS_PROXY: process.env.HTTPS_PROXY ?? null,
}), "utf8");
const targetBinDir = path.join(${JSON.stringify(bridgesRoot)}, "codex", "node_modules", ".bin");
fs.mkdirSync(targetBinDir, { recursive: true });
const binFile = path.join(targetBinDir, process.platform === "win32" ? "codex-acp.cmd" : "codex-acp");
fs.writeFileSync(binFile, process.platform === "win32" ? "@echo off\\r\\n" : "#!/bin/sh\\n", { mode: 0o755 });
`,
      "utf8",
    );
    fs.writeFileSync(
      fakeNpm,
      process.platform === "win32"
        ? `@echo off\r\n"${process.execPath}" "${helperScript}" %*\r\n`
        : `#!/bin/sh\n"${process.execPath}" "${helperScript}" "$@"\n`,
      { mode: 0o755 },
    );

    const res = await installManagedBackendBridge("codex", bridgesRoot, {
      npmCommand: fakeNpm,
      networkProxy: { mode: "custom", url: "http://127.0.0.1:7897", bypass: "localhost" },
    });
    expect(res.packageName).toBe("@agentclientprotocol/codex-acp");
    const captured = JSON.parse(fs.readFileSync(envOutFile, "utf8")) as {
      HTTP_PROXY: string | null;
      HTTPS_PROXY: string | null;
    };
    expect(captured.HTTP_PROXY).toBe("http://127.0.0.1:7897");
    expect(captured.HTTPS_PROXY).toBe("http://127.0.0.1:7897");
  });

  it("uses dynamic configId (reasoning_effort), authenticates cursor_login, filters http MCP when unsupported, and preserves builtin default args", async () => {
    const ext = process.platform === "win32" ? ".cmd" : "";
    const binDir = createTempDir("agy-default-args-bin-");
    for (const cmd of ["copilot", "gemini"]) {
      fs.writeFileSync(
        path.join(binDir, `${cmd}${ext}`),
        process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n",
        { mode: 0o755 },
      );
    }

    const copilotMerged = mergeBackendConfigs([
      {
        id: "copilot",
        kind: "copilot",
        label: "Copilot",
        enabled: true,
        command: null,
        args: [],
      },
    ]);
    expect(copilotMerged.find((b) => b.id === "copilot")?.args).toEqual(["--acp", "--stdio"]);

    const copilotSpec = resolveBackendSpawnSpec(
      {
        id: "copilot",
        kind: "copilot",
        label: "Copilot",
        enabled: true,
        command: null,
        args: [],
      },
      { baseEnv: { PATH: binDir } },
    );
    expect(copilotSpec.args.join(" ")).toContain("--acp");
    expect(copilotSpec.args.join(" ")).toContain("--stdio");

    const geminiSpec = resolveBackendSpawnSpec(
      {
        id: "gemini-cli",
        kind: "gemini-cli",
        label: "Gemini CLI",
        enabled: true,
        command: null,
        args: [],
      },
      { baseEnv: { PATH: binDir } },
    );
    expect(geminiSpec.args.join(" ")).toContain("--acp");
    expect(geminiSpec.args.join(" ")).not.toContain("--experimental-acp");

    const workDir = createTempDir("agy-proto-compat-");
    const mockScript = path.join(workDir, "mock-cursor-codex.mjs");
    const stateFile = path.join(workDir, "state.json");
    fs.writeFileSync(
      mockScript,
      `
import fs from "node:fs";
import readline from "node:readline";
const state = { authenticated: null, mcpNames: [], setConfigCalls: [] };
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    return send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: false, mcpCapabilities: { http: false, sse: false } },
        agentInfo: { name: "mock-cursor-codex", version: "0.1.0" },
        authMethods: [{ id: "cursor_login", name: "Cursor Login" }],
      },
    });
  }
  if (req.method === "authenticate") {
    state.authenticated = req.params?.methodId ?? null;
    fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state), "utf8");
    return send({ jsonrpc: "2.0", id: req.id, result: {} });
  }
  if (req.method === "session/new") {
    state.mcpNames = (req.params?.mcpServers ?? []).map((s) => s.name);
    fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state), "utf8");
    return send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        sessionId: "sess-1",
        configOptions: [
          {
            id: "model",
            type: "select",
            category: "model",
            name: "Model",
            currentValue: "gpt-5",
            options: [{ value: "gpt-5", name: "GPT-5" }],
          },
          {
            id: "reasoning_effort",
            type: "select",
            category: "thought_level",
            name: "Reasoning Effort",
            currentValue: "medium",
            options: [
              { value: "medium", name: "Medium" },
              { value: "high", name: "High" },
            ],
          },
        ],
      },
    });
  }
  if (req.method === "session/set_config_option") {
    state.setConfigCalls.push({ configId: req.params?.configId, value: req.params?.value });
    fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state), "utf8");
    return send({ jsonrpc: "2.0", id: req.id, result: { configOptions: [] } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const pool = new AcpSessionPool({ standbyPoolSize: 0 });
    poolsToStop.push(pool);
    const prof = prepareProfile(createTempDir("agy-proto-prof-"));
    const { runtime } = await pool.ensureStarted({
      sessionId: "cursor-sess-1",
      cwd: workDir,
      backendId: "cursor",
      backendKind: "cursor",
      mcpServers: [
        { name: "stdio-ok", transport: "stdio", command: "node", args: ["-v"], enabled: true },
        {
          name: "http-blocked",
          transport: "http",
          url: "http://127.0.0.1:9999/mcp",
          enabled: true,
        },
      ],
      spawnOverride: { command: process.execPath, args: [mockScript], env: {} },
      binaryPath: process.execPath,
      profile: prof,
      authMethod: "oauth-personal",
      callbacks: {
        onEvent: () => {},
        evaluatePermission: async () => ({ decision: "allow", toolKey: "t", reason: "ok" }),
        awaitUserPermission: async () => ({ decision: "allow_once" }),
        awaitUserAsk: async () => ({ optionIds: [] }),
        readWorkspaceTextFile: async () => "",
      },
    });

    await runtime.setThoughtLevel("high");
    const saved = JSON.parse(fs.readFileSync(stateFile, "utf8")) as {
      authenticated: string | null;
      mcpNames: string[];
      setConfigCalls: Array<{ configId: string; value: string }>;
    };
    expect(saved.authenticated).toBe("cursor_login");
    expect(saved.mcpNames).toEqual(["stdio-ok"]);
    expect(saved.setConfigCalls).toEqual([{ configId: "reasoning_effort", value: "high" }]);
  });

  it("prefers .cmd over extensionless POSIX shell shims on Windows and spawns spaced .cmd paths with spaced args", async () => {
    const rootDir = createTempDir("agy-win-space-");
    const spacedBinDir = path.join(rootDir, "Program Files", "nodejs");
    const spacedArgDir = path.join(rootDir, "target bridge dir");
    fs.mkdirSync(spacedBinDir, { recursive: true });
    fs.mkdirSync(spacedArgDir, { recursive: true });

    const posixShimPath = path.join(spacedBinDir, "npx");
    const cmdShimPath = path.join(spacedBinDir, "npx.cmd");
    const echoScript = path.join(rootDir, "echo-args.mjs");

    fs.writeFileSync(posixShimPath, "#!/usr/bin/env sh\necho posix-shim\n", { mode: 0o755 });
    fs.writeFileSync(
      echoScript,
      "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n",
      "utf8",
    );
    fs.writeFileSync(
      cmdShimPath,
      `@echo off\r\n"${process.execPath}" "${echoScript}" %*\r\n`,
      "utf8",
    );

    expect(resolveCommandInPath("npx", { pathEnv: spacedBinDir, platform: "win32" })).toBe(
      cmdShimPath,
    );
    expect(resolveCommandInPath(posixShimPath, { platform: "win32" })).toBe(cmdShimPath);

    // Extensionless POSIX-only binary with no .cmd/.exe sibling must NOT match on win32
    const posixOnlyPath = path.join(spacedBinDir, "only-posix-shim");
    fs.writeFileSync(posixOnlyPath, "#!/bin/sh\necho hi\n", "utf8");
    expect(
      resolveCommandInPath("only-posix-shim", { pathEnv: spacedBinDir, platform: "win32" }),
    ).toBeNull();

    if (process.platform === "win32") {
      const spec = resolveAgySpawnSpec(cmdShimPath, [
        "--prefix",
        spacedArgDir,
        "@agentclientprotocol/claude-agent-acp",
      ]);
      expect(spec.windowsVerbatimArguments).toBe(true);
      const { stdout } = await execFileAsync(spec.command, spec.args, {
        windowsHide: true,
        windowsVerbatimArguments: spec.windowsVerbatimArguments,
      });
      expect(JSON.parse(stdout.trim())).toEqual([
        "--prefix",
        spacedArgDir,
        "@agentclientprotocol/claude-agent-acp",
      ]);
    }
  });

  it("supports claude-agent-acp configOptions (model + effort) and legacy models/set_model fallback", async () => {
    const workDir = createTempDir("agy-acp-model-effort-");
    const claudeMock = path.join(workDir, "claude-acp-mock.mjs");
    const legacyMock = path.join(workDir, "legacy-acp-mock.mjs");
    const claudeStateFile = path.join(workDir, "claude-state.json");
    const legacyStateFile = path.join(workDir, "legacy-state.json");

    fs.writeFileSync(
      claudeMock,
      `
import fs from "node:fs";
import readline from "node:readline";
const calls = [];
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
        sessionId: "acp-claude-1",
        configOptions: [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: "sonnet",
            options: [
              { value: "sonnet", name: "Claude Sonnet" },
              { value: "opus", name: "Claude Opus" },
            ],
          },
          {
            id: "effort",
            category: "thought_level",
            type: "select",
            currentValue: "medium",
            options: [
              { value: "low", name: "Low" },
              { value: "medium", name: "Medium" },
              { value: "high", name: "High" },
              { value: "max", name: "Max" },
            ],
          },
        ],
      },
    });
  }
  if (req.method === "session/set_config_option") {
    calls.push({ configId: req.params?.configId, value: req.params?.value });
    fs.writeFileSync(${JSON.stringify(claudeStateFile)}, JSON.stringify(calls), "utf8");
    return send({ jsonrpc: "2.0", id: req.id, result: { configOptions: [] } });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    fs.writeFileSync(
      legacyMock,
      `
import fs from "node:fs";
import readline from "node:readline";
const setModels = [];
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false }, agentInfo: { name: "legacy-acp", version: "0.1.0" } } });
  }
  if (req.method === "session/new") {
    return send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        sessionId: "acp-legacy-1",
        models: {
          currentModelId: "model-a",
          availableModels: [
            { modelId: "model-a", name: "Model A" },
            { modelId: "model-b", name: "Model B" },
          ],
        },
      },
    });
  }
  if (req.method === "session/set_model") {
    setModels.push(req.params?.modelId);
    fs.writeFileSync(${JSON.stringify(legacyStateFile)}, JSON.stringify(setModels), "utf8");
    return send({ jsonrpc: "2.0", id: req.id, result: {} });
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`,
      "utf8",
    );

    const pool = new AcpSessionPool({ standbyPoolSize: 0 });
    poolsToStop.push(pool);
    const prof = prepareProfile(createTempDir("agy-model-effort-prof-"));
    const cb = {
      onEvent: () => {},
      evaluatePermission: async () => ({ decision: "allow" as const, toolKey: "t", reason: "ok" }),
      awaitUserPermission: async () => ({ decision: "allow_once" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async () => "",
    };

    const { runtime: claudeRt, started: claudeStarted } = await pool.ensureStarted({
      sessionId: "claude-effort-sess",
      cwd: workDir,
      backendId: "claude-code",
      backendKind: "claude-code",
      spawnOverride: { command: process.execPath, args: [claudeMock], env: {} },
      binaryPath: process.execPath,
      profile: prof,
      authMethod: "oauth-personal",
      callbacks: cb,
    });
    expect(claudeStarted?.models.map((m) => m.id)).toEqual(["sonnet", "opus"]);
    expect(claudeStarted?.models[0]?.thoughtLevels.map((l) => l.value)).toEqual([
      "low",
      "medium",
      "high",
      "max",
    ]);
    await claudeRt.setModel("opus");
    await claudeRt.setThoughtLevel("max");
    expect(JSON.parse(fs.readFileSync(claudeStateFile, "utf8"))).toEqual([
      { configId: "model", value: "opus" },
      { configId: "effort", value: "max" },
    ]);

    const { runtime: legacyRt, started: legacyStarted } = await pool.ensureStarted({
      sessionId: "legacy-model-sess",
      cwd: workDir,
      backendId: "custom-legacy",
      backendKind: "custom-acp",
      spawnOverride: { command: process.execPath, args: [legacyMock], env: {} },
      binaryPath: process.execPath,
      profile: prof,
      authMethod: "oauth-personal",
      callbacks: cb,
    });
    expect(legacyStarted?.models.map((m) => m.id)).toEqual(["model-a", "model-b"]);
    expect(legacyStarted?.currentModelId).toBe("model-a");
    await legacyRt.setModel("model-b");
    expect(JSON.parse(fs.readFileSync(legacyStateFile, "utf8"))).toEqual(["model-b"]);
  });
});
