import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_DISPOSITION,
  getBotStarterPrompts,
  type LongTermMemoryConfig,
  type MemoryBotProfile,
  resolveBotBankId,
} from "@agy-desktop/shared";
import { Bot, Brain, SlidersHorizontal, Sparkles } from "lucide-react";
import { memo, useMemo } from "react";

export interface MobileBotEmptyStateProps {
  bot: MemoryBotProfile;
  ltmConfig: LongTermMemoryConfig | null;
  memoryPaused: boolean;
  onPickStarter: (prompt: string) => void;
  onOpenBotMemory: () => void;
  onOpenBotProfile: () => void;
}

export const MobileBotEmptyState = memo(function MobileBotEmptyState({
  bot,
  ltmConfig,
  memoryPaused,
  onPickStarter,
  onOpenBotMemory,
  onOpenBotProfile,
}: MobileBotEmptyStateProps) {
  const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
  const globalReady = Boolean(
    cfg.enabled && cfg.provider === "hindsight" && cfg.baseUrl.trim().length > 0,
  );
  const memoryActive = globalReady && bot.memoryEnabled && !memoryPaused;
  const bankId = resolveBotBankId(bot, cfg.bankPrefix || "agy");
  const disp = bot.disposition ?? DEFAULT_MEMORY_BOT_DISPOSITION;

  const starters = useMemo(() => getBotStarterPrompts(bot, "zh-CN"), [bot]);

  const memoryLabel = memoryPaused
    ? "本会话已暂停记忆"
    : memoryActive
      ? "长期记忆已开启"
      : "长期记忆未开启";

  return (
    <div className="mx-auto mt-6 flex w-full max-w-[380px] flex-col items-center gap-3.5 px-1 text-center">
      {/* Persona Card */}
      <div className="porcelain-card flex w-full flex-col items-center rounded-[20px] px-5 py-6">
        <div className="relative flex h-12 w-12 items-center justify-center rounded-[15px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
          <Bot className="h-6 w-6" />
          {memoryActive ? (
            <span className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-[var(--bg-surface)] bg-[var(--status-success)]" />
          ) : null}
        </div>

        <p className="m-0 mt-3 text-[16.5px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
          {bot.name}
        </p>

        {bot.description.trim() ? (
          <p className="mt-1.5 text-[12.5px] leading-[1.55] text-[var(--text-secondary)]">
            {bot.description.trim()}
          </p>
        ) : null}

        {/* Status & Disposition Pills */}
        <div className="mt-3.5 flex flex-wrap items-center justify-center gap-1.5">
          <button
            type="button"
            onClick={onOpenBotMemory}
            className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors enabled:active:scale-[0.97] ${
              memoryActive
                ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
            }`}
          >
            <Brain className="h-3.5 w-3.5 shrink-0" />
            <span>{memoryLabel}</span>
            <span className="max-w-[110px] truncate font-mono text-[10px] opacity-85">
              · {bankId}
            </span>
          </button>

          <span className="inline-flex min-h-[30px] items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 font-mono text-[10.5px] text-[var(--text-muted)]">
            性格 {disp.skepticism}/{disp.literalism}/{disp.empathy}
          </span>
        </div>

        {/* Direct Actions */}
        <div className="mt-4 flex w-full items-center gap-2">
          <button
            type="button"
            onClick={onOpenBotMemory}
            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.97]"
          >
            <Brain className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
            <span>管理记忆库</span>
          </button>
          <button
            type="button"
            onClick={onOpenBotProfile}
            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.97]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>编辑人设</span>
          </button>
        </div>
      </div>

      {/* Starter Prompts */}
      <div className="w-full space-y-1.5 text-left">
        <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
          <Sparkles className="h-3 w-3 text-[var(--accent-brand)]" />
          <span>可以这样开始对话</span>
        </div>
        {starters.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => onPickStarter(prompt)}
            className="flex min-h-[42px] w-full items-center rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-left text-[12.5px] leading-snug text-[var(--text-primary)] shadow-[var(--shadow-card)] transition-colors enabled:active:scale-[0.98]"
          >
            <span>{prompt}</span>
          </button>
        ))}
      </div>
    </div>
  );
});
