import type { LanWebUiStatus } from "@agy-desktop/shared";
import { Cloud, Laptop, ShieldOff, Smartphone } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface LanPairedDevicesCardProps {
  pairedDevices: LanWebUiStatus["pairedDevices"];
  onRevoke: (deviceId: string, isRelay: boolean) => Promise<void>;
  onRevokeAll: () => Promise<void>;
}

export function LanPairedDevicesCard({
  pairedDevices,
  onRevoke,
  onRevokeAll,
}: LanPairedDevicesCardProps) {
  const { t } = useTranslation();

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="text-xs font-medium text-[var(--text-primary)]">
          {t("lanPairedDevicesTitle", { count: pairedDevices.length })}
        </div>
        {pairedDevices.length > 0 && (
          <button
            type="button"
            onClick={() => void onRevokeAll()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/40 px-2.5 py-1 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
          >
            <ShieldOff className="h-3 w-3" />
            <span>{t("lanRevokeAllBtn")}</span>
          </button>
        )}
      </div>

      {pairedDevices.length === 0 ? (
        <div className="py-3 text-center text-xs text-[var(--text-muted)]">
          {t("lanNoPairedDevices")}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {pairedDevices.map((dev) => {
            const isRelay = dev.channel === "relay";
            const isMobile =
              /mobile|iphone|android|ipad|okhttp|dalvik|cfnetwork|agy/i.test(dev.userAgent) ||
              /iphone|android|ipad|mobile/i.test(dev.label);
            const isOnline = Boolean(dev.online);
            const connCount = dev.connectedCount ?? 0;
            return (
              <div
                key={dev.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="relative shrink-0">
                    {isMobile ? (
                      <Smartphone className="h-4 w-4 text-[var(--text-secondary)]" />
                    ) : (
                      <Laptop className="h-4 w-4 text-[var(--text-secondary)]" />
                    )}
                    <span
                      className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)] ${
                        isOnline ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]/60"
                      }`}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {dev.label}
                      </span>
                      {isRelay && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-info-soft)] px-1.5 py-0.2 text-[10px] font-medium text-[var(--status-info)]">
                          <Cloud className="h-2.5 w-2.5" />
                          <span>{t("lanDeviceChannelRelay")}</span>
                        </span>
                      )}
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.2 text-[10px] ${
                          isOnline
                            ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                            : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                        }`}
                      >
                        {isOnline
                          ? t("lanDeviceOnline", { count: connCount })
                          : t("lanDeviceOffline")}
                      </span>
                    </div>
                    <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                      {dev.lastIp
                        ? `${dev.lastIp} · `
                        : isRelay
                          ? `${t("lanDeviceChannelRelay")} · `
                          : ""}
                      {t("lanDeviceLastSeen", {
                        time: new Date(dev.lastSeenAt || dev.pairedAt).toLocaleString(),
                      })}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onRevoke(dev.id, isRelay)}
                  className="shrink-0 rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                >
                  {isRelay ? t("lanDisconnectBtn") : t("lanRevokeBtn")}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
