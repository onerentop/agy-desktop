import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpAuthenticationRequiredError,
  AcpProcessHost,
  AcpSessionRuntime,
  buildTerminalAuthInvocation,
  installRegistryAgentPackage,
  isAcpAuthenticationRequiredError,
  isOfficialAntigravityRegistryId,
  isStandaloneAgyAcpServerBinary,
  normalizeAcpAuthMethods,
  parseAcpConfigOptions,
  parseOfficialAcpRegistryPayload,
  probeBackendStatus,
  readInstalledRegistryReceipt,
  resolveBackendSpawnSpec,
  resolveCurrentPlatformTargets,
  resolveRegistryDistribution,
  selectPermissionOptionId,
  uninstallRegistryAgentFiles,
  validateElicitationUrl,
  validatePinnedPackageSpec,
  validateRegistryAgentId,
  validateRegistryVersion,
} from "../src/index.ts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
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

describe("ACP Registry & Security Validation", () => {
  it("validates agent IDs, versions, URLs, and pinned package specs", () => {
    expect(validateRegistryAgentId("claude-code-acp")).toBe("claude-code-acp");
    expect(() => validateRegistryAgentId("../evil")).toThrow();
    expect(() => validateRegistryAgentId("INVALID_UPPER")).toThrow();

    expect(validateRegistryVersion("1.2.3-beta.1")).toBe("1.2.3-beta.1");
    expect(() => validateRegistryVersion("..")).toThrow();
    expect(() => validateRegistryVersion("1.0/../evil")).toThrow();

    expect(validatePinnedPackageSpec("@scope/agent@1.2.3", "npx")).toBe("@scope/agent@1.2.3");
    expect(() => validatePinnedPackageSpec("@scope/agent@latest", "npx")).toThrow();
    expect(() => validatePinnedPackageSpec("@scope/agent", "npx")).toThrow();
    expect(validatePinnedPackageSpec("my-agent==0.4.2", "uvx")).toBe("my-agent==0.4.2");
    expect(() => validatePinnedPackageSpec("my-agent", "uvx")).toThrow();

    expect(validateElicitationUrl("https://auth.example.com/oauth?code=1")).toBe(
      "https://auth.example.com/oauth?code=1",
    );
    expect(validateElicitationUrl("http://127.0.0.1:4321/callback")).toBe(
      "http://127.0.0.1:4321/callback",
    );
    expect(validateElicitationUrl("javascript:alert(1)")).toBeNull();
    expect(validateElicitationUrl("file:///etc/passwd")).toBeNull();
    expect(validateElicitationUrl("http://remote.example.com/auth")).toBeNull();
  });

  it("parses official registry payload and resolves platform targets with arm64 fallback", () => {
    expect(resolveCurrentPlatformTargets("win32", "arm64")).toEqual([
      "windows-aarch64",
      "windows-x86_64",
    ]);
    expect(resolveCurrentPlatformTargets("darwin", "arm64")).toEqual([
      "darwin-aarch64",
      "darwin-x86_64",
    ]);

    const catalog = parseOfficialAcpRegistryPayload({
      version: "2026.12",
      agents: [
        {
          id: "valid-agent",
          name: "Valid Agent",
          version: "1.0.0",
          description: "Official test agent",
          distribution: {
            binary: {
              "windows-x86_64": {
                archive: "https://cdn.example.com/valid-agent-win.tar.gz",
                cmd: "bin/valid-agent.exe",
              },
            },
            npx: {
              package: "@acp/valid-agent@1.0.0",
            },
          },
        },
        {
          id: "../bad-id",
          name: "Bad",
          version: "1.0.0",
          distribution: {},
        },
      ],
    });

    expect(catalog.version).toBe("2026.12");
    expect(catalog.agents).toHaveLength(1);
    const entry = catalog.agents[0]!;
    const winArmDist = resolveRegistryDistribution(entry, "auto", "win32", "arm64");
    expect(winArmDist?.kind).toBe("binary");
    if (winArmDist?.kind === "binary") {
      expect(winArmDist.target).toBe("windows-x86_64");
    }
  });

  it("installs a binary distribution with SHA-256 verification and rejects tampered archives", async () => {
    const srcDir = createTempDir("acp-reg-src-");
    const toolsRoot = createTempDir("acp-reg-tools-");
    const binRel = process.platform === "win32" ? "demo-acp.cmd" : "demo-acp";
    const binFile = path.join(srcDir, binRel);
    fs.writeFileSync(
      binFile,
      process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n",
      "utf8",
    );

    const archivePath = path.join(srcDir, "bundle.tar.gz");
    execFileSync("tar", ["-czf", archivePath, "-C", srcDir, binRel], { windowsHide: true });
    const archiveBytes = fs.readFileSync(archivePath);
    const sha256 = crypto.createHash("sha256").update(archiveBytes).digest("hex");

    const targetKey = resolveCurrentPlatformTargets()[0]!;
    const catalog = parseOfficialAcpRegistryPayload({
      agents: [
        {
          id: "demo-agent",
          name: "Demo Agent",
          version: "2.1.0",
          distribution: {
            binary: {
              [targetKey]: {
                archive: "https://cdn.example.com/demo-agent.tar.gz",
                cmd: binRel,
                sha256,
              },
            },
          },
        },
      ],
    });
    const entry = catalog.agents[0]!;
    const mockFetch = (async () =>
      new Response(archiveBytes, { status: 200 })) as unknown as typeof fetch;

    const receipt = await installRegistryAgentPackage({
      agent: entry,
      preference: "binary",
      toolsRootDir: toolsRoot,
      fetchImpl: mockFetch,
    });
    expect(receipt.agentId).toBe("demo-agent");
    expect(receipt.agentVersion).toBe("2.1.0");
    expect(fs.existsSync(receipt.executablePath)).toBe(true);
    expect(readInstalledRegistryReceipt("demo-agent", toolsRoot)?.executablePath).toBe(
      receipt.executablePath,
    );

    const badFetch = (async () =>
      new Response(Buffer.from("tampered"), { status: 200 })) as unknown as typeof fetch;
    await expect(
      installRegistryAgentPackage({
        agent: entry,
        preference: "binary",
        toolsRootDir: toolsRoot,
        fetchImpl: badFetch,
      }),
    ).rejects.toThrow(/SHA-256/i);

    expect(uninstallRegistryAgentFiles("demo-agent", toolsRoot)).toBe(true);
    expect(readInstalledRegistryReceipt("demo-agent", toolsRoot)).toBeNull();
  });
});

describe("ACP Auth Methods, URL Elicitation, Session Load/Resume & Delete", () => {
  it("normalizes authMethods, detects -32000 errors, and parses per-model _meta reasoningEfforts", () => {
    const methods = normalizeAcpAuthMethods([
      { id: "oauth", name: "OAuth Login", type: "agent" },
      { id: "cli", name: "Terminal Login", type: "terminal", args: ["login"] },
      {
        id: "apikey",
        name: "API Key",
        type: "env_var",
        vars: [{ name: "ANTHROPIC_API_KEY" }],
        link: "https://console.anthropic.com/keys",
      },
      {
        id: "opencode-login",
        name: "Login with opencode",
        description: "Run `opencode auth login` in the terminal",
      },
    ]);
    expect(methods.map((m) => m.type)).toEqual(["agent", "terminal", "env_var", "terminal"]);
    expect(methods[2]?.envVarNames).toEqual(["ANTHROPIC_API_KEY"]);
    expect(methods[3]?.commandHint).toBe("opencode auth login");

    const claudeInvoc = buildTerminalAuthInvocation(
      {
        command: "C:\\Program Files\\nodejs\\npx.cmd",
        args: ["--yes", "@agentclientprotocol/claude-agent-acp"],
      },
      ["--cli", "auth", "login", "--claudeai"],
    );
    expect(claudeInvoc?.args).toEqual([
      "--yes",
      "@agentclientprotocol/claude-agent-acp",
      "--cli",
      "auth",
      "login",
      "--claudeai",
    ]);
    expect(claudeInvoc?.displayCommand).not.toContain("claude-ai-login");
    expect(claudeInvoc?.displayCommand).toContain("--cli auth login --claudeai");
    expect(isAcpAuthenticationRequiredError({ code: -32000, message: "Auth required" })).toBe(true);

    const parsed = parseAcpConfigOptions(
      [
        {
          id: "thinking",
          category: "thinking",
          type: "select",
          currentValue: "medium",
          options: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
          ],
        },
      ],
      {
        currentModelId: "model-a",
        availableModels: [
          {
            modelId: "model-a",
            name: "Model A",
            _meta: { reasoningEfforts: ["low", "high", "max"] },
          },
          {
            modelId: "model-b",
            name: "Model B",
            _meta: { supportsReasoningEffort: false },
          },
        ],
      },
      {
        currentModeId: "code",
        availableModes: [{ id: "code", name: "Code" }],
      },
    );
    expect(parsed.models[0]?.thoughtLevels.map((l) => l.value)).toEqual(["low", "high", "max"]);
    expect(parsed.models[1]?.thoughtLevels).toEqual([]);
    expect(parsed.modes).toEqual([{ id: "code", name: "Code" }]);
    expect(parsed.currentModeId).toBe("code");
  });

  it("routes host-level mode=url elicitation during authenticate and rejects unsafe URLs", async () => {
    const workDir = createTempDir("acp-url-auth-");
    const mockAgentPath = path.join(workDir, "mock-url-agent.mjs");
    fs.writeFileSync(
      mockAgentPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
let nextId = 1;
const pending = new Map();
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); p.resolve(msg.result); }
    return;
  }
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: {
      protocolVersion: 1,
      agentInfo: { name: "mock-url", version: "1.0.0" },
      agentCapabilities: { auth: { logout: {} } },
      authMethods: [{ id: "oauth", name: "Browser OAuth", type: "agent" }]
    }});
  } else if (msg.method === "authenticate") {
    const reqId = "elicit-" + (nextId++);
    pending.set(reqId, {
      resolve: (res) => {
        if (res && res.action === "accept") {
          send({ jsonrpc: "2.0", id: msg.id, result: {} });
        } else {
          send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "Declined" } });
        }
      }
    });
    send({ jsonrpc: "2.0", id: reqId, method: "elicitation/create", params: {
      mode: "url",
      requestId: msg.id,
      elicitationId: "flow-1",
      url: "https://auth.example.com/authorize",
      message: "Open browser to authenticate"
    }});
  }
});
`,
      "utf8",
    );

    const seenUrls: string[] = [];
    const host = new AcpProcessHost({
      binaryPath: process.execPath,
      profile: {
        geminiHome: workDir,
        acpDir: workDir,
        tokenPath: path.join(workDir, "token.json"),
      },
      authMethod: "oauth-personal",
      backendId: "mock-url",
      backendKind: "custom-acp",
      spawnOverride: {
        command: process.execPath,
        args: [mockAgentPath],
        env: { ...process.env },
        useStdoutFilter: false,
        skipVersionCheck: true,
      },
      skipInitialAuth: true,
      onUrlElicitation: async (req) => {
        seenUrls.push(req.url);
        return { action: "accept" };
      },
    });

    try {
      await host.ensureReady();
      expect(host.supportsLogout).toBe(true);
      await host.authenticate("oauth");
      expect(seenUrls).toEqual(["https://auth.example.com/authorize"]);
    } finally {
      await host.stop();
    }
  });

  it("auto-authenticates on -32000 when agent authMethod exists, or throws AcpAuthenticationRequiredError for terminal-only", async () => {
    const workDir = createTempDir("acp-auth-retry-");
    const mockAgentPath = path.join(workDir, "mock-retry-agent.mjs");
    fs.writeFileSync(
      mockAgentPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
let authed = false;
const mode = process.env.TEST_AUTH_MODE || "agent";
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: {
      protocolVersion: 1,
      agentInfo: { name: "mock-retry", version: "1.0.0" },
      agentCapabilities: { loadSession: true, sessionCapabilities: { delete: {} } },
      authMethods: mode === "agent"
        ? [{ id: "oauth", name: "OAuth", type: "agent" }]
        : [{ id: "cli-login", name: "CLI Login", type: "terminal" }]
    }});
  } else if (msg.method === "authenticate") {
    authed = true;
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "session/new") {
    if (!authed) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "Authentication required" } });
    } else {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-s-1" } });
    }
  } else if (msg.method === "session/load") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "session/delete") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  }
});
`,
      "utf8",
    );

    const callbacks = {
      onEvent: () => {},
      evaluatePermission: async () => ({ decision: "allow" as const, toolKey: "t", reason: "" }),
      awaitUserPermission: async () => ({ decision: "deny" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async () => "",
    };

    const rtAgent = new AcpSessionRuntime({
      sessionId: "s-agent",
      cwd: workDir,
      backendId: "mock-retry",
      backendKind: "custom-acp",
      binaryPath: process.execPath,
      profile: { geminiHome: workDir, acpDir: workDir, tokenPath: path.join(workDir, "t.json") },
      authMethod: "oauth-personal",
      spawnOverride: {
        command: process.execPath,
        args: [mockAgentPath],
        env: { ...process.env, TEST_AUTH_MODE: "agent" },
        useStdoutFilter: false,
        skipVersionCheck: true,
      },
      callbacks,
    });

    try {
      const started = await rtAgent.attachSession({
        sessionId: "s-agent",
        cwd: workDir,
        callbacks,
      });
      expect(started.acpSessionId).toBe("acp-s-1");
      await rtAgent.deleteSession();
    } finally {
      await rtAgent.stop();
    }

    const rtTerminal = new AcpSessionRuntime({
      sessionId: "s-term",
      cwd: workDir,
      backendId: "mock-term",
      backendKind: "custom-acp",
      binaryPath: process.execPath,
      profile: { geminiHome: workDir, acpDir: workDir, tokenPath: path.join(workDir, "t2.json") },
      authMethod: "oauth-personal",
      spawnOverride: {
        command: process.execPath,
        args: [mockAgentPath],
        env: { ...process.env, TEST_AUTH_MODE: "terminal" },
        useStdoutFilter: false,
        skipVersionCheck: true,
      },
      callbacks,
    });

    try {
      await expect(
        rtTerminal.attachSession({ sessionId: "s-term", cwd: workDir, callbacks }),
      ).rejects.toBeInstanceOf(AcpAuthenticationRequiredError);
    } finally {
      await rtTerminal.stop();
    }
  });

  it("parses _meta['terminal-auth'], ACP v2 methodId/array env, strips ACP flags in buildTerminalAuthInvocation, and protects permission fallback", () => {
    const methods = normalizeAcpAuthMethods([
      {
        methodId: "v2-term",
        name: "V2 Terminal",
        _meta: {
          "terminal-auth": {
            command: "opencode",
            args: ["auth", "login"],
            env: [{ name: "OPENCODE_AUTH", value: "1" }],
          },
        },
      },
      {
        id: "v2-env-array",
        type: "terminal",
        args: ["--login"],
        env: [{ name: "MY_FLAG", value: "yes" }],
      },
    ]);
    expect(methods).toHaveLength(2);
    expect(methods[0]?.id).toBe("v2-term");
    expect(methods[0]?.type).toBe("terminal");
    expect(methods[0]?.commandHint).toBe("opencode auth login");
    expect(methods[0]?.env).toEqual({ OPENCODE_AUTH: "1" });
    expect(methods[1]?.env).toEqual({ MY_FLAG: "yes" });

    // Strips `acp`, `--acp`, `--stdio` when combining with method.args
    const opencodeInv = buildTerminalAuthInvocation({ command: "opencode", args: ["acp"] }, [
      "auth",
      "login",
    ]);
    expect(opencodeInv?.args).toEqual(["auth", "login"]);
    const copilotInv = buildTerminalAuthInvocation(
      { command: "copilot", args: ["--acp", "--stdio"] },
      ["login"],
    );
    expect(copilotInv?.args).toEqual(["login"]);

    // Rejects malformed sha256 instead of silently skipping verification
    const parsedBadSha = parseOfficialAcpRegistryPayload({
      version: "1.0.0",
      agents: [
        {
          id: "bad-sha-agent",
          name: "Bad SHA",
          version: "1.0.0",
          distribution: {
            binary: {
              "windows-x86_64": {
                archive: "https://example.com/agent.zip",
                cmd: "./agent.exe",
                sha256: "not-a-valid-hex",
              },
            },
          },
        },
      ],
    });
    expect(parsedBadSha.agents).toHaveLength(0);

    // Permission fallback: allow_session prefers allow_always and never falls back to reject_*
    expect(
      selectPermissionOptionId(
        [
          { optionId: "once", name: "Once", kind: "allow_once" },
          { optionId: "always", name: "Always", kind: "allow_always" },
        ],
        "allow_session",
      ),
    ).toBe("always");
    expect(
      selectPermissionOptionId(
        [{ optionId: "rej", name: "Deny", kind: "reject_once" }],
        "allow_once",
      ),
    ).toBeNull();
  });

  it("slices fs/read_text_file by 1-based line/limit and suppresses historical session/load replay chunks", async () => {
    const workDir = createTempDir("acp-load-read-");
    const mockAgentPath = path.join(workDir, "mock-load-read.mjs");
    fs.writeFileSync(
      mockAgentPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
let readResult = null;
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: {
      protocolVersion: 1,
      agentInfo: { name: "mock-load", version: "1.0.0" },
      agentCapabilities: { loadSession: true },
      authMethods: []
    }});
  } else if (msg.method === "session/load") {
    // Replay 40 historical chunks (>32 buffer) before resolving session/load
    for (let i = 0; i < 40; i++) {
      send({ jsonrpc: "2.0", method: "session/update", params: {
        sessionId: msg.params.sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hist-" + i } }
      }});
    }
    send({ jsonrpc: "2.0", id: msg.id, result: {
      availableCommands: [{ name: "review", description: "Review code" }]
    }});
  } else if (msg.method === "session/prompt") {
    // Ask client to read lines 2..3 (1-based line=2, limit=2)
    send({ jsonrpc: "2.0", id: 999, method: "fs/read_text_file", params: {
      sessionId: msg.params.sessionId,
      path: "sample.txt",
      line: 2,
      limit: 2
    }});
    globalThis.__pendingPromptId = msg.id;
    globalThis.__pendingSid = msg.params.sessionId;
  } else if (msg.id === 999) {
    readResult = msg.result?.content ?? "";
    send({ jsonrpc: "2.0", method: "session/update", params: {
      sessionId: globalThis.__pendingSid,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "READ=" + readResult } }
    }});
    send({ jsonrpc: "2.0", id: globalThis.__pendingPromptId, result: { stopReason: "end_turn" } });
  }
});
`,
      "utf8",
    );

    const emittedText: string[] = [];
    const callbacks = {
      onEvent: (ev: { type: string; delta?: string }) => {
        if (ev.type === "text_delta" && ev.delta) emittedText.push(ev.delta);
      },
      evaluatePermission: async () => ({ decision: "allow" as const, toolKey: "t", reason: "" }),
      awaitUserPermission: async () => ({ decision: "deny" as const }),
      awaitUserAsk: async () => ({ optionIds: [] }),
      readWorkspaceTextFile: async () => "line1\nline2\nline3\nline4\nline5",
    };

    const rt = new AcpSessionRuntime({
      sessionId: "s-load-read",
      cwd: workDir,
      backendId: "mock-load",
      backendKind: "custom-acp",
      binaryPath: process.execPath,
      profile: { geminiHome: workDir, acpDir: workDir, tokenPath: path.join(workDir, "t.json") },
      authMethod: "oauth-personal",
      spawnOverride: {
        command: process.execPath,
        args: [mockAgentPath],
        env: { ...process.env },
        useStdoutFilter: false,
        skipVersionCheck: true,
      },
      callbacks,
    });

    try {
      const started = await rt.attachSession({
        sessionId: "s-load-read",
        cwd: workDir,
        resumeAcpSessionId: "ext-sess-1",
        callbacks,
      });
      expect(started.commands.map((c) => c.name)).toEqual(["review"]);
      // None of the 40 historical replay chunks leaked as live text_delta events
      expect(emittedText).toEqual([]);

      await rt.sendPrompt("turn-1", "read lines");
      expect(emittedText.join("")).toBe("READ=line2\nline3");
    } finally {
      await rt.stop();
    }
  });

  it("recognizes official antigravity-acp and reuses standalone agy_acp_server for builtin antigravity", async () => {
    expect(isOfficialAntigravityRegistryId("antigravity-acp")).toBe(true);
    expect(isOfficialAntigravityRegistryId("ANTIGRAVITY-ACP")).toBe(true);
    expect(isOfficialAntigravityRegistryId("claude-acp")).toBe(false);

    expect(isStandaloneAgyAcpServerBinary("C:\\tools\\agy_acp_server.exe")).toBe(true);
    expect(isStandaloneAgyAcpServerBinary("/opt/agy/agy-acp-server")).toBe(true);
    expect(isStandaloneAgyAcpServerBinary("C:\\Local\\agy\\bin\\agy.EXE")).toBe(false);

    const toolsRoot = createTempDir("acp-agy-managed-");
    const verDir = path.join(toolsRoot, "antigravity-acp", "1.5.2");
    fs.mkdirSync(verDir, { recursive: true });
    const fakeServerPath = path.join(
      verDir,
      process.platform === "win32" ? "agy_acp_server.exe" : "agy_acp_server",
    );
    fs.writeFileSync(fakeServerPath, "MZ-stub", "utf8");
    fs.writeFileSync(
      path.join(verDir, "install-receipt.json"),
      JSON.stringify({
        agentId: "antigravity-acp",
        agentVersion: "1.5.2",
        distribution: "binary",
        executablePath: fakeServerPath,
        defaultArgs: [],
        defaultEnv: {},
        installedAt: Date.now(),
      }),
      "utf8",
    );

    const profileDir = createTempDir("acp-agy-profile-");
    const spawnSpec = resolveBackendSpawnSpec(
      {
        id: "antigravity",
        kind: "antigravity",
        label: "Antigravity (agy)",
        enabled: true,
        builtin: true,
        command: fakeServerPath,
        args: [],
        env: {},
      },
      {
        profile: {
          geminiHome: profileDir,
          acpDir: path.join(profileDir, "antigravity-acp"),
          tokenPath: path.join(profileDir, "antigravity-acp", "token"),
        },
        acpToolsRootDir: toolsRoot,
      },
    );
    expect(spawnSpec.command).toBe(fakeServerPath);
    // Standalone agy_acp_server must NOT receive `agy acp --gemini-dir ...` CLI subcommand args
    expect(spawnSpec.args).toEqual([]);
    expect(spawnSpec.env.GEMINI_HOME).toBe(profileDir);
    expect(spawnSpec.skipVersionCheck).toBe(true);
    expect(spawnSpec.enableAgyLogPoll).toBe(false);

    const status = await probeBackendStatus(
      {
        id: "antigravity",
        kind: "antigravity",
        label: "Antigravity (agy)",
        enabled: true,
        builtin: true,
        command: fakeServerPath,
        args: [],
        env: {},
      },
      { acpToolsRootDir: toolsRoot },
    );
    expect(status.available).toBe(true);
    expect(status.resolvedPath).toBe(fakeServerPath);
    expect(status.version).toBe("1.5.2");
    expect(status.bridgeMode).toBe("managed");
  });
});
