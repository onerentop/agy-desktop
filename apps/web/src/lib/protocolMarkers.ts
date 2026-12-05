/**
 * Strips internal Antigravity / agent loop HTML comment control markers
 * (such as `<!-- GOAL_COMPLETE -->`) from assistant prose outside fenced
 * code blocks and inline code spans.
 */
const PROTOCOL_MARKER_RE =
  /[ \t]*<!--\s*(?:FOLLOW_UPS|GOAL_COMPLETE|GOAL_DONE|GOAL_BLOCKED|GOAL_FAILED|STEP_COMPLETE|TASK_COMPLETE)(?:\s*:[\s\S]*?)?\s*-->[ \t]*/gi;

const TRAILING_PARTIAL_MARKER_RE =
  /\n?[ \t]*<!--\s*(?:FOLLOW_UPS|GOAL_COMPLETE|GOAL_DONE|GOAL_BLOCKED|GOAL_FAILED|STEP_COMPLETE|TASK_COMPLETE)[\s\S]*$/i;

const CODE_SEGMENT_RE = /(```[\s\S]*?```|`[^`\n]+`)/g;

export function stripProtocolMarkers(text: string): string {
  if (!text?.includes("<!--")) return text;
  const parts = text.split(CODE_SEGMENT_RE);
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i];
    if (!seg?.includes("<!--")) continue;
    let cleaned = seg.replace(PROTOCOL_MARKER_RE, "");
    // Hide in-progress trailing protocol comment while streaming the final chunk
    if (i === parts.length - 1 && cleaned.includes("<!--")) {
      cleaned = cleaned.replace(TRAILING_PARTIAL_MARKER_RE, "");
    }
    if (cleaned !== seg) {
      parts[i] = cleaned;
      changed = true;
    }
  }
  if (!changed) return text;
  return parts
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

const SAFE_MARKDOWN_SCHEMES_RE = /^(https?:|mailto:|ircs?:|xmpp:)/i;
const WINDOWS_DRIVE_PATH_RE = /^[a-zA-Z]:[\\/]/;
const DATA_IMAGE_URL_RE = /^data:image\/(png|jpe?g|webp|gif|bmp|svg\+xml|x-icon);base64,/i;

/**
 * Custom react-markdown urlTransform that preserves local file:// URIs, Windows drive paths
 * (e.g. C:/... or D:\...), data:image/* URIs (for img src), and relative paths while blocking
 * unsafe schemes like javascript: or vbscript:.
 */
export function markdownUrlTransform(url: string, key?: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (SAFE_MARKDOWN_SCHEMES_RE.test(trimmed)) return trimmed;
  if (/^file:\/\//i.test(trimmed)) return trimmed;
  if (WINDOWS_DRIVE_PATH_RE.test(trimmed)) return trimmed;
  if (key === "src" && DATA_IMAGE_URL_RE.test(trimmed)) return trimmed;
  const colonIdx = trimmed.indexOf(":");
  const slashIdx = trimmed.search(/[/?#\\]/);
  if (colonIdx === -1 || (slashIdx !== -1 && slashIdx < colonIdx)) {
    return trimmed;
  }
  return "";
}

const CJK_OR_FULLWIDTH_RE = /[\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]/;
const TRAILING_ASCII_PUNCT_RE = /[.,;:!?'"]+$/;

/**
 * Strips trailing CJK/fullwidth punctuation (e.g. `）。，、`) or unmatched closing
 * parentheses that Markdown GFM autolink sometimes absorbs from Chinese prose.
 */
export function sanitizeExternalHref(rawHref: string): string {
  let url = rawHref.trim();
  while (url.length > 0 && (CJK_OR_FULLWIDTH_RE.test(url.slice(-1)) || /\s/.test(url.slice(-1)))) {
    url = url.slice(0, -1);
  }
  for (;;) {
    const prev = url;
    url = url.replace(TRAILING_ASCII_PUNCT_RE, "");
    if (url.endsWith(")")) {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
      }
    }
    if (url === prev) break;
  }
  return url;
}

/**
 * Wraps bare `http(s)://...` URLs adjacent to CJK/fullwidth punctuation (like
 * `（https://www.baidu.com）。`) in CommonMark angle-bracket autolinks so
 * `remark-gfm` stops the link cleanly before `）。` without adding extra spaces.
 */
export function normalizeCjkAutolinks(markdown: string): string {
  if (!markdown?.includes("://")) return markdown;
  const parts = markdown.split(CODE_SEGMENT_RE);
  const bareUrlRe = /https?:\/\/[^\s<>"'`\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]+/g;

  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i];
    if (!seg?.includes("://")) continue;
    parts[i] = seg.replace(bareUrlRe, (match, offset: number, full: string) => {
      const before = full.slice(Math.max(0, offset - 2), offset);
      if (
        before.endsWith("](") ||
        before.endsWith("<") ||
        before.endsWith('="') ||
        before.endsWith("='") ||
        (before.endsWith("(") && full.slice(Math.max(0, offset - 3), offset).includes("]("))
      ) {
        return match;
      }
      const afterChar = full.charAt(offset + match.length);
      if (!afterChar || !CJK_OR_FULLWIDTH_RE.test(afterChar)) {
        return match;
      }
      const cleanUrl = sanitizeExternalHref(match);
      if (!cleanUrl || cleanUrl.length < 10) return match;
      const suffix = match.slice(cleanUrl.length);
      return `<${cleanUrl}>${suffix}`;
    });
  }
  return parts.join("");
}
