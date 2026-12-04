import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { create } from "zustand";

export type ToastTone = "default" | "success" | "warn" | "error";

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastStoreState {
  toast: ToastItem | null;
  show: (message: string, tone?: ToastTone, durationMs?: number) => void;
  dismiss: () => void;
}

let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useToastStore = create<ToastStoreState>((set) => ({
  toast: null,
  show(message: string, tone: ToastTone = "default", durationMs = 2600) {
    const id = ++toastSeq;
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    set({ toast: { id, message, tone } });
    toastTimer = setTimeout(() => {
      set((state) => (state.toast?.id === id ? { toast: null } : state));
      toastTimer = null;
    }, durationMs);
  },
  dismiss() {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    set({ toast: null });
  },
}));

export function showToast(message: string, tone: ToastTone = "default"): void {
  useToastStore.getState().show(message, tone);
}

export function ToastHost() {
  const toast = useToastStore((s) => s.toast);

  const toneMeta: Record<ToastTone, { border: string; iconColor: string; Icon: typeof Info }> = {
    default: {
      border: "border-[var(--border-subtle)] text-[var(--text-primary)]",
      iconColor: "text-[var(--accent-brand)]",
      Icon: Info,
    },
    success: {
      border: "border-[var(--status-success-border)] text-[var(--text-primary)]",
      iconColor: "text-[var(--status-success)]",
      Icon: CheckCircle2,
    },
    warn: {
      border: "border-[var(--status-warning-border)] text-[var(--text-primary)]",
      iconColor: "text-[var(--status-warning)]",
      Icon: AlertTriangle,
    },
    error: {
      border: "border-[var(--status-error-border)] text-[var(--text-primary)]",
      iconColor: "text-[var(--status-error)]",
      Icon: AlertCircle,
    },
  };

  const activeMeta = toast ? toneMeta[toast.tone] : null;
  const Icon = activeMeta?.Icon ?? Info;
  const isError = toast?.tone === "error";

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-top)+62px)] z-[90] flex justify-center px-4"
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
    >
      {toast && activeMeta ? (
        <div
          key={toast.id}
          className={`glass-surface animate-toast-in pointer-events-none inline-flex max-w-[88vw] items-center gap-2 rounded-2xl border px-3.5 py-2 text-[12.5px] font-medium leading-snug shadow-[var(--shadow-float)] ${activeMeta.border}`}
        >
          <Icon className={`h-3.5 w-3.5 shrink-0 ${activeMeta.iconColor}`} />
          <span className="line-clamp-2">{toast.message}</span>
        </div>
      ) : null}
    </div>
  );
}
