import type { OfficialQuotaBucket, OfficialQuotaSnapshot } from "@agy-desktop/shared";
import { Clock, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface PillQuotaMetric {
  shortLabel: string;
  pct: number;
  tone: "ok" | "warn" | "low";
}

export function getQuotaTone(pct: number): "ok" | "warn" | "low" {
  if (pct < 20) return "low";
  if (pct < 50) return "warn";
  return "ok";
}

export function summarizeOfficialPillMetrics(
  snapshot: OfficialQuotaSnapshot | null | undefined,
): PillQuotaMetric[] {
  if (!snapshot || snapshot.groups.length === 0) return [];
  const metrics: PillQuotaMetric[] = [];
  for (const g of snapshot.groups) {
    const primary = g.buckets.find((b) => b.window === "5h") ?? g.buckets[0];
    if (!primary) continue;
    const pct = Math.round(primary.remainingFraction * 100);
    const lower = g.name.toLowerCase();
    const shortLabel = lower.includes("gemini")
      ? "G"
      : lower.includes("claude") || lower.includes("gpt")
        ? "C/G"
        : g.name.slice(0, 2).toUpperCase();
    metrics.push({ shortLabel, pct, tone: getQuotaTone(pct) });
  }
  return metrics;
}

export function formatResetCountdown(
  resetTime: string | null | undefined,
  isZh: boolean,
): string | null {
  if (!resetTime) return null;
  const targetMs = Date.parse(resetTime);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - Date.now();
  if (diffMs <= 0) return isZh ? "即将重置" : "Resetting soon";
  const totalMins = Math.max(1, Math.round(diffMs / 60_000));
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;
  if (days > 0) {
    return isZh
      ? hours > 0
        ? `${days}天 ${hours}小时后重置`
        : `${days}天后重置`
      : hours > 0
        ? `Resets in ${days}d ${hours}h`
        : `Resets in ${days}d`;
  }
  if (hours > 0) {
    return isZh
      ? mins > 0
        ? `${hours}小时 ${mins}分后重置`
        : `${hours}小时后重置`
      : mins > 0
        ? `Resets in ${hours}h ${mins}m`
        : `Resets in ${hours}h`;
  }
  return isZh ? `${mins}分钟后重置` : `Resets in ${mins}m`;
}

export function formatFetchedAgo(fetchedAt: number, isZh: boolean): string {
  const diffSec = Math.max(0, Math.round((Date.now() - fetchedAt) / 1000));
  if (diffSec < 60) return isZh ? "刚刚更新" : "Just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return isZh ? `${mins} 分钟前` : `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return isZh ? `${hours} 小时前` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  return isZh ? `${days} 天前` : `${days}d ago`;
}

function getBucketWindowLabel(bucket: OfficialQuotaBucket, isZh: boolean): string {
  if (bucket.window === "5h") return isZh ? "5 小时窗口剩余" : "5-Hour Window";
  if (bucket.window === "weekly") return isZh ? "每周总额度剩余" : "Weekly Limit";
  return bucket.name;
}

function stripGroupPrefix(desc: string | undefined): string | null {
  if (!desc) return null;
  const cleaned = desc.replace(/^Models within this group:\s*/i, "").trim();
  return cleaned || null;
}

export function OfficialQuotaBars({
  snapshot,
  loading,
  onFetch,
  compact = false,
}: {
  snapshot: OfficialQuotaSnapshot | null | undefined;
  loading: boolean;
  onFetch: () => void;
  compact?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");

  if (!snapshot || snapshot.groups.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-center">
        <div className="text-[11.5px] font-medium text-[var(--text-primary)]">
          {t("quotaOfficialEmptyTitle")}
        </div>
        <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">{t("quotaOfficialEmptyDesc")}</p>
        <button
          type="button"
          disabled={loading}
          onClick={onFetch}
          className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{loading ? t("quotaOfficialLoading") : t("quotaOfficialQueryBtn")}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
          <span>{t("quotaOfficialSectionTitle")}</span>
          <span className="text-[10px] font-normal text-[var(--text-muted)]">
            · {formatFetchedAgo(snapshot.fetchedAt, isZh)}
          </span>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={onFetch}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          <span>{loading ? t("quotaOfficialLoading") : t("quotaOfficialRefreshBtn")}</span>
        </button>
      </div>

      <div className={compact ? "flex flex-col gap-2" : "grid grid-cols-1 gap-2 sm:grid-cols-2"}>
        {snapshot.groups.map((group) => {
          const modelsList = stripGroupPrefix(group.description);
          return (
            <div
              key={group.name}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                  {group.name}
                </span>
              </div>
              {modelsList && (
                <div
                  title={modelsList}
                  className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]"
                >
                  {modelsList}
                </div>
              )}

              <div className="mt-2 flex flex-col gap-2">
                {group.buckets.map((bucket) => {
                  const pct = Math.round(bucket.remainingFraction * 100);
                  const tone = getQuotaTone(pct);
                  const barColor =
                    tone === "low"
                      ? "bg-[var(--status-error)]"
                      : tone === "warn"
                        ? "bg-[var(--status-warning)]"
                        : "bg-[var(--status-success)]";
                  const pctColor =
                    tone === "low"
                      ? "text-[var(--status-error)]"
                      : tone === "warn"
                        ? "text-[var(--status-warning)]"
                        : "text-[var(--status-success)]";
                  const countdown = formatResetCountdown(bucket.resetTime, isZh);
                  const exactLocal = bucket.resetTime
                    ? new Date(bucket.resetTime).toLocaleString()
                    : undefined;

                  return (
                    <div key={bucket.id} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="text-[var(--text-secondary)]">
                          {getBucketWindowLabel(bucket, isZh)}
                        </span>
                        <span className={`font-mono font-semibold tabular-nums ${pctColor}`}>
                          {pct}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--ds-tile)]">
                        <div
                          style={{ width: `${Math.max(2, pct)}%` }}
                          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                        />
                      </div>
                      {countdown && (
                        <div
                          title={exactLocal}
                          className="flex items-center gap-1 text-[10px] text-[var(--text-muted)]"
                        >
                          <Clock className="h-2.5 w-2.5 shrink-0" />
                          <span>{countdown}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
