export type MarkdownInlineNode =
  | { id: string; type: "text"; text: string }
  | { id: string; type: "code"; text: string }
  | { id: string; type: "strong"; children: MarkdownInlineNode[] }
  | { id: string; type: "em"; children: MarkdownInlineNode[] }
  | { id: string; type: "link"; label: string; href: string };

export interface MarkdownListItem {
  id: string;
  /** Explicit numeric index for ordered list items (preserves `2.`, `3.`, etc. across nested blocks). */
  value?: number;
  children: MarkdownInlineNode[];
  subList?: { ordered: boolean; start?: number; items: MarkdownListItem[] };
}

export type MarkdownBlockNode =
  | { id: string; type: "heading"; level: 1 | 2 | 3; children: MarkdownInlineNode[] }
  | { id: string; type: "paragraph"; children: MarkdownInlineNode[] }
  | { id: string; type: "code_block"; lang: string; code: string }
  | { id: string; type: "list"; ordered: boolean; start?: number; items: MarkdownListItem[] }
  | { id: string; type: "blockquote"; children: MarkdownInlineNode[] }
  | { id: string; type: "hr" };

function hasControlOrUnsafeUrlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return /[<>'"`\\]/.test(value);
}

/**
 * Validates that a link URL uses strictly http:// or https:// without unsafe characters.
 */
export function sanitizeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (hasControlOrUnsafeUrlChar(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const INLINE_TOKEN_RE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[([^\]\n]+)\]\(([^)\s]+)\))|((?<!\*)\*(?!\s)(?:[^*\n]|\*\*[^*\n]+\*\*)+(?<!\s)\*(?!\*))/g;

/**
 * Parses safe inline Markdown into structured AST nodes (no raw HTML is ever interpreted).
 * Supports nested inline formatting inside bold/italic spans and renders `file://` local path
 * links as clean inline code labels instead of exposing raw desktop filesystem paths.
 */
export function parseMarkdownInline(
  text: string,
  prefix = "in",
  depth = 0,
): MarkdownInlineNode[] {
  if (!text) return [];
  const nodes: MarkdownInlineNode[] = [];
  let cursor = 0;
  let seq = 0;

  const re = new RegExp(INLINE_TOKEN_RE.source, "g");
  let match = re.exec(text);
  while (match !== null) {
    const start = match.index;
    if (start > cursor) {
      nodes.push({ id: `${prefix}-${seq++}`, type: "text", text: text.slice(cursor, start) });
    }

    const codeToken = match[1];
    const strongToken = match[2];
    const linkToken = match[3];
    const linkLabel = match[4];
    const linkHref = match[5];
    const emToken = match[6];

    if (codeToken) {
      nodes.push({ id: `${prefix}-${seq++}`, type: "code", text: codeToken.slice(1, -1) });
    } else if (strongToken) {
      const id = `${prefix}-${seq++}`;
      const inner = strongToken.slice(2, -2);
      nodes.push({
        id,
        type: "strong",
        children:
          depth < 3
            ? parseMarkdownInline(inner, `${id}-s`, depth + 1)
            : [{ id: `${id}-t`, type: "text", text: inner }],
      });
    } else if (linkToken && linkLabel !== undefined && linkHref !== undefined) {
      const safeHref = sanitizeExternalUrl(linkHref);
      if (safeHref) {
        nodes.push({ id: `${prefix}-${seq++}`, type: "link", label: linkLabel, href: safeHref });
      } else if (/^file:\/\//i.test(linkHref.trim())) {
        nodes.push({ id: `${prefix}-${seq++}`, type: "code", text: linkLabel });
      } else {
        nodes.push({
          id: `${prefix}-${seq++}`,
          type: "text",
          text: `${linkLabel} (${linkHref})`,
        });
      }
    } else if (emToken) {
      const id = `${prefix}-${seq++}`;
      const inner = emToken.slice(1, -1);
      nodes.push({
        id,
        type: "em",
        children:
          depth < 3
            ? parseMarkdownInline(inner, `${id}-e`, depth + 1)
            : [{ id: `${id}-t`, type: "text", text: inner }],
      });
    }

    cursor = start + match[0].length;
    match = re.exec(text);
  }

  if (cursor < text.length) {
    nodes.push({ id: `${prefix}-${seq++}`, type: "text", text: text.slice(cursor) });
  }

  return nodes;
}

/**
 * Parses Markdown into a safe block AST without executing or emitting raw HTML.
 */
export function parseSafeMarkdown(rawText: string): MarkdownBlockNode[] {
  const src = String(rawText || "")
    .replace(/\r\n?/g, "\n")
    .replace(/<!--\s*FOLLOW_UPS:\s*[\s\S]*?-->/g, "")
    .split("\0")
    .join("");
  if (!src.trim()) return [];

  const lines = src.split("\n");
  const blocks: MarkdownBlockNode[] = [];

  let i = 0;
  let blockSeq = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    // Fenced code block (supports unclosed fence while streaming, including html:viz)
    const fenceMatch = /^```([a-zA-Z0-9_:+.-]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "code";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const cur = lines[i] ?? "";
        if (/^```\s*$/.test(cur.trim())) {
          i += 1;
          break;
        }
        codeLines.push(cur);
        i += 1;
      }
      blocks.push({
        id: `blk-${blockSeq++}`,
        type: "code_block",
        lang,
        code: codeLines.join("\n"),
      });
      continue;
    }

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ id: `blk-${blockSeq++}`, type: "hr" });
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = Math.min(3, Math.max(1, (headingMatch[1] ?? "#").length)) as 1 | 2 | 3;
      const id = `blk-${blockSeq++}`;
      blocks.push({
        id,
        type: "heading",
        level,
        children: parseMarkdownInline((headingMatch[2] ?? "").trim(), id),
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? "")) {
        quoteLines.push((lines[i] ?? "").replace(/^>\s?/, ""));
        i += 1;
      }
      const id = `blk-${blockSeq++}`;
      blocks.push({
        id,
        type: "blockquote",
        children: parseMarkdownInline(quoteLines.join(" "), id),
      });
      continue;
    }

    // Unordered list (supports loose blank lines and indented nested sub-lists)
    const ulFirstMatch = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (ulFirstMatch) {
      const id = `blk-${blockSeq++}`;
      const baseIndent = (ulFirstMatch[1] ?? "").length;
      const items: MarkdownListItem[] = [];
      let itemSeq = 0;

      while (i < lines.length) {
        const curLine = lines[i] ?? "";
        const m = /^(\s*)[-*+]\s+(.*)$/.exec(curLine);
        if (!m || (m[1] ?? "").length > baseIndent + 1) break;

        const itemText = m[2] ?? "";
        const itemId = `${id}-li-${itemSeq++}`;
        const item: MarkdownListItem = {
          id: itemId,
          children: parseMarkdownInline(itemText, itemId),
        };
        i += 1;

        // Collect optional indented nested sub-list lines belonging to this list item
        const subItems: MarkdownListItem[] = [];
        let subOrdered: boolean | null = null;
        let subStart: number | undefined;
        let subSeq = 0;
        while (i < lines.length) {
          const nextLine = lines[i] ?? "";
          if (!nextLine.trim()) {
            let look = i;
            while (look < lines.length && !(lines[look] ?? "").trim()) look += 1;
            const afterBlank = lines[look] ?? "";
            const nestedAfterBlank =
              /^(\s*)(?:[-*+]|\d+\.)\s+/.exec(afterBlank) &&
              (/^(\s*)/.exec(afterBlank)?.[1]?.length ?? 0) >= baseIndent + 2;
            if (nestedAfterBlank) {
              i = look;
              continue;
            }
            break;
          }
          const subUl = /^(\s*)[-*+]\s+(.*)$/.exec(nextLine);
          const subOl = /^(\s*)(\d+)\.\s+(.*)$/.exec(nextLine);
          const indentLen = (subUl?.[1] ?? subOl?.[1] ?? "").length;
          if ((subUl || subOl) && indentLen >= baseIndent + 2) {
            if (subOl) {
              if (subOrdered === null) {
                subOrdered = true;
                subStart = Number.parseInt(subOl[2] ?? "1", 10);
              }
              const subId = `${itemId}-sub-${subSeq++}`;
              subItems.push({
                id: subId,
                value: Number.parseInt(subOl[2] ?? "1", 10),
                children: parseMarkdownInline(subOl[3] ?? "", subId),
              });
            } else if (subUl) {
              if (subOrdered === null) subOrdered = false;
              const subId = `${itemId}-sub-${subSeq++}`;
              subItems.push({
                id: subId,
                children: parseMarkdownInline(subUl[2] ?? "", subId),
              });
            }
            i += 1;
            continue;
          }
          break;
        }
        if (subItems.length > 0) {
          item.subList = { ordered: Boolean(subOrdered), start: subStart, items: subItems };
        }
        items.push(item);

        // Allow blank line(s) between loose list items at the same indent level
        if (i < lines.length && !(lines[i] ?? "").trim()) {
          let look = i;
          while (look < lines.length && !(lines[look] ?? "").trim()) look += 1;
          const afterBlank = lines[look] ?? "";
          const nextUl = /^(\s*)[-*+]\s+/.exec(afterBlank);
          if (nextUl && (nextUl[1] ?? "").length <= baseIndent + 1) {
            i = look;
          }
        }
      }

      blocks.push({ id, type: "list", ordered: false, items });
      continue;
    }

    // Ordered list (preserves explicit `start` & item `value`, merges loose lists and nested sub-lists)
    const olFirstMatch = /^(\s*)(\d+)\.\s+(.*)$/.exec(line);
    if (olFirstMatch) {
      const id = `blk-${blockSeq++}`;
      const baseIndent = (olFirstMatch[1] ?? "").length;
      const startNum = Number.parseInt(olFirstMatch[2] ?? "1", 10);
      const items: MarkdownListItem[] = [];
      let itemSeq = 0;

      while (i < lines.length) {
        const curLine = lines[i] ?? "";
        const m = /^(\s*)(\d+)\.\s+(.*)$/.exec(curLine);
        if (!m || (m[1] ?? "").length > baseIndent + 1) break;

        const num = Number.parseInt(m[2] ?? "1", 10);
        const itemText = m[3] ?? "";
        const itemId = `${id}-li-${itemSeq++}`;
        const item: MarkdownListItem = {
          id: itemId,
          value: num,
          children: parseMarkdownInline(itemText, itemId),
        };
        i += 1;

        // Collect optional indented nested sub-list items (e.g. `   - detail`) so they never
        // split the outer `<ol>` into separate 1-indexed lists.
        const subItems: MarkdownListItem[] = [];
        let subOrdered: boolean | null = null;
        let subStart: number | undefined;
        let subSeq = 0;
        while (i < lines.length) {
          const nextLine = lines[i] ?? "";
          if (!nextLine.trim()) {
            let look = i;
            while (look < lines.length && !(lines[look] ?? "").trim()) look += 1;
            const afterBlank = lines[look] ?? "";
            const nestedAfterBlank =
              /^(\s*)(?:[-*+]|\d+\.)\s+/.exec(afterBlank) &&
              (/^(\s*)/.exec(afterBlank)?.[1]?.length ?? 0) >= baseIndent + 2;
            if (nestedAfterBlank) {
              i = look;
              continue;
            }
            break;
          }
          const subUl = /^(\s*)[-*+]\s+(.*)$/.exec(nextLine);
          const subOl = /^(\s*)(\d+)\.\s+(.*)$/.exec(nextLine);
          const indentLen = (subUl?.[1] ?? subOl?.[1] ?? "").length;
          if ((subUl || subOl) && indentLen >= baseIndent + 2) {
            if (subOl) {
              if (subOrdered === null) {
                subOrdered = true;
                subStart = Number.parseInt(subOl[2] ?? "1", 10);
              }
              const subId = `${itemId}-sub-${subSeq++}`;
              subItems.push({
                id: subId,
                value: Number.parseInt(subOl[2] ?? "1", 10),
                children: parseMarkdownInline(subOl[3] ?? "", subId),
              });
            } else if (subUl) {
              if (subOrdered === null) subOrdered = false;
              const subId = `${itemId}-sub-${subSeq++}`;
              subItems.push({
                id: subId,
                children: parseMarkdownInline(subUl[2] ?? "", subId),
              });
            }
            i += 1;
            continue;
          }
          break;
        }
        if (subItems.length > 0) {
          item.subList = { ordered: Boolean(subOrdered), start: subStart, items: subItems };
        }
        items.push(item);

        // Allow blank line(s) between loose ordered list items (`1. a\n\n2. b`)
        if (i < lines.length && !(lines[i] ?? "").trim()) {
          let look = i;
          while (look < lines.length && !(lines[look] ?? "").trim()) look += 1;
          const afterBlank = lines[look] ?? "";
          const nextOl = /^(\s*)(\d+)\.\s+/.exec(afterBlank);
          if (nextOl && (nextOl[1] ?? "").length <= baseIndent + 1) {
            i = look;
          }
        }
      }

      blocks.push({ id, type: "list", ordered: true, start: startNum, items });
      continue;
    }

    // Regular paragraph (merge consecutive plain lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      const nextTrim = next.trim();
      if (
        !nextTrim ||
        /^```/.test(nextTrim) ||
        /^#{1,3}\s+/.test(next) ||
        /^>\s?/.test(next) ||
        /^\s*[-*+]\s+/.test(next) ||
        /^\s*\d+\.\s+/.test(next) ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(nextTrim)
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    const id = `blk-${blockSeq++}`;
    blocks.push({
      id,
      type: "paragraph",
      children: parseMarkdownInline(paraLines.join("\n"), id),
    });
  }

  return blocks;
}
