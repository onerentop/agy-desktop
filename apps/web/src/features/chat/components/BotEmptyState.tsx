import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_DISPOSITION,
  getBotStarterPrompts,
  type LongTermMemoryConfig,
  type MemoryBotProfile,
  resolveBotBankId,
} from "@agy-desktop/shared";
import { AlertTriangle, Bot, Brain, SlidersHorizontal, Sparkles } from "lucide-react";
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";

export interface BotEmptyStateProps {
  bot: MemoryBotProfile;
  ltmConfig: LongTermMemoryConfig | undefined;
  memoryPaused: boolean;
  needsSetupBanner: boolean;
  onPickStarter: (prompt: string) => void;
  onOpenBotMemory: () => void;
  onOpenBotSettings: () => void;
  onOpenAuthSettings: () => void;
}

export const BotEmptyState = memo(function BotEmptyState({
  bot,
  ltmConfig,
  memoryPaused,
  needsSetupBanner,
  onPickStarter,
  onOpenBotMemory,
  onOpenBotSettings,
  onOpenAuthSettings,
}: BotEmptyStateProps) {
  const { t, i18n } = useTranslation();
  const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
  const globalReady = Boolean(
    cfg.enabled && cfg.provider === "hindsight" && cfg.baseUrl.trim().length > 0,
  );
  const memoryActive = globalReady && bot.memoryEnabled && !memoryPaused;
  const bankId = resolveBotBankId(bot, cfg.bankPrefix || "agy");
  const disp = bot.disposition ?? DEFAULT_MEMORY_BOT_DISPOSITION;

  const starters = useMemo(
    () => getBotStarterPrompts(bot, i18n.resolvedLanguage ?? i18n.language),
    [bot, i18n.resolvedLanguage, i18n.language],
  );

  const memoryLabel = memoryPaused
    ? t("ltmBotEmptyMemoryPaused")
    : memoryActive
      ? t("ltmBotEmptyMemoryOn")
      : t("ltmBotEmptyMemoryOff");

  return (
    <div className="mx-auto flex min-h-[48vh] w-full max-w-xl flex-col items-center justify-center py-10 text-center">
      {/* Persona Identity Avatar */}
      <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)] shadow-2xs">
        <Bot className="h-6 w-6" />
        {memoryActive && (
          <span
            title={t("ltmMemoryActiveDot")}
            aria-hidden="true"
            className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--status-success)]"
          />
        )}
      </div>

      {/* Name & Description */}
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
        {bot.name}
      </h1>
      {bot.description.trim() && (
        <p className="mt-2 max-w-md text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {bot.description.trim()}
        </p>
      )}

      {/* Context Pills: Memory Bank Status + Disposition */}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={onOpenBotMemory}
          title={t("ltmOpenBotMemoryTitle", { name: bot.name })}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors ${
            memoryActive
              ? "border-[var(--status-success)]/35 bg-[var(--status-success-soft)] text-[var(--status-success)] hover:border-[var(--status-success)]/60"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Brain className="h-3.5 w-3.5 shrink-0" />
          <span>{memoryLabel}</span>
          <span className="font-mono text-[10.5px] opacity-80">· {bankId}</span>
        </button>

        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-muted)]">
          {t("ltmBotEmptyDispFormat", {
            s: disp.skepticism,
            l: disp.literalism,
            e: disp.empathy,
          })}
        </span>
      </div>

      {/* Role-Specific Starter Prompts (click populates composer for editing) */}
      <div className="mt-6 w-full text-left">
        <div className="mb-2 flex items-center justify-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
          <Sparkles className="h-3 w-3 text-[var(--status-accent)]" />
          <span>{t("ltmBotEmptyStartersTitle")}</span>
        </div>
        <div
          className={`grid gap-2 ${
            starters.length === 1
              ? "grid-cols-1"
              : starters.length === 2
                ? "grid-cols-1 sm:grid-cols-2"
                : "grid-cols-1 sm:grid-cols-3"
          }`}
        >
          {starters.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onPickStarter(prompt)}
              className="group flex h-full flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-left text-[12px] leading-snug text-[var(--text-secondary)] shadow-2xs transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <span className="line-clamp-3">{prompt}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Direct Action Links */}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={onOpenBotMemory}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Brain className="h-3.5 w-3.5" />
          <span>{t("ltmBotEmptyManageMemory")}</span>
        </button>
        <button
          type="button"
          onClick={onOpenBotSettings}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>{t("ltmBotEmptyEditPersona")}</span>
        </button>
      </div>

      {needsSetupBanner && (
        <div className="mt-6 flex max-w-lg items-center justify-between gap-3 rounded-xl border border-[var(--status-warning)]/35 bg-[var(--bg-surface)]/90 px-4 py-2.5 text-left text-xs shadow-xs">
          <div className="flex items-center gap-2 text-[var(--text-secondary)]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <span>{t("heroSetupBanner")}</span>
          </div>
          <button
            type="button"
            onClick={onOpenAuthSettings}
            className="shrink-0 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
          >
            {t("heroOpenAuthSettings")}
          </button>
        </div>
      )}
    </div>
  );
});
