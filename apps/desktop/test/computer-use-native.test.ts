import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ComputerDisplayMetrics, ComputerScreenshotMeta } from "@agy-desktop/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type HostDesktopCapturerSource,
  type HostNativeImage,
  registerHostPlatformRuntime,
  resetHostPlatformRuntime,
} from "../../server/src/hostPlatform.ts";

vi.mock("electron", () => ({
  BrowserWindow: vi.fn(),
}));

const desktopCapturerGetSourcesMock = vi.fn(
  async (_options: unknown): Promise<HostDesktopCapturerSource[]> => [],
);

beforeEach(() => {
  desktopCapturerGetSourcesMock.mockReset();
  desktopCapturerGetSourcesMock.mockResolvedValue([]);
  registerHostPlatformRuntime({
    desktopCapturer: {
      getSources: desktopCapturerGetSourcesMock,
    },
    globalShortcut: {
      isRegistered: vi.fn(() => false),
      register: vi.fn(() => true),
      unregister: vi.fn(),
      unregisterAll: vi.fn(),
    },
    screen: {
      getPrimaryDisplay: vi.fn(() => ({
        id: 0,
        scaleFactor: 1.5,
        size: { width: 1707, height: 960 },
        bounds: { x: 0, y: 0, width: 1707, height: 960 },
        workArea: { x: 0, y: 0, width: 1707, height: 920 },
      })),
      getAllDisplays: vi.fn(() => []),
      getCursorScreenPoint: vi.fn(() => ({ x: 0, y: 0 })),
    },
    shell: {
      openExternal: vi.fn(async () => {}),
      openPath: vi.fn(async () => ""),
      showItemInFolder: vi.fn(),
    },
    nativeImage: {
      createEmpty: vi.fn(() => ({}) as HostNativeImage),
      createFromPath: vi.fn(() => ({}) as HostNativeImage),
      createFromBuffer: vi.fn(() => ({}) as HostNativeImage),
      createFromDataURL: vi.fn(() => ({}) as HostNativeImage),
      createFromBitmap: vi.fn(
        (buf: Buffer, size: { width: number; height: number }) =>
          ({
            isEmpty: () => false,
            getSize: () => size,
            toBitmap: () => buf,
            toPNG: () => Buffer.alloc(0),
            toJPEG: () => Buffer.from("fake-jpeg-som-bytes"),
            toDataURL: () => "data:image/png;base64,SOM_ANNOTATED",
            crop: () => ({}) as HostNativeImage,
            resize: () => ({}) as HostNativeImage,
          }) as HostNativeImage,
      ),
    },
  });
});

import {
  ComputerUseService,
  computeSafeCropRect,
  computeScaledCaptureSize,
  formatComputerScreenshotMetaLines,
  isNativeComputerUseSupported,
  mapCoordinatesToPhysicalScreen,
} from "../../server/src/computerUseService.ts";
import {
  buildSomMarksFromUiTree,
  renderSomOverlayOnBgraBitmap,
} from "../../server/src/computerUseSom.ts";
import { RustHostClient } from "../../server/src/hostClient.ts";
import {
  buildComputerUseHudHtml,
  escapeHudHtml,
  HUD_EMERGENCY_STOP_URL,
} from "../electron/main/computerUseOverlay.ts";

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
  resetHostPlatformRuntime();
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

    // Unmapped single-window screenshot metadata must NOT distort click coordinates or advertise physicalRegion
    const windowShotMeta: ComputerScreenshotMeta = {
      ...fullShotMeta,
      imageWidth: 1440,
      imageHeight: 864,
      sourceKind: "window",
      sourceName: "Google Chrome",
      region: null,
    };
    expect(
      mapCoordinatesToPhysicalScreen({ x: 300, y: 200 }, "screenshot", windowShotMeta, metrics),
    ).toEqual({ x: 300, y: 200 });

    const screenLines = formatComputerScreenshotMetaLines(fullShotMeta).join("\n");
    expect(screenLines).toContain("physicalRegion=(0,0,2560x1440)");
    expect(screenLines).toContain("Pass screenshot pixel coordinates (0..1440, 0..810)");

    const windowLines = formatComputerScreenshotMetaLines(windowShotMeta).join("\n");
    expect(windowLines).toContain("sourceKind=window");
    expect(windowLines).toContain("screen click coordinate space was NOT updated");
    expect(windowLines).not.toContain("physicalRegion=");
    expect(windowLines).not.toContain("Pass screenshot pixel coordinates");
  });

  it("projects UIA controls into Set-of-Marks (SoM) badges and draws high-contrast BGRA overlays", () => {
    const uiTree = {
      window: {
        pid: 1234,
        processName: "chrome.exe",
        title: "Wikipedia - Google Chrome",
        rect: { left: 0, top: 0, width: 2560, height: 1600 },
      },
      totalVisited: 10,
      truncated: false,
      elapsedMs: 12,
      nodes: [
        // Giant wrapper container (>85% of screen) -> filtered out
        {
          refId: "u1",
          controlType: "Pane",
          name: "Root",
          isEnabled: true,
          isOffscreen: false,
          hasKeyboardFocus: false,
          isPassword: false,
          rect: { left: 0, top: 0, width: 2560, height: 1600 },
          patterns: ["invoke"],
          depth: 1,
        },
        // Valid search input box -> scaled to 1440x900
        {
          refId: "u2",
          controlType: "Edit",
          name: "Search Wikipedia",
          isEnabled: true,
          isOffscreen: false,
          hasKeyboardFocus: false,
          isPassword: false,
          rect: { left: 640, top: 200, width: 640, height: 80 },
          patterns: ["value"],
          depth: 3,
        },
        // Non-interactive static text -> filtered out
        {
          refId: "u3",
          controlType: "Text",
          name: "Static heading",
          isEnabled: true,
          isOffscreen: false,
          hasKeyboardFocus: false,
          isPassword: false,
          rect: { left: 100, top: 400, width: 300, height: 40 },
          patterns: [],
          depth: 3,
        },
        // Valid submit button
        {
          refId: "u4",
          controlType: "Button",
          name: "Search",
          isEnabled: true,
          isOffscreen: false,
          hasKeyboardFocus: false,
          isPassword: false,
          rect: { left: 1280, top: 200, width: 160, height: 80 },
          patterns: ["invoke"],
          depth: 3,
        },
        // Out-of-viewport node -> filtered out
        {
          refId: "u5",
          controlType: "Button",
          name: "Offscreen",
          isEnabled: true,
          isOffscreen: false,
          hasKeyboardFocus: false,
          isPassword: false,
          rect: { left: 3000, top: 200, width: 120, height: 60 },
          patterns: ["invoke"],
          depth: 3,
        },
      ],
    };

    const marks = buildSomMarksFromUiTree({
      uiTree,
      imageWidth: 1440,
      imageHeight: 900,
      referencePhysicalRect: { left: 0, top: 0, width: 2560, height: 1600 },
      maxMarks: 20,
    });
    expect(marks.map((m) => m.refId)).toEqual(["u2", "u4"]);
    expect(marks[0].box).toEqual({ left: 360, top: 113, width: 360, height: 45 });
    expect(marks[0].center).toEqual({ x: 540, y: 136 });
    expect(marks[1].box).toEqual({ left: 720, top: 113, width: 90, height: 45 });

    // Render onto a solid black BGRA bitmap and verify pure non-mutating overlay pixels
    const canvasW = 320;
    const canvasH = 180;
    const black = Buffer.alloc(canvasW * canvasH * 4, 0);
    for (let i = 3; i < black.length; i += 4) black[i] = 255;

    const smallMarks = buildSomMarksFromUiTree({
      uiTree,
      imageWidth: canvasW,
      imageHeight: canvasH,
      referencePhysicalRect: { left: 0, top: 0, width: 2560, height: 1600 },
    });
    const rendered = renderSomOverlayOnBgraBitmap(black, canvasW, canvasH, smallMarks);

    // Original buffer untouched; rendered buffer has bright colored border & white badge pixels
    expect(black[0]).toBe(0);
    let nonBlackPixels = 0;
    let whitePixels = 0;
    for (let i = 0; i < rendered.length; i += 4) {
      const b = rendered[i];
      const g = rendered[i + 1];
      const r = rendered[i + 2];
      if (r > 0 || g > 0 || b > 0) nonBlackPixels++;
      if (r === 255 && g === 255 && b === 255) whitePixels++;
    }
    expect(nonBlackPixels).toBeGreaterThan(200);
    expect(whitePixels).toBeGreaterThan(40);

    // MCP metadata lines include SoM legend with refIds, centers, and patterns
    const annotatedMeta: ComputerScreenshotMeta = {
      imageWidth: 1440,
      imageHeight: 900,
      sourceKind: "screen",
      sourceName: "Entire Screen",
      region: { left: 0, top: 0, width: 2560, height: 1600 },
      scaleFactor: 1.5,
      virtualScreen: { left: 0, top: 0, width: 2560, height: 1600 },
      cursorX: 100,
      cursorY: 100,
      foregroundWindow: null,
      annotated: true,
      somMarks: marks,
    };
    const somText = formatComputerScreenshotMetaLines(annotatedMeta).join("\n");
    expect(somText).toContain("SoM annotations (2 marks drawn");
    expect(somText).toContain('- u2 | Edit "Search Wikipedia" | center=(540,136) [value]');
    expect(somText).toContain('- u4 | Button "Search" | center=(765,136) [invoke]');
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
        enableNativeFastCapture: false,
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

      // 4. Grant lease for sess-cu-1 -> dangerous OS shortcuts & invalid URLs blocked without burning steps
      await cu.requestGrant({ sessionId: "sess-cu-1", maxSteps: 5, ttlSeconds: 120 });
      const blockedCad = await cu.executeAction({
        kind: "press_key",
        key: "Ctrl+Alt+Delete",
        sessionId: "sess-cu-1",
      });
      expect(blockedCad.ok).toBe(false);
      expect(blockedCad.check.code).toBe("INVALID_OR_BLOCKED_KEY");
      expect(blockedCad.check.remainingSteps).toBe(5);

      const blockedWinL = await cu.executeAction({
        kind: "press_key",
        key: "Win+L",
        sessionId: "sess-cu-1",
      });
      expect(blockedWinL.ok).toBe(false);
      expect(blockedWinL.check.code).toBe("INVALID_OR_BLOCKED_KEY");
      expect(blockedWinL.check.remainingSteps).toBe(5);

      const blockedFileUrl = await cu.executeAction({
        kind: "open_url",
        url: "file:///C:/Windows/win.ini",
        sessionId: "sess-cu-1",
      });
      expect(blockedFileUrl.ok).toBe(false);
      expect(blockedFileUrl.check.code).toBe("invalid_url");
      expect(blockedFileUrl.check.remainingSteps).toBe(5);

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
        expect(dotExeFocus.check.remainingSteps).toBe(4);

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

      // 5b. Invalid screenshot combinations and missing windows must NOT burn lease steps or spoof ALLOWED
      const invalidWindowZoom = await cu.executeAction({
        kind: "screenshot",
        windowTitle: "Google Chrome",
        region: { x: 0, y: 0, width: 100, height: 100 },
        sessionId: "sess-cu-1",
      });
      expect(invalidWindowZoom.ok).toBe(false);
      expect(invalidWindowZoom.check.code).toBe("invalid_input");
      expect(invalidWindowZoom.check.remainingSteps).toBe(4);

      desktopCapturerGetSourcesMock.mockResolvedValueOnce([
        {
          id: "screen:0:0",
          name: "Entire Screen",
          display_id: "0",
          appIcon: null,
          thumbnail: {
            getSize: () => ({ width: 1440, height: 900 }),
            toDataURL: () => "data:image/png;base64,AAAA",
          },
        },
      ] as never);
      const missingWinShot = await cu.executeAction({
        kind: "screenshot",
        windowTitle: "DefinitelyNoSuchWindow_9999",
        sessionId: "sess-cu-1",
      });
      expect(missingWinShot.ok).toBe(false);
      expect(missingWinShot.check.code).toBe("WINDOW_NOT_FOUND");
      expect(missingWinShot.check.remainingSteps).toBe(4);

      // Single-window screenshot succeeds and leaves region as null (never spoof full-screen physicalRegion)
      desktopCapturerGetSourcesMock.mockResolvedValueOnce([
        {
          id: "screen:0:0",
          name: "Entire Screen",
          display_id: "0",
          appIcon: null,
          thumbnail: {
            getSize: () => ({ width: 1440, height: 900 }),
            toDataURL: () => "data:image/png;base64,AAAA",
          },
        },
        {
          id: "window:12345:0",
          name: "Docs - Google Chrome",
          display_id: "",
          appIcon: null,
          thumbnail: {
            getSize: () => ({ width: 1440, height: 864 }),
            toDataURL: () => "data:image/png;base64,BBBB",
          },
        },
      ] as never);
      const winShot = await cu.executeAction({
        kind: "screenshot",
        windowTitle: "Google Chrome",
        sessionId: "sess-cu-1",
      });
      expect(winShot.ok).toBe(true);
      expect(winShot.check.remainingSteps).toBe(3);
      expect(winShot.screenshotMeta?.sourceKind).toBe("window");
      expect(winShot.screenshotMeta?.region).toBeNull();
      expect(winShot.screenshotMeta?.imageWidth).toBe(1440);
      expect(winShot.screenshotMeta?.imageHeight).toBe(864);

      // 5c. Full-screen screenshot requests ONLY types:["screen"] (no background window thumbnails)
      // and encodes JPEG(80) when `toJPEG` is available; `annotate: true` still consumes exactly 1 step (3 -> 2).
      const somBitmap = Buffer.alloc(1440 * 900 * 4, 255);
      const getSourcesMock = desktopCapturerGetSourcesMock;
      getSourcesMock.mockClear();
      getSourcesMock.mockResolvedValueOnce([
        {
          id: "screen:0:0",
          name: "Entire Screen",
          display_id: "0",
          appIcon: null,
          thumbnail: {
            getSize: () => ({ width: 1440, height: 900 }),
            toBitmap: () => somBitmap,
            toJPEG: () => Buffer.from("fake-jpeg-bytes"),
            toDataURL: () => "data:image/png;base64,RAW_FULL",
          },
        },
      ] as never);
      const somShot = await cu.executeAction({
        kind: "screenshot",
        annotate: true,
        maxMarks: 25,
        sessionId: "sess-cu-1",
      });
      expect(somShot.ok).toBe(true);
      expect(somShot.check.remainingSteps).toBe(2);
      expect(getSourcesMock).toHaveBeenCalledWith(expect.objectContaining({ types: ["screen"] }));
      expect(typeof somShot.screenshotMeta?.annotated).toBe("boolean");
      if (somShot.screenshotMeta?.annotated) {
        expect(somShot.screenshotMeta.somMarks?.length ?? 0).toBeGreaterThan(0);
      } else {
        expect(somShot.screenshotMeta?.somSkippedReason).toBeTruthy();
        // Un-annotated JPEG path verified cleanly
        expect(somShot.screenshotMeta?.mimeType).toBe("image/jpeg");
        expect(somShot.capturedDataUrl?.startsWith("data:image/jpeg;base64,")).toBe(true);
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

  it("uses sub-50ms native GDI fast screen capture path, cleans up temp BGRA, and enforces policy blocks", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cu-fast-gdi-"));
    tempDirs.push(tmpDir);
    const bgraPath = path.join(tmpDir, "frame.bgra");
    const rawBgra = Buffer.alloc(64 * 36 * 4, 255);
    fs.writeFileSync(bgraPath, rawBgra);

    const getSourcesMock = desktopCapturerGetSourcesMock;
    getSourcesMock.mockClear();

    const mockHost = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        if (method === "computer.getPolicyState") {
          return {
            enabled: true,
            defaultMaxSteps: 20,
            defaultTtlSeconds: 300,
            hardBlockedProcesses: ["1password.exe"],
            customBlockedProcesses: [],
            activeGrant: {
              id: "g-fast",
              sessionId: "sess-fast",
              grantedAt: Date.now() - 1000,
              expiresAt: Date.now() + 60_000,
              maxSteps: 20,
              stepsUsed: 0,
              revoked: false,
            },
          };
        }
        if (method === "computer.nativeInfo") {
          return {
            virtualScreen: { left: 0, top: 0, width: 2560, height: 1600 },
            primaryWidth: 2560,
            primaryHeight: 1600,
            cursorX: 100,
            cursorY: 100,
            foregroundWindow: null,
            platform: "win32",
            nativeControlSupported: true,
          };
        }
        if (method === "computer.nativeExecute" && params?.actionKind === "capture_screen_fast") {
          return {
            ok: true,
            check: { allowed: true, code: "ALLOWED", reason: "ok", remainingSteps: 19 },
            message: "Captured native GDI screen (64x36) in 18ms",
            nativeCapture: {
              bgraPath,
              width: 64,
              height: 36,
              region: { left: 0, top: 0, width: 2560, height: 1600 },
              elapsedMs: 18,
            },
          };
        }
        return {};
      }),
    };

    const cu = new ComputerUseService({
      host: mockHost as never,
      enableNativeFastCapture: true,
    });

    if (process.platform === "win32") {
      const res = await cu.executeAction({
        kind: "screenshot",
        sessionId: "sess-fast",
      });
      expect(res.ok).toBe(true);
      expect(res.message).toContain("nativeGdi=18ms");
      expect(res.screenshotMeta?.mimeType).toBe("image/jpeg");
      expect(res.capturedDataUrl?.startsWith("data:image/jpeg;base64,")).toBe(true);
      expect(getSourcesMock).not.toHaveBeenCalled();
      // Temp BGRA file must be deleted immediately after encoding
      expect(fs.existsSync(bgraPath)).toBe(false);

      // Policy rejection from native fast capture must NEVER fall back to desktopCapturer
      mockHost.call.mockImplementationOnce(async () => ({
        enabled: true,
        defaultMaxSteps: 20,
        defaultTtlSeconds: 300,
        hardBlockedProcesses: ["1password.exe"],
        customBlockedProcesses: [],
        activeGrant: {
          id: "g-fast",
          sessionId: "sess-fast",
          grantedAt: Date.now() - 1000,
          expiresAt: Date.now() + 60_000,
          maxSteps: 20,
          stepsUsed: 1,
          revoked: false,
        },
      }));
      mockHost.call.mockImplementationOnce(async () => ({
        virtualScreen: { left: 0, top: 0, width: 2560, height: 1600 },
        primaryWidth: 2560,
        primaryHeight: 1600,
        cursorX: 100,
        cursorY: 100,
        foregroundWindow: null,
        platform: "win32",
        nativeControlSupported: true,
      }));
      mockHost.call.mockImplementationOnce(async () => ({
        ok: false,
        check: {
          allowed: false,
          code: "BLOCKED_CAPTURE_SOURCE",
          reason: 'Full-screen screenshot refused: blocked window "1Password" is visible',
          remainingSteps: 19,
        },
        message: 'Full-screen screenshot refused: blocked window "1Password" is visible',
      }));
      const blocked = await cu.executeAction({
        kind: "screenshot",
        sessionId: "sess-fast",
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.check.code).toBe("BLOCKED_CAPTURE_SOURCE");
      expect(getSourcesMock).not.toHaveBeenCalled();
    }
  });

  it("supports win32 and darwin native computer use and preserves MACOS_PERMISSION_REQUIRED guidance", async () => {
    expect(isNativeComputerUseSupported("win32")).toBe(true);
    expect(isNativeComputerUseSupported("darwin")).toBe(true);
    expect(isNativeComputerUseSupported("linux")).toBe(false);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cu-darwin-"));
    tempDirs.push(tmpDir);
    const bgraPath = path.join(tmpDir, "darwin-frame.bgra");
    fs.writeFileSync(bgraPath, Buffer.alloc(64 * 36 * 4, 255));

    const platformSpy = vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
    const getSourcesMock = desktopCapturerGetSourcesMock;
    getSourcesMock.mockClear();

    try {
      const mockHost = {
        call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
          if (method === "computer.getPolicyState") {
            return {
              enabled: true,
              defaultMaxSteps: 20,
              defaultTtlSeconds: 300,
              hardBlockedProcesses: ["1Password"],
              customBlockedProcesses: [],
              activeGrant: {
                id: "g-darwin",
                sessionId: "sess-darwin",
                grantedAt: Date.now() - 1000,
                expiresAt: Date.now() + 60_000,
                maxSteps: 20,
                stepsUsed: 0,
                revoked: false,
              },
            };
          }
          if (method === "computer.nativeInfo") {
            return {
              virtualScreen: { left: 0, top: 0, width: 2560, height: 1600 },
              primaryWidth: 2560,
              primaryHeight: 1600,
              cursorX: 120,
              cursorY: 120,
              foregroundWindow: null,
              platform: "darwin",
              nativeControlSupported: true,
            };
          }
          if (method === "computer.nativeExecute" && params?.actionKind === "capture_screen_fast") {
            return {
              ok: true,
              check: { allowed: true, code: "ALLOWED", reason: "ok", remainingSteps: 19 },
              message: "Captured native macOS screen",
              nativeCapture: {
                bgraPath,
                width: 64,
                height: 36,
                region: { left: 0, top: 0, width: 2560, height: 1600 },
                elapsedMs: 14,
              },
            };
          }
          if (method === "computer.nativeExecute" && params?.actionKind === "focus_hint") {
            if (params.windowTitle === "NeedsAccessibility") {
              return {
                ok: false,
                check: {
                  allowed: false,
                  code: "MACOS_PERMISSION_REQUIRED",
                  reason:
                    "MACOS_PERMISSION_REQUIRED: Grant Accessibility permission in System Settings -> Privacy & Security -> Accessibility.",
                  remainingSteps: 19,
                },
                message:
                  "MACOS_PERMISSION_REQUIRED: Grant Accessibility permission in System Settings -> Privacy & Security -> Accessibility.",
              };
            }
            return {
              ok: true,
              check: { allowed: true, code: "ALLOWED", reason: "ok", remainingSteps: 18 },
              message: "Focused Safari via native macOS API",
              targetWindow: {
                pid: 4242,
                processName: "Safari",
                title: "Safari",
                rect: { left: 0, top: 0, width: 1200, height: 800 },
              },
            };
          }
          if (method === "computer.nativeExecute" && params?.actionKind === "click") {
            throw new Error(
              "MACOS_PERMISSION_REQUIRED: Enable Accessibility for AGY Desktop to send mouse events.",
            );
          }
          return {};
        }),
      };

      const cu = new ComputerUseService({
        host: mockHost as never,
        enableNativeFastCapture: true,
      });

      // 1. Darwin uses native fast screen capture without falling back to desktopCapturer
      const shotRes = await cu.executeAction({
        kind: "screenshot",
        sessionId: "sess-darwin",
      });
      expect(shotRes.ok).toBe(true);
      expect(getSourcesMock).not.toHaveBeenCalled();
      expect(fs.existsSync(bgraPath)).toBe(false);

      // 2. Darwin focus_hint prefers Rust nativeExecute
      const focusRes = await cu.executeAction({
        kind: "focus_hint",
        windowTitle: "Safari",
        sessionId: "sess-darwin",
      });
      expect(focusRes.ok).toBe(true);
      expect(focusRes.message).toContain("native macOS API");

      // 3. MACOS_PERMISSION_REQUIRED returned in check is preserved verbatim (never falls back)
      const permFocusRes = await cu.executeAction({
        kind: "focus_hint",
        windowTitle: "NeedsAccessibility",
        sessionId: "sess-darwin",
      });
      expect(permFocusRes.ok).toBe(false);
      expect(permFocusRes.check.code).toBe("MACOS_PERMISSION_REQUIRED");
      expect(permFocusRes.message).toContain(
        "System Settings -> Privacy & Security -> Accessibility",
      );

      // 4. MACOS_PERMISSION_REQUIRED thrown by native RPC is preserved verbatim
      const permClickRes = await cu.executeAction({
        kind: "click",
        x: 100,
        y: 100,
        sessionId: "sess-darwin",
      });
      expect(permClickRes.ok).toBe(false);
      expect(permClickRes.check.code).toBe("MACOS_PERMISSION_REQUIRED");
      expect(permClickRes.message).toContain("Enable Accessibility for AGY Desktop");

      // 5. Non-throwing native RPC error carrying MACOS_PERMISSION_REQUIRED in message/reason is normalized
      mockHost.call.mockImplementationOnce(async () => ({
        ok: false,
        check: {
          allowed: false,
          code: "NATIVE_EXECUTION_FAILED",
          reason: "MACOS_PERMISSION_REQUIRED: Accessibility permission denied",
          remainingSteps: 19,
        },
        message: "MACOS_PERMISSION_REQUIRED: Accessibility permission denied",
      }));
      const normalizedRes = await cu.executeAction({
        kind: "type_text",
        text: "hello",
        sessionId: "sess-darwin",
      });
      expect(normalizedRes.ok).toBe(false);
      expect(normalizedRes.check.code).toBe("MACOS_PERMISSION_REQUIRED");
    } finally {
      platformSpy.mockRestore();
    }
  });
});
