import { isOutOfCreditMessage, type TranscriptBlock } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { findOutOfCreditErrorBlock } from "../src/features/chat/OutOfCreditStrip.tsx";
import { extractSessionOutlineItems } from "../src/features/chat/SessionOutlineRail.tsx";

function makeBlock(
  partial: Partial<TranscriptBlock> & Pick<TranscriptBlock, "id" | "role" | "kind" | "payload">,
): TranscriptBlock {
  return {
    sessionId: "sess-1",
    turnId: "turn-1",
    seq: 1,
    createdAt: 1_700_000_000_000,
    ...partial,
  };
}

describe("extractSessionOutlineItems", () => {
  it("extracts cleaned user prompt items, skipping assistant/tool/wakeup blocks", () => {
    const blocks: TranscriptBlock[] = [
      makeBlock({
        id: "b1",
        seq: 1,
        role: "user",
        kind: "text",
        payload: { text: "First question about architecture\nwith details" },
      }),
      makeBlock({
        id: "b2",
        seq: 2,
        role: "assistant",
        kind: "text",
        payload: { text: "Assistant reply" },
      }),
      makeBlock({
        id: "b3",
        seq: 3,
        role: "user",
        kind: "text",
        payload: { text: "@session:abc123 Explain why this fails" },
      }),
      makeBlock({
        id: "b4",
        seq: 4,
        role: "user",
        kind: "text",
        payload: { text: "A".repeat(70) },
      }),
    ];

    const items = extractSessionOutlineItems(blocks);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      blockId: "b1",
      index: 0,
      preview: "First question about architecture",
    });
    expect(items[1]).toMatchObject({
      blockId: "b3",
      index: 1,
      preview: "Explain why this fails",
    });
    expect(items[2]?.preview.length).toBeLessThanOrEqual(48);
    expect(items[2]?.preview.endsWith("…")).toBe(true);
  });
});

describe("isOutOfCreditMessage", () => {
  it("matches known credit/quota exhaustion messages and ignores unrelated errors", () => {
    expect(isOutOfCreditMessage("当前模型配额已耗尽（HTTP 429 QUOTA_EXHAUSTED）")).toBe(true);
    expect(isOutOfCreditMessage("AI credits balance is too low")).toBe(true);
    expect(isOutOfCreditMessage("HTTP 402 Payment Required")).toBe(true);
    expect(isOutOfCreditMessage("Connection reset by peer")).toBe(false);
    expect(isOutOfCreditMessage(null)).toBe(false);
  });
});

describe("findOutOfCreditErrorBlock", () => {
  it("ignores normal assistant replies mentioning quota_exhausted, 额度耗尽, or HTTP 402", () => {
    const blocks: TranscriptBlock[] = [
      makeBlock({
        id: "a1",
        role: "assistant",
        kind: "text",
        payload: {
          text: "说明：当出现 HTTP 402 Payment Required 或 quota_exhausted（额度耗尽）时会自动提示切换账号。",
        },
      }),
    ];
    expect(findOutOfCreditErrorBlock(blocks)).toBeNull();
  });

  it("ignores system non-error blocks without isError: true", () => {
    const blocks: TranscriptBlock[] = [
      makeBlock({
        id: "s1",
        role: "system",
        kind: "text",
        payload: { text: "quota_exhausted diagnostic note" },
      }),
    ];
    expect(findOutOfCreditErrorBlock(blocks)).toBeNull();
  });

  it("matches trailing system error block with isError: true and quota/credit semantics or failureKind", () => {
    const byText: TranscriptBlock[] = [
      makeBlock({
        id: "e1",
        role: "system",
        kind: "text",
        payload: { text: "HTTP 402 Payment Required: AI credits exhausted", isError: true },
      }),
    ];
    expect(findOutOfCreditErrorBlock(byText)).toEqual({
      id: "e1",
      message: "HTTP 402 Payment Required: AI credits exhausted",
    });

    const byKind: TranscriptBlock[] = [
      makeBlock({
        id: "e2",
        role: "system",
        kind: "text",
        payload: {
          text: "Upstream rejected request",
          isError: true,
          failureKind: "quota_exhausted",
        },
      }),
    ];
    expect(findOutOfCreditErrorBlock(byKind)).toEqual({
      id: "e2",
      message: "Upstream rejected request",
    });
  });

  it("returns null when a newer block follows an earlier out-of-credit error block", () => {
    const blocks: TranscriptBlock[] = [
      makeBlock({
        id: "e1",
        seq: 1,
        role: "system",
        kind: "text",
        payload: { text: "HTTP 402 Payment Required", isError: true },
      }),
      makeBlock({
        id: "a2",
        seq: 2,
        role: "assistant",
        kind: "text",
        payload: { text: "Resumed after switching profile." },
      }),
    ];
    expect(findOutOfCreditErrorBlock(blocks)).toBeNull();
  });
});
