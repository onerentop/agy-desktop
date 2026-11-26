import { useEffect } from "react";
import { ChatPane } from "./features/chat/ChatPane.tsx";
import { CommandPalette } from "./features/command-palette/CommandPalette.tsx";
import { SettingsPage } from "./features/settings/SettingsPage.tsx";
import { Sidebar } from "./features/sidebar/Sidebar.tsx";
import { Titlebar } from "./features/titlebar/Titlebar.tsx";
import { WorkPanel } from "./features/work-panel/WorkPanel.tsx";
import { useAppStore } from "./stores/appStore.ts";

export function App() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const handleAgentEvent = useAppStore((s) => s.handleAgentEvent);
  const destination = useAppStore((s) => s.destination);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const navigateBack = useAppStore((s) => s.navigateBack);
  const navigateForward = useAppStore((s) => s.navigateForward);

  useEffect(() => {
    void bootstrap();
    const unsub = window.agyDesktop.agent.onEvent(handleAgentEvent);
    return () => {
      unsub();
    };
  }, [bootstrap, handleAgentEvent]);

  // Global keyboard shortcuts (PI-Desktop parity)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const mod = ev.metaKey || ev.ctrlKey;
      if (!mod) return;
      if (ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        setCommandPaletteOpen(!useAppStore.getState().commandPaletteOpen);
      } else if (ev.key.toLowerCase() === "j") {
        ev.preventDefault();
        setWorkPanelOpen(!useAppStore.getState().workPanelOpen);
      } else if (ev.key === "[") {
        ev.preventDefault();
        navigateBack();
      } else if (ev.key === "]") {
        ev.preventDefault();
        navigateForward();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setCommandPaletteOpen, setWorkPanelOpen, navigateBack, navigateForward]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Titlebar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <main className="flex min-w-0 flex-1 overflow-hidden">
          {destination === "settings" ? <SettingsPage /> : <ChatPane />}
        </main>
        <WorkPanel />
      </div>

      <CommandPalette />

      {toastMessage && (
        <div
          className={`selectable-content fixed right-5 bottom-5 z-50 max-w-sm rounded-xl border px-4 py-2.5 text-xs shadow-lg ${
            toastMessage.kind === "error"
              ? "border-[var(--status-error)]/40 bg-[var(--bg-surface)] text-[var(--status-error)]"
              : toastMessage.kind === "success"
                ? "border-[var(--status-success)]/40 bg-[var(--bg-surface)] text-[var(--status-success)]"
                : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
          }`}
        >
          {toastMessage.text}
        </div>
      )}
    </div>
  );
}
