import type { TranscriptBlock, Turn } from "@agy-desktop/shared";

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
