import {
  ArrowRightLeft,
  Check,
  Cloud,
  Gauge,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Monitor,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { showToast } from "../../components/ToastHost.tsx";
import { useMobileStore } from "../../stores/mobileStore.ts";
import type { HostProfile } from "../../types/mobile.ts";
import { formatRelativeTime } from "../../utils/format.ts";
import { getKindPill, getLatencyBadgeClass } from "./hostConstants.ts";

export interface PairedHostsSectionProps {
  activeDotClass: string;
  e2eeFingerprints: Record<string, string>;
  probingId: string | null;
  switchingId: string | null;
  onOpenPairNew: (preset?: { baseUrl?: string; name?: string }) => void;
  onSelectHost: (host: HostProfile) => Promise<void>;
  onProbeHost: (hostId: string) => Promise<void>;
}

export function PairedHostsSection({
  activeDotClass,
  e2eeFingerprints,
  probingId,
  switchingId,
  onOpenPairNew,
  onSelectHost,
  onProbeHost,
}: PairedHostsSectionProps) {
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const connectionStatus = useMobileStore((s) => s.connectionStatus);
  const relayAccount = useMobileStore((s) => s.relayAccount);
  const relayHosts = useMobileStore((s) => s.relayHosts);
  const relayLoading = useMobileStore((s) => s.relayLoading);
  const refreshRelayHosts = useMobileStore((s) => s.refreshRelayHosts);
  const connectRelayHost = useMobileStore((s) => s.connectRelayHost);
  const logoutRelay = useMobileStore((s) => s.logoutRelay);
  const removeHost = useMobileStore((s) => s.removeHost);

  return (
    <section>
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 className="m-0 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
          已配对主机 · {hosts.length}
        </h2>
        <button
          type="button"
          onClick={() => onOpenPairNew()}
          className="inline-flex h-7 items-center gap-1 rounded-[8px] px-2 text-[12px] font-semibold text-[var(--accent-brand)] transition hover:bg-[var(--accent-brand-soft)] enabled:active:scale-[0.96]"
        >
          <Plus className="h-3.5 w-3.5 stroke-[2.3]" />
          <span>新增主机</span>
        </button>
      </div>

      {relayAccount ? (
        <div className="porcelain-card mb-3 space-y-2.5 rounded-[16px] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                <Cloud className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-bold text-[var(--text-primary)]">
                  云端账号 · {relayAccount.username}
                </div>
                <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                  {relayAccount.relayUrl}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={relayLoading}
                onClick={() => {
                  void refreshRelayHosts().catch((err) => {
                    showToast(err instanceof Error ? err.message : String(err), "error");
                  });
                }}
                aria-label="刷新云端主机"
                className="porcelain-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-[9px] transition enabled:active:scale-[0.96] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${relayLoading ? "animate-spin text-[var(--accent-brand)]" : ""}`}
                />
              </button>
              <button
                type="button"
                onClick={() => {
                  logoutRelay();
                  showToast("已退出云端中继账号", "default");
                }}
                aria-label="退出云端账号"
                className="porcelain-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-muted)] transition hover:text-[var(--status-error)] enabled:active:scale-[0.96]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {relayHosts.length > 0 ? (
            <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
              {relayHosts.map((rh) => (
                <div
                  key={rh.hostId}
                  className="flex items-center justify-between gap-2 px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        rh.online ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]"
                      }`}
                    />
                    <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                      {rh.name}
                    </span>
                    {rh.e2eePublicKey ? (
                      <span
                        title={
                          e2eeFingerprints[rh.e2eePublicKey]
                            ? `E2EE 安全指纹：${e2eeFingerprints[rh.e2eePublicKey]}`
                            : "已启用端到端加密 (E2EE)"
                        }
                        className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--status-success-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--status-success-fg)]"
                      >
                        <Lock className="h-2.5 w-2.5" />
                        <span>{e2eeFingerprints[rh.e2eePublicKey] || "E2EE"}</span>
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    disabled={!rh.online}
                    onClick={() => {
                      void connectRelayHost(rh)
                        .then((ok) => {
                          showToast(
                            ok ? `已切换到云端主机 ${rh.name}` : "连接失败，请确认桌面端在线",
                            ok ? "success" : "error",
                          );
                        })
                        .catch((err) => {
                          showToast(err instanceof Error ? err.message : String(err), "error");
                        });
                    }}
                    className="shrink-0 rounded-[8px] bg-[var(--accent-brand-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-brand)] transition enabled:active:scale-[0.96] disabled:opacity-45"
                  >
                    {rh.online ? "直连" : "离线"}
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {hosts.length === 0 ? (
        <div className="porcelain-card rounded-[16px] px-4 py-7 text-center">
          <p className="m-0 text-[13px] text-[var(--text-secondary)]">尚未保存任何桌面主机</p>
          <button
            type="button"
            onClick={() => onOpenPairNew()}
            className="btn-cobalt mt-3 inline-flex h-9 items-center gap-1.5 rounded-[11px] px-4 text-[12.5px] font-semibold transition enabled:active:scale-[0.96]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>配对第一台主机</span>
          </button>
        </div>
      ) : (
        <div className="porcelain-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[16px]">
          {hosts.map((host) => {
            const isCurrent = host.id === activeHostId;
            const isSwitching = switchingId === host.id;
            const isProbing = probingId === host.id;
            const kindPill = getKindPill(host.connectionKind);

            const rowDotClass = isCurrent
              ? activeDotClass
              : host.token
                ? "bg-[var(--status-success)]"
                : "bg-[var(--text-muted)]";

            return (
              <div
                key={host.id}
                className={`relative flex flex-col gap-2 px-3.5 py-3 transition-colors ${
                  isCurrent ? "bg-[var(--accent-brand-soft)]" : ""
                }`}
              >
                {isCurrent ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-[var(--accent-brand)]"
                  />
                ) : null}

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void onSelectHost(host)}
                    disabled={isSwitching}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left transition enabled:active:scale-[0.96] disabled:opacity-60"
                  >
                    <span className={`h-2 w-2 shrink-0 rounded-full ${rowDotClass}`} />
                    <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                      {host.name}
                    </span>
                    <span
                      className={`shrink-0 rounded-[6px] border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${kindPill.className}`}
                    >
                      {kindPill.label}
                    </span>
                    {host.e2eePublicKey ? (
                      <span
                        title={
                          e2eeFingerprints[host.e2eePublicKey]
                            ? `E2EE 安全指纹：${e2eeFingerprints[host.e2eePublicKey]}`
                            : "已启用端到端加密 (E2EE)"
                        }
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-[6px] bg-[var(--status-success-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-[var(--status-success-fg)]"
                      >
                        <Lock className="h-2.5 w-2.5" />
                        <span>{e2eeFingerprints[host.e2eePublicKey] || "E2EE"}</span>
                      </span>
                    ) : null}
                    {isCurrent ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[6px] bg-[var(--accent-brand)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                        <Check className="h-2.5 w-2.5 stroke-[2.8]" />
                        <span>{connectionStatus === "live" ? "已连接" : "当前"}</span>
                      </span>
                    ) : null}
                  </button>

                  {host.latencyMs !== null ? (
                    <span
                      className={`shrink-0 rounded-[6px] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${getLatencyBadgeClass(host.latencyMs)}`}
                    >
                      {host.latencyMs} ms
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center justify-between gap-2 pl-4">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                    <span className="truncate font-mono">{host.baseUrl}</span>
                    <span className="shrink-0">·</span>
                    <span className="shrink-0">
                      {host.token ? formatRelativeTime(host.lastConnectedAt) : "未配对"}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {!isCurrent ? (
                      <button
                        type="button"
                        onClick={() => void onSelectHost(host)}
                        disabled={isSwitching}
                        aria-label={host.token ? `切换至 ${host.name}` : `配对 ${host.name}`}
                        title={host.token ? "切换主机" : "去配对"}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                      >
                        {isSwitching ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
                        ) : (
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => void onProbeHost(host.id)}
                      disabled={isProbing}
                      aria-label={`测速 ${host.name}`}
                      title="连通测速"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                    >
                      {isProbing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
                      ) : (
                        <Gauge className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenPairNew({ baseUrl: host.baseUrl, name: host.name })}
                      aria-label={`重新配对 ${host.name}`}
                      title="重新配对"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        removeHost(host.id);
                        showToast(`已删除主机 ${host.name}`, "default");
                      }}
                      aria-label={`删除 ${host.name}`}
                      title="删除主机"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition hover:bg-[var(--status-error-soft)] hover:text-[var(--status-error)] enabled:active:scale-[0.96]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
