/**
 * Splits streaming Markdown into stable completed top-level blocks plus a trailing active block.
 *
 * By freezing completed paragraphs, tables, lists, and closed fenced code / math blocks into
 * unchanged strings, `React.memo` skips re-parsing and re-highlighting prior blocks on every
 * incoming token delta.
 */
export function splitStableMarkdownBlocks(markdown: string): string[] {
  if (!markdown) return [];
  const lines = markdown.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let activeFence: { marker: "`" | "~"; len: number } | null = null;
  let inMathBlock = false;

  const flush = () => {
    const joined = current.join("\n");
    if (joined.trim().length > 0) {
      blocks.push(joined);
    }
    current = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (activeFence) {
      current.push(line);
      const closeMatch = /^(`{3,}|~{3,})\s*$/.exec(trimmed);
      if (
        closeMatch?.[1] &&
        closeMatch[1][0] === activeFence.marker &&
        closeMatch[1].length >= activeFence.len
      ) {
        activeFence = null;
      }
      continue;
    }

    if (inMathBlock) {
      current.push(line);
      if (trimmed === "$$" || (trimmed.endsWith("$$") && trimmed.length > 2)) {
        inMathBlock = false;
      }
      continue;
    }

    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch?.[1]) {
      activeFence = {
        marker: fenceMatch[1][0] as "`" | "~",
        len: fenceMatch[1].length,
      };
      current.push(line);
      continue;
    }

    if (trimmed.startsWith("$$")) {
      current.push(line);
      // Single-line display math `$$ x^2 $$` opens and closes on the same line
      const rest = trimmed.slice(2);
      if (!rest.includes("$$")) {
        inMathBlock = true;
      }
      continue;
    }

    if (trimmed === "") {
      if (current.length > 0) {
        flush();
      }
      continue;
    }

    current.push(line);
  }

  if (current.length > 0) {
    flush();
  }

  return blocks.length > 0 ? blocks : [markdown];
}

export interface CompactionSuggestionInput {
  contextUsed: number | null | undefined;
  contextWindow: number | null | undefined;
  isRunning: boolean;
  dismissed?: boolean;
}

export interface CompactionSuggestionState {
  shouldSuggest: boolean;
  percent: number;
  usedTokens: number;
  windowTokens: number;
}

const COMPACT_RATIO_THRESHOLD = 0.65;
const COMPACT_ABS_TOKEN_THRESHOLD = 160_000;

/**
 * Evaluates whether to surface a non-intrusive one-click `/compact` speedup banner
 * when a session's context occupancy crosses the high-latency threshold.
 */
export function evaluateCompactionSuggestion(
  input: CompactionSuggestionInput,
): CompactionSuggestionState {
  const used = Math.max(0, Math.floor(input.contextUsed ?? 0));
  const win = Math.max(0, Math.floor(input.contextWindow ?? 0));
  if (input.isRunning || input.dismissed || used <= 0 || win <= 0) {
    return {
      shouldSuggest: false,
      percent: win > 0 ? Math.min(100, Math.round((used / win) * 100)) : 0,
      usedTokens: used,
      windowTokens: win,
    };
  }
  const ratio = used / win;
  const percent = Math.min(100, Math.round(ratio * 100));
  const shouldSuggest = ratio >= COMPACT_RATIO_THRESHOLD || used >= COMPACT_ABS_TOKEN_THRESHOLD;
  return {
    shouldSuggest,
    percent,
    usedTokens: used,
    windowTokens: win,
  };
}

export const DEFAULT_VISIBLE_TRANSCRIPT_SEGMENTS = 36;
export const TRANSCRIPT_WINDOW_STEP = 36;

export interface TranscriptWindowResult<T> {
  startIndex: number;
  hiddenCount: number;
  visibleSegments: T[];
}

/**
 * Keeps only the trailing `visibleCount` transcript segments mounted in DOM by default so
 * long multi-hour sessions avoid mounting hundreds of historical Markdown/image nodes at once.
 * Automatically expands backward when `forceIncludeIndex` targets an earlier collapsed segment,
 * and supports optional start-index alignment (e.g., snapping to a complete Turn boundary).
 */
export function computeTranscriptWindow<T>(
  segments: readonly T[],
  visibleCount: number,
  forceIncludeIndex?: number | null,
  alignStartIndex?: (segments: readonly T[], startIndex: number) => number,
): TranscriptWindowResult<T> {
  const total = segments.length;
  const safeVisible = Math.max(1, Math.floor(visibleCount));
  let startIndex = Math.max(0, total - safeVisible);
  if (
    typeof forceIncludeIndex === "number" &&
    forceIncludeIndex >= 0 &&
    forceIncludeIndex < startIndex
  ) {
    startIndex = Math.max(0, forceIncludeIndex - 2);
  }
  if (startIndex > 0 && alignStartIndex) {
    const aligned = alignStartIndex(segments, startIndex);
    if (Number.isFinite(aligned)) {
      startIndex = Math.max(0, Math.min(startIndex, Math.floor(aligned)));
    }
  }
  return {
    startIndex,
    hiddenCount: startIndex,
    visibleSegments: startIndex === 0 ? (segments as T[]) : segments.slice(startIndex),
  };
}
