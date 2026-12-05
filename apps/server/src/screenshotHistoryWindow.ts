import crypto from "node:crypto";

export const DEFAULT_SCREENSHOT_WINDOW_SIZE = 3;
export const MAX_SCREENSHOT_HISTORY_PER_SESSION = 64;
export const ESTIMATED_VISION_TOKENS_PER_SCREENSHOT = 1600;

export interface ScreenshotHistoryEntry {
  seq: number;
  tool: "computer_screenshot" | "browser_screenshot";
  sourceSignature: string;
  label: string;
  width: number;
  height: number;
  savedPath: string | null;
  sha256: string;
  byteLength: number;
  inlineReturned: boolean;
  deduplicatedOfSeq: number | null;
  timestamp: number;
}

export interface ScreenshotWindowDecision {
  entry: ScreenshotHistoryEntry;
  /** Whether the full PNG base64 image block should be attached in the MCP tool result */
  includeInlineImage: boolean;
  /** True when this frame is byte-identical to the immediately preceding frame for the same source */
  unchanged: boolean;
  /** Active sliding-window entries (most recent `windowSize` captures) */
  activeWindow: ScreenshotHistoryEntry[];
  /** Number of older captures outside the active sliding window */
  prunedCount: number;
  /** Cumulative number of inline images sent in this session */
  totalInlineImages: number;
  /** Cumulative number of duplicate image payloads omitted in this session */
  totalDeduplicatedImages: number;
  /** Concise status lines ready to append to the MCP text response */
  summaryLines: string[];
}

interface SessionScreenshotState {
  nextSeq: number;
  entries: ScreenshotHistoryEntry[];
  totalInlineImages: number;
  totalDeduplicatedImages: number;
}

function normalizeSessionKey(sessionId?: string | null): string {
  const trimmed = (sessionId ?? "").trim();
  return trimmed || "__global__";
}

/**
 * Per-session sliding window & visual deduplication tracker for Computer Use and Browser screenshots.
 *
 * - Keeps the latest `windowSize` (default 3) captures in the active window summary.
 * - Omits duplicate base64 PNG payloads when consecutive captures for the same source are byte-identical
 *   (unless `forceImage: true`), immediately saving ~1,600 vision tokens per unchanged frame.
 * - Tracks older pruned frames on disk so the model can still inspect them lazily via `read_file`.
 */
export class ScreenshotHistoryWindow {
  private readonly windowSize: number;
  private readonly sessions = new Map<string, SessionScreenshotState>();

  constructor(windowSize = DEFAULT_SCREENSHOT_WINDOW_SIZE) {
    this.windowSize = Math.max(1, Math.min(10, Math.round(windowSize)));
  }

  getWindowSize(): number {
    return this.windowSize;
  }

  recordCapture(input: {
    sessionId?: string | null;
    tool: "computer_screenshot" | "browser_screenshot";
    sourceSignature: string;
    label: string;
    width: number;
    height: number;
    dataBase64: string;
    savedPath: string | null;
    forceImage?: boolean;
    timestamp?: number;
  }): ScreenshotWindowDecision {
    const key = normalizeSessionKey(input.sessionId);
    let state = this.sessions.get(key);
    if (!state) {
      state = {
        nextSeq: 1,
        entries: [],
        totalInlineImages: 0,
        totalDeduplicatedImages: 0,
      };
      this.sessions.set(key, state);
    }

    const rawBytes = Buffer.from(input.dataBase64, "base64");
    const sha256 = crypto.createHash("sha256").update(rawBytes).digest("hex");
    const prev = state.entries[state.entries.length - 1];
    const unchanged =
      Boolean(prev) &&
      prev?.tool === input.tool &&
      prev?.sourceSignature === input.sourceSignature &&
      prev?.sha256 === sha256;

    const includeInlineImage = !unchanged || Boolean(input.forceImage);
    const seq = state.nextSeq;
    state.nextSeq += 1;

    const entry: ScreenshotHistoryEntry = {
      seq,
      tool: input.tool,
      sourceSignature: input.sourceSignature,
      label: input.label,
      width: input.width,
      height: input.height,
      savedPath: input.savedPath,
      sha256,
      byteLength: rawBytes.length,
      inlineReturned: includeInlineImage,
      deduplicatedOfSeq: !includeInlineImage && prev ? prev.seq : null,
      timestamp: input.timestamp ?? Date.now(),
    };

    state.entries.push(entry);
    if (state.entries.length > MAX_SCREENSHOT_HISTORY_PER_SESSION) {
      state.entries.splice(0, state.entries.length - MAX_SCREENSHOT_HISTORY_PER_SESSION);
    }

    if (includeInlineImage) {
      state.totalInlineImages += 1;
    } else {
      state.totalDeduplicatedImages += 1;
    }

    const totalObserved = seq;
    const activeWindow = state.entries.slice(-this.windowSize);
    const prunedCount = Math.max(0, totalObserved - activeWindow.length);
    const summaryLines: string[] = [];

    if (!includeInlineImage && prev) {
      summaryLines.push(
        `Screenshot window (#${seq}): visual state unchanged from #${prev.seq} (identical PNG; duplicate image payload omitted to save ~${ESTIMATED_VISION_TOKENS_PER_SCREENSHOT} vision tokens; pass forceImage=true to force inline image).`,
      );
    }

    const activeTags = activeWindow.map((item) => `#${item.seq}`).join(", ");
    const savedTokens = state.totalDeduplicatedImages * ESTIMATED_VISION_TOKENS_PER_SCREENSHOT;
    if (prunedCount > 0 || state.totalDeduplicatedImages > 0) {
      const parts = [
        `Screenshot window: active [${activeTags}] (${activeWindow.length}/${this.windowSize})`,
      ];
      if (prunedCount > 0) {
        const oldestActiveSeq = activeWindow[0]?.seq ?? seq;
        parts.push(
          `pruned ${prunedCount} older shot(s) (#1..#${Math.max(1, oldestActiveSeq - 1)} archived to disk; use read_file only if an older frame is needed)`,
        );
      }
      if (savedTokens > 0) {
        parts.push(`saved ~${savedTokens} vision tokens via dedup`);
      }
      summaryLines.push(parts.join(" | "));
    }

    if (includeInlineImage && state.totalInlineImages >= this.windowSize * 2) {
      if (state.totalInlineImages % this.windowSize === 0) {
        summaryLines.push(
          `Context hint: ${state.totalInlineImages} inline screenshots accumulated in this session; prefer pointerless UIA or /compact for long multi-step visual loops.`,
        );
      }
    }

    return {
      entry,
      includeInlineImage,
      unchanged,
      activeWindow,
      prunedCount,
      totalInlineImages: state.totalInlineImages,
      totalDeduplicatedImages: state.totalDeduplicatedImages,
      summaryLines,
    };
  }

  getSessionSnapshot(sessionId?: string | null): {
    windowSize: number;
    activeWindow: ScreenshotHistoryEntry[];
    totalObserved: number;
    prunedCount: number;
    totalInlineImages: number;
    totalDeduplicatedImages: number;
  } {
    const key = normalizeSessionKey(sessionId);
    const state = this.sessions.get(key);
    if (!state) {
      return {
        windowSize: this.windowSize,
        activeWindow: [],
        totalObserved: 0,
        prunedCount: 0,
        totalInlineImages: 0,
        totalDeduplicatedImages: 0,
      };
    }
    const activeWindow = state.entries.slice(-this.windowSize);
    const totalObserved = state.nextSeq - 1;
    return {
      windowSize: this.windowSize,
      activeWindow,
      totalObserved,
      prunedCount: Math.max(0, totalObserved - activeWindow.length),
      totalInlineImages: state.totalInlineImages,
      totalDeduplicatedImages: state.totalDeduplicatedImages,
    };
  }

  clearSession(sessionId: string): void {
    this.sessions.delete(normalizeSessionKey(sessionId));
  }

  rebindSession(fromSessionId: string, toSessionId: string): void {
    const fromKey = normalizeSessionKey(fromSessionId);
    const toKey = normalizeSessionKey(toSessionId);
    if (fromKey === toKey) return;
    const state = this.sessions.get(fromKey);
    if (!state) return;
    this.sessions.delete(fromKey);
    if (!this.sessions.has(toKey)) {
      this.sessions.set(toKey, state);
    }
  }
}
