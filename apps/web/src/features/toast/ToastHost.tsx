import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { type ToastItem, useAppStore } from "../../stores/appStore.ts";

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: string) => void }) {
  const { t } = useTranslation();
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(item.durationMs);
  const startedAtRef = useRef(item.createdAt);
  const lastCreatedAtRef = useRef(item.createdAt);

  useEffect(() => {
    if (lastCreatedAtRef.current !== item.createdAt) {
      lastCreatedAtRef.current = item.createdAt;
      remainingRef.current = item.durationMs;
    }
    if (paused) return;
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismiss(item.id);
    }, remainingRef.current);

    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [paused, item.id, item.createdAt, item.durationMs, onDismiss]);

  const Icon = item.kind === "error" ? AlertCircle : item.kind === "success" ? CheckCircle2 : Info;
  const colorClass =
    item.kind === "error"
      ? "border-[var(--status-error)]/40 text-[var(--status-error)]"
      : item.kind === "success"
        ? "border-[var(--status-success)]/40 text-[var(--status-success)]"
        : "border-[var(--border-strong)] text-[var(--text-primary)]";

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Pause toast auto-dismiss timer while hovered
    <div
      role={item.kind === "error" ? "alert" : "status"}
      aria-live={item.kind === "error" ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`pointer-events-auto selectable-content flex max-w-md items-center gap-2.5 rounded-xl border bg-[var(--ds-bg-popover)] px-3.5 py-2.5 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md ${colorClass}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 flex-1 leading-snug text-[var(--text-primary)]">{item.text}</span>
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => onDismiss(item.id)}
        className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  const hostNode = (
    <div className="pointer-events-none fixed top-12 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2 px-4">
      {toasts.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={dismissToast} />
      ))}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(hostNode, document.body) : hostNode;
}
