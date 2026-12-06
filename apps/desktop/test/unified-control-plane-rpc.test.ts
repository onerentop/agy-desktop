import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGY_RPC_IPC_CHANNEL, createAgyClient, type Project } from "@agy-desktop/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", async () => {
  return await import("../../server/src/hostPlatform.ts");
});

import type { AgentBridge } from "../../server/src/agentBridge.ts";
import type { ComputerUseService } from "../../server/src/computerUseService.ts";
import type { DiagnosticsLogger } from "../../server/src/diagnosticsLogger.ts";
import type { ExtensionsService } from "../../server/src/extensionsService.ts";
import type { RustHostClient } from "../../server/src/hostClient.ts";
import { registerIpcHandlers } from "../../server/src/ipc.ts";
import { LanWebUiServer } from "../../server/src/lanWebUiServer.ts";
import type { OrchestratorService } from "../../server/src/orchestratorService.ts";
import type { RemoteSshService } from "../../server/src/remoteSshService.ts";
import type { SchedulerService } from "../../server/src/schedulerService.ts";
import { SecretStore } from "../../server/src/secrets.ts";
import type { TeamCoordinationService } from "../../server/src/teamCoordinationService.ts";
import type { VaultSyncService } from "../../server/src/vaultSyncService.ts";
import type { VoiceService } from "../../server/src/voiceService.ts";
import { createHttpSseTransport } from "../../web/src/lib/transport/agyTransport.ts";
import type { LauncherService } from "../electron/main/launcherService.ts";
import type { LocalAppsService } from "../electron/main/localApps.ts";
import type { PowerService } from "../electron/main/powerService.ts";
import type { PreviewViewManager } from "../electron/main/previewView.ts";
import { RemoteControlPlaneProxy } from "../electron/main/remoteControlPlaneProxy.ts";

function createServiceStub<T extends object>(overrides: Record<string, unknown> = {}): T {
  return new Proxy(overrides, {
    get(target, prop) {
      if (prop in target) {
        return target[prop as string];
      }
      if (prop === "then") return undefined;
      if (prop === "dispose" || prop === "stop" || prop === "destroy") {
        return () => {};
      }
      return () => undefined;
    },
  }) as T;
}

describe("Unified Control-Plane RPC end-to-end", () => {
  let tmpDir = "";
  let lanServer: LanWebUiServer;
  let ipcHandles: ReturnType<typeof registerIpcHandlers>;
  let baseUrl = "";
  let token = "";
  const auditEvents: Array<{
    action: string;
    summary: string;
    detail?: Record<string, unknown>;
    severity?: string;
  }> = [];
  const deletedSessionIds: string[] = [];

  const mockProject: Project = {
    id: "proj-e2e-1",
    name: "AGY Unified Workspace",
    rootPath: "/workspace/agy-unified",
    roots: [{ id: "root-1", path: "/workspace/agy-unified", isPrimary: true }],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    archived: false,
  };

  let mockConfig: Record<string, unknown> = {
    theme: "dark",
    locale: "zh-CN",
    defaultModelId: "gemini-2.5-pro",
    defaultThoughtLevel: "medium",
    keepAwake: false,
    preventScreenSleep: false,
    keybindings: { launcher: "Alt+Space" },
  };

  const mockSkills = [
    {
      key: "global:better-ui",
      name: "better-ui",
      description: "UI surface and icon polish guidelines",
      scope: "global" as const,
      enabled: true,
      filePath: "/skills/better-ui/SKILL.md",
      content: "# Better UI",
    },
  ];

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-unified-rpc-test-"));

    const hostStub = createServiceStub<RustHostClient>({
      call: async (method: string, params?: Record<string, unknown>) => {
        if (method === "host.ping") {
          return { ok: true, version: "0.1.0-test", protocolVersion: 1 };
        }
        if (method === "project.list") {
          return [mockProject];
        }
        if (method === "session.list") {
          const allMockSessions = [
            {
              id: "sess-proj-1",
              projectId: "proj-rpc-1",
              title: "Project Session",
              archived: false,
            },
            { id: "sess-temp-1", projectId: null, title: "Temporary Session", archived: false },
            {
              id: "sess-archived-1",
              projectId: "proj-rpc-1",
              title: "Archived Project Session",
              archived: true,
            },
          ];
          const includeArchived = Boolean(params?.includeArchived);
          const hasProjectKey = params !== undefined && Object.hasOwn(params, "projectId");
          return allMockSessions.filter((s) => {
            if (!includeArchived && s.archived) return false;
            if (!hasProjectKey) return true;
            return s.projectId === params.projectId;
          });
        }
        if (method === "session.delete") {
          if (typeof params?.id === "string") {
            deletedSessionIds.push(params.id);
          }
          return { ok: true };
        }
        if (method === "audit.record") {
          return { ok: true };
        }
        return [];
      },
    });

    const agentStub = createServiceStub<AgentBridge>({
      getConfig: async () => mockConfig,
      updateConfig: async (patch: Record<string, unknown>) => {
        mockConfig = { ...mockConfig, ...patch };
        return mockConfig;
      },
      closeSession: async () => {},
      onTurnFinished: () => () => {},
      getActiveWorkspacePaths: () => [],
      getPendingPermissionsForSession: () => [],
      getPendingAsksForSession: () => [],
      invalidateRuntimes: async () => {},
    });

    const extensionsStub = createServiceStub<ExtensionsService>({
      setMcpRugPullGuard: () => {},
      listSkills: async () => mockSkills,
    });

    lanServer = new LanWebUiServer({
      devicesFilePath: path.join(tmpDir, "paired-devices.json"),
      allowRemoteFullAccess: false,
      onAudit: (action, summary, detail, severity) => {
        auditEvents.push({ action, summary, detail, severity });
      },
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "turn-1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    });

    ipcHandles = registerIpcHandlers({
      bindElectronIpc: false,
      getWindow: () => null,
      host: hostStub,
      agent: agentStub,
      extensions: extensionsStub,
      scheduler: createServiceStub<SchedulerService>(),
      orchestrator: createServiceStub<OrchestratorService>(),
      preview: createServiceStub<PreviewViewManager>(),
      launcher: createServiceStub<LauncherService>(),
      localApps: createServiceStub<LocalAppsService>(),
      power: createServiceStub<PowerService>(),
      vaultSync: createServiceStub<VaultSyncService>(),
      lanWebUi: lanServer,
      voiceService: createServiceStub<VoiceService>(),
      remoteSsh: createServiceStub<RemoteSshService>(),
      computerUse: createServiceStub<ComputerUseService>(),
      teamCoordination: createServiceStub<TeamCoordinationService>(),
      diagnosticsLogger: createServiceStub<DiagnosticsLogger>({ log: () => {} }),
      defaultDataDir: tmpDir,
      activeDataDir: tmpDir,
      onRespondCloseRequest: async () => {},
      onRefreshTray: async () => {},
      onSyncTaskbarBadge: async () => {},
    });

    lanServer.setControlPlaneRouter(ipcHandles.router);
    const status = await lanServer.start(0);
    baseUrl = `http://127.0.0.1:${status.port}`;

    const pairRes = await fetch(`${baseUrl}/api/pair`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
      },
      body: JSON.stringify({
        code: status.pairingCode,
        label: "Unified RPC Test Client",
      }),
    });
    expect(pairRes.status).toBe(200);
    const pairJson = (await pairRes.json()) as { token?: string };
    expect(pairJson.token).toBeTruthy();
    token = pairJson.token ?? "";
  });

  afterAll(async () => {
    ipcHandles?.dispose();
    await lanServer?.stop().catch(() => {});
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("registers > 200 cross-platform control-plane RPC methods via registerIpcHandlers({ bindElectronIpc: false })", () => {
    const methods = ipcHandles.router.listMethods();
    expect(methods.length).toBeGreaterThan(200);
    expect(methods).toContain("host:ping");
    expect(methods).toContain("config:get");
    expect(methods).toContain("projects:list");
    expect(methods).toContain("sessions:list");
    expect(methods).toContain("skills:list");
    expect(methods).toContain("mcp:list");
    expect(methods).toContain("backends:list");
    expect(methods).toContain("sessions:switchBackend");
  });

  it("enforces POST /api/rpc security boundaries (401 unauth, 403 desktop-only, 403 writes with audit, 200 reads, 200 writes when full access enabled)", async () => {
    const callRawRpc = (method: string, args: unknown[] = [], authToken: string | null = token) => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-AGY-Remote": "1",
      };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }
      return fetch(`${baseUrl}/api/rpc`, {
        method: "POST",
        headers,
        body: JSON.stringify({ method, args }),
      });
    };

    // 1. Unauthenticated request -> 401
    const unauthRes = await callRawRpc("host:ping", [], null);
    expect(unauthRes.status).toBe(401);

    // 2. Desktop-only methods -> 403
    for (const desktopMethod of ["native:getWindowState", "projects:pickAndOpen"]) {
      const res = await callRawRpc(desktopMethod, []);
      expect(res.status).toBe(403);
      const body = (await res.json()) as { ok: boolean; error?: { code?: string } };
      expect(body.ok).toBe(false);
      expect(body.error?.code).toBe("DESKTOP_ONLY_METHOD");
    }

    // 3. Write methods blocked when allowRemoteFullAccess=false -> 403 + audit log
    lanServer.setAllowRemoteFullAccess(false, { audit: false });
    const auditBefore = auditEvents.length;

    const blockedConfigRes = await callRawRpc("config:update", [{ locale: "en" }]);
    expect(blockedConfigRes.status).toBe(403);
    const blockedDeleteRes = await callRawRpc("sessions:delete", ["sess-blocked-1"]);
    expect(blockedDeleteRes.status).toBe(403);

    const blockedAudits = auditEvents
      .slice(auditBefore)
      .filter((e) => e.action === "lan.permission_escalation_blocked");
    expect(blockedAudits.length).toBeGreaterThanOrEqual(2);
    expect(blockedAudits.some((e) => e.detail?.method === "config:update")).toBe(true);
    expect(blockedAudits.some((e) => e.detail?.method === "sessions:delete")).toBe(true);

    // 4. Read-only whitelisted methods allowed -> 200
    for (const readMethod of ["host:ping", "config:get", "projects:list", "skills:list"]) {
      const res = await callRawRpc(readMethod, []);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; result: unknown };
      expect(body.ok).toBe(true);
      expect(body.result).toBeDefined();
    }

    // 5. Enabling allowRemoteFullAccess=true allows write methods -> 200
    lanServer.setAllowRemoteFullAccess(true, { audit: false });
    const allowedConfigRes = await callRawRpc("config:update", [{ locale: "en" }]);
    expect(allowedConfigRes.status).toBe(200);
    const allowedConfigBody = (await allowedConfigRes.json()) as {
      ok: boolean;
      result: { locale?: string };
    };
    expect(allowedConfigBody.ok).toBe(true);
    expect(allowedConfigBody.result.locale).toBe("en");

    const allowedDeleteRes = await callRawRpc("sessions:delete", ["sess-allowed-1"]);
    expect(allowedDeleteRes.status).toBe(200);
    expect(deletedSessionIds).toContain("sess-allowed-1");

    // Desktop-only methods remain 403 even when allowRemoteFullAccess=true
    const stillDesktopOnlyRes = await callRawRpc("projects:pickAndOpen", []);
    expect(stillDesktopOnlyRes.status).toBe(403);

    // Restore default read-only mode
    lanServer.setAllowRemoteFullAccess(false, { audit: false });
  });

  it("connects via shared createAgyClient + createHttpSseTransport (zero Electron) and returns real data end-to-end", async () => {
    const transport = createHttpSseTransport({
      baseUrl,
      token,
    });
    expect(transport.mode).toBe("http");

    const client = createAgyClient(transport);

    const ping = await client.host.ping();
    expect(ping).toMatchObject({ ok: true, version: "0.1.0-test" });

    const config = await client.config.get();
    expect(config).toMatchObject({ theme: "dark", defaultModelId: "gemini-2.5-pro" });

    const projects = await client.projects.list();
    expect(Array.isArray(projects)).toBe(true);
    expect(projects).toHaveLength(1);
    expect(projects[0]?.id).toBe("proj-e2e-1");
    expect(projects[0]?.name).toBe("AGY Unified Workspace");

    const skills = await client.skills.list();
    expect(Array.isArray(skills)).toBe(true);
    expect(skills).toHaveLength(1);
    expect(skills[0]?.key).toBe("global:better-ui");
    expect(skills[0]?.name).toBe("better-ui");
  });

  it("keeps sandboxed preload free of non-electron runtime imports and cleans redundant ipc handler guards", async () => {
    const preloadPath = path.resolve(import.meta.dirname, "../electron/preload/index.ts");
    const preloadSource = fs.readFileSync(preloadPath, "utf8");
    expect(preloadSource).toContain(`"${AGY_RPC_IPC_CHANNEL}"`);
    // Must not runtime-import @agy-desktop/shared or zod (forbidden under sandbox: true)
    expect(preloadSource).not.toMatch(
      /^import\s+(?!type\b)[^;]+from\s+["']@agy-desktop\/shared["']/m,
    );
    expect(preloadSource).not.toMatch(/from\s+["']zod["']/);

    // Every ipc/*Handlers.ts file must rely on ControlPlaneRouter/handleTrusted without redundant assertTrustedIpcSender(ev)
    const ipcDir = path.resolve(import.meta.dirname, "../../server/src/ipc");
    for (const file of fs.readdirSync(ipcDir)) {
      if (!file.endsWith("Handlers.ts")) continue;
      const content = fs.readFileSync(path.join(ipcDir, file), "utf8");
      expect(content, `${file} must not call assertTrustedIpcSender(ev) directly`).not.toContain(
        "assertTrustedIpcSender(ev)",
      );
    }

    // Verify previously broken HTTP read-only handlers (e.g. backends:list, remoteHosts:list, computer:getPolicyState) do not throw 500
    for (const method of ["backends:list", "remoteHosts:list", "computer:getPolicyState"]) {
      const res = await fetch(`${baseUrl}/api/rpc`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-AGY-Requested-With": "1",
          "X-AGY-Remote": "1",
        },
        body: JSON.stringify({ method, args: [] }),
      });
      expect(
        res.status,
        `HTTP RPC ${method} should succeed without assertTrustedIpcSender 500`,
      ).toBe(200);
    }
  });

  it("handles CORS OPTIONS preflight strictly and redacts host paths in 500 RPC errors", async () => {
    // Allowed local dev origin preflight -> 204 with restricted CORS headers (never *)
    const allowedPreflight = await fetch(`${baseUrl}/api/rpc`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5173",
      },
    });
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:5173",
    );
    expect(allowedPreflight.headers.get("access-control-allow-credentials")).toBeNull();
    expect(allowedPreflight.headers.get("vary")).toContain("Origin");

    // Untrusted cross-origin preflight -> 403
    const blockedPreflight = await fetch(`${baseUrl}/api/rpc`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://evil.example",
      },
    });
    expect(blockedPreflight.status).toBe(403);

    // Register a throwing read-only handler to test path redaction on 500
    const internalRouter = Reflect.get(lanServer, "controlPlaneRouter") as {
      register: (method: string, handler: () => never) => void;
    };
    internalRouter.register("host:ping", () => {
      throw new Error(
        "ENOENT: no such file C:\\Users\\secret\\project\\db.sqlite or /Users/secret/app.db\n    at secretStack (/Users/secret/x.ts:1:1)",
      );
    });
    try {
      const errRes = await fetch(`${baseUrl}/api/rpc`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-AGY-Requested-With": "1",
          "X-AGY-Remote": "1",
        },
        body: JSON.stringify({ method: "host:ping", args: [] }),
      });
      expect(errRes.status).toBe(500);
      const errBody = (await errRes.json()) as { ok: boolean; error?: { message?: string } };
      expect(errBody.ok).toBe(false);
      expect(errBody.error?.message).not.toContain("C:\\Users\\secret");
      expect(errBody.error?.message).not.toContain("/Users/secret");
      expect(errBody.error?.message).not.toContain("at secretStack");
      expect(errBody.error?.message).toContain("<path>");
    } finally {
      internalRouter.register("host:ping", (() => ({
        ok: true,
        version: "0.1.0-test",
        dbPath: "test.sqlite",
        schemaVersion: 15,
      })) as unknown as () => never);
    }
  });

  it("proxies remote pairing and RPC via Electron main RemoteControlPlaneProxy + SecretStore without exposing token", async () => {
    const proxyDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-remote-proxy-"));
    const secrets = new SecretStore(proxyDataDir);
    await secrets.init();
    const proxy = new RemoteControlPlaneProxy({
      secrets,
      getWindow: () => null,
      fetchImpl: globalThis.fetch,
    });

    try {
      expect(proxy.getTarget()).toEqual({ mode: "local" });
      const pairingCode = lanServer.getStatus().pairingCode ?? "";
      expect(pairingCode.length).toBeGreaterThan(0);

      const paired = await proxy.pair({
        baseUrl,
        code: pairingCode,
        deviceName: "Electron Proxy Test",
      });
      expect(paired.baseUrl).toBe(baseUrl);
      expect("token" in paired).toBe(false);

      const target = proxy.getTarget();
      expect(target).toEqual({
        mode: "remote",
        baseUrl,
        label: "Electron Proxy Test",
      });
      expect("token" in target).toBe(false);

      const statusCheck = await proxy.checkStatus();
      expect(statusCheck.ok).toBe(true);

      const pingResult = await proxy.invoke({ method: "host:ping", args: [] });
      expect(pingResult).toMatchObject({ ok: true, version: "0.1.0-test" });

      proxy.switchLocal();
      expect(proxy.getTarget()).toEqual({ mode: "local" });
    } finally {
      proxy.dispose();
      await secrets.flush().catch(() => {});
      fs.rmSync(proxyDataDir, { recursive: true, force: true });
    }
  });

  it("lists all project and temporary sessions over HTTP POST /api/rpc when args[0] serializes from undefined to null", async () => {
    const rpcCall = async (args: unknown[]) => {
      const res = await fetch(`${baseUrl}/api/rpc`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-AGY-Remote": "1",
        },
        body: JSON.stringify({ method: "sessions:list", args }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; result?: Array<{ id: string }> };
      expect(body.ok).toBe(true);
      return (body.result ?? []).map((s) => s.id);
    };

    // JSON.stringify([undefined, true]) produces [null, true]; must still list ALL sessions
    const allIds = await rpcCall([undefined, true]);
    expect(allIds).toEqual(["sess-proj-1", "sess-temp-1", "sess-archived-1"]);

    const activeIds = await rpcCall([null, false]);
    expect(activeIds).toEqual(["sess-proj-1", "sess-temp-1"]);

    // Explicit projectId filter must still scope to that project only
    const projectOnlyIds = await rpcCall(["proj-rpc-1", false]);
    expect(projectOnlyIds).toEqual(["sess-proj-1"]);
  });
});
