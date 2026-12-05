import {
  formatSessionContextUri,
  type Project,
  type Session,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import { sanitizePromptText } from "./promptContext.ts";

const DEFAULT_HANDOFF_MAX_CHARS = 12_000;
const DEFAULT_MAX_CHARS_PER_MESSAGE = 2_400;
const INTERNAL_COMMENT_RE =
  /[ \t]*<!--\s*(?:FOLLOW_UPS|GOAL_COMPLETE|GOAL_DONE|GOAL_BLOCKED|GOAL_FAILED|STEP_COMPLETE|TASK_COMPLETE)(?:\s*:[\s\S]*?)?\s*-->[ \t]*/gi;

interface NormalizedTurnEntry {
  blockId: string;
  role: "user" | "assistant" | "system";
  kind: "text" | "tool_call";
  text: string;
  createdAt: number;
}

function cleanMessageText(raw: string, maxChars: number): string {
  const cleaned = sanitizePromptText(raw.replace(INTERNAL_COMMENT_RE, "")).trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars)}\n... [truncated ${cleaned.length - maxChars} chars]`;
}

function normalizeTranscriptEntries(
  blocks: readonly TranscriptBlock[],
  maxCharsPerMessage: number,
): NormalizedTurnEntry[] {
  const entries: NormalizedTurnEntry[] = [];
  for (const b of blocks) {
    if (b.kind === "text" && typeof b.payload.text === "string") {
      const text = cleanMessageText(b.payload.text, maxCharsPerMessage);
      if (!text) continue;
      entries.push({
        blockId: b.id,
        role: b.role === "user" ? "user" : b.role === "assistant" ? "assistant" : "system",
        kind: "text",
        text,
        createdAt: b.createdAt,
      });
    } else if (b.kind === "tool_call") {
      const title = typeof b.payload.title === "string" ? b.payload.title.trim() : "";
      const status = typeof b.payload.status === "string" ? b.payload.status.trim() : "";
      if (!title) continue;
      const summary = `[tool: ${title}${status ? ` (${status})` : ""}]`;
      entries.push({
        blockId: b.id,
        role: "assistant",
        kind: "tool_call",
        text: summary,
        createdAt: b.createdAt,
      });
    }
  }
  return entries;
}

export interface BuildSessionHandoffInput {
  session: Session;
  blocks: readonly TranscriptBlock[];
  project?: Project | null;
  focusBlockId?: string | null;
  isRunning?: boolean;
  maxTotalChars?: number;
  maxCharsPerMessage?: number;
  locale?: "zh-CN" | "en-US" | null;
}

export interface SessionHandoffResult {
  uri: string;
  title: string;
  messageCount: number;
  includedCount: number;
  omittedCount: number;
  promptBlock: string;
  clipboardMarkdown: string;
  previewText: string;
}

/**
 * T3-Code-inspired budgeted cross-session context builder (`ContextHandoffService` pattern).
 * Selects:
 *   1. Session metadata & URI (`agy-context://v1/session/<id>`)
 *   2. Optional focused message + immediate neighbors (when referencing a specific block)
 *   3. Original opening user request (when outside the recent tail)
 *   4. Most recent conversation turns within the character/token budget
 *   5. Omitted history pointer telling the receiving AI it can call `session_read` / `session_send`
 */
export function buildSessionHandoffContext(input: BuildSessionHandoffInput): SessionHandoffResult {
  const { session, blocks, project, focusBlockId, isRunning } = input;
  const maxTotalChars = Math.max(
    1_500,
    Math.min(36_000, input.maxTotalChars ?? DEFAULT_HANDOFF_MAX_CHARS),
  );
  const maxCharsPerMessage = Math.max(
    400,
    Math.min(8_000, input.maxCharsPerMessage ?? DEFAULT_MAX_CHARS_PER_MESSAGE),
  );
  const isZh = (input.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const uri = formatSessionContextUri(session.id, focusBlockId);

  const allEntries = normalizeTranscriptEntries(blocks, maxCharsPerMessage);
  const textEntries = allEntries.filter((e) => e.kind === "text");
  const toolSummaries = allEntries.filter((e) => e.kind === "tool_call").slice(-8);

  const selectedIndices = new Set<number>();
  let usedChars = 0;

  const tryAddIndex = (idx: number): boolean => {
    if (idx < 0 || idx >= textEntries.length || selectedIndices.has(idx)) return false;
    const entry = textEntries[idx];
    if (!entry) return false;
    const cost = entry.text.length + 28;
    if (selectedIndices.size > 0 && usedChars + cost > maxTotalChars) {
      return false;
    }
    selectedIndices.add(idx);
    usedChars += cost;
    return true;
  };

  // 1. Prioritize focused message and immediate neighbor when a specific block is referenced
  let focusIndex = -1;
  if (focusBlockId) {
    focusIndex = textEntries.findIndex((e) => e.blockId === focusBlockId);
    if (focusIndex >= 0) {
      tryAddIndex(focusIndex);
      if (focusIndex > 0) tryAddIndex(focusIndex - 1);
      if (focusIndex + 1 < textEntries.length) tryAddIndex(focusIndex + 1);
    }
  }

  // 2. Include the original opening user request to anchor intent
  const firstUserIdx = textEntries.findIndex((e) => e.role === "user");
  if (firstUserIdx >= 0) {
    tryAddIndex(firstUserIdx);
  }

  // 3. Fill remaining budget from newest turns backwards so the target session knows latest state
  for (let i = textEntries.length - 1; i >= 0; i -= 1) {
    if (!tryAddIndex(i) && selectedIndices.size >= 2 && usedChars >= maxTotalChars * 0.85) {
      break;
    }
  }

  const orderedIndices = [...selectedIndices].sort((a, b) => a - b);
  const omittedCount = Math.max(0, textEntries.length - orderedIndices.length);

  const metaLines: string[] = [
    `- Session ID: \`${session.id}\``,
    `- Context URI: \`${uri}\``,
    `- Title: ${session.title}`,
  ];
  if (project) {
    metaLines.push(`- Workspace: ${project.name} (\`${project.rootPath}\`)`);
  }
  if (session.worktreeBranch) {
    metaLines.push(`- Git Worktree Branch: \`${session.worktreeBranch}\``);
  }
  metaLines.push(
    `- Mode: \`${session.mode}\` | Permission: \`${session.permissionMode}\` | Model: \`${session.modelId ?? "default"}\` | Status: \`${isRunning ? "running" : "idle"}\``,
  );

  const transcriptLines: string[] = [];
  let prevIdx = -1;
  for (const idx of orderedIndices) {
    if (prevIdx >= 0 && idx > prevIdx + 1) {
      const skipped = idx - prevIdx - 1;
      transcriptLines.push(
        isZh
          ? `> ... [此处省略 ${skipped} 条较早交谈，如需查看细节可调用 \`session_read(sessionId="${session.id}")\`]`
          : `> ... [${skipped} earlier message(s) omitted; call \`session_read(sessionId="${session.id}")\` if needed]`,
      );
    }
    const item = textEntries[idx];
    if (!item) continue;
    const roleLabel =
      item.role === "user"
        ? isZh
          ? "用户"
          : "User"
        : item.role === "assistant"
          ? isZh
            ? "助手"
            : "Assistant"
          : "System";
    const focusBadge = idx === focusIndex ? (isZh ? " [聚焦引用]" : " [FOCUSED]") : "";
    transcriptLines.push(`### ${roleLabel}${focusBadge}\n${item.text}`);
    prevIdx = idx;
  }

  if (transcriptLines.length === 0) {
    transcriptLines.push(
      isZh ? "(该会话暂无文本交谈记录)" : "(No text messages in this session yet)",
    );
  }

  const toolSection =
    toolSummaries.length > 0
      ? `\n\n${isZh ? "最近工具调用轨迹" : "Recent tool activity"}:\n${toolSummaries
          .map((item) => `- ${item.text}`)
          .join("\n")}`
      : "";

  const orchestrationHint = isZh
    ? `\n\n[跨会话编排提示] 如需读取此会话更早的历史记录，请调用 \`session_read(sessionId="${session.id}")\`；如需向该会话派发后续任务或指令，请调用 \`session_send(sessionId="${session.id}", message="...")\`，等待其完成可调用 \`session_wait(sessionId="${session.id}")\`。`
    : `\n\n[Cross-Session Hint] Call \`session_read(sessionId="${session.id}")\` for older history, \`session_send(sessionId="${session.id}", message="...")\` to dispatch instructions to this session, or \`session_wait(sessionId="${session.id}")\` to await its completion.`;

  const omittedNote =
    omittedCount > 0
      ? isZh
        ? `\n（已按上下文预算精选 ${orderedIndices.length}/${textEntries.length} 条关键交谈，省略 ${omittedCount} 条）`
        : `\n(Selected ${orderedIndices.length}/${textEntries.length} messages within context budget; ${omittedCount} omitted)`
      : "";

  const promptBlock = [
    `[REFERENCED SESSION CONTEXT: "${session.title}" (${session.id})]`,
    ...metaLines,
    omittedNote.trim(),
    "",
    ...transcriptLines,
    toolSection.trim(),
    orchestrationHint.trim(),
  ]
    .filter((line) => line !== undefined && line !== "")
    .join("\n");

  const clipboardMarkdown = [
    `> ${uri}`,
    `# ${isZh ? "跨会话交谈上下文" : "Session Context Handoff"}: ${session.title}`,
    "",
    ...metaLines,
    "",
    ...transcriptLines,
    toolSection ? toolSection.trim() : "",
  ]
    .filter(Boolean)
    .join("\n");

  const latestEntry = textEntries[textEntries.length - 1];
  const previewText = latestEntry
    ? latestEntry.text.replace(/\s+/g, " ").slice(0, 140)
    : session.title;

  return {
    uri,
    title: session.title,
    messageCount: textEntries.length,
    includedCount: orderedIndices.length,
    omittedCount,
    promptBlock,
    clipboardMarkdown,
    previewText,
  };
}

export const MAX_BROADCAST_TARGETS = 12;

export interface BroadcastTargetResult {
  sessionId: string;
  title?: string;
  ok: boolean;
  turnId?: string;
  queued?: boolean;
  error?: string;
}

export interface BroadcastDispatchSummary {
  ok: boolean;
  succeeded: number;
  queued: number;
  failed: number;
  results: BroadcastTargetResult[];
}

/**
 * Concurrently broadcasts a single prompt/instruction to multiple target sessions with
 * deduplication, self-exclusion, target cap, per-session failure isolation, and optional
 * `agy-context://v1/session/<sourceSessionId>` auto-injection.
 */
export async function dispatchBroadcastToSessions(input: {
  sourceSessionId?: string | null;
  targetSessionIds: readonly string[];
  message: string;
  mode?: "auto" | "queue" | "steer";
  includeSourceContext?: boolean;
  getSession: (id: string) => Promise<Session | null>;
  isSessionRunning: (id: string) => boolean;
  sendPrompt: (args: {
    sessionId: string;
    text: string;
    steer?: boolean;
  }) => Promise<{ turnId: string; queued?: boolean }>;
}): Promise<BroadcastDispatchSummary> {
  const trimmedMsg = input.message.trim();
  if (!trimmedMsg) {
    return { ok: false, succeeded: 0, queued: 0, failed: 0, results: [] };
  }

  const sourceId = input.sourceSessionId?.trim() || null;
  const dedupedTargets: string[] = [];
  const seen = new Set<string>();
  for (const rawId of input.targetSessionIds) {
    const id = rawId.trim();
    if (!id || id === sourceId || seen.has(id)) continue;
    seen.add(id);
    dedupedTargets.push(id);
    if (dedupedTargets.length >= MAX_BROADCAST_TARGETS) break;
  }

  if (dedupedTargets.length === 0) {
    return { ok: false, succeeded: 0, queued: 0, failed: 0, results: [] };
  }

  const mode = input.mode ?? "auto";
  const prefixUri = input.includeSourceContext && sourceId ? formatSessionContextUri(sourceId) : "";
  const finalText = prefixUri ? `${prefixUri}\n\n${trimmedMsg}` : trimmedMsg;

  const results = await Promise.all(
    dedupedTargets.map(async (targetId): Promise<BroadcastTargetResult> => {
      try {
        const target = await input.getSession(targetId);
        if (!target) {
          return { sessionId: targetId, ok: false, error: `Session not found: ${targetId}` };
        }
        if (target.archived) {
          return {
            sessionId: target.id,
            title: target.title,
            ok: false,
            error: "Target session is archived",
          };
        }
        const running = input.isSessionRunning(target.id);
        const steer = mode === "steer" || (mode === "auto" && running);
        const res = await input.sendPrompt({
          sessionId: target.id,
          text: finalText,
          steer,
        });
        return {
          sessionId: target.id,
          title: target.title,
          ok: true,
          turnId: res.turnId,
          queued: Boolean(res.queued),
        };
      } catch (err) {
        return {
          sessionId: targetId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  const succeeded = results.filter((r) => r.ok).length;
  const queued = results.filter((r) => r.ok && r.queued).length;
  const failed = results.length - succeeded;

  return {
    ok: succeeded > 0,
    succeeded,
    queued,
    failed,
    results,
  };
}

export interface MultiSessionReplySource {
  session: Session;
  blocks: readonly TranscriptBlock[];
  isRunning: boolean;
  turnId?: string | null;
}

export interface MultiSessionRepliesDigest {
  totalSessions: number;
  completedCount: number;
  runningCount: number;
  emptyCount: number;
  digestMarkdown: string;
  synthesisPrompt: string;
}

/**
 * Aggregates the latest (or broadcast-turn-specific) assistant replies across multiple sessions
 * into a clean Markdown digest and a ready-to-send AI synthesis prompt.
 */
export function buildMultiSessionRepliesDigest(input: {
  entries: readonly MultiSessionReplySource[];
  broadcastPrompt?: string | null;
  locale?: "zh-CN" | "en-US" | null;
  maxCharsPerSession?: number;
}): MultiSessionRepliesDigest {
  const isZh = (input.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const maxChars = Math.max(400, Math.min(8_000, input.maxCharsPerSession ?? 3_000));
  const cleanPrompt = input.broadcastPrompt ? cleanMessageText(input.broadcastPrompt, 600) : "";

  let completedCount = 0;
  let runningCount = 0;
  let emptyCount = 0;

  const sections: string[] = [];

  for (const entry of input.entries) {
    const { session, blocks, isRunning, turnId } = entry;
    const uri = formatSessionContextUri(session.id);

    const extractReply = (filterTurnId?: string | null): string => {
      const matched: string[] = [];
      for (const b of blocks) {
        if (b.role !== "assistant" || b.kind !== "text" || typeof b.payload.text !== "string") {
          continue;
        }
        if (filterTurnId && b.turnId !== filterTurnId) continue;
        const cleaned = cleanMessageText(b.payload.text, maxChars);
        if (cleaned) matched.push(cleaned);
      }
      if (filterTurnId) {
        return matched.join("\n\n").slice(0, maxChars);
      }
      return matched[matched.length - 1] ?? "";
    };

    const matchedTurnReply = turnId ? extractReply(turnId) : "";
    const latestAnyReply = matchedTurnReply || extractReply(null);
    const hasFreshReplyForTurn = turnId ? Boolean(matchedTurnReply) : Boolean(latestAnyReply);

    let statusTag: string;
    if (isRunning) {
      runningCount += 1;
      statusTag = isZh ? "⏳ 运行中" : "⏳ Running";
    } else if (hasFreshReplyForTurn) {
      completedCount += 1;
      statusTag = isZh ? "✅ 已回复" : "✅ Replied";
    } else {
      emptyCount += 1;
      statusTag = isZh ? "⚪ 暂无新回复" : "⚪ No new reply";
    }

    let body: string;
    if (hasFreshReplyForTurn) {
      body = matchedTurnReply || latestAnyReply;
    } else if (turnId && isRunning && latestAnyReply) {
      body = `${
        isZh
          ? "> （本次广播轮次仍在生成中，以下为该会话此前最新回复）\n\n"
          : "> (Current broadcast turn is still running; showing previous latest reply)\n\n"
      }${latestAnyReply}`;
    } else if (isRunning) {
      body = isZh
        ? "_该会话仍在执行中，暂未产出文本回复。_"
        : "_Still running; no text output yet._";
    } else if (turnId) {
      body = isZh
        ? "_本次广播轮次暂未产出新回复（可能仍在排队、已取消或执行出错）。_"
        : "_No new reply produced for this broadcast turn yet (may still be queued, cancelled, or failed)._";
    } else {
      body = isZh ? "_该会话暂未产出助手文本回复。_" : "_No assistant text reply yet._";
    }

    const branchInfo = session.worktreeBranch ? ` · branch \`${session.worktreeBranch}\`` : "";
    const modelInfo = session.modelId ? ` · \`${session.modelId}\`` : "";

    sections.push(
      [
        `### ${session.title} (${statusTag})`,
        `- Session ID: \`${session.id}\` · Ref: \`${uri}\`${modelInfo}${branchInfo}`,
        "",
        body,
      ].join("\n"),
    );
  }

  const headerTitle = isZh
    ? `## 多会话广播回复汇总（${input.entries.length} 个会话）`
    : `## Multi-Session Broadcast Replies Summary (${input.entries.length} sessions)`;

  const statsLine = isZh
    ? `> 已回复：${completedCount} · 运行中：${runningCount} · 暂无回复：${emptyCount}`
    : `> Replied: ${completedCount} · Running: ${runningCount} · Empty: ${emptyCount}`;

  const promptQuote = cleanPrompt
    ? isZh
      ? `**广播指令**：${cleanPrompt}`
      : `**Broadcast Prompt**: ${cleanPrompt}`
    : "";

  const digestMarkdown = [headerTitle, statsLine, promptQuote, "", ...sections]
    .filter((line, idx) => idx === 3 || Boolean(line))
    .join("\n\n");

  const synthesisPrompt = isZh
    ? [
        `请综合汇总并对比分析以下 ${input.entries.length} 个广播会话的回复结果：`,
        "1. 提炼各会话的共同结论与核心成果；",
        "2. 指出不同会话之间的差异、潜在冲突或遗漏点；",
        "3. 给出清晰整合后的最终建议与下一步行动方案。",
        "",
        digestMarkdown,
      ].join("\n")
    : [
        `Please synthesize and compare the replies from these ${input.entries.length} broadcast sessions:`,
        "1. Highlight key consensus findings and completed outcomes;",
        "2. Call out differences, conflicts, or gaps across sessions;",
        "3. Provide a clear consolidated recommendation and next steps.",
        "",
        digestMarkdown,
      ].join("\n");

  return {
    totalSessions: input.entries.length,
    completedCount,
    runningCount,
    emptyCount,
    digestMarkdown,
    synthesisPrompt,
  };
}
