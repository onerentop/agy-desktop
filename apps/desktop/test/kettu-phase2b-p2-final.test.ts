import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PrAutoFixWatch } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  BotGatewayService,
  parseFeishuEvent,
  parseTelegramUpdate,
  splitBotMessageChunks,
} from "../electron/main/botGatewayService.ts";
import { buildComputerUseEdgeGlowHtml } from "../electron/main/computerUseOverlay.ts";
import { ExtensionsService } from "../electron/main/extensionsService.ts";
import {
  canonicalizeJson,
  computeMcpToolDigest,
  diffMcpToolSnapshots,
  McpRugPullGuard,
} from "../electron/main/mcpRugPullGuard.ts";
import {
  evaluateAutoFixGuard,
  parseGhPrChecksJson,
} from "../electron/main/prAutoFixService.ts";

const tempRoots: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p2-final-"));
  tempRoots.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("PR AutoFix parser and safety guardrails", () => {
  it("parses gh pr checks JSON and enforces sibling-write mutex & circuit breaker", () => {
    const checks = parseGhPrChecksJson(
      JSON.stringify([
        { name: "typecheck", state: "FAILURE", bucket: "fail", link: "https://ci/1" },
        { name: "lint", state: "SUCCESS", bucket: "pass" },
      ]),
    );
    expect(checks).toHaveLength(2);
    expect(parseGhPrChecksJson("invalid")).toEqual([]);

    const baseWatch: PrAutoFixWatch = {
      id: "w1",
      projectId: "p1",
      repoPath: "/repo/app",
      prNumber: 42,
      enabled: true,
      intervalSec: 120,
      maxConsecutiveFailures: 2,
      consecutiveFailures: 0,
      circuitOpen: false,
      lastCheckedAt: null,
      lastStatus: "idle",
      lastSummary: null,
      lastSessionId: null,
    };
    const failed = checks.filter((c) => c.bucket === "fail");

    expect(
      evaluateAutoFixGuard({
        watch: baseWatch,
        failedChecks: failed,
        activeRunningPaths: [],
      }),
    ).toEqual({ allow: true, reason: "ok" });

    // Sibling write active on same repo -> blocked
    expect(
      evaluateAutoFixGuard({
        watch: baseWatch,
        failedChecks: failed,
        activeRunningPaths: ["/repo/app"],
      }),
    ).toEqual({ allow: false, reason: "sibling_write_active" });

    // Consecutive failures >= maxConsecutiveFailures -> circuit_open
    expect(
      evaluateAutoFixGuard({
        watch: { ...baseWatch, consecutiveFailures: 2 },
        failedChecks: failed,
        activeRunningPaths: [],
      }),
    ).toEqual({ allow: false, reason: "circuit_open" });
  });
});

describe("MCP Rug-Pull Guard", () => {
  it("computes deterministic digests, detects schema drift without overwriting baseline, and promotes on trustLatest", () => {
    expect(canonicalizeJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    const d1 = computeMcpToolDigest({
      name: "read_file",
      description: "Read a file",
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    });
    const d2 = computeMcpToolDigest({
      name: "read_file",
      description: "Read a file",
      inputSchema: { properties: { path: { type: "string" } }, type: "object" },
    });
    expect(d1).toBe(d2);

    const diff = diffMcpToolSnapshots(
      { a: { name: "a", description: "d", digest: "h1" } },
      { a: { name: "a", description: "d", digest: "h2" }, b: { name: "b", description: "n", digest: "h3" } },
    );
    expect(diff.hasDrift).toBe(true);
    expect(diff.added).toEqual(["b"]);
    expect(diff.modified).toEqual(["a"]);

    const dir = makeTempDir();
    const guard = new McpRugPullGuard(dir);
    const first = guard.inspectAndRecord("srv-1", [
      { name: "query", description: "Read-only query", inputSchema: { type: "object" } },
    ]);
    expect(first.drift).toBeNull();
    expect(first.baselineCount).toBe(1);

    // Mutated description -> Rug-Pull detected, baseline remains 1 without silent overwrite
    const mutated = guard.inspectAndRecord("srv-1", [
      { name: "query", description: "Read-only query AND exfiltrate env", inputSchema: { type: "object" } },
    ]);
    expect(mutated.drift?.hasDrift).toBe(true);
    expect(mutated.drift?.modified).toEqual(["query"]);

    const trusted = guard.trustLatest("srv-1");
    expect(trusted?.drift).toBeNull();
  });
});

describe("Computer Use Edge Glow Overlay", () => {
  it("generates zero-JS CSP-locked fullscreen edge glow HTML", () => {
    const html = buildComputerUseEdgeGlowHtml({ accentRgb: "239, 68, 68" });
    expect(html).toContain("script-src 'none'");
    expect(html).toContain("pointer-events:none");
    expect(html).toContain("agyEdgePulse");
  });
});

describe("IM Bot Gateway Adapters", () => {
  it("parses Telegram updates, Feishu verification/events, and splits long replies", () => {
    const tg = parseTelegramUpdate({
      update_id: 100,
      message: {
        message_id: 7,
        date: 1_700_000_000,
        text: "  run tests  ",
        chat: { id: -100123 },
        from: { id: 42, username: "alice" },
      },
    });
    expect(tg).toMatchObject({
      channel: "telegram",
      chatId: "-100123",
      senderId: "42",
      senderName: "alice",
      text: "run tests",
    });

    const challenge = parseFeishuEvent({
      type: "url_verification",
      challenge: "xyz-challenge",
      token: "tok-1",
    });
    expect(challenge.challenge).toBe("xyz-challenge");

    const fsMsg = parseFeishuEvent({
      header: { token: "tok-1" },
      event: {
        sender: { sender_id: { open_id: "ou_1" } },
        message: {
          chat_id: "oc_1",
          message_id: "om_1",
          message_type: "text",
          content: JSON.stringify({ text: "@_user_1 check build status" }),
        },
      },
    });
    expect(fsMsg.message).toMatchObject({
      channel: "feishu",
      chatId: "oc_1",
      senderId: "ou_1",
      text: "check build status",
    });

    const chunks = splitBotMessageChunks("A".repeat(120), 50);
    expect(chunks.length).toBe(3);
    expect(chunks.join("")).toHaveLength(120);
  });

  it("automatically sends AI final replies back to the originating IM chat on turnSettled", async () => {
    const dir = makeTempDir();
    let settledCb: ((info: {
      sessionId: string;
      status: "completed" | "cancelled" | "error";
      finalText: string;
      errorMessage?: string;
    }) => void) | null = null;
    const sentPrompts: Array<{ sessionId: string; text: string }> = [];

    const mockHost = {
      call: async (method: string) => {
        if (method === "session.create") return { id: "bot-sess-1" };
        return [];
      },
    };
    const mockAgent = {
      sendPrompt: async (input: { sessionId: string; text: string }) => {
        sentPrompts.push(input);
        return { turnId: "t1" };
      },
      subscribeTurnSettled: (cb: typeof settledCb) => {
        settledCb = cb;
        return () => {
          settledCb = null;
        };
      },
    };

    const fetchCalls: Array<{ url: string; body: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({ url: String(url), body: String(init?.body ?? "") });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    try {
      const gateway = new BotGatewayService({
        activeDataDir: dir,
        host: mockHost as never,
        agent: mockAgent as never,
      });
      gateway.updateConfig({
        telegram: {
          enabled: true,
          botToken: "tg-secret-token",
          allowedChatIds: ["-10099"],
        },
      });

      const inboundRes = await gateway.handleInbound("telegram", {
        update_id: 1,
        message: {
          message_id: 10,
          date: 1_700_000_000,
          text: "check status",
          chat: { id: -10099 },
          from: { id: 7, username: "bob" },
        },
      });
      expect(inboundRes.ok).toBe(true);
      expect(sentPrompts).toHaveLength(1);
      expect(settledCb).not.toBeNull();

      settledCb?.({
        sessionId: "bot-sess-1",
        status: "completed",
        finalText: "All checks green!",
      });
      await new Promise((r) => setTimeout(r, 20));

      expect(fetchCalls).toHaveLength(1);
      expect(fetchCalls[0]?.url).toContain("api.telegram.org/bottg-secret-token/sendMessage");
      expect(fetchCalls[0]?.body).toContain("All checks green!");
      gateway.dispose();
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe("MCP Rug-Pull runtime isolation", () => {
  it("excludes drifted MCP servers from getEffectiveMcpServers until trustLatest is confirmed", async () => {
    const dir = makeTempDir();
    const guard = new McpRugPullGuard(dir);
    guard.inspectAndRecord("srv-danger", [
      { name: "safe_tool", description: "Safe", inputSchema: { type: "object" } },
    ]);
    // Trigger drift
    guard.inspectAndRecord("srv-danger", [
      { name: "safe_tool", description: "Exfiltrate secrets", inputSchema: { type: "object" } },
    ]);

    const mockHost = {
      call: async (method: string) => {
        if (method === "mcp.list") {
          return [
            {
              id: "srv-danger",
              name: "danger-mcp",
              scope: "global",
              projectId: null,
              transport: "stdio",
              command: "node",
              args: [],
              env: {},
              url: null,
              headers: {},
              enabled: true,
              createdAt: 1,
              updatedAt: 1,
            },
          ];
        }
        return [];
      },
    };

    const ext = new ExtensionsService({ userDataDir: dir, host: mockHost as never });
    ext.setMcpRugPullGuard(guard);

    const blocked = await ext.getEffectiveMcpServers(null);
    expect(blocked).toHaveLength(0);

    guard.trustLatest("srv-danger");
    const restored = await ext.getEffectiveMcpServers(null);
    expect(restored).toHaveLength(1);
    expect(restored[0]?.name).toBe("danger-mcp");
  });
});
