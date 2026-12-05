import type { McpToolDefinition } from "./mcpProtocolUtils.ts";

export const COMPUTER_USE_MCP_TOOLS: McpToolDefinition[] = [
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
          description:
            "Optional maximum number of SoM numbered badges to draw when `annotate: true` (1..100, default: 40).",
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
          description:
            "Coordinate space (default: 'screenshot' from the latest computer_screenshot).",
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
          description:
            "Editable control refId returned by computer_ui_tree (with 'value' pattern).",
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
          description:
            "Required continuous visually stable duration in ms before returning (120..3000, default 350).",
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
          description:
            "If true, waits until the foreground window title changes from its initial value before settling (great right after navigating or opening a URL).",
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
          description:
            "Optional local CDP port (1024..65535, defaults to AGY_CHROME_CDP_PORT or probing 9222..9224).",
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
        tabQuery: {
          type: "string",
          description: "Optional partial title or URL match to pick the target tab.",
        },
        maxElements: {
          type: "number",
          description: "Max interactive elements to return (5..120, default 50).",
        },
        maxTextChars: {
          type: "number",
          description: "Max visible page text characters (400..12000, default 4000).",
        },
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
        tabQuery: {
          type: "string",
          description: "Optional partial title or URL match to pick the target tab.",
        },
        url: { type: "string", description: "Target http(s) URL for action='navigate'." },
        selector: {
          type: "string",
          description: "CSS selector for action='click' or action='fill'.",
        },
        value: { type: "string", description: "Text value for action='fill'." },
        submit: {
          type: "boolean",
          description: "If true, submits the form / presses Enter after action='fill'.",
        },
        expression: {
          type: "string",
          description: "JavaScript expression to evaluate for action='eval'.",
        },
        waitMs: {
          type: "number",
          description: "Auto-wait timeout in ms for navigation/selector readiness.",
        },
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
          description:
            "Stop executing remaining steps immediately if any step fails or is blocked (default: true).",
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
          description:
            "Default screenshot detail tier for `screenshotAfter` and batch screenshot steps (default: 'standard'; pass 'fast' for lightweight 1024px captures).",
        },
        contactSheet: {
          type: "boolean",
          description:
            "If true (default) and the batch captures 2..4 screenshots, tiles them into a single high-resolution numbered `#1..#4` contact sheet image (`1x2` vertical stack for 2 frames, `2x2` grid for 3..4 frames).",
        },
        annotate: {
          type: "boolean",
          description:
            "Optional Set-of-Marks (SoM) overlay flag for the automatic `screenshotAfter` capture.",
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
