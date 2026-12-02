import type { PlanApproval, TranscriptBlock } from "./domain.ts";

export interface AnchoredPlansResult {
  byAnchorBlockId: Map<string, PlanApproval[]>;
  unanchored: PlanApproval[];
}

/**
 * Anchors resolved (approved/rejected/interrupted) PlanApproval records back to the transcript
 * block where each plan was produced (`turnId` first, then `createdAt` fallback), so historical
 * plans scroll away naturally with their original turn instead of sticking below the latest reply.
 */
export function anchorResolvedPlansToBlocks(
  resolvedPlans: readonly PlanApproval[],
  blocks: readonly TranscriptBlock[],
): AnchoredPlansResult {
  const byAnchorBlockId = new Map<string, PlanApproval[]>();
  const unanchored: PlanApproval[] = [];
  if (resolvedPlans.length === 0) {
    return { byAnchorBlockId, unanchored };
  }

  const lastAssistantByTurn = new Map<string, string>();
  const lastAnyByTurn = new Map<string, string>();
  for (const block of blocks) {
    if (!block.turnId) continue;
    lastAnyByTurn.set(block.turnId, block.id);
    if (block.role === "assistant") {
      lastAssistantByTurn.set(block.turnId, block.id);
    }
  }

  const sorted = [...resolvedPlans].sort((a, b) => {
    const va = a.version ?? 1;
    const vb = b.version ?? 1;
    if (va !== vb) return va - vb;
    return a.createdAt - b.createdAt;
  });

  for (const plan of sorted) {
    let anchorId: string | null = null;
    if (plan.turnId) {
      anchorId = lastAssistantByTurn.get(plan.turnId) ?? lastAnyByTurn.get(plan.turnId) ?? null;
    }
    if (!anchorId && blocks.length > 0) {
      for (let i = blocks.length - 1; i >= 0; i -= 1) {
        const b = blocks[i]!;
        if (b.createdAt <= plan.createdAt) {
          anchorId = b.id;
          break;
        }
      }
      if (!anchorId) {
        anchorId = blocks[0]!.id;
      }
    }

    if (anchorId) {
      const list = byAnchorBlockId.get(anchorId) ?? [];
      list.push(plan);
      byAnchorBlockId.set(anchorId, list);
    } else {
      unanchored.push(plan);
    }
  }

  return { byAnchorBlockId, unanchored };
}
