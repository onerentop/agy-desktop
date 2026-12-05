import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Clock,
  FileText,
  Loader2,
  Radio,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { BroadcastReceiptItem, SummaryAction } from "./sessionsHubTypes.ts";

export function BroadcastReceiptStrip({
  lastReceipt,
  receiptSuccessItems,
  receiptRunningCount,
  receiptDoneCount,
  receiptTurnIdMap,
  lastBroadcastPrompt,
  receiptExpanded,
  runningSessions,
  seenRunningReceiptIds,
  summarizing,
  activeSessionId,
  onToggleExpanded,
  onDismiss,
  onInspectSession,
  onCollectSummary,
}: {
  lastReceipt: BroadcastReceiptItem[];
  receiptSuccessItems: BroadcastReceiptItem[];
  receiptRunningCount: number;
  receiptDoneCount: number;
  receiptTurnIdMap: Record<string, string>;
  lastBroadcastPrompt: string | null;
  receiptExpanded: boolean;
  runningSessions: Record<string, boolean>;
  seenRunningReceiptIds: Record<string, true>;
  summarizing: boolean;
  activeSessionId: string | null;
  onToggleExpanded: () => void;
  onDismiss: () => void;
  onInspectSession: (sessionId: string) => void;
  onCollectSummary: (
    action: SummaryAction,
    sourceIds: string[],
    turnIdBySession?: Record<string, string>,
    promptContext?: string | null,
  ) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[11px]">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
        <button
          type="button"
          onClick={onToggleExpanded}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <Radio className="h-3 w-3 shrink-0 text-[var(--status-approval)]" />
          <span className="font-medium text-[var(--status-approval)]">
            {t("sessionsHubBroadcastReceiptTitle")}
          </span>
          {receiptSuccessItems.length > 0 && (
            <span className="truncate text-[10px] text-[var(--text-muted)]">
              {t("sessionsHubSummarizeProgress", {
                done: receiptDoneCount,
                total: receiptSuccessItems.length,
                running: receiptRunningCount,
              })}
            </span>
          )}
          {receiptExpanded ? (
            <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
          )}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {receiptExpanded && (
        <div className="border-t border-[var(--status-approval-border)] px-2.5 py-2">
          <div className="flex flex-col gap-1">
            {lastReceipt.map((item) => {
              const isNowRunning = runningSessions[item.sessionId] === true;
              return (
                <button
                  key={item.sessionId}
                  type="button"
                  onClick={() => onInspectSession(item.sessionId)}
                  className="flex items-center justify-between gap-2 rounded-md bg-[var(--bg-surface)]/80 px-2 py-1 text-left hover:bg-[var(--bg-hover)]"
                >
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    {item.title ?? item.sessionId.slice(0, 12)}
                  </span>
                  {item.ok ? (
                    isNowRunning ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--status-running)]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>{t("sessionsHubRunning")}</span>
                      </span>
                    ) : item.queued && !seenRunningReceiptIds[item.sessionId] ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--status-warning)]">
                        <Clock className="h-3 w-3" />
                        <span>{t("sessionsHubBroadcastStatusQueued")}</span>
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--status-success)]">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>{t("sessionsHubBroadcastStatusSent")}</span>
                      </span>
                    )
                  ) : (
                    <span
                      title={item.error}
                      className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--status-error)]"
                    >
                      <XCircle className="h-3 w-3" />
                      <span className="max-w-[110px] truncate">
                        {item.error || t("sessionsHubBroadcastStatusFailed")}
                      </span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {receiptSuccessItems.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--status-approval-border)] pt-2">
              <button
                type="button"
                disabled={summarizing || !activeSessionId}
                title={t("sessionsHubSummarizeAiTooltip")}
                onClick={() =>
                  onCollectSummary(
                    "synthesize_with_ai",
                    receiptSuccessItems.map((i) => i.sessionId),
                    receiptTurnIdMap,
                    lastBroadcastPrompt,
                  )
                }
                className="inline-flex items-center gap-1 rounded-md bg-[var(--status-approval)] px-2 py-1 text-[10.5px] font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                {summarizing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                <span>{t("sessionsHubSummarizeAiBtn")}</span>
              </button>
              <button
                type="button"
                disabled={summarizing || !activeSessionId}
                title={t("sessionsHubSummarizeRecordTooltip")}
                onClick={() =>
                  onCollectSummary(
                    "insert_record",
                    receiptSuccessItems.map((i) => i.sessionId),
                    receiptTurnIdMap,
                    lastBroadcastPrompt,
                  )
                }
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <FileText className="h-3 w-3" />
                <span>{t("sessionsHubSummarizeRecordBtn")}</span>
              </button>
              <button
                type="button"
                disabled={summarizing}
                onClick={() =>
                  onCollectSummary(
                    "preview",
                    receiptSuccessItems.map((i) => i.sessionId),
                    receiptTurnIdMap,
                    lastBroadcastPrompt,
                  )
                }
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <ClipboardCopy className="h-3 w-3" />
                <span>{t("sessionsHubSummarizeCopyBtn")}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
