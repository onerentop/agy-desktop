import type { Session, WorkerMetricsSummary } from "@agy-desktop/shared";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Layers,
  List,
  Loader2,
  Network,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  formatCompactTokens,
  formatDurationCompact,
  mergeTimeIntervalsMs,
} from "../../../lib/contextUsageMetrics.ts";
import { type LiveToolCall, useAppStore } from "../../../stores/appStore.ts";
import { DelegationFlowGraph, type TopologyWorkerItem } from "../../subagents/index.ts";
import { CompactSubagentCard } from "./CompactSubagentCard.tsx";
import {
  assignChildSessionsToDelegations,
  expandDelegationTools,
  parseSubagentDelegation,
  resolveEffectiveSubagentStatus,
} from "./delegationParser.ts";

/**
 * Clean grouped container for 2+ parallel `delegate_task` calls in the same turn.
 * Displays a single concise aggregate header (status counts, merged wall time, total steps/tokens)
 * with compact single-line rows underneath.
 */
export function SubagentGroupCard({ tools }: { tools: LiveToolCall[] }) {
  const { t } = useTranslation();
  const subagents = useAppStore((s) => s.subagents);
  const sessions = useAppStore((s) => s.sessions);
  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const workersByParent = useAppStore((s) => s.workersByParent);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const workerMetricsByParent = useAppStore((s) => s.workerMetricsByParent);
  const streamingToolsBySession = useAppStore((s) => s.streamingToolsBySession);
  const turnStartedAtBySession = useAppStore((s) => s.turnStartedAtBySession);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);
  const inspectWorkerInPanel = useAppStore((s) => s.inspectWorkerInPanel);
  const selectSession = useAppStore((s) => s.selectSession);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [open, setOpen] = useState(true);
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");

  const expandedTools = useMemo(() => expandDelegationTools(tools), [tools]);

  const assignedByToolId = useMemo(
    () =>
      assignChildSessionsToDelegations(
        expandedTools,
        subagents,
        sessions,
        workersByParent,
        activeSessionId,
        runningSessions,
      ),
    [expandedTools, subagents, sessions, workersByParent, activeSessionId, runningSessions],
  );

  const activeParentTitle = useMemo(() => {
    const active = activeSessionId ? sessions.find((s) => s.id === activeSessionId) : null;
    return active?.title || t("subagentTopologyParent");
  }, [sessions, activeSessionId, t]);

  const { stats, topologyWorkers } = useMemo(() => {
    const metricById = new Map<string, WorkerMetricsSummary>();
    for (const list of Object.values(workerMetricsByParent)) {
      for (const m of list) metricById.set(m.sessionId, m);
    }
    const modelCatalog = models.length > 0 ? models : cachedModels;
    const childrenByParent = new Map<string, Session[]>();
    for (const s of sessions) {
      if (s.parentSessionId) {
        const list = childrenByParent.get(s.parentSessionId);
        if (list) list.push(s);
        else childrenByParent.set(s.parentSessionId, [s]);
      }
    }

    const buildNestedChildren = (parentId: string, visited: Set<string>): TopologyWorkerItem[] => {
      const kids = childrenByParent.get(parentId) ?? [];
      const out: TopologyWorkerItem[] = [];
      for (const kid of kids) {
        if (visited.has(kid.id)) continue;
        visited.add(kid.id);
        const kidRunning = runningSessions[kid.id] === true || kid.workerStatus === "running";
        const kidStatus: TopologyWorkerItem["status"] = kidRunning
          ? "running"
          : kid.workerStatus === "completed"
            ? "completed"
            : kid.workerStatus === "failed"
              ? "failed"
              : kid.workerStatus === "cancelled"
                ? "cancelled"
                : "idle";
        const kidMetric = metricById.get(kid.id);
        const kidSteps = Math.max(
          streamingToolsBySession[kid.id]?.length ?? 0,
          kidMetric?.stepCount ?? 0,
        );
        const kidStart =
          turnStartedAtBySession[kid.id] ??
          kidMetric?.activeTurnStartedAt ??
          kidMetric?.startedAt ??
          kid.createdAt;
        const kidDurMs = kidRunning ? Math.max(0, nowMs - kidStart) : (kidMetric?.durationMs ?? 0);
        const kidNeedsApproval =
          (pendingPermissionsBySession[kid.id]?.length ?? 0) +
            (pendingAsksBySession[kid.id]?.length ?? 0) >
          0;
        const kidModel = kid.modelId
          ? (modelCatalog.find((m) => m.id === kid.modelId)?.name ?? kid.modelId)
          : null;
        out.push({
          id: kid.id,
          childSessionId: kid.id,
          title: kid.title,
          role: kid.workerRole ?? "Worker",
          modelLabel: kidModel,
          status: kidStatus,
          stepCount: kidSteps,
          durationLabel: kidDurMs > 0 ? formatDurationCompact(kidDurMs) : null,
          tokensLabel:
            kidMetric && kidMetric.totalTokens > 0
              ? `${formatCompactTokens(kidMetric.totalTokens)} tok`
              : null,
          worktreeBranch: kid.worktreeBranch,
          needsApproval: kidNeedsApproval,
          children: buildNestedChildren(kid.id, visited),
        });
      }
      return out;
    };

    let runningCount = 0;
    let completedCount = 0;
    let failedCount = 0;
    let cancelledCount = 0;
    let totalSteps = 0;
    let totalTokens = 0;
    const intervals: Array<[number, number]> = [];
    let fallbackDurationMs = 0;
    const nodes: TopologyWorkerItem[] = [];

    for (const tool of expandedTools) {
      const assigned = assignedByToolId.get(tool.toolCallId);
      const parsed = assigned?.parsed ?? parseSubagentDelegation(tool, subagents);
      const childSession = assigned?.childSession ?? null;
      const childId = parsed.childSessionId ?? childSession?.id ?? null;
      const childRunning = childId ? runningSessions[childId] === true : false;
      const status = resolveEffectiveSubagentStatus({
        toolStatus: tool.status,
        parsed,
        childSession,
        childRunning,
      });

      if (status === "running") runningCount += 1;
      else if (status === "completed") completedCount += 1;
      else if (status === "failed") failedCount += 1;
      else if (status === "cancelled") cancelledCount += 1;

      const metric = childId ? metricById.get(childId) : undefined;
      const liveSteps = childId ? (streamingToolsBySession[childId]?.length ?? 0) : 0;
      const stepCount = Math.max(liveSteps, metric?.stepCount ?? 0);
      totalSteps += stepCount;
      totalTokens += metric?.totalTokens ?? 0;

      const start =
        (childId ? turnStartedAtBySession[childId] : undefined) ??
        metric?.activeTurnStartedAt ??
        metric?.startedAt ??
        parsed.startedAt ??
        childSession?.createdAt ??
        null;
      const end =
        status === "running"
          ? nowMs
          : (parsed.finishedAt ??
            (start && metric?.durationMs ? start + metric.durationMs : null) ??
            (start && parsed.durationMs ? start + parsed.durationMs : null));
      const itemDurMs =
        start && end && end > start ? end - start : (metric?.durationMs ?? parsed.durationMs ?? 0);
      if (start && end && end > start) {
        intervals.push([start, end]);
      } else {
        fallbackDurationMs = Math.max(fallbackDurationMs, itemDurMs);
      }

      const resolvedModelId = parsed.modelId ?? childSession?.modelId ?? metric?.modelId ?? null;
      const modelLabel = resolvedModelId
        ? (modelCatalog.find((m) => m.id === resolvedModelId)?.name ?? resolvedModelId)
        : null;
      const needsApproval = childId
        ? (pendingPermissionsBySession[childId]?.length ?? 0) +
            (pendingAsksBySession[childId]?.length ?? 0) >
          0
        : false;
      const nestedChildren = childId ? buildNestedChildren(childId, new Set([childId])) : [];

      nodes.push({
        id: tool.toolCallId,
        childSessionId: childId,
        title: parsed.title,
        role: parsed.subagentName ?? parsed.role ?? "Subagent",
        modelLabel,
        status,
        stepCount,
        durationLabel: itemDurMs > 0 ? formatDurationCompact(itemDurMs) : null,
        tokensLabel:
          metric && metric.totalTokens > 0
            ? `${formatCompactTokens(metric.totalTokens)} tok`
            : null,
        worktreeBranch: childSession?.worktreeBranch ?? null,
        needsApproval,
        children: nestedChildren,
      });
    }

    const wallDurationMs =
      intervals.length > 0 ? mergeTimeIntervalsMs(intervals) : fallbackDurationMs;

    return {
      stats: {
        total: expandedTools.length,
        runningCount,
        completedCount,
        failedCount,
        cancelledCount,
        totalSteps,
        totalTokens,
        wallDurationMs,
      },
      topologyWorkers: nodes,
    };
  }, [
    expandedTools,
    assignedByToolId,
    subagents,
    sessions,
    models,
    cachedModels,
    runningSessions,
    workerMetricsByParent,
    streamingToolsBySession,
    turnStartedAtBySession,
    pendingPermissionsBySession,
    pendingAsksBySession,
    nowMs,
  ]);

  useEffect(() => {
    if (stats.runningCount === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [stats.runningCount]);

  if (expandedTools.length === 0) return null;

  const isMulti = expandedTools.length > 1;
  const allCancelled =
    stats.runningCount === 0 &&
    stats.failedCount === 0 &&
    stats.completedCount === 0 &&
    stats.cancelledCount > 0;
  const headerText =
    stats.runningCount > 0
      ? t("subagentGroupRunning", { running: stats.runningCount, total: stats.total })
      : stats.failedCount > 0
        ? t("subagentGroupFailed", { failed: stats.failedCount, total: stats.total })
        : allCancelled
          ? `${t("processCancelled")} (${stats.cancelledCount}/${stats.total})`
          : t("subagentGroupCompleted", { completed: stats.completedCount, total: stats.total });

  return (
    <div className="my-1 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)]/75">
      {isMulti && (
        <div className="flex w-full items-center justify-between gap-2 bg-[var(--bg-surface)]/55 px-2.5 py-1.5 text-[11.5px]">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left transition-colors hover:text-[var(--text-primary)]"
          >
            {stats.runningCount > 0 ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
            ) : stats.failedCount > 0 ? (
              <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
            ) : allCancelled ? (
              <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
            )}
            <span className="truncate font-medium text-[var(--text-primary)]">{headerText}</span>
          </button>

          <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] whitespace-nowrap text-[var(--text-muted)] tabular-nums">
            {stats.totalSteps > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Layers className="h-2.5 w-2.5 opacity-70" />
                {t("subagentStepCount", { count: stats.totalSteps })}
              </span>
            )}
            {stats.wallDurationMs > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Clock className="h-2.5 w-2.5 opacity-70" />
                {formatDurationCompact(stats.wallDurationMs)}
              </span>
            )}
            {stats.totalTokens > 0 && <span>{formatCompactTokens(stats.totalTokens)} tok</span>}

            {/* Inline Graph / List Toggle */}
            <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-0.5 font-sans text-[10px]">
              <button
                type="button"
                onClick={() => {
                  setViewMode("graph");
                  setOpen(true);
                }}
                title={t("subagentTopologyView")}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                  viewMode === "graph"
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Network className="h-2.5 w-2.5" />
                <span>{t("subagentTopologyView")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode("list");
                  setOpen(true);
                }}
                title={t("subagentListView")}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                  viewMode === "list"
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <List className="h-2.5 w-2.5" />
                <span>{t("subagentListView")}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {open ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      )}

      {(!isMulti || open) &&
        (isMulti && viewMode === "graph" ? (
          <div className="border-t border-[var(--border-subtle)]/70">
            <DelegationFlowGraph
              workers={topologyWorkers}
              parentTitle={activeParentTitle}
              onSelectWorker={(node) => {
                if (!node.childSessionId) return;
                if (activeSessionId) {
                  inspectWorkerInPanel(node.childSessionId);
                } else {
                  void selectSession(node.childSessionId);
                }
              }}
              labels={{
                parentTitle: t("subagentTopologyParent"),
                parentSubtitle: t("subagentTopologyBranches", { count: expandedTools.length }),
                barrierWaitingTitle: t("subagentBarrierWaiting"),
                barrierReadyTitle: t("subagentBarrierReady"),
                barrierProgress: (settled, total) =>
                  t("subagentBarrierProgress", { settled, total }),
                approvalBadge: t("subagentNeedsApproval"),
              }}
            />
          </div>
        ) : (
          <div
            className={`divide-y divide-[var(--border-subtle)]/60 ${
              isMulti ? "border-t border-[var(--border-subtle)]/70" : ""
            }`}
          >
            {expandedTools.map((tool) => (
              <CompactSubagentCard
                key={tool.toolCallId}
                tool={tool}
                embedded
                preResolvedChildSession={
                  assignedByToolId.get(tool.toolCallId)?.childSession ?? null
                }
              />
            ))}
          </div>
        ))}
    </div>
  );
}
