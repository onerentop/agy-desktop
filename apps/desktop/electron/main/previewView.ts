import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type {
  OpenPreviewHtmlInput,
  PreviewBounds,
  PreviewChoiceSelection,
  PreviewConsoleEntry,
  PreviewPickedElement,
  PreviewTabState,
  PreviewTabsState,
  PreviewViewportPreset,
} from "@agy-desktop/shared";
import { type BrowserWindow, type WebContents, WebContentsView } from "electron";
import {
  buildPreviewChoiceBridgeScript,
  isPreviewArtifactUrl,
  type PreviewArtifactRegistry,
  parseChoiceConsoleMessage,
} from "./previewArtifactProtocol.ts";
import { PREVIEW_SESSION_PARTITION } from "./security.ts";

const TITLEBAR_HEIGHT = 46;
const HOT_RELOAD_DEBOUNCE_MS = 250;
const DEFAULT_NAV_TIMEOUT_MS = 15_000;
const DEFAULT_WAIT_TIMEOUT_MS = 10_000;
const DEFAULT_SNAPSHOT_MAX_TEXT = 12_000;
const DEFAULT_SNAPSHOT_MAX_ELEMENTS = 120;
const EVAL_RESULT_MAX_CHARS = 32_000;

export interface BrowserSnapshotElement {
  ref: string;
  tag: string;
  role?: string;
  name?: string;
  type?: string;
  value?: string;
  placeholder?: string;
  href?: string;
  disabled?: boolean;
  rect: { x: number; y: number; width: number; height: number };
}

export interface BrowserSnapshotResult {
  tabId: string;
  url: string;
  title: string;
  isLoading: boolean;
  viewport: {
    width: number;
    height: number;
    scrollX: number;
    scrollY: number;
    scrollHeight: number;
  };
  text: string;
  elements: BrowserSnapshotElement[];
}

export interface BrowserScreenshotResult {
  tabId: string;
  url: string;
  title: string;
  mimeType: "image/png";
  dataBase64: string;
  width: number;
  height: number;
}

export interface PreviewBrowserController {
  getState(): PreviewTabsState;
  openForAutomation(input?: {
    url?: string;
    html?: string;
    filePath?: string;
    title?: string;
    newTab?: boolean;
    timeoutMs?: number;
  }): Promise<PreviewTabState>;
  navigateAndWait(input: {
    url: string;
    tabId?: string;
    timeoutMs?: number;
  }): Promise<PreviewTabState>;
  snapshot(input?: {
    tabId?: string;
    maxTextChars?: number;
    maxElements?: number;
  }): Promise<BrowserSnapshotResult>;
  click(input: {
    ref?: string;
    selector?: string;
    x?: number;
    y?: number;
    tabId?: string;
  }): Promise<{ ok: boolean; clicked?: string; url: string; title: string }>;
  typeText(input: {
    ref?: string;
    selector?: string;
    text: string;
    clear?: boolean;
    submit?: boolean;
    tabId?: string;
  }): Promise<{ ok: boolean; url: string; title: string }>;
  pressKey(input: {
    key: string;
    tabId?: string;
  }): Promise<{ ok: boolean; url: string; title: string }>;
  scroll(input: {
    deltaY?: number;
    deltaX?: number;
    selector?: string;
    tabId?: string;
  }): Promise<{ ok: boolean; scrollX: number; scrollY: number; scrollHeight: number }>;
  waitFor(input: {
    text?: string;
    selector?: string;
    urlIncludes?: string;
    timeoutMs?: number;
    tabId?: string;
  }): Promise<{ ok: boolean; matched: boolean; url: string; title: string }>;
  screenshot(input?: { tabId?: string }): Promise<BrowserScreenshotResult>;
  evaluate(input: {
    expression: string;
    tabId?: string;
  }): Promise<{ value: unknown; truncated?: boolean }>;
  goBack(tabId?: string): void;
  goForward(tabId?: string): void;
  reload(tabId?: string): void;
  closeTab(tabId: string): PreviewTabsState;
  waitForAttachment(timeoutMs?: number): Promise<boolean>;
}

const BLOCKED_PREVIEW_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
  "metadata.azure.com",
  "fd00:ec2::254",
  "[fd00:ec2::254]",
]);

/**
 * Rejects cloud instance metadata endpoints and link-local addresses (`169.254.0.0/16`,
 * IPv4-mapped IPv6 equivalents, AWS/GCP/Azure metadata hostnames) to prevent SSRF via
 * direct navigation or 302 redirects inside the embedded preview browser.
 */
export function isBlockedPreviewHost(rawHostname: string): boolean {
  const hostLower = rawHostname.trim().toLowerCase().replace(/\.$/, "");
  if (!hostLower) return false;
  if (BLOCKED_PREVIEW_HOSTS.has(hostLower)) return true;
  const unwrapped =
    hostLower.startsWith("[") && hostLower.endsWith("]") ? hostLower.slice(1, -1) : hostLower;
  if (BLOCKED_PREVIEW_HOSTS.has(unwrapped)) return true;
  // IPv4 link-local / cloud metadata subnet 169.254.0.0/16
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(unwrapped)) return true;
  // IPv4-mapped IPv6 (e.g. ::ffff:169.254.169.254 or ::ffff:a9fe:a9fe)
  if (/^::ffff:169\.254\.\d{1,3}\.\d{1,3}$/.test(unwrapped)) return true;
  if (/^::ffff:a9fe:[0-9a-f]{1,4}$/.test(unwrapped)) return true;
  return false;
}

export function sanitizePreviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "about:blank";
  if (trimmed === "about:blank") return "about:blank";
  if (isPreviewArtifactUrl(trimmed)) return trimmed;

  const hasExplicitScheme =
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^[a-zA-Z0-9.-]+:\d+(?:[/?#]|$)/.test(trimmed);
  if (hasExplicitScheme && !/^https?:\/\//i.test(trimmed)) {
    return "about:blank";
  }

  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.startsWith("localhost") || trimmed.startsWith("127.0.0.1")
      ? `http://${trimmed}`
      : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      if (isBlockedPreviewHost(parsed.hostname)) {
        return "about:blank";
      }
      return parsed.href;
    }
  } catch {
    // ignore invalid URL
  }
  return "about:blank";
}

/**
 * Strictly checks whether `candidatePath` resides inside `rootPath` (using realpath when existing),
 * rejecting `..` traversal, out-of-root paths, and symlink escapes.
 */
export function isWithinRoot(rootPath: string, candidatePath: string): boolean {
  if (!rootPath.trim() || !candidatePath.trim()) return false;
  let rootReal: string;
  let targetReal: string;
  try {
    rootReal = fs.realpathSync(path.resolve(rootPath));
    targetReal = fs.realpathSync(path.resolve(candidatePath));
  } catch {
    const rootAbs = path.resolve(rootPath);
    const targetAbs = path.resolve(candidatePath);
    const rel = path.relative(rootAbs, targetAbs);
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  }
  const rel = path.relative(rootReal, targetReal);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Resolves and validates a local HTML file inside `workspacePath`.
 * Rejects path traversal, files outside workspace root, and non-HTML extensions.
 */
export function resolveWorkspaceHtmlFile(workspacePath: string, relOrAbsPath: string): string {
  const cleaned = relOrAbsPath.trim();
  if (!cleaned) {
    throw new Error("HTML file path is required.");
  }
  const candidate = path.isAbsolute(cleaned)
    ? path.resolve(cleaned)
    : path.resolve(workspacePath, cleaned);
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    throw new Error(`HTML file not found: ${cleaned}`);
  }
  if (!isWithinRoot(workspacePath, candidate)) {
    throw new Error(`Access denied: "${cleaned}" escapes the workspace root.`);
  }
  const ext = path.extname(candidate).toLowerCase();
  if (ext !== ".html" && ext !== ".htm") {
    throw new Error("Only .html and .htm workspace files can be opened in local HTML preview.");
  }
  return fs.realpathSync(candidate);
}

/**
 * Validates whether an in-page navigation inside the embedded preview browser is permitted.
 * Allows http:, https:, and about:blank; allows file: ONLY when `allowedLocalDir` is set and
 * the target path remains strictly inside that directory boundary.
 */
export function isAllowedPreviewNavigation(url: string, allowedLocalDir: string | null): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed === "about:blank") return true;
  if (isPreviewArtifactUrl(trimmed)) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return !isBlockedPreviewHost(parsed.hostname);
  }
  if (parsed.protocol === "file:") {
    if (!allowedLocalDir) return false;
    try {
      const targetPath = fileURLToPath(parsed);
      return isWithinRoot(allowedLocalDir, targetPath);
    } catch {
      return false;
    }
  }
  return false;
}

const MAX_CONSOLE_ENTRIES_PER_TAB = 80;
const PICKER_CONSOLE_PREFIX = "__AGY_PICKER__:";
const MOBILE_EMULATION_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const VIEWPORT_PRESET_SIZES: Record<
  Exclude<PreviewViewportPreset, "desktop">,
  { width: number; height: number; mobile: boolean }
> = {
  mobile: { width: 390, height: 844, mobile: true },
  "mobile-landscape": { width: 844, height: 390, mobile: true },
  tablet: { width: 768, height: 1024, mobile: true },
  "tablet-landscape": { width: 1024, height: 768, mobile: true },
};

interface PreviewTabEntry {
  tabId: string;
  view: WebContentsView;
  url: string;
  title: string;
  localFilePath: string | null;
  workspaceRoot: string | null;
  watcher: fs.FSWatcher | null;
  reloadTimer: ReturnType<typeof setTimeout> | null;
  consoleEntries: PreviewConsoleEntry[];
  pickerActive: boolean;
  pickerNonce: string | null;
  choiceNonce: string | null;
  viewportPreset: PreviewViewportPreset;
  defaultUserAgent: string;
}

export interface PreviewViewCallbacks {
  artifactRegistry?: PreviewArtifactRegistry;
  onElementPicked?: (element: PreviewPickedElement) => void;
  onChoiceSelected?: (choice: PreviewChoiceSelection) => void;
  onConsoleEntry?: (tabId: string, entry: PreviewConsoleEntry) => void;
}

/**
 * Multi-tab WebContentsView manager for the right-side Preview Tab, with workspace local HTML
 * preview, 250ms debounced hot reload, sandboxed visual element picker (Design Mode), and
 * live console/page-error capture.
 */
export class PreviewViewManager implements PreviewBrowserController {
  private readonly tabs = new Map<string, PreviewTabEntry>();
  private activeTabId: string | null = null;
  private attachedTabId: string | null = null;
  private lastBounds: PreviewBounds | null = null;
  private attachmentWaiters: Array<(attached: boolean) => void> = [];
  private readonly getWindow: () => BrowserWindow | null;
  private readonly onState: (state: PreviewTabsState) => void;
  private readonly callbacks: PreviewViewCallbacks;
  /** Reclaim detached Chromium WebContentsView renderer processes after 5 min idle. */
  private idleRecycleTimer: ReturnType<typeof setTimeout> | null = null;
  private static readonly IDLE_RECYCLE_MS = 5 * 60_000;

  constructor(
    getWindow: () => BrowserWindow | null,
    onState: (state: PreviewTabsState) => void,
    callbacks: PreviewViewCallbacks = {},
  ) {
    this.getWindow = getWindow;
    this.onState = onState;
    this.callbacks = callbacks;
  }

  private cancelIdleRecycle(): void {
    if (this.idleRecycleTimer) {
      clearTimeout(this.idleRecycleTimer);
      this.idleRecycleTimer = null;
    }
  }

  private scheduleIdleRecycle(): void {
    this.cancelIdleRecycle();
    if (this.tabs.size === 0 || this.attachedTabId !== null) return;
    this.idleRecycleTimer = setTimeout(() => {
      this.idleRecycleTimer = null;
      if (this.attachedTabId !== null || this.lastBounds !== null || this.tabs.size === 0) return;
      for (const entry of this.tabs.values()) {
        this.closeTabWatcher(entry);
        try {
          if (!entry.view.webContents.isDestroyed()) {
            entry.view.webContents.close();
          }
        } catch {
          // ignore
        }
      }
      this.tabs.clear();
      this.activeTabId = null;
      this.emit();
    }, PreviewViewManager.IDLE_RECYCLE_MS);
    this.idleRecycleTimer.unref?.();
  }

  private clampBounds(bounds: PreviewBounds): PreviewBounds {
    return {
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(TITLEBAR_HEIGHT, Math.round(bounds.y)),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
    };
  }

  private closeTabWatcher(entry: PreviewTabEntry): void {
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

  private serializeTab(entry: PreviewTabEntry): PreviewTabState {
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

  private computeBoundsForEntry(entry: PreviewTabEntry, container: PreviewBounds): PreviewBounds {
    const clamped = this.clampBounds(container);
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

  private applyViewportEmulation(entry: PreviewTabEntry, applyBounds = true): void {
    const wc = entry.view.webContents;
    if (wc.isDestroyed()) return;
    if (applyBounds && this.lastBounds && this.attachedTabId === entry.tabId) {
      entry.view.setBounds(this.computeBoundsForEntry(entry, this.lastBounds));
    }
    try {
      if (entry.viewportPreset === "desktop") {
        wc.disableDeviceEmulation();
        if (entry.defaultUserAgent && wc.getUserAgent() !== entry.defaultUserAgent) {
          wc.setUserAgent(entry.defaultUserAgent);
        }
      } else {
        const spec = VIEWPORT_PRESET_SIZES[entry.viewportPreset];
        if (wc.getUserAgent() !== MOBILE_EMULATION_USER_AGENT) {
          wc.setUserAgent(MOBILE_EMULATION_USER_AGENT);
        }
        wc.enableDeviceEmulation({
          screenPosition: spec.mobile ? "mobile" : "desktop",
          screenSize: { width: spec.width, height: spec.height },
          viewPosition: { x: 0, y: 0 },
          deviceScaleFactor: 2,
          viewSize: { width: spec.width, height: spec.height },
          scale: 1,
        });
      }
    } catch {
      // ignore emulation errors when WebContents is mid-teardown
    }
  }

  getState(): PreviewTabsState {
    return {
      activeTabId: this.activeTabId,
      tabs: [...this.tabs.values()].map((entry) => this.serializeTab(entry)),
    };
  }

  private emit(): void {
    this.onState(this.getState());
  }

  private detachCurrent(): void {
    const win = this.getWindow();
    if (!win || !this.attachedTabId) return;
    const current = this.tabs.get(this.attachedTabId);
    if (current) {
      try {
        win.contentView.removeChildView(current.view);
      } catch {
        // ignore
      }
    }
    this.attachedTabId = null;
  }

  private notifyAttached(): void {
    if (!this.attachedTabId || !this.lastBounds) return;
    if (this.lastBounds.width <= 0 || this.lastBounds.height <= 0) return;
    const waiters = this.attachmentWaiters.splice(0);
    for (const resolve of waiters) resolve(true);
  }

  private attachActive(): void {
    const win = this.getWindow();
    if (!win || !this.activeTabId || !this.lastBounds) return;
    if (this.attachedTabId === this.activeTabId) {
      const current = this.tabs.get(this.activeTabId);
      if (current) {
        current.view.setBounds(this.computeBoundsForEntry(current, this.lastBounds));
      }
      this.notifyAttached();
      return;
    }
    this.detachCurrent();
    const next = this.tabs.get(this.activeTabId);
    if (!next) return;
    win.contentView.addChildView(next.view);
    next.view.setBounds(this.computeBoundsForEntry(next, this.lastBounds));
    this.attachedTabId = next.tabId;
    this.applyViewportEmulation(next, false);
    this.notifyAttached();
  }

  private createTabEntry(initialUrl?: string): PreviewTabEntry {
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
      if (/^https?:\/\//i.test(url) && this.tabs.size < 20) {
        // Keep target="_blank" links inside the built-in multi-tab Preview browser
        // so both users and AI agents can browse search results seamlessly.
        void this.createTab(url);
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
      this.callbacks.onConsoleEntry?.(tabId, consoleEntry);
      if (consoleEntry.level === "error") {
        this.emit();
      }
    };

    const sync = () => this.emit();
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
      const currentUrl =
        (!view.webContents.isDestroyed() && view.webContents.getURL()) || entry.url;
      if (isPreviewArtifactUrl(currentUrl)) {
        const nonce = crypto.randomBytes(12).toString("hex");
        entry.choiceNonce = nonce;
        void view.webContents
          .executeJavaScript(buildPreviewChoiceBridgeScript(nonce), true)
          .catch(() => {});
      } else {
        entry.choiceNonce = null;
      }
      if (entry.viewportPreset !== "desktop") {
        this.applyViewportEmulation(entry, false);
      }
    });
    view.webContents.on("did-navigate", (_ev, url) => {
      entry.url = url;
      entry.consoleEntries = [];
      entry.pickerActive = false;
      entry.pickerNonce = null;
      if (!isPreviewArtifactUrl(url)) {
        entry.choiceNonce = null;
      }
      if (
        entry.localFilePath !== null &&
        !url.startsWith("file://") &&
        !isPreviewArtifactUrl(url)
      ) {
        this.closeTabWatcher(entry);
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

      if (msg.startsWith(PICKER_CONSOLE_PREFIX) && entry.pickerActive && entry.pickerNonce) {
        const rest = msg.slice(PICKER_CONSOLE_PREFIX.length);
        const sepIdx = rest.indexOf(":");
        if (sepIdx > 0) {
          const nonce = rest.slice(0, sepIdx);
          if (nonce === entry.pickerNonce) {
            const payloadStr = rest.slice(sepIdx + 1);
            if (payloadStr === "CANCEL") {
              entry.pickerActive = false;
              entry.pickerNonce = null;
              this.emit();
              return;
            }
            try {
              const parsed = JSON.parse(payloadStr) as Omit<
                PreviewPickedElement,
                "tabId" | "url" | "title"
              >;
              entry.pickerActive = false;
              entry.pickerNonce = null;
              const wc = entry.view.webContents;
              const picked: PreviewPickedElement = {
                tabId,
                url: (!wc.isDestroyed() && wc.getURL()) || entry.url,
                title: (!wc.isDestroyed() && wc.getTitle()) || entry.title || "Preview",
                selector: String(parsed.selector ?? "").slice(0, 300),
                tag: String(parsed.tag ?? "").slice(0, 40),
                id: parsed.id ? String(parsed.id).slice(0, 120) : undefined,
                classes: Array.isArray(parsed.classes)
                  ? parsed.classes.filter((c): c is string => typeof c === "string").slice(0, 12)
                  : [],
                text: String(parsed.text ?? "").slice(0, 240),
                rect: parsed.rect ?? { x: 0, y: 0, width: 0, height: 0 },
                styles: parsed.styles && typeof parsed.styles === "object" ? parsed.styles : {},
                outerHtmlSnippet: String(parsed.outerHtmlSnippet ?? "").slice(0, 600),
              };
              this.callbacks.onElementPicked?.(picked);
              this.emit();
            } catch {
              // ignore malformed picker payload
            }
          }
        }
        return;
      }

      if (entry.choiceNonce) {
        const wc = entry.view.webContents;
        const currentUrl = (!wc.isDestroyed() && wc.getURL()) || entry.url;
        if (isPreviewArtifactUrl(currentUrl)) {
          const parsedChoice = parseChoiceConsoleMessage(msg, entry.choiceNonce);
          if (parsedChoice) {
            this.callbacks.onChoiceSelected?.({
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

    this.tabs.set(tabId, entry);
    return entry;
  }

  async createTab(initialUrl?: string): Promise<PreviewTabsState> {
    const entry = this.createTabEntry(initialUrl);
    this.activeTabId = entry.tabId;
    if (this.lastBounds) {
      this.attachActive();
    }
    if (entry.url !== "about:blank") {
      await entry.view.webContents.loadURL(entry.url).catch(() => {});
    }
    this.emit();
    return this.getState();
  }

  activateTab(tabId: string): PreviewTabsState {
    if (!this.tabs.has(tabId)) return this.getState();
    this.activeTabId = tabId;
    if (this.lastBounds) {
      this.attachActive();
    }
    this.emit();
    return this.getState();
  }

  closeTab(tabId: string): PreviewTabsState {
    const entry = this.tabs.get(tabId);
    if (!entry) return this.getState();

    if (this.attachedTabId === tabId) {
      this.detachCurrent();
    }
    this.closeTabWatcher(entry);
    try {
      if (!entry.view.webContents.isDestroyed()) {
        entry.view.webContents.close();
      }
    } catch {
      // ignore
    }
    this.tabs.delete(tabId);

    if (this.activeTabId === tabId) {
      const remaining = [...this.tabs.keys()];
      this.activeTabId = remaining[remaining.length - 1] ?? null;
      if (this.activeTabId && this.lastBounds) {
        this.attachActive();
      }
    }
    this.emit();
    return this.getState();
  }

  async mount(bounds: PreviewBounds, initialUrl?: string): Promise<PreviewTabsState> {
    this.cancelIdleRecycle();
    this.lastBounds = this.clampBounds(bounds);
    if (this.tabs.size === 0) {
      const entry = this.createTabEntry(initialUrl);
      this.activeTabId = entry.tabId;
      this.attachActive();
      if (entry.url !== "about:blank") {
        await entry.view.webContents.loadURL(entry.url).catch(() => {});
      }
    } else {
      if (!this.activeTabId || !this.tabs.has(this.activeTabId)) {
        this.activeTabId = [...this.tabs.keys()][0] ?? null;
      }
      this.attachActive();
      const active = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
      if (active && initialUrl?.trim() && active.url === "about:blank" && !active.localFilePath) {
        const target = sanitizePreviewUrl(initialUrl);
        active.url = target;
        await active.view.webContents.loadURL(target).catch(() => {});
      }
    }
    this.emit();
    return this.getState();
  }

  unmount(): void {
    this.detachCurrent();
    this.lastBounds = null;
    this.scheduleIdleRecycle();
  }

  setBounds(bounds: PreviewBounds): void {
    this.lastBounds = this.clampBounds(bounds);
    if (!this.attachedTabId) return;
    const entry = this.tabs.get(this.attachedTabId);
    if (entry) {
      entry.view.setBounds(this.computeBoundsForEntry(entry, this.lastBounds));
    }
    this.notifyAttached();
  }

  setViewportPreset(preset: PreviewViewportPreset, tabId?: string): PreviewTabsState {
    const entry =
      (tabId ? this.tabs.get(tabId) : null) ??
      (this.activeTabId ? this.tabs.get(this.activeTabId) : null);
    if (!entry) return this.getState();
    entry.viewportPreset = preset;
    this.applyViewportEmulation(entry, true);
    this.emit();
    return this.getState();
  }

  async navigate(url: string, tabId?: string): Promise<PreviewTabsState> {
    this.cancelIdleRecycle();
    let entry =
      (tabId ? this.tabs.get(tabId) : null) ??
      (this.activeTabId ? this.tabs.get(this.activeTabId) : null);
    if (!entry) {
      entry = this.createTabEntry(url);
      this.activeTabId = entry.tabId;
      if (this.lastBounds) this.attachActive();
    }
    this.closeTabWatcher(entry);
    const target = sanitizePreviewUrl(url);
    entry.url = target;
    await entry.view.webContents.loadURL(target).catch(() => {});
    this.emit();
    return this.getState();
  }

  async openLocalHtml(
    workspacePath: string,
    relPath: string,
    tabId?: string,
  ): Promise<PreviewTabsState> {
    const resolvedFile = resolveWorkspaceHtmlFile(workspacePath, relPath);
    let entry = tabId ? this.tabs.get(tabId) : null;
    if (!entry) {
      // Reuse existing tab showing the same file if already open
      for (const existing of this.tabs.values()) {
        if (existing.localFilePath === resolvedFile) {
          entry = existing;
          break;
        }
      }
    }
    if (!entry) {
      entry = this.createTabEntry();
    }
    this.activeTabId = entry.tabId;
    if (this.lastBounds) {
      this.attachActive();
    }

    this.closeTabWatcher(entry);
    entry.localFilePath = resolvedFile;
    entry.workspaceRoot = path.resolve(workspacePath);
    entry.title = path.basename(resolvedFile);
    const fileUrl = pathToFileURL(resolvedFile).href;
    entry.url = fileUrl;

    // Watch the containing directory (more reliable than single-file fs.watch across editors that atomic-rename)
    const dirToWatch = path.dirname(resolvedFile);
    const targetBasename = path.basename(resolvedFile).toLowerCase();
    try {
      const currentEntry = entry;
      currentEntry.watcher = fs.watch(dirToWatch, (_eventType, filename) => {
        if (filename && filename.toString().toLowerCase() !== targetBasename) {
          // Also allow CSS/JS siblings in same directory to trigger hot reload
          const ext = path.extname(filename.toString()).toLowerCase();
          if (ext !== ".css" && ext !== ".js" && ext !== ".html" && ext !== ".htm") {
            return;
          }
        }
        if (currentEntry.reloadTimer) clearTimeout(currentEntry.reloadTimer);
        currentEntry.reloadTimer = setTimeout(() => {
          currentEntry.reloadTimer = null;
          if (!currentEntry.view.webContents.isDestroyed()) {
            currentEntry.view.webContents.reload();
          }
        }, HOT_RELOAD_DEBOUNCE_MS);
      });
      currentEntry.watcher.on("error", () => {
        this.closeTabWatcher(currentEntry);
      });
    } catch {
      // Non-fatal if OS watch limit hit
    }

    await entry.view.webContents.loadURL(fileUrl).catch(() => {});
    this.emit();
    return this.getState();
  }

  /**
   * Opens either inline HTML or an allowlisted local `.html` file inside the right-side Preview
   * browser via the zero-port `agy-preview://artifact/<id>/index.html` custom protocol, with
   * automatic file hot reload and nonce-authenticated choice selection bridge.
   */
  async openPreviewHtml(input: OpenPreviewHtmlInput): Promise<PreviewTabsState> {
    const registry = this.callbacks.artifactRegistry;
    if (!registry) {
      throw new Error("Built-in preview artifact protocol is not initialized.");
    }
    const html = typeof input.html === "string" ? input.html : "";
    const rawFilePath = typeof input.filePath === "string" ? input.filePath.trim() : "";
    if (!html && !rawFilePath) {
      throw new Error("Either 'html' or 'filePath' is required to open HTML preview.");
    }

    const extraRoots = input.workspacePath ? [input.workspacePath] : [];
    const artifact = html
      ? registry.registerHtml(html, input.title)
      : registry.registerLocalFile(rawFilePath, extraRoots, input.title);

    let entry = input.tabId ? this.tabs.get(input.tabId) : null;
    if (!entry && !input.newTab) {
      for (const existing of this.tabs.values()) {
        if (existing.localFilePath === artifact.filePath || existing.url === artifact.url) {
          entry = existing;
          break;
        }
      }
    }
    if (!entry && !input.newTab && this.activeTabId) {
      const active = this.tabs.get(this.activeTabId);
      if (active && (active.url === "about:blank" || isPreviewArtifactUrl(active.url))) {
        entry = active;
      }
    }
    if (!entry) {
      entry = this.createTabEntry(artifact.url);
    }

    this.activeTabId = entry.tabId;
    if (this.lastBounds) {
      this.attachActive();
    }

    this.closeTabWatcher(entry);
    entry.localFilePath = artifact.filePath;
    entry.workspaceRoot = path.dirname(artifact.filePath);
    entry.title = artifact.title;
    entry.url = artifact.url;

    const dirToWatch = path.dirname(artifact.filePath);
    const targetBasename = path.basename(artifact.filePath).toLowerCase();
    try {
      const currentEntry = entry;
      currentEntry.watcher = fs.watch(dirToWatch, (_eventType, filename) => {
        if (filename && filename.toString().toLowerCase() !== targetBasename) {
          const ext = path.extname(filename.toString()).toLowerCase();
          if (ext !== ".css" && ext !== ".js" && ext !== ".html" && ext !== ".htm") {
            return;
          }
        }
        if (currentEntry.reloadTimer) clearTimeout(currentEntry.reloadTimer);
        currentEntry.reloadTimer = setTimeout(() => {
          currentEntry.reloadTimer = null;
          if (!currentEntry.view.webContents.isDestroyed()) {
            currentEntry.view.webContents.reload();
          }
        }, HOT_RELOAD_DEBOUNCE_MS);
      });
      currentEntry.watcher.on("error", () => {
        this.closeTabWatcher(currentEntry);
      });
    } catch {
      // Non-fatal if OS watch limit hit
    }

    await entry.view.webContents.loadURL(artifact.url).catch(() => {});
    this.emit();
    return this.getState();
  }

  async openLocalPdf(input: {
    filePath: string;
    title?: string;
    newTab?: boolean;
    extraRoots?: string[];
  }): Promise<PreviewTabsState> {
    const registry = this.callbacks.artifactRegistry;
    if (!registry) {
      throw new Error("Built-in preview artifact protocol is not initialized.");
    }
    const artifact = registry.registerLocalPdf(input.filePath, input.extraRoots ?? [], input.title);
    let entry: PreviewTabEntry | null = null;
    if (!input.newTab) {
      for (const existing of this.tabs.values()) {
        if (existing.localFilePath === artifact.filePath || existing.url === artifact.url) {
          entry = existing;
          break;
        }
      }
    }
    if (!entry && !input.newTab && this.activeTabId) {
      const active = this.tabs.get(this.activeTabId);
      if (active && (active.url === "about:blank" || isPreviewArtifactUrl(active.url))) {
        entry = active;
      }
    }
    if (!entry) {
      entry = this.createTabEntry(artifact.url);
    }
    this.activeTabId = entry.tabId;
    if (this.lastBounds) {
      this.attachActive();
    }
    this.closeTabWatcher(entry);
    entry.localFilePath = artifact.filePath;
    entry.workspaceRoot = path.dirname(artifact.filePath);
    entry.title = artifact.title;
    entry.url = artifact.url;

    await entry.view.webContents.loadURL(artifact.url).catch(() => {});
    this.emit();
    return this.getState();
  }

  goBack(tabId?: string): void {
    const entry = this.tabs.get(tabId ?? this.activeTabId ?? "");
    if (
      entry &&
      !entry.view.webContents.isDestroyed() &&
      entry.view.webContents.navigationHistory.canGoBack()
    ) {
      entry.view.webContents.navigationHistory.goBack();
    }
  }

  goForward(tabId?: string): void {
    const entry = this.tabs.get(tabId ?? this.activeTabId ?? "");
    if (
      entry &&
      !entry.view.webContents.isDestroyed() &&
      entry.view.webContents.navigationHistory.canGoForward()
    ) {
      entry.view.webContents.navigationHistory.goForward();
    }
  }

  reload(tabId?: string): void {
    const entry = this.tabs.get(tabId ?? this.activeTabId ?? "");
    if (entry && !entry.view.webContents.isDestroyed()) {
      entry.view.webContents.reload();
    }
  }

  private resolveAutomationEntry(tabId?: string): PreviewTabEntry {
    const entry =
      (tabId ? this.tabs.get(tabId) : null) ??
      (this.activeTabId ? this.tabs.get(this.activeTabId) : null);
    if (!entry) {
      throw new Error(
        "No browser tab is open yet. Call browser_open or browser_navigate with a URL first.",
      );
    }
    if (entry.view.webContents.isDestroyed()) {
      throw new Error(`Browser tab ${entry.tabId} has been closed.`);
    }
    return entry;
  }

  private async waitForWebContentsLoad(
    wc: WebContents,
    timeoutMs = DEFAULT_NAV_TIMEOUT_MS,
  ): Promise<void> {
    if (wc.isDestroyed()) return;
    const clampedTimeout = Math.min(Math.max(timeoutMs, 1000), 30_000);
    await new Promise<void>((resolve) => {
      let settled = false;
      let idleCheckTimer: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (idleCheckTimer) {
          clearTimeout(idleCheckTimer);
          idleCheckTimer = null;
        }
        wc.off("did-stop-loading", done);
        wc.off("did-finish-load", done);
        wc.off("did-fail-load", done);
        wc.off("destroyed", done);
        resolve();
      };
      const timer = setTimeout(done, clampedTimeout);
      wc.once("did-stop-loading", done);
      wc.once("did-finish-load", done);
      wc.once("did-fail-load", done);
      wc.once("destroyed", done);
      if (!wc.isLoading()) {
        // Give navigation a tick in case loadURL just initiated
        idleCheckTimer = setTimeout(() => {
          idleCheckTimer = null;
          if (!wc.isDestroyed() && !wc.isLoading()) {
            done();
          }
        }, 250);
      }
    });
    // Short settle delay so client-side SPA hydration finishes before snapshot
    await new Promise((r) => setTimeout(r, 150));
  }

  async waitForAttachment(timeoutMs = 700): Promise<boolean> {
    if (
      this.attachedTabId &&
      this.lastBounds &&
      this.lastBounds.width > 0 &&
      this.lastBounds.height > 0
    ) {
      return true;
    }
    return await new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (attached: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        const idx = this.attachmentWaiters.indexOf(finish);
        if (idx >= 0) this.attachmentWaiters.splice(idx, 1);
        resolve(attached);
      };
      const timer = setTimeout(() => finish(false), Math.max(100, timeoutMs));
      this.attachmentWaiters.push(finish);
    });
  }

  async openForAutomation(input?: {
    url?: string;
    html?: string;
    filePath?: string;
    title?: string;
    newTab?: boolean;
    timeoutMs?: number;
  }): Promise<PreviewTabState> {
    if (input?.html || input?.filePath) {
      const state = await this.openPreviewHtml({
        html: input.html,
        filePath: input.filePath,
        title: input.title,
        newTab: input.newTab,
      });
      const activeEntry = state.activeTabId ? this.tabs.get(state.activeTabId) : null;
      if (activeEntry) {
        await this.waitForWebContentsLoad(activeEntry.view.webContents, input.timeoutMs);
        this.emit();
        return this.serializeTab(activeEntry);
      }
      const first = state.tabs[0];
      if (first) return first;
      throw new Error("Failed to open HTML preview tab.");
    }
    const rawUrl = input?.url?.trim();
    const activeId = this.activeTabId;
    const shouldCreateNew = Boolean(input?.newTab) || this.tabs.size === 0 || !activeId;
    let entry: PreviewTabEntry;
    if (shouldCreateNew) {
      entry = this.createTabEntry(rawUrl);
      this.activeTabId = entry.tabId;
      if (this.lastBounds) {
        this.attachActive();
      }
      if (entry.url !== "about:blank") {
        const loadPromise = this.waitForWebContentsLoad(entry.view.webContents, input?.timeoutMs);
        await entry.view.webContents.loadURL(entry.url).catch(() => {});
        await loadPromise;
      }
    } else {
      const existing = this.tabs.get(activeId);
      entry = existing ?? this.createTabEntry(rawUrl);
      this.activeTabId = entry.tabId;
      if (this.lastBounds) {
        this.attachActive();
      }
      if (rawUrl) {
        this.closeTabWatcher(entry);
        const target = sanitizePreviewUrl(rawUrl);
        entry.url = target;
        const loadPromise = this.waitForWebContentsLoad(entry.view.webContents, input?.timeoutMs);
        await entry.view.webContents.loadURL(target).catch(() => {});
        await loadPromise;
      }
    }
    this.emit();
    return this.serializeTab(entry);
  }

  async navigateAndWait(input: {
    url: string;
    tabId?: string;
    timeoutMs?: number;
  }): Promise<PreviewTabState> {
    const target = sanitizePreviewUrl(input.url);
    if (target === "about:blank" && input.url.trim() !== "about:blank") {
      throw new Error(`Disallowed or invalid URL: ${input.url}`);
    }
    let entry =
      (input.tabId ? this.tabs.get(input.tabId) : null) ??
      (this.activeTabId ? this.tabs.get(this.activeTabId) : null);
    if (!entry) {
      entry = this.createTabEntry(target);
      this.activeTabId = entry.tabId;
      if (this.lastBounds) this.attachActive();
    } else {
      this.activeTabId = entry.tabId;
      if (this.lastBounds) this.attachActive();
      this.closeTabWatcher(entry);
      entry.url = target;
    }
    const loadPromise = this.waitForWebContentsLoad(entry.view.webContents, input.timeoutMs);
    await entry.view.webContents.loadURL(target).catch(() => {});
    await loadPromise;
    this.emit();
    return this.serializeTab(entry);
  }

  async snapshot(input?: {
    tabId?: string;
    maxTextChars?: number;
    maxElements?: number;
  }): Promise<BrowserSnapshotResult> {
    const entry = this.resolveAutomationEntry(input?.tabId);
    const wc = entry.view.webContents;
    const maxText = Math.min(
      Math.max(input?.maxTextChars ?? DEFAULT_SNAPSHOT_MAX_TEXT, 500),
      40_000,
    );
    const maxElements = Math.min(
      Math.max(input?.maxElements ?? DEFAULT_SNAPSHOT_MAX_ELEMENTS, 10),
      250,
    );

    const script = `(() => {
      const MAX_TEXT = ${maxText};
      const MAX_EL = ${maxElements};
      for (const old of document.querySelectorAll('[data-agy-ref]')) {
        old.removeAttribute('data-agy-ref');
      }
      const selector = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="tab"], [contenteditable="true"], summary';
      const nodes = Array.from(document.querySelectorAll(selector));
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      const isVisible = (el) => {
        const style = window.getComputedStyle(el);
        if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      };
      const candidates = [];
      for (const el of nodes) {
        if (!isVisible(el)) continue;
        const rect = el.getBoundingClientRect();
        const inViewport = rect.bottom >= 0 && rect.top <= vh && rect.right >= 0 && rect.left <= vw;
        candidates.push({ el, rect, inViewport });
      }
      // Prioritize elements currently in viewport so agent sees above-the-fold controls first
      candidates.sort((a, b) => Number(b.inViewport) - Number(a.inViewport));
      const elements = [];
      let idx = 0;
      for (const item of candidates) {
        if (elements.length >= MAX_EL) break;
        const el = item.el;
        const rect = item.rect;
        idx += 1;
        const ref = 'e' + idx;
        el.setAttribute('data-agy-ref', ref);
        const tag = el.tagName.toLowerCase();
        const type = typeof el.type === 'string' ? el.type : undefined;
        let labelText = '';
        if (el.id) {
          const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (lbl) labelText = (lbl.innerText || lbl.textContent || '').trim();
        }
        const rawName = (
          el.getAttribute('aria-label') ||
          labelText ||
          el.getAttribute('placeholder') ||
          el.getAttribute('title') ||
          el.getAttribute('alt') ||
          el.innerText ||
          el.textContent ||
          ''
        ).replace(/\\s+/g, ' ').trim().slice(0, 120);
        const out = {
          ref,
          tag,
          rect: {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        };
        const role = el.getAttribute('role');
        if (role) out.role = role;
        if (rawName) out.name = rawName;
        if (type && tag === 'input') out.type = type;
        if (tag === 'input' || tag === 'textarea' || tag === 'select') {
          const val = String(el.value ?? '');
          if (val) out.value = type === 'password' ? '***' : val.slice(0, 120);
        }
        const placeholder = el.getAttribute('placeholder');
        if (placeholder) out.placeholder = placeholder.slice(0, 80);
        if (tag === 'a') {
          const href = el.href || el.getAttribute('href') || '';
          if (href) out.href = href.slice(0, 240);
        }
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') out.disabled = true;
        elements.push(out);
      }
      const rawText = (document.body ? (document.body.innerText || document.body.textContent || '') : '')
        .replace(/\\n{3,}/g, '\\n\\n')
        .trim();
      const text = rawText.length > MAX_TEXT ? rawText.slice(0, MAX_TEXT) + '\\n...[truncated]' : rawText;
      return {
        viewport: {
          width: vw,
          height: vh,
          scrollX: Math.round(window.scrollX || 0),
          scrollY: Math.round(window.scrollY || 0),
          scrollHeight: Math.round(document.documentElement.scrollHeight || 0),
        },
        text,
        elements,
      };
    })()`;

    const domData = (await wc.executeJavaScript(script, true)) as {
      viewport: BrowserSnapshotResult["viewport"];
      text: string;
      elements: BrowserSnapshotElement[];
    };

    return {
      tabId: entry.tabId,
      url: wc.getURL() || entry.url,
      title: wc.getTitle() || entry.title,
      isLoading: wc.isLoading(),
      viewport: domData.viewport,
      text: domData.text,
      elements: domData.elements,
    };
  }

  async click(input: {
    ref?: string;
    selector?: string;
    x?: number;
    y?: number;
    tabId?: string;
  }): Promise<{ ok: boolean; clicked?: string; url: string; title: string }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    const wc = entry.view.webContents;

    let clickedLabel: string | undefined;
    if (input.ref || input.selector) {
      const targetSelector = input.ref
        ? `[data-agy-ref=${JSON.stringify(input.ref)}]`
        : (input.selector ?? "");
      const res = (await wc.executeJavaScript(
        `(() => {
          const el = document.querySelector(${JSON.stringify(targetSelector)});
          if (!el) return { found: false };
          el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
          if (typeof el.focus === 'function') el.focus();
          const rect = el.getBoundingClientRect();
          const label = (el.getAttribute('aria-label') || el.innerText || el.textContent || el.tagName).replace(/\\s+/g, ' ').trim().slice(0, 80);
          if (typeof el.click === 'function') {
            el.click();
          } else {
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          }
          return {
            found: true,
            label,
            cx: Math.round(rect.left + rect.width / 2),
            cy: Math.round(rect.top + rect.height / 2),
          };
        })()`,
        true,
      )) as { found: boolean; label?: string };
      if (!res.found) {
        throw new Error(
          `Element not found for ${input.ref ? `ref="${input.ref}"` : `selector="${input.selector}"`}. Call browser_snapshot again to refresh refs.`,
        );
      }
      clickedLabel = res.label;
    } else if (typeof input.x === "number" && typeof input.y === "number") {
      const x = Math.round(input.x);
      const y = Math.round(input.y);
      wc.sendInputEvent({ type: "mouseMove", x, y });
      wc.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      wc.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
      clickedLabel = `(${x}, ${y})`;
    } else {
      throw new Error("Provide ref, selector, or both x and y coordinates to browser_click.");
    }

    await new Promise((r) => setTimeout(r, 200));
    if (!wc.isDestroyed() && wc.isLoading()) {
      await this.waitForWebContentsLoad(wc, 6_000);
    }
    this.emit();
    return {
      ok: true,
      clicked: clickedLabel,
      url: wc.isDestroyed() ? entry.url : wc.getURL() || entry.url,
      title: wc.isDestroyed() ? entry.title : wc.getTitle() || entry.title,
    };
  }

  async typeText(input: {
    ref?: string;
    selector?: string;
    text: string;
    clear?: boolean;
    submit?: boolean;
    tabId?: string;
  }): Promise<{ ok: boolean; url: string; title: string }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    const wc = entry.view.webContents;
    const clear = input.clear !== false;
    const targetSelector = input.ref
      ? `[data-agy-ref=${JSON.stringify(input.ref)}]`
      : input.selector
        ? input.selector
        : null;

    const res = (await wc.executeJavaScript(
      `(() => {
        const el = ${targetSelector ? `document.querySelector(${JSON.stringify(targetSelector)})` : "document.activeElement"};
        if (!el || el === document.body) return { found: false };
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
        if (typeof el.focus === 'function') el.focus();
        const tag = el.tagName ? el.tagName.toLowerCase() : '';
        const text = ${JSON.stringify(input.text)};
        const shouldClear = ${JSON.stringify(clear)};
        if (tag === 'input' || tag === 'textarea') {
          const proto = tag === 'textarea' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          const nextVal = shouldClear ? text : String(el.value ?? '') + text;
          if (desc && typeof desc.set === 'function') {
            desc.set.call(el, nextVal);
          } else {
            el.value = nextVal;
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { found: true };
        }
        if (tag === 'select') {
          el.value = text;
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { found: true };
        }
        if (el.isContentEditable) {
          el.textContent = shouldClear ? text : (el.textContent || '') + text;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return { found: true };
        }
        return { found: false, reason: 'Target element is not editable (' + tag + ')' };
      })()`,
      true,
    )) as { found: boolean; reason?: string };

    if (!res.found) {
      throw new Error(
        res.reason ??
          `Editable element not found for ${input.ref ? `ref="${input.ref}"` : input.selector ? `selector="${input.selector}"` : "focused element"}.`,
      );
    }

    if (input.submit) {
      wc.sendInputEvent({ type: "keyDown", keyCode: "Return" });
      wc.sendInputEvent({ type: "char", keyCode: "\r" });
      wc.sendInputEvent({ type: "keyUp", keyCode: "Return" });
      await new Promise((r) => setTimeout(r, 250));
      if (!wc.isDestroyed() && wc.isLoading()) {
        await this.waitForWebContentsLoad(wc, 8_000);
      }
    }

    this.emit();
    return {
      ok: true,
      url: wc.isDestroyed() ? entry.url : wc.getURL() || entry.url,
      title: wc.isDestroyed() ? entry.title : wc.getTitle() || entry.title,
    };
  }

  async pressKey(input: {
    key: string;
    tabId?: string;
  }): Promise<{ ok: boolean; url: string; title: string }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    const wc = entry.view.webContents;
    const keyMap: Record<string, string> = {
      Enter: "Return",
      Esc: "Escape",
      ArrowUp: "Up",
      ArrowDown: "Down",
      ArrowLeft: "Left",
      ArrowRight: "Right",
      " ": "Space",
    };
    const keyCode = keyMap[input.key] ?? input.key;
    wc.sendInputEvent({ type: "keyDown", keyCode });
    if (keyCode === "Return") {
      wc.sendInputEvent({ type: "char", keyCode: "\r" });
    } else if (input.key.length === 1) {
      wc.sendInputEvent({ type: "char", keyCode: input.key });
    }
    wc.sendInputEvent({ type: "keyUp", keyCode });
    await new Promise((r) => setTimeout(r, 200));
    if (!wc.isDestroyed() && wc.isLoading()) {
      await this.waitForWebContentsLoad(wc, 6_000);
    }
    this.emit();
    return {
      ok: true,
      url: wc.isDestroyed() ? entry.url : wc.getURL() || entry.url,
      title: wc.isDestroyed() ? entry.title : wc.getTitle() || entry.title,
    };
  }

  async scroll(input: {
    deltaY?: number;
    deltaX?: number;
    selector?: string;
    tabId?: string;
  }): Promise<{ ok: boolean; scrollX: number; scrollY: number; scrollHeight: number }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    const wc = entry.view.webContents;
    const dy = Math.round(input.deltaY ?? 500);
    const dx = Math.round(input.deltaX ?? 0);
    const selectorExpr = input.selector
      ? `document.querySelector(${JSON.stringify(input.selector)})`
      : "null";
    const result = (await wc.executeJavaScript(
      `(() => {
        const container = ${selectorExpr};
        if (container) {
          container.scrollBy(${dx}, ${dy});
          return {
            ok: true,
            scrollX: Math.round(container.scrollLeft || 0),
            scrollY: Math.round(container.scrollTop || 0),
            scrollHeight: Math.round(container.scrollHeight || 0),
          };
        }
        window.scrollBy(${dx}, ${dy});
        return {
          ok: true,
          scrollX: Math.round(window.scrollX || 0),
          scrollY: Math.round(window.scrollY || 0),
          scrollHeight: Math.round(document.documentElement.scrollHeight || 0),
        };
      })()`,
      true,
    )) as { ok: boolean; scrollX: number; scrollY: number; scrollHeight: number };
    return result;
  }

  async waitFor(input: {
    text?: string;
    selector?: string;
    urlIncludes?: string;
    timeoutMs?: number;
    tabId?: string;
  }): Promise<{ ok: boolean; matched: boolean; url: string; title: string }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    const wc = entry.view.webContents;
    const timeoutMs = Math.min(Math.max(input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS, 250), 30_000);
    const deadline = Date.now() + timeoutMs;

    while (Date.now() <= deadline) {
      if (wc.isDestroyed()) {
        throw new Error("Browser tab closed while waiting.");
      }
      const currentUrl = wc.getURL() || entry.url;
      const urlOk = !input.urlIncludes || currentUrl.includes(input.urlIncludes);
      if (urlOk) {
        const domOk = (await wc.executeJavaScript(
          `(() => {
            const wantText = ${JSON.stringify(input.text ?? null)};
            const wantSel = ${JSON.stringify(input.selector ?? null)};
            if (wantSel && !document.querySelector(wantSel)) return false;
            if (wantText) {
              const bodyText = document.body ? (document.body.innerText || document.body.textContent || '') : '';
              if (!bodyText.includes(wantText)) return false;
            }
            return true;
          })()`,
          true,
        )) as boolean;
        if (domOk) {
          return {
            ok: true,
            matched: true,
            url: currentUrl,
            title: wc.getTitle() || entry.title,
          };
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    return {
      ok: false,
      matched: false,
      url: wc.getURL() || entry.url,
      title: wc.getTitle() || entry.title,
    };
  }

  async screenshot(input?: { tabId?: string }): Promise<BrowserScreenshotResult> {
    const entry = this.resolveAutomationEntry(input?.tabId);
    if (entry.tabId !== this.activeTabId) {
      this.activateTab(entry.tabId);
    }
    const wasAttached = Boolean(
      this.attachedTabId === entry.tabId &&
        this.lastBounds &&
        this.lastBounds.width > 0 &&
        this.lastBounds.height > 0,
    );
    if (!wasAttached) {
      await this.waitForAttachment(700);
      await new Promise((r) => setTimeout(r, 150));
    }
    const wc = entry.view.webContents;
    if (wc.isDestroyed()) {
      throw new Error(`Browser tab ${entry.tabId} was closed before screenshot completed.`);
    }
    const image = await wc.capturePage();
    if (image.isEmpty()) {
      throw new Error(
        "Unable to capture screenshot because the Preview panel has no visible pixels yet. Ensure the AGY Desktop window is visible and open.",
      );
    }
    const size = image.getSize();
    return {
      tabId: entry.tabId,
      url: wc.getURL() || entry.url,
      title: wc.getTitle() || entry.title,
      mimeType: "image/png",
      dataBase64: image.toPNG().toString("base64"),
      width: size.width,
      height: size.height,
    };
  }

  async evaluate(input: {
    expression: string;
    tabId?: string;
  }): Promise<{ value: unknown; truncated?: boolean }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    const wc = entry.view.webContents;
    const source = input.expression.trim().replace(/;+\s*$/, "");
    // Support both single expressions (e.g. `document.title`) and multi-statement/async bodies
    const wrapped = `(async () => {
      const __src = ${JSON.stringify(source)};
      const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
      try {
        return await new AsyncFn("return (" + __src + ");")();
      } catch (syntaxErr) {
        if (!(syntaxErr instanceof SyntaxError)) throw syntaxErr;
        return await new AsyncFn(__src)();
      }
    })()`;
    let evalTimer: ReturnType<typeof setTimeout> | null = null;
    const raw = await Promise.race([
      wc.executeJavaScript(wrapped, true),
      new Promise<never>((_resolve, reject) => {
        evalTimer = setTimeout(() => {
          reject(new Error("browser_evaluate timed out after 15s"));
        }, 15_000);
      }),
    ]).finally(() => {
      if (evalTimer) clearTimeout(evalTimer);
    });
    let serialized: string;
    try {
      serialized = JSON.stringify(raw);
    } catch {
      serialized = JSON.stringify(String(raw));
    }
    if (serialized === undefined) {
      return { value: null };
    }
    if (serialized.length > EVAL_RESULT_MAX_CHARS) {
      return {
        value: `${serialized.slice(0, EVAL_RESULT_MAX_CHARS)}...[truncated]`,
        truncated: true,
      };
    }
    return { value: JSON.parse(serialized) as unknown };
  }

  getConsoleEntries(tabId?: string): PreviewConsoleEntry[] {
    const entry =
      (tabId ? this.tabs.get(tabId) : undefined) ??
      (this.activeTabId ? this.tabs.get(this.activeTabId) : undefined);
    return entry ? [...entry.consoleEntries] : [];
  }

  clearConsoleEntries(tabId?: string): void {
    const entry =
      (tabId ? this.tabs.get(tabId) : undefined) ??
      (this.activeTabId ? this.tabs.get(this.activeTabId) : undefined);
    if (!entry) return;
    entry.consoleEntries = [];
    this.emit();
  }

  async setElementPicker(enabled: boolean, tabId?: string): Promise<{ active: boolean }> {
    const entry =
      (tabId ? this.tabs.get(tabId) : undefined) ??
      (this.activeTabId ? this.tabs.get(this.activeTabId) : undefined);
    if (!entry || entry.view.webContents.isDestroyed()) {
      return { active: false };
    }
    const wc = entry.view.webContents;
    if (!enabled) {
      entry.pickerActive = false;
      entry.pickerNonce = null;
      await wc
        .executeJavaScript("window.__agyPickerCleanup && window.__agyPickerCleanup();", true)
        .catch(() => {});
      this.emit();
      return { active: false };
    }

    const nonce = crypto.randomBytes(12).toString("hex");
    entry.pickerActive = true;
    entry.pickerNonce = nonce;
    const prefix = `${PICKER_CONSOLE_PREFIX}${nonce}:`;

    const injectScript = `(() => {
      if (typeof window.__agyPickerCleanup === "function") {
        window.__agyPickerCleanup();
      }
      const PREFIX = ${JSON.stringify(prefix)};
      const box = document.createElement("div");
      box.id = "__agy_picker_box";
      box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #3b82f6;background:rgba(59,130,246,0.12);border-radius:4px;transition:all 40ms ease;display:none;";
      const tip = document.createElement("div");
      tip.id = "__agy_picker_tip";
      tip.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;background:#111827;color:#f9fafb;font:11px/1.3 monospace;padding:2px 6px;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,0.35);display:none;white-space:nowrap;";
      document.documentElement.appendChild(box);
      document.documentElement.appendChild(tip);

      const cssEscape = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, "\\\\$&"));
      const buildSelector = (el) => {
        if (!el || el.nodeType !== 1) return "";
        if (el.id) return "#" + cssEscape(el.id);
        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1 && parts.length < 5) {
          let part = cur.tagName.toLowerCase();
          const cls = typeof cur.className === "string"
            ? cur.className.trim().split(/\\s+/).filter((c) => c && !c.startsWith("__agy_")).slice(0, 2)
            : [];
          if (cls.length > 0) part += "." + cls.map(cssEscape).join(".");
          const parent = cur.parentElement;
          if (parent) {
            const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
            if (sameTag.length > 1) {
              part += ":nth-of-type(" + (sameTag.indexOf(cur) + 1) + ")";
            }
          }
          parts.unshift(part);
          if (cur.id) break;
          cur = parent;
        }
        return parts.join(" > ");
      };

      const cleanup = () => {
        document.removeEventListener("mousemove", onMove, true);
        document.removeEventListener("click", onClick, true);
        document.removeEventListener("keydown", onKey, true);
        box.remove();
        tip.remove();
        delete window.__agyPickerCleanup;
      };

      const onMove = (e) => {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el || el === box || el === tip) return;
        const r = el.getBoundingClientRect();
        box.style.display = "block";
        box.style.left = r.left + "px";
        box.style.top = r.top + "px";
        box.style.width = r.width + "px";
        box.style.height = r.height + "px";
        const tag = el.tagName.toLowerCase();
        const idPart = el.id ? "#" + el.id : "";
        const clsPart = typeof el.className === "string" && el.className.trim()
          ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".")
          : "";
        tip.textContent = tag + idPart + clsPart + " (" + Math.round(r.width) + "x" + Math.round(r.height) + ")";
        tip.style.display = "block";
        tip.style.left = Math.max(4, Math.min(window.innerWidth - 220, r.left)) + "px";
        tip.style.top = Math.max(4, r.top > 26 ? r.top - 24 : r.bottom + 4) + "px";
      };

      const onClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el || el === box || el === tip) return;
        const r = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        const classes = typeof el.className === "string"
          ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 12)
          : [];
        const payload = {
          selector: buildSelector(el),
          tag: el.tagName.toLowerCase(),
          id: el.id || undefined,
          classes,
          text: (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 240),
          rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
          styles: {
            display: cs.display,
            color: cs.color,
            backgroundColor: cs.backgroundColor,
            fontSize: cs.fontSize,
            padding: cs.padding,
            margin: cs.margin,
          },
          outerHtmlSnippet: (el.outerHTML || "").slice(0, 600),
        };
        cleanup();
        console.debug(PREFIX + JSON.stringify(payload));
      };

      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          cleanup();
          console.debug(PREFIX + "CANCEL");
        }
      };

      window.__agyPickerCleanup = cleanup;
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("click", onClick, true);
      document.addEventListener("keydown", onKey, true);
    })()`;

    try {
      await wc.executeJavaScript(injectScript, true);
      this.emit();
      return { active: true };
    } catch {
      entry.pickerActive = false;
      entry.pickerNonce = null;
      this.emit();
      return { active: false };
    }
  }

  destroy(): void {
    this.cancelIdleRecycle();
    const waiters = this.attachmentWaiters.splice(0);
    for (const resolve of waiters) resolve(false);
    this.unmount();
    for (const entry of this.tabs.values()) {
      this.closeTabWatcher(entry);
      try {
        if (!entry.view.webContents.isDestroyed()) {
          entry.view.webContents.close();
        }
      } catch {
        // ignore
      }
    }
    this.tabs.clear();
    this.activeTabId = null;
  }
}
