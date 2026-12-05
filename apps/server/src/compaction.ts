import type { TranscriptBlock } from "@agy-desktop/shared";

const MAX_FALLBACK_SUMMARY_CHARS = 4600;
const MAX_LLM_SUMMARY_CHARS = 6500;
const DEFAULT_MAX_LLM_TRANSCRIPT_CHARS = 42_000;
const MIN_VALID_LLM_SUMMARY_CHARS = 40;
export const DEFAULT_COMPACTION_SCREENSHOT_WINDOW = 3;

const FOLLOW_UPS_COMMENT_RE = /<!--\s*FOLLOW_UPS:\s*[\s\S]*?-->/gi;
const SCREENSHOT_TOOL_NAME_RE = /\b(computer_screenshot|browser_screenshot)\b/i;

export type CompactionStrategy = "llm" | "fallback";

export interface CompactionSummaryResult {
  summary: string;
  compactedBlockCount: number;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
}

export interface CompactionSource {
  activeBlocks: TranscriptBlock[];
  estimatedTokensBefore: number;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjkCount += 1;
    }
  }
  const nonCjk = text.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 1.4 + nonCjk / 4));
}

export function normalizeCompactionPath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, "/");
  // Strip leading slash before Windows drive letters like "/D:/workspace/..."
  if (/^\/[a-zA-Z]:\//.test(trimmed)) {
    return trimmed.slice(1);
  }
  return trimmed;
}

export function deduplicateCompactionPaths(paths: unknown, limit = 6): string[] {
  if (!Array.isArray(paths)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of paths) {
    if (typeof item !== "string") continue;
    const normalized = normalizeCompactionPath(item);
    if (!normalized) continue;
    const key = /^[a-zA-Z]:\//.test(normalized) ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
    if (out.length >= limit) break;
  }
  return out;
}

function stripNoiseComments(text: string): string {
  return text.replace(FOLLOW_UPS_COMMENT_RE, "").trim();
}

function truncateHeadTail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const marker = "\n...[omitted]...\n";
  const budget = Math.max(40, maxChars - marker.length);
  const headLen = Math.ceil(budget * 0.65);
  const tailLen = Math.max(20, budget - headLen);
  return `${text.slice(0, headLen).trimEnd()}${marker}${text.slice(-tailLen).trimStart()}`;
}

export function extractBlockText(block: TranscriptBlock): string {
  const p = block.payload as Record<string, unknown>;
  if (block.kind === "text" || block.kind === "thinking") {
    return typeof p.text === "string" ? p.text : "";
  }
  if (block.kind === "tool_call") {
    const title = typeof p.title === "string" ? p.title : "";
    const out = typeof p.output === "string" ? p.output.slice(0, 400) : "";
    return `${title} ${out}`.trim();
  }
  if (block.kind === "compaction") {
    return typeof p.summary === "string" ? p.summary : "";
  }
  return "";
}

/**
 * Slices only the blocks after the most recent compaction divider and estimates
 * total pre-compaction tokens (prior checkpoint + active blocks).
 */
export function extractCompactionSource(
  blocks: TranscriptBlock[],
  priorCheckpointSummary?: string | null,
): CompactionSource {
  let startIdx = 0;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    if (blocks[i]?.kind === "compaction") {
      startIdx = i + 1;
      break;
    }
  }
  const activeBlocks = blocks.slice(startIdx);
  const rawBeforeChars =
    (priorCheckpointSummary ?? "") + activeBlocks.map((b) => extractBlockText(b)).join("\n");
  return {
    activeBlocks,
    estimatedTokensBefore: estimateTokens(rawBeforeChars),
  };
}

function fitBulletSection(heading: string, items: string[], maxChars: number): string | null {
  if (items.length === 0) return null;
  const selected: string[] = [];
  let used = heading.length;
  // Walk from newest to oldest so recent context is always prioritized within budget
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const line = `- ${items[i]}`;
    const nextLen = used + 1 + line.length;
    if (selected.length > 0 && nextLen > maxChars) {
      break;
    }
    selected.unshift(line);
    used = nextLen;
  }
  if (selected.length === 0) return null;
  const body = `${heading}\n${selected.join("\n")}`;
  return body.length > maxChars ? `${body.slice(0, maxChars - 16)}... [truncated]` : body;
}

export function isScreenshotToolBlock(block: TranscriptBlock): boolean {
  if (block.kind !== "tool_call" || !block.payload || typeof block.payload !== "object") {
    return false;
  }
  const p = block.payload as Record<string, unknown>;
  const title = typeof p.title === "string" ? p.title : "";
  const toolName = typeof p.toolName === "string" ? p.toolName : "";
  const rawInputName =
    p.rawInput &&
    typeof p.rawInput === "object" &&
    !Array.isArray(p.rawInput) &&
    typeof (p.rawInput as Record<string, unknown>).name === "string"
      ? String((p.rawInput as Record<string, unknown>).name)
      : "";
  if (
    SCREENSHOT_TOOL_NAME_RE.test(title) ||
    SCREENSHOT_TOOL_NAME_RE.test(toolName) ||
    SCREENSHOT_TOOL_NAME_RE.test(rawInputName)
  ) {
    return true;
  }
  const output = typeof p.output === "string" ? p.output : "";
  return (
    /^\s*Captured\s+/i.test(output) &&
    (/Saved file:\s*\S+screenshot-/i.test(output) ||
      /Coordinate metadata:|Window capture metadata:/i.test(output))
  );
}

export function summarizeScreenshotToolBlock(block: TranscriptBlock): string {
  const p = (block.payload ?? {}) as Record<string, unknown>;
  const rawOut = typeof p.output === "string" ? p.output.trim() : "";
  const firstLine =
    rawOut
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  const savedMatch = rawOut.match(/Saved file:\s*([^\r\n]+)/i);
  const savedPath = savedMatch?.[1] ? normalizeCompactionPath(savedMatch[1]) : "";
  const parts: string[] = [];
  if (firstLine) {
    parts.push(firstLine.slice(0, 140));
  }
  if (savedPath) {
    parts.push(`file: ${savedPath}`);
  }
  return parts.join(" | ") || "screenshot captured";
}

export function computeScreenshotSlidingWindow(
  blocks: ReadonlyArray<TranscriptBlock>,
  keepLatest = DEFAULT_COMPACTION_SCREENSHOT_WINDOW,
): {
  prunedIndices: Set<number>;
  firstPrunedIndex: number | null;
  prunedCount: number;
  keptCount: number;
} {
  const safeKeep = Math.max(1, Math.round(keepLatest));
  const shotIndices: number[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    if (b && isScreenshotToolBlock(b)) {
      shotIndices.push(i);
    }
  }
  if (shotIndices.length <= safeKeep) {
    return {
      prunedIndices: new Set<number>(),
      firstPrunedIndex: null,
      prunedCount: 0,
      keptCount: shotIndices.length,
    };
  }
  const toPrune = shotIndices.slice(0, shotIndices.length - safeKeep);
  return {
    prunedIndices: new Set<number>(toPrune),
    firstPrunedIndex: toPrune[0] ?? null,
    prunedCount: toPrune.length,
    keptCount: safeKeep,
  };
}

/**
 * Deterministic local compaction fallback with normalized path deduplication and
 * per-section character budgets so verbose tool calls never starve Progress & Decisions.
 */
export function buildCompactionSummary(
  blocks: TranscriptBlock[],
  priorCheckpointSummary?: string | null,
  options?: { screenshotWindowSize?: number },
): CompactionSummaryResult {
  const { activeBlocks, estimatedTokensBefore } = extractCompactionSource(
    blocks,
    priorCheckpointSummary,
  );
  const shotWindow = computeScreenshotSlidingWindow(
    activeBlocks,
    options?.screenshotWindowSize ?? DEFAULT_COMPACTION_SCREENSHOT_WINDOW,
  );

  const userGoals: string[] = [];
  const assistantNotes: string[] = [];
  const toolActions: string[] = [];

  for (let idx = 0; idx < activeBlocks.length; idx += 1) {
    const b = activeBlocks[idx];
    if (!b) continue;
    const p = b.payload as Record<string, unknown>;
    if (b.role === "user" && b.kind === "text") {
      const txt = stripNoiseComments(typeof p.text === "string" ? p.text : "");
      if (txt) userGoals.push(txt.replace(/\s+/g, " ").slice(0, 220));
    } else if (b.role === "assistant" && b.kind === "text" && !p.isError) {
      const txt = stripNoiseComments(typeof p.text === "string" ? p.text : "");
      if (txt) assistantNotes.push(txt.replace(/\s+/g, " ").slice(0, 280));
    } else if (b.kind === "tool_call") {
      if (shotWindow.prunedIndices.has(idx)) {
        if (idx === shotWindow.firstPrunedIndex) {
          toolActions.push(
            `Screenshot history pruned (${shotWindow.prunedCount} older capture(s) folded; kept latest ${shotWindow.keptCount})`,
          );
        }
        continue;
      }
      const rawTitle = typeof p.title === "string" ? p.title : "Tool";
      const title = rawTitle.replace(/\s+/g, " ").trim().slice(0, 120);
      const status = typeof p.status === "string" ? p.status : "done";
      const changedList = deduplicateCompactionPaths(p.changedPaths, 4);
      const entry = isScreenshotToolBlock(b)
        ? `${title} (${status}) [${summarizeScreenshotToolBlock(b)}]`
        : changedList.length > 0
          ? `${title} (${status}) [${changedList.join(", ")}]`
          : `${title} (${status})`;
      // Collapse consecutive duplicate tool action lines
      if (toolActions[toolActions.length - 1] !== entry) {
        toolActions.push(entry);
      }
    }
  }

  const sections: string[] = [];
  if (priorCheckpointSummary?.trim()) {
    sections.push(`### Prior Summary\n${priorCheckpointSummary.trim().slice(0, 900)}`);
  }
  const userSec = fitBulletSection("### User Requests", userGoals.slice(-8), 1100);
  if (userSec) sections.push(userSec);

  const toolSec = fitBulletSection("### Key Tool Actions", toolActions.slice(-10), 900);
  if (toolSec) sections.push(toolSec);

  const notesSec = fitBulletSection("### Progress & Decisions", assistantNotes.slice(-6), 1500);
  if (notesSec) sections.push(notesSec);

  let summary =
    sections.length > 0 ? sections.join("\n\n") : "Session compacted with no prior text blocks.";
  if (summary.length > MAX_FALLBACK_SUMMARY_CHARS) {
    summary = `${summary.slice(0, MAX_FALLBACK_SUMMARY_CHARS - 20)}\n... [truncated]`;
  }

  const estimatedTokensAfter = estimateTokens(summary);

  return {
    summary,
    compactedBlockCount: activeBlocks.length,
    estimatedTokensBefore,
    estimatedTokensAfter,
  };
}

function formatTranscriptEntriesForLlm(
  activeBlocks: TranscriptBlock[],
  screenshotWindowSize = DEFAULT_COMPACTION_SCREENSHOT_WINDOW,
): string[] {
  const shotWindow = computeScreenshotSlidingWindow(activeBlocks, screenshotWindowSize);
  const entries: string[] = [];
  for (let idx = 0; idx < activeBlocks.length; idx += 1) {
    const b = activeBlocks[idx];
    if (!b) continue;
    const p = b.payload as Record<string, unknown>;
    if (b.role === "user" && b.kind === "text") {
      const txt = stripNoiseComments(typeof p.text === "string" ? p.text : "");
      if (txt) {
        entries.push(`[USER]\n${truncateHeadTail(txt, 2500)}`);
      }
    } else if (b.role === "assistant" && b.kind === "text") {
      const txt = stripNoiseComments(typeof p.text === "string" ? p.text : "");
      if (!txt) continue;
      if (p.isError) {
        entries.push(`[ERROR]\n${truncateHeadTail(txt, 500)}`);
      } else {
        entries.push(`[ASSISTANT]\n${truncateHeadTail(txt, 3000)}`);
      }
    } else if (b.kind === "tool_call") {
      if (shotWindow.prunedIndices.has(idx)) {
        if (idx === shotWindow.firstPrunedIndex) {
          entries.push(
            `[TOOL] Screenshot history window: folded ${shotWindow.prunedCount} older screenshot(s) to save context (kept latest ${shotWindow.keptCount} in active window)`,
          );
        }
        continue;
      }
      const title =
        typeof p.title === "string" ? p.title.replace(/\s+/g, " ").trim().slice(0, 160) : "Tool";
      const status = typeof p.status === "string" ? p.status : "completed";
      if (isScreenshotToolBlock(b)) {
        const line = `[TOOL] ${title} (${status}) | ${summarizeScreenshotToolBlock(b)}`;
        if (entries[entries.length - 1] !== line) {
          entries.push(line);
        }
        continue;
      }
      const changed = deduplicateCompactionPaths(p.changedPaths, 6);
      const rawOut = typeof p.output === "string" ? p.output.trim() : "";
      const outSnippet = rawOut ? truncateHeadTail(rawOut, status === "failed" ? 500 : 280) : "";
      const parts = [`[TOOL] ${title} (${status})`];
      if (changed.length > 0) parts.push(`files: ${changed.join(", ")}`);
      if (outSnippet) parts.push(`output: ${outSnippet}`);
      const line = parts.join(" | ");
      if (entries[entries.length - 1] !== line) {
        entries.push(line);
      }
    }
  }
  return entries;
}

function packTranscriptWithHeadTail(entries: string[], maxChars: number): string {
  const full = entries.join("\n\n");
  if (full.length <= maxChars) return full;

  const headBudget = Math.floor(maxChars * 0.25);
  const tailBudget = Math.floor(maxChars * 0.7);

  const headEntries: string[] = [];
  let headUsed = 0;
  let headIdx = 0;
  while (headIdx < entries.length) {
    const item = entries[headIdx];
    if (item === undefined) break;
    if (headEntries.length > 0 && headUsed + item.length + 2 > headBudget) break;
    headEntries.push(item);
    headUsed += item.length + 2;
    headIdx += 1;
  }

  const tailEntries: string[] = [];
  let tailUsed = 0;
  let tailIdx = entries.length - 1;
  while (tailIdx >= headIdx) {
    const item = entries[tailIdx];
    if (item === undefined) break;
    if (tailEntries.length > 0 && tailUsed + item.length + 2 > tailBudget) break;
    tailEntries.unshift(item);
    tailUsed += item.length + 2;
    tailIdx -= 1;
  }

  const omittedCount = Math.max(0, tailIdx - headIdx + 1);
  const divider =
    omittedCount > 0
      ? `\n\n[... ${omittedCount} intermediate conversation entries omitted for length ...]\n\n`
      : "\n\n";
  return `${headEntries.join("\n\n")}${divider}${tailEntries.join("\n\n")}`;
}

/**
 * Builds a high-density, tool-free prompt for semantic LLM context compaction.
 */
export function buildCompactionLlmPrompt(input: {
  activeBlocks: TranscriptBlock[];
  priorCheckpointSummary?: string | null;
  locale?: "zh-CN" | "en-US" | null;
  focusInstruction?: string | null;
  maxTranscriptChars?: number;
}): string {
  const isZh = input.locale === "zh-CN";
  const maxChars = input.maxTranscriptChars ?? DEFAULT_MAX_LLM_TRANSCRIPT_CHARS;
  const prior = input.priorCheckpointSummary?.trim()
    ? truncateHeadTail(input.priorCheckpointSummary.trim(), 4000)
    : "";
  const entries = formatTranscriptEntriesForLlm(input.activeBlocks);
  const transcriptBudget = Math.max(4000, maxChars - prior.length);
  const packedTranscript = packTranscriptWithHeadTail(entries, transcriptBudget);
  const focus = input.focusInstruction?.trim() ?? "";

  const sections: string[] = [];

  if (isZh) {
    sections.push(
      [
        "你是一个专业的对话上下文压缩器。请将下方对话历史压缩为一份高保真的结构化交接检查点（Checkpoint），以便后续新会话能够完全无缝接手继续工作。",
        "",
        "严格约束：",
        "1. 严禁调用任何工具、严禁读取或修改文件、严禁执行命令、严禁向用户提问。",
        "2. 严禁输出开场白或结束语（例如“好的，以下是摘要”），直接从第一个 `###` 标题开始输出纯 Markdown。",
        "3. 优先保留精确事实：文件路径、函数/类/符号名、已验证的根因、技术决策、测试/构建结果、未完成事项与用户明确约束。",
        "4. 合并先前检查点（如有）与最新进展，去重过时内容；保持精炼高效（建议 500–2000 字，不超过 5500 字符）。",
        "",
        "请使用以下结构（若某节确无内容可省略）：",
        "### 核心目标与用户约束",
        "### 已完成工作与代码变更",
        "### 关键决策与根因结论",
        "### 验证状态与遗留问题",
        "### 待办事项与下一步",
        "### 重要上下文细节",
      ].join("\n"),
    );
    if (focus) {
      sections.push(`特别关注指令（请重点保留与以下方向相关的上下文细节）：\n${focus}`);
    }
  } else {
    sections.push(
      [
        "You are a conversation context compactor. Compress the conversation history below into a high-fidelity structured handoff checkpoint so a fresh session can continue seamlessly without losing working memory.",
        "",
        "Strict rules:",
        "1. DO NOT call any tools, DO NOT read/edit files, DO NOT run commands, and DO NOT ask follow-up questions.",
        "2. DO NOT include any preamble or sign-off (e.g. 'Here is the summary'). Start directly with the first `###` heading in pure Markdown.",
        "3. Preserve exact technical facts: file paths, symbol/function names, verified root causes, architectural decisions, test/build results, pending work, and user constraints.",
        "4. Merge any prior checkpoint seamlessly with newer progress, deduplicating obsolete details. Keep it dense and concise (~400–1600 words, max 5500 chars).",
        "",
        "Use these headings (omit any section that genuinely has no content):",
        "### Core Goals & User Constraints",
        "### Completed Work & Code Changes",
        "### Key Decisions & Root Causes",
        "### Verification Status & Open Issues",
        "### Next Steps & Pending Tasks",
        "### Important Context Details",
      ].join("\n"),
    );
    if (focus) {
      sections.push(`Special focus instruction (prioritize preserving details about):\n${focus}`);
    }
  }

  if (prior) {
    sections.push(`<prior_checkpoint>\n${prior}\n</prior_checkpoint>`);
  }

  sections.push(
    `<conversation_transcript>\n${packedTranscript || "(no prior conversation entries)"}\n</conversation_transcript>`,
  );

  return sections.join("\n\n");
}

/**
 * Cleans and validates raw LLM compaction output. Returns `null` if the response
 * is empty, unusable, or clearly a refusal so the caller can fall back deterministically.
 */
export function sanitizeLlmCompactionSummary(rawText: string): string | null {
  let cleaned = stripNoiseComments(rawText).trim();
  if (!cleaned) return null;

  // Unwrap an outer ```markdown ... ``` fence if the model wrapped the whole answer
  const fenced = cleaned.match(/^```(?:markdown|md)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  if (fenced?.[1]) {
    cleaned = fenced[1].trim();
  }

  if (cleaned.length < MIN_VALID_LLM_SUMMARY_CHARS) {
    return null;
  }

  if (cleaned.length > MAX_LLM_SUMMARY_CHARS) {
    const cut = cleaned.slice(0, MAX_LLM_SUMMARY_CHARS - 20);
    const lastBreak = cut.lastIndexOf("\n");
    const safeCut = lastBreak > MAX_LLM_SUMMARY_CHARS * 0.6 ? cut.slice(0, lastBreak) : cut;
    cleaned = `${safeCut.trimEnd()}\n... [truncated]`;
  }

  return cleaned;
}

export interface PriorHistoryReplayResult {
  mode: "none" | "replay" | "needs_summary";
  replayText: string | null;
  eligibleBlocks: TranscriptBlock[];
  estimatedTokens: number;
}

const MAX_DIRECT_REPLAY_ENTRIES = 16;
const MAX_DIRECT_REPLAY_CHARS = 12_000;

/**
 * Inspects persisted transcript blocks for a session that does not yet have a live remote
 * `acpSessionId` (e.g. Fork, Branch & Truncate, Import, or runtime reset).
 *
 * - Excludes the current in-flight turn (`excludeTurnId`) so the new user message is never duplicated.
 * - Starts after the latest `compaction` marker block when one exists.
 * - For short histories (<= 16 entries and <= 12,000 chars), returns a lossless structured transcript
 *   for direct injection with zero extra latency.
 * - For longer histories, signals `"needs_summary"` so the bridge can run LLM semantic handoff
 *   (with deterministic fallback) and persist a checkpoint.
 */
export function buildPriorHistoryReplay(
  blocks: TranscriptBlock[],
  options?: {
    excludeTurnId?: string | null;
    maxEntries?: number;
    maxChars?: number;
  },
): PriorHistoryReplayResult {
  const excludeTurnId = options?.excludeTurnId ?? null;
  const maxEntries = options?.maxEntries ?? MAX_DIRECT_REPLAY_ENTRIES;
  const maxChars = options?.maxChars ?? MAX_DIRECT_REPLAY_CHARS;

  let startIndex = 0;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    if (blocks[i]?.kind === "compaction") {
      startIndex = i + 1;
      break;
    }
  }

  const eligibleBlocks = blocks
    .slice(startIndex)
    .filter((b) => (!excludeTurnId || b.turnId !== excludeTurnId) && b.kind !== "compaction");

  const entries = formatTranscriptEntriesForLlm(eligibleBlocks);
  if (entries.length === 0) {
    return {
      mode: "none",
      replayText: null,
      eligibleBlocks: [],
      estimatedTokens: 0,
    };
  }

  const joined = entries.join("\n\n");
  const estimatedTokens = estimateTokens(joined);

  if (entries.length <= maxEntries && joined.length <= maxChars) {
    return {
      mode: "replay",
      replayText: joined,
      eligibleBlocks,
      estimatedTokens,
    };
  }

  return {
    mode: "needs_summary",
    replayText: null,
    eligibleBlocks,
    estimatedTokens,
  };
}
