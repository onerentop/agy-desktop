import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BuiltInBrowserMcpServer,
  validateMcpHttpSecurityHeaders,
} from "../electron/main/builtInBrowserMcp.ts";
import { LanWebUiServer } from "../electron/main/lanWebUiServer.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";
import {
  buildAppCspHeader,
  isAllowedPermissionRequest,
  PREVIEW_SESSION_PARTITION,
} from "../electron/main/security.ts";
import { buildGenUiSrcDoc, GENUI_SANDBOX_CSP } from "../src/lib/genUiUtils.ts";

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
    expect(
      isAllowedPermissionRequest({
        isPreviewPartition: false,
        permission: "media",
        requestingUrl: "file:///app/renderer/index.html",
      }),
    ).toBe(true);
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
        requestingUrl: "file:///app/renderer/index.html",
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

  it("injects strict CSP meta into GenUI srcDoc", () => {
    const html = buildGenUiSrcDoc("<div>chart</div>", "html:viz", true, "frame-1");
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${GENUI_SANDBOX_CSP}" />`,
    );
    expect(html).toContain("default-src 'none'");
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
});
