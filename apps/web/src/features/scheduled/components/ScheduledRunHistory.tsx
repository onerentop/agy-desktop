import type { ScheduledRun, TranscriptBlock } from "@agy-desktop/shared";
import { ChevronDown, ChevronRight, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { MarkdownRenderer } from "../../../components/MarkdownRenderer.tsx";
import { RunStatusBadge } from "./ScheduledShared.tsx";
import { formatAbsoluteTime, formatDurationMs } from "./scheduledUtils.ts";

function InlineRunTranscript({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const [blocks, setBlocks] = useState<TranscriptBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void window.agyDesktop.sessions
      .getTranscript(sessionId)
      .then((res) => {
        if (active) setBlocks(res.blocks);
      })
      .catch((err) => {
        if (active) {
          setBlocks([]);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-3 text-xs text-[var(--text-muted)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{t("schedTranscriptLoading")}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mt-2 rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-2.5 py-1.5 text-xs text-[var(--status-error)]">
        {error}
      </div>
    );
  }

  if (blocks.length === 0) {
    return <div className="py-2 text-xs text-[var(--text-muted)]">{t("schedTranscriptEmpty")}</div>;
  }

  return (
    <div className="mt-2 flex max-h-80 flex-col gap-2 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
      {blocks.map((block) => {
        const payload = block.payload as Record<string, unknown>;
        if (block.role === "user" && block.kind === "text") {
          return (
            <div
              key={block.id}
              className="self-end rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5 text-xs whitespace-pre-wrap text-[var(--text-primary)]"
            >
              {String(payload.text ?? "")}
            </div>
          );
        }
        if (block.kind === "text") {
          const isError = Boolean(payload.isError);
          if (isError) {
            return (
              <div
                key={block.id}
                className="rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1.5 text-xs text-[var(--status-error)]"
              >
                {String(payload.text ?? "")}
              </div>
            );
          }
          return (
            <div key={block.id} className="text-xs">
              <MarkdownRenderer content={String(payload.text ?? "")} />
            </div>
          );
        }
        if (block.kind === "tool_call") {
          return (
            <div
              key={block.id}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)]"
            >
              [{String(payload.status ?? "done")}] {String(payload.title ?? "Tool")}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

export interface ScheduledRunHistoryProps {
  taskId: string;
  runs: ScheduledRun[];
  onRefresh: () => void;
  onOpenConversation: (taskId: string, sessionId: string) => void;
}

export function ScheduledRunHistory({
  taskId,
  runs,
  onRefresh,
  onOpenConversation,
}: ScheduledRunHistoryProps) {
  const { t } = useTranslation();
  const [expandedRunIds, setExpandedRunIds] = useState<Record<string, boolean>>({});

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-[var(--text-primary)]">
          {t("schedRunHistory")} ({runs.length})
        </h3>
        <button
          type="button"
          onClick={onRefresh}
          className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {runs.length === 0 ? (
        <div className="py-4 text-center text-xs text-[var(--text-muted)]">{t("schedNoRuns")}</div>
      ) : (
        <div className="flex flex-col gap-2">
          {runs.map((run) => {
            const isExpanded = Boolean(expandedRunIds[run.id]);
            return (
              <div
                key={run.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <RunStatusBadge status={run.status} />
                    <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
                      {run.triggerKind === "manual"
                        ? t("schedTriggerManual")
                        : t("schedTriggerSchedule")}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {formatAbsoluteTime(run.startedAt)}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                      {formatDurationMs(run.startedAt, run.endedAt)}
                    </span>
                  </div>

                  {run.sessionId && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedRunIds((prev) => ({
                            ...prev,
                            [run.id]: !prev[run.id],
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                        <span>
                          {isExpanded ? t("schedHideTranscript") : t("schedViewTranscript")}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (run.sessionId) {
                            onOpenConversation(taskId, run.sessionId);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>{t("schedOpenConversation")}</span>
                      </button>
                    </div>
                  )}
                </div>

                {(run.errorCode || run.errorMessage) && (
                  <div className="mt-2 rounded-md border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-2.5 py-1.5 text-[11.5px] text-[var(--status-error)]">
                    {run.errorCode && (
                      <span className="mr-1.5 font-mono font-semibold">[{run.errorCode}]</span>
                    )}
                    <span>{run.errorMessage}</span>
                  </div>
                )}

                {isExpanded && run.sessionId && <InlineRunTranscript sessionId={run.sessionId} />}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
