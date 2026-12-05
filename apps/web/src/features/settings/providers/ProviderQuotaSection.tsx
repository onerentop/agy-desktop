import type { AgentBackendStatus } from "@agy-desktop/shared";
import { AlertTriangle, Gauge, Info, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../../../stores/appStore.ts";
import { OfficialQuotaBars } from "../../quota/index.ts";

interface ProviderQuotaSectionProps {
  status: AgentBackendStatus;
}

export function ProviderQuotaSection({ status }: ProviderQuotaSectionProps) {
  const quotaStatusByBackend = useAppStore((s) => s.quotaStatusByBackend);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const applyOfficialQuotaSnapshot = useAppStore((s) => s.applyOfficialQuotaSnapshot);
  const showToast = useAppStore((s) => s.showToast);

  const [fetchingQuota, setFetchingQuota] = useState(false);
  const autoQuotaFetchedIdsRef = useRef<Set<string>>(new Set());

  const instanceQuota = quotaStatusByBackend[status.id] ?? null;

  // Fetch per-instance quota status whenever switching provider or after auth succeeds
  useEffect(() => {
    void status.authState;
    const targetId = status.id;
    let cancelled = false;
    void refreshQuotaStatus(targetId).then(() => {
      if (cancelled) return;
      const latest = useAppStore.getState().quotaStatusByBackend[targetId];
      if (
        latest?.supportsOfficialQuota &&
        !latest.officialQuota &&
        !autoQuotaFetchedIdsRef.current.has(targetId)
      ) {
        autoQuotaFetchedIdsRef.current.add(targetId);
        setFetchingQuota(true);
        void window.agyDesktop.auth
          .fetchOfficialQuota({ backendId: targetId, force: false })
          .then((res) => {
            if (cancelled) return;
            if (res.ok && res.snapshot) {
              applyOfficialQuotaSnapshot(res.snapshot, targetId);
            }
            void refreshQuotaStatus(targetId);
          })
          .catch(() => {})
          .finally(() => {
            if (!cancelled) setFetchingQuota(false);
          });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [status.id, status.authState, refreshQuotaStatus, applyOfficialQuotaSnapshot]);

  const handleRefreshInstanceQuota = async (force: boolean) => {
    if (fetchingQuota) return;
    const targetId = status.id;
    setFetchingQuota(true);
    try {
      if (instanceQuota?.supportsOfficialQuota) {
        const res = await window.agyDesktop.auth.fetchOfficialQuota({
          backendId: targetId,
          force,
        });
        if (res.ok && res.snapshot) {
          applyOfficialQuotaSnapshot(res.snapshot, targetId);
        }
        await refreshQuotaStatus(targetId);
        if (res.ok) {
          if (!res.cached) showToast("已更新最新官方额度", "success");
        } else if (res.error) {
          showToast(res.error, "error");
        }
      } else {
        await refreshQuotaStatus(targetId);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "刷新额度失败", "error");
    } finally {
      setFetchingQuota(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Gauge className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <h4 className="text-xs font-semibold text-[var(--text-primary)]">账户额度与用量统计</h4>
          {instanceQuota?.tierName && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
              <Sparkles className="h-2.5 w-2.5" />
              <span>{instanceQuota.tierName}</span>
            </span>
          )}
          {instanceQuota && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                instanceQuota.state === "available"
                  ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                  : instanceQuota.state === "degraded"
                    ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                    : "bg-[var(--status-error)]/15 text-[var(--status-error)]"
              }`}
            >
              {instanceQuota.state === "available"
                ? "可用"
                : instanceQuota.state === "degraded"
                  ? "受限 / 降级"
                  : "未鉴权"}
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={fetchingQuota}
          onClick={() => void handleRefreshInstanceQuota(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
        >
          <RefreshCw className={`h-3 w-3 ${fetchingQuota ? "animate-spin" : ""}`} />
          <span>
            {fetchingQuota
              ? "查询中..."
              : instanceQuota?.supportsOfficialQuota
                ? "刷新官方额度"
                : "刷新统计"}
          </span>
        </button>
      </div>

      {instanceQuota && (
        <div className="text-[11px] text-[var(--text-secondary)]">
          <span className="text-[var(--text-primary)]">{instanceQuota.summary}</span>
          {instanceQuota.credentialSource && instanceQuota.credentialSource !== "none" && (
            <>
              {" · "}
              <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                {instanceQuota.credentialSource}
              </span>
            </>
          )}
        </div>
      )}

      {instanceQuota?.supportsOfficialQuota ? (
        <div className="space-y-2">
          <OfficialQuotaBars
            snapshot={instanceQuota.officialQuota}
            loading={fetchingQuota}
            onFetch={() => void handleRefreshInstanceQuota(true)}
            hideHeaderAction
            emptyTitle={`查询 ${status.label} 官方额度`}
            emptyDesc="通过本地凭据直查官方剩余百分比（0 Token 消耗，自动缓存并带 HTTP 429 冷却保护）。"
          />
          {instanceQuota.officialQuotaNotice && (
            <div className="flex items-start gap-1.5 rounded-lg border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 px-2.5 py-2 text-[11px] text-[var(--text-secondary)]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />
              <span>{instanceQuota.officialQuotaNotice}</span>
            </div>
          )}
        </div>
      ) : instanceQuota?.officialQuotaNotice ? (
        <div className="flex items-start gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <span>{instanceQuota.officialQuotaNotice}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
          <div className="text-[10px] text-[var(--text-muted)]">5 小时窗口</div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
            {(instanceQuota?.window5h?.totalTokens ?? 0).toLocaleString()}
          </div>
          <div className="text-[10px] text-[var(--text-muted)]">
            {instanceQuota?.window5h?.turns ?? 0} 轮对话
          </div>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
          <div className="text-[10px] text-[var(--text-muted)]">24 小时窗口</div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
            {(instanceQuota?.window24h?.totalTokens ?? 0).toLocaleString()}
          </div>
          <div className="text-[10px] text-[var(--text-muted)]">
            {instanceQuota?.window24h?.turns ?? 0} 轮对话
          </div>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
          <div className="text-[10px] text-[var(--text-muted)]">7 天窗口</div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
            {(instanceQuota?.window7d?.totalTokens ?? 0).toLocaleString()}
          </div>
          <div className="text-[10px] text-[var(--text-muted)]">
            {instanceQuota?.window7d?.turns ?? 0} 轮对话
          </div>
        </div>
      </div>

      {instanceQuota?.rateLimitedModels && instanceQuota.rateLimitedModels.length > 0 && (
        <div className="rounded-lg border border-[var(--status-warning)]/45 bg-[var(--status-warning)]/10 p-2.5 text-[11px]">
          <div className="flex items-center gap-1.5 font-medium text-[var(--status-warning)]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>检测到模型触发频率限制 (HTTP 429)</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {instanceQuota.rateLimitedModels.map((item) => (
              <span
                key={`${item.backendId ?? status.id}-${item.modelId}`}
                className="rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)]"
              >
                {item.modelId} (#{item.retryAttempt})
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
