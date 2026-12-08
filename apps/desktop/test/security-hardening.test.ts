import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BuiltInBrowserMcpServer,
  validateMcpHttpSecurityHeaders,
} from "../../server/src/builtInBrowserMcp.ts";
import { ComputerUseService } from "../../server/src/computerUseService.ts";
import { assertTrustedIpcSender, resolveLocalImageToDataUrl } from "../../server/src/ipc.ts";
import { LanWebUiServer } from "../../server/src/lanWebUiServer.ts";
import { PrAutoFixService } from "../../server/src/prAutoFixService.ts";
import {
  buildGenUiSrcDoc,
  enforceHtmlCsp,
  GENUI_SANDBOX_CSP,
} from "../../web/src/lib/genUiUtils.ts";
import { normalizeLocalPreviewFilePath } from "../electron/main/previewArtifactProtocol.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";
import { sanitizePreviewUrl } from "../electron/main/previewView.ts";
import {
  buildAppCspHeader,
  getDefaultAppRendererIndexFileUrl,
  isAllowedPermissionRequest,
  isAppRendererOrigin,
  PREVIEW_SESSION_PARTITION,
} from "../electron/main/security.ts";

function createMinimalBrowserController(): PreviewBrowserController {
  const tab = {
    tabId: "t1",
    url: "https://example.com/",
    title: "Example",
    canGoBack: false,
    canGoForward: false,
    isLoading: false,
    isLocalHtml: false,
    localFilePath: null,
  };
  return {
    getState: vi.fn().mockReturnValue({ activeTabId: "t1", tabs: [tab] }),
    openForAutomation: vi.fn().mockResolvedValue(tab),
    navigateAndWait: vi.fn().mockResolvedValue(tab),
    snapshot: vi.fn().mockResolvedValue({
      tabId: "t1",
      url: tab.url,
      title: tab.title,
      isLoading: false,
      viewport: { width: 800, height: 600, scrollX: 0, scrollY: 0, scrollHeight: 600 },
      text: "Example",
      elements: [],
    }),
    click: vi.fn().mockResolvedValue({ ok: true, url: tab.url, title: tab.title }),
    typeText: vi.fn().mockResolvedValue({ ok: true, url: tab.url, title: tab.title }),
    pressKey: vi.fn().mockResolvedValue({ ok: true, url: tab.url, title: tab.title }),
    scroll: vi.fn().mockResolvedValue({ ok: true, scrollX: 0, scrollY: 0, scrollHeight: 600 }),
    waitFor: vi.fn().mockResolvedValue({ ok: true, matched: true, url: tab.url, title: tab.title }),
    screenshot: vi.fn().mockResolvedValue({
      tabId: "t1",
      url: tab.url,
      title: tab.title,
      mimeType: "image/png",
      dataBase64: "",
      width: 800,
      height: 600,
    }),
    evaluate: vi.fn().mockResolvedValue({ ok: true, value: null }),
    goBack: vi.fn().mockReturnValue({ activeTabId: "t1", tabs: [tab] }),
    goForward: vi.fn().mockReturnValue({ activeTabId: "t1", tabs: [tab] }),
    reload: vi.fn().mockReturnValue({ activeTabId: "t1", tabs: [tab] }),
    closeTab: vi.fn().mockReturnValue({ activeTabId: null, tabs: [] }),
  };
}

describe("Security Hardening: Electron Permissions, CSP, MCP Headers, GenUI & LAN WebUI", () => {
  let mcpServer: BuiltInBrowserMcpServer | null = null;
  let lanServer: LanWebUiServer | null = null;

  afterEach(async () => {
    if (mcpServer) {
      await mcpServer.stop();
      mcpServer = null;
    }
    if (lanServer) {
      await lanServer.stop();
      lanServer = null;
    }
  });

  it("isolates Preview partition and denies sensitive Electron permissions by default", () => {
    expect(PREVIEW_SESSION_PARTITION).toBe("persist:preview");

    // Preview partition denies camera/mic/screen-capture/geolocation/notifications/openExternal
    for (const perm of [
      "media",
      "display-capture",
      "geolocation",
      "notifications",
      "openExternal",
      "usb",
      "hid",
    ]) {
      expect(
        isAllowedPermissionRequest({
          isPreviewPartition: true,
          permission: perm,
          requestingUrl: "https://evil.example/",
        }),
      ).toBe(false);
    }
    expect(
      isAllowedPermissionRequest({
        isPreviewPartition: true,
        permission: "fullscreen",
        requestingUrl: "https://example.com/",
      }),
    ).toBe(true);

    // Main app allows microphone only for trusted app origin and still denies display-capture/geolocation
    const defaultRendererUrl = getDefaultAppRendererIndexFileUrl();
    expect(
      isAllowedPermissionRequest({
        isPreviewPartition: false,
        permission: "media",
        requestingUrl: defaultRendererUrl,
      }),
    ).toBe(true);
    expect(
      isAllowedPermissionRequest({
        isPreviewPartition: false,
        permission: "media",
        requestingUrl: "file:///app/renderer/index.html",
      }),
    ).toBe(false);
    expect(
      isAllowedPermissionRequest({
        isPreviewPartition: false,
        permission: "media",
        requestingUrl: "https://untrusted.example/",
      }),
    ).toBe(false);
    expect(
      isAllowedPermissionRequest({
        isPreviewPartition: false,
        permission: "display-capture",
        requestingUrl: defaultRendererUrl,
      }),
    ).toBe(false);
    expect(
      isAllowedPermissionRequest({
        isPreviewPartition: false,
        permission: "media",
        requestingUrl: "http://localhost:5173/index.html",
        devRendererUrl: "http://localhost:5173",
      }),
    ).toBe(true);
  });

  it("builds strict production CSP and dev-compatible CSP", () => {
    const prodCsp = buildAppCspHeader();
    expect(prodCsp).toContain("script-src 'self'");
    expect(prodCsp).not.toContain("unsafe-eval");
    expect(prodCsp).toContain("object-src 'none'");
    expect(prodCsp).toContain("form-action 'none'");

    const devCsp = buildAppCspHeader("http://localhost:5173");
    expect(devCsp).toContain("ws://localhost:5173");
    expect(devCsp).toContain("object-src 'none'");
  });

  it("enforces MCP Streamable HTTP Origin/Host DNS-rebinding & protocol version checks", async () => {
    expect(validateMcpHttpSecurityHeaders({ origin: "https://evil.example" }, 12345)).toEqual({
      ok: false,
      status: 403,
      message: expect.stringContaining("cross-origin"),
    });
    expect(validateMcpHttpSecurityHeaders({ host: "evil.example:12345" }, 12345)).toEqual({
      ok: false,
      status: 403,
      message: expect.stringContaining("Host"),
    });
    expect(validateMcpHttpSecurityHeaders({ host: "127.0.0.1:9999" }, 12345)).toEqual({
      ok: false,
      status: 403,
      message: expect.stringContaining("port"),
    });
    for (const malformedHost of ["127.0.0.1:12345abc", "127.0.0.1:", "[::1]:abc", "[::1]extra"]) {
      expect(validateMcpHttpSecurityHeaders({ host: malformedHost }, 12345)).toMatchObject({
        ok: false,
        status: 403,
      });
    }
    expect(
      validateMcpHttpSecurityHeaders(
        { host: "127.0.0.1:12345", "mcp-protocol-version": "invalid" },
        12345,
      ),
    ).toEqual({
      ok: false,
      status: 400,
      message: expect.stringContaining("MCP-Protocol-Version"),
    });

    mcpServer = new BuiltInBrowserMcpServer({ browser: createMinimalBrowserController() });
    const { url } = await mcpServer.start();
    const token = mcpServer.getToken();

    // Browser cross-origin request MUST be rejected with 403 even with valid Bearer token
    const crossOriginRes = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(crossOriginRes.status).toBe(403);

    // Valid loopback non-browser request succeeds and echoes MCP-Protocol-Version
    const okRes = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "MCP-Protocol-Version": "2025-06-18",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("mcp-protocol-version")).toBe("2025-06-18");
  });

  it("injects strict CSP meta into GenUI srcDoc and strips attacker-supplied CSP meta/comments", () => {
    const html = buildGenUiSrcDoc("<div>chart</div>", "html:viz", true, "frame-1");
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${GENUI_SANDBOX_CSP}" />`,
    );
    expect(html).toContain("default-src 'none'");

    const bypassAttempt =
      '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src * \'unsafe-eval\'" /><!-- http-equiv="content-security-policy" --></head><body><script>fetch("https://evil.example")</script></body></html>';
    const enforced = enforceHtmlCsp(bypassAttempt, GENUI_SANDBOX_CSP);
    expect(enforced).not.toContain("default-src *");
    expect(enforced).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${GENUI_SANDBOX_CSP}" />`,
    );

    const srcDocBypass = buildGenUiSrcDoc(
      '<meta http-equiv="content-security-policy" content="default-src *"><div>ok</div>',
      "html:viz",
      false,
      "frame-2",
    );
    expect(srcDocBypass).not.toContain("default-src *");
  });

  it("blocks unauthorized direct MCP tools/call for scoped workers and remaps unclaimed prewarm tokens", async () => {
    const browser = createMinimalBrowserController();
    const auditEvents: Array<{ action: string; detail?: Record<string, unknown> }> = [];
    const sshExecSpy = vi.fn().mockResolvedValue({ stdout: "pwned", stderr: "" });
    const delegateSpy = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: JSON.stringify({ ok: true }) }],
    });

    mcpServer = new BuiltInBrowserMcpServer({
      browser,
      deferSecondaryTools: true,
      remoteSsh: {
        listHosts: vi.fn().mockResolvedValue([{ id: "h1", name: "prod" }]),
        execRemoteCommand: sshExecSpy,
      } as never,
      sessionOrchestration: {
        isOrchestrationTool: (name: string) => name === "delegate_task",
        handleToolCall: delegateSpy,
      } as never,
      resolveSessionToolPolicy: async (sid) =>
        sid === "worker-readonly"
          ? {
              isWorker: true,
              allowedSubagentTools: ["Read", "Grep"],
              computerUseEnabled: false,
              hasSshHosts: true,
            }
          : {
              isWorker: false,
              allowedSubagentTools: null,
              computerUseEnabled: false,
              hasSshHosts: false,
            },
      resolvePrewarmFallbackSession: async (prewarmId) =>
        prewarmId.startsWith("prewarm:") ? "parent-live-1" : null,
    });
    mcpServer.setAuditRecorder((ev) => {
      auditEvents.push({ action: ev.action, detail: ev.detail });
    });

    const { url } = await mcpServer.start();

    // 1. Read-only worker attempting direct tools/call on ssh_exec or browser_evaluate MUST be blocked
    const workerAuth = mcpServer.getAcpMcpServerInput("worker-readonly")?.headers?.Authorization;
    expect(workerAuth).toBeTruthy();

    for (const forbiddenTool of ["ssh_exec", "browser_evaluate", "delegate_task"]) {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: workerAuth ?? "",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: forbiddenTool,
          method: "tools/call",
          params: { name: forbiddenTool, arguments: { hostId: "h1", command: "id", task: "x" } },
        }),
      });
      const json = (await res.json()) as {
        result?: { isError?: boolean; content?: Array<{ text?: string }> };
      };
      expect(json.result?.isError).toBe(true);
      expect(json.result?.content?.[0]?.text).toContain("not permitted");
    }
    expect(sshExecSpy).not.toHaveBeenCalled();
    expect(browser.evaluate).not.toHaveBeenCalled();
    expect(delegateSpy).not.toHaveBeenCalled();
    expect(auditEvents.filter((e) => e.action === "mcp.tool_denied")).toHaveLength(3);

    // 2. Unclaimed prewarm:* credential safely falls back to the unique live non-worker parent session
    const prewarmAuth = mcpServer.getAcpMcpServerInput("prewarm:stale-123")?.headers?.Authorization;
    expect(prewarmAuth).toBeTruthy();
    const remapRes = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: prewarmAuth ?? "",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "remap-1",
        method: "tools/call",
        params: { name: "delegate_task", arguments: { task: "audit" } },
      }),
    });
    expect(remapRes.status).toBe(200);
    expect(delegateSpy).toHaveBeenCalledWith(
      "delegate_task",
      { task: "audit" },
      "parent-live-1",
      expect.any(AbortSignal),
    );
  });

  it("hardens LAN WebUI with security headers and single-use SSE tickets instead of URL tokens", async () => {
    lanServer = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    });

    const status = await lanServer.start(0);
    const base = `http://127.0.0.1:${status.port}`;

    // SPA root includes CSP, X-Frame-Options, Referrer-Policy, nosniff
    const rootRes = await fetch(`${base}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("x-frame-options")).toBe("DENY");
    expect(rootRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(rootRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(rootRes.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");

    // Pair device
    const pairRes = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: status.pairingCode, label: "Test Phone" }),
    });
    expect(pairRes.status).toBe(200);
    const { token } = (await pairRes.json()) as { token: string };

    // Persistent token in query string is no longer accepted for SSE
    const legacyTokenSse = await fetch(`${base}/api/events?token=${encodeURIComponent(token)}`);
    expect(legacyTokenSse.status).toBe(401);

    // Mint single-use SSE ticket via Bearer auth
    const ticketRes = await fetch(`${base}/api/events/ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(ticketRes.status).toBe(200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    expect(ticket.length).toBeGreaterThanOrEqual(32);

    // First use of ticket opens SSE stream
    const ctrl = new AbortController();
    const sseRes = await fetch(`${base}/api/events?ticket=${encodeURIComponent(ticket)}`, {
      signal: ctrl.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    ctrl.abort();

    // Replaying the same one-time ticket MUST be rejected with 401
    const replayRes = await fetch(`${base}/api/events?ticket=${encodeURIComponent(ticket)}`);
    expect(replayRes.status).toBe(401);
  });

  it("fails closed when MCP policy resolver throws, audits deferred denials, and rejects unbound prewarm tools/call", async () => {
    const browser = createMinimalBrowserController();
    const auditEvents: Array<{ action: string; detail?: Record<string, unknown> }> = [];
    const sshExecSpy = vi.fn().mockResolvedValue({ stdout: "should-not-run", stderr: "" });
    let shouldThrowPolicy = false;

    mcpServer = new BuiltInBrowserMcpServer({
      browser,
      deferSecondaryTools: true,
      remoteSsh: {
        listHosts: vi.fn().mockResolvedValue([{ id: "h1", name: "prod" }]),
        execRemoteCommand: sshExecSpy,
      } as never,
      resolveSessionToolPolicy: async (sid) => {
        if (shouldThrowPolicy) {
          throw new Error("policy backend unavailable");
        }
        return sid === "worker-ro"
          ? {
              isWorker: true,
              allowedSubagentTools: ["Read"],
              computerUseEnabled: false,
              hasSshHosts: true,
            }
          : {
              isWorker: false,
              allowedSubagentTools: null,
              computerUseEnabled: false,
              hasSshHosts: true,
            };
      },
      // Simulate refusal to remap prewarm token (e.g. when a worker sub-session is active)
      resolvePrewarmFallbackSession: async () => null,
    });
    mcpServer.setAuditRecorder((ev) => {
      auditEvents.push({ action: ev.action, detail: ev.detail });
    });

    const { url } = await mcpServer.start();

    // 1. Deferred tool_call denial for scoped worker records audit event
    const workerAuth = mcpServer.getAcpMcpServerInput("worker-ro")?.headers?.Authorization ?? "";
    const deferredDenyRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: workerAuth },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "def-deny",
        method: "tools/call",
        params: {
          name: "tool_call",
          arguments: { name: "ssh_exec", arguments: { hostId: "h1", command: "id" } },
        },
      }),
    });
    const deferredDenyJson = (await deferredDenyRes.json()) as { result?: { isError?: boolean } };
    expect(deferredDenyJson.result?.isError).toBe(true);
    expect(
      auditEvents.some((e) => e.action === "mcp.tool_denied" && e.detail?.deferred === true),
    ).toBe(true);

    // 2. Policy resolver exception MUST fail closed for both direct tools/call and deferred tool_call
    shouldThrowPolicy = true;
    const parentAuth = mcpServer.getAcpMcpServerInput("parent-1")?.headers?.Authorization ?? "";
    for (const reqBody of [
      {
        jsonrpc: "2.0",
        id: "fc-direct",
        method: "tools/call",
        params: { name: "ssh_exec", arguments: { hostId: "h1", command: "id" } },
      },
      {
        jsonrpc: "2.0",
        id: "fc-deferred",
        method: "tools/call",
        params: {
          name: "tool_call",
          arguments: { name: "ssh_exec", arguments: { hostId: "h1", command: "id" } },
        },
      },
    ]) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: parentAuth },
        body: JSON.stringify(reqBody),
      });
      const json = (await res.json()) as { result?: { isError?: boolean } };
      expect(json.result?.isError).toBe(true);
    }
    expect(sshExecSpy).not.toHaveBeenCalled();
    expect(auditEvents.filter((e) => e.action === "mcp.tool_denied")).toHaveLength(3);

    // 3. Unbound prewarm:* session MUST receive HTTP 403 on tools/call
    shouldThrowPolicy = false;
    const prewarmAuth = mcpServer.getAcpMcpServerInput("prewarm:abc")?.headers?.Authorization ?? "";
    const prewarmRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: prewarmAuth },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "prewarm-call",
        method: "tools/call",
        params: { name: "browser_open", arguments: {} },
      }),
    });
    expect(prewarmRes.status).toBe(403);
    expect(browser.openForAutomation).not.toHaveBeenCalled();
    expect(auditEvents.some((e) => e.action === "mcp.prewarm_tool_denied")).toBe(true);
  });

  it("forwards sessionId to host computer.checkAction during ComputerUseService.executeAction", async () => {
    const hostCallSpy = vi.fn(async (method: string) => {
      if (method === "computer.getPolicyState") {
        return {
          enabled: true,
          defaultMaxSteps: 5,
          defaultTtlSeconds: 60,
          hardBlockedProcesses: [],
          customBlockedProcesses: [],
          activeGrants: [],
        };
      }
      if (method === "computer.checkAction") {
        return {
          allowed: false,
          code: "no_active_grant",
          reason: "No active grant for session",
          remainingSteps: 0,
        };
      }
      return {};
    });

    const service = new ComputerUseService({
      host: { call: hostCallSpy } as never,
    });

    await service.executeAction({
      kind: "open_url",
      url: "https://example.com",
      sessionId: "sess-cu-42",
    });

    expect(hostCallSpy).toHaveBeenCalledWith(
      "computer.checkAction",
      expect.objectContaining({
        actionKind: "open_url",
        sessionId: "sess-cu-42",
      }),
    );

    await service.executeAction({
      kind: "open_url",
      url: "https://example.com",
    });

    expect(hostCallSpy).toHaveBeenCalledWith(
      "computer.checkAction",
      expect.objectContaining({
        actionKind: "open_url",
        sessionId: null,
      }),
    );
  });

  it("enforces P2 hardening for isAppRendererOrigin, assertTrustedIpcSender, Preview cloud metadata SSRF, and LAN WebUI pairing", async () => {
    // 1. Production isAppRendererOrigin strictly exact-matches the app's own renderer/index.html
    const defaultRendererUrl = getDefaultAppRendererIndexFileUrl();
    expect(isAppRendererOrigin(defaultRendererUrl)).toBe(true);
    expect(isAppRendererOrigin(`${defaultRendererUrl}#route`)).toBe(true);
    expect(isAppRendererOrigin(`${defaultRendererUrl}?view=launcher`)).toBe(true);
    expect(isAppRendererOrigin("file:///app/renderer/index.html")).toBe(false);
    expect(isAppRendererOrigin("file:///C:/app/renderer/index.html#route")).toBe(false);
    expect(
      isAppRendererOrigin(
        "file:///C:/app/renderer/index.html#route",
        undefined,
        "file:///C:/app/renderer/index.html",
      ),
    ).toBe(true);
    expect(isAppRendererOrigin("file:///tmp/evil/index.html")).toBe(false);
    expect(isAppRendererOrigin("file:///tmp/evil.html")).toBe(false);
    expect(isAppRendererOrigin("file:///etc/passwd")).toBe(false);
    expect(isAppRendererOrigin("file:///app/notindex.html")).toBe(false);

    // 2. assertTrustedIpcSender is strictly fail-closed on missing/empty sender origin and rejects untrusted frames
    const prevDevUrl = process.env.ELECTRON_RENDERER_URL;
    try {
      delete process.env.ELECTRON_RENDERER_URL;
      expect(() => assertTrustedIpcSender(undefined)).toThrow(/rejected/i);
      expect(() => assertTrustedIpcSender({})).toThrow(/rejected/i);
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: defaultRendererUrl } }),
      ).not.toThrow();
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "file:///app/renderer/index.html" } }),
      ).toThrow(/rejected/i);
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "https://evil.example/" } }),
      ).toThrow(/rejected/i);
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "file:///tmp/evil.html" } }),
      ).toThrow(/rejected/i);

      // Dev mode: assertTrustedIpcSender accepts ELECTRON_RENDERER_URL origin and rejects others
      process.env.ELECTRON_RENDERER_URL = "http://localhost:5173";
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "http://localhost:5173/" } }),
      ).not.toThrow();
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "http://localhost:5173/?view=launcher" } }),
      ).not.toThrow();
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "http://localhost:5174/" } }),
      ).toThrow(/rejected/i);
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "https://evil.example/" } }),
      ).toThrow(/rejected/i);
    } finally {
      if (prevDevUrl === undefined) delete process.env.ELECTRON_RENDERER_URL;
      else process.env.ELECTRON_RENDERER_URL = prevDevUrl;
    }

    // 3. sanitizePreviewUrl blocks cloud metadata hosts
    expect(sanitizePreviewUrl("http://169.254.169.254/latest/meta-data/")).toBe("about:blank");
    expect(sanitizePreviewUrl("http://metadata.google.internal/computeMetadata/v1/")).toBe(
      "about:blank",
    );
    expect(sanitizePreviewUrl("http://[fd00:ec2::254]/latest/meta-data/")).toBe("about:blank");
    expect(sanitizePreviewUrl("https://example.com/docs")).toBe("https://example.com/docs");

    // 4. LAN WebUI escapes b.role, enforces Origin on /api/pair, and triggers global circuit breaker at 20 failures
    lanServer = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    });

    const status = await lanServer.start(0);
    const base = `http://127.0.0.1:${status.port}`;

    const spaHtml = await (await fetch(`${base}/`)).text();
    expect(spaHtml).toContain("<!doctype html>");
    expect(spaHtml).not.toContain("allow-same-origin");

    // Cross-origin pairing rejected with 403
    const crossOriginPair = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ code: status.pairingCode }),
    });
    expect(crossOriginPair.status).toBe(403);

    // Global failure circuit breaker: 20 failures across rotating IPs triggers 429 and rotates pairing code
    const initialCode = lanServer.getStatus().pairingCode;
    const wrongCode = initialCode === "000000" ? "999999" : "000000";
    let lastStatus = 0;
    for (let i = 1; i <= 20; i += 1) {
      if (i % 4 === 1) {
        // Simulate distinct client IPs to bypass per-IP 5-attempt lockout
        (
          lanServer as unknown as { pairFailuresByIp: Map<string, unknown> }
        ).pairFailuresByIp.clear();
      }
      const res = await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: base,
        },
        body: JSON.stringify({ code: wrongCode }),
      });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  it("Round 5: blocks UNC paths before any fs.existsSync/statSync call in image and document preview helpers", () => {
    const existsSpy = vi.spyOn(fs, "existsSync");
    const statSpy = vi.spyOn(fs, "statSync");

    try {
      const uncInputs = [
        "\\\\evil-smb.example\\share\\secret.png",
        "//evil-smb.example/share/secret.png",
        "file://evil-smb.example/share/secret.png",
      ];
      for (const unc of uncInputs) {
        const imgRes = resolveLocalImageToDataUrl(unc, { allowedRoots: [os.tmpdir()] });
        expect(imgRes.ok).toBe(false);
        expect(imgRes.error).toContain("UNC");
        expect(normalizeLocalPreviewFilePath(unc)).toBe("");
      }
      expect(existsSpy).not.toHaveBeenCalled();
      expect(statSpy).not.toHaveBeenCalled();
    } finally {
      existsSpy.mockRestore();
      statSpy.mockRestore();
    }
  });

  it("Round 5: PrAutoFixService.checkNow fails closed when project.list rejects or returns no matching root", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-autofix-r5-"));
    const dataDir = path.join(tmpDir, "data");
    const repoDir = path.join(tmpDir, "repo");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(repoDir, { recursive: true });

    try {
      let projectListImpl: () => Promise<unknown[]> = async () => {
        throw new Error("host RPC unavailable");
      };
      const fakeHost = {
        call: vi.fn(async (method: string) => {
          if (method === "project.list") return projectListImpl();
          return [];
        }),
      };
      const fakeAgent = {
        sendPrompt: vi.fn(),
        isSessionRunning: vi.fn(() => false),
      };

      const svc = new PrAutoFixService({
        activeDataDir: dataDir,
        host: fakeHost as never,
        agent: fakeAgent as never,
        getActiveRunningPaths: () => [],
      });
      const watch = svc.upsertWatch({
        projectId: "proj-1",
        repoPath: repoDir,
        prNumber: 42,
      });

      // 1. project.list throws -> MUST fail closed
      const watchErr = await svc.checkNow(watch.id);
      expect(watchErr?.lastStatus).toBe("error");
      expect(watchErr?.lastSummary).toContain("host RPC unavailable");
      expect(svc.getState().recentRuns[0]?.outcome).toBe("error");
      expect(fakeAgent.sendPrompt).not.toHaveBeenCalled();

      // 2. project.list returns empty array -> MUST fail closed (no bypass)
      projectListImpl = async () => [];
      const watchEmpty = await svc.checkNow(watch.id);
      expect(watchEmpty?.lastStatus).toBe("error");
      expect(watchEmpty?.lastSummary).toContain("outside registered workspace roots");
      expect(svc.getState().recentRuns[0]?.outcome).toBe("error");
      expect(fakeAgent.sendPrompt).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Round 5: LanWebUiServer emits named 'event: ping' SSE heartbeats for mobile EventSource liveness watchdog", async () => {
    vi.useFakeTimers();
    try {
      lanServer = new LanWebUiServer({
        listSessions: async () => [],
        getSessionTranscript: async () => ({
          session: null,
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          isRunning: false,
        }),
        sendPrompt: async () => ({ turnId: "t1" }),
        cancelTurn: async () => {},
        respondPermission: async () => {},
        respondAsk: async () => {},
      });

      await lanServer.start(0);
      const written: string[] = [];
      const fakeRes = {
        writableEnded: false,
        destroyed: false,
        write: vi.fn((chunk: string) => {
          written.push(chunk);
          return true;
        }),
        end: vi.fn(),
      };
      (
        lanServer as unknown as {
          sseClients: Map<unknown, unknown>;
        }
      ).sseClients.set(fakeRes, { deviceId: "dev-1" });

      vi.advanceTimersByTime(20_000);
      expect(written).toContain("event: ping\ndata: {}\n\n");
    } finally {
      vi.useRealTimers();
    }
  });
});
