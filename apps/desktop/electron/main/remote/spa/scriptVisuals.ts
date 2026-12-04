export const REMOTE_SPA_SCRIPT_VISUALS = `  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  function showToast(msg) {
    let el = document.getElementById("agyToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "agyToast";
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  const VISUAL_SANDBOX_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none';";
  const VISUAL_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
  const VISUAL_CACHE_LIMIT = 60;
  const VISUAL_MIN_HEIGHT = 80;
  const VISUAL_MAX_HEIGHT = 2000;
  const VISUAL_DEFAULT_HEIGHT = 360;
  const visualHtmlCache = new Map();
  const visualHtmlInFlight = new Map();
  const visualInlineStore = new Map();
  const visualFrameRegistry = new Map();
  let visualFrameSeq = 0;
  let visualInlineSeq = 0;
  let activeVisualFullscreenCleanup = null;

  function clampVisualHeight(raw, maxCap) {
    const cap = typeof maxCap === "number" ? maxCap : VISUAL_MAX_HEIGHT;
    if (typeof raw !== "number" || !isFinite(raw)) return VISUAL_DEFAULT_HEIGHT;
    return Math.max(VISUAL_MIN_HEIGHT, Math.min(cap, Math.round(raw)));
  }

  function getVisualThemeVars(isDark) {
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
        "--font-sans": '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
        "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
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
      "--font-sans": '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
      "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      "--bg": "transparent",
      "--surface": "#ffffff",
      "--fg": "#111827",
      "--error": "#dc2626",
    };
  }

  function isAsciiWs(c) {
    return c === 32 || c === 9 || c === 10 || c === 13 || c === 12;
  }

  function scanHtmlTagEnd(html, start) {
    let quote = 0;
    for (let i = start + 1; i < html.length; i += 1) {
      const ch = html.charCodeAt(i);
      if (quote !== 0) {
        if (ch === quote) quote = 0;
        continue;
      }
      if (ch === 34 || ch === 39) quote = ch;
      else if (ch === 62) return i;
    }
    return -1;
  }

  function isSelfClosingHtmlTag(html, tagStart, tagEnd) {
    let i = tagEnd - 1;
    while (i > tagStart && isAsciiWs(html.charCodeAt(i))) i -= 1;
    return html.charCodeAt(i) === 47;
  }

  function matchHtmlTagNameAt(html, pos, name) {
    if (html.slice(pos + 1, pos + 1 + name.length).toLowerCase() !== name) return false;
    const nextIdx = pos + 1 + name.length;
    if (nextIdx >= html.length) return false;
    const ch = html.charCodeAt(nextIdx);
    return isAsciiWs(ch) || ch === 62 || ch === 47;
  }

  function findRealHeadInsertIdx(html) {
    let pos = html.charCodeAt(0) === 0xfeff ? 1 : 0;
    let seenDoctype = false;
    let seenHtml = false;
    while (pos < html.length) {
      while (pos < html.length && isAsciiWs(html.charCodeAt(pos))) pos += 1;
      if (pos >= html.length) return null;
      if (html.charCodeAt(pos) !== 60) return null;
      if (html.startsWith("<!--", pos)) {
        const closeIdx = html.indexOf("-->", pos + 4);
        if (closeIdx === -1) return null;
        pos = closeIdx + 3;
        continue;
      }
      if (
        !seenDoctype &&
        !seenHtml &&
        html.slice(pos, pos + 9).toLowerCase() === "<!doctype" &&
        pos + 9 < html.length &&
        (isAsciiWs(html.charCodeAt(pos + 9)) || html.charCodeAt(pos + 9) === 62)
      ) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1) return null;
        seenDoctype = true;
        pos = tagEnd + 1;
        continue;
      }
      if (!seenHtml && matchHtmlTagNameAt(html, pos, "html")) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1 || isSelfClosingHtmlTag(html, pos, tagEnd)) return null;
        seenHtml = true;
        pos = tagEnd + 1;
        continue;
      }
      if (matchHtmlTagNameAt(html, pos, "head")) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1 || isSelfClosingHtmlTag(html, pos, tagEnd)) return null;
        return tagEnd + 1;
      }
      return null;
    }
    return null;
  }

  function findRealHtmlOpenRange(html) {
    let pos = html.charCodeAt(0) === 0xfeff ? 1 : 0;
    let seenDoctype = false;
    while (pos < html.length) {
      while (pos < html.length && isAsciiWs(html.charCodeAt(pos))) pos += 1;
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
        (isAsciiWs(html.charCodeAt(pos + 9)) || html.charCodeAt(pos + 9) === 62)
      ) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1) return null;
        seenDoctype = true;
        pos = tagEnd + 1;
        continue;
      }
      if (matchHtmlTagNameAt(html, pos, "html")) {
        const tagEnd = scanHtmlTagEnd(html, pos);
        if (tagEnd === -1 || isSelfClosingHtmlTag(html, pos, tagEnd)) return null;
        return { start: pos, end: tagEnd + 1 };
      }
      return null;
    }
    return null;
  }

  function enforceVisualCsp(html) {
    const cspMeta = '<meta http-equiv="Content-Security-Policy" content="' + VISUAL_SANDBOX_CSP + '" />';
    const stripped = String(html || "").replace(
      /<meta\\b[^>]*\\bhttp-equiv\\s*=\\s*(?:"[^"]*content-security-policy[^"]*"|'[^']*content-security-policy[^']*'|[^\\s>]*content-security-policy[^\\s>]*)[^>]*>/gi,
      "",
    );
    const insertAt = findRealHeadInsertIdx(stripped);
    if (insertAt !== null) {
      return stripped.slice(0, insertAt) + "\\n  " + cspMeta + stripped.slice(insertAt);
    }
    return '<!DOCTYPE html><html><head><meta charset="UTF-8" />' + cspMeta + "</head><body>" + stripped + "</body></html>";
  }

  function buildVisualSrcDoc(rawHtml, opts) {
    const isDark = Boolean(opts && opts.isDark);
    const frameId = String((opts && opts.frameId) || "vframe");
    const isSvg = Boolean(opts && opts.isSvg);
    const vars = getVisualThemeVars(isDark);
    const varLines = Object.keys(vars).map((k) => "  " + k + ": " + vars[k] + ";").join("\\n");
    const themeTag =
      '<style id="agy-visual-theme">\\n' +
      ":root {\\n  color-scheme: " + (isDark ? "dark" : "light") + ";\\n" + varLines + "\\n}\\n" +
      "*, *::before, *::after { box-sizing: border-box; }\\n" +
      "html, body { margin: 0; padding: 0; background: transparent; color: var(--foreground); font-family: var(--font-sans); font-size: 13.5px; line-height: 1.55; -webkit-font-smoothing: antialiased; overflow-x: auto; }\\n" +
      "svg, img { max-width: 100%; height: auto; }\\n" +
      "table { border-collapse: collapse; width: 100%; }\\n" +
      "th, td { border-bottom: 1px solid var(--border); padding: 8px 10px; text-align: left; }\\n" +
      "th { color: var(--muted-foreground); font-weight: 600; font-size: 12px; }\\n" +
      ".agy-svg-wrap { display: flex; justify-content: center; align-items: center; width: 100%; padding: 8px; }\\n" +
      "</style>";
    const runtimeScript =
      "<scr" + 'ipt data-agy-visual-runtime="1">\\n' +
      "(function(){\\n" +
      "  var frameId = " + JSON.stringify(frameId) + ";\\n" +
      "  var MIN_H = " + VISUAL_MIN_HEIGHT + ", MAX_H = " + VISUAL_MAX_HEIGHT + ", lastHeight = 0, observerAttached = false;\\n" +
      "  function measureHeight(){\\n" +
      "    var b = document.body, d = document.documentElement;\\n" +
      "    if (!b && !d) return 0;\\n" +
      "    var bs = b ? b.scrollHeight : 0, bo = b ? b.offsetHeight : 0, rb = 0;\\n" +
      "    if (b) {\\n" +
      "      for (var i = 0; i < b.children.length; i += 1) {\\n" +
      "        var c = b.children[i];\\n" +
      '        if (!c || c.tagName === "SCRIPT" || c.tagName === "STYLE") continue;\\n' +
      "        var r = c.getBoundingClientRect();\\n" +
      "        if (r && r.bottom > rb) rb = r.bottom;\\n" +
      "      }\\n" +
      "    }\\n" +
      "    var raw = Math.max(bs, bo, Math.ceil(rb));\\n" +
      "    if (!raw || !isFinite(raw)) return 0;\\n" +
      "    return Math.max(MIN_H, Math.min(MAX_H, Math.ceil(raw)));\\n" +
      "  }\\n" +
      "  function reportHeight(force){\\n" +
      "    var h = measureHeight();\\n" +
      "    if (h <= 0 || !window.parent) return;\\n" +
      "    if (!force && Math.abs(h - lastHeight) <= 1) return;\\n" +
      "    lastHeight = h;\\n" +
      '    try { window.parent.postMessage({ type: "agy-visual-height", frameId: frameId, height: h }, "*"); } catch (_) {}\\n' +
      "  }\\n" +
      "  function attachBodyObserver(){\\n" +
      '    if (observerAttached || typeof ResizeObserver === "undefined" || !document.body) return;\\n' +
      "    observerAttached = true;\\n" +
      "    try { new ResizeObserver(function(){ reportHeight(false); }).observe(document.body); } catch (_) {}\\n" +
      "  }\\n" +
      '  window.addEventListener("message", function(ev){\\n' +
      "    var data = ev && ev.data;\\n" +
      '    if (!data || typeof data !== "object") return;\\n' +
      '    if (data.type === "agy-visual-theme" && (!data.frameId || data.frameId === frameId)) {\\n' +
      "      var dark = Boolean(data.isDark);\\n" +
      "      var r = document.documentElement;\\n" +
      "      if (r) {\\n" +
      '        r.setAttribute("data-theme", dark ? "dark" : "light");\\n' +
      '        r.style.colorScheme = dark ? "dark" : "light";\\n' +
      "        var vs = data.variables;\\n" +
      '        if (vs && typeof vs === "object") {\\n' +
      "          for (var k in vs) {\\n" +
      '            if (Object.prototype.hasOwnProperty.call(vs, k) && k.indexOf("--") === 0) r.style.setProperty(k, String(vs[k]));\\n' +
      "          }\\n" +
      "        }\\n" +
      "      }\\n" +
      "      reportHeight(false);\\n" +
      "    }\\n" +
      "  });\\n" +
      '  window.addEventListener("DOMContentLoaded", function(){ attachBodyObserver(); reportHeight(true); });\\n' +
      '  window.addEventListener("load", function(){ attachBodyObserver(); reportHeight(true); });\\n' +
      "  attachBodyObserver();\\n" +
      "  setTimeout(function(){ attachBodyObserver(); reportHeight(true); }, 60);\\n" +
      "  setTimeout(function(){ reportHeight(false); }, 240);\\n" +
      "  setTimeout(function(){ reportHeight(false); }, 600);\\n" +
      "})();\\n" +
      "</scr" + "ipt>";

    const trimmed = String(rawHtml || "").trim();
    const realHeadIdx = !isSvg ? findRealHeadInsertIdx(trimmed) : null;
    let assembled = "";
    if (realHeadIdx !== null) {
      let doc = trimmed.slice(0, realHeadIdx) + "\\n" + themeTag + "\\n" + runtimeScript + "\\n" + trimmed.slice(realHeadIdx);
      const htmlRange = findRealHtmlOpenRange(doc);
      if (htmlRange) {
        const openTag = doc.slice(htmlRange.start, htmlRange.end);
        if (!/\\bdata-theme\\s*=/i.test(openTag)) {
          const tagged = '<html data-theme="' + (isDark ? "dark" : "light") + '"' + openTag.slice(5);
          doc = doc.slice(0, htmlRange.start) + tagged + doc.slice(htmlRange.end);
        }
      }
      assembled = doc;
    } else {
      const bodyInner = isSvg ? '<div class="agy-svg-wrap">' + trimmed + "</div>" : trimmed;
      assembled =
        '<!DOCTYPE html><html lang="zh-CN" data-theme="' + (isDark ? "dark" : "light") + '">' +
        '<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />' +
        themeTag + runtimeScript + "</head><body>" + bodyInner + "</body></html>";
    }
    return enforceVisualCsp(assembled);
  }

  function tryParseVisualRecord(raw) {
    if (!raw) return null;
    if (typeof raw === "object" && !Array.isArray(raw)) return raw;
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const candidates = [];
    if (trimmed.startsWith("{")) {
      candidates.push(trimmed);
    } else {
      const firstBrace = trimmed.indexOf("{");
      const lastBrace = trimmed.lastIndexOf("}");
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
      }
    }
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return null;
  }

  function makeInlineVisualFallbackId(seed) {
    const str = String(seed || "");
    const cleaned = str.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
    if (cleaned.length >= 8) return ("inl_" + cleaned).slice(0, 64);
    let hash = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const hex = (hash >>> 0).toString(16).padStart(8, "0");
    return ("inl_" + cleaned + hex).slice(0, 64);
  }

  function isVisualTitleOrName(tool) {
    if (!tool) return false;
    const title = String(tool.title || "").trim().toLowerCase();
    if (
      title === "html_render" ||
      title.endsWith("_html_render") ||
      title.endsWith(":html_render") ||
      title.includes("/html_render") ||
      title.includes(" html_render")
    ) {
      return true;
    }
    const inputObj = tryParseVisualRecord(tool.rawInput);
    return Boolean(inputObj && typeof inputObj.name === "string" && inputObj.name.trim().toLowerCase() === "html_render");
  }

  function extractVisualRef(tool) {
    if (!tool) return null;
    const inputObj = tryParseVisualRecord(tool.rawInput);
    const outObj = tryParseVisualRecord(tool.output);
    if (outObj) {
      const nested = outObj.visualRender && typeof outObj.visualRender === "object" && !Array.isArray(outObj.visualRender)
        ? outObj.visualRender
        : outObj;
      const visualId = nested.visualId;
      if (typeof visualId === "string" && VISUAL_ID_RE.test(visualId)) {
        const titleRaw =
          (typeof nested.title === "string" && nested.title.trim()) ||
          (inputObj && typeof inputObj.title === "string" && inputObj.title.trim()) ||
          "Visual Reply";
        const heightRaw =
          typeof nested.height === "number"
            ? nested.height
            : (inputObj && typeof inputObj.height === "number" ? inputObj.height : undefined);
        return {
          visualId,
          title: titleRaw.slice(0, 120),
          height: clampVisualHeight(heightRaw, VISUAL_MAX_HEIGHT),
        };
      }
    }
    if (
      isVisualTitleOrName(tool) &&
      tool.status !== "in_progress" &&
      tool.status !== "pending" &&
      tool.status !== "failed" &&
      inputObj &&
      typeof inputObj.html === "string" &&
      inputObj.html.trim().length > 0
    ) {
      const titleRaw = (typeof inputObj.title === "string" && inputObj.title.trim()) || "Visual Reply";
      const heightRaw = typeof inputObj.height === "number" ? inputObj.height : undefined;
      const seed = tool.toolCallId || (titleRaw + ":" + inputObj.html.length + ":" + inputObj.html.slice(0, 64));
      return {
        visualId: makeInlineVisualFallbackId(seed),
        title: titleRaw.slice(0, 120),
        height: clampVisualHeight(heightRaw, VISUAL_MAX_HEIGHT),
        inlineHtml: inputObj.html,
      };
    }
    return null;
  }

  function isVisualToolCall(tool) {
    if (!tool) return false;
    if (extractVisualRef(tool)) return true;
    return isVisualTitleOrName(tool);
  }

  function extractVisualFromBlock(b) {
    if (!b || b.kind !== "tool_call") return null;
    const payload = b.payload || {};
    const toolCallId = String(payload.toolCallId || b.id || "");
    const toolLike = {
      toolCallId,
      title: typeof payload.title === "string" ? payload.title : (typeof payload.name === "string" ? payload.name : ""),
      kind: typeof payload.kind === "string" ? payload.kind : "",
      status: typeof payload.status === "string" ? payload.status : "completed",
      rawInput: payload.rawInput,
      output: payload.output,
    };
    if (!isVisualToolCall(toolLike)) return null;
    const ref = extractVisualRef(toolLike);
    if (!ref) return null;
    return {
      toolCallId,
      reference: ref,
    };
  }

  function partitionLiveVisuals(entries) {
    const byCallId = new Map();
    for (const e of entries) {
      if (!e || e.kind !== "tool" || !e.tool) continue;
      if (!isVisualToolCall(e.tool)) continue;
      const ref = extractVisualRef(e.tool);
      if (!ref) continue;
      byCallId.set(e.tool.toolCallId, ref);
    }
    if (byCallId.size === 0) return { procEntries: entries, visuals: [] };
    const procEntries = [];
    const emitted = new Set();
    const visuals = [];
    for (const e of entries) {
      if (e && e.kind === "tool" && e.tool && byCallId.has(e.tool.toolCallId)) {
        const ref = byCallId.get(e.tool.toolCallId);
        if (ref && !emitted.has(ref.visualId)) {
          emitted.add(ref.visualId);
          visuals.push(ref);
        }
        continue;
      }
      procEntries.push(e);
    }
    return { procEntries, visuals };
  }

  function fetchVisualHtml(visualId) {
    if (!visualId || !VISUAL_ID_RE.test(visualId)) {
      return Promise.reject(new Error("无效的视觉卡片 ID"));
    }
    if (visualHtmlCache.has(visualId)) {
      const cached = visualHtmlCache.get(visualId);
      visualHtmlCache.delete(visualId);
      visualHtmlCache.set(visualId, cached);
      return Promise.resolve(cached);
    }
    if (visualHtmlInFlight.has(visualId)) {
      return visualHtmlInFlight.get(visualId);
    }
    const reqPromise = api("/api/visuals/" + encodeURIComponent(visualId))
      .then((res) => {
        if (!res || typeof res.html !== "string") {
          throw new Error("未返回有效的 HTML 视觉内容");
        }
        const serverTitle = typeof res.title === "string" && res.title.trim() ? res.title.trim() : "";
        const serverHeight =
          typeof res.height === "number" && isFinite(res.height) && res.height > 0
            ? clampVisualHeight(res.height, VISUAL_MAX_HEIGHT)
            : null;
        const entry = {
          visualId: res.visualId || visualId,
          title: serverTitle,
          height: serverHeight,
          html: res.html,
        };
        visualHtmlCache.set(visualId, entry);
        if (visualHtmlCache.size > VISUAL_CACHE_LIMIT) {
          const oldest = visualHtmlCache.keys().next().value;
          if (oldest !== undefined) visualHtmlCache.delete(oldest);
        }
        return entry;
      })
      .finally(() => {
        visualHtmlInFlight.delete(visualId);
      });
    visualHtmlInFlight.set(visualId, reqPromise);
    return reqPromise;
  }

  function pruneDetachedVisualFrames() {
    for (const [fid, rec] of Array.from(visualFrameRegistry.entries())) {
      if (!rec || !rec.iframe || !rec.iframe.isConnected) {
        visualFrameRegistry.delete(fid);
      }
    }
  }

  function postVisualThemeToFrame(frame, fid, isDark) {
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage(
        { type: "agy-visual-theme", frameId: fid, isDark: Boolean(isDark), variables: getVisualThemeVars(Boolean(isDark)) },
        "*",
      );
    } catch {}
  }

  function broadcastVisualTheme(isDark) {
    pruneDetachedVisualFrames();
    for (const [fid, rec] of visualFrameRegistry.entries()) {
      postVisualThemeToFrame(rec.iframe, fid, isDark);
    }
  }

  window.addEventListener("message", (ev) => {
    if (ev.origin !== "null") return;
    const data = ev.data;
    if (!data || typeof data !== "object" || data.type !== "agy-visual-height") return;
    if (typeof data.frameId !== "string") return;
    const rec = visualFrameRegistry.get(data.frameId);
    if (!rec || !rec.iframe || !rec.iframe.isConnected) {
      visualFrameRegistry.delete(data.frameId);
      return;
    }
    if (rec.iframe.contentWindow !== ev.source) return;
    if (rec.isFull) return;
    if (typeof data.height !== "number" || !isFinite(data.height)) return;
    const nextH = clampVisualHeight(data.height, VISUAL_MAX_HEIGHT);
    rec.iframe.style.height = nextH + "px";
  });

  function closeVisualFullscreen() {
    if (typeof activeVisualFullscreenCleanup === "function") {
      activeVisualFullscreenCleanup();
      activeVisualFullscreenCleanup = null;
    }
  }

  function openVisualFullscreen(title, rawHtml, isSvg) {
    closeVisualFullscreen();
    const backdrop = document.createElement("div");
    backdrop.className = "visual-fs-backdrop";
    const dialog = document.createElement("div");
    dialog.className = "visual-fs-dialog";
    const head = document.createElement("div");
    head.className = "visual-head";
    const titleEl = document.createElement("div");
    titleEl.className = "visual-title";
    titleEl.textContent = title || "Visual Reply";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "visual-btn";
    closeBtn.textContent = "关闭";
    head.appendChild(titleEl);
    head.appendChild(closeBtn);

    const frameId = "agy-vis-fs-" + (++visualFrameSeq);
    const frame = document.createElement("iframe");
    frame.className = "visual-fs-frame";
    frame.title = (title || "Visual Reply") + " 全屏预览";
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.onload = () => postVisualThemeToFrame(frame, frameId, currentTheme === "dark");
    frame.srcdoc = buildVisualSrcDoc(rawHtml, { isDark: currentTheme === "dark", frameId, isSvg });

    dialog.appendChild(head);
    dialog.appendChild(frame);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    visualFrameRegistry.set(frameId, { iframe: frame, isFull: true });

    const onKeyDown = (e) => {
      if (e.key === "Escape") closeVisualFullscreen();
    };
    const cleanup = () => {
      window.removeEventListener("keydown", onKeyDown);
      visualFrameRegistry.delete(frameId);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    };
    activeVisualFullscreenCleanup = cleanup;
    window.addEventListener("keydown", onKeyDown);
    closeBtn.onclick = () => closeVisualFullscreen();
    backdrop.onclick = (e) => {
      if (e.target === backdrop) closeVisualFullscreen();
    };
  }

  function renderVisualPlaceholderHtml(opts) {
    const title = String((opts && opts.title) || "Visual Reply");
    const height = clampVisualHeight(opts && opts.height, VISUAL_MAX_HEIGHT);
    const badge = opts && opts.lang ? String(opts.lang).toUpperCase() : "VISUAL";
    const attrs = ['data-visual-card="1"', 'data-visual-title="' + escapeHtml(title) + '"', 'data-visual-height="' + height + '"'];
    if (opts && opts.visualId) attrs.push('data-visual-id="' + escapeHtml(opts.visualId) + '"');
    if (opts && opts.inlineKey) attrs.push('data-inline-key="' + escapeHtml(opts.inlineKey) + '"');
    if (opts && opts.lang) attrs.push('data-visual-lang="' + escapeHtml(opts.lang) + '"');
    return (
      '<div class="visual-card" ' + attrs.join(" ") + ">" +
        '<div class="visual-head">' +
          '<div class="visual-title"><span class="visual-badge">' + escapeHtml(badge) + '</span><span data-vis-title-text="1">' + escapeHtml(title) + "</span></div>" +
          '<div class="visual-actions">' +
            '<button type="button" class="visual-btn active" data-vis-mode="preview">预览</button>' +
            '<button type="button" class="visual-btn" data-vis-mode="source">源码</button>' +
            '<button type="button" class="visual-btn" data-vis-copy="1">复制</button>' +
            '<button type="button" class="visual-btn" data-vis-full="1">全屏</button>' +
          "</div>" +
        "</div>" +
        '<div class="visual-body"><div class="visual-state">正在加载视觉卡片…</div></div>' +
      "</div>"
    );
  }

  function hydrateVisualCards(container) {
    if (!container) return;
    pruneDetachedVisualFrames();
    container.querySelectorAll('[data-visual-card="1"]').forEach((card) => {
      if (card.dataset.hydrated) return;
      card.dataset.hydrated = "1";
      const body = card.querySelector(".visual-body");
      if (!body) return;
      const visualId = card.getAttribute("data-visual-id") || "";
      const inlineKey = card.getAttribute("data-inline-key") || "";
      const lang = (card.getAttribute("data-visual-lang") || "").toLowerCase();
      const isSvg = lang === "svg";
      const cardTitleAttr = (card.getAttribute("data-visual-title") || "").trim();
      const rawHeightAttr = Number(card.getAttribute("data-visual-height"));
      const hasExplicitHeight = isFinite(rawHeightAttr) && rawHeightAttr > 0;
      let title = cardTitleAttr || "Visual Reply";
      let initialHeight = hasExplicitHeight ? clampVisualHeight(rawHeightAttr, VISUAL_MAX_HEIGHT) : VISUAL_DEFAULT_HEIGHT;
      let rawHtml = "";
      let viewMode = "preview";
      let frameId = "";

      const titleSpan = card.querySelector('[data-vis-title-text="1"]');
      const previewBtn = card.querySelector('[data-vis-mode="preview"]');
      const sourceBtn = card.querySelector('[data-vis-mode="source"]');
      const copyBtn = card.querySelector('[data-vis-copy="1"]');
      const fullBtn = card.querySelector('[data-vis-full="1"]');

      const renderBody = () => {
        if (frameId) {
          visualFrameRegistry.delete(frameId);
          frameId = "";
        }
        body.innerHTML = "";
        if (!rawHtml) {
          body.innerHTML = '<div class="visual-state">暂无可视化内容</div>';
          return;
        }
        if (viewMode === "source") {
          const pre = document.createElement("pre");
          pre.className = "visual-code";
          const codeEl = document.createElement("code");
          codeEl.textContent = rawHtml;
          pre.appendChild(codeEl);
          body.appendChild(pre);
          return;
        }
        const curFrameId = "agy-vis-" + (++visualFrameSeq);
        frameId = curFrameId;
        const frame = document.createElement("iframe");
        frame.className = "visual-frame";
        frame.title = title;
        frame.style.height = initialHeight + "px";
        frame.setAttribute("sandbox", "allow-scripts allow-forms");
        frame.setAttribute("referrerpolicy", "no-referrer");
        frame.onload = () => postVisualThemeToFrame(frame, curFrameId, currentTheme === "dark");
        frame.srcdoc = buildVisualSrcDoc(rawHtml, { isDark: currentTheme === "dark", frameId: curFrameId, isSvg });
        body.appendChild(frame);
        visualFrameRegistry.set(curFrameId, { iframe: frame, isFull: false });
      };

      const setMode = (next) => {
        viewMode = next;
        if (previewBtn) previewBtn.classList.toggle("active", next === "preview");
        if (sourceBtn) sourceBtn.classList.toggle("active", next === "source");
        if (rawHtml) renderBody();
      };

      if (previewBtn) previewBtn.onclick = () => setMode("preview");
      if (sourceBtn) sourceBtn.onclick = () => setMode("source");
      if (copyBtn) {
        copyBtn.onclick = () => {
          if (!rawHtml) return;
          copyPlainText(rawHtml, "已复制视觉源码");
        };
      }
      if (fullBtn) {
        fullBtn.onclick = () => {
          if (!rawHtml) return;
          openVisualFullscreen(title, rawHtml, isSvg);
        };
      }

      const loadRemote = () => {
        body.innerHTML = '<div class="visual-state">正在加载视觉卡片…</div>';
        fetchVisualHtml(visualId)
          .then((res) => {
            if (!card.isConnected) return;
            rawHtml = res.html;
            if (res.title && (!cardTitleAttr || cardTitleAttr === "Visual Reply")) {
              title = res.title;
              if (titleSpan) titleSpan.textContent = title;
            }
            if (!hasExplicitHeight && typeof res.height === "number" && isFinite(res.height) && res.height > 0) {
              initialHeight = clampVisualHeight(res.height, VISUAL_MAX_HEIGHT);
            }
            renderBody();
          })
          .catch((err) => {
            if (!card.isConnected) return;
            body.innerHTML = "";
            const box = document.createElement("div");
            box.className = "visual-state err";
            const msg = document.createElement("div");
            msg.textContent = "加载失败：" + ((err && err.message) || "请稍后重试");
            const retryBtn = document.createElement("button");
            retryBtn.type = "button";
            retryBtn.className = "visual-btn";
            retryBtn.textContent = "重试";
            retryBtn.onclick = () => loadRemote();
            box.appendChild(msg);
            box.appendChild(retryBtn);
            body.appendChild(box);
          });
      };

      if (inlineKey) {
        rawHtml = visualInlineStore.get(inlineKey) || "";
        renderBody();
      } else if (visualId) {
        loadRemote();
      }
    });
  }

  function renderSafeMarkdown(rawText) {
    const src = String(rawText || "")
      .replace(/\\r\\n?/g, "\\n")
      .replace(/<!--\\s*FOLLOW_UPS:[\\s\\S]*?-->/g, "")
      .replace(/\\u0000/g, "");
    if (!src) return "";
    const codeBlocks = [];
    const inlineCodes = [];
    let withPlaceholders = src.replace(/\`\`\`([a-zA-Z0-9_:-]*)\\n([\\s\\S]*?)\`\`\`/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: lang || "code", code });
      return "\\n\\u0000CODEBLOCK" + idx + "\\u0000\\n";
    });
    withPlaceholders = withPlaceholders.replace(/\`([^\`\\n]+)\`/g, (_, code) => {
      const idx = inlineCodes.length;
      inlineCodes.push(code);
      return "\\u0000INLINECODE" + idx + "\\u0000";
    });
    let safe = escapeHtml(withPlaceholders);
    // Bold
    safe = safe.replace(/\\*\\*([^\\n*]+)\\*\\*/g, "<strong>$1</strong>");
    // Safe http/https markdown links (reject quotes/angle entities in href)
    safe = safe.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)<>"']+?)\\)/g, (_, label, rawUrl) => {
      if (/&(?:quot|lt|gt|#39);/i.test(rawUrl)) return label + " (" + rawUrl + ")";
      return '<a href="' + rawUrl + '" target="_blank" rel="noopener noreferrer">' + label + "</a>";
    });
    // Local file:// links cannot open from mobile browser -> render clean filename badge
    safe = safe.replace(/\\[([^\\]]+)\\]\\(file:\\/\\/\\/[^\\s)]+\\)/gi, (_, label) => "<code>" + label + "</code>");
    // Italic
    safe = safe.replace(/(^|[^*])\\*([^\\n*]+)\\*(?!\\*)/g, "$1<em>$2</em>");
    // Headings & lists line by line
    const lines = safe.split("\\n");
    const out = [];
    let inList = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^\\u0000CODEBLOCK(\\d+)\\u0000$/.test(trimmed)) {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push(trimmed);
      } else if (/^###\\s+/.test(line)) {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push("<h3>" + line.replace(/^###\\s+/, "") + "</h3>");
      } else if (/^##\\s+/.test(line)) {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push("<h2>" + line.replace(/^##\\s+/, "") + "</h2>");
      } else if (/^#\\s+/.test(line)) {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push("<h1>" + line.replace(/^#\\s+/, "") + "</h1>");
      } else if (/^[-*]\\s+/.test(line)) {
        if (!inList) { out.push("<ul>"); inList = true; }
        out.push("<li>" + line.replace(/^[-*]\\s+/, "") + "</li>");
      } else {
        if (inList) { out.push("</ul>"); inList = false; }
        out.push(line ? "<p>" + line + "</p>" : "");
      }
    }
    if (inList) out.push("</ul>");
    let html = out.join("");
    html = html.replace(/\\u0000INLINECODE(\\d+)\\u0000/g, (_, idxStr) => {
      const code = inlineCodes[Number(idxStr)];
      return code === undefined ? "" : "<code>" + escapeHtml(code) + "</code>";
    });
    html = html.replace(/\\u0000CODEBLOCK(\\d+)\\u0000/g, (_, idxStr) => {
      const item = codeBlocks[Number(idxStr)];
      if (!item) return "";
      const normLang = String(item.lang || "").trim().toLowerCase();
      if (normLang === "html:viz" || normLang === "viz" || normLang === "svg") {
        const inlineKey = "iv_" + (++visualInlineSeq);
        visualInlineStore.set(inlineKey, item.code);
        if (visualInlineStore.size > 200) {
          const oldest = visualInlineStore.keys().next().value;
          if (oldest !== undefined) visualInlineStore.delete(oldest);
        }
        return renderVisualPlaceholderHtml({
          inlineKey,
          title: normLang === "svg" ? "SVG 图形" : "内联视觉卡片",
          lang: normLang,
          height: 320,
        });
      }
      return (
        '<div class="code-block">' +
        '<div class="code-head"><span>' + escapeHtml(item.lang) + '</span>' +
        '<button type="button" class="copy-code-btn" data-copy-idx="' + idxStr + '">复制</button></div>' +
        '<pre><code>' + escapeHtml(item.code) + '</code></pre></div>'
      );
    });
    return html;
  }

  function bindCopyButtons(container) {
    if (!container) return;
    container.querySelectorAll(".copy-code-btn").forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.onclick = () => {
        const pre = btn.closest(".code-block")?.querySelector("pre");
        if (!pre) return;
        navigator.clipboard?.writeText(pre.textContent || "").then(() => showToast("已复制代码")).catch(() => {});
      };
    });
  }

  function getApiBasePrefix() {
    const m = String(location.pathname || "").match(/^(\\/t\\/[^/]+)/);
    return m ? m[1] : "";
  }
`;
