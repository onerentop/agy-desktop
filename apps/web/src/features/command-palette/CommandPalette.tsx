import type { TranscriptSearchHit } from "@agy-desktop/shared";
import type { LucideIcon } from "lucide-react";
import {
  Bot,
  CalendarClock,
  Compass,
  FileUp,
  FolderGit2,
  FolderPlus,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Plus,
  Puzzle,
  Search,
  Settings,
  Sparkles,
  Square,
  Target,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatKeybindingDisplay, resolveKeybinding } from "../../lib/keybindings.ts";
import { useAppStore } from "../../stores/appStore.ts";

interface PaletteItem {
  id: string;
  group: "commands" | "pluginCommands" | "projects" | "sessions" | "messages";
  label: string;
  highlightedSnippet?: string;
  sublabel?: string;
  shortcut?: string;
  icon: LucideIcon;
  run: () => void;
}

function renderSnippet(snippet: string) {
  const segments = snippet.split(/(«[^»]+»)/g);
  let offset = 0;
  return segments.map((seg) => {
    const start = offset;
    offset += seg.length;
    if (seg.startsWith("«") && seg.endsWith("»")) {
      return (
        <mark
          key={`m-${start}-${seg}`}
          className="rounded bg-[var(--status-running)]/20 px-0.5 text-[var(--text-primary)]"
        >
          {seg.slice(1, -1)}
        </mark>
      );
    }
    return <span key={`t-${start}-${seg}`}>{seg}</span>;
  });
}

export function CommandPalette() {
  const { t } = useTranslation();
  const platform = window.agyDesktop.platform;

  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const config = useAppStore((s) => s.config);
  const sessions = useAppStore((s) => s.sessions);
  const projects = useAppStore((s) => s.projects);
  const allProjects = useAppStore((s) => s.allProjects);
  const plugins = useAppStore((s) => s.plugins);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);

  const selectSession = useAppStore((s) => s.selectSession);
  const jumpToSessionBlock = useAppStore((s) => s.jumpToSessionBlock);
  const createSession = useAppStore((s) => s.createSession);
  const updateSession = useAppStore((s) => s.updateSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const openSettings = useAppStore((s) => s.openSettings);
  const openExtensions = useAppStore((s) => s.openExtensions);
  const closeExtensions = useAppStore((s) => s.closeExtensions);
  const openScheduled = useAppStore((s) => s.openScheduled);
  const compactSession = useAppStore((s) => s.compactSession);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const toggleFloatingWidget = useAppStore((s) => s.toggleFloatingWidget);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed);
  const setReleaseNotesOpen = useAppStore((s) => s.setReleaseNotesOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [ftsHits, setFtsHits] = useState<TranscriptSearchHit[]>([]);
  const [searchingMessages, setSearchingMessages] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const listboxId = useId();

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const isActiveRunning = activeSessionId ? runningSessions[activeSessionId] === true : false;

  const projectMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of allProjects) m.set(p.id, p.name);
    return m;
  }, [allProjects]);

  // 150ms debounced FTS5 full-text transcript search
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setFtsHits([]);
      setSearchingMessages(false);
      return;
    }
    let active = true;
    setSearchingMessages(true);
    const timer = window.setTimeout(() => {
      void window.agyDesktop.search
        .transcripts(trimmed, null, 12)
        .then((hits) => {
          if (active) {
            setFtsHits(hits);
            setSearchingMessages(false);
          }
        })
        .catch(() => {
          if (active) {
            setFtsHits([]);
            setSearchingMessages(false);
          }
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const flatItems = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const kb = config.keybindings;
    const sc = (id: Parameters<typeof resolveKeybinding>[0]) =>
      formatKeybindingDisplay(resolveKeybinding(id, kb, platform), platform) || undefined;

    const rawCommands: PaletteItem[] = [
      {
        id: "cmd-new-session",
        group: "commands",
        label: t("cmdNewSession"),
        shortcut: sc("newSession"),
        icon: Plus,
        run: () => void createSession(null, { reuseEmpty: true }),
      },
      {
        id: "cmd-open-project",
        group: "commands",
        label: t("cmdOpenProject"),
        shortcut: sc("openProject"),
        icon: FolderPlus,
        run: () => void openProjectDialog(),
      },
      {
        id: "cmd-import-sessions",
        group: "commands",
        label: t("cmdImportSessions"),
        icon: FileUp,
        run: () => openSettings("import-sessions"),
      },
      {
        id: "cmd-release-notes",
        group: "commands",
        label: t("releaseNotesCommand"),
        icon: Sparkles,
        run: () => setReleaseNotesOpen(true),
      },
      ...(activeSession
        ? [
            {
              id: "cmd-mode-agent",
              group: "commands" as const,
              label: t("cmdModeAgent"),
              icon: Bot,
              run: () => {
                void updateSession({ id: activeSession.id, mode: "agent", customModeId: null });
                showToast(t("switchedMode", { mode: t("modeAgent") }), "info");
              },
            },
            {
              id: "cmd-mode-plan",
              group: "commands" as const,
              label: t("cmdModePlan"),
              icon: Compass,
              run: () => {
                void updateSession({ id: activeSession.id, mode: "plan", customModeId: null });
                showToast(t("switchedMode", { mode: t("modePlan") }), "info");
              },
            },
            {
              id: "cmd-mode-goal",
              group: "commands" as const,
              label: t("cmdModeGoal"),
              icon: Target,
              run: () => {
                void updateSession({ id: activeSession.id, mode: "goal", customModeId: null });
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
              shortcut: sc("stopRun"),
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
        shortcut: sc("toggleWorkPanel"),
        icon: PanelRight,
        run: () => {
          if (!workPanelOpen) useAppStore.setState({ mainView: "chat" });
          setWorkPanelOpen(!workPanelOpen);
        },
      },
      {
        id: "cmd-toggle-sidebar",
        group: "commands",
        label: t("cmdToggleSidebar"),
        shortcut: sc("toggleSidebar"),
        icon: PanelLeft,
        run: () => toggleSidebarCollapsed(),
      },
      {
        id: "cmd-open-scheduled",
        group: "commands",
        label: t("scheduledTitle"),
        icon: CalendarClock,
        run: () => openScheduled(),
      },
      ...(activeSession && !isActiveRunning
        ? [
            {
              id: "cmd-compact-context",
              group: "commands" as const,
              label: t("compactCmdLabel"),
              icon: Bot,
              run: () => void compactSession(activeSession.id),
            },
          ]
        : []),
      {
        id: "cmd-open-workers",
        group: "commands",
        label: t("workersOpenPanel"),
        icon: Bot,
        run: () => {
          closeExtensions();
          setWorkPanelOpen(true, "workers");
        },
      },
      {
        id: "cmd-open-extensions",
        group: "commands",
        label: t("extensions"),
        icon: Puzzle,
        run: () => openExtensions(),
      },
      {
        id: "cmd-open-settings",
        group: "commands",
        label: t("cmdOpenSettings"),
        shortcut: sc("openSettings"),
        icon: Settings,
        run: () => openSettings(),
      },
    ];
    const commands = rawCommands.filter((item) => !q || item.label.toLowerCase().includes(q));

    const pluginCommands: PaletteItem[] = [];
    for (const plugin of plugins) {
      if (!plugin.enabled) continue;
      for (const cmd of plugin.manifest.contributes.commands) {
        if (
          q &&
          !cmd.title.toLowerCase().includes(q) &&
          !plugin.manifest.name.toLowerCase().includes(q)
        ) {
          continue;
        }
        pluginCommands.push({
          id: `plugcmd:${plugin.manifest.id}:${cmd.id}`,
          group: "pluginCommands",
          label: cmd.title,
          sublabel: plugin.manifest.name,
          icon: Puzzle,
          run: () => {
            if (cmd.action === "insertPrompt" && cmd.payload) {
              closeExtensions();
              insertComposerText(cmd.payload);
            } else if (cmd.action === "openWorkPanelView" && cmd.payload) {
              closeExtensions();
              setWorkPanelOpen(true, `plugin:${cmd.payload}`);
            } else if (cmd.action === "toggleWidget" && cmd.payload) {
              toggleFloatingWidget(cmd.payload);
            } else {
              showToast(
                `Unsupported plugin command action "${String(cmd.action || "(none)")}" in ${plugin.manifest.name}`,
                "error",
              );
            }
          },
        });
      }
    }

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
        if (s.isScheduled || s.parentSessionId) return false;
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

    const messageItems: PaletteItem[] = ftsHits.map((hit) => ({
      id: `fts-${hit.blockId}`,
      group: "messages" as const,
      label: hit.snippet.replace(/[«»]/g, ""),
      highlightedSnippet: hit.snippet,
      sublabel: `${hit.sessionTitle}${hit.projectName ? ` · ${hit.projectName}` : ""}`,
      icon: Sparkles,
      run: () => void jumpToSessionBlock(hit.sessionId, hit.blockId),
    }));

    return [...commands, ...pluginCommands, ...projectItems, ...sessionItems, ...messageItems];
  }, [
    query,
    t,
    platform,
    config.keybindings,
    activeSession,
    isActiveRunning,
    workPanelOpen,
    projects,
    sessions,
    plugins,
    ftsHits,
    projectMap,
    createSession,
    openProjectDialog,
    updateSession,
    showToast,
    setWorkPanelOpen,
    toggleSidebarCollapsed,
    openExtensions,
    closeExtensions,
    openScheduled,
    compactSession,
    insertComposerText,
    toggleFloatingWidget,
    openSettings,
    selectSession,
    jumpToSessionBlock,
    setReleaseNotesOpen,
  ]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setQuery("");
    setFtsHits([]);
    setActiveIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      window.clearTimeout(timer);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (
        prev &&
        prev.isConnected &&
        (document.activeElement === null || document.activeElement === document.body)
      ) {
        prev.focus();
      }
    };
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
    if (e.key === "Tab") {
      const container = dialogRef.current;
      if (!container) return;
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(
          'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"]):not([disabled])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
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
    { key: "pluginCommands", label: t("palettePluginCommands") },
    { key: "projects", label: t("paletteProjects") },
    { key: "sessions", label: t("paletteSessions") },
    { key: "messages", label: t("paletteMessages") },
  ];

  const activeItemId = flatItems[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined;
  let runningIdx = -1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("palettePlaceholder")}
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex items-start justify-center pt-20"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t("close")}
        onClick={() => setOpen(false)}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={t("palettePlaceholder")}
            aria-expanded={flatItems.length > 0}
            aria-controls={listboxId}
            aria-activedescendant={activeItemId}
            autoComplete="off"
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

        <div
          id={listboxId}
          role="listbox"
          className="max-h-96 overflow-y-auto overscroll-contain p-2"
        >
          {flatItems.length === 0 && !searchingMessages ? (
            <div className="px-3 py-8 text-center text-xs text-[var(--text-muted)]">
              {t("noResults")}
            </div>
          ) : (
            <>
              {groups.map((group) => {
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
                          id={`${listboxId}-opt-${idx}`}
                          ref={(el) => {
                            if (el) itemRefs.current.set(idx, el);
                            else itemRefs.current.delete(idx);
                          }}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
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
                            {item.highlightedSnippet ? (
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-normal text-[var(--text-primary)]">
                                  {renderSnippet(item.highlightedSnippet)}
                                </span>
                                {item.sublabel && (
                                  <span className="block truncate text-[10.5px] text-[var(--text-muted)]">
                                    {item.sublabel}
                                  </span>
                                )}
                              </span>
                            ) : (
                              <>
                                <span className="truncate font-medium">{item.label}</span>
                                {item.sublabel && (
                                  <span className="truncate text-[11px] text-[var(--text-muted)]">
                                    {item.sublabel}
                                  </span>
                                )}
                              </>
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
              })}
              {searchingMessages && (
                <div
                  role="status"
                  aria-live="polite"
                  className="px-2.5 py-2 text-[11px] text-[var(--text-muted)]"
                >
                  {t("paletteSearchingMessages")}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
