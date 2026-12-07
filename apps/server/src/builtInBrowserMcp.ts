import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import { VISUAL_RENDER_TOOL_NAME } from "@agy-desktop/shared";
import type { ComputerUseService } from "./computerUseService.ts";
import type { DesktopPreviewBrowserControllerPort as PreviewBrowserController } from "./desktopHostPorts.ts";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import type { SwarmBoardService } from "./fleet/swarmBoardService.ts";
import { executeBrowserToolCall, executeRemoteSshToolCall } from "./mcp/browserToolHandlers.ts";
import {
  ASK_BOT_TOOL_NAME,
  BOT_KNOWLEDGE_SEARCH_TOOL_NAME,
  BUILT_IN_BROWSER_MCP_NAME,
  canonicalizeMcpTools,
  LIST_AVAILABLE_BOTS_TOOL_NAME,
  MCP_TOOL_CALL_NAME,
  MCP_TOOL_SEARCH_NAME,
  MEMORY_RECALL_TOOL_NAME,
  MEMORY_REFLECT_TOOL_NAME,
  MEMORY_RETAIN_TOOL_NAME,
  ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
  ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
  type SessionMcpToolPolicy,
  selectMcpToolsForSession,
} from "./mcp/browserToolSchemas.ts";
import { executeComputerUseToolCall } from "./mcp/computerUseToolHandler.ts";
import {
  asNumber,
  asString,
  compactMcpToolResult,
  compactMcpToolText,
  DEFAULT_MAX_MCP_TEXT_CHARS,
  extractBearerToken,
  type JsonRpcRequest,
  type McpToolCallResult,
  readJsonBody,
  safeTokenEquals,
  validateMcpHttpSecurityHeaders,
} from "./mcp/mcpProtocolUtils.ts";
import { executeSwarmOrA2aToolCall, isSwarmOrA2aToolName } from "./mcp/swarmAndA2aTools.ts";
import type { A2aRemoteClient } from "./memory/a2aRemoteClient.ts";
import type { BotDelegationService } from "./memory/botDelegationService.ts";
import type { LongTermMemoryService } from "./memory/longTermMemoryService.ts";
import type { RemoteSshService } from "./remoteSshService.ts";
import { ScreenshotHistoryWindow } from "./screenshotHistoryWindow.ts";
import {
  McpSessionTokenRegistry,
  type SessionOrchestrationMcpService,
} from "./sessionOrchestrationMcp.ts";
import type { VisualRenderStore } from "./visualRenderStore.ts";

export type { SessionMcpToolPolicy };
export {
  BUILT_IN_BROWSER_MCP_NAME,
  canonicalizeMcpTools,
  compactMcpToolText,
  DEFAULT_MAX_MCP_TEXT_CHARS,
  MCP_TOOL_CALL_NAME,
  MCP_TOOL_SEARCH_NAME,
  ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
  ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
  selectMcpToolsForSession,
  validateMcpHttpSecurityHeaders,
};

const MAX_SAVED_SCREENSHOTS = 100;
const MCP_SERVER_VERSION = "0.1.0";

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
  private longTermMemory: LongTermMemoryService | null;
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
    | ((input: { sessionId: string; type: "exit_plan" | "enter_plan"; payload: string }) => {
        ok: boolean;
        message: string;
      })
    | null = null;
  private botDelegation: BotDelegationService | null = null;
  private swarmBoard: SwarmBoardService | null = null;
  private a2aRemoteClient: A2aRemoteClient | null = null;
  private botKnowledgeHandler:
    | ((input: {
        sessionId: string | null;
        query: string;
        limit?: number;
      }) => Promise<{ ok: boolean; text: string }>)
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
    longTermMemory?: LongTermMemoryService | null;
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
    this.longTermMemory = options.longTermMemory ?? null;
    this.sessionAllowedRootsResolver = options.resolveSessionAllowedRoots ?? null;
    this.sessionToolPolicyResolver = options.resolveSessionToolPolicy ?? null;
    this.prewarmFallbackSessionResolver = options.resolvePrewarmFallbackSession ?? null;
    this.onRevealPreview = options.onRevealPreview;
    this.logger = options.logger;
  }

  setVisualRenderStore(store: VisualRenderStore | null): void {
    this.visualRenderStore = store;
  }

  setLongTermMemoryService(service: LongTermMemoryService | null): void {
    this.longTermMemory = service;
  }

  setBotDelegationService(service: BotDelegationService | null): void {
    this.botDelegation = service;
  }

  setSwarmBoardService(service: SwarmBoardService | null): void {
    this.swarmBoard = service;
  }

  setA2aRemoteClient(client: A2aRemoteClient | null): void {
    this.a2aRemoteClient = client;
  }

  setBotKnowledgeHandler(
    handler:
      | ((input: {
          sessionId: string | null;
          query: string;
          limit?: number;
        }) => Promise<{ ok: boolean; text: string }>)
      | null,
  ): void {
    this.botKnowledgeHandler = handler;
  }

  private selectToolsForPolicy(policy: SessionMcpToolPolicy | null, deferOverride?: boolean) {
    return selectMcpToolsForSession({
      hasSessionOrchestration: Boolean(this.sessionOrchestration),
      hasComputerUse: Boolean(this.computerUse),
      hasRemoteSsh: Boolean(this.remoteSsh),
      hasVisualRender: Boolean(this.visualRenderStore),
      hasOrchestratorHandoff: Boolean(this.orchestratorHandoffHandler),
      hasLongTermMemory: Boolean(this.longTermMemory),
      hasBotKnowledge: Boolean(this.botKnowledgeHandler),
      hasBotDelegation: Boolean(this.botDelegation),
      hasSwarmBoard: Boolean(this.swarmBoard),
      hasA2aRemote: Boolean(this.a2aRemoteClient),
      policy,
      deferSecondaryTools: deferOverride ?? this.deferSecondaryTools,
    });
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
      | ((input: { sessionId: string; type: "exit_plan" | "enter_plan"; payload: string }) => {
          ok: boolean;
          message: string;
        })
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
        const selected = this.selectToolsForPolicy(policy);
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
        if (selected.includeLongTermMemory) {
          parts.push(
            "Hindsight long-term memory is enabled for this session: use memory_recall to query past decisions/preferences, memory_retain to persist durable facts, and memory_reflect to synthesize accumulated mental models and observations.",
          );
        }
        if (selected.includeBotKnowledge) {
          parts.push(
            "Mounted Bot knowledge base is available: use bot_knowledge_search (via tool_call) to query mounted local reference documents.",
          );
        }
        if (selected.includeBotDelegation) {
          parts.push(
            "Specialist Bot delegation is available: use list_available_bots and ask_bot (via tool_call) to consult another specialist Bot within its strict permission ceiling.",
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
        const selected = this.selectToolsForPolicy(policy);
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
      const selected = this.selectToolsForPolicy(policy);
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
    } else if (
      this.longTermMemory &&
      (name === MEMORY_RECALL_TOOL_NAME ||
        name === MEMORY_RETAIN_TOOL_NAME ||
        name === MEMORY_REFLECT_TOOL_NAME)
    ) {
      const memRes = await this.longTermMemory.executeMcpMemoryTool(callerSessionId, name, args);
      result = {
        ...(memRes.ok ? {} : { isError: true }),
        content: [{ type: "text", text: memRes.text }],
      };
    } else if (this.botKnowledgeHandler && name === BOT_KNOWLEDGE_SEARCH_TOOL_NAME) {
      const kbRes = await this.botKnowledgeHandler({
        sessionId: callerSessionId,
        query: asString(args.query) ?? "",
        limit: asNumber(args.limit),
      });
      result = {
        ...(kbRes.ok ? {} : { isError: true }),
        content: [{ type: "text", text: kbRes.text }],
      };
    } else if (this.botDelegation && name === LIST_AVAILABLE_BOTS_TOOL_NAME) {
      const listRes = await this.botDelegation.listAvailableBots(callerSessionId);
      result = {
        ...(listRes.ok ? {} : { isError: true }),
        content: [{ type: "text", text: listRes.text }],
      };
    } else if (this.botDelegation && name === ASK_BOT_TOOL_NAME) {
      const askRes = await this.botDelegation.askBot({
        callerSessionId,
        botId: asString(args.botId) ?? "",
        question: asString(args.question) ?? "",
        context: asString(args.context),
      });
      result = {
        ...(askRes.ok ? {} : { isError: true }),
        content: [{ type: "text", text: askRes.text }],
      };
    } else if (isSwarmOrA2aToolName(name)) {
      result = await executeSwarmOrA2aToolCall(
        { swarmBoard: this.swarmBoard, a2aClient: this.a2aRemoteClient },
        name,
        args,
        callerSessionId,
      );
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
        content: [
          { type: "text", text: "Missing active session context for orchestrator handoff." },
        ],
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
    const selected = this.selectToolsForPolicy(policy, true);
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
    const selected = this.selectToolsForPolicy(policy);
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
  ): Promise<McpToolCallResult> {
    return executeComputerUseToolCall(
      {
        computerUse: this.computerUse,
        screenshotWindow: this.screenshotWindow,
        persistScreenshot: (dataBase64, mimeType) => this.persistScreenshot(dataBase64, mimeType),
      },
      name,
      args,
      callerSessionId,
    );
  }

  private async handleRemoteSshToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null,
  ): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
    return executeRemoteSshToolCall(
      {
        remoteSsh: this.remoteSsh,
        sessionOrchestration: this.sessionOrchestration,
        auditRecorder: this.auditRecorder,
      },
      name,
      args,
      callerSessionId,
    );
  }

  private async handleToolCall(
    name: string,
    args: Record<string, unknown>,
    callerSessionId: string | null = null,
  ): Promise<McpToolCallResult> {
    return executeBrowserToolCall(
      {
        browser: this.browser,
        screenshotWindow: this.screenshotWindow,
        logger: this.logger,
        onRevealPreview: this.onRevealPreview,
        revealAndWaitIfNeeded: () => this.revealAndWaitIfNeeded(),
        persistScreenshot: (dataBase64, mimeType) => this.persistScreenshot(dataBase64, mimeType),
      },
      name,
      args,
      callerSessionId,
    );
  }
}
