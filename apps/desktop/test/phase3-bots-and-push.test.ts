import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BotGatewayService,
  parseFeishuCardAction,
  parseTelegramCallbackQuery,
} from "../electron/main/botGatewayService.ts";
import {
  buildSignedDingTalkUrl,
  buildWebhookPushPayload,
  DEFAULT_REMOTE_PUSH_CONFIG,
  RemotePushService,
} from "../electron/main/remotePushService.ts";
import { sanitizeDecryptedE2eeApiPath } from "../electron/main/relayClient.ts";
import { LanWebUiServer } from "../electron/main/lanWebUiServer.ts";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe("Phase 3b — IM Bot bidirectional approval & idempotency", () => {
  it("parses Telegram callback_query and Feishu card.action.trigger approval actions", () => {
    const tg = parseTelegramCallbackQuery({
      update_id: 101,
      callback_query: {
        id: "cb_1",
        from: { id: 999 },
        message: { chat: { id: 12345 } },
        data: "perm:allow_once:req_abc123",
      },
    });
    expect(tg).toEqual({
      channel: "telegram",
      chatId: "12345",
      callbackId: "cb_1",
      requestId: "req_abc123",
      decision: "allow_once",
    });

    const invalidTg = parseTelegramCallbackQuery({
      callback_query: { id: "cb_2", data: "unknown:foo" },
    });
    expect(invalidTg).toBeNull();

    const fsAction = parseFeishuCardAction({
      context: { open_chat_id: "oc_feishu_chat" },
      action: {
        value: {
          kind: "perm",
          requestId: "req_feishu_9",
          decision: "deny",
        },
      },
    });
    expect(fsAction).toEqual({
      channel: "feishu",
      chatId: "oc_feishu_chat",
      requestId: "req_feishu_9",
      decision: "deny",
    });
  });

  it("enforces allowlist and requestId idempotency on Telegram inline approval callbacks", async () => {
    const dir = makeTempDir("agy-bot-perm-");
    const respondPermission = vi.fn().mockResolvedValue(undefined);
    const bot = new BotGatewayService({
      activeDataDir: dir,
      host: { call: vi.fn() } as never,
      agent: {
        sendPrompt: vi.fn(),
        respondPermission,
        subscribeTurnSettled: () => () => {},
        subscribePermissionRequest: () => () => {},
      } as never,
    });
    bot.updateConfig({
      telegram: {
        enabled: true,
        botToken: "",
        allowedChatIds: ["12345"],
      },
    });

    const unauthorized = await bot.handleInbound("telegram", {
      callback_query: {
        id: "cb_unauth",
        message: { chat: { id: 77777 } },
        data: "perm:allow_once:req_1",
      },
    });
    expect(unauthorized).toEqual({ ok: false, ignored: "unauthorized_chat" });
    expect(respondPermission).not.toHaveBeenCalled();

    const first = await bot.handleInbound("telegram", {
      callback_query: {
        id: "cb_ok",
        message: { chat: { id: 12345 } },
        data: "perm:allow_session:req_1",
      },
    });
    expect(first).toEqual({ ok: true });
    expect(respondPermission).toHaveBeenCalledTimes(1);
    expect(respondPermission).toHaveBeenCalledWith({
      requestId: "req_1",
      decision: "allow_session",
    });

    // Duplicate click on same requestId must be ignored idempotently
    const dup = await bot.handleInbound("telegram", {
      callback_query: {
        id: "cb_dup",
        message: { chat: { id: 12345 } },
        data: "perm:deny:req_1",
      },
    });
    expect(dup).toEqual({ ok: true, ignored: "duplicate_approval" });
    expect(respondPermission).toHaveBeenCalledTimes(1);
    bot.dispose();
  });
});

describe("Phase 3b — Multi-channel Webhook Push & DingTalk/Generic HMAC signing", () => {
  it("computes valid DingTalk HMAC-SHA256 signature and formats WeCom/Generic payloads", () => {
    const ts = 1700000000000;
    const secret = "SEC_test_secret";
    const signedUrl = buildSignedDingTalkUrl(
      "https://oapi.dingtalk.com/robot/send?access_token=abc",
      secret,
      ts,
    );
    const parsed = new URL(signedUrl);
    const expectedSign = crypto
      .createHmac("sha256", secret)
      .update(`${ts}\n${secret}`, "utf8")
      .digest("base64");
    expect(parsed.searchParams.get("timestamp")).toBe(String(ts));
    expect(parsed.searchParams.get("sign")).toBe(expectedSign);

    const wecom = buildWebhookPushPayload("wecom", {
      title: "需要审批",
      body: "run_command: pnpm test",
      deepLink: "agy://open?tab=approvals",
    });
    expect(wecom.msgtype).toBe("markdown");
  });

  it("dispatches signed generic webhook notifications alongside Bark config", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ""),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const push = new RemotePushService({
      fetchImpl: fakeFetch,
      validateWebhookUrl: async () => ({}),
    });
    const res = await push.sendNotification(
      {
        ...DEFAULT_REMOTE_PUSH_CONFIG,
        webhookEnabled: true,
        webhookType: "generic",
        webhookUrl: "https://hooks.example.com/agy",
        webhookSecret: "whsec_demo",
      },
      {
        dedupKey: "perm:1",
        title: "审批提醒",
        body: "等待确认",
        sessionId: "s1",
        tab: "approvals",
      },
    );
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    const expectedSig = `sha256=${crypto
      .createHmac("sha256", "whsec_demo")
      .update(calls[0]!.body, "utf8")
      .digest("hex")}`;
    expect(calls[0]!.headers["X-AGY-Signature-256"]).toBe(expectedSig);

    const testRes = await push.sendWebhookTest({
      url: "https://hooks.example.com/agy",
      type: "dingtalk",
      secret: "SEC_demo",
    });
    expect(testRes.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toContain("sign=");
  });

  it("blocks SSRF private/loopback/metadata and plaintext HTTP webhook URLs by default", async () => {
    const fetchSpy = vi.fn();
    const push = new RemotePushService({ fetchImpl: fetchSpy as unknown as typeof fetch });

    for (const badUrl of [
      "http://hooks.example.com/plain",
      "https://127.0.0.1/internal",
      "https://169.254.169.254/latest/meta-data",
      "https://192.168.1.10/admin",
      "https://localhost/api",
    ]) {
      const res = await push.sendWebhookTest({ url: badUrl, type: "generic" });
      expect(res.ok).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("pins resolved public IP via postPinnedHttpsJson in production path to prevent DNS rebinding TOCTOU", async () => {
    const pinnedCalls: Array<{
      address: string;
      family: 4 | 6;
      href: string;
      headers?: Record<string, string>;
    }> = [];
    const push = new RemotePushService({
      validateWebhookUrl: async (rawUrl) => ({
        url: new URL(rawUrl),
        address: "93.184.216.34",
        family: 4 as const,
      }),
      pinnedPostImpl: async (target, _payload, _timeoutMs, extraHeaders) => {
        pinnedCalls.push({
          address: target.address,
          family: target.family,
          href: target.url.toString(),
          headers: extraHeaders,
        });
        return { status: 200, body: '{"ok":true}' };
      },
    });

    const res = await push.sendWebhookTest({
      url: "https://hooks.example.com/notify",
      type: "generic",
      secret: "whsec_pin_test",
    });
    expect(res.ok).toBe(true);
    expect(pinnedCalls).toHaveLength(1);
    expect(pinnedCalls[0]!.address).toBe("93.184.216.34");
    expect(pinnedCalls[0]!.family).toBe(4);
    expect(pinnedCalls[0]!.headers?.["X-AGY-Signature-256"]).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it("sanitizes decrypted E2EE API paths and blocks traversal/encoded/control-char bypasses", () => {
    expect(sanitizeDecryptedE2eeApiPath("/api/sessions/s1/prompt?mode=fast")).toBe(
      "/api/sessions/s1/prompt?mode=fast",
    );
    for (const badPath of [
      "",
      "/not-api/test",
      "//evil.com/api/status",
      "https://evil.com/api/status",
      "/api/../etc/passwd",
      "/api/%2e%2e/secret",
      "/api/%2e/status",
      "/api/sessions/s1%2f..%2fadmin",
      "/api/status\\..\\secret",
      "/api/status\r\nX-Injected: 1",
    ]) {
      expect(sanitizeDecryptedE2eeApiPath(badPath)).toBeNull();
    }
  });

  it("redacts webhookSecret on remote push-settings API and preserves stored secret on partial PUT", async () => {
    const dir = makeTempDir("agy-lan-push-redact-");
    const server = new LanWebUiServer({
      dataDir: dir,
      port: 0,
      pushConfig: {
        ...DEFAULT_REMOTE_PUSH_CONFIG,
        webhookEnabled: true,
        webhookType: "generic",
        webhookUrl: "https://hooks.example.com/agy",
        webhookSecret: "whsec_super_secret",
      },
      delegate: {
        listSessions: async () => [],
        getSessionDetail: async () => ({
          session: null,
          turns: [],
          blocks: [],
          pendingApprovals: [],
          pendingPlan: null,
        }),
        sendPrompt: async () => {},
        stopSession: async () => {},
        respondPermission: async () => {},
      },
    });
    const pub = server.getPublicPushConfig();
    expect(pub.webhookSecret).toBe("");
    expect(pub.hasWebhookSecret).toBe(true);
    server.setAllowRemoteFullAccess(true);

    // Simulate desktop server HTTP lifecycle and verify GET/PUT redaction
    const status = await server.start(0);
    try {
      const pairRes = await fetch(`http://127.0.0.1:${status.port}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: status.pairingCode, label: "iPhone Test" }),
      });
      expect(pairRes.status).toBe(200);
      const { token } = (await pairRes.json()) as { token: string };

      const getRes = await fetch(`http://127.0.0.1:${status.port}/api/push-settings`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(getRes.status).toBe(200);
      const getJson = (await getRes.json()) as {
        push: { webhookSecret: string; hasWebhookSecret: boolean };
      };
      expect(getJson.push.webhookSecret).toBe("");
      expect(getJson.push.hasWebhookSecret).toBe(true);

      // Sending redacted empty webhookSecret back via PUT must NOT wipe stored desktop secret
      const putRes = await fetch(`http://127.0.0.1:${status.port}/api/push-settings`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          barkEnabled: true,
          barkUrl: "https://api.day.app/demoKey123",
          webhookSecret: "",
        }),
      });
      expect(putRes.status).toBe(200);
      expect(server.getPushConfig().webhookSecret).toBe("whsec_super_secret");
      expect(server.getPushConfig().barkEnabled).toBe(true);
    } finally {
      await server.stop();
    }
  });
});
