import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildVisualRenderSrcDoc,
  clampVisualRenderHeight,
  enforceVisualHtmlCsp,
  extractVisualRenderRef,
  getVisualThemeVariables,
  isValidVisualRenderId,
  isVisualRenderToolCall,
  VISUAL_RENDER_MAX_HTML_BYTES,
  VISUAL_RENDER_SANDBOX_CSP,
  VISUAL_RENDER_TOOL_NAME,
} from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BuiltInBrowserMcpServer,
  selectMcpToolsForSession,
} from "../../server/src/builtInBrowserMcp.ts";
import { LanWebUiServer } from "../../server/src/lanWebUiServer.ts";
import { buildEffectivePrompt } from "../../server/src/promptContext.ts";
import { VisualRenderStore } from "../../server/src/visualRenderStore.ts";
import {
  partitionLiveVisualRenders,
  projectTranscriptSegments,
} from "../../web/src/features/chat/turnProcessModel.ts";
import {
  buildGenUiSrcDoc,
  enforceHtmlCsp,
  GENUI_SANDBOX_CSP,
} from "../../web/src/lib/genUiUtils.ts";
import type { PreviewBrowserController } from "../electron/main/previewView.ts";

// Valid 1x1 transparent PNG
const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

describe("Visual Replies Stage 1 — shared visualRender, VisualRenderStore, MCP html_render & REST API", () => {
  const tempDirs: string[] = [];
  const serversToStop: Array<{ stop: () => Promise<void> }> = [];

  const mkTempDir = (prefix: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    while (serversToStop.length > 0) {
      const srv = serversToStop.pop();
      if (srv) await srv.stop();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces CSP past HTML comments and strips untrusted CSP meta tags", () => {
    const hostile = [
      "<!DOCTYPE html><html>",
      "<!-- <head><meta name='decoy' /></head> -->",
      "<head>",
      '  <meta http-equiv="Content-Security-Policy" content="default-src * unsafe-eval" />',
      "  <title>Test</title>",
      "</head>",
      "<body><h1>Chart</h1></body></html>",
    ].join("\n");

    const locked = enforceVisualHtmlCsp(hostile);
    expect(locked).not.toContain("unsafe-eval");
    const commentEnd = locked.indexOf("-->");
    const injectedIdx = locked.indexOf(`content="${VISUAL_RENDER_SANDBOX_CSP}"`);
    const realHeadIdx = locked.indexOf("<head>", commentEnd);
    expect(realHeadIdx).toBeGreaterThan(commentEnd);
    expect(injectedIdx).toBeGreaterThan(realHeadIdx);
    expect(injectedIdx).toBeLessThan(locked.indexOf("<title>Test</title>"));
  });

  it("builds theme-aware, auto-resizing, CSP-locked srcdoc for fragments, full docs, and SVGs", () => {
    const lightVars = getVisualThemeVariables(false);
    const darkVars = getVisualThemeVariables(true);
    expect(lightVars["--chart-1"]).toBeTruthy();
    expect(darkVars["--card"]).not.toBe(lightVars["--card"]);

    const fragDoc = buildVisualRenderSrcDoc('<div class="kpi">99.9%</div>', {
      isDark: false,
      frameId: "frame-1",
    });
    expect(fragDoc).toContain('id="agy-visual-theme"');
    expect(fragDoc).toContain("--chart-1:");
    expect(fragDoc).toContain("agy-visual-height");
    expect(fragDoc).toContain("agy-visual-theme");
    expect(fragDoc).toContain(VISUAL_RENDER_SANDBOX_CSP);

    const fullDoc = buildVisualRenderSrcDoc(
      "<!DOCTYPE html><html><head><title>Doc</title></head><body><section>OK</section></body></html>",
      { isDark: true, frameId: "frame-2" },
    );
    expect(fullDoc).toContain('data-theme="dark"');
    expect(fullDoc).toContain('id="agy-visual-theme"');
    expect(fullDoc).toContain("agy-visual-height");
    expect(fullDoc).toContain(VISUAL_RENDER_SANDBOX_CSP);

    const svgDoc = buildVisualRenderSrcDoc(
      '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
      {
        isDark: true,
        frameId: "frame-3",
        isSvg: true,
      },
    );
    expect(svgDoc).toContain('class="agy-svg-wrap"');
    expect(svgDoc).toContain(VISUAL_RENDER_SANDBOX_CSP);

    expect(clampVisualRenderHeight(10)).toBe(80);
    expect(clampVisualRenderHeight(9999)).toBe(2400);
    expect(clampVisualRenderHeight(undefined)).toBe(360);
    expect(isValidVisualRenderId("vis_abcdef123456")).toBe(true);
    expect(isValidVisualRenderId("../escape")).toBe(false);

    const toolObj = {
      title: `mcp__agy-browser__${VISUAL_RENDER_TOOL_NAME}`,
      output: JSON.stringify({
        ok: true,
        visualRender: { visualId: "vis_0123456789abcdef", title: "性能对比", height: 420 },
      }),
    };
    expect(isVisualRenderToolCall(toolObj)).toBe(true);
    expect(extractVisualRenderRef(toolObj)).toEqual({
      visualId: "vis_0123456789abcdef",
      title: "性能对比",
      height: 420,
    });
  });

  it("persists visuals securely, blocks traversal & out-of-root paths, and selectively inlines allowed local images", () => {
    const userDataDir = mkTempDir("agy-vis-ud-");
    const workspaceDir = mkTempDir("agy-vis-ws-");
    const outsideDir = mkTempDir("agy-vis-out-");

    const insideImg = path.join(workspaceDir, "chart.png");
    const outsideImg = path.join(outsideDir, "secret.png");
    fs.writeFileSync(insideImg, Buffer.from(SAMPLE_PNG_BASE64, "base64"));
    fs.writeFileSync(outsideImg, Buffer.from(SAMPLE_PNG_BASE64, "base64"));

    const insideHtmlFile = path.join(workspaceDir, "report.html");
    fs.writeFileSync(
      insideHtmlFile,
      `<div><img src="./chart.png" /><img src="${outsideImg}" /></div>`,
      "utf8",
    );
    const outsideHtmlFile = path.join(outsideDir, "evil.html");
    fs.writeFileSync(outsideHtmlFile, "<div>evil</div>", "utf8");

    const store = new VisualRenderStore(userDataDir);

    // 1. Save from allowed HTML file -> inlines workspace image, refuses outside image
    const fromFile = store.saveVisualRender({
      path: insideHtmlFile,
      title: "季度报告",
      height: 500,
      allowedRoots: [workspaceDir],
    });
    expect(isValidVisualRenderId(fromFile.visualId)).toBe(true);
    expect(fromFile.inlinedImages).toBe(1);

    const readOk = store.readVisualRender(fromFile.visualId);
    expect(readOk.ok).toBe(true);
    if (readOk.ok) {
      expect(readOk.html).toContain(`data:image/png;base64,${SAMPLE_PNG_BASE64}`);
      // Outside image must remain un-inlined (blocked by strict CSP in iframe)
      expect(readOk.html).toContain(outsideImg);
    }

    // 2. Path outside allowedRoots rejected
    expect(() =>
      store.saveVisualRender({
        path: outsideHtmlFile,
        title: "Escape",
        allowedRoots: [workspaceDir],
      }),
    ).toThrow(/outside allowed workspace roots/i);

    // 3. Invalid ID / traversal rejected with 400, missing returns 404
    expect(store.readVisualRender("../etc/passwd")).toMatchObject({ ok: false, status: 400 });
    expect(store.readVisualRender("vis_missing_123456")).toMatchObject({ ok: false, status: 404 });

    // 4. Oversized HTML rejected
    expect(() =>
      store.saveVisualRender({
        html: "a".repeat(VISUAL_RENDER_MAX_HTML_BYTES + 1),
        title: "Too big",
      }),
    ).toThrow(/exceeds max size/i);
  });

  it("exposes html_render as an Eager MCP tool, returns compact metadata, and injects prompt guidance on Turn 1 only", async () => {
    // Prompt guidance checks
    const zhTurn1 = buildEffectivePrompt({
      userText: "对比三个方案的优劣",
      sessionMode: "agent",
      preferredLocale: "zh-CN",
      skipStaticContext: false,
    });
    expect(zhTurn1).toContain("[内联视觉图表 — Visual Replies]");
    expect(zhTurn1).toContain("html_render");

    const turn2Skipped = buildEffectivePrompt({
      userText: "继续",
      sessionMode: "agent",
      preferredLocale: "zh-CN",
      skipStaticContext: true,
    });
    expect(turn2Skipped).not.toContain("Visual Replies");

    // Eager MCP selection check
    const deferredWithVisual = selectMcpToolsForSession({
      hasSessionOrchestration: true,
      hasComputerUse: false,
      hasRemoteSsh: false,
      hasVisualRender: true,
      policy: null,
      deferSecondaryTools: true,
    });
    expect(deferredWithVisual.includeVisualRender).toBe(true);
    expect(deferredWithVisual.tools.map((t) => t.name)).toContain(VISUAL_RENDER_TOOL_NAME);

    // Real BuiltInBrowserMcpServer JSON-RPC roundtrip
    const userDataDir = mkTempDir("agy-vis-mcp-");
    const store = new VisualRenderStore(userDataDir);
    const mockBrowser: PreviewBrowserController = {
      getState: vi.fn().mockReturnValue({ activeTabId: null, tabs: [] }),
      openForAutomation: vi.fn(),
      navigateAndWait: vi.fn(),
      snapshot: vi.fn(),
      click: vi.fn(),
      typeText: vi.fn(),
      pressKey: vi.fn(),
      scroll: vi.fn(),
      waitFor: vi.fn(),
      screenshot: vi.fn(),
      evaluate: vi.fn(),
      closeTab: vi.fn(),
      waitForAttachment: vi.fn().mockResolvedValue(true),
    };
    const mcp = new BuiltInBrowserMcpServer({
      browser: mockBrowser,
      visualRenderStore: store,
      deferSecondaryTools: true,
    });
    serversToStop.push(mcp);
    const { url } = await mcp.start();
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${mcp.getToken()}`,
    };

    const initRes = (await (
      await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      })
    ).json()) as { result: { instructions: string } };
    expect(initRes.result.instructions).toContain("html_render");

    const listRes = (await (
      await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
      })
    ).json()) as {
      result: {
        tools: Array<{
          name: string;
          inputSchema?: { required?: string[]; properties?: Record<string, unknown> };
        }>;
      };
    };
    expect(listRes.result.tools.map((t) => t.name)).toContain("html_render");

    // Guard against Antigravity 1.5.x schema collision: `agy acp` injects `toolSummary` into
    // every MCP tool's properties and appends it to `required`. Manually advertising `toolSummary`
    // produces duplicate `required` items that fail JSON Schema 2020-12 validation.
    for (const tool of listRes.result.tools) {
      const req = tool.inputSchema?.required ?? [];
      const props = tool.inputSchema?.properties ?? {};
      expect(new Set(req).size, `${tool.name} has duplicate required items`).toBe(req.length);
      expect(req, `${tool.name} must not declare reserved toolSummary in required`).not.toContain(
        "toolSummary",
      );
      expect(
        Object.keys(props),
        `${tool.name} must not declare reserved toolSummary in properties`,
      ).not.toContain("toolSummary");
      for (const field of req) {
        expect(
          props,
          `${tool.name} required field '${field}' missing from properties`,
        ).toHaveProperty(field);
      }
    }

    const callRes = (await (
      await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "html_render",
            arguments: {
              title: "性能趋势",
              html: '<div style="padding:16px">KPI 128ms</div>',
              height: 280,
              toolSummary: "Render latency chart",
            },
          },
        }),
      })
    ).json()) as { result: { content: Array<{ text: string }>; isError?: boolean } };
    expect(callRes.result.isError).toBeUndefined();
    const payloadText = callRes.result.content[0]?.text ?? "";
    expect(Buffer.byteLength(payloadText, "utf8")).toBeLessThan(400);
    const parsed = JSON.parse(payloadText) as {
      ok: boolean;
      visualRender: { visualId: string; title: string; height: number };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.visualRender.title).toBe("性能趋势");
    expect(parsed.visualRender.height).toBe(280);
    const persisted = store.readVisualRender(parsed.visualRender.visualId);
    expect(persisted.ok).toBe(true);
    if (persisted.ok) {
      expect(persisted.html).toContain("KPI 128ms");
    }
  });

  it("serves GET /api/visuals/:visualId behind LAN auth with 401/400/404/200 and exposes capabilities.visualRenders", async () => {
    const userDataDir = mkTempDir("agy-vis-lan-");
    const store = new VisualRenderStore(userDataDir);
    const saved = store.saveVisualRender({
      title: "远程图表",
      html: "<section>Remote Visual OK</section>",
      height: 320,
    });

    const srv = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      readVisualRender: (visualId) => store.readVisualRender(visualId),
    });
    serversToStop.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    // 1. Unauthenticated blocked with 401
    const unauth = await fetch(`${base}/api/visuals/${saved.visualId}`);
    expect(unauth.status).toBe(401);

    // Pair device
    const pairJson = (await (
      await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: st.pairingCode, label: "iPhone Visual" }),
      })
    ).json()) as { token: string };
    const headers = { Authorization: `Bearer ${pairJson.token}` };

    // 2. /api/status advertises capabilities.visualRenders = true
    const statusJson = (await (await fetch(`${base}/api/status`, { headers })).json()) as {
      capabilities: Record<string, boolean>;
    };
    expect(statusJson.capabilities.visualRenders).toBe(true);

    // 3. Invalid visualId -> 400
    const badRes = await fetch(`${base}/api/visuals/..%2Fsecret`, { headers });
    expect(badRes.status).toBe(400);

    // 4. Missing visualId -> 404
    const missRes = await fetch(`${base}/api/visuals/vis_nonexistent_999`, { headers });
    expect(missRes.status).toBe(404);

    // 5. Valid visualId -> 200 with cache, nosniff headers, and persisted title/height metadata
    const okRes = await fetch(`${base}/api/visuals/${saved.visualId}`, { headers });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toBe("private, max-age=300");
    expect(okRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await okRes.json()).toEqual({
      ok: true,
      visualId: saved.visualId,
      html: "<section>Remote Visual OK</section>",
      title: "远程图表",
      height: 320,
    });
  });

  it("hoists completed html_render tool calls out of collapsed process groups in both persisted segments and live streams", () => {
    const now = Date.now();
    const turnById = new Map([
      [
        "turn-v1",
        {
          id: "turn-v1",
          sessionId: "sess-v1",
          seq: 1,
          status: "completed" as const,
          userText: "对比方案",
          stopReason: "end_turn",
          startedAt: now - 2000,
          endedAt: now,
          inputTokens: 100,
          outputTokens: 200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0,
        },
      ],
    ]);

    const blocks = [
      {
        id: "b-user",
        sessionId: "sess-v1",
        turnId: "turn-v1",
        seq: 1,
        role: "user" as const,
        kind: "text" as const,
        payload: { text: "对比三个方案" },
        createdAt: now - 2000,
      },
      {
        id: "b-read",
        sessionId: "sess-v1",
        turnId: "turn-v1",
        seq: 2,
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-read-1",
          title: "File src/a.ts",
          kind: "read",
          status: "completed",
        },
        createdAt: now - 1500,
      },
      // Earlier in_progress snapshot of the same html_render call should NOT stay behind in process disclosure
      {
        id: "b-vis-running",
        sessionId: "sess-v1",
        turnId: "turn-v1",
        seq: 3,
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-vis-1",
          title: "mcp__agy-browser__html_render",
          kind: "other",
          status: "in_progress",
          rawInput: { title: "方案对比矩阵" },
        },
        createdAt: now - 1200,
      },
      {
        id: "b-vis-done",
        sessionId: "sess-v1",
        turnId: "turn-v1",
        seq: 4,
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-vis-1",
          title: "mcp__agy-browser__html_render",
          kind: "other",
          status: "completed",
          output: JSON.stringify({
            ok: true,
            visualRender: {
              visualId: "vis_0123456789abcdef",
              title: "方案对比矩阵",
              height: 410,
            },
          }),
        },
        createdAt: now - 900,
      },
      {
        id: "b-answer",
        sessionId: "sess-v1",
        turnId: "turn-v1",
        seq: 5,
        role: "assistant" as const,
        kind: "text" as const,
        payload: { text: "推荐采用方案 B。" },
        createdAt: now - 500,
      },
    ];

    const segments = projectTranscriptSegments(blocks, {
      projectPath: "/repo",
      turnById,
      showThinking: true,
    });

    expect(segments.map((s) => s.type)).toEqual(["block", "process", "visual_render", "block"]);
    const procSeg = segments[1];
    expect(procSeg?.type).toBe("process");
    if (procSeg?.type === "process") {
      expect(procSeg.summary.totalTools).toBe(1);
    }
    const visSeg = segments[2];
    expect(visSeg?.type).toBe("visual_render");
    if (visSeg?.type === "visual_render") {
      expect(visSeg.reference).toEqual({
        visualId: "vis_0123456789abcdef",
        title: "方案对比矩阵",
        height: 410,
      });
    }

    // Live stream partitioning separates completed html_render immediately while keeping normal tools in process
    const live = partitionLiveVisualRenders([
      {
        kind: "tool",
        id: "live-read",
        tool: { toolCallId: "tc-r", title: "File src/a.ts", kind: "read", status: "completed" },
      },
      {
        kind: "tool",
        id: "live-vis-start",
        tool: {
          toolCallId: "tc-v",
          title: "html_render",
          kind: "other",
          status: "in_progress",
        },
      },
      {
        kind: "tool",
        id: "live-vis-done",
        tool: {
          toolCallId: "tc-v",
          title: "html_render",
          kind: "other",
          status: "completed",
          output: JSON.stringify({
            ok: true,
            visualRender: { visualId: "vis_fedcba9876543210", title: "实时架构图", height: 320 },
          }),
        },
      },
    ]);
    expect(live.processEntries).toHaveLength(1);
    expect(live.visualRenders).toHaveLength(1);
    expect(live.visualRenders[0]?.reference.visualId).toBe("vis_fedcba9876543210");
  });

  it("aligns genUiUtils with shared Visual Replies theme tokens and verifies strict iframe sandbox on VisualRenderCard & GenUiCard", () => {
    const genDoc = buildGenUiSrcDoc("<div class='kpi'>42</div>", "html:viz", true, "g-1");
    expect(genDoc).toContain('id="agy-visual-theme"');
    expect(genDoc).toContain("--chart-1:");
    expect(genDoc).toContain("agy-visual-theme");
    expect(genDoc).toContain(GENUI_SANDBOX_CSP);
    expect(enforceHtmlCsp("<head></head><body>hi</body>")).toContain(GENUI_SANDBOX_CSP);

    for (const rel of ["src/features/chat/VisualRenderCard.tsx", "src/components/GenUiCard.tsx"]) {
      const src = fs.readFileSync(path.resolve(import.meta.dirname, "../../web", rel), "utf8");
      expect(src, `${rel} must never use allow-same-origin`).not.toContain("allow-same-origin");
      const sandboxes = [...src.matchAll(/sandbox="([^"]*)"/g)].map((m) => m[1]);
      expect(sandboxes.length).toBeGreaterThanOrEqual(2);
      for (const sb of sandboxes) {
        expect(sb).toBe("allow-scripts allow-forms");
      }
    }
  });

  it("blocks decoy <head> CSP bypasses, enforces form-action/base-uri, bounds repeated local image inlining, preserves data-src, and deduplicates persisted visualIds", () => {
    // 1. Sandbox CSP includes form-action 'none' and base-uri 'none'
    expect(VISUAL_RENDER_SANDBOX_CSP).toContain("form-action 'none'");
    expect(VISUAL_RENDER_SANDBOX_CSP).toContain("base-uri 'none'");

    // 2. Decoy <head> inside <script> or attribute value cannot bypass CSP injection
    const scriptDecoy = "<!DOCTYPE html><html><script>/* <head> */</script></html>";
    const enforcedScript = enforceVisualHtmlCsp(scriptDecoy);
    const cspNeedle = `<meta http-equiv="Content-Security-Policy" content="${VISUAL_RENDER_SANDBOX_CSP}" />`;
    expect(enforcedScript.indexOf(cspNeedle)).toBeGreaterThan(-1);
    expect(enforcedScript.indexOf(cspNeedle)).toBeLessThan(enforcedScript.indexOf("<script>"));

    const srcDocScript = buildVisualRenderSrcDoc(scriptDecoy, {
      isDark: false,
      frameId: "f-decoy-1",
    });
    expect(srcDocScript.indexOf(cspNeedle)).toBeGreaterThan(-1);
    expect(srcDocScript.indexOf(cspNeedle)).toBeLessThan(srcDocScript.indexOf("/* <head> */"));

    const attrDecoy = '<div title="<head>">content</div>';
    const enforcedAttr = enforceVisualHtmlCsp(attrDecoy);
    expect(enforcedAttr.indexOf(cspNeedle)).toBeGreaterThan(-1);
    expect(enforcedAttr.indexOf(cspNeedle)).toBeLessThan(
      enforcedAttr.indexOf('<div title="<head>">'),
    );

    const srcDocAttr = buildVisualRenderSrcDoc(attrDecoy, { isDark: true, frameId: "f-decoy-2" });
    expect(srcDocAttr.indexOf(cspNeedle)).toBeGreaterThan(-1);
    expect(srcDocAttr.indexOf(cspNeedle)).toBeLessThan(srcDocAttr.indexOf('<div title="<head>">'));

    // 3. Repeated local image references obey total byte budget (no OOM) & data-src is NEVER rewritten
    const userDataDir = mkTempDir("agy-vis-budget-ud-");
    const workspaceDir = mkTempDir("agy-vis-budget-ws-");
    const bigPng = path.join(workspaceDir, "big.png");
    // ~1.5 MB binary -> ~2.0 MB base64 data URI per occurrence; 8 MB budget allows at most 4 inlines
    fs.writeFileSync(bigPng, Buffer.alloc(1_500_000, 0x42));
    const smallPng = path.join(workspaceDir, "tiny.png");
    fs.writeFileSync(smallPng, Buffer.from(SAMPLE_PNG_BASE64, "base64"));

    const store = new VisualRenderStore(userDataDir);
    const repeatedHtml = [
      "<div>",
      ...Array.from({ length: 10 }, () => `<img src="${bigPng}" />`),
      `<img data-src="${smallPng}" src="https://example.com/remote.png" />`,
      `<img data-src="${smallPng}" src="${smallPng}" />`,
      "</div>",
    ].join("\n");

    const saved = store.saveVisualRender({
      html: repeatedHtml,
      title: "预算边界测试",
      allowedRoots: [workspaceDir],
    });
    // Must cap repeated large image inlining well below 10 (at most 4 big + 1 tiny = 5)
    expect(saved.inlinedImages).toBeGreaterThanOrEqual(3);
    expect(saved.inlinedImages).toBeLessThanOrEqual(5);
    expect(saved.byteLength).toBeLessThanOrEqual(12 * 1024 * 1024);

    const readBack = store.readVisualRender(saved.visualId);
    expect(readBack.ok).toBe(true);
    if (readBack.ok) {
      // data-src must remain completely untouched
      expect(readBack.html).toContain(
        `<img data-src="${smallPng}" src="https://example.com/remote.png" />`,
      );
      // second tag rewrites real src while preserving data-src intact
      expect(readBack.html).toContain(
        `<img data-src="${smallPng}" src="data:image/png;base64,${SAMPLE_PNG_BASE64}" />`,
      );
    }

    // 4. Desktop persisted projection deduplicates repeated visualId across blocks
    const now = Date.now();
    const dupBlocks = [
      {
        id: "b-dup-1",
        sessionId: "s-dup",
        turnId: "t-dup",
        seq: 1,
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-dup-1",
          title: "html_render",
          kind: "other",
          status: "completed",
          output: JSON.stringify({
            ok: true,
            visualRender: { visualId: "vis_dup_01234567", title: "重复卡片", height: 300 },
          }),
        },
        createdAt: now - 200,
      },
      {
        id: "b-dup-2",
        sessionId: "s-dup",
        turnId: "t-dup",
        seq: 2,
        role: "assistant" as const,
        kind: "tool_call" as const,
        payload: {
          toolCallId: "tc-dup-2",
          title: "html_render",
          kind: "other",
          status: "completed",
          output: JSON.stringify({
            ok: true,
            visualRender: { visualId: "vis_dup_01234567", title: "重复卡片", height: 300 },
          }),
        },
        createdAt: now - 100,
      },
    ];
    const dedupedSegments = projectTranscriptSegments(dupBlocks, {
      projectPath: "/repo",
      turnById: new Map(),
      showThinking: true,
    });
    expect(dedupedSegments.filter((s) => s.type === "visual_render")).toHaveLength(1);
  });

  it("extracts visualRender from timestamp-prefixed ACP outputs and falls back to rawInput.html when ACP omits MCP output", () => {
    // 1. Timestamp-prefixed ACP output
    const prefixed = extractVisualRenderRef({
      toolCallId: "call_prefixed",
      title: "Run mcp_agy-browser_html_render",
      status: "completed",
      output:
        "Created At: 2026-11-30T03:21:13-08:00\nCompleted At: 2026-11-30T03:21:15-08:00\n" +
        JSON.stringify({
          ok: true,
          visualRender: {
            visualId: "vis_a7ab4ee459dd9508bef0de13",
            title: "验收图表",
            height: 640,
          },
        }),
    });
    expect(prefixed).toEqual({
      visualId: "vis_a7ab4ee459dd9508bef0de13",
      title: "验收图表",
      height: 640,
    });

    // 2. Omitted MCP output with completed status falls back to rawInput.html
    const omittedCompleted = extractVisualRenderRef({
      toolCallId: "call_444406016438836522",
      title: "Run mcp_agy-browser_html_render",
      status: "completed",
      rawInput: {
        title: "无 output 历史块兜底",
        height: 520,
        html: "<div>Fallback Chart</div>",
      },
    });
    expect(omittedCompleted).not.toBeNull();
    expect(omittedCompleted?.title).toBe("无 output 历史块兜底");
    expect(omittedCompleted?.height).toBe(520);
    expect(omittedCompleted?.inlineHtml).toBe("<div>Fallback Chart</div>");

    // 3. In-progress call without output must NOT prematurely render rawInput.html
    const inProgressOmitted = extractVisualRenderRef({
      toolCallId: "call_running_1",
      title: "Run mcp_agy-browser_html_render",
      status: "in_progress",
      rawInput: {
        title: "仍在生成中",
        html: "<div>Partial</div>",
      },
    });
    expect(inProgressOmitted).toBeNull();
  });
});
