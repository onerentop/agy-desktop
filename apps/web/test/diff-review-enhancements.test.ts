import { describe, expect, it } from "vitest";
import {
  buildSingleHunkPatch,
  filterWhitespaceOnlyDiffChanges,
  loadDiffViewMode,
  loadIgnoreWhitespace,
  parseUnifiedDiff,
  saveDiffViewMode,
  saveIgnoreWhitespace,
} from "../src/features/work-panel/diffReviewUtils.ts";
import { buildSplitDiffRows } from "../src/features/work-panel/splitDiffUtils.ts";

describe("diffReviewUtils ignoreWhitespace & persistence", () => {
  it("folds line-by-line whitespace-only indentation edits into context lines and counts hidden lines", () => {
    const diff = [
      "diff --git a/src/app.ts b/src/app.ts",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -1,4 +1,4 @@",
      " function demo() {",
      "-  const x = 1 + 2;",
      "+    const  x = 1  + 2;",
      "   return x;",
      " }",
    ].join("\n");

    const raw = parseUnifiedDiff(diff);
    expect(raw.hunks).toHaveLength(1);
    expect(raw.hunks[0]?.addCount).toBe(1);
    expect(raw.hunks[0]?.delCount).toBe(1);
    expect(raw.hiddenWhitespaceLines).toBe(0);

    const filtered = parseUnifiedDiff(diff, { ignoreWhitespace: true });
    expect(filtered.hunks).toHaveLength(1);
    expect(filtered.hiddenWhitespaceLines).toBe(2);

    const hunk = filtered.hunks[0];
    expect(hunk?.addCount).toBe(0);
    expect(hunk?.delCount).toBe(0);
    expect(hunk?.hiddenWhitespaceCount).toBe(2);

    const foldedLine = hunk?.lines.find((l) => l.whitespaceOnly);
    expect(foldedLine).toBeDefined();
    expect(foldedLine?.kind).toBe("context");
    expect(foldedLine?.oldLineNo).toBe(2);
    expect(foldedLine?.newLineNo).toBe(2);

    // Split diff aligns folded whitespace-only context line on both sides
    const splitRows = buildSplitDiffRows(hunk?.lines ?? []);
    const foldedRow = splitRows.find((r) => r.whitespaceOnly);
    expect(foldedRow?.left?.oldLineNo).toBe(2);
    expect(foldedRow?.right?.newLineNo).toBe(2);
  });

  it("preserves real code edits verbatim while folding separate whitespace-only hunks", () => {
    const diff = [
      "diff --git a/src/calc.ts b/src/calc.ts",
      "--- a/src/calc.ts",
      "+++ b/src/calc.ts",
      "@@ -1,3 +1,3 @@",
      "-  const a = 1;",
      "+    const a = 1;",
      " export const keep = true;",
      "@@ -10,3 +10,3 @@",
      " export function add(a: number, b: number) {",
      "-  return a + b;",
      "+  return a * b;",
      " }",
    ].join("\n");

    const parsed = parseUnifiedDiff(diff, { ignoreWhitespace: true });
    expect(parsed.hunks).toHaveLength(2);
    expect(parsed.hiddenWhitespaceLines).toBe(2);

    // First hunk: pure whitespace edit folded
    expect(parsed.hunks[0]?.addCount).toBe(0);
    expect(parsed.hunks[0]?.delCount).toBe(0);
    expect(parsed.hunks[0]?.hiddenWhitespaceCount).toBe(2);

    // Second hunk: real logic change preserved
    expect(parsed.hunks[1]?.addCount).toBe(1);
    expect(parsed.hunks[1]?.delCount).toBe(1);
    expect(parsed.hunks[1]?.hiddenWhitespaceCount).toBe(0);
    expect(
      parsed.hunks[1]?.lines.some((l) => l.kind === "del" && l.content.includes("a + b")),
    ).toBe(true);
    expect(
      parsed.hunks[1]?.lines.some((l) => l.kind === "add" && l.content.includes("a * b")),
    ).toBe(true);
  });

  it("folds multi-line whitespace reformatting and standalone blank-line additions/deletions", () => {
    const diff = [
      "diff --git a/src/format.ts b/src/format.ts",
      "--- a/src/format.ts",
      "+++ b/src/format.ts",
      "@@ -1,5 +1,6 @@",
      "-const list = [1, 2];",
      "+const list = [",
      "+  1, 2",
      "+];",
      "+   ",
      "-   ",
      " export default list;",
    ].join("\n");

    const parsed = parseUnifiedDiff(diff, { ignoreWhitespace: true });
    const hunk = parsed.hunks[0];
    expect(hunk).toBeDefined();
    expect(hunk?.addCount).toBe(0);
    expect(hunk?.delCount).toBe(0);
    // 1 del + 3 adds (reformatted) + 1 blank add + 1 blank del = 6 hidden whitespace lines
    expect(parsed.hiddenWhitespaceLines).toBe(6);
  });

  it("does not break atomic hunk-level Git patch generation after ignoreWhitespace filtering", () => {
    const diff = [
      "diff --git a/src/index.ts b/src/index.ts",
      "--- a/src/index.ts",
      "+++ b/src/index.ts",
      "@@ -1,3 +1,3 @@",
      " const top = 1;",
      "-  const mid = 2;",
      "+    const mid = 2;",
      " const bot = 3;",
    ].join("\n");

    const raw = parseUnifiedDiff(diff);
    const filtered = filterWhitespaceOnlyDiffChanges(raw.hunks);
    const rawHunk = raw.hunks[0];
    const filteredHunk = filtered.hunks[0];

    expect(rawHunk).toBeDefined();
    expect(filteredHunk).toBeDefined();
    if (!rawHunk || !filteredHunk) return;

    // Original hunk was not mutated
    expect(rawHunk.addCount).toBe(1);
    expect(rawHunk.delCount).toBe(1);

    // Filtered hunk still generates the exact original Git patch for `git apply --reverse`
    expect(buildSingleHunkPatch("src/index.ts", filteredHunk)).toBe(
      buildSingleHunkPatch("src/index.ts", rawHunk),
    );
  });

  it("handles empty diffs and safely falls back when localStorage is unavailable", () => {
    const empty = parseUnifiedDiff("", { ignoreWhitespace: true });
    expect(empty.hunks).toEqual([]);
    expect(empty.hiddenWhitespaceLines).toBe(0);

    // In Node/Vitest environment without window.localStorage, helpers must not throw
    expect(() => saveDiffViewMode("split")).not.toThrow();
    expect(() => saveIgnoreWhitespace(true)).not.toThrow();
    expect(["unified", "split"]).toContain(loadDiffViewMode());
    expect(typeof loadIgnoreWhitespace()).toBe("boolean");
  });
});
