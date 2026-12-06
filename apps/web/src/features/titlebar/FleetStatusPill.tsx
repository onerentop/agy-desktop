import type { FleetSnapshot } from "@agy-desktop/shared";
import { Cpu, PauseCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

/**
 * Compact live Fleet load indicator embedded in the Titlebar (modeled after Nomi's header load pill).
 * Displays active agent slots, host memory pressure / percentage, and frozen count; clicking jumps
 * straight to the global Fleet board tab.
 */
export function FleetStatusPill() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const openBoard = useAppStore((s) => s.openBoard);
  const runningSessions = useAppStore((s) => s.runningSessions);

  const [snapshot, setSnapshot] = useState<FleetSnapshot | null>(null);

  const fetchLightSnapshot = useCallback(async () => {
    try {
      const next = await window.agyDesktop.fleet.getSnapshot({
        includeExternalProcesses: false,
      });
      setSnapshot(next);
    } catch {
      // Ignore transient RPC startup failures
    }
  }, []);

  useEffect(() => {
    void fetchLightSnapshot();
    const timer = window.setInterval(() => {
      void fetchLightSnapshot();
    }, 8_000);
    const unsub = window.agyDesktop.agent.onEvent((event) => {
      if (event.type === "fleet_updated" || event.type === "workers_updated") {
        void fetchLightSnapshot();
      }
    });
    return () => {
      window.clearInterval(timer);
      unsub();
    };
  }, [fetchLightSnapshot]);

  const runningCount = Object.values(runningSessions).filter(Boolean).length;
  const activeCount = snapshot ? Math.max(snapshot.activeSlots, runningCount) : runningCount;
  const queuedCount = snapshot?.queuedCount ?? 0;
  const frozenCount = snapshot?.frozenCount ?? 0;
  const memPct = snapshot ? Math.round(snapshot.resources.memoryUsedPercent) : null;
  const cpuPct = snapshot ? Math.round(snapshot.resources.cpuUsagePercent) : null;
  const pressure = snapshot?.resources.pressure ?? "normal";

  const dotCls =
    pressure === "critical"
      ? "bg-[var(--status-error)] animate-pulse"
      : pressure === "warning"
        ? "bg-[var(--status-warning)] animate-pulse"
        : activeCount > 0
          ? "bg-[var(--status-running)]"
          : "bg-[var(--status-success)]";

  const tooltip = isZh
    ? `蜂群看板 · 在跑 ${activeCount}/${snapshot?.maxSlots ?? 10}${queuedCount > 0 ? ` · 排队 ${queuedCount}` : ""}${frozenCount > 0 ? ` · 冻结 ${frozenCount}` : ""}${memPct !== null ? ` · 内存 ${memPct}%` : ""}${cpuPct !== null ? ` · CPU ${cpuPct}%` : ""}`
    : `Fleet Board · Running ${activeCount}/${snapshot?.maxSlots ?? 10}${queuedCount > 0 ? ` · Queued ${queuedCount}` : ""}${frozenCount > 0 ? ` · Frozen ${frozenCount}` : ""}${memPct !== null ? ` · Mem ${memPct}%` : ""}${cpuPct !== null ? ` · CPU ${cpuPct}%` : ""}`;

  return (
    <button
      type="button"
      onClick={() => openBoard("fleet")}
      title={tooltip}
      className={`hidden h-7 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition-colors md:inline-flex ${
        pressure === "critical"
          ? "border-[var(--status-error)]/40 bg-[var(--status-error)]/10 text-[var(--status-error)] hover:bg-[var(--status-error)]/15"
          : pressure === "warning"
            ? "border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 text-[var(--status-warning)] hover:bg-[var(--status-warning)]/15"
            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      }`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotCls}`} />
      <Cpu className="h-3 w-3 shrink-0" />
      <span className="tabular-nums">
        {activeCount}
        {queuedCount > 0 ? `+${queuedCount}` : ""}
      </span>
      {memPct !== null && (
        <span className="hidden text-[10.5px] text-[var(--text-muted)] tabular-nums lg:inline">
          · {memPct}%
        </span>
      )}
      {frozenCount > 0 && (
        <span className="inline-flex items-center gap-0.5 text-[10.5px] text-[var(--status-warning)] tabular-nums">
          <PauseCircle className="h-3 w-3" />
          {frozenCount}
        </span>
      )}
    </button>
  );
}
