import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type Project,
  type Session,
} from "@agy-desktop/shared";
import {
  Archive,
  ArrowUpDown,
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  GitBranch,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Server,
  Star,
  X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useMemo, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import { formatRelativeTime } from "../utils/format.ts";
import { DrawerBotsSection } from "./DrawerBotsSection.tsx";
import { SessionActionSheet } from "./SessionActionSheet.tsx";
import { showToast } from "./ToastHost.tsx";

const LazyProjectMemorySheet = lazy(() => import("../screens/hosts/BotMemorySheet.tsx"));

export type MobileSessionSortMode = "recent" | "created" | "oldest" | "name";

const PAGE_LIMIT = 10;
const COLLAPSED_PROJECTS_KEY = "agy.mobile.collapsed_projects.v1";
const SESSION_SORT_KEY = "agy.mobile.session_sort.v1";

interface SessionDrawerProps {
  open: boolean;
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
  onForkCompleted?: (sessionId: string) => void;
  onOpenNewSession: (projectId?: string | null) => void;
  initialShowArchived?: boolean;
  initialQuery?: string;
}

function loadCollapsedProjects(): Record<string, boolean> {
  try {
    const raw = globalThis.localStorage?.getItem(COLLAPSED_PROJECTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function saveCollapsedProjects(next: Record<string, boolean>): void {
  try {
    globalThis.localStorage?.setItem(COLLAPSED_PROJECTS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage limits
  }
}

function loadSessionSort(): MobileSessionSortMode {
  try {
    const raw = globalThis.localStorage?.getItem(SESSION_SORT_KEY);
    if (raw === "recent" || raw === "created" || raw === "oldest" || raw === "name") {
      return raw;
    }
  } catch {
    // ignore
  }
  return "recent";
}

function saveSessionSort(mode: MobileSessionSortMode): void {
  try {
    globalThis.localStorage?.setItem(SESSION_SORT_KEY, mode);
  } catch {
    // ignore
  }
}

function sortSessions(list: Session[], sortMode: MobileSessionSortMode): Session[] {
  const copy = [...list];
  copy.sort((a, b) => {
    switch (sortMode) {
      case "created":
        return b.createdAt - a.createdAt;
      case "oldest":
        return a.createdAt - b.createdAt;
      case "name":
        return (a.title || "").localeCompare(b.title || "");
      default:
        return b.updatedAt - a.updatedAt;
    }
  });
  return copy;
}

function collectAncestorIds(sessions: Session[], targetId: string | null): Set<string> {
  const result = new Set<string>();
  if (!targetId) return result;
  const byId = new Map<string, Session>();
  for (const s of sessions) byId.set(s.id, s);
  let cur = byId.get(targetId);
  let guard = 0;
  while (cur?.parentSessionId && guard < 10) {
    if (result.has(cur.parentSessionId)) break;
    result.add(cur.parentSessionId);
    cur = byId.get(cur.parentSessionId);
    guard += 1;
  }
  return result;
}

const SORT_LABELS: Record<MobileSessionSortMode, string> = {
  recent: "最近活跃",
  created: "最新创建",
  oldest: "最早创建",
  name: "按名称",
};

export function SessionDrawer({
  open,
  onClose,
  onSelectSession,
  onForkCompleted,
  onOpenNewSession,
  initialShowArchived = false,
  initialQuery = "",
}: SessionDrawerProps) {
  const projects = useMobileStore((s) => s.projects);
  const sessions = useMobileStore((s) => s.sessions);
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const transcriptRunning = useMobileStore((s) => s.transcript.isRunning);
  const approvals = useMobileStore((s) => s.approvals);
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const syncing = useMobileStore((s) => s.syncing);
  const longTermMemoryConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const syncAll = useMobileStore((s) => s.syncAll);

  const [query, setQuery] = useState(initialQuery);
  const [sortMode, setSortMode] = useState<MobileSessionSortMode>(() => loadSessionSort());
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>(() =>
    loadCollapsedProjects(),
  );
  const [expandedLimits, setExpandedLimits] = useState<Record<string, boolean>>({});
  const [expandedSessionTrees, setExpandedSessionTrees] = useState<Record<string, boolean>>({});
  const [showArchived, setShowArchived] = useState(initialShowArchived);
  const [archivedExpanded, setArchivedExpanded] = useState(true);
  const [actionSessionId, setActionSessionId] = useState<string | null>(null);
  const [memoryProject, setMemoryProject] = useState<Project | null>(null);

  useEscapeToClose(open, onClose, !actionSessionId && !memoryProject);

  const activeHost = hosts.find((h) => h.id === activeHostId) ?? null;
  const normalizedQuery = query.trim().toLowerCase();

  const toggleProjectCollapsed = useCallback((projectId: string) => {
    setCollapsedProjects((prev) => {
      const next = { ...prev, [projectId]: !prev[projectId] };
      saveCollapsedProjects(next);
      return next;
    });
  }, []);

  const handleChangeSort = useCallback((nextMode: MobileSessionSortMode) => {
    setSortMode(nextMode);
    saveSessionSort(nextMode);
    setSortMenuOpen(false);
  }, []);

  const approvalCountsBySession = useMemo(() => {
    const map = new Map<string, number>();
    if (!open) return map;
    const bump = (sid: string) => map.set(sid, (map.get(sid) ?? 0) + 1);
    for (const p of approvals.permissions) bump(p.sessionId);
    for (const a of approvals.asks) bump(a.sessionId);
    for (const pl of approvals.plans) {
      if (pl.status === "pending") bump(pl.sessionId);
    }
    return map;
  }, [open, approvals]);

  const projectById = useMemo(() => {
    const map = new Map<string, Project>();
    if (!open) return map;
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [open, projects]);

  const isSessionRunning = useCallback(
    (s: Session) => (s.id === activeSessionId && transcriptRunning) || s.workerStatus === "running",
    [activeSessionId, transcriptRunning],
  );

  // Build Desktop-identical parent-child subagent session tree
  const childrenByParentId = useMemo(() => {
    const map = new Map<string, Session[]>();
    if (!open) return map;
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
  }, [open, sessions]);

  const activeAncestorIds = useMemo(
    () => (open ? collectAncestorIds(sessions, activeSessionId) : new Set<string>()),
    [open, sessions, activeSessionId],
  );

  const subagentSummaryByParentId = useMemo(() => {
    const summary = new Map<string, { total: number; running: number; pending: number }>();
    if (!open) return summary;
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
        running += (isSessionRunning(kid) ? 1 : 0) + sub.running;
        pending += (approvalCountsBySession.get(kid.id) ?? 0) + sub.pending;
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
  }, [open, sessions, childrenByParentId, isSessionRunning, approvalCountsBySession]);

  const doesSessionOrDescendantMatch = useCallback(
    (s: Session, visited = new Set<string>()): boolean => {
      if (!normalizedQuery) return true;
      const projName = s.projectId ? (projectById.get(s.projectId)?.name ?? "") : "临时会话";
      if (
        (s.title || "未命名会话").toLowerCase().includes(normalizedQuery) ||
        projName.toLowerCase().includes(normalizedQuery) ||
        (s.workerRole || "").toLowerCase().includes(normalizedQuery)
      ) {
        return true;
      }
      const kids = childrenByParentId.get(s.id) ?? [];
      for (const kid of kids) {
        if (visited.has(kid.id)) continue;
        visited.add(kid.id);
        if (doesSessionOrDescendantMatch(kid, visited)) return true;
      }
      return false;
    },
    [normalizedQuery, projectById, childrenByParentId],
  );

  const isTreeExpanded = useCallback(
    (sessionId: string): boolean => {
      if (normalizedQuery) return true;
      const explicit = expandedSessionTrees[sessionId];
      if (explicit !== undefined) return explicit;
      if (activeAncestorIds.has(sessionId)) return true;
      const sub = subagentSummaryByParentId.get(sessionId);
      return Boolean(sub && (sub.running > 0 || sub.pending > 0));
    },
    [normalizedQuery, expandedSessionTrees, activeAncestorIds, subagentSummaryByParentId],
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

  // Compute root regular sessions (filter scheduled & nested children, degrade orphans to root)
  const {
    visibleProjects,
    pinnedSessions,
    tempSessions,
    archivedSessions,
    totalArchivedCount,
    orphanProjectGroups,
    sessionsByProjectId,
    projectStatsById,
    totalRootCount,
    visibleRootCount,
  } = useMemo(() => {
    if (!open) {
      return {
        visibleProjects: [] as Project[],
        pinnedSessions: [] as Session[],
        tempSessions: [] as Session[],
        archivedSessions: [] as Session[],
        totalArchivedCount: 0,
        orphanProjectGroups: [] as Array<{ id: string; title: string; items: Session[] }>,
        sessionsByProjectId: new Map<string, Session[]>(),
        projectStatsById: new Map<string, { runningCount: number; waitingCount: number }>(),
        totalRootCount: 0,
        visibleRootCount: 0,
      };
    }

    const activeNonArchivedIdSet = new Set<string>();
    for (const s of sessions) {
      if (!s.isScheduled && !s.archived) activeNonArchivedIdSet.add(s.id);
    }

    const rootRegular = sessions.filter((s) => {
      if (s.isScheduled || s.archived) return false;
      if (!s.parentSessionId) return true;
      // Degrade orphan active child sessions to root so they never vanish
      return !activeNonArchivedIdSet.has(s.parentSessionId);
    });

    const filteredRoots = normalizedQuery
      ? rootRegular.filter((s) => doesSessionOrDescendantMatch(s))
      : rootRegular;

    const rawArchived = sessions.filter((s) => !s.isScheduled && Boolean(s.archived));
    const filteredArchived = normalizedQuery
      ? rawArchived.filter((s) => doesSessionOrDescendantMatch(s))
      : rawArchived;
    const archived = sortSessions(filteredArchived, sortMode);

    const pinned = sortSessions(
      filteredRoots.filter((s) => Boolean(s.pinned)),
      sortMode,
    );

    const ltmCfg = longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const activeBots = ltmCfg.bots.length > 0 ? ltmCfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    const validBotIdSet = new Set(activeBots.map((b) => b.id));

    const temp = sortSessions(
      filteredRoots.filter(
        (s) =>
          s.projectId === null &&
          (!s.botId || !validBotIdSet.has(s.botId)) &&
          !(s.participantBotIds && s.participantBotIds.length >= 2) &&
          !s.pinned,
      ),
      sortMode,
    );

    const byProj = new Map<string, Session[]>();
    const statsByProj = new Map<string, { runningCount: number; waitingCount: number }>();
    for (const s of filteredRoots) {
      if (!s.projectId || s.pinned) continue;
      if (s.participantBotIds && s.participantBotIds.length >= 2) continue;
      const list = byProj.get(s.projectId);
      if (list) list.push(s);
      else byProj.set(s.projectId, [s]);

      const sub = subagentSummaryByParentId.get(s.id);
      const runDelta = (isSessionRunning(s) ? 1 : 0) + (sub?.running ?? 0);
      const waitDelta = (approvalCountsBySession.get(s.id) ?? 0) + (sub?.pending ?? 0);
      const existing = statsByProj.get(s.projectId);
      if (existing) {
        existing.runningCount += runDelta;
        existing.waitingCount += waitDelta;
      } else {
        statsByProj.set(s.projectId, { runningCount: runDelta, waitingCount: waitDelta });
      }
    }
    for (const [pid, list] of byProj.entries()) {
      byProj.set(pid, sortSessions(list, sortMode));
    }

    // Order projects exactly like Desktop: pinned projects first, preserving backend order
    const activeProjs = projects
      .filter((p) => !p.archived)
      .slice()
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

    const activeProjIdSet = new Set(activeProjs.map((p) => p.id));

    const displayedProjects = normalizedQuery
      ? activeProjs.filter(
          (p) =>
            p.name.toLowerCase().includes(normalizedQuery) || (byProj.get(p.id)?.length ?? 0) > 0,
        )
      : activeProjs;

    // Fallback for sessions referencing a projectId not yet present in `projects`
    const orphans: Array<{ id: string; title: string; items: Session[] }> = [];
    for (const [pid, items] of byProj.entries()) {
      if (!activeProjIdSet.has(pid) && items.length > 0) {
        orphans.push({
          id: pid,
          title: projectById.get(pid)?.name ?? "项目会话",
          items,
        });
      }
    }

    return {
      visibleProjects: displayedProjects,
      pinnedSessions: pinned,
      tempSessions: temp,
      archivedSessions: archived,
      totalArchivedCount: rawArchived.length,
      orphanProjectGroups: orphans,
      sessionsByProjectId: byProj,
      projectStatsById: statsByProj,
      totalRootCount: rootRegular.length,
      visibleRootCount: filteredRoots.length,
    };
  }, [
    open,
    sessions,
    projects,
    projectById,
    sortMode,
    normalizedQuery,
    doesSessionOrDescendantMatch,
    isSessionRunning,
    subagentSummaryByParentId,
    approvalCountsBySession,
    longTermMemoryConfig,
  ]);

  const sessionsByBotId = useMemo(() => {
    const map = new Map<string, Session[]>();
    if (!open) return map;
    for (const s of sessions) {
      if (s.archived || s.isScheduled || s.parentSessionId || !s.botId) continue;
      if (!doesSessionOrDescendantMatch(s)) continue;
      const list = map.get(s.botId);
      if (list) list.push(s);
      else map.set(s.botId, [s]);
    }
    for (const [bid, list] of map.entries()) {
      map.set(bid, sortSessions(list, sortMode));
    }
    return map;
  }, [open, sessions, sortMode, doesSessionOrDescendantMatch]);

  const hasVisibleArchived =
    archivedSessions.length > 0 && (showArchived || Boolean(normalizedQuery));
  const matchedSearchCount = visibleRootCount + archivedSessions.length;
  const totalSearchCount = totalRootCount + totalArchivedCount;

  const actionSession = useMemo(
    () => (actionSessionId ? (sessions.find((s) => s.id === actionSessionId) ?? null) : null),
    [sessions, actionSessionId],
  );

  const renderSessionRow = (
    sess: Session,
    opts?: { showProjectSub?: boolean; keyPrefix?: string; depth?: number },
  ) => {
    const depth = opts?.depth ?? 0;
    const isChildNode = depth > 0;
    const isActive = sess.id === activeSessionId;
    const isRunning = isSessionRunning(sess);
    const pendingCount = approvalCountsBySession.get(sess.id) ?? 0;
    const directChildren = sess.archived ? [] : (childrenByParentId.get(sess.id) ?? []);
    const subSummary = subagentSummaryByParentId.get(sess.id);
    const subagentCount = subSummary?.total ?? 0;
    const subagentRunningCount = subSummary?.running ?? 0;
    const hasChildren = directChildren.length > 0 && depth < 4;
    const expanded = hasChildren && isTreeExpanded(sess.id);
    const projName = sess.projectId
      ? (projectById.get(sess.projectId)?.name ?? "临时会话")
      : "临时会话";
    const isWorktree = Boolean(sess.worktreePath);
    const hasMetaLine = Boolean(
      opts?.showProjectSub || isWorktree || subagentCount > 0 || (isChildNode && sess.workerRole),
    );
    const rowKey = `${opts?.keyPrefix ?? "main"}:${sess.id}`;

    return (
      <div key={rowKey} className="flex flex-col">
        <div
          className={`relative flex items-center justify-between gap-1 rounded-[11px] border px-2 py-1.5 transition-colors ${
            isActive
              ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
          }`}
        >
          {isActive ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-2 bottom-2 left-0.5 w-[2.5px] rounded-full bg-[var(--accent-brand)]"
            />
          ) : null}

          {hasChildren ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? "收起子智能体会话" : `展开 ${subagentCount} 个子智能体会话`}
              onClick={(e) => {
                e.stopPropagation();
                toggleTreeExpanded(sess.id);
              }}
              className="-ml-1 flex h-8 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              onSelectSession(sess.id);
              onClose();
            }}
            className="flex min-w-0 flex-1 items-start gap-1.5 pl-0 text-left"
          >
            {/* Desktop-matching Status Breathing Dot */}
            <span className="mt-[6px] flex h-2 w-2 shrink-0 items-center justify-center">
              {pendingCount > 0 ? (
                <span
                  title={`${pendingCount} 项待审批`}
                  className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)] ring-2 ring-[var(--status-warning-soft)]"
                />
              ) : isRunning ? (
                <span
                  title="运行中"
                  className="animate-agy-breathe h-1.5 w-1.5 rounded-full bg-[var(--status-running)] ring-2 ring-[var(--accent-brand-soft)]"
                />
              ) : (
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isActive ? "bg-[var(--accent-brand)]" : "bg-[var(--text-muted)]/45"
                  }`}
                />
              )}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span
                  className={`truncate leading-snug ${
                    isChildNode ? "text-[12px]" : "text-[13px]"
                  } ${
                    isActive
                      ? "font-semibold text-[var(--accent-brand-text)]"
                      : "font-medium text-[var(--text-primary)]"
                  }`}
                >
                  {sess.title === "New Session" ? "新会话" : sess.title || "未命名会话"}
                </span>
              </div>

              {hasMetaLine ? (
                <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden text-[10.5px] text-[var(--text-muted)]">
                  {isChildNode && sess.workerRole ? (
                    <span className="max-w-[110px] shrink-0 truncate rounded bg-[var(--bg-subtle)] px-1.5 py-px text-[9.5px] text-[var(--text-secondary)]">
                      {sess.workerRole}
                    </span>
                  ) : null}
                  {opts?.showProjectSub ? <span className="truncate">{projName}</span> : null}
                  {isWorktree ? (
                    <span className="inline-flex max-w-[110px] shrink-0 items-center gap-0.5 rounded bg-[var(--accent-brand-soft)] px-1 py-px font-mono text-[9.5px] font-medium text-[var(--accent-brand)]">
                      <GitBranch className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">{sess.worktreeBranch || "隔离分支"}</span>
                    </span>
                  ) : null}
                  {subagentCount > 0 ? (
                    <span
                      className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px font-mono text-[9.5px] ${
                        subagentRunningCount > 0
                          ? "bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <Bot className="h-2.5 w-2.5 opacity-80" />
                      <span>
                        {subagentRunningCount > 0
                          ? `${subagentRunningCount}/${subagentCount}`
                          : subagentCount}
                      </span>
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            {pendingCount > 0 ? (
              <span className="flex h-[17px] min-w-[17px] shrink-0 items-center justify-center rounded-full bg-[var(--status-warning)] px-1 text-[10px] font-bold leading-none text-[var(--text-on-warning,#131316)]">
                {pendingCount > 99 ? "99+" : pendingCount}
              </span>
            ) : null}
            <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
              {formatRelativeTime(sess.updatedAt)}
            </span>
            <button
              type="button"
              aria-label={`更多会话操作：${sess.title || "未命名会话"}`}
              title="会话操作"
              onClick={(e) => {
                e.stopPropagation();
                setActionSessionId(sess.id);
              }}
              className="ml-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] enabled:active:scale-[0.96]"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {expanded ? (
          <div className="mt-0.5 ml-2.5 flex flex-col gap-0.5 border-l border-[var(--border-hairline)] pl-1.5">
            {directChildren.map((child) =>
              renderSessionRow(child, {
                showProjectSub: false,
                keyPrefix: `${opts?.keyPrefix ?? "main"}:child`,
                depth: depth + 1,
              }),
            )}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      {open ? (
        <button
          type="button"
          aria-label="关闭会话抽屉"
          onClick={onClose}
          className="animate-fade-in fixed inset-0 z-30 bg-[var(--bg-scrim)] backdrop-blur-[3px] lg:hidden"
        />
      ) : null}

      <aside
        aria-label="项目与会话列表"
        aria-hidden={!open}
        inert={!open || undefined}
        className={`safe-pt safe-pb hairline-r drawer-spring fixed inset-y-0 left-0 z-40 flex w-[min(86vw,312px)] flex-col bg-[var(--bg-sidebar)] shadow-[var(--shadow-float)] lg:static lg:z-auto lg:w-[276px] lg:shrink-0 lg:translate-x-0 lg:shadow-none ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Top Bar: New Session CTA + Sort + Refresh + Close (matching Desktop Sidebar header) */}
        <div className="hairline-b flex shrink-0 items-center gap-1.5 px-2.5 pb-2.5 pt-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenNewSession(null);
            }}
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] font-semibold text-[var(--text-primary)] shadow-[var(--shadow-card)] transition enabled:active:scale-[0.96]"
          >
            <Plus className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate">新建会话</span>
          </button>

          <div className="relative shrink-0">
            <button
              type="button"
              aria-label="排序会话"
              title={`当前排序：${SORT_LABELS[sortMode]}`}
              onClick={() => setSortMenuOpen((o) => !o)}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-[11px] transition enabled:active:scale-[0.96] ${
                sortMenuOpen
                  ? "bg-[var(--bg-active)] text-[var(--accent-brand)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
            </button>

            {sortMenuOpen ? (
              <div
                role="menu"
                className="porcelain-card absolute top-full right-0 z-50 mt-1 w-36 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[12px] shadow-[var(--shadow-float)]"
              >
                {(["recent", "created", "oldest", "name"] as MobileSessionSortMode[]).map(
                  (mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="menuitem"
                      onClick={() => handleChangeSort(mode)}
                      className={`flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left transition enabled:active:scale-[0.96] ${
                        sortMode === mode
                          ? "bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span>{SORT_LABELS[mode]}</span>
                    </button>
                  ),
                )}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => {
              void syncAll().then(() => {
                const err = useMobileStore.getState().connectionError;
                if (err) {
                  showToast(err, "error");
                } else {
                  showToast("会话列表已刷新", "success");
                }
              });
            }}
            disabled={syncing}
            aria-label="刷新会话列表"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96] disabled:opacity-45"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="收起抽屉"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search Bar */}
        <div className="px-2.5 pb-2 pt-2">
          <div className="flex min-h-[38px] items-center gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 transition-colors focus-within:border-[var(--accent-brand)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--accent-brand)]/25">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`搜索 ${totalRootCount > 0 ? `${totalRootCount} 个` : ""}会话…`}
              aria-label="搜索会话"
              className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus-visible:outline-none"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="清空搜索"
                className="-mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-active)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Scrollable Desktop-identical Sections: Pinned -> Projects -> Temporary */}
        <div className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-2 pb-6 pt-1">
          {!open ? null : (
            <>
              {normalizedQuery ? (
                <div className="mb-2 px-2 text-[11px] text-[var(--text-muted)]">
                  匹配 {matchedSearchCount} / {totalSearchCount} 个会话
                </div>
              ) : null}

              {pinnedSessions.length === 0 &&
              visibleProjects.length === 0 &&
              orphanProjectGroups.length === 0 &&
              tempSessions.length === 0 &&
              !hasVisibleArchived ? (
                <div className="px-3 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                  {normalizedQuery
                    ? `未找到包含「${query.trim()}」的会话`
                    : "暂无远程会话，点击上方「新建会话」开始任务。"}
                </div>
              ) : (
                <>
                  {/* Global PINNED Section */}
                  {pinnedSessions.length > 0 ? (
                    <div className="mb-3">
                      <div className="mb-1 flex items-center justify-between px-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        <span>已置顶</span>
                        <span className="font-mono tabular-nums">{pinnedSessions.length}</span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        {pinnedSessions.map((sess) =>
                          renderSessionRow(sess, { showProjectSub: true, keyPrefix: "pinned" }),
                        )}
                      </div>
                    </div>
                  ) : null}

                  {/* BOTS Section (Personal Long-Term Memory Assistants) */}
                  <DrawerBotsSection
                    open={open}
                    normalizedQuery={normalizedQuery}
                    sessionsByBotId={sessionsByBotId}
                    activeSessionId={activeSessionId}
                    onSelectSession={onSelectSession}
                    onClose={onClose}
                  />

                  {/* PROJECTS Section (collapsible with running/pending indicators & tree rail) */}
                  {visibleProjects.length > 0 || orphanProjectGroups.length > 0 ? (
                    <div className="mb-3">
                      <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        <span>项目</span>
                        <span className="font-mono tabular-nums">
                          {visibleProjects.length + orphanProjectGroups.length}
                        </span>
                      </div>

                      <div className="flex flex-col gap-1">
                        {visibleProjects.map((proj) => {
                          const isCollapsed =
                            !normalizedQuery && Boolean(collapsedProjects[proj.id]);
                          const projSessions = sessionsByProjectId.get(proj.id) ?? [];
                          const showAll =
                            Boolean(expandedLimits[proj.id]) || Boolean(normalizedQuery);
                          const visibleSessions = showAll
                            ? projSessions
                            : projSessions.slice(0, PAGE_LIMIT);
                          const hiddenCount = projSessions.length - visibleSessions.length;

                          const stats = projectStatsById.get(proj.id);
                          const runningCount = stats?.runningCount ?? 0;
                          const waitingCount = stats?.waitingCount ?? 0;

                          return (
                            <div key={proj.id}>
                              <div className="flex items-center justify-between gap-1 rounded-[9px] px-1.5 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]">
                                <button
                                  type="button"
                                  onClick={() => toggleProjectCollapsed(proj.id)}
                                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                >
                                  {isCollapsed ? (
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                                  )}
                                  {proj.pinned ? (
                                    <Star className="h-3.5 w-3.5 shrink-0 fill-current text-[var(--status-warning)]" />
                                  ) : proj.remoteHostId ? (
                                    <Server className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
                                  ) : (
                                    <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                  )}
                                  <span className="truncate font-semibold text-[var(--text-primary)]">
                                    {proj.name}
                                  </span>
                                  {Array.isArray(proj.roots) && proj.roots.length > 1 ? (
                                    <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1 py-px font-mono text-[9.5px] text-[var(--text-muted)]">
                                      +{proj.roots.length - 1}
                                    </span>
                                  ) : null}
                                </button>

                                <div className="flex shrink-0 items-center gap-1">
                                  {runningCount > 0 ? (
                                    <span
                                      title={`${runningCount} 个运行中`}
                                      className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-brand-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--accent-brand)]"
                                    >
                                      <span className="animate-agy-breathe h-1.5 w-1.5 rounded-full bg-[var(--status-running)]" />
                                      {runningCount}
                                    </span>
                                  ) : null}
                                  {waitingCount > 0 ? (
                                    <span
                                      title={`${waitingCount} 项待审批`}
                                      className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--status-warning-fg)]"
                                    >
                                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]" />
                                      {waitingCount}
                                    </span>
                                  ) : null}
                                  <button
                                    type="button"
                                    aria-label={`管理 ${proj.name} 长期记忆`}
                                    title={`管理 ${proj.name} 长期记忆`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setMemoryProject(proj);
                                    }}
                                    className={`inline-flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors hover:bg-[var(--bg-surface)] enabled:active:scale-[0.96] ${
                                      proj.longTermMemoryEnabled &&
                                      longTermMemoryConfig?.enabled &&
                                      longTermMemoryConfig?.baseUrl?.trim()
                                        ? "text-[var(--status-success-fg)]"
                                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    }`}
                                  >
                                    <Brain className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`在 ${proj.name} 新建会话`}
                                    title={`在 ${proj.name} 新建会话`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onClose();
                                      onOpenNewSession(proj.id);
                                    }}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--accent-brand)] enabled:active:scale-[0.96]"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>

                              {!isCollapsed ? (
                                <div className="ml-2.5 mt-0.5 flex flex-col gap-0.5 border-l border-[var(--border-hairline)] pl-1.5">
                                  {visibleSessions.length === 0 ? (
                                    <div className="px-2 py-1 text-[11px] text-[var(--text-muted)]/75">
                                      暂无会话
                                    </div>
                                  ) : (
                                    visibleSessions.map((sess) => renderSessionRow(sess))
                                  )}
                                  {hiddenCount > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedLimits((prev) => ({ ...prev, [proj.id]: true }))
                                      }
                                      className="rounded-lg px-2 py-1 text-left text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                    >
                                      展开更多（剩余 {hiddenCount} 条）
                                    </button>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}

                        {orphanProjectGroups.map((group) => (
                          <div key={group.id}>
                            <div className="flex items-center justify-between px-2 py-1 text-[12px] font-semibold text-[var(--text-primary)]">
                              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                                <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                <span className="truncate">{group.title}</span>
                              </span>
                            </div>
                            <div className="ml-2.5 mt-0.5 flex flex-col gap-0.5 border-l border-[var(--border-hairline)] pl-1.5">
                              {group.items.map((sess) => renderSessionRow(sess))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* TEMPORARY Sessions Section */}
                  {tempSessions.length > 0 || !normalizedQuery ? (
                    <div className="mt-2">
                      <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        <span>临时会话</span>
                        <button
                          type="button"
                          aria-label="新建临时会话"
                          title="新建临时会话"
                          onClick={() => {
                            onClose();
                            onOpenNewSession(null);
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--accent-brand)] enabled:active:scale-[0.96]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        {tempSessions.length === 0 ? (
                          <div className="px-2 py-1 text-[11px] text-[var(--text-muted)]/75">
                            暂无临时会话
                          </div>
                        ) : (
                          (expandedLimits.__temp__ || normalizedQuery
                            ? tempSessions
                            : tempSessions.slice(0, PAGE_LIMIT)
                          ).map((sess) => renderSessionRow(sess))
                        )}
                        {!expandedLimits.__temp__ &&
                        !normalizedQuery &&
                        tempSessions.length > PAGE_LIMIT ? (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLimits((prev) => ({ ...prev, __temp__: true }))
                            }
                            className="rounded-lg px-2 py-1 text-left text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            展开更多（剩余 {tempSessions.length - PAGE_LIMIT} 条）
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {/* ARCHIVED Sessions Section (matching Desktop Sidebar) */}
                  {hasVisibleArchived ? (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => setArchivedExpanded((v) => !v)}
                        className="mb-1 flex w-full items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
                      >
                        <span className="inline-flex items-center gap-1">
                          {archivedExpanded ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                          <span>已归档</span>
                        </span>
                        <span className="font-mono tabular-nums">{archivedSessions.length}</span>
                      </button>
                      {archivedExpanded ? (
                        <div className="flex flex-col gap-0.5 opacity-85">
                          {(expandedLimits.__archived__ || normalizedQuery
                            ? archivedSessions
                            : archivedSessions.slice(0, PAGE_LIMIT)
                          ).map((sess) =>
                            renderSessionRow(sess, { showProjectSub: true, keyPrefix: "archived" }),
                          )}
                          {!expandedLimits.__archived__ &&
                          !normalizedQuery &&
                          archivedSessions.length > PAGE_LIMIT ? (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedLimits((prev) => ({ ...prev, __archived__: true }))
                              }
                              className="rounded-lg px-2 py-1 text-left text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            >
                              展开更多（剩余 {archivedSessions.length - PAGE_LIMIT} 条）
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </>
          )}
        </div>

        {/* Compact Host Footer + Archived Toggle */}
        <div className="hairline-t flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-[11px] text-[var(--text-muted)]">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-brand)] text-[10px] font-bold text-white">
              A
            </span>
            <span className="truncate font-medium text-[var(--text-secondary)]">
              {activeHost?.name ?? "AGY Remote"}
            </span>
          </div>
          {archivedSessions.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              aria-pressed={showArchived}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition enabled:active:scale-[0.96] ${
                showArchived
                  ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
              }`}
            >
              <Archive className="h-3 w-3" />
              <span>已归档 {archivedSessions.length}</span>
            </button>
          ) : activeHost?.baseUrl ? (
            <span className="max-w-[130px] truncate font-mono text-[10px]">
              {activeHost.baseUrl.replace(/^https?:\/\//, "")}
            </span>
          ) : null}
        </div>
      </aside>

      <SessionActionSheet
        session={actionSession}
        isRunning={actionSession ? isSessionRunning(actionSession) : false}
        onClose={() => setActionSessionId(null)}
        onSelectSession={(sid) => {
          onSelectSession(sid);
          onClose();
        }}
        onForkCompleted={(sid) => {
          onForkCompleted?.(sid);
          onClose();
        }}
      />

      {memoryProject ? (
        <Suspense fallback={null}>
          <LazyProjectMemorySheet project={memoryProject} onClose={() => setMemoryProject(null)} />
        </Suspense>
      ) : null}
    </>
  );
}
