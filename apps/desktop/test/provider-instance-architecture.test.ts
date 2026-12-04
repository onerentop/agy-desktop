import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ACP_PROBE_PROVISIONAL_TTL_MS,
  ACP_PROBE_SUCCESS_TTL_MS,
  AcpRuntimeCoordinator,
  buildGenericAcpEnv,
  hasBackendRuntimeConfigChanged,
} from "@agy-desktop/antigravity-acp";
import {
  type AgentBackendConfig,
  type AgentBackendStatus,
  filterVisibleProviderModels,
  isConfiguredProviderInstance,
} from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

const {
  probeAllBackendsMock,
  probeBackendStatusMock,
  fetchOfficialAcpRegistryMock,
  installRegistryAgentPackageMock,
  resolveAgyBinaryMock,
  resolveClaudeOAuthCredentialsMock,
  fetchClaudeOAuthQuotaMock,
} = vi.hoisted(() => ({
  probeAllBackendsMock: vi.fn(),
  probeBackendStatusMock: vi.fn(),
  fetchOfficialAcpRegistryMock: vi.fn(),
  installRegistryAgentPackageMock: vi.fn(),
  resolveAgyBinaryMock: vi.fn(),
  resolveClaudeOAuthCredentialsMock: vi.fn(),
  fetchClaudeOAuthQuotaMock: vi.fn(),
}));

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
}));

vi.mock("@agy-desktop/antigravity-acp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@agy-desktop/antigravity-acp")>();
  return {
    ...actual,
    probeAllBackends: (...args: unknown[]) => probeAllBackendsMock(...args),
    probeBackendStatus: (...args: unknown[]) => probeBackendStatusMock(...args),
    fetchOfficialAcpRegistry: (...args: unknown[]) =>
      fetchOfficialAcpRegistryMock.getMockImplementation()
        ? fetchOfficialAcpRegistryMock(...args)
        : actual.fetchOfficialAcpRegistry(...(args as Parameters<typeof actual.fetchOfficialAcpRegistry>)),
    installRegistryAgentPackage: (...args: unknown[]) =>
      installRegistryAgentPackageMock.getMockImplementation()
        ? installRegistryAgentPackageMock(...args)
        : actual.installRegistryAgentPackage(
            ...(args as Parameters<typeof actual.installRegistryAgentPackage>),
          ),
    resolveAgyBinary: (...args: unknown[]) =>
      resolveAgyBinaryMock.getMockImplementation()
        ? resolveAgyBinaryMock(...args)
        : actual.resolveAgyBinary(...(args as Parameters<typeof actual.resolveAgyBinary>)),
    resolveClaudeOAuthCredentials: (...args: unknown[]) =>
      resolveClaudeOAuthCredentialsMock.getMockImplementation()
        ? resolveClaudeOAuthCredentialsMock(...args)
        : actual.resolveClaudeOAuthCredentials(
            ...(args as Parameters<typeof actual.resolveClaudeOAuthCredentials>),
          ),
    fetchClaudeOAuthQuota: (...args: unknown[]) =>
      fetchClaudeOAuthQuotaMock.getMockImplementation()
        ? fetchClaudeOAuthQuotaMock(...args)
        : actual.fetchClaudeOAuthQuota(
            ...(args as Parameters<typeof actual.fetchClaudeOAuthQuota>),
          ),
  };
});

import { AgentBridge } from "../electron/main/agentBridge.ts";

function makeStatus(config: AgentBackendConfig, available = true): AgentBackendStatus {
  return {
    id: config.id,
    kind: config.kind,
    label: config.label,
    enabled: config.enabled ?? true,
    builtin: Boolean(config.builtin),
    configured: config.configured ?? true,
    accentColor: config.accentColor ?? null,
    favoriteModels: config.favoriteModels,
    hiddenModels: config.hiddenModels,
    available,
    resolvedPath: available ? `/usr/local/bin/${config.command ?? config.id}` : null,
    version: available ? "1.2.3" : null,
    error: available ? null : "Binary not found",
    capabilities: {
      supportsProfileIsolation: true,
      supportsQuota: false,
      supportsPrewarmPool: false,
      supportsMcpServers: true,
      supportsCustomAuth: false,
    },
    command: config.command ?? null,
    args: config.args ?? [],
    env: config.env ?? {},
  };
}

function createBridgeHarness(initialConfig: Record<string, unknown> = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-provider-arch-"));
  const store = new Map<string, unknown>(Object.entries(initialConfig));
  const sessions: Array<Record<string, unknown>> = [];

  const host = {
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "config.getAll") {
        return Object.fromEntries(store.entries());
      }
      if (method === "config.set") {
        store.set(String(params?.key ?? ""), params?.value);
        return { ok: true };
      }
      if (method === "session.list") {
        return [...sessions];
      }
      if (method === "session.create") {
        const created = {
          id: `sess-${sessions.length + 1}`,
          projectId: params?.projectId ?? null,
          title: params?.title ?? "Untitled",
          acpSessionId: null,
          backendId: params?.backendId ?? "antigravity",
          mode: "agent",
          permissionMode: "ask",
          modelId: null,
          thoughtLevel: null,
          pinned: false,
          archived: false,
          isScheduled: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        sessions.push(created);
        return { ...created };
      }
      if (method === "session.update") {
        const hit = sessions.find((s) => s.id === params?.id);
        if (!hit) throw new Error("Session not found");
        Object.assign(hit, params, { updatedAt: Date.now() });
        return { ...hit };
      }
      return {};
    }),
  };

  const secretMap = new Map<string, string>();
  const secrets = {
    has: vi.fn((k: string) => secretMap.has(k)),
    get: vi.fn((k: string) => secretMap.get(k) ?? null),
    set: vi.fn((k: string, v: string) => {
      secretMap.set(k, v);
      return { encrypted: true };
    }),
    delete: vi.fn((k: string) => {
      secretMap.delete(k);
    }),
  };

  const extensions = {
    listSkills: vi.fn(async () => []),
    listSubagents: vi.fn(async () => []),
    listPlugins: vi.fn(async () => []),
  };

  const bridge = new AgentBridge({
    userDataDir: tmpDir,
    host: host as never,
    secrets: secrets as never,
    extensions: extensions as never,
    emitEvent: vi.fn(),
  });

  return { bridge, host, store, tmpDir, sessions };
}

describe("ProviderInstance architecture & AcpRuntimeCoordinator", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.clearAllMocks();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("preempts background probes immediately when foreground startup runs for the same instanceId", async () => {
    const coordinator = new AcpRuntimeCoordinator();
    let aborted = false;

    const probePromise = coordinator.runBackgroundProbe("claude-code", async (signal) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            resolve();
          },
          { once: true },
        );
        setTimeout(resolve, 2_000);
      });
      return "should-not-win";
    });

    await new Promise((r) => setTimeout(r, 15));
    const fgResult = await coordinator.withForegroundStartup("claude-code", async () => {
      expect(coordinator.isForegroundActive("claude-code")).toBe(true);
      return "fg-ok";
    });

    expect(fgResult).toBe("fg-ok");
    expect(coordinator.isForegroundActive("claude-code")).toBe(false);
    expect(aborted).toBe(true);
    expect(await probePromise).toBeNull();
  });

  it("caches enrichment with 15m/30s TTLs, ignores presentation-only changes, and guards revisions", () => {
    const coordinator = new AcpRuntimeCoordinator();
    const baseCfg: AgentBackendConfig = {
      id: "claude-work",
      kind: "claude-code",
      label: "Claude Work",
      enabled: true,
      configured: true,
      accentColor: "running",
      command: null,
      args: [],
      env: {},
      isolationMode: "shadow",
    };
    const presentationUpdatedCfg: AgentBackendConfig = {
      ...baseCfg,
      label: "Claude Personal Renamed",
      accentColor: "success",
      favoriteModels: ["opus"],
      hiddenModels: ["haiku"],
    };
    const runtimeUpdatedCfg: AgentBackendConfig = {
      ...baseCfg,
      command: "/custom/claude-acp",
    };

    expect(hasBackendRuntimeConfigChanged(baseCfg, presentationUpdatedCfg)).toBe(false);
    expect(hasBackendRuntimeConfigChanged(baseCfg, runtimeUpdatedCfg)).toBe(true);

    const now = 1_000_000;
    const rev0 = coordinator.getRevision("claude-work");
    coordinator.setCachedEnrichment(
      "claude-work",
      baseCfg,
      {
        models: [
          { id: "sonnet", name: "Sonnet", thoughtLevels: [] },
          { id: "opus", name: "Opus", thoughtLevels: [] },
        ],
        commands: [],
        currentModelId: "sonnet",
        currentThoughtLevel: null,
        authState: "ready",
        authMethods: [],
        canLogout: true,
        agentVersion: "1.0.0",
      },
      rev0,
      now,
    );

    expect(
      coordinator.getCachedEnrichment("claude-work", presentationUpdatedCfg, now + 60_000),
    ).not.toBeNull();
    expect(
      coordinator.getCachedEnrichment(
        "claude-work",
        presentationUpdatedCfg,
        now + ACP_PROBE_SUCCESS_TTL_MS + 1,
      ),
    ).toBeNull();
    expect(coordinator.getCachedEnrichment("claude-work", runtimeUpdatedCfg, now + 1000)).toBeNull();

    // Provisional TTL (30s) for single-model responses
    coordinator.setCachedEnrichment(
      "claude-work",
      baseCfg,
      {
        models: [{ id: "sonnet", name: "Sonnet", thoughtLevels: [] }],
        commands: [],
        currentModelId: "sonnet",
        currentThoughtLevel: null,
        authState: "ready",
        authMethods: [],
        canLogout: false,
        agentVersion: "1.0.0",
      },
      rev0,
      now,
    );
    expect(
      coordinator.getCachedEnrichment("claude-work", baseCfg, now + ACP_PROBE_PROVISIONAL_TTL_MS + 1),
    ).toBeNull();

    // Stale revision write is rejected after invalidateInstance
    coordinator.invalidateInstance("claude-work");
    expect(
      coordinator.setCachedEnrichment(
        "claude-work",
        baseCfg,
        {
          models: [{ id: "sonnet", name: "Sonnet", thoughtLevels: [] }],
          commands: [],
          currentModelId: null,
          currentThoughtLevel: null,
          authState: "ready",
          authMethods: [],
          canLogout: false,
          agentVersion: null,
        },
        rev0,
        now,
      ),
    ).toBeNull();
  });

  it("saveBackend applies presentation-only updates live without invalidating runtimes, and selectively invalidates target backendId on runtime changes", async () => {
    const initialWork: AgentBackendConfig = {
      id: "claude-work",
      kind: "claude-code",
      label: "Claude Work",
      enabled: true,
      configured: true,
      accentColor: "running",
      command: "claude-agent-acp",
      args: [],
      env: {},
      isolationMode: "shadow",
    };

    const { bridge, tmpDir } = createBridgeHarness({
      agentBackends: [initialWork],
    });
    tempDirs.push(tmpDir);

    probeAllBackendsMock.mockResolvedValue([makeStatus(initialWork, true)]);
    probeBackendStatusMock.mockImplementation(async (cfg: AgentBackendConfig) =>
      makeStatus(cfg, true),
    );
    const invalidateSpy = vi.spyOn(bridge, "invalidateRuntimes").mockResolvedValue(undefined);

    await bridge.listBackends();

    // Presentation-only update (label + accentColor + favoriteModels + hiddenModels) -> zero runtime restart
    const liveUpdated = await bridge.saveBackend({
      ...initialWork,
      label: "Claude Work (Renamed)",
      accentColor: "success",
      favoriteModels: ["opus"],
      hiddenModels: ["haiku"],
    });

    expect(liveUpdated.label).toBe("Claude Work (Renamed)");
    expect(liveUpdated.accentColor).toBe("success");
    expect(liveUpdated.favoriteModels).toEqual(["opus"]);
    expect(invalidateSpy).not.toHaveBeenCalled();

    // Runtime-affecting update (command changed) -> invalidates ONLY claude-work
    await bridge.saveBackend({
      ...initialWork,
      label: "Claude Work (Renamed)",
      command: "claude-agent-acp-v2",
    });

    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({ backendId: "claude-work" });
  });

  it("imports external ACP sessions idempotently and filters/orders visible models by hidden & favorite preferences", async () => {
    const { bridge, tmpDir, sessions } = createBridgeHarness();
    tempDirs.push(tmpDir);

    const first = await bridge.importExternalBackendSession({
      backendId: "claude-code",
      projectId: "proj-1",
      externalSessionId: "ext-acp-42",
      title: "Fix auth race",
    });
    expect(first.ok).toBe(true);
    expect(first.alreadyImported).toBe(false);
    expect(first.session?.backendId).toBe("claude-code");
    expect(first.session?.acpSessionId).toBe("ext-acp-42");

    const duplicate = await bridge.importExternalBackendSession({
      backendId: "claude-code",
      projectId: "proj-1",
      externalSessionId: "ext-acp-42",
      title: "Fix auth race",
    });
    expect(duplicate.ok).toBe(true);
    expect(duplicate.alreadyImported).toBe(true);
    expect(sessions).toHaveLength(1);

    expect(isConfiguredProviderInstance({ id: "antigravity", builtin: true })).toBe(true);
    expect(isConfiguredProviderInstance({ id: "codex", builtin: true })).toBe(false);
    expect(
      isConfiguredProviderInstance({ id: "codex", builtin: true }, new Set(["codex"])),
    ).toBe(true);

    const visible = filterVisibleProviderModels(
      [
        { id: "haiku", name: "Haiku", thoughtLevels: [] },
        { id: "sonnet", name: "Sonnet", thoughtLevels: [] },
        { id: "opus", name: "Opus", thoughtLevels: [] },
      ],
      {
        hiddenModels: ["haiku"],
        favoriteModels: ["opus"],
      },
    );
    expect(visible.map((m) => m.id)).toEqual(["opus", "sonnet"]);
  });

  it("verifyBackendAuth invalidates stale instance runtimes and forces fresh model discovery", async () => {
    const { bridge, tmpDir } = createBridgeHarness();
    tempDirs.push(tmpDir);

    const callOrder: string[] = [];
    const invalidateSpy = vi
      .spyOn(bridge, "invalidateRuntimes")
      .mockImplementation(async (opts?: { backendId?: string }) => {
        callOrder.push(`invalidate:${opts?.backendId ?? "all"}`);
      });
    const refreshSpy = vi
      .spyOn(bridge, "refreshBackendModels")
      .mockImplementation(async (id: string, opts?: { force?: boolean; background?: boolean }) => {
        callOrder.push(`refresh:${id}:force=${String(opts?.force)}`);
        return {
          models: [
            { id: "default", name: "Default", thoughtLevels: [] },
            { id: "opus", name: "Opus", thoughtLevels: [] },
          ],
          commands: [],
          currentModelId: "default",
          currentThoughtLevel: null,
        };
      });

    const result = await bridge.verifyBackendAuth("claude-code");
    expect(invalidateSpy).toHaveBeenCalledWith({ backendId: "claude-code" });
    expect(refreshSpy).toHaveBeenCalledWith("claude-code", { force: true });
    expect(callOrder).toEqual(["invalidate:claude-code", "refresh:claude-code:force=true"]);
    expect(result.phase).toBe("succeeded");
    expect(result.message).toContain("2 个模型");
  });

  it("buildGenericAcpEnv strips inherited NO_BROWSER, CLAUDECODE, and CLAUDE_CODE_ENTRYPOINT", () => {
    const env = buildGenericAcpEnv({
      baseEnv: {
        PATH: process.env.PATH,
        NO_BROWSER: "1",
        CLAUDECODE: "1",
        CLAUDE_CODE_ENTRYPOINT: "cli",
        KEEP_ME: "ok",
      },
    });
    expect(env.NO_BROWSER).toBeUndefined();
    expect(env.CLAUDECODE).toBeUndefined();
    expect(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined();
    expect(env.KEEP_ME).toBe("ok");

    const overridden = buildGenericAcpEnv({
      baseEnv: { NO_BROWSER: "1" },
      extraEnv: { NO_BROWSER: "custom" },
    });
    expect(overridden.NO_BROWSER).toBe("custom");
  });

  it("buildGenericAcpEnv normalizes socks5 ALL_PROXY to HTTP_PROXY when both exist, while keeping standalone socks5 ALL_PROXY", () => {
    const mixed = buildGenericAcpEnv({
      baseEnv: {
        HTTP_PROXY: "http://127.0.0.1:7897",
        HTTPS_PROXY: "http://127.0.0.1:7897",
        ALL_PROXY: "socks5://127.0.0.1:7897",
        all_proxy: "socks5://127.0.0.1:7897",
      },
    });
    expect(mixed.ALL_PROXY).toBe("http://127.0.0.1:7897");
    expect(mixed.all_proxy).toBe("http://127.0.0.1:7897");

    const socksOnly = buildGenericAcpEnv({
      baseEnv: {
        ALL_PROXY: "socks5://127.0.0.1:1080",
      },
    });
    expect(socksOnly.ALL_PROXY).toBe("socks5://127.0.0.1:1080");
  });

  it("runs CLI OAuth login in background, extracts authUrl, submits auth code via stdin, and auto-verifies on exit 0", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bg-oauth-"));
    tempDirs.push(tmpDir);

    const fakeAcpScript = path.join(tmpDir, "fake-claude-acp.mjs");
    const codeLogPath = path.join(tmpDir, "submitted-code.txt");
    fs.writeFileSync(
      fakeAcpScript,
      `import fs from "node:fs";
if (process.argv.includes("--cli") && process.argv.includes("auth") && process.argv.includes("login")) {
  process.stdout.write("Opening browser to sign in…\\n");
  process.stdout.write("If the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?client_id=test&state=123\\n");
  process.stdout.write("Paste code here if prompted > ");
  process.stdin.setEncoding("utf8");
  let buf = "";
  process.stdin.on("data", (chunk) => {
    buf += chunk;
    if (buf.includes("\\n")) {
      fs.writeFileSync(${JSON.stringify(codeLogPath)}, buf.trim(), "utf8");
      process.exit(0);
    }
  });
} else {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    raw += chunk;
    const lines = raw.split(/\\r?\\n/);
    raw = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const req = JSON.parse(line);
      if (req.method === "initialize") {
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: req.id,
          result: {
            protocolVersion: req.params?.protocolVersion ?? 1,
            agentInfo: { name: "fake-claude-acp", version: "1.0.0" },
            agentCapabilities: { auth: { terminal: true } },
            authMethods: [
              {
                id: "claude-ai-login",
                name: "Claude Subscription",
                type: "terminal",
                args: ["--cli", "auth", "login", "--claudeai"],
              },
            ],
          },
        }) + "\\n");
      }
    }
  });
}
`,
      "utf8",
    );

    const { bridge } = createBridgeHarness({
      agentBackends: [
        {
          id: "claude-custom",
          kind: "claude-code",
          label: "Claude Test",
          enabled: true,
          command: process.execPath,
          args: [fakeAcpScript],
          env: {},
          builtin: false,
          configured: true,
        },
      ],
    });

    const emittedStates: Array<{ phase: string; authUrl: string | null; acceptsAuthCode?: boolean }> = [];
    const origEmit = (bridge as unknown as { emitEvent: (ev: unknown) => void }).emitEvent;
    (bridge as unknown as { emitEvent: (ev: unknown) => void }).emitEvent = (ev) => {
      const rec = ev as { type?: string; state?: { phase: string; authUrl: string | null; acceptsAuthCode?: boolean } };
      if (rec?.type === "backend_auth_updated" && rec.state) {
        emittedStates.push({
          phase: rec.state.phase,
          authUrl: rec.state.authUrl,
          acceptsAuthCode: rec.state.acceptsAuthCode,
        });
      }
      origEmit(ev);
    };

    const verifySpy = vi.spyOn(bridge, "verifyBackendAuth").mockResolvedValue({
      backendId: "claude-custom",
      phase: "succeeded",
      flowId: null,
      methodId: null,
      authUrl: null,
      terminalId: null,
      commandHint: null,
      acceptsAuthCode: false,
      requiredEnvVars: [],
      availableMethods: [],
      link: null,
      message: "鉴权验证成功",
    });

    const initial = await bridge.startBackendAuth({
      backendId: "claude-custom",
      methodId: "claude-ai-login",
    });
    expect(initial.phase).toBe("waiting");
    expect(initial.acceptsAuthCode).toBe(true);

    // Wait for stdout URL extraction
    const deadline = Date.now() + 5_000;
    while (
      Date.now() < deadline &&
      !emittedStates.some((s) => s.authUrl?.includes("https://claude.ai/oauth/authorize"))
    ) {
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(emittedStates.some((s) => s.authUrl === "https://claude.ai/oauth/authorize?client_id=test&state=123")).toBe(
      true,
    );

    const submitted = await bridge.submitBackendAuthCode({
      backendId: "claude-custom",
      code: "auth-code-999",
    });
    expect(submitted.phase).toBe("verifying");

    const exitDeadline = Date.now() + 5_000;
    while (Date.now() < exitDeadline && verifySpy.mock.calls.length === 0) {
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(verifySpy).toHaveBeenCalledWith("claude-custom");
    expect(fs.readFileSync(codeLogPath, "utf8")).toBe("auth-code-999");
  });

  it("saveBackend presentation-only update preserves cached statuses without re-probing and allows clearing accentColor", async () => {
    const { bridge, tmpDir } = createBridgeHarness();
    tempDirs.push(tmpDir);

    probeAllBackendsMock.mockResolvedValue([
      {
        id: "claude-code",
        kind: "claude-code",
        label: "Claude Code (ACP)",
        enabled: true,
        builtin: true,
        configured: true,
        accentColor: "running",
        available: true,
        resolvedPath: "/usr/bin/claude-agent-acp",
        version: "0.114.0",
        error: null,
        capabilities: {
          supportsProfileIsolation: true,
          supportsQuota: false,
          supportsPrewarmPool: false,
          supportsMcpServers: true,
          supportsCustomAuth: false,
        },
      },
    ]);

    await bridge.listBackends();
    probeBackendStatusMock.mockClear();

    const updated = await bridge.saveBackend({
      id: "claude-code",
      kind: "claude-code",
      label: "Claude Renamed",
      enabled: true,
      configured: true,
      accentColor: null,
      command: null,
      args: [],
      env: {},
    });
    expect(updated.label).toBe("Claude Renamed");
    expect(updated.accentColor).toBeNull();
    expect(probeBackendStatusMock).not.toHaveBeenCalled();
  });

  it("deduplicates official antigravity-acp in installAcpRegistryAgent by reusing builtin antigravity", async () => {
    const { bridge, tmpDir, store } = createBridgeHarness();
    tempDirs.push(tmpDir);

    const antigravityEntry = {
      id: "antigravity-acp",
      name: "Google Antigravity",
      version: "1.5.2",
      description: "Official Antigravity ACP",
      authors: ["Google"],
      license: null,
      website: null,
      repository: null,
      icon: null,
      distribution: {
        binary: {
          "windows-x86_64": {
            archive: "https://dl.google.com/agy-extensions/releases/windows/agy-acp-server.zip",
            cmd: "./agy_acp_server.exe",
          },
        },
      },
    };
    fetchOfficialAcpRegistryMock.mockResolvedValue({
      version: "1.0.0",
      agents: [antigravityEntry],
      fetchedAt: Date.now(),
    });
    probeBackendStatusMock.mockImplementation(async (cfg: AgentBackendConfig) =>
      makeStatus(cfg, true),
    );

    try {
      // Case 1: Native `agy` already exists -> reuses builtin `antigravity` without downloading or creating a duplicate custom-acp
      resolveAgyBinaryMock.mockReturnValue({
        found: true,
        path: "C:\\Users\\demo\\AppData\\Local\\agy\\bin\\agy.EXE",
        source: "default",
      });
      installRegistryAgentPackageMock.mockClear();

      const resNative = await bridge.installAcpRegistryAgent({
        agentId: "antigravity-acp",
        instanceId: "antigravity-acp",
      });
      expect(resNative.status.id).toBe("antigravity");
      expect(resNative.status.kind).toBe("antigravity");
      expect(resNative.installedPath).toBe("C:\\Users\\demo\\AppData\\Local\\agy\\bin\\agy.EXE");
      expect(installRegistryAgentPackageMock).not.toHaveBeenCalled();
      const savedAfterNative = (store.get("agentBackends") as AgentBackendConfig[] | undefined) ?? [];
      expect(savedAfterNative.some((b) => b.id === "antigravity-acp")).toBe(false);

      // Case 2: No native `agy` installed -> installs managed package and binds directly to builtin `antigravity`
      resolveAgyBinaryMock.mockReturnValue({ found: false, path: null, source: null });
      installRegistryAgentPackageMock.mockResolvedValue({
        agentId: "antigravity-acp",
        agentVersion: "1.5.2",
        distribution: "binary",
        executablePath: path.join(tmpDir, "agy_acp_server.exe"),
        defaultArgs: [],
        defaultEnv: {},
        installedAt: Date.now(),
      });

      const resManaged = await bridge.installAcpRegistryAgent({
        agentId: "antigravity-acp",
        instanceId: "antigravity-acp",
      });
      expect(installRegistryAgentPackageMock).toHaveBeenCalledTimes(1);
      expect(resManaged.status.id).toBe("antigravity");
      expect(resManaged.status.kind).toBe("antigravity");
      const savedAfterManaged = (store.get("agentBackends") as AgentBackendConfig[] | undefined) ?? [];
      expect(savedAfterManaged.some((b) => b.id === "antigravity-acp")).toBe(false);
      const boundBuiltin = savedAfterManaged.find((b) => b.id === "antigravity");
      expect(boundBuiltin?.kind).toBe("antigravity");
      expect(boundBuiltin?.registryAgentId).toBe("antigravity-acp");
      expect(boundBuiltin?.command).toBe(path.join(tmpDir, "agy_acp_server.exe"));
    } finally {
      fetchOfficialAcpRegistryMock.mockReset();
      installRegistryAgentPackageMock.mockReset();
      resolveAgyBinaryMock.mockReset();
    }
  });

  it("scopes getQuotaStatus & fetchOfficialQuota per backendId with Claude OAuth 5h/7d caching and non-AGY isolation", async () => {
    const claudeCfg: AgentBackendConfig = {
      id: "claude-code",
      kind: "claude-code",
      label: "Claude Code (ACP)",
      enabled: true,
      configured: true,
      command: null,
      args: [],
      env: {},
    };
    const cursorCfg: AgentBackendConfig = {
      id: "cursor",
      kind: "cursor",
      label: "Cursor Agent (ACP)",
      enabled: true,
      configured: true,
      command: null,
      args: [],
      env: {},
    };
    const { bridge, tmpDir, store } = createBridgeHarness({
      agentBackends: [claudeCfg, cursorCfg],
    });
    tempDirs.push(tmpDir);

    const claudeSnapshot = {
      description: "Claude OAuth Usage",
      fetchedAt: Date.now(),
      profileSlug: "claude-code",
      groups: [
        {
          name: "Claude Max (5h / 7d)",
          buckets: [
            {
              id: "claude-5h",
              name: "5h Window",
              window: "5h",
              remainingFraction: 0.84,
              resetTime: "2026-12-04T06:00:00Z",
            },
            {
              id: "claude-7d",
              name: "7d Weekly",
              window: "weekly",
              remainingFraction: 0.92,
              resetTime: "2026-12-10T00:00:00Z",
            },
          ],
        },
      ],
    };

    resolveClaudeOAuthCredentialsMock.mockResolvedValue({
      mode: "oauth",
      accessToken: "test-oauth-token",
      credentialSource: ".credentials.json",
      subscriptionType: "max",
      rateLimitTier: "default_claude_max_20x",
      expiresAt: Date.now() + 3_600_000,
    });
    fetchClaudeOAuthQuotaMock.mockResolvedValue({
      ok: true,
      snapshot: claudeSnapshot,
      tierName: "Claude Max 20x",
    });

    try {
      // 1. Claude Code official 5h/7d fetch + 15m caching
      const firstFetch = await bridge.fetchOfficialQuota({ backendId: "claude-code", force: true });
      expect(firstFetch.ok).toBe(true);
      expect(firstFetch.cached).toBe(false);
      expect(firstFetch.snapshot?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.84);
      expect(fetchClaudeOAuthQuotaMock).toHaveBeenCalledTimes(1);

      // Immediate second call hits 15m cache without calling Anthropic again
      const secondFetch = await bridge.fetchOfficialQuota({ backendId: "claude-code", force: false });
      expect(secondFetch.ok).toBe(true);
      expect(secondFetch.cached).toBe(true);
      expect(fetchClaudeOAuthQuotaMock).toHaveBeenCalledTimes(1);

      const claudeStatus = await bridge.getQuotaStatus({ backendId: "claude-code" });
      expect(claudeStatus.backendId).toBe("claude-code");
      expect(claudeStatus.backendKind).toBe("claude-code");
      expect(claudeStatus.supportsOfficialQuota).toBe(true);
      expect(claudeStatus.officialQuotaSource).toBe("claude-oauth");
      expect(claudeStatus.tierName).toBe("Claude Max 20x");
      expect(claudeStatus.officialQuota?.groups[0]?.buckets[0]?.remainingFraction).toBe(0.84);
      const persisted = store.get("cachedBackendOfficialQuotas") as Record<string, unknown> | undefined;
      expect(persisted?.["claude-code"]).toBeDefined();

      // 2. Cursor returns isolated local-only status without leaking Antigravity quota
      const cursorStatus = await bridge.getQuotaStatus({ backendId: "cursor" });
      expect(cursorStatus.backendId).toBe("cursor");
      expect(cursorStatus.backendKind).toBe("cursor");
      expect(cursorStatus.supportsOfficialQuota).toBe(false);
      expect(cursorStatus.officialQuota).toBeNull();
      expect(cursorStatus.officialQuotaSource).toBe("none");

      const cursorFetch = await bridge.fetchOfficialQuota({ backendId: "cursor", force: true });
      expect(cursorFetch.ok).toBe(false);
      expect(cursorFetch.snapshot).toBeNull();
    } finally {
      resolveClaudeOAuthCredentialsMock.mockReset();
      fetchClaudeOAuthQuotaMock.mockReset();
    }
  });
});
