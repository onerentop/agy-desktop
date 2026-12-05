import type {
  BrowserSnapshotElement,
  BrowserSnapshotResult,
} from "@agy-desktop/server/desktopHostPorts";
import type { WebContents } from "electron";
import {
  DEFAULT_NAV_TIMEOUT_MS,
  DEFAULT_SNAPSHOT_MAX_ELEMENTS,
  DEFAULT_SNAPSHOT_MAX_TEXT,
  DEFAULT_WAIT_TIMEOUT_MS,
  EVAL_RESULT_MAX_CHARS,
  type PreviewTabEntry,
} from "./types.ts";

export async function waitForWebContentsLoad(
  wc: WebContents,
  timeoutMs = DEFAULT_NAV_TIMEOUT_MS,
): Promise<void> {
  if (wc.isDestroyed()) return;
  const clampedTimeout = Math.min(Math.max(timeoutMs, 1000), 30_000);
  await new Promise<void>((resolve) => {
    let settled = false;
    let idleCheckTimer: ReturnType<typeof setTimeout> | null = null;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (idleCheckTimer) {
        clearTimeout(idleCheckTimer);
        idleCheckTimer = null;
      }
      wc.off("did-stop-loading", done);
      wc.off("did-finish-load", done);
      wc.off("did-fail-load", done);
      wc.off("destroyed", done);
      resolve();
    };
    const timer = setTimeout(done, clampedTimeout);
    wc.once("did-stop-loading", done);
    wc.once("did-finish-load", done);
    wc.once("did-fail-load", done);
    wc.once("destroyed", done);
    if (!wc.isLoading()) {
      // Give navigation a tick in case loadURL just initiated
      idleCheckTimer = setTimeout(() => {
        idleCheckTimer = null;
        if (!wc.isDestroyed() && !wc.isLoading()) {
          done();
        }
      }, 250);
    }
  });
  // Short settle delay so client-side SPA hydration finishes before snapshot
  await new Promise((r) => setTimeout(r, 150));
}

export async function snapshotWebContents(
  entry: PreviewTabEntry,
  input?: {
    maxTextChars?: number;
    maxElements?: number;
  },
): Promise<BrowserSnapshotResult> {
  const wc = entry.view.webContents;
  const maxText = Math.min(Math.max(input?.maxTextChars ?? DEFAULT_SNAPSHOT_MAX_TEXT, 500), 40_000);
  const maxElements = Math.min(
    Math.max(input?.maxElements ?? DEFAULT_SNAPSHOT_MAX_ELEMENTS, 10),
    250,
  );

  const script = `(() => {
      const MAX_TEXT = ${maxText};
      const MAX_EL = ${maxElements};
      for (const old of document.querySelectorAll('[data-agy-ref]')) {
        old.removeAttribute('data-agy-ref');
      }
      const selector = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="tab"], [contenteditable="true"], summary';
      const nodes = Array.from(document.querySelectorAll(selector));
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      const isVisible = (el) => {
        const style = window.getComputedStyle(el);
        if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      };
      const candidates = [];
      for (const el of nodes) {
        if (!isVisible(el)) continue;
        const rect = el.getBoundingClientRect();
        const inViewport = rect.bottom >= 0 && rect.top <= vh && rect.right >= 0 && rect.left <= vw;
        candidates.push({ el, rect, inViewport });
      }
      // Prioritize elements currently in viewport so agent sees above-the-fold controls first
      candidates.sort((a, b) => Number(b.inViewport) - Number(a.inViewport));
      const elements = [];
      let idx = 0;
      for (const item of candidates) {
        if (elements.length >= MAX_EL) break;
        const el = item.el;
        const rect = item.rect;
        idx += 1;
        const ref = 'e' + idx;
        el.setAttribute('data-agy-ref', ref);
        const tag = el.tagName.toLowerCase();
        const type = typeof el.type === 'string' ? el.type : undefined;
        let labelText = '';
        if (el.id) {
          const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (lbl) labelText = (lbl.innerText || lbl.textContent || '').trim();
        }
        const rawName = (
          el.getAttribute('aria-label') ||
          labelText ||
          el.getAttribute('placeholder') ||
          el.getAttribute('title') ||
          el.getAttribute('alt') ||
          el.innerText ||
          el.textContent ||
          ''
        ).replace(/\\s+/g, ' ').trim().slice(0, 120);
        const out = {
          ref,
          tag,
          rect: {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        };
        const role = el.getAttribute('role');
        if (role) out.role = role;
        if (rawName) out.name = rawName;
        if (type && tag === 'input') out.type = type;
        if (tag === 'input' || tag === 'textarea' || tag === 'select') {
          const val = String(el.value ?? '');
          if (val) out.value = type === 'password' ? '***' : val.slice(0, 120);
        }
        const placeholder = el.getAttribute('placeholder');
        if (placeholder) out.placeholder = placeholder.slice(0, 80);
        if (tag === 'a') {
          const href = el.href || el.getAttribute('href') || '';
          if (href) out.href = href.slice(0, 240);
        }
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') out.disabled = true;
        elements.push(out);
      }
      const rawText = (document.body ? (document.body.innerText || document.body.textContent || '') : '')
        .replace(/\\n{3,}/g, '\\n\\n')
        .trim();
      const text = rawText.length > MAX_TEXT ? rawText.slice(0, MAX_TEXT) + '\\n...[truncated]' : rawText;
      return {
        viewport: {
          width: vw,
          height: vh,
          scrollX: Math.round(window.scrollX || 0),
          scrollY: Math.round(window.scrollY || 0),
          scrollHeight: Math.round(document.documentElement.scrollHeight || 0),
        },
        text,
        elements,
      };
    })()`;

  const domData = (await wc.executeJavaScript(script, true)) as {
    viewport: BrowserSnapshotResult["viewport"];
    text: string;
    elements: BrowserSnapshotElement[];
  };

  return {
    tabId: entry.tabId,
    url: wc.getURL() || entry.url,
    title: wc.getTitle() || entry.title,
    isLoading: wc.isLoading(),
    viewport: domData.viewport,
    text: domData.text,
    elements: domData.elements,
  };
}

export async function clickInWebContents(
  entry: PreviewTabEntry,
  input: {
    ref?: string;
    selector?: string;
    x?: number;
    y?: number;
  },
  emit: () => void,
): Promise<{ ok: boolean; clicked?: string; url: string; title: string }> {
  const wc = entry.view.webContents;

  let clickedLabel: string | undefined;
  if (input.ref || input.selector) {
    const targetSelector = input.ref
      ? `[data-agy-ref=${JSON.stringify(input.ref)}]`
      : (input.selector ?? "");
    const res = (await wc.executeJavaScript(
      `(() => {
          const el = document.querySelector(${JSON.stringify(targetSelector)});
          if (!el) return { found: false };
          el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
          if (typeof el.focus === 'function') el.focus();
          const rect = el.getBoundingClientRect();
          const label = (el.getAttribute('aria-label') || el.innerText || el.textContent || el.tagName).replace(/\\s+/g, ' ').trim().slice(0, 80);
          if (typeof el.click === 'function') {
            el.click();
          } else {
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          }
          return {
            found: true,
            label,
            cx: Math.round(rect.left + rect.width / 2),
            cy: Math.round(rect.top + rect.height / 2),
          };
        })()`,
      true,
    )) as { found: boolean; label?: string };
    if (!res.found) {
      throw new Error(
        `Element not found for ${input.ref ? `ref="${input.ref}"` : `selector="${input.selector}"`}. Call browser_snapshot again to refresh refs.`,
      );
    }
    clickedLabel = res.label;
  } else if (typeof input.x === "number" && typeof input.y === "number") {
    const x = Math.round(input.x);
    const y = Math.round(input.y);
    wc.sendInputEvent({ type: "mouseMove", x, y });
    wc.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    clickedLabel = `(${x}, ${y})`;
  } else {
    throw new Error("Provide ref, selector, or both x and y coordinates to browser_click.");
  }

  await new Promise((r) => setTimeout(r, 200));
  if (!wc.isDestroyed() && wc.isLoading()) {
    await waitForWebContentsLoad(wc, 6_000);
  }
  emit();
  return {
    ok: true,
    clicked: clickedLabel,
    url: wc.isDestroyed() ? entry.url : wc.getURL() || entry.url,
    title: wc.isDestroyed() ? entry.title : wc.getTitle() || entry.title,
  };
}

export async function typeTextInWebContents(
  entry: PreviewTabEntry,
  input: {
    ref?: string;
    selector?: string;
    text: string;
    clear?: boolean;
    submit?: boolean;
  },
  emit: () => void,
): Promise<{ ok: boolean; url: string; title: string }> {
  const wc = entry.view.webContents;
  const clear = input.clear !== false;
  const targetSelector = input.ref
    ? `[data-agy-ref=${JSON.stringify(input.ref)}]`
    : input.selector
      ? input.selector
      : null;

  const res = (await wc.executeJavaScript(
    `(() => {
        const el = ${targetSelector ? `document.querySelector(${JSON.stringify(targetSelector)})` : "document.activeElement"};
        if (!el || el === document.body) return { found: false };
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
        if (typeof el.focus === 'function') el.focus();
        const tag = el.tagName ? el.tagName.toLowerCase() : '';
        const text = ${JSON.stringify(input.text)};
        const shouldClear = ${JSON.stringify(clear)};
        if (tag === 'input' || tag === 'textarea') {
          const proto = tag === 'textarea' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          const nextVal = shouldClear ? text : String(el.value ?? '') + text;
          if (desc && typeof desc.set === 'function') {
            desc.set.call(el, nextVal);
          } else {
            el.value = nextVal;
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { found: true };
        }
        if (tag === 'select') {
          el.value = text;
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { found: true };
        }
        if (el.isContentEditable) {
          el.textContent = shouldClear ? text : (el.textContent || '') + text;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return { found: true };
        }
        return { found: false, reason: 'Target element is not editable (' + tag + ')' };
      })()`,
    true,
  )) as { found: boolean; reason?: string };

  if (!res.found) {
    throw new Error(
      res.reason ??
        `Editable element not found for ${input.ref ? `ref="${input.ref}"` : input.selector ? `selector="${input.selector}"` : "focused element"}.`,
    );
  }

  if (input.submit) {
    wc.sendInputEvent({ type: "keyDown", keyCode: "Return" });
    wc.sendInputEvent({ type: "char", keyCode: "\r" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "Return" });
    await new Promise((r) => setTimeout(r, 250));
    if (!wc.isDestroyed() && wc.isLoading()) {
      await waitForWebContentsLoad(wc, 8_000);
    }
  }

  emit();
  return {
    ok: true,
    url: wc.isDestroyed() ? entry.url : wc.getURL() || entry.url,
    title: wc.isDestroyed() ? entry.title : wc.getTitle() || entry.title,
  };
}

export async function pressKeyInWebContents(
  entry: PreviewTabEntry,
  input: { key: string },
  emit: () => void,
): Promise<{ ok: boolean; url: string; title: string }> {
  const wc = entry.view.webContents;
  const keyMap: Record<string, string> = {
    Enter: "Return",
    Esc: "Escape",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    " ": "Space",
  };
  const keyCode = keyMap[input.key] ?? input.key;
  wc.sendInputEvent({ type: "keyDown", keyCode });
  if (keyCode === "Return") {
    wc.sendInputEvent({ type: "char", keyCode: "\r" });
  } else if (input.key.length === 1) {
    wc.sendInputEvent({ type: "char", keyCode: input.key });
  }
  wc.sendInputEvent({ type: "keyUp", keyCode });
  await new Promise((r) => setTimeout(r, 200));
  if (!wc.isDestroyed() && wc.isLoading()) {
    await waitForWebContentsLoad(wc, 6_000);
  }
  emit();
  return {
    ok: true,
    url: wc.isDestroyed() ? entry.url : wc.getURL() || entry.url,
    title: wc.isDestroyed() ? entry.title : wc.getTitle() || entry.title,
  };
}

export async function scrollWebContents(
  entry: PreviewTabEntry,
  input: {
    deltaY?: number;
    deltaX?: number;
    selector?: string;
  },
): Promise<{ ok: boolean; scrollX: number; scrollY: number; scrollHeight: number }> {
  const wc = entry.view.webContents;
  const dy = Math.round(input.deltaY ?? 500);
  const dx = Math.round(input.deltaX ?? 0);
  const selectorExpr = input.selector
    ? `document.querySelector(${JSON.stringify(input.selector)})`
    : "null";
  const result = (await wc.executeJavaScript(
    `(() => {
        const container = ${selectorExpr};
        if (container) {
          container.scrollBy(${dx}, ${dy});
          return {
            ok: true,
            scrollX: Math.round(container.scrollLeft || 0),
            scrollY: Math.round(container.scrollTop || 0),
            scrollHeight: Math.round(container.scrollHeight || 0),
          };
        }
        window.scrollBy(${dx}, ${dy});
        return {
          ok: true,
          scrollX: Math.round(window.scrollX || 0),
          scrollY: Math.round(window.scrollY || 0),
          scrollHeight: Math.round(document.documentElement.scrollHeight || 0),
        };
      })()`,
    true,
  )) as { ok: boolean; scrollX: number; scrollY: number; scrollHeight: number };
  return result;
}

export async function waitForInWebContents(
  entry: PreviewTabEntry,
  input: {
    text?: string;
    selector?: string;
    urlIncludes?: string;
    timeoutMs?: number;
  },
): Promise<{ ok: boolean; matched: boolean; url: string; title: string }> {
  const wc = entry.view.webContents;
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS, 250), 30_000);
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    if (wc.isDestroyed()) {
      throw new Error("Browser tab closed while waiting.");
    }
    const currentUrl = wc.getURL() || entry.url;
    const urlOk = !input.urlIncludes || currentUrl.includes(input.urlIncludes);
    if (urlOk) {
      const domOk = (await wc.executeJavaScript(
        `(() => {
            const wantText = ${JSON.stringify(input.text ?? null)};
            const wantSel = ${JSON.stringify(input.selector ?? null)};
            if (wantSel && !document.querySelector(wantSel)) return false;
            if (wantText) {
              const bodyText = document.body ? (document.body.innerText || document.body.textContent || '') : '';
              if (!bodyText.includes(wantText)) return false;
            }
            return true;
          })()`,
        true,
      )) as boolean;
      if (domOk) {
        return {
          ok: true,
          matched: true,
          url: currentUrl,
          title: wc.getTitle() || entry.title,
        };
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  return {
    ok: false,
    matched: false,
    url: wc.getURL() || entry.url,
    title: wc.getTitle() || entry.title,
  };
}

export async function evaluateInWebContents(
  entry: PreviewTabEntry,
  expression: string,
): Promise<{ value: unknown; truncated?: boolean }> {
  const wc = entry.view.webContents;
  const source = expression.trim().replace(/;+\s*$/, "");
  // Support both single expressions (e.g. `document.title`) and multi-statement/async bodies
  const wrapped = `(async () => {
      const __src = ${JSON.stringify(source)};
      const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
      try {
        return await new AsyncFn("return (" + __src + ");")();
      } catch (syntaxErr) {
        if (!(syntaxErr instanceof SyntaxError)) throw syntaxErr;
        return await new AsyncFn(__src)();
      }
    })()`;
  let evalTimer: ReturnType<typeof setTimeout> | null = null;
  const raw = await Promise.race([
    wc.executeJavaScript(wrapped, true),
    new Promise<never>((_resolve, reject) => {
      evalTimer = setTimeout(() => {
        reject(new Error("browser_evaluate timed out after 15s"));
      }, 15_000);
    }),
  ]).finally(() => {
    if (evalTimer) clearTimeout(evalTimer);
  });
  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    serialized = JSON.stringify(String(raw));
  }
  if (serialized === undefined) {
    return { value: null };
  }
  if (serialized.length > EVAL_RESULT_MAX_CHARS) {
    return {
      value: `${serialized.slice(0, EVAL_RESULT_MAX_CHARS)}...[truncated]`,
      truncated: true,
    };
  }
  return { value: JSON.parse(serialized) as unknown };
}
