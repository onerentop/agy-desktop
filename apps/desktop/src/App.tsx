import { useEffect } from "react";
import { ReleaseNotesDialog } from "./features/about/ReleaseNotesDialog.tsx";
import { ChatPane } from "./features/chat/ChatPane.tsx";
import { CommandPalette } from "./features/command-palette/CommandPalette.tsx";
import { ExtensionsCenter } from "./features/extensions/ExtensionsCenter.tsx";
import { PluginFloatingWidgets } from "./features/extensions/PluginFloatingWidgets.tsx";
import { CloseConfirmModal } from "./features/native/CloseConfirmModal.tsx";
import { CloneRepoDialog } from "./features/projects/CloneRepoDialog.tsx";
import { ProjectModalsHost } from "./features/projects/ProjectModals.tsx";
import { ProjectsPage } from "./features/projects/ProjectsPage.tsx";
import { ScheduledPage } from "./features/scheduled/ScheduledPage.tsx";
import { SettingsDialog } from "./features/settings/SettingsDialog.tsx";
import { Sidebar } from "./features/sidebar/Sidebar.tsx";
import { StartupGuideDialog } from "./features/startup/StartupGuideDialog.tsx";
import { Titlebar } from "./features/titlebar/Titlebar.tsx";
import { ToastHost } from "./features/toast/ToastHost.tsx";
import { LiveVoicePill } from "./features/voice/LiveVoicePill.tsx";
import { WorkPanel } from "./features/work-panel/WorkPanel.tsx";
import { WorktreeModalsHost } from "./features/worktree/WorktreeModals.tsx";
import { i18n } from "./lib/i18n.ts";
import {
  matchesKeybinding,
  resolveKeybinding,
  shouldMatchCommandPaletteFallbackAlias,
} from "./lib/keybindings.ts";
import { useAppStore } from "./stores/appStore.ts";

export function App() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const handleAgentEvent = useAppStore((s) => s.handleAgentEvent);
  const syncSystemTheme = useAppStore((s) => s.syncSystemTheme);
  const mainView = useAppStore((s) => s.mainView);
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

  // Global keyboard shortcuts (live customizable via config.keybindings, IME guarded)
  useEffect(() => {
    const platform = window.agyDesktop.platform;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.defaultPrevented) return;

      const state = useAppStore.getState();

      if (ev.key === "Escape") {
        if (state.closeModalOpen) {
          ev.preventDefault();
          state.setCloseModalOpen(false);
          void window.agyDesktop.native.respondCloseRequest({ action: "cancel" });
          return;
        }
        if (state.notificationsOpen) {
          ev.preventDefault();
          state.setNotificationsOpen(false);
          return;
        }
        if (state.commandPaletteOpen) {
          ev.preventDefault();
          state.setCommandPaletteOpen(false);
          return;
        }
        if (state.projectEditorTarget) {
          ev.preventDefault();
          state.openProjectEditor(null);
          return;
        }
        if (state.instructionsModalProjectId !== undefined) {
          ev.preventDefault();
          state.openInstructionsModal(undefined);
          return;
        }
        if (state.memoryModalProjectId !== null) {
          ev.preventDefault();
          state.openMemoryModal(null);
          return;
        }
        if (state.worktreeDeleteModalSessionId !== null) {
          ev.preventDefault();
          state.openWorktreeDeleteModal(null);
          return;
        }
        if (state.worktreeMergeModalSessionId !== null) {
          ev.preventDefault();
          state.openWorktreeMergeModal(null);
          return;
        }
        if (state.cloneModalOpen) {
          ev.preventDefault();
          state.setCloneModalOpen(false);
          return;
        }
        if (state.onboardingOpen) {
          ev.preventDefault();
          state.setOnboardingOpen(false);
          if (!state.config.onboardingCompleted) {
            void state.updateConfig({ onboardingCompleted: true });
          }
          return;
        }
        if (state.releaseNotesOpen) {
          ev.preventDefault();
          state.setReleaseNotesOpen(false);
          return;
        }
        if (state.settingsOpen) {
          ev.preventDefault();
          state.closeSettings();
          return;
        }
        return;
      }

      // Prevent accidental reload with unmodified Ctrl/Cmd+R
      if (
        (ev.metaKey || ev.ctrlKey) &&
        ev.key.toLowerCase() === "r" &&
        !ev.shiftKey &&
        !ev.altKey
      ) {
        ev.preventDefault();
        return;
      }

      const kb = state.config.keybindings;
      const paletteBinding = resolveKeybinding("commandPalette", kb, platform);
      if (
        matchesKeybinding(ev, paletteBinding, platform) ||
        shouldMatchCommandPaletteFallbackAlias(ev, kb, platform)
      ) {
        ev.preventDefault();
        state.setCommandPaletteOpen(!state.commandPaletteOpen);
        return;
      }

      if (matchesKeybinding(ev, resolveKeybinding("toggleSidebar", kb, platform), platform)) {
        ev.preventDefault();
        state.toggleSidebarCollapsed();
        return;
      }

      if (matchesKeybinding(ev, resolveKeybinding("newSession", kb, platform), platform)) {
        ev.preventDefault();
        void state.createSession(null, { reuseEmpty: true });
        return;
      }

      if (matchesKeybinding(ev, resolveKeybinding("openProject", kb, platform), platform)) {
        ev.preventDefault();
        void state.openProjectDialog();
        return;
      }

      if (matchesKeybinding(ev, resolveKeybinding("openSettings", kb, platform), platform)) {
        ev.preventDefault();
        if (state.settingsOpen) {
          state.closeSettings();
        } else {
          state.openSettings();
        }
        return;
      }

      if (matchesKeybinding(ev, resolveKeybinding("stopRun", kb, platform), platform)) {
        const sid = state.activeSessionId;
        if (sid && state.runningSessions[sid]) {
          ev.preventDefault();
          void window.agyDesktop.agent.cancelTurn(sid);
          state.showToast(i18n.t("cancellationRequested"), "info");
        }
        return;
      }

      if (matchesKeybinding(ev, resolveKeybinding("toggleWorkPanel", kb, platform), platform)) {
        ev.preventDefault();
        state.setWorkPanelOpen(!state.workPanelOpen);
        return;
      }

      if (matchesKeybinding(ev, resolveKeybinding("navBack", kb, platform), platform)) {
        ev.preventDefault();
        if (!ev.repeat) state.navigateBack();
        return;
      }

      if (matchesKeybinding(ev, resolveKeybinding("navForward", kb, platform), platform)) {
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
          {mainView === "extensions" ? (
            <ExtensionsCenter />
          ) : mainView === "scheduled" ? (
            <ScheduledPage />
          ) : mainView === "projects" ? (
            <ProjectsPage />
          ) : (
            <>
              {!hideChatForMaximizedPanel && <ChatPane />}
              <WorkPanel />
            </>
          )}
        </main>
      </div>

      <PluginFloatingWidgets />
      <ProjectModalsHost />
      <CloneRepoDialog />
      <WorktreeModalsHost />
      <CommandPalette />
      <SettingsDialog />
      <StartupGuideDialog />
      <ReleaseNotesDialog />
      <LiveVoicePill />
      <CloseConfirmModal />
    </div>
  );
}
