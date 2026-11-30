export const VISUAL_RENDER_TOOL_NAME = "html_render";
export const VISUAL_RENDER_MIN_HEIGHT = 80;
export const VISUAL_RENDER_MAX_HEIGHT = 2400;
export const VISUAL_RENDER_DEFAULT_HEIGHT = 360;
export const VISUAL_RENDER_MAX_HTML_BYTES = 512_000;
export const VISUAL_RENDER_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
export const VISUAL_RENDER_SANDBOX_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none';";

export interface VisualRenderReference {
  visualId: string;
  title: string;
  height: number;
  createdAt?: number;
  /**
   * Optional inline HTML fallback when the upstream ACP runtime omits MCP tool `output`
   * (e.g. historical persisted blocks before main-process visual output backfilling).
   */
  inlineHtml?: string;
}

export const VISUAL_RENDER_THEME_GUIDE = [
  "Theme tokens (ALWAYS use CSS variables instead of hardcoded light/dark colors so light & dark themes switch seamlessly):",
  "- Surfaces & text: var(--background), var(--foreground), var(--card), var(--card-foreground), var(--muted), var(--muted-foreground), var(--border)",
  "- Accents & semantics: var(--accent), var(--accent-foreground), var(--success), var(--warning), var(--destructive), var(--info)",
  "- Charts palette: var(--chart-1) through var(--chart-6)",
  "- Geometry & fonts: var(--radius), var(--font-sans), var(--font-mono)",
  "- Legacy aliases also available: --bg, --surface, --fg, --error",
].join("\n");

export const VISUAL_RENDER_LAYOUT_GUIDE = [
  "Layout & sizing rules (critical for clean inline rendering on 360px mobile & 760px desktop):",
  "- Keep html/body background transparent with zero outer frame or extra page margins (the host card already frames the visual).",
  "- Style internal sections/cards with `padding: 16px; border-radius: var(--radius); border: 1px solid var(--border); background: var(--card);`.",
  "- NEVER use viewport height units (`vh`, `dvh`, `svh`) or `height: 100%` on root wrappers (prevents iframe resize feedback loops).",
  "- Give SVG/canvas charts explicit pixel heights and responsive `width: 100%` (wrap wide tables in `overflow-x: auto`).",
  "- Use responsive CSS grid (`grid-template-columns: repeat(auto-fit, minmax(150px, 1fr))`) so cards stack cleanly on mobile and sit side-by-side on desktop.",
  "- Output self-contained HTML/CSS/SVG/inline-JS only; external CDN scripts, stylesheets, images, and network fetches are blocked by strict CSP.",
].join("\n");

const CSP_META_TAG_RE =
  /<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"[^"]*content-security-policy[^"]*"|'[^']*content-security-policy[^']*'|[^\s>]*content-security-policy[^\s>]*)[^>]*>/gi;

function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c;
}

/**
 * Scans from `<` at `start` to the matching closing `>`, properly ignoring `>` inside
 * single- or double-quoted attribute values. Returns the index of `>`, or -1 if unclosed.
 */
function scanHtmlTagEnd(html: string, start: number): number {
  let quote: 0 | 34 | 39 = 0;
  for (let i = start + 1; i < html.length; i += 1) {
    const ch = html.charCodeAt(i);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
      continue;
    }
    if (ch === 34 || ch === 39) {
      quote = ch as 34 | 39;
    } else if (ch === 62) {
      return i;
    }
  }
  return -1;
}

function isSelfClosingTag(html: string, tagStart: number, tagEnd: number): boolean {
  let i = tagEnd - 1;
  while (i > tagStart && isAsciiWhitespace(html.charCodeAt(i))) i -= 1;
  return html.charCodeAt(i) === 47; // '/'
}

function matchTagNameAt(html: string, pos: number, name: string): boolean {
  if (html.slice(pos + 1, pos + 1 + name.length).toLowerCase() !== name) return false;
  const nextIdx = pos + 1 + name.length;
  if (nextIdx >= html.length) return false;
  const nextCh = html.charCodeAt(nextIdx);
  return isAsciiWhitespace(nextCh) || nextCh === 62 || nextCh === 47; // ws, '>', '/'
}

/**
 * Strictly lexes from document start (`pos = 0`) allowing only whitespace, optional `<!DOCTYPE ...>`,
 * HTML comments `<!-- ... -->`, and an optional `<html ...>` opening tag before a real `<head ...>`
 * opening tag. Returns the insert index right after `<head...>`, or `null` immediately upon seeing
 * any other tag (such as `<script>`, `<div>`, `<body>`) or non-whitespace text.
 */
function findRealHeadInsertIndex(html: string): number | null {
  let pos = html.charCodeAt(0) === 0xfeff ? 1 : 0;
  let seenDoctype = false;
  let seenHtml = false;

  while (pos < html.length) {
    while (pos < html.length && isAsciiWhitespace(html.charCodeAt(pos))) {
      pos += 1;
    }
    if (pos >= html.length) return null;
    if (html.charCodeAt(pos) !== 60) {
      // Non-whitespace text before <head> implies implicit <body>
      return null;
    }

    // HTML comment: <!-- ... -->
    if (html.startsWith("<!--", pos)) {
      const closeIdx = html.indexOf("-->", pos + 4);
      if (closeIdx === -1) return null;
      pos = closeIdx + 3;
      continue;
    }

    // Optional <!DOCTYPE ...> before <html>
    if (
      !seenDoctype &&
      !seenHtml &&
      html.slice(pos, pos + 9).toLowerCase() === "<!doctype" &&
      pos + 9 < html.length &&
      (isAsciiWhitespace(html.charCodeAt(pos + 9)) || html.charCodeAt(pos + 9) === 62)
    ) {
      const tagEnd = scanHtmlTagEnd(html, pos);
      if (tagEnd === -1) return null;
      seenDoctype = true;
      pos = tagEnd + 1;
      continue;
    }

    // Optional single <html ...> opening tag
    if (!seenHtml && matchTagNameAt(html, pos, "html")) {
      const tagEnd = scanHtmlTagEnd(html, pos);
      if (tagEnd === -1 || isSelfClosingTag(html, pos, tagEnd)) return null;
      seenHtml = true;
      pos = tagEnd + 1;
      continue;
    }

    // Real <head ...> opening tag
    if (matchTagNameAt(html, pos, "head")) {
      const tagEnd = scanHtmlTagEnd(html, pos);
      if (tagEnd === -1 || isSelfClosingTag(html, pos, tagEnd)) return null;
      return tagEnd + 1;
    }

    // Any other tag (<script>, <style>, <div>, <body>, <meta>, etc.) -> not a real leading <head>
    return null;
  }

  return null;
}

function findRealHtmlOpenTagRange(html: string): { start: number; end: number } | null {
  let pos = html.charCodeAt(0) === 0xfeff ? 1 : 0;
  let seenDoctype = false;
  while (pos < html.length) {
    while (pos < html.length && isAsciiWhitespace(html.charCodeAt(pos))) pos += 1;
    if (pos >= html.length || html.charCodeAt(pos) !== 60) return null;
    if (html.startsWith("<!--", pos)) {
      const closeIdx = html.indexOf("-->", pos + 4);
      if (closeIdx === -1) return null;
      pos = closeIdx + 3;
      continue;
    }
    if (
      !seenDoctype &&
      html.slice(pos, pos + 9).toLowerCase() === "<!doctype" &&
      pos + 9 < html.length &&
      (isAsciiWhitespace(html.charCodeAt(pos + 9)) || html.charCodeAt(pos + 9) === 62)
    ) {
      const tagEnd = scanHtmlTagEnd(html, pos);
      if (tagEnd === -1) return null;
      seenDoctype = true;
      pos = tagEnd + 1;
      continue;
    }
    if (matchTagNameAt(html, pos, "html")) {
      const tagEnd = scanHtmlTagEnd(html, pos);
      if (tagEnd === -1 || isSelfClosingTag(html, pos, tagEnd)) return null;
      return { start: pos, end: tagEnd + 1 };
    }
    return null;
  }
  return null;
}

export function clampVisualRenderHeight(height?: number): number {
  if (typeof height !== "number" || !Number.isFinite(height)) {
    return VISUAL_RENDER_DEFAULT_HEIGHT;
  }
  return Math.max(VISUAL_RENDER_MIN_HEIGHT, Math.min(VISUAL_RENDER_MAX_HEIGHT, Math.round(height)));
}

export function isValidVisualRenderId(id: unknown): id is string {
  return typeof id === "string" && VISUAL_RENDER_ID_RE.test(id);
}

function tryParseJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidates: string[] = [];
  if (trimmed.startsWith("{")) {
    candidates.push(trimmed);
  } else {
    // Antigravity ACP often prepends metadata headers such as `Created At: ...\nCompleted At: ...\n{...}`
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
    }
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function makeInlineVisualFallbackId(seed: string): string {
  const cleaned = seed.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  if (cleaned.length >= 8) {
    return `inl_${cleaned}`.slice(0, 64);
  }
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, "0");
  return `inl_${cleaned}${hex}`.slice(0, 64);
}

function isVisualRenderTitleOrName(tool: { title?: string; rawInput?: unknown }): boolean {
  const title = (tool.title ?? "").trim().toLowerCase();
  if (
    title === VISUAL_RENDER_TOOL_NAME ||
    title.endsWith(`_${VISUAL_RENDER_TOOL_NAME}`) ||
    title.endsWith(`:${VISUAL_RENDER_TOOL_NAME}`) ||
    title.includes(`/${VISUAL_RENDER_TOOL_NAME}`) ||
    title.includes(` ${VISUAL_RENDER_TOOL_NAME}`)
  ) {
    return true;
  }
  const inputObj = tryParseJsonRecord(tool.rawInput);
  if (
    inputObj &&
    typeof inputObj.name === "string" &&
    inputObj.name.trim().toLowerCase() === VISUAL_RENDER_TOOL_NAME
  ) {
    return true;
  }
  return false;
}

export function extractVisualRenderRef(tool: {
  toolCallId?: string;
  title?: string;
  kind?: string;
  status?: string;
  rawInput?: unknown;
  output?: unknown;
}): VisualRenderReference | null {
  const inputObj = tryParseJsonRecord(tool.rawInput);
  const outObj = tryParseJsonRecord(tool.output);
  if (outObj) {
    const nested =
      outObj.visualRender &&
      typeof outObj.visualRender === "object" &&
      !Array.isArray(outObj.visualRender)
        ? (outObj.visualRender as Record<string, unknown>)
        : outObj;

    const visualId = nested.visualId;
    if (isValidVisualRenderId(visualId)) {
      const titleRaw =
        (typeof nested.title === "string" && nested.title.trim()) ||
        (typeof inputObj?.title === "string" && inputObj.title.trim()) ||
        "Visual Reply";
      const heightRaw =
        typeof nested.height === "number"
          ? nested.height
          : typeof inputObj?.height === "number"
            ? inputObj.height
            : undefined;
      const createdAt =
        typeof nested.createdAt === "number" && Number.isFinite(nested.createdAt)
          ? nested.createdAt
          : undefined;

      return {
        visualId,
        title: titleRaw.slice(0, 120),
        height: clampVisualRenderHeight(heightRaw),
        ...(createdAt !== undefined ? { createdAt } : {}),
      };
    }
  }

  // Fallback for ACP runtimes that omit MCP tool `output` in `tool_call_update`
  if (
    isVisualRenderTitleOrName(tool) &&
    tool.status !== "in_progress" &&
    tool.status !== "pending" &&
    tool.status !== "failed" &&
    inputObj &&
    typeof inputObj.html === "string" &&
    inputObj.html.trim().length > 0
  ) {
    const inlineHtml = inputObj.html;
    const titleRaw =
      (typeof inputObj.title === "string" && inputObj.title.trim()) || "Visual Reply";
    const heightRaw = typeof inputObj.height === "number" ? inputObj.height : undefined;
    const seed = tool.toolCallId || `${titleRaw}:${inlineHtml.length}:${inlineHtml.slice(0, 64)}`;
    return {
      visualId: makeInlineVisualFallbackId(seed),
      title: titleRaw.slice(0, 120),
      height: clampVisualRenderHeight(heightRaw),
      inlineHtml,
    };
  }

  return null;
}

export function isVisualRenderToolCall(tool: {
  toolCallId?: string;
  title?: string;
  kind?: string;
  status?: string;
  rawInput?: unknown;
  output?: unknown;
}): boolean {
  if (extractVisualRenderRef(tool) !== null) return true;
  return isVisualRenderTitleOrName(tool);
}

/**
 * Strips any untrusted `<meta http-equiv="Content-Security-Policy">` tags and
 * unconditionally injects the locked-down visual sandbox CSP into the real `<head>`.
 */
export function enforceVisualHtmlCsp(
  html: string,
  cspPolicy: string = VISUAL_RENDER_SANDBOX_CSP,
): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${cspPolicy}" />`;
  const stripped = html.replace(CSP_META_TAG_RE, "");
  const insertAt = findRealHeadInsertIndex(stripped);
  if (insertAt !== null) {
    return `${stripped.slice(0, insertAt)}\n  ${cspMeta}${stripped.slice(insertAt)}`;
  }
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" />${cspMeta}</head><body>${stripped}</body></html>`;
}

export function getVisualThemeVariables(isDark: boolean): Record<string, string> {
  if (isDark) {
    return {
      "--background": "transparent",
      "--foreground": "#f1f5f9",
      "--card": "#171e29",
      "--card-foreground": "#f1f5f9",
      "--muted": "#1e2736",
      "--muted-foreground": "#94a3b8",
      "--border": "rgba(255, 255, 255, 0.11)",
      "--accent": "#3b82f6",
      "--accent-foreground": "#ffffff",
      "--success": "#34d399",
      "--warning": "#fbbf24",
      "--destructive": "#f87171",
      "--info": "#38bdf8",
      "--chart-1": "#60a5fa",
      "--chart-2": "#22d3ee",
      "--chart-3": "#fbbf24",
      "--chart-4": "#a78bfa",
      "--chart-5": "#fb7185",
      "--chart-6": "#34d399",
      "--radius": "12px",
      "--font-sans":
        '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
      "--font-mono": 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      // Legacy compatibility aliases
      "--bg": "transparent",
      "--surface": "#171e29",
      "--fg": "#f1f5f9",
      "--error": "#f87171",
    };
  }

  return {
    "--background": "transparent",
    "--foreground": "#111827",
    "--card": "#ffffff",
    "--card-foreground": "#111827",
    "--muted": "#f3f4f6",
    "--muted-foreground": "#4b5563",
    "--border": "rgba(15, 23, 42, 0.1)",
    "--accent": "#2563eb",
    "--accent-foreground": "#ffffff",
    "--success": "#16a34a",
    "--warning": "#d97706",
    "--destructive": "#dc2626",
    "--info": "#0284c7",
    "--chart-1": "#2563eb",
    "--chart-2": "#0891b2",
    "--chart-3": "#d97706",
    "--chart-4": "#7c3aed",
    "--chart-5": "#e11d48",
    "--chart-6": "#059669",
    "--radius": "12px",
    "--font-sans":
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
    "--font-mono": 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    // Legacy compatibility aliases
    "--bg": "transparent",
    "--surface": "#ffffff",
    "--fg": "#111827",
    "--error": "#dc2626",
  };
}

function serializeThemeVarsCss(isDark: boolean): string {
  const vars = getVisualThemeVariables(isDark);
  return Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");
}

function buildVisualThemeStyleTag(isDark: boolean): string {
  return `<style id="agy-visual-theme">
:root {
  color-scheme: ${isDark ? "dark" : "light"};
${serializeThemeVarsCss(isDark)}
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: transparent;
  color: var(--foreground);
  font-family: var(--font-sans);
  font-size: 13.5px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  overflow-x: auto;
}
svg { max-width: 100%; height: auto; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { border-bottom: 1px solid var(--border); padding: 8px 10px; text-align: left; }
th { color: var(--muted-foreground); font-weight: 600; font-size: 12px; }
.agy-svg-wrap {
  display: flex;
  justify-content: center;
  align-items: center;
  width: 100%;
  padding: 8px;
}
</style>`;
}

function buildVisualRuntimeScriptTag(frameId: string): string {
  const safeFrameId = JSON.stringify(frameId);
  return `<script data-agy-visual-runtime="1">
(function() {
  var frameId = ${safeFrameId};
  var MIN_H = ${VISUAL_RENDER_MIN_HEIGHT};
  var MAX_H = ${VISUAL_RENDER_MAX_HEIGHT};
  var lastHeight = 0;

  function measureHeight() {
    var body = document.body;
    var docEl = document.documentElement;
    if (!body && !docEl) return 0;
    var bodyScroll = body ? body.scrollHeight : 0;
    var bodyOffset = body ? body.offsetHeight : 0;
    var rectBottom = 0;
    if (body) {
      var children = body.children;
      for (var i = 0; i < children.length; i += 1) {
        var child = children[i];
        if (!child || child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
        var rect = child.getBoundingClientRect();
        if (rect && rect.bottom > rectBottom) rectBottom = rect.bottom;
      }
    }
    var raw = Math.max(bodyScroll, bodyOffset, Math.ceil(rectBottom));
    if (!raw || !isFinite(raw)) return 0;
    return Math.max(MIN_H, Math.min(MAX_H, Math.ceil(raw)));
  }

  function reportHeight(force) {
    var h = measureHeight();
    if (h <= 0 || !window.parent) return;
    if (!force && Math.abs(h - lastHeight) <= 1) return;
    lastHeight = h;
    try {
      window.parent.postMessage({ type: "agy-visual-height", frameId: frameId, height: h }, "*");
    } catch (_) {}
  }

  window.addEventListener("message", function(ev) {
    var data = ev && ev.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "agy-visual-theme" && (!data.frameId || data.frameId === frameId)) {
      var isDark = Boolean(data.isDark);
      var rootEl = document.documentElement;
      if (rootEl) {
        rootEl.setAttribute("data-theme", isDark ? "dark" : "light");
        rootEl.style.colorScheme = isDark ? "dark" : "light";
        var vars = data.variables;
        if (vars && typeof vars === "object") {
          for (var key in vars) {
            if (Object.prototype.hasOwnProperty.call(vars, key) && key.indexOf("--") === 0) {
              rootEl.style.setProperty(key, String(vars[key]));
            }
          }
        }
      }
      reportHeight(false);
    }
  });

  var observerAttached = false;
  function attachBodyObserver() {
    if (observerAttached || typeof ResizeObserver === "undefined" || !document.body) return;
    observerAttached = true;
    try {
      new ResizeObserver(function() { reportHeight(false); }).observe(document.body);
    } catch (_) {}
  }

  window.addEventListener("DOMContentLoaded", function() {
    attachBodyObserver();
    reportHeight(true);
  });
  window.addEventListener("load", function() {
    attachBodyObserver();
    reportHeight(true);
  });
  attachBodyObserver();
  setTimeout(function() { attachBodyObserver(); reportHeight(true); }, 60);
  setTimeout(function() { reportHeight(false); }, 240);
  setTimeout(function() { reportHeight(false); }, 600);
})();
</script>`;
}

/**
 * Builds a self-contained, CSP-locked `srcdoc` HTML string for inline Visual Replies.
 * Supports full HTML documents, HTML fragments, and standalone SVG snippets.
 */
export function buildVisualRenderSrcDoc(
  rawHtml: string,
  opts: { isDark: boolean; frameId: string; isSvg?: boolean },
): string {
  const themeTag = buildVisualThemeStyleTag(opts.isDark);
  const runtimeScript = buildVisualRuntimeScriptTag(opts.frameId);
  const trimmed = (rawHtml ?? "").trim();

  let assembled: string;
  const realHeadInsert = !opts.isSvg ? findRealHeadInsertIndex(trimmed) : null;
  if (realHeadInsert !== null) {
    // Inject theme & runtime into the verified leading <head> so unclosed body tags can never swallow them;
    // enforceVisualHtmlCsp runs last to place the CSP <meta> strictly first inside <head>.
    let doc = `${trimmed.slice(0, realHeadInsert)}\n${themeTag}\n${runtimeScript}\n${trimmed.slice(realHeadInsert)}`;

    const htmlRange = findRealHtmlOpenTagRange(doc);
    if (htmlRange) {
      const openTag = doc.slice(htmlRange.start, htmlRange.end);
      if (!/\bdata-theme\s*=/i.test(openTag)) {
        const tagged = `<html data-theme="${opts.isDark ? "dark" : "light"}"${openTag.slice(5)}`;
        doc = `${doc.slice(0, htmlRange.start)}${tagged}${doc.slice(htmlRange.end)}`;
      }
    }
    assembled = doc;
  } else {
    const bodyContent = opts.isSvg ? `<div class="agy-svg-wrap">${trimmed}</div>` : trimmed;
    assembled = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${opts.isDark ? "dark" : "light"}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${themeTag}
  ${runtimeScript}
</head>
<body>
${bodyContent}
</body>
</html>`;
  }

  return enforceVisualHtmlCsp(assembled, VISUAL_RENDER_SANDBOX_CSP);
}
