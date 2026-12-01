import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ComputerDisplayMetrics, ComputerScreenshotMeta } from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  desktopCapturer: {
    getSources: vi.fn(async () => []),
  },
  globalShortcut: {
    isRegistered: vi.fn(() => false),
    register: vi.fn(() => true),
    unregister: vi.fn(),
  },
  screen: {
    getPrimaryDisplay: vi.fn(() => ({
      scaleFactor: 1.5,
      size: { width: 1707, height: 960 },
      workArea: { x: 0, y: 0, width: 1707, height: 920 },
    })),
  },
  shell: {
    openExternal: vi.fn(async () => {}),
  },
  BrowserWindow: vi.fn(),
}));

import {
  buildComputerUseHudHtml,
  escapeHudHtml,
  HUD_EMERGENCY_STOP_URL,
} from "../electron/main/computerUseOverlay.ts";
import {
  ComputerUseService,
  computeSafeCropRect,
  computeScaledCaptureSize,
  mapCoordinatesToPhysicalScreen,
} from "../electron/main/computerUseService.ts";
import { RustHostClient } from "../electron/main/hostClient.ts";

const repoRoot = path.resolve(import.meta.dirname, "../../..");

function resolveHostBinary(): string {
  const exe = process.platform === "win32" ? "agy-desktop-host-core.exe" : "agy-desktop-host-core";
  const candidates = [
    path.join(repoRoot, "target", "release", exe),
    path.join(repoRoot, "target", "debug", exe),
  ];
  let best: string | null = null;
  let bestMtime = -1;
  for (const candidate of candidates) {
    try {
      const st = fs.statSync(candidate);
      if (st.isFile() && st.mtimeMs > bestMtime) {
        bestMtime = st.mtimeMs;
        best = candidate;
      }
    } catch {
      // ignore missing
    }
  }
  if (best) return best;
  throw new Error(`host-core binary not found under target/debug or target/release`);
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Computer Use coordinate scaling, HUD safety, and native host-core integration", () => {
  it("scales screenshot capture dimensions cleanly while preserving aspect ratio", () => {
    expect(computeScaledCaptureSize(2560, 1440)).toEqual({ width: 1440, height: 810 });
    expect(computeScaledCaptureSize(3840, 2160)).toEqual({ width: 1440, height: 810 });
    expect(computeScaledCaptureSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(computeScaledCaptureSize(1080, 1920)).toEqual({ width: 810, height: 1440 });

    // Edge-case crop clamping never overflows image bounds even near right/bottom edges
    const edgeCrop = computeSafeCropRect(1440, 810, 1435, 805, 5, 5);
    expect(edgeCrop.x + edgeCrop.width).toBeLessThanOrEqual(1440);
    expect(edgeCrop.y + edgeCrop.height).toBeLessThanOrEqual(810);
    expect(edgeCrop.width).toBe(16);
    expect(edgeCrop.height).toBe(16);
    expect(edgeCrop.x).toBe(1424);
    expect(edgeCrop.y).toBe(794);
  });

  it("inverse-maps screenshot, zoomed region, normalized_1000, and multi-monitor coordinates accurately", () => {
    const metrics: ComputerDisplayMetrics = {
      virtualScreen: { left: -1920, top: 0, width: 4480, height: 1440 },
      primaryWidth: 2560,
      primaryHeight: 1440,
      cursorX: 500,
      cursorY: 500,
      foregroundWindow: null,
      platform: "win32",
      nativeControlSupported: true,
    };

    const fullShotMeta: ComputerScreenshotMeta = {
      imageWidth: 1440,
      imageHeight: 810,
      sourceKind: "screen",
      sourceName: "Entire Screen",
      region: { left: 0, top: 0, width: 2560, height: 1440 },
      scaleFactor: 1.5,
      virtualScreen: metrics.virtualScreen,
      cursorX: 500,
      cursorY: 500,
      foregroundWindow: null,
    };

    // Center of 1440x810 scaled screenshot maps exactly to center of 2560x1440 physical display
    expect(
      mapCoordinatesToPhysicalScreen({ x: 720, y: 405 }, "screenshot", fullShotMeta, metrics),
    ).toEqual({ x: 1280, y: 720 });

    // Zoomed sub-region crop (1:1 physical [1000..1400, 500..800]) maps local (200, 150) -> (1200, 650)
    const zoomMeta: ComputerScreenshotMeta = {
      ...fullShotMeta,
      imageWidth: 400,
      imageHeight: 300,
      region: { left: 1000, top: 500, width: 400, height: 300 },
    };
    expect(
      mapCoordinatesToPhysicalScreen({ x: 200, y: 150 }, "screenshot", zoomMeta, metrics),
    ).toEqual({ x: 1200, y: 650 });

    // UI-TARS normalized_1000 space
    expect(
      mapCoordinatesToPhysicalScreen({ x: 500, y: 250 }, "normalized_1000", fullShotMeta, metrics),
    ).toEqual({ x: 1280, y: 360 });

    // Raw physical screen space with negative multi-monitor support + virtual boundary clamping
    expect(
      mapCoordinatesToPhysicalScreen({ x: -1200, y: 300 }, "screen", fullShotMeta, metrics),
    ).toEqual({ x: -1200, y: 300 });
    expect(
      mapCoordinatesToPhysicalScreen({ x: 99999, y: -50 }, "screen", fullShotMeta, metrics),
    ).toEqual({ x: 2559, y: 0 });
  });

  it("renders zero-JS strictly escaped overlay HUD HTML with content-security-policy", () => {
    const html = buildComputerUseHudHtml({
      remainingSteps: 17,
      maxSteps: 20,
      remainingSeconds: 125,
      lastActionLabel: '<script>alert("xss")</script> & "click"',
      shortcutLabel: "Ctrl+Shift+F12",
    });
    expect(html).toContain("script-src 'none'");
    expect(html).toContain(HUD_EMERGENCY_STOP_URL);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).toContain("17/20 · 2:05");
    expect(escapeHudHtml("a'b\"c<d>&")).toBe("a&#39;b&quot;c&lt;d&gt;&amp;");
  });

  it("enforces fail-closed grant checks, dangerous shortcut blocks, and nativeInfo via real host-core", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cu-native-"));
    tempDirs.push(tmpDir);
    const dbPath = path.join(tmpDir, "host.sqlite");
    const host = new RustHostClient({
      binaryPath: resolveHostBinary(),
      dbPath,
    });
    await host.start();

    try {
      const cu = new ComputerUseService({
        host,
        settingsFilePath: path.join(tmpDir, "cu-settings.json"),
        enableRuntimeOverlays: false,
      });

      const grantEvents: Array<{ code: string; sessionId: string | null }> = [];
      const policyEvents: Array<{ reason?: string | null }> = [];
      const unsubGrant = cu.onGrantNeeded((ev) => {
        grantEvents.push({ code: ev.code, sessionId: ev.sessionId });
      });
      const unsubPolicy = cu.onPolicyChanged((ev) => {
        policyEvents.push({ reason: ev.reason });
      });

      // 1. Native display metrics query works cleanly
      const metrics = await cu.getDisplayMetrics();
      expect(metrics.platform).toBeTruthy();
      expect(typeof metrics.nativeControlSupported).toBe("boolean");

      // 2. Disabled by default -> fail-closed + emits inline grantNeeded prompt
      const blockedDisabled = await cu.executeAction({
        kind: "get_active_window",
        sessionId: "sess-cu-1",
      });
      expect(blockedDisabled.ok).toBe(false);
      expect(blockedDisabled.check.code).toBe("COMPUTER_USE_DISABLED");
      expect(grantEvents.some((e) => e.code === "COMPUTER_USE_DISABLED")).toBe(true);

      // focus_hint must fail-closed on disabled/ungranted state before enumerating windows
      const blockedFocusDisabled = await cu.executeAction({
        kind: "focus_hint",
        windowTitle: "NonExistentWindowTitle12345",
        sessionId: "sess-cu-1",
      });
      expect(blockedFocusDisabled.ok).toBe(false);
      expect(blockedFocusDisabled.check.code).toBe("COMPUTER_USE_DISABLED");

      // Pointerless UIA actions must also fail-closed before touching COM/OS windows
      const blockedUiTreeDisabled = await cu.executeAction({
        kind: "ui_tree",
        windowTitle: "NonExistentWindowTitle12345",
        sessionId: "sess-cu-1",
      });
      expect(blockedUiTreeDisabled.ok).toBe(false);
      expect(blockedUiTreeDisabled.check.code).toBe("COMPUTER_USE_DISABLED");

      // 3. Enable without grant -> NO_ACTIVE_GRANT + emits inline grantNeeded
      await cu.updateSettings({ enabled: true, defaultMaxSteps: 5, defaultTtlSeconds: 120 });
      const blockedNoGrant = await cu.executeAction({
        kind: "get_active_window",
        sessionId: "sess-cu-1",
      });
      expect(blockedNoGrant.ok).toBe(false);
      expect(blockedNoGrant.check.code).toBe("NO_ACTIVE_GRANT");
      expect(grantEvents.some((e) => e.code === "NO_ACTIVE_GRANT")).toBe(true);

      const blockedFocusNoGrant = await cu.executeAction({
        kind: "focus_hint",
        targetProcess: ".exe",
        sessionId: "sess-cu-1",
      });
      expect(blockedFocusNoGrant.ok).toBe(false);
      expect(blockedFocusNoGrant.check.code).toBe("NO_ACTIVE_GRANT");

      // 4. Grant lease for sess-cu-1 -> dangerous OS shortcuts blocked without burning steps
      await cu.requestGrant({ sessionId: "sess-cu-1", maxSteps: 5, ttlSeconds: 120 });
      const blockedCad = await cu.executeAction({
        kind: "press_key",
        key: "Ctrl+Alt+Delete",
        sessionId: "sess-cu-1",
      });
      expect(blockedCad.ok).toBe(false);
      expect(blockedCad.check.code).toBe("INVALID_OR_BLOCKED_KEY");

      const blockedWinL = await cu.executeAction({
        kind: "press_key",
        key: "Win+L",
        sessionId: "sess-cu-1",
      });
      expect(blockedWinL.ok).toBe(false);
      expect(blockedWinL.check.code).toBe("INVALID_OR_BLOCKED_KEY");

      // Overly long text rejected pre-execution
      const blockedLongText = await cu.executeAction({
        kind: "type_text",
        text: "a".repeat(2005),
        sessionId: "sess-cu-1",
      });
      expect(blockedLongText.ok).toBe(false);
      expect(blockedLongText.check.code).toBe("invalid_input");

      // 5. get_active_window succeeds and decrements step budget by exactly 1 (5 -> 4)
      const activeRes = await cu.executeAction({
        kind: "get_active_window",
        sessionId: "sess-cu-1",
      });
      expect(activeRes.ok).toBe(true);
      expect(activeRes.check.remainingSteps).toBe(4);
      expect(activeRes.displayMetrics).toBeDefined();

      // focus_hint with ".exe" alone must NOT wildcard-match an arbitrary foreground window
      if (process.platform === "win32") {
        const dotExeFocus = await cu.executeAction({
          kind: "focus_hint",
          targetProcess: ".exe",
          sessionId: "sess-cu-1",
        });
        expect(dotExeFocus.ok).toBe(false);
        expect(dotExeFocus.check.code).toBe("WINDOW_NOT_FOUND");

        // UIA unknown refId & non-existent window must fail cleanly without burning steps
        const missingUiRef = await cu.executeAction({
          kind: "ui_invoke",
          refId: "u999",
          sessionId: "sess-cu-1",
        });
        expect(missingUiRef.ok).toBe(false);
        expect(missingUiRef.check.code).toBe("UI_REF_NOT_FOUND");

        const missingUiSet = await cu.executeAction({
          kind: "ui_set_value",
          refId: "u999",
          value: "hello",
          sessionId: "sess-cu-1",
        });
        expect(missingUiSet.ok).toBe(false);
        expect(missingUiSet.check.code).toBe("UI_REF_NOT_FOUND");

        const overlongUiSet = await cu.executeAction({
          kind: "ui_set_value",
          refId: "u1",
          value: "x".repeat(2005),
          sessionId: "sess-cu-1",
        });
        expect(overlongUiSet.ok).toBe(false);
        expect(overlongUiSet.check.code).toBe("invalid_input");

        const missingUiWin = await cu.executeAction({
          kind: "ui_tree",
          windowTitle: "DefinitelyNonExistentWindowTitle_AGY_UIA_Test",
          sessionId: "sess-cu-1",
        });
        expect(missingUiWin.ok).toBe(false);
        expect(missingUiWin.check.code).toBe("WINDOW_NOT_FOUND");
      }

      // 6. Emergency stop immediately revokes lease and notifies listeners
      const stopped = await cu.emergencyStop("test_stop");
      expect(stopped.activeGrant).toBeNull();
      expect(policyEvents.some((e) => e.reason === "test_stop")).toBe(true);

      unsubGrant();
      unsubPolicy();
      cu.dispose();
    } finally {
      await host.stop();
    }
  });
});
