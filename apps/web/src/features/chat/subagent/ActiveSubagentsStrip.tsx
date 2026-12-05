import type { Session, WorkerMetricsSummary } from "@agy-desktop/shared";
import { AlertCircle, Bot, Loader2, Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDurationCompact, mergeTimeIntervalsMs } from "../../../lib/contextUsageMetrics.ts";
import { useAppStore } from "../../../stores/appStore.ts";

const EMPTY_WORKER_METRICS: WorkerMetricsSummary[] = [];

function ActiveSubagentsStripInner({
  parentSessionId,
  workers,
  maxWidth,
  onSelectWorker,
}: {
  parentSessionId: string;
  workers: Session[];
  maxWidth: number;
  onSelectWorker: (sessionId: string) => void;
}) {
  const { t } = useTranslation();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const inspectWorkerInPanel = useAppStore((s) => s.inspectWorkerInPanel);
  const workerMetrics =
    useAppStore((s) => s.workerMetricsByParent[parentSessionId]) ?? EMPTY_WORKER_METRICS;
  const turnStartedAtBySession = useAppStore((s) => s.turnStartedAtBySession);
  const streamingToolsBySession = useAppStore((s) => s.streamingToolsBySession);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);

  const runningWorkerIdsKey = useAppStore((s) => {
    let key = "";
    for (const w of workers) {
      if (s.runningSessions[w.id] === true || w.workerStatus === "running") {
        key += key ? `,${w.id}` : w.id;
      }
    }
    return key;
  });

  const runningWorkers = useMemo(() => {
    if (!runningWorkerIdsKey) return [];
    const activeIds = new Set(runningWorkerIdsKey.split(","));
    return workers.filter((w) => activeIds.has(w.id));
  }, [workers, runningWorkerIdsKey]);

  useEffect(() => {
    if (runningWorkers.length === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [runningWorkers.length]);

  if (runningWorkers.length === 0) return null;

  const modelCatalog = models.length > 0 ? models : cachedModels;
  const metricById = new Map(workerMetrics.map((m) => [m.sessionId, m]));

  let totalRunningSteps = 0;
  const intervals: Array<[number, number]> = [];
  for (const w of runningWorkers) {
    const m = metricById.get(w.id);
    const liveCount = streamingToolsBySession[w.id]?.length ?? 0;
    totalRunningSteps += Math.max(liveCount, m?.stepCount ?? 0);
    const start =
      turnStartedAtBySession[w.id] ?? m?.activeTurnStartedAt ?? m?.startedAt ?? w.createdAt;
    if (start && nowMs > start) intervals.push([start, nowMs]);
  }
  const activeWallMs = mergeTimeIntervalsMs(intervals);

  return (
    <div
      style={{ maxWidth }}
      className="mx-auto mb-2 flex w-full flex-wrap items-center gap-1.5 rounded-xl border border-[var(--status-running)]/30 bg-[var(--ds-tile)] px-3 py-1.5 text-xs"
    >
      <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap text-[var(--status-running)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{t("subagentActiveBanner", { count: runningWorkers.length })}</span>
        {totalRunningSteps > 0 && (
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
            · {t("subagentStepCount", { count: totalRunningSteps })}
          </span>
        )}
        {activeWallMs > 0 && (
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            · {formatDurationCompact(activeWallMs)}
          </span>
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {runningWorkers.map((w) => {
          const modelLabel = w.modelId
            ? (modelCatalog.find((m) => m.id === w.modelId)?.name ?? w.modelId)
            : null;
          const m = metricById.get(w.id);
          const steps = Math.max(streamingToolsBySession[w.id]?.length ?? 0, m?.stepCount ?? 0);
          const start =
            turnStartedAtBySession[w.id] ?? m?.activeTurnStartedAt ?? m?.startedAt ?? w.createdAt;
          const durMs = start ? Math.max(0, nowMs - start) : 0;
          const needsApproval =
            (pendingPermissionsBySession[w.id]?.length ?? 0) +
              (pendingAsksBySession[w.id]?.length ?? 0) >
            0;

          return (
            <div
              key={w.id}
              className={`inline-flex max-w-[300px] items-center gap-1 rounded-lg border bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] ${
                needsApproval
                  ? "border-[var(--status-warning)]/60"
                  : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
              }`}
            >
              <button
                type="button"
                onClick={() => (needsApproval ? onSelectWorker(w.id) : inspectWorkerInPanel(w.id))}
                className="flex min-w-0 items-center gap-1.5"
              >
                <Bot className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate font-medium">{w.workerRole || w.title}</span>
                {steps > 0 && (
                  <span className="shrink-0 font-mono text-[10px] text-[var(--text-secondary)]">
                    {t("subagentStepCount", { count: steps })}
                  </span>
                )}
                {durMs > 0 && (
                  <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                    {formatDurationCompact(durMs)}
                  </span>
                )}
                {needsApproval ? (
                  <AlertCircle className="h-3 w-3 shrink-0 text-[var(--status-warning)]" />
                ) : (
                  modelLabel && (
                    <span className="hidden truncate text-[10px] text-[var(--text-muted)] sm:inline">
                      · {modelLabel}
                    </span>
                  )
                )}
              </button>
              <button
                type="button"
                title={t("stop")}
                onClick={() => {
                  void window.agyDesktop.orchestrator.stopWorker(w.id).catch(() => {});
                }}
                className="ml-0.5 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--status-error)]/15 hover:text-[var(--status-error)]"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ActiveSubagentsStrip({
  parentSessionId,
  workers,
  maxWidth,
  onSelectWorker,
}: {
  parentSessionId: string;
  workers: Session[];
  maxWidth: number;
  onSelectWorker: (sessionId: string) => void;
}) {
  if (workers.length === 0) return null;
  return (
    <ActiveSubagentsStripInner
      parentSessionId={parentSessionId}
      workers={workers}
      maxWidth={maxWidth}
      onSelectWorker={onSelectWorker}
    />
  );
}
