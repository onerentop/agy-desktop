import { Check, Copy, Languages, MessageSquareQuote, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

export function buildQuoteMarkdown(selectedText: string): string {
  const cleaned = selectedText.trim();
  if (!cleaned) return "";
  const quoted = cleaned
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");
  return `${quoted}\n\n`;
}

export function buildSelectionActionPrompt(
  action: "explain" | "translate",
  selectedText: string,
  locale?: string | null,
): string {
  const quote = buildQuoteMarkdown(selectedText);
  if (!quote) return "";
  const isZh = (locale ?? "zh-CN").toLowerCase().startsWith("zh");
  if (action === "explain") {
    return isZh
      ? `${quote}请结合上下文，通俗清晰地解释上面这段内容。`
      : `${quote}Please explain the excerpt above clearly in context.`;
  }
  // Auto-detect CJK ratio to pick translation target direction
  const cjkCount = (selectedText.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const mostlyChinese = cjkCount > selectedText.trim().length * 0.15;
  if (mostlyChinese) {
    return `${quote}Please translate the Chinese excerpt above into natural, accurate English.`;
  }
  return `${quote}请将上面这段内容准确、自然地翻译成简体中文。`;
}

interface FloatingSelectionState {
  text: string;
  x: number;
  y: number;
}

/**
 * Floating selection toolbar mounted via Portal above the active chat transcript.
 * When the user highlights text inside an AI reply, offers one-click Quote, Explain,
 * Translate, and Copy actions.
 */
export function SelectionQuoteBar({
  containerRef,
  disabled,
  locale,
  onQuote,
  onSendPrompt,
  onAskSideChat,
}: {
  containerRef: React.RefObject<HTMLElement | null>;
  disabled?: boolean;
  locale?: string | null;
  onQuote: (quoteBlock: string) => void;
  onSendPrompt: (prompt: string) => void;
  onAskSideChat?: (selectedText: string) => void;
}) {
  const { t } = useTranslation();
  const [selectionState, setSelectionState] = useState<FloatingSelectionState | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let selectionRafId: number | null = null;

    const computeSelection = () => {
      selectionRafId = null;
      const container = containerRef.current;
      if (!container) {
        setSelectionState(null);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionState(null);
        return;
      }
      const text = sel.toString().trim();
      if (text.length < 2) {
        setSelectionState(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const ancestor = range.commonAncestorContainer;
      const ancestorEl =
        ancestor.nodeType === Node.ELEMENT_NODE
          ? (ancestor as HTMLElement)
          : ancestor.parentElement;
      if (!ancestorEl || !container.contains(ancestorEl)) {
        setSelectionState(null);
        return;
      }
      // Never pop over editable textareas/inputs
      if (ancestorEl.closest("textarea, input, [contenteditable='true']")) {
        setSelectionState(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) {
        setSelectionState(null);
        return;
      }
      const centerX = Math.min(window.innerWidth - 180, Math.max(180, rect.left + rect.width / 2));
      const topY = Math.max(52, rect.top - 10);
      setSelectionState({ text: text.slice(0, 2000), x: centerX, y: topY });
    };

    const onMouseUp = () => {
      if (selectionRafId !== null) {
        window.cancelAnimationFrame(selectionRafId);
      }
      selectionRafId = window.requestAnimationFrame(computeSelection);
    };
    const onMouseDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-selection-quote-bar]")) return;
      setSelectionState(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setSelectionState(null);
    };
    const onScroll = () => setSelectionState(null);
    const onBlur = () => setSelectionState(null);

    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    const el = containerRef.current;
    el?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (selectionRafId !== null) {
        window.cancelAnimationFrame(selectionRafId);
        selectionRafId = null;
      }
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
      el?.removeEventListener("scroll", onScroll);
    };
  }, [containerRef]);

  if (!selectionState) return null;

  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    setSelectionState(null);
  };

  const btnCls =
    "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40";

  const bar = (
    <div
      data-selection-quote-bar
      style={{ left: selectionState.x, top: selectionState.y }}
      className="fixed z-[90] flex -translate-x-1/2 -translate-y-full items-center gap-0.5 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
    >
      <button
        type="button"
        onMouseDown={(ev) => ev.preventDefault()}
        onClick={() => {
          onQuote(buildQuoteMarkdown(selectionState.text));
          clearSelection();
        }}
        className={btnCls}
      >
        <MessageSquareQuote className="h-3 w-3" />
        <span>{t("selectionQuoteBtn")}</span>
      </button>
      {onAskSideChat && (
        <button
          type="button"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => {
            onAskSideChat(selectionState.text);
            clearSelection();
          }}
          className={btnCls}
        >
          <Sparkles className="h-3 w-3" />
          <span>{locale?.startsWith("zh") ? "侧边追问" : "Side Chat"}</span>
        </button>
      )}
      <button
        type="button"
        disabled={disabled}
        onMouseDown={(ev) => ev.preventDefault()}
        onClick={() => {
          onSendPrompt(buildSelectionActionPrompt("explain", selectionState.text, locale));
          clearSelection();
        }}
        className={btnCls}
      >
        <Sparkles className="h-3 w-3" />
        <span>{t("selectionExplainBtn")}</span>
      </button>
      <button
        type="button"
        disabled={disabled}
        onMouseDown={(ev) => ev.preventDefault()}
        onClick={() => {
          onSendPrompt(buildSelectionActionPrompt("translate", selectionState.text, locale));
          clearSelection();
        }}
        className={btnCls}
      >
        <Languages className="h-3 w-3" />
        <span>{t("selectionTranslateBtn")}</span>
      </button>
      <span className="mx-0.5 h-3.5 w-px bg-[var(--border-subtle)]" />
      <button
        type="button"
        onMouseDown={(ev) => ev.preventDefault()}
        onClick={() => {
          void navigator.clipboard.writeText(selectionState.text);
          setCopied(true);
          if (copyTimerRef.current !== null) {
            window.clearTimeout(copyTimerRef.current);
          }
          copyTimerRef.current = window.setTimeout(() => {
            copyTimerRef.current = null;
            setCopied(false);
            clearSelection();
          }, 500);
        }}
        title={t("copy")}
        className={btnCls}
      >
        {copied ? (
          <Check className="h-3 w-3 text-[var(--status-success)]" />
        ) : (
          <Copy className="h-3 w-3" />
        )}
      </button>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(bar, document.body) : bar;
}
