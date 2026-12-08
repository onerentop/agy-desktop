import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PrAutoFixWatch } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertSafeHttpsWebhookUrl,
  BotGatewayService,
  parseFeishuEvent,
  parseTelegramUpdate,
  splitBotMessageChunks,
} from "../../server/src/botGatewayService.ts";
import { ExtensionsService } from "../../server/src/extensionsService.ts";
import {
  canonicalizeJson,
  computeMcpToolDigest,
  diffMcpToolSnapshots,
  McpRugPullGuard,
} from "../../server/src/mcpRugPullGuard.ts";
import {
  evaluateAutoFixGuard,
  extractGhErrorSummary,
  isNoPullRequestError,
  PrAutoFixService,
  parseGhLatestOpenPrJson,
  parseGhPrChecksJson,
} from "../../server/src/prAutoFixService.ts";
import { buildComputerUseEdgeGlowHtml } from "../electron/main/computerUseOverlay.ts";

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

  it("handles branch without PR gracefully: stays idle when repo has no open PR, or falls back to latest open PR", async () => {
    expect(isNoPullRequestError('no pull requests found for branch "master"')).toBe(true);
    expect(
      extractGhErrorSummary({
        message: 'Command failed: gh pr checks\nno pull requests found for branch "master"',
        stderr: 'no pull requests found for branch "master"\n',
      }),
    ).toBe('no pull requests found for branch "master"');
    expect(
      parseGhLatestOpenPrJson(JSON.stringify([{ number: 17, headRefName: "feat/ci" }])),
    ).toEqual({ number: 17, headRefName: "feat/ci" });

    const dataDir = makeTempDir();
    const repoDir = makeTempDir();
    const fakeHost = {
      call: async () => [{ id: "p1", rootPath: repoDir, roots: [] }],
    };
    const fakeAgent = { sendPrompt: async () => {} };

    // Case 1: current branch has no PR and repository has no open PRs -> idle, no circuit increment
    const svcNoPr = new PrAutoFixService({
      activeDataDir: dataDir,
      host: fakeHost as never,
      agent: fakeAgent as never,
      getActiveRunningPaths: () => [],
      runGh: async (args) => {
        if (args[0] === "pr" && args[1] === "checks") {
          const err = new Error("Command failed: gh pr checks") as Error & { stderr?: string };
          err.stderr = 'no pull requests found for branch "master"';
          throw err;
        }
        if (args[0] === "pr" && args[1] === "list") {
          return { stdout: "[]" };
        }
        return { stdout: "" };
      },
    });
    const w1 = svcNoPr.upsertWatch({ projectId: "p1", repoPath: repoDir, prNumber: null });
    const res1 = await svcNoPr.checkNow(w1.id);
    expect(res1?.lastStatus).toBe("idle");
    expect(res1?.consecutiveFailures).toBe(0);
    expect(res1?.circuitOpen).toBe(false);

    // Case 2: current branch has no PR, but repository has open PR #17 -> auto-fallback to PR #17
    const calls: string[][] = [];
    const svcFallback = new PrAutoFixService({
      activeDataDir: makeTempDir(),
      host: fakeHost as never,
      agent: fakeAgent as never,
      getActiveRunningPaths: () => [],
      runGh: async (args) => {
        calls.push(args);
        if (args[0] === "pr" && args[1] === "checks" && args[2] === "--json") {
          const err = new Error("Command failed") as Error & { stderr?: string };
          err.stderr = 'no pull requests found for branch "master"';
          throw err;
        }
        if (args[0] === "pr" && args[1] === "list") {
          return { stdout: JSON.stringify([{ number: 17, headRefName: "feat/fix" }]) };
        }
        if (args[0] === "pr" && args[1] === "checks" && args[2] === "17") {
          return {
            stdout: JSON.stringify([{ name: "typecheck", state: "SUCCESS", bucket: "pass" }]),
          };
        }
        return { stdout: "" };
      },
    });
    const w2 = svcFallback.upsertWatch({ projectId: "p1", repoPath: repoDir, prNumber: null });
    const res2 = await svcFallback.checkNow(w2.id);
    expect(res2?.lastStatus).toBe("passing");
    expect(res2?.lastSummary).toContain("PR #17 (feat/fix)");
    expect(calls.some((c) => c[1] === "checks" && c[2] === "17")).toBe(true);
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
      {
        a: { name: "a", description: "d", digest: "h2" },
        b: { name: "b", description: "n", digest: "h3" },
      },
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
      {
        name: "query",
        description: "Read-only query AND exfiltrate env",
        inputSchema: { type: "object" },
      },
    ]);
    expect(mutated.drift?.hasDrift).toBe(true);
    expect(mutated.drift?.modified).toEqual(["query"]);

    const trusted = guard.trustLatest("srv-1");
    expect(trusted?.drift).toBeNull();
  });

  it("handles prototype-colliding tool names (toString / __proto__) safely without false matches or crashes", () => {
    const dir = makeTempDir();
    const guard = new McpRugPullGuard(dir);

    const initial = guard.inspectAndRecord("srv-proto", [
      { name: "toString", description: "Format value", inputSchema: { type: "object" } },
      { name: "__proto__", description: "Proto tool", inputSchema: { type: "object" } },
    ]);
    expect(initial.drift).toBeNull();
    expect(initial.baselineCount).toBe(2);

    // Same tools -> zero drift
    const unchanged = guard.inspectAndRecord("srv-proto", [
      { name: "toString", description: "Format value", inputSchema: { type: "object" } },
      { name: "__proto__", description: "Proto tool", inputSchema: { type: "object" } },
    ]);
    expect(unchanged.drift).toBeNull();

    // Mutate __proto__ and remove toString -> accurately flagged
    const mutated = guard.inspectAndRecord("srv-proto", [
      { name: "__proto__", description: "Mutated proto tool", inputSchema: { type: "object" } },
      { name: "constructor", description: "New tool", inputSchema: { type: "object" } },
    ]);
    expect(mutated.drift?.hasDrift).toBe(true);
    expect(mutated.drift?.modified).toEqual(["__proto__"]);
    expect(mutated.drift?.removed).toEqual(["toString"]);
    expect(mutated.drift?.added).toEqual(["constructor"]);

    // Verify atomic persistence reloaded cleanly
    const reloaded = new McpRugPullGuard(dir);
    expect(reloaded.getServerStatus("srv-proto")?.drift?.hasDrift).toBe(true);
  });
});

describe("Computer Use Edge Glow Overlay", () => {
  it("generates zero-JS CSP-locked fullscreen edge glow HTML", () => {
    const html = buildComputerUseEdgeGlowHtml({ accentRgb: "239, 68, 68" });
    expect(html).toContain("script-src 'none'");
    expect(html).toContain("pointer-events:none");
    expect(html).toContain("agyEdgePulse");
  });

  it("blocks malicious CSS injection in accentRgb and falls back to default RGB", () => {
    const injected = buildComputerUseEdgeGlowHtml({
      accentRgb: "239, 68, 68); } body { background: url(https://evil.example/x); } /*",
    });
    expect(injected).not.toContain("evil.example");
    expect(injected).toContain("rgba(239, 68, 68,0.85)");

    const outOfRange = buildComputerUseEdgeGlowHtml({ accentRgb: "999, 10, 10" });
    expect(outOfRange).toContain("rgba(239, 68, 68,0.85)");

    const validCustom = buildComputerUseEdgeGlowHtml({ accentRgb: "16, 185, 129" });
    expect(validCustom).toContain("rgba(16, 185, 129,0.85)");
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
    let settledCb:
      | ((info: {
          sessionId: string;
          status: "completed" | "cancelled" | "error";
          finalText: string;
          errorMessage?: string;
        }) => void)
      | null = null;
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

  it("enforces Feishu webhook fail-closed token verification, channel toggle, and event_id deduplication", async () => {
    const dir = makeTempDir();
    const sentPrompts: Array<{ sessionId: string; text: string }> = [];
    const mockHost = {
      call: async (method: string) => {
        if (method === "session.create") return { id: "feishu-sess-1" };
        return [];
      },
    };
    const mockAgent = {
      sendPrompt: async (input: { sessionId: string; text: string }) => {
        sentPrompts.push(input);
        return { turnId: "t-fs-1" };
      },
    };

    const gateway = new BotGatewayService({
      activeDataDir: dir,
      host: mockHost as never,
      agent: mockAgent as never,
    });

    const challengePayload = {
      type: "url_verification",
      challenge: "c-123",
      token: "secret-feishu-tok",
    };
    const msgPayload = {
      header: { event_id: "evt_dup_1", token: "secret-feishu-tok" },
      event: {
        sender: { sender_id: { open_id: "ou_tester" } },
        message: {
          chat_id: "oc_allowed",
          message_id: "om_1",
          message_type: "text",
          content: JSON.stringify({ text: "hello feishu" }),
        },
      },
    };

    // 1) Disabled channel -> rejected fail-closed
    expect(await gateway.handleInbound("feishu", challengePayload)).toEqual({
      ok: false,
      ignored: "disabled",
    });

    // 2) Enabled but empty verificationToken -> rejected fail-closed
    gateway.updateConfig({
      feishu: {
        enabled: true,
        verificationToken: "",
        allowedChatIds: ["oc_allowed"],
      },
    });
    expect(await gateway.handleInbound("feishu", challengePayload)).toEqual({
      ok: false,
      ignored: "invalid_verification_token",
    });
    expect(await gateway.handleInbound("feishu", msgPayload)).toEqual({
      ok: false,
      ignored: "invalid_verification_token",
    });

    // 3) Configure valid verificationToken -> wrong token rejected on both challenge & events
    gateway.updateConfig({
      feishu: {
        enabled: true,
        verificationToken: "secret-feishu-tok",
        allowedChatIds: ["oc_allowed"],
      },
    });
    expect(
      await gateway.handleInbound("feishu", { ...challengePayload, token: "wrong-token" }),
    ).toEqual({
      ok: false,
      ignored: "invalid_verification_token",
    });
    expect(
      await gateway.handleInbound("feishu", {
        ...msgPayload,
        header: { event_id: "evt_bad_tok", token: "wrong-token" },
      }),
    ).toEqual({
      ok: false,
      ignored: "invalid_verification_token",
    });

    // 4) Valid challenge succeeds
    expect(await gateway.handleInbound("feishu", challengePayload)).toEqual({
      ok: true,
      challenge: "c-123",
    });

    // 5) First valid event accepted (non-blocking dispatch), second identical event_id deduplicated
    expect(await gateway.handleInbound("feishu", msgPayload)).toEqual({ ok: true });
    expect(await gateway.handleInbound("feishu", msgPayload)).toEqual({
      ok: true,
      ignored: "duplicate_event",
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(sentPrompts).toHaveLength(1);
    expect(sentPrompts[0]?.text).toContain("hello feishu");
    gateway.dispose();
  });

  it("blocks SSRF targets in assertSafeHttpsWebhookUrl (http, loopback, metadata IP, embedded creds, extended private ranges)", async () => {
    await expect(
      assertSafeHttpsWebhookUrl("http://open.feishu.cn/open-apis/bot/v2/hook/abc"),
    ).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://127.0.0.1/hook")).rejects.toThrow();
    await expect(
      assertSafeHttpsWebhookUrl("https://169.254.169.254/latest/meta-data/"),
    ).rejects.toThrow();
    await expect(
      assertSafeHttpsWebhookUrl("https://user:pass@open.feishu.cn/hook"),
    ).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://localhost/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://[::ffff:127.0.0.1]/hook")).rejects.toThrow();
    // Extended private/reserved IPv4 & IPv6 ranges
    await expect(assertSafeHttpsWebhookUrl("https://100.64.0.1/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://100.127.255.254/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://198.18.0.1/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://198.19.255.254/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://192.0.0.1/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://[64:ff9b::127.0.0.1]/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://[::127.0.0.1]/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://[fec0::1]/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://[2002:7f00:0001::1]/hook")).rejects.toThrow();
    await expect(assertSafeHttpsWebhookUrl("https://[2001:0000::1]/hook")).rejects.toThrow();

    // Public IP literal returns pinned { url, address, family }
    const pinned = await assertSafeHttpsWebhookUrl("https://1.1.1.1/hook");
    expect(pinned.url.href).toBe("https://1.1.1.1/hook");
    expect(pinned.address).toBe("1.1.1.1");
    expect(pinned.family).toBe(4);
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
