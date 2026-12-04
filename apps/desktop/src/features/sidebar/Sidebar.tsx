import type { Project, RemoteHost, Session, WorktreeProbeResult } from "@agy-desktop/shared";
import type { TFunction } from "i18next";
import {
  Activity,
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  BookOpen,
  Bot,
  Brain,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Columns2,
  Download,
  ExternalLink,
  FileCode,
  FileText,
  FileUp,
  FolderCog,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitFork,
  GitMerge,
  Image as ImageIcon,
  Inbox,
  Link2,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Server,
  Settings,
  Star,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { collectAncestorIds } from "../../lib/sessionTreeUtils.ts";
import { type SessionSortMode, useAppStore } from "../../stores/appStore.ts";
import { SessionHoverCard } from "./SessionHoverCard.tsx";

const PAGE_LIMIT = 10;
const EMPTY_SESSIONS: Session[] = [];

function useBoardBadgeCount(): number {
  const runningSessions = useAppStore((s) => s.runningSessions);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);

  return useMemo(() => {
    const runningCount = Object.values(runningSessions).filter(Boolean).length;
    const permCount = Object.values(pendingPermissionsBySession).reduce(
      (acc, list) => acc + (list?.length ?? 0),
      0,
    );
    const askCount = Object.values(pendingAsksBySession).reduce(
      (acc, list) => acc + (list?.length ?? 0),
      0,
    );
    return runningCount + permCount + askCount;
  }, [runningSessions, pendingPermissionsBySession, pendingAsksBySession]);
}

function formatRelativeTime(ts: number, t: TFunction) {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return t("justNow");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("minutesAgo", { count: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t("hoursAgo", { count: diffHr });
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return t("daysAgo", { count: diffDay });
  const date = new Date(ts);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function sortSessions(list: Session[], sortMode: SessionSortMode): Session[] {
  const copy = [...list];
  copy.sort((a, b) => {
    switch (sortMode) {
      case "created":
        return b.createdAt - a.createdAt;
      case "oldest":
        return a.createdAt - b.createdAt;
      case "name":
        return a.title.localeCompare(b.title);
      default:
        return b.updatedAt - a.updatedAt;
    }
  });
  return copy;
}

export function Sidebar() {
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  return sidebarCollapsed ? <CollapsedSidebar /> : <ExpandedSidebar />;
}

function CollapsedSidebar() {
  const { t, i18n } = useTranslation();
  const config = useAppStore((s) => s.config);
  const mainView = useAppStore((s) => s.mainView);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const reviewQueueCount = useAppStore((s) => s.reviewQueueCount);
  const boardBadgeCount = useBoardBadgeCount();

  const createSession = useAppStore((s) => s.createSession);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const openBoard = useAppStore((s) => s.openBoard);
  const closeBoard = useAppStore((s) => s.closeBoard);
  const openProjectsPage = useAppStore((s) => s.openProjectsPage);
  const closeProjectsPage = useAppStore((s) => s.closeProjectsPage);
  const openScheduled = useAppStore((s) => s.openScheduled);
  const closeScheduled = useAppStore((s) => s.closeScheduled);
  const openReviewQueue = useAppStore((s) => s.openReviewQueue);
  const closeReviewQueue = useAppStore((s) => s.closeReviewQueue);
  const openExtensions = useAppStore((s) => s.openExtensions);
  const closeExtensions = useAppStore((s) => s.closeExtensions);
  const openSettings = useAppStore((s) => s.openSettings);

  return (
    <aside className="prism-sidebar flex w-[48px] shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-2.5">
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => void createSession(null, { reuseEmpty: true })}
          title={t("newSession")}
          aria-label={t("newSession")}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title={t("search")}
          aria-label={t("search")}
          className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Search className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => void openProjectDialog()}
          title={t("addProject")}
          aria-label={t("addProject")}
          className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <FolderPlus className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => (mainView === "board" ? closeBoard() : openBoard())}
          title="Activity Board & Usage"
          aria-label="Activity Board & Usage"
          className={`relative flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
            mainView === "board"
              ? "border border-transparent bg-[var(--bg-active)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Activity className="h-4 w-4" />
          {boardBadgeCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--status-running)] px-1 text-[9px] font-semibold text-[var(--status-contrast)]">
              {boardBadgeCount > 9 ? "9+" : boardBadgeCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => (mainView === "projects" ? closeProjectsPage() : openProjectsPage())}
          title={t("projectsWorkbenchTitle")}
          aria-label={t("projectsWorkbenchTitle")}
          className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
            mainView === "projects"
              ? "border border-transparent bg-[var(--bg-active)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <FolderGit2 className="h-4 w-4" />
        </button>
        {config.showScheduledNav && (
          <button
            type="button"
            onClick={() => (mainView === "scheduled" ? closeScheduled() : openScheduled())}
            title={t("scheduled")}
            aria-label={t("scheduled")}
            className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
              mainView === "scheduled"
                ? "border border-transparent bg-[var(--bg-active)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <CalendarClock className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            mainView === "review-queue" ? closeReviewQueue() : openReviewQueue("queue")
          }
          title={i18n.language.startsWith("zh") ? "审阅队列" : "Review Queue"}
          aria-label={i18n.language.startsWith("zh") ? "审阅队列" : "Review Queue"}
          className={`relative flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
            mainView === "review-queue"
              ? "border border-transparent bg-[var(--bg-active)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Inbox className="h-4 w-4" />
          {reviewQueueCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--status-warning)] px-1 text-[9px] font-semibold text-[var(--status-contrast)]">
              {reviewQueueCount > 9 ? "9+" : reviewQueueCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => (mainView === "extensions" ? closeExtensions() : openExtensions())}
          title={t("extensions")}
          aria-label={t("extensions")}
          className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
            mainView === "extensions"
              ? "border border-transparent bg-[var(--bg-active)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Puzzle className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => openSettings()}
          title={t("settings")}
          aria-label={t("settings")}
          className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
            settingsOpen
              ? "border border-transparent bg-[var(--bg-active)] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );
}

function ExpandedSidebar() {
  const { t, i18n } = useTranslation();
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const config = useAppStore((s) => s.config);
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

  const selectSession = useAppStore((s) => s.selectSession);
  const openSplitSession = useAppStore((s) => s.openSplitSession);
  const createSession = useAppStore((s) => s.createSession);
  const deleteSession = useAppStore((s) => s.deleteSession);
  const forkSession = useAppStore((s) => s.forkSession);
  const exportSession = useAppStore((s) => s.exportSession);
  const copySessionRef = useAppStore((s) => s.copySessionRef);
  const copySessionContext = useAppStore((s) => s.copySessionContext);
  const updateSession = useAppStore((s) => s.updateSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const openProjectEditor = useAppStore((s) => s.openProjectEditor);
  const openInstructionsModal = useAppStore((s) => s.openInstructionsModal);
  const openMemoryModal = useAppStore((s) => s.openMemoryModal);
  const openExtensions = useAppStore((s) => s.openExtensions);
  const closeExtensions = useAppStore((s) => s.closeExtensions);
  const openProjectsPage = useAppStore((s) => s.openProjectsPage);
  const closeProjectsPage = useAppStore((s) => s.closeProjectsPage);
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen);
  const localApps = useAppStore((s) => s.localApps);
  const remoteHosts = useAppStore((s) => s.remoteHosts);
  const openScheduled = useAppStore((s) => s.openScheduled);
  const closeScheduled = useAppStore((s) => s.closeScheduled);
  const openReviewQueue = useAppStore((s) => s.openReviewQueue);
  const closeReviewQueue = useAppStore((s) => s.closeReviewQueue);
  const reviewQueueCount = useAppStore((s) => s.reviewQueueCount);
  const openBoard = useAppStore((s) => s.openBoard);
  const closeBoard = useAppStore((s) => s.closeBoard);
  const boardBadgeCount = useBoardBadgeCount();
  const worktreeStatusBySession = useAppStore((s) => s.worktreeStatusBySession);
  const createIsolatedSession = useAppStore((s) => s.createIsolatedSession);
  const refreshWorktreeStatus = useAppStore((s) => s.refreshWorktreeStatus);
  const openWorktreeMergeModal = useAppStore((s) => s.openWorktreeMergeModal);
  const openWorktreeDeleteModal = useAppStore((s) => s.openWorktreeDeleteModal);
  const updateProject = useAppStore((s) => s.updateProject);
  const revealProjectInFolder = useAppStore((s) => s.revealProjectInFolder);
  const toggleProjectCollapsed = useAppStore((s) => s.toggleProjectCollapsed);
  const setSessionSort = useAppStore((s) => s.setSessionSort);
  const setShowArchivedSessions = useAppStore((s) => s.setShowArchivedSessions);
  const openSettings = useAppStore((s) => s.openSettings);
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
  const [worktreeProbes, setWorktreeProbes] = useState<Record<string, WorktreeProbeResult>>({});
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null);
  const [projectNameDraft, setProjectNameDraft] = useState("");
  const sessionRenameInputRef = useRef<HTMLInputElement>(null);
  const projectRenameInputRef = useRef<HTMLInputElement>(null);

  const [expandedLimits, setExpandedLimits] = useState<Record<string, boolean>>({});
  const [archivedSectionExpanded, setArchivedSectionExpanded] = useState(true);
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
    if (!sortMenuOpen && !openSessionMenuId && !openProjectMenuId) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest("[data-sidebar-menu]")) return;
      setSortMenuOpen(false);
      setOpenSessionMenuId(null);
      setOpenProjectMenuId(null);
      setConfirmDeleteSessionId(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setSortMenuOpen(false);
        setOpenSessionMenuId(null);
        setOpenProjectMenuId(null);
        setConfirmDeleteSessionId(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [sortMenuOpen, openSessionMenuId, openProjectMenuId]);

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

  const tempSessions = useMemo(
    () =>
      sortSessions(
        visibleRegularSessions.filter((s) => s.projectId === null && !s.pinned && !s.archived),
        sessionSort,
      ),
    [visibleRegularSessions, sessionSort],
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

  const commitSessionRename = async (sess: Session) => {
    const trimmed = sessionNameDraft.trim().slice(0, 80);
    setRenamingSessionId(null);
    if (!trimmed || trimmed === sess.title) return;
    await updateSession({ id: sess.id, title: trimmed });
    showToast(t("sessionRenamed"), "success");
  };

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
    const isChildNode = depth > 0;
    const isActive = activeSessionId === sess.id;
    const isRunning = runningSessions[sess.id] === true || sess.workerStatus === "running";
    const pendingCount =
      (pendingPermissionsBySession[sess.id]?.length ?? 0) +
      (pendingAsksBySession[sess.id]?.length ?? 0);
    const directChildren = sess.archived ? [] : (childrenByParentId.get(sess.id) ?? []);
    const subSummary = subagentSummaryByParentId.get(sess.id);
    const subagentCount = subSummary?.total ?? 0;
    const subagentRunningCount = subSummary?.running ?? 0;
    const hasChildren = directChildren.length > 0 && depth < 4;
    const expanded = hasChildren && isTreeExpanded(sess.id);
    const menuKey = `${opts?.keyPrefix ?? "main"}:${sess.id}`;
    const isMenuOpen = openSessionMenuId === menuKey;
    const isRenaming = renamingSessionId === menuKey;
    const proj = sess.projectId ? (projectById.get(sess.projectId) ?? null) : null;
    const projName = proj?.name ?? t("temporary");
    const isWorktree = Boolean(sess.worktreePath);
    const wtStatus = isWorktree ? worktreeStatusBySession[sess.id] : undefined;
    const wtActive = isWorktree && sess.worktreeStatus !== "cleaned";
    const wtHasConflict = Boolean(wtActive && wtStatus && wtStatus.conflictFiles.length > 0);
    const wtMissing = Boolean(wtActive && wtStatus && !wtStatus.exists);
    const wtBehind = wtActive && wtStatus ? wtStatus.behind : 0;
    const hasMetaLine = Boolean(
      opts?.showProjectSub ||
        isWorktree ||
        wtBehind > 0 ||
        subagentCount > 0 ||
        sess.archived ||
        (isChildNode && sess.workerRole),
    );

    const handleSyncWorktree = async () => {
      if (!proj || !sess.worktreePath || !sess.worktreeBaseBranch) return;
      setOpenSessionMenuId(null);
      try {
        const res = await window.agyDesktop.worktree.sync(
          proj.rootPath,
          sess.worktreePath,
          sess.worktreeBaseBranch,
        );
        await refreshWorktreeStatus(sess.id);
        if (res.ok) {
          showToast(t("wtSyncedSuccess"), "success");
        } else {
          showToast(res.conflicted ? t("wtSyncConflict") : res.message, "error");
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    };

    return (
      <div key={menuKey} className="flex flex-col">
        <div
          className={`group relative flex items-center justify-between gap-1 rounded-xl border px-2 py-1.5 text-[12.5px] transition-colors ${
            isActive
              ? "border-[var(--border-subtle)] bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-secondary)] hover:border-[var(--border-subtle)]/70 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          } ${sess.archived ? "opacity-65" : ""}`}
        >
          {isActive && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-2 bottom-2 left-0.5 w-[2.5px] rounded-full bg-[var(--text-primary)]/75"
            />
          )}

          {isRenaming ? (
            <input
              ref={sessionRenameInputRef}
              type="text"
              maxLength={80}
              autoComplete="off"
              aria-label={i18n.language.startsWith("zh") ? "重命名会话" : "Rename session"}
              value={sessionNameDraft}
              onChange={(e) => setSessionNameDraft(e.target.value)}
              onBlur={() => void commitSessionRename(sess)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitSessionRename(sess);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setRenamingSessionId(null);
                }
              }}
              className="w-full rounded-lg bg-[var(--ds-tile)] px-2 py-0.5 text-[12.5px] text-[var(--text-primary)] outline-none ring-1 ring-[var(--border-strong)]"
            />
          ) : (
            <>
              {hasChildren && (
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={
                    expanded
                      ? t("subagentCollapseChildren")
                      : t("subagentExpandChildren", { count: subagentCount })
                  }
                  title={
                    expanded
                      ? t("subagentCollapseChildren")
                      : t("subagentExpandChildren", { count: subagentCount })
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleTreeExpanded(sess.id);
                  }}
                  className="mt-[3px] -ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  {expanded ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => void selectSession(sess.id)}
                onMouseEnter={(ev) => {
                  if (openSessionMenuId || openProjectMenuId || isRenaming) return;
                  const rect = ev.currentTarget.getBoundingClientRect();
                  if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
                  hoverTimerRef.current = window.setTimeout(() => {
                    setHoveredSession({ session: sess, rect });
                  }, 400);
                }}
                onMouseLeave={clearHoverCard}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setOpenProjectMenuId(null);
                  setSortMenuOpen(false);
                  setConfirmDeleteSessionId(null);
                  setOpenSessionMenuId(menuKey);
                }}
                className="flex min-w-0 flex-1 items-start gap-2 pl-0.5 text-left"
              >
                {/* Status Breathing Dot */}
                <span className="mt-[6px] flex h-2 w-2 shrink-0 items-center justify-center">
                  {config.sidebarRunningIndicators && pendingCount > 0 ? (
                    <span
                      title={t("waitingCount", { count: pendingCount })}
                      className="h-1.5 w-1.5 rounded-full bg-[var(--status-approval)] ring-2 ring-[var(--status-approval)]/25"
                    />
                  ) : config.sidebarRunningIndicators && isRunning ? (
                    <span
                      title={t("runningCount", { count: 1 })}
                      className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-running)] ring-2 ring-[var(--status-running)]/25"
                    />
                  ) : (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isActive ? "bg-[var(--text-primary)]/65" : "bg-[var(--text-muted)]/40"
                      }`}
                    />
                  )}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`truncate leading-snug ${
                        isChildNode ? "text-[11.5px]" : ""
                      } ${isActive ? "font-medium text-[var(--text-primary)]" : ""}`}
                    >
                      {sess.title}
                    </span>
                  </div>

                  {hasMetaLine && (
                    <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden text-[10px] text-[var(--text-muted)]">
                      {isChildNode && sess.workerRole && (
                        <span className="max-w-[100px] shrink-0 truncate rounded bg-[var(--ds-tile)] px-1 py-px text-[9.5px] text-[var(--text-secondary)]">
                          {sess.workerRole}
                        </span>
                      )}
                      {opts?.showProjectSub && <span className="truncate">{projName}</span>}
                      {isWorktree && (
                        <span
                          title={sess.worktreeBranch ?? undefined}
                          className={`inline-flex max-w-[110px] shrink-0 items-center gap-0.5 rounded px-1 py-px font-mono text-[9.5px] font-medium ${
                            wtMissing || wtHasConflict
                              ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                              : sess.worktreeStatus === "merged"
                                ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                                : sess.worktreeStatus === "cleaned"
                                  ? "bg-[var(--ds-tile)] text-[var(--text-muted)]"
                                  : "bg-[var(--status-running)]/12 text-[var(--status-running)]"
                          }`}
                        >
                          <GitBranch className="h-2.5 w-2.5 shrink-0" />
                          <span className="truncate">
                            {wtMissing
                              ? t("wtBadgeMissing")
                              : wtHasConflict
                                ? t("wtBadgeConflict")
                                : sess.worktreeStatus === "merged"
                                  ? t("wtBadgeMerged")
                                  : sess.worktreeStatus === "cleaned"
                                    ? t("wtBadgeCleaned")
                                    : sess.worktreeBranch || t("wtBadgeIsolated")}
                          </span>
                        </span>
                      )}
                      {wtBehind > 0 && !wtMissing && (
                        <span className="shrink-0 rounded bg-[var(--status-warning)]/15 px-1 py-px font-mono text-[9.5px] text-[var(--status-warning)]">
                          ↓{wtBehind}
                        </span>
                      )}
                      {subagentCount > 0 && (
                        <span
                          className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px font-mono text-[9.5px] ${
                            subagentRunningCount > 0
                              ? "bg-[var(--status-running)]/12 font-medium text-[var(--status-running)]"
                              : "bg-[var(--ds-tile)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <Bot className="h-2.5 w-2.5 opacity-80" />
                          <span>
                            {subagentRunningCount > 0
                              ? `${subagentRunningCount}/${subagentCount}`
                              : subagentCount}
                          </span>
                        </span>
                      )}
                      {sess.archived && (
                        <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1 py-px text-[9.5px] text-[var(--text-muted)]">
                          {t("archivedTag")}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-0.5">
                {pendingCount > 0 && config.sidebarRunningIndicators && (
                  <span className="mr-0.5 rounded-full bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--status-approval)]">
                    {pendingCount}
                  </span>
                )}

                {/* Rest state: crisp relative timestamp */}
                <span
                  className={`text-[10.5px] tabular-nums text-[var(--text-muted)] transition-opacity ${
                    isMenuOpen ? "opacity-0" : "group-hover:opacity-0 group-focus-within:opacity-0"
                  }`}
                >
                  {formatRelativeTime(sess.updatedAt, t)}
                </span>

                {/* Hover / Focus Quick Actions: Pin / Copy Ref / More */}
                <div
                  className={`absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0.5 rounded-lg pl-1 transition-opacity ${
                    isActive
                      ? "bg-[var(--bg-active)]"
                      : "bg-[var(--bg-sidebar)] group-hover:bg-[var(--bg-hover)]"
                  } ${
                    isMenuOpen
                      ? "opacity-100 pointer-events-auto"
                      : "opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto"
                  }`}
                >
                  <button
                    type="button"
                    title={sess.pinned ? t("unpin") : t("pin")}
                    aria-label={sess.pinned ? t("unpin") : t("pin")}
                    onClick={(e) => {
                      e.stopPropagation();
                      void updateSession({ id: sess.id, pinned: !sess.pinned });
                    }}
                    className={`rounded-md p-1 transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] ${
                      sess.pinned ? "text-[var(--status-warning)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {sess.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                  </button>
                  <button
                    type="button"
                    title={t("copySessionRefTooltip")}
                    aria-label={t("copySessionRef")}
                    onClick={(e) => {
                      e.stopPropagation();
                      void copySessionRef(sess.id);
                    }}
                    className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--status-approval)]"
                  >
                    <Link2 className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    data-sidebar-menu
                    aria-label="Session actions"
                    aria-expanded={isMenuOpen}
                    aria-haspopup="menu"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenProjectMenuId(null);
                      setSortMenuOpen(false);
                      setConfirmDeleteSessionId(null);
                      setOpenSessionMenuId(isMenuOpen ? null : menuKey);
                    }}
                    className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}

          {isMenuOpen && (
            <div
              data-sidebar-menu
              role="menu"
              className="absolute top-full right-1 z-40 mt-1 w-44 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  setSessionNameDraft(sess.title);
                  setRenamingSessionId(menuKey);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Pencil className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>{t("rename")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void updateSession({ id: sess.id, pinned: !sess.pinned });
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                {sess.pinned ? (
                  <PinOff className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                ) : (
                  <Pin className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                )}
                <span>{sess.pinned ? t("unpin") : t("pin")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={isRunning}
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void forkSession(sess.id);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <GitFork className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>{t("createBranch")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={sess.id === activeSessionId}
                onClick={() => {
                  setOpenSessionMenuId(null);
                  openSplitSession(sess.id);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <Columns2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>{i18n.language.startsWith("zh") ? "右侧分屏打开" : "Split Right"}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void copySessionRef(sess.id);
                }}
                title={t("copySessionRefTooltip")}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Link2 className="h-3.5 w-3.5 text-[var(--status-approval)]" />
                <span>{t("copySessionRef")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void copySessionContext(sess.id);
                }}
                title={t("copySessionContextTooltip")}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <ClipboardCopy className="h-3.5 w-3.5 text-[var(--status-success)]" />
                <span>{t("copySessionContext")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void exportSession(sess.id, "markdown");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <FileText className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>{t("exportMarkdown")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void exportSession(sess.id, "json");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <FileCode className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>{t("exportJson")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void exportSession(sess.id, "pdf");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <FileText className="h-3.5 w-3.5 text-[var(--status-error)]" />
                <span>{t("exportPdf")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void exportSession(sess.id, "png");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <ImageIcon className="h-3.5 w-3.5 text-[var(--prism-2)]" />
                <span>{t("exportPng")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenSessionMenuId(null);
                  void updateSession({ id: sess.id, archived: !sess.archived });
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                {sess.archived ? (
                  <ArchiveRestore className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                ) : (
                  <Archive className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                )}
                <span>{sess.archived ? t("restore") : t("archive")}</span>
              </button>
              {wtActive && sess.worktreePath && (
                <>
                  <div className="my-1 h-px bg-[var(--border-subtle)]" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={wtMissing}
                    onClick={() => {
                      setOpenSessionMenuId(null);
                      openWorktreeMergeModal(sess.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                  >
                    <GitMerge className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t("wtMergeIntoProject")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={wtMissing}
                    onClick={() => void handleSyncWorktree()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t("wtSyncFromProject")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={wtMissing}
                    onClick={() => {
                      setOpenSessionMenuId(null);
                      if (sess.worktreePath) {
                        void window.agyDesktop.worktree.openFolder(sess.worktreePath);
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span>{t("wtOpenFolder")}</span>
                  </button>
                </>
              )}
              <div className="my-1 h-px bg-[var(--border-subtle)]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  // Deleting an unmerged active isolated session requires explicit worktree cleanup confirmation
                  if (
                    isWorktree &&
                    sess.worktreeStatus !== "merged" &&
                    sess.worktreeStatus !== "cleaned"
                  ) {
                    setOpenSessionMenuId(null);
                    setConfirmDeleteSessionId(null);
                    openWorktreeDeleteModal(sess.id);
                    return;
                  }
                  if (confirmDeleteSessionId === sess.id) {
                    setOpenSessionMenuId(null);
                    setConfirmDeleteSessionId(null);
                    void deleteSession(sess.id);
                  } else {
                    setConfirmDeleteSessionId(sess.id);
                  }
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                  confirmDeleteSessionId === sess.id
                    ? "bg-[var(--status-error)]/15 font-medium text-[var(--status-error)]"
                    : "text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{confirmDeleteSessionId === sess.id ? t("confirmDelete") : t("delete")}</span>
              </button>
            </div>
          )}
        </div>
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
      </div>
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

        {/* Projects Section */}
        <div className="group/sec mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          <button
            type="button"
            onClick={() => (mainView === "projects" ? closeProjectsPage() : openProjectsPage())}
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
              const isCollapsed = Boolean(collapsedProjects[proj.id]);
              const allProjSessions = allSessionsByProjectId.get(proj.id) ?? EMPTY_SESSIONS;
              const projSessions = sortedSessionsByProjectId.get(proj.id) ?? EMPTY_SESSIONS;
              const showAll = Boolean(expandedLimits[proj.id]);
              const visibleSessions = showAll ? projSessions : projSessions.slice(0, PAGE_LIMIT);
              const hiddenCount = projSessions.length - visibleSessions.length;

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
              const isProjMenuOpen = openProjectMenuId === proj.id;
              const isRenamingProj = renamingProjectId === proj.id;

              return (
                <div key={proj.id}>
                  <div className="group relative flex items-center justify-between gap-1 rounded-lg px-1.5 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]">
                    {isRenamingProj ? (
                      <input
                        ref={projectRenameInputRef}
                        type="text"
                        maxLength={80}
                        autoComplete="off"
                        aria-label={
                          i18n.language.startsWith("zh") ? "重命名项目" : "Rename project"
                        }
                        value={projectNameDraft}
                        onChange={(e) => setProjectNameDraft(e.target.value)}
                        onBlur={() => void commitProjectRename(proj)}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void commitProjectRename(proj);
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            setRenamingProjectId(null);
                          }
                        }}
                        className="w-full rounded-lg bg-[var(--ds-tile)] px-2 py-0.5 text-xs text-[var(--text-primary)] outline-none ring-1 ring-[var(--border-strong)]"
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => toggleProjectCollapsed(proj.id)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setOpenSessionMenuId(null);
                            setSortMenuOpen(false);
                            setOpenProjectMenuId(proj.id);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                          ) : (
                            <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                          )}
                          {proj.pinned ? (
                            <Star className="h-3.5 w-3.5 shrink-0 fill-current text-[var(--status-warning)]" />
                          ) : proj.remoteHostId ? (
                            <Server className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
                          ) : (
                            <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-65" />
                          )}
                          <span className="truncate text-[var(--text-primary)]">{proj.name}</span>
                          {proj.remoteHostId && (
                            <span
                              title={proj.remotePath ?? undefined}
                              className="inline-flex shrink-0 items-center rounded bg-[var(--status-running)]/12 px-1 py-px text-[9.5px] font-medium text-[var(--status-running)]"
                            >
                              {remoteHostById.get(proj.remoteHostId)?.name || t("sshBadgePrefix")}
                            </span>
                          )}
                          {proj.roots.length > 1 && (
                            <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1 py-px font-mono text-[9.5px] text-[var(--text-muted)]">
                              +{proj.roots.length - 1}
                            </span>
                          )}
                        </button>

                        {/* Project-level Running / Waiting Pills (visible even when collapsed) */}
                        {config.sidebarRunningIndicators &&
                          (runningCount > 0 || waitingCount > 0) && (
                            <div className="flex shrink-0 items-center gap-1">
                              {runningCount > 0 && (
                                <span
                                  title={t("runningCount", { count: runningCount })}
                                  className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/12 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--status-running)]"
                                >
                                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-running)]" />
                                  {runningCount}
                                </span>
                              )}
                              {waitingCount > 0 && (
                                <span
                                  title={t("waitingCount", { count: waitingCount })}
                                  className="inline-flex items-center gap-1 rounded-full bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--status-approval)]"
                                >
                                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-approval)]" />
                                  {waitingCount}
                                </span>
                              )}
                            </div>
                          )}

                        <div
                          className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                            isProjMenuOpen
                              ? "opacity-100"
                              : "opacity-0 focus-within:opacity-100 group-hover:opacity-100"
                          }`}
                        >
                          <button
                            type="button"
                            title={t("newSession")}
                            onClick={() => void createSession(proj.id, { reuseEmpty: true })}
                            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-sidebar-menu
                            aria-label="Project actions"
                            aria-expanded={isProjMenuOpen}
                            aria-haspopup="menu"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenSessionMenuId(null);
                              setSortMenuOpen(false);
                              setOpenProjectMenuId(isProjMenuOpen ? null : proj.id);
                            }}
                            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </>
                    )}

                    {isProjMenuOpen && (
                      <div
                        data-sidebar-menu
                        role="menu"
                        className="absolute top-full right-1 z-40 mt-1 w-56 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                      >
                        {(() => {
                          const probe = worktreeProbes[proj.id];
                          const disabled = probe ? !probe.canCreate : false;
                          return (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={disabled}
                              title={probe?.reason ?? undefined}
                              onClick={() => {
                                setOpenProjectMenuId(null);
                                void createIsolatedSession(proj.id);
                              }}
                              className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
                            >
                              <span className="flex items-center gap-2">
                                <GitBranch className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                                <span>{t("wtNewIsolated")}</span>
                              </span>
                              {probe?.reason && (
                                <span className="mt-0.5 pl-5 text-[10px] text-[var(--text-muted)]">
                                  {probe.reason}
                                </span>
                              )}
                            </button>
                          );
                        })()}
                        <div className="my-1 h-px bg-[var(--border-subtle)]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenProjectMenuId(null);
                            openProjectEditor({ mode: "edit", projectId: proj.id });
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <FolderCog className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          <span>{t("editProject")}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenProjectMenuId(null);
                            openInstructionsModal(proj.id);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <BookOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          <span>{t("projectInstructionsMenu")}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenProjectMenuId(null);
                            openMemoryModal(proj.id);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Brain className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          <span>{t("projectMemoryMenu")}</span>
                        </button>
                        <div className="my-1 h-px bg-[var(--border-subtle)]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenProjectMenuId(null);
                            void revealProjectInFolder(proj.rootPath);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <FolderOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          <span>{t("openInExplorer")}</span>
                        </button>
                        {localApps
                          .filter((a) => a.supportsWorkspace && a.id !== "file-explorer")
                          .slice(0, 4)
                          .map((app) => (
                            <button
                              key={app.id}
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenProjectMenuId(null);
                                void window.agyDesktop.localApps
                                  .openWorkspace(app.id, proj.rootPath)
                                  .then(() =>
                                    showToast(t("openInAppOpened", { app: app.name }), "success"),
                                  )
                                  .catch((err: unknown) =>
                                    showToast(
                                      err instanceof Error ? err.message : String(err),
                                      "error",
                                    ),
                                  );
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              <ExternalLink className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                              <span className="truncate">{app.name}</span>
                            </button>
                          ))}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenProjectMenuId(null);
                            setProjectNameDraft(proj.name);
                            setRenamingProjectId(proj.id);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Pencil className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          <span>{t("rename")}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenProjectMenuId(null);
                            void updateProject({ id: proj.id, pinned: !proj.pinned });
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          {proj.pinned ? (
                            <PinOff className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          ) : (
                            <Pin className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          )}
                          <span>{proj.pinned ? t("unpin") : t("pin")}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={async () => {
                            setOpenProjectMenuId(null);
                            await updateProject({ id: proj.id, archived: true });
                            showToast(t("projectArchived"), "info");
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Archive className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          <span>{t("archive")}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {!isCollapsed && (
                    <div className="ml-3 mt-0.5 flex flex-col gap-0.5 border-l border-[var(--border-subtle)]/70 pl-2">
                      {visibleSessions.map((sess) => renderSessionRow(sess))}
                      {hiddenCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedLimits((prev) => ({ ...prev, [proj.id]: true }))
                          }
                          className="rounded-lg px-2 py-1 text-left text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {t("loadMore", { count: hiddenCount })}
                        </button>
                      )}
                    </div>
                  )}
                </div>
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

      {/* Footer: Board + Projects + Scheduled + Extensions + Import + Settings */}
      <div className="flex shrink-0 flex-col gap-0.5 border-t border-[var(--border-subtle)]/80 bg-[var(--bg-sidebar)] p-2">
        <button
          type="button"
          onClick={() => (mainView === "board" ? closeBoard() : openBoard())}
          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] transition-colors ${
            mainView === "board"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Activity className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="truncate">
              {i18n.language.startsWith("zh") ? "活动看板" : "Activity Board"}
            </span>
          </span>
          {boardBadgeCount > 0 && (
            <span className="rounded-full bg-[var(--status-running)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-running)]">
              {boardBadgeCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => (mainView === "projects" ? closeProjectsPage() : openProjectsPage())}
          className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] transition-colors ${
            mainView === "projects"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-80" />
          <span className="truncate">{t("projects")}</span>
        </button>
        {config.showScheduledNav && (
          <button
            type="button"
            onClick={() => (mainView === "scheduled" ? closeScheduled() : openScheduled())}
            className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] transition-colors ${
              mainView === "scheduled"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="truncate">{t("scheduled")}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            mainView === "review-queue" ? closeReviewQueue() : openReviewQueue("queue")
          }
          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] transition-colors ${
            mainView === "review-queue"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Inbox className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="truncate">
              {i18n.language.startsWith("zh") ? "审阅队列" : "Review Queue"}
            </span>
          </span>
          {reviewQueueCount > 0 && (
            <span className="rounded-full bg-[var(--status-warning)]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-warning)]">
              {reviewQueueCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => (mainView === "extensions" ? closeExtensions() : openExtensions())}
          className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] transition-colors ${
            mainView === "extensions"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Puzzle className="h-3.5 w-3.5 shrink-0 opacity-80" />
          <span className="truncate">{t("extensions")}</span>
        </button>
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
        role="separator"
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
