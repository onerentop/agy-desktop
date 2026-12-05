import path from "node:path";
import { pathToFileURL } from "node:url";
import type {
  BrowserScreenshotResult,
  BrowserSnapshotElement,
  BrowserSnapshotResult,
  DesktopPreviewBrowserControllerPort as PreviewBrowserController,
} from "@agy-desktop/server/desktopHostPorts";
import { isWithinRoot } from "@agy-desktop/server/securityPolicy";
import type {
  OpenPreviewHtmlInput,
  PreviewBounds,
  PreviewConsoleEntry,
  PreviewTabState,
  PreviewTabsState,
  PreviewViewportPreset,
} from "@agy-desktop/shared";
import type { BrowserWindow } from "electron";
import {
  clickInWebContents,
  evaluateInWebContents,
  pressKeyInWebContents,
  scrollWebContents,
  snapshotWebContents,
  typeTextInWebContents,
  waitForInWebContents,
  waitForWebContentsLoad,
} from "./preview/automationController.ts";
import { toggleElementPicker } from "./preview/elementPicker.ts";
import {
  closeTabWatcher,
  createPreviewTabEntry,
  destroyTabEntry,
  startTabFileWatcher,
} from "./preview/tabLifecycle.ts";
import type { PreviewTabEntry, PreviewViewCallbacks } from "./preview/types.ts";
import {
  isAllowedPreviewNavigation,
  isBlockedPreviewHost,
  resolveWorkspaceHtmlFile,
  sanitizePreviewUrl,
} from "./preview/urlAndNavigationPolicy.ts";
import {
  applyViewportEmulation,
  clampPreviewBounds,
  computeBoundsForEntry,
  serializePreviewTab,
} from "./preview/viewportAndBounds.ts";
import { isPreviewArtifactUrl } from "./previewArtifactProtocol.ts";

export {
  type BrowserScreenshotResult,
  type BrowserSnapshotElement,
  type BrowserSnapshotResult,
  isAllowedPreviewNavigation,
  isBlockedPreviewHost,
  isWithinRoot,
  type PreviewBrowserController,
  type PreviewViewCallbacks,
  resolveWorkspaceHtmlFile,
  sanitizePreviewUrl,
};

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
        destroyTabEntry(entry);
      }
      this.tabs.clear();
      this.activeTabId = null;
      this.emit();
    }, PreviewViewManager.IDLE_RECYCLE_MS);
    this.idleRecycleTimer.unref?.();
  }

  getState(): PreviewTabsState {
    return {
      activeTabId: this.activeTabId,
      tabs: [...this.tabs.values()].map((entry) => serializePreviewTab(entry)),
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
        current.view.setBounds(computeBoundsForEntry(current, this.lastBounds));
      }
      this.notifyAttached();
      return;
    }
    this.detachCurrent();
    const next = this.tabs.get(this.activeTabId);
    if (!next) return;
    win.contentView.addChildView(next.view);
    next.view.setBounds(computeBoundsForEntry(next, this.lastBounds));
    this.attachedTabId = next.tabId;
    applyViewportEmulation(next, this.lastBounds, this.attachedTabId, false);
    this.notifyAttached();
  }

  private createTabEntry(initialUrl?: string): PreviewTabEntry {
    const entry = createPreviewTabEntry(
      {
        getTabCount: () => this.tabs.size,
        openNewTab: (url) => {
          void this.createTab(url);
        },
        emit: () => this.emit(),
        applyEmulation: (target) => {
          applyViewportEmulation(target, this.lastBounds, this.attachedTabId, false);
        },
        callbacks: this.callbacks,
      },
      initialUrl,
    );
    this.tabs.set(entry.tabId, entry);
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
    destroyTabEntry(entry);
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
    this.lastBounds = clampPreviewBounds(bounds);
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
    this.lastBounds = clampPreviewBounds(bounds);
    if (!this.attachedTabId) return;
    const entry = this.tabs.get(this.attachedTabId);
    if (entry) {
      entry.view.setBounds(computeBoundsForEntry(entry, this.lastBounds));
    }
    this.notifyAttached();
  }

  setViewportPreset(preset: PreviewViewportPreset, tabId?: string): PreviewTabsState {
    const entry =
      (tabId ? this.tabs.get(tabId) : null) ??
      (this.activeTabId ? this.tabs.get(this.activeTabId) : null);
    if (!entry) return this.getState();
    entry.viewportPreset = preset;
    applyViewportEmulation(entry, this.lastBounds, this.attachedTabId, true);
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
    closeTabWatcher(entry);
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

    closeTabWatcher(entry);
    entry.localFilePath = resolvedFile;
    entry.workspaceRoot = path.resolve(workspacePath);
    entry.title = path.basename(resolvedFile);
    const fileUrl = pathToFileURL(resolvedFile).href;
    entry.url = fileUrl;

    startTabFileWatcher(entry, resolvedFile);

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

    closeTabWatcher(entry);
    entry.localFilePath = artifact.filePath;
    entry.workspaceRoot = path.dirname(artifact.filePath);
    entry.title = artifact.title;
    entry.url = artifact.url;

    startTabFileWatcher(entry, artifact.filePath);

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
    closeTabWatcher(entry);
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
        await waitForWebContentsLoad(activeEntry.view.webContents, input.timeoutMs);
        this.emit();
        return serializePreviewTab(activeEntry);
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
        const loadPromise = waitForWebContentsLoad(entry.view.webContents, input?.timeoutMs);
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
        closeTabWatcher(entry);
        const target = sanitizePreviewUrl(rawUrl);
        entry.url = target;
        const loadPromise = waitForWebContentsLoad(entry.view.webContents, input?.timeoutMs);
        await entry.view.webContents.loadURL(target).catch(() => {});
        await loadPromise;
      }
    }
    this.emit();
    return serializePreviewTab(entry);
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
      closeTabWatcher(entry);
      entry.url = target;
    }
    const loadPromise = waitForWebContentsLoad(entry.view.webContents, input.timeoutMs);
    await entry.view.webContents.loadURL(target).catch(() => {});
    await loadPromise;
    this.emit();
    return serializePreviewTab(entry);
  }

  async snapshot(input?: {
    tabId?: string;
    maxTextChars?: number;
    maxElements?: number;
  }): Promise<BrowserSnapshotResult> {
    const entry = this.resolveAutomationEntry(input?.tabId);
    return snapshotWebContents(entry, input);
  }

  async click(input: {
    ref?: string;
    selector?: string;
    x?: number;
    y?: number;
    tabId?: string;
  }): Promise<{ ok: boolean; clicked?: string; url: string; title: string }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    return clickInWebContents(entry, input, () => this.emit());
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
    return typeTextInWebContents(entry, input, () => this.emit());
  }

  async pressKey(input: {
    key: string;
    tabId?: string;
  }): Promise<{ ok: boolean; url: string; title: string }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    return pressKeyInWebContents(entry, input, () => this.emit());
  }

  async scroll(input: {
    deltaY?: number;
    deltaX?: number;
    selector?: string;
    tabId?: string;
  }): Promise<{ ok: boolean; scrollX: number; scrollY: number; scrollHeight: number }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    return scrollWebContents(entry, input);
  }

  async waitFor(input: {
    text?: string;
    selector?: string;
    urlIncludes?: string;
    timeoutMs?: number;
    tabId?: string;
  }): Promise<{ ok: boolean; matched: boolean; url: string; title: string }> {
    const entry = this.resolveAutomationEntry(input.tabId);
    return waitForInWebContents(entry, input);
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
    return evaluateInWebContents(entry, input.expression);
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
    return toggleElementPicker(entry, enabled, () => this.emit());
  }

  destroy(): void {
    this.cancelIdleRecycle();
    const waiters = this.attachmentWaiters.splice(0);
    for (const resolve of waiters) resolve(false);
    this.unmount();
    for (const entry of this.tabs.values()) {
      destroyTabEntry(entry);
    }
    this.tabs.clear();
    this.activeTabId = null;
  }
}
