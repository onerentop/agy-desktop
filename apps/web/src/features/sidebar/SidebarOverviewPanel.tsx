import type { Session } from "@agy-desktop/shared";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  Inbox,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import { memo, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatRelativeTime } from "./sidebarUtils.ts";

export type SidebarOverviewFilterMode = "overview" | "pending";

type OverviewGroupKey = "pending" | "running" | "completed" | "idle";

export interface SidebarOverviewPanelProps {
  sessions: ReadonlyArray<Session>;
  runningSessionIds: ReadonlySet<string>;
  pendingSessionIds: ReadonlySet<string>;
  pendingCountBySessionId?: ReadonlyMap<string, number>;
  projectNameById?: ReadonlyMap<string, string>;
  activeSessionId: string | null;
  filterMode: SidebarOverviewFilterMode;
  onSelectSession: (sessionId: string) => void;
}

interface OverviewGroupConfig {
  key: OverviewGroupKey;
  labelZh: string;
  labelEn: string;
  dotClass: string;
  badgeClass: string;
  iconClass: string;
}

const GROUP_CONFIGS: ReadonlyArray<OverviewGroupConfig> = [
  {
    key: "pending",
    labelZh: "待处理（需审批/回答）",
    labelEn: "Needs Attention",
    dotClass: "bg-[var(--status-warning)]",
    badgeClass: "bg-[var(--status-warning)]/15 text-[var(--status-warning)]",
    iconClass: "text-[var(--status-warning)]",
  },
  {
    key: "running",
    labelZh: "工作中（Running）",
    labelEn: "Running",
    dotClass: "bg-[var(--status-running)] animate-pulse",
    badgeClass: "bg-[var(--status-running)]/15 text-[var(--status-running)]",
    iconClass: "text-[var(--status-running)]",
  },
  {
    key: "completed",
    labelZh: "已完成",
    labelEn: "Completed",
    dotClass: "bg-[var(--status-success)]",
    badgeClass: "bg-[var(--status-success)]/15 text-[var(--status-success)]",
    iconClass: "text-[var(--status-success)]",
  },
  {
    key: "idle",
    labelZh: "待机中",
    labelEn: "Idle",
    dotClass: "bg-[var(--text-muted)]/60",
    badgeClass: "bg-[var(--ds-tile)] text-[var(--text-muted)]",
    iconClass: "text-[var(--text-muted)]",
  },
];

function classifySessionGroup(
  session: Session,
  runningSessionIds: ReadonlySet<string>,
  pendingSessionIds: ReadonlySet<string>,
): OverviewGroupKey {
  if (pendingSessionIds.has(session.id)) return "pending";
  if (runningSessionIds.has(session.id) || session.workerStatus === "running") {
    return "running";
  }
  if (
    session.workerStatus === "completed" ||
    session.acpSessionId !== null ||
    session.updatedAt > session.createdAt
  ) {
    return "completed";
  }
  return "idle";
}

function renderSessionAvatarIcon(session: Session) {
  if (session.botId || (session.participantBotIds && session.participantBotIds.length >= 2)) {
    return <Bot className="h-3.5 w-3.5 shrink-0" />;
  }
  if (session.worktreeBranch) {
    return <GitBranch className="h-3.5 w-3.5 shrink-0" />;
  }
  return <MessageSquare className="h-3.5 w-3.5 shrink-0" />;
}

export const SidebarOverviewPanel = memo(function SidebarOverviewPanel({
  sessions,
  runningSessionIds,
  pendingSessionIds,
  pendingCountBySessionId,
  projectNameById,
  activeSessionId,
  filterMode,
  onSelectSession,
}: SidebarOverviewPanelProps) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const [collapsedGroups, setCollapsedGroups] = useState<
    Partial<Record<OverviewGroupKey, boolean>>
  >({});

  const grouped = useMemo(() => {
    const buckets: Record<OverviewGroupKey, Session[]> = {
      pending: [],
      running: [],
      completed: [],
      idle: [],
    };
    for (const sess of sessions) {
      if (sess.archived || sess.isScheduled) continue;
      const key = classifySessionGroup(sess, runningSessionIds, pendingSessionIds);
      buckets[key].push(sess);
    }
    for (const list of Object.values(buckets)) {
      list.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return buckets;
  }, [sessions, runningSessionIds, pendingSessionIds]);

  const visibleConfigs = useMemo(() => {
    if (filterMode === "pending") {
      return GROUP_CONFIGS.filter((g) => g.key === "pending" || g.key === "running");
    }
    return GROUP_CONFIGS;
  }, [filterMode]);

  const visibleTotal = useMemo(
    () => visibleConfigs.reduce((sum, cfg) => sum + grouped[cfg.key].length, 0),
    [visibleConfigs, grouped],
  );

  const toggleGroup = (key: OverviewGroupKey) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="flex flex-col gap-2.5 pb-2">
      {/* Compact Status Summary Strip */}
      <div className="grid grid-cols-2 gap-1.5 px-0.5">
        {visibleConfigs.map((cfg) => {
          const count = grouped[cfg.key].length;
          return (
            <button
              key={cfg.key}
              type="button"
              onClick={() => toggleGroup(cfg.key)}
              className="flex items-center justify-between gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-2 py-1.5 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={`h-2 w-2 shrink-0 rounded-full ${cfg.dotClass}`} />
                <span className="truncate text-[11px] text-[var(--text-secondary)]">
                  {isZh ? cfg.labelZh.replace(/（.*）/, "") : cfg.labelEn}
                </span>
              </span>
              <span
                className={`shrink-0 rounded-full px-1.5 py-px font-mono text-[10px] font-semibold tabular-nums ${cfg.badgeClass}`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Empty State */}
      {visibleTotal === 0 ? (
        <div className="mx-0.5 flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-3 py-6 text-center">
          {filterMode === "pending" ? (
            <CheckCircle2 className="h-5 w-5 text-[var(--status-success)] opacity-80" />
          ) : (
            <Inbox className="h-5 w-5 text-[var(--text-muted)] opacity-75" />
          )}
          <div className="text-[12px] font-medium text-[var(--text-primary)]">
            {filterMode === "pending"
              ? isZh
                ? "暂无待处理或运行中会话"
                : "All clear right now"
              : isZh
                ? "暂无活跃会话"
                : "No active sessions"}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {filterMode === "pending"
              ? isZh
                ? "需要审批、回答或运行中的任务会自动出现在这里"
                : "Sessions needing approval, answers, or running will appear here"
              : isZh
                ? "新建会话后将按实时状态自动分组展示"
                : "New sessions will be grouped here by live status"}
          </div>
        </div>
      ) : (
        visibleConfigs.map((cfg) => {
          const items = grouped[cfg.key];
          if (filterMode === "pending" && items.length === 0) return null;
          const isCollapsed = Boolean(collapsedGroups[cfg.key]);

          return (
            <section key={cfg.key} className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => toggleGroup(cfg.key)}
                aria-expanded={!isCollapsed}
                className="flex w-full items-center justify-between gap-1.5 rounded-lg px-1.5 py-1 text-[10.5px] font-semibold tracking-wide text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3 shrink-0" />
                  ) : (
                    <ChevronDown className="h-3 w-3 shrink-0" />
                  )}
                  {cfg.key === "pending" ? (
                    <AlertCircle className={`h-3 w-3 shrink-0 ${cfg.iconClass}`} />
                  ) : cfg.key === "running" ? (
                    <Sparkles className={`h-3 w-3 shrink-0 ${cfg.iconClass}`} />
                  ) : cfg.key === "completed" ? (
                    <CheckCircle2 className={`h-3 w-3 shrink-0 ${cfg.iconClass}`} />
                  ) : (
                    <Clock className={`h-3 w-3 shrink-0 ${cfg.iconClass}`} />
                  )}
                  <span className="truncate">{isZh ? cfg.labelZh : cfg.labelEn}</span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-1.5 py-px font-mono text-[9.5px] tabular-nums ${cfg.badgeClass}`}
                >
                  {items.length}
                </span>
              </button>

              {!isCollapsed && (
                <div className="flex flex-col gap-1">
                  {items.length === 0 ? (
                    <div className="px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]/75">
                      {isZh ? "暂无会话" : "None"}
                    </div>
                  ) : (
                    items.map((sess) => {
                      const isActive = activeSessionId === sess.id;
                      const pendingCount = pendingCountBySessionId?.get(sess.id) ?? 0;
                      const projectName = sess.projectId
                        ? (projectNameById?.get(sess.projectId) ?? null)
                        : null;

                      return (
                        <button
                          key={sess.id}
                          type="button"
                          onClick={() => onSelectSession(sess.id)}
                          className={`group flex w-full items-start gap-2 rounded-xl border px-2 py-1.5 text-left transition-colors ${
                            isActive
                              ? "border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]/75 text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          <div
                            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] ${cfg.iconClass}`}
                          >
                            {renderSessionAvatarIcon(sess)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                                {sess.title || t("untitledSession")}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                                {formatRelativeTime(sess.updatedAt, t)}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${cfg.dotClass}`}
                                />
                                <span className="truncate">
                                  {projectName ?? (isZh ? "临时会话" : t("temporary"))}
                                </span>
                              </span>
                              {pendingCount > 0 && (
                                <span className="shrink-0 rounded-full bg-[var(--status-warning)]/20 px-1.5 py-px font-mono text-[9.5px] font-semibold tabular-nums text-[var(--status-warning)]">
                                  {pendingCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </section>
          );
        })
      )}
    </div>
  );
});
