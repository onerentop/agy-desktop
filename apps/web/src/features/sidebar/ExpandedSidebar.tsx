import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type Project,
  type RemoteHost,
  type Session,
  type WorktreeProbeResult,
} from "@agy-desktop/shared";
import {
  Archive,
  ArrowUpDown,
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  Download,
  FileUp,
  FolderPlus,
  MoreHorizontal,
  PanelLeftClose,
  Plus,
  RotateCcw,
  Search,
  Settings,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { collectAncestorIds } from "../../lib/sessionTreeUtils.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { ProjectSectionItem } from "./ProjectSectionItem.tsx";
import { SessionHoverCard } from "./SessionHoverCard.tsx";
import { SessionRow } from "./SessionRow.tsx";
import {
  buildFooterNavItems,
  EMPTY_SESSIONS,
  MENU_ITEM_CLS,
  PAGE_LIMIT,
  type SessionRowUiActions,
  sortSessions,
  toggleSidebarView,
  useBoardBadgeCount,
} from "./sidebarUtils.ts";

export function ExpandedSidebar() {
  const { t, i18n } = useTranslation();
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const sidebarRunningIndicators = useAppStore((s) => s.config.sidebarRunningIndicators);
  const showScheduledNav = useAppStore((s) => s.config.showScheduledNav);
  const projects = useAppStore((s) => s.projects);
  const allProjects = useAppStore((s) => s.allProjects);
  const sessions = useAppStore((s) => s.sessions);
  const collapsedProjects = useAppStore((s) => s.collapsedProjects);
  const sessionSort = useAppStore((s) => s.sessionSort);
  const showArchivedSessions = useAppStore((s) => s.showArchivedSessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const mainView = useAppStore((s) => s.mainView);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const authStatus = useAppStore((s) => s.authStatus);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);

  const createSession = useAppStore((s) => s.createSession);
  const selectSession = useAppStore((s) => s.selectSession);
  const updateSession = useAppStore((s) => s.updateSession);
  const ltmConfig = useAppStore((s) => s.config.longTermMemory);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen);
  const remoteHosts = useAppStore((s) => s.remoteHosts);
  const reviewQueueCount = useAppStore((s) => s.reviewQueueCount);
  const boardBadgeCount = useBoardBadgeCount();
  const worktreeStatusBySession = useAppStore((s) => s.worktreeStatusBySession);
  const updateProject = useAppStore((s) => s.updateProject);
  const toggleProjectCollapsed = useAppStore((s) => s.toggleProjectCollapsed);
  const setSessionSort = useAppStore((s) => s.setSessionSort);
  const setShowArchivedSessions = useAppStore((s) => s.setShowArchivedSessions);
  const openSettings = useAppStore((s) => s.openSettings);
  const openBotMemoryModal = useAppStore((s) => s.openBotMemoryModal);
  const openCreateBotModal = useAppStore((s) => s.openCreateBotModal);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const resetSidebarWidth = useAppStore((s) => s.resetSidebarWidth);
  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const showToast = useAppStore((s) => s.showToast);

  const dragging = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // Menus & inline rename states
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [openSessionMenuId, setOpenSessionMenuId] = useState<string | null>(null);
  const [confirmDeleteSessionId, setConfirmDeleteSessionId] = useState<string | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [sessionNameDraft, setSessionNameDraft] = useState("");

  const [openProjectMenuId, setOpenProjectMenuId] = useState<string | null>(null);
  const [openBotMenuId, setOpenBotMenuId] = useState<string | null>(null);
  const [confirmResetBotId, setConfirmResetBotId] = useState<string | null>(null);
  const [resettingBotId, setResettingBotId] = useState<string | null>(null);
  const [worktreeProbes, setWorktreeProbes] = useState<Record<string, WorktreeProbeResult>>({});
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null);
  const [projectNameDraft, setProjectNameDraft] = useState("");
  const sessionRenameInputRef = useRef<HTMLInputElement>(null);
  const projectRenameInputRef = useRef<HTMLInputElement>(null);

  const [expandedLimits, setExpandedLimits] = useState<Record<string, boolean>>({});
  const [archivedSectionExpanded, setArchivedSectionExpanded] = useState(true);
  const [botsSectionExpanded, setBotsSectionExpanded] = useState(true);
  const [hoveredSession, setHoveredSession] = useState<{
    session: Session;
    rect: DOMRect;
  } | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const clearHoverCard = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoveredSession(null);
  }, []);

  useEffect(() => () => clearHoverCard(), [clearHoverCard]);

  useEffect(() => {
    if (renamingSessionId) {
      sessionRenameInputRef.current?.focus();
      sessionRenameInputRef.current?.select();
    }
  }, [renamingSessionId]);

  useEffect(() => {
    if (renamingProjectId) {
      projectRenameInputRef.current?.focus();
      projectRenameInputRef.current?.select();
    }
  }, [renamingProjectId]);

  // Close menus on outside click or Escape
  useEffect(() => {
    if (!sortMenuOpen && !openSessionMenuId && !openProjectMenuId && !openBotMenuId) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest("[data-sidebar-menu]")) return;
      setSortMenuOpen(false);
      setOpenSessionMenuId(null);
      setOpenProjectMenuId(null);
      setOpenBotMenuId(null);
      setConfirmDeleteSessionId(null);
      setConfirmResetBotId(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setSortMenuOpen(false);
        setOpenSessionMenuId(null);
        setOpenProjectMenuId(null);
        setOpenBotMenuId(null);
        setConfirmDeleteSessionId(null);
        setConfirmResetBotId(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [sortMenuOpen, openSessionMenuId, openProjectMenuId, openBotMenuId]);

  // Probe Git worktree capability whenever a project overflow menu opens
  useEffect(() => {
    if (!openProjectMenuId) return;
    const proj = allProjects.find((p) => p.id === openProjectMenuId);
    if (!proj) return;
    let active = true;
    void window.agyDesktop.worktree
      .probe(proj.rootPath)
      .then((res) => {
        if (active) {
          setWorktreeProbes((prev) => ({ ...prev, [proj.id]: res }));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [openProjectMenuId, allProjects]);

  const projectById = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of allProjects) map.set(p.id, p);
    return map;
  }, [allProjects]);

  const remoteHostById = useMemo(() => {
    const map = new Map<string, RemoteHost>();
    for (const h of remoteHosts) map.set(h.id, h);
    return map;
  }, [remoteHosts]);

  const [expandedSessionTrees, setExpandedSessionTrees] = useState<Record<string, boolean>>({});

  const childrenByParentId = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      if (s.parentSessionId && !s.isScheduled && !s.archived) {
        const list = map.get(s.parentSessionId);
        if (list) list.push(s);
        else map.set(s.parentSessionId, [s]);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.createdAt - b.createdAt);
    }
    return map;
  }, [sessions]);

  const activeAncestorIds = useMemo(
    () => collectAncestorIds(sessions, activeSessionId),
    [sessions, activeSessionId],
  );

  const subagentSummaryByParentId = useMemo(() => {
    const summary = new Map<string, { total: number; running: number; pending: number }>();
    const compute = (
      id: string,
      visited: Set<string>,
    ): { total: number; running: number; pending: number } => {
      const cached = summary.get(id);
      if (cached) return cached;
      const kids = childrenByParentId.get(id) ?? [];
      let total = 0;
      let running = 0;
      let pending = 0;
      for (const kid of kids) {
        if (visited.has(kid.id)) continue;
        visited.add(kid.id);
        const sub = compute(kid.id, visited);
        visited.delete(kid.id);
        total += 1 + sub.total;
        running +=
          (runningSessions[kid.id] === true || kid.workerStatus === "running" ? 1 : 0) +
          sub.running;
        pending +=
          (pendingPermissionsBySession[kid.id]?.length ?? 0) +
          (pendingAsksBySession[kid.id]?.length ?? 0) +
          sub.pending;
      }
      const res = { total, running, pending };
      summary.set(id, res);
      return res;
    };
    for (const s of sessions) {
      if (childrenByParentId.has(s.id)) {
        compute(s.id, new Set([s.id]));
      }
    }
    return summary;
  }, [
    sessions,
    childrenByParentId,
    runningSessions,
    pendingPermissionsBySession,
    pendingAsksBySession,
  ]);

  const isTreeExpanded = useCallback(
    (sessionId: string): boolean => {
      const explicit = expandedSessionTrees[sessionId];
      if (explicit !== undefined) return explicit;
      if (activeAncestorIds.has(sessionId)) return true;
      const sub = subagentSummaryByParentId.get(sessionId);
      return Boolean(sub && (sub.running > 0 || sub.pending > 0));
    },
    [expandedSessionTrees, activeAncestorIds, subagentSummaryByParentId],
  );

  const toggleTreeExpanded = useCallback(
    (sessionId: string) => {
      setExpandedSessionTrees((prev) => ({
        ...prev,
        [sessionId]: !isTreeExpanded(sessionId),
      }));
    },
    [isTreeExpanded],
  );

  const onMouseDownResize = () => {
    dragCleanupRef.current?.();
    dragging.current = true;
    const onMove = (ev: MouseEvent) => {
      if (!dragging.current) return;
      setSidebarWidth(ev.clientX);
    };
    const cleanup = () => {
      dragging.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
      window.removeEventListener("blur", cleanup);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
    window.addEventListener("blur", cleanup);
  };

  const visibleRegularSessions = useMemo(() => {
    const activeNonArchivedIdSet = new Set<string>();
    for (const s of sessions) {
      if (!s.isScheduled && !s.archived) activeNonArchivedIdSet.add(s.id);
    }
    return sessions.filter((s) => {
      if (s.isScheduled) return false;
      if (!s.parentSessionId) return true;
      // Degrade orphan/archived-parent active child sessions to root so they never vanish
      return !s.archived && !activeNonArchivedIdSet.has(s.parentSessionId);
    });
  }, [sessions]);

  const pinnedSessions = useMemo(
    () =>
      sortSessions(
        visibleRegularSessions.filter((s) => s.pinned && !s.archived),
        sessionSort,
      ),
    [visibleRegularSessions, sessionSort],
  );

  const memoryBots = useMemo<MemoryBotProfile[]>(() => {
    const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const list = cfg.bots.length > 0 ? cfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [ltmConfig]);

  const validBotIdSet = useMemo(() => new Set(memoryBots.map((b) => b.id)), [memoryBots]);

  const tempSessions = useMemo(
    () =>
      sortSessions(
        visibleRegularSessions.filter(
          (s) =>
            s.projectId === null &&
            (!s.botId || !validBotIdSet.has(s.botId)) &&
            !s.pinned &&
            !s.archived,
        ),
        sessionSort,
      ),
    [visibleRegularSessions, validBotIdSet, sessionSort],
  );

  const sessionsByBotId = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of visibleRegularSessions) {
      if (s.archived || !s.botId) continue;
      const list = map.get(s.botId);
      if (list) list.push(s);
      else map.set(s.botId, [s]);
    }
    const sorted = new Map<string, Session[]>();
    for (const [bid, list] of map.entries()) {
      sorted.set(bid, sortSessions(list, sessionSort));
    }
    return sorted;
  }, [visibleRegularSessions, sessionSort]);

  const handleOpenBot = useCallback(
    async (bot: MemoryBotProfile) => {
      const existing = sessionsByBotId.get(bot.id) ?? [];
      if (existing.length > 0 && existing[0]) {
        await selectSession(existing[0].id);
        return;
      }
      await createSession(null, {
        reuseEmpty: true,
        botId: bot.id,
        title: bot.name,
        backendId: bot.backendId ?? undefined,
        modelId: bot.modelId ?? undefined,
      });
    },
    [sessionsByBotId, selectSession, createSession],
  );

  const handleResetBotConversation = useCallback(
    async (bot: MemoryBotProfile) => {
      const existing = sessionsByBotId.get(bot.id) ?? [];
      if (existing.some((s) => runningSessions[s.id])) {
        showToast(t("ltmBotResetRunningWarn", { name: bot.name }), "info");
        return;
      }
      setResettingBotId(bot.id);
      try {
        for (const sess of existing) {
          await updateSession({ id: sess.id, archived: true });
        }
        await createSession(null, {
          reuseEmpty: false,
          botId: bot.id,
          title: bot.name,
          backendId: bot.backendId ?? undefined,
          modelId: bot.modelId ?? undefined,
        });
        setOpenBotMenuId(null);
        setConfirmResetBotId(null);
        showToast(t("ltmBotResetChatDone", { name: bot.name }), "success");
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setResettingBotId(null);
      }
    },
    [sessionsByBotId, runningSessions, updateSession, createSession, showToast, t],
  );

  const archivedSessions = useMemo(
    () =>
      sortSessions(
        visibleRegularSessions.filter((s) => s.archived),
        sessionSort,
      ),
    [visibleRegularSessions, sessionSort],
  );

  const { allSessionsByProjectId, sortedSessionsByProjectId } = useMemo(() => {
    const allMap = new Map<string, Session[]>();
    const unpinnedMap = new Map<string, Session[]>();
    for (const s of visibleRegularSessions) {
      if (s.archived || !s.projectId) continue;
      const allList = allMap.get(s.projectId);
      if (allList) allList.push(s);
      else allMap.set(s.projectId, [s]);
      if (!s.pinned) {
        const unpinnedList = unpinnedMap.get(s.projectId);
        if (unpinnedList) unpinnedList.push(s);
        else unpinnedMap.set(s.projectId, [s]);
      }
    }
    for (const [projId, list] of unpinnedMap) {
      unpinnedMap.set(projId, sortSessions(list, sessionSort));
    }
    return {
      allSessionsByProjectId: allMap,
      sortedSessionsByProjectId: unpinnedMap,
    };
  }, [visibleRegularSessions, sessionSort]);

  const sessionNameDraftRef = useRef(sessionNameDraft);
  sessionNameDraftRef.current = sessionNameDraft;
  const hoverBlockedRef = useRef(false);
  hoverBlockedRef.current = Boolean(
    openSessionMenuId || openProjectMenuId || openBotMenuId || renamingSessionId,
  );

  const sessionRowUiActions = useMemo<SessionRowUiActions>(
    () => ({
      toggleTreeExpanded,
      startHover: (sess, rect) => {
        if (hoverBlockedRef.current) return;
        if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = window.setTimeout(() => {
          setHoveredSession({ session: sess, rect });
        }, 400);
      },
      clearHover: clearHoverCard,
      openContextMenu: (menuKey) => {
        setOpenProjectMenuId(null);
        setSortMenuOpen(false);
        setConfirmDeleteSessionId(null);
        setOpenSessionMenuId(menuKey);
      },
      toggleMenu: (menuKey, isCurrentlyOpen) => {
        setOpenProjectMenuId(null);
        setSortMenuOpen(false);
        setConfirmDeleteSessionId(null);
        setOpenSessionMenuId(isCurrentlyOpen ? null : menuKey);
      },
      closeMenu: () => setOpenSessionMenuId(null),
      startRename: (menuKey, title) => {
        setOpenSessionMenuId(null);
        setSessionNameDraft(title);
        setRenamingSessionId(menuKey);
      },
      setRenameDraft: setSessionNameDraft,
      commitRename: async (sess) => {
        const trimmed = sessionNameDraftRef.current.trim().slice(0, 80);
        setRenamingSessionId(null);
        if (!trimmed || trimmed === sess.title) return;
        await updateSession({ id: sess.id, title: trimmed });
        showToast(t("sessionRenamed"), "success");
      },
      cancelRename: () => setRenamingSessionId(null),
      armDeleteConfirm: (sessionId) => setConfirmDeleteSessionId(sessionId),
      clearDeleteConfirm: () => setConfirmDeleteSessionId(null),
    }),
    [clearHoverCard, showToast, t, toggleTreeExpanded, updateSession],
  );

  const commitProjectRename = async (proj: Project) => {
    const trimmed = projectNameDraft.trim().slice(0, 80);
    setRenamingProjectId(null);
    if (!trimmed || trimmed === proj.name) return;
    await updateProject({ id: proj.id, name: trimmed });
    showToast(t("projectRenamed"), "success");
  };

  const renderSessionRow = (
    sess: Session,
    opts?: { showProjectSub?: boolean; keyPrefix?: string; depth?: number },
  ) => {
    const depth = opts?.depth ?? 0;
    const isActive = activeSessionId === sess.id;
    const isRunning = runningSessions[sess.id] === true || sess.workerStatus === "running";
    const pendingCount =
      (pendingPermissionsBySession[sess.id]?.length ?? 0) +
      (pendingAsksBySession[sess.id]?.length ?? 0);
    const directChildren = sess.archived
      ? EMPTY_SESSIONS
      : (childrenByParentId.get(sess.id) ?? EMPTY_SESSIONS);
    const subSummary = subagentSummaryByParentId.get(sess.id);
    const subagentCount = subSummary?.total ?? 0;
    const subagentRunningCount = subSummary?.running ?? 0;
    const hasChildren = directChildren.length > 0 && depth < 4;
    const expanded = hasChildren && isTreeExpanded(sess.id);
    const menuKey = `${opts?.keyPrefix ?? "main"}:${sess.id}`;
    const isRenaming = renamingSessionId === menuKey;
    const proj = sess.projectId ? (projectById.get(sess.projectId) ?? null) : null;

    return (
      <SessionRow
        key={menuKey}
        session={sess}
        menuKey={menuKey}
        depth={depth}
        showProjectSub={Boolean(opts?.showProjectSub)}
        projectName={proj?.name ?? t("temporary")}
        projectRootPath={proj?.rootPath ?? null}
        isSelected={isActive}
        isRunning={isRunning}
        pendingCount={pendingCount}
        sidebarRunningIndicators={sidebarRunningIndicators}
        subagentCount={subagentCount}
        subagentRunningCount={subagentRunningCount}
        hasChildren={hasChildren}
        expanded={expanded}
        isMenuOpen={openSessionMenuId === menuKey}
        isRenaming={isRenaming}
        confirmDelete={confirmDeleteSessionId === sess.id}
        renameDraft={isRenaming ? sessionNameDraft : ""}
        renameInputRef={sessionRenameInputRef}
        wtStatus={sess.worktreePath ? worktreeStatusBySession[sess.id] : undefined}
        uiActions={sessionRowUiActions}
      >
        {expanded && (
          <div className="mt-0.5 ml-3.5 flex flex-col gap-0.5 border-l border-[var(--border-subtle)]/80 pl-1.5">
            {directChildren.map((child) =>
              renderSessionRow(child, {
                showProjectSub: false,
                keyPrefix: `${opts?.keyPrefix ?? "main"}:child`,
                depth: depth + 1,
              }),
            )}
          </div>
        )}
      </SessionRow>
    );
  };

  return (
    <aside
      style={{ width: sidebarWidth }}
      className="prism-sidebar relative flex shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]"
    >
      {/* Top Actions + Search + Sort + Sidebar Collapse */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)]/60 px-2.5 py-2">
        <button
          type="button"
          onClick={() => void createSession(null, { reuseEmpty: true })}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-2.5 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{t("newSession")}</span>
        </button>

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title={t("search")}
          aria-label={t("search")}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Search className="h-3.5 w-3.5" />
        </button>

        {/* Sort & Show Archived Menu */}
        <div className="relative shrink-0" data-sidebar-menu>
          <button
            type="button"
            title={t("sortRecent")}
            aria-label={t("sortRecent")}
            aria-expanded={sortMenuOpen}
            aria-haspopup="menu"
            onClick={() => {
              setOpenSessionMenuId(null);
              setOpenProjectMenuId(null);
              setSortMenuOpen((o) => !o);
            }}
            className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
              sortMenuOpen
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <ArrowUpDown className="h-3.5 w-3.5" />
          </button>
          {sortMenuOpen && (
            <div
              role="menu"
              className="absolute top-full right-0 z-40 mt-1 w-44 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
            >
              {(
                [
                  ["recent", "sortRecent"],
                  ["created", "sortCreated"],
                  ["oldest", "sortOldest"],
                  ["name", "sortName"],
                ] as const
              ).map(([val, labelKey]) => (
                <button
                  key={val}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSessionSort(val);
                    setSortMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)] ${
                    sessionSort === val
                      ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  <span>{t(labelKey)}</span>
                </button>
              ))}
              <div className="my-1 h-px bg-[var(--border-subtle)]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void setShowArchivedSessions(!showArchivedSessions);
                  setSortMenuOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                <span>{t("showArchived")}</span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    showArchivedSessions
                      ? "bg-[var(--status-success)]"
                      : "bg-[var(--border-strong)]"
                  }`}
                />
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={toggleSidebarCollapsed}
          title={t("toggleSidebar")}
          aria-label={t("toggleSidebar")}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <PanelLeftClose className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Scrollable Pinned, Projects, Temporary & Archived Sessions */}
      <div className="flex-1 overflow-y-auto px-2 py-2" onScroll={clearHoverCard}>
        {/* Global PINNED Section */}
        {pinnedSessions.length > 0 && (
          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between px-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <span>{t("pinned")}</span>
              <span className="tabular-nums">{pinnedSessions.length}</span>
            </div>
            <div className="flex flex-col gap-0.5">
              {pinnedSessions.map((sess) =>
                renderSessionRow(sess, { showProjectSub: true, keyPrefix: "pinned" }),
              )}
            </div>
          </div>
        )}

        {/* Bots Section (Personal Long-Term Memory Assistants) */}
        <div className="mb-3">
          <div className="group/bots-sec mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <button
              type="button"
              onClick={() => setBotsSectionExpanded((prev) => !prev)}
              className="flex items-center gap-1 uppercase tracking-wider transition-colors hover:text-[var(--text-primary)]"
            >
              {botsSectionExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              <span>{t("ltmSidebarBots")}</span>
            </button>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => openCreateBotModal(true)}
                title={t("ltmAddBot")}
                aria-label={t("ltmAddBot")}
                className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => openSettings("long-term-memory")}
                title={t("ltmManageBotsTitle")}
                aria-label={t("ltmManageBotsTitle")}
                className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Settings className="h-3 w-3" />
              </button>
            </div>
          </div>
          {botsSectionExpanded && (
            <div className="flex flex-col gap-0.5">
              {memoryBots.map((bot) => {
                const botSessions = sessionsByBotId.get(bot.id) ?? EMPTY_SESSIONS;
                const hasActiveSession = botSessions.some((s) => s.id === activeSessionId);
                const isBotRunning = botSessions.some((s) => runningSessions[s.id]);
                const ltmActive = Boolean(
                  ltmConfig?.enabled && ltmConfig?.baseUrl?.trim() && bot.memoryEnabled,
                );
                return (
                  <div
                    key={bot.id}
                    className={`group/bot flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs transition-colors ${
                      hasActiveSession
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Bot
                      className={`h-3.5 w-3.5 shrink-0 ${
                        hasActiveSession
                          ? "text-[var(--status-accent)]"
                          : "text-[var(--text-muted)]"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => void handleOpenBot(bot)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      <span className="truncate font-medium">{bot.name}</span>
                      {isBotRunning ? (
                        <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--status-running)]" />
                      ) : ltmActive ? (
                        <span
                          title={t("ltmMemoryActiveDot")}
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-success)]"
                        />
                      ) : null}
                    </button>
                    <div className="relative flex shrink-0 items-center gap-0.5" data-sidebar-menu>
                      <button
                        type="button"
                        onClick={() => openBotMemoryModal(bot.id)}
                        title={t("ltmOpenBotMemoryTitle", { name: bot.name })}
                        aria-label={t("ltmOpenBotMemoryTitle", { name: bot.name })}
                        className="rounded-md p-1 text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] group-hover/bot:opacity-100 group-focus-within/bot:opacity-100 focus-visible:opacity-100"
                      >
                        <Brain className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmResetBotId(null);
                          setOpenBotMenuId((prev) => (prev === bot.id ? null : bot.id));
                        }}
                        title={t("ltmBotMenuMore")}
                        aria-label={t("ltmBotMenuMore")}
                        aria-expanded={openBotMenuId === bot.id}
                        className={`rounded-md p-1 text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] ${
                          openBotMenuId === bot.id
                            ? "opacity-100 bg-[var(--bg-surface)] text-[var(--text-primary)]"
                            : "opacity-0 group-hover/bot:opacity-100 group-focus-within/bot:opacity-100 focus-visible:opacity-100"
                        }`}
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>

                      {openBotMenuId === bot.id && (
                        <div
                          role="menu"
                          className="absolute top-full right-0 z-30 mt-1 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 shadow-[var(--ds-shadow-popover)]"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenBotMenuId(null);
                              openBotMemoryModal(bot.id);
                            }}
                            className={MENU_ITEM_CLS}
                          >
                            <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>{t("ltmOpenBotMemoryTitle", { name: bot.name })}</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            disabled={resettingBotId === bot.id}
                            title={t("ltmBotResetChatHint")}
                            onClick={() => {
                              if (confirmResetBotId !== bot.id) {
                                setConfirmResetBotId(bot.id);
                                return;
                              }
                              void handleResetBotConversation(bot);
                            }}
                            className={`${MENU_ITEM_CLS} ${
                              confirmResetBotId === bot.id
                                ? "bg-[var(--status-warning)]/12 font-medium text-[var(--status-warning)]"
                                : ""
                            }`}
                          >
                            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              {confirmResetBotId === bot.id
                                ? t("ltmBotResetChatConfirm")
                                : t("ltmBotResetChat")}
                            </span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenBotMenuId(null);
                              openSettings("long-term-memory");
                            }}
                            className={MENU_ITEM_CLS}
                          >
                            <Settings className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>{t("ltmBotEditPersonaBtn")}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Projects Section */}
        <div className="group/sec mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          <button
            type="button"
            onClick={() => toggleSidebarView(mainView, "projects")}
            className="uppercase tracking-wider transition-colors hover:text-[var(--text-primary)]"
          >
            {t("projects")}
          </button>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setCloneModalOpen(true)}
              title={t("cloneRepoBtn")}
              aria-label={t("cloneRepoBtn")}
              className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void openProjectDialog()}
              title={t("addProject")}
              aria-label={t("addProject")}
              className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {projects.length === 0 ? (
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            className="mx-1 mt-1 flex w-[calc(100%-8px)] items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] px-3 py-2.5 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>{t("addProject")}</span>
          </button>
        ) : (
          <div className="flex flex-col gap-1">
            {projects.map((proj) => {
              const allProjSessions = allSessionsByProjectId.get(proj.id) ?? EMPTY_SESSIONS;
              const projSessions = sortedSessionsByProjectId.get(proj.id) ?? EMPTY_SESSIONS;
              const runningCount = allProjSessions.reduce(
                (acc, s) =>
                  acc +
                  (runningSessions[s.id] ? 1 : 0) +
                  (subagentSummaryByParentId.get(s.id)?.running ?? 0),
                0,
              );
              const waitingCount = allProjSessions.reduce(
                (acc, s) =>
                  acc +
                  (pendingPermissionsBySession[s.id]?.length ?? 0) +
                  (pendingAsksBySession[s.id]?.length ?? 0) +
                  (subagentSummaryByParentId.get(s.id)?.pending ?? 0),
                0,
              );

              return (
                <ProjectSectionItem
                  key={proj.id}
                  project={proj}
                  isCollapsed={Boolean(collapsedProjects[proj.id])}
                  projSessions={projSessions}
                  showAll={Boolean(expandedLimits[proj.id])}
                  runningCount={runningCount}
                  waitingCount={waitingCount}
                  sidebarRunningIndicators={sidebarRunningIndicators}
                  remoteHostName={
                    proj.remoteHostId ? remoteHostById.get(proj.remoteHostId)?.name : undefined
                  }
                  isProjMenuOpen={openProjectMenuId === proj.id}
                  isRenamingProj={renamingProjectId === proj.id}
                  projectNameDraft={projectNameDraft}
                  projectRenameInputRef={projectRenameInputRef}
                  worktreeProbe={worktreeProbes[proj.id]}
                  onToggleCollapsed={toggleProjectCollapsed}
                  onOpenContextMenu={(projectId) => {
                    setOpenSessionMenuId(null);
                    setSortMenuOpen(false);
                    setOpenProjectMenuId(projectId);
                  }}
                  onToggleMenu={(projectId, isCurrentlyOpen) => {
                    setOpenSessionMenuId(null);
                    setSortMenuOpen(false);
                    setOpenProjectMenuId(isCurrentlyOpen ? null : projectId);
                  }}
                  onCloseMenu={() => setOpenProjectMenuId(null)}
                  onStartRename={(projectId, name) => {
                    setProjectNameDraft(name);
                    setRenamingProjectId(projectId);
                  }}
                  onProjectNameDraftChange={setProjectNameDraft}
                  onCommitRename={commitProjectRename}
                  onCancelRename={() => setRenamingProjectId(null)}
                  onExpandLimit={(projectId) =>
                    setExpandedLimits((prev) => ({ ...prev, [projectId]: true }))
                  }
                  renderSessionRow={(sess) => renderSessionRow(sess)}
                />
              );
            })}
          </div>
        )}

        {/* Temporary Sessions */}
        <div className="mt-4 mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          <span>{t("temporary")}</span>
          <button
            type="button"
            onClick={() => void createSession(null, { reuseEmpty: true })}
            title={t("newTemporarySession")}
            className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex flex-col gap-0.5">
          {(expandedLimits.__temp__ ? tempSessions : tempSessions.slice(0, PAGE_LIMIT)).map(
            (sess) => renderSessionRow(sess),
          )}
          {!expandedLimits.__temp__ && tempSessions.length > PAGE_LIMIT && (
            <button
              type="button"
              onClick={() => setExpandedLimits((prev) => ({ ...prev, __temp__: true }))}
              className="rounded-lg px-2 py-1 text-left text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {t("loadMore", { count: tempSessions.length - PAGE_LIMIT })}
            </button>
          )}
        </div>

        {/* Settled / Archived Collapsible Section */}
        {showArchivedSessions && archivedSessions.length > 0 && (
          <div className="mt-4 border-t border-[var(--border-subtle)]/60 pt-2.5">
            <button
              type="button"
              onClick={() => setArchivedSectionExpanded((v) => !v)}
              className="mb-1 flex w-full items-center justify-between rounded-lg px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <span className="inline-flex items-center gap-1.5">
                {archivedSectionExpanded ? (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" />
                )}
                <Archive className="h-3 w-3 shrink-0 opacity-75" />
                <span>{t("archivedTag")}</span>
              </span>
              <span className="rounded-full bg-[var(--ds-tile)] px-1.5 py-px font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]">
                {archivedSessions.length}
              </span>
            </button>
            {archivedSectionExpanded && (
              <div className="flex flex-col gap-0.5">
                {(expandedLimits.__archived__
                  ? archivedSessions
                  : archivedSessions.slice(0, PAGE_LIMIT)
                ).map((sess) =>
                  renderSessionRow(sess, { showProjectSub: true, keyPrefix: "archived" }),
                )}
                {!expandedLimits.__archived__ && archivedSessions.length > PAGE_LIMIT && (
                  <button
                    type="button"
                    onClick={() => setExpandedLimits((prev) => ({ ...prev, __archived__: true }))}
                    className="rounded-lg px-2 py-1 text-left text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    {t("loadMore", { count: archivedSessions.length - PAGE_LIMIT })}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer: Board + Projects + Scheduled + Review Queue + Extensions + Import + Settings */}
      <div className="flex shrink-0 flex-col gap-0.5 border-t border-[var(--border-subtle)]/80 bg-[var(--bg-sidebar)] p-2">
        {buildFooterNavItems({
          mainView,
          showScheduledNav,
          boardBadgeCount,
          reviewQueueCount,
          isZh: i18n.language.startsWith("zh"),
          t,
        }).map(({ key, active, label, onClick, Icon, badge, expandedBadgeCls }) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] transition-colors ${
              active
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
              <span className="truncate">{label}</span>
            </span>
            {badge > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${expandedBadgeCls}`}
              >
                {badge}
              </span>
            )}
          </button>
        ))}
        <button
          type="button"
          onClick={() => openSettings("import-sessions")}
          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <FileUp className="h-3.5 w-3.5 shrink-0 opacity-80" />
          <span className="truncate">{t("tabImportSessions")}</span>
        </button>
        <button
          type="button"
          onClick={() => openSettings()}
          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] transition-colors ${
            settingsOpen
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Settings className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="truncate">{t("settings")}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[10.5px]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                authStatus?.authenticated
                  ? "bg-[var(--status-success)] ring-2 ring-[var(--status-success)]/20"
                  : "bg-[var(--status-warning)] ring-2 ring-[var(--status-warning)]/20"
              }`}
            />
            <span className="text-[var(--text-muted)]">
              {authStatus?.authenticated ? t("authShortReady") : t("authShortLogin")}
            </span>
          </span>
        </button>
      </div>

      {/* Resize handle (double-click or Enter resets to 275px) */}
      <hr
        tabIndex={0}
        aria-label={i18n.language.startsWith("zh") ? "调整侧边栏宽度" : "Resize sidebar"}
        aria-orientation="vertical"
        aria-valuenow={sidebarWidth}
        aria-valuemin={200}
        aria-valuemax={480}
        onMouseDown={onMouseDownResize}
        onDoubleClick={resetSidebarWidth}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            setSidebarWidth(Math.max(200, Math.min(480, sidebarWidth - 16)));
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            setSidebarWidth(Math.max(200, Math.min(480, sidebarWidth + 16)));
          } else if (e.key === "Enter") {
            e.preventDefault();
            resetSidebarWidth();
          }
        }}
        className="absolute top-0 right-0 m-0 h-full w-1 cursor-col-resize border-0 bg-transparent transition-colors hover:bg-[var(--border-strong)] focus-visible:bg-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-strong)]"
      />

      {hoveredSession && !openSessionMenuId && !openProjectMenuId && (
        <SessionHoverCard
          session={hoveredSession.session}
          project={
            hoveredSession.session.projectId
              ? (projectById.get(hoveredSession.session.projectId) ?? null)
              : null
          }
          remoteHost={(() => {
            const p = hoveredSession.session.projectId
              ? projectById.get(hoveredSession.session.projectId)
              : null;
            return p?.remoteHostId ? (remoteHostById.get(p.remoteHostId) ?? null) : null;
          })()}
          anchorRect={hoveredSession.rect}
        />
      )}
    </aside>
  );
}
