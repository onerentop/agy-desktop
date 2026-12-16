import type { TokenUsageStats } from "@agy-desktop/shared";
import { AlertTriangle, BarChart3, RefreshCw, Sparkles, Terminal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { OfficialQuotaBars } from "../../quota/index.ts";

export function UsageQuotaSection() {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");
  const quotaStatus = useAppStore((s) => s.quotaStatus);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const showToast = useAppStore((s) => s.showToast);
  const configuredBots = useAppStore((s) => s.config.longTermMemory?.bots);

  const [usageDays, setUsageDays] = useState<7 | 30>(30);
  const [usageStats, setUsageStats] = useState<TokenUsageStats | null>(null);
  const [fetchingOfficialQuota, setFetchingOfficialQuota] = useState(false);

  const loadUsage = useCallback(async (days: number) => {
    const res = await window.agyDesktop.stats.tokenUsage(days).catch(() => null);
    setUsageStats(res);
  }, []);

  useEffect(() => {
    void loadUsage(usageDays);
  }, [loadUsage, usageDays]);

  const maxDayTokens = Math.max(
    1,
    ...(usageStats?.byDay.map((d) => d.inputTokens + d.outputTokens + d.thinkingTokens) ?? [1]),
  );

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <BarChart3 className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("usageQuotaTitle")}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {([7, 30] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setUsageDays(d)}
              className={`rounded-md border px-2 py-0.5 text-[11px] ${
                usageDays === d
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              {d === 7 ? t("usageDays7") : t("usageDays30")}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              void refreshQuotaStatus();
              void loadUsage(usageDays);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3 w-3" />
            <span>{t("quotaRefresh")}</span>
          </button>
        </div>
      </div>

      {/* Fail-safe Quota Status Card */}
      {quotaStatus && (
        <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium text-[var(--text-primary)]">{t("quotaCardTitle")}</span>
              {quotaStatus.tierName && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
                  <Sparkles className="h-2.5 w-2.5" />
                  <span>{quotaStatus.tierName}</span>
                  {quotaStatus.tierMultiple ? (
                    <span className="font-mono text-[10px] font-semibold opacity-90">
                      {quotaStatus.tierMultiple}
                    </span>
                  ) : null}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await window.agyDesktop.auth.openCliUsage();
                    showToast(
                      res.ok
                        ? t("quotaOpenCliUsageLaunched")
                        : (res.error ?? t("quotaOpenCliUsageFailed")),
                      res.ok ? "success" : "error",
                    );
                  } catch (err) {
                    showToast(
                      err instanceof Error ? err.message : t("quotaOpenCliUsageFailed"),
                      "error",
                    );
                  }
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              >
                <Terminal className="h-3 w-3" />
                <span>{t("quotaOpenCliUsageBtn")}</span>
              </button>
              <span
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  quotaStatus.state === "available"
                    ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                    : quotaStatus.state === "degraded"
                      ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                      : "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                }`}
              >
                {quotaStatus.state === "available"
                  ? t("quotaAvailable")
                  : quotaStatus.state === "degraded"
                    ? t("quotaDegraded")
                    : t("quotaUnauthenticated")}
              </span>
            </div>
          </div>
          <div className="mt-1 text-[11.5px] text-[var(--text-primary)]">
            {quotaStatus.summary} ·{" "}
            <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
              {quotaStatus.credentialSource}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{quotaStatus.details}</p>

          {quotaStatus.state !== "unauthenticated" && (
            <div className="mt-3">
              <OfficialQuotaBars
                snapshot={quotaStatus.officialQuota}
                loading={fetchingOfficialQuota}
                onFetch={async () => {
                  if (fetchingOfficialQuota) return;
                  setFetchingOfficialQuota(true);
                  try {
                    const res = await window.agyDesktop.auth.fetchOfficialQuota({
                      force: true,
                    });
                    if (res.ok && res.snapshot) {
                      useAppStore.getState().applyOfficialQuotaSnapshot(res.snapshot);
                    }
                    void refreshQuotaStatus();
                    if (res.ok) {
                      if (!res.cached) showToast(t("quotaOfficialUpdatedToast"), "success");
                    } else {
                      showToast(res.error ?? t("quotaOfficialFailedToast"), "error");
                    }
                  } catch (err) {
                    showToast(
                      err instanceof Error ? err.message : t("quotaOfficialFailedToast"),
                      "error",
                    );
                  } finally {
                    setFetchingOfficialQuota(false);
                  }
                }}
              />
            </div>
          )}

          {(quotaStatus.window5h || quotaStatus.window24h || quotaStatus.window7d) && (
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                <div className="text-[10px] text-[var(--text-muted)]">{t("quotaWindow5h")}</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                  {(quotaStatus.window5h?.totalTokens ?? 0).toLocaleString()}
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: quotaStatus.window5h?.turns ?? 0 })}
                </div>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                <div className="text-[10px] text-[var(--text-muted)]">{t("quotaWindow24h")}</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                  {(quotaStatus.window24h?.totalTokens ?? 0).toLocaleString()}
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: quotaStatus.window24h?.turns ?? 0 })}
                </div>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                <div className="text-[10px] text-[var(--text-muted)]">{t("quotaWindow7d")}</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                  {(quotaStatus.window7d?.totalTokens ?? 0).toLocaleString()}
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: quotaStatus.window7d?.turns ?? 0 })}
                </div>
              </div>
            </div>
          )}

          {quotaStatus.rateLimitedModels && quotaStatus.rateLimitedModels.length > 0 && (
            <div className="mt-2.5 rounded-md border border-[var(--status-warning)]/45 bg-[var(--status-warning)]/10 p-2 text-[11px]">
              <div className="flex items-center gap-1.5 font-medium text-[var(--status-warning)]">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>{t("quotaRateLimitBannerTitle")}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {quotaStatus.rateLimitedModels.map((item) => (
                  <span
                    key={item.modelId}
                    className="rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)]"
                  >
                    {item.modelId} (#{item.retryAttempt})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* KPI Cards */}
      {usageStats && (
        <>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="text-[10.5px] text-[var(--text-muted)]">{t("usageTotalTokens")}</div>
              <div className="mt-1 font-mono text-sm font-semibold text-[var(--text-primary)]">
                {(
                  usageStats.totalInputTokens +
                  usageStats.totalOutputTokens +
                  usageStats.totalThinkingTokens
                ).toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {t("usageEstimatedCost")}
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-[var(--text-primary)]">
                ${usageStats.estimatedCostUsd.toFixed(4)}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="text-[10.5px] text-[var(--text-muted)]">{t("usageTotalTurns")}</div>
              <div className="mt-1 font-mono text-sm font-semibold text-[var(--text-primary)]">
                {usageStats.totalTurns}
              </div>
            </div>
          </div>

          {usageStats.totalTurns === 0 ? (
            <div className="mt-3 rounded-lg border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
              {t("usageEmpty")}
            </div>
          ) : (
            <>
              {/* Daily Bar Trend */}
              <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                <div className="mb-2 text-[11px] font-medium text-[var(--text-secondary)]">
                  {t("usageDailyTrend")}
                </div>
                <div className="flex h-20 items-end gap-1">
                  {usageStats.byDay.map((d) => {
                    const total = d.inputTokens + d.outputTokens + d.thinkingTokens;
                    const heightPct = Math.max(8, Math.round((total / maxDayTokens) * 100));
                    return (
                      <div
                        key={d.day}
                        title={`${d.day}: ${total.toLocaleString()} tok ($${d.estimatedCostUsd.toFixed(4)})`}
                        className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                      >
                        <div
                          style={{ height: `${heightPct}%` }}
                          className="w-full max-w-[18px] rounded-t bg-[var(--status-running)]/75"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* By Model & By Project Breakdown */}
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    {t("usageByModel")}
                  </div>
                  <div className="flex flex-col gap-1 text-[11px]">
                    {usageStats.byModel.map((m) => (
                      <div key={m.modelId} className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[var(--text-primary)]">
                          {m.modelId}
                        </span>
                        <span className="shrink-0 font-mono text-[var(--text-muted)]">
                          {(m.inputTokens + m.outputTokens + m.thinkingTokens).toLocaleString()} · $
                          {m.estimatedCostUsd.toFixed(3)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    {t("usageByProject")}
                  </div>
                  <div className="flex flex-col gap-1 text-[11px]">
                    {usageStats.byProject.map((p) => (
                      <div
                        key={p.projectId ?? "__temp__"}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="truncate text-[var(--text-primary)]">{p.projectName}</span>
                        <span className="shrink-0 font-mono text-[var(--text-muted)]">
                          {(p.inputTokens + p.outputTokens + p.thinkingTokens).toLocaleString()} · $
                          {p.estimatedCostUsd.toFixed(3)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              {usageStats.byBot && usageStats.byBot.length > 0 && (
                <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {isZh
                        ? "Bot CLEAR 效能看板（Cost · Latency · Reliability）"
                        : "Bot CLEAR Performance (Cost · Latency · Reliability)"}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                      {usageStats.byBot.length} {isZh ? "位活跃 Bot" : "active"}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b border-[var(--border-subtle)] text-left text-[10px] text-[var(--text-muted)]">
                          <th className="py-1 pr-2 font-medium">Bot</th>
                          <th className="py-1 px-2 font-medium">{isZh ? "完成率" : "Pass"}</th>
                          <th className="py-1 px-2 font-medium">
                            {isZh ? "首字 / 均耗" : "TTFT / Avg"}
                          </th>
                          <th className="py-1 px-2 font-medium">{isZh ? "缓存命中" : "Cache"}</th>
                          <th className="py-1 pl-2 text-right font-medium">
                            {isZh ? "Token / 费用" : "Tokens / Cost"}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {usageStats.byBot.map((b) => {
                          const matched = (configuredBots ?? []).find((x) => x.id === b.botId);
                          const label = matched?.name ?? b.botId ?? (isZh ? "未命名 Bot" : "Bot");
                          const settled =
                            (b.completedTurns ?? 0) +
                            (b.failedTurns ?? 0) +
                            (b.cancelledTurns ?? 0);
                          const passRate =
                            settled > 0
                              ? Math.round(((b.completedTurns ?? 0) / settled) * 100)
                              : null;
                          const cachePct =
                            b.inputTokens > 0 && (b.cachedReadTokens ?? 0) > 0
                              ? Math.min(
                                  100,
                                  Math.round(((b.cachedReadTokens ?? 0) / b.inputTokens) * 100),
                                )
                              : 0;
                          const ttftLabel =
                            typeof b.avgTtftMs === "number"
                              ? `${(b.avgTtftMs / 1000).toFixed(1)}s`
                              : "—";
                          const durLabel =
                            typeof b.avgDurationMs === "number"
                              ? `${(b.avgDurationMs / 1000).toFixed(1)}s`
                              : "—";
                          const passCls =
                            passRate === null
                              ? "text-[var(--text-muted)]"
                              : passRate >= 90
                                ? "text-[var(--status-success)]"
                                : passRate >= 75
                                  ? "text-[var(--status-warning)]"
                                  : "text-[var(--status-error)]";
                          return (
                            <tr
                              key={b.botId ?? "__unknown_bot__"}
                              className="border-b border-[var(--border-subtle)]/60 last:border-none"
                            >
                              <td className="py-1.5 pr-2">
                                <span className="font-medium text-[var(--text-primary)]">
                                  {label}
                                </span>{" "}
                                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                  ({b.turns}
                                  {isZh ? "轮" : "t"})
                                </span>
                              </td>
                              <td className={`py-1.5 px-2 font-mono font-medium ${passCls}`}>
                                {passRate === null ? "—" : `${passRate}%`}
                              </td>
                              <td className="py-1.5 px-2 font-mono text-[var(--text-muted)]">
                                {ttftLabel} / {durLabel}
                              </td>
                              <td className="py-1.5 px-2 font-mono text-[var(--text-muted)]">
                                {cachePct > 0 ? `${cachePct}%` : "—"}
                              </td>
                              <td className="py-1.5 pl-2 text-right font-mono text-[var(--text-muted)]">
                                {(
                                  b.inputTokens +
                                  b.outputTokens +
                                  b.thinkingTokens
                                ).toLocaleString()}{" "}
                                · ${b.estimatedCostUsd.toFixed(3)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
