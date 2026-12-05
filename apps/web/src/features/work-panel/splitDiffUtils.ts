import type { ParsedDiffLine } from "./diffReviewUtils.ts";

export interface SplitDiffCell {
  line: ParsedDiffLine | null;
}

export interface SplitDiffRow {
  key: string;
  left: ParsedDiffLine | null;
  right: ParsedDiffLine | null;
  whitespaceOnly?: boolean;
}

/**
 * Pairs unified diff hunk lines into side-by-side Split Diff rows:
 *   - Context lines appear on both sides simultaneously
 *   - Consecutive deletion (`-`) and addition (`+`) blocks align row-by-row for clean visual comparison
 *   - Unmatched deletions/additions pad the opposite side with `null`
 */
export function buildSplitDiffRows(lines: readonly ParsedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i];
    if (!cur) {
      i += 1;
      continue;
    }
    if (cur.kind === "context" || cur.kind === "meta") {
      rows.push({
        key: `ctx:${cur.id}`,
        left: cur,
        right: cur,
        whitespaceOnly: cur.whitespaceOnly,
      });
      i += 1;
      continue;
    }

    const dels: ParsedDiffLine[] = [];
    const adds: ParsedDiffLine[] = [];
    while (i < lines.length && lines[i]?.kind === "del") {
      const d = lines[i];
      if (d) dels.push(d);
      i += 1;
    }
    while (i < lines.length && lines[i]?.kind === "add") {
      const a = lines[i];
      if (a) adds.push(a);
      i += 1;
    }

    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k += 1) {
      const left = dels[k] ?? null;
      const right = adds[k] ?? null;
      rows.push({
        key: `pair:${left?.id ?? "empty"}:${right?.id ?? "empty"}:${k}`,
        left,
        right,
      });
    }
  }

  return rows;
}
