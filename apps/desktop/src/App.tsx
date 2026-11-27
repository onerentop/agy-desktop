import { useEffect } from "react";
import { ChatPane } from "./features/chat/ChatPane.tsx";
import { CommandPalette } from "./features/command-palette/CommandPalette.tsx";
import { SettingsDialog } from "./features/settings/SettingsDialog.tsx";
import { Sidebar } from "./features/sidebar/Sidebar.tsx";
import { Titlebar } from "./features/titlebar/Titlebar.tsx";
import { ToastHost } from "./features/toast/ToastHost.tsx";
import { WorkPanel } from "./features/work-panel/WorkPanel.tsx";
import { i18n } from "./lib/i18n.ts";
import { useAppStore } from "./stores/appStore.ts";

export function App() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const handleAgentEvent = useAppStore((s) => s.handleAgentEvent);
  const syncSystemTheme = useAppStore((s) => s.syncSystemTheme);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);
  const workPanelMaximized = useAppStore((s) => s.workPanelMaximized);

  useEffect(() => {
    void bootstrap();
    const unsub = window.agyDesktop.agent.onEvent(handleAgentEvent);
    return () => {
      unsub();
    };
  }, [bootstrap, handleAgentEvent]);

  // Listen to OS prefers-color-scheme changes when theme === "system"
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const onChange = () => syncSystemTheme();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [syncSystemTheme]);

  // Global keyboard shortcuts (PI-Desktop parity, IME guarded)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.defaultPrevented) return;

      const state = useAppStore.getState();

      if (ev.key === "Escape") {
        if (state.commandPaletteOpen) {
          ev.preventDefault();
          state.setCommandPaletteOpen(false);
          return;
        }
        if (state.settingsOpen) {
          ev.preventDefault();
          state.closeSettings();
          return;
        }
        return;
      }

      const mod = ev.metaKey || ev.ctrlKey;
      if (!mod) return;

      const lower = ev.key.toLowerCase();

      // Prevent accidental reload with unmodified Ctrl/Cmd+R
      if (lower === "r" && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        return;
      }

      if (lower === "k" || (ev.shiftKey && lower === "p")) {
        ev.preventDefault();
        state.setCommandPaletteOpen(!state.commandPaletteOpen);
        return;
      }

      if (lower === "b" && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        state.toggleSidebarCollapsed();
        return;
      }

      if (lower === "n" && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        void state.createSession(null, { reuseEmpty: true });
        return;
      }

      if (lower === "o" && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        void state.openProjectDialog();
        return;
      }

      if (ev.key === "," && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        if (state.settingsOpen) {
          state.closeSettings();
        } else {
          state.openSettings();
        }
        return;
      }

      if (ev.key === "." && !ev.shiftKey && !ev.altKey) {
        const sid = state.activeSessionId;
        if (sid && state.runningSessions[sid]) {
          ev.preventDefault();
          void window.agyDesktop.agent.cancelTurn(sid);
          state.showToast(i18n.t("cancellationRequested"), "info");
        }
        return;
      }

      if (lower === "j" && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        state.setWorkPanelOpen(!state.workPanelOpen);
        return;
      }

      if (ev.key === "[" && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        if (!ev.repeat) state.navigateBack();
        return;
      }

      if (ev.key === "]" && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        if (!ev.repeat) state.navigateForward();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const hideChatForMaximizedPanel = workPanelOpen && workPanelMaximized;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Titlebar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <main className="relative flex min-w-0 flex-1 overflow-hidden">
          <ToastHost />
          {!hideChatForMaximizedPanel && <ChatPane />}
          <WorkPanel />
        </main>
      </div>

      <CommandPalette />
      <SettingsDialog />
    </div>
  );
}
