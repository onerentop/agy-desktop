import { lazy, memo, Suspense, useEffect, useRef, useState } from "react";
import { AppErrorBoundary } from "./components/AppErrorBoundary.tsx";
import { McpElicitationModal } from "./components/McpElicitationModal.tsx";
import { ChatPane } from "./features/chat/ChatPane.tsx";
import { PluginFloatingWidgets } from "./features/extensions/PluginFloatingWidgets.tsx";
import { Sidebar } from "./features/sidebar/Sidebar.tsx";
import { Titlebar } from "./features/titlebar/Titlebar.tsx";
import { ToastHost } from "./features/toast/ToastHost.tsx";
import { LiveVoicePill } from "./features/voice/LiveVoicePill.tsx";
import { i18n } from "./lib/i18n.ts";
import {
  matchesKeybinding,
  resolveKeybinding,
  shouldMatchCommandPaletteFallbackAlias,
} from "./lib/keybindings.ts";
import { useAppStore } from "./stores/appStore.ts";

const ReleaseNotesDialog = lazy(() =>
  import("./features/about/ReleaseNotesDialog.tsx").then((m) => ({
    default: m.ReleaseNotesDialog,
  })),
);
const CommandPalette = lazy(() =>
  import("./features/command-palette/CommandPalette.tsx").then((m) => ({
    default: m.CommandPalette,
  })),
);
const ExtensionsCenter = lazy(() =>
  import("./features/extensions/ExtensionsCenter.tsx").then((m) => ({
    default: m.ExtensionsCenter,
  })),
);
const CloseConfirmModal = lazy(() =>
  import("./features/native/CloseConfirmModal.tsx").then((m) => ({
    default: m.CloseConfirmModal,
  })),
);
const CloneRepoDialog = lazy(() =>
  import("./features/projects/CloneRepoDialog.tsx").then((m) => ({
    default: m.CloneRepoDialog,
  })),
);
const ProjectModalsHost = lazy(() =>
  import("./features/projects/ProjectModals.tsx").then((m) => ({
    default: m.ProjectModalsHost,
  })),
);
const ProjectsPage = lazy(() =>
  import("./features/projects/ProjectsPage.tsx").then((m) => ({ default: m.ProjectsPage })),
);
const ActivityBoardPage = lazy(() =>
  import("./features/board/ActivityBoardPage.tsx").then((m) => ({
    default: m.ActivityBoardPage,
  })),
);
const MultiPaneBoard = lazy(() =>
  import("./features/multipane/index.ts").then((m) => ({
    default: m.MultiPaneBoard,
  })),
);
const SplitChatPane = lazy(() =>
  import("./features/chat/SplitChatPane.tsx").then((m) => ({
    default: m.SplitChatPane,
  })),
);
const ScheduledPage = lazy(() =>
  import("./features/scheduled/ScheduledPage.tsx").then((m) => ({ default: m.ScheduledPage })),
);
const ReviewQueuePage = lazy(() =>
  import("./features/review-queue/ReviewQueuePage.tsx").then((m) => ({
    default: m.ReviewQueuePage,
  })),
);
const SettingsDialog = lazy(() =>
  import("./features/settings/SettingsDialog.tsx").then((m) => ({ default: m.SettingsDialog })),
);
const StartupGuideDialog = lazy(() =>
  import("./features/startup/StartupGuideDialog.tsx").then((m) => ({
    default: m.StartupGuideDialog,
  })),
);
const WorkPanel = lazy(() =>
  import("./features/work-panel/WorkPanel.tsx").then((m) => ({ default: m.WorkPanel })),
);
const TerminalDrawer = lazy(() =>
  import("./features/work-panel/TerminalDrawer.tsx").then((m) => ({
    default: m.TerminalDrawer,
  })),
);
const WorktreeModalsHost = lazy(() =>
  import("./features/worktree/WorktreeModals.tsx").then((m) => ({
    default: m.WorktreeModalsHost,
  })),
);

const ChatSplitContainer = memo(function ChatSplitContainer({
  hideChatForMaximizedPanel,
}: {
  hideChatForMaximizedPanel: boolean;
}) {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const splitSessionId = useAppStore((s) => s.splitSessionId);
  const splitRatio = useAppStore((s) => s.splitRatio);
  const setSplitRatio = useAppStore((s) => s.setSplitRatio);
  const splitDragListenersRef = useRef<{
    onMove: (moveEv: MouseEvent) => void;
    onUp: () => void;
  } | null>(null);

  useEffect(() => {
    return () => {
      const active = splitDragListenersRef.current;
      if (active) {
        window.removeEventListener("mousemove", active.onMove);
        window.removeEventListener("mouseup", active.onUp);
        window.removeEventListener("blur", active.onUp);
        splitDragListenersRef.current = null;
      }
    };
  }, []);

  if (hideChatForMaximizedPanel) return null;

  const showSplitPane = Boolean(splitSessionId && splitSessionId !== activeSessionId);

  return (
    <>
      <div
        className="flex min-h-0 min-w-[340px] flex-1 flex-col overflow-hidden"
        style={
          showSplitPane
            ? { width: `${Math.round((1 - splitRatio) * 100)}%`, flex: "0 0 auto" }
            : undefined
        }
      >
        <AppErrorBoundary variant="panel" label="Chat" resetKey={activeSessionId}>
          <ChatPane />
        </AppErrorBoundary>
      </div>
      {showSplitPane && splitSessionId && (
        <>
          {/* biome-ignore lint/a11y/useSemanticElements: draggable split-pane resizer; role="separator" on a div is the WAI-ARIA window-splitter pattern (an <hr> cannot take drag handlers) */}
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={(ev) => {
              ev.preventDefault();
              const container = ev.currentTarget.parentElement;
              if (!container) return;
              if (splitDragListenersRef.current) {
                window.removeEventListener("mousemove", splitDragListenersRef.current.onMove);
                window.removeEventListener("mouseup", splitDragListenersRef.current.onUp);
                window.removeEventListener("blur", splitDragListenersRef.current.onUp);
                splitDragListenersRef.current = null;
              }
              const rect = container.getBoundingClientRect();
              const onMove = (moveEv: MouseEvent) => {
                if (rect.width <= 0) return;
                const nextRatio = (rect.right - moveEv.clientX) / rect.width;
                setSplitRatio(nextRatio);
              };
              const onUp = () => {
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
                window.removeEventListener("blur", onUp);
                if (splitDragListenersRef.current?.onUp === onUp) {
                  splitDragListenersRef.current = null;
                }
              };
              splitDragListenersRef.current = { onMove, onUp };
              window.addEventListener("mousemove", onMove);
              window.addEventListener("mouseup", onUp);
              window.addEventListener("blur", onUp);
            }}
            className="w-1 shrink-0 cursor-col-resize bg-[var(--border-subtle)]/60 transition-colors hover:bg-[var(--accent-neutral)]/50"
          />
          <div
            className="flex min-h-0 min-w-[300px] flex-1 flex-col overflow-hidden"
            style={{ width: `${Math.round(splitRatio * 100)}%`, flex: "0 0 auto" }}
          >
            <AppErrorBoundary variant="panel" label="Split Chat" resetKey={splitSessionId}>
              <SplitChatPane key={splitSessionId} sessionId={splitSessionId} />
            </AppErrorBoundary>
          </div>
        </>
      )}
    </>
  );
});

export function App() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const handleAgentEvent = useAppStore((s) => s.handleAgentEvent);
  const syncSystemTheme = useAppStore((s) => s.syncSystemTheme);
  const loadBackends = useAppStore((s) => s.loadBackends);
  const refreshReviewQueueCount = useAppStore((s) => s.refreshReviewQueueCount);
  const mainView = useAppStore((s) => s.mainView);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);
  const workPanelTab = useAppStore((s) => s.workPanelTab);
  const workPanelMaximized = useAppStore((s) => s.workPanelMaximized);
  const terminalOpen = useAppStore((s) => s.terminalOpen);
  const setTerminalOpen = useAppStore((s) => s.setTerminalOpen);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const effectiveWorkspacePath = useAppStore((s): string | null => {
    const activeId = s.activeSessionId;
    if (!activeId) return null;
    let activeSession: (typeof s.sessions)[number] | null = null;
    for (const session of s.sessions) {
      if (session.id === activeId) {
        activeSession = session;
        break;
      }
    }
    if (!activeSession) return null;
    if (activeSession.worktreePath != null) return activeSession.worktreePath;
    const projectId = activeSession.projectId;
    if (!projectId) return null;
    for (const project of s.allProjects) {
      if (project.id === projectId) {
        return project.rootPath ?? null;
      }
    }
    return null;
  });
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const commandPaletteOpen = useAppStore((s) => s.commandPaletteOpen);
  const cloneModalOpen = useAppStore((s) => s.cloneModalOpen);
  const onboardingOpen = useAppStore((s) => s.onboardingOpen);
  const releaseNotesOpen = useAppStore((s) => s.releaseNotesOpen);
  const closeModalOpen = useAppStore((s) => s.closeModalOpen);
  const hasProjectModalOpen = useAppStore(
    (s) =>
      s.projectEditorTarget !== null ||
      s.instructionsModalProjectId !== undefined ||
      s.memoryModalProjectId !== null ||
      s.botMemoryModalBotId !== null ||
      s.createBotModalOpen,
  );
  const hasWorktreeModalOpen = useAppStore(
    (s) => s.worktreeDeleteModalSessionId !== null || s.worktreeMergeModalSessionId !== null,
  );
  // Keep WorkPanel mounted once ever opened so closing it still runs its preview.hide cleanup.
  const [workPanelMounted, setWorkPanelMounted] = useState(workPanelOpen);
  if (workPanelOpen && !workPanelMounted) {
    setWorkPanelMounted(true);
  }

  useEffect(() => {
    void bootstrap();
    void loadBackends();
    void refreshReviewQueueCount();
    const unsub = window.agyDesktop.agent.onEvent(handleAgentEvent);
    const timer = window.setInterval(() => {
      void refreshReviewQueueCount();
    }, 30_000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [bootstrap, handleAgentEvent, loadBackends, refreshReviewQueueCount]);

  useEffect(() => {
    if (mainView === "chat") {
      void refreshReviewQueueCount();
    }
  }, [mainView, refreshReviewQueueCount]);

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
        if (state.botMemoryModalBotId !== null) {
          ev.preventDefault();
          state.openBotMemoryModal(null);
          return;
        }
        if (state.createBotModalOpen) {
          ev.preventDefault();
          state.openCreateBotModal(false);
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
        return;
      }

      // Built-in interactive terminal toggle (Ctrl+`)
      if (ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey && ev.code === "Backquote") {
        ev.preventDefault();
        state.toggleTerminalOpen();
        return;
      }

      // Workspace full-text code search (Ctrl/Cmd+Shift+F)
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "f") {
        ev.preventDefault();
        state.openWorkspaceContentSearch();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const hideChatForMaximizedPanel = workPanelOpen && workPanelMaximized;

  return (
    <div className="prism-app-shell flex h-full w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Titlebar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <ToastHost />
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <Suspense fallback={null}>
              {mainView === "extensions" ? (
                <AppErrorBoundary variant="panel" label="Extensions" resetKey={mainView}>
                  <ExtensionsCenter />
                </AppErrorBoundary>
              ) : mainView === "scheduled" ? (
                <AppErrorBoundary variant="panel" label="Scheduled Tasks" resetKey={mainView}>
                  <ScheduledPage />
                </AppErrorBoundary>
              ) : mainView === "review-queue" ? (
                <AppErrorBoundary variant="panel" label="Review Queue" resetKey={mainView}>
                  <ReviewQueuePage />
                </AppErrorBoundary>
              ) : mainView === "projects" ? (
                <AppErrorBoundary variant="panel" label="Projects" resetKey={mainView}>
                  <ProjectsPage />
                </AppErrorBoundary>
              ) : mainView === "board" ? (
                <AppErrorBoundary variant="panel" label="Activity Board" resetKey={mainView}>
                  <ActivityBoardPage />
                </AppErrorBoundary>
              ) : mainView === "multipane" ? (
                <AppErrorBoundary variant="panel" label="Multi-Pane Board" resetKey={mainView}>
                  <MultiPaneBoard />
                </AppErrorBoundary>
              ) : (
                <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                  <ChatSplitContainer hideChatForMaximizedPanel={hideChatForMaximizedPanel} />
                  {workPanelMounted && (
                    <AppErrorBoundary
                      variant="panel"
                      label="Work Panel"
                      resetKey={`${activeSessionId ?? ""}:${workPanelTab}:${workPanelOpen ? "open" : "closed"}`}
                    >
                      <WorkPanel />
                    </AppErrorBoundary>
                  )}
                </div>
              )}
            </Suspense>
          </div>
          {terminalOpen && (
            <AppErrorBoundary
              variant="panel"
              label="Terminal"
              resetKey={effectiveWorkspacePath}
              className="flex-none border-t border-[var(--border-subtle)] py-6"
            >
              <Suspense fallback={null}>
                <TerminalDrawer
                  open={terminalOpen}
                  workspacePath={effectiveWorkspacePath}
                  onClose={() => setTerminalOpen(false)}
                />
              </Suspense>
            </AppErrorBoundary>
          )}
        </main>
      </div>

      <PluginFloatingWidgets />
      <Suspense fallback={null}>
        {hasProjectModalOpen && <ProjectModalsHost />}
        {cloneModalOpen && <CloneRepoDialog />}
        {hasWorktreeModalOpen && <WorktreeModalsHost />}
        {commandPaletteOpen && <CommandPalette />}
        {settingsOpen && <SettingsDialog />}
        {onboardingOpen && <StartupGuideDialog />}
        {releaseNotesOpen && <ReleaseNotesDialog />}
        {closeModalOpen && <CloseConfirmModal />}
      </Suspense>
      <McpElicitationModal />
      <LiveVoicePill />
    </div>
  );
}
