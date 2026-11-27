import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  desktopCapturer: {
    getSources: vi.fn().mockResolvedValue([
      {
        id: "screen:0:0",
        name: "Entire Screen",
        thumbnail: {
          toDataURL: () =>
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        },
      },
    ]),
  },
  shell: { openExternal: vi.fn().mockResolvedValue(undefined) },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, "utf8"),
    decryptString: (b: Buffer) => b.toString("utf8"),
  },
  WebContentsView: class MockWebContentsView {},
}));

import { BuiltInBrowserMcpServer } from "../electron/main/builtInBrowserMcp.ts";
import { ComputerUseService } from "../electron/main/computerUseService.ts";
import { computeStorageInfo, relocateDataDir } from "../electron/main/dataRelocation.ts";
import { LanWebUiServer } from "../electron/main/lanWebUiServer.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";
import {
  buildEffectivePrompt,
  inferModeRunStage,
  resolvePostTurnModeRunAction,
} from "../electron/main/promptContext.ts";
import { buildSshArgs, escapeRemoteShellPath } from "../electron/main/remoteSshService.ts";
import { SecretStore } from "../electron/main/secrets.ts";

const tempDirs: string[] = [];
const activeServers: Array<{ stop: () => Promise<unknown> }> = [];

function mkTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) await srv.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createStubBrowser(): PreviewBrowserController {
  return {
    getState: vi.fn().mockReturnValue({ activeTabId: null, tabs: [] }),
    openForAutomation: vi.fn(),
    navigateAndWait: vi.fn(),
    snapshot: vi.fn(),
    click: vi.fn(),
    typeText: vi.fn(),
    pressKey: vi.fn(),
    scroll: vi.fn(),
    waitFor: vi.fn(),
    screenshot: vi.fn(),
    evaluate: vi.fn(),
    goBack: vi.fn(),
    goForward: vi.fn(),
    reload: vi.fn(),
    closeTab: vi.fn(),
    waitForAttachment: vi.fn().mockResolvedValue(true),
  };
}

describe("Audit completeness fixes — Computer Use, SSH, LAN persistence, Storage & ModeRun stages", () => {
  it("persists Computer Use policy settings across restarts and exposes Computer Use MCP tools", async () => {
    const dir = mkTempDir("agy-cu-persist-");
    const settingsFile = path.join(dir, "computer-use-settings.json");

    let memState = {
      enabled: false,
      defaultMaxSteps: 20,
      defaultTtlSeconds: 300,
      builtinBlockedProcesses: ["keepass"],
      customBlockedProcesses: [] as string[],
      activeGrant: null,
    };

    const mockHost = {
      call: vi.fn(async (method: string, params: Record<string, unknown>) => {
        if (method === "computer.updateSettings") {
          memState = {
            ...memState,
            enabled: (params.enabled as boolean | undefined) ?? memState.enabled,
            defaultMaxSteps:
              (params.defaultMaxSteps as number | undefined) ?? memState.defaultMaxSteps,
            defaultTtlSeconds:
              (params.defaultTtlSeconds as number | undefined) ?? memState.defaultTtlSeconds,
            customBlockedProcesses:
              (params.customBlockedProcesses as string[] | undefined) ??
              memState.customBlockedProcesses,
          };
          return memState;
        }
        if (method === "computer.getPolicyState") return memState;
        return {};
      }),
    };

    const service1 = new ComputerUseService({
      host: mockHost as never,
      settingsFilePath: settingsFile,
    });
    await service1.updateSettings({
      enabled: true,
      defaultMaxSteps: 35,
      defaultTtlSeconds: 600,
      customBlockedProcesses: ["1password"],
    });
    expect(fs.existsSync(settingsFile)).toBe(true);

    // Simulate restart with fresh in-memory Rust engine defaults
    memState = {
      enabled: false,
      defaultMaxSteps: 20,
      defaultTtlSeconds: 300,
      builtinBlockedProcesses: ["keepass"],
      customBlockedProcesses: [],
      activeGrant: null,
    };
    const service2 = new ComputerUseService({
      host: mockHost as never,
      settingsFilePath: settingsFile,
    });
    const hydrated = await service2.hydratePersistedSettings();
    expect(hydrated.enabled).toBe(true);
    expect(hydrated.defaultMaxSteps).toBe(35);
    expect(hydrated.defaultTtlSeconds).toBe(600);
    expect(hydrated.customBlockedProcesses).toEqual(["1password"]);

    // Verify Computer Use tools are exposed via built-in MCP server
    const mcp = new BuiltInBrowserMcpServer({
      browser: createStubBrowser(),
      computerUse: service2,
    });
    activeServers.push(mcp);
    const { url } = await mcp.start();

    const listRes = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${mcp.getToken()}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    const names = listJson.result.tools.map((t) => t.name);
    expect(names).toContain("computer_status");
    expect(names).toContain("computer_screenshot");
    expect(names).toContain("computer_focus_window");
  });

  it("supports password askpass SSH args and injects remote SSH workspace context into prompts", () => {
    const keyArgs = buildSshArgs(
      { host: "10.0.0.5", port: 2222, username: "dev", authKind: "key", identityFile: "/k" },
      "ls",
    );
    expect(keyArgs).toContain("BatchMode=yes");
    expect(keyArgs).toContain("-i");

    const pwArgs = buildSshArgs(
      { host: "10.0.0.5", port: 22, username: "dev", authKind: "password", identityFile: null },
      "ls",
      { usePasswordAskpass: true },
    );
    expect(pwArgs).toContain("BatchMode=no");
    expect(pwArgs).not.toContain("BatchMode=yes");

    const prompt = buildEffectivePrompt({
      userText: "Check logs",
      sessionMode: "agent",
      remoteWorkspace: { hostId: "host-9", remotePath: "/srv/app", label: "Prod Box" },
    });
    expect(prompt).toContain("[REMOTE SSH WORKSPACE]");
    expect(prompt).toContain('hostId="host-9"');
    expect(prompt).toContain('cwd="/srv/app"');
  });

  it("persists LAN WebUI paired devices across server restarts", async () => {
    const dir = mkTempDir("agy-lan-persist-");
    const devicesFile = path.join(dir, "lan-paired-devices.json");
    const delegate = {
      devicesFilePath: devicesFile,
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    };

    const srv1 = new LanWebUiServer(delegate);
    activeServers.push(srv1);
    const st1 = await srv1.start(0);
    const pairRes = await fetch(`http://127.0.0.1:${st1.port}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st1.pairingCode, label: "iPhone 16" }),
    });
    expect(pairRes.status).toBe(200);
    const paired = (await pairRes.json()) as { token: string };
    await srv1.stop();

    // Restart with a fresh LanWebUiServer instance pointing to the same file
    const srv2 = new LanWebUiServer(delegate);
    activeServers.push(srv2);
    const st2 = await srv2.start(0);
    expect(st2.pairedDevices).toHaveLength(1);
    expect(st2.pairedDevices[0]?.label).toBe("iPhone 16");

    // Existing Bearer token still authenticates after restart!
    const authCheck = await fetch(`http://127.0.0.1:${st2.port}/api/status`, {
      headers: { Authorization: `Bearer ${paired.token}` },
    });
    expect(authCheck.status).toBe(200);
  });

  it("relocates voice-models and browser-screenshots and infers ModeRun stages dynamically", () => {
    const src = mkTempDir("agy-reloc-src-");
    const dst = path.join(mkTempDir("agy-reloc-dst-"), "target");
    fs.mkdirSync(path.join(src, "voice-models"), { recursive: true });
    fs.mkdirSync(path.join(src, "browser-screenshots"), { recursive: true });
    fs.writeFileSync(path.join(src, "voice-models", "tiny.bin"), "abc", "utf8");
    fs.writeFileSync(path.join(src, "browser-screenshots", "shot.png"), "png", "utf8");

    const info = computeStorageInfo(src, src);
    expect(info.totalSizeBytes).toBeGreaterThanOrEqual(6);

    relocateDataDir({ defaultDataDir: src, currentDataDir: src, targetDir: dst });
    expect(fs.existsSync(path.join(dst, "voice-models", "tiny.bin"))).toBe(true);
    expect(fs.existsSync(path.join(dst, "browser-screenshots", "shot.png"))).toBe(true);

    expect(
      inferModeRunStage({
        toolTitles: ["read_file"],
        toolKinds: ["read"],
        status: "completed",
        assistantText: "Checked files",
      }),
    ).toBe("analyze");
    expect(
      inferModeRunStage({
        toolTitles: ["edit_file"],
        toolKinds: ["edit"],
        status: "completed",
        assistantText: "Updated file",
      }),
    ).toBe("execute");
    expect(
      inferModeRunStage({
        toolTitles: ["run_command pnpm test"],
        toolKinds: ["execute"],
        status: "completed",
        assistantText: "Tests green",
      }),
    ).toBe("verify");
    expect(
      inferModeRunStage({
        toolTitles: ["run_command pnpm test"],
        toolKinds: ["execute"],
        status: "completed",
        assistantText: "Done <!-- GOAL_COMPLETE -->",
      }),
    ).toBe("done");
  });

  it("sanitizes Windows-illegal colons in SecretStore, expands ~/ paths for SSH, preserves user pause, and rate-limits LAN /api/pair", async () => {
    // 1. SecretStore colon-safe filenames + preserveWhitespace
    const secretRoot = mkTempDir("agy-secrets-");
    const store = new SecretStore(secretRoot);
    store.set("remote-ssh-pw:host-1", "  p&ss|word^1  ", { preserveWhitespace: true });
    expect(store.get("remote-ssh-pw:host-1")).toBe("  p&ss|word^1  ");
    const writtenFiles = fs.readdirSync(path.join(secretRoot, "secrets"));
    expect(writtenFiles.length).toBe(1);
    expect(writtenFiles[0]?.includes(":")).toBe(false);

    // 2. SSH tilde path expansion preserves $HOME while quoting subpath
    expect(escapeRemoteShellPath("~")).toBe('"$HOME"');
    expect(escapeRemoteShellPath("~/my projects/app's")).toBe("\"$HOME\"/'my projects/app'\\''s'");

    // 3. ModeRun pause cancellation preserves "paused" instead of permanently stopping
    expect(
      resolvePostTurnModeRunAction({
        status: "cancelled",
        assistantText: "",
        currentState: "paused",
      }),
    ).toBe("none");
    expect(
      resolvePostTurnModeRunAction({
        status: "cancelled",
        assistantText: "",
        currentState: "running",
      }),
    ).toBe("stop");

    // 4. LAN WebUI /api/pair enforces brute-force rate limit (HTTP 429 after 5 bad tries)
    const srv = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    for (let i = 0; i < 5; i += 1) {
      const bad = await fetch(`http://127.0.0.1:${st.port}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "000000" }),
      });
      expect(bad.status).toBe(401);
    }
    const throttled = await fetch(`http://127.0.0.1:${st.port}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st.pairingCode }),
    });
    expect(throttled.status).toBe(429);
  });
});
