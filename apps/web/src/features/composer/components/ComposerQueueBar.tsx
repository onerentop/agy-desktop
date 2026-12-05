import type { QueuedPromptItem } from "@agy-desktop/shared";
import { X, Zap } from "lucide-react";
import { memo } from "react";
import { useTranslation } from "react-i18next";

export interface ComposerQueueBarProps {
  followUpSuggestions: string[];
  queuedPrompts: QueuedPromptItem[];
  steeringQueueId: string | null;
  lockedByPendingPlan: boolean;
  onSelectFollowUp: (suggestion: string) => void;
  onSteerQueued: (itemId: string) => void;
  onRemoveQueued: (itemId: string) => void;
}

export const ComposerQueueBar = memo(function ComposerQueueBar({
  followUpSuggestions,
  queuedPrompts,
  steeringQueueId,
  lockedByPendingPlan,
  onSelectFollowUp,
  onSteerQueued,
  onRemoveQueued,
}: ComposerQueueBarProps) {
  const { t } = useTranslation();

  return (
    <>
      {/* Smart Follow-up Suggestions */}
      {followUpSuggestions.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
            {t("followUpLabel")}:
          </span>
          {followUpSuggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onSelectFollowUp(suggestion)}
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {suggestion}
            </button>
          ))}
        </div>
      )}

      {/* Queued Prompts Bar */}
      {queuedPrompts.length > 0 && (
        <div className="mb-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/95 px-3 py-2 text-xs shadow-xs backdrop-blur-sm">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--prism-1)]" />
              <span>{t("queuedPromptsTitle", { count: queuedPrompts.length })}</span>
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">{t("steerHint")}</span>
          </div>
          <div className="flex flex-col gap-1">
            {queuedPrompts.map((item) => {
              const isSteeringThis = steeringQueueId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--bg-surface)] px-2.5 py-1.5 transition-colors hover:border-[var(--border-strong)]"
                >
                  <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                    {item.text || `[${item.attachments.length} attachment(s)]`}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={isSteeringThis || lockedByPendingPlan}
                      title={t("steerQueuedNow")}
                      onClick={() => onSteerQueued(item.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)] transition-colors hover:bg-[var(--status-warning)]/20 disabled:opacity-40"
                    >
                      <Zap className="h-2.5 w-2.5" />
                      <span>{t("steerSend")}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSteeringThis}
                      title={t("removeFromQueue")}
                      aria-label={t("removeFromQueue")}
                      onClick={() => onRemoveQueued(item.id)}
                      className="shrink-0 rounded-md p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] disabled:opacity-40"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
});
