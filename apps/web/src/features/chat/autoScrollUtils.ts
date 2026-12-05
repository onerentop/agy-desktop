export const AUTO_SCROLL_REPIN_THRESHOLD_PX = 64;
export const AUTO_SCROLL_UNPIN_THRESHOLD_PX = 72;

export interface AutoScrollPinInput {
  /** Current `wasPinned` ref value before this scroll event. */
  wasPinned: boolean;
  /** Current container `scrollTop`. */
  scrollTop: number;
  /** Last observed container `scrollTop`. */
  prevScrollTop: number;
  /** `scrollHeight - scrollTop - clientHeight`. */
  distFromBottom: number;
  /** Current timestamp in ms (`performance.now()`). */
  nowMs: number;
  /** Timestamp until which scroll events are caused by programmatic scrolling. */
  programmaticScrollUntilMs: number;
  /** Whether the user is actively dragging the scrollbar / touching / wheeling up. */
  userScrolledUp: boolean;
}

export interface AutoScrollPinResult {
  pinned: boolean;
  showScrollBottom: boolean;
  /** True when content grew while pinned and the caller should immediately snap back to bottom. */
  shouldSnapToBottom: boolean;
}

/**
 * Pure state machine deciding whether a streaming chat scroll container should stay pinned to the
 * bottom. Distinguishes genuine user upward scroll from programmatic scroll-to-bottom animations
 * and rapid DOM height growth (new tool cards, topology graphs, markdown code blocks).
 */
export function evaluateAutoScrollPin(input: AutoScrollPinInput): AutoScrollPinResult {
  const {
    wasPinned,
    scrollTop,
    prevScrollTop,
    distFromBottom,
    nowMs,
    programmaticScrollUntilMs,
    userScrolledUp,
  } = input;

  // User explicitly scrolled up (wheel up / touch drag up / scrollbar drag up)
  const movedUpward = scrollTop < prevScrollTop - 2;
  if (userScrolledUp && distFromBottom > AUTO_SCROLL_UNPIN_THRESHOLD_PX) {
    return { pinned: false, showScrollBottom: true, shouldSnapToBottom: false };
  }

  // Within programmatic scroll window (smooth scroll button or instant follow): never unpin
  if (nowMs < programmaticScrollUntilMs) {
    return {
      pinned: true,
      showScrollBottom: false,
      shouldSnapToBottom: false,
    };
  }

  // Close enough to bottom -> always pin (forgiving threshold so streaming growth doesn't block re-pin)
  if (distFromBottom <= AUTO_SCROLL_REPIN_THRESHOLD_PX) {
    return {
      pinned: true,
      showScrollBottom: false,
      shouldSnapToBottom: false,
    };
  }

  // Farther than unpin threshold:
  // - If user scrolled upward, unlock immediately so they can read history undisturbed.
  // - If we were already pinned and scrollTop did NOT move upward, the gap was caused by content
  //   expanding downward (e.g. a new card/diagram rendered) -> stay pinned and snap to bottom!
  if (wasPinned && !movedUpward && !userScrolledUp) {
    return {
      pinned: true,
      showScrollBottom: false,
      shouldSnapToBottom: true,
    };
  }

  if (distFromBottom > AUTO_SCROLL_UNPIN_THRESHOLD_PX) {
    return {
      pinned: false,
      showScrollBottom: true,
      shouldSnapToBottom: false,
    };
  }

  return {
    pinned: wasPinned,
    showScrollBottom: !wasPinned,
    shouldSnapToBottom: false,
  };
}
