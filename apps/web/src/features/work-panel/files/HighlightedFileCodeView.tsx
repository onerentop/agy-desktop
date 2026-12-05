import { useEffect, useMemo, useRef, useState } from "react";
import { highlightCodeLazy } from "../../../lib/lazyHighlight.ts";
import { useAppStore } from "../../../stores/appStore.ts";
import { extractShikiLineHtmls } from "./fileUtils.ts";

/**
 * Shiki syntax-highlighted code viewer with clickable line numbers, highlighted line range,
 * and automatic smooth scrolling when jumping to a full-text search hit.
 */
export function HighlightedFileCodeView({
  code,
  language,
  highlightStart,
  highlightEnd,
  jumpNonce,
  onSelectLine,
}: {
  code: string;
  language: string;
  highlightStart: number | null;
  highlightEnd: number | null;
  jumpNonce: number;
  onSelectLine: (lineNo: number, extendRange: boolean) => void;
}) {
  const isDark = useAppStore((s) => s.resolvedIsDark);
  const [shikiHtml, setShikiHtml] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    setShikiHtml(null);
    highlightCodeLazy(code, language || "text", isDark)
      .then((rendered) => {
        if (active) setShikiHtml(rendered);
      })
      .catch(() => {
        if (active) setShikiHtml(null);
      });
    return () => {
      active = false;
    };
  }, [code, language, isDark]);

  const rawLines = useMemo(() => code.split("\n"), [code]);
  const highlightedLines = useMemo(() => extractShikiLineHtmls(shikiHtml), [shikiHtml]);
  const effectiveEnd =
    highlightStart !== null && highlightEnd !== null && highlightEnd >= highlightStart
      ? highlightEnd
      : highlightStart;

  useEffect(() => {
    void jumpNonce;
    void code.length;
    if (!highlightStart || highlightStart < 1) return;
    const container = containerRef.current;
    if (!container) return;
    const raf = window.requestAnimationFrame(() => {
      const target = container.querySelector<HTMLElement>(`[data-line-no="${highlightStart}"]`);
      target?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [highlightStart, jumpNonce, code.length]);

  return (
    <div
      ref={containerRef}
      className="selectable-content min-h-0 flex-1 overflow-auto bg-[var(--bg-canvas)] py-2 font-mono text-[12px] leading-[1.55]"
    >
      <div className="min-w-max">
        {rawLines.map((lineText, idx) => {
          const lineNo = idx + 1;
          const isHighlighted =
            highlightStart !== null &&
            effectiveEnd !== null &&
            lineNo >= highlightStart &&
            lineNo <= effectiveEnd;
          const htmlLine = highlightedLines?.[idx];

          return (
            <div
              key={lineNo}
              data-line-no={lineNo}
              className={`group flex items-stretch px-2 transition-colors ${
                isHighlighted
                  ? "bg-[var(--status-warning-soft)] ring-1 ring-inset ring-[var(--status-warning-border)]"
                  : "hover:bg-[var(--bg-hover)]/50"
              }`}
            >
              <button
                type="button"
                onClick={(e) => onSelectLine(lineNo, e.shiftKey)}
                className={`mr-3 w-9 shrink-0 select-none text-right font-mono text-[11px] tabular-nums transition-colors ${
                  isHighlighted
                    ? "font-semibold text-[var(--status-warning)]"
                    : "text-[var(--text-muted)]/70 group-hover:text-[var(--text-primary)]"
                }`}
              >
                {lineNo}
              </button>
              {htmlLine !== undefined ? (
                <span
                  className="whitespace-pre pr-4 text-[var(--text-primary)]"
                  // biome-ignore lint/security/noDangerouslySetInnerHtml: Shiki static syntax HTML
                  dangerouslySetInnerHTML={{ __html: htmlLine || "&nbsp;" }}
                />
              ) : (
                <span className="whitespace-pre pr-4 text-[var(--text-primary)]">
                  {lineText || " "}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
