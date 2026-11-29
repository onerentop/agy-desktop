import type { Project, RemoteHost, Session, WorktreeProbeResult } from "@agy-desktop/shared";
import type { TFunction } from "i18next";
import {
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  BookOpen,
  Brain,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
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
  Link2,
  MessageSquare,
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
import { type SessionSortMode, useAppStore } from "../../stores/appStore.ts";
import { SessionHoverCard } from "./SessionHoverCard.tsx";

const PAGE_LIMIT = 10;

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
  const { t } = useTranslation();
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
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

  const onMouseDownResize = () => {
    dragging.current = true;
    const onMove = (ev: MouseEvent) => {
      if (!dragging.current) return;
      setSidebarWidth(ev.clientX);
    };
    const onUp = () => {
      dragging.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (sidebarCollapsed) {
    return (
      <aside className="flex w-[48px] shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-3">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => void createSession(null, { reuseEmpty: true })}
            title={t("newSession")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            title={t("search")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            title={t("addProject")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderPlus className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => (mainView === "projects" ? closeProjectsPage() : openProjectsPage())}
            title={t("projectsWorkbenchTitle")}
            className={`flex h-8 w-8 items-center justify-center rounded-lg ${
              mainView === "projects"
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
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
              className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                mainView === "scheduled"
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <CalendarClock className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => (mainView === "extensions" ? closeExtensions() : openExtensions())}
            title={t("extensions")}
            className={`flex h-8 w-8 items-center justify-center rounded-lg ${
              mainView === "extensions"
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Puzzle className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => openSettings()}
            title={t("settings")}
            className={`flex h-8 w-8 items-center justify-center rounded-lg ${
              settingsOpen
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </aside>
    );
  }

  const visibleRegularSessions = sessions.filter((s) => !s.isScheduled && !s.parentSessionId);
  const pinnedSessions = sortSessions(
    visibleRegularSessions.filter((s) => s.pinned && !s.archived),
    sessionSort,
  );
  const tempSessions = sortSessions(
    visibleRegularSessions.filter((s) => s.projectId === null && (!s.pinned || s.archived)),
    sessionSort,
  );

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
    opts?: { showProjectSub?: boolean; keyPrefix?: string },
  ) => {
    const isActive = activeSessionId === sess.id;
    const isRunning = runningSessions[sess.id] === true;
    const pendingCount =
      (pendingPermissionsBySession[sess.id]?.length ?? 0) +
      (pendingAsksBySession[sess.id]?.length ?? 0);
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
      <div
        key={menuKey}
        className={`group relative flex items-center justify-between rounded-lg px-2 py-1 text-[13px] transition-colors ${
          isActive
            ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        } ${sess.archived ? "opacity-65" : ""}`}
      >
        {isRenaming ? (
          <input
            ref={sessionRenameInputRef}
            type="text"
            maxLength={80}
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
                setRenamingSessionId(null);
              }
            }}
            className="w-full rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[12.5px] text-[var(--text-primary)] outline-none ring-1 ring-[var(--border-strong)]"
          />
        ) : (
          <>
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
              className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left"
            >
              {config.sidebarRunningIndicators && pendingCount > 0 ? (
                <span
                  title={t("waitingCount", { count: pendingCount })}
                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-approval)]"
                />
              ) : config.sidebarRunningIndicators && isRunning ? (
                <span
                  title={t("runningCount", { count: 1 })}
                  className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--status-running)]"
                />
              ) : (
                <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-55" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate">{sess.title}</span>
                  {isWorktree && (
                    <span
                      className={`shrink-0 rounded px-1 text-[9.5px] font-medium ${
                        wtMissing || wtHasConflict
                          ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                          : sess.worktreeStatus === "merged"
                            ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                            : sess.worktreeStatus === "cleaned"
                              ? "bg-[var(--ds-tile)] text-[var(--text-muted)]"
                              : "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                      }`}
                    >
                      {wtMissing
                        ? t("wtBadgeMissing")
                        : wtHasConflict
                          ? t("wtBadgeConflict")
                          : sess.worktreeStatus === "merged"
                            ? t("wtBadgeMerged")
                            : sess.worktreeStatus === "cleaned"
                              ? t("wtBadgeCleaned")
                              : t("wtBadgeIsolated")}
                    </span>
                  )}
                  {wtBehind > 0 && !wtMissing && (
                    <span className="shrink-0 rounded bg-[var(--status-warning)]/15 px-1 font-mono text-[9.5px] text-[var(--status-warning)]">
                      ↓{wtBehind}
                    </span>
                  )}
                  {sess.archived && (
                    <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1 text-[9.5px] text-[var(--text-muted)]">
                      {t("archivedTag")}
                    </span>
                  )}
                </div>
                {opts?.showProjectSub && (
                  <div className="truncate text-[10.5px] text-[var(--text-muted)]">{projName}</div>
                )}
              </div>
            </button>

            <div className="ml-1 flex shrink-0 items-center">
              {pendingCount > 0 && config.sidebarRunningIndicators && (
                <span className="mr-1 rounded-full bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-approval)]">
                  {pendingCount}
                </span>
              )}
              <span
                className={`text-[10.5px] text-[var(--text-muted)] ${
                  isMenuOpen ? "hidden" : "group-hover:hidden"
                }`}
              >
                {formatRelativeTime(sess.updatedAt, t)}
              </span>
              <button
                type="button"
                data-sidebar-menu
                aria-label="Session actions"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenProjectMenuId(null);
                  setSortMenuOpen(false);
                  setConfirmDeleteSessionId(null);
                  setOpenSessionMenuId(isMenuOpen ? null : menuKey);
                }}
                className={`rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${
                  isMenuOpen ? "inline-flex" : "hidden group-hover:inline-flex"
                }`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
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
              onClick={() => {
                setOpenSessionMenuId(null);
                void copySessionRef(sess.id);
              }}
              title={t("copySessionRefTooltip")}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Link2 className="h-3.5 w-3.5 text-indigo-400" />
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
              <ClipboardCopy className="h-3.5 w-3.5 text-emerald-400" />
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
              <FileText className="h-3.5 w-3.5 text-rose-400" />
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
              <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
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
    );
  };

  return (
    <aside
      style={{ width: sidebarWidth }}
      className="relative flex shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]"
    >
      {/* Top Actions + Sidebar Collapse */}
      <div className="flex items-center gap-1.5 p-2.5 pb-1.5">
        <button
          type="button"
          onClick={() => void createSession(null, { reuseEmpty: true })}
          className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
        >
          <Plus className="h-4 w-4" />
          <span className="truncate">{t("newSession")}</span>
        </button>

        {/* Sort & Show Archived Menu */}
        <div className="relative" data-sidebar-menu>
          <button
            type="button"
            title={t("sortRecent")}
            onClick={() => {
              setOpenSessionMenuId(null);
              setOpenProjectMenuId(null);
              setSortMenuOpen((o) => !o);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)] ${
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
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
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
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Pinned, Projects & Temporary Sessions */}
      <div className="flex-1 overflow-y-auto px-2 pb-3" onScroll={clearHoverCard}>
        {/* Global PINNED Section */}
        {pinnedSessions.length > 0 && (
          <div className="mb-3">
            <div className="mt-1 flex items-center justify-between px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              <span>{t("pinned")}</span>
              <span>{pinnedSessions.length}</span>
            </div>
            <div className="flex flex-col gap-0.5">
              {pinnedSessions.map((sess) =>
                renderSessionRow(sess, { showProjectSub: true, keyPrefix: "pinned" }),
              )}
            </div>
          </div>
        )}

        {/* Projects Section */}
        <div className="mt-1 flex items-center justify-between px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
          <button
            type="button"
            onClick={() => (mainView === "projects" ? closeProjectsPage() : openProjectsPage())}
            className="uppercase tracking-wide hover:text-[var(--text-primary)]"
          >
            {t("projects")}
          </button>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setCloneModalOpen(true)}
              title={t("cloneRepoBtn")}
              className="rounded p-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void openProjectDialog()}
              title={t("addProject")}
              className="rounded p-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {projects.length === 0 ? (
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            className="mx-1 mt-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] px-3 py-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>{t("addProject")}</span>
          </button>
        ) : (
          <div className="flex flex-col gap-1">
            {projects.map((proj) => {
              const isCollapsed = Boolean(collapsedProjects[proj.id]);
              const allProjSessions = visibleRegularSessions.filter((s) => s.projectId === proj.id);
              const projSessions = sortSessions(
                allProjSessions.filter((s) => !s.pinned || s.archived),
                sessionSort,
              );
              const showAll = Boolean(expandedLimits[proj.id]);
              const visibleSessions = showAll ? projSessions : projSessions.slice(0, PAGE_LIMIT);
              const hiddenCount = projSessions.length - visibleSessions.length;

              const runningCount = allProjSessions.filter((s) => runningSessions[s.id]).length;
              const waitingCount = allProjSessions.reduce(
                (acc, s) =>
                  acc +
                  (pendingPermissionsBySession[s.id]?.length ?? 0) +
                  (pendingAsksBySession[s.id]?.length ?? 0),
                0,
              );
              const isProjMenuOpen = openProjectMenuId === proj.id;
              const isRenamingProj = renamingProjectId === proj.id;

              return (
                <div key={proj.id} className="mt-0.5">
                  <div className="group relative flex items-center justify-between rounded-md px-1.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
                    {isRenamingProj ? (
                      <input
                        ref={projectRenameInputRef}
                        type="text"
                        maxLength={80}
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
                            setRenamingProjectId(null);
                          }
                        }}
                        className="w-full rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-xs text-[var(--text-primary)] outline-none ring-1 ring-[var(--border-strong)]"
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
                            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                          )}
                          {proj.pinned ? (
                            <Star className="h-3.5 w-3.5 shrink-0 fill-current text-[var(--status-warning)]" />
                          ) : (
                            <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                          )}
                          <span className="truncate text-[var(--text-primary)]">{proj.name}</span>
                          {proj.remoteHostId && (
                            <span
                              title={proj.remotePath ?? undefined}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--status-running)]/15 px-1 text-[9.5px] font-medium text-[var(--status-running)]"
                            >
                              <Server className="h-2.5 w-2.5" />
                              {t("sshBadgePrefix")}
                              {remoteHostById.get(proj.remoteHostId)?.name
                                ? ` · ${remoteHostById.get(proj.remoteHostId)?.name}`
                                : ""}
                            </span>
                          )}
                          {proj.roots.length > 1 && (
                            <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1 text-[9.5px] text-[var(--text-muted)]">
                              +{proj.roots.length - 1}
                            </span>
                          )}
                        </button>

                        {/* Project-level Running / Waiting Pills (visible even when collapsed) */}
                        {config.sidebarRunningIndicators &&
                          (runningCount > 0 || waitingCount > 0) && (
                            <div className="mx-1 flex shrink-0 items-center gap-1">
                              {runningCount > 0 && (
                                <span
                                  title={t("runningCount", { count: runningCount })}
                                  className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-running)]"
                                >
                                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-running)]" />
                                  {runningCount}
                                </span>
                              )}
                              {waitingCount > 0 && (
                                <span
                                  title={t("waitingCount", { count: waitingCount })}
                                  className="inline-flex items-center gap-1 rounded-full bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-approval)]"
                                >
                                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-approval)]" />
                                  {waitingCount}
                                </span>
                              )}
                            </div>
                          )}

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            title={t("newSession")}
                            onClick={() => void createSession(proj.id, { reuseEmpty: true })}
                            className="rounded p-0.5 opacity-0 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] group-hover:opacity-100"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-sidebar-menu
                            aria-label="Project actions"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenSessionMenuId(null);
                              setSortMenuOpen(false);
                              setOpenProjectMenuId(isProjMenuOpen ? null : proj.id);
                            }}
                            className={`rounded p-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${
                              isProjMenuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                            }`}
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
                    <div className="ml-2 mt-0.5 flex flex-col gap-0.5 border-l border-[var(--border-subtle)] pl-2">
                      {visibleSessions.map((sess) => renderSessionRow(sess))}
                      {hiddenCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedLimits((prev) => ({ ...prev, [proj.id]: true }))
                          }
                          className="rounded-md px-2 py-1 text-left text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
        <div className="mt-4 flex items-center justify-between px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
          <span>{t("temporary")}</span>
          <button
            type="button"
            onClick={() => void createSession(null, { reuseEmpty: true })}
            title={t("newTemporarySession")}
            className="rounded p-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
              className="rounded-md px-2 py-1 text-left text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {t("loadMore", { count: tempSessions.length - PAGE_LIMIT })}
            </button>
          )}
        </div>
      </div>

      {/* Footer: Projects + Scheduled + Extensions + Antigravity status + Settings */}
      <div className="flex flex-col gap-0.5 border-t border-[var(--border-subtle)] p-2">
        <button
          type="button"
          onClick={() => (mainView === "projects" ? closeProjectsPage() : openProjectsPage())}
          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors ${
            mainView === "projects"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <FolderGit2 className="h-4 w-4" />
          <span>{t("projects")}</span>
        </button>
        {config.showScheduledNav && (
          <button
            type="button"
            onClick={() => (mainView === "scheduled" ? closeScheduled() : openScheduled())}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors ${
              mainView === "scheduled"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <CalendarClock className="h-4 w-4" />
            <span>{t("scheduled")}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => (mainView === "extensions" ? closeExtensions() : openExtensions())}
          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors ${
            mainView === "extensions"
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Puzzle className="h-4 w-4" />
          <span>{t("extensions")}</span>
        </button>
        <button
          type="button"
          onClick={() => openSettings("import-sessions")}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <FileUp className="h-4 w-4" />
          <span>{t("tabImportSessions")}</span>
        </button>
        <button
          type="button"
          onClick={() => openSettings()}
          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] transition-colors ${
            settingsOpen
              ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span className="flex items-center gap-2">
            <Settings className="h-4 w-4" />
            <span>{t("settings")}</span>
          </span>
          <span className="flex items-center gap-1.5 text-[11px]">
            <span
              className={`h-2 w-2 rounded-full ${
                authStatus?.authenticated
                  ? "bg-[var(--status-success)]"
                  : "bg-[var(--status-warning)]"
              }`}
            />
            <span className="text-[var(--text-muted)]">
              {authStatus?.authenticated ? t("authShortReady") : t("authShortLogin")}
            </span>
          </span>
        </button>
      </div>

      {/* Resize handle (double-click resets to 275px) */}
      <hr
        aria-orientation="vertical"
        onMouseDown={onMouseDownResize}
        onDoubleClick={resetSidebarWidth}
        className="absolute top-0 right-0 m-0 h-full w-1 cursor-col-resize border-0 bg-transparent hover:bg-[var(--border-strong)]"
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
