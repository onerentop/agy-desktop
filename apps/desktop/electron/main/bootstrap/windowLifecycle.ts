import type {
  AcpNormalizedEvent,
  CloseBehavior,
  PrismPalette,
  WindowBounds,
} from "@agy-desktop/shared";
import { app, type BrowserWindow } from "electron";
import { DaemonRuntimeController } from "../daemonRuntime.ts";
import { applyTaskbarUnreadBadge } from "../taskbarBadge.ts";
import { createMainWindow } from "../window.ts";
import type { MainRuntimeState } from "./runtimeState.ts";

// Coalesce high-frequency streaming text/thinking deltas per 16ms frame (~60fps) while
// flushing immediately before any non-delta or different-session event to preserve strict ordering.
const DELTA_COALESCE_WINDOW_MS = 16;

type CoalesceableDeltaEvent = Extract<
  AcpNormalizedEvent,
  { type: "text_delta" | "thinking_delta" }
>;

export function showAndFocusMainWindow(state: MainRuntimeState): void {
  if (!state.mainWindow || state.mainWindow.isDestroyed()) {
    if (state.daemonRuntimeInstance) {
      void state.daemonRuntimeInstance.wakeMainWindow().catch(() => {});
    } else if (state.wakeMainWindowFn) {
      void state.wakeMainWindowFn().catch(() => {});
    }
    return;
  }
  if (state.mainWindow.isMinimized()) state.mainWindow.restore();
  state.mainWindow.show();
  state.mainWindow.focus();
}

export function createEventEmitter(state: MainRuntimeState): (event: AcpNormalizedEvent) => void {
  let pendingDelta: CoalesceableDeltaEvent | null = null;
  let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null;

  const dispatchEventNow = (event: AcpNormalizedEvent) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send("agent:event", event);
    }
    state.lanWebUiServer?.broadcastEvent(event);
    state.lanWebUiServer?.broadcastControlPlaneEvent("agent:event", event);
  };

  const flushPendingDelta = () => {
    if (deltaFlushTimer) {
      clearTimeout(deltaFlushTimer);
      deltaFlushTimer = null;
    }
    if (pendingDelta) {
      const toSend = pendingDelta;
      pendingDelta = null;
      dispatchEventNow(toSend);
    }
  };

  return (event: AcpNormalizedEvent) => {
    if (event.type === "text_delta" || event.type === "thinking_delta") {
      if (
        pendingDelta &&
        pendingDelta.type === event.type &&
        pendingDelta.sessionId === event.sessionId &&
        pendingDelta.turnId === event.turnId
      ) {
        pendingDelta = { ...pendingDelta, delta: pendingDelta.delta + event.delta };
        return;
      }
      flushPendingDelta();
      pendingDelta = event;
      deltaFlushTimer = setTimeout(flushPendingDelta, DELTA_COALESCE_WINDOW_MS);
      return;
    }
    flushPendingDelta();
    dispatchEventNow(event);
  };
}

export async function syncTaskbarBadge(state: MainRuntimeState): Promise<void> {
  if (!state.hostClient) return;
  try {
    const unread = await state.hostClient.call("notification.list", {
      unreadOnly: true,
      limit: 100,
    });
    applyTaskbarUnreadBadge(state.mainWindow, unread.length);
  } catch {
    // Non-fatal badge refresh
  }
}

export async function refreshTray(state: MainRuntimeState): Promise<void> {
  if (!state.trayService || !state.hostClient || !state.agentBridge) return;
  try {
    const [cfg, allSessions] = await Promise.all([
      state.agentBridge.getConfig(),
      state.hostClient.call("session.list", { includeArchived: false }),
    ]);
    const runningIds = new Set(state.agentBridge.listActiveSessionIds());
    const runningSessions = allSessions
      .filter((s) => runningIds.has(s.id))
      .map((s) => ({ id: s.id, title: s.title }));
    const pinnedSessions = allSessions
      .filter((s) => s.pinned && !s.isScheduled && !s.parentSessionId)
      .map((s) => ({ id: s.id, title: s.title }));
    state.trayService.refreshMenu({
      locale: cfg.locale,
      runningSessions,
      pinnedSessions,
      daemonMode: state.daemonRuntimeInstance?.isDaemonModeActive() ?? false,
    });
  } catch {
    // Non-fatal tray refresh
  }
}

export interface CloseRequestInput {
  action: "tray" | "daemon" | "quit" | "cancel";
  remember?: boolean;
  behavior?: CloseBehavior;
}

export interface WindowAndDaemonController {
  onRespondCloseRequest: (input: CloseRequestInput) => Promise<void>;
  attachMainWindow: (
    themeOverride?: "dark" | "light" | "system",
    prismPaletteOverride?: PrismPalette,
    savedBoundsOverride?: WindowBounds | null,
  ) => BrowserWindow;
}

export function initWindowAndDaemonRuntime(params: {
  state: MainRuntimeState;
  startedHeadless: boolean;
  emitEvent: (event: AcpNormalizedEvent) => void;
}): WindowAndDaemonController {
  const { state, startedHeadless, emitEvent } = params;

  const onRespondCloseRequest = async (input: CloseRequestInput) => {
    if (
      input.remember &&
      (input.action === "tray" || input.action === "daemon" || input.action === "quit")
    ) {
      await state.agentBridge?.updateConfig({ closeBehavior: input.behavior ?? input.action });
    }
    if (input.action === "tray") {
      state.mainWindow?.hide();
    } else if (input.action === "daemon") {
      await state.daemonRuntimeInstance?.enterDaemonMode();
    } else if (input.action === "quit") {
      state.isForceQuitting = true;
      app.quit();
    }
  };

  const attachMainWindow = (
    themeOverride?: "dark" | "light" | "system",
    prismPaletteOverride?: PrismPalette,
    savedBoundsOverride?: WindowBounds | null,
  ): BrowserWindow => {
    const win = createMainWindow(themeOverride ?? "dark", {
      prismPalette: prismPaletteOverride ?? "default",
      savedBounds: savedBoundsOverride ?? null,
      onBoundsChange: (bounds) => {
        void state.agentBridge?.updateConfig({ windowBounds: bounds }).catch(() => {});
      },
    });
    win.on("close", (ev) => {
      if (state.isForceQuitting) return;
      // Allow programmatic window destroy when transitioning into headless daemon mode
      if (state.daemonRuntimeInstance?.isDaemonModeActive()) return;
      ev.preventDefault();
      void (async () => {
        const latest = await state.agentBridge?.getConfig().catch(() => null);
        const behavior: CloseBehavior = latest?.closeBehavior ?? "ask";
        if (behavior === "tray") {
          win.hide();
        } else if (behavior === "daemon") {
          await state.daemonRuntimeInstance?.enterDaemonMode();
        } else if (behavior === "quit") {
          state.isForceQuitting = true;
          app.quit();
        } else {
          emitEvent({ type: "close_requested" });
        }
      })();
    });
    win.on("closed", () => {
      if (state.mainWindow === win) {
        state.mainWindow = null;
      }
    });
    return win;
  };

  state.wakeMainWindowFn = async () => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      if (state.mainWindow.isMinimized()) state.mainWindow.restore();
      state.mainWindow.show();
      state.mainWindow.focus();
      return;
    }
    const latest = await state.agentBridge?.getConfig().catch(() => null);
    state.mainWindow = attachMainWindow(
      latest?.theme ?? "dark",
      latest?.prismPalette ?? "default",
      latest?.windowBounds ?? null,
    );
    state.mainWindow.show();
    state.mainWindow.focus();
  };

  state.daemonRuntimeInstance = new DaemonRuntimeController({
    startedHeadless,
    hooks: {
      hasLiveMainWindow: () => Boolean(state.mainWindow && !state.mainWindow.isDestroyed()),
      destroyMainWindowForDaemon: () => {
        try {
          state.previewManager?.destroy();
        } catch {
          // ignore
        }
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          const targetWin = state.mainWindow;
          state.mainWindow = null;
          targetWin.destroy();
        }
      },
      ensureMainWindowVisible: async () => {
        await state.wakeMainWindowFn?.();
      },
      getRelayConnected: () => state.relayClientInstance?.getStatus().status === "connected",
      getLanRunning: () => Boolean(state.lanWebUiServer?.getStatus().running),
      getActiveSessionCount: () => state.agentBridge?.listActiveSessionIds().length ?? 0,
      getAutostartStatus: () =>
        state.autostartServiceInstance?.getStatus() ?? {
          supported: false,
          enabled: false,
          headless: true,
          platform: process.platform,
        },
      onStateChanged: () => {
        void refreshTray(state);
      },
    },
  });

  return { onRespondCloseRequest, attachMainWindow };
}

export function registerAppQuitLifecycle(
  state: MainRuntimeState,
  gotSingleInstanceLock: boolean,
): void {
  let shuttingDown = false;
  app.on("before-quit", (event) => {
    if (!gotSingleInstanceLock) return;
    state.isForceQuitting = true;
    if (shuttingDown) return;
    shuttingDown = true;
    event.preventDefault();
    void (async () => {
      const safeRun = async (fn: () => unknown) => {
        try {
          await fn();
        } catch (err) {
          console.error("[main] Shutdown step failed:", err);
        }
      };
      try {
        await safeRun(() => state.schedulerService?.stop());
        await safeRun(() => state.stopIssueTriggerService?.());
        // Shut down agentBridge BEFORE HTTP servers so agy acp keep-alive sockets close first
        await safeRun(() => state.agentBridge?.shutdown());
        await safeRun(() => state.builtInBrowserMcp?.stop());
        await safeRun(() => state.relayClientInstance?.dispose());
        await safeRun(() => state.lanWebUiServer?.stop());
        await safeRun(() => state.previewManager?.destroy());
        await safeRun(() => state.launcherService?.destroy());
        await safeRun(() => state.trayService?.destroy());
        await safeRun(() => state.powerService?.dispose());
        await safeRun(() => state.voiceServiceInstance?.dispose());
        await safeRun(() => state.thoughtTranslatorInstance?.flushCacheToDisk());
        await safeRun(() => state.secretsInstance?.flush());
        await safeRun(() => state.hostClient?.stop());
      } finally {
        app.exit(0);
      }
    })();
  });

  app.on("window-all-closed", () => {
    if (state.daemonRuntimeInstance?.shouldPreventQuitOnAllWindowsClosed(state.isForceQuitting)) {
      return;
    }
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
