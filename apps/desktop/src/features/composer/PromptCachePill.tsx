import { Flame } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { formatCompactTokens } from "../../lib/contextUsageMetrics.ts";
import { useAppStore } from "../../stores/appStore.ts";
import {
  computePromptCacheStatus,
  resolvePromptCacheTtlMs,
  useSharedSecondClock,
} from "./promptCacheClock.ts";

export function PromptCachePill({
  sessionId,
  modelId,
  isRunning,
}: {
  sessionId: string;
  modelId?: string | null;
  isRunning: boolean;
}) {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const telemetry = useAppStore((s) => s.telemetryBySession[sessionId]);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const turns = useAppStore((s) => s.turns);

  const fallbackEndedAt = useMemo(() => {
    if (activeSessionId !== sessionId || turns.length === 0) return null;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const ended = turns[i]?.endedAt;
      if (typeof ended === "number" && ended > 0) {
        return ended;
      }
    }
    return null;
  }, [activeSessionId, sessionId, turns]);

  const lastTurnEndedAt = telemetry?.lastTurnEndedAt ?? fallbackEndedAt;
  const ttlMs = resolvePromptCacheTtlMs(modelId);
  const shouldTick = Boolean(
    !isRunning &&
      lastTurnEndedAt &&
      lastTurnEndedAt + ttlMs > Date.now(),
  );
  const nowMs = useSharedSecondClock(shouldTick);

  if (!shouldTick) {
    return null;
  }

  const status = computePromptCacheStatus({
    lastTurnEndedAt,
    modelId,
    cachedReadTokens: telemetry?.lastTurnCachedReadTokens,
    cachedWriteTokens: telemetry?.lastTurnCachedWriteTokens,
    isRunning,
    nowMs,
  });

  if (!status) {
    return null;
  }

  const cachedTokensText =
    status.cachedReadTokens > 0
      ? formatCompactTokens(status.cachedReadTokens)
      : null;

  const tooltip = isZh
    ? `Prompt Cache 热期倒计时 ${status.formatted}${
        cachedTokensText ? `（上轮命中 ${cachedTokensText} tokens）` : ""
      }，趁未过期继续提问可显著降本提速`
    : `Prompt Cache warm window ${status.formatted}${
        cachedTokensText ? ` (${cachedTokensText} cached tokens last turn)` : ""
      } — reply before expiry for lower cost & latency`;

  const isExpiring = status.urgency === "expiring";

  return (
    <span
      title={tooltip}
      className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 font-mono text-[11px] font-medium transition-colors ${
        isExpiring
          ? "border-[var(--status-warning)]/45 bg-[var(--status-warning)]/12 text-[var(--status-warning)]"
          : "border-[var(--status-success)]/35 bg-[var(--status-success)]/10 text-[var(--status-success)]"
      }`}
    >
      <Flame className="h-3 w-3 shrink-0" />
      <span>{status.formatted}</span>
    </span>
  );
}
