import type { ModelOption, Turn } from "@agy-desktop/shared";
import { Check, ChevronDown, History, Link2, RotateCcw, Sparkles, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  calculateCacheHitRate,
  computeTurnTokensPerSecond,
  formatTtftCompact,
} from "../../../lib/contextUsageMetrics.ts";
import { formatDuration } from "../chatPaneUtils.ts";
import { CopyButton } from "./CopyButton.tsx";

export interface TurnMetaFooterProps {
  turn: Turn;
  copyText: string;
  models: ModelOption[];
  currentModelId?: string | null;
  onRegenerate?: (modelId?: string) => void;
  disabledRegenerate?: boolean;
  bookmarked?: boolean;
  onToggleBookmark?: () => void;
  onRewind?: () => void;
  onCopySessionRef?: () => void;
}

export function TurnMetaFooter({
  turn,
  copyText,
  models,
  currentModelId,
  onRegenerate,
  disabledRegenerate,
  bookmarked,
  onToggleBookmark,
  onRewind,
  onCopySessionRef,
}: TurnMetaFooterProps) {
  const { t } = useTranslation();
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const duration = formatDuration(turn.startedAt, turn.endedAt);
  const ttftLabel = formatTtftCompact(turn.ttftMs);
  const tokensPerSec = computeTurnTokensPerSecond(turn);
  const cacheHitPct = calculateCacheHitRate(turn.inputTokens, turn.cachedReadTokens);
  const hasTokens = turn.inputTokens > 0 || turn.outputTokens > 0 || turn.thinkingTokens > 0;

  useEffect(() => {
    if (!modelMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-retry-model-menu]")) return;
      setModelMenuOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setModelMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [modelMenuOpen]);

  return (
    <div
      className={`mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)] transition-opacity duration-150 ${
        modelMenuOpen
          ? "opacity-100"
          : "opacity-70 group-hover:opacity-100 focus-within:opacity-100"
      }`}
    >
      <div className="flex flex-wrap items-center gap-0.5">
        {copyText && <CopyButton text={copyText} />}
        {onRegenerate && (
          <button
            type="button"
            disabled={disabledRegenerate}
            onClick={() => onRegenerate()}
            title={t("regenerateBtn")}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{t("regenerateBtn")}</span>
          </button>
        )}
        {onRegenerate && models.length > 1 && (
          <div className="relative" data-retry-model-menu>
            <button
              type="button"
              disabled={disabledRegenerate}
              onClick={() => setModelMenuOpen((v) => !v)}
              title={t("retryWithModelBtn")}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <Sparkles className="h-3 w-3" />
              <span>{t("retryWithModelBtn")}</span>
              <ChevronDown className="h-2.5 w-2.5" />
            </button>
            {modelMenuOpen && (
              <div
                role="menu"
                className="absolute bottom-full left-0 z-40 mb-1.5 max-h-60 w-56 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {t("retryWithModelTitle")}
                </div>
                {models.map((m) => {
                  const isCurrent = m.id === currentModelId;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setModelMenuOpen(false);
                        onRegenerate(m.id);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)] ${
                        isCurrent
                          ? "font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      <span className="truncate">{m.name}</span>
                      {isCurrent && (
                        <Check className="h-3 w-3 shrink-0 text-[var(--status-running)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {onToggleBookmark && (
          <button
            type="button"
            onClick={onToggleBookmark}
            title={bookmarked ? t("bookmarkRemove") : t("bookmarkAdd")}
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-hover)] ${
              bookmarked
                ? "text-[var(--status-warning)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Star className={`h-3 w-3 ${bookmarked ? "fill-current" : ""}`} />
            <span>{bookmarked ? t("bookmarkedLabel") : t("bookmarkAdd")}</span>
          </button>
        )}
        {onRewind && (
          <button
            type="button"
            disabled={disabledRegenerate}
            onClick={onRewind}
            title={t("rewindBtnTooltip")}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <History className="h-3 w-3" />
            <span>{t("rewindBtn")}</span>
          </button>
        )}
        {onCopySessionRef && (
          <button
            type="button"
            onClick={onCopySessionRef}
            title={t("copyMessageSessionRefTooltip")}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Link2 className="h-3 w-3" />
            <span>{t("copyMessageSessionRef")}</span>
          </button>
        )}
      </div>
      {(duration || ttftLabel || tokensPerSec !== null || hasTokens) && (
        <div className="ml-auto flex flex-wrap items-center gap-2 tabular-nums text-[10.5px] text-[var(--text-muted)]">
          {duration && <span>{duration}</span>}
          {ttftLabel && <span>{t("ttftSummary", { ttft: ttftLabel })}</span>}
          {tokensPerSec !== null && (
            <span className="font-mono">{t("tpsSummary", { tps: tokensPerSec })}</span>
          )}
          {hasTokens && (
            <span className="font-mono">
              {t("tokensSummary", { input: turn.inputTokens, output: turn.outputTokens })}
              {turn.thinkingTokens > 0
                ? ` · ${t("thinkingTokensSummary", { thinking: turn.thinkingTokens })}`
                : ""}
            </span>
          )}
          {cacheHitPct !== null && cacheHitPct > 0 && (
            <span>{t("cacheHitSummary", { pct: cacheHitPct })}</span>
          )}
        </div>
      )}
    </div>
  );
}
