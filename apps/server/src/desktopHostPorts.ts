import type {
  AutostartStatus,
  ComputerUsePolicyState,
  DaemonStatus,
  LauncherAction,
  LauncherStatus,
  LocalAppInfo,
  OpenPreviewHtmlInput,
  PreviewBounds,
  PreviewConsoleEntry,
  PreviewTabState,
  PreviewTabsState,
  PreviewViewportPreset,
  PrismPalette,
  Session,
  ThemeMode,
  TranscriptBlock,
} from "@agy-desktop/shared";
import type { HostWindowLike } from "./hostPlatform.ts";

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

export interface DesktopPreviewBrowserControllerPort {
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

export interface DesktopPreviewManagerPort extends DesktopPreviewBrowserControllerPort {
  createTab(initialUrl?: string): Promise<PreviewTabsState>;
  activateTab(tabId: string): PreviewTabsState;
  mount(bounds: PreviewBounds, initialUrl?: string): Promise<PreviewTabsState>;
  unmount(): void;
  setBounds(bounds: PreviewBounds): void;
  setViewportPreset(preset: PreviewViewportPreset, tabId?: string): PreviewTabsState;
  navigate(url: string, tabId?: string): Promise<PreviewTabsState>;
  openLocalHtml(workspacePath: string, relPath: string, tabId?: string): Promise<PreviewTabsState>;
  openPreviewHtml(input: OpenPreviewHtmlInput): Promise<PreviewTabsState>;
  openLocalPdf(input: {
    filePath: string;
    title?: string;
    newTab?: boolean;
    extraRoots?: string[];
  }): Promise<PreviewTabsState>;
  getConsoleEntries(tabId?: string): PreviewConsoleEntry[];
  clearConsoleEntries(tabId?: string): void;
  setElementPicker(enabled: boolean, tabId?: string): Promise<{ active: boolean }>;
}

export interface DesktopLauncherPort {
  getStatus(): LauncherStatus;
  registerShortcut(rawAccelerator: string | undefined): LauncherStatus;
  toggle(): void;
  show(): void;
  hide(): void;
  execute(action: LauncherAction): void;
  destroy?(): void;
}

export interface DesktopLocalAppsPort {
  listApps(forceRefresh?: boolean): LocalAppInfo[];
  openWorkspace(appId: string, workspacePath: string): Promise<void>;
  launchApp(appId: string): Promise<void>;
}

export interface DesktopPowerPort {
  apply(opts: { keepAwake: boolean; preventScreenSleep: boolean }): void;
  dispose?(): void;
}

export interface DesktopAutostartPort {
  getStatus(): AutostartStatus;
  setConfig(input: { enabled: boolean; headless?: boolean }): AutostartStatus;
}

export interface DesktopDaemonRuntimePort {
  isDaemonModeActive(): boolean;
  shouldPreventQuitOnAllWindowsClosed(isForceQuitting: boolean): boolean;
  enterDaemonMode(): Promise<DaemonStatus>;
  wakeMainWindow(): Promise<void>;
  getStatus(): DaemonStatus;
}

export interface DesktopRemoteTargetSummary {
  mode: "local" | "remote";
  baseUrl?: string;
  label?: string;
  deviceId?: string;
  deviceName?: string;
  connected?: boolean;
  lastError?: string | null;
}

export interface DesktopRemoteProxyPort {
  getTarget(): DesktopRemoteTargetSummary;
  pair(input: {
    baseUrl: string;
    code: string;
    deviceName?: string;
  }): Promise<{ baseUrl: string; label: string }>;
  switchLocal(): void;
  checkStatus(): Promise<{ ok: boolean; status: number }>;
  invoke(rawReq: unknown): Promise<unknown>;
  startSse(): void;
  stopSse(): void;
  dispose(): void;
}

export interface DesktopComputerOverlayPort {
  update(
    policy: ComputerUsePolicyState,
    options?: { lastActionLabel?: string | null; shortcutLabel?: string },
  ): void;
  hideAndDispose(): void;
}

export type DesktopComputerOverlayFactory = (hooks: {
  onEmergencyStop: () => void;
  onLeaseExpired: () => void;
}) => DesktopComputerOverlayPort;

export type DesktopWindowThemeApplier = (
  win: HostWindowLike | null,
  theme: ThemeMode,
  prismPalette?: PrismPalette,
) => void;

export type DesktopSessionBinaryExporter = (
  session: Session,
  blocks: readonly TranscriptBlock[],
  format: "pdf" | "png",
  outputPath: string,
) => Promise<void>;
