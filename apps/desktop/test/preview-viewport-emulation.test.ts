import type { PreviewBounds } from "@agy-desktop/shared";
import { describe, expect, it, vi } from "vitest";
import {
  MOBILE_EMULATION_USER_AGENT,
  type PreviewTabEntry,
} from "../electron/main/preview/types.ts";
import {
  applyViewportEmulation,
  isWebContentsReadyForDeviceEmulation,
} from "../electron/main/preview/viewportAndBounds.ts";

interface MockWebContentsOptions {
  destroyed?: boolean;
  crashed?: boolean;
  loadingMainFrame?: boolean;
  hasCommittedLoad?: boolean;
  url?: string;
  mainFrame?: { detached: boolean } | null;
  userAgent?: string;
}

function createMockTabEntry(options: MockWebContentsOptions = {}) {
  let destroyed = options.destroyed ?? false;
  let crashed = options.crashed ?? false;
  let loadingMainFrame = options.loadingMainFrame ?? false;
  let url = options.url ?? "";
  let mainFrame = options.mainFrame === undefined ? { detached: false } : options.mainFrame;
  let userAgent = options.userAgent ?? "DesktopUA/1.0";

  const enableDeviceEmulation = vi.fn();
  const disableDeviceEmulation = vi.fn();
  const setUserAgent = vi.fn((nextUa: string) => {
    userAgent = nextUa;
  });
  const setBounds = vi.fn();

  const webContents = {
    isDestroyed: () => destroyed,
    isCrashed: () => crashed,
    isLoadingMainFrame: () => loadingMainFrame,
    getURL: () => url,
    get mainFrame() {
      return mainFrame;
    },
    getUserAgent: () => userAgent,
    setUserAgent,
    enableDeviceEmulation,
    disableDeviceEmulation,
  };

  const entry = {
    tabId: "tab-1",
    view: {
      webContents,
      setBounds,
    },
    url: url || "about:blank",
    title: "New Tab",
    localFilePath: null,
    workspaceRoot: null,
    watcher: null,
    reloadTimer: null,
    consoleEntries: [],
    pickerActive: false,
    pickerNonce: null,
    choiceNonce: null,
    viewportPreset: "desktop",
    emulationApplied: false,
    hasCommittedLoad: options.hasCommittedLoad ?? Boolean(url && url !== "about:blank"),
    defaultUserAgent: "DesktopUA/1.0",
  } as unknown as PreviewTabEntry;

  return {
    entry,
    webContents,
    spies: {
      enableDeviceEmulation,
      disableDeviceEmulation,
      setUserAgent,
      setBounds,
    },
    setState(patch: Partial<MockWebContentsOptions>) {
      if (patch.destroyed !== undefined) destroyed = patch.destroyed;
      if (patch.crashed !== undefined) crashed = patch.crashed;
      if (patch.loadingMainFrame !== undefined) loadingMainFrame = patch.loadingMainFrame;
      if (patch.hasCommittedLoad !== undefined) entry.hasCommittedLoad = patch.hasCommittedLoad;
      if (patch.url !== undefined) url = patch.url;
      if ("mainFrame" in patch) mainFrame = patch.mainFrame ?? null;
      if (patch.userAgent !== undefined) userAgent = patch.userAgent;
    },
  };
}

const BOUNDS: PreviewBounds = { x: 0, y: 46, width: 1000, height: 800 };

describe("Preview viewport emulation crash guard", () => {
  it("never calls disableDeviceEmulation on a freshly created uncommitted desktop tab", () => {
    const { entry, spies, setState } = createMockTabEntry({ url: "" });

    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.disableDeviceEmulation).not.toHaveBeenCalled();
    expect(spies.enableDeviceEmulation).not.toHaveBeenCalled();

    // Even after a page commits, desktop tab that never enabled emulation should not call disable
    setState({ url: "http://127.0.0.1:64686/desktop/" });
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.disableDeviceEmulation).not.toHaveBeenCalled();
  });

  it("defers enableDeviceEmulation until view is attached and committed, then cleanly disables once", () => {
    const { entry, webContents, spies, setState } = createMockTabEntry({ url: "" });

    // Switch to mobile before first navigation commits: UA updates, native emulation waits
    entry.viewportPreset = "mobile";
    expect(
      isWebContentsReadyForDeviceEmulation(
        webContents as unknown as PreviewTabEntry["view"]["webContents"],
      ),
    ).toBe(false);
    applyViewportEmulation(entry, BOUNDS, "tab-1", true);
    expect(spies.setUserAgent).toHaveBeenCalledWith(MOBILE_EMULATION_USER_AGENT);
    expect(spies.enableDeviceEmulation).not.toHaveBeenCalled();
    expect(entry.emulationApplied).toBe(false);

    // Detached tab must also skip native emulation call even with a committed URL
    setState({ url: "http://127.0.0.1:64686/desktop/", hasCommittedLoad: true });
    applyViewportEmulation(entry, BOUNDS, "other-tab", false);
    expect(spies.enableDeviceEmulation).not.toHaveBeenCalled();
    expect(entry.emulationApplied).toBe(false);

    // Mid-navigation mainFrame reload must wait for did-finish-load
    setState({ loadingMainFrame: true });
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.enableDeviceEmulation).not.toHaveBeenCalled();
    setState({ loadingMainFrame: false });

    // Once attached and committed, enableDeviceEmulation fires and marks emulationApplied=true
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.enableDeviceEmulation).toHaveBeenCalledTimes(1);
    expect(entry.emulationApplied).toBe(true);

    // Switch back to desktop while crashed/detached: keep emulationApplied=true so it retries once ready
    entry.viewportPreset = "desktop";
    setState({ crashed: true });
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.disableDeviceEmulation).not.toHaveBeenCalled();
    expect(entry.emulationApplied).toBe(true);

    // Once recovered and ready, disableDeviceEmulation fires exactly once and resets flag
    setState({ crashed: false });
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.disableDeviceEmulation).toHaveBeenCalledTimes(1);
    expect(spies.setUserAgent).toHaveBeenLastCalledWith("DesktopUA/1.0");
    expect(entry.emulationApplied).toBe(false);

    // Subsequent desktop calls are no-ops
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.disableDeviceEmulation).toHaveBeenCalledTimes(1);
  });

  it("blocks native emulation calls on about:blank, uncommitted loads, or detached mainFrame", () => {
    const { entry, spies, setState } = createMockTabEntry({
      url: "about:blank",
      hasCommittedLoad: true,
    });
    entry.viewportPreset = "tablet";
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.enableDeviceEmulation).not.toHaveBeenCalled();

    setState({ url: "http://127.0.0.1:64686/desktop/", hasCommittedLoad: false });
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.enableDeviceEmulation).not.toHaveBeenCalled();

    setState({ hasCommittedLoad: true, mainFrame: null });
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.enableDeviceEmulation).not.toHaveBeenCalled();

    setState({ mainFrame: { detached: true } });
    applyViewportEmulation(entry, BOUNDS, "tab-1", false);
    expect(spies.enableDeviceEmulation).not.toHaveBeenCalled();
  });
});
