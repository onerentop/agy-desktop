import type { Session, TranscriptBlock, Turn } from "@agy-desktop/shared";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  ExternalLink,
  GitMerge,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { MarkdownRenderer } from "../chat/MarkdownRenderer.tsx";
import { filterWorkerInspectorBlocks, formatWorkerDisplayName } from "./workerInspectorUtils.ts";

interface DraftWorkerRow {
  id: string;
  role: string;
  task: string;
  subagentId: string;
}

function WorkerStatusBadge({ status }: { status: Session["workerStatus"] }) {
  const { t } = useTranslation();
  if (status === "running") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        <span>{t("workersStatusRunning")}</span>
      </span>
    );
  }
  if (status === "completed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
        <CheckCircle2 className="h-2.5 w-2.5" />
        <span>{t("workersStatusCompleted")}</span>
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-error)]">
        <XCircle className="h-2.5 w-2.5" />
        <span>{t("workersStatusFailed")}</span>
      </span>
    );
  }
  if (status === "cancelled") {
    return (
      <span className="rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
        {t("workersStatusCancelled")}
      </span>
    );
  }
  return (
    <span className="rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)]">
      {t("workersStatusIdle")}
    </span>
  );
}

function WorkerLiveInspector({
  worker,
  onOpenChat,
}: {
  worker: Session;
  onOpenChat: (workerId: string) => void;
}) {
  const { t } = useTranslation();
  const runningSessions = useAppStore((s) => s.runningSessions);
  const streamingTextBySession = useAppStore((s) => s.streamingTextBySession);
  const streamingToolsBySession = useAppStore((s) => s.streamingToolsBySession);

  const [blocks, setBlocks] = useState<TranscriptBlock[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loadedForId, setLoadedForId] = useState<string | null>(null);
  const isRunning = runningSessions[worker.id] === true || worker.workerStatus === "running";
  const streamText = streamingTextBySession[worker.id] ?? "";
  const streamTools = streamingToolsBySession[worker.id] ?? [];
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

  const totalTokens = useMemo(
    () =>
      currentTurns.reduce(
        (sum, tr) => sum + tr.inputTokens + tr.outputTokens + tr.thinkingTokens,
        0,
      ),
    [currentTurns],
  );
  const visibleBlocks = useMemo(
    () => filterWorkerInspectorBlocks(currentBlocks, currentTurns, isRunning),
    [currentBlocks, currentTurns, isRunning],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-[var(--text-primary)]" title={displayLabel}>
            {t("workersLiveTrace")}: {displayLabel}
          </span>
          {roleBadge && (
            <span className="shrink-0 rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-muted)]">
              {roleBadge}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {totalTokens > 0 && (
            <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
              {totalTokens.toLocaleString()} tok
            </span>
          )}
          <button
            type="button"
            title={t("workersOpenChat")}
            onClick={() => onOpenChat(worker.id)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {visibleBlocks.length === 0 && !streamText && streamTools.length === 0 ? (
          <div className="py-4 text-center text-xs text-[var(--text-muted)]">
            {t("workersNoTrace")}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {visibleBlocks.map((b) => {
              const p = b.payload as Record<string, unknown>;
              if (b.role === "user" && b.kind === "text") {
                return (
                  <div
                    key={b.id}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1.5 text-[11.5px] whitespace-pre-wrap text-[var(--text-secondary)]"
                  >
                    {String(p.text ?? "")}
                  </div>
                );
              }
              if (b.kind === "tool_call") {
                return (
                  <div
                    key={b.id}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[10.5px] text-[var(--text-secondary)]"
                  >
                    [{String(p.status ?? "done")}] {String(p.title ?? "Tool")}
                  </div>
                );
              }
              if (b.kind === "text") {
                return (
                  <div key={b.id} className="text-xs">
                    <MarkdownRenderer content={String(p.text ?? "")} />
                  </div>
                );
              }
              return null;
            })}

            {isRunning &&
              streamTools.map((tl) => (
                <div
                  key={tl.toolCallId}
                  className="rounded-md border border-[var(--status-running)]/30 bg-[var(--status-running)]/10 px-2 py-1 font-mono text-[10.5px] text-[var(--status-running)]"
                >
                  [{tl.status}] {tl.title}
                </div>
              ))}
            {isRunning && streamText && (
              <div className="text-xs">
                <MarkdownRenderer content={streamText} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function WorkersTab({ parentSessionId }: { parentSessionId: string | null }) {
  const { t } = useTranslation();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const workersByParent = useAppStore((s) => s.workersByParent);
  const subagents = useAppStore((s) => s.subagents);
  const refreshWorkers = useAppStore((s) => s.refreshWorkers);
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const showToast = useAppStore((s) => s.showToast);

  const [rows, setRows] = useState<DraftWorkerRow[]>([
    { id: "row-1", role: "", task: "", subagentId: "" },
  ]);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isViewingChildSession = Boolean(parentSessionId && activeSessionId !== parentSessionId);
  const workers = parentSessionId ? (workersByParent[parentSessionId] ?? []) : [];
  const enabledSubagents = useMemo(() => subagents.filter((a) => a.enabled), [subagents]);

  useEffect(() => {
    if (parentSessionId) {
      void refreshWorkers(parentSessionId);
    }
  }, [parentSessionId, refreshWorkers]);

  const selectedWorker =
    workers.find((w) => w.id === selectedWorkerId) ??
    (isViewingChildSession ? workers.find((w) => w.id === activeSessionId) : undefined) ??
    workers[workers.length - 1] ??
    null;
  const completedCount = workers.filter((w) => w.workerStatus === "completed").length;

  if (!parentSessionId) {
    return <div className="p-4 text-xs text-[var(--text-muted)]">{t("workersEmpty")}</div>;
  }

  const handleAddRow = () => {
    setRows((prev) => [
      ...prev,
      { id: `row-${Date.now()}-${prev.length}`, role: "", task: "", subagentId: "" },
    ]);
  };

  const handleLaunch = async () => {
    const valid = rows.filter((r) => r.task.trim().length > 0);
    if (valid.length === 0) return;
    setBusy(true);
    try {
      const created = await window.agyDesktop.orchestrator.spawnWorkers({
        parentSessionId,
        workers: valid.map((r) => ({
          role: r.role.trim() || "Worker",
          task: r.task.trim(),
          subagentId: r.subagentId || null,
        })),
      });
      setRows([{ id: `row-${Date.now()}`, role: "", task: "", subagentId: "" }]);
      if (created[0]) setSelectedWorkerId(created[0].id);
      await refreshWorkers(parentSessionId);
      showToast(t("workersSpawnedToast", { count: created.length }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSummarize = async (sendPromptToParent: boolean) => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.orchestrator.summarizeToParent({
        parentSessionId,
        sendPromptToParent,
      });
      await refreshActiveTranscript();
      showToast(t("workersSummarizedToast", { count: res.workerCount }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleStopWorker = async (workerId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await window.agyDesktop.orchestrator.stopWorker(workerId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRerunWorker = async (workerId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await window.agyDesktop.orchestrator.rerunWorker(workerId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Launcher Section */}
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3">
        {isViewingChildSession && (
          <button
            type="button"
            onClick={() => void selectSession(parentSessionId)}
            className="mb-2 inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>{t("workersBackToParent")}</span>
          </button>
        )}
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Bot className="h-3.5 w-3.5 text-[var(--status-running)]" />
            <span>{t("workersTitle")}</span>
          </div>
          <button
            type="button"
            onClick={handleAddRow}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3 w-3" />
            <span>{t("workersAddRow")}</span>
          </button>
        </div>

        <div className="flex max-h-48 flex-col gap-2 overflow-y-auto">
          {rows.map((row) => (
            <div
              key={row.id}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2"
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={row.role}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, role: e.target.value } : r)),
                    )
                  }
                  placeholder={t("workersRolePlaceholder")}
                  className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
                {rows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>

              {enabledSubagents.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setRows((prev) =>
                        prev.map((r) => (r.id === row.id ? { ...r, subagentId: "" } : r)),
                      )
                    }
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      !row.subagentId
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "bg-[var(--ds-tile)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {t("workersSubagentNone")}
                  </button>
                  {enabledSubagents.map((sa) => (
                    <button
                      key={sa.id}
                      type="button"
                      onClick={() =>
                        setRows((prev) =>
                          prev.map((r) =>
                            r.id === row.id
                              ? { ...r, subagentId: sa.id, role: r.role || sa.name }
                              : r,
                          ),
                        )
                      }
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        row.subagentId === sa.id
                          ? "bg-[var(--accent-neutral)] font-medium text-[var(--accent-contrast)]"
                          : "bg-[var(--ds-tile)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      @{sa.slug}
                    </button>
                  ))}
                </div>
              )}

              <textarea
                rows={2}
                value={row.task}
                onChange={(e) =>
                  setRows((prev) =>
                    prev.map((r) => (r.id === row.id ? { ...r, task: e.target.value } : r)),
                  )
                }
                placeholder={t("workersTaskPlaceholder")}
                className="mt-1.5 w-full resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          ))}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy || rows.every((r) => !r.task.trim())}
            onClick={() => void handleLaunch()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            <Play className="h-3 w-3" />
            <span>{t("workersSpawnBtn")}</span>
          </button>

          {completedCount > 0 && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSummarize(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <GitMerge className="h-3 w-3" />
                <span>{t("workersSummarizeBtn")}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSummarize(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <Send className="h-3 w-3" />
                <span>{t("workersSummarizeAndSend")}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Worker Cards List */}
      <div className="max-h-52 shrink-0 overflow-y-auto p-2">
        {workers.length === 0 ? (
          <div className="p-3 text-center text-xs text-[var(--text-muted)]">
            {t("workersEmpty")}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {workers.map((w) => {
              const isSelected = selectedWorker?.id === w.id;
              const isRunning = w.workerStatus === "running" || runningSessions[w.id] === true;
              const { label, roleBadge } = formatWorkerDisplayName(w);
              return (
                <div
                  key={w.id}
                  className={`flex items-start gap-1.5 rounded-lg border p-2 transition-colors ${
                    isSelected
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                      : "border-[var(--border-subtle)] bg-[var(--ds-tile)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]/50"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedWorkerId(w.id)}
                    onDoubleClick={() => void selectSession(w.id)}
                    className="min-w-0 flex-1 cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className="truncate text-xs font-medium text-[var(--text-primary)]"
                        title={label}
                      >
                        {label}
                      </span>
                      {roleBadge && (
                        <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-muted)]">
                          {roleBadge}
                        </span>
                      )}
                      <WorkerStatusBadge status={w.workerStatus} />
                    </div>
                    {w.workerTask && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-[var(--text-muted)]">
                        {w.workerTask}
                      </p>
                    )}
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {isRunning ? (
                      <button
                        type="button"
                        title={t("workersStop")}
                        onClick={() => void handleStopWorker(w.id)}
                        className="rounded p-1 text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                      >
                        <Square className="h-3 w-3 fill-current" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        title={t("workersRerun")}
                        onClick={() => void handleRerunWorker(w.id)}
                        className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      title={t("workersOpenChat")}
                      onClick={() => void selectSession(w.id)}
                      className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Trajectory Inspector */}
      {selectedWorker && (
        <WorkerLiveInspector
          worker={selectedWorker}
          onOpenChat={(workerId) => void selectSession(workerId)}
        />
      )}
    </div>
  );
}
