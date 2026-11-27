import type { Session, TranscriptBlock, Turn } from "@agy-desktop/shared";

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
