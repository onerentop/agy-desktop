import { describe, expect, it } from "vitest";
import { canonicalizeMcpTools, compactMcpToolText } from "../../server/src/builtInBrowserMcp.ts";
import { highlightCodeLazy, normalizeHighlightLanguage } from "../../web/src/lib/lazyHighlight.ts";
import {
  computeTranscriptWindow,
  evaluateCompactionSuggestion,
  splitStableMarkdownBlocks,
} from "../../web/src/lib/markdownStreaming.ts";

describe("Streaming Markdown block splitting & compaction suggestion", () => {
  it("splits completed top-level Markdown blocks while keeping fenced code and math intact", () => {
    const md = [
      "First paragraph line 1.",
      "",
      "```ts",
      "const a = 1;",
      "",
      "const b = 2;",
      "```",
      "",
      "$$",
      "x^2 + y^2 = z^2",
      "",
      "a + b = c",
      "$$",
      "",
      "Trailing active paragraph still streaming",
    ].join("\n");

    const blocks = splitStableMarkdownBlocks(md);
    expect(blocks).toHaveLength(4);
    expect(blocks[0]).toBe("First paragraph line 1.");
    expect(blocks[1]).toBe("```ts\nconst a = 1;\n\nconst b = 2;\n```");
    expect(blocks[2]).toBe("$$\nx^2 + y^2 = z^2\n\na + b = c\n$$");
    expect(blocks[3]).toBe("Trailing active paragraph still streaming");

    // Appending tokens to the trailing block leaves all prior blocks byte-for-byte identical
    const nextBlocks = splitStableMarkdownBlocks(`${md} more tokens`);
    expect(nextBlocks.slice(0, 3)).toEqual(blocks.slice(0, 3));
    expect(nextBlocks[3]).toBe("Trailing active paragraph still streaming more tokens");
  });

  it("keeps an unclosed trailing code fence grouped as a single active tail block", () => {
    const streaming = "Intro paragraph.\n\n```python\ndef foo():\n\n    return 1";
    const blocks = splitStableMarkdownBlocks(streaming);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toBe("Intro paragraph.");
    expect(blocks[1]).toBe("```python\ndef foo():\n\n    return 1");
  });

  it("suggests one-click compaction only when idle and over threshold", () => {
    expect(
      evaluateCompactionSuggestion({
        contextUsed: 140_000,
        contextWindow: 200_000,
        isRunning: false,
      }),
    ).toEqual({
      shouldSuggest: true,
      percent: 70,
      usedTokens: 140_000,
      windowTokens: 200_000,
    });

    // Hidden while turn is actively running
    expect(
      evaluateCompactionSuggestion({
        contextUsed: 180_000,
        contextWindow: 200_000,
        isRunning: true,
      }).shouldSuggest,
    ).toBe(false);

    // Triggered by absolute token count even on 1M context window
    expect(
      evaluateCompactionSuggestion({
        contextUsed: 170_000,
        contextWindow: 1_000_000,
        isRunning: false,
      }).shouldSuggest,
    ).toBe(true);

    // Below threshold stays quiet
    expect(
      evaluateCompactionSuggestion({
        contextUsed: 50_000,
        contextWindow: 200_000,
        isRunning: false,
      }).shouldSuggest,
    ).toBe(false);
  });

  it("compacts oversized MCP tool text outputs with head+tail preservation", () => {
    const short = "short output";
    expect(compactMcpToolText(short, 1000)).toBe(short);

    const head = `HEAD_START_${"A".repeat(800)}`;
    const middle = "M".repeat(2000);
    const tail = `${"Z".repeat(300)}_TAIL_END`;
    const huge = head + middle + tail;
    const compacted = compactMcpToolText(huge, 1000);

    expect(compacted.length).toBeLessThan(huge.length);
    expect(compacted.startsWith("HEAD_START_")).toBe(true);
    expect(compacted.endsWith("_TAIL_END")).toBe(true);
    expect(compacted.includes("truncated")).toBe(true);
  });

  it("windows long transcripts to trailing segments and auto-expands for jump targets", () => {
    const items = Array.from({ length: 100 }, (_, i) => `seg-${i}`);

    const defaultWin = computeTranscriptWindow(items, 36);
    expect(defaultWin.hiddenCount).toBe(64);
    expect(defaultWin.startIndex).toBe(64);
    expect(defaultWin.visibleSegments).toHaveLength(36);
    expect(defaultWin.visibleSegments[0]).toBe("seg-64");
    expect(defaultWin.visibleSegments[35]).toBe("seg-99");

    // Jump target inside collapsed prefix expands window backward with 2-item lead context
    const jumpedWin = computeTranscriptWindow(items, 36, 10);
    expect(jumpedWin.startIndex).toBe(8);
    expect(jumpedWin.hiddenCount).toBe(8);
    expect(jumpedWin.visibleSegments[0]).toBe("seg-8");
    expect(jumpedWin.visibleSegments[jumpedWin.visibleSegments.length - 1]).toBe("seg-99");

    // Short list returns original array without slicing
    const shortItems = ["a", "b", "c"];
    const shortWin = computeTranscriptWindow(shortItems, 36);
    expect(shortWin.hiddenCount).toBe(0);
    expect(shortWin.visibleSegments).toBe(shortItems);
  });

  it("normalizes highlight language aliases and lazily highlights code via JS engine", async () => {
    expect(normalizeHighlightLanguage("ts")).toBe("typescript");
    expect(normalizeHighlightLanguage("PWSH")).toBe("powershell");
    expect(normalizeHighlightLanguage("dockerfile")).toBe("docker");
    expect(normalizeHighlightLanguage("c++")).toBe("cpp");
    expect(normalizeHighlightLanguage("text")).toBeNull();
    expect(normalizeHighlightLanguage("some-exotic-unknown-lang")).toBeNull();

    expect(await highlightCodeLazy("plain text", "text", true)).toBeNull();
    expect(await highlightCodeLazy("x".repeat(80_001), "ts", true)).toBeNull();

    const html1 = await highlightCodeLazy("const x: number = 42;", "ts", true);
    expect(html1).toContain("<pre");
    expect(html1).toContain("const");

    // Second call hits LRU cache and returns identical HTML
    const html2 = await highlightCodeLazy("const x: number = 42;", "ts", true);
    expect(html2).toBe(html1);
  });

  it("canonicalizes MCP tool list order and nested schema keys for byte-stable prompt cache prefixes", () => {
    const toolsA = [
      {
        name: "z_tool",
        description: "Z",
        inputSchema: {
          type: "object",
          properties: { b: { type: "string" }, a: { type: "number" } },
        },
      },
      {
        name: "a_tool",
        description: "A",
        inputSchema: {
          properties: { y: { type: "boolean" }, x: { type: "string" } },
          type: "object",
        },
      },
    ];
    const toolsB = [
      {
        name: "a_tool",
        description: "A",
        inputSchema: {
          type: "object",
          properties: { x: { type: "string" }, y: { type: "boolean" } },
        },
      },
      {
        name: "z_tool",
        description: "Z",
        inputSchema: {
          properties: { a: { type: "number" }, b: { type: "string" } },
          type: "object",
        },
      },
    ];

    const canonA = canonicalizeMcpTools(toolsA);
    const canonB = canonicalizeMcpTools(toolsB);
    expect(canonA.map((t) => t.name)).toEqual(["a_tool", "z_tool"]);
    expect(JSON.stringify(canonA)).toBe(JSON.stringify(canonB));
  });
});
