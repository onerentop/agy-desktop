export type DiffLineKind = "meta" | "context" | "add" | "del";

export interface ParsedDiffLine {
  id: string;
  kind: DiffLineKind;
  text: string;
  content: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface ParsedDiffHunk {
  index: number;
  header: string;
  oldStart: number;
  newStart: number;
  addCount: number;
  delCount: number;
  lines: ParsedDiffLine[];
}

export interface InlineDiffComment {
  id: string;
  relPath: string;
  lineNo: number;
  side: "new" | "old";
  codeLine: string;
  comment: string;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

/**
 * Parses a unified git diff string into structured hunks with exact old/new line numbers
 * for interactive inline commenting and hunk-level review actions.
 */
export function parseUnifiedDiff(diffText: string): {
  fileHeaders: string[];
  hunks: ParsedDiffHunk[];
} {
  const fileHeaders: string[] = [];
  const hunks: ParsedDiffHunk[] = [];
  if (!diffText?.trim()) {
    return { fileHeaders, hunks };
  }

  let currentHunk: ParsedDiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  let seq = 0;

  for (const rawLine of diffText.split("\n")) {
    seq += 1;
    const hunkMatch = HUNK_HEADER_RE.exec(rawLine);
    if (hunkMatch) {
      oldLine = Number.parseInt(hunkMatch[1] ?? "1", 10) || 1;
      newLine = Number.parseInt(hunkMatch[2] ?? "1", 10) || 1;
      currentHunk = {
        index: hunks.length,
        header: rawLine,
        oldStart: oldLine,
        newStart: newLine,
        addCount: 0,
        delCount: 0,
        lines: [],
      };
      hunks.push(currentHunk);
      continue;
    }

    if (!currentHunk) {
      if (
        rawLine.startsWith("diff --git") ||
        rawLine.startsWith("index ") ||
        rawLine.startsWith("--- ") ||
        rawLine.startsWith("+++ ") ||
        rawLine.startsWith("new file") ||
        rawLine.startsWith("deleted file")
      ) {
        fileHeaders.push(rawLine);
        continue;
      }
      // Fallback synthetic hunk for non-standard/headerless diff snippets
      currentHunk = {
        index: hunks.length,
        header: "@@ -1 +1 @@",
        oldStart: 1,
        newStart: 1,
        addCount: 0,
        delCount: 0,
        lines: [],
      };
      oldLine = 1;
      newLine = 1;
      hunks.push(currentHunk);
    }

    if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
      currentHunk.addCount += 1;
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${seq}`,
        kind: "add",
        text: rawLine,
        content: rawLine.slice(1),
        oldLineNo: null,
        newLineNo: newLine,
      });
      newLine += 1;
    } else if (rawLine.startsWith("-") && !rawLine.startsWith("---")) {
      currentHunk.delCount += 1;
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${seq}`,
        kind: "del",
        text: rawLine,
        content: rawLine.slice(1),
        oldLineNo: oldLine,
        newLineNo: null,
      });
      oldLine += 1;
    } else if (rawLine.startsWith("\\ No newline")) {
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${seq}`,
        kind: "meta",
        text: rawLine,
        content: rawLine,
        oldLineNo: null,
        newLineNo: null,
      });
    } else {
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${seq}`,
        kind: "context",
        text: rawLine,
        content: rawLine.startsWith(" ") ? rawLine.slice(1) : rawLine,
        oldLineNo: oldLine,
        newLineNo: newLine,
      });
      oldLine += 1;
      newLine += 1;
    }
  }

  return { fileHeaders, hunks };
}

/**
 * Formats one or more inline diff review comments into a crisp, actionable prompt
 * referencing exact file paths, line numbers, and code snippets.
 */
export function formatInlineReviewPrompt(comments: ReadonlyArray<InlineDiffComment>): string {
  if (comments.length === 0) return "";
  const lines: string[] = [
    "请根据以下 Diff 行内审查意见逐条修改代码，并在修改后运行受影响范围的检查验证：",
    "",
  ];
  comments.forEach((item, idx) => {
    const sideTag = item.side === "old" ? "旧行" : "L";
    const loc =
      item.side === "old"
        ? `${item.relPath} (${sideTag}${item.lineNo})`
        : `${item.relPath}:L${item.lineNo}`;
    const snippet = item.codeLine.trim().slice(0, 140);
    lines.push(`${idx + 1}. \`${loc}\``);
    if (snippet) {
      lines.push(`   - 代码行: \`${snippet}\``);
    }
    lines.push(`   - 审查意见: ${item.comment.trim()}`);
  });
  return lines.join("\n").trim();
}

/**
 * Constructs a valid unified Git patch targeting a single diff hunk so the main process
 * can atomically revert it via `git apply --reverse`.
 */
export function buildSingleHunkPatch(relPath: string, hunk: ParsedDiffHunk): string {
  const cleanRel = relPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  const bodyLines = hunk.lines.map((line) => {
    if (line.kind === "add" || line.kind === "del" || line.kind === "meta") {
      return line.text;
    }
    return line.text.startsWith(" ") ? line.text : ` ${line.content}`;
  });
  return [
    `diff --git a/${cleanRel} b/${cleanRel}`,
    `--- a/${cleanRel}`,
    `+++ b/${cleanRel}`,
    hunk.header,
    ...bodyLines,
    "",
  ].join("\n");
}

/**
 * Builds a surgical prompt instructing the agent to revert only a specific diff hunk
 * while preserving all other edits in the file (used as explicit fallback when atomic git revert conflicts).
 */
export function formatHunkRevertPrompt(relPath: string, hunk: ParsedDiffHunk): string {
  const preview = hunk.lines
    .slice(0, 24)
    .map((l) => l.text)
    .join("\n");
  return [
    `请仅撤回 \`${relPath}\` 中以下这处变更（${hunk.header}），保留该文件及工作区中的其他改动：`,
    "```diff",
    hunk.header,
    preview,
    "```",
  ].join("\n");
}
