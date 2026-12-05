export type DiffLineKind = "meta" | "context" | "add" | "del";
export type DiffViewMode = "unified" | "split";

export interface ParsedDiffLine {
  id: string;
  kind: DiffLineKind;
  text: string;
  content: string;
  oldLineNo: number | null;
  newLineNo: number | null;
  whitespaceOnly?: boolean;
}

export interface ParsedDiffHunk {
  index: number;
  header: string;
  oldStart: number;
  newStart: number;
  addCount: number;
  delCount: number;
  lines: ParsedDiffLine[];
  /** Preserves original unfiltered lines when ignoreWhitespace folds whitespace-only edits. */
  rawLines?: ParsedDiffLine[];
  /** Number of whitespace-only diff lines hidden/folded within this hunk. */
  hiddenWhitespaceCount?: number;
}

export interface ParseUnifiedDiffOptions {
  ignoreWhitespace?: boolean;
}

export interface ParseUnifiedDiffResult {
  fileHeaders: string[];
  hunks: ParsedDiffHunk[];
  hiddenWhitespaceLines: number;
}

export interface InlineDiffComment {
  id: string;
  relPath: string;
  lineNo: number;
  side: "new" | "old";
  codeLine: string;
  comment: string;
}

const DIFF_VIEW_MODE_STORAGE_KEY = "agy.review.diffViewMode";
const DIFF_IGNORE_WS_STORAGE_KEY = "agy.review.ignoreWhitespace";

export function loadDiffViewMode(): DiffViewMode {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return "unified";
    }
    const raw = window.localStorage.getItem(DIFF_VIEW_MODE_STORAGE_KEY);
    return raw === "split" ? "split" : "unified";
  } catch {
    return "unified";
  }
}

export function saveDiffViewMode(mode: DiffViewMode): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") return;
    window.localStorage.setItem(DIFF_VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

export function loadIgnoreWhitespace(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return false;
    }
    return window.localStorage.getItem(DIFF_IGNORE_WS_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveIgnoreWhitespace(ignore: boolean): void {
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") return;
    window.localStorage.setItem(DIFF_IGNORE_WS_STORAGE_KEY, ignore ? "1" : "0");
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

function stripWhitespace(text: string): string {
  return text.replace(/\s+/g, "");
}

/**
 * Folds whitespace-only diff changes inside parsed hunks into context lines without mutating
 * the original hunks or losing `rawLines` required for atomic hunk-level Git revert.
 */
export function filterWhitespaceOnlyDiffChanges(hunks: readonly ParsedDiffHunk[]): {
  hunks: ParsedDiffHunk[];
  hiddenWhitespaceLines: number;
} {
  let totalHidden = 0;
  const filteredHunks: ParsedDiffHunk[] = [];

  for (const hunk of hunks) {
    const srcLines = hunk.rawLines ?? hunk.lines;
    const nextLines: ParsedDiffLine[] = [];
    let hunkHidden = 0;
    let i = 0;

    while (i < srcLines.length) {
      const cur = srcLines[i];
      if (!cur) {
        i += 1;
        continue;
      }
      if (cur.kind === "context" || cur.kind === "meta") {
        nextLines.push(cur);
        i += 1;
        continue;
      }

      const dels: ParsedDiffLine[] = [];
      const adds: ParsedDiffLine[] = [];
      while (i < srcLines.length && srcLines[i]?.kind === "del") {
        const d = srcLines[i];
        if (d) dels.push(d);
        i += 1;
      }
      while (i < srcLines.length && srcLines[i]?.kind === "add") {
        const a = srcLines[i];
        if (a) adds.push(a);
        i += 1;
      }

      if (dels.length > 0 && adds.length > 0) {
        const isLineByLineWsOnly =
          dels.length === adds.length &&
          dels.every((d, idx) => {
            const a = adds[idx];
            return a !== undefined && stripWhitespace(d.content) === stripWhitespace(a.content);
          });

        if (isLineByLineWsOnly) {
          for (let k = 0; k < adds.length; k += 1) {
            const d = dels[k];
            const a = adds[k];
            if (!a) continue;
            nextLines.push({
              id: a.id,
              kind: "context",
              text: ` ${a.content}`,
              content: a.content,
              oldLineNo: d?.oldLineNo ?? null,
              newLineNo: a.newLineNo,
              whitespaceOnly: true,
            });
          }
          hunkHidden += dels.length + adds.length;
          continue;
        }

        const delJoined = dels.map((d) => stripWhitespace(d.content)).join("");
        const addJoined = adds.map((a) => stripWhitespace(a.content)).join("");
        if (delJoined === addJoined) {
          for (let k = 0; k < adds.length; k += 1) {
            const a = adds[k];
            if (!a) continue;
            nextLines.push({
              id: a.id,
              kind: "context",
              text: ` ${a.content}`,
              content: a.content,
              oldLineNo: dels[k]?.oldLineNo ?? null,
              newLineNo: a.newLineNo,
              whitespaceOnly: true,
            });
          }
          hunkHidden += dels.length + adds.length;
          continue;
        }

        // Real code change — preserve both sides verbatim
        for (const d of dels) nextLines.push(d);
        for (const a of adds) nextLines.push(a);
      } else if (dels.length > 0) {
        for (const d of dels) {
          if (stripWhitespace(d.content) === "") {
            hunkHidden += 1;
          } else {
            nextLines.push(d);
          }
        }
      } else {
        for (const a of adds) {
          if (stripWhitespace(a.content) === "") {
            nextLines.push({
              id: a.id,
              kind: "context",
              text: ` ${a.content}`,
              content: a.content,
              oldLineNo: null,
              newLineNo: a.newLineNo,
              whitespaceOnly: true,
            });
            hunkHidden += 1;
          } else {
            nextLines.push(a);
          }
        }
      }
    }

    let addCount = 0;
    let delCount = 0;
    for (const line of nextLines) {
      if (line.kind === "add") addCount += 1;
      else if (line.kind === "del") delCount += 1;
    }

    totalHidden += hunkHidden;
    filteredHunks.push({
      ...hunk,
      addCount,
      delCount,
      lines: nextLines,
      rawLines: srcLines,
      hiddenWhitespaceCount: hunkHidden,
    });
  }

  return { hunks: filteredHunks, hiddenWhitespaceLines: totalHidden };
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

/**
 * Parses a unified git diff string into structured hunks with exact old/new line numbers
 * for interactive inline commenting and hunk-level review actions.
 */
export function parseUnifiedDiff(
  diffText: string,
  options?: ParseUnifiedDiffOptions,
): ParseUnifiedDiffResult {
  const fileHeaders: string[] = [];
  const hunks: ParsedDiffHunk[] = [];
  if (!diffText?.trim()) {
    return { fileHeaders, hunks, hiddenWhitespaceLines: 0 };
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

  if (options?.ignoreWhitespace) {
    const filtered = filterWhitespaceOnlyDiffChanges(hunks);
    return {
      fileHeaders,
      hunks: filtered.hunks,
      hiddenWhitespaceLines: filtered.hiddenWhitespaceLines,
    };
  }

  return { fileHeaders, hunks, hiddenWhitespaceLines: 0 };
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
  const sourceLines = hunk.rawLines ?? hunk.lines;
  const bodyLines = sourceLines.map((line) => {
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
export function countDiffStats(diffText: string): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) add += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) del += 1;
  }
  return { add, del };
}

export function splitFilePath(relPath: string): { fileName: string; dirPath: string } {
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx === -1) return { fileName: normalized, dirPath: "" };
  return { fileName: normalized.slice(idx + 1), dirPath: normalized.slice(0, idx) };
}

const LANG_BY_EXT: Record<string, string> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  rs: "rust",
  py: "python",
  json: "json",
  md: "markdown",
  css: "css",
  scss: "scss",
  html: "html",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  sh: "bash",
  bash: "bash",
  ps1: "powershell",
  sql: "sql",
  go: "go",
  java: "java",
  kt: "kotlin",
  c: "c",
  cpp: "cpp",
  h: "c",
  hpp: "cpp",
};

export function inferLanguageFromPath(relPath: string): string {
  const lower = relPath.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot === -1) return "text";
  return LANG_BY_EXT[lower.slice(dot + 1)] ?? "text";
}

export function extractShikiLineHtmls(shikiHtml: string | null): string[] | null {
  if (!shikiHtml) return null;
  const codeMatch = shikiHtml.match(/<code[^>]*>([\s\S]*?)<\/code>/);
  if (!codeMatch) return null;
  const inner = codeMatch[1] ?? "";
  const lines: string[] = [];
  const lineRe = /<span class="line">([\s\S]*?)<\/span>(?=\n|$)/g;
  for (let m = lineRe.exec(inner); m !== null; m = lineRe.exec(inner)) {
    lines.push(m[1] ?? "");
  }
  return lines.length > 0 ? lines : null;
}

export function formatHunkRevertPrompt(relPath: string, hunk: ParsedDiffHunk): string {
  const sourceLines = hunk.rawLines ?? hunk.lines;
  const preview = sourceLines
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
