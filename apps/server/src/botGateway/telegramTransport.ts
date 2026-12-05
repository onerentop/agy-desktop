import type {
  BotGatewayConfig,
  BotInboundMessage,
  BotTestResult,
  PendingPermissionRequest,
} from "@agy-desktop/shared";
import { proxyFetch } from "../networkProxy.ts";
import {
  type BotChannelAdapter,
  parseTelegramUpdate,
  splitBotMessageChunks,
} from "./parsers.ts";

export class TelegramBotAdapter implements BotChannelAdapter {
  readonly kind = "telegram" as const;
  constructor(private readonly getCfg: () => BotGatewayConfig["telegram"]) {}

  parseInbound(payload: unknown): BotInboundMessage | null {
    return parseTelegramUpdate(payload);
  }

  isAuthorizedChatId(chatId: string): boolean {
    const allowed = this.getCfg().allowedChatIds;
    if (allowed.length === 0) return false;
    return allowed.includes(chatId) || allowed.includes("*");
  }

  isAuthorized(msg: BotInboundMessage): boolean {
    return this.isAuthorizedChatId(msg.chatId);
  }

  async deleteWebhook(signal?: AbortSignal): Promise<void> {
    const token = this.getCfg().botToken.trim();
    if (!token) return;
    try {
      await proxyFetch(
        `https://api.telegram.org/bot${token}/deleteWebhook?drop_pending_updates=false`,
        {
          method: "POST",
          signal: signal ?? AbortSignal.timeout(8_000),
        },
      );
    } catch {
      // Non-fatal: proceed to getUpdates polling
    }
  }

  async answerCallbackQuery(callbackId: string, text: string): Promise<void> {
    const token = this.getCfg().botToken.trim();
    if (!token || !callbackId) return;
    try {
      await proxyFetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callback_query_id: callbackId,
          text: text.slice(0, 180),
        }),
        signal: AbortSignal.timeout(6_000),
      });
    } catch {
      // Non-fatal
    }
  }

  async sendApprovalPrompt(
    chatId: string,
    req: PendingPermissionRequest,
  ): Promise<{ ok: boolean; error?: string }> {
    const token = this.getCfg().botToken.trim();
    if (!token) return { ok: false, error: "Telegram botToken is empty" };
    const summary = [
      `🔐 需要权限审批`,
      `工具: ${req.toolTitle}`,
      ...(req.reason ? [`说明: ${req.reason.slice(0, 300)}`] : []),
    ].join("\n");
    const res = await proxyFetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: summary,
        reply_markup: {
          inline_keyboard: [
            [
              { text: "✅ 允许一次", callback_data: `perm:allow_once:${req.requestId}` },
              { text: "🔓 本会话允许", callback_data: `perm:allow_session:${req.requestId}` },
              { text: "❌ 拒绝", callback_data: `perm:deny:${req.requestId}` },
            ],
          ],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? { ok: true } : { ok: false, error: `Telegram sendMessage HTTP ${res.status}` };
  }

  async sendReply(chatId: string, text: string): Promise<{ ok: boolean; error?: string }> {
    const token = this.getCfg().botToken.trim();
    if (!token) return { ok: false, error: "Telegram botToken is empty" };
    const chunks = splitBotMessageChunks(text, 3500);
    for (const chunk of chunks) {
      const res = await proxyFetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: chunk }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return { ok: false, error: `Telegram sendMessage HTTP ${res.status}` };
      }
    }
    return { ok: true };
  }

  async testConnection(): Promise<BotTestResult> {
    const token = this.getCfg().botToken.trim();
    if (!token) {
      return { ok: false, channel: "telegram", message: "Missing Telegram Bot Token" };
    }
    try {
      const res = await proxyFetch(`https://api.telegram.org/bot${token}/getMe`, {
        signal: AbortSignal.timeout(8000),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        result?: { username?: string };
        description?: string;
      };
      if (res.ok && json.ok) {
        return {
          ok: true,
          channel: "telegram",
          message: `Connected as @${json.result?.username ?? "bot"}`,
        };
      }
      return {
        ok: false,
        channel: "telegram",
        message: json.description || `HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        channel: "telegram",
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
