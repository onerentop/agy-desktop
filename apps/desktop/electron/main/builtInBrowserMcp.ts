import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import type { ComputerUseService } from "./computerUseService.ts";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import type { PreviewBrowserController } from "./previewView.ts";
import type { RemoteSshService } from "./remoteSshService.ts";
import {
  McpSessionTokenRegistry,
  SESSION_ORCHESTRATION_MCP_TOOLS,
  type SessionOrchestrationMcpService,
} from "./sessionOrchestrationMcp.ts";

export const BUILT_IN_BROWSER_MCP_NAME = "agy-browser";
const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SAVED_SCREENSHOTS = 100;
const MCP_SERVER_VERSION = "0.1.0";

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
      "Open and show AGY Desktop's built-in right-side Preview browser panel so the user can watch live. Optionally navigate to a URL (reuses the active tab unless newTab is true).",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description:
            "Optional http(s) URL to load immediately (e.g. https://www.baidu.com or http://localhost:5173).",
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
      "Read AGY Desktop's Computer Use safety policy state: whether enabled, whether an active temporary grant lease exists, remaining steps, TTL, and blocked processes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "computer_list_sources",
    description:
      "List capturable OS screens and windows (requires Computer Use enabled + an active grant lease in Settings → Computer Use).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "computer_screenshot",
    description:
      "Capture a guarded OS screen or window screenshot (requires Computer Use enabled + active grant lease). Saves PNG to disk and returns the image.",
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
      "Bring a matching desktop application window to the foreground (requires Computer Use enabled + active grant lease).",
    inputSchema: {
      type: "object",
      properties: {
        windowTitle: { type: "string", description: "Partial window title to match." },
        targetProcess: {
          type: "string",
          description: "Process name to match (e.g. 'Code', 'chrome').",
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
}

/**
 * Computes which built-in MCP tool groups should be exposed to a given desktop session.
 * Trimming irrelevant tool schemas (e.g. omitting 12 browser + 9 orchestration + 5 computer + 4 SSH
 * tools from read-only subagents, or omitting Computer Use / SSH when unconfigured) reduces prompt
 * token bloat and speeds up TTFT on every model turn.
 */
export function selectMcpToolsForSession(input: {
  hasSessionOrchestration: boolean;
  hasComputerUse: boolean;
  hasRemoteSsh: boolean;
  policy: SessionMcpToolPolicy | null;
}): {
  includeBrowser: boolean;
  includeOrchestration: boolean;
  includeComputerUse: boolean;
  includeRemoteSsh: boolean;
  tools: McpToolDefinition[];
} {
  const { hasSessionOrchestration, hasComputerUse, hasRemoteSsh, policy } = input;
  const allowSet =
    policy?.allowedSubagentTools && policy.allowedSubagentTools.length > 0
      ? new Set(policy.allowedSubagentTools.map((t) => t.trim().toLowerCase()))
      : null;

  const includeBrowser =
    !policy?.isWorker || !allowSet || allowSet.has("browserpreview") || allowSet.has("mcp");

  const includeOrchestration = hasSessionOrchestration && !policy?.isWorker;

  const includeComputerUse =
    hasComputerUse && (policy ? policy.computerUseEnabled && !policy.isWorker : true);

  const includeRemoteSsh =
    hasRemoteSsh &&
    (policy
      ? policy.hasSshHosts &&
        (!policy.isWorker || !allowSet || allowSet.has("bash") || allowSet.has("mcp"))
      : true);

  const tools: McpToolDefinition[] = [
    ...(includeBrowser ? BROWSER_MCP_TOOLS : []),
    ...(includeOrchestration ? SESSION_ORCHESTRATION_MCP_TOOLS : []),
    ...(includeComputerUse ? COMPUTER_USE_MCP_TOOLS : []),
    ...(includeRemoteSsh ? REMOTE_SSH_MCP_TOOLS : []),
  ];

  return {
    includeBrowser,
    includeOrchestration,
    includeComputerUse,
    includeRemoteSsh,
    tools,
  };
}

export class BuiltInBrowserMcpServer {
  private readonly browser: PreviewBrowserController;
  private readonly screenshotsDir?: string;
  private readonly onRevealPreview?: () => void;
  private readonly logger?: DiagnosticsLogger;
  private readonly token = crypto.randomBytes(32).toString("hex");
  private readonly sessionTokens = new McpSessionTokenRegistry();
  private sessionOrchestration: SessionOrchestrationMcpService | null;
  private computerUse: ComputerUseService | null;
  private remoteSsh: RemoteSshService | null;
  private sessionToolPolicyResolver:
    | ((sessionId: string | null) => Promise<SessionMcpToolPolicy | null>)
    | null = null;
  private server: http.Server | null = null;
  private port: number | null = null;

  constructor(options: {
    browser: PreviewBrowserController;
    screenshotsDir?: string;
    sessionOrchestration?: SessionOrchestrationMcpService | null;
    computerUse?: ComputerUseService | null;
    remoteSsh?: RemoteSshService | null;
    resolveSessionToolPolicy?:
      | ((sessionId: string | null) => Promise<SessionMcpToolPolicy | null>)
      | null;
    onRevealPreview?: () => void;
    logger?: DiagnosticsLogger;
  }) {
    this.browser = options.browser;
    this.screenshotsDir = options.screenshotsDir;
    this.sessionOrchestration = options.sessionOrchestration ?? null;
    this.computerUse = options.computerUse ?? null;
    this.remoteSsh = options.remoteSsh ?? null;
    this.sessionToolPolicyResolver = options.resolveSessionToolPolicy ?? null;
    this.onRevealPreview = options.onRevealPreview;
    this.logger = options.logger;
  }

  setSessionToolPolicyResolver(
    resolver: ((sessionId: string | null) => Promise<SessionMcpToolPolicy | null>) | null,
  ): void {
    this.sessionToolPolicyResolver = resolver;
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
  }

  private persistScreenshot(dataBase64: string): string | null {
    if (!this.screenshotsDir) return null;
    try {
      fs.mkdirSync(this.screenshotsDir, { recursive: true });
      const fileName = `screenshot-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.png`;
      const fullPath = path.join(this.screenshotsDir, fileName);
      fs.writeFileSync(fullPath, Buffer.from(dataBase64, "base64"));

      // Prune oldest screenshots to avoid unbounded disk growth
      const entries = fs
        .readdirSync(this.screenshotsDir)
        .filter((f) => f.startsWith("screenshot-") && f.endsWith(".png"))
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

  private sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
    if (res.writableEnded || res.destroyed) return;
    const payload = JSON.stringify(body);
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(payload),
      "Cache-Control": "no-store",
    });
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

    const rawToken = extractBearerToken(req.headers.authorization);
    if (!rawToken) {
      this.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    const boundSessionId = this.sessionTokens.resolveSessionId(rawToken);
    const isDefaultToken = boundSessionId === null && safeTokenEquals(rawToken, this.token);
    if (boundSessionId === null && !isDefaultToken) {
      this.sendJson(res, 401, { error: "Unauthorized" });
      return;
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
      this.sendJson(res, 200, { jsonrpc: "2.0", id, result });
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
          policy,
        });
        const parts: string[] = [];
        if (selected.includeBrowser) {
          parts.push(
            "AGY Desktop built-in interactive browser (right-side Preview panel). Use browser_open / browser_navigate to show pages live to the user, browser_snapshot to read text and get element ref IDs (e1, e2...), browser_click / browser_type / browser_press / browser_scroll to interact, and browser_screenshot to visually inspect pages.",
          );
        }
        if (selected.includeOrchestration) {
          parts.push(
            "Cross-session orchestration is enabled: use delegate_task/task_status/task_cancel to run child subagent sessions (delegate_task blocks by default until child subagents complete so the parent session waits for their results before continuing; parallel delegate_task calls in the same turn execute concurrently) and session_list/session_read/session_send/session_wait/session_launch/session_interrupt to inspect and coordinate other desktop sessions.",
          );
        }
        if (selected.includeComputerUse) {
          parts.push(
            "Guarded Computer Use tools (computer_status/computer_list_sources/computer_screenshot/computer_open_url/computer_focus_window) are available when enabled with an active user lease.",
          );
        }
        if (selected.includeRemoteSsh) {
          parts.push(
            "Remote SSH workspace tools (ssh_list_hosts/ssh_list_dir/ssh_read_file/ssh_exec) are available for configured SSH hosts.",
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
          policy,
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
        if (this.sessionOrchestration?.isOrchestrationTool(name)) {
          return await this.sessionOrchestration.handleToolCall(
            name,
            args,
            callerSessionId,
            signal,
          );
        }
        if (this.computerUse && name.startsWith("computer_")) {
          return await this.handleComputerUseToolCall(name, args, callerSessionId);
        }
        if (this.remoteSsh && name.startsWith("ssh_")) {
          return await this.handleRemoteSshToolCall(name, args, callerSessionId);
        }
        return await this.handleToolCall(name, args);
      }
      default: {
        const err = new Error(`Method not found: ${method}`) as Error & { rpcCode?: number };
        err.rpcCode = -32601;
        throw err;
      }
    }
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
      if (name === "computer_status") {
        const policy = await cu.getPolicyState();
        return { content: [{ type: "text", text: JSON.stringify(policy, null, 2) }] };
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
      if (name === "computer_screenshot") {
        const res = await cu.executeAction({
          kind: "screenshot",
          sessionId: callerSessionId,
          windowTitle: asString(args.windowTitle),
          targetProcess: asString(args.targetProcess),
        });
        if (!res.ok || !res.capturedDataUrl) {
          return { content: [{ type: "text", text: res.message }], isError: true };
        }
        const base64 = res.capturedDataUrl.replace(/^data:image\/\w+;base64,/, "");
        const savedPath = this.persistScreenshot(base64);
        const lines = [
          `${res.message} (remainingSteps=${res.check.remainingSteps})`,
          ...(savedPath
            ? [
                `Saved file: ${savedPath}`,
                `To display this screenshot inline, embed as Markdown: ![Desktop Screenshot](${savedPath})`,
              ]
            : []),
        ];
        return {
          content: [
            { type: "text", text: lines.join("\n") },
            { type: "image", data: base64, mimeType: "image/png" },
          ],
        };
      }
      if (name === "computer_open_url") {
        const url = asString(args.url)?.trim();
        if (!url) return { content: [{ type: "text", text: "'url' is required." }], isError: true };
        const res = await cu.executeAction({
          kind: "open_url",
          url,
          sessionId: callerSessionId,
        });
        return {
          content: [{ type: "text", text: res.message }],
          isError: !res.ok || undefined,
        };
      }
      if (name === "computer_focus_window") {
        const res = await cu.executeAction({
          kind: "focus_hint",
          windowTitle: asString(args.windowTitle),
          targetProcess: asString(args.targetProcess),
          sessionId: callerSessionId,
        });
        return {
          content: [{ type: "text", text: res.message }],
          isError: !res.ok || undefined,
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
        if (callerSessionId && this.sessionOrchestration) {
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
          const captionLines = [
            `Captured ${shot.width}x${shot.height} screenshot of "${shot.title}" (${shot.url}) [tabId=${shot.tabId}]`,
          ];
          if (savedPath) {
            captionLines.push(`Saved file: ${savedPath}`);
            captionLines.push(
              `To display this screenshot inline to the user, embed it as Markdown: ![Screenshot](${savedPath})`,
            );
          }
          return {
            content: [
              {
                type: "text",
                text: captionLines.join("\n"),
              },
              {
                type: "image",
                data: shot.dataBase64,
                mimeType: shot.mimeType,
              },
            ],
          };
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
