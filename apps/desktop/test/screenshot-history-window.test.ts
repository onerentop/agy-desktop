import type { TranscriptBlock } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  buildCompactionLlmPrompt,
  buildCompactionSummary,
  buildPriorHistoryReplay,
  computeScreenshotSlidingWindow,
  isScreenshotToolBlock,
  summarizeScreenshotToolBlock,
} from "../electron/main/compaction.ts";
import {
  DEFAULT_SCREENSHOT_WINDOW_SIZE,
  ScreenshotHistoryWindow,
} from "../electron/main/screenshotHistoryWindow.ts";

function makePngBase64(seed: string): string {
  return Buffer.from(`fake-png-payload-${seed}`).toString("base64");
}

function makeScreenshotBlock(index: number, title = "computer_screenshot"): TranscriptBlock {
  return {
    id: `blk-shot-${index}`,
    sessionId: "sess-1",
    turnId: `turn-${index}`,
    seq: index,
    role: "assistant",
    kind: "tool_call",
    createdAt: 1700000000000 + index * 1000,
    payload: {
      title,
      status: "completed",
      output: [
        `Captured "Window ${index}" (1440x900, scale=1.5x) (remainingSteps=${20 - index})`,
        "Coordinate metadata: image=1440x900, physicalRegion=(0,0,2560x1600), scaleFactor=1.5, cursor=(100,100)",
        "Pass screenshot pixel coordinates (0..1440, 0..900) directly to computer_click / computer_move / computer_drag / computer_scroll (or pass region to zoom).",
        `Saved file: C:/tmp/screenshots/screenshot-${index}.png`,
        `To display this screenshot inline, embed as Markdown: ![Desktop Screenshot](C:/tmp/screenshots/screenshot-${index}.png)`,
      ].join("\n"),
    },
  };
}

describe("ScreenshotHistoryWindow sliding window and visual deduplication", () => {
  it("tracks active sliding window of latest K captures and prunes older shots cleanly", () => {
    const win = new ScreenshotHistoryWindow(DEFAULT_SCREENSHOT_WINDOW_SIZE);
    expect(win.getWindowSize()).toBe(3);

    for (let i = 1; i <= 5; i++) {
      const decision = win.recordCapture({
        sessionId: "sess-a",
        tool: "computer_screenshot",
        sourceSignature: "screen|Entire Screen|0,0,2560x1600|raw",
        label: "Entire Screen",
        width: 1440,
        height: 900,
        dataBase64: makePngBase64(`frame-${i}`),
        savedPath: `/tmp/screenshot-${i}.png`,
      });
      expect(decision.includeInlineImage).toBe(true);
      expect(decision.unchanged).toBe(false);
      if (i <= 3) {
        expect(decision.prunedCount).toBe(0);
      } else {
        expect(decision.prunedCount).toBe(i - 3);
        expect(decision.activeWindow.map((e) => e.seq)).toEqual([i - 2, i - 1, i]);
        expect(decision.summaryLines.join("\n")).toContain(
          `active [#${i - 2}, #${i - 1}, #${i}] (3/3)`,
        );
        expect(decision.summaryLines.join("\n")).toContain(`pruned ${i - 3} older shot(s)`);
      }
    }

    // 6th distinct inline image reaches 2x window size -> emits /compact context hint
    const sixth = win.recordCapture({
      sessionId: "sess-a",
      tool: "computer_screenshot",
      sourceSignature: "screen|Entire Screen|0,0,2560x1600|raw",
      label: "Entire Screen",
      width: 1440,
      height: 900,
      dataBase64: makePngBase64("frame-6"),
      savedPath: "/tmp/screenshot-6.png",
    });
    expect(sixth.totalInlineImages).toBe(6);
    expect(sixth.summaryLines.join("\n")).toContain("/compact");
  });

  it("omits duplicate image payloads on unchanged consecutive frames unless forceImage=true", () => {
    const win = new ScreenshotHistoryWindow(3);
    const sameBytes = makePngBase64("identical-frame");

    const first = win.recordCapture({
      sessionId: "sess-dedup",
      tool: "browser_screenshot",
      sourceSignature: "tab-1|https://example.com|1280x720",
      label: "Example",
      width: 1280,
      height: 720,
      dataBase64: sameBytes,
      savedPath: "/tmp/s1.png",
    });
    expect(first.includeInlineImage).toBe(true);
    expect(first.unchanged).toBe(false);

    // Consecutive identical screenshot -> inline image omitted to save tokens
    const dup = win.recordCapture({
      sessionId: "sess-dedup",
      tool: "browser_screenshot",
      sourceSignature: "tab-1|https://example.com|1280x720",
      label: "Example",
      width: 1280,
      height: 720,
      dataBase64: sameBytes,
      savedPath: "/tmp/s2.png",
    });
    expect(dup.unchanged).toBe(true);
    expect(dup.includeInlineImage).toBe(false);
    expect(dup.entry.deduplicatedOfSeq).toBe(1);
    expect(dup.totalDeduplicatedImages).toBe(1);
    expect(dup.summaryLines.join("\n")).toContain("visual state unchanged from #1");
    expect(dup.summaryLines.join("\n")).toContain("saved ~1600 vision tokens via dedup");

    // forceImage=true overrides dedup cleanly
    const forced = win.recordCapture({
      sessionId: "sess-dedup",
      tool: "browser_screenshot",
      sourceSignature: "tab-1|https://example.com|1280x720",
      label: "Example",
      width: 1280,
      height: 720,
      dataBase64: sameBytes,
      savedPath: "/tmp/s3.png",
      forceImage: true,
    });
    expect(forced.unchanged).toBe(true);
    expect(forced.includeInlineImage).toBe(true);
  });

  it("isolates, rebinds, and clears session windows cleanly", () => {
    const win = new ScreenshotHistoryWindow(2);
    win.recordCapture({
      sessionId: "prewarm-1",
      tool: "computer_screenshot",
      sourceSignature: "screen|0",
      label: "Screen",
      width: 1440,
      height: 900,
      dataBase64: makePngBase64("p1"),
      savedPath: "/tmp/p1.png",
    });
    expect(win.getSessionSnapshot("other-sess").totalObserved).toBe(0);

    win.rebindSession("prewarm-1", "real-sess");
    expect(win.getSessionSnapshot("prewarm-1").totalObserved).toBe(0);
    expect(win.getSessionSnapshot("real-sess").totalObserved).toBe(1);

    win.clearSession("real-sess");
    expect(win.getSessionSnapshot("real-sess").totalObserved).toBe(0);
  });
});

describe("Compaction and history replay screenshot sliding window pruning", () => {
  it("folds older screenshot tool blocks beyond keepLatest while preserving latest compact summaries", () => {
    const userBlock: TranscriptBlock = {
      id: "blk-u1",
      sessionId: "sess-1",
      turnId: "turn-0",
      seq: 0,
      role: "user",
      kind: "text",
      createdAt: 1699999999000,
      payload: { text: "Automate desktop workflow and verify final dialog." },
    };
    const editBlock: TranscriptBlock = {
      id: "blk-edit",
      sessionId: "sess-1",
      turnId: "turn-3",
      seq: 100,
      role: "assistant",
      kind: "tool_call",
      createdAt: 1700000003500,
      payload: {
        title: "edit_file",
        status: "completed",
        changedPaths: ["apps/desktop/electron/main/computerUseService.ts"],
        output: "Updated coordinate mapping",
      },
    };

    const blocks: TranscriptBlock[] = [
      userBlock,
      makeScreenshotBlock(1),
      makeScreenshotBlock(2),
      makeScreenshotBlock(3),
      editBlock,
      makeScreenshotBlock(4),
      makeScreenshotBlock(5, "browser_screenshot"),
      makeScreenshotBlock(6),
    ];

    expect(isScreenshotToolBlock(blocks[1] as TranscriptBlock)).toBe(true);
    expect(isScreenshotToolBlock(editBlock)).toBe(false);
    expect(summarizeScreenshotToolBlock(blocks[6] as TranscriptBlock)).toContain(
      "file: C:/tmp/screenshots/screenshot-5.png",
    );

    const win = computeScreenshotSlidingWindow(blocks, 3);
    expect(win.prunedCount).toBe(3);
    expect(win.keptCount).toBe(3);
    expect(Array.from(win.prunedIndices)).toEqual([1, 2, 3]);

    // Deterministic compaction summary folds shots 1..3 and keeps 4..6 compactly
    const summaryRes = buildCompactionSummary(blocks, null, { screenshotWindowSize: 3 });
    expect(summaryRes.summary).toContain(
      "Screenshot history pruned (3 older capture(s) folded; kept latest 3)",
    );
    expect(summaryRes.summary).not.toContain("screenshot-1.png");
    expect(summaryRes.summary).not.toContain("screenshot-2.png");
    expect(summaryRes.summary).not.toContain("screenshot-3.png");
    expect(summaryRes.summary).toContain("screenshot-4.png");
    expect(summaryRes.summary).toContain("screenshot-5.png");
    expect(summaryRes.summary).toContain("screenshot-6.png");
    expect(summaryRes.summary).toContain("edit_file");

    // Prior history replay and LLM compaction prompt also fold older screenshots
    const replay = buildPriorHistoryReplay(blocks);
    expect(replay.mode).toBe("replay");
    expect(replay.replayText).toContain("folded 3 older screenshot(s)");
    expect(replay.replayText).not.toContain("screenshot-1.png");
    expect(replay.replayText).toContain("screenshot-6.png");
    expect(replay.replayText).not.toContain("Pass screenshot pixel coordinates");

    const prompt = buildCompactionLlmPrompt({ activeBlocks: blocks, locale: "en-US" });
    expect(prompt).toContain("folded 3 older screenshot(s)");
    expect(prompt).toContain("screenshot-4.png");
    expect(prompt).not.toContain("screenshot-2.png");
  });
});
