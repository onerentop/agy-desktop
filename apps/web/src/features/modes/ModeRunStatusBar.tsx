import type { ModeRun } from "@agy-desktop/shared";
import { CheckCircle2, Clock, Pause, Play, SlidersHorizontal, Square, X, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  if (min === 0) return `${rem}s`;
  return `${min}m ${rem}s`;
}

/**
 * Rust `modeRun.get` already hydrates `elapsedMs` up to fetch time via `hydrate_mode_run_elapsed`.
 * Only add the local tick delta since the latest `modeRun` snapshot arrived (`syncedAt`) to avoid double-counting.
 */
export function computeDisplayModeRunElapsedMs(
  modeRun: Pick<ModeRun, "state" | "elapsedMs">,
  syncedAtMs: number,
  nowMs: number,
): number {
  if (modeRun.state === "running") {
    return modeRun.elapsedMs + Math.max(0, nowMs - syncedAtMs);
  }
  return modeRun.elapsedMs;
}

export function ModeRunStatusBar({ sessionId }: { sessionId: string }) {
  const { t, i18n } = useTranslation();
  const modeRun = useAppStore((s) => s.modeRunBySession[sessionId] ?? null);
  const isSessionRunning = useAppStore((s) => s.runningSessions[sessionId] === true);
  const refreshModeRun = useAppStore((s) => s.refreshModeRun);
  const showToast = useAppStore((s) => s.showToast);

  const [syncedAt, setSyncedAt] = useState(() => Date.now());
  const [tickNow, setTickNow] = useState(() => Date.now());
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [maxTurnsDraft, setMaxTurnsDraft] = useState("12");
  const [maxTokensDraft, setMaxTokensDraft] = useState("250000");
  const [busy, setBusy] = useState(false);
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);

  const isActivelyRunning = modeRun?.state === "running" && isSessionRunning;

  useEffect(() => {
    if (!modeRun) return;
    const now = Date.now();
    setSyncedAt(now);
    setTickNow(now);
    setMaxTurnsDraft(String(modeRun.maxTurns));
    setMaxTokensDraft(String(modeRun.maxTokens));
  }, [modeRun]);

  useEffect(() => {
    if (!isActivelyRunning) return;
    const id = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isActivelyRunning]);

  useEffect(() => {
    if (!budgetOpen) return;
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-mode-budget-popover]")) return;
      setBudgetOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setBudgetOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [budgetOpen]);

  if (!modeRun) return null;

  const isTerminal =
    modeRun.state === "completed" || modeRun.state === "stopped" || modeRun.state === "failed";
  if (isTerminal && dismissedRunId === modeRun.id) return null;

  const displayState: ModeRun["state"] =
    modeRun.state === "running" && !isSessionRunning
      ? "waiting_user"
      : modeRun.state === "paused" && modeRun.waitReason === "waiting_user"
        ? "waiting_user"
        : modeRun.state;

  const liveElapsed = computeDisplayModeRunElapsedMs(
    { state: isActivelyRunning ? "running" : "paused", elapsedMs: modeRun.elapsedMs },
    syncedAt,
    tickNow,
  );

  const stateLabelMap: Record<ModeRun["state"], string> = {
    running: t("modeRunActive"),
    paused: t("modeRunPaused"),
    waiting_user: t("modeRunWaiting"),
    budget_exhausted: t("modeRunBudgetExhausted"),
    completed: t("modeRunCompleted"),
    stopped: t("modeRunStopped"),
    failed: t("modeRunFailed"),
  };

  const stateColorMap: Record<ModeRun["state"], string> = {
    running: "bg-[var(--status-running)]/15 text-[var(--status-running)]",
    paused: "bg-[var(--status-warning)]/15 text-[var(--status-warning)]",
    waiting_user: "bg-[var(--status-approval)]/15 text-[var(--status-approval)]",
    budget_exhausted: "bg-[var(--status-error)]/15 text-[var(--status-error)]",
    completed: "bg-[var(--status-success)]/15 text-[var(--status-success)]",
    stopped: "bg-[var(--ds-tile)] text-[var(--text-muted)]",
    failed: "bg-[var(--status-error)]/15 text-[var(--status-error)]",
  };

  const runAction = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await refreshModeRun(sessionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/80 px-4 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ds-tile)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--text-primary)]">
            <Zap className="h-3 w-3 text-[var(--status-running)]" />
            <span>{modeRun.modeId}</span>
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${stateColorMap[displayState]}`}
          >
            {stateLabelMap[displayState]}
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            {t("modeRunStage")}:{" "}
            <strong className="font-mono text-[var(--text-secondary)]">{modeRun.stageId}</strong>
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-secondary)]">
            <Clock className="h-3 w-3 opacity-70" />
            {formatElapsed(liveElapsed)}
          </span>
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
            {t("modeRunRounds")}: {modeRun.roundsCompleted}/{modeRun.maxTurns}
          </span>
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
            {t("modeRunTokens")}: {modeRun.tokensUsed.toLocaleString()}/
            {modeRun.maxTokens.toLocaleString()}
          </span>
        </div>

        <div className="relative flex flex-wrap items-center gap-1.5" data-mode-budget-popover>
          {displayState === "running" && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(() => window.agyDesktop.modeRun.pause(modeRun.id, "user_pause"))
              }
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <Pause className="h-3 w-3" />
              <span>{t("modeRunPause")}</span>
            </button>
          )}
          {(displayState === "paused" || displayState === "waiting_user") && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  await window.agyDesktop.modeRun.resume(modeRun.id);
                  if (!isSessionRunning) {
                    const resumePrompt = i18n.language.startsWith("zh")
                      ? "请从暂停的位置继续推进当前目标。"
                      : "Continue executing the current goal from where we paused.";
                    try {
                      await window.agyDesktop.agent.sendPrompt({
                        sessionId,
                        text: resumePrompt,
                      });
                    } catch (err) {
                      await window.agyDesktop.modeRun
                        .pause(modeRun.id, "waiting_user")
                        .catch(() => {});
                      throw err;
                    }
                  }
                })
              }
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Play className="h-3 w-3" />
              <span>{t("modeRunResume")}</span>
            </button>
          )}
          {!isTerminal && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setBudgetOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>{t("modeRunEditBudget")}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(() =>
                    window.agyDesktop.modeRun.finish(modeRun.id, {
                      summary: `Completed after ${modeRun.roundsCompleted} round(s), ${modeRun.tokensUsed.toLocaleString()} tokens.`,
                      roundsCompleted: modeRun.roundsCompleted,
                      tokensUsed: modeRun.tokensUsed,
                    }),
                  )
                }
                className="inline-flex items-center gap-1 rounded-md border border-[var(--status-success)]/40 px-2 py-1 text-[11px] text-[var(--status-success)] hover:bg-[var(--status-success)]/10 disabled:opacity-40"
              >
                <CheckCircle2 className="h-3 w-3" />
                <span>{t("modeRunCompleteBtn")}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => window.agyDesktop.modeRun.stop(modeRun.id))}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/40 px-2 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-40"
              >
                <Square className="h-3 w-3" />
                <span>{t("modeRunStop")}</span>
              </button>
            </>
          )}
          {isTerminal && (
            <button
              type="button"
              title={t("close")}
              aria-label={t("close")}
              onClick={() => setDismissedRunId(modeRun.id)}
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}

          {budgetOpen && (
            <div className="absolute top-full right-0 z-40 mt-1.5 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-3 shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
              <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                {t("modeRunEditBudget")}
              </div>
              <div className="flex flex-col gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
                  <span>{t("modesMaxTurnsLabel")}</span>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={maxTurnsDraft}
                    onChange={(e) => setMaxTurnsDraft(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
                  <span>{t("modesMaxTokensLabel")}</span>
                  <input
                    type="number"
                    min={1000}
                    max={10000000}
                    step={10000}
                    value={maxTokensDraft}
                    onChange={(e) => setMaxTokensDraft(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none"
                  />
                </label>
                <div className="mt-1 flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBudgetOpen(false)}
                    className="rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const turnsVal = Number.parseInt(maxTurnsDraft, 10);
                      const tokensVal = Number.parseInt(maxTokensDraft, 10);
                      void runAction(async () => {
                        await window.agyDesktop.modeRun.updateBudget({
                          id: modeRun.id,
                          maxTurns: Number.isFinite(turnsVal) ? turnsVal : undefined,
                          maxTokens: Number.isFinite(tokensVal) ? tokensVal : undefined,
                        });
                        setBudgetOpen(false);
                        showToast(t("modeRunBudgetUpdated"), "success");
                      });
                    }}
                    className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                  >
                    {t("modeRunSaveBudget")}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {modeRun.state === "completed" && modeRun.completionReport && (
        <div className="mt-2 rounded-lg border border-[var(--status-success)]/30 bg-[var(--status-success)]/10 px-3 py-1.5 text-[11.5px] text-[var(--text-primary)]">
          <span className="mr-1.5 font-semibold text-[var(--status-success)]">
            {t("modeRunReportTitle")}:
          </span>
          <span>
            {typeof modeRun.completionReport.summary === "string"
              ? modeRun.completionReport.summary
              : JSON.stringify(modeRun.completionReport)}
          </span>
        </div>
      )}
    </div>
  );
}
