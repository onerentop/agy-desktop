import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import {
  VISUAL_RENDER_DEFAULT_HEIGHT,
  VISUAL_RENDER_LAYOUT_GUIDE,
  VISUAL_RENDER_MAX_HEIGHT,
  VISUAL_RENDER_MIN_HEIGHT,
  VISUAL_RENDER_THEME_GUIDE,
  VISUAL_RENDER_TOOL_NAME,
} from "@agy-desktop/shared";
import {
  type ComputerUseService,
  formatComputerScreenshotMetaLines,
} from "./computerUseService.ts";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import {
  cdpClickSelector,
  cdpEvalTab,
  cdpFillSelector,
  cdpNavigateTab,
  cdpSnapshotTab,
  discoverChromeCdpEndpoint,
  listChromeCdpTabs,
} from "./externalChromeCdp.ts";
import type { PreviewBrowserController } from "./previewView.ts";
import type { RemoteSshService } from "./remoteSshService.ts";
import { ScreenshotHistoryWindow } from "./screenshotHistoryWindow.ts";
import {
  McpSessionTokenRegistry,
  SESSION_ORCHESTRATION_MCP_TOOLS,
  type SessionOrchestrationMcpService,
} from "./sessionOrchestrationMcp.ts";
import type { VisualRenderStore } from "./visualRenderStore.ts";

export const BUILT_IN_BROWSER_MCP_NAME = "agy-browser";
const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SAVED_SCREENSHOTS = 100;
const MCP_SERVER_VERSION = "0.1.0";
export const DEFAULT_MAX_MCP_TEXT_CHARS = 12_000;

/**
 * Compacts oversized MCP text tool outputs using head+tail preservation (70% head + 25% tail)
 * so huge snapshots or command logs do not bloat the LLM context window and degrade TTFT.
 */
export function compactMcpToolText(text: string, maxChars = DEFAULT_MAX_MCP_TEXT_CHARS): string {
  if (maxChars <= 0 || text.length <= maxChars) return text;
  const headLen = Math.max(200, Math.floor(maxChars * 0.7));
  const tailLen = Math.max(120, Math.floor(maxChars * 0.25));
  if (headLen + tailLen >= text.length) return text;
  const omitted = text.length - headLen - tailLen;
  return `${text.slice(0, headLen)}\n\n...[truncated ${omitted} chars to keep context fast]...\n\n${text.slice(-tailLen)}`;
}

function compactMcpToolResult(result: unknown): unknown {
  if (!result || typeof result !== "object") return result;
  const obj = result as { content?: unknown };
  if (!Array.isArray(obj.content)) return result;
  let changed = false;
  const nextContent = obj.content.map((item) => {
    if (
      item &&
      typeof item === "object" &&
      (item as { type?: unknown }).type === "text" &&
      typeof (item as { text?: unknown }).text === "string"
    ) {
      const original = (item as { text: string }).text;
      const compacted = compactMcpToolText(original);
      if (compacted !== original) {
        changed = true;
        return { ...(item as Record<string, unknown>), text: compacted };
      }
    }
    return item;
  });
  return changed ? { ...(obj as Record<string, unknown>), content: nextContent } : result;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const BROWSER_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "browser_status",
    description:
      "List all open tabs in AGY Desktop's built-in right-side Preview browser, including active tab ID, URLs, titles, and loading status.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "browser_open",
    description:
      'Open and show AGY Desktop\'s built-in right-side Preview browser panel so the user can watch or interact live. Supports remote http(s) URLs, inline interactive HTML (`html`), or local `.html` files (`filePath`, rendered via secure `agy-preview://` with no open port). For option comparisons or prototypes, add `data-agy-choice`, `data-agy-label`, `data-agy-prompt`, and optional `data-agy-auto-send="true"` on clickable buttons so the user can pick directly in Preview and send their choice back to chat.',
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description:
            "Optional http(s) URL to load immediately (e.g. https://www.baidu.com or http://localhost:5173).",
        },
        html: {
          type: "string",
          description:
            "Optional self-contained HTML string to render directly inside the right-side Preview browser via secure `agy-preview://` protocol.",
        },
        filePath: {
          type: "string",
          description:
            "Optional local `.html`/`.htm` file path (inside workspace or session scratch directory) to open directly in the right-side Preview browser with hot reload.",
        },
        title: {
          type: "string",
          description: "Optional tab title when opening `html` or `filePath`.",
        },
        newTab: {
          type: "boolean",
          description:
            "Set true to open a brand new tab instead of reusing the current active tab.",
        },
        timeoutMs: {
          type: "number",
          description: "Optional page-load timeout in milliseconds (default 15000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_navigate",
    description:
      "Navigate a tab in the built-in browser to a URL and wait for the page to load. Opens the Preview panel if not already visible.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: {
          type: "string",
          description: "Target http(s) URL to navigate to.",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
        timeoutMs: {
          type: "number",
          description: "Optional page-load timeout in milliseconds (default 15000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_snapshot",
    description:
      "Inspect the current page in the built-in browser: returns visible text plus a list of interactive elements (links, buttons, inputs, textareas, selects) tagged with ref IDs (e.g. e1, e2) that you can pass to browser_click and browser_type.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
        maxTextChars: {
          type: "number",
          description: "Maximum visible text characters to return (default 12000).",
        },
        maxElements: {
          type: "number",
          description: "Maximum interactive elements to list (default 120).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_click",
    description:
      "Click an interactive element in the built-in browser by ref ID from browser_snapshot (preferred), CSS selector, or viewport (x, y) coordinates.",
    inputSchema: {
      type: "object",
      properties: {
        ref: {
          type: "string",
          description: "Element ref ID from browser_snapshot, e.g. 'e12'.",
        },
        selector: {
          type: "string",
          description: "Optional CSS selector if ref is not provided.",
        },
        x: {
          type: "number",
          description: "Viewport X coordinate (must be paired with y).",
        },
        y: {
          type: "number",
          description: "Viewport Y coordinate (must be paired with x).",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_type",
    description:
      "Type text into an input, textarea, or contenteditable element in the built-in browser by ref ID or CSS selector. Set submit=true to press Enter after typing.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        ref: {
          type: "string",
          description: "Element ref ID from browser_snapshot, e.g. 'e3'.",
        },
        selector: {
          type: "string",
          description: "Optional CSS selector if ref is not provided.",
        },
        text: {
          type: "string",
          description: "Text to enter into the field.",
        },
        clear: {
          type: "boolean",
          description: "Replace existing field value (default true). Set false to append.",
        },
        submit: {
          type: "boolean",
          description: "Press Enter after typing (default false).",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_press",
    description:
      "Send a keyboard key press to the focused element in the built-in browser (e.g. 'Enter', 'Escape', 'Tab', 'ArrowDown', 'PageDown', 'Backspace').",
    inputSchema: {
      type: "object",
      required: ["key"],
      properties: {
        key: {
          type: "string",
          description: "Key name to press (e.g. 'Enter', 'Escape', 'Tab', 'ArrowDown').",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_scroll",
    description:
      "Scroll the page or a specific scrollable container in the built-in browser. Positive deltaY scrolls down; negative scrolls up.",
    inputSchema: {
      type: "object",
      properties: {
        deltaY: {
          type: "number",
          description: "Vertical pixels to scroll (default 500).",
        },
        deltaX: {
          type: "number",
          description: "Horizontal pixels to scroll (default 0).",
        },
        selector: {
          type: "string",
          description: "Optional CSS selector of a scrollable container.",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_wait_for",
    description:
      "Wait until text appears on the page, a CSS selector exists, or the URL contains a substring.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Substring to wait for in document.body.innerText.",
        },
        selector: {
          type: "string",
          description: "CSS selector to wait for in the DOM.",
        },
        urlIncludes: {
          type: "string",
          description: "Substring to wait for in the current URL.",
        },
        timeoutMs: {
          type: "number",
          description: "Timeout in milliseconds (default 10000, max 30000).",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_screenshot",
    description:
      "Capture a PNG screenshot of the built-in browser tab and return the image so you can visually inspect layout, UI state, or errors.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
        forceImage: {
          type: "boolean",
          description:
            "If true, always attach the inline PNG even when visually identical to the immediately preceding screenshot (default: false; unchanged frames omit duplicate image bytes to save context tokens).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_evaluate",
    description:
      "Execute a JavaScript expression inside the active built-in browser page and return its JSON-serializable result (up to 32 KB).",
    inputSchema: {
      type: "object",
      required: ["expression"],
      properties: {
        expression: {
          type: "string",
          description: "JavaScript expression or async IIFE body to evaluate in the page context.",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_close_tab",
    description: "Close a tab in the built-in browser by tabId (or the active tab if omitted).",
    inputSchema: {
      type: "object",
      properties: {
        tabId: {
          type: "string",
          description: "Optional tab ID to close (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
];

const COMPUTER_USE_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "computer_status",
    description:
      "Read AGY Desktop's Computer Use safety policy state: whether enabled, whether an active temporary grant lease exists, remaining steps, TTL, emergency stop shortcut, and blocked processes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "computer_list_sources",
    description:
      "List capturable OS screens and windows (requires Computer Use enabled + active grant lease).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "computer_get_active_window",
    description:
      "Inspect the current OS foreground window (pid, processName, title, rect), cursor coordinates, and virtual display resolution.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "computer_screenshot",
    description:
      "Capture a high-legibility guarded OS screen or window screenshot (up to 1440px) with exact coordinate metadata for click/drag inverse mapping. Pass `region` to zoom into a dense UI area at native 1:1 resolution, or pass `annotate: true` to draw Set-of-Marks (SoM) numbered boxes (`u1`, `u2`, ...) directly onto the screenshot with matching UIA refIds ready for `computer_ui_invoke` / `computer_ui_set_value`.",
    inputSchema: {
      type: "object",
      properties: {
        windowTitle: {
          type: "string",
          description: "Optional partial window title to capture instead of the primary screen.",
        },
        targetProcess: {
          type: "string",
          description: "Optional process name for policy/blacklist validation.",
        },
        region: {
          type: "object",
          description:
            "Optional zoom crop rectangle `{ x, y, width, height }` in the current coordinateSpace (default: last screenshot pixels) for 1:1 detail inspection.",
          required: ["x", "y", "width", "height"],
          properties: {
            x: { type: "number" },
            y: { type: "number" },
            width: { type: "number" },
            height: { type: "number" },
          },
          additionalProperties: false,
        },
        coordinateSpace: {
          type: "string",
          enum: ["screenshot", "normalized_1000", "screen"],
          description: "Coordinate space for `region` (default: 'screenshot').",
        },
        detail: {
          type: "string",
          enum: ["fast", "standard", "high"],
          description:
            "Screenshot detail tier: 'fast' (1024px JPEG q65, ~35-55KB, ideal for rapid scanning without MCP payload offload), 'standard' (1440px JPEG q80, default), or 'high' (1600px JPEG q88).",
        },
        annotate: {
          type: "boolean",
          description:
            "If true (Windows UIA), draws Set-of-Marks (SoM) numbered bounding boxes (`u1`, `u2`, ...) directly on the screenshot and populates matching UIA refIds without consuming an extra lease step (default: false).",
        },
        maxMarks: {
          type: "number",
          description: "Optional maximum number of SoM numbered badges to draw when `annotate: true` (1..100, default: 40).",
        },
        forceImage: {
          type: "boolean",
          description:
            "If true, always attach the inline PNG even when visually identical to the immediately preceding screenshot (default: false; unchanged frames omit duplicate image bytes to save context tokens).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_click",
    description:
      "Click at desktop coordinates (default: last screenshot pixel space, auto-mapped to physical DPI screen coordinates). Verifies the actual window process under `(x, y)` against the security blacklist before injecting input.",
    inputSchema: {
      type: "object",
      required: ["x", "y"],
      properties: {
        x: { type: "number", description: "Target X coordinate." },
        y: { type: "number", description: "Target Y coordinate." },
        coordinateSpace: {
          type: "string",
          enum: ["screenshot", "normalized_1000", "screen"],
          description: "Coordinate space (default: 'screenshot' from the latest computer_screenshot).",
        },
        button: {
          type: "string",
          enum: ["left", "right", "middle"],
          description: "Mouse button (default: 'left').",
        },
        clicks: {
          type: "number",
          description: "Click count: 1 for single click, 2 for double click (default: 1).",
        },
        modifiers: {
          type: "array",
          items: { type: "string" },
          description: "Optional modifier keys held during click (e.g. ['ctrl'], ['shift']).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_move",
    description:
      "Move the OS mouse cursor to desktop coordinates (useful for hover menus/tooltips) under policy and blacklist verification.",
    inputSchema: {
      type: "object",
      required: ["x", "y"],
      properties: {
        x: { type: "number", description: "Target X coordinate." },
        y: { type: "number", description: "Target Y coordinate." },
        coordinateSpace: {
          type: "string",
          enum: ["screenshot", "normalized_1000", "screen"],
          description: "Coordinate space (default: 'screenshot').",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_drag",
    description:
      "Smoothly drag the mouse from (fromX, fromY) to (toX, toY). Validates both start and end target windows against the security blacklist and aborts immediately on emergency stop.",
    inputSchema: {
      type: "object",
      required: ["fromX", "fromY", "toX", "toY"],
      properties: {
        fromX: { type: "number" },
        fromY: { type: "number" },
        toX: { type: "number" },
        toY: { type: "number" },
        coordinateSpace: {
          type: "string",
          enum: ["screenshot", "normalized_1000", "screen"],
        },
        button: {
          type: "string",
          enum: ["left", "right", "middle"],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_scroll",
    description:
      "Scroll the mouse wheel at desktop coordinates (positive deltaY scrolls down, negative scrolls up).",
    inputSchema: {
      type: "object",
      required: ["x", "y"],
      properties: {
        x: { type: "number" },
        y: { type: "number" },
        deltaX: { type: "number", description: "Horizontal wheel delta (default 0)." },
        deltaY: {
          type: "number",
          description: "Vertical wheel delta (positive = scroll down, default 360).",
        },
        coordinateSpace: {
          type: "string",
          enum: ["screenshot", "normalized_1000", "screen"],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_type",
    description:
      "Type Unicode text (supports CJK, English, symbols, newlines) into the currently focused desktop window via native SendInput. Verifies the foreground window is not AGY Desktop or blacklisted.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string", description: "Text to type (1..2000 characters)." },
        submit: {
          type: "boolean",
          description: "If true, press Enter immediately after typing.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_press_key",
    description:
      "Press a keyboard key or shortcut combination in the focused desktop window (e.g. 'Enter', 'Escape', 'Tab', 'Ctrl+C', 'Ctrl+S', 'Alt+Tab'). Dangerous OS security combos (Ctrl+Alt+Delete, Win+L, Ctrl+Shift+Escape) are blocked.",
    inputSchema: {
      type: "object",
      required: ["key"],
      properties: {
        key: {
          type: "string",
          description: "Key or shortcut combo (e.g. 'Enter', 'Ctrl+A', 'Ctrl+Shift+S', 'F5').",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_wait",
    description:
      "Wait briefly (100..5000ms) for a desktop application to finish rendering or loading; cancels immediately on emergency stop.",
    inputSchema: {
      type: "object",
      properties: {
        durationMs: {
          type: "number",
          description: "Wait duration in milliseconds (clamped to 100..5000, default 500).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_open_url",
    description:
      "Open an http(s) URL in the user's external OS browser under Computer Use grant control.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string", description: "Target http(s) URL." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_focus_window",
    description:
      "Bring a matching desktop application window to the foreground using native OS window APIs (requires Computer Use enabled + active grant lease).",
    inputSchema: {
      type: "object",
      properties: {
        windowTitle: { type: "string", description: "Partial window title to match." },
        targetProcess: {
          type: "string",
          description: "Process name to match (e.g. 'notepad', 'chrome', 'Code').",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_ui_tree",
    description:
      "POINTERLESS (PREFERRED): Inspect the native Windows UI Automation (UIA) semantic control tree of a target window (even in the background, without moving the user's physical mouse or stealing focus). Returns interactive controls tagged with refId (u1, u2, ...) and supported UIA patterns (invoke, value, toggle, select, expand). Password values are strictly redacted.",
    inputSchema: {
      type: "object",
      properties: {
        windowTitle: {
          type: "string",
          description:
            "Optional partial window title to inspect in the background without stealing focus (defaults to foreground window).",
        },
        targetProcess: {
          type: "string",
          description: "Optional process name to inspect (e.g. 'notepad', 'chrome', 'explorer').",
        },
        query: {
          type: "string",
          description:
            "Optional case-insensitive filter on control name, automationId, controlType, or className.",
        },
        maxDepth: {
          type: "number",
          description: "Max BFS traversal depth (1..12, default 6).",
        },
        maxNodes: {
          type: "number",
          description: "Max controls returned (1..250, default 120).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_ui_invoke",
    description:
      "POINTERLESS (PREFERRED): Activate a UI control by refId from computer_ui_tree via native Windows UI Automation patterns (Invoke / Toggle / Select / Expand / Collapse / Focus) WITHOUT moving the user's physical mouse cursor. Re-verifies window ownership and security blacklists before execution.",
    inputSchema: {
      type: "object",
      required: ["refId"],
      properties: {
        refId: {
          type: "string",
          description: "Control refId returned by computer_ui_tree (e.g. 'u5').",
        },
        uiAction: {
          type: "string",
          enum: ["auto", "invoke", "toggle", "select", "expand", "collapse", "focus"],
          description:
            "UIA pattern action to execute (default 'auto': tries invoke -> toggle -> select -> expand/collapse).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_ui_set_value",
    description:
      "POINTERLESS (PREFERRED): Set text directly into an editable UI control by refId via Windows UI Automation ValuePattern.SetValue WITHOUT moving the physical mouse cursor or requiring keyboard focus. Supports Unicode CJK/English text (<= 2000 chars); plaintext is never written to audit logs.",
    inputSchema: {
      type: "object",
      required: ["refId", "value"],
      properties: {
        refId: {
          type: "string",
          description: "Editable control refId returned by computer_ui_tree (with 'value' pattern).",
        },
        value: {
          type: "string",
          description: "Text value to assign (0..2000 characters; empty string clears the field).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_wait_for_settle",
    description:
      "EVENT-DRIVEN SMART WAIT (PREFERRED OVER BLIND computer_wait): Polls tiny 96x54 luminance thumbnails via native DXGI/GDI plus foreground window title until page loading/animation settles cleanly (not stuck on 'Untitled'/'Loading...'), returning immediately when ready instead of wasting fixed sleep delays.",
    inputSchema: {
      type: "object",
      properties: {
        maxWaitMs: {
          type: "number",
          description: "Maximum time to wait in milliseconds (200..15000, default 5000).",
        },
        settleMs: {
          type: "number",
          description: "Required continuous visually stable duration in ms before returning (120..3000, default 350).",
        },
        minWaitMs: {
          type: "number",
          description: "Minimum elapsed ms before declaring settled (0..5000, default 200).",
        },
        pollIntervalMs: {
          type: "number",
          description: "Sampling interval in ms (50..500, default 120).",
        },
        expectTitleChange: {
          type: "boolean",
          description: "If true, waits until the foreground window title changes from its initial value before settling (great right after navigating or opening a URL).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_cdp_status",
    description:
      "EXTERNAL CHROME FAST-PATH DISCOVERY (0 LEASE STEPS): Probes localhost Chrome/Edge DevTools Protocol (CDP, default ports 9222-9224) and lists attachable browser tabs. When connected, prefer `computer_cdp_snapshot` / `computer_cdp_action` for 10x faster millisecond DOM/JS browser control.",
    inputSchema: {
      type: "object",
      properties: {
        port: {
          type: "number",
          description: "Optional local CDP port (1024..65535, defaults to AGY_CHROME_CDP_PORT or probing 9222..9224).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_cdp_snapshot",
    description:
      "EXTERNAL CHROME FAST DOM SNAPSHOT (10x FASTER THAN VISUAL SCREENSHOTS): Reads a live tab's title, URL, visible text excerpt, and interactive elements with CSS selectors directly over local CDP without moving the physical mouse. Enforces Computer Use lease & audit policy.",
    inputSchema: {
      type: "object",
      properties: {
        port: { type: "number", description: "Optional local CDP port." },
        tabId: { type: "string", description: "Optional exact tab ID from computer_cdp_status." },
        tabQuery: { type: "string", description: "Optional partial title or URL match to pick the target tab." },
        maxElements: { type: "number", description: "Max interactive elements to return (5..120, default 50)." },
        maxTextChars: { type: "number", description: "Max visible page text characters (400..12000, default 4000)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_cdp_action",
    description:
      "EXTERNAL CHROME FAST DOM ACTION: Execute a deterministic `navigate`, `click`, `fill`, or `eval` directly inside a local CDP-enabled Chrome/Edge tab with built-in auto-waiting and zero mouse hijacking. Enforces Computer Use lease, http(s) URL allowlist, and audit logging.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["navigate", "click", "fill", "eval"],
          description: "CDP action to perform.",
        },
        port: { type: "number", description: "Optional local CDP port." },
        tabId: { type: "string", description: "Optional exact tab ID from computer_cdp_status." },
        tabQuery: { type: "string", description: "Optional partial title or URL match to pick the target tab." },
        url: { type: "string", description: "Target http(s) URL for action='navigate'." },
        selector: { type: "string", description: "CSS selector for action='click' or action='fill'." },
        value: { type: "string", description: "Text value for action='fill'." },
        submit: { type: "boolean", description: "If true, submits the form / presses Enter after action='fill'." },
        expression: { type: "string", description: "JavaScript expression to evaluate for action='eval'." },
        waitMs: { type: "number", description: "Auto-wait timeout in ms for navigation/selector readiness." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "computer_batch",
    description:
      "FAST MULTI-ACTION CHAINING (PREFERRED FOR 2+ DETERMINISTIC STEPS): Execute an ordered array of up to 12 Computer Use actions locally in one turn (e.g. open_url -> wait_for_settle -> screenshot -> scroll -> screenshot) to cut LLM round-trips by 3x-5x. Every step still enforces full lease budget, security blacklist, self-target guard, and emergency stop; aborts immediately on first error when stopOnError=true (default). When 2..4 `screenshot` steps run inside one batch and `contactSheet` is true (default), all captured frames are tiled into a single high-resolution `#1..#4` contact sheet (`1x2` vertical stack for 2 frames, `2x2` grid for 3..4 frames) so nothing is dropped. For text/control inspection without visual payload, pass `uiSummaryAfter: true` for zero-image, zero-offload plain-text UIA output.",
    inputSchema: {
      type: "object",
      required: ["steps"],
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          description:
            "Ordered sequence of 1..12 actions. Each item specifies `action` ('click'|'move'|'drag'|'scroll'|'type'|'press_key'|'wait'|'wait_for_settle'|'focus_window'|'open_url'|'ui_invoke'|'ui_set_value'|'screenshot') plus that action's parameters.",
          items: {
            type: "object",
            required: ["action"],
            properties: {
              action: {
                type: "string",
                enum: [
                  "click",
                  "move",
                  "drag",
                  "scroll",
                  "type",
                  "press_key",
                  "wait",
                  "wait_for_settle",
                  "focus_window",
                  "open_url",
                  "ui_invoke",
                  "ui_set_value",
                  "screenshot",
                ],
              },
              x: { type: "number" },
              y: { type: "number" },
              fromX: { type: "number" },
              fromY: { type: "number" },
              toX: { type: "number" },
              toY: { type: "number" },
              button: { type: "string", enum: ["left", "right", "middle"] },
              clicks: { type: "number" },
              modifiers: { type: "array", items: { type: "string" } },
              deltaX: { type: "number" },
              deltaY: { type: "number" },
              coordinateSpace: {
                type: "string",
                enum: ["screenshot", "normalized_1000", "screen"],
              },
              text: { type: "string" },
              submit: { type: "boolean" },
              key: { type: "string" },
              durationMs: { type: "number" },
              maxWaitMs: { type: "number" },
              settleMs: { type: "number" },
              minWaitMs: { type: "number" },
              pollIntervalMs: { type: "number" },
              expectTitleChange: { type: "boolean" },
              windowTitle: { type: "string" },
              targetProcess: { type: "string" },
              url: { type: "string" },
              refId: { type: "string" },
              uiAction: {
                type: "string",
                enum: ["auto", "invoke", "toggle", "select", "expand", "collapse", "focus"],
              },
              value: { type: "string" },
              detail: { type: "string", enum: ["fast", "standard", "high"] },
              annotate: { type: "boolean" },
              maxMarks: { type: "number" },
              forceImage: { type: "boolean" },
            },
          },
        },
        stopOnError: {
          type: "boolean",
          description: "Stop executing remaining steps immediately if any step fails or is blocked (default: true).",
        },
        screenshotAfter: {
          type: "boolean",
          description:
            "If true and the last executed step is not already a screenshot, automatically capture a final screenshot after the chain completes.",
        },
        uiSummaryAfter: {
          type: "boolean",
          description:
            "If true and the last executed step is not already ui_tree, appends a compact plain-text UI Automation control summary of the foreground window (zero image payload / zero resource offload, eliminating an extra read_file turn when visuals are not needed).",
        },
        detail: {
          type: "string",
          enum: ["fast", "standard", "high"],
          description: "Default screenshot detail tier for `screenshotAfter` and batch screenshot steps (default: 'standard'; pass 'fast' for lightweight 1024px captures).",
        },
        contactSheet: {
          type: "boolean",
          description:
            "If true (default) and the batch captures 2..4 screenshots, tiles them into a single high-resolution numbered `#1..#4` contact sheet image (`1x2` vertical stack for 2 frames, `2x2` grid for 3..4 frames).",
        },
        annotate: {
          type: "boolean",
          description: "Optional Set-of-Marks (SoM) overlay flag for the automatic `screenshotAfter` capture.",
        },
        maxMarks: {
          type: "number",
          description: "Optional max SoM marks for the automatic `screenshotAfter` capture.",
        },
      },
      additionalProperties: false,
    },
  },
];

const REMOTE_SSH_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "ssh_list_hosts",
    description:
      "List configured Remote SSH hosts (hostId, name, host, port, username, authKind, probe status).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "ssh_list_dir",
    description: "List files and directories on a configured Remote SSH host.",
    inputSchema: {
      type: "object",
      required: ["hostId"],
      properties: {
        hostId: { type: "string", description: "Remote host ID from ssh_list_hosts." },
        remotePath: {
          type: "string",
          description: "Remote directory path to list (default '~').",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ssh_read_file",
    description: "Read text contents of a file on a configured Remote SSH host (up to 128 KB).",
    inputSchema: {
      type: "object",
      required: ["hostId", "filePath"],
      properties: {
        hostId: { type: "string", description: "Remote host ID from ssh_list_hosts." },
        filePath: { type: "string", description: "Remote file path to read." },
        maxBytes: { type: "number", description: "Max bytes to read (default 65536, max 131072)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ssh_exec",
    description:
      "Execute a shell command on a configured Remote SSH host (optionally inside a remote working directory).",
    inputSchema: {
      type: "object",
      required: ["hostId", "command"],
      properties: {
        hostId: { type: "string", description: "Remote host ID from ssh_list_hosts." },
        command: { type: "string", description: "Shell command to run on the remote host." },
        cwd: { type: "string", description: "Optional remote working directory." },
        timeoutMs: {
          type: "number",
          description: "Command timeout in milliseconds (1000..60000, default 20000).",
        },
      },
      additionalProperties: false,
    },
  },
];

function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  const rawToken = match?.[1]?.trim();
  return rawToken || null;
}

function safeTokenEquals(providedToken: string, expectedToken: string): boolean {
  const provided = Buffer.from(providedToken, "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

function readJsonBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_REQUEST_BODY_BYTES) {
        reject(new Error("Request body too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function asNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function asBoolean(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

/**
 * In-process Streamable HTTP MCP server bound strictly to 127.0.0.1 with per-launch
 * Bearer token authentication. Exposes AGY Desktop's right-side Preview WebContentsView
 * to `agy acp` sessions so the LLM can open, navigate, inspect, interact with, and
 * screenshot web pages live inside the desktop workbench.
 */
export interface SessionMcpToolPolicy {
  isWorker: boolean;
  allowedSubagentTools: readonly string[] | null;
  computerUseEnabled: boolean;
  hasSshHosts: boolean;
  /**
   * Whether Plan-and-Execute handoff tools (`orchestrator_exit_plan` / `orchestrator_enter_plan`)
   * should be exposed. Defaults to true when omitted for backward compatibility; desktop sessions
   * running regular single models set this to false to avoid ~400 tokens of unused tool schema.
   */
  orchestratorHandoffEnabled?: boolean;
}

export const MCP_TOOL_SEARCH_NAME = "tool_search";
export const MCP_TOOL_CALL_NAME = "tool_call";

const VISUAL_RENDER_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: VISUAL_RENDER_TOOL_NAME,
    description: [
      "Render a self-contained interactive HTML/CSS/SVG visual card inline directly above your reply across Desktop, Mobile, and LAN WebUI.",
      "Use this proactively for multi-dimensional comparisons, capability/score matrices, trend charts, KPI dashboards, architecture/flow overviews, or visual prototypes. Keep your prose focused on key takeaways—do NOT repeat every table cell or chart value in text.",
      VISUAL_RENDER_LAYOUT_GUIDE,
      VISUAL_RENDER_THEME_GUIDE,
    ].join("\n\n"),
    inputSchema: {
      type: "object",
      // Do NOT declare `toolSummary` in properties/required: `agy acp` 1.5.x automatically
      // injects `toolSummary` into every MCP tool's properties and appends it to `required`.
      // Declaring it here produces duplicate `required` items and fails JSON Schema 2020-12 validation.
      required: ["title"],
      properties: {
        title: {
          type: "string",
          description: "Short display title for the visual card (1-120 characters).",
        },
        html: {
          type: "string",
          description:
            "Self-contained HTML/CSS/SVG markup to render inline (provide either `html` or `path`).",
        },
        path: {
          type: "string",
          description:
            "Absolute path to a local `.html`/`.htm` file inside the session workspace or temp directory (alternative to `html`).",
        },
        height: {
          type: "number",
          description: `Suggested initial iframe height in pixels (${VISUAL_RENDER_MIN_HEIGHT}-${VISUAL_RENDER_MAX_HEIGHT}, default ${VISUAL_RENDER_DEFAULT_HEIGHT}); auto-resizes to fit content.`,
        },
      },
      additionalProperties: false,
    },
  },
];

export const ORCHESTRATOR_EXIT_PLAN_TOOL_NAME = "orchestrator_exit_plan";
export const ORCHESTRATOR_ENTER_PLAN_TOOL_NAME = "orchestrator_enter_plan";

const ORCHESTRATOR_HANDOFF_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
    description:
      "Hand off from the read-only Planner phase to the Executor model inside [PLAN-EXECUTE PROTOCOL]. Call this ONLY when you are ready with a concrete implementation plan (files, symbols, exact steps, verification commands, and Re-plan if conditions). Do not call other tools afterwards in this phase.",
    inputSchema: {
      type: "object",
      required: ["plan"],
      properties: {
        plan: {
          type: "string",
          description:
            "Complete step-by-step execution plan for the Executor model (target files, symbols, concrete edits, verification commands, edge cases, and a short 'Re-plan if:' section).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
    description:
      "Hand control back to the Planner model inside [PLAN-EXECUTE PROTOCOL] when an execution step or check fails twice, codebase assumptions differ from the plan, an unmade design choice arises, or [plan review due] triggers.",
    inputSchema: {
      type: "object",
      required: ["reason"],
      properties: {
        reason: {
          type: "string",
          description:
            "Concise handback report: completed steps, verification outputs, repeated errors or mismatched assumptions, and remaining steps.",
        },
      },
      additionalProperties: false,
    },
  },
];

const CORE_MCP_TOOL_NAMES = new Set<string>([
  "delegate_task",
  "browser_open",
  VISUAL_RENDER_TOOL_NAME,
  ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
  ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
]);

const DEFERRED_PROXY_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: MCP_TOOL_SEARCH_NAME,
    description:
      "Search additional AGY Desktop built-in tools (browser inspect/interact, task/session orchestration, Computer Use, Remote SSH) by keyword to view schemas before calling via tool_call. Omit query to list all deferred tools.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Optional keywords (e.g. 'browser snapshot', 'session_list', 'task_status', 'ssh', 'computer'). Omit to list all.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: MCP_TOOL_CALL_NAME,
    description:
      "Invoke a deferred AGY Desktop built-in tool discovered via tool_search (e.g. browser_snapshot, browser_click, session_list, session_read, task_status, ssh_exec, computer_screenshot).",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Exact deferred tool name returned by tool_search.",
        },
        arguments: {
          type: "object",
          description: "JSON arguments object matching the target tool's inputSchema.",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
];

/**
 * Computes which built-in MCP tool groups should be exposed to a given desktop session.
 * Trimming irrelevant tool schemas (e.g. omitting 12 browser + 9 orchestration + 5 computer + 4 SSH
 * tools from read-only subagents, or omitting Computer Use / SSH when unconfigured) reduces prompt
 * token bloat and speeds up TTFT on every model turn.
 *
 * When `deferSecondaryTools` is enabled (T3 Code `deferMcpTools: "proxy"` pattern), low-frequency
 * tools are folded behind `tool_search` + `tool_call`, cutting per-turn tool schema size by ~65-70%
 * while keeping every authorized tool callable on demand.
 */
function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = canonicalizeJsonValue(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Sorts MCP tool definitions by name and recursively sorts JSON Schema keys so serialized
 * tool-list prefixes stay byte-identical across sessions to maximize LLM KV / prompt cache hits.
 */
export function canonicalizeMcpTools(tools: readonly McpToolDefinition[]): McpToolDefinition[] {
  return [...tools]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: canonicalizeJsonValue(tool.inputSchema) as Record<string, unknown>,
    }));
}

export function selectMcpToolsForSession(input: {
  hasSessionOrchestration: boolean;
  hasComputerUse: boolean;
  hasRemoteSsh: boolean;
  hasVisualRender?: boolean;
  hasOrchestratorHandoff?: boolean;
  policy: SessionMcpToolPolicy | null;
  deferSecondaryTools?: boolean;
}): {
  includeBrowser: boolean;
  includeOrchestration: boolean;
  includeComputerUse: boolean;
  includeRemoteSsh: boolean;
  includeVisualRender: boolean;
  includeOrchestratorHandoff: boolean;
  tools: McpToolDefinition[];
  deferredTools: McpToolDefinition[];
  allTools: McpToolDefinition[];
} {
  const {
    hasSessionOrchestration,
    hasComputerUse,
    hasRemoteSsh,
    hasVisualRender,
    hasOrchestratorHandoff,
    policy,
    deferSecondaryTools,
  } = input;
  const allowSet =
    policy?.allowedSubagentTools && policy.allowedSubagentTools.length > 0
      ? new Set(policy.allowedSubagentTools.map((t) => t.trim().toLowerCase()))
      : null;

  const includeBrowser =
    !policy?.isWorker || !allowSet || allowSet.has("browserpreview") || allowSet.has("mcp");

  const includeVisualRender =
    Boolean(hasVisualRender) &&
    (!policy?.isWorker ||
      !allowSet ||
      allowSet.has("browserpreview") ||
      allowSet.has("mcp") ||
      allowSet.has(VISUAL_RENDER_TOOL_NAME));

  const includeOrchestration = hasSessionOrchestration && !policy?.isWorker;
  const includeOrchestratorHandoff =
    Boolean(hasOrchestratorHandoff) &&
    !policy?.isWorker &&
    policy?.orchestratorHandoffEnabled !== false;

  const includeComputerUse =
    hasComputerUse && (policy ? policy.computerUseEnabled && !policy.isWorker : true);

  const includeRemoteSsh =
    hasRemoteSsh &&
    (policy
      ? policy.hasSshHosts &&
        (!policy.isWorker || !allowSet || allowSet.has("bash") || allowSet.has("mcp"))
      : true);

  const allTools: McpToolDefinition[] = [
    ...(includeBrowser ? BROWSER_MCP_TOOLS : []),
    ...(includeVisualRender ? VISUAL_RENDER_MCP_TOOLS : []),
    ...(includeOrchestration ? SESSION_ORCHESTRATION_MCP_TOOLS : []),
    ...(includeOrchestratorHandoff ? ORCHESTRATOR_HANDOFF_MCP_TOOLS : []),
    ...(includeComputerUse ? COMPUTER_USE_MCP_TOOLS : []),
    ...(includeRemoteSsh ? REMOTE_SSH_MCP_TOOLS : []),
  ];

  if (!deferSecondaryTools) {
    const canonicalAll = canonicalizeMcpTools(allTools);
    return {
      includeBrowser,
      includeOrchestration,
      includeComputerUse,
      includeRemoteSsh,
      includeVisualRender,
      includeOrchestratorHandoff,
      tools: canonicalAll,
      deferredTools: [],
      allTools: canonicalAll,
    };
  }

  const coreTools: McpToolDefinition[] = [];
  const deferredTools: McpToolDefinition[] = [];
  for (const tool of allTools) {
    if (CORE_MCP_TOOL_NAMES.has(tool.name)) {
      coreTools.push(tool);
    } else {
      deferredTools.push(tool);
    }
  }

  const canonicalDeferred = canonicalizeMcpTools(deferredTools);
  const canonicalAll = canonicalizeMcpTools(allTools);
  const tools = canonicalizeMcpTools(
    canonicalDeferred.length > 0 ? [...coreTools, ...DEFERRED_PROXY_MCP_TOOLS] : [...coreTools],
  );

  return {
    includeBrowser,
    includeOrchestration,
    includeComputerUse,
    includeRemoteSsh,
    includeVisualRender,
    includeOrchestratorHandoff,
    tools,
    deferredTools: canonicalDeferred,
    allTools: canonicalAll,
  };
}

const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const MCP_PROTOCOL_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function validateMcpHttpSecurityHeaders(
  headers: http.IncomingHttpHeaders,
  boundPort: number | null,
): { ok: true; protocolVersion?: string } | { ok: false; status: number; message: string } {
  // MCP Streamable HTTP 2025/2026 spec: MUST validate Origin header and reject untrusted origins
  // with HTTP 403 Forbidden to prevent DNS rebinding and cross-origin browser attacks.
  // Non-browser ACP CLI/Node clients do not send a browser Origin header.
  const originHeader = headers.origin;
  if (typeof originHeader === "string" && originHeader.trim().length > 0) {
    return {
      ok: false,
      status: 403,
      message: "Forbidden: cross-origin browser requests are rejected by local MCP server",
    };
  }

  // Validate Host header against loopback host + bound port (DNS rebinding protection).
  const hostHeader = headers.host;
  if (typeof hostHeader === "string" && hostHeader.trim().length > 0) {
    const rawHost = hostHeader.trim().toLowerCase();
    let hostname = rawHost;
    let portStr = "";
    if (rawHost.startsWith("[")) {
      const endBracket = rawHost.indexOf("]");
      if (endBracket < 0) {
        return { ok: false, status: 403, message: "Forbidden: invalid Host header" };
      }
      hostname = rawHost.slice(0, endBracket + 1);
      const rest = rawHost.slice(endBracket + 1);
      if (rest.length > 0) {
        if (!rest.startsWith(":")) {
          return { ok: false, status: 403, message: "Forbidden: invalid Host header" };
        }
        portStr = rest.slice(1);
        if (!/^\d+$/.test(portStr)) {
          return { ok: false, status: 403, message: "Forbidden: invalid Host port" };
        }
      }
    } else {
      const colonIdx = rawHost.lastIndexOf(":");
      if (colonIdx >= 0) {
        hostname = rawHost.slice(0, colonIdx);
        portStr = rawHost.slice(colonIdx + 1);
        if (!/^\d+$/.test(portStr)) {
          return { ok: false, status: 403, message: "Forbidden: invalid Host port" };
        }
      }
    }
    if (!ALLOWED_LOOPBACK_HOSTS.has(hostname)) {
      return { ok: false, status: 403, message: "Forbidden: invalid Host header" };
    }
    if (portStr) {
      if (!/^\d+$/.test(portStr)) {
        return { ok: false, status: 403, message: "Forbidden: invalid Host port" };
      }
      if (boundPort !== null && Number(portStr) !== boundPort) {
        return { ok: false, status: 403, message: "Forbidden: mismatched Host port" };
      }
    }
  }

  const rawProtocolVersion = headers["mcp-protocol-version"];
  if (typeof rawProtocolVersion === "string" && rawProtocolVersion.trim().length > 0) {
    const trimmed = rawProtocolVersion.trim();
    if (!MCP_PROTOCOL_VERSION_PATTERN.test(trimmed)) {
      return { ok: false, status: 400, message: "Invalid MCP-Protocol-Version header" };
    }
    return { ok: true, protocolVersion: trimmed };
  }

  return { ok: true };
}

export class BuiltInBrowserMcpServer {
  private readonly browser: PreviewBrowserController;
  private readonly screenshotsDir?: string;
  private readonly deferSecondaryTools: boolean;
  private readonly onRevealPreview?: () => void;
  private readonly logger?: DiagnosticsLogger;
  private readonly token = crypto.randomBytes(32).toString("hex");
  private readonly sessionTokens = new McpSessionTokenRegistry();
  private sessionOrchestration: SessionOrchestrationMcpService | null;
  private computerUse: ComputerUseService | null;
  private remoteSsh: RemoteSshService | null;
  private visualRenderStore: VisualRenderStore | null;
  private sessionAllowedRootsResolver:
    | ((sessionId: string | null) => Promise<string[]> | string[])
    | null = null;
  private onVisualRendered:
    | ((event: {
        sessionId: string;
        visualRender: { visualId: string; title: string; height: number };
      }) => void)
    | null = null;
  private sessionToolPolicyResolver:
    | ((sessionId: string | null) => Promise<SessionMcpToolPolicy | null>)
    | null = null;
  private prewarmFallbackSessionResolver:
    | ((prewarmSessionId: string) => Promise<string | null> | string | null)
    | null = null;
  private orchestratorHandoffHandler:
    | ((input: {
        sessionId: string;
        type: "exit_plan" | "enter_plan";
        payload: string;
      }) => { ok: boolean; message: string })
    | null = null;
  private server: http.Server | null = null;
  private port: number | null = null;
  private readonly screenshotWindow = new ScreenshotHistoryWindow();

  constructor(options: {
    browser: PreviewBrowserController;
    screenshotsDir?: string;
    deferSecondaryTools?: boolean;
    sessionOrchestration?: SessionOrchestrationMcpService | null;
    computerUse?: ComputerUseService | null;
    remoteSsh?: RemoteSshService | null;
    visualRenderStore?: VisualRenderStore | null;
    resolveSessionAllowedRoots?:
      | ((sessionId: string | null) => Promise<string[]> | string[])
      | null;
    resolveSessionToolPolicy?:
      | ((sessionId: string | null) => Promise<SessionMcpToolPolicy | null>)
      | null;
    resolvePrewarmFallbackSession?:
      | ((prewarmSessionId: string) => Promise<string | null> | string | null)
      | null;
    onRevealPreview?: () => void;
    logger?: DiagnosticsLogger;
  }) {
    this.browser = options.browser;
    this.screenshotsDir = options.screenshotsDir;
    this.deferSecondaryTools = Boolean(options.deferSecondaryTools);
    this.sessionOrchestration = options.sessionOrchestration ?? null;
    this.computerUse = options.computerUse ?? null;
    this.remoteSsh = options.remoteSsh ?? null;
    this.visualRenderStore = options.visualRenderStore ?? null;
    this.sessionAllowedRootsResolver = options.resolveSessionAllowedRoots ?? null;
    this.sessionToolPolicyResolver = options.resolveSessionToolPolicy ?? null;
    this.prewarmFallbackSessionResolver = options.resolvePrewarmFallbackSession ?? null;
    this.onRevealPreview = options.onRevealPreview;
    this.logger = options.logger;
  }

  setVisualRenderStore(store: VisualRenderStore | null): void {
    this.visualRenderStore = store;
  }

  setSessionAllowedRootsResolver(
    resolver: ((sessionId: string | null) => Promise<string[]> | string[]) | null,
  ): void {
    this.sessionAllowedRootsResolver = resolver;
  }

  setOnVisualRendered(
    callback:
      | ((event: {
          sessionId: string;
          visualRender: { visualId: string; title: string; height: number };
        }) => void)
      | null,
  ): void {
    this.onVisualRendered = callback;
  }

  setSessionToolPolicyResolver(
    resolver: ((sessionId: string | null) => Promise<SessionMcpToolPolicy | null>) | null,
  ): void {
    this.sessionToolPolicyResolver = resolver;
  }

  setPrewarmFallbackSessionResolver(
    resolver: ((prewarmSessionId: string) => Promise<string | null> | string | null) | null,
  ): void {
    this.prewarmFallbackSessionResolver = resolver;
  }

  setOnOrchestratorHandoff(
    handler:
      | ((input: {
          sessionId: string;
          type: "exit_plan" | "enter_plan";
          payload: string;
        }) => { ok: boolean; message: string })
      | null,
  ): void {
    this.orchestratorHandoffHandler = handler;
  }

  setSessionOrchestration(service: SessionOrchestrationMcpService | null): void {
    this.sessionOrchestration = service;
  }

  setComputerUse(service: ComputerUseService | null): void {
    this.computerUse = service;
  }

  setRemoteSsh(service: RemoteSshService | null): void {
    this.remoteSsh = service;
  }

  revokeSessionToken(sessionId: string): void {
    this.sessionTokens.revokeSession(sessionId);
    this.screenshotWindow.clearSession(sessionId);
  }

  rebindSessionToken(fromSessionId: string, toSessionId: string): boolean {
    this.screenshotWindow.rebindSession(fromSessionId, toSessionId);
    return this.sessionTokens.rebindSession(fromSessionId, toSessionId);
  }

  private persistScreenshot(dataBase64: string, mimeType = "image/png"): string | null {
    if (!this.screenshotsDir) return null;
    try {
      fs.mkdirSync(this.screenshotsDir, { recursive: true });
      const ext = mimeType === "image/jpeg" ? "jpg" : "png";
      const fileName = `screenshot-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.${ext}`;
      const fullPath = path.join(this.screenshotsDir, fileName);
      fs.writeFileSync(fullPath, Buffer.from(dataBase64, "base64"));

      // Prune oldest screenshots to avoid unbounded disk growth
      const entries = fs
        .readdirSync(this.screenshotsDir)
        .filter((f) => f.startsWith("screenshot-") && (f.endsWith(".png") || f.endsWith(".jpg")))
        .sort();
      if (entries.length > MAX_SAVED_SCREENSHOTS) {
        for (const stale of entries.slice(0, entries.length - MAX_SAVED_SCREENSHOTS)) {
          fs.rmSync(path.join(this.screenshotsDir, stale), { force: true });
        }
      }
      return fullPath.replace(/\\/g, "/");
    } catch {
      return null;
    }
  }

  getPort(): number | null {
    return this.port;
  }

  getUrl(): string | null {
    return this.port ? `http://127.0.0.1:${this.port}/mcp` : null;
  }

  getToken(): string {
    return this.token;
  }

  getAcpMcpServerInput(sessionId?: string): AcpMcpServerInput | null {
    const url = this.getUrl();
    if (!url) return null;
    const bearer = sessionId ? this.sessionTokens.issueForSession(sessionId) : this.token;
    return {
      name: BUILT_IN_BROWSER_MCP_NAME,
      transport: "http",
      url,
      headers: {
        Authorization: `Bearer ${bearer}`,
      },
      enabled: true,
    };
  }

  async start(): Promise<{ port: number; url: string }> {
    if (this.server && this.port) {
      return { port: this.port, url: `http://127.0.0.1:${this.port}/mcp` };
    }

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    // Allow long-running blocking MCP calls (e.g. delegate_task waiting on child subagents)
    // without Node's default 5-minute requestTimeout prematurely dropping local connections.
    server.requestTimeout = 0;

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Failed to bind built-in browser MCP server on 127.0.0.1");
    }

    this.server = server;
    this.port = address.port;
    const url = `http://127.0.0.1:${address.port}/mcp`;
    this.logger?.log("main", "info", `Built-in Browser MCP server listening on ${url}`);
    return { port: address.port, url };
  }

  private auditRecorder:
    | ((input: {
        category: string;
        action: string;
        sessionId?: string | null;
        summary: string;
        detail?: Record<string, unknown>;
        severity?: "info" | "warn" | "error";
      }) => void)
    | null = null;

  setAuditRecorder(
    recorder:
      | ((input: {
          category: string;
          action: string;
          sessionId?: string | null;
          summary: string;
          detail?: Record<string, unknown>;
          severity?: "info" | "warn" | "error";
        }) => void)
      | null,
  ): void {
    this.auditRecorder = recorder;
  }

  async stop(): Promise<void> {
    this.sessionTokens.clear();
    const srv = this.server;
    this.server = null;
    this.port = null;
    if (!srv) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), 1_500);
      timer.unref?.();
      try {
        (srv as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      } catch {
        // ignore
      }
      srv.close(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private sendJson(
    res: http.ServerResponse,
    statusCode: number,
    body: unknown,
    protocolVersion?: string,
  ): void {
    if (res.writableEnded || res.destroyed) return;
    const payload = JSON.stringify(body);
    const headers: Record<string, string | number> = {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(payload),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (protocolVersion) {
      headers["MCP-Protocol-Version"] = protocolVersion;
    }
    res.writeHead(statusCode, headers);
    res.end(payload);
  }

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname !== "/mcp") {
      this.sendJson(res, 404, { error: "Not found" });
      return;
    }

    const headerCheck = validateMcpHttpSecurityHeaders(req.headers, this.port);
    if (!headerCheck.ok) {
      this.sendJson(res, headerCheck.status, { error: headerCheck.message });
      return;
    }
    const responseProtocolVersion = headerCheck.protocolVersion ?? "2025-03-26";

    const rawToken = extractBearerToken(req.headers.authorization);
    if (!rawToken) {
      this.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    let boundSessionId = this.sessionTokens.resolveSessionId(rawToken);
    const isDefaultToken = boundSessionId === null && safeTokenEquals(rawToken, this.token);
    if (boundSessionId === null && !isDefaultToken) {
      this.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    // In shared single-process `agy acp` multiplexing, an unclaimed `prewarm:*` placeholder
    // token can occasionally remain attached to the default `agy-browser` MCP alias. Safely
    // resolve it to the unambiguous active non-worker parent session when available.
    if (boundSessionId?.startsWith("prewarm:") && this.prewarmFallbackSessionResolver) {
      try {
        const resolved = await this.prewarmFallbackSessionResolver(boundSessionId);
        if (resolved && !resolved.startsWith("prewarm:")) {
          this.logger?.log(
            "main",
            "warn",
            `Remapped unclaimed MCP prewarm credential (${boundSessionId}) to active session ${resolved}`,
          );
          boundSessionId = resolved;
        }
      } catch {
        // Keep original placeholder ID if fallback lookup fails
      }
    }

    if (req.method === "GET") {
      res.writeHead(405, { Allow: "POST, DELETE" });
      res.end();
      return;
    }

    if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST, DELETE" });
      res.end();
      return;
    }

    let parsed: JsonRpcRequest;
    try {
      const raw = await readJsonBody(req);
      const decoded = JSON.parse(raw) as unknown;
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
        this.sendJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid Request" },
        });
        return;
      }
      parsed = decoded as JsonRpcRequest;
    } catch {
      this.sendJson(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }

    const id = parsed.id;
    const isNotification = !Object.hasOwn(parsed, "id") || id === undefined;
    const method = typeof parsed.method === "string" ? parsed.method : "";

    if (isNotification) {
      res.writeHead(202);
      res.end();
      return;
    }

    if (id === null || (typeof id !== "string" && typeof id !== "number")) {
      this.sendJson(res, 200, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request id" },
      });
      return;
    }

    if (method === "tools/call" && boundSessionId?.startsWith("prewarm:")) {
      this.auditRecorder?.({
        category: "security",
        action: "mcp.prewarm_tool_denied",
        sessionId: boundSessionId,
        summary: `Rejected MCP tools/call from unbound prewarm session (${boundSessionId})`,
        detail: {
          tool: typeof parsed.params?.name === "string" ? parsed.params.name : "",
        },
        severity: "warn",
      });
      this.sendJson(
        res,
        403,
        {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32003,
            message: "Forbidden: unbound prewarm session cannot execute tools/call",
          },
        },
        responseProtocolVersion,
      );
      return;
    }

    const abortController = new AbortController();
    const onResponseClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.once("close", onResponseClose);

    try {
      const result = await this.dispatchJsonRpc(
        method,
        parsed.params ?? {},
        boundSessionId,
        abortController.signal,
      );
      this.sendJson(res, 200, { jsonrpc: "2.0", id, result }, responseProtocolVersion);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const code =
        err instanceof Error && (err as Error & { rpcCode?: number }).rpcCode
          ? (err as Error & { rpcCode?: number }).rpcCode
          : -32603;
      this.sendJson(res, 200, {
        jsonrpc: "2.0",
        id,
        error: { code, message },
      });
    } finally {
      res.off("close", onResponseClose);
    }
  }

  private async dispatchJsonRpc(
    method: string,
    params: Record<string, unknown>,
    callerSessionId: string | null,
    signal?: AbortSignal,
  ): Promise<unknown> {
    switch (method) {
      case "server/discover":
      case "ping":
        return {};
      case "initialize": {
        const clientVersion = asString(params.protocolVersion)?.trim();
        const policy = this.sessionToolPolicyResolver
          ? await this.sessionToolPolicyResolver(callerSessionId).catch(() => null)
          : null;
        const selected = selectMcpToolsForSession({
          hasSessionOrchestration: Boolean(this.sessionOrchestration),
          hasComputerUse: Boolean(this.computerUse),
          hasRemoteSsh: Boolean(this.remoteSsh),
          hasVisualRender: Boolean(this.visualRenderStore),
          hasOrchestratorHandoff: Boolean(this.orchestratorHandoffHandler),
          policy,
          deferSecondaryTools: this.deferSecondaryTools,
        });
        const parts: string[] = [];
        if (selected.includeBrowser) {
          parts.push(
            "AGY Desktop built-in interactive browser (right-side Preview panel). Use browser_open / browser_snapshot / browser_screenshot directly, or browser_navigate / browser_click / browser_type / browser_press / browser_scroll via tool_call.",
          );
        }
        if (selected.includeVisualRender) {
          parts.push(
            "Inline Visual Replies are enabled: use html_render({ title, html, height }) to render rich self-contained HTML/CSS/SVG charts, scorecards, and diagrams directly above your reply across Desktop, Mobile, and LAN WebUI (use :root theme variables, no vh/hardcoded colors).",
          );
        }
        if (selected.includeOrchestration) {
          parts.push(
            "Cross-session orchestration is enabled: use delegate_task/task_status/task_cancel to run child subagent sessions (for 2+ parallel subtasks, ALWAYS pass them together in ONE delegate_task({ tasks: [...] }) call so all child subagents start concurrently in true parallel and block together until all settle) and session_list/session_read/session_send (plus session_wait/session_launch/session_interrupt via tool_call) to inspect and coordinate other desktop sessions.",
          );
        }
        if (selected.includeOrchestratorHandoff) {
          parts.push(
            "Two-phase Plan-and-Execute handoff tools (`orchestrator_exit_plan`, `orchestrator_enter_plan`) are available ONLY when a turn includes a `[PLAN-EXECUTE PROTOCOL]` or `[PLAN REVIEW]` directive.",
          );
        }
        if (selected.includeComputerUse) {
          parts.push(
            "Guarded Computer Use tools (computer_status/computer_list_sources/computer_get_active_window/computer_ui_tree/computer_ui_invoke/computer_ui_set_value/computer_screenshot/computer_batch/computer_click/computer_move/computer_drag/computer_scroll/computer_type/computer_press_key/computer_wait/computer_open_url/computer_focus_window) are available when enabled with an active user lease. Prefer pointerless Windows UI Automation (computer_ui_tree -> computer_ui_invoke / computer_ui_set_value) first so the user's physical mouse cursor is never hijacked; use computer_batch to chain 2+ deterministic steps (e.g. click -> type -> wait -> screenshot) in one turn for 3x-5x faster execution.",
          );
        }
        if (selected.includeRemoteSsh) {
          parts.push(
            "Remote SSH workspace tools (ssh_list_hosts/ssh_list_dir/ssh_read_file/ssh_exec) are available for configured SSH hosts.",
          );
        }
        if (selected.deferredTools.length > 0) {
          parts.push(
            `Additional deferred desktop tools (${selected.deferredTools.map((t) => t.name).join(", ")}) can be inspected with tool_search and invoked via tool_call.`,
          );
        }
        return {
          protocolVersion: clientVersion || "2025-03-26",
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: BUILT_IN_BROWSER_MCP_NAME,
            version: MCP_SERVER_VERSION,
          },
          instructions:
            parts.join(" ") ||
            "AGY Desktop built-in MCP server (no optional desktop tools enabled for this scoped subagent session).",
        };
      }
      case "tools/list": {
        const policy = this.sessionToolPolicyResolver
          ? await this.sessionToolPolicyResolver(callerSessionId).catch(() => null)
          : null;
        const selected = selectMcpToolsForSession({
          hasSessionOrchestration: Boolean(this.sessionOrchestration),
          hasComputerUse: Boolean(this.computerUse),
          hasRemoteSsh: Boolean(this.remoteSsh),
          hasVisualRender: Boolean(this.visualRenderStore),
          hasOrchestratorHandoff: Boolean(this.orchestratorHandoffHandler),
          policy,
          deferSecondaryTools: this.deferSecondaryTools,
        });
        return {
          tools: selected.tools,
        };
      }
      case "tools/call": {
        const name = asString(params.name) ?? "";
        const args =
          params.arguments && typeof params.arguments === "object"
            ? (params.arguments as Record<string, unknown>)
            : {};
        if (name === MCP_TOOL_SEARCH_NAME) {
          return await this.handleDeferredToolSearch(args, callerSessionId);
        }
        if (name === MCP_TOOL_CALL_NAME) {
          return await this.handleDeferredToolCall(args, callerSessionId, signal);
        }
        return await this.dispatchConcreteToolCall(name, args, callerSessionId, signal);
      }
      default: {
        const err = new Error(`Method not found: ${method}`) as Error & { rpcCode?: number };
        err.rpcCode = -32601;
        throw err;
      }
    }
  }

  private async dispatchConcreteToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null,
    signal?: AbortSignal,
    preAuthorized = false,
  ): Promise<unknown> {
    if (!preAuthorized) {
      let policy: SessionMcpToolPolicy | null = null;
      if (this.sessionToolPolicyResolver) {
        try {
          policy = await this.sessionToolPolicyResolver(callerSessionId);
        } catch (err) {
          this.auditRecorder?.({
            category: "security",
            action: "mcp.tool_denied",
            sessionId: callerSessionId,
            summary: `Blocked MCP tool call "${name}" due to policy resolution failure`,
            detail: {
              tool: name,
              error: err instanceof Error ? err.message : String(err),
            },
            severity: "warn",
          });
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Tool "${name}" denied: failed to evaluate session tool policy.`,
              },
            ],
          };
        }
      }
      const selected = selectMcpToolsForSession({
        hasSessionOrchestration: Boolean(this.sessionOrchestration),
        hasComputerUse: Boolean(this.computerUse),
        hasRemoteSsh: Boolean(this.remoteSsh),
        hasVisualRender: Boolean(this.visualRenderStore),
        hasOrchestratorHandoff: Boolean(this.orchestratorHandoffHandler),
        policy,
        deferSecondaryTools: this.deferSecondaryTools,
      });
      if (!selected.allTools.some((t) => t.name === name)) {
        this.auditRecorder?.({
          category: "security",
          action: "mcp.tool_denied",
          sessionId: callerSessionId,
          summary: `Blocked unauthorized MCP tool call "${name}"`,
          detail: { tool: name, isWorker: policy?.isWorker ?? false },
          severity: "warn",
        });
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Tool "${name}" is not available or not permitted for this session.`,
            },
          ],
        };
      }
    }

    let result: unknown;
    if (this.visualRenderStore && name === VISUAL_RENDER_TOOL_NAME) {
      result = await this.handleVisualRenderToolCall(args, callerSessionId);
    } else if (
      this.orchestratorHandoffHandler &&
      (name === ORCHESTRATOR_EXIT_PLAN_TOOL_NAME || name === ORCHESTRATOR_ENTER_PLAN_TOOL_NAME)
    ) {
      result = this.handleOrchestratorHandoffToolCall(name, args, callerSessionId);
    } else if (this.sessionOrchestration?.isOrchestrationTool(name)) {
      result = await this.sessionOrchestration.handleToolCall(name, args, callerSessionId, signal);
    } else if (this.computerUse && name.startsWith("computer_")) {
      result = await this.handleComputerUseToolCall(name, args, callerSessionId);
    } else if (this.remoteSsh && name.startsWith("ssh_")) {
      result = await this.handleRemoteSshToolCall(name, args, callerSessionId);
    } else {
      result = await this.handleToolCall(name, args, callerSessionId);
    }
    return compactMcpToolResult(result);
  }

  private handleOrchestratorHandoffToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null,
  ): { content: Array<{ type: "text"; text: string }>; isError?: boolean } {
    if (!this.orchestratorHandoffHandler) {
      return {
        isError: true,
        content: [{ type: "text", text: "Orchestrator handoff handler is unavailable." }],
      };
    }
    if (!callerSessionId) {
      return {
        isError: true,
        content: [{ type: "text", text: "Missing active session context for orchestrator handoff." }],
      };
    }
    const isExitPlan = name === ORCHESTRATOR_EXIT_PLAN_TOOL_NAME;
    const payload = (isExitPlan ? asString(args.plan) : asString(args.reason))?.trim() ?? "";
    if (!payload) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Error: '${isExitPlan ? "plan" : "reason"}' must be a non-empty string.`,
          },
        ],
      };
    }
    const res = this.orchestratorHandoffHandler({
      sessionId: callerSessionId,
      type: isExitPlan ? "exit_plan" : "enter_plan",
      payload,
    });
    return {
      ...(res.ok ? {} : { isError: true }),
      content: [{ type: "text", text: res.message }],
    };
  }

  private async handleVisualRenderToolCall(
    args: Record<string, unknown>,
    callerSessionId: string | null,
  ): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
    const store = this.visualRenderStore;
    if (!store) {
      return {
        isError: true,
        content: [{ type: "text", text: "Visual render store is unavailable." }],
      };
    }
    try {
      const title = (asString(args.title) ?? "").trim();
      if (!title) {
        return {
          isError: true,
          content: [{ type: "text", text: "Error: 'title' is required." }],
        };
      }
      const html = asString(args.html);
      const filePath = asString(args.path);
      const height = asNumber(args.height);

      const resolvedRoots = this.sessionAllowedRootsResolver
        ? await Promise.resolve(this.sessionAllowedRootsResolver(callerSessionId)).catch(() => [])
        : [];
      const allowedRoots = [...resolvedRoots, os.tmpdir()];
      const saved = store.saveVisualRender({
        title,
        html,
        path: filePath,
        height,
        allowedRoots,
      });

      const visualRender = {
        visualId: saved.visualId,
        title: saved.title,
        height: saved.height,
      };
      if (callerSessionId) {
        try {
          this.onVisualRendered?.({ sessionId: callerSessionId, visualRender });
        } catch {
          // Non-fatal visual render notification hook
        }
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              visualRender,
              inlinedImages: saved.inlinedImages,
              message:
                "Rendered inline visual above your reply. Do not restate all chart data in prose.",
            }),
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger?.log("main", "warn", `Built-in MCP html_render failed: ${message}`);
      return {
        isError: true,
        content: [{ type: "text", text: `html_render error: ${message}` }],
      };
    }
  }

  private async handleDeferredToolSearch(
    args: Record<string, unknown>,
    callerSessionId: string | null,
  ): Promise<{ content: Array<{ type: "text"; text: string }> }> {
    const policy = this.sessionToolPolicyResolver
      ? await this.sessionToolPolicyResolver(callerSessionId).catch(() => null)
      : null;
    const selected = selectMcpToolsForSession({
      hasSessionOrchestration: Boolean(this.sessionOrchestration),
      hasComputerUse: Boolean(this.computerUse),
      hasRemoteSsh: Boolean(this.remoteSsh),
      hasVisualRender: Boolean(this.visualRenderStore),
      hasOrchestratorHandoff: Boolean(this.orchestratorHandoffHandler),
      policy,
      deferSecondaryTools: true,
    });
    const rawQuery = (asString(args.query) ?? "").trim().toLowerCase();
    const tokens = rawQuery.split(/\s+/).filter(Boolean);
    const pool =
      tokens.length === 0
        ? selected.deferredTools
        : selected.allTools.filter(
            (t) => t.name !== MCP_TOOL_SEARCH_NAME && t.name !== MCP_TOOL_CALL_NAME,
          );
    const matches =
      tokens.length === 0
        ? pool
        : pool.filter((t) => {
            const hay = `${t.name} ${t.description}`.toLowerCase();
            return tokens.every((tok) => hay.includes(tok));
          });
    const payload =
      tokens.length === 0
        ? matches.map((t) => ({ name: t.name, description: t.description }))
        : matches.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          }));
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ count: payload.length, tools: payload }, null, 2),
        },
      ],
    };
  }

  private async handleDeferredToolCall(
    args: Record<string, unknown>,
    callerSessionId: string | null,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const targetName = (asString(args.name) ?? "").trim();
    if (!targetName || targetName === MCP_TOOL_CALL_NAME || targetName === MCP_TOOL_SEARCH_NAME) {
      return {
        isError: true,
        content: [{ type: "text", text: `Invalid deferred tool name: "${targetName}"` }],
      };
    }
    let policy: SessionMcpToolPolicy | null = null;
    if (this.sessionToolPolicyResolver) {
      try {
        policy = await this.sessionToolPolicyResolver(callerSessionId);
      } catch (err) {
        this.auditRecorder?.({
          category: "security",
          action: "mcp.tool_denied",
          sessionId: callerSessionId,
          summary: `Blocked deferred MCP tool call "${targetName}" due to policy resolution failure`,
          detail: {
            tool: targetName,
            deferred: true,
            error: err instanceof Error ? err.message : String(err),
          },
          severity: "warn",
        });
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Tool "${targetName}" denied: failed to evaluate session tool policy.`,
            },
          ],
        };
      }
    }
    const selected = selectMcpToolsForSession({
      hasSessionOrchestration: Boolean(this.sessionOrchestration),
      hasComputerUse: Boolean(this.computerUse),
      hasRemoteSsh: Boolean(this.remoteSsh),
      hasVisualRender: Boolean(this.visualRenderStore),
      hasOrchestratorHandoff: Boolean(this.orchestratorHandoffHandler),
      policy,
      deferSecondaryTools: this.deferSecondaryTools,
    });
    const allowed = selected.allTools.some((t) => t.name === targetName);
    if (!allowed) {
      this.auditRecorder?.({
        category: "security",
        action: "mcp.tool_denied",
        sessionId: callerSessionId,
        summary: `Blocked unauthorized deferred MCP tool call "${targetName}"`,
        detail: { tool: targetName, deferred: true, isWorker: policy?.isWorker ?? false },
        severity: "warn",
      });
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Tool "${targetName}" is not available or not permitted for this session.`,
          },
        ],
      };
    }
    const targetArgs =
      args.arguments && typeof args.arguments === "object" && !Array.isArray(args.arguments)
        ? (args.arguments as Record<string, unknown>)
        : {};
    return await this.dispatchConcreteToolCall(
      targetName,
      targetArgs,
      callerSessionId,
      signal,
      true,
    );
  }

  private async revealAndWaitIfNeeded(): Promise<void> {
    this.onRevealPreview?.();
    await this.browser.waitForAttachment(700).catch(() => false);
  }

  private async handleComputerUseToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null,
  ): Promise<{
    content: Array<
      { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
    >;
    isError?: boolean;
  }> {
    const cu = this.computerUse;
    if (!cu) {
      return {
        content: [{ type: "text", text: "Computer Use service unavailable." }],
        isError: true,
      };
    }
    try {
      const parseCoordSpace = (): "screenshot" | "normalized_1000" | "screen" | undefined => {
        const raw = asString(args.coordinateSpace);
        if (raw === "screenshot" || raw === "normalized_1000" || raw === "screen") return raw;
        return undefined;
      };
      const parseButton = (): "left" | "right" | "middle" | undefined => {
        const raw = asString(args.button);
        if (raw === "left" || raw === "right" || raw === "middle") return raw;
        return undefined;
      };
      const formatActionResult = (res: Awaited<ReturnType<ComputerUseService["executeAction"]>>) => {
        const needsGrant =
          !res.ok &&
          [
            "NO_ACTIVE_GRANT",
            "GRANT_EXPIRED",
            "GRANT_REVOKED",
            "STEP_BUDGET_EXHAUSTED",
            "COMPUTER_USE_DISABLED",
          ].includes(res.check.code);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  ok: res.ok,
                  code: res.check.code,
                  message: res.message,
                  remainingSteps: res.check.remainingSteps,
                  ...(res.resolvedPoint ? { resolvedPoint: res.resolvedPoint } : {}),
                  ...(res.targetWindow ? { targetWindow: res.targetWindow } : {}),
                  ...(res.activeWindow !== undefined ? { activeWindow: res.activeWindow } : {}),
                  ...(res.displayMetrics ? { displayMetrics: res.displayMetrics } : {}),
                  ...(res.uiTree ? { uiTree: res.uiTree } : {}),
                  ...(res.uiNode ? { uiNode: res.uiNode } : {}),
                  ...(res.executedPattern ? { executedPattern: res.executedPattern } : {}),
                  ...(needsGrant
                    ? {
                        userActionHint:
                          "An inline Computer Use authorization banner has been displayed at the top of the chat. Ask the user to click 'Grant Lease' there (or in Settings → Computer Use) to continue.",
                      }
                    : {}),
                },
                null,
                2,
              ),
            },
          ],
          isError: !res.ok || undefined,
        };
      };

      if (name === "computer_status") {
        const [policy, metrics] = await Promise.all([
          cu.getPolicyState(),
          cu.getDisplayMetrics().catch(() => null),
        ]);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ...policy,
                  emergencyShortcut: cu.getEmergencyShortcutLabel(),
                  cornerAbortEnabled: true,
                  displayMetrics: metrics,
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      if (name === "computer_list_sources") {
        const res = await cu.executeAction({
          kind: "list_sources",
          sessionId: callerSessionId,
        });
        const slimSources = res.sources?.map((s) => ({ id: s.id, name: s.name, kind: s.kind }));
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: res.ok,
                  code: res.check.code,
                  message: res.message,
                  remainingSteps: res.check.remainingSteps,
                  sources: slimSources,
                },
                null,
                2,
              ),
            },
          ],
          isError: !res.ok || undefined,
        };
      }
      if (name === "computer_get_active_window") {
        const res = await cu.executeAction({
          kind: "get_active_window",
          sessionId: callerSessionId,
        });
        return formatActionResult(res);
      }
      if (name === "computer_screenshot") {
        const rawRegion =
          args.region && typeof args.region === "object"
            ? (args.region as Record<string, unknown>)
            : null;
        const rx = rawRegion ? asNumber(rawRegion.x) : undefined;
        const ry = rawRegion ? asNumber(rawRegion.y) : undefined;
        const rw = rawRegion ? asNumber(rawRegion.width) : undefined;
        const rh = rawRegion ? asNumber(rawRegion.height) : undefined;
        const region =
          rx !== undefined && ry !== undefined && rw !== undefined && rh !== undefined
            ? { x: rx, y: ry, width: rw, height: rh }
            : undefined;
        const rawDetail = asString(args.detail);
        const detail =
          rawDetail === "fast" || rawDetail === "standard" || rawDetail === "high"
            ? rawDetail
            : undefined;
        const res = await cu.executeAction({
          kind: "screenshot",
          sessionId: callerSessionId,
          windowTitle: asString(args.windowTitle),
          targetProcess: asString(args.targetProcess),
          region,
          coordinateSpace: parseCoordSpace(),
          detail,
          annotate: args.annotate === true,
          maxMarks: asNumber(args.maxMarks),
        });
        if (!res.ok || !res.capturedDataUrl) {
          return formatActionResult(res);
        }
        const meta = res.screenshotMeta;
        const mimeType =
          meta?.mimeType ??
          (res.capturedDataUrl.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png");
        const base64 = res.capturedDataUrl.replace(/^data:image\/\w+;base64,/, "");
        const savedPath = this.persistScreenshot(base64, mimeType);
        const sourceSignature = [
          meta?.sourceKind ?? "screen",
          meta?.sourceName ?? "",
          meta?.region
            ? `${meta.region.left},${meta.region.top},${meta.region.width}x${meta.region.height}`
            : "unmapped",
          meta?.annotated ? "som" : "raw",
        ].join("|");
        const windowDecision = this.screenshotWindow.recordCapture({
          sessionId: callerSessionId,
          tool: "computer_screenshot",
          sourceSignature,
          label: meta?.sourceName ?? res.message,
          width: meta?.imageWidth ?? 0,
          height: meta?.imageHeight ?? 0,
          dataBase64: base64,
          savedPath,
          forceImage: asBoolean(args.forceImage),
        });
        const lines = [
          `${res.message} (remainingSteps=${res.check.remainingSteps})`,
          ...(meta ? formatComputerScreenshotMetaLines(meta) : []),
          ...windowDecision.summaryLines,
          ...(savedPath
            ? [
                `Saved file: ${savedPath}`,
                `To display this screenshot inline, embed as Markdown: ![Desktop Screenshot](${savedPath})`,
                "Note: Do NOT call read_file on browser-screenshots/ paths (they are outside the workspace and only for Markdown display); inspect the attached image (or its session-local offloaded media file) directly.",
              ]
            : []),
        ];
        const content: Array<
          { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
        > = [{ type: "text", text: lines.join("\n") }];
        if (windowDecision.includeInlineImage) {
          content.push({ type: "image", data: base64, mimeType });
        }
        return { content };
      }
      if (name === "computer_click") {
        const x = asNumber(args.x);
        const y = asNumber(args.y);
        if (x === undefined || y === undefined) {
          return {
            content: [{ type: "text", text: "'x' and 'y' numbers are required." }],
            isError: true,
          };
        }
        const modifiers = Array.isArray(args.modifiers)
          ? args.modifiers.filter((m): m is string => typeof m === "string")
          : undefined;
        const res = await cu.executeAction({
          kind: "click",
          sessionId: callerSessionId,
          x,
          y,
          coordinateSpace: parseCoordSpace(),
          button: parseButton(),
          clicks: asNumber(args.clicks),
          modifiers,
        });
        return formatActionResult(res);
      }
      if (name === "computer_move") {
        const x = asNumber(args.x);
        const y = asNumber(args.y);
        if (x === undefined || y === undefined) {
          return {
            content: [{ type: "text", text: "'x' and 'y' numbers are required." }],
            isError: true,
          };
        }
        const res = await cu.executeAction({
          kind: "move",
          sessionId: callerSessionId,
          x,
          y,
          coordinateSpace: parseCoordSpace(),
        });
        return formatActionResult(res);
      }
      if (name === "computer_drag") {
        const fromX = asNumber(args.fromX);
        const fromY = asNumber(args.fromY);
        const toX = asNumber(args.toX);
        const toY = asNumber(args.toY);
        if (
          fromX === undefined ||
          fromY === undefined ||
          toX === undefined ||
          toY === undefined
        ) {
          return {
            content: [{ type: "text", text: "'fromX', 'fromY', 'toX', 'toY' are required." }],
            isError: true,
          };
        }
        const res = await cu.executeAction({
          kind: "drag",
          sessionId: callerSessionId,
          fromX,
          fromY,
          toX,
          toY,
          coordinateSpace: parseCoordSpace(),
          button: parseButton(),
        });
        return formatActionResult(res);
      }
      if (name === "computer_scroll") {
        const x = asNumber(args.x);
        const y = asNumber(args.y);
        if (x === undefined || y === undefined) {
          return {
            content: [{ type: "text", text: "'x' and 'y' numbers are required." }],
            isError: true,
          };
        }
        const res = await cu.executeAction({
          kind: "scroll",
          sessionId: callerSessionId,
          x,
          y,
          deltaX: asNumber(args.deltaX),
          deltaY: asNumber(args.deltaY),
          coordinateSpace: parseCoordSpace(),
        });
        return formatActionResult(res);
      }
      if (name === "computer_type") {
        const text = asString(args.text);
        if (!text) {
          return { content: [{ type: "text", text: "'text' is required." }], isError: true };
        }
        const res = await cu.executeAction({
          kind: "type_text",
          sessionId: callerSessionId,
          text,
          submit: asBoolean(args.submit),
        });
        return formatActionResult(res);
      }
      if (name === "computer_press_key") {
        const key = asString(args.key)?.trim();
        if (!key) {
          return { content: [{ type: "text", text: "'key' is required." }], isError: true };
        }
        const res = await cu.executeAction({
          kind: "press_key",
          sessionId: callerSessionId,
          key,
        });
        return formatActionResult(res);
      }
      if (name === "computer_wait") {
        const res = await cu.executeAction({
          kind: "wait",
          sessionId: callerSessionId,
          durationMs: asNumber(args.durationMs),
        });
        return formatActionResult(res);
      }
      if (name === "computer_open_url") {
        const url = asString(args.url)?.trim();
        if (!url) return { content: [{ type: "text", text: "'url' is required." }], isError: true };
        const res = await cu.executeAction({
          kind: "open_url",
          url,
          sessionId: callerSessionId,
        });
        return formatActionResult(res);
      }
      if (name === "computer_focus_window") {
        const res = await cu.executeAction({
          kind: "focus_hint",
          windowTitle: asString(args.windowTitle),
          targetProcess: asString(args.targetProcess),
          sessionId: callerSessionId,
        });
        return formatActionResult(res);
      }
      if (name === "computer_ui_tree") {
        const res = await cu.executeAction({
          kind: "ui_tree",
          windowTitle: asString(args.windowTitle),
          targetProcess: asString(args.targetProcess),
          query: asString(args.query),
          maxDepth: asNumber(args.maxDepth),
          maxNodes: asNumber(args.maxNodes),
          sessionId: callerSessionId,
        });
        return formatActionResult(res);
      }
      if (name === "computer_ui_invoke") {
        const refId = asString(args.refId)?.trim();
        if (!refId) {
          return { content: [{ type: "text", text: "'refId' is required." }], isError: true };
        }
        const validUiActions = [
          "auto",
          "invoke",
          "toggle",
          "select",
          "expand",
          "collapse",
          "focus",
        ] as const;
        type ValidUiAction = (typeof validUiActions)[number];
        let uiAction: ValidUiAction | undefined;
        if (args.uiAction !== undefined) {
          const rawAction = asString(args.uiAction)?.trim();
          if (!rawAction || !validUiActions.includes(rawAction as ValidUiAction)) {
            return {
              content: [
                {
                  type: "text",
                  text: `Invalid 'uiAction': "${String(args.uiAction)}". Expected one of: ${validUiActions.join(", ")}.`,
                },
              ],
              isError: true,
            };
          }
          uiAction = rawAction as ValidUiAction;
        }
        const res = await cu.executeAction({
          kind: "ui_invoke",
          refId,
          uiAction,
          sessionId: callerSessionId,
        });
        return formatActionResult(res);
      }
      if (name === "computer_ui_set_value") {
        const refId = asString(args.refId)?.trim();
        const value = asString(args.value);
        if (!refId || value === undefined) {
          return {
            content: [{ type: "text", text: "'refId' and string 'value' are required." }],
            isError: true,
          };
        }
        const res = await cu.executeAction({
          kind: "ui_set_value",
          refId,
          value,
          sessionId: callerSessionId,
        });
        return formatActionResult(res);
      }
      if (name === "computer_wait_for_settle") {
        const res = await cu.executeAction({
          kind: "wait_for_settle",
          sessionId: callerSessionId,
          maxWaitMs: asNumber(args.maxWaitMs),
          settleMs: asNumber(args.settleMs),
          minWaitMs: asNumber(args.minWaitMs),
          pollIntervalMs: asNumber(args.pollIntervalMs),
          expectTitleChange: asBoolean(args.expectTitleChange),
        });
        return formatActionResult(res);
      }
      if (name === "computer_cdp_status") {
        const cdpSettings =
          typeof cu.getCdpSettings === "function"
            ? cu.getCdpSettings()
            : { cdpEnabled: true, cdpPort: undefined };
        if (!cdpSettings.cdpEnabled) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    cdpEnabled: false,
                    connected: false,
                    port: cdpSettings.cdpPort ?? 9222,
                    message: "External Chrome CDP is disabled in Settings → Computer Use.",
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }
        const port = asNumber(args.port) ?? cdpSettings.cdpPort;
        const endpoint = await discoverChromeCdpEndpoint(port);
        if (!endpoint.connected) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({ cdpEnabled: true, ...endpoint }, null, 2),
              },
            ],
          };
        }
        const { tabs } = await listChromeCdpTabs(endpoint.port).catch(() => ({
          port: endpoint.port,
          tabs: [],
        }));
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  cdpEnabled: true,
                  ...endpoint,
                  tabCount: tabs.length,
                  tabs: tabs.map((t) => ({ id: t.id, title: t.title, url: t.url })),
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      if (name === "computer_cdp_snapshot") {
        const check = await cu.guardExternalCdpAction({
          sessionId: callerSessionId,
          actionKind: "cdp_snapshot",
          toolName: "computer_cdp_snapshot",
          summary: `External Chrome CDP snapshot${asString(args.tabQuery) ? ` (${asString(args.tabQuery)})` : ""}`,
        });
        if (!check.allowed) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    ok: false,
                    code: check.code,
                    message: check.reason,
                    remainingSteps: check.remainingSteps,
                  },
                  null,
                  2,
                ),
              },
            ],
            isError: true,
          };
        }
        const configuredPort =
          typeof cu.getCdpSettings === "function" ? cu.getCdpSettings().cdpPort : undefined;
        const snap = await cdpSnapshotTab({
          port: asNumber(args.port) ?? configuredPort,
          tabId: asString(args.tabId),
          tabQuery: asString(args.tabQuery),
          maxElements: asNumber(args.maxElements),
          maxTextChars: asNumber(args.maxTextChars),
        });
        return {
          content: [
            {
              type: "text",
              text: compactMcpToolText(
                JSON.stringify(
                  {
                    ok: true,
                    remainingSteps: check.remainingSteps,
                    ...snap,
                  },
                  null,
                  2,
                ),
              ),
            },
          ],
        };
      }
      if (name === "computer_cdp_action") {
        const action = asString(args.action)?.trim() ?? "";
        if (!["navigate", "click", "fill", "eval"].includes(action)) {
          return {
            content: [
              {
                type: "text",
                text: `Unsupported computer_cdp_action "${action}" (expected navigate|click|fill|eval).`,
              },
            ],
            isError: true,
          };
        }
        const check = await cu.guardExternalCdpAction({
          sessionId: callerSessionId,
          actionKind: `cdp_${action}`,
          toolName: "computer_cdp_action",
          summary: `External Chrome CDP ${action}`,
        });
        if (!check.allowed) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    ok: false,
                    code: check.code,
                    message: check.reason,
                    remainingSteps: check.remainingSteps,
                  },
                  null,
                  2,
                ),
              },
            ],
            isError: true,
          };
        }
        const configuredPort =
          typeof cu.getCdpSettings === "function" ? cu.getCdpSettings().cdpPort : undefined;
        const port = asNumber(args.port) ?? configuredPort;
        const tabId = asString(args.tabId);
        const tabQuery = asString(args.tabQuery);
        const waitMs = asNumber(args.waitMs);
        let payload: unknown;
        if (action === "navigate") {
          payload = await cdpNavigateTab({
            port,
            tabId,
            tabQuery,
            url: asString(args.url) ?? "",
            waitMs,
          });
        } else if (action === "click") {
          payload = await cdpClickSelector({
            port,
            tabId,
            tabQuery,
            selector: asString(args.selector) ?? "",
            waitMs,
          });
        } else if (action === "fill") {
          payload = await cdpFillSelector({
            port,
            tabId,
            tabQuery,
            selector: asString(args.selector) ?? "",
            value: asString(args.value) ?? "",
            submit: asBoolean(args.submit),
            waitMs,
          });
        } else {
          payload = await cdpEvalTab({
            port,
            tabId,
            tabQuery,
            expression: asString(args.expression) ?? "",
          });
        }
        return {
          content: [
            {
              type: "text",
              text: compactMcpToolText(
                JSON.stringify(
                  {
                    ok: true,
                    action,
                    remainingSteps: check.remainingSteps,
                    result: payload,
                  },
                  null,
                  2,
                ),
              ),
            },
          ],
        };
      }
      if (name === "computer_batch") {
        const rawSteps = Array.isArray(args.steps) ? args.steps : [];
        if (rawSteps.length === 0 || rawSteps.length > 12) {
          return {
            content: [
              {
                type: "text",
                text: "'steps' must be a non-empty array of 1..12 Computer Use actions.",
              },
            ],
            isError: true,
          };
        }
        const stopOnError = args.stopOnError !== false;
        const screenshotAfter = args.screenshotAfter === true;
        const uiSummaryAfter = args.uiSummaryAfter === true;
        const enableContactSheet = args.contactSheet !== false;
        const rawDefaultDetail = asString(args.detail);
        const defaultDetail =
          rawDefaultDetail === "fast" ||
          rawDefaultDetail === "standard" ||
          rawDefaultDetail === "high"
            ? rawDefaultDetail
            : undefined;
        const batchStepLogs: Array<{
          index: number;
          action: string;
          ok: boolean;
          code: string;
          message: string;
          remainingSteps: number;
        }> = [];
        const batchShots: Array<{
          stepIndex: number;
          result: Awaited<ReturnType<ComputerUseService["executeAction"]>>;
          forceImage: boolean;
        }> = [];
        let lastShotResult: Awaited<ReturnType<ComputerUseService["executeAction"]>> | null = null;
        let lastShotForceImage = false;
        let lastActionName = "";
        let anyFailed = false;
        let abortedEarly = false;
        let lastRemainingSteps = 0;

        const mapStepActionToToolName = (action: string): string | null => {
          switch (action) {
            case "click":
              return "computer_click";
            case "move":
              return "computer_move";
            case "drag":
              return "computer_drag";
            case "scroll":
              return "computer_scroll";
            case "type":
              return "computer_type";
            case "press_key":
              return "computer_press_key";
            case "wait":
              return "computer_wait";
            case "wait_for_settle":
              return "computer_wait_for_settle";
            case "focus_window":
              return "computer_focus_window";
            case "open_url":
              return "computer_open_url";
            case "ui_invoke":
              return "computer_ui_invoke";
            case "ui_set_value":
              return "computer_ui_set_value";
            case "screenshot":
              return "computer_screenshot";
            default:
              return null;
          }
        };

        for (let i = 0; i < rawSteps.length; i += 1) {
          const rawStep = rawSteps[i];
          if (!rawStep || typeof rawStep !== "object" || Array.isArray(rawStep)) {
            anyFailed = true;
            batchStepLogs.push({
              index: i + 1,
              action: "invalid",
              ok: false,
              code: "invalid_input",
              message: `Step #${i + 1} must be an object with an 'action' field.`,
              remainingSteps: lastRemainingSteps,
            });
            if (stopOnError) {
              abortedEarly = true;
              break;
            }
            continue;
          }
          const stepObj = rawStep as Record<string, unknown>;
          const action = asString(stepObj.action)?.trim() ?? "";
          const mappedTool = mapStepActionToToolName(action);
          if (!mappedTool) {
            anyFailed = true;
            batchStepLogs.push({
              index: i + 1,
              action: action || "missing",
              ok: false,
              code: "unsupported_action",
              message: `Unsupported batch action "${action}" at step #${i + 1}.`,
              remainingSteps: lastRemainingSteps,
            });
            if (stopOnError) {
              abortedEarly = true;
              break;
            }
            continue;
          }
          lastActionName = action;
          if (action === "screenshot") {
            const rawStepDetail = asString(stepObj.detail);
            const stepDetail =
              rawStepDetail === "fast" ||
              rawStepDetail === "standard" ||
              rawStepDetail === "high"
                ? rawStepDetail
                : defaultDetail;
            const shotRes = await cu.executeAction({
              kind: "screenshot",
              sessionId: callerSessionId,
              windowTitle: asString(stepObj.windowTitle),
              targetProcess: asString(stepObj.targetProcess),
              detail: stepDetail,
              annotate: stepObj.annotate === true,
              maxMarks: asNumber(stepObj.maxMarks),
            });
            lastRemainingSteps = shotRes.check.remainingSteps;
            batchStepLogs.push({
              index: i + 1,
              action,
              ok: shotRes.ok,
              code: shotRes.check.code,
              message: shotRes.message,
              remainingSteps: shotRes.check.remainingSteps,
            });
            if (shotRes.ok && shotRes.capturedDataUrl) {
              lastShotResult = shotRes;
              lastShotForceImage = stepObj.forceImage === true;
              batchShots.push({
                stepIndex: i + 1,
                result: shotRes,
                forceImage: lastShotForceImage,
              });
            } else {
              anyFailed = true;
              if (stopOnError) {
                abortedEarly = true;
                break;
              }
            }
            continue;
          }

          const stepRes = await this.handleComputerUseToolCall(
            mappedTool,
            stepObj,
            callerSessionId,
          );
          let parsedCode = stepRes.isError ? "ERROR" : "ALLOWED";
          let parsedMsg = stepRes.content
            .filter((c): c is { type: "text"; text: string } => c.type === "text")
            .map((c) => c.text)
            .join("\n");
          try {
            const parsed = JSON.parse(parsedMsg) as {
              code?: string;
              message?: string;
              remainingSteps?: number;
            };
            if (typeof parsed.code === "string") parsedCode = parsed.code;
            if (typeof parsed.message === "string") parsedMsg = parsed.message;
            if (typeof parsed.remainingSteps === "number") {
              lastRemainingSteps = parsed.remainingSteps;
            }
          } catch {
            // Keep raw text message
          }
          const ok = !stepRes.isError;
          batchStepLogs.push({
            index: i + 1,
            action,
            ok,
            code: parsedCode,
            message: parsedMsg,
            remainingSteps: lastRemainingSteps,
          });
          if (!ok) {
            anyFailed = true;
            if (stopOnError) {
              abortedEarly = true;
              break;
            }
          }
        }

        // Optional trailing screenshot so the model gets the final visual state in the same turn.
        if (screenshotAfter && !abortedEarly && lastActionName !== "screenshot") {
          const tailShot = await cu.executeAction({
            kind: "screenshot",
            sessionId: callerSessionId,
            detail: defaultDetail,
            annotate: args.annotate === true,
            maxMarks: asNumber(args.maxMarks),
          });
          lastRemainingSteps = tailShot.check.remainingSteps;
          batchStepLogs.push({
            index: batchStepLogs.length + 1,
            action: "screenshot",
            ok: tailShot.ok,
            code: tailShot.check.code,
            message: tailShot.message,
            remainingSteps: tailShot.check.remainingSteps,
          });
          if (tailShot.ok && tailShot.capturedDataUrl) {
            lastShotResult = tailShot;
            lastShotForceImage = false;
            batchShots.push({
              stepIndex: batchStepLogs.length,
              result: tailShot,
              forceImage: false,
            });
          } else {
            anyFailed = true;
          }
        }

        // Optional trailing plain-text UIA summary (zero image payload -> zero resource offload,
        // allowing the model to act immediately on refIds/centers without an extra read_file turn).
        const uiSummaryLines: string[] = [];
        if (uiSummaryAfter && !abortedEarly && lastActionName !== "ui_tree") {
          const tailUi = await cu.executeAction({
            kind: "ui_tree",
            sessionId: callerSessionId,
            maxDepth: 6,
            maxNodes: 60,
          });
          lastRemainingSteps = tailUi.check.remainingSteps;
          batchStepLogs.push({
            index: batchStepLogs.length + 1,
            action: "ui_tree",
            ok: tailUi.ok,
            code: tailUi.check.code,
            message: tailUi.message,
            remainingSteps: tailUi.check.remainingSteps,
          });
          if (tailUi.ok && tailUi.uiTree) {
            const win = tailUi.uiTree.window;
            const visibleNodes = tailUi.uiTree.nodes
              .filter(
                (n) =>
                  n.isEnabled &&
                  !n.isOffscreen &&
                  (n.patterns.length > 0 || Boolean(n.name?.trim())),
              )
              .slice(0, 40);
            uiSummaryLines.push(
              `UI Summary (${win.processName} | "${win.title}", ${visibleNodes.length}/${tailUi.uiTree.nodes.length} nodes; use refId with computer_ui_invoke / computer_ui_set_value):`,
            );
            for (const n of visibleNodes) {
              const cx = Math.round(n.rect.left + n.rect.width / 2);
              const cy = Math.round(n.rect.top + n.rect.height / 2);
              const namePart = n.name ? ` "${n.name.slice(0, 80)}"` : "";
              const patPart = n.patterns.length > 0 ? ` [${n.patterns.join(",")}]` : "";
              uiSummaryLines.push(
                `- ${n.refId} | ${n.controlType}${namePart} | screenCenter=(${cx},${cy})${patPart}`,
              );
            }
          } else if (!tailUi.ok) {
            anyFailed = true;
          }
        }

        const completedOk = batchStepLogs.filter((s) => s.ok).length;
        const summaryLines: string[] = [
          `Executed computer_batch: ${completedOk}/${batchStepLogs.length} step(s) succeeded${abortedEarly ? " (stopped early on error)" : ""} (remainingSteps=${lastRemainingSteps})`,
          ...batchStepLogs.map(
            (s) =>
              `${s.index}. [${s.ok ? "OK" : `FAIL:${s.code}`}] ${s.action}: ${s.message}`,
          ),
          ...uiSummaryLines,
        ];

        const content: Array<
          { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
        > = [];

        // If 2..4 screenshots were taken inside one batch, persist every individual frame and
        // compose a single numbered `#1..#4` contact sheet so earlier frames are never lost.
        const sheetCandidates = batchShots.slice(-4);
        const composedSheet =
          enableContactSheet && sheetCandidates.length >= 2 && typeof cu.composeContactSheetDataUrl === "function"
            ? cu.composeContactSheetDataUrl(
                sheetCandidates.map((item, idx) => ({
                  dataUrl: item.result.capturedDataUrl ?? "",
                  label: `#${idx + 1}`,
                })),
              )
            : null;

        if (composedSheet) {
          const sheetB64 = composedSheet.dataUrl.replace(/^data:image\/\w+;base64,/, "");
          const sheetPath = this.persistScreenshot(sheetB64, composedSheet.mimeType);
          const lastMeta = lastShotResult?.screenshotMeta;
          const windowDecision = this.screenshotWindow.recordCapture({
            sessionId: callerSessionId,
            tool: "computer_screenshot",
            sourceSignature: `contact_sheet|${composedSheet.frameCount}|${composedSheet.width}x${composedSheet.height}`,
            label: `Contact Sheet (${composedSheet.frameCount} frames)`,
            width: composedSheet.width,
            height: composedSheet.height,
            dataBase64: sheetB64,
            savedPath: sheetPath,
            forceImage: lastShotForceImage,
          });
          summaryLines.push(
            `Contact sheet composed: ${composedSheet.frameCount} frames tiled into ${composedSheet.width}x${composedSheet.height} (${composedSheet.mimeType}).`,
          );
          if (lastMeta) summaryLines.push(...formatComputerScreenshotMetaLines(lastMeta));
          summaryLines.push(...windowDecision.summaryLines);
          if (sheetPath) {
            summaryLines.push(`Saved file: ${sheetPath}`);
            summaryLines.push(
              `To display this screenshot inline, embed as Markdown: ![Desktop Contact Sheet](${sheetPath})`,
            );
          }
          summaryLines.push(
            "Note: The high-resolution contact sheet is attached directly to this tool result (if offloaded by the host, read only the session-local offloaded media file — do NOT call read_file on browser-screenshots/ paths, which are for Markdown display only).",
          );
          content.push({ type: "text", text: summaryLines.join("\n") });
          if (windowDecision.includeInlineImage) {
            content.push({ type: "image", data: sheetB64, mimeType: composedSheet.mimeType });
          }
        } else if (lastShotResult?.ok && lastShotResult.capturedDataUrl) {
          const meta = lastShotResult.screenshotMeta;
          const mimeType =
            meta?.mimeType ??
            (lastShotResult.capturedDataUrl.startsWith("data:image/jpeg")
              ? "image/jpeg"
              : "image/png");
          const base64 = lastShotResult.capturedDataUrl.replace(/^data:image\/\w+;base64,/, "");
          const savedPath = this.persistScreenshot(base64, mimeType);
          const sourceSignature = [
            meta?.sourceKind ?? "screen",
            meta?.sourceName ?? "",
            meta?.region
              ? `${meta.region.left},${meta.region.top},${meta.region.width}x${meta.region.height}`
              : "unmapped",
            meta?.annotated ? "som" : "raw",
          ].join("|");
          const windowDecision = this.screenshotWindow.recordCapture({
            sessionId: callerSessionId,
            tool: "computer_screenshot",
            sourceSignature,
            label: meta?.sourceName ?? lastShotResult.message,
            width: meta?.imageWidth ?? 0,
            height: meta?.imageHeight ?? 0,
            dataBase64: base64,
            savedPath,
            forceImage: lastShotForceImage,
          });
          if (meta) summaryLines.push(...formatComputerScreenshotMetaLines(meta));
          summaryLines.push(...windowDecision.summaryLines);
          if (savedPath) {
            summaryLines.push(`Saved file: ${savedPath}`);
            summaryLines.push(
              `To display this screenshot inline, embed as Markdown: ![Desktop Screenshot](${savedPath})`,
            );
            summaryLines.push(
              "Note: Do NOT call read_file on browser-screenshots/ paths (they are outside the workspace and only for Markdown display); inspect the attached image (or its session-local offloaded media file) directly.",
            );
          }
          content.push({ type: "text", text: summaryLines.join("\n") });
          if (windowDecision.includeInlineImage) {
            content.push({ type: "image", data: base64, mimeType });
          }
        } else {
          content.push({ type: "text", text: summaryLines.join("\n") });
        }

        return {
          content,
          ...(anyFailed ? { isError: true } : {}),
        };
      }
      return {
        content: [{ type: "text", text: `Unknown Computer Use tool: ${name}` }],
        isError: true,
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Computer Use tool "${name}" error: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  }

  private async handleRemoteSshToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null,
  ): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
    const ssh = this.remoteSsh;
    if (!ssh) {
      return {
        content: [{ type: "text", text: "Remote SSH service unavailable." }],
        isError: true,
      };
    }
    try {
      if (name === "ssh_list_hosts") {
        const hosts = await ssh.listHosts();
        return { content: [{ type: "text", text: JSON.stringify(hosts, null, 2) }] };
      }
      if (name === "ssh_list_dir") {
        const hostId = asString(args.hostId)?.trim();
        if (!hostId) {
          return { content: [{ type: "text", text: "'hostId' is required." }], isError: true };
        }
        const remotePath = asString(args.remotePath) ?? "~";
        const entries = await ssh.listRemoteDirs(hostId, remotePath);
        this.auditRecorder?.({
          category: "remote_ssh",
          action: "ssh.list_dir",
          sessionId: callerSessionId,
          summary: `Listed remote directory ${remotePath} on host ${hostId}`,
          detail: { hostId, remotePath, entryCount: entries.length },
          severity: "info",
        });
        return { content: [{ type: "text", text: JSON.stringify(entries, null, 2) }] };
      }
      if (name === "ssh_read_file") {
        const hostId = asString(args.hostId)?.trim();
        const filePath = asString(args.filePath)?.trim();
        if (!hostId || !filePath) {
          return {
            content: [{ type: "text", text: "'hostId' and 'filePath' are required." }],
            isError: true,
          };
        }
        const res = await ssh.readRemoteFile({
          hostId,
          filePath,
          maxBytes: asNumber(args.maxBytes),
        });
        this.auditRecorder?.({
          category: "remote_ssh",
          action: "ssh.read_file",
          sessionId: callerSessionId,
          summary: `Read remote file ${filePath} on host ${hostId}`,
          detail: { hostId, filePath, truncated: res.truncated },
          severity: "info",
        });
        return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
      }
      if (name === "ssh_exec") {
        if (this.sessionOrchestration) {
          if (!callerSessionId) {
            throw new Error(
              "Remote SSH command execution requires a session-scoped MCP token (default global token cannot bypass session permission checks).",
            );
          }
          await this.sessionOrchestration.assertCallerCanExecRemote(callerSessionId);
        }
        const hostId = asString(args.hostId)?.trim();
        const command = asString(args.command)?.trim();
        if (!hostId || !command) {
          return {
            content: [{ type: "text", text: "'hostId' and 'command' are required." }],
            isError: true,
          };
        }
        const cwd = asString(args.cwd);
        const res = await ssh.execRemoteCommand({
          hostId,
          command,
          cwd,
          timeoutMs: asNumber(args.timeoutMs),
        });
        this.auditRecorder?.({
          category: "remote_ssh",
          action: "ssh.exec",
          sessionId: callerSessionId,
          summary: `Executed remote SSH command on host ${hostId}`,
          detail: { hostId, cwd: cwd ?? null, commandPreview: command.slice(0, 160) },
          severity: "warn",
        });
        return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
      }
      return { content: [{ type: "text", text: `Unknown SSH tool: ${name}` }], isError: true };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Remote SSH tool "${name}" error: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  }

  private async handleToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null = null,
  ): Promise<{
    content: Array<
      { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
    >;
    isError?: boolean;
  }> {
    try {
      switch (name) {
        case "browser_status": {
          const state = this.browser.getState();
          return {
            content: [{ type: "text", text: JSON.stringify(state, null, 2) }],
          };
        }
        case "browser_open": {
          await this.revealAndWaitIfNeeded();
          const tab = await this.browser.openForAutomation({
            url: asString(args.url),
            html: asString(args.html),
            filePath: asString(args.filePath),
            title: asString(args.title),
            newTab: asBoolean(args.newTab),
            timeoutMs: asNumber(args.timeoutMs),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(tab, null, 2) }],
          };
        }
        case "browser_navigate": {
          const url = asString(args.url)?.trim();
          if (!url) {
            return {
              content: [{ type: "text", text: "Error: 'url' is required." }],
              isError: true,
            };
          }
          await this.revealAndWaitIfNeeded();
          const tab = await this.browser.navigateAndWait({
            url,
            tabId: asString(args.tabId),
            timeoutMs: asNumber(args.timeoutMs),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(tab, null, 2) }],
          };
        }
        case "browser_snapshot": {
          const snap = await this.browser.snapshot({
            tabId: asString(args.tabId),
            maxTextChars: asNumber(args.maxTextChars),
            maxElements: asNumber(args.maxElements),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(snap, null, 2) }],
          };
        }
        case "browser_click": {
          this.onRevealPreview?.();
          const res = await this.browser.click({
            ref: asString(args.ref),
            selector: asString(args.selector),
            x: asNumber(args.x),
            y: asNumber(args.y),
            tabId: asString(args.tabId),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          };
        }
        case "browser_type": {
          this.onRevealPreview?.();
          const text = asString(args.text);
          if (text === undefined) {
            return {
              content: [{ type: "text", text: "Error: 'text' is required." }],
              isError: true,
            };
          }
          const res = await this.browser.typeText({
            ref: asString(args.ref),
            selector: asString(args.selector),
            text,
            clear: asBoolean(args.clear),
            submit: asBoolean(args.submit),
            tabId: asString(args.tabId),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          };
        }
        case "browser_press": {
          this.onRevealPreview?.();
          const key = asString(args.key)?.trim();
          if (!key) {
            return {
              content: [{ type: "text", text: "Error: 'key' is required." }],
              isError: true,
            };
          }
          const res = await this.browser.pressKey({
            key,
            tabId: asString(args.tabId),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          };
        }
        case "browser_scroll": {
          this.onRevealPreview?.();
          const res = await this.browser.scroll({
            deltaY: asNumber(args.deltaY),
            deltaX: asNumber(args.deltaX),
            selector: asString(args.selector),
            tabId: asString(args.tabId),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          };
        }
        case "browser_wait_for": {
          const res = await this.browser.waitFor({
            text: asString(args.text),
            selector: asString(args.selector),
            urlIncludes: asString(args.urlIncludes),
            timeoutMs: asNumber(args.timeoutMs),
            tabId: asString(args.tabId),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          };
        }
        case "browser_screenshot": {
          await this.revealAndWaitIfNeeded();
          const shot = await this.browser.screenshot({ tabId: asString(args.tabId) });
          const savedPath = this.persistScreenshot(shot.dataBase64);
          const windowDecision = this.screenshotWindow.recordCapture({
            sessionId: callerSessionId,
            tool: "browser_screenshot",
            sourceSignature: `${shot.tabId}|${shot.url}|${shot.width}x${shot.height}`,
            label: `${shot.title} (${shot.url})`,
            width: shot.width,
            height: shot.height,
            dataBase64: shot.dataBase64,
            savedPath,
            forceImage: asBoolean(args.forceImage),
          });
          const captionLines = [
            `Captured ${shot.width}x${shot.height} screenshot of "${shot.title}" (${shot.url}) [tabId=${shot.tabId}]`,
            ...windowDecision.summaryLines,
          ];
          if (savedPath) {
            captionLines.push(`Saved file: ${savedPath}`);
            captionLines.push(
              `To display this screenshot inline to the user, embed it as Markdown: ![Screenshot](${savedPath})`,
            );
          }
          const content: Array<
            { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
          > = [
            {
              type: "text",
              text: captionLines.join("\n"),
            },
          ];
          if (windowDecision.includeInlineImage) {
            content.push({
              type: "image",
              data: shot.dataBase64,
              mimeType: shot.mimeType,
            });
          }
          return { content };
        }
        case "browser_evaluate": {
          const expression = asString(args.expression);
          if (!expression?.trim()) {
            return {
              content: [{ type: "text", text: "Error: 'expression' is required." }],
              isError: true,
            };
          }
          const res = await this.browser.evaluate({
            expression,
            tabId: asString(args.tabId),
          });
          return {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          };
        }
        case "browser_close_tab": {
          const requestedId = asString(args.tabId) ?? this.browser.getState().activeTabId;
          if (!requestedId) {
            return {
              content: [{ type: "text", text: "No open browser tab to close." }],
            };
          }
          const nextState = this.browser.closeTab(requestedId);
          return {
            content: [{ type: "text", text: JSON.stringify(nextState, null, 2) }],
          };
        }
        default:
          return {
            content: [{ type: "text", text: `Unknown browser tool: ${name}` }],
            isError: true,
          };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger?.log("main", "warn", `Built-in Browser MCP tool "${name}" failed: ${message}`);
      return {
        content: [{ type: "text", text: `Browser tool "${name}" error: ${message}` }],
        isError: true,
      };
    }
  }
}
