import { GripHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { SandboxedPluginFrame } from "./SandboxedPluginFrame.tsx";

function FloatingWidgetWindow({
  id,
  title,
  width,
  height,
  html,
  index,
  onClose,
}: {
  id: string;
  title: string;
  width: number;
  height: number;
  html: string;
  index: number;
  onClose: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [pos, setPos] = useState({ x: 32 + index * 24, y: 72 + index * 24 });
  const draggingRef = useRef(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const onMouseDownHeader = (e: React.MouseEvent) => {
    draggingRef.current = true;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = pos.x;
    const origY = pos.y;

    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      const nextX = Math.max(
        8,
        Math.min(window.innerWidth - width - 8, origX + ev.clientX - startX),
      );
      const nextY = Math.max(
        52,
        Math.min(window.innerHeight - height - 8, origY + ev.clientY - startY),
      );
      setPos({ x: nextX, y: nextY });
    };
    const cleanup = () => {
      draggingRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
      cleanupDragRef.current = null;
    };
    cleanupDragRef.current?.();
    cleanupDragRef.current = cleanup;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  };

  return (
    <div
      style={{ left: pos.x, top: pos.y, width, height: height + 34 }}
      className="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)]"
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Draggable floating widget title bar */}
      <div
        onMouseDown={onMouseDownHeader}
        className="flex h-[34px] shrink-0 cursor-move items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 text-xs"
      >
        <span className="flex items-center gap-1.5 truncate font-medium text-[var(--text-primary)]">
          <GripHorizontal className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <span className="truncate">{title}</span>
        </span>
        <button
          type="button"
          aria-label={t("close")}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => onClose(id)}
          className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <SandboxedPluginFrame
        pluginKey={id}
        title={title}
        html={html}
        className="min-h-0 w-full flex-1 border-0 bg-[var(--bg-surface)]"
      />
    </div>
  );
}

export function PluginFloatingWidgets() {
  const plugins = useAppStore((s) => s.plugins);
  const openFloatingWidgets = useAppStore((s) => s.openFloatingWidgets);
  const toggleFloatingWidget = useAppStore((s) => s.toggleFloatingWidget);

  const activeWidgets = useMemo(() => {
    const out: Array<{ id: string; title: string; width: number; height: number; html: string }> =
      [];
    for (const p of plugins) {
      if (!p.enabled) continue;
      for (const w of p.resolvedWidgets) {
        if (openFloatingWidgets[w.id]) out.push(w);
      }
    }
    return out;
  }, [plugins, openFloatingWidgets]);

  if (activeWidgets.length === 0) return null;

  return (
    <>
      {activeWidgets.map((w, idx) => (
        <FloatingWidgetWindow
          key={w.id}
          id={w.id}
          title={w.title}
          width={w.width}
          height={w.height}
          html={w.html}
          index={idx}
          onClose={(id) => toggleFloatingWidget(id, false)}
        />
      ))}
    </>
  );
}
