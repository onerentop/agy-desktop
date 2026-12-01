import type { OfficialQuotaBucket, QuotaStatus } from "@agy-desktop/shared";
import { AlertTriangle, Gauge, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { useEffect } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../stores/mobileStore.ts";

export function getMinQuotaPercent(quota: QuotaStatus | null): number | null {
  const groups = quota?.officialQuota?.groups;
  if (!groups || groups.length === 0) return null;
  let minFrac: number | null = null;
  for (const g of groups) {
    for (const b of g.buckets ?? []) {
      if (typeof b.remainingFraction === "number" && Number.isFinite(b.remainingFraction)) {
        if (minFrac === null || b.remainingFraction < minFrac) {
          minFrac = b.remainingFraction;
        }
      }
    }
  }
  if (minFrac === null) return null;
  return Math.max(0, Math.min(100, Math.round(minFrac * 100)));
}

export function formatQuotaResetCountdown(resetTime: string | null | undefined): string {
  if (!resetTime) return "";
  const ts = Date.parse(resetTime);
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return "即将重置";
  const totalMin = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}天${hours > 0 ? `${hours}小时` : ""}后重置`;
  if (hours > 0) return `${hours}小时${mins > 0 ? `${mins}分` : ""}后重置`;
  return `${mins}分钟后重置`;
}

function formatCompactTokens(n: number | undefined): string {
  if (!n || !Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function getBarColorClass(pct: number): string {
  if (pct <= 15) return "bg-[var(--status-error)]";
  if (pct <= 40) return "bg-[var(--status-warning)]";
  return "bg-[var(--status-success)]";
}

function getTextColorClass(pct: number): string {
  if (pct <= 15) return "text-[var(--status-error)]";
  if (pct <= 40) return "text-[var(--status-warning-fg)]";
  return "text-[var(--status-success-fg)]";
}

function QuotaBucketRow({ bucket }: { bucket: OfficialQuotaBucket }) {
  const pct = Math.max(0, Math.min(100, Math.round(bucket.remainingFraction * 100)));
  const resetText = formatQuotaResetCountdown(bucket.resetTime);
  return (
    <div className="flex flex-col gap-1.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className="min-w-0 truncate font-semibold text-[var(--text-primary)]">
          {bucket.name}
        </span>
        <span className={`shrink-0 font-mono font-bold tabular-nums ${getTextColorClass(pct)}`}>
          {pct}%
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-active)]">
        <div
          className={`h-full rounded-full transition-all duration-300 ${getBarColorClass(pct)}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
        <span className="truncate">{bucket.window || bucket.description || "周期配额"}</span>
        {resetText ? <span className="shrink-0 font-mono">{resetText}</span> : null}
      </div>
    </div>
  );
}

export function QuotaSummaryPanel({ compact = false }: { compact?: boolean }) {
  const quota = useMobileStore((s) => s.quota);
  const canQuota = useMobileStore((s) => Boolean(s.capabilities.quota));
  const loadQuota = useMobileStore((s) => s.loadQuota);

  const data = quota.data;
  const groups = data?.officialQuota?.groups ?? [];
  const rateLimits = data?.rateLimitedModels ?? [];

  if (!canQuota && !data) {
    return (
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-3 text-center text-[12px] text-[var(--text-muted)]">
        桌面端尚未开启额度接口，请升级并重启 AGY Desktop。
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Account & Tier Header */}
      <div className="flex items-center justify-between gap-2 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
              {data?.tierName || data?.profileName || "AGY 账号额度"}
            </span>
            {data?.tierMultiple ? (
              <span className="shrink-0 rounded-full bg-[var(--accent-brand-soft)] px-1.5 py-[1px] font-mono text-[10px] font-semibold text-[var(--accent-brand-text)]">
                {data.tierMultiple}
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
            {data?.summary || (quota.loading ? "正在从桌面端获取最新额度…" : "点击右侧刷新获取官方剩余配额")}
          </div>
        </div>
        <button
          type="button"
          disabled={quota.loading}
          onClick={() => void loadQuota({ force: true })}
          aria-label="刷新额度"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition active:scale-95 disabled:opacity-50"
        >
          {quota.loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          <span>刷新</span>
        </button>
      </div>

      {quota.error ? (
        <div className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[11.5px] text-[var(--status-error-fg)]">
          {quota.error}
        </div>
      ) : null}

      {/* Rate limit warnings */}
      {rateLimits.length > 0 ? (
        <div className="rounded-[12px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-2 text-[11.5px] text-[var(--status-warning-fg)]">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>以下模型当前受速率限制</span>
          </div>
          <div className="mt-1 space-y-0.5 text-[11px]">
            {rateLimits.map((rl) => (
              <div key={rl.modelId} className="break-words leading-snug">
                · {rl.modelId}
                {rl.message ? `：${rl.message}` : ""}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Official quota groups & bars */}
      {groups.length > 0 ? (
        <div className="flex flex-col gap-3">
          {groups.map((group) => (
            <div key={group.name} className="flex flex-col gap-1.5">
              <div className="flex flex-col gap-1 px-0.5">
                <span className="text-[11.5px] font-semibold text-[var(--text-secondary)]">
                  {group.name}
                </span>
                {group.models && group.models.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {group.models.map((modelName) => (
                      <span
                        key={modelName}
                        className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] font-normal leading-tight text-[var(--text-secondary)]"
                      >
                        {modelName}
                      </span>
                    ))}
                  </div>
                ) : group.description ? (
                  <span className="text-[11px] font-normal leading-snug text-[var(--text-muted)]">
                    {group.description}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                {group.buckets.map((bucket) => (
                  <QuotaBucketRow key={`${group.name}:${bucket.id}`} bucket={bucket} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : !quota.loading && data ? (
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[11.5px] text-[var(--text-muted)]">
          {data.details || "暂未获取到官方分组配额，可点击上方「刷新」重试。"}
        </div>
      ) : null}

      {/* Local Usage Windows */}
      {!compact && (data?.window5h || data?.window24h || data?.window7d) ? (
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { label: "近 5 小时", win: data?.window5h },
              { label: "近 24 小时", win: data?.window24h },
              { label: "近 7 天", win: data?.window7d },
            ] as const
          ).map(({ label, win }) => (
            <div
              key={label}
              className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 text-center"
            >
              <div className="text-[10.5px] text-[var(--text-muted)]">{label}</div>
              <div className="mt-0.5 font-mono text-[13px] font-bold tabular-nums text-[var(--text-primary)]">
                {formatCompactTokens((win?.inputTokens ?? 0) + (win?.outputTokens ?? 0))}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                {win?.turns ?? 0} 轮对话
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function QuotaSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const canQuota = useMobileStore((s) => Boolean(s.capabilities.quota));
  const fetchedAt = useMobileStore((s) => s.quota.fetchedAt);
  const loadQuota = useMobileStore((s) => s.loadQuota);

  useEffect(() => {
    if (!open || !canQuota) return;
    const stale = !fetchedAt || Date.now() - fetchedAt > 45_000;
    if (stale) {
      void loadQuota({ force: false });
    }
  }, [open, canQuota, fetchedAt, loadQuota]);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <button
        type="button"
        aria-label="关闭额度面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="模型额度"
        className="safe-pb relative z-10 max-h-[82vh] w-full overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-[var(--accent-brand)]" />
            <span className="text-[15px] font-bold text-[var(--text-primary)]">
              模型剩余额度
            </span>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[calc(82vh-68px)] overflow-y-auto px-4 py-3.5">
          <QuotaSummaryPanel />
        </div>
      </div>
    </div>
  );
}
