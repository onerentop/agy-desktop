import type { PreviewBounds, PreviewTabState } from "@agy-desktop/shared";
import {
  MOBILE_EMULATION_USER_AGENT,
  type PreviewTabEntry,
  TITLEBAR_HEIGHT,
  VIEWPORT_PRESET_SIZES,
} from "./types.ts";

export function clampPreviewBounds(bounds: PreviewBounds): PreviewBounds {
  return {
    x: Math.max(0, Math.round(bounds.x)),
    y: Math.max(TITLEBAR_HEIGHT, Math.round(bounds.y)),
    width: Math.max(0, Math.round(bounds.width)),
    height: Math.max(0, Math.round(bounds.height)),
  };
}

export function serializePreviewTab(entry: PreviewTabEntry): PreviewTabState {
  const wc = entry.view.webContents;
  const isDestroyed = wc.isDestroyed();
  return {
    tabId: entry.tabId,
    url: (!isDestroyed && wc.getURL()) || entry.url,
    title: (!isDestroyed && wc.getTitle()) || entry.title || "Preview",
    canGoBack: !isDestroyed && wc.navigationHistory.canGoBack(),
    canGoForward: !isDestroyed && wc.navigationHistory.canGoForward(),
    isLoading: !isDestroyed && wc.isLoading(),
    isLocalHtml: entry.localFilePath !== null,
    localFilePath: entry.localFilePath,
    consoleErrorCount: entry.consoleEntries.filter((c) => c.level === "error").length,
    pickerActive: entry.pickerActive,
    viewportPreset: entry.viewportPreset,
  };
}

export function computeBoundsForEntry(
  entry: PreviewTabEntry,
  container: PreviewBounds,
): PreviewBounds {
  const clamped = clampPreviewBounds(container);
  if (entry.viewportPreset === "desktop") {
    return clamped;
  }
  const spec = VIEWPORT_PRESET_SIZES[entry.viewportPreset];
  const padX = 12;
  const padY = 12;
  const maxW = Math.max(0, clamped.width - padX * 2);
  const maxH = Math.max(0, clamped.height - padY * 2);
  if (maxW === 0 || maxH === 0) return clamped;
  const scale = Math.min(1, maxW / spec.width, maxH / spec.height);
  const width = Math.max(200, Math.round(spec.width * scale));
  const height = Math.max(200, Math.round(spec.height * scale));
  const x = clamped.x + Math.max(0, Math.floor((clamped.width - width) / 2));
  const y = clamped.y + Math.max(0, Math.floor((clamped.height - height) / 2));
  return { x, y, width, height };
}

export function isWebContentsReadyForDeviceEmulation(
  wc: PreviewTabEntry["view"]["webContents"],
  hasCommittedLoad = true,
): boolean {
  if (!hasCommittedLoad) return false;
  if (wc.isDestroyed()) return false;
  if (typeof wc.isCrashed === "function" && wc.isCrashed()) return false;
  if (typeof wc.isLoadingMainFrame === "function" && wc.isLoadingMainFrame()) return false;
  const url = wc.getURL();
  if (!url || url === "about:blank") return false;
  const mainFrame = wc.mainFrame;
  if (!mainFrame || mainFrame.detached) return false;
  return true;
}

export function applyViewportEmulation(
  entry: PreviewTabEntry,
  lastBounds: PreviewBounds | null,
  attachedTabId: string | null,
  applyBounds = true,
): void {
  const wc = entry.view.webContents;
  if (wc.isDestroyed()) return;
  const isAttached = attachedTabId === entry.tabId;
  if (applyBounds && lastBounds && isAttached) {
    entry.view.setBounds(computeBoundsForEntry(entry, lastBounds));
  }
  try {
    if (entry.viewportPreset === "desktop") {
      if (entry.defaultUserAgent && wc.getUserAgent() !== entry.defaultUserAgent) {
        wc.setUserAgent(entry.defaultUserAgent);
      }
      // Electron 45.5.0 WebContents::DisableDeviceEmulation dereferences frame->GetView()
      // without a null check (0xC0000005). Only disable when emulation was actually applied
      // and the attached WebContents has a live committed RenderWidgetHostView.
      if (
        entry.emulationApplied &&
        isAttached &&
        isWebContentsReadyForDeviceEmulation(wc, entry.hasCommittedLoad)
      ) {
        wc.disableDeviceEmulation();
        entry.emulationApplied = false;
      }
    } else {
      const spec = VIEWPORT_PRESET_SIZES[entry.viewportPreset];
      if (wc.getUserAgent() !== MOBILE_EMULATION_USER_AGENT) {
        wc.setUserAgent(MOBILE_EMULATION_USER_AGENT);
      }
      if (!isAttached || !isWebContentsReadyForDeviceEmulation(wc, entry.hasCommittedLoad)) {
        return;
      }
      wc.enableDeviceEmulation({
        screenPosition: spec.mobile ? "mobile" : "desktop",
        screenSize: { width: spec.width, height: spec.height },
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: 2,
        viewSize: { width: spec.width, height: spec.height },
        scale: 1,
      });
      entry.emulationApplied = true;
    }
  } catch {
    // ignore emulation errors when WebContents is mid-teardown
  }
}
