import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentBackendConfig, AgentBackendStatus } from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

const { probeAllBackendsMock, probeBackendStatusMock } = vi.hoisted(() => ({
  probeAllBackendsMock: vi.fn(),
  probeBackendStatusMock: vi.fn(),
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
  };
});

import { mergeBackendConfigs } from "@agy-desktop/antigravity-acp";
import { AgentBridge } from "../electron/main/agentBridge.ts";

function makeStatus(config: AgentBackendConfig, available = true): AgentBackendStatus {
  return {
    ...config,
    available,
    resolvedBinaryPath: available ? `/usr/local/bin/${config.command ?? config.id}` : null,
    version: available ? "1.2.3" : null,
    error: available ? null : "Binary not found",
  };
}

function createBridgeHarness(initialConfig: Record<string, unknown> = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-multi-backend-"));
  const store = new Map<string, unknown>(Object.entries(initialConfig));

  const host = {
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "config.getAll") {
        return Object.fromEntries(store.entries());
      }
      if (method === "config.set") {
        const key = String(params?.key ?? "");
        store.set(key, params?.value);
        return { ok: true };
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

  return { bridge, host, store, secrets, secretMap, tmpDir };
}

const tempDirs: string[] = [];

afterEach(() => {
  probeAllBackendsMock.mockReset();
  probeBackendStatusMock.mockReset();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("AgentBridge multi-backend management", () => {
  it("listBackends probes merged backends and caches cloned results within TTL", async () => {
    const { bridge, tmpDir } = createBridgeHarness();
    tempDirs.push(tmpDir);

    probeAllBackendsMock.mockImplementation(async (customBackends?: AgentBackendConfig[]) => {
      const merged = mergeBackendConfigs(customBackends);
      return merged.map((item) => makeStatus(item, item.id === "antigravity"));
    });

    const first = await bridge.listBackends();
    expect(first.length).toBeGreaterThanOrEqual(1);
    expect(first.some((item) => item.id === "antigravity")).toBe(true);
    expect(probeAllBackendsMock).toHaveBeenCalledTimes(1);

    // Mutate returned clone to verify cached copy is isolated
    first[0]!.args.push("--mutated");
    first[0]!.env.MUTATED = "1";

    const second = await bridge.listBackends();
    expect(probeAllBackendsMock).toHaveBeenCalledTimes(1);
    expect(second[0]!.args).not.toContain("--mutated");
    expect(second[0]!.env.MUTATED).toBeUndefined();
  });

  it("saveBackend validates, normalizes, persists, updates, and probes custom and builtin backends", async () => {
    const { bridge, store, tmpDir } = createBridgeHarness();
    tempDirs.push(tmpDir);

    probeBackendStatusMock.mockImplementation(async (config: AgentBackendConfig) =>
      makeStatus(config, true),
    );

    await expect(
      bridge.saveBackend({
        id: "   ",
        label: "Missing ID",
        kind: "custom-acp",
        enabled: true,
        builtin: false,
        command: "my-acp",
        args: [],
        env: {},
        capabilities: {
          streaming: true,
          toolCalls: true,
          approvals: true,
          images: false,
          mcpServers: false,
        },
      }),
    ).rejects.toThrow(/non-empty id/i);

    await expect(
      bridge.saveBackend({
        id: "custom-no-label",
        label: "   ",
        kind: "custom-acp",
        enabled: true,
        builtin: false,
        command: "my-acp",
        args: [],
        env: {},
        capabilities: {
          streaming: true,
          toolCalls: true,
          approvals: true,
          images: false,
          mcpServers: false,
        },
      }),
    ).rejects.toThrow(/non-empty label/i);

    const saved = await bridge.saveBackend({
      id: "  my-agent  ",
      label: "  My Custom ACP  ",
      kind: "custom-acp",
      enabled: true,
      builtin: true, // should be coerced to false for non-builtin id
      command: "  my-agent-cli  ",
      args: ["--acp", "--stdio"],
      env: { " FOO ": "bar", "": "ignored" },
      capabilities: {
        streaming: true,
        toolCalls: true,
        approvals: true,
        images: false,
        mcpServers: true,
      },
    });

    expect(saved.id).toBe("my-agent");
    expect(saved.label).toBe("My Custom ACP");
    expect(saved.builtin).toBe(false);
    expect(saved.command).toBe("my-agent-cli");
    expect(saved.env).toEqual({ FOO: "bar" });
    expect(saved.available).toBe(true);

    const persisted = store.get("agentBackends") as AgentBackendConfig[];
    expect(persisted).toHaveLength(1);
    expect(persisted[0]!.id).toBe("my-agent");

    // Updating the same backend replaces in place
    const updated = await bridge.saveBackend({
      ...saved,
      label: "My Updated ACP",
      args: ["--acp", "--verbose"],
    });
    expect(updated.label).toBe("My Updated ACP");
    expect(store.get("agentBackends") as AgentBackendConfig[]).toHaveLength(1);
    expect((store.get("agentBackends") as AgentBackendConfig[])[0]!.label).toBe("My Updated ACP");

    // Saving a builtin id preserves builtin=true
    const builtinSaved = await bridge.saveBackend({
      id: "antigravity",
      label: "Antigravity Custom Label",
      kind: "antigravity",
      enabled: true,
      builtin: false,
      command: null,
      args: [],
      env: {},
      capabilities: {
        streaming: true,
        toolCalls: true,
        approvals: true,
        images: true,
        mcpServers: true,
      },
    });
    expect(builtinSaved.builtin).toBe(true);
  });

  it("removeBackend deletes custom backends, resets defaultBackendId when needed, and protects antigravity", async () => {
    const customBackend: AgentBackendConfig = {
      id: "custom-cli",
      label: "Custom CLI",
      kind: "custom-acp",
      enabled: true,
      builtin: false,
      command: "custom-cli",
      args: ["--acp"],
      env: {},
      capabilities: {
        streaming: true,
        toolCalls: true,
        approvals: true,
        images: false,
        mcpServers: false,
      },
    };
    const { bridge, store, tmpDir } = createBridgeHarness({
      agentBackends: [customBackend],
      defaultBackendId: "custom-cli",
    });
    tempDirs.push(tmpDir);

    await expect(bridge.removeBackend("")).rejects.toThrow(/id is required/i);
    await expect(bridge.removeBackend("antigravity")).rejects.toThrow(/cannot be removed/i);

    const res = await bridge.removeBackend("custom-cli");
    expect(res).toEqual({ ok: true });
    expect(store.get("agentBackends")).toEqual([]);
    expect(store.get("defaultBackendId")).toBe("antigravity");
  });

  it("setDefaultBackend switches default backend and rejects unknown or empty ids", async () => {
    const customBackend: AgentBackendConfig = {
      id: "codex-custom",
      label: "Codex Custom",
      kind: "custom-acp",
      enabled: true,
      builtin: false,
      command: "codex-acp",
      args: [],
      env: {},
      capabilities: {
        streaming: true,
        toolCalls: true,
        approvals: true,
        images: false,
        mcpServers: false,
      },
    };
    const { bridge, tmpDir } = createBridgeHarness({
      agentBackends: [customBackend],
    });
    tempDirs.push(tmpDir);

    await expect(bridge.setDefaultBackend("   ")).rejects.toThrow(/id is required/i);
    await expect(bridge.setDefaultBackend("non-existent-backend")).rejects.toThrow(
      /Unknown ACP backend/i,
    );

    const updatedCfg = await bridge.setDefaultBackend("codex-custom");
    expect(updatedCfg.defaultBackendId).toBe("codex-custom");
  });

  it("resolveSessionBackendConfig prioritizes session.backendId, then defaultBackendId, then antigravity fallback", async () => {
    const customA: AgentBackendConfig = {
      id: "backend-a",
      label: "Backend A",
      kind: "custom-acp",
      enabled: true,
      builtin: false,
      command: "backend-a",
      args: [],
      env: {},
      capabilities: {
        streaming: true,
        toolCalls: true,
        approvals: true,
        images: false,
        mcpServers: false,
      },
    };
    const customB: AgentBackendConfig = {
      id: "backend-b",
      label: "Backend B",
      kind: "custom-acp",
      enabled: true,
      builtin: false,
      command: "backend-b",
      args: [],
      env: {},
      capabilities: {
        streaming: true,
        toolCalls: true,
        approvals: true,
        images: false,
        mcpServers: false,
      },
    };
    const { bridge, tmpDir } = createBridgeHarness({
      agentBackends: [customA, customB],
      defaultBackendId: "backend-a",
    });
    tempDirs.push(tmpDir);

    // 1. Session-specific backend overrides config default
    const resolvedSession = await bridge.resolveSessionBackendConfig({ backendId: "backend-b" });
    expect(resolvedSession.id).toBe("backend-b");

    // 2. Session without backendId inherits config defaultBackendId
    const resolvedDefault = await bridge.resolveSessionBackendConfig({ backendId: null });
    expect(resolvedDefault.id).toBe("backend-a");

    // 3. Unknown session backendId falls back safely to antigravity
    const resolvedFallback = await bridge.resolveSessionBackendConfig({
      backendId: "removed-backend",
    });
    expect(resolvedFallback.id).toBe("antigravity");
  });

  it("masks and encrypts sensitive backend env vars in SecretStore, blocks UNC/dangerous env, preserves undefined args, and invalidates runtimes", async () => {
    const { bridge, store, secretMap, tmpDir } = createBridgeHarness();
    tempDirs.push(tmpDir);

    probeBackendStatusMock.mockImplementation(async (config: AgentBackendConfig) =>
      makeStatus(config, true),
    );
    const invalidateSpy = vi.spyOn(bridge, "invalidateRuntimes").mockResolvedValue(undefined);

    // Reject UNC command & dangerous env vars
    await expect(
      bridge.saveBackend({
        id: "evil-unc",
        label: "Evil UNC",
        kind: "custom-acp",
        enabled: true,
        command: "\\\\evil-host\\share\\agent.exe",
      }),
    ).rejects.toThrow(/UNC/);

    await expect(
      bridge.saveBackend({
        id: "evil-env",
        label: "Evil Env",
        kind: "custom-acp",
        enabled: true,
        command: "custom-acp",
        env: { LD_PRELOAD: "/tmp/hook.so" },
      }),
    ).rejects.toThrow(/受限环境变量/);

    // Built-in preset with undefined args preserves default args when merged
    const geminiSaved = await bridge.saveBackend({
      id: "gemini-cli",
      label: "Gemini CLI",
      kind: "gemini-cli",
      enabled: true,
      command: null,
      env: { GEMINI_API_KEY: "AIza-super-secret-value", NORMAL_FLAG: "1" },
    });

    // Returned status and persisted AppConfig must mask the secret key
    expect(geminiSaved.env?.GEMINI_API_KEY).toBe("••••••••");
    expect(geminiSaved.env?.NORMAL_FLAG).toBe("1");
    expect(geminiSaved.args).toEqual(["--experimental-acp"]);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    const persistedList = store.get("agentBackends") as AgentBackendConfig[];
    const persistedGemini = persistedList.find((b) => b.id === "gemini-cli");
    expect(persistedGemini?.args).toBeUndefined();
    expect(persistedGemini?.env?.GEMINI_API_KEY).toBe("••••••••");
    expect(secretMap.get("backend-env-gemini-cli-GEMINI_API_KEY")).toBe("AIza-super-secret-value");

    // Re-saving with mask placeholder preserves the stored secret
    await bridge.saveBackend({
      id: "gemini-cli",
      label: "Gemini CLI Updated",
      kind: "gemini-cli",
      enabled: true,
      command: null,
      env: { GEMINI_API_KEY: "••••••••", NORMAL_FLAG: "2" },
    });
    expect(secretMap.get("backend-env-gemini-cli-GEMINI_API_KEY")).toBe("AIza-super-secret-value");

    // Resolving backend for spawn hydrates plaintext secret from SecretStore
    const hydrated = await bridge.resolveSessionBackendConfig({ backendId: "gemini-cli" });
    expect(hydrated.env?.GEMINI_API_KEY).toBe("AIza-super-secret-value");
    expect(hydrated.env?.NORMAL_FLAG).toBe("2");

    // Removing a custom backend cleans up its secrets and invalidates runtimes
    await bridge.saveBackend({
      id: "custom-secret-agent",
      label: "Custom Secret Agent",
      kind: "custom-acp",
      enabled: true,
      command: "custom-acp",
      env: { ANTHROPIC_API_KEY: "sk-ant-real" },
    });
    expect(secretMap.get("backend-env-custom-secret-agent-ANTHROPIC_API_KEY")).toBe("sk-ant-real");

    const callsBeforeRemove = invalidateSpy.mock.calls.length;
    await bridge.removeBackend("custom-secret-agent");
    expect(secretMap.has("backend-env-custom-secret-agent-ANTHROPIC_API_KEY")).toBe(false);
    expect(invalidateSpy.mock.calls.length).toBeGreaterThan(callsBeforeRemove);
  });

  it("saveBackend persists shadow isolation fields, normalizes empty shadowHomeDir to null, and rejects UNC or control-char shadowHomeDir", async () => {
    const { bridge, store, tmpDir } = createBridgeHarness();
    tempDirs.push(tmpDir);

    probeBackendStatusMock.mockImplementation(async (config: AgentBackendConfig) =>
      makeStatus(config, true),
    );
    vi.spyOn(bridge, "invalidateRuntimes").mockResolvedValue(undefined);

    await expect(
      bridge.saveBackend({
        id: "codex-unc-shadow",
        label: "Codex UNC Shadow",
        kind: "codex",
        enabled: true,
        isolationMode: "shadow",
        shadowHomeDir: "\\\\evil-host\\share\\codex-home",
      }),
    ).rejects.toThrow(/UNC/);

    await expect(
      bridge.saveBackend({
        id: "codex-posix-unc-shadow",
        label: "Codex Posix UNC Shadow",
        kind: "codex",
        enabled: true,
        isolationMode: "shadow",
        shadowHomeDir: "//evil-host/share/codex-home",
      }),
    ).rejects.toThrow(/UNC/);

    await expect(
      bridge.saveBackend({
        id: "codex-ctrl-shadow",
        label: "Codex Ctrl Shadow",
        kind: "codex",
        enabled: true,
        isolationMode: "shadow",
        shadowHomeDir: "/tmp/bad\nshadow",
      }),
    ).rejects.toThrow(/控制字符/);

    const customShadowDir = path.join(tmpDir, "custom-codex-shadow");
    const saved = await bridge.saveBackend({
      id: "codex-work",
      label: "Codex Work Account",
      kind: "codex",
      enabled: true,
      isolationMode: "shadow",
      shadowHomeDir: `  ${customShadowDir}  `,
      mirrorSharedConfig: false,
    });

    expect(saved.isolationMode).toBe("shadow");
    expect(saved.shadowHomeDir).toBe(customShadowDir);
    expect(saved.mirrorSharedConfig).toBe(false);

    const persistedList = store.get("agentBackends") as AgentBackendConfig[];
    const persistedWork = persistedList.find((b) => b.id === "codex-work");
    expect(persistedWork?.isolationMode).toBe("shadow");
    expect(persistedWork?.shadowHomeDir).toBe(customShadowDir);
    expect(persistedWork?.mirrorSharedConfig).toBe(false);

    // Empty string shadowHomeDir normalizes to null while keeping isolationMode="shadow"
    const updated = await bridge.saveBackend({
      id: "codex-work",
      label: "Codex Work Account",
      kind: "codex",
      enabled: true,
      isolationMode: "shadow",
      shadowHomeDir: "   ",
      mirrorSharedConfig: true,
    });
    expect(updated.isolationMode).toBe("shadow");
    expect(updated.shadowHomeDir).toBeNull();
    expect(updated.mirrorSharedConfig).toBe(true);

    // prepareBackendAuthEnv materializes default shadow dir under backend-profiles when shadowHomeDir is null
    const authEnv = await bridge.prepareBackendAuthEnv("codex-work");
    expect(authEnv.commandHint).toBe("codex login");
    expect(authEnv.label).toBe("Codex Work Account");
    expect(authEnv.cwd).toBe(path.join(tmpDir, "backend-profiles", "codex-work"));
    expect(authEnv.envOverrides.CODEX_HOME).toBe(authEnv.cwd);
    expect(fs.existsSync(authEnv.cwd)).toBe(true);

    const agyAuthEnv = await bridge.prepareBackendAuthEnv("antigravity");
    expect(agyAuthEnv.commandHint).toBe("agy login");
  });

  it("switchSessionBackend blocks active turns, validates target backend, closes old pool slot, and clears acpSessionId/modelId/thoughtLevel", async () => {
    const codexBackend: AgentBackendConfig = {
      id: "codex",
      label: "OpenAI Codex (ACP)",
      kind: "codex",
      enabled: true,
      builtin: true,
      command: null,
      args: [],
      env: {},
    };
    const disabledBackend: AgentBackendConfig = {
      id: "custom-disabled",
      label: "Disabled Custom",
      kind: "custom-acp",
      enabled: false,
      builtin: false,
      command: "custom-acp",
      args: [],
      env: {},
    };

    const { bridge, host, tmpDir } = createBridgeHarness({
      agentBackends: [codexBackend, disabledBackend],
      defaultBackendId: "antigravity",
    });
    tempDirs.push(tmpDir);

    let sessionRecord: Record<string, unknown> = {
      id: "sess-switch-1",
      projectId: "proj-1",
      title: "Switchable Session",
      acpSessionId: "agy-native-session-99",
      backendId: "antigravity",
      mode: "agent",
      permissionMode: "ask",
      modelId: "gemini-2.5-pro",
      thoughtLevel: "high",
      pinned: false,
      archived: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const baseHostCall = host.call.getMockImplementation()!;
    host.call.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "session.get") {
        return params?.id === "sess-switch-1" ? { ...sessionRecord } : null;
      }
      if (method === "session.update") {
        sessionRecord = {
          ...sessionRecord,
          ...params,
          updatedAt: Date.now(),
        };
        return { ...sessionRecord };
      }
      return await baseHostCall(method, params);
    });

    const poolObj = (bridge as unknown as { pool: { closeSession: (id: string) => Promise<void> } })
      .pool;
    const closeSlotSpy = vi.spyOn(poolObj, "closeSession").mockResolvedValue(undefined);

    const internalBridge = bridge as unknown as {
      activeTurns: Map<string, unknown>;
      appliedSystemPromptBySession: Map<string, string>;
      appliedSubagentRosterBySession: Map<string, string>;
      appliedTurnDirectivesBySession: Map<string, string>;
    };
    internalBridge.appliedSystemPromptBySession.set("sess-switch-1", "sys-prompt");
    internalBridge.appliedSubagentRosterBySession.set("sess-switch-1", "roster");
    internalBridge.appliedTurnDirectivesBySession.set("sess-switch-1", "directives");

    // 1. Reject switching while session turn is running
    internalBridge.activeTurns.set("sess-switch-1", { turnId: "turn-active" });
    await expect(
      bridge.switchSessionBackend({ sessionId: "sess-switch-1", backendId: "codex" }),
    ).rejects.toThrow("当前会话正在运行中，请先停止当前轮次再切换后端");
    expect(closeSlotSpy).not.toHaveBeenCalled();
    internalBridge.activeTurns.delete("sess-switch-1");

    // 2. Reject unknown or disabled target backend
    await expect(
      bridge.switchSessionBackend({ sessionId: "sess-switch-1", backendId: "no-such-backend" }),
    ).rejects.toThrow(/未找到目标 ACP 后端/);
    await expect(
      bridge.switchSessionBackend({ sessionId: "sess-switch-1", backendId: "custom-disabled" }),
    ).rejects.toThrow(/已禁用/);

    // 3. Switch to codex -> closes old slot, clears cached prompt maps, resets acpSessionId/modelId/thoughtLevel
    const switched = await bridge.switchSessionBackend({
      sessionId: "sess-switch-1",
      backendId: "codex",
    });
    expect(closeSlotSpy).toHaveBeenCalledTimes(1);
    expect(closeSlotSpy).toHaveBeenCalledWith("sess-switch-1");
    expect(internalBridge.appliedSystemPromptBySession.has("sess-switch-1")).toBe(false);
    expect(internalBridge.appliedSubagentRosterBySession.has("sess-switch-1")).toBe(false);
    expect(internalBridge.appliedTurnDirectivesBySession.has("sess-switch-1")).toBe(false);
    expect(switched.backendId).toBe("codex");
    expect(switched.acpSessionId).toBeNull();
    expect(switched.modelId).toBeNull();
    expect(switched.thoughtLevel).toBeNull();

    // 4. Switching to the same active backend is idempotent
    sessionRecord.acpSessionId = "codex-native-42";
    const idempotent = await bridge.switchSessionBackend({
      sessionId: "sess-switch-1",
      backendId: "codex",
    });
    expect(closeSlotSpy).toHaveBeenCalledTimes(1);
    expect(idempotent.backendId).toBe("codex");
    expect(idempotent.acpSessionId).toBe("codex-native-42");
  });
});
