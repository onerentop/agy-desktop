import type {
  WorkspaceCheckDescriptor,
  WorkspaceCheckRunItem,
  WorkspaceChecksRunResult,
} from "@agy-desktop/shared";
import { CheckCircle2, Loader2, Play, Send, ShieldCheck, Square, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { buildCheckFailureFixPrompt, formatDurationMs } from "./gitDeliveryUtils.ts";

/**
 * Compact pre-merge quality checks strip reusable in both GitDeliveryView and WorktreeMergeModal.
 */
export function MergeReadinessChecksStrip({
  projectPath,
  onFixWithAgent,
  compact = false,
}: {
  projectPath: string;
  onFixWithAgent?: (prompt: string) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);

  const [checks, setChecks] = useState<WorkspaceCheckDescriptor[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<WorkspaceChecksRunResult | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const projectPathRef = useRef(projectPath);
  const detectSeqRef = useRef(0);
  const runSeqRef = useRef(0);
  projectPathRef.current = projectPath;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadChecks = useCallback(async () => {
    const seq = ++detectSeqRef.current;
    // Invalidate any in-flight check runs from the previous workspace
    runSeqRef.current += 1;
    const targetProj = projectPath;
    setRunning(false);
    setDetecting(true);
    setRunResult(null);
    setExpandedId(null);
    try {
      const list = await window.agyDesktop.gitDelivery.detectChecks(targetProj);
      if (
        !mountedRef.current ||
        seq !== detectSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setChecks(list);
    } catch {
      if (
        !mountedRef.current ||
        seq !== detectSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setChecks([]);
    } finally {
      if (
        mountedRef.current &&
        seq === detectSeqRef.current &&
        projectPathRef.current === targetProj
      ) {
        setDetecting(false);
      }
    }
  }, [projectPath]);

  useEffect(() => {
    void loadChecks();
  }, [loadChecks]);

  const handleRunChecks = async (checkIds?: string[]) => {
    if (running || checks.length === 0) return;
    const seq = ++runSeqRef.current;
    const targetProj = projectPath;
    setRunning(true);
    try {
      const res = await window.agyDesktop.gitDelivery.runChecks(targetProj, checkIds ?? null);
      if (
        !mountedRef.current ||
        seq !== runSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      setRunResult((prev) => {
        if (!checkIds || !prev) return res;
        const map = new Map(prev.results.map((r) => [r.id, r]));
        for (const item of res.results) {
          map.set(item.id, item);
        }
        const merged = checks
          .map((c) => map.get(c.id))
          .filter((x): x is WorkspaceCheckRunItem => Boolean(x));
        return {
          projectPath: res.projectPath,
          allPassed: merged.length > 0 && merged.every((r) => r.status === "pass"),
          results: merged,
        };
      });
      if (res.allPassed) {
        showToast(t("gitChecksAllPassedToast"), "success");
      } else {
        showToast(t("gitChecksSomeFailedToast"), "error");
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        seq !== runSeqRef.current ||
        projectPathRef.current !== targetProj
      ) {
        return;
      }
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (
        mountedRef.current &&
        seq === runSeqRef.current &&
        projectPathRef.current === targetProj
      ) {
        setRunning(false);
      }
    }
  };

  const handleCancel = async () => {
    try {
      await window.agyDesktop.gitDelivery.cancelChecks(projectPath);
    } catch {
      // ignore cancel errors
    }
  };

  const resultById = useMemo(() => {
    const map = new Map<string, WorkspaceCheckRunItem>();
    for (const r of runResult?.results ?? []) {
      map.set(r.id, r);
    }
    return map;
  }, [runResult]);

  const failedItems = useMemo(
    () => (runResult?.results ?? []).filter((r) => r.status !== "pass"),
    [runResult],
  );

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <span>{t("gitChecksTitle")}</span>
          {runResult && (
            <span
              className={`rounded-full px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${
                runResult.allPassed
                  ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                  : "bg-[var(--status-error)]/15 text-[var(--status-error)]"
              }`}
            >
              {runResult.allPassed ? t("gitChecksPassBadge") : t("gitChecksFailBadge")}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {running ? (
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2 py-1 text-[10.5px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/15"
            >
              <Square className="h-3 w-3" />
              <span>{t("stop")}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={detecting || checks.length === 0}
              onClick={() => void handleRunChecks()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
            >
              <Play className="h-3 w-3" />
              <span>{t("gitChecksRunAllBtn")}</span>
            </button>
          )}
        </div>
      </div>

      {detecting ? (
        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>{t("loading")}</span>
        </div>
      ) : checks.length === 0 ? (
        <div className="mt-2 text-[11px] text-[var(--text-muted)]">
          {t("gitChecksNoneDetected")}
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-1.5">
          {checks.map((chk) => {
            const res = resultById.get(chk.id);
            const isExpanded = expandedId === chk.id;
            return (
              <div
                key={chk.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => res && setExpandedId(isExpanded ? null : chk.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {running && !res ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
                    ) : res?.status === "pass" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                    ) : res ? (
                      <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--border-strong)]" />
                    )}
                    <span className="font-medium text-[var(--text-primary)]">{chk.label}</span>
                    <code className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {chk.commandPreview}
                    </code>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {res && (
                      <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                        {formatDurationMs(res.durationMs)}
                      </span>
                    )}
                    {!compact && !running && (
                      <button
                        type="button"
                        onClick={() => void handleRunChecks([chk.id])}
                        title={t("gitChecksRunSingle")}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Play className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                {res && isExpanded && res.output && (
                  <pre className="selectable-content mt-2 max-h-40 overflow-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--text-secondary)]">
                    {res.output}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}

      {failedItems.length > 0 && onFixWithAgent && (
        <div className="mt-2.5 flex justify-end">
          <button
            type="button"
            onClick={() => onFixWithAgent(buildCheckFailureFixPrompt(failedItems))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/15"
          >
            <Send className="h-3 w-3" />
            <span>{t("gitChecksSendFixBtn")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
