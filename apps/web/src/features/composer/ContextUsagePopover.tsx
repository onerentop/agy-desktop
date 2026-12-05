import type { Session, WorkerMetricsSummary } from "@agy-desktop/shared";
import { Loader2, Minimize2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  computeContextUsageStaticSnapshot,
  finalizeContextInspectorView,
  formatCompactTokens,
  formatDurationCompact,
} from "../../lib/contextUsageMetrics.ts";
import { type LiveToolCall, useAppStore } from "../../stores/appStore.ts";
import { PrismContextVial } from "./PrismContextVial.tsx";

const EMPTY_LIVE_TOOLS: LiveToolCall[] = [];
const EMPTY_WORKERS: Session[] = [];
const EMPTY_WORKER_METRICS: WorkerMetricsSummary[] = [];
const EMPTY_RUNNING_SESSIONS: Record<string, boolean> = {};
const EMPTY_TURN_STARTED_AT: Record<string, number> = {};
const EMPTY_STREAMING_TOOLS_MAP: Record<string, LiveToolCall[]> = {};

export function ContextUsagePopover({
  sessionId,
  modelId,
  orchestratorModels,
  open,
  onToggle,
  onClose,
}: {
  sessionId: string;
  modelId: string | null | undefined;
  orchestratorModels?: { plannerModelId?: string | null; executorModelId?: string | null };
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const blocks = useAppStore((s) => s.blocks);
  const turns = useAppStore((s) => s.turns);
  const contextCheckpoints = useAppStore((s) => s.contextCheckpoints);
  const compactSession = useAppStore((s) => s.compactSession);
  const refreshWorkers = useAppStore((s) => s.refreshWorkers);
  const prismContextVial = useAppStore((s) => s.config.prismContextVial);
  const isRunning = useAppStore((s) => s.runningSessions[sessionId] === true);
  const compacting = useAppStore((s) => s.compactingSessions[sessionId] === true);
  const liveText = useAppStore((s) => s.streamingTextBySession[sessionId]) ?? "";
  const liveThinking = useAppStore((s) => s.streamingThinkingBySession[sessionId]) ?? "";
  const liveTools = useAppStore((s) => s.streamingToolsBySession[sessionId]) ?? EMPTY_LIVE_TOOLS;
  const telemetry = useAppStore((s) => s.telemetryBySession[sessionId]);
  const workers = useAppStore((s) => s.workersByParent[sessionId]) ?? EMPTY_WORKERS;
  const workerMetrics =
    useAppStore((s) => s.workerMetricsByParent[sessionId]) ?? EMPTY_WORKER_METRICS;
  const hasWorkers = workers.length > 0;
  const runningSessions = useAppStore((s) =>
    hasWorkers ? s.runningSessions : EMPTY_RUNNING_SESSIONS,
  );
  const turnStartedAtBySession = useAppStore((s) =>
    hasWorkers ? s.turnStartedAtBySession : EMPTY_TURN_STARTED_AT,
  );
  const streamingToolsBySession = useAppStore((s) =>
    hasWorkers ? s.streamingToolsBySession : EMPTY_STREAMING_TOOLS_MAP,
  );

  const anyWorkerRunning = useMemo(
    () => workers.some((w) => runningSessions[w.id] === true || w.workerStatus === "running"),
    [workers, runningSessions],
  );

  // Default to Remaining view (matching PI-Desktop's "剩余 943.5K tokens  94%"), clickable to flip
  const [showUsedMode, setShowUsedMode] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Refresh child subagent metrics whenever the inspector popover opens so rolled-up stats stay fresh.
  useEffect(() => {
    if (!open || !sessionId) return;
    void refreshWorkers(sessionId);
  }, [open, sessionId, refreshWorkers]);

  // Tick smoothly every 250ms while running (for live tokens/s speed), or 1s while open/workers active
  useEffect(() => {
    if (!isRunning && !open && !anyWorkerRunning) return;
    setNowMs(Date.now());
    const interval = window.setInterval(() => setNowMs(Date.now()), isRunning ? 250 : 1000);
    return () => window.clearInterval(interval);
  }, [isRunning, open, anyWorkerRunning]);

  const activeWorkerLiveMeta = useMemo(
    () =>
      workers.map((w) => ({
        sessionId: w.id,
        startedAt: turnStartedAtBySession[w.id] ?? null,
        fallbackCreatedAt: w.createdAt ?? null,
        liveStepCount: streamingToolsBySession[w.id]?.length ?? 0,
        running: runningSessions[w.id] === true || w.workerStatus === "running",
      })),
    [workers, turnStartedAtBySession, streamingToolsBySession, runningSessions],
  );

  const staticSnap = useMemo(
    () =>
      computeContextUsageStaticSnapshot({
        blocks,
        turns,
        liveText,
        liveThinking,
        liveTools,
        isRunning,
        telemetry,
        modelId,
        orchestratorModels,
      }),
    [
      blocks,
      turns,
      liveText,
      liveThinking,
      liveTools,
      isRunning,
      telemetry,
      modelId,
      orchestratorModels,
    ],
  );

  const view = useMemo(
    () =>
      finalizeContextInspectorView(staticSnap, {
        isRunning,
        telemetry,
        modelId,
        nowMs,
        workerMetrics,
        activeWorkerLiveMeta,
      }),
    [staticSnap, isRunning, telemetry, modelId, nowMs, workerMetrics, activeWorkerLiveMeta],
  );

  const ringRadius = 7;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringRatio = showUsedMode ? view.usedRatio : 1 - view.usedRatio;
  const ringDashOffset = ringCircumference * (1 - ringRatio);
  const ringStrokeClass =
    view.remainPct <= 10
      ? "stroke-[var(--status-error)]"
      : view.remainPct <= 25
        ? "stroke-[var(--status-warning)]"
        : "stroke-[var(--status-success)]";

  const latestCheckpoint = contextCheckpoints[0] ?? null;
  const shouldSuggestCompact =
    !isRunning && blocks.length > 0 && (view.usedTokens >= 200_000 || view.usedPct >= 25);

  const formatPhaseTiming = (ms: number, pct: number | null) => {
    if (ms <= 0) return "—";
    const dur = formatDurationCompact(ms);
    return pct !== null ? `${dur} · ${pct}%` : dur;
  };

  const throughputText =
    view.tokensPerSec !== null
      ? `${view.tokensPerSecEstimated ? "≈ " : ""}${formatCompactTokens(view.tokensPerSec)} tokens/s`
      : "—";

  const windowLabel = `${formatCompactTokens(view.usedTokens)} / ${
    view.contextWindowEstimated ? "" : ""
  }${formatCompactTokens(view.contextWindow)} tokens`;

  const liveSpeedText =
    isRunning && view.tokensPerSec !== null
      ? `${view.tokensPerSecEstimated ? "≈" : ""}${formatCompactTokens(view.tokensPerSec)} t/s`
      : null;

  return (
    <div className="relative" data-composer-popover>
      {prismContextVial ? (
        <PrismContextVial
          fillPct={showUsedMode ? view.usedPct : view.remainPct}
          remainPct={view.remainPct}
          isRunning={isRunning}
          label={showUsedMode ? `${view.usedPct}%` : `${view.remainPct}%`}
          shouldSuggestCompact={shouldSuggestCompact}
          compactHintTitle={t("contextCompactSpeedHint", {
            count: formatCompactTokens(view.usedTokens),
          })}
          liveSpeedText={liveSpeedText}
          title={t("contextInspectorTitle")}
          onClick={onToggle}
        />
      ) : (
        <button
          type="button"
          onClick={onToggle}
          title={t("contextInspectorTitle")}
          className="prism-spring-btn inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <svg className="h-4 w-4 -rotate-90" viewBox="0 0 18 18" aria-hidden="true">
            <circle
              cx="9"
              cy="9"
              r={ringRadius}
              fill="none"
              strokeWidth="2"
              className="stroke-[var(--border-strong)]"
            />
            <circle
              cx="9"
              cy="9"
              r={ringRadius}
              fill="none"
              strokeWidth="2"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringDashOffset}
              strokeLinecap="round"
              className={ringStrokeClass}
            />
          </svg>
          <span className="font-mono">
            {showUsedMode ? `${view.usedPct}%` : `${view.remainPct}%`}
          </span>
          {shouldSuggestCompact && (
            <span
              title={t("contextCompactSpeedHint", { count: formatCompactTokens(view.usedTokens) })}
              className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]"
            />
          )}
          {liveSpeedText && (
            <span className="border-l border-[var(--border-subtle)] pl-1.5 font-mono text-[10.5px] text-[var(--status-running)]">
              {liveSpeedText}
            </span>
          )}
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={t("contextInspectorTitle")}
          className="absolute right-0 bottom-full z-40 mb-2 w-[360px] max-w-[90vw] rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-4 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          {/* Heading: 剩余 943.5K tokens   94% */}
          <div className="flex items-baseline justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowUsedMode((v) => !v)}
              title={t("contextTogglePctMode")}
              className="text-left text-[16px] font-semibold tracking-tight text-[var(--text-primary)] hover:opacity-80"
            >
              {showUsedMode
                ? t("contextHeadingUsed", { count: formatCompactTokens(view.usedTokens) })
                : t("contextHeadingLeft", { count: formatCompactTokens(view.remainingTokens) })}
            </button>
            <button
              type="button"
              onClick={() => setShowUsedMode((v) => !v)}
              title={t("contextTogglePctMode")}
              className="font-mono text-[16px] font-semibold text-[var(--text-primary)] hover:opacity-80"
            >
              {showUsedMode ? `${view.usedPct}%` : `${view.remainPct}%`}
            </button>
          </div>

          {/* Context Window Row */}
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px]">
            <span className="text-[var(--text-secondary)]">{t("contextWindowLabel")}</span>
            <div className="flex items-center gap-2 font-mono">
              <strong className="font-semibold text-[var(--text-primary)]">{windowLabel}</strong>
              <span className="text-[var(--text-muted)]">{view.usedPct}%</span>
            </div>
          </div>

          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--border-subtle)]">
            <div
              style={{ width: `${Math.min(100, view.usedPct)}%` }}
              className={`h-full rounded-full transition-all ${
                view.remainPct <= 10
                  ? "bg-[var(--status-error)]"
                  : view.remainPct <= 25
                    ? "bg-[var(--status-warning)]"
                    : "bg-[var(--status-success)]"
              }`}
            />
          </div>

          {/* Turn Total & Real-Time Generation Speed */}
          <div className="mt-3.5 space-y-1.5 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">{t("contextTurnTotalLabel")}</span>
              <strong className="font-mono font-semibold text-[var(--text-primary)]">
                {formatCompactTokens(view.turnTotalTokens)}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">{t("contextSpeedLabel")}</span>
              <strong
                className={`font-mono font-semibold ${
                  isRunning && view.tokensPerSec !== null
                    ? "text-[var(--status-running)]"
                    : "text-[var(--text-primary)]"
                }`}
              >
                {throughputText}
              </strong>
            </div>
          </div>

          {/* Cost Rows */}
          <div className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">{t("contextTurnCostLabel")}</span>
              <strong className="font-mono font-medium text-[var(--text-primary)]">
                {view.turnCostLabel}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">{t("contextSessionCostLabel")}</span>
              <strong className="font-mono font-medium text-[var(--text-primary)]">
                {view.sessionCostLabel}
              </strong>
            </div>
          </div>

          {/* Session Timing Breakdown */}
          <div className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[var(--text-secondary)]">{t("contextSessionTotalTime")}</span>
                {view.phaseTimingScope === "since_restart" && (
                  <span
                    title={t("contextPhaseScopeSinceRestartHint")}
                    className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]"
                  >
                    {t("contextPhaseScopeSinceRestart")}
                  </span>
                )}
              </div>
              <strong className="font-mono font-semibold text-[var(--text-primary)]">
                {view.sessionTotalMs > 0 ? formatDurationCompact(view.sessionTotalMs) : "—"}
              </strong>
            </div>
            <div className="mt-1 space-y-1 text-[11.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">{t("contextNetworkTime")}</span>
                <span className="font-mono text-[var(--text-secondary)]">
                  {formatPhaseTiming(view.networkRequestMs, view.networkRequestPct)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">{t("contextModelTime")}</span>
                <span className="font-mono text-[var(--text-secondary)]">
                  {formatPhaseTiming(view.modelResponseMs, view.modelResponsePct)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">{t("contextToolTime")}</span>
                <span className="font-mono text-[var(--text-secondary)]">
                  {formatPhaseTiming(view.toolCallMs, view.toolCallPct)}
                </span>
              </div>
              {view.subagentCount > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">{t("contextSubagentTime")}</span>
                  <span className="font-mono text-[var(--text-secondary)]">
                    {formatPhaseTiming(view.subagentDurationMs, view.subagentDurationPct)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Model Usage & Tool Context */}
          <div className="mt-3 space-y-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11.5px]">
            <div className="flex items-start justify-between gap-3">
              <span className="shrink-0 text-[var(--text-muted)]">{t("contextModelUsage")}</span>
              <div className="flex flex-wrap justify-end gap-x-2.5 gap-y-0.5 text-right font-mono text-[var(--text-primary)]">
                <span>
                  {t("contextTokensIn")} {formatCompactTokens(view.inputTokens)}
                </span>
                <span>
                  {t("contextTokensOut")} {formatCompactTokens(view.outputTokens)}
                </span>
                {view.cachedReadTokens !== undefined && (
                  <span>
                    {t("contextCacheRead")} {formatCompactTokens(view.cachedReadTokens)}
                  </span>
                )}
                {view.cacheHitRate !== null && (
                  <span>
                    {t("contextCacheHitRate")} {view.cacheHitRate}%
                  </span>
                )}
                {view.cachedWriteTokens !== undefined && (
                  <span>
                    {t("contextCacheWrite")} {formatCompactTokens(view.cachedWriteTokens)}
                  </span>
                )}
                <span>
                  {t("contextReasoningTokens")} {formatCompactTokens(view.thinkingTokens)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-[var(--text-muted)]">{t("contextToolContext")}</span>
              <span className="text-right font-mono text-[var(--text-primary)]">
                {view.toolCallCount > 0
                  ? t("contextToolContextSummary", {
                      kinds: view.toolKindCount,
                      calls: view.toolCallCount,
                      tokens: formatCompactTokens(view.toolContextTokens),
                    })
                  : t("contextNoToolsUsed")}
              </span>
            </div>

            {view.subagentCount > 0 && (
              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0 text-[var(--text-muted)]">
                  {t("contextSubagentsLabel")}
                </span>
                <span className="text-right font-mono text-[var(--text-primary)]">
                  {t("contextSubagentsSummary", {
                    count: view.subagentCount,
                    steps: view.subagentTotalSteps,
                    tokens: formatCompactTokens(view.subagentTotalTokens),
                  })}
                </span>
              </div>
            )}
          </div>

          {/* Latest Compaction & Compact Action */}
          <div className="mt-3 border-t border-[var(--border-subtle)] pt-2.5">
            {shouldSuggestCompact && (
              <div className="mb-2 rounded-lg border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 px-2.5 py-1.5 text-[11px] leading-snug text-[var(--status-warning)]">
                {t("contextCompactSpeedHint", { count: formatCompactTokens(view.usedTokens) })}
              </div>
            )}
            {latestCheckpoint && (
              <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>{t("contextLatestCheckpoint")}</span>
                <span className="font-mono">
                  {formatCompactTokens(latestCheckpoint.estimatedTokensBefore)} →{" "}
                  {formatCompactTokens(latestCheckpoint.estimatedTokensAfter)} tok
                </span>
              </div>
            )}
            {view.autoCompactionCount > 0 &&
              view.lastAutoCompactionBeforeTokens !== null &&
              view.lastAutoCompactionAfterTokens !== null && (
                <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>{t("contextAutoCompactedLabel", { count: view.autoCompactionCount })}</span>
                  <span className="font-mono">
                    {formatCompactTokens(view.lastAutoCompactionBeforeTokens)} →{" "}
                    {formatCompactTokens(view.lastAutoCompactionAfterTokens)} tok
                  </span>
                </div>
              )}
            <button
              type="button"
              disabled={isRunning || compacting || blocks.length === 0}
              onClick={() => {
                onClose();
                void compactSession(sessionId);
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              {compacting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Minimize2 className="h-3.5 w-3.5" />
              )}
              <span>{compacting ? t("contextCompacting") : t("compactBtn")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
