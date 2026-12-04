import {
  type AgentBackendStatus,
  isConfiguredProviderInstance,
  type QuotaStatus,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowUpRight,
  Gauge,
  Info,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import {
  buildPillTooltipSummary,
  formatFetchedAgo,
  OfficialQuotaBars,
  summarizeOfficialPillMetrics,
} from "./OfficialQuotaBars.tsx";

const AGY_POPOVER_SWR_FRESH_MS = 60_000;
const CLAUDE_POPOVER_SWR_FRESH_MS = 15 * 60_000;
const PROVIDER_POPOVER_SWR_FRESH_MS = 5 * 60_000;

function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(tokens >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(tokens));
}

function shortenProviderLabel(label: string): string {
  const cleaned = label
    .replace(/\s*\(ACP\)\s*/gi, "")
    .replace(/\s*\(agy\)\s*/gi, "")
    .trim();
  if (cleaned.length <= 12) return cleaned;
  return `${cleaned.slice(0, 11)}…`;
}

function getShortPillBadge(
  backendId: string,
  backendStatus: AgentBackendStatus | undefined,
  quota: QuotaStatus | null,
  t: (k: string) => string,
): string {
  if (backendId === "antigravity") {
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

  const tier = quota?.tierName?.trim();
  if (tier) {
    if (/claude max 20x/i.test(tier)) return "Max 20x";
    if (/claude max 5x/i.test(tier)) return "Max 5x";
    if (/claude max/i.test(tier)) return "Claude Max";
    if (/claude pro/i.test(tier)) return "Claude Pro";
    return tier.length > 14 ? `${tier.slice(0, 13)}…` : tier;
  }
  const label = quota?.backendLabel ?? backendStatus?.label ?? backendId;
  return shortenProviderLabel(label);
}

export function QuotaPopover() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const config = useAppStore((s) => s.config);
  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const backends = useAppStore((s) => s.backends);
  const quotaStatusAgy = useAppStore((s) => s.quotaStatus);
  const quotaStatusByBackend = useAppStore((s) => s.quotaStatusByBackend);
  const authStatus = useAppStore((s) => s.authStatus);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const applyOfficialQuotaSnapshot = useAppStore((s) => s.applyOfficialQuotaSnapshot);
  const openSettings = useAppStore((s) => s.openSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [open, setOpen] = useState(false);
  const [fetchingOfficial, setFetchingOfficial] = useState(false);
  const [launchingCli, setLaunchingCli] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeSessionBackendId = useMemo(() => {
    const active = activeSessionId ? sessions.find((s) => s.id === activeSessionId) : undefined;
    const raw = active?.backendId?.trim() || config.defaultBackendId?.trim() || "antigravity";
    return raw || "antigravity";
  }, [activeSessionId, sessions, config.defaultBackendId]);

  const [viewedBackendId, setViewedBackendId] = useState<string>(activeSessionBackendId);

  const persistedBackendIds = useMemo(
    () => new Set((config.agentBackends ?? []).map((b) => b.id)),
    [config.agentBackends],
  );

  const selectableBackends = useMemo(() => {
    const configured = backends.filter(
      (b) => b.enabled && (b.id === "antigravity" || isConfiguredProviderInstance(b, persistedBackendIds)),
    );
    const ordered = [...configured].sort((a, b) => {
      if (a.id === "antigravity") return -1;
      if (b.id === "antigravity") return 1;
      return a.label.localeCompare(b.label);
    });
    if (!ordered.some((b) => b.id === activeSessionBackendId)) {
      const hit = backends.find((b) => b.id === activeSessionBackendId);
      if (hit) ordered.push(hit);
    }
    return ordered;
  }, [backends, persistedBackendIds, activeSessionBackendId]);

  // Keep pill & default popover view synced to the active session's backend when switching chats
  useEffect(() => {
    if (!open) {
      setViewedBackendId(activeSessionBackendId);
    }
    void refreshQuotaStatus(activeSessionBackendId);
  }, [activeSessionBackendId, open, refreshQuotaStatus]);

  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    void refreshQuotaStatus(viewedBackendId);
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
  }, [open, viewedBackendId, refreshQuotaStatus]);

  const getQuotaFor = (backendId: string): QuotaStatus | null =>
    quotaStatusByBackend[backendId] ?? (backendId === "antigravity" ? quotaStatusAgy : null);

  // Pill always reflects the active session's backend
  const pillBackendStatus = backends.find((b) => b.id === activeSessionBackendId);
  const pillQuota = getQuotaFor(activeSessionBackendId);
  const pillIsAgy = activeSessionBackendId === "antigravity";
  const pillRateLimited = pillQuota?.rateLimitedModels ?? [];
  const pillHasRateLimit = pillRateLimited.length > 0;
  const pillIsUnauth =
    pillQuota?.state === "unauthenticated" ||
    (pillIsAgy && pillQuota === null && authStatus !== null && !authStatus.authenticated);
  const pillIsLoginWaitingCode = Boolean(pillIsAgy && pillIsUnauth && authStatus?.loginInProgress);
  const pillTokens5h = pillQuota?.window5h?.totalTokens ?? 0;
  const shortPillLabel = pillIsLoginWaitingCode
    ? t("quotaShortWaitingCode")
    : getShortPillBadge(activeSessionBackendId, pillBackendStatus, pillQuota, t);
  const pillOfficialSnapshot = pillQuota?.officialQuota ?? null;
  const pillMetrics = summarizeOfficialPillMetrics(pillOfficialSnapshot);
  const lowestOfficialPct =
    pillMetrics.length > 0 ? Math.min(...pillMetrics.map((m) => m.pct)) : null;

  const pillTooltip =
    buildPillTooltipSummary(pillOfficialSnapshot, isZh, nowMs) ??
    (pillIsAgy
      ? t("quotaPillTooltip")
      : `${pillBackendStatus?.label ?? activeSessionBackendId} · 5h ${formatCompactTokens(pillTokens5h)} tokens`);

  // Popover reflects the currently inspected backend tab (defaults to activeSessionBackendId)
  const viewedBackendStatus = backends.find((b) => b.id === viewedBackendId);
  const viewedQuota = getQuotaFor(viewedBackendId);
  const viewedIsAgy = viewedBackendId === "antigravity";
  const viewedIsClaude =
    viewedQuota?.backendKind === "claude-code" || viewedBackendStatus?.kind === "claude-code";
  const viewedSupportsOfficial =
    viewedQuota?.supportsOfficialQuota ??
    (viewedIsAgy ? Boolean(authStatus?.authenticated) : false);
  const viewedOfficialSnapshot = viewedQuota?.officialQuota ?? null;
  const viewedRateLimited = viewedQuota?.rateLimitedModels ?? [];
  const viewedHasRateLimit = viewedRateLimited.length > 0;
  const viewedIsUnauth =
    viewedQuota?.state === "unauthenticated" ||
    (viewedIsAgy && viewedQuota === null && authStatus !== null && !authStatus.authenticated);
  const viewedHeaderBadge = getShortPillBadge(
    viewedBackendId,
    viewedBackendStatus,
    viewedQuota,
    t,
  );

  const handleFetchOfficialQuota = async (opts?: {
    force?: boolean;
    silentSuccess?: boolean;
    backendId?: string;
  }) => {
    const force = opts?.force === true;
    const silentSuccess = opts?.silentSuccess === true;
    const targetBackendId = opts?.backendId ?? viewedBackendId;
    setFetchingOfficial(true);
    try {
      const res = await window.agyDesktop.auth.fetchOfficialQuota({
        force,
        ...(targetBackendId !== "antigravity" ? { backendId: targetBackendId } : {}),
      });
      if (res.ok && res.snapshot) {
        applyOfficialQuotaSnapshot(res.snapshot, targetBackendId);
        setNowMs(Date.now());
      }
      void refreshQuotaStatus(targetBackendId);
      if (res.ok) {
        if (!silentSuccess && !res.cached) {
          showToast(t("quotaOfficialUpdatedToast"), "success");
        }
      } else if (!silentSuccess) {
        showToast(res.error ?? t("quotaOfficialFailedToast"), "error");
      }
    } catch (err) {
      if (!silentSuccess) {
        showToast(err instanceof Error ? err.message : t("quotaOfficialFailedToast"), "error");
      }
    } finally {
      setFetchingOfficial(false);
    }
  };

  const maybeAutoRefreshOfficial = (targetId: string) => {
    const targetQuota = getQuotaFor(targetId);
    const isAgy = targetId === "antigravity";
    const isClaudeSource = targetQuota?.officialQuotaSource === "claude-oauth";
    const canOfficial =
      targetQuota?.supportsOfficialQuota ?? (isAgy ? !pillIsUnauth : false);
    if (!canOfficial) return;
    const snap = targetQuota?.officialQuota ?? null;
    const freshWindow = isAgy
      ? AGY_POPOVER_SWR_FRESH_MS
      : isClaudeSource
        ? CLAUDE_POPOVER_SWR_FRESH_MS
        : PROVIDER_POPOVER_SWR_FRESH_MS;
    const isFresh = snap != null && Date.now() - snap.fetchedAt < freshWindow;
    if (!isFresh) {
      void handleFetchOfficialQuota({
        force: false,
        silentSuccess: true,
        backendId: targetId,
      });
    }
  };

  const handleToggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      setViewedBackendId(activeSessionBackendId);
      maybeAutoRefreshOfficial(activeSessionBackendId);
    }
  };

  const handleSelectViewedBackend = (backendId: string) => {
    setViewedBackendId(backendId);
    void refreshQuotaStatus(backendId).then(() => {
      maybeAutoRefreshOfficial(backendId);
    });
  };

  const handleManualRefresh = async () => {
    if (!viewedIsUnauth && viewedSupportsOfficial) {
      await handleFetchOfficialQuota({
        force: true,
        silentSuccess: false,
        backendId: viewedBackendId,
      });
    } else {
      await refreshQuotaStatus(viewedBackendId);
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

  const groups = viewedQuota?.byModelGroup ?? [];
  const maxGroup7d = Math.max(1, ...groups.map((g) => g.tokens7d));
  const rateLimitedGroups = new Set(viewedRateLimited.map((r) => r.modelGroup));

  const pillDotClass =
    pillHasRateLimit || (lowestOfficialPct !== null && lowestOfficialPct < 20)
      ? "bg-[var(--status-error)] animate-pulse"
      : pillIsLoginWaitingCode
        ? "bg-[var(--status-warning)] animate-pulse"
        : pillIsUnauth
          ? "bg-[var(--status-error)]"
          : lowestOfficialPct !== null && lowestOfficialPct < 50
            ? "bg-[var(--status-warning)]"
            : "bg-[var(--status-success)]";

  return (
    <div className="relative" data-quota-popover>
      <button
        type="button"
        onClick={() => {
          if (pillIsLoginWaitingCode) {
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
          pillHasRateLimit
            ? "border-[var(--status-warning)]/60 bg-[var(--status-warning)]/12 text-[var(--status-warning)]"
            : open
              ? "border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        }`}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${pillDotClass}`} />
        <span className="max-w-[88px] truncate font-medium">{shortPillLabel}</span>
        {!pillIsUnauth && (
          <span className="hidden items-center gap-1 font-mono text-[10.5px] lg:inline-flex">
            {pillHasRateLimit ? (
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
              <span className="text-[var(--text-muted)]">
                5h {formatCompactTokens(pillTokens5h)}
              </span>
            )}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("quotaPopoverTitle")}
          className="absolute top-full right-0 z-50 mt-1.5 max-h-[82vh] w-[372px] overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-2.5 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          {/* Multi-ACP Provider Switcher (shown when 2+ configured providers exist) */}
          {selectableBackends.length > 1 && (
            <div className="mb-2 flex flex-wrap items-center gap-1 border-b border-[var(--border-subtle)] pb-2">
              {selectableBackends.map((b) => {
                const isSelected = b.id === viewedBackendId;
                const isActiveSession = b.id === activeSessionBackendId;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => handleSelectViewedBackend(b.id)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] transition-colors ${
                      isSelected
                        ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "border-transparent bg-[var(--ds-tile)] text-[var(--text-secondary)] hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span className="max-w-[96px] truncate">{shortenProviderLabel(b.label)}</span>
                    {isActiveSession && (
                      <span
                        title={isZh ? "当前会话后端" : "Active session backend"}
                        className="h-1.5 w-1.5 rounded-full bg-[var(--status-success)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Unified Header: Tier / Provider + Refresh Action */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
              {viewedQuota?.tierName ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/14 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
                  <Sparkles className="h-2.5 w-2.5" />
                  <span className="truncate">{viewedQuota.tierName}</span>
                  {viewedQuota.tierMultiple ? (
                    <span className="font-mono text-[10px] font-semibold opacity-90">
                      {viewedQuota.tierMultiple}
                    </span>
                  ) : null}
                </span>
              ) : (
                <span className="rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                  {viewedHeaderBadge}
                </span>
              )}
              {viewedQuota?.profileName && viewedIsAgy && (
                <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                  {viewedQuota.profileName}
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
                  : viewedOfficialSnapshot
                    ? formatFetchedAgo(viewedOfficialSnapshot.fetchedAt, isZh, nowMs)
                    : t("quotaRefresh")}
              </span>
            </button>
          </div>

          {/* Live HTTP 429 Cooldown Banner */}
          {viewedHasRateLimit && (
            <div className="mt-2 rounded-lg border border-[var(--status-warning)]/45 bg-[var(--status-warning)]/10 p-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--status-warning)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{t("quotaRateLimitBannerTitle")}</span>
              </div>
              <div className="mt-1 flex flex-col gap-0.5">
                {viewedRateLimited.map((item) => {
                  const remainMins = Math.max(1, Math.ceil((item.expiresAt - nowMs) / 60_000));
                  return (
                    <div
                      key={`${item.backendId ?? viewedBackendId}-${item.modelId}`}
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

          {/* Official Quota Bars (Antigravity OAuth & Claude Code OAuth) or Informative Notice */}
          {!viewedIsUnauth && viewedSupportsOfficial ? (
            <div className="mt-2">
              <OfficialQuotaBars
                snapshot={viewedOfficialSnapshot}
                loading={fetchingOfficial}
                onFetch={() => void handleManualRefresh()}
                compact
                hideHeaderAction
                emptyTitle={
                  viewedIsAgy
                    ? undefined
                    : isZh
                      ? `查询 ${shortenProviderLabel(viewedQuota?.backendLabel ?? viewedBackendStatus?.label ?? viewedBackendId)} 官方额度`
                      : `Query ${shortenProviderLabel(viewedQuota?.backendLabel ?? viewedBackendStatus?.label ?? viewedBackendId)} Official Quota`
                }
                emptyDesc={
                  viewedIsAgy
                    ? undefined
                    : viewedIsClaude || viewedQuota?.officialQuotaSource === "claude-oauth"
                      ? isZh
                        ? "通过 Anthropic OAuth 接口直查 5 小时与 7 天剩余百分比（自动缓存 15 分钟防限流）。"
                        : "Queries rolling 5h & 7d subscription usage via Anthropic OAuth (15m cache)."
                      : isZh
                        ? "通过该后端本地凭据直查官方剩余额度百分比（0 Token 消耗，自动缓存防限流）。"
                        : "Directly fetches live remaining quota via local credentials (0 tokens, cached)."
                }
              />
              {viewedQuota?.officialQuotaNotice && (
                <div className="mt-1.5 flex items-start gap-1.5 rounded-md bg-[var(--status-warning)]/10 px-2 py-1.5 text-[10.5px] text-[var(--text-secondary)]">
                  <Info className="mt-0.5 h-3 w-3 shrink-0 text-[var(--status-warning)]" />
                  <span>{viewedQuota.officialQuotaNotice}</span>
                </div>
              )}
            </div>
          ) : !viewedIsUnauth && !viewedIsAgy && viewedQuota?.officialQuotaNotice ? (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-[10.5px] leading-relaxed text-[var(--text-secondary)]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <span>{viewedQuota.officialQuotaNotice}</span>
            </div>
          ) : null}

          {/* Unified Compact Local SQLite Usage & Model Breakdown Card (Scoped per backendId) */}
          <div className="mt-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
            <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-medium text-[var(--text-secondary)]">
              <span>
                {viewedIsAgy
                  ? t("quotaLocalTrackingTitle")
                  : `${shortenProviderLabel(viewedQuota?.backendLabel ?? viewedBackendStatus?.label ?? viewedBackendId)} · ${t("quotaLocalTrackingTitle")}`}
              </span>
              {groups.length > 0 && (
                <span className="font-mono text-[9.5px] text-[var(--text-muted)]">5h / 7d</span>
              )}
            </div>
            <div className="grid grid-cols-3 divide-x divide-[var(--border-subtle)] rounded-md bg-[var(--ds-tile)] py-1.5">
              <div className="px-2">
                <div className="text-[9.5px] text-[var(--text-muted)]">{t("quotaWindow5h")}</div>
                <div className="mt-0.5 font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                  {formatCompactTokens(viewedQuota?.window5h?.totalTokens ?? 0)}
                </div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: viewedQuota?.window5h?.turns ?? 0 })}
                </div>
              </div>
              <div className="px-2">
                <div className="text-[9.5px] text-[var(--text-muted)]">{t("quotaWindow24h")}</div>
                <div className="mt-0.5 font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                  {formatCompactTokens(viewedQuota?.window24h?.totalTokens ?? 0)}
                </div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: viewedQuota?.window24h?.turns ?? 0 })}
                </div>
              </div>
              <div className="px-2">
                <div className="text-[9.5px] text-[var(--text-muted)]">{t("quotaWindow7d")}</div>
                <div className="mt-0.5 font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                  {formatCompactTokens(viewedQuota?.window7d?.totalTokens ?? 0)}
                </div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {t("quotaTurnsCount", { count: viewedQuota?.window7d?.turns ?? 0 })}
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
            {viewedIsAgy && (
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
            )}
          </div>

          <div
            title={
              viewedIsAgy
                ? t("quotaComplianceFootnote")
                : viewedIsClaude || viewedQuota?.officialQuotaSource === "claude-oauth"
                  ? isZh
                    ? "Claude 额度接口强制启用 15 分钟缓存与 429 自动冷却，避免频繁轮询。"
                    : "Claude quota queries enforce 15m caching and automatic 429 cooldown."
                  : isZh
                    ? "多后端官方额度查询自动缓存（5 分钟）并具备 HTTP 429 冷却保护，零 Token 消耗。"
                    : "Multi-provider quota queries are 0-token with 5m caching and 429 cooldown."
            }
            className="mt-1.5 flex items-center gap-1 truncate text-[10px] text-[var(--text-muted)]"
          >
            <ShieldCheck className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
            <span className="truncate">
              {viewedIsAgy
                ? t("quotaComplianceFootnote")
                : viewedIsClaude || viewedQuota?.officialQuotaSource === "claude-oauth"
                  ? isZh
                    ? "15 分钟智能缓存 · 429 自动退避保护"
                    : "15m smart cache · automatic 429 cooldown"
                  : isZh
                    ? "0 Token 直查 · 智能缓存与 429 冷却保护"
                    : "0-token direct query · smart cache & 429 guard"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
