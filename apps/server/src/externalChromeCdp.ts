import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Lightweight zero-dependency Chrome DevTools Protocol (CDP) bridge for connecting to a
 * user's local Chromium/Chrome/Edge browser when a standard local debugging port is exposed
 * (`--remote-debugging-port=9222`, or via `AGY_CHROME_CDP_PORT`).
 *
 * Security invariants:
 * - Connects strictly to `127.0.0.1` loopback HTTP/WebSocket endpoints only.
 * - Navigation enforces `http:` / `https:` allowlist (blocks `file:`, `chrome:`, `javascript:`).
 * - Never bypasses Computer Use lease, policy checks, or audit logging (enforced by caller).
 */

export interface CdpEndpointInfo {
  connected: boolean;
  port: number;
  browser?: string;
  protocolVersion?: string;
  webSocketDebuggerUrl?: string;
  hint?: string;
}

export interface CdpTabInfo {
  id: string;
  title: string;
  url: string;
  type: string;
  webSocketDebuggerUrl?: string;
}

export interface CdpSnapshotElement {
  index: number;
  tag: string;
  role: string;
  text: string;
  href?: string;
  type?: string;
  selector: string;
}

export interface CdpPageSnapshot {
  tabId: string;
  title: string;
  url: string;
  readyState: string;
  textExcerpt: string;
  elements: CdpSnapshotElement[];
  elapsedMs: number;
}

const DEFAULT_CDP_PORTS = [9222, 9223, 9224] as const;
const HTTP_TIMEOUT_MS = 1200;
const WS_CALL_TIMEOUT_MS = 8000;

export function validateExternalCdpUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: "URL must not be empty." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: `Invalid URL "${trimmed}".` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: `Blocked URL protocol "${parsed.protocol}" (only http:// and https:// are allowed).`,
    };
  }
  return { ok: true, url: parsed.toString() };
}

function normalizePort(port?: number): number | undefined {
  if (typeof port === "number" && Number.isFinite(port)) {
    const p = Math.round(port);
    if (p >= 1024 && p <= 65535) return p;
  }
  const envPort = Number(process.env.AGY_CHROME_CDP_PORT ?? "");
  if (Number.isFinite(envPort) && envPort >= 1024 && envPort <= 65535) {
    return Math.round(envPort);
  }
  return undefined;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = HTTP_TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function buildCdpLaunchCommand(port = 9222): string {
  const safePort = normalizePort(port) ?? DEFAULT_CDP_PORTS[0];
  if (process.platform === "darwin") {
    return `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=${safePort} --user-data-dir="/tmp/agy-chrome-cdp-${safePort}"`;
  }
  if (process.platform === "linux") {
    return `google-chrome --remote-debugging-port=${safePort} --user-data-dir="/tmp/agy-chrome-cdp-${safePort}"`;
  }
  return `chrome.exe --remote-debugging-port=${safePort} --user-data-dir="%TEMP%\\agy-chrome-cdp-${safePort}"`;
}

export function buildCdpLaunchHint(port = 9222): string {
  const safePort = normalizePort(port) ?? DEFAULT_CDP_PORTS[0];
  return (
    `No local Chrome/Edge CDP endpoint detected on 127.0.0.1:${safePort}. ` +
    `To enable millisecond DOM/JS control on an external Chromium browser, launch Chrome with:\n` +
    `${buildCdpLaunchCommand(safePort)}\n` +
    `Or click "Launch CDP Browser" in Settings → Computer Use, or fall back to visual/UIA tools (computer_batch / computer_screenshot / computer_ui_tree).`
  );
}

interface ChromiumBinaryCandidate {
  name: string;
  execPath: string;
}

export function findLocalChromiumBrowser(
  platform: NodeJS.Platform = process.platform,
  existsSync: (p: string) => boolean = fs.existsSync,
): ChromiumBinaryCandidate | null {
  const candidates: ChromiumBinaryCandidate[] = [];
  if (platform === "win32") {
    const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
    const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
    const localAppData = process.env.LOCALAPPDATA || "";
    candidates.push(
      {
        name: "Google Chrome",
        execPath: path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      },
      {
        name: "Google Chrome",
        execPath: path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
      },
      ...(localAppData
        ? [
            {
              name: "Google Chrome",
              execPath: path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
            },
          ]
        : []),
      {
        name: "Microsoft Edge",
        execPath: path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
      },
      {
        name: "Microsoft Edge",
        execPath: path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      },
      {
        name: "Brave Browser",
        execPath: path.join(
          programFiles,
          "BraveSoftware",
          "Brave-Browser",
          "Application",
          "brave.exe",
        ),
      },
    );
  } else if (platform === "darwin") {
    candidates.push(
      {
        name: "Google Chrome",
        execPath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      },
      {
        name: "Microsoft Edge",
        execPath: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      },
      {
        name: "Brave Browser",
        execPath: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      },
      {
        name: "Chromium",
        execPath: "/Applications/Chromium.app/Contents/MacOS/Chromium",
      },
    );
  } else {
    candidates.push(
      { name: "Google Chrome", execPath: "/usr/bin/google-chrome" },
      { name: "Google Chrome", execPath: "/usr/bin/google-chrome-stable" },
      { name: "Chromium", execPath: "/usr/bin/chromium" },
      { name: "Chromium", execPath: "/usr/bin/chromium-browser" },
      { name: "Microsoft Edge", execPath: "/usr/bin/microsoft-edge" },
    );
  }

  for (const item of candidates) {
    try {
      if (item.execPath && existsSync(item.execPath)) {
        return item;
      }
    } catch {
      // Skip inaccessible candidate
    }
  }
  return null;
}

/**
 * Safely spawns a local Chromium browser (Chrome / Edge / Brave) with an isolated temp user-data-dir
 * and `--remote-debugging-port=<port>` bound to localhost, then waits briefly for CDP readiness.
 */
export async function launchExternalCdpBrowser(requestedPort?: number): Promise<{
  ok: boolean;
  port: number;
  browserName?: string;
  execPath?: string;
  message: string;
  endpoint: CdpEndpointInfo;
}> {
  const port = normalizePort(requestedPort) ?? DEFAULT_CDP_PORTS[0];
  const existing = await discoverChromeCdpEndpoint(port);
  if (existing.connected) {
    return {
      ok: true,
      port: existing.port,
      browserName: existing.browser,
      message: `CDP endpoint is already listening on 127.0.0.1:${existing.port}.`,
      endpoint: existing,
    };
  }

  const found = findLocalChromiumBrowser();
  if (!found) {
    return {
      ok: false,
      port,
      message:
        "No local Google Chrome, Microsoft Edge, or Brave installation was found. Please start Chrome manually with the command below.",
      endpoint: existing,
    };
  }

  const profileDir = path.join(os.tmpdir(), `agy-chrome-cdp-${port}`);
  try {
    fs.mkdirSync(profileDir, { recursive: true });
    const child = spawn(
      found.execPath,
      [
        `--remote-debugging-port=${port}`,
        "--remote-debugging-address=127.0.0.1",
        `--user-data-dir=${profileDir}`,
        "--no-first-run",
        "--no-default-browser-check",
        "about:blank",
      ],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: false,
      },
    );
    child.unref();
  } catch (err) {
    return {
      ok: false,
      port,
      browserName: found.name,
      execPath: found.execPath,
      message: `Failed to launch ${found.name}: ${err instanceof Error ? err.message : String(err)}`,
      endpoint: existing,
    };
  }

  // Poll up to ~4.5s for CDP HTTP endpoint readiness
  const deadline = Date.now() + 4500;
  let latest: CdpEndpointInfo = existing;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    latest = await discoverChromeCdpEndpoint(port);
    if (latest.connected) {
      return {
        ok: true,
        port: latest.port,
        browserName: found.name,
        execPath: found.execPath,
        message: `Launched ${found.name} with CDP on 127.0.0.1:${latest.port}.`,
        endpoint: latest,
      };
    }
  }

  return {
    ok: false,
    port,
    browserName: found.name,
    execPath: found.execPath,
    message: `Started ${found.name}, but 127.0.0.1:${port} did not respond within 4.5s. Click "Check Connection" in a moment.`,
    endpoint: latest,
  };
}

/**
 * Probes `127.0.0.1:<port>/json/version` across candidate ports to discover a live local CDP server.
 */
export async function discoverChromeCdpEndpoint(requestedPort?: number): Promise<CdpEndpointInfo> {
  const explicit = normalizePort(requestedPort);
  const candidates = explicit ? [explicit] : [...DEFAULT_CDP_PORTS];

  for (const port of candidates) {
    try {
      const info = await fetchJsonWithTimeout<{
        Browser?: string;
        "Protocol-Version"?: string;
        webSocketDebuggerUrl?: string;
      }>(`http://127.0.0.1:${port}/json/version`, HTTP_TIMEOUT_MS);
      if (info && (info.Browser || info.webSocketDebuggerUrl)) {
        return {
          connected: true,
          port,
          browser: info.Browser,
          protocolVersion: info["Protocol-Version"],
          webSocketDebuggerUrl: info.webSocketDebuggerUrl,
        };
      }
    } catch {
      // Try next port
    }
  }

  const fallbackPort = explicit ?? DEFAULT_CDP_PORTS[0];
  return {
    connected: false,
    port: fallbackPort,
    hint: buildCdpLaunchHint(fallbackPort),
  };
}

/**
 * Lists open `page` tabs exposed by the local CDP endpoint.
 */
export async function listChromeCdpTabs(requestedPort?: number): Promise<{
  port: number;
  tabs: CdpTabInfo[];
}> {
  const endpoint = await discoverChromeCdpEndpoint(requestedPort);
  if (!endpoint.connected) {
    throw new Error(endpoint.hint ?? buildCdpLaunchHint(endpoint.port));
  }
  const raw = await fetchJsonWithTimeout<Array<Record<string, unknown>>>(
    `http://127.0.0.1:${endpoint.port}/json/list`,
    HTTP_TIMEOUT_MS,
  );
  const tabs: CdpTabInfo[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const type = typeof item.type === "string" ? item.type : "";
    const url = typeof item.url === "string" ? item.url : "";
    if (type !== "page") continue;
    // Skip internal DevTools / extension background targets
    if (url.startsWith("devtools://") || url.startsWith("chrome-extension://")) continue;
    tabs.push({
      id: typeof item.id === "string" ? item.id : "",
      title: typeof item.title === "string" ? item.title : "",
      url,
      type,
      webSocketDebuggerUrl:
        typeof item.webSocketDebuggerUrl === "string" ? item.webSocketDebuggerUrl : undefined,
    });
  }
  return { port: endpoint.port, tabs };
}

export function selectCdpTab(
  tabs: readonly CdpTabInfo[],
  match?: { tabId?: string; tabQuery?: string },
): CdpTabInfo | null {
  if (tabs.length === 0) return null;
  if (match?.tabId) {
    const exact = tabs.find((t) => t.id === match.tabId);
    if (exact) return exact;
  }
  if (match?.tabQuery) {
    const q = match.tabQuery.trim().toLowerCase();
    if (q) {
      const hit = tabs.find(
        (t) => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q),
      );
      if (hit) return hit;
    }
  }
  // Prefer first regular http(s) tab if present
  return (
    tabs.find((t) => t.url.startsWith("http://") || t.url.startsWith("https://")) ?? tabs[0] ?? null
  );
}

class EphemeralCdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      resolve: (val: Record<string, unknown>) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      try {
        const text = typeof event.data === "string" ? event.data : String(event.data);
        const msg = JSON.parse(text) as {
          id?: number;
          result?: Record<string, unknown>;
          error?: { message?: string; code?: number };
        };
        if (typeof msg.id === "number") {
          const entry = this.pending.get(msg.id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(msg.id);
            if (msg.error) {
              entry.reject(new Error(msg.error.message ?? `CDP error ${msg.error.code ?? ""}`));
            } else {
              entry.resolve(msg.result ?? {});
            }
          }
        }
      } catch {
        // Ignore malformed non-RPC frames
      }
    });
    ws.addEventListener("close", () => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("CDP WebSocket closed unexpectedly."));
      }
      this.pending.clear();
    });
  }

  static async connect(wsUrl: string, timeoutMs = 3000): Promise<EphemeralCdpClient> {
    if (typeof WebSocket !== "function") {
      throw new Error("Global WebSocket API is unavailable in this Node/Electron runtime.");
    }
    if (!wsUrl.startsWith("ws://127.0.0.1:") && !wsUrl.startsWith("ws://localhost:")) {
      throw new Error(`Refused non-loopback CDP WebSocket URL: ${wsUrl}`);
    }
    return await new Promise<EphemeralCdpClient>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error(`Timed out connecting to CDP WebSocket ${wsUrl}`));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new EphemeralCdpClient(ws));
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error(`Failed to connect to CDP WebSocket ${wsUrl}`));
      });
    });
  }

  call(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = WS_CALL_TIMEOUT_MS,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP call "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function evaluateJson<T>(client: EphemeralCdpClient, expression: string): Promise<T> {
  const res = await client.call("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  const exc = res.exceptionDetails as
    | { text?: string; exception?: { description?: string } }
    | undefined;
  if (exc) {
    throw new Error(
      exc.exception?.description ?? exc.text ?? "CDP Runtime.evaluate threw an exception",
    );
  }
  const resultObj = res.result as { value?: T } | undefined;
  return resultObj?.value as T;
}

async function withCdpTab<T>(
  options: { port?: number; tabId?: string; tabQuery?: string },
  fn: (client: EphemeralCdpClient, tab: CdpTabInfo) => Promise<T>,
): Promise<T> {
  const { tabs } = await listChromeCdpTabs(options.port);
  const tab = selectCdpTab(tabs, options);
  if (!tab?.webSocketDebuggerUrl) {
    throw new Error("No attachable Chrome page tab found on the local CDP endpoint.");
  }
  const client = await EphemeralCdpClient.connect(tab.webSocketDebuggerUrl);
  try {
    return await fn(client, tab);
  } finally {
    client.close();
  }
}

export async function cdpSnapshotTab(options: {
  port?: number;
  tabId?: string;
  tabQuery?: string;
  maxElements?: number;
  maxTextChars?: number;
}): Promise<CdpPageSnapshot> {
  const started = Date.now();
  const maxElements = Math.max(5, Math.min(120, Math.round(options.maxElements ?? 50)));
  const maxTextChars = Math.max(400, Math.min(12000, Math.round(options.maxTextChars ?? 4000)));

  return await withCdpTab(options, async (client, tab) => {
    const expr = `(() => {
      const maxEls = ${maxElements};
      const maxChars = ${maxTextChars};
      const isVisible = (el) => {
        if (!el || !(el instanceof Element)) return false;
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) return false;
        const rect = el.getBoundingClientRect();
        return rect.width >= 2 && rect.height >= 2;
      };
      const buildSelector = (el) => {
        if (el.id) return "#" + CSS.escape(el.id);
        const testId = el.getAttribute("data-testid") || el.getAttribute("name");
        if (testId) return el.tagName.toLowerCase() + "[" + (el.getAttribute("data-testid") ? "data-testid" : "name") + '="' + CSS.escape(testId) + '"]';
        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1 && parts.length < 4) {
          let part = cur.tagName.toLowerCase();
          if (cur.id) { parts.unshift("#" + CSS.escape(cur.id)); break; }
          const parent = cur.parentElement;
          if (parent) {
            const same = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
            if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(cur) + 1) + ")";
          }
          parts.unshift(part);
          cur = parent;
        }
        return parts.join(" > ");
      };
      const candidates = Array.from(document.querySelectorAll('a[href], button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [role="tab"]'));
      const elements = [];
      for (const el of candidates) {
        if (elements.length >= maxEls) break;
        if (!isVisible(el)) continue;
        const rawText = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("title") || el.value || "").replace(/\\s+/g, " ").trim();
        const tag = el.tagName.toLowerCase();
        if (!rawText && tag !== "input" && tag !== "textarea") continue;
        elements.push({
          index: elements.length + 1,
          tag,
          role: el.getAttribute("role") || tag,
          text: rawText.slice(0, 120),
          href: tag === "a" ? (el.href || "").slice(0, 200) : undefined,
          type: el.getAttribute("type") || undefined,
          selector: buildSelector(el),
        });
      }
      const bodyText = (document.body?.innerText || "").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, maxChars);
      return {
        title: document.title || "",
        url: location.href || "",
        readyState: document.readyState || "",
        textExcerpt: bodyText,
        elements,
      };
    })()`;

    const data = await evaluateJson<{
      title: string;
      url: string;
      readyState: string;
      textExcerpt: string;
      elements: CdpSnapshotElement[];
    }>(client, expr);

    return {
      tabId: tab.id,
      title: data?.title ?? tab.title,
      url: data?.url ?? tab.url,
      readyState: data?.readyState ?? "unknown",
      textExcerpt: data?.textExcerpt ?? "",
      elements: Array.isArray(data?.elements) ? data.elements : [],
      elapsedMs: Date.now() - started,
    };
  });
}

export async function cdpNavigateTab(options: {
  port?: number;
  tabId?: string;
  tabQuery?: string;
  url: string;
  waitMs?: number;
}): Promise<{ tabId: string; url: string; title: string; readyState: string; elapsedMs: number }> {
  const checked = validateExternalCdpUrl(options.url);
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  const started = Date.now();
  const maxWait = Math.max(500, Math.min(12000, Math.round(options.waitMs ?? 5000)));

  return await withCdpTab(options, async (client, tab) => {
    await client.call("Page.enable");
    await client.call("Page.navigate", { url: checked.url });

    // Poll document.readyState until interactive/complete or timeout
    const deadline = Date.now() + maxWait;
    let state = { title: "", url: checked.url, readyState: "loading" };
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      try {
        const cur = await evaluateJson<{ title: string; url: string; readyState: string }>(
          client,
          `({ title: document.title || "", url: location.href || "", readyState: document.readyState || "" })`,
        );
        if (cur) {
          state = cur;
          if (cur.readyState === "complete" && cur.url !== "about:blank") {
            break;
          }
        }
      } catch {
        // Execution context may reset mid-navigation; retry cleanly
      }
    }
    return {
      tabId: tab.id,
      url: state.url,
      title: state.title,
      readyState: state.readyState,
      elapsedMs: Date.now() - started,
    };
  });
}

export async function cdpClickSelector(options: {
  port?: number;
  tabId?: string;
  tabQuery?: string;
  selector: string;
  waitMs?: number;
}): Promise<{ tabId: string; clicked: boolean; tag: string; text: string; elapsedMs: number }> {
  const selector = options.selector.trim();
  if (!selector) throw new Error("selector is required.");
  const started = Date.now();
  const waitMs = Math.max(200, Math.min(8000, Math.round(options.waitMs ?? 2500)));

  return await withCdpTab(options, async (client, tab) => {
    const deadline = Date.now() + waitMs;
    const escaped = JSON.stringify(selector);
    while (true) {
      const res = await evaluateJson<{ found: boolean; tag?: string; text?: string }>(
        client,
        `(() => {
          const el = document.querySelector(${escaped});
          if (!el) return { found: false };
          el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
          el.click();
          return {
            found: true,
            tag: el.tagName.toLowerCase(),
            text: (el.innerText || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 100),
          };
        })()`,
      );
      if (res?.found) {
        return {
          tabId: tab.id,
          clicked: true,
          tag: res.tag ?? "",
          text: res.text ?? "",
          elapsedMs: Date.now() - started,
        };
      }
      if (Date.now() >= deadline) {
        throw new Error(`Selector not found within ${waitMs}ms: ${selector}`);
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  });
}

export async function cdpFillSelector(options: {
  port?: number;
  tabId?: string;
  tabQuery?: string;
  selector: string;
  value: string;
  submit?: boolean;
  waitMs?: number;
}): Promise<{ tabId: string; filled: boolean; submitted: boolean; elapsedMs: number }> {
  const selector = options.selector.trim();
  if (!selector) throw new Error("selector is required.");
  const started = Date.now();
  const waitMs = Math.max(200, Math.min(8000, Math.round(options.waitMs ?? 2500)));

  return await withCdpTab(options, async (client, tab) => {
    const deadline = Date.now() + waitMs;
    const escapedSel = JSON.stringify(selector);
    const escapedVal = JSON.stringify(options.value);
    const submitFlag = options.submit === true ? "true" : "false";

    while (true) {
      const res = await evaluateJson<{ found: boolean; submitted?: boolean }>(
        client,
        `(() => {
          const el = document.querySelector(${escapedSel});
          if (!el) return { found: false };
          el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
          el.focus();
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, "value");
          if (desc && desc.set) {
            desc.set.call(el, ${escapedVal});
          } else {
            el.value = ${escapedVal};
          }
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          let submitted = false;
          if (${submitFlag}) {
            if (el.form && typeof el.form.requestSubmit === "function") {
              el.form.requestSubmit();
              submitted = true;
            } else {
              el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
              el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
              submitted = true;
            }
          }
          return { found: true, submitted };
        })()`,
      );
      if (res?.found) {
        return {
          tabId: tab.id,
          filled: true,
          submitted: Boolean(res.submitted),
          elapsedMs: Date.now() - started,
        };
      }
      if (Date.now() >= deadline) {
        throw new Error(`Input selector not found within ${waitMs}ms: ${selector}`);
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  });
}

export async function cdpEvalTab(options: {
  port?: number;
  tabId?: string;
  tabQuery?: string;
  expression: string;
}): Promise<{ tabId: string; value: unknown; elapsedMs: number }> {
  const expr = options.expression.trim();
  if (!expr) throw new Error("expression is required.");
  const started = Date.now();
  return await withCdpTab(options, async (client, tab) => {
    const value = await evaluateJson<unknown>(client, expr);
    return { tabId: tab.id, value, elapsedMs: Date.now() - started };
  });
}
