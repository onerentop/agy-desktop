import { useRef } from "react";
import { useTranslation } from "react-i18next";

export function ConversationWidthHandles({
  width,
  onLiveChange,
  onCommit,
}: {
  width: number;
  onLiveChange: (next: number) => void;
  onCommit: (next: number) => void;
}) {
  const { t } = useTranslation();
  const latestRef = useRef(width);

  const startDrag = (side: "left" | "right", startX: number) => {
    const startWidth = width;
    latestRef.current = startWidth;
    const onMove = (ev: MouseEvent) => {
      const delta = side === "right" ? (ev.clientX - startX) * 2 : (startX - ev.clientX) * 2;
      const clamped = Math.min(1600, Math.max(640, Math.round(startWidth + delta)));
      latestRef.current = clamped;
      onLiveChange(clamped);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      onCommit(latestRef.current);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const resetWidth = () => {
    onLiveChange(960);
    onCommit(960);
  };

  return (
    <>
      <hr
        aria-orientation="vertical"
        title={t("chatWidthResetHint")}
        onMouseDown={(e) => startDrag("left", e.clientX)}
        onDoubleClick={resetWidth}
        className="absolute top-0 -left-3 m-0 h-full w-2 cursor-col-resize border-0 bg-transparent opacity-0 transition-opacity hover:bg-[var(--border-strong)]/60 hover:opacity-100"
      />
      <hr
        aria-orientation="vertical"
        title={t("chatWidthResetHint")}
        onMouseDown={(e) => startDrag("right", e.clientX)}
        onDoubleClick={resetWidth}
        className="absolute top-0 -right-3 m-0 h-full w-2 cursor-col-resize border-0 bg-transparent opacity-0 transition-opacity hover:bg-[var(--border-strong)]/60 hover:opacity-100"
      />
    </>
  );
}
