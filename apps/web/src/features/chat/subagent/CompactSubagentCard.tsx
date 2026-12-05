import type { Session, WorkerMetricsSummary, WorkerStepPreview } from "@agy-desktop/shared";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  PanelRight,
  Square,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatCompactTokens, formatDurationCompact } from "../../../lib/contextUsageMetrics.ts";
import { type LiveToolCall, useAppStore } from "../../../stores/appStore.ts";
import {
  parseSubagentDelegation,
  resolveChildSessionFromState,
  resolveEffectiveSubagentStatus,
} from "./delegationParser.ts";

const EMPTY_LIVE_TOOLS: LiveToolCall[] = [];

export function CompactSubagentCard({
  tool,
  embedded = false,
  preResolvedChildSession,
}: {
  tool: LiveToolCall;
  embedded?: boolean;
  /** Optional 1-to-1 deduplicated session assigned by `SubagentGroupCard`. */
  preResolvedChildSession?: Session | null;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const stepsScrollRef = useRef<HTMLDivElement | null>(null);
  const stepsPinnedRef = useRef(true);

  const subagents = useAppStore((s) => s.subagents);
  const parsed = useMemo(() => parseSubagentDelegation(tool, subagents), [tool, subagents]);

  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const selectSession = useAppStore((s) => s.selectSession);
  const inspectWorkerInPanel = useAppStore((s) => s.inspectWorkerInPanel);

  const fallbackChildSession: Session | null = useAppStore((s) =>
    preResolvedChildSession !== undefined
      ? null
      : resolveChildSessionFromState(
          parsed,
          s.sessions,
          s.workersByParent,
          s.activeSessionId,
          s.runningSessions,
        ),
  );
  const childSession: Session | null =
    preResolvedChildSession !== undefined ? preResolvedChildSession : fallbackChildSession;
  const childId = parsed.childSessionId ?? childSession?.id ?? null;

  const workerMetric: WorkerMetricsSummary | null = useAppStore((s) => {
    if (!childId) return null;
    for (const list of Object.values(s.workerMetricsByParent)) {
      const hit = list.find((m) => m.sessionId === childId);
      if (hit) return hit;
    }
    return null;
  });

  const childRunning = useAppStore((s) => (childId ? s.runningSessions[childId] === true : false));
  const childStartedAt = useAppStore((s) =>
    childId ? (s.turnStartedAtBySession[childId] ?? null) : null,
  );
  const childPendingApprovalCount = useAppStore((s) => {
    if (!childId) return 0;
    return (
      (s.pendingPermissionsBySession[childId]?.length ?? 0) +
      (s.pendingAsksBySession[childId]?.length ?? 0)
    );
  });
  const hasLiveText = useAppStore((s) =>
    childId ? Boolean(s.streamingTextBySession[childId]) : false,
  );
  const liveText = useAppStore((s) =>
    expanded && childId ? (s.streamingTextBySession[childId] ?? "") : "",
  );
  const childLiveTools = useAppStore((s) =>
    childId ? (s.streamingToolsBySession[childId] ?? EMPTY_LIVE_TOOLS) : EMPTY_LIVE_TOOLS,
  );

  const effectiveStatus = resolveEffectiveSubagentStatus({
    toolStatus: tool.status,
    parsed,
    childSession,
    childRunning,
  });

  useEffect(() => {
    if (effectiveStatus !== "running") return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [effectiveStatus]);

  const effectiveStartAt =
    childStartedAt ??
    workerMetric?.activeTurnStartedAt ??
    workerMetric?.startedAt ??
    parsed.startedAt ??
    childSession?.createdAt ??
    null;
  const effectiveDurationMs =
    effectiveStatus === "running"
      ? effectiveStartAt
        ? Math.max(0, nowMs - effectiveStartAt)
        : 0
      : (workerMetric?.durationMs ?? parsed.durationMs ?? 0);

  const stepItems: WorkerStepPreview[] = useMemo(() => {
    const persisted = workerMetric?.recentSteps ?? [];
    if (childLiveTools.length === 0) return persisted;
    if (persisted.length === 0) {
      return childLiveTools.map((lt) => ({
        toolCallId: lt.toolCallId,
        title: lt.title,
        kind: lt.kind,
        status: lt.status,
      }));
    }
    const merged = [...persisted];
    const indexById = new Map<string, number>();
    for (let i = 0; i < merged.length; i += 1) {
      const item = merged[i];
      if (item) indexById.set(item.toolCallId, i);
    }
    for (const lt of childLiveTools) {
      const nextItem: WorkerStepPreview = {
        toolCallId: lt.toolCallId,
        title: lt.title,
        kind: lt.kind,
        status: lt.status,
      };
      const existingIdx = indexById.get(lt.toolCallId);
      if (existingIdx !== undefined) {
        merged[existingIdx] = nextItem;
      } else {
        indexById.set(lt.toolCallId, merged.length);
        merged.push(nextItem);
      }
    }
    return merged;
  }, [childLiveTools, workerMetric]);

  const stepItemsLength = stepItems.length;
  useEffect(() => {
    if (expanded && effectiveStatus === "running") {
      stepsPinnedRef.current = true;
    }
  }, [expanded, effectiveStatus]);

  useEffect(() => {
    if (!expanded || effectiveStatus !== "running" || !stepsPinnedRef.current) return;
    if (stepItemsLength === 0) return;
    const raf = window.requestAnimationFrame(() => {
      const el = stepsScrollRef.current;
      if (el && stepsPinnedRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [expanded, effectiveStatus, stepItemsLength]);

  const stepCount = Math.max(stepItems.length, childLiveTools.length, workerMetric?.stepCount ?? 0);
  const liveLatestTool =
    childLiveTools.length > 0 ? childLiveTools[childLiveTools.length - 1] : null;
  const totalTokens = workerMetric?.totalTokens ?? 0;

  const effectiveModelId = childSession?.modelId ?? workerMetric?.modelId ?? parsed.modelId;
  const modelCatalog = models.length > 0 ? models : cachedModels;
  const effectiveModelName = effectiveModelId
    ? (modelCatalog.find((m) => m.id === effectiveModelId)?.name ?? effectiveModelId)
    : null;

  const effectiveSummary = childSession?.workerSummary ?? parsed.summary ?? parsed.error;
  const hasDetails = Boolean(
    parsed.task || effectiveSummary || hasLiveText || stepItems.length > 0,
  );
  const roleLabel = parsed.subagentName ?? parsed.subagentSlug ?? parsed.role ?? "Worker";
  const primaryTitle =
    effectiveStatus === "running" && liveLatestTool
      ? liveLatestTool.title.replace(/\s+/g, " ")
      : effectiveStatus === "failed" && parsed.error
        ? parsed.error.replace(/\s+/g, " ").slice(0, 120)
        : parsed.title !== roleLabel
          ? parsed.title
          : parsed.task.replace(/\s+/g, " ").slice(0, 100);

  const handleStopChild = async () => {
    if (!childId || stopping) return;
    setStopping(true);
    try {
      await window.agyDesktop.orchestrator.stopWorker(childId);
    } catch {
      await window.agyDesktop.agent.cancelTurn(childId).catch(() => {});
    } finally {
      setStopping(false);
    }
  };

  const containerCls = embedded
    ? `group/row px-2.5 py-1.5 text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]/45 ${
        childPendingApprovalCount > 0 ? "bg-[var(--status-warning)]/6" : ""
      }`
    : `group/row my-1 rounded-xl border bg-[var(--ds-tile)]/85 px-2.5 py-1.5 text-[11.5px] transition-colors ${
        childPendingApprovalCount > 0
          ? "border-[var(--status-warning)]/60"
          : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
      }`;

  return (
    <div className={containerCls}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => hasDetails && setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {/* Minimalist Status Indicator */}
          {effectiveStatus === "running" ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
          ) : effectiveStatus === "completed" ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
          ) : effectiveStatus === "failed" ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
          ) : (
            <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          )}

          <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[var(--text-primary)]">
            {roleLabel}
          </span>

          <span
            className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text-secondary)]"
            title={primaryTitle}
          >
            {primaryTitle}
          </span>

          {childPendingApprovalCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-warning)]/20 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-warning)]">
              <AlertCircle className="h-2.5 w-2.5" />
              <span>{t("subagentNeedsApproval")}</span>
            </span>
          )}
        </button>

        {/* Compact Telemetry + Subtle Hover Actions */}
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] whitespace-nowrap text-[var(--text-muted)] tabular-nums">
          {effectiveModelName && (
            <span
              className="hidden max-w-[100px] truncate font-sans text-[10px] opacity-80 md:inline"
              title={effectiveModelName}
            >
              {effectiveModelName}
            </span>
          )}
          {stepCount > 0 && <span>{t("subagentStepCount", { count: stepCount })}</span>}
          {effectiveDurationMs > 0 && <span>{formatDurationCompact(effectiveDurationMs)}</span>}
          {totalTokens > 0 && <span>{formatCompactTokens(totalTokens)}</span>}

          {effectiveStatus === "running" && childId && (
            <button
              type="button"
              disabled={stopping}
              title={t("stop")}
              onClick={() => void handleStopChild()}
              className="rounded p-1 text-[var(--status-error)] hover:bg-[var(--status-error)]/15 disabled:opacity-40"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
            </button>
          )}

          {childId && childPendingApprovalCount > 0 ? (
            <button
              type="button"
              onClick={() => void selectSession(childId)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--status-warning)]/60 bg-[var(--status-warning)]/15 px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/25"
            >
              <span>{t("subagentHandleApproval")}</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </button>
          ) : (
            childId && (
              <div className="flex items-center gap-0.5 opacity-60 transition-opacity group-hover/row:opacity-100">
                <button
                  type="button"
                  title={t("subagentInspectInPanel")}
                  onClick={() => inspectWorkerInPanel(childId)}
                  className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <PanelRight className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={t("subagentOpenChild")}
                  onClick={() => void selectSession(childId)}
                  className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            )
          )}

          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {expanded && hasDetails && (
        <div className="mt-1.5 space-y-1.5 border-t border-[var(--border-subtle)]/70 pt-1.5 text-[11px]">
          {stepItems.length > 0 && (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
              <div className="mb-1 flex items-center justify-between text-[10.5px] font-medium text-[var(--text-muted)]">
                <span>{t("subagentStepsHeader", { count: stepCount })}</span>
                {effectiveDurationMs > 0 && (
                  <span className="font-mono">{formatDurationCompact(effectiveDurationMs)}</span>
                )}
              </div>
              <div
                ref={stepsScrollRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  stepsPinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
                }}
                className="max-h-36 space-y-0.5 overflow-y-auto"
              >
                {stepItems.map((st) => (
                  <div
                    key={st.toolCallId}
                    className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--text-secondary)]"
                  >
                    {st.status === "completed" ? (
                      <CheckCircle2 className="h-2.5 w-2.5 shrink-0 text-[var(--status-success)]" />
                    ) : st.status === "failed" ? (
                      <XCircle className="h-2.5 w-2.5 shrink-0 text-[var(--status-error)]" />
                    ) : (
                      <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin text-[var(--status-running)]" />
                    )}
                    <span className="truncate">{st.title.replace(/\s+/g, " ")}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {effectiveStatus === "running" && liveText && (
            <pre className="selectable-content max-h-32 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--text-primary)]">
              {liveText.slice(-1200)}
            </pre>
          )}
          {effectiveSummary && (
            <div className="selectable-content max-h-44 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-2 text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
              {effectiveSummary}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
