import { Minimize2, Power, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function CloseConfirmModal() {
  const { t } = useTranslation();
  const open = useAppStore((s) => s.closeModalOpen);
  const setOpen = useAppStore((s) => s.setCloseModalOpen);
  const updateConfig = useAppStore((s) => s.updateConfig);

  const [remember, setRemember] = useState(false);

  useEffect(() => {
    if (open) setRemember(false);
  }, [open]);

  if (!open) return null;

  const respond = async (action: "tray" | "daemon" | "quit" | "cancel") => {
    setOpen(false);
    if (remember && (action === "tray" || action === "daemon" || action === "quit")) {
      await updateConfig({ closeBehavior: action }).catch(() => {});
    }
    await window.agyDesktop.native.respondCloseRequest({
      action,
      remember,
      behavior: action === "cancel" ? undefined : action,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label={t("cancel")}
        onClick={() => void respond("cancel")}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-[var(--ds-shadow-popover)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {t("closeModalTitle")}
            </h3>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{t("closeModalDesc")}</p>
          </div>
          <button
            type="button"
            onClick={() => void respond("cancel")}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="mt-4 flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-2 text-xs text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
          />
          <span>{t("closeRememberChoice")}</span>
        </label>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => void respond("cancel")}
            className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            onClick={() => void respond("tray")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--ds-tile)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            <span>{t("closeToTrayBtn")}</span>
          </button>
          <button
            type="button"
            onClick={() => void respond("daemon")}
            title="销毁主窗口释放 Chromium 内存，仅保留后台守护与远程中继 24/7 在线"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-neutral)]/50 bg-[var(--accent-neutral)]/10 px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--accent-neutral)]/20"
          >
            <span>后台守护（省内存）</span>
          </button>
          <button
            type="button"
            onClick={() => void respond("quit")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--status-error)] px-3 py-1.5 text-xs font-medium text-[var(--status-contrast)] hover:opacity-90"
          >
            <Power className="h-3.5 w-3.5" />
            <span>{t("closeQuitBtn")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
