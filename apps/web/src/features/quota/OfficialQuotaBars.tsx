import type { OfficialQuotaBucket, OfficialQuotaSnapshot } from "@agy-desktop/shared";
import { ChevronDown, ChevronUp, Clock, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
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
  const desc = snapshot.description ?? "";

  // Single-provider rolling 5h / 7d / 30d window formats (Claude, Codex, OpenCode Go)
  const isRollingWindowSnapshot =
    desc === "Claude OAuth Usage" ||
    desc === "Codex OAuth Usage" ||
    desc === "OpenCode Go Usage" ||
    snapshot.groups[0]!.buckets.some((b) =>
      ["claude-5h", "claude-7d", "codex-5h", "codex-7d", "opencode-5h", "opencode-7d"].includes(
        b.id,
      ),
    );
  if (isRollingWindowSnapshot) {
    const metrics: PillQuotaMetric[] = [];
    const primaryGroup = snapshot.groups[0]!;
    const fiveHour = primaryGroup.buckets.find((b) => b.window === "5h");
    const weekly = primaryGroup.buckets.find((b) => b.window === "weekly");
    const monthly = primaryGroup.buckets.find((b) => b.window === "monthly");
    if (fiveHour) {
      const pct = Math.round(fiveHour.remainingFraction * 100);
      metrics.push({ shortLabel: "5h", pct, tone: getQuotaTone(pct) });
    }
    if (weekly) {
      const pct = Math.round(weekly.remainingFraction * 100);
      metrics.push({ shortLabel: "7d", pct, tone: getQuotaTone(pct) });
    } else if (monthly) {
      const pct = Math.round(monthly.remainingFraction * 100);
      metrics.push({ shortLabel: "30d", pct, tone: getQuotaTone(pct) });
    }
    if (metrics.length > 0) return metrics;
  }

  // GitHub Copilot snapshot -> Premium / Chat remaining %
  if (desc === "GitHub Copilot Quota") {
    const primaryGroup = snapshot.groups[0]!;
    const prem =
      primaryGroup.buckets.find((b) => b.window === "premium") ?? primaryGroup.buckets[0];
    if (prem) {
      const pct = Math.round(prem.remainingFraction * 100);
      return [
        { shortLabel: prem.window === "premium" ? "Prem" : "Cop", pct, tone: getQuotaTone(pct) },
      ];
    }
  }

  // Kiro AWS Credits snapshot -> Cred remaining %
  if (desc === "Kiro Usage Limits") {
    const primaryGroup = snapshot.groups[0]!;
    const cred = primaryGroup.buckets[0];
    if (cred) {
      const pct = Math.round(cred.remainingFraction * 100);
      return [{ shortLabel: "Cred", pct, tone: getQuotaTone(pct) }];
    }
  }

  // Gemini CLI snapshot -> Pro / Flash remaining %
  if (desc === "Gemini CLI Quota") {
    const metrics: PillQuotaMetric[] = [];
    for (const g of snapshot.groups.slice(0, 2)) {
      const primary = g.buckets[0];
      if (!primary) continue;
      const pct = Math.round(primary.remainingFraction * 100);
      const lower = g.name.toLowerCase();
      const shortLabel = lower.includes("flash")
        ? "Flash"
        : lower.includes("pro")
          ? "Pro"
          : g.name.slice(0, 4);
      metrics.push({ shortLabel, pct, tone: getQuotaTone(pct) });
    }
    if (metrics.length > 0) return metrics;
  }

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
  nowMs = Date.now(),
): string | null {
  if (!resetTime) return null;
  const targetMs = Date.parse(resetTime);
  if (!Number.isFinite(targetMs) || targetMs <= 0) return null;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return isZh ? "即将重置" : "Resetting soon";
  const totalMins = Math.max(1, Math.round(diffMs / 60_000));
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;
  if (days > 0) {
    return isZh
      ? hours > 0
        ? `${days}天${hours}小时`
        : `${days}天`
      : hours > 0
        ? `${days}d ${hours}h`
        : `${days}d`;
  }
  if (hours > 0) {
    return isZh
      ? mins > 0
        ? `${hours}小时${mins}分`
        : `${hours}小时`
      : mins > 0
        ? `${hours}h ${mins}m`
        : `${hours}h`;
  }
  return isZh ? `${mins}分钟` : `${mins}m`;
}

/**
 * Formats an absolute reset timestamp as a compact local clock label (e.g. `18:54`, `明天 09:30`, `周三 22:50`).
 */
export function formatResetClock(
  resetTime: string | null | undefined,
  isZh: boolean,
  nowMs = Date.now(),
): string | null {
  if (!resetTime) return null;
  const targetMs = Date.parse(resetTime);
  if (!Number.isFinite(targetMs) || targetMs <= 0 || targetMs <= nowMs) return null;

  const target = new Date(targetMs);
  const now = new Date(nowMs);
  const hh = String(target.getHours()).padStart(2, "0");
  const mm = String(target.getMinutes()).padStart(2, "0");
  const hhmm = `${hh}:${mm}`;

  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(target) - startOfDay(now)) / (24 * 3_600_000));
  if (dayDiff === 0) return hhmm;
  if (dayDiff === 1) return isZh ? `明天 ${hhmm}` : `Tom ${hhmm}`;
  const weekdaysZh = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const weekdaysEn = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const wd = isZh ? weekdaysZh[target.getDay()] : weekdaysEn[target.getDay()];
  return `${wd ?? ""} ${hhmm}`.trim();
}

export function formatFetchedAgo(fetchedAt: number, isZh: boolean, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.round((nowMs - fetchedAt) / 1000));
  if (diffSec < 60) return isZh ? "刚刚更新" : "Just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return isZh ? `${mins}分钟前` : `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return isZh ? `${hours}小时前` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  return isZh ? `${days}天前` : `${days}d ago`;
}

export function parseGroupModels(desc: string | undefined): string[] {
  if (!desc) return [];
  const cleaned = desc.replace(/^Models within this group:\s*/i, "").trim();
  if (!cleaned) return [];
  return cleaned
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m.length > 0);
}

/**
 * Builds a concise multi-line tooltip summary for the topbar quota pill so users can check
 * remaining quota and reset clock on hover without even clicking.
 */
export function buildPillTooltipSummary(
  snapshot: OfficialQuotaSnapshot | null | undefined,
  isZh: boolean,
  nowMs = Date.now(),
): string | null {
  if (!snapshot || snapshot.groups.length === 0) return null;
  const lines: string[] = [];
  for (const group of snapshot.groups) {
    const parts: string[] = [];
    for (const bucket of group.buckets) {
      const pct = Math.round(bucket.remainingFraction * 100);
      const winLabel =
        bucket.window === "5h" ? "5h" : bucket.window === "weekly" ? "7d" : bucket.name;
      const cd = formatResetCountdown(bucket.resetTime, isZh, nowMs);
      parts.push(cd ? `${winLabel} ${pct}% (${cd})` : `${winLabel} ${pct}%`);
    }
    if (parts.length > 0) {
      lines.push(`${group.name}: ${parts.join(" · ")}`);
    }
  }
  if (lines.length === 0) return null;
  lines.push(
    isZh
      ? `更新于 ${formatFetchedAgo(snapshot.fetchedAt, true, nowMs)}`
      : `Updated ${formatFetchedAgo(snapshot.fetchedAt, false, nowMs)}`,
  );
  return lines.join("\n");
}

function getBucketWindowLabel(
  bucket: OfficialQuotaBucket,
  isZh: boolean,
  compact: boolean,
): string {
  if (bucket.window === "5h") {
    return compact ? (isZh ? "5h 窗口" : "5h Window") : isZh ? "5 小时窗口剩余" : "5-Hour Window";
  }
  if (bucket.window === "weekly") {
    return compact ? (isZh ? "每周额度" : "Weekly") : isZh ? "每周总额度剩余" : "Weekly Limit";
  }
  if (bucket.window === "monthly") {
    return compact ? (isZh ? "月度额度" : "Monthly") : isZh ? "月度总额度剩余" : "Monthly Limit";
  }
  if (bucket.window === "daily") {
    return compact ? (isZh ? "每日额度" : "Daily") : isZh ? "每日额度剩余" : "Daily Quota";
  }
  if (bucket.window === "premium") {
    return compact
      ? isZh
        ? "Premium 额度"
        : "Premium"
      : isZh
        ? "Premium 交互额度"
        : "Premium Interactions";
  }
  if (bucket.window === "chat") {
    return compact ? (isZh ? "对话额度" : "Chat") : isZh ? "Copilot 对话额度" : "Chat Quota";
  }
  if (bucket.window === "completions") {
    return compact
      ? isZh
        ? "补全额度"
        : "Completions"
      : isZh
        ? "代码补全额度"
        : "Completions Quota";
  }
  if (bucket.window === "credits") {
    return compact
      ? isZh
        ? "Credits 剩余"
        : "Credits"
      : isZh
        ? "账户 Credits 剩余"
        : "Account Credits";
  }
  if (bucket.window === "opus-7d") {
    return compact ? "Opus 7d" : isZh ? "Opus 每周额度" : "Opus Weekly";
  }
  if (bucket.window === "sonnet-7d") {
    return compact ? "Sonnet 7d" : isZh ? "Sonnet 每周额度" : "Sonnet Weekly";
  }
  if (bucket.window === "extra") {
    return compact ? (isZh ? "额外用量" : "Extra") : isZh ? "额外用量限额" : "Extra Usage";
  }
  return bucket.name;
}

export function OfficialQuotaBars({
  snapshot,
  loading,
  onFetch,
  compact = false,
  hideHeaderAction = false,
  emptyTitle,
  emptyDesc,
  queryBtnLabel,
}: {
  snapshot: OfficialQuotaSnapshot | null | undefined;
  loading: boolean;
  onFetch: () => void;
  compact?: boolean;
  hideHeaderAction?: boolean;
  emptyTitle?: string;
  emptyDesc?: string;
  queryBtnLabel?: string;
}) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  // Keep client-side reset countdowns & "updated ago" labels ticking smoothly without network calls
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!snapshot || snapshot.groups.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-center">
        <div className="text-[11.5px] font-medium text-[var(--text-primary)]">
          {emptyTitle ?? t("quotaOfficialEmptyTitle")}
        </div>
        <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">
          {emptyDesc ?? t("quotaOfficialEmptyDesc")}
        </p>
        <button
          type="button"
          disabled={loading}
          onClick={onFetch}
          className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>
            {loading ? t("quotaOfficialLoading") : (queryBtnLabel ?? t("quotaOfficialQueryBtn"))}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      {!hideHeaderAction && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
            <span>{t("quotaOfficialSectionTitle")}</span>
            <span className="text-[10px] font-normal text-[var(--text-muted)]">
              · {formatFetchedAgo(snapshot.fetchedAt, isZh, nowMs)}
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
      )}

      <div className={compact ? "flex flex-col gap-1.5" : "grid grid-cols-1 gap-2 sm:grid-cols-2"}>
        {snapshot.groups.map((group) => {
          const models =
            group.models && group.models.length > 0
              ? group.models
              : parseGroupModels(group.description);
          const isExpanded = Boolean(expandedGroups[group.name]);
          const hasOverflowModels = models.length > 2;
          return (
            <div
              key={group.name}
              className={`rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
                compact ? "px-2.5 py-2" : "p-2.5"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                  {group.name}
                </span>
                {models.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedGroups((prev) => ({ ...prev, [group.name]: !prev[group.name] }))
                    }
                    title={models.join(", ")}
                    className="inline-flex max-w-[185px] shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                  >
                    <span className="truncate">
                      {hasOverflowModels
                        ? isZh
                          ? `${models[0]} 等 ${models.length} 个`
                          : `${models[0]} +${models.length - 1}`
                        : models.join(", ")}
                    </span>
                    {hasOverflowModels &&
                      (isExpanded ? (
                        <ChevronUp className="h-2.5 w-2.5 shrink-0" />
                      ) : (
                        <ChevronDown className="h-2.5 w-2.5 shrink-0" />
                      ))}
                  </button>
                )}
              </div>

              {isExpanded && models.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {models.map((m) => (
                    <span
                      key={m}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--text-secondary)]"
                    >
                      {m}
                    </span>
                  ))}
                </div>
              )}

              <div className={`flex flex-col ${compact ? "mt-1.5 gap-1.5" : "mt-2 gap-2"}`}>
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
                  const countdown = formatResetCountdown(bucket.resetTime, isZh, nowMs);
                  const clock = formatResetClock(bucket.resetTime, isZh, nowMs);
                  const resetPassed =
                    bucket.resetTime != null &&
                    Number.isFinite(Date.parse(bucket.resetTime)) &&
                    Date.parse(bucket.resetTime) <= nowMs;
                  const exactLocal = bucket.resetTime
                    ? new Date(bucket.resetTime).toLocaleString()
                    : undefined;

                  return (
                    <div key={bucket.id} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="shrink-0 text-[var(--text-secondary)]">
                          {getBucketWindowLabel(bucket, isZh, compact)}
                        </span>
                        <div className="flex min-w-0 items-center gap-1.5">
                          {countdown && (
                            <span
                              title={exactLocal}
                              className={`inline-flex items-center gap-0.5 truncate text-[10px] ${
                                resetPassed
                                  ? "text-[var(--status-warning)]"
                                  : "text-[var(--text-muted)]"
                              }`}
                            >
                              <Clock className="h-2.5 w-2.5 shrink-0 opacity-80" />
                              <span className="truncate">
                                {clock ? `${countdown} (${clock})` : countdown}
                              </span>
                            </span>
                          )}
                          <span
                            className={`shrink-0 font-mono font-semibold tabular-nums ${pctColor}`}
                          >
                            {pct}%
                          </span>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ds-tile)]">
                        <div
                          style={{ width: pct <= 0 ? "0%" : `${Math.max(2, pct)}%` }}
                          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                        />
                      </div>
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
