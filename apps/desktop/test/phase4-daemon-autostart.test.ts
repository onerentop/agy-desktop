import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AutostartService,
  buildLinuxSystemdUserUnit,
  parseHeadlessCliFlag,
} from "../electron/main/autostartService.ts";
import { DaemonRuntimeController } from "../electron/main/daemonRuntime.ts";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe("Phase 4 — Headless Daemon Runtime & OS Autostart", () => {
  it("detects --headless and --daemon CLI flags", () => {
    expect(parseHeadlessCliFlag(["app.exe", "--headless"])).toBe(true);
    expect(parseHeadlessCliFlag(["app.exe", "--daemon"])).toBe(true);
    expect(parseHeadlessCliFlag(["app.exe", "--profile=default"])).toBe(false);
  });

  it("refuses login item registration in unpackaged dev builds and registers packaged builds with explicit path", () => {
    const devSetter = vi.fn();
    const devSvc = new AutostartService({
      platform: "win32",
      execPath: "C:\\Program Files\\AGY Desktop\\AGY Desktop.exe",
      electronApp: {
        isPackaged: false,
        getLoginItemSettings: () => ({ openAtLogin: false }),
        setLoginItemSettings: devSetter,
      },
    });
    expect(devSvc.getStatus().supported).toBe(false);
    devSvc.setConfig({ enabled: true, headless: true });
    expect(devSetter).not.toHaveBeenCalled();

    const prodSetter = vi.fn();
    const prodSvc = new AutostartService({
      platform: "win32",
      execPath: "C:\\Program Files\\AGY Desktop\\AGY Desktop.exe",
      electronApp: {
        isPackaged: true,
        getLoginItemSettings: () => ({ openAtLogin: false }),
        setLoginItemSettings: prodSetter,
      },
    });
    const res = prodSvc.setConfig({ enabled: true, headless: true });
    expect(res.supported).toBe(true);
    expect(res.enabled).toBe(true);
    expect(prodSetter).toHaveBeenCalledWith({
      openAtLogin: true,
      path: "C:\\Program Files\\AGY Desktop\\AGY Desktop.exe",
      args: ["--headless"],
    });
  });

  it("writes and removes Linux systemd user unit cleanly", () => {
    const home = makeTempDir("agy-linux-autostart-");
    const unitText = buildLinuxSystemdUserUnit("/usr/bin/agy-desktop", true);
    expect(unitText).toContain('ExecStart="/usr/bin/agy-desktop" --headless');

    const svc = new AutostartService({
      platform: "linux",
      execPath: "/usr/bin/agy-desktop",
      homeDir: home,
    });
    const enabled = svc.setConfig({ enabled: true, headless: true });
    expect(enabled.enabled).toBe(true);
    expect(enabled.unitPath && fs.existsSync(enabled.unitPath)).toBe(true);

    const disabled = svc.setConfig({ enabled: false });
    expect(disabled.enabled).toBe(false);
    expect(enabled.unitPath && fs.existsSync(enabled.unitPath)).toBe(false);
  });

  it("transitions between GUI and headless daemon mode while preventing window-all-closed exit", async () => {
    let windowLive = true;
    const destroyWin = vi.fn(() => {
      windowLive = false;
    });
    const wakeWin = vi.fn(() => {
      windowLive = true;
    });
    const stateSpy = vi.fn();

    const runtime = new DaemonRuntimeController({
      startedHeadless: false,
      hooks: {
        hasLiveMainWindow: () => windowLive,
        destroyMainWindowForDaemon: destroyWin,
        ensureMainWindowVisible: wakeWin,
        getRelayConnected: () => true,
        getLanRunning: () => true,
        getActiveSessionCount: () => 2,
        getAutostartStatus: () => ({
          supported: true,
          enabled: false,
          headless: true,
          platform: "win32",
        }),
        onStateChanged: stateSpy,
      },
    });

    expect(runtime.shouldPreventQuitOnAllWindowsClosed(false)).toBe(false);

    const st = await runtime.enterDaemonMode();
    expect(destroyWin).toHaveBeenCalledTimes(1);
    expect(st.daemonModeActive).toBe(true);
    expect(st.windowActive).toBe(false);
    expect(st.relayConnected).toBe(true);
    expect(runtime.shouldPreventQuitOnAllWindowsClosed(false)).toBe(true);
    expect(runtime.shouldPreventQuitOnAllWindowsClosed(true)).toBe(false);

    await runtime.wakeMainWindow();
    expect(wakeWin).toHaveBeenCalledTimes(1);
    expect(runtime.isDaemonModeActive()).toBe(false);
    expect(runtime.getStatus().windowActive).toBe(true);
    expect(stateSpy).toHaveBeenNthCalledWith(1, true);
    expect(stateSpy).toHaveBeenNthCalledWith(2, false);
  });
});
