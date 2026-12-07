import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PreviewConsoleEntry } from "@agy-desktop/shared";
import { WebContentsView } from "electron";
import {
  buildPreviewChoiceBridgeScript,
  isPreviewArtifactUrl,
  parseChoiceConsoleMessage,
} from "../previewArtifactProtocol.ts";
import { PREVIEW_SESSION_PARTITION } from "../security.ts";
import { handlePickerConsoleMessage } from "./elementPicker.ts";
import {
  HOT_RELOAD_DEBOUNCE_MS,
  MAX_CONSOLE_ENTRIES_PER_TAB,
  type PreviewTabEntry,
  type PreviewViewCallbacks,
} from "./types.ts";
import { isAllowedPreviewNavigation, sanitizePreviewUrl } from "./urlAndNavigationPolicy.ts";

export function closeTabWatcher(entry: PreviewTabEntry): void {
  if (entry.reloadTimer) {
    clearTimeout(entry.reloadTimer);
    entry.reloadTimer = null;
  }
  if (entry.watcher) {
    try {
      entry.watcher.close();
    } catch {
      // ignore
    }
    entry.watcher = null;
  }
  entry.localFilePath = null;
  entry.workspaceRoot = null;
}

export function startTabFileWatcher(entry: PreviewTabEntry, filePath: string): void {
  // Watch the containing directory (more reliable than single-file fs.watch across editors that atomic-rename)
  const dirToWatch = path.dirname(filePath);
  const targetBasename = path.basename(filePath).toLowerCase();
  try {
    entry.watcher = fs.watch(dirToWatch, (_eventType, filename) => {
      if (filename && filename.toString().toLowerCase() !== targetBasename) {
        // Also allow CSS/JS siblings in same directory to trigger hot reload
        const ext = path.extname(filename.toString()).toLowerCase();
        if (ext !== ".css" && ext !== ".js" && ext !== ".html" && ext !== ".htm") {
          return;
        }
      }
      if (entry.reloadTimer) clearTimeout(entry.reloadTimer);
      entry.reloadTimer = setTimeout(() => {
        entry.reloadTimer = null;
        if (!entry.view.webContents.isDestroyed()) {
          entry.view.webContents.reload();
        }
      }, HOT_RELOAD_DEBOUNCE_MS);
    });
    entry.watcher.on("error", () => {
      closeTabWatcher(entry);
    });
  } catch {
    // Non-fatal if OS watch limit hit
  }
}

export function destroyTabEntry(entry: PreviewTabEntry): void {
  closeTabWatcher(entry);
  try {
    if (!entry.view.webContents.isDestroyed()) {
      entry.view.webContents.close();
    }
  } catch {
    // ignore
  }
}

export interface TabCreationDeps {
  getTabCount: () => number;
  openNewTab: (url: string) => void;
  emit: () => void;
  applyEmulation: (entry: PreviewTabEntry) => void;
  callbacks: PreviewViewCallbacks;
}

export function createPreviewTabEntry(deps: TabCreationDeps, initialUrl?: string): PreviewTabEntry {
  const tabId = crypto.randomUUID();
  const view = new WebContentsView({
    webPreferences: {
      partition: PREVIEW_SESSION_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  view.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && deps.getTabCount() < 20) {
      // Keep target="_blank" links inside the built-in multi-tab Preview browser
      // so both users and AI agents can browse search results seamlessly.
      deps.openNewTab(url);
    }
    return { action: "deny" };
  });

  const entry: PreviewTabEntry = {
    tabId,
    view,
    url: initialUrl ? sanitizePreviewUrl(initialUrl) : "about:blank",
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
    hasCommittedLoad: false,
    defaultUserAgent: view.webContents.getUserAgent(),
  };

  const pushConsoleEntry = (item: Omit<PreviewConsoleEntry, "id" | "timestamp">) => {
    const consoleEntry: PreviewConsoleEntry = {
      id: crypto.randomUUID().slice(0, 12),
      timestamp: Date.now(),
      ...item,
    };
    entry.consoleEntries.push(consoleEntry);
    if (entry.consoleEntries.length > MAX_CONSOLE_ENTRIES_PER_TAB) {
      entry.consoleEntries.splice(0, entry.consoleEntries.length - MAX_CONSOLE_ENTRIES_PER_TAB);
    }
    deps.callbacks.onConsoleEntry?.(tabId, consoleEntry);
    if (consoleEntry.level === "error") {
      deps.emit();
    }
  };

  const sync = () => deps.emit();
  const guardNav = (ev: Electron.Event, targetUrl: string) => {
    if (!isAllowedPreviewNavigation(targetUrl, entry.workspaceRoot)) {
      ev.preventDefault();
    }
  };
  view.webContents.on("will-navigate", guardNav);
  view.webContents.on("will-redirect", guardNav);
  view.webContents.on("will-frame-navigate", (ev) => {
    if (!isAllowedPreviewNavigation(ev.url, entry.workspaceRoot)) {
      ev.preventDefault();
    }
  });
  view.webContents.on("did-start-loading", sync);
  view.webContents.on("did-stop-loading", sync);
  view.webContents.on("did-finish-load", () => {
    entry.hasCommittedLoad = true;
    const currentUrl = (!view.webContents.isDestroyed() && view.webContents.getURL()) || entry.url;
    if (isPreviewArtifactUrl(currentUrl)) {
      const nonce = crypto.randomBytes(12).toString("hex");
      entry.choiceNonce = nonce;
      void view.webContents
        .executeJavaScript(buildPreviewChoiceBridgeScript(nonce), true)
        .catch(() => {});
    } else {
      entry.choiceNonce = null;
    }
    if (entry.viewportPreset !== "desktop" || entry.emulationApplied) {
      deps.applyEmulation(entry);
    }
  });
  view.webContents.on("render-process-gone", () => {
    entry.hasCommittedLoad = false;
    entry.emulationApplied = false;
  });
  view.webContents.on("did-navigate", (_ev, url) => {
    entry.url = url;
    entry.consoleEntries = [];
    entry.pickerActive = false;
    entry.pickerNonce = null;
    if (!isPreviewArtifactUrl(url)) {
      entry.choiceNonce = null;
    }
    if (entry.localFilePath !== null && !url.startsWith("file://") && !isPreviewArtifactUrl(url)) {
      closeTabWatcher(entry);
    }
    sync();
  });
  view.webContents.on("did-navigate-in-page", (_ev, url) => {
    entry.url = url;
    sync();
  });
  view.webContents.on("page-title-updated", (_ev, title) => {
    entry.title = title;
    sync();
  });
  view.webContents.on(
    "did-fail-load",
    (_ev, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      pushConsoleEntry({
        level: "error",
        message: `Page load failed (${errorCode}): ${errorDescription}`,
        sourceId: validatedURL,
      });
    },
  );
  // Capture page console warnings/errors and nonce-verified visual picker selections
  // while keeping the preview webContents strictly sandboxed (`sandbox: true`).
  view.webContents.on("console-message", (ev: unknown, ...legacyArgs: unknown[]) => {
    let levelRaw: unknown;
    let messageRaw: unknown;
    let lineRaw: unknown;
    let sourceIdRaw: unknown;
    if (
      ev &&
      typeof ev === "object" &&
      "message" in ev &&
      typeof (ev as { message?: unknown }).message === "string"
    ) {
      const details = ev as {
        level?: unknown;
        message: string;
        lineNumber?: unknown;
        sourceId?: unknown;
      };
      levelRaw = details.level;
      messageRaw = details.message;
      lineRaw = details.lineNumber;
      sourceIdRaw = details.sourceId;
    } else {
      levelRaw = legacyArgs[0];
      messageRaw = legacyArgs[1];
      lineRaw = legacyArgs[2];
      sourceIdRaw = legacyArgs[3];
    }
    const msg = typeof messageRaw === "string" ? messageRaw : "";
    if (!msg) return;

    if (handlePickerConsoleMessage(msg, entry, deps.callbacks.onElementPicked, deps.emit)) {
      return;
    }

    if (entry.choiceNonce) {
      const wc = entry.view.webContents;
      const currentUrl = (!wc.isDestroyed() && wc.getURL()) || entry.url;
      if (isPreviewArtifactUrl(currentUrl)) {
        const parsedChoice = parseChoiceConsoleMessage(msg, entry.choiceNonce);
        if (parsedChoice) {
          deps.callbacks.onChoiceSelected?.({
            tabId,
            url: currentUrl,
            title: (!wc.isDestroyed() && wc.getTitle()) || entry.title || "Preview",
            ...parsedChoice,
          });
          return;
        }
      }
    }

    const level: PreviewConsoleEntry["level"] | null =
      levelRaw === 3 || levelRaw === "error"
        ? "error"
        : levelRaw === 2 || levelRaw === "warning"
          ? "warn"
          : null;
    if (level) {
      pushConsoleEntry({
        level,
        message: msg.slice(0, 1_000),
        sourceId: typeof sourceIdRaw === "string" && sourceIdRaw ? sourceIdRaw : undefined,
        line: typeof lineRaw === "number" && lineRaw > 0 ? lineRaw : undefined,
      });
    }
  });

  return entry;
}
