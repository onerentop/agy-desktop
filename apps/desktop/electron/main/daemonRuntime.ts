import type { AutostartStatus, DaemonStatus } from "@agy-desktop/shared";

export interface DaemonRuntimeHooks {
  hasLiveMainWindow: () => boolean;
  destroyMainWindowForDaemon: () => Promise<void> | void;
  ensureMainWindowVisible: () => Promise<void> | void;
  getRelayConnected: () => boolean;
  getLanRunning: () => boolean;
  getActiveSessionCount: () => number;
  getAutostartStatus: () => AutostartStatus;
  onStateChanged?: (daemonModeActive: boolean) => void;
}

/**
 * Coordinates Headless Daemon lifecycle independently of any BrowserWindow instance:
 * - Tracks whether the process started headless (`--headless` / `--daemon`) or transitioned
 *   into low-memory windowless daemon mode (`closeBehavior === "daemon"`).
 * - Destroys Renderer & Preview WebContentsViews when entering daemon mode to reclaim RAM
 *   while keeping host-core, AgentBridge, Scheduler, LAN WebUI, Relay, and IM Bots alive 24/7.
 * - Prevents `window-all-closed` from terminating the process on Windows/Linux during daemon mode.
 * - Rebuilds and focuses the Main Window on demand via Tray click, macOS activate, or second-instance.
 */
export class DaemonRuntimeController {
  private readonly startedAt = Date.now();
  private readonly startedHeadless: boolean;
  private daemonModeActive: boolean;
  private readonly hooks: DaemonRuntimeHooks;

  constructor(options: { startedHeadless: boolean; hooks: DaemonRuntimeHooks }) {
    this.startedHeadless = options.startedHeadless;
    this.daemonModeActive = options.startedHeadless;
    this.hooks = options.hooks;
  }

  isDaemonModeActive(): boolean {
    return this.daemonModeActive;
  }

  shouldPreventQuitOnAllWindowsClosed(isForceQuitting: boolean): boolean {
    if (isForceQuitting) return false;
    return this.daemonModeActive;
  }

  async enterDaemonMode(): Promise<DaemonStatus> {
    this.daemonModeActive = true;
    await this.hooks.destroyMainWindowForDaemon();
    this.hooks.onStateChanged?.(true);
    return this.getStatus();
  }

  async wakeMainWindow(): Promise<void> {
    this.daemonModeActive = false;
    await this.hooks.ensureMainWindowVisible();
    this.hooks.onStateChanged?.(false);
  }

  getStatus(): DaemonStatus {
    return {
      daemonModeActive: this.daemonModeActive,
      startedHeadless: this.startedHeadless,
      windowActive: this.hooks.hasLiveMainWindow(),
      relayConnected: this.hooks.getRelayConnected(),
      lanRunning: this.hooks.getLanRunning(),
      activeSessions: this.hooks.getActiveSessionCount(),
      uptimeSec: Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)),
      autostart: this.hooks.getAutostartStatus(),
    };
  }
}
