import crypto from "node:crypto";
import type { PreviewPickedElement } from "@agy-desktop/shared";
import { PICKER_CONSOLE_PREFIX, type PreviewTabEntry } from "./types.ts";

export function handlePickerConsoleMessage(
  msg: string,
  entry: PreviewTabEntry,
  onElementPicked: ((element: PreviewPickedElement) => void) | undefined,
  emit: () => void,
): boolean {
  if (!msg.startsWith(PICKER_CONSOLE_PREFIX) || !entry.pickerActive || !entry.pickerNonce) {
    return false;
  }
  const rest = msg.slice(PICKER_CONSOLE_PREFIX.length);
  const sepIdx = rest.indexOf(":");
  if (sepIdx > 0) {
    const nonce = rest.slice(0, sepIdx);
    if (nonce === entry.pickerNonce) {
      const payloadStr = rest.slice(sepIdx + 1);
      if (payloadStr === "CANCEL") {
        entry.pickerActive = false;
        entry.pickerNonce = null;
        emit();
        return true;
      }
      try {
        const parsed = JSON.parse(payloadStr) as Omit<
          PreviewPickedElement,
          "tabId" | "url" | "title"
        >;
        entry.pickerActive = false;
        entry.pickerNonce = null;
        const wc = entry.view.webContents;
        const picked: PreviewPickedElement = {
          tabId: entry.tabId,
          url: (!wc.isDestroyed() && wc.getURL()) || entry.url,
          title: (!wc.isDestroyed() && wc.getTitle()) || entry.title || "Preview",
          selector: String(parsed.selector ?? "").slice(0, 300),
          tag: String(parsed.tag ?? "").slice(0, 40),
          id: parsed.id ? String(parsed.id).slice(0, 120) : undefined,
          classes: Array.isArray(parsed.classes)
            ? parsed.classes.filter((c): c is string => typeof c === "string").slice(0, 12)
            : [],
          text: String(parsed.text ?? "").slice(0, 240),
          rect: parsed.rect ?? { x: 0, y: 0, width: 0, height: 0 },
          styles: parsed.styles && typeof parsed.styles === "object" ? parsed.styles : {},
          outerHtmlSnippet: String(parsed.outerHtmlSnippet ?? "").slice(0, 600),
        };
        onElementPicked?.(picked);
        emit();
      } catch {
        // ignore malformed picker payload
      }
    }
  }
  return true;
}

export function buildElementPickerInjectScript(prefix: string): string {
  return `(() => {
      if (typeof window.__agyPickerCleanup === "function") {
        window.__agyPickerCleanup();
      }
      const PREFIX = ${JSON.stringify(prefix)};
      const box = document.createElement("div");
      box.id = "__agy_picker_box";
      box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #3b82f6;background:rgba(59,130,246,0.12);border-radius:4px;transition:all 40ms ease;display:none;";
      const tip = document.createElement("div");
      tip.id = "__agy_picker_tip";
      tip.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;background:#111827;color:#f9fafb;font:11px/1.3 monospace;padding:2px 6px;border-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,0.35);display:none;white-space:nowrap;";
      document.documentElement.appendChild(box);
      document.documentElement.appendChild(tip);

      const cssEscape = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, "\\\\$&"));
      const buildSelector = (el) => {
        if (!el || el.nodeType !== 1) return "";
        if (el.id) return "#" + cssEscape(el.id);
        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1 && parts.length < 5) {
          let part = cur.tagName.toLowerCase();
          const cls = typeof cur.className === "string"
            ? cur.className.trim().split(/\\s+/).filter((c) => c && !c.startsWith("__agy_")).slice(0, 2)
            : [];
          if (cls.length > 0) part += "." + cls.map(cssEscape).join(".");
          const parent = cur.parentElement;
          if (parent) {
            const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
            if (sameTag.length > 1) {
              part += ":nth-of-type(" + (sameTag.indexOf(cur) + 1) + ")";
            }
          }
          parts.unshift(part);
          if (cur.id) break;
          cur = parent;
        }
        return parts.join(" > ");
      };

      const cleanup = () => {
        document.removeEventListener("mousemove", onMove, true);
        document.removeEventListener("click", onClick, true);
        document.removeEventListener("keydown", onKey, true);
        box.remove();
        tip.remove();
        delete window.__agyPickerCleanup;
      };

      const onMove = (e) => {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el || el === box || el === tip) return;
        const r = el.getBoundingClientRect();
        box.style.display = "block";
        box.style.left = r.left + "px";
        box.style.top = r.top + "px";
        box.style.width = r.width + "px";
        box.style.height = r.height + "px";
        const tag = el.tagName.toLowerCase();
        const idPart = el.id ? "#" + el.id : "";
        const clsPart = typeof el.className === "string" && el.className.trim()
          ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".")
          : "";
        tip.textContent = tag + idPart + clsPart + " (" + Math.round(r.width) + "x" + Math.round(r.height) + ")";
        tip.style.display = "block";
        tip.style.left = Math.max(4, Math.min(window.innerWidth - 220, r.left)) + "px";
        tip.style.top = Math.max(4, r.top > 26 ? r.top - 24 : r.bottom + 4) + "px";
      };

      const onClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el || el === box || el === tip) return;
        const r = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        const classes = typeof el.className === "string"
          ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 12)
          : [];
        const payload = {
          selector: buildSelector(el),
          tag: el.tagName.toLowerCase(),
          id: el.id || undefined,
          classes,
          text: (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 240),
          rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
          styles: {
            display: cs.display,
            color: cs.color,
            backgroundColor: cs.backgroundColor,
            fontSize: cs.fontSize,
            padding: cs.padding,
            margin: cs.margin,
          },
          outerHtmlSnippet: (el.outerHTML || "").slice(0, 600),
        };
        cleanup();
        console.debug(PREFIX + JSON.stringify(payload));
      };

      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          cleanup();
          console.debug(PREFIX + "CANCEL");
        }
      };

      window.__agyPickerCleanup = cleanup;
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("click", onClick, true);
      document.addEventListener("keydown", onKey, true);
    })()`;
}

export async function toggleElementPicker(
  entry: PreviewTabEntry | undefined,
  enabled: boolean,
  emit: () => void,
): Promise<{ active: boolean }> {
  if (!entry || entry.view.webContents.isDestroyed()) {
    return { active: false };
  }
  const wc = entry.view.webContents;
  if (!enabled) {
    entry.pickerActive = false;
    entry.pickerNonce = null;
    await wc
      .executeJavaScript("window.__agyPickerCleanup && window.__agyPickerCleanup();", true)
      .catch(() => {});
    emit();
    return { active: false };
  }

  const nonce = crypto.randomBytes(12).toString("hex");
  entry.pickerActive = true;
  entry.pickerNonce = nonce;
  const prefix = `${PICKER_CONSOLE_PREFIX}${nonce}:`;
  const injectScript = buildElementPickerInjectScript(prefix);

  try {
    await wc.executeJavaScript(injectScript, true);
    emit();
    return { active: true };
  } catch {
    entry.pickerActive = false;
    entry.pickerNonce = null;
    emit();
    return { active: false };
  }
}
