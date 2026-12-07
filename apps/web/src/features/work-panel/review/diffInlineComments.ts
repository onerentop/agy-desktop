export interface DiffInlineComment {
  id: string;
  filePath: string;
  side: "new" | "old";
  lineNumber: number;
  codeExcerpt: string;
  comment: string;
  createdAt: number;
}

export type NewDiffInlineComment = Omit<DiffInlineComment, "id" | "createdAt">;

/**
 * Builds a stable map key identifying a specific file, diff side, and line number.
 */
export function buildDiffCommentLineKey(
  filePath: string,
  side: "new" | "old",
  lineNumber: number,
): string {
  return `${filePath}::${side}::${lineNumber}`;
}

/**
 * Groups inline diff comments into a lookup Map keyed by `buildDiffCommentLineKey`.
 */
export function groupDiffCommentsByLine(
  comments: ReadonlyArray<DiffInlineComment>,
): Map<string, DiffInlineComment[]> {
  const map = new Map<string, DiffInlineComment[]>();
  for (const item of comments) {
    const key = buildDiffCommentLineKey(item.filePath, item.side, item.lineNumber);
    const list = map.get(key);
    if (list) {
      list.push(item);
    } else {
      map.set(key, [item]);
    }
  }
  return map;
}

/**
 * Formats a list of inline diff comments into a clear, actionable Markdown review checklist
 * grouped by file path so the agent can address each item accurately.
 */
export function formatDiffCommentsPrompt(comments: ReadonlyArray<DiffInlineComment>): string {
  if (comments.length === 0) return "";

  const byFile = new Map<string, DiffInlineComment[]>();
  for (const item of comments) {
    const list = byFile.get(item.filePath);
    if (list) {
      list.push(item);
    } else {
      byFile.set(item.filePath, [item]);
    }
  }

  const lines: string[] = [
    `## 代码审阅意见（共 ${comments.length} 条）`,
    "",
    "请逐条处理以下 Diff 行内审阅意见，完成修改后运行受影响范围的类型检查与测试：",
    "",
  ];

  let index = 1;
  for (const [filePath, items] of byFile.entries()) {
    lines.push(`### \`${filePath}\``);
    const sorted = [...items].sort((a, b) => a.lineNumber - b.lineNumber);
    for (const item of sorted) {
      const sideLabel = item.side === "old" ? `旧行 L${item.lineNumber}` : `L${item.lineNumber}`;
      const excerpt = item.codeExcerpt.trim().slice(0, 160);
      lines.push(`${index}. **${sideLabel}** — ${item.comment.trim()}`);
      if (excerpt) {
        lines.push(`   - 参考代码：\`${excerpt}\``);
      }
      index += 1;
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}
