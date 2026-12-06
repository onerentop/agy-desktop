import type { TranscriptBlock } from "@agy-desktop/shared";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import {
  computeTranscriptWindow,
  DEFAULT_VISIBLE_TRANSCRIPT_SEGMENTS,
  TRANSCRIPT_WINDOW_STEP,
} from "../../../lib/markdownStreaming.ts";
import { useAppStore } from "../../../stores/appStore.ts";
import { evaluateAutoScrollPin } from "../autoScrollUtils.ts";
import type { AppStoreState } from "../chatPaneUtils.ts";
import type { TranscriptSegment } from "../turnProcessModel.ts";

export interface UseChatScrollSyncParams {
  activeSessionId: string | null;
  blocks: TranscriptBlock[];
  userBlocks: TranscriptBlock[];
  transcriptSegments: TranscriptSegment[];
  showLiveOutput: boolean;
  highlightBlockId: string | null;
  transcriptHasMoreBlocks: boolean;
  transcriptLoadingOlder: boolean;
  loadOlderTranscriptBlocks: AppStoreState["loadOlderTranscriptBlocks"];
}

export interface UseChatScrollSyncResult {
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  userMessageRefs: RefObject<Map<string, HTMLDivElement>>;
  blockRefs: RefObject<Map<string, HTMLDivElement>>;
  showScrollBottom: boolean;
  transcriptWindow: ReturnType<typeof computeTranscriptWindow<TranscriptSegment>>;
  expandOlderSegments: (showAll?: boolean) => void;
  scrollToBottom: (smooth?: boolean) => void;
  updateScrollMetrics: () => void;
  handleLiveContentChange: () => void;
  handleWheel: (e: WheelEvent<HTMLDivElement>) => void;
  handleOutlineHighlightBlock: (bid: string) => void;
}

function getSegmentTurnId(seg: TranscriptSegment | undefined): string | null {
  if (!seg) return null;
  if (seg.type === "block") return seg.block.turnId ?? null;
  return seg.turnId ?? null;
}

/**
 * Prevents the trailing transcript window from slicing a Turn in half (which would hide
 * the Turn's user prompt bubble while leaving a dangling process disclosure or reply).
 */
export function alignSegmentWindowStartToTurn(
  segments: readonly TranscriptSegment[],
  startIndex: number,
): number {
  let idx = startIndex;
  const turnId = getSegmentTurnId(segments[idx]);
  if (!turnId) return idx;
  while (idx > 0 && getSegmentTurnId(segments[idx - 1]) === turnId) {
    idx -= 1;
  }
  return idx;
}

export function useChatScrollSync({
  activeSessionId,
  blocks,
  userBlocks,
  transcriptSegments,
  showLiveOutput,
  highlightBlockId,
  transcriptHasMoreBlocks,
  transcriptLoadingOlder,
  loadOlderTranscriptBlocks,
}: UseChatScrollSyncParams): UseChatScrollSyncResult {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const userMessageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const blockRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const isPinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);
  const userScrolledUpRef = useRef(false);
  const prevLastUserBlockRef = useRef<{ sessionId: string | null; blockId: string | null }>({
    sessionId: null,
    blockId: null,
  });
  const outlineHighlightTimerRef = useRef<number | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [visibleSegmentLimit, setVisibleSegmentLimit] = useState(
    DEFAULT_VISIBLE_TRANSCRIPT_SEGMENTS,
  );
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{
    kind: "user" | "block";
    id: string;
  } | null>(null);
  const pendingScrollAdjustRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);

  const findSegmentIndexForBlockId = useCallback(
    (targetBlockId: string): number =>
      transcriptSegments.findIndex((seg) =>
        seg.type === "process"
          ? seg.blockIds.includes(targetBlockId)
          : seg.type === "visual_render"
            ? seg.blockId === targetBlockId
            : seg.block.id === targetBlockId,
      ),
    [transcriptSegments],
  );

  const forcedSegmentIndex = useMemo(() => {
    const targetId = pendingScrollTarget?.id ?? highlightBlockId;
    if (!targetId) return null;
    const idx = findSegmentIndexForBlockId(targetId);
    return idx >= 0 ? idx : null;
  }, [pendingScrollTarget, highlightBlockId, findSegmentIndexForBlockId]);

  const transcriptWindow = useMemo(
    () =>
      computeTranscriptWindow(
        transcriptSegments,
        visibleSegmentLimit,
        forcedSegmentIndex,
        alignSegmentWindowStartToTurn,
      ),
    [transcriptSegments, visibleSegmentLimit, forcedSegmentIndex],
  );

  const expandOlderSegments = useCallback(
    (showAll = false) => {
      const targetSessionId = activeSessionId;
      const el = scrollRef.current;
      if (el) {
        isPinnedRef.current = false;
        pendingScrollAdjustRef.current = {
          prevHeight: el.scrollHeight,
          prevTop: el.scrollTop,
        };
      }
      if (showAll) {
        if (transcriptHasMoreBlocks) {
          void loadOlderTranscriptBlocks(true).then(() => {
            if (useAppStore.getState().activeSessionId === targetSessionId) {
              setVisibleSegmentLimit(Number.MAX_SAFE_INTEGER);
            }
          });
        } else {
          setVisibleSegmentLimit(Math.max(visibleSegmentLimit, transcriptSegments.length));
        }
        return;
      }
      if (transcriptWindow.hiddenCount > 0) {
        setVisibleSegmentLimit((prev) => prev + TRANSCRIPT_WINDOW_STEP);
      } else if (transcriptHasMoreBlocks) {
        setVisibleSegmentLimit((prev) => prev + TRANSCRIPT_WINDOW_STEP * 3);
        void loadOlderTranscriptBlocks(false);
      }
    },
    [
      activeSessionId,
      transcriptHasMoreBlocks,
      loadOlderTranscriptBlocks,
      visibleSegmentLimit,
      transcriptSegments.length,
      transcriptWindow.hiddenCount,
    ],
  );

  useLayoutEffect(() => {
    const adjust = pendingScrollAdjustRef.current;
    if (!adjust || (transcriptWindow.startIndex < 0 && blocks.length < 0)) return;
    const el = scrollRef.current;
    if (!el) return;
    const delta = el.scrollHeight - adjust.prevHeight;
    if (delta > 0) {
      pendingScrollAdjustRef.current = null;
      el.scrollTop = adjust.prevTop + delta;
    } else if (!transcriptLoadingOlder) {
      pendingScrollAdjustRef.current = null;
    }
  }, [transcriptWindow.startIndex, blocks.length, transcriptLoadingOlder]);

  const snapToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el || pendingScrollAdjustRef.current) return;
    programmaticScrollUntilRef.current = performance.now() + 120;
    userScrolledUpRef.current = false;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, []);

  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const shouldSmooth = smooth && !reduced;
    isPinnedRef.current = true;
    userScrolledUpRef.current = false;
    programmaticScrollUntilRef.current = performance.now() + (shouldSmooth ? 650 : 120);
    setShowScrollBottom(false);
    el.scrollTo({
      top: el.scrollHeight,
      behavior: shouldSmooth ? "smooth" : "auto",
    });
    if (!shouldSmooth) {
      lastScrollTopRef.current = el.scrollTop;
    }
  }, []);

  const scrollMetricsRafRef = useRef<number | null>(null);

  const runScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);

    const decision = evaluateAutoScrollPin({
      wasPinned: isPinnedRef.current,
      scrollTop: el.scrollTop,
      prevScrollTop: lastScrollTopRef.current,
      distFromBottom,
      nowMs: performance.now(),
      programmaticScrollUntilMs: programmaticScrollUntilRef.current,
      userScrolledUp: userScrolledUpRef.current,
    });
    lastScrollTopRef.current = el.scrollTop;
    userScrolledUpRef.current = false;
    isPinnedRef.current = decision.pinned;
    setShowScrollBottom(decision.showScrollBottom);
    if (decision.shouldSnapToBottom && !pendingScrollAdjustRef.current) {
      snapToBottom();
    }
  }, [snapToBottom]);

  const runScrollMetricsRef = useRef(runScrollMetrics);
  runScrollMetricsRef.current = runScrollMetrics;

  const updateScrollMetrics = useCallback(() => {
    if (scrollMetricsRafRef.current !== null) return;
    scrollMetricsRafRef.current = window.requestAnimationFrame(() => {
      scrollMetricsRafRef.current = null;
      runScrollMetricsRef.current();
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollMetricsRafRef.current !== null) {
        window.cancelAnimationFrame(scrollMetricsRafRef.current);
        scrollMetricsRafRef.current = null;
      }
      if (outlineHighlightTimerRef.current !== null) {
        window.clearTimeout(outlineHighlightTimerRef.current);
        outlineHighlightTimerRef.current = null;
      }
    };
  }, []);

  // Reset pin when switching sessions
  useEffect(() => {
    if (activeSessionId !== undefined) {
      if (!useAppStore.getState().highlightBlockId) {
        isPinnedRef.current = true;
        userScrolledUpRef.current = false;
        programmaticScrollUntilRef.current = performance.now() + 200;
      }
      prevLastUserBlockRef.current = { sessionId: activeSessionId ?? null, blockId: null };
      setShowScrollBottom(false);
      setVisibleSegmentLimit(DEFAULT_VISIBLE_TRANSCRIPT_SEGMENTS);
      setPendingScrollTarget(null);
      pendingScrollAdjustRef.current = null;
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (!highlightBlockId) return;
    const segIdx = findSegmentIndexForBlockId(highlightBlockId);
    if (segIdx < 0) return;
    const needed = transcriptSegments.length - Math.max(0, segIdx - 2);
    if (needed > visibleSegmentLimit) {
      setVisibleSegmentLimit(needed);
      return;
    }
    const node = blockRefs.current.get(highlightBlockId);
    if (node) {
      isPinnedRef.current = false;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      node.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    }
  }, [
    highlightBlockId,
    findSegmentIndexForBlockId,
    transcriptSegments.length,
    visibleSegmentLimit,
  ]);

  useEffect(() => {
    if (!pendingScrollTarget || transcriptWindow.startIndex < 0) return;
    const refMap =
      pendingScrollTarget.kind === "user" ? userMessageRefs.current : blockRefs.current;
    const node = refMap.get(pendingScrollTarget.id);
    if (!node) return;
    isPinnedRef.current = false;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    node.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    setPendingScrollTarget(null);
  }, [pendingScrollTarget, transcriptWindow.startIndex]);

  const lastUserBlockId = userBlocks[userBlocks.length - 1]?.id ?? null;

  useEffect(() => {
    const prev = prevLastUserBlockRef.current;
    const sameSession = prev.sessionId === (activeSessionId ?? null);
    prevLastUserBlockRef.current = {
      sessionId: activeSessionId ?? null,
      blockId: lastUserBlockId,
    };
    if (!lastUserBlockId) return;
    if (
      sameSession &&
      prev.blockId !== lastUserBlockId &&
      !useAppStore.getState().highlightBlockId
    ) {
      isPinnedRef.current = true;
      userScrolledUpRef.current = false;
      setShowScrollBottom(false);
      snapToBottom();
    }
  }, [activeSessionId, lastUserBlockId, snapToBottom]);

  const handleLiveContentChange = useCallback(() => {
    if (isPinnedRef.current && !pendingScrollAdjustRef.current) {
      snapToBottom();
    }
  }, [snapToBottom]);

  const scrollSignal = blocks.length + transcriptSegments.length + (showLiveOutput ? 1 : 0);

  // Use useLayoutEffect so pinned chat snaps to the bottom synchronously BEFORE paint,
  // preventing 1-frame jank during turn-completion handoff.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || scrollSignal < 0) return;
    if (isPinnedRef.current && !pendingScrollAdjustRef.current) {
      snapToBottom();
    }
  }, [scrollSignal, snapToBottom]);

  // Observe BOTH the scroll viewport and the inner content wrapper so dynamic height changes
  // (topology graphs, tool cards, code blocks, images, disclosure expansion) keep pinned scroll
  // locked at the latest content automatically.
  useEffect(() => {
    if (!activeSessionId) return;
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (isPinnedRef.current && !pendingScrollAdjustRef.current) {
        snapToBottom();
      }
    });
    observer.observe(el);
    const contentEl = contentRef.current;
    if (contentEl) {
      observer.observe(contentEl);
    }
    return () => observer.disconnect();
  }, [activeSessionId, snapToBottom]);

  const handleWheel = useCallback((e: WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0) {
      programmaticScrollUntilRef.current = 0;
      userScrolledUpRef.current = true;
      isPinnedRef.current = false;
    }
  }, []);

  const handleOutlineHighlightBlock = useCallback((bid: string) => {
    useAppStore.setState({ highlightBlockId: bid });
    if (outlineHighlightTimerRef.current !== null) {
      window.clearTimeout(outlineHighlightTimerRef.current);
    }
    outlineHighlightTimerRef.current = window.setTimeout(() => {
      outlineHighlightTimerRef.current = null;
      if (useAppStore.getState().highlightBlockId === bid) {
        useAppStore.setState({ highlightBlockId: null });
      }
    }, 1800);
  }, []);

  return {
    scrollRef,
    contentRef,
    userMessageRefs,
    blockRefs,
    showScrollBottom,
    transcriptWindow,
    expandOlderSegments,
    scrollToBottom,
    updateScrollMetrics,
    handleLiveContentChange,
    handleWheel,
    handleOutlineHighlightBlock,
  };
}
