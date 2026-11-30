import {
  extractVisualRenderRef,
  isVisualRenderToolCall,
  type TranscriptBlock,
  type Turn,
  type VisualRenderReference,
} from "@agy-desktop/shared";
import type { LiveToolCall } from "../../stores/appStore.ts";

export type ToolCategory = "read" | "search" | "edit" | "execute" | "other";

export interface NormalizedProcessTool {
  id: string;
  toolCallId: string;
  tool: LiveToolCall;
  category: ToolCategory;
  relativePaths: string[];
  displayLabel: string;
}

export type ProcessEntry =
  | { kind: "thinking"; id: string; text: string }
  | { kind: "tool"; id: string; item: NormalizedProcessTool }
  | { kind: "tool_batch"; id: string; category: "read" | "search"; items: NormalizedProcessTool[] }
  | { kind: "permission"; id: string; toolTitle: string; decision: string }
  | { kind: "ask"; id: string; title: string; declined: boolean; customAnswer: string };

export interface ProcessSummaryCounts {
  readCount: number;
  /** Unique normalized file count across read steps (falls back to unpathed call count). */
  readFileCount: number;
  searchCount: number;
  editCount: number;
  /** Unique normalized file count across edit steps (falls back to unpathed call count). */
  editFileCount: number;
  execCount: number;
  otherToolCount: number;
  totalTools: number;
  thinkingCount: number;
  failedCount: number;
  runningCount: number;
}

export interface TurnProcessSegment {
  type: "process";
  key: string;
  turnId: string | null;
  blockIds: string[];
  entries: ProcessEntry[];
  summary: ProcessSummaryCounts;
  lastBlockId: string;
  /** Segment-scoped start timestamp (ms). Falls back to turn.startedAt when single-segment. */
  startedAt?: number;
  /** Segment-scoped end timestamp (ms), or null while the segment is actively running. */
  endedAt?: number | null;
  /** True when a mid-turn steered user message already follows this segment in the same turn. */
  sealedBySteer?: boolean;
}

export interface SingleBlockSegment {
  type: "block";
  block: TranscriptBlock;
}

export interface VisualRenderSegment {
  type: "visual_render";
  key: string;
  turnId: string | null;
  blockId: string;
  reference: VisualRenderReference;
  status?: LiveToolCall["status"];
}

export type TranscriptSegment = TurnProcessSegment | SingleBlockSegment | VisualRenderSegment;

/**
 * Normalizes Windows/URI paths emitted by ACP tools (e.g., `/E:/workspace/foo.ts` or
 * `file:///E:/workspace/foo.ts` -> `E:/workspace/foo.ts`).
 */
export function normalizeToolPath(rawPath: string): string {
  let cleaned = rawPath.trim();
  if (!cleaned) return "";
  if (/^file:\/\//i.test(cleaned)) {
    cleaned = cleaned.replace(/^file:\/\//i, "");
    try {
      cleaned = decodeURIComponent(cleaned);
    } catch {
      // keep raw if malformed percent-encoding
    }
  }
  cleaned = cleaned.replace(/\\/g, "/");
  // Strip leading slash before Windows drive letters like `/E:/workspace/...`
  cleaned = cleaned.replace(/^\/([A-Za-z]:\/)/, "$1");
  return cleaned;
}

export function toProjectRelativePath(filePath: string, projectPath: string | null): string {
  const normFile = normalizeToolPath(filePath);
  if (!projectPath) return normFile;
  const normProj = normalizeToolPath(projectPath).replace(/\/+$/, "");
  if (!normProj) return normFile;
  if (normFile.toLowerCase().startsWith(`${normProj.toLowerCase()}/`)) {
    return normFile.slice(normProj.length + 1);
  }
  if (normFile.toLowerCase() === normProj.toLowerCase()) {
    return ".";
  }
  return normFile;
}

export function extractUniqueRelativePaths(
  tool: Pick<LiveToolCall, "changedPaths" | "rawInput">,
  projectPath: string | null,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const pushPath = (raw: unknown) => {
    if (typeof raw !== "string" || !raw.trim()) return;
    const rel = toProjectRelativePath(raw, projectPath).replace(/^\.\//, "");
    if (!rel) return;
    const key = rel.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(rel);
    }
  };

  for (const p of tool.changedPaths ?? []) {
    pushPath(p);
  }
  if (tool.rawInput) {
    for (const key of ["path", "Path", "filePath", "file_path", "TargetFile", "relPath"]) {
      pushPath(tool.rawInput[key]);
    }
  }

  return out.slice(0, 6);
}

export function classifyToolCategory(kind: string, title: string): ToolCategory {
  const k = kind.toLowerCase();
  const t = title.toLowerCase();
  if (k === "read" || /\bread\b|read_file|view_file|cat\b/.test(k) || /^file\s+/i.test(title)) {
    if (k === "edit" || k === "write" || /write|edit|delete|remove/.test(k)) return "edit";
    return "read";
  }
  if (k === "search" || /search|grep|glob|find|list_dir|ls/.test(k)) {
    return "search";
  }
  if (k === "edit" || k === "write" || k === "delete" || /write|edit|patch|create|delete/.test(k)) {
    return "edit";
  }
  if (
    k === "execute" ||
    k === "command" ||
    k === "shell" ||
    k === "bash" ||
    /exec|run_command|shell|terminal/.test(k) ||
    /^(get-childitem|git |npm |pnpm |cargo |python |pytest |node )/i.test(t)
  ) {
    return "execute";
  }
  return "other";
}

export function isSubagentPlumbingTool(tool: Pick<LiveToolCall, "title" | "rawInput">): boolean {
  const titleLower = tool.title.toLowerCase();
  if (/\b(?:session_wait|task_status)\b/.test(titleLower)) {
    return true;
  }
  const rawName =
    typeof tool.rawInput?.name === "string" ? tool.rawInput.name.trim().toLowerCase() : "";
  if (rawName === "session_wait" || rawName === "task_status") {
    return true;
  }
  return false;
}

export function formatCompactToolLabel(
  tool: Pick<LiveToolCall, "title" | "kind" | "rawInput" | "changedPaths">,
  category: ToolCategory,
  relativePaths: string[],
  projectPath: string | null,
): string {
  // For deferred MCP proxy calls like `Run mcp_agy-browser_tool_call`, prefer human-readable
  // toolSummary or target tool name so raw plumbing names never leak into the UI.
  if (/(?:^|\s)mcp_[a-z0-9_-]+_tool_call\b/i.test(tool.title) && tool.rawInput) {
    const summary =
      typeof tool.rawInput.toolSummary === "string" ? tool.rawInput.toolSummary.trim() : "";
    const innerName = typeof tool.rawInput.name === "string" ? tool.rawInput.name.trim() : "";
    if (summary) return summary;
    if (innerName) return innerName;
  }
  // For file read/edit tools with a resolved relative path, show the clean relative path instead of `File /E:/.../foo.ts`
  if (
    (category === "read" || category === "edit") &&
    relativePaths.length > 0 &&
    relativePaths[0]
  ) {
    return relativePaths[0];
  }
  let cleaned = tool.title.trim();
  if (/^File\s+/i.test(cleaned)) {
    const rest = cleaned.replace(/^File\s+/i, "").trim();
    const rel = toProjectRelativePath(rest, projectPath);
    if (rel) cleaned = rel;
  } else if (projectPath) {
    const normProj = normalizeToolPath(projectPath).replace(/\/+$/, "");
    if (normProj) {
      // Replace embedded `/E:/project/` or `E:/project/` in titles
      cleaned = cleaned
        .replace(/\\/g, "/")
        .replace(/^\/([A-Za-z]:\/)/, "$1")
        .replace(new RegExp(`/?${normProj.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`, "gi"), "");
    }
  }
  // Collapse multi-line command titles to a single scannable line
  return cleaned.replace(/\s+/g, " ").trim() || tool.kind || "Tool";
}

function summarizeEntries(entries: ProcessEntry[]): ProcessSummaryCounts {
  const counts: ProcessSummaryCounts = {
    readCount: 0,
    readFileCount: 0,
    searchCount: 0,
    editCount: 0,
    editFileCount: 0,
    execCount: 0,
    otherToolCount: 0,
    totalTools: 0,
    thinkingCount: 0,
    failedCount: 0,
    runningCount: 0,
  };
  const uniqueReadPaths = new Set<string>();
  const uniqueEditPaths = new Set<string>();
  let unpathedReadCalls = 0;
  let unpathedEditCalls = 0;

  const countTool = (item: NormalizedProcessTool) => {
    counts.totalTools += 1;
    if (item.category === "read") {
      counts.readCount += 1;
      if (item.relativePaths.length > 0) {
        for (const p of item.relativePaths) uniqueReadPaths.add(p.toLowerCase());
      } else {
        unpathedReadCalls += 1;
      }
    } else if (item.category === "search") {
      counts.searchCount += 1;
    } else if (item.category === "edit") {
      counts.editCount += 1;
      if (item.relativePaths.length > 0) {
        for (const p of item.relativePaths) uniqueEditPaths.add(p.toLowerCase());
      } else {
        unpathedEditCalls += 1;
      }
    } else if (item.category === "execute") {
      counts.execCount += 1;
    } else {
      counts.otherToolCount += 1;
    }

    if (item.tool.status === "failed") counts.failedCount += 1;
    if (item.tool.status === "in_progress" || item.tool.status === "pending") {
      counts.runningCount += 1;
    }
  };

  for (const entry of entries) {
    if (entry.kind === "thinking") {
      counts.thinkingCount += 1;
    } else if (entry.kind === "tool") {
      countTool(entry.item);
    } else if (entry.kind === "tool_batch") {
      for (const item of entry.items) countTool(item);
    }
  }

  counts.readFileCount = uniqueReadPaths.size + unpathedReadCalls;
  counts.editFileCount = uniqueEditPaths.size + unpathedEditCalls;

  return counts;
}

export type RawProcessEntry =
  | { kind: "thinking"; id: string; text: string }
  | { kind: "tool"; id: string; tool: LiveToolCall }
  | { kind: "permission"; id: string; toolTitle: string; decision: string }
  | { kind: "ask"; id: string; title: string; declined: boolean; customAnswer: string };

/**
 * Deduplicates tool calls (both by `toolCallId` and legacy persisted race duplicates where an
 * `in_progress` read for path X was immediately followed by a `completed` read for the same path X),
 * then condenses consecutive `read` or `search` items into compact batches.
 */
export function buildProcessEntries(
  rawEntries: RawProcessEntry[],
  options: {
    projectPath: string | null;
    turnSettled: boolean;
    showThinking: boolean;
  },
): { entries: ProcessEntry[]; summary: ProcessSummaryCounts } {
  // Step 1: Normalize and deduplicate tools by toolCallId (latest wins, preserving order)
  const dedupedRaw: Array<
    | { kind: "thinking"; id: string; text: string }
    | {
        kind: "tool";
        id: string;
        item: NormalizedProcessTool;
        rawStatus: LiveToolCall["status"];
      }
    | { kind: "permission"; id: string; toolTitle: string; decision: string }
    | { kind: "ask"; id: string; title: string; declined: boolean; customAnswer: string }
  > = [];

  const toolIdxByCallId = new Map<string, number>();

  for (const entry of rawEntries) {
    if (entry.kind === "thinking") {
      if (!options.showThinking || !entry.text.trim()) continue;
      dedupedRaw.push(entry);
      continue;
    }
    if (entry.kind !== "tool") {
      dedupedRaw.push(entry);
      continue;
    }

    const rawStatus = entry.tool.status;
    const effectiveTool: LiveToolCall =
      options.turnSettled && (rawStatus === "in_progress" || rawStatus === "pending")
        ? { ...entry.tool, status: "completed" }
        : entry.tool;

    const relativePaths = extractUniqueRelativePaths(effectiveTool, options.projectPath);
    const category = classifyToolCategory(effectiveTool.kind, effectiveTool.title);
    const displayLabel = formatCompactToolLabel(
      effectiveTool,
      category,
      relativePaths,
      options.projectPath,
    );
    const normalized: NormalizedProcessTool = {
      id: entry.id,
      toolCallId: effectiveTool.toolCallId,
      tool: effectiveTool,
      category,
      relativePaths,
      displayLabel,
    };

    const existingIdx = toolIdxByCallId.get(effectiveTool.toolCallId);
    if (existingIdx !== undefined) {
      const prev = dedupedRaw[existingIdx];
      if (prev && prev.kind === "tool") {
        const mergedPaths = [...new Set([...prev.item.relativePaths, ...normalized.relativePaths])];
        dedupedRaw[existingIdx] = {
          kind: "tool",
          id: normalized.id,
          rawStatus,
          item: {
            ...normalized,
            relativePaths: mergedPaths,
            tool: {
              ...prev.item.tool,
              ...normalized.tool,
              rawInput: normalized.tool.rawInput ?? prev.item.tool.rawInput,
              output: normalized.tool.output ?? prev.item.tool.output,
              changedPaths: mergedPaths.length > 0 ? mergedPaths : prev.item.tool.changedPaths,
            },
          },
        };
      }
      continue;
    }

    // Legacy duplicate guard: only merge distinct toolCallIds when the previous entry was an
    // unclosed `in_progress`/`pending` read/search from an earlier unserialized race — never
    // overwrite a genuinely completed earlier read/search step (e.g. reading another line range).
    const lastEntry = dedupedRaw[dedupedRaw.length - 1];
    if (
      lastEntry &&
      lastEntry.kind === "tool" &&
      (lastEntry.rawStatus === "in_progress" || lastEntry.rawStatus === "pending") &&
      lastEntry.item.category === normalized.category &&
      (normalized.category === "read" || normalized.category === "search") &&
      lastEntry.item.displayLabel.toLowerCase() === normalized.displayLabel.toLowerCase()
    ) {
      dedupedRaw[dedupedRaw.length - 1] = {
        kind: "tool",
        id: normalized.id,
        rawStatus,
        item: {
          ...normalized,
          tool: {
            ...lastEntry.item.tool,
            ...normalized.tool,
            rawInput: normalized.tool.rawInput ?? lastEntry.item.tool.rawInput,
            output: normalized.tool.output ?? lastEntry.item.tool.output,
          },
        },
      };
      toolIdxByCallId.set(effectiveTool.toolCallId, dedupedRaw.length - 1);
      continue;
    }

    toolIdxByCallId.set(effectiveTool.toolCallId, dedupedRaw.length);
    dedupedRaw.push({ kind: "tool", id: entry.id, rawStatus, item: normalized });
  }

  // Step 2: Condense consecutive read/search tools (2+) into a single sleek tool_batch
  const condensed: ProcessEntry[] = [];
  for (const entry of dedupedRaw) {
    if (
      entry.kind === "tool" &&
      (entry.item.category === "read" || entry.item.category === "search")
    ) {
      const prev = condensed[condensed.length - 1];
      if (prev && prev.kind === "tool_batch" && prev.category === entry.item.category) {
        prev.items.push(entry.item);
        continue;
      }
      if (prev && prev.kind === "tool" && prev.item.category === entry.item.category) {
        condensed[condensed.length - 1] = {
          kind: "tool_batch",
          id: `batch-${prev.id}`,
          category: entry.item.category,
          items: [prev.item, entry.item],
        };
        continue;
      }
    }
    if (entry.kind === "tool") {
      condensed.push({ kind: "tool", id: entry.id, item: entry.item });
    } else {
      condensed.push(entry);
    }
  }

  return {
    entries: condensed,
    summary: summarizeEntries(condensed),
  };
}

function blockToRawProcessEntry(b: TranscriptBlock): RawProcessEntry {
  const payload = b.payload as Record<string, unknown>;
  if (b.kind === "thinking") {
    return {
      kind: "thinking",
      id: b.id,
      text: typeof payload.text === "string" ? payload.text : "",
    };
  }
  if (b.kind === "tool_call") {
    const tool: LiveToolCall = {
      toolCallId: String(payload.toolCallId ?? b.id),
      title: String(payload.title ?? "Tool"),
      kind: String(payload.kind ?? "other"),
      status: (payload.status as LiveToolCall["status"]) ?? "completed",
      rawInput: payload.rawInput as Record<string, unknown> | undefined,
      output: typeof payload.output === "string" ? payload.output : undefined,
      changedPaths: Array.isArray(payload.changedPaths)
        ? (payload.changedPaths as string[])
        : undefined,
    };
    return { kind: "tool", id: b.id, tool };
  }
  if (b.kind === "permission") {
    return {
      kind: "permission",
      id: b.id,
      toolTitle: String(payload.toolTitle ?? ""),
      decision: String(payload.decision ?? ""),
    };
  }
  const selectedLabels = Array.isArray(payload.selectedLabels)
    ? payload.selectedLabels.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [];
  const customText = typeof payload.customAnswer === "string" ? payload.customAnswer.trim() : "";
  const answerSummary = [...selectedLabels, ...(customText ? [customText] : [])].join(" / ");
  return {
    kind: "ask",
    id: b.id,
    title: String(payload.title ?? ""),
    declined: Boolean(payload.declined),
    customAnswer: answerSummary,
  };
}

/**
 * Returns the start index in `blocks` of the current active streaming segment for
 * `activeRunningTurnId`. When a mid-turn `steered` user block has been inserted, only blocks
 * strictly after the last user block in that turn belong to the active live overlay so
 * pre-steer work stays anchored above the steered guidance bubble.
 */
function findActiveLiveSegmentStart(
  blocks: TranscriptBlock[],
  activeRunningTurnId: string | null,
): number {
  if (!activeRunningTurnId) return 0;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const b = blocks[i];
    if (b && b.turnId === activeRunningTurnId && b.role === "user") {
      return i + 1;
    }
  }
  return 0;
}

/**
 * Merges persisted process blocks for the currently running turn with the live in-memory
 * `streamingTimeline` so earlier steps (e.g. from before a session switch/reload, or persisted
 * permission/ask records) are NEVER dropped while streaming, without creating duplicate entries.
 */
export function mergePersistedAndLiveProcessEntries(
  persistedBlocks: TranscriptBlock[],
  activeRunningTurnId: string | null,
  liveTimeline: ReadonlyArray<
    | { kind: "thinking"; id: string; text: string }
    | { kind: "tool"; id: string; tool: LiveToolCall }
  >,
): RawProcessEntry[] {
  const segStart = findActiveLiveSegmentStart(persistedBlocks, activeRunningTurnId);
  const persistedTurnProcess = activeRunningTurnId
    ? persistedBlocks
        .slice(segStart)
        .filter((b) => b.turnId === activeRunningTurnId && isProcessBlock(b))
        .map(blockToRawProcessEntry)
    : [];

  if (persistedTurnProcess.length === 0) {
    return [...liveTimeline];
  }
  if (liveTimeline.length === 0) {
    return persistedTurnProcess;
  }

  const merged: RawProcessEntry[] = [...persistedTurnProcess];
  const toolIndexByCallId = new Map<string, number>();
  const thinkingIndices: number[] = [];
  for (let i = 0; i < merged.length; i += 1) {
    const item = merged[i];
    if (!item) continue;
    if (item.kind === "tool") {
      toolIndexByCallId.set(item.tool.toolCallId, i);
    } else if (item.kind === "thinking") {
      thinkingIndices.push(i);
    }
  }

  let matchedThinkingCursor = 0;
  for (const liveItem of liveTimeline) {
    if (liveItem.kind === "tool") {
      const existingIdx = toolIndexByCallId.get(liveItem.tool.toolCallId);
      if (existingIdx !== undefined) {
        const prev = merged[existingIdx];
        if (prev && prev.kind === "tool") {
          merged[existingIdx] = {
            kind: "tool",
            id: liveItem.id,
            tool: {
              ...prev.tool,
              ...liveItem.tool,
              rawInput: liveItem.tool.rawInput ?? prev.tool.rawInput,
              output: liveItem.tool.output ?? prev.tool.output,
              changedPaths: liveItem.tool.changedPaths ?? prev.tool.changedPaths,
            },
          };
        }
      } else {
        toolIndexByCallId.set(liveItem.tool.toolCallId, merged.length);
        merged.push(liveItem);
      }
      continue;
    }

    const liveTrim = liveItem.text.trim();
    if (!liveTrim) continue;

    // Match against persisted thinking segments in order (prefix/equality check) to avoid duplicates
    let matchedIdx = -1;
    for (let j = matchedThinkingCursor; j < thinkingIndices.length; j += 1) {
      const idx = thinkingIndices[j];
      if (idx === undefined) continue;
      const existing = merged[idx];
      if (existing && existing.kind === "thinking") {
        const exTrim = existing.text.trim();
        if (exTrim === liveTrim || liveTrim.startsWith(exTrim) || exTrim.startsWith(liveTrim)) {
          matchedIdx = idx;
          matchedThinkingCursor = j + 1;
          break;
        }
      }
    }

    if (matchedIdx !== -1) {
      const existing = merged[matchedIdx];
      if (
        existing &&
        existing.kind === "thinking" &&
        liveItem.text.length >= existing.text.length
      ) {
        merged[matchedIdx] = { ...existing, text: liveItem.text };
      }
    } else {
      thinkingIndices.push(merged.length);
      matchedThinkingCursor = thinkingIndices.length;
      merged.push(liveItem);
    }
  }

  return merged;
}

function isProcessBlock(block: TranscriptBlock): boolean {
  return (
    block.kind === "thinking" ||
    block.kind === "tool_call" ||
    block.kind === "permission" ||
    block.kind === "ask"
  );
}

export function extractVisualRenderFromBlock(block: TranscriptBlock): {
  toolCallId: string;
  reference: VisualRenderReference;
  status?: LiveToolCall["status"];
} | null {
  if (block.kind !== "tool_call") return null;
  const payload = block.payload as Record<string, unknown>;
  const toolCallId = String(payload.toolCallId ?? block.id);
  const status = (payload.status as LiveToolCall["status"]) ?? "completed";
  const toolLike = {
    toolCallId,
    title: typeof payload.title === "string" ? payload.title : undefined,
    kind: typeof payload.kind === "string" ? payload.kind : undefined,
    status,
    rawInput: payload.rawInput,
    output: payload.output,
  };
  if (!isVisualRenderToolCall(toolLike)) return null;
  const reference = extractVisualRenderRef(toolLike);
  if (!reference) return null;
  return {
    toolCallId,
    reference,
    status,
  };
}

/**
 * Separates completed `html_render` visual cards out of live process entries so inline
 * visuals appear immediately above streaming prose without waiting for turn completion.
 */
export function partitionLiveVisualRenders(rawEntries: RawProcessEntry[]): {
  processEntries: RawProcessEntry[];
  visualRenders: Array<{
    key: string;
    reference: VisualRenderReference;
    status?: LiveToolCall["status"];
  }>;
} {
  const completedVisualByCallId = new Map<
    string,
    { key: string; reference: VisualRenderReference; status?: LiveToolCall["status"] }
  >();

  for (const entry of rawEntries) {
    if (entry.kind !== "tool") continue;
    if (!isVisualRenderToolCall(entry.tool)) continue;
    const reference = extractVisualRenderRef(entry.tool);
    if (!reference) continue;
    completedVisualByCallId.set(entry.tool.toolCallId, {
      key: `live-visual-${reference.visualId}-${entry.tool.toolCallId}`,
      reference,
      status: entry.tool.status,
    });
  }

  if (completedVisualByCallId.size === 0) {
    return { processEntries: rawEntries, visualRenders: [] };
  }

  const processEntries: RawProcessEntry[] = [];
  const emittedVisualIds = new Set<string>();
  const visualRenders: Array<{
    key: string;
    reference: VisualRenderReference;
    status?: LiveToolCall["status"];
  }> = [];

  for (const entry of rawEntries) {
    if (entry.kind === "tool" && completedVisualByCallId.has(entry.tool.toolCallId)) {
      const visual = completedVisualByCallId.get(entry.tool.toolCallId);
      if (visual && !emittedVisualIds.has(visual.reference.visualId)) {
        emittedVisualIds.add(visual.reference.visualId);
        visualRenders.push(visual);
      }
      continue;
    }
    processEntries.push(entry);
  }

  return { processEntries, visualRenders };
}

/**
 * Filters out already-persisted blocks belonging to the currently streaming turn when the live
 * stream overlay (`liveProcess` / `streamText`) is actively rendering them. Prevents duplicate
 * "正在执行" process blocks when navigating into an already-running session mid-turn.
 */
export function filterSupersededLiveBlocks(
  blocks: TranscriptBlock[],
  options: {
    activeRunningTurnId: string | null;
    hasLiveProcess: boolean;
    hasLiveText: boolean;
  },
): TranscriptBlock[] {
  const { activeRunningTurnId, hasLiveProcess, hasLiveText } = options;
  if (!activeRunningTurnId || (!hasLiveProcess && !hasLiveText)) {
    return blocks;
  }
  const segStart = findActiveLiveSegmentStart(blocks, activeRunningTurnId);
  return blocks.filter((b, idx) => {
    if (b.turnId !== activeRunningTurnId) return true;
    if (b.role === "user") return true;
    if (idx < segStart) return true;
    if (hasLiveProcess && isProcessBlock(b)) return false;
    if (hasLiveText && b.role === "assistant" && b.kind === "text") return false;
    return true;
  });
}

/**
 * Repairs legacy persisted turns where `agentBridge` appended the final answer into an earlier
 * open `text` block without sealing it before subsequent `thinking` / `tool_call` blocks.
 * When a contiguous non-user slice of a turn has exactly ONE assistant `text` block followed by
 * process blocks (`thinking`, `tool_call`, `permission`, `ask`), those trailing process blocks
 * belong chronologically before the final answer and are hoisted ahead of it while preserving
 * their relative order. Multi-text turns (normal sealed chronology) are left untouched.
 */
export function normalizeLegacyTurnBlockOrder(blocks: TranscriptBlock[]): TranscriptBlock[] {
  const normalized: TranscriptBlock[] = [];
  let i = 0;

  while (i < blocks.length) {
    const start = blocks[i];
    if (!start) break;

    if (!start.turnId || start.role === "user") {
      normalized.push(start);
      i += 1;
      continue;
    }

    const turnId = start.turnId;
    const slice: TranscriptBlock[] = [];
    while (i < blocks.length) {
      const cur = blocks[i];
      if (!cur || cur.turnId !== turnId || cur.role === "user") break;
      slice.push(cur);
      i += 1;
    }

    const textIndices: number[] = [];
    for (let j = 0; j < slice.length; j += 1) {
      const item = slice[j];
      if (item && item.role === "assistant" && item.kind === "text") {
        textIndices.push(j);
      }
    }

    if (textIndices.length === 1) {
      const textIdx = textIndices[0] ?? -1;
      const hasTrailingProcess = slice.slice(textIdx + 1).some((b) => isProcessBlock(b));
      if (hasTrailingProcess) {
        const textBlock = slice[textIdx];
        const processBlocks: TranscriptBlock[] = [];
        const otherBefore: TranscriptBlock[] = [];
        const otherAfter: TranscriptBlock[] = [];

        for (let j = 0; j < slice.length; j += 1) {
          if (j === textIdx) continue;
          const item = slice[j];
          if (!item) continue;
          if (isProcessBlock(item)) {
            processBlocks.push(item);
          } else if (j < textIdx) {
            otherBefore.push(item);
          } else {
            otherAfter.push(item);
          }
        }

        normalized.push(...otherBefore, ...processBlocks);
        if (textBlock) normalized.push(textBlock);
        normalized.push(...otherAfter);
        continue;
      }
    }

    normalized.push(...slice);
  }

  return normalized;
}

/**
 * Projects flat transcript blocks into render segments where contiguous assistant process blocks
 * (`thinking`, `tool_call`, `permission`, `ask`) in the same turn are folded into one collapsible
 * `TurnProcessSegment`, leaving user prompts, assistant answers, errors, and compaction dividers
 * cleanly visible at top level.
 */
export function projectTranscriptSegments(
  blocks: TranscriptBlock[],
  options: {
    projectPath: string | null;
    turnById: Map<string, Turn>;
    showThinking: boolean;
  },
): TranscriptSegment[] {
  const orderedBlocks = normalizeLegacyTurnBlockOrder(blocks);
  const completedVisualCallIds = new Set<string>();
  for (const b of orderedBlocks) {
    const visual = extractVisualRenderFromBlock(b);
    if (visual) {
      completedVisualCallIds.add(visual.toolCallId);
    }
  }

  const segments: TranscriptSegment[] = [];
  const emittedVisualIds = new Set<string>();
  let i = 0;

  while (i < orderedBlocks.length) {
    const block = orderedBlocks[i];
    if (!block) break;

    if (!isProcessBlock(block)) {
      segments.push({ type: "block", block });
      i += 1;
      continue;
    }

    const directVisual = extractVisualRenderFromBlock(block);
    if (directVisual) {
      if (!emittedVisualIds.has(directVisual.reference.visualId)) {
        emittedVisualIds.add(directVisual.reference.visualId);
        segments.push({
          type: "visual_render",
          key: `visual-${block.id}`,
          turnId: block.turnId,
          blockId: block.id,
          reference: directVisual.reference,
          status: directVisual.status,
        });
      }
      i += 1;
      continue;
    }

    // Skip earlier `in_progress` snapshots of an `html_render` call that already has a completed visual block
    if (block.kind === "tool_call") {
      const payload = block.payload as Record<string, unknown>;
      const callId = String(payload.toolCallId ?? block.id);
      if (completedVisualCallIds.has(callId)) {
        i += 1;
        continue;
      }
    }

    const turnId = block.turnId;
    const rawGroup: TranscriptBlock[] = [];
    while (i < orderedBlocks.length) {
      const next = orderedBlocks[i];
      if (!next || !isProcessBlock(next) || next.turnId !== turnId) break;
      if (extractVisualRenderFromBlock(next)) break;
      if (next.kind === "tool_call") {
        const nextPayload = next.payload as Record<string, unknown>;
        const nextCallId = String(nextPayload.toolCallId ?? next.id);
        if (completedVisualCallIds.has(nextCallId)) {
          i += 1;
          continue;
        }
      }
      rawGroup.push(next);
      i += 1;
    }

    const turn = turnId ? options.turnById.get(turnId) : undefined;
    // If a mid-turn steered user block already follows this process group within the same turn,
    // treat this earlier pre-steer segment as settled so it stops spinning and accumulating time.
    let sealedBySteer = false;
    if (turnId) {
      for (let k = i; k < orderedBlocks.length; k += 1) {
        const later = orderedBlocks[k];
        if (!later || later.turnId !== turnId) break;
        if (later.role === "user") {
          sealedBySteer = true;
          break;
        }
      }
    }
    const turnSettled = turn?.status !== "running" || sealedBySteer;

    const rawEntries = rawGroup.map(blockToRawProcessEntry);

    const { entries, summary } = buildProcessEntries(rawEntries, {
      projectPath: options.projectPath,
      turnSettled,
      showThinking: options.showThinking,
    });

    const lastBlock = rawGroup[rawGroup.length - 1];
    if (entries.length > 0 && lastBlock) {
      const firstBlock = rawGroup[0];
      const nextSameTurnBlock =
        i < orderedBlocks.length && orderedBlocks[i]?.turnId === turnId
          ? orderedBlocks[i]
          : undefined;
      const segStartedAt =
        firstBlock && firstBlock.createdAt > 0 ? firstBlock.createdAt : turn?.startedAt;
      let segEndedAt: number | null | undefined;
      if (!turnSettled) {
        segEndedAt = null;
      } else if (nextSameTurnBlock && nextSameTurnBlock.createdAt > 0) {
        segEndedAt = Math.max(lastBlock.createdAt, nextSameTurnBlock.createdAt);
      } else if (turn?.endedAt && turn.endedAt > 0) {
        segEndedAt = Math.max(lastBlock.createdAt, turn.endedAt);
      } else if (lastBlock.createdAt > 0) {
        segEndedAt = lastBlock.createdAt;
      }

      segments.push({
        type: "process",
        key: `proc-${firstBlock?.id ?? i}`,
        turnId,
        blockIds: rawGroup.map((b) => b.id),
        entries,
        summary,
        lastBlockId: lastBlock.id,
        startedAt: segStartedAt,
        endedAt: segEndedAt,
        ...(sealedBySteer ? { sealedBySteer: true } : {}),
      });
    }
  }

  // When a turn has only one unsteered process segment, prefer the authoritative turn bounds so
  // single-segment turns keep exact whole-turn duration; multi-segment turns keep per-segment bounds.
  const processSegsByTurn = new Map<string, TurnProcessSegment[]>();
  for (const seg of segments) {
    if (seg.type !== "process" || !seg.turnId) continue;
    const list = processSegsByTurn.get(seg.turnId);
    if (list) list.push(seg);
    else processSegsByTurn.set(seg.turnId, [seg]);
  }
  for (const [tid, list] of processSegsByTurn) {
    if (list.length !== 1) continue;
    const only = list[0];
    const turn = options.turnById.get(tid);
    if (only && !only.sealedBySteer && turn) {
      only.startedAt = turn.startedAt;
      only.endedAt = turn.endedAt;
    }
  }

  return segments;
}

export interface ProcessDisclosureStateInput {
  isActive: boolean;
  hasAnswerText: boolean;
  runningToolCount: number;
  autoCollapseThinking: boolean;
  thinkingCount: number;
  hasSubagentDelegation: boolean;
}

export interface ProcessDisclosureState {
  /** Whether the turn or any tool inside this disclosure is still actively running. */
  isWorking: boolean;
  /** Whether the disclosure detail list should be expanded by default. */
  defaultOpen: boolean;
}

/**
 * Resolves header running state vs. default expansion state for `TurnProcessDisclosure`.
 *
 * A multi-step turn can emit intermediate narration text (`hasAnswerText = true`) before invoking
 * more tools. Keeping `isWorking` tied to `isActive || runningToolCount > 0` ensures the header
 * never claims "completed" while the turn or any tool row is still running.
 */
export function resolveProcessDisclosureState(
  input: ProcessDisclosureStateInput,
): ProcessDisclosureState {
  const isWorking = input.isActive || input.runningToolCount > 0;
  const keepExpandedForActive =
    input.runningToolCount > 0 || (input.isActive && !input.hasAnswerText);
  const keepExpandedForThinking = !input.autoCollapseThinking && input.thinkingCount > 0;
  const defaultOpen =
    keepExpandedForActive || keepExpandedForThinking || input.hasSubagentDelegation;
  return { isWorking, defaultOpen };
}

/**
 * Splits a relative or normalized file path into a muted directory prefix and highlighted basename
 * so scannable filenames stand out in timeline rows.
 */
export function splitPathForDisplay(rawPath: string): { dir: string; file: string } {
  const normalized = rawPath.replace(/\\/g, "/").trim();
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return { dir: "", file: normalized };
  return {
    dir: normalized.slice(0, idx + 1),
    file: normalized.slice(idx + 1),
  };
}

function countNonEmptyLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

/**
 * Extracts compact added/removed line counts for an edit tool call from either its structured
 * output summary (e.g. `(+12/-4 lines)`) or its `rawInput` replacement payload.
 */
export function extractToolDiffSummary(
  tool: Pick<LiveToolCall, "rawInput" | "output">,
): { added: number; removed: number } | null {
  if (typeof tool.output === "string" && tool.output.length > 0) {
    const match = /\(\+(\d+)\s*\/\s*-(\d+)\s+lines?\)/i.exec(tool.output);
    if (match) {
      const added = Number(match[1]);
      const removed = Number(match[2]);
      if (added > 0 || removed > 0) return { added, removed };
    }
  }
  const input = tool.rawInput;
  if (!input) return null;

  const target =
    typeof input.Target === "string"
      ? input.Target
      : typeof input.old_string === "string"
        ? input.old_string
        : typeof input.targetContent === "string"
          ? input.targetContent
          : null;
  const replacement =
    typeof input.Replacement === "string"
      ? input.Replacement
      : typeof input.new_string === "string"
        ? input.new_string
        : typeof input.replacementContent === "string"
          ? input.replacementContent
          : null;

  if (target !== null && replacement !== null) {
    const oldLines = target.split(/\r?\n/);
    const newLines = replacement.split(/\r?\n/);
    let prefix = 0;
    const minLen = Math.min(oldLines.length, newLines.length);
    while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < minLen - prefix &&
      oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    const removed = Math.max(0, oldLines.length - prefix - suffix);
    const added = Math.max(0, newLines.length - prefix - suffix);
    if (added > 0 || removed > 0) return { added, removed };
    return null;
  }

  const createdContent =
    typeof input.Content === "string"
      ? input.Content
      : typeof input.content === "string"
        ? input.content
        : null;
  if (createdContent && createdContent.length > 0) {
    return { added: countNonEmptyLines(createdContent), removed: 0 };
  }
  return null;
}
