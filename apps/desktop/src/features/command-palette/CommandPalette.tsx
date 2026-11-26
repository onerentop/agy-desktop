import { FolderPlus, MessageSquare, PanelRight, Plus, Search, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../../stores/appStore.ts";

export function CommandPalette() {
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const sessions = useAppStore((s) => s.sessions);
  const projects = useAppStore((s) => s.projects);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);
  const selectSession = useAppStore((s) => s.selectSession);
  const createSession = useAppStore((s) => s.createSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const setDestination = useAppStore((s) => s.setDestination);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);

  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  if (!open) return null;

  const q = query.trim().toLowerCase();

  const actions = [
    {
      id: "new-session",
      label: "New Session",
      icon: Plus,
      run: () => void createSession(projects[0]?.id ?? null),
    },
    {
      id: "open-project",
      label: "Open Project Folder...",
      icon: FolderPlus,
      run: () => void openProjectDialog(),
    },
    {
      id: "toggle-work-panel",
      label: workPanelOpen ? "Hide Work Panel (Ctrl+J)" : "Show Work Panel (Ctrl+J)",
      icon: PanelRight,
      run: () => setWorkPanelOpen(!workPanelOpen),
    },
    {
      id: "open-settings",
      label: "Open Settings (Antigravity Auth & Theme)",
      icon: Settings,
      run: () => setDestination("settings"),
    },
  ].filter((a) => !q || a.label.toLowerCase().includes(q));

  const matchedSessions = sessions
    .filter((s) => !q || s.title.toLowerCase().includes(q))
    .slice(0, 8);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-start justify-center pt-24"
    >
      <button
        type="button"
        aria-label="Close command palette"
        onClick={() => setOpen(false)}
        className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
      />
      <div className="relative z-10 w-full max-w-lg overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sessions, commands, settings..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          <kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {actions.length > 0 && (
            <div className="mb-1">
              <div className="px-2.5 py-1 text-[10px] font-medium text-[var(--text-muted)]">
                Actions
              </div>
              {actions.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() => {
                      action.run();
                      setOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <Icon className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{action.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {matchedSessions.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-medium text-[var(--text-muted)]">
                Sessions
              </div>
              {matchedSessions.map((sess) => (
                <button
                  key={sess.id}
                  type="button"
                  onClick={() => {
                    void selectSession(sess.id);
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <MessageSquare className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="truncate">{sess.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
