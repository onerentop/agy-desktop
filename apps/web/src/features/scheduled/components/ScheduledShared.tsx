import type { ScheduledRun } from "@agy-desktop/shared";
import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export function RunStatusBadge({ status }: { status: ScheduledRun["status"] | null }) {
  const { t } = useTranslation();
  if (!status) return null;
  if (status === "running") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-running)]">
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>{t("schedStatusRunning")}</span>
      </span>
    );
  }
  if (status === "completed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
        <CheckCircle2 className="h-3 w-3" />
        <span>{t("schedStatusCompleted")}</span>
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]">
        <AlertTriangle className="h-3 w-3" />
        <span>{t("schedStatusRejected")}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-error)]">
      <XCircle className="h-3 w-3" />
      <span>{t("schedStatusFailed")}</span>
    </span>
  );
}

export function ThemedSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current?.contains(ev.target as Node)) return;
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} className="relative flex flex-col gap-1 text-xs">
      <span className="text-[var(--text-secondary)]">{label}</span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-left text-xs text-[var(--text-primary)] outline-none hover:border-[var(--border-strong)]"
      >
        <span className="truncate">{current?.label ?? "—"}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
      </button>
      {open && (
        <div
          role="listbox"
          className="absolute top-full left-0 z-40 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={opt.value === value}
              onClick={() => {
                onChange(opt.value);
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                opt.value === value
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span className="truncate">{opt.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
