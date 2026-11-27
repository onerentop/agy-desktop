import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PreviewBounds, PreviewTabState, PreviewTabsState } from "@agy-desktop/shared";
import { type BrowserWindow, shell, WebContentsView } from "electron";

const TITLEBAR_HEIGHT = 46;
const HOT_RELOAD_DEBOUNCE_MS = 250;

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
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  }
  const rel = path.relative(rootReal, targetReal);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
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
export class PreviewViewManager {
  private readonly tabs = new Map<string, PreviewTabEntry>();
  private activeTabId: string | null = null;
  private attachedTabId: string | null = null;
  private lastBounds: PreviewBounds | null = null;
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

  private attachActive(): void {
    const win = this.getWindow();
    if (!win || !this.activeTabId || !this.lastBounds) return;
    if (this.attachedTabId === this.activeTabId) {
      const current = this.tabs.get(this.activeTabId);
      current?.view.setBounds(this.clampBounds(this.lastBounds));
      return;
    }
    this.detachCurrent();
    const next = this.tabs.get(this.activeTabId);
    if (!next) return;
    win.contentView.addChildView(next.view);
    next.view.setBounds(this.clampBounds(this.lastBounds));
    this.attachedTabId = next.tabId;
  }

  private createTabEntry(initialUrl?: string): PreviewTabEntry {
    const tabId = crypto.randomUUID();
    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    view.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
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
    view.webContents.on("will-navigate", (ev, targetUrl) => {
      if (!isAllowedPreviewNavigation(targetUrl, entry.workspaceRoot)) {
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

  destroy(): void {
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
