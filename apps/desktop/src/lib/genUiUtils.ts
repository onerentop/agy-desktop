export const GENUI_SANDBOX_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;";

const CSP_META_TAG_RE =
  /<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"[^"]*content-security-policy[^"]*"|'[^']*content-security-policy[^']*'|[^\s>]*content-security-policy[^\s>]*)[^>]*>/gi;

const HTML_HEAD_SCAN_RE = /<!--[\s\S]*?(?:-->|$)|<body(?=\s|>|\/)[^>]*>|<head(?=\s|>|\/)[^>]*>/gi;
const REAL_HEAD_TAG_RE = /^<head(?=\s|>|\/)/i;

/**
 * Finds the first real `<head>` open tag outside HTML comments and before any `<body>` tag.
 */
function findRealHeadInsertIndex(html: string): number | null {
  HTML_HEAD_SCAN_RE.lastIndex = 0;
  let match = HTML_HEAD_SCAN_RE.exec(html);
  while (match !== null) {
    const token = match[0];
    if (token.startsWith("<!--")) {
      match = HTML_HEAD_SCAN_RE.exec(html);
      continue;
    }
    if (REAL_HEAD_TAG_RE.test(token)) {
      return match.index + token.length;
    }
    // Encountered `<body>` before any real `<head>` tag
    return null;
  }
  return null;
}

/**
 * Strips any untrusted `<meta http-equiv="Content-Security-Policy">` tags from HTML
 * and unconditionally injects the application-enforced CSP policy.
 */
export function enforceHtmlCsp(html: string, cspPolicy: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${cspPolicy}" />`;
  const stripped = html.replace(CSP_META_TAG_RE, "");
  const insertAt = findRealHeadInsertIndex(stripped);
  if (insertAt !== null) {
    return `${stripped.slice(0, insertAt)}\n  ${cspMeta}${stripped.slice(insertAt)}`;
  }
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" />${cspMeta}</head><body>${stripped}</body></html>`;
}

export function isGenUiLanguage(lang: string): boolean {
  const normalized = lang.trim().toLowerCase();
  return normalized === "html:viz" || normalized === "viz" || normalized === "svg";
}

export function buildGenUiSrcDoc(
  rawCode: string,
  lang: string,
  isDark: boolean,
  frameId: string,
): string {
  const normalized = lang.trim().toLowerCase();
  const isSvg = normalized === "svg";
  const bodyContent = isSvg ? `<div class="agy-svg-wrap">${rawCode}</div>` : rawCode;

  const themeVars = isDark
    ? `
      --bg: #181818;
      --surface: #212121;
      --fg: #ececec;
      --muted: #9ca3af;
      --border: rgba(255, 255, 255, 0.12);
      --accent: #60a5fa;
      --success: #34d399;
      --warning: #fbbf24;
      --error: #f87171;
    `
    : `
      --bg: #ffffff;
      --surface: #f5f5f5;
      --fg: #171717;
      --muted: #525252;
      --border: rgba(0, 0, 0, 0.12);
      --accent: #2563eb;
      --success: #059669;
      --warning: #d97706;
      --error: #dc2626;
    `;

  const safeFrameId = JSON.stringify(frameId);

  const doc = `<!DOCTYPE html>
<html lang="en" data-theme="${isDark ? "dark" : "light"}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    :root {
      color-scheme: ${isDark ? "dark" : "light"};
      ${themeVars}
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--fg);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.5;
      overflow-x: auto;
    }
    body { padding: 14px; }
    .agy-svg-wrap {
      display: flex;
      justify-content: center;
      align-items: center;
      width: 100%;
    }
    .agy-svg-wrap svg {
      max-width: 100%;
      height: auto;
    }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid var(--border); padding: 6px 10px; text-align: left; }
    button {
      background: var(--surface);
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 4px 10px;
      cursor: pointer;
    }
    button:hover { border-color: var(--accent); }
  </style>
</head>
<body>
${bodyContent}
<script>
(function() {
  var frameId = ${safeFrameId};
  function report() {
    var h = Math.max(
      document.body ? document.body.scrollHeight : 0,
      document.documentElement ? document.documentElement.scrollHeight : 0
    );
    if (h > 0 && window.parent) {
      window.parent.postMessage({ type: "agy-genui-height", frameId: frameId, height: Math.min(Math.max(h, 96), 1200) }, "*");
    }
  }
  window.addEventListener("load", report);
  if (typeof ResizeObserver !== "undefined" && document.body) {
    new ResizeObserver(report).observe(document.body);
  }
  setTimeout(report, 60);
  setTimeout(report, 250);
})();
</script>
</body>
</html>`;

  return enforceHtmlCsp(doc, GENUI_SANDBOX_CSP);
}
