import crypto from "node:crypto";
import * as Lark from "@larksuiteoapi/node-sdk";
import type {
  BotGatewayConfig,
  BotInboundMessage,
  BotTestResult,
  PendingPermissionRequest,
} from "@agy-desktop/shared";
import { proxyFetch } from "../networkProxy.ts";
import { type BotChannelAdapter, parseFeishuEvent, splitBotMessageChunks } from "./parsers.ts";
import {
  assertSafeHttpsWebhookUrl,
  type PinnedHttpsWebhookTarget,
  postPinnedHttpsJson,
} from "./webhookSecurity.ts";

export class FeishuBotAdapter implements BotChannelAdapter {
  readonly kind = "feishu" as const;
  private cachedClientKey = "";
  private larkClient: Lark.Client | null = null;

  constructor(private readonly getCfg: () => BotGatewayConfig["feishu"]) {}

  private getOrCreateLarkClient(): Lark.Client | null {
    const cfg = this.getCfg();
    const appId = cfg.appId.trim();
    const appSecret = cfg.appSecret.trim();
    if (!appId || !appSecret) return null;
    const key = `${appId}:${appSecret.length}:${crypto.createHash("sha256").update(appSecret).digest("hex").slice(0, 12)}`;
    if (!this.larkClient || this.cachedClientKey !== key) {
      this.larkClient = new Lark.Client({
        appId,
        appSecret,
        loggerLevel: Lark.LoggerLevel.error,
      });
      this.cachedClientKey = key;
    }
    return this.larkClient;
  }

  parseInbound(payload: unknown): BotInboundMessage | null {
    return parseFeishuEvent(payload).message;
  }

  isAuthorizedChatId(chatId: string): boolean {
    const allowed = this.getCfg().allowedChatIds;
    if (allowed.length === 0) return false;
    return allowed.includes(chatId) || allowed.includes("*");
  }

  isAuthorized(msg: BotInboundMessage): boolean {
    return this.isAuthorizedChatId(msg.chatId);
  }

  async sendReply(chatId: string, text: string): Promise<{ ok: boolean; error?: string }> {
    const chunks = splitBotMessageChunks(text, 3500);
    const client = this.getOrCreateLarkClient();
    if (client && chatId) {
      try {
        for (const chunk of chunks) {
          await client.im.message.create({
            params: { receive_id_type: "chat_id" },
            data: {
              receive_id: chatId,
              msg_type: "text",
              content: JSON.stringify({ text: chunk }),
            },
          });
        }
        return { ok: true };
      } catch (err) {
        if (!this.getCfg().webhookUrl.trim()) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }
    }

    const webhookUrl = this.getCfg().webhookUrl.trim();
    if (!webhookUrl) {
      return { ok: false, error: "Feishu appId/appSecret and webhookUrl are both empty" };
    }
    let pinnedTarget: PinnedHttpsWebhookTarget;
    try {
      pinnedTarget = await assertSafeHttpsWebhookUrl(webhookUrl);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    for (const chunk of chunks) {
      try {
        const res = await postPinnedHttpsJson(
          pinnedTarget,
          { msg_type: "text", content: { text: chunk } },
          10_000,
        );
        if (res.status >= 300 && res.status < 400) {
          return { ok: false, error: `Feishu webhook redirect blocked (HTTP ${res.status})` };
        }
        if (res.status < 200 || res.status >= 300) {
          return { ok: false, error: `Feishu webhook HTTP ${res.status}` };
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { ok: true };
  }

  async sendApprovalCard(
    chatId: string,
    req: PendingPermissionRequest,
  ): Promise<{ ok: boolean; error?: string }> {
    const client = this.getOrCreateLarkClient();
    if (!client || !chatId) {
      return this.sendReply(
        chatId,
        `🔐 需要权限审批\n工具: ${req.toolTitle}${req.reason ? `\n说明: ${req.reason.slice(0, 300)}` : ""}`,
      );
    }
    const card = {
      config: { wide_screen_mode: true },
      header: {
        title: { tag: "plain_text", content: "🔐 AGY Desktop 权限审批" },
        template: "orange",
      },
      elements: [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `**工具**: ${req.toolTitle}\n${req.reason ? `**说明**: ${req.reason.slice(0, 300)}` : ""}`,
          },
        },
        {
          tag: "action",
          actions: [
            {
              tag: "button",
              text: { tag: "plain_text", content: "✅ 允许一次" },
              type: "primary",
              value: { kind: "perm", requestId: req.requestId, decision: "allow_once", chatId },
            },
            {
              tag: "button",
              text: { tag: "plain_text", content: "🔓 本会话允许" },
              type: "default",
              value: { kind: "perm", requestId: req.requestId, decision: "allow_session", chatId },
            },
            {
              tag: "button",
              text: { tag: "plain_text", content: "❌ 拒绝" },
              type: "danger",
              value: { kind: "perm", requestId: req.requestId, decision: "deny", chatId },
            },
          ],
        },
      ],
    };
    try {
      await client.im.message.create({
        params: { receive_id_type: "chat_id" },
        data: {
          receive_id: chatId,
          msg_type: "interactive",
          content: JSON.stringify(card),
        },
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async testConnection(): Promise<BotTestResult> {
    const cfg = this.getCfg();
    const appId = cfg.appId.trim();
    const appSecret = cfg.appSecret.trim();
    if (appId && appSecret) {
      try {
        const resp = await proxyFetch(
          "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
          {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
            signal: AbortSignal.timeout(8_000),
          },
        );
        const json = (await resp.json().catch(() => ({}))) as {
          code?: number;
          msg?: string;
          tenant_access_token?: string;
        };
        if (resp.ok && json.code === 0 && json.tenant_access_token) {
          return {
            ok: true,
            channel: "feishu",
            message: "Feishu App credentials verified (WSClient ready)",
          };
        }
        return {
          ok: false,
          channel: "feishu",
          message: json.msg || `Feishu auth failed (HTTP ${resp.status})`,
        };
      } catch (err) {
        return {
          ok: false,
          channel: "feishu",
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }

    const webhookUrl = cfg.webhookUrl.trim();
    if (!webhookUrl) {
      return {
        ok: false,
        channel: "feishu",
        message: "Missing Feishu App ID/Secret or Webhook URL",
      };
    }
    try {
      const pinnedTarget = await assertSafeHttpsWebhookUrl(webhookUrl);
      const res = await postPinnedHttpsJson(
        pinnedTarget,
        {
          msg_type: "text",
          content: { text: "[agy-desktop] Bot connection test succeeded." },
        },
        8000,
      );
      if (res.status >= 300 && res.status < 400) {
        return {
          ok: false,
          channel: "feishu",
          message: `Redirect blocked (HTTP ${res.status})`,
        };
      }
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, channel: "feishu", message: `HTTP ${res.status}` };
      }
      return { ok: true, channel: "feishu", message: "Feishu test message delivered" };
    } catch (err) {
      return {
        ok: false,
        channel: "feishu",
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
