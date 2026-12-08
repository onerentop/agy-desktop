import type { PlanApproval, TranscriptBlock } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { anchorResolvedPlansToBlocks } from "../src/features/approvals/planTimeline.ts";

function makeBlock(partial: Partial<TranscriptBlock> & { id: string }): TranscriptBlock {
  return {
    id: partial.id,
    sessionId: "s1",
    turnId: partial.turnId ?? null,
    seq: partial.seq ?? 1,
    role: partial.role ?? "assistant",
    kind: partial.kind ?? "text",
    payload: partial.payload ?? { text: "hello" },
    createdAt: partial.createdAt ?? 1000,
  };
}

function makePlan(partial: Partial<PlanApproval> & { id: string }): PlanApproval {
  return {
    id: partial.id,
    sessionId: "s1",
    turnId: partial.turnId ?? "t1",
    kind: "plan",
    version: partial.version ?? 1,
    title: partial.title ?? "Implementation Plan",
    planMarkdown: partial.planMarkdown ?? "# Plan",
    status: partial.status ?? "approved",
    approvedPermissionMode: "accept-edits",
    artifactRelPath: null,
    artifactSha256: "abc12345",
    executionState: partial.executionState ?? "completed",
    createdAt: partial.createdAt ?? 1000,
    resolvedAt: partial.resolvedAt ?? 1500,
  };
}

describe("Plan timeline anchoring", () => {
  it("anchors resolved plans to the last assistant block of their own turn instead of latest reply", () => {
    const blocks: TranscriptBlock[] = [
      makeBlock({ id: "b1-user", turnId: "t1", role: "user", seq: 1, createdAt: 100 }),
      makeBlock({
        id: "b1-tool",
        turnId: "t1",
        role: "assistant",
        kind: "tool_call",
        seq: 2,
        createdAt: 110,
      }),
      makeBlock({ id: "b1-text", turnId: "t1", role: "assistant", seq: 3, createdAt: 120 }),
      makeBlock({ id: "b2-user", turnId: "t2", role: "user", seq: 4, createdAt: 200 }),
      makeBlock({ id: "b2-text", turnId: "t2", role: "assistant", seq: 5, createdAt: 220 }),
      makeBlock({ id: "b3-user", turnId: "t3", role: "user", seq: 6, createdAt: 300 }),
      makeBlock({ id: "b3-text", turnId: "t3", role: "assistant", seq: 7, createdAt: 320 }),
    ];

    const v1 = makePlan({ id: "p1", turnId: "t1", version: 1, status: "rejected", createdAt: 125 });
    const v2 = makePlan({ id: "p2", turnId: "t2", version: 2, status: "approved", createdAt: 225 });

    const res = anchorResolvedPlansToBlocks([v2, v1], blocks);
    expect(res.unanchored).toHaveLength(0);
    expect(res.byAnchorBlockId.get("b1-text")?.map((p) => p.id)).toEqual(["p1"]);
    expect(res.byAnchorBlockId.get("b2-text")?.map((p) => p.id)).toEqual(["p2"]);
    // Later turn t3 must NOT inherit historical plans
    expect(res.byAnchorBlockId.get("b3-text")).toBeUndefined();
  });

  it("falls back to createdAt timeline when turnId is missing or pruned, and keeps empty sessions unanchored", () => {
    const blocks: TranscriptBlock[] = [
      makeBlock({ id: "b1", turnId: "t1", createdAt: 100 }),
      makeBlock({ id: "b2", turnId: "t2", createdAt: 500 }),
    ];
    const orphanPlan = makePlan({ id: "p-old", turnId: "t-missing", createdAt: 250 });
    const res = anchorResolvedPlansToBlocks([orphanPlan], blocks);
    expect(res.byAnchorBlockId.get("b1")?.map((p) => p.id)).toEqual(["p-old"]);
    expect(res.byAnchorBlockId.get("b2")).toBeUndefined();

    const emptyRes = anchorResolvedPlansToBlocks([orphanPlan], []);
    expect(emptyRes.unanchored.map((p) => p.id)).toEqual(["p-old"]);
  });
});
