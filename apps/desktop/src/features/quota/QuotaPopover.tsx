import type { QuotaStatus } from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowUpRight,
  Gauge,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import {
  buildPillTooltipSummary,
  formatFetchedAgo,
  OfficialQuotaBars,
  summarizeOfficialPillMetrics,
} from "./OfficialQuotaBars.tsx";

const POPOVER_SWR_FRESH_MS = 60_000;

function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(tokens >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(tokens));
}

function getShortTierBadge(quota: QuotaStatus | null, t: (k: string) => string): string {
  if (!quota || quota.state === "unauthenticated") return t("quotaShortSignIn");
  const tier = quota.tierName?.trim();
  if (tier) {
    if (/ultra/i.test(tier)) return "AI Ultra";
    if (/pro/i.test(tier)) return "AI Pro";
    if (/free/i.test(tier)) return "Free";
    return tier.length > 14 ? `${tier.slice(0, 13)}…` : tier;
  }
  switch (quota.authMethod) {
    case "gemini-api-key":
      return "API Key";
    case "agent-platform":
      return "Vertex";
    case "oauth-business":
      return "Workspace";
    default:
      return "OAuth";
  }
}

export function QuotaPopover() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const quotaStatus = useAppStore((s) => s.quotaStatus);
  const authStatus = useAppStore((s) => s.authStatus);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const applyOfficialQuotaSnapshot = useAppStore((s) => s.applyOfficialQuotaSnapshot);
  const openSettings = useAppStore((s) => s.openSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [open, setOpen] = useState(false);
  const [fetchingOfficial, setFetchingOfficial] = useState(false);
  const [launchingCli, setLaunchingCli] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    void refreshQuotaStatus();
    const tick = window.setInterval(() => setNowMs(Date.now()), 30_000);
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-quota-popover]")) return;
      setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, refreshQuotaStatus]);

  const rateLimited = quotaStatus?.rateLimitedModels ?? [];
  const hasRateLimit = rateLimited.length > 0;
  const isUnauth =
    quotaStatus?.state === "unauthenticated" ||
    (quotaStatus === null && authStatus !== null && !authStatus.authenticated);
  const isLoginWaitingCode = Boolean(isUnauth && authStatus?.loginInProgress);
  const tokens5h = quotaStatus?.window5h?.totalTokens ?? 0;
  const shortTier = isLoginWaitingCode
    ? t("quotaShortWaitingCode")
    : getShortTierBadge(quotaStatus, t);
  const officialSnapshot = quotaStatus?.officialQuota ?? null;
  const pillMetrics = summarizeOfficialPillMetrics(officialSnapshot);
  const lowestOfficialPct =
    pillMetrics.length > 0 ? Math.min(...pillMetrics.map((m) => m.pct)) : null;

  const pillTooltip =
    buildPillTooltipSummary(officialSnapshot, isZh, nowMs) ?? t("quotaPillTooltip");

  const handleFetchOfficialQuota = async (opts?: { force?: boolean; silentSuccess?: boolean }) => {
    const force = opts?.force === true;
    const silentSuccess = opts?.silentSuccess === true;
    setFetchingOfficial(true);
    try {
      const res = await window.agyDesktop.auth.fetchOfficialQuota({ force });
      if (res.ok && res.snapshot) {
        // Optimistic immediate merge (0ms UI paint) without blocking on SQLite re-query
        applyOfficialQuotaSnapshot(res.snapshot);
        setNowMs(Date.now());
      }
      void refreshQuotaStatus();
      if (res.ok) {
        if (!silentSuccess && !res.cached) {
          showToast(t("quotaOfficialUpdatedToast"), "success");
        }
      } else {
        showToast(res.error ?? t("quotaOfficialFailedToast"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("quotaOfficialFailedToast"), "error");
    } finally {
      setFetchingOfficial(false);
    }
  };

  const handleToggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next && !isUnauth) {
      // Stale-While-Revalidate: skip spawning CLI when persisted/memory cache is <60s fresh
      const isFresh =
        officialSnapshot != null && Date.now() - officialSnapshot.fetchedAt < POPOVER_SWR_FRESH_MS;
      if (!isFresh) {
        void handleFetchOfficialQuota({ force: false, silentSuccess: true });
      }
    }
  };

  const handleManualRefresh = async () => {
    if (!isUnauth) {
      await handleFetchOfficialQuota({ force: true, silentSuccess: false });
    } else {
      await refreshQuotaStatus();
    }
  };

  const handleOpenOfficialCliUsage = async () => {
    setLaunchingCli(true);
    try {
      const res = await window.agyDesktop.auth.openCliUsage();
      if (res.ok) {
        showToast(t("quotaOpenCliUsageLaunched"), "success");
        setOpen(false);
      } else {
        showToast(res.error ?? t("quotaOpenCliUsageFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("quotaOpenCliUsageFailed"), "error");
    } finally {
      setLaunchingCli(false);
    }
  };

  const groups = quotaStatus?.byModelGroup ?? [];
  const maxGroup7d = Math.max(1, ...groups.map((g) => g.tokens7d));
  const rateLimitedGroups = new Set(rateLimited.map((r) => r.modelGroup));

  const pillDotClass =
    hasRateLimit || (lowestOfficialPct !== null && lowestOfficialPct < 20)
      ? "bg-[var(--status-error)] animate-pulse"
      : isLoginWaitingCode
        ? "bg-[var(--status-warning)] animate-pulse"
        : isUnauth
          ? "bg-[var(--status-error)]"
          : lowestOfficialPct !== null && lowestOfficialPct < 50
            ? "bg-[var(--status-warning)]"
            : "bg-[var(--status-success)]";

  return (
    <div className="relative" data-quota-popover>
      <button
        type="button"
        onClick={() => {
          if (isLoginWaitingCode) {
            setOpen(false);
            openSettings("models-auth");
            return;
          }
          handleToggleOpen();
        }}
        title={pillTooltip}
        aria-label={t("quotaPillTooltip")}
        aria-expanded={open}
        className={`flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11.5px] transition-colors ${
          hasRateLimit
            ? "border-[var(--status-warning)]/60 bg-[var(--status-warning)]/12 text-[var(--status-warning)]"
            : open
              ? "border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        }`}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${pillDotClass}`} />
        <span className="max-w-[78px] truncate font-medium">{shortTier}</span>
        {!isUnauth && (
          <span className="hidden items-center gap-1 font-mono text-[10.5px] lg:inline-flex">
            {hasRateLimit ? (
              <span className="text-[var(--status-warning)]">{t("quotaRateLimitShort")}</span>
            ) : pillMetrics.length > 0 ? (
              pillMetrics.map((m) => (
                <span
                  key={m.shortLabel}
                  className={
                    m.tone === "low"
                      ? "text-[var(--status-error)]"
                      : m.tone === "warn"
                        ? "text-[var(--status-warning)]"
                        : "text-[var(--text-muted)]"
                  }
                >
                  {m.shortLabel} {m.pct}%
                </span>
              ))
            ) : (
              <span className="text-[var(--text-muted)]">5h {formatCompactTokens(tokens5h)}</span>
            )}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("quotaPopoverTitle")}
          className="absolute top-full right-0 z-50 mt-1.5 max-h-[82vh] w-[364px] overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-2.5 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          {/* Unified Header: Tier + Single Smart Refresh Action */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
              {quotaStatus?.tierName ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/14 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
                  <Sparkles className="h-2.5 w-2.5" />
                  <span className="truncate">{quotaStatus.tierName}</span>
                  {quotaStatus.tierMultiple ? (
                    <span className="font-mono text-[10px] font-semibold opacity-90">
                      {quotaStatus.tierMultiple}
                    </span>
                  ) : null}
                </span>
              ) : (
                <span className="rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                  {shortTier}
                </span>
              )}
              {quotaStatus?.profileName && (
                <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                  {quotaStatus.profileName}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={fetchingOfficial}
              title={t("quotaOfficialRefreshBtn")}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[10.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${fetchingOfficial ? "animate-spin" : ""}`} />
              <span>
                {fetchingOfficial
                  ? t("quotaOfficialLoading")
                  : officialSnapshot
                    ? formatFetchedAgo(officialSnapshot.fetchedAt, isZh, nowMs)
                    : t("quotaRefresh")}
              </span>
            </button>
          </div>

          {/* Live HTTP 429 Cooldown Banner */}
          {hasRateLimit && (
            <div className="mt-2 rounded-lg border border-[var(--status-warning)]/45 bg-[var(--status-warning)]/10 p-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--status-warning)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{t("quotaRateLimitBannerTitle")}</span>
              </div>
              <div className="mt-1 flex flex-col gap-0.5">
                {rateLimited.map((item) => {
                  const remainMins = Math.max(1, Math.ceil((item.expiresAt - nowMs) / 60_000));
                  return (
                    <div
                      key={item.modelId}
                      className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-primary)]"
                    >
                      <span className="truncate font-mono">{item.modelId}</span>
                      <span className="shrink-0 text-[var(--status-warning)]">
                        {t("quotaCooldownMins", { mins: remainMins, count: item.retryAttempt })}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Compact Graphical Official Quota Bars */}
          {!isUnauth && (
            <div className="mt-2">
              <OfficialQuotaBars
                snapshot={officialSnapshot}
                loading={fetchingOfficial}
                onFetch={() => void handleManualRefresh()}
                compact
                hideHeaderAction
              />
            </div>
          )}

          {/* Unified Compact Local SQLite Usage & Model Breakdown Card */}
          <div className="mt-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
            <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-medium text-[var(--text-secondary)]">
              <span>{t("quotaLocalTrackingTitle")}</span>
              {groups.length > 0 && (
                <span className="font-mono text-[9.5px] text-[var(--text-muted)]">5h / 7d</span>
              )}
            </div>
            <div className="grid grid-cols-3 divide-x divide-[var(--border-subtle)] rounded-md bg-[var(--ds-tile)] py-1.5">
              <div className="px-2">
                <div className="text-[9.5px] text-[var(--text-muted)]">{t("quotaWindow5h")}</div>
                <div className="mt-0.5 font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                  {formatCompactTokens(quotaStatus?.window5h?.totalTokens ?? 0)}
                </div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: quotaStatus?.window5h?.turns ?? 0 })}
                </div>
              </div>
              <div className="px-2">
                <div className="text-[9.5px] text-[var(--text-muted)]">{t("quotaWindow24h")}</div>
                <div className="mt-0.5 font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                  {formatCompactTokens(quotaStatus?.window24h?.totalTokens ?? 0)}
                </div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: quotaStatus?.window24h?.turns ?? 0 })}
                </div>
              </div>
              <div className="px-2">
                <div className="text-[9.5px] text-[var(--text-muted)]">{t("quotaWindow7d")}</div>
                <div className="mt-0.5 font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                  {formatCompactTokens(quotaStatus?.window7d?.totalTokens ?? 0)}
                </div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: quotaStatus?.window7d?.turns ?? 0 })}
                </div>
              </div>
            </div>

            {groups.length > 0 && (
              <div className="mt-2 flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-1.5">
                {groups.map((g) => {
                  const widthPct = Math.max(6, Math.round((g.tokens7d / maxGroup7d) * 100));
                  const groupRateLimited = rateLimitedGroups.has(g.group);
                  return (
                    <div key={g.group} className="flex flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-[var(--text-primary)]">{g.label}</span>
                          {groupRateLimited && (
                            <span className="rounded bg-[var(--status-warning)]/18 px-1 py-0.5 text-[9.5px] font-medium text-[var(--status-warning)]">
                              429
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                          {formatCompactTokens(g.tokens5h)} / {formatCompactTokens(g.tokens7d)}
                        </span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--ds-tile)]">
                        <div
                          style={{ width: `${widthPct}%` }}
                          className={`h-full rounded-full transition-all ${
                            groupRateLimited
                              ? "bg-[var(--status-warning)]"
                              : "bg-[var(--status-running)]/75"
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                openSettings("models-auth");
              }}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <span>{t("quotaOpenSettingsFullBtn")}</span>
              <ArrowUpRight className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={launchingCli}
              onClick={() => void handleOpenOfficialCliUsage()}
              title={t("quotaOpenCliUsageBtn")}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>CLI</span>
            </button>
          </div>

          <div
            title={t("quotaComplianceFootnote")}
            className="mt-1.5 flex items-center gap-1 truncate text-[10px] text-[var(--text-muted)]"
          >
            <ShieldCheck className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
            <span className="truncate">{t("quotaComplianceFootnote")}</span>
          </div>
        </div>
      )}
    </div>
  );
}
