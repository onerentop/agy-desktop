import type { Session } from "@agy-desktop/shared";
import type { TFunction } from "i18next";
import { Activity, CalendarClock, FolderGit2, Inbox, Puzzle } from "lucide-react";
import { useMemo } from "react";
import { type SessionSortMode, useAppStore } from "../../stores/appStore.ts";

export const PAGE_LIMIT = 10;
export const EMPTY_SESSIONS: Session[] = [];

export const MENU_ITEM_CLS =
  "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]";
export const MENU_ITEM_DISABLED_CLS = `${MENU_ITEM_CLS} disabled:opacity-40`;

export interface SessionRowUiActions {
  toggleTreeExpanded: (sessionId: string) => void;
  startHover: (sess: Session, rect: DOMRect) => void;
  clearHover: () => void;
  openContextMenu: (menuKey: string) => void;
  toggleMenu: (menuKey: string, isCurrentlyOpen: boolean) => void;
  closeMenu: () => void;
  startRename: (menuKey: string, title: string) => void;
  setRenameDraft: (value: string) => void;
  commitRename: (sess: Session) => void;
  cancelRename: () => void;
  armDeleteConfirm: (sessionId: string) => void;
  clearDeleteConfirm: () => void;
}

export function useBoardBadgeCount(): number {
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

export function formatRelativeTime(ts: number, t: TFunction) {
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

export function sortSessions(list: Session[], sortMode: SessionSortMode): Session[] {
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

export function toggleSidebarView(
  mainView: string,
  target: "board" | "projects" | "scheduled" | "review-queue" | "extensions",
) {
  const s = useAppStore.getState();
  if (target === "board") return mainView === "board" ? s.closeBoard() : s.openBoard();
  if (target === "projects")
    return mainView === "projects" ? s.closeProjectsPage() : s.openProjectsPage();
  if (target === "scheduled")
    return mainView === "scheduled" ? s.closeScheduled() : s.openScheduled();
  if (target === "review-queue")
    return mainView === "review-queue" ? s.closeReviewQueue() : s.openReviewQueue("queue");
  return mainView === "extensions" ? s.closeExtensions() : s.openExtensions();
}

export function buildFooterNavItems(opts: {
  mainView: string;
  showScheduledNav: boolean;
  boardBadgeCount: number;
  reviewQueueCount: number;
  isZh: boolean;
  t: TFunction;
}) {
  const { mainView, showScheduledNav, boardBadgeCount, reviewQueueCount, isZh, t } = opts;
  return [
    {
      key: "board",
      show: true,
      active: mainView === "board",
      label: isZh ? "活动看板" : "Activity Board",
      title: "Activity Board & Usage",
      onClick: () => toggleSidebarView(mainView, "board"),
      Icon: Activity,
      badge: boardBadgeCount,
      collapsedBadgeCls: "bg-[var(--status-running)]",
      expandedBadgeCls: "bg-[var(--status-running)]/15 text-[var(--status-running)]",
    },
    {
      key: "projects",
      show: true,
      active: mainView === "projects",
      label: t("projects"),
      title: t("projectsWorkbenchTitle"),
      onClick: () => toggleSidebarView(mainView, "projects"),
      Icon: FolderGit2,
      badge: 0,
    },
    {
      key: "scheduled",
      show: showScheduledNav,
      active: mainView === "scheduled",
      label: t("scheduled"),
      title: t("scheduled"),
      onClick: () => toggleSidebarView(mainView, "scheduled"),
      Icon: CalendarClock,
      badge: 0,
    },
    {
      key: "review-queue",
      show: true,
      active: mainView === "review-queue",
      label: isZh ? "审阅队列" : "Review Queue",
      title: isZh ? "审阅队列" : "Review Queue",
      onClick: () => toggleSidebarView(mainView, "review-queue"),
      Icon: Inbox,
      badge: reviewQueueCount,
      collapsedBadgeCls: "bg-[var(--status-warning)]",
      expandedBadgeCls: "bg-[var(--status-warning)]/20 text-[var(--status-warning)]",
    },
    {
      key: "extensions",
      show: true,
      active: mainView === "extensions",
      label: t("extensions"),
      title: t("extensions"),
      onClick: () => toggleSidebarView(mainView, "extensions"),
      Icon: Puzzle,
      badge: 0,
    },
  ].filter((item) => item.show);
}
