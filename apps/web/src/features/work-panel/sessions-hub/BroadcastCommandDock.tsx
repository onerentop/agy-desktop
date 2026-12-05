import type { Session } from "@agy-desktop/shared";
import { BellRing, Loader2, Radio, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

export function BroadcastCommandDock({
  liveCheckedSessions,
  activeSessionId,
  dispatchText,
  sending,
  summarizing,
  includeCurrentContext,
  notifyWhenIdle,
  notifyMode,
  dispatchModeLabel,
  onChangeDispatchText,
  onClearSelection,
  onBroadcastDispatch,
  onSummarizeChecked,
  onToggleIncludeContext,
  onToggleNotifyWhenIdle,
  onToggleNotifyMode,
  onCycleDispatchMode,
}: {
  liveCheckedSessions: Session[];
  activeSessionId: string | null;
  dispatchText: string;
  sending: boolean;
  summarizing: boolean;
  includeCurrentContext: boolean;
  notifyWhenIdle: boolean;
  notifyMode: "all" | "each";
  dispatchModeLabel: string;
  onChangeDispatchText: (next: string) => void;
  onClearSelection: () => void;
  onBroadcastDispatch: () => void;
  onSummarizeChecked: () => void;
  onToggleIncludeContext: () => void;
  onToggleNotifyWhenIdle: () => void;
  onToggleNotifyMode: () => void;
  onCycleDispatchMode: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="shrink-0 p-2 pt-0">
      <div className="rounded-xl border border-[var(--status-approval-border)] bg-[var(--bg-sidebar)] p-2.5 shadow-lg">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-medium text-[var(--status-approval)]">
            <Radio className="h-3 w-3 shrink-0" />
            <span>{t("sessionsHubSelectedCount", { count: liveCheckedSessions.length })}</span>
          </span>
          <div className="flex items-center gap-1">
            {liveCheckedSessions.length >= 2 && (
              <button
                type="button"
                disabled={summarizing || !activeSessionId}
                title={t("sessionsHubSummarizeAiTooltip")}
                onClick={onSummarizeChecked}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/20 disabled:opacity-40"
              >
                <Sparkles className="h-2.5 w-2.5" />
                <span>{t("sessionsHubSummarizeAiBtn")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClearSelection}
              className="rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {t("sessionsHubClearSelection")}
            </button>
          </div>
        </div>

        <div className="flex items-end gap-1.5">
          <textarea
            rows={2}
            value={dispatchText}
            onChange={(e) => onChangeDispatchText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                onBroadcastDispatch();
              }
            }}
            placeholder={t("sessionsHubBroadcastPlaceholder")}
            className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--status-approval-border)]"
          />
          <button
            type="button"
            disabled={sending || !dispatchText.trim()}
            onClick={onBroadcastDispatch}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--status-approval)] px-2.5 text-[11.5px] font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            {sending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Radio className="h-3.5 w-3.5" />
            )}
            <span>{t("sessionsHubBroadcastSend", { count: liveCheckedSessions.length })}</span>
          </button>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
          {activeSessionId && (
            <>
              <button
                type="button"
                onClick={onToggleIncludeContext}
                className={`rounded-md border px-1.5 py-0.5 transition-colors ${
                  includeCurrentContext
                    ? "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[var(--status-approval)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                }`}
              >
                {t("sessionsHubContextShort")}
              </button>
              <button
                type="button"
                onClick={onToggleNotifyWhenIdle}
                className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 transition-colors ${
                  notifyWhenIdle
                    ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                }`}
              >
                <BellRing className="h-2.5 w-2.5" />
                <span>{t("sessionsHubNotifyShort")}</span>
              </button>
              {notifyWhenIdle && liveCheckedSessions.length > 1 && (
                <button
                  type="button"
                  onClick={onToggleNotifyMode}
                  className="rounded-md border border-[var(--status-success-border)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--status-success)] hover:bg-[var(--status-success-soft)]"
                >
                  {notifyMode === "all"
                    ? t("sessionsHubNotifyAllShort")
                    : t("sessionsHubNotifyEachShort")}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={onCycleDispatchMode}
            className="ml-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {dispatchModeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
