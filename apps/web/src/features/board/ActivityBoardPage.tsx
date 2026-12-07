import type {
  PendingAskRequest,
  PendingPermissionRequest,
  PrAutoFixState,
  UnifiedUsageReport,
  UnifiedUsageSource,
} from "@agy-desktop/shared";
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Check,
  Clock,
  Cpu,
  Flame,
  GitBranch,
  Layers,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Square,
  Terminal,
  Workflow,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatCompactTokens, formatDurationCompact } from "../../lib/contextUsageMetrics.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { FleetBoardTab } from "./FleetBoardTab.tsx";
import { WorkflowCanvasTab } from "./WorkflowCanvasTab.tsx";

function formatSourceLabel(source: UnifiedUsageSource, isZh: boolean): string {
  switch (source) {
    case "desktop-db":
      return isZh ? "Desktop 主库" : "Desktop DB";
    case "desktop-transcript":
      return isZh ? "Desktop 日志" : "Desktop Logs";
    case "ide":
      return isZh ? "Antigravity IDE" : "Antigravity IDE";
    case "cli":
      return isZh ? "Antigravity CLI" : "Antigravity CLI";
  }
}

export function ActivityBoardPage() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");

  const boardTab = useAppStore((s) => s.boardTab);
  const setBoardTab = useAppStore((s) => s.setBoardTab);
  const closeBoard = useAppStore((s) => s.closeBoard);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const turnStartedAtBySession = useAppStore((s) => s.turnStartedAtBySession);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);
  const bgTasksBySession = useAppStore((s) => s.bgTasksBySession);
  const worktreeStatusBySession = useAppStore((s) => s.worktreeStatusBySession);
  const selectSession = useAppStore((s) => s.selectSession);
  const respondPermission = useAppStore((s) => s.respondPermission);
  const showToast = useAppStore((s) => s.showToast);

  const [usageDays, setUsageDays] = useState<7 | 30 | 90>(30);
  const [usageReport, setUsageReport] = useState<UnifiedUsageReport | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [autoFixState, setAutoFixState] = useState<PrAutoFixState>({ watches: [], recentRuns: [] });
  const [autoFixLoading, setAutoFixLoading] = useState(false);
  const [autoFixBusyKey, setAutoFixBusyKey] = useState<string | null>(null);
  const [newWatchProjectId, setNewWatchProjectId] = useState<string>("");
  const [newWatchPrNumber, setNewWatchPrNumber] = useState<string>("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [workflowsTabOpen, setWorkflowsTabOpen] = useState(false);

  const prevBoardTabRef = useRef(boardTab);
  useEffect(() => {
    if (prevBoardTabRef.current !== boardTab) {
      prevBoardTabRef.current = boardTab;
      setWorkflowsTabOpen(false);
    }
  }, [boardTab]);

  const activeBoardTab: "activity" | "fleet" | "usage" | "autofix" | "workflows" = workflowsTabOpen
    ? "workflows"
    : boardTab;

  const sessionMap = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const projectMap = useMemo(() => new Map(allProjects.map((p) => [p.id, p])), [allProjects]);

  const activeRunningIds = useMemo(
    () => Object.keys(runningSessions).filter((id) => runningSessions[id] === true),
    [runningSessions],
  );

  useEffect(() => {
    if (boardTab !== "activity" || activeRunningIds.length === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [boardTab, activeRunningIds.length]);

  const usageReqSeqRef = useRef(0);

  const loadUnifiedUsage = useCallback(async (days: number) => {
    const reqSeq = ++usageReqSeqRef.current;
    setUsageLoading(true);
    setUsageError(null);
    try {
      const report = await window.agyDesktop.stats.unifiedUsage(days);
      if (reqSeq !== usageReqSeqRef.current) return;
      setUsageReport(report);
    } catch (err) {
      if (reqSeq !== usageReqSeqRef.current) return;
      setUsageError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqSeq === usageReqSeqRef.current) {
        setUsageLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (boardTab === "usage") {
      void loadUnifiedUsage(usageDays);
    }
  }, [boardTab, usageDays, loadUnifiedUsage]);

  const loadAutoFixState = useCallback(async () => {
    setAutoFixLoading(true);
    try {
      const next = await window.agyDesktop.autofix.getState();
      setAutoFixState(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAutoFixLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (boardTab === "autofix") {
      void loadAutoFixState();
    }
  }, [boardTab, loadAutoFixState]);

  const pendingPermissions = useMemo(() => {
    const out: Array<{ sessionId: string; request: PendingPermissionRequest }> = [];
    for (const [sid, list] of Object.entries(pendingPermissionsBySession)) {
      for (const req of list ?? []) {
        out.push({ sessionId: sid, request: req });
      }
    }
    return out.sort((a, b) => a.request.createdAt - b.request.createdAt);
  }, [pendingPermissionsBySession]);

  const pendingAsks = useMemo(() => {
    const out: Array<{ sessionId: string; request: PendingAskRequest }> = [];
    for (const [sid, list] of Object.entries(pendingAsksBySession)) {
      for (const req of list ?? []) {
        out.push({ sessionId: sid, request: req });
      }
    }
    return out.sort((a, b) => a.request.createdAt - b.request.createdAt);
  }, [pendingAsksBySession]);

  const runningBgTasks = useMemo(() => {
    const out: Array<{
      sessionId: string;
      id: string;
      command: string;
      cwd: string;
      startedAt: number;
    }> = [];
    for (const [sid, list] of Object.entries(bgTasksBySession)) {
      for (const task of list ?? []) {
        if (task.status === "running") {
          out.push({
            sessionId: sid,
            id: task.id,
            command: task.command,
            cwd: task.cwd,
            startedAt: task.startedAt,
          });
        }
      }
    }
    return out;
  }, [bgTasksBySession]);

  const dirtyWorktrees = useMemo(
    () =>
      Object.entries(worktreeStatusBySession)
        .filter(([, wt]) => wt && wt.exists && (wt.dirtyCount > 0 || wt.ahead > 0))
        .map(([sessionId, wt]) => ({ sessionId, wt })),
    [worktreeStatusBySession],
  );

  const recentSessions = useMemo(
    () => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 10),
    [sessions],
  );

  const handleStopSession = async (sessionId: string) => {
    try {
      await window.agyDesktop.agent.cancelTurn(sessionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const maxDayTokens = useMemo(() => {
    if (!usageReport || usageReport.byDay.length === 0) return 1;
    return Math.max(
      1,
      ...usageReport.byDay.map((d) => d.inputTokens + d.outputTokens + d.thinkingTokens),
    );
  }, [usageReport]);

  const maxHourTokens = useMemo(() => {
    if (!usageReport || usageReport.byHour.length === 0) return 1;
    return Math.max(1, ...usageReport.byHour.map((h) => h.totalTokens));
  }, [usageReport]);

  const totalSourceTokens = useMemo(() => {
    if (!usageReport) return 1;
    const sum = usageReport.bySource.reduce(
      (acc, s) => acc + s.inputTokens + s.outputTokens + s.thinkingTokens,
      0,
    );
    return Math.max(1, sum);
  }, [usageReport]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={closeBoard}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? "返回会话" : "Back"}</span>
          </button>
          <div>
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">
              {isZh ? "全局活动看板 & 用量中心" : "Activity Board & Unified Usage"}
            </h1>
            <p className="text-[11px] text-[var(--text-muted)]">
              {isZh
                ? "一屏总览跨会话审批、并发运行状态与全机 Antigravity Token 消费"
                : "Cross-session approvals, live workers, and unified Antigravity usage"}
            </p>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="inline-flex max-w-full flex-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
            <button
              type="button"
              onClick={() => {
                setWorkflowsTabOpen(false);
                setBoardTab("activity");
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                activeBoardTab === "activity"
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span>{isZh ? "实时活动" : "Activity"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setWorkflowsTabOpen(false);
                setBoardTab("fleet");
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                activeBoardTab === "fleet"
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>{isZh ? "蜂群看板" : "Fleet"}</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkflowsTabOpen(true)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                activeBoardTab === "workflows"
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Workflow className="h-3.5 w-3.5" />
              <span>{isZh ? "工作流画布" : "Workflows"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setWorkflowsTabOpen(false);
                setBoardTab("usage");
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                activeBoardTab === "usage"
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>{isZh ? "统一用量" : "Unified Usage"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setWorkflowsTabOpen(false);
                setBoardTab("autofix");
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                activeBoardTab === "autofix"
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>{isZh ? "PR 自动修复" : "PR AutoFix"}</span>
            </button>
          </div>

          {activeBoardTab === "usage" && (
            <button
              type="button"
              disabled={usageLoading}
              onClick={() => void loadUnifiedUsage(usageDays)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${usageLoading ? "animate-spin" : ""}`} />
              <span>{isZh ? "刷新" : "Refresh"}</span>
            </button>
          )}
        </div>
      </header>

      {/* Body */}
      {activeBoardTab === "workflows" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <WorkflowCanvasTab />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {activeBoardTab === "fleet" ? (
            <FleetBoardTab />
          ) : activeBoardTab === "activity" ? (
            <div className="mx-auto flex max-w-6xl flex-col gap-5">
              {/* 4 KPI cards */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                  <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                    <span>{isZh ? "运行中会话" : "Running Sessions"}</span>
                    <Cpu className="h-3.5 w-3.5 text-[var(--status-running)]" />
                  </div>
                  <div className="mt-1.5 text-xl font-semibold">{activeRunningIds.length}</div>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                  <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                    <span>{isZh ? "待处理审批/提问" : "Pending Approvals"}</span>
                    <ShieldAlert className="h-3.5 w-3.5 text-[var(--status-warning)]" />
                  </div>
                  <div className="mt-1.5 text-xl font-semibold">
                    {pendingPermissions.length + pendingAsks.length}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                  <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                    <span>{isZh ? "后台运行进程" : "Background Tasks"}</span>
                    <Terminal className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  </div>
                  <div className="mt-1.5 text-xl font-semibold">{runningBgTasks.length}</div>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                  <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                    <span>{isZh ? "待提交 Worktree" : "Dirty Worktrees"}</span>
                    <GitBranch className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  </div>
                  <div className="mt-1.5 text-xl font-semibold">{dirtyWorktrees.length}</div>
                </div>
              </div>

              {/* Pending Approvals & Asks */}
              <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <ShieldAlert className="h-3.5 w-3.5 text-[var(--status-warning)]" />
                    <span>{isZh ? "跨会话待审批队列" : "Pending Approvals & Questions"}</span>
                  </h2>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {pendingPermissions.length + pendingAsks.length} {isZh ? "项待处理" : "pending"}
                  </span>
                </div>

                {pendingPermissions.length === 0 && pendingAsks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
                    {isZh ? "当前没有卡在审批或提问的会话" : "No pending permissions or questions"}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {pendingPermissions.map(({ sessionId, request }) => {
                      const sess = sessionMap.get(sessionId);
                      const allowOpt = request.options.find(
                        (o) => o.kind === "allow_once" || o.kind === "allow_always",
                      );
                      const denyOpt = request.options.find(
                        (o) => o.kind === "reject_once" || o.kind === "reject_always",
                      );
                      return (
                        <div
                          key={request.requestId}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/8 px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-xs font-medium">
                              <span className="truncate">{sess?.title ?? sessionId}</span>
                              <span className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                                {request.toolTitle || request.toolKind}
                              </span>
                            </div>
                            {request.reason && (
                              <p className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">
                                {request.reason}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void respondPermission(
                                  sessionId,
                                  request.requestId,
                                  "allow_once",
                                  allowOpt?.optionId,
                                )
                              }
                              className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--status-success)] px-2.5 text-[11px] font-medium text-[var(--status-contrast)] hover:opacity-90"
                            >
                              <Check className="h-3 w-3" />
                              <span>{isZh ? "允许一次" : "Allow"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void respondPermission(
                                  sessionId,
                                  request.requestId,
                                  "deny",
                                  denyOpt?.optionId,
                                )
                              }
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                            >
                              <X className="h-3 w-3" />
                              <span>{isZh ? "拒绝" : "Deny"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void selectSession(sessionId)}
                              className="inline-flex h-7 items-center rounded-md border border-[var(--border-subtle)] px-2.5 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              {isZh ? "跳转会话" : "Open"}
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {pendingAsks.map(({ sessionId, request }) => {
                      const sess = sessionMap.get(sessionId);
                      return (
                        <div
                          key={request.requestId}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium">
                              {sess?.title ?? sessionId} · {request.title}
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">
                              {request.prompt}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void selectSession(sessionId)}
                            className="inline-flex h-7 shrink-0 items-center rounded-md bg-[var(--accent-neutral)] px-2.5 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                          >
                            {isZh ? "前往回答" : "Answer"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Running Sessions + Background Tasks */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <Clock className="h-3.5 w-3.5 text-[var(--status-running)]" />
                    <span>{isZh ? "运行中会话" : "Active Turns"}</span>
                  </h2>
                  {activeRunningIds.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
                      {isZh ? "暂无正在执行中的会话" : "No active sessions running"}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {activeRunningIds.map((sid) => {
                        const sess = sessionMap.get(sid);
                        const proj = sess?.projectId ? projectMap.get(sess.projectId) : null;
                        const startedAt = turnStartedAtBySession[sid];
                        const elapsed = startedAt ? formatDurationCompact(nowMs - startedAt) : "—";
                        return (
                          <div
                            key={sid}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium">
                                {sess?.title ?? sid}
                              </div>
                              <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                                <span>{proj?.name ?? (isZh ? "全局" : "Global")}</span>
                                <span>·</span>
                                <span className="font-mono">{elapsed}</span>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void selectSession(sid)}
                                className="rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                              >
                                {isZh ? "查看" : "View"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleStopSession(sid)}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/40 px-2 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                              >
                                <Square className="h-2.5 w-2.5 fill-current" />
                                <span>{isZh ? "停止" : "Stop"}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <Terminal className="h-3.5 w-3.5" />
                    <span>{isZh ? "后台运行进程" : "Running Background Tasks"}</span>
                  </h2>
                  {runningBgTasks.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
                      {isZh ? "暂无运行中的后台命令" : "No running background tasks"}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {runningBgTasks.map((task) => {
                        const sess = sessionMap.get(task.sessionId);
                        return (
                          <div
                            key={`${task.sessionId}:${task.id}`}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-mono text-[11.5px] font-medium">
                                {task.command}
                              </div>
                              <div className="truncate text-[11px] text-[var(--text-muted)]">
                                {sess?.title ?? task.sessionId} · {task.cwd}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void selectSession(task.sessionId)}
                              className="shrink-0 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                            >
                              {isZh ? "打开" : "Open"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Recent Sessions & Dirty Worktrees */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>{isZh ? "最近活跃会话" : "Recent Sessions"}</span>
                  </h2>
                  <div className="flex flex-col divide-y divide-[var(--border-subtle)]">
                    {recentSessions.map((s) => {
                      const proj = s.projectId ? projectMap.get(s.projectId) : null;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => void selectSession(s.id)}
                          className="flex items-center justify-between gap-2 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]/60"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium">{s.title}</div>
                            <div className="truncate text-[11px] text-[var(--text-muted)]">
                              {proj?.name ?? (isZh ? "全局会话" : "Global")}
                            </div>
                          </div>
                          <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                            {new Date(s.updatedAt).toLocaleString()}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <GitBranch className="h-3.5 w-3.5" />
                    <span>{isZh ? "隔离 Worktree 变更摘要" : "Worktree Status"}</span>
                  </h2>
                  {dirtyWorktrees.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
                      {isZh ? "当前没有未合入的脏 Worktree" : "No dirty worktrees"}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {dirtyWorktrees.map(({ sessionId, wt }) => {
                        const sess = sessionMap.get(sessionId);
                        return (
                          <button
                            key={sessionId}
                            type="button"
                            onClick={() => void selectSession(sessionId)}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-left hover:bg-[var(--bg-hover)]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium">
                                {sess?.title ?? sessionId}
                              </div>
                              <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                                {wt.branch}
                              </div>
                            </div>
                            <span className="shrink-0 rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10.5px] text-[var(--status-warning)]">
                              {wt.dirtyCount} {isZh ? "改动" : "files"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          ) : activeBoardTab === "usage" ? (
            <div className="mx-auto flex max-w-6xl flex-col gap-5">
              {/* Range selector */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  {usageReport
                    ? isZh
                      ? `已只读扫描 ${usageReport.scannedPaths.length} 个本地日志文件`
                      : `Scanned ${usageReport.scannedPaths.length} local log files (read-only)`
                    : isZh
                      ? "正在聚合本机 Antigravity Desktop / IDE / CLI 用量…"
                      : "Aggregating local Antigravity Desktop / IDE / CLI usage…"}
                </div>
                <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                  {([7, 30, 90] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setUsageDays(d)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        usageDays === d
                          ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {d}d
                    </button>
                  ))}
                </div>
              </div>

              {usageError && (
                <div className="rounded-xl border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-4 py-3 text-xs text-[var(--status-error)]">
                  {usageError}
                </div>
              )}

              {usageReport && (
                <>
                  {/* KPI Cards */}
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                      <div className="text-xs text-[var(--text-muted)]">
                        {isZh ? "总消耗 Token" : "Total Tokens"}
                      </div>
                      <div className="mt-1.5 text-xl font-semibold">
                        {formatCompactTokens(
                          usageReport.totalInputTokens +
                            usageReport.totalOutputTokens +
                            usageReport.totalThinkingTokens,
                        )}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                      <div className="text-xs text-[var(--text-muted)]">
                        {isZh ? "估算费用 (USD)" : "Estimated Cost"}
                      </div>
                      <div className="mt-1.5 text-xl font-semibold">
                        ${usageReport.estimatedCostUsd.toFixed(4)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                      <div className="text-xs text-[var(--text-muted)]">
                        {isZh ? "累计对话轮次" : "Total Turns"}
                      </div>
                      <div className="mt-1.5 text-xl font-semibold">{usageReport.totalTurns}</div>
                    </div>
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                      <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                        <span>{isZh ? "Prompt Cache 命中率" : "Cache Hit Rate"}</span>
                        <Flame className="h-3.5 w-3.5 text-[var(--status-success)]" />
                      </div>
                      <div className="mt-1.5 text-xl font-semibold">
                        {usageReport.cacheHitRatePct.toFixed(1)}%
                      </div>
                      {usageReport.totalCachedReadTokens > 0 && (
                        <div className="mt-1 text-[11px] text-[var(--status-success)]">
                          {isZh
                            ? `缓存读取 ${formatCompactTokens(usageReport.totalCachedReadTokens)} · 约省 $${((usageReport.totalCachedReadTokens / 1_000_000) * 2.25).toFixed(3)}`
                            : `Cached ${formatCompactTokens(usageReport.totalCachedReadTokens)} · ~$${((usageReport.totalCachedReadTokens / 1_000_000) * 2.25).toFixed(3)} saved`}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Daily Heatmap */}
                  <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                        {isZh
                          ? `最近 ${usageReport.days} 天消费热力图`
                          : `${usageReport.days}-Day Heatmap`}
                      </h2>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {isZh ? "颜色越深表示当天消耗越高" : "Darker cells indicate higher usage"}
                      </span>
                    </div>
                    <div className="grid grid-cols-10 gap-1.5 sm:grid-cols-15">
                      {usageReport.byDay.map((d) => {
                        const total = d.inputTokens + d.outputTokens + d.thinkingTokens;
                        const ratio = total / maxDayTokens;
                        const opacity =
                          total === 0
                            ? 0.08
                            : ratio < 0.25
                              ? 0.28
                              : ratio < 0.5
                                ? 0.5
                                : ratio < 0.75
                                  ? 0.75
                                  : 1;
                        return (
                          <div
                            key={d.day}
                            title={`${d.day}\nTokens: ${formatCompactTokens(total)} | Turns: ${d.turns} | $${d.estimatedCostUsd.toFixed(4)}`}
                            className="h-5 rounded border border-[var(--border-subtle)]/60 transition-transform hover:scale-105"
                            style={{
                              backgroundColor: "var(--status-success)",
                              opacity,
                            }}
                          />
                        );
                      })}
                    </div>
                  </section>

                  {/* Sources + 24h Distribution */}
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                      <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                        <Layers className="h-3.5 w-3.5" />
                        <span>{isZh ? "按 Antigravity 产品来源拆分" : "By Source"}</span>
                      </h2>
                      {usageReport.bySource.length === 0 ? (
                        <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                          {isZh ? "暂无用量记录" : "No usage records found"}
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3">
                          {usageReport.bySource.map((src) => {
                            const total = src.inputTokens + src.outputTokens + src.thinkingTokens;
                            const pct = Math.round((total / totalSourceTokens) * 100);
                            return (
                              <div key={src.source} className="flex flex-col gap-1">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-medium">
                                    {formatSourceLabel(src.source, isZh)}
                                  </span>
                                  <span className="text-[var(--text-secondary)]">
                                    {formatCompactTokens(total)} ({pct}%) · {src.turns}{" "}
                                    {isZh ? "轮" : "turns"}
                                  </span>
                                </div>
                                <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                                  <div
                                    className="h-full rounded-full bg-[var(--accent-neutral)]"
                                    style={{ width: `${Math.max(2, pct)}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>

                    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                        {isZh ? "24 小时活跃时段分布" : "Hourly Activity Distribution"}
                      </h2>
                      <div className="flex h-28 items-end gap-1 pt-2">
                        {usageReport.byHour.map((h) => {
                          const heightPct =
                            h.totalTokens > 0
                              ? Math.max(8, Math.round((h.totalTokens / maxHourTokens) * 100))
                              : 3;
                          return (
                            <div
                              key={h.hour}
                              title={`${String(h.hour).padStart(2, "0")}:00 · ${formatCompactTokens(h.totalTokens)} (${h.turns} turns)`}
                              className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                            >
                              <div className="flex w-full flex-1 items-end">
                                <div
                                  className="w-full rounded-t bg-[var(--accent-neutral)]/75"
                                  style={{ height: `${heightPct}%` }}
                                />
                              </div>
                              <span className="h-3 text-[9px] leading-3 text-[var(--text-muted)]">
                                {h.hour % 6 === 0 ? h.hour : ""}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </div>

                  {/* Top Models */}
                  <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                      {isZh ? "Top 模型消费排行" : "Top Models"}
                    </h2>
                    {usageReport.byModel.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                        {isZh ? "暂无模型统计数据" : "No model usage data"}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                              <th className="py-2 pr-3 font-medium">{isZh ? "模型" : "Model"}</th>
                              <th className="py-2 pr-3 font-medium">{isZh ? "轮次" : "Turns"}</th>
                              <th className="py-2 pr-3 font-medium">{isZh ? "输入" : "Input"}</th>
                              <th className="py-2 pr-3 font-medium">{isZh ? "输出" : "Output"}</th>
                              <th className="py-2 pr-3 font-medium">
                                {isZh ? "缓存命中" : "Cache Read"}
                              </th>
                              <th className="py-2 font-medium">
                                {isZh ? "估算费用" : "Est. Cost"}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)]">
                            {usageReport.byModel.map((m) => (
                              <tr key={m.modelId}>
                                <td className="py-2 pr-3 font-mono text-[11.5px]">{m.modelId}</td>
                                <td className="py-2 pr-3">{m.turns}</td>
                                <td className="py-2 pr-3">{formatCompactTokens(m.inputTokens)}</td>
                                <td className="py-2 pr-3">
                                  {formatCompactTokens(m.outputTokens + m.thinkingTokens)}
                                </td>
                                <td className="py-2 pr-3">
                                  {formatCompactTokens(m.cachedReadTokens)}
                                </td>
                                <td className="py-2">${m.estimatedCostUsd.toFixed(4)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          ) : (
            <div className="mx-auto flex max-w-6xl flex-col gap-5">
              {/* Add Watch Bar */}
              <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                      {isZh ? "PR CI 失败无人值守自动修复（AutoFix）" : "PR CI Unattended AutoFix"}
                    </h2>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {isZh
                        ? "定时通过 gh pr checks 检测失败项，内置同仓写入互斥锁与连续失败熔断器"
                        : "Polls `gh pr checks` with sibling-write mutex and consecutive-failure circuit breaker"}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={autoFixLoading}
                    onClick={() => void loadAutoFixState()}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <RefreshCw className={`h-3 w-3 ${autoFixLoading ? "animate-spin" : ""}`} />
                    <span>{isZh ? "刷新" : "Refresh"}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={isZh ? "选择要监控的 Git 项目" : "Select Git project to monitor"}
                    value={newWatchProjectId}
                    onChange={(e) => setNewWatchProjectId(e.target.value)}
                    className="min-w-[200px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus-visible:border-[var(--border-strong)] focus-visible:ring-1 focus-visible:ring-[var(--border-strong)]"
                  >
                    <option value="">{isZh ? "选择要监控的 Git 项目…" : "Select project…"}</option>
                    {allProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.rootPath})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    aria-label={isZh ? "PR 编号（可选）" : "PR number (optional)"}
                    autoComplete="off"
                    value={newWatchPrNumber}
                    onChange={(e) => setNewWatchPrNumber(e.target.value)}
                    placeholder={isZh ? "PR 编号（可选）" : "PR # (optional)"}
                    className="w-36 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus-visible:border-[var(--border-strong)] focus-visible:ring-1 focus-visible:ring-[var(--border-strong)]"
                  />
                  <button
                    type="button"
                    disabled={!newWatchProjectId || autoFixBusyKey === "add"}
                    onClick={async () => {
                      const proj = projectMap.get(newWatchProjectId);
                      if (!proj || autoFixBusyKey) return;
                      setAutoFixBusyKey("add");
                      try {
                        const prNum = newWatchPrNumber.trim()
                          ? Number(newWatchPrNumber.trim())
                          : null;
                        await window.agyDesktop.autofix.upsertWatch({
                          projectId: proj.id,
                          repoPath: proj.rootPath,
                          prNumber: prNum && Number.isFinite(prNum) ? prNum : null,
                        });
                        setNewWatchPrNumber("");
                        await loadAutoFixState();
                        showToast(
                          isZh ? "已添加 PR AutoFix 监控" : "PR AutoFix watch added",
                          "success",
                        );
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : String(err), "error");
                      } finally {
                        setAutoFixBusyKey(null);
                      }
                    }}
                    className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                  >
                    {isZh ? "添加监控" : "Add Watch"}
                  </button>
                </div>
              </section>

              {/* Watches List */}
              <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  {isZh ? "监控列表" : "Active Watches"} ({autoFixState.watches.length})
                </h3>
                {autoFixState.watches.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
                    {isZh ? "尚未添加任何 PR 监控" : "No PR watches configured"}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {autoFixState.watches.map((w) => {
                      const proj = projectMap.get(w.projectId);
                      return (
                        <div
                          key={w.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-xs font-medium">
                              <span className="truncate">{proj?.name ?? w.repoPath}</span>
                              {w.prNumber && (
                                <span className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono text-[10px]">
                                  PR #{w.prNumber}
                                </span>
                              )}
                              {w.circuitOpen ? (
                                <span className="rounded bg-[var(--status-error-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-error)]">
                                  {isZh ? "熔断开启" : "Circuit Open"}
                                </span>
                              ) : (
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                    w.lastStatus === "passing"
                                      ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                                      : w.lastStatus === "fixing"
                                        ? "bg-[var(--status-running-soft)] text-[var(--status-running)]"
                                        : w.lastStatus === "blocked"
                                          ? "bg-[var(--status-warning-soft)] text-[var(--status-warning)]"
                                          : w.lastStatus === "error"
                                            ? "bg-[var(--status-error-soft)] text-[var(--status-error)]"
                                            : "bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                                  }`}
                                >
                                  {w.lastStatus}
                                </span>
                              )}
                            </div>
                            <div
                              title={w.lastSummary ?? w.repoPath}
                              className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]"
                            >
                              {w.lastSummary ?? w.repoPath}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              disabled={autoFixBusyKey !== null}
                              onClick={async () => {
                                if (autoFixBusyKey) return;
                                setAutoFixBusyKey(`check:${w.id}`);
                                try {
                                  await window.agyDesktop.autofix.checkNow(w.id);
                                  await loadAutoFixState();
                                } catch (err) {
                                  showToast(
                                    err instanceof Error ? err.message : String(err),
                                    "error",
                                  );
                                } finally {
                                  setAutoFixBusyKey(null);
                                }
                              }}
                              className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                            >
                              {isZh ? "立即检测" : "Check Now"}
                            </button>
                            {w.circuitOpen && (
                              <button
                                type="button"
                                disabled={autoFixBusyKey !== null}
                                onClick={async () => {
                                  if (autoFixBusyKey) return;
                                  setAutoFixBusyKey(`reset:${w.id}`);
                                  try {
                                    await window.agyDesktop.autofix.resetCircuit(w.id);
                                    await loadAutoFixState();
                                  } catch (err) {
                                    showToast(
                                      err instanceof Error ? err.message : String(err),
                                      "error",
                                    );
                                  } finally {
                                    setAutoFixBusyKey(null);
                                  }
                                }}
                                className="rounded-md bg-[var(--status-warning)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
                              >
                                {isZh ? "重置熔断" : "Reset Circuit"}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={autoFixBusyKey !== null}
                              onClick={async () => {
                                if (autoFixBusyKey) return;
                                setAutoFixBusyKey(`toggle:${w.id}`);
                                try {
                                  await window.agyDesktop.autofix.upsertWatch({
                                    id: w.id,
                                    projectId: w.projectId,
                                    repoPath: w.repoPath,
                                    enabled: !w.enabled,
                                  });
                                  await loadAutoFixState();
                                } catch (err) {
                                  showToast(
                                    err instanceof Error ? err.message : String(err),
                                    "error",
                                  );
                                } finally {
                                  setAutoFixBusyKey(null);
                                }
                              }}
                              className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                            >
                              {w.enabled ? (isZh ? "暂停" : "Pause") : isZh ? "启用" : "Enable"}
                            </button>
                            <button
                              type="button"
                              disabled={autoFixBusyKey !== null}
                              onClick={async () => {
                                if (autoFixBusyKey) return;
                                setAutoFixBusyKey(`remove:${w.id}`);
                                try {
                                  await window.agyDesktop.autofix.removeWatch(w.id);
                                  await loadAutoFixState();
                                } catch (err) {
                                  showToast(
                                    err instanceof Error ? err.message : String(err),
                                    "error",
                                  );
                                } finally {
                                  setAutoFixBusyKey(null);
                                }
                              }}
                              className="rounded-md border border-[var(--status-error)]/40 px-2 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-40"
                            >
                              {isZh ? "删除" : "Remove"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
