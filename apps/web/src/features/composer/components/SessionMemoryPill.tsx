import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  resolveBotBankId,
  resolveProjectBankId,
  type Session,
} from "@agy-desktop/shared";
import { Bot, Brain, EyeOff } from "lucide-react";
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

interface SessionMemoryPillProps {
  session: Session;
  disabled?: boolean;
}

/**
 * Compact composer pill showing L3 Long-Term Memory status for the active session
 * (Bot bank or Project bank) and allowing one-click incognito / pause toggling.
 */
export const SessionMemoryPill = memo(function SessionMemoryPill({
  session,
  disabled,
}: SessionMemoryPillProps) {
  const { t } = useTranslation();
  const ltmConfig = useAppStore((s) => s.config.longTermMemory);
  const allProjects = useAppStore((s) => s.allProjects);
  const updateSession = useAppStore((s) => s.updateSession);

  const info = useMemo(() => {
    const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    if (!cfg.enabled || cfg.provider !== "hindsight" || !cfg.baseUrl.trim()) {
      return null;
    }
    const prefix = cfg.bankPrefix || "agy";

    if (session.botId) {
      const bot = cfg.bots.find((b) => b.id === session.botId) ?? {
        ...DEFAULT_MEMORY_BOT_PROFILE,
        id: session.botId,
        name: session.botId,
      };
      if (!bot.memoryEnabled) return null;
      return {
        scope: "bot" as const,
        label: bot.name,
        bankId: resolveBotBankId(bot, prefix),
        paused: Boolean(session.memoryPaused),
      };
    }

    if (session.projectId) {
      const proj = allProjects.find((p) => p.id === session.projectId);
      if (!proj?.longTermMemoryEnabled) return null;
      return {
        scope: "project" as const,
        label: t("ltmPillProject"),
        bankId: resolveProjectBankId(proj, prefix),
        paused: Boolean(session.memoryPaused),
      };
    }

    return null;
  }, [ltmConfig, allProjects, session.botId, session.projectId, session.memoryPaused, t]);

  if (!info) return null;

  const title = info.paused
    ? t("ltmPillPausedHint", { bank: info.bankId })
    : t("ltmPillActiveHint", { bank: info.bankId });

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        void updateSession({
          id: session.id,
          memoryPaused: !info.paused,
        });
      }}
      title={title}
      aria-pressed={!info.paused}
      className={`inline-flex h-6 max-w-[132px] shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors disabled:opacity-40 ${
        info.paused
          ? "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
          : "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)] hover:opacity-90"
      }`}
    >
      {info.paused ? (
        <EyeOff className="h-3 w-3 shrink-0" />
      ) : info.scope === "bot" ? (
        <Bot className="h-3 w-3 shrink-0" />
      ) : (
        <Brain className="h-3 w-3 shrink-0" />
      )}
      <span className="truncate">{info.paused ? t("ltmPillPaused") : info.label}</span>
    </button>
  );
});
