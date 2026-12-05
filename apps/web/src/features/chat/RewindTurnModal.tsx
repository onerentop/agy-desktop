import { GitBranch, History, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export type RewindScope = "both" | "chat_only" | "files_only";

export interface RewindTarget {
  blockId: string;
  turnId: string | null;
  turnSeq?: number | null;
  promptPreview: string;
  hasFileSnapshot: boolean;
}

/**
 * Unified `/rewind` modal combining conversation branch/truncate and Git turn file rollback
 * (Claude Code `/rewind` style) so users can restore chat, files, or both in one click.
 */
export function RewindTurnModal({
  target,
  onClose,
  onConfirm,
}: {
  target: RewindTarget;
  onClose: () => void;
  onConfirm: (scope: RewindScope) => Promise<void>;
}) {
  const { t } = useTranslation();
  const setRewindModalOpen = useAppStore((s) => s.setRewindModalOpen);
  const [scope, setScope] = useState<RewindScope>(target.hasFileSnapshot ? "both" : "chat_only");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setRewindModalOpen(true);
    return () => {
      setRewindModalOpen(false);
    };
  }, [setRewindModalOpen]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !busy) {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, onClose]);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm(scope);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const options: Array<{
    id: RewindScope;
    title: string;
    desc: string;
    disabled?: boolean;
    icon: typeof RotateCcw;
  }> = [
    {
      id: "both",
      title: t("rewindScopeBothTitle"),
      desc: t("rewindScopeBothDesc"),
      disabled: !target.hasFileSnapshot,
      icon: History,
    },
    {
      id: "chat_only",
      title: t("rewindScopeChatTitle"),
      desc: t("rewindScopeChatDesc"),
      icon: GitBranch,
    },
    {
      id: "files_only",
      title: t("rewindScopeFilesTitle"),
      desc: t("rewindScopeFilesDesc"),
      disabled: !target.hasFileSnapshot,
      icon: RotateCcw,
    },
  ];

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("rewindModalTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => {
          if (!busy) onClose();
        }}
        className="fixed inset-0 bg-[var(--bg-scrim-strong)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <History className="h-4 w-4 text-[var(--status-running)]" />
            <span>{t("rewindModalTitle")}</span>
            {target.turnSeq != null && (
              <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                #{target.turnSeq}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4">
          <div className="mb-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              {t("rewindTargetLabel")}
            </div>
            <div className="line-clamp-2 text-[var(--text-primary)]">
              {target.promptPreview || t("rewindUntitledTurn")}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {options.map((opt) => {
              const Icon = opt.icon;
              const selected = scope === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={opt.disabled || busy}
                  onClick={() => setScope(opt.id)}
                  className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    selected
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-[var(--text-primary)]">
                      {opt.title}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      {opt.disabled ? t("rewindNoSnapshotHint") : opt.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-4 py-3">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            <History className="h-3.5 w-3.5" />
            <span>{busy ? t("rewindRunningBtn") : t("rewindConfirmBtn")}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}
