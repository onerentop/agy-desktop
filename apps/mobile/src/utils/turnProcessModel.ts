import type { TranscriptBlock } from "@agy-desktop/shared";
import type {
  LiveProcessTimelineItem,
  LiveStreamState,
  LiveToolCallItem,
} from "../types/mobile.ts";

export type MobileProcessToolCategory =
  | "read"
  | "edit"
  | "command"
  | "search"
  | "web"
  | "agent"
  | "other";

export type MobileProcessEntry =
  | {
      kind: "thinking";
      id: string;
      text: string;
    }
  | {
      kind: "tool";
      id: string;
      toolCallId: string;
      title: string;
      rawTitle: string;
      category: MobileProcessToolCategory;
      status: "pending" | "in_progress" | "completed" | "failed";
      rawInput?: Record<string, unknown>;
      output?: string;
      changedPaths?: string[];
    }
  | {
      kind: "permission";
      id: string;
      title: string;
      decision?: string;
    }
  | {
      kind: "ask";
      id: string;
      title: string;
      answer?: string;
    };

export interface MobileProcessSummary {
  totalSteps: number;
  thinkingCount: number;
  readCount: number;
  editCount: number;
  commandCount: number;
  searchCount: number;
  otherToolCount: number;
  runningCount: number;
  failedCount: number;
  headline: string;
}

export interface MobileProcessSegment {
  type: "process";
  key: string;
  turnId: string | null;
  entries: MobileProcessEntry[];
  summary: MobileProcessSummary;
  isRunning: boolean;
  sealedBySteer?: boolean;
  durationMs: number | null;
}

export type MobileTranscriptSegment =
  | { type: "block"; key: string; block: TranscriptBlock }
  | MobileProcessSegment;

export function isProcessBlock(block: TranscriptBlock): boolean {
  return (
    block.kind === "thinking" ||
    block.kind === "tool_call" ||
    block.kind === "permission" ||
    block.kind === "ask"
  );
}

function extractBasename(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/[?#].*$/, "");
  const parts = cleaned.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? cleaned;
}

export function classifyToolCategory(kind: string, title: string): MobileProcessToolCategory {
  const k = kind.toLowerCase();
  const t = title.toLowerCase();
  if (
    k === "read" ||
    t.includes("read_file") ||
    t.includes("view_file") ||
    t.startsWith("read ") ||
    t.includes("list_dir")
  ) {
    return "read";
  }
  if (
    k === "edit" ||
    k === "delete" ||
    k === "move" ||
    t.includes("edit_file") ||
    t.includes("write_file") ||
    t.includes("replace_file") ||
    t.includes("apply_patch")
  ) {
    return "edit";
  }
  if (
    k === "execute" ||
    k === "command" ||
    t.includes("run_command") ||
    t.includes("bash") ||
    t.includes("shell") ||
    t.includes("terminal")
  ) {
    return "command";
  }
  if (
    k === "search" ||
    t.includes("grep") ||
    t.includes("glob") ||
    t.includes("find_by_name") ||
    t.includes("ripgrep")
  ) {
    return "search";
  }
  if (k === "fetch" || t.includes("search_web") || t.includes("browser") || t.includes("fetch")) {
    return "web";
  }
  if (t.includes("delegate_task") || t.includes("subagent") || t.includes("session_wait")) {
    return "agent";
  }
  return "other";
}

export function formatToolTitle(tool: {
  title: string;
  kind: string;
  rawInput?: Record<string, unknown>;
  changedPaths?: string[];
}): { label: string; category: MobileProcessToolCategory } {
  const category = classifyToolCategory(tool.kind, tool.title);
  const input = tool.rawInput ?? {};

  const pathCandidate =
    (typeof input.Path === "string" && input.Path) ||
    (typeof input.path === "string" && input.path) ||
    (typeof input.file_path === "string" && input.file_path) ||
    (typeof input.AbsolutePath === "string" && input.AbsolutePath) ||
    (Array.isArray(tool.changedPaths) && typeof tool.changedPaths[0] === "string"
      ? tool.changedPaths[0]
      : "");

  const cmdCandidate =
    (typeof input.CommandLine === "string" && input.CommandLine) ||
    (typeof input.command === "string" && input.command) ||
    (typeof input.cmd === "string" && input.cmd) ||
    "";

  const queryCandidate =
    (typeof input.query === "string" && input.query) ||
    (typeof input.Query === "string" && input.Query) ||
    (typeof input.pattern === "string" && input.pattern) ||
    "";

  if (category === "read" && pathCandidate) {
    return { label: `读取 ${extractBasename(pathCandidate)}`, category };
  }
  if (category === "edit" && pathCandidate) {
    return { label: `编辑 ${extractBasename(pathCandidate)}`, category };
  }
  if (category === "command" && cmdCandidate) {
    const firstLine = cmdCandidate.trim().split(/\r?\n/)[0] ?? cmdCandidate.trim();
    return {
      label: `执行 ${firstLine.slice(0, 56)}${firstLine.length > 56 ? "…" : ""}`,
      category,
    };
  }
  if ((category === "search" || category === "web") && queryCandidate) {
    const clean = queryCandidate.trim();
    return {
      label: `${category === "web" ? "联网搜索" : "搜索"} ${clean.slice(0, 44)}${clean.length > 44 ? "…" : ""}`,
      category,
    };
  }

  return { label: tool.title.trim() || "执行步骤", category };
}

function normalizeToolStatus(
  raw: unknown,
  turnSettled: boolean,
): "pending" | "in_progress" | "completed" | "failed" {
  const val = String(raw ?? "");
  if (val === "failed" || val === "error") return "failed";
  if (val === "completed" || val === "done" || val === "succeeded") return "completed";
  if (turnSettled) return "completed";
  return val === "pending" ? "pending" : "in_progress";
}

function blockToProcessEntry(block: TranscriptBlock, turnSettled: boolean): MobileProcessEntry | null {
  const payload = (block.payload ?? {}) as Record<string, unknown>;
  if (block.kind === "thinking") {
    const text = String(payload.text ?? "").trim();
    if (!text) return null;
    return { kind: "thinking", id: block.id, text };
  }
  if (block.kind === "tool_call") {
    const rawTitle = String(payload.title ?? payload.toolTitle ?? "工具调用");
    const kind = String(payload.kind ?? payload.toolKind ?? "other");
    const rawInput =
      payload.rawInput && typeof payload.rawInput === "object"
        ? (payload.rawInput as Record<string, unknown>)
        : undefined;
    const changedPaths = Array.isArray(payload.changedPaths)
      ? payload.changedPaths.map(String)
      : undefined;
    const { label, category } = formatToolTitle({ title: rawTitle, kind, rawInput, changedPaths });
    return {
      kind: "tool",
      id: block.id,
      toolCallId: String(payload.toolCallId ?? block.id),
      title: label,
      rawTitle,
      category,
      status: normalizeToolStatus(payload.status, turnSettled),
      rawInput,
      output: typeof payload.output === "string" ? payload.output : undefined,
      changedPaths,
    };
  }
  if (block.kind === "permission") {
    const title = String(payload.toolTitle ?? payload.title ?? "权限审批");
    const decision = typeof payload.decision === "string" ? payload.decision : undefined;
    return { kind: "permission", id: block.id, title, decision };
  }
  if (block.kind === "ask") {
    const title = String(payload.title ?? payload.prompt ?? "交互确认");
    const answer = typeof payload.answer === "string" ? payload.answer : undefined;
    return { kind: "ask", id: block.id, title, answer };
  }
  return null;
}

function liveItemToProcessEntry(
  item: LiveProcessTimelineItem,
  turnSettled: boolean,
): MobileProcessEntry | null {
  if (item.kind === "thinking") {
    if (!item.text.trim()) return null;
    return { kind: "thinking", id: item.id, text: item.text };
  }
  const { label, category } = formatToolTitle(item.tool);
  return {
    kind: "tool",
    id: item.id,
    toolCallId: item.tool.toolCallId,
    title: label,
    rawTitle: item.tool.title,
    category,
    status: normalizeToolStatus(item.tool.status, turnSettled),
    rawInput: item.tool.rawInput,
    output: item.tool.output,
    changedPaths: item.tool.changedPaths,
  };
}

export function buildProcessSummary(entries: MobileProcessEntry[]): MobileProcessSummary {
  let thinkingCount = 0;
  let readCount = 0;
  let editCount = 0;
  let commandCount = 0;
  let searchCount = 0;
  let otherToolCount = 0;
  let runningCount = 0;
  let failedCount = 0;

  for (const e of entries) {
    if (e.kind === "thinking") {
      thinkingCount += 1;
      continue;
    }
    if (e.kind === "tool") {
      if (e.status === "failed") failedCount += 1;
      else if (e.status === "in_progress" || e.status === "pending") runningCount += 1;
      switch (e.category) {
        case "read":
          readCount += 1;
          break;
        case "edit":
          editCount += 1;
          break;
        case "command":
          commandCount += 1;
          break;
        case "search":
        case "web":
          searchCount += 1;
          break;
        default:
          otherToolCount += 1;
          break;
      }
      continue;
    }
    otherToolCount += 1;
  }

  const parts: string[] = [];
  if (readCount > 0) parts.push(`读取 ${readCount} 个文件`);
  if (editCount > 0) parts.push(`编辑 ${editCount} 处`);
  if (commandCount > 0) parts.push(`${commandCount} 条命令`);
  if (searchCount > 0) parts.push(`${searchCount} 次检索`);
  if (otherToolCount > 0) parts.push(`${otherToolCount} 项操作`);
  if (parts.length === 0 && thinkingCount > 0) {
    parts.push(thinkingCount > 1 ? `${thinkingCount} 段思考` : "思考过程");
  }

  return {
    totalSteps: entries.length,
    thinkingCount,
    readCount,
    editCount,
    commandCount,
    searchCount,
    otherToolCount,
    runningCount,
    failedCount,
    headline: parts.join(" · ") || `${entries.length} 步操作`,
  };
}

/**
 * Finds the start index of the active live segment within `blocks` for `activeRunningTurnId`
 * (immediately after the latest user / steered-user block in that turn).
 */
export function findActiveLiveSegmentStart(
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
 * Mirrors Desktop's `filterSupersededLiveBlocks`: filters out already-persisted blocks
 * belonging to the currently active live turn segment when the live stream is rendering them,
 * preventing duplicate process cards or duplicate answer text when entering a running session.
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
 * Derives an ordered live process timeline from `LiveStreamState`.
 * Uses `liveStream.timeline` when populated; falls back cleanly to `[thinking, ...toolCalls]`
 * (thinking BEFORE tools, matching Desktop chronology) for synthetic test states.
 */
export function resolveEffectiveLiveTimeline(liveStream: LiveStreamState): LiveProcessTimelineItem[] {
  if (Array.isArray(liveStream.timeline) && liveStream.timeline.length > 0) {
    return liveStream.timeline;
  }
  const fallback: LiveProcessTimelineItem[] = [];
  if (liveStream.thinking.trim()) {
    fallback.push({ kind: "thinking", id: "live-think-0", text: liveStream.thinking });
  }
  for (const tool of liveStream.toolCalls) {
    fallback.push({ kind: "tool", id: `live-tool-${tool.toolCallId}`, tool });
  }
  return fallback;
}

/**
 * Mirrors Desktop's `mergePersistedAndLiveProcessEntries`: combines persisted process blocks
 * from the active live segment with in-memory live timeline entries without duplicates.
 */
export function mergePersistedAndLiveProcessEntries(
  persistedBlocks: TranscriptBlock[],
  activeRunningTurnId: string | null,
  liveTimeline: ReadonlyArray<LiveProcessTimelineItem>,
  turnSettled: boolean,
): MobileProcessEntry[] {
  const segStart = findActiveLiveSegmentStart(persistedBlocks, activeRunningTurnId);
  const persistedEntries: MobileProcessEntry[] = activeRunningTurnId
    ? persistedBlocks
        .slice(segStart)
        .filter((b) => b.turnId === activeRunningTurnId && isProcessBlock(b))
        .map((b) => blockToProcessEntry(b, turnSettled))
        .filter((e): e is MobileProcessEntry => e !== null)
    : [];

  const liveEntries = liveTimeline
    .map((item) => liveItemToProcessEntry(item, turnSettled))
    .filter((e): e is MobileProcessEntry => e !== null);

  if (persistedEntries.length === 0) return liveEntries;
  if (liveEntries.length === 0) return persistedEntries;

  const merged: MobileProcessEntry[] = [...persistedEntries];
  const toolIndexByCallId = new Map<string, number>();
  const thinkingIndices: number[] = [];
  for (let i = 0; i < merged.length; i += 1) {
    const entry = merged[i];
    if (!entry) continue;
    if (entry.kind === "tool") {
      toolIndexByCallId.set(entry.toolCallId, i);
    } else if (entry.kind === "thinking") {
      thinkingIndices.push(i);
    }
  }

  let matchedThinkingCursor = 0;
  for (const liveEntry of liveEntries) {
    if (liveEntry.kind === "tool") {
      const existingIdx = toolIndexByCallId.get(liveEntry.toolCallId);
      if (existingIdx !== undefined) {
        const prev = merged[existingIdx];
        if (prev && prev.kind === "tool") {
          merged[existingIdx] = {
            ...prev,
            ...liveEntry,
            rawInput: liveEntry.rawInput ?? prev.rawInput,
            output: liveEntry.output ?? prev.output,
            changedPaths: liveEntry.changedPaths ?? prev.changedPaths,
          };
        }
      } else {
        toolIndexByCallId.set(liveEntry.toolCallId, merged.length);
        merged.push(liveEntry);
      }
      continue;
    }

    if (liveEntry.kind !== "thinking") continue;
    const liveTrim = liveEntry.text.trim();
    if (!liveTrim) continue;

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
      if (existing && existing.kind === "thinking" && liveEntry.text.length >= existing.text.length) {
        merged[matchedIdx] = { ...existing, text: liveEntry.text };
      }
    } else {
      thinkingIndices.push(merged.length);
      matchedThinkingCursor = thinkingIndices.length;
      merged.push(liveEntry);
    }
  }

  return merged;
}

/**
 * Repairs legacy persisted turns where `agentBridge` appended the final answer into an earlier
 * open `text` block without sealing it before subsequent process blocks.
 * Identical to Desktop's `normalizeLegacyTurnBlockOrder`.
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
 * Projects flat transcript blocks into render segments matching Desktop's `projectTranscriptSegments`:
 * contiguous process blocks (`thinking`, `tool_call`, `permission`, `ask`) in the same turn are
 * folded chronologically into a single `MobileProcessSegment`, while user prompts, assistant
 * answers, compaction dividers, and errors stay at top level.
 */
export function projectMobileTranscriptSegments(
  blocks: TranscriptBlock[],
  options: { activeRunningTurnId: string | null },
): MobileTranscriptSegment[] {
  const orderedBlocks = normalizeLegacyTurnBlockOrder(blocks);
  const segments: MobileTranscriptSegment[] = [];
  let i = 0;

  while (i < orderedBlocks.length) {
    const block = orderedBlocks[i];
    if (!block) break;

    if (!isProcessBlock(block)) {
      segments.push({ type: "block", key: block.id, block });
      i += 1;
      continue;
    }

    const turnId = block.turnId;
    const rawGroup: TranscriptBlock[] = [];
    while (i < orderedBlocks.length) {
      const next = orderedBlocks[i];
      if (!next || !isProcessBlock(next) || next.turnId !== turnId) break;
      rawGroup.push(next);
      i += 1;
    }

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

    const isRunning = Boolean(
      turnId && options.activeRunningTurnId && turnId === options.activeRunningTurnId && !sealedBySteer,
    );
    const turnSettled = !isRunning;

    const entries = rawGroup
      .map((b) => blockToProcessEntry(b, turnSettled))
      .filter((e): e is MobileProcessEntry => e !== null);

    if (entries.length > 0) {
      const firstTs = rawGroup[0]?.createdAt ?? 0;
      const lastTs = rawGroup[rawGroup.length - 1]?.createdAt ?? 0;
      const durationMs = firstTs > 0 && lastTs > firstTs ? lastTs - firstTs : null;
      segments.push({
        type: "process",
        key: `proc-${rawGroup[0]?.id ?? i}`,
        turnId,
        entries,
        summary: buildProcessSummary(entries),
        isRunning,
        ...(sealedBySteer ? { sealedBySteer: true } : {}),
        durationMs,
      });
    }
  }

  return segments;
}
