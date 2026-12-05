import type { CustomSubagent, Session, TranscriptBlock, Turn } from "@agy-desktop/shared";
import {
  classifyToolCategory,
  extractUniqueRelativePaths,
  formatCompactToolLabel,
  type ToolCategory,
} from "../../lib/turnProcessModel.ts";
import type { LiveToolCall } from "../../stores/appStore.ts";

const GENERIC_WORKER_ROLES = new Set([
  "worker",
  "research",
  "general",
  "agent",
  "subagent",
  "task",
  "assistant",
  "implementation",
  "review",
  "design",
  "test",
]);

function summarizeTaskForLabel(rawTask: string, maxLen = 30): string {
  const firstLine =
    rawTask
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? rawTask.trim();
  // Strip verbose leading filler like "请分析当前工作区（E:\...）的" so the distinctive topic shines first
  const cleaned = firstLine
    .replace(/^#+\s*/, "")
    .replace(/[`*_~]+/g, "")
    .replace(
      /^(?:请帮我|请你|请)?(?:分析|检查|查看|调研|梳理)(?:当前)?(?:工作区|项目)\s*[（(][^）)]{1,120}[）)]\s*(?:中的|里的|的|中)?/,
      "",
    )
    .replace(/\s+/g, " ")
    .replace(/[。；;，,：:]+$/, "")
    .trim();
  const base = cleaned.length >= 4 ? cleaned : firstLine.replace(/\s+/g, " ").trim();
  if (base.length <= maxLen) return base;
  return `${base.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Produces a descriptive, human-readable display label and optional role badge for a Worker card.
 * Avoids showing identical generic labels like "research" / "research" across multiple workers.
 */
export function formatWorkerDisplayName(
  worker: Pick<Session, "title" | "workerRole" | "workerTask">,
): { label: string; roleBadge: string | null } {
  const rawRole = worker.workerRole?.trim() ?? "";
  const strippedTitle = (worker.title ?? "").replace(/^\[Worker\]\s*/i, "").trim();
  const roleIsGeneric = !rawRole || GENERIC_WORKER_ROLES.has(rawRole.toLowerCase());
  const titleIsGeneric =
    !strippedTitle ||
    GENERIC_WORKER_ROLES.has(strippedTitle.toLowerCase()) ||
    (rawRole.length > 0 && strippedTitle.toLowerCase() === rawRole.toLowerCase() && roleIsGeneric);

  if (!titleIsGeneric) {
    const roleBadge =
      rawRole && rawRole.toLowerCase() !== strippedTitle.toLowerCase() ? rawRole : null;
    return { label: strippedTitle, roleBadge };
  }

  if (worker.workerTask?.trim()) {
    const derived = summarizeTaskForLabel(worker.workerTask);
    if (derived) {
      const roleBadge = rawRole && rawRole.toLowerCase() !== derived.toLowerCase() ? rawRole : null;
      return { label: derived, roleBadge };
    }
  }

  return {
    label: rawRole || strippedTitle || "Worker",
    roleBadge: null,
  };
}

/**
 * Deduplicates enabled subagents by normalized `slug`, applying scope precedence
 * (`project > global > builtin`) so local overrides never render duplicate `@slug` chips
 * in the Worker launcher or pickers.
 */
export function dedupeSubagentsByScope(subagents: ReadonlyArray<CustomSubagent>): CustomSubagent[] {
  const scopeRank = (scope?: CustomSubagent["scope"]): number =>
    scope === "project" ? 3 : scope === "global" ? 2 : 1;

  const bestBySlug = new Map<string, CustomSubagent>();
  for (const sa of subagents) {
    if (!sa.enabled) continue;
    const key = sa.slug.trim().toLowerCase();
    if (!key) continue;
    const existing = bestBySlug.get(key);
    if (!existing || scopeRank(sa.scope) > scopeRank(existing.scope)) {
      bestBySlug.set(key, sa);
    }
  }
  return [...bestBySlug.values()];
}

/**
 * Filters persisted transcript blocks for the live Worker trajectory inspector.
 * While the worker is actively streaming a running turn, assistant `text` and `tool_call`
 * blocks belonging to that running turn are excluded so the live stream buffer renders
 * them exclusively without duplicate rows. User prompt blocks and completed historical
 * turns are always preserved.
 */
export function filterWorkerInspectorBlocks(
  blocks: TranscriptBlock[],
  turns: Turn[],
  isRunning: boolean,
): TranscriptBlock[] {
  if (!isRunning) return blocks;
  const activeTurn = [...turns].reverse().find((tr) => tr.status === "running");
  if (!activeTurn) return blocks;
  return blocks.filter(
    (b) =>
      !(
        b.turnId === activeTurn.id &&
        b.role === "assistant" &&
        (b.kind === "text" || b.kind === "tool_call")
      ),
  );
}

export interface WorkerInspectorStep {
  id: string;
  toolCallId: string;
  label: string;
  category: ToolCategory;
  status: LiveToolCall["status"];
  relativePaths: string[];
}

export interface WorkerInspectorData {
  summaryText: string;
  taskPrompt: string;
  changedFiles: string[];
  steps: WorkerInspectorStep[];
  totalTokens: number;
  durationMs: number;
}

function stripInternalCommentMarkers(text: string): string {
  return text
    .replace(
      /[ \t]*<!--\s*(?:FOLLOW_UPS|GOAL_COMPLETE|GOAL_DONE|GOAL_BLOCKED|GOAL_FAILED|STEP_COMPLETE|TASK_COMPLETE)(?:\s*:[\s\S]*?)?\s*-->[ \t]*/gi,
      "",
    )
    .trim();
}

/**
 * Projects a Worker's persisted transcript + live streaming state into structured inspector views:
 * - `summaryText`: latest assistant reply (or live streaming answer) for the default Summary tab
 * - `changedFiles`: deduplicated project-relative paths edited/written by the worker
 * - `steps`: clean semantic tool timeline for the Trace tab
 * - `taskPrompt`: original delegated prompt isolated into the Prompt tab
 */
export function extractWorkerInspectorData(input: {
  worker: Pick<Session, "workerTask" | "workerSummary">;
  blocks: TranscriptBlock[];
  turns: Turn[];
  liveTools: ReadonlyArray<LiveToolCall>;
  streamText: string;
  isRunning: boolean;
  projectPath: string | null;
}): WorkerInspectorData {
  const { worker, blocks, turns, liveTools, streamText, isRunning, projectPath } = input;
  const visibleBlocks = filterWorkerInspectorBlocks(blocks, turns, isRunning);

  const stepByCallId = new Map<string, WorkerInspectorStep>();
  const orderedSteps: WorkerInspectorStep[] = [];
  const changedFileSet = new Set<string>();
  const changedFiles: string[] = [];

  const recordTool = (id: string, tool: LiveToolCall) => {
    const relativePaths = extractUniqueRelativePaths(tool, projectPath);
    const category = classifyToolCategory(tool.kind, tool.title);
    const label = formatCompactToolLabel(tool, category, relativePaths, projectPath);
    const step: WorkerInspectorStep = {
      id,
      toolCallId: tool.toolCallId,
      label,
      category,
      status:
        !isRunning && (tool.status === "in_progress" || tool.status === "pending")
          ? "completed"
          : tool.status,
      relativePaths,
    };

    const existing = stepByCallId.get(tool.toolCallId);
    if (existing) {
      const idx = orderedSteps.indexOf(existing);
      const mergedPaths = [...new Set([...existing.relativePaths, ...relativePaths])];
      const updated: WorkerInspectorStep = { ...step, relativePaths: mergedPaths };
      stepByCallId.set(tool.toolCallId, updated);
      if (idx >= 0) orderedSteps[idx] = updated;
    } else {
      stepByCallId.set(tool.toolCallId, step);
      orderedSteps.push(step);
    }

    if (category === "edit") {
      for (const rel of relativePaths) {
        const normKey = rel.toLowerCase();
        if (!changedFileSet.has(normKey)) {
          changedFileSet.add(normKey);
          changedFiles.push(rel);
        }
      }
    }
  };

  let latestAssistantText = "";
  const userPrompts: string[] = [];

  for (const b of visibleBlocks) {
    const p = b.payload as Record<string, unknown>;
    if (b.role === "user" && b.kind === "text" && typeof p.text === "string" && p.text.trim()) {
      userPrompts.push(p.text.trim());
    } else if (b.role === "assistant" && b.kind === "text" && typeof p.text === "string") {
      const cleaned = stripInternalCommentMarkers(p.text);
      if (cleaned) latestAssistantText = cleaned;
    } else if (b.kind === "tool_call") {
      const tool: LiveToolCall = {
        toolCallId: String(p.toolCallId ?? b.id),
        title: String(p.title ?? "Tool"),
        kind: String(p.kind ?? "other"),
        status: (p.status as LiveToolCall["status"]) ?? "completed",
        rawInput: p.rawInput as Record<string, unknown> | undefined,
        output: typeof p.output === "string" ? p.output : undefined,
        changedPaths: Array.isArray(p.changedPaths) ? (p.changedPaths as string[]) : undefined,
      };
      recordTool(b.id, tool);
    }
  }

  if (isRunning) {
    for (const lt of liveTools) {
      recordTool(`live-${lt.toolCallId}`, lt);
    }
  }

  const liveCleaned = isRunning ? stripInternalCommentMarkers(streamText) : "";
  const summaryText =
    liveCleaned ||
    latestAssistantText ||
    (worker.workerSummary ? stripInternalCommentMarkers(worker.workerSummary) : "");

  const taskPrompt = worker.workerTask?.trim() || userPrompts[0] || "";

  let totalTokens = 0;
  let durationMs = 0;
  for (const tr of turns) {
    totalTokens += tr.inputTokens + tr.outputTokens + tr.thinkingTokens;
    if (tr.endedAt && tr.endedAt > tr.startedAt) {
      durationMs += tr.endedAt - tr.startedAt;
    }
  }

  return {
    summaryText,
    taskPrompt,
    changedFiles,
    steps: orderedSteps,
    totalTokens,
    durationMs,
  };
}
