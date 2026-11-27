import type { LucideIcon } from "lucide-react";
import {
  Bot,
  Compass,
  FolderGit2,
  FolderPlus,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Settings,
  Square,
  Target,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

interface PaletteItem {
  id: string;
  group: "commands" | "projects" | "sessions";
  label: string;
  sublabel?: string;
  shortcut?: string;
  icon: LucideIcon;
  run: () => void;
}

export function CommandPalette() {
  const { t } = useTranslation();
  const isMac = window.agyDesktop.platform === "darwin";
  const modLabel = isMac ? "⌘" : "Ctrl+";

  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const sessions = useAppStore((s) => s.sessions);
  const projects = useAppStore((s) => s.projects);
  const allProjects = useAppStore((s) => s.allProjects);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);

  const selectSession = useAppStore((s) => s.selectSession);
  const createSession = useAppStore((s) => s.createSession);
  const updateSession = useAppStore((s) => s.updateSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const openSettings = useAppStore((s) => s.openSettings);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed);
  const showToast = useAppStore((s) => s.showToast);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const isActiveRunning = activeSessionId ? runningSessions[activeSessionId] === true : false;

  const projectMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of allProjects) m.set(p.id, p.name);
    return m;
  }, [allProjects]);

  const flatItems = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();

    const rawCommands: PaletteItem[] = [
      {
        id: "cmd-new-session",
        group: "commands",
        label: t("cmdNewSession"),
        shortcut: `${modLabel}N`,
        icon: Plus,
        run: () => void createSession(null, { reuseEmpty: true }),
      },
      {
        id: "cmd-open-project",
        group: "commands",
        label: t("cmdOpenProject"),
        shortcut: `${modLabel}O`,
        icon: FolderPlus,
        run: () => void openProjectDialog(),
      },
      ...(activeSession
        ? [
            {
              id: "cmd-mode-agent",
              group: "commands" as const,
              label: t("cmdModeAgent"),
              icon: Bot,
              run: () => {
                void updateSession({ id: activeSession.id, mode: "agent" });
                showToast(t("switchedMode", { mode: t("modeAgent") }), "info");
              },
            },
            {
              id: "cmd-mode-plan",
              group: "commands" as const,
              label: t("cmdModePlan"),
              icon: Compass,
              run: () => {
                void updateSession({ id: activeSession.id, mode: "plan" });
                showToast(t("switchedMode", { mode: t("modePlan") }), "info");
              },
            },
            {
              id: "cmd-mode-goal",
              group: "commands" as const,
              label: t("cmdModeGoal"),
              icon: Target,
              run: () => {
                void updateSession({ id: activeSession.id, mode: "goal" });
                showToast(t("switchedMode", { mode: t("modeGoal") }), "info");
              },
            },
          ]
        : []),
      ...(activeSession && isActiveRunning
        ? [
            {
              id: "cmd-stop-run",
              group: "commands" as const,
              label: t("cmdStopRun"),
              shortcut: `${modLabel}.`,
              icon: Square,
              run: () => {
                void window.agyDesktop.agent.cancelTurn(activeSession.id);
                showToast(t("cancellationRequested"), "info");
              },
            },
          ]
        : []),
      {
        id: "cmd-toggle-work-panel",
        group: "commands",
        label: t("cmdToggleWorkPanel"),
        shortcut: `${modLabel}J`,
        icon: PanelRight,
        run: () => setWorkPanelOpen(!workPanelOpen),
      },
      {
        id: "cmd-toggle-sidebar",
        group: "commands",
        label: t("cmdToggleSidebar"),
        shortcut: `${modLabel}B`,
        icon: PanelLeft,
        run: () => toggleSidebarCollapsed(),
      },
      {
        id: "cmd-open-settings",
        group: "commands",
        label: t("cmdOpenSettings"),
        shortcut: `${modLabel},`,
        icon: Settings,
        run: () => openSettings(),
      },
    ];
    const commands = rawCommands.filter((item) => !q || item.label.toLowerCase().includes(q));

    const projectItems: PaletteItem[] = projects
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.rootPath.toLowerCase().includes(q))
      .slice(0, 8)
      .map((proj) => ({
        id: `proj-${proj.id}`,
        group: "projects" as const,
        label: proj.name,
        sublabel: proj.rootPath,
        icon: FolderGit2,
        run: () => void createSession(proj.id, { reuseEmpty: true }),
      }));

    const sessionItems: PaletteItem[] = sessions
      .filter((s) => {
        if (!q) return true;
        const projName = s.projectId ? (projectMap.get(s.projectId) ?? "") : t("temporary");
        return s.title.toLowerCase().includes(q) || projName.toLowerCase().includes(q);
      })
      .slice(0, 10)
      .map((sess) => ({
        id: `sess-${sess.id}`,
        group: "sessions" as const,
        label: sess.title,
        sublabel: sess.projectId
          ? (projectMap.get(sess.projectId) ?? t("temporary"))
          : t("temporary"),
        icon: MessageSquare,
        run: () => void selectSession(sess.id),
      }));

    return [...commands, ...projectItems, ...sessionItems];
  }, [
    query,
    t,
    modLabel,
    activeSession,
    isActiveRunning,
    workPanelOpen,
    projects,
    sessions,
    projectMap,
    createSession,
    openProjectDialog,
    updateSession,
    showToast,
    setWorkPanelOpen,
    toggleSidebarCollapsed,
    openSettings,
    selectSession,
  ]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    const el = itemRefs.current.get(activeIndex);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

  const executeItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    setOpen(false);
    item.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (flatItems.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((idx) => (idx + 1) % flatItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((idx) => (idx - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      executeItem(flatItems[activeIndex]);
    }
  };

  const groups: Array<{ key: PaletteItem["group"]; label: string }> = [
    { key: "commands", label: t("paletteCommands") },
    { key: "projects", label: t("paletteProjects") },
    { key: "sessions", label: t("paletteSessions") },
  ];

  let runningIdx = -1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex items-start justify-center pt-20"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => setOpen(false)}
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={t("palettePlaceholder")}
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          <kbd className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {flatItems.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-[var(--text-muted)]">
              {t("noResults")}
            </div>
          ) : (
            groups.map((group) => {
              const items = flatItems.filter((item) => item.group === group.key);
              if (items.length === 0) return null;
              return (
                <div key={group.key} className="mb-2 last:mb-0">
                  <div className="px-2.5 py-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                    {group.label}
                  </div>
                  {items.map((item) => {
                    runningIdx += 1;
                    const idx = runningIdx;
                    const isSelected = idx === activeIndex;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          if (el) itemRefs.current.set(idx, el);
                          else itemRefs.current.delete(idx);
                        }}
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => executeItem(item)}
                        className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                          isSelected
                            ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                            : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2.5">
                          <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                          <span className="truncate font-medium">{item.label}</span>
                          {item.sublabel && (
                            <span className="truncate text-[11px] text-[var(--text-muted)]">
                              {item.sublabel}
                            </span>
                          )}
                        </span>
                        {item.shortcut && (
                          <kbd className="shrink-0 rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                            {item.shortcut}
                          </kbd>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
