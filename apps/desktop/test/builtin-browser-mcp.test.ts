import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: vi.fn().mockReturnValue(os.tmpdir()) },
  dialog: {},
  ipcMain: { handle: vi.fn() },
  shell: { openExternal: vi.fn(), openPath: vi.fn(), showItemInFolder: vi.fn() },
  WebContentsView: class MockWebContentsView {},
}));

import {
  BUILT_IN_BROWSER_MCP_NAME,
  BuiltInBrowserMcpServer,
} from "../electron/main/builtInBrowserMcp.ts";
import { resolveLocalImageToDataUrl } from "../electron/main/ipc.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";
import { markdownUrlTransform } from "../src/lib/protocolMarkers.ts";

function createMockController(): PreviewBrowserController {
  return {
    getState: vi.fn().mockReturnValue({
      activeTabId: "tab-1",
      tabs: [
        {
          tabId: "tab-1",
          url: "https://www.baidu.com/",
          title: "百度一下，你就知道",
          canGoBack: false,
          canGoForward: false,
          isLoading: false,
          isLocalHtml: false,
          localFilePath: null,
        },
      ],
    }),
    openForAutomation: vi.fn().mockResolvedValue({
      tabId: "tab-1",
      url: "https://www.baidu.com/",
      title: "百度一下，你就知道",
      canGoBack: false,
      canGoForward: false,
      isLoading: false,
      isLocalHtml: false,
      localFilePath: null,
    }),
    navigateAndWait: vi.fn().mockResolvedValue({
      tabId: "tab-1",
      url: "https://example.com/",
      title: "Example Domain",
      canGoBack: true,
      canGoForward: false,
      isLoading: false,
      isLocalHtml: false,
      localFilePath: null,
    }),
    snapshot: vi.fn().mockResolvedValue({
      tabId: "tab-1",
      url: "https://www.baidu.com/",
      title: "百度一下，你就知道",
      isLoading: false,
      viewport: { width: 900, height: 700, scrollX: 0, scrollY: 0, scrollHeight: 1200 },
      text: "百度一下，你就知道",
      elements: [
        {
          ref: "e1",
          tag: "input",
          type: "text",
          name: "搜索框",
          rect: { x: 100, y: 120, width: 400, height: 40 },
        },
        {
          ref: "e2",
          tag: "button",
          name: "百度一下",
          rect: { x: 510, y: 120, width: 100, height: 40 },
        },
      ],
    }),
    click: vi.fn().mockResolvedValue({
      ok: true,
      clicked: "百度一下",
      url: "https://www.baidu.com/s?wd=test",
      title: "test_百度搜索",
    }),
    typeText: vi.fn().mockResolvedValue({
      ok: true,
      url: "https://www.baidu.com/s?wd=AGY",
      title: "AGY_百度搜索",
    }),
    pressKey: vi.fn().mockResolvedValue({
      ok: true,
      url: "https://www.baidu.com/",
      title: "百度一下，你就知道",
    }),
    scroll: vi.fn().mockResolvedValue({
      ok: true,
      scrollX: 0,
      scrollY: 500,
      scrollHeight: 2000,
    }),
    waitFor: vi.fn().mockResolvedValue({
      ok: true,
      matched: true,
      url: "https://www.baidu.com/s?wd=AGY",
      title: "AGY_百度搜索",
    }),
    screenshot: vi.fn().mockResolvedValue({
      tabId: "tab-1",
      url: "https://www.baidu.com/",
      title: "百度一下，你就知道",
      mimeType: "image/png",
      dataBase64:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      width: 900,
      height: 700,
    }),
    evaluate: vi.fn().mockResolvedValue({ value: { ok: true, count: 42 } }),
    goBack: vi.fn(),
    goForward: vi.fn(),
    reload: vi.fn(),
    closeTab: vi.fn().mockReturnValue({ activeTabId: null, tabs: [] }),
    waitForAttachment: vi.fn().mockResolvedValue(true),
  };
}

const activeServers: BuiltInBrowserMcpServer[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) await srv.stop();
  }
});

describe("BuiltInBrowserMcpServer (Streamable HTTP MCP)", () => {
  it("enforces Bearer auth, completes MCP handshake, and exposes ACP server config", async () => {
    const browser = createMockController();
    const onRevealPreview = vi.fn();
    const server = new BuiltInBrowserMcpServer({ browser, onRevealPreview });
    activeServers.push(server);

    const { port, url } = await server.start();
    expect(port).toBeGreaterThan(0);
    expect(url).toBe(`http://127.0.0.1:${port}/mcp`);

    const acpInput = server.getAcpMcpServerInput();
    expect(acpInput).toEqual({
      name: BUILT_IN_BROWSER_MCP_NAME,
      transport: "http",
      url,
      headers: { Authorization: `Bearer ${server.getToken()}` },
      enabled: true,
    });

    // Reject missing or wrong Authorization header
    const unauth = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(unauth.status).toBe(401);

    const wrongToken = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer wrong-token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(wrongToken.status).toBe(401);

    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${server.getToken()}`,
    };

    // agy acp sends server/discover before initialize
    const discoverRes = await fetch(url, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "server/discover" }),
    });
    expect(discoverRes.status).toBe(200);
    expect(await discoverRes.json()).toEqual({ jsonrpc: "2.0", id: 0, result: {} });

    // initialize
    const initRes = await fetch(url, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25" },
      }),
    });
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      result: { protocolVersion: string; serverInfo: { name: string } };
    };
    expect(initJson.result.protocolVersion).toBe("2025-11-25");
    expect(initJson.result.serverInfo.name).toBe(BUILT_IN_BROWSER_MCP_NAME);

    // notifications/initialized returns 202 Accepted
    const notifRes = await fetch(url, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect(notifRes.status).toBe(202);

    // tools/list returns all 12 browser automation tools
    const listRes = await fetch(url, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    const toolNames = listJson.result.tools.map((t) => t.name);
    expect(toolNames).toContain("browser_open");
    expect(toolNames).toContain("browser_navigate");
    expect(toolNames).toContain("browser_snapshot");
    expect(toolNames).toContain("browser_click");
    expect(toolNames).toContain("browser_type");
    expect(toolNames).toContain("browser_screenshot");
    expect(toolNames).toHaveLength(12);
  });

  it("dispatches browser tool calls, reveals Preview panel, and returns PNG image content", async () => {
    const browser = createMockController();
    const onRevealPreview = vi.fn();
    const server = new BuiltInBrowserMcpServer({ browser, onRevealPreview });
    activeServers.push(server);
    const { url } = await server.start();

    const callTool = async (id: number, name: string, args: Record<string, unknown> = {}) => {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${server.getToken()}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      return (await res.json()) as {
        result: {
          content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
          isError?: boolean;
        };
      };
    };

    const openRes = await callTool(10, "browser_open", { url: "https://www.baidu.com" });
    expect(openRes.result.isError).toBeUndefined();
    expect(browser.openForAutomation).toHaveBeenCalledWith({
      url: "https://www.baidu.com",
      newTab: undefined,
      timeoutMs: undefined,
    });
    expect(onRevealPreview).toHaveBeenCalledTimes(1);

    const typeRes = await callTool(11, "browser_type", {
      ref: "e1",
      text: "AGY Desktop",
      submit: true,
    });
    expect(typeRes.result.isError).toBeUndefined();
    expect(browser.typeText).toHaveBeenCalledWith({
      ref: "e1",
      selector: undefined,
      text: "AGY Desktop",
      clear: undefined,
      submit: true,
      tabId: undefined,
    });

    const shotRes = await callTool(12, "browser_screenshot", {});
    expect(shotRes.result.isError).toBeUndefined();
    expect(browser.waitForAttachment).toHaveBeenCalled();
    expect(shotRes.result.content).toHaveLength(2);
    expect(shotRes.result.content[0]?.type).toBe("text");
    expect(shotRes.result.content[1]).toEqual({
      type: "image",
      mimeType: "image/png",
      data: expect.stringMatching(/^iVBORw0KGgo/),
    });

    const badNav = await callTool(13, "browser_navigate", {});
    expect(badNav.result.isError).toBe(true);
    expect(badNav.result.content[0]?.text).toContain("required");
  });

  it("persists browser screenshots to disk and safely resolves local Markdown images to data URLs", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-browser-shot-"));
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-outside-"));
    try {
      const screenshotsDir = path.join(tempDir, "browser-screenshots");
      const browser = createMockController();
      const server = new BuiltInBrowserMcpServer({ browser, screenshotsDir });
      activeServers.push(server);
      const { url } = await server.start();

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${server.getToken()}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 20,
          method: "tools/call",
          params: { name: "browser_screenshot", arguments: {} },
        }),
      });
      const json = (await res.json()) as {
        result: { content: Array<{ type: string; text?: string }> };
      };
      const caption = json.result.content[0]?.text ?? "";
      const savedMatch = /Saved file:\s+(.+)/.exec(caption);
      expect(savedMatch?.[1]).toBeTruthy();
      const savedPath = savedMatch?.[1]?.trim() ?? "";
      expect(fs.existsSync(savedPath)).toBe(true);

      // Resolves absolute path, file:// URI, and relative filename within workspace/allowed dirs
      const byAbs = resolveLocalImageToDataUrl(savedPath, { allowedRoots: [tempDir] });
      expect(byAbs.ok).toBe(true);
      expect(byAbs.dataUrl).toMatch(/^data:image\/png;base64,/);

      const byFileUri = resolveLocalImageToDataUrl(pathToFileURL(savedPath).href, {
        allowedRoots: [tempDir],
      });
      expect(byFileUri.ok).toBe(true);

      const relImg = path.join(tempDir, "shanghai_weather.png");
      fs.copyFileSync(savedPath, relImg);
      const byRel = resolveLocalImageToDataUrl("shanghai_weather.png", {
        workspacePath: tempDir,
        allowedRoots: [],
      });
      expect(byRel.ok).toBe(true);
      expect(byRel.resolvedPath).toBe(relImg);

      // Rejects images outside allowed directories and non-image extensions
      const outsideImg = path.join(outsideDir, "secret.png");
      fs.copyFileSync(savedPath, outsideImg);
      const blocked = resolveLocalImageToDataUrl(outsideImg, { allowedRoots: [tempDir] });
      expect(blocked.ok).toBe(false);

      const txtFile = path.join(tempDir, "notes.txt");
      fs.writeFileSync(txtFile, "hello", "utf8");
      const badExt = resolveLocalImageToDataUrl(txtFile, { allowedRoots: [tempDir] });
      expect(badExt.ok).toBe(false);

      // markdownUrlTransform preserves local paths & file:// URIs while blocking javascript:
      expect(markdownUrlTransform("file:///C:/Users/test/a.png", "src")).toBe(
        "file:///C:/Users/test/a.png",
      );
      expect(markdownUrlTransform("C:/Users/test/a.png", "src")).toBe("C:/Users/test/a.png");
      expect(markdownUrlTransform("shanghai_weather.png", "src")).toBe("shanghai_weather.png");
      expect(markdownUrlTransform("javascript:alert(1)", "href")).toBe("");
      expect(markdownUrlTransform("data:text/html;base64,PHNjcmlwdD4=", "src")).toBe("");
      expect(markdownUrlTransform("data:image/png;base64,AAAA", "src")).toBe(
        "data:image/png;base64,AAAA",
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});
