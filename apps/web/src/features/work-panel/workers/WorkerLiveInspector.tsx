import type { Session, TranscriptBlock, Turn } from "@agy-desktop/shared";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitMerge,
  Loader2,
  RotateCcw,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MarkdownRenderer } from "../../../components/MarkdownRenderer.tsx";
import { formatCompactTokens, formatDurationCompact } from "../../../lib/contextUsageMetrics.ts";
import { useAppStore } from "../../../stores/appStore.ts";
import { extractWorkerInspectorData, formatWorkerDisplayName } from "../workerInspectorUtils.ts";
import {
  EMPTY_LIVE_TOOLS,
  type InspectorTab,
  stepCategoryIcon,
  WorkerStatusBadge,
} from "./workerUiHelpers.tsx";

export function WorkerLiveInspector({
  worker,
  projectPath,
  busy,
  onBack,
  onOpenChat,
  onStop,
  onRerun,
}: {
  worker: Session;
  projectPath: string | null;
  busy: boolean;
  onBack: () => void;
  onOpenChat: (workerId: string) => void;
  onStop: (workerId: string) => void;
  onRerun: (workerId: string) => void;
}) {
  const { t } = useTranslation();
  const isRunning = useAppStore(
    (s) => s.runningSessions[worker.id] === true || worker.workerStatus === "running",
  );
  const streamText = useAppStore((s) => s.streamingTextBySession[worker.id] ?? "");
  const streamTools = useAppStore((s) => s.streamingToolsBySession[worker.id] ?? EMPTY_LIVE_TOOLS);
  const openFileInWorkPanel = useAppStore((s) => s.openFileInWorkPanel);
  const openWorktreeMergeModal = useAppStore((s) => s.openWorktreeMergeModal);
  const openWorktreeDeleteModal = useAppStore((s) => s.openWorktreeDeleteModal);

  const [activeTab, setActiveTab] = useState<InspectorTab>("summary");
  const [blocks, setBlocks] = useState<TranscriptBlock[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loadedForId, setLoadedForId] = useState<string | null>(null);
  const traceScrollRef = useRef<HTMLDivElement | null>(null);

  const { label: displayLabel, roleBadge } = formatWorkerDisplayName(worker);

  const refreshTick = `${worker.id}:${worker.workerStatus ?? ""}:${worker.updatedAt}:${isRunning ? "1" : "0"}`;
  useEffect(() => {
    if (!refreshTick) return;
    let active = true;
    void window.agyDesktop.sessions
      .getTranscript(worker.id)
      .then((res) => {
        if (active) {
          setBlocks(res.blocks);
          setTurns(res.turns);
          setLoadedForId(worker.id);
        }
      })
      .catch(() => {
        if (active) setLoadedForId(worker.id);
      });
    return () => {
      active = false;
    };
  }, [worker.id, refreshTick]);

  const currentBlocks = loadedForId === worker.id ? blocks : [];
  const currentTurns = loadedForId === worker.id ? turns : [];

  const inspectorData = useMemo(
    () =>
      extractWorkerInspectorData({
        worker,
        blocks: currentBlocks,
        turns: currentTurns,
        liveTools: streamTools,
        streamText,
        isRunning,
        projectPath,
      }),
    [worker, currentBlocks, currentTurns, streamTools, streamText, isRunning, projectPath],
  );

  const stepCount = inspectorData.steps.length;
  useEffect(() => {
    if (activeTab !== "trace" || !isRunning || stepCount === 0) return;
    const el = traceScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeTab, isRunning, stepCount]);

  const latestLiveStep =
    inspectorData.steps.length > 0 ? inspectorData.steps[inspectorData.steps.length - 1] : null;
  const hasWorktree = Boolean(worker.worktreePath);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Slide-in Drawer Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("workersTabSubagents")}</span>
          </button>
          {roleBadge && (
            <span className="max-w-[110px] shrink-0 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
              {roleBadge}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isRunning ? (
            <button
              type="button"
              disabled={busy}
              title={t("workersStop")}
              onClick={() => onStop(worker.id)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10 disabled:opacity-40"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              title={t("workersRerun")}
              onClick={() => onRerun(worker.id)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            title={t("workersOpenChat")}
            onClick={() => onOpenChat(worker.id)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3 w-3" />
            <span>{t("workersOpenChat")}</span>
          </button>
        </div>
      </div>

      {/* Worker Meta Header */}
      <div className="shrink-0 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/40 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <WorkerStatusBadge status={worker.workerStatus} isRunning={isRunning} />
          <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] whitespace-nowrap text-[var(--text-muted)] tabular-nums">
            {inspectorData.durationMs > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Clock className="h-2.5 w-2.5 opacity-70" />
                {formatDurationCompact(inspectorData.durationMs)}
              </span>
            )}
            {inspectorData.totalTokens > 0 && (
              <span>{formatCompactTokens(inspectorData.totalTokens)} tok</span>
            )}
          </div>
        </div>
        <h3
          className="mt-1.5 break-words text-[13px] font-semibold leading-snug text-[var(--text-primary)]"
          title={displayLabel}
        >
          {displayLabel}
        </h3>
      </div>

      {/* Worktree Quick Review & Merge Bar (when worker runs in isolated worktree) */}
      {hasWorktree && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-3 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
            <GitBranch className="h-3 w-3 shrink-0 text-[var(--status-running)]" />
            <span className="truncate font-mono text-[10.5px]">
              {worker.worktreeBranch ?? "worktree"}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => openWorktreeMergeModal(worker.id)}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[var(--accent-contrast)] hover:opacity-90"
            >
              <GitMerge className="h-2.5 w-2.5" />
              <span>{t("workersMergeWorktree")}</span>
            </button>
            <button
              type="button"
              title={t("workersDiscardWorktree")}
              onClick={() => openWorktreeDeleteModal(worker.id)}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Structured 3-Tab Switcher: Summary / Trace / Prompt */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/25 px-3 py-1.5 text-[11px]">
        {(
          [
            {
              id: "summary",
              label: t("workersTabSummary"),
              badge:
                inspectorData.changedFiles.length > 0 ? inspectorData.changedFiles.length : null,
            },
            {
              id: "trace",
              label: t("workersTabTrace"),
              badge: stepCount > 0 ? stepCount : null,
            },
            { id: "prompt", label: t("workersTabPrompt"), badge: null },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
              activeTab === tab.id
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge !== null && (
              <span className="rounded-full bg-[var(--ds-tile)] px-1.5 font-mono text-[9.5px] text-[var(--text-muted)]">
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Full-Height Tab Body */}
      <div ref={traceScrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {activeTab === "summary" && (
          <div className="flex flex-col gap-3">
            {inspectorData.changedFiles.length > 0 && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <div className="mb-1.5 text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t("workersChangedFiles", { count: inspectorData.changedFiles.length })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {inspectorData.changedFiles.map((relPath) => (
                    <button
                      key={relPath}
                      type="button"
                      title={relPath}
                      onClick={() => openFileInWorkPanel(relPath)}
                      className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      <FileCode2 className="h-3 w-3 shrink-0 text-[var(--status-running)]" />
                      <span className="truncate">{relPath}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {inspectorData.summaryText ? (
              <div className="selectable-content text-xs">
                <MarkdownRenderer content={inspectorData.summaryText} streaming={isRunning} />
              </div>
            ) : isRunning && latestLiveStep ? (
              <div className="flex items-center gap-2 rounded-xl border border-[var(--status-running)]/30 bg-[var(--status-running)]/8 px-3 py-2.5 text-xs text-[var(--text-primary)]">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
                <span className="truncate font-mono text-[11px]">{latestLiveStep.label}</span>
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                {isRunning ? t("workersNoSummaryYet") : t("workersNoTrace")}
              </div>
            )}
          </div>
        )}

        {activeTab === "trace" &&
          (inspectorData.steps.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {t("workersNoTrace")}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {inspectorData.steps.map((step) => (
                <div
                  key={step.id}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                    step.status === "in_progress" || step.status === "pending"
                      ? "border-[var(--status-running)]/35 bg-[var(--status-running)]/8"
                      : "border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]/75"
                  }`}
                >
                  {step.status === "completed" ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
                  ) : step.status === "failed" ? (
                    <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />
                  ) : (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
                  )}
                  {stepCategoryIcon(step.category)}
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-primary)]"
                    title={step.label}
                  >
                    {step.label}
                  </span>
                  {projectPath &&
                    (step.category === "read" || step.category === "edit") &&
                    step.relativePaths[0] && (
                      <button
                        type="button"
                        title={step.relativePaths[0]}
                        onClick={() => {
                          if (step.relativePaths[0]) openFileInWorkPanel(step.relativePaths[0]);
                        }}
                        className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <FileCode2 className="h-3 w-3" />
                      </button>
                    )}
                </div>
              ))}
            </div>
          ))}

        {activeTab === "prompt" &&
          (inspectorData.taskPrompt ? (
            <pre className="selectable-content rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
              {inspectorData.taskPrompt}
            </pre>
          ) : (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {t("workersNoTrace")}
            </div>
          ))}
      </div>
    </div>
  );
}
