import { Lock, ShieldAlert } from "lucide-react";
import { useMobileStore } from "../../stores/mobileStore.ts";
import type { HostProfile } from "../../types/mobile.ts";
import { getConnectionKindLabel } from "../../utils/format.ts";
import { CAPABILITY_ITEMS } from "./hostConstants.ts";

export interface SecurityAndCapabilitiesCardProps {
  activeHost: HostProfile | null;
  bridgeLabel: string;
  enabledCapCount: number;
}

export function SecurityAndCapabilitiesCard({
  activeHost,
  bridgeLabel,
  enabledCapCount,
}: SecurityAndCapabilitiesCardProps) {
  const activeRouteUrl = useMobileStore((s) => s.activeRouteUrl);
  const activeRouteKind = useMobileStore((s) => s.activeRouteKind);
  const activeRouteUpgraded = useMobileStore((s) => s.activeRouteUpgraded);
  const deviceLabel = useMobileStore((s) => s.deviceLabel);
  const capabilities = useMobileStore((s) => s.capabilities);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const setHostPreferDirectLan = useMobileStore((s) => s.setHostPreferDirectLan);

  return (
    <section>
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 className="m-0 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
          安全策略与能力矩阵
        </h2>
        {activeHost ? (
          <span className="truncate font-mono text-[11px] text-[var(--text-muted)]">
            {activeHost.name}
          </span>
        ) : null}
      </div>

      <div className="porcelain-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[16px]">
        <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
          <span className="text-[12.5px] text-[var(--text-secondary)]">连接路由</span>
          <span className="truncate text-right text-[12.5px] font-medium text-[var(--text-primary)]">
            {activeHost
              ? activeRouteUpgraded && activeRouteKind
                ? `${getConnectionKindLabel(activeRouteKind)}（已从公网自动提速）`
                : getConnectionKindLabel(activeRouteKind ?? activeHost.connectionKind)
              : "未选择"}
            <span className="text-[var(--text-muted)]"> · {bridgeLabel}</span>
          </span>
        </div>

        {activeHost && activeHost.connectionKind === "tunnel" ? (
          <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-[12.5px] text-[var(--text-secondary)]">
                同 Wi-Fi 自动局域网直连
              </div>
              <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                {activeRouteUpgraded && activeRouteUrl
                  ? `当前直连：${activeRouteUrl}`
                  : activeHost.directUrls?.length
                    ? `已缓存 ${activeHost.directUrls.length} 个直连候选，出门自动回落公网`
                    : "连接公网主机后自动探测局域网 / Tailscale 直连"}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={activeHost.preferDirectLan !== false}
              aria-label="同 Wi-Fi 自动局域网直连"
              onClick={() =>
                setHostPreferDirectLan(activeHost.id, activeHost.preferDirectLan === false)
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                activeHost.preferDirectLan !== false
                  ? "bg-[var(--accent-brand)]"
                  : "bg-[var(--bg-active)]"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                  activeHost.preferDirectLan !== false ? "translate-x-[22px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>
        ) : null}

        <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
          <span className="text-[12.5px] text-[var(--text-secondary)]">本机标识</span>
          <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
            {deviceLabel || "未命名设备"}
          </span>
        </div>

        <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
          <span className="text-[12.5px] text-[var(--text-secondary)]">远程 Full Access</span>
          {allowRemoteFullAccess ? (
            <span className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--status-warning-fg)]">
              <ShieldAlert className="h-3 w-3" />
              <span>已允许远程放行</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--status-success-fg)]">
              <Lock className="h-3 w-3" />
              <span>受桌面策略保护</span>
            </span>
          )}
        </div>

        <div className="px-3.5 py-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12.5px] text-[var(--text-secondary)]">服务端能力</span>
            <span className="font-mono text-[11px] font-semibold text-[var(--accent-brand)]">
              {enabledCapCount}/{CAPABILITY_ITEMS.length}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CAPABILITY_ITEMS.map((item) => {
              const enabled = Boolean(capabilities[item.key]);
              return (
                <span
                  key={item.key}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] border px-2 py-1 text-[11px] font-medium leading-none ${
                    enabled
                      ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)] line-through"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      enabled ? "bg-[var(--accent-brand)]" : "bg-[var(--text-muted)]"
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
