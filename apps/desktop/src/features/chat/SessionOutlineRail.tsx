import { stripSessionContextRefTokens, type TranscriptBlock } from "@agy-desktop/shared";
import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { stripProtocolMarkers } from "../../lib/protocolMarkers.ts";
import { parseDelegatedWakeupMessage } from "./SubagentChatCard.tsx";
import { parsePeerWakeupMessage } from "./PeerWakeupCard.tsx";

export interface SessionOutlineItem {
  blockId: string;
  index: number;
  preview: string;
  fullText: string;
  createdAt: number;
}

/**
 * Extracts user-prompt outline anchors from transcript blocks, stripping protocol markers
 * and context-ref chips and filtering internal wakeup prompts.
 */
export function extractSessionOutlineItems(
  blocks: ReadonlyArray<TranscriptBlock>,
): SessionOutlineItem[] {
  const items: SessionOutlineItem[] = [];
  for (const block of blocks) {
    if (block.role !== "user" || block.kind !== "text") continue;
    const raw =
      typeof (block.payload as Record<string, unknown> | undefined)?.text === "string"
        ? ((block.payload as Record<string, unknown>).text as string)
        : "";
    if (!raw.trim()) continue;
    if (parseDelegatedWakeupMessage(raw) || parsePeerWakeupMessage(raw)) continue;

    const cleaned = stripSessionContextRefTokens(stripProtocolMarkers(raw)).trim();
    if (!cleaned) continue;

    const firstLine =
      cleaned
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean) ?? cleaned;
    const preview = firstLine.length > 48 ? `${firstLine.slice(0, 47)}…` : firstLine;

    items.push({
      blockId: block.id,
      index: items.length,
      preview,
      fullText: cleaned,
      createdAt: block.createdAt,
    });
  }
  return items;
}

export function SessionOutlineRail({
  blocks,
  scrollRef,
  hasCollapsedHistory = false,
  onExpandAllHistory,
  onHighlightBlock,
}: {
  blocks: ReadonlyArray<TranscriptBlock>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  hasCollapsedHistory?: boolean;
  onExpandAllHistory?: () => void;
  onHighlightBlock?: (blockId: string) => void;
}) {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const items = useMemo(() => extractSessionOutlineItems(blocks), [blocks]);

  const [expanded, setExpanded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const jumpTimerRef = useRef<number | null>(null);
  const jumpRafRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (jumpTimerRef.current !== null) {
      window.clearTimeout(jumpTimerRef.current);
      jumpTimerRef.current = null;
    }
    if (jumpRafRef.current !== null) {
      window.cancelAnimationFrame(jumpRafRef.current);
      jumpRafRef.current = null;
    }
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  };

  useEffect(() => clearTimers, []);

  const updateActiveFromScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container || items.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    const threshold = containerTop + Math.min(180, container.clientHeight * 0.28);
    let bestIdx = 0;

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item) continue;
      const el = container.querySelector(
        `[data-block-id="${CSS.escape(item.blockId)}"]`,
      ) as HTMLElement | null;
      if (!el) continue;
      const top = el.getBoundingClientRect().top;
      if (top <= threshold) {
        bestIdx = i;
      } else {
        break;
      }
    }
    setActiveIndex(bestIdx);
  }, [items, scrollRef]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || items.length < 2) return;
    let rafId = 0;
    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updateActiveFromScroll();
      });
    };
    updateActiveFromScroll();
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      container.removeEventListener("scroll", onScroll);
    };
  }, [items.length, scrollRef, updateActiveFromScroll]);

  const handleJump = (item: SessionOutlineItem) => {
    const scrollToEl = () => {
      const container = scrollRef.current;
      if (!container) return false;
      const target = container.querySelector(
        `[data-block-id="${CSS.escape(item.blockId)}"]`,
      ) as HTMLElement | null;
      if (!target) return false;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      setActiveIndex(item.index);
      onHighlightBlock?.(item.blockId);
      return true;
    };

    if (!scrollToEl() && hasCollapsedHistory && onExpandAllHistory) {
      onExpandAllHistory();
      if (jumpTimerRef.current !== null) {
        window.clearTimeout(jumpTimerRef.current);
      }
      if (jumpRafRef.current !== null) {
        window.cancelAnimationFrame(jumpRafRef.current);
        jumpRafRef.current = null;
      }
      jumpTimerRef.current = window.setTimeout(() => {
        jumpTimerRef.current = null;
        jumpRafRef.current = window.requestAnimationFrame(() => {
          jumpRafRef.current = null;
          scrollToEl();
        });
      }, 80);
    }
  };

  if (items.length < 2) return null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Hover rail expands floating outline popover
    <div
      className="pointer-events-auto absolute top-1/2 right-2 z-20 -translate-y-1/2 select-none"
      onMouseEnter={() => {
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        if (!expanded && openTimerRef.current === null) {
          openTimerRef.current = window.setTimeout(() => {
            openTimerRef.current = null;
            setExpanded(true);
          }, 140);
        }
      }}
      onMouseLeave={() => {
        if (openTimerRef.current !== null) {
          window.clearTimeout(openTimerRef.current);
          openTimerRef.current = null;
        }
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null;
          setExpanded(false);
        }, 180);
      }}
    >
      {/* Compact vertical tick rail */}
      <div className="flex flex-col items-end gap-[5px] rounded-full px-1.5 py-2">
        {items.slice(-28).map((item) => {
          const isActive = item.index === activeIndex;
          return (
            <button
              key={item.blockId}
              type="button"
              title={`${item.index + 1}. ${item.preview}`}
              onClick={() => handleJump(item)}
              className={`h-[2.5px] rounded-full transition-all ${
                isActive
                  ? "w-4 bg-[var(--status-running)]"
                  : "w-2 bg-[var(--text-muted)]/40 hover:w-3.5 hover:bg-[var(--text-secondary)]"
              }`}
            />
          );
        })}
      </div>

      {/* Expanded floating outline list */}
      {expanded && (
        <div
          role="navigation"
          aria-label={isZh ? "对话大纲" : "Session Outline"}
          className="absolute top-1/2 right-full mr-2 max-h-[60vh] w-[270px] -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)]/95 p-1.5 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          <div className="mb-1 flex items-center justify-between px-2 py-1 text-[10.5px] font-semibold text-[var(--text-muted)]">
            <span>{isZh ? "对话大纲" : "Session Outline"}</span>
            <span className="font-mono">{items.length}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            {items.map((item) => {
              const isActive = item.index === activeIndex;
              const isCopied = copiedId === item.blockId;
              return (
                <div
                  key={item.blockId}
                  className={`group/row flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] transition-colors ${
                    isActive
                      ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleJump(item)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <span className="w-4 shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                      {item.index + 1}.
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.preview}</span>
                  </button>
                  <button
                    type="button"
                    title={isZh ? "复制 Prompt" : "Copy prompt"}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      void navigator.clipboard.writeText(item.fullText);
                      setCopiedId(item.blockId);
                      if (copyTimerRef.current !== null) {
                        window.clearTimeout(copyTimerRef.current);
                      }
                      copyTimerRef.current = window.setTimeout(() => {
                        copyTimerRef.current = null;
                        setCopiedId(null);
                      }, 1500);
                    }}
                    className="shrink-0 rounded p-1 text-[var(--text-muted)] opacity-0 transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] group-hover/row:opacity-100"
                  >
                    {isCopied ? (
                      <Check className="h-3 w-3 text-[var(--status-success)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
