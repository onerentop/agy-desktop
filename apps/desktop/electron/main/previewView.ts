import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PreviewBounds, PreviewTabState, PreviewTabsState } from "@agy-desktop/shared";
import { type BrowserWindow, type WebContents, WebContentsView } from "electron";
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
  "fd00:ec2::254",
  "[fd00:ec2::254]",
]);

export function sanitizePreviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "about:blank";
  if (trimmed === "about:blank") return "about:blank";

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
      const hostLower = parsed.hostname.toLowerCase().replace(/\.$/, "");
      if (BLOCKED_PREVIEW_HOSTS.has(hostLower)) {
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
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return true;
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

interface PreviewTabEntry {
  tabId: string;
  view: WebContentsView;
  url: string;
  title: string;
  localFilePath: string | null;
  workspaceRoot: string | null;
  watcher: fs.FSWatcher | null;
  reloadTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * Multi-tab WebContentsView manager for the right-side Preview Tab, with workspace local HTML
 * preview and 250ms debounced hot reload.
 */
export class PreviewViewManager implements PreviewBrowserController {
  private readonly tabs = new Map<string, PreviewTabEntry>();
  private activeTabId: string | null = null;
  private attachedTabId: string | null = null;
  private lastBounds: PreviewBounds | null = null;
  private attachmentWaiters: Array<(attached: boolean) => void> = [];
  private readonly getWindow: () => BrowserWindow | null;
  private readonly onState: (state: PreviewTabsState) => void;

  constructor(getWindow: () => BrowserWindow | null, onState: (state: PreviewTabsState) => void) {
    this.getWindow = getWindow;
    this.onState = onState;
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
    };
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
      current?.view.setBounds(this.clampBounds(this.lastBounds));
      this.notifyAttached();
      return;
    }
    this.detachCurrent();
    const next = this.tabs.get(this.activeTabId);
    if (!next) return;
    win.contentView.addChildView(next.view);
    next.view.setBounds(this.clampBounds(this.lastBounds));
    this.attachedTabId = next.tabId;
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
    view.webContents.on("did-navigate", (_ev, url) => {
      entry.url = url;
      if (entry.localFilePath !== null && !url.startsWith("file://")) {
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
  }

  setBounds(bounds: PreviewBounds): void {
    this.lastBounds = this.clampBounds(bounds);
    if (!this.attachedTabId) return;
    const entry = this.tabs.get(this.attachedTabId);
    entry?.view.setBounds(this.lastBounds);
    this.notifyAttached();
  }

  async navigate(url: string, tabId?: string): Promise<PreviewTabsState> {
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
    newTab?: boolean;
    timeoutMs?: number;
  }): Promise<PreviewTabState> {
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

  destroy(): void {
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
