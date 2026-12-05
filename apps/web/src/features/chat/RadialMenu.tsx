import { Minimize2, PanelRight, Plus, RefreshCw, Settings } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

export interface RadialMenuItem {
  id: string;
  label: string;
  icon: typeof Plus;
  onSelect: () => void;
}

export function RadialMenu({
  x,
  y,
  onClose,
  onNewSession,
  onCompact,
  onToggleWorkPanel,
  onCycleMode,
  onOpenSettings,
}: {
  x: number;
  y: number;
  onClose: () => void;
  onNewSession: () => void;
  onCompact: () => void;
  onToggleWorkPanel: () => void;
  onCycleMode: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useTranslation();

  useEffect(() => {
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-radial-menu]")) return;
      onClose();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const items: RadialMenuItem[] = [
    { id: "new", label: t("radialNewSession"), icon: Plus, onSelect: onNewSession },
    { id: "compact", label: t("radialCompact"), icon: Minimize2, onSelect: onCompact },
    { id: "panel", label: t("radialWorkPanel"), icon: PanelRight, onSelect: onToggleWorkPanel },
    { id: "mode", label: t("radialToggleMode"), icon: RefreshCw, onSelect: onCycleMode },
    { id: "settings", label: t("radialSettings"), icon: Settings, onSelect: onOpenSettings },
  ];

  const radius = 74;
  const cx = Math.min(window.innerWidth - 120, Math.max(120, x));
  const cy = Math.min(window.innerHeight - 120, Math.max(120, y));

  return (
    <div
      data-radial-menu
      role="menu"
      style={{ left: cx, top: cy }}
      className="fixed z-50 -translate-x-1/2 -translate-y-1/2"
    >
      <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-lg backdrop-blur-md">
        <span className="h-2 w-2 rounded-full bg-[var(--accent-neutral)]" />
      </div>
      {items.map((item, idx) => {
        const angle = (idx / items.length) * Math.PI * 2 - Math.PI / 2;
        const dx = Math.round(Math.cos(angle) * radius);
        const dy = Math.round(Math.sin(angle) * radius);
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            style={{ transform: `translate(${dx}px, ${dy}px) translate(-50%, -50%)` }}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className="absolute top-1/2 left-1/2 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap text-[var(--text-primary)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md transition-transform hover:scale-105 hover:bg-[var(--bg-active)]"
          >
            <Icon className="h-3.5 w-3.5 text-[var(--status-running)]" />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
