import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  BotChannelKind,
  BotGatewayConfig,
  BotGatewayStatus,
  BotInboundMessage,
  BotTestResult,
} from "@agy-desktop/shared";
import type { AgentBridge } from "./agentBridge.ts";
import type { RustHostClient } from "./hostClient.ts";

export interface BotChannelAdapter {
  readonly kind: BotChannelKind;
  parseInbound(payload: unknown): BotInboundMessage | null;
  isAuthorized(msg: BotInboundMessage): boolean;
  sendReply(chatId: string, text: string): Promise<{ ok: boolean; error?: string }>;
  testConnection(): Promise<BotTestResult>;
}

const DEFAULT_BOT_GATEWAY_CONFIG: BotGatewayConfig = {
  telegram: {
    enabled: false,
    botToken: "",
    allowedChatIds: [],
    defaultProjectId: null,
    pollIntervalSec: 5,
  },
  feishu: {
    enabled: false,
    appId: "",
    appSecret: "",
    verificationToken: "",
    webhookUrl: "",
    allowedChatIds: [],
    defaultProjectId: null,
  },
};

/**
 * Splits a long bot reply cleanly into chunks within platform character limits.
 */
export function splitBotMessageChunks(text: string, maxLen = 3500): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < cleaned.length) {
    let end = Math.min(cleaned.length, cursor + maxLen);
    if (end < cleaned.length) {
      const nl = cleaned.lastIndexOf("\n", end);
      if (nl > cursor + Math.floor(maxLen * 0.5)) {
        end = nl;
      }
    }
    const piece = cleaned.slice(cursor, end).trim();
    if (piece) chunks.push(piece);
    cursor = end;
  }
  return chunks;
}

/**
 * Parses a Telegram Bot API `Update` object into a normalized inbound message.
 */
export function parseTelegramUpdate(update: unknown): BotInboundMessage | null {
  if (!update || typeof update !== "object") return null;
  const u = update as Record<string, unknown>;
  const msg = (u.message ?? u.edited_message) as Record<string, unknown> | undefined;
  if (!msg || typeof msg !== "object") return null;
  const text = typeof msg.text === "string" ? msg.text.trim() : "";
  if (!text) return null;
  const chat = msg.chat as Record<string, unknown> | undefined;
  const chatId = chat?.id !== undefined && chat?.id !== null ? String(chat.id) : "";
  if (!chatId) return null;
  const from = msg.from as Record<string, unknown> | undefined;
  const senderId = from?.id !== undefined && from?.id !== null ? String(from.id) : chatId;
  const senderName =
    typeof from?.username === "string"
      ? from.username
      : typeof from?.first_name === "string"
        ? from.first_name
        : undefined;
  const messageId =
    msg.message_id !== undefined && msg.message_id !== null
      ? String(msg.message_id)
      : String(u.update_id ?? Date.now());
  const dateSec = typeof msg.date === "number" ? msg.date : Math.floor(Date.now() / 1000);
  return {
    channel: "telegram",
    chatId,
    senderId,
    senderName,
    text,
    messageId,
    receivedAt: dateSec * 1000,
  };
}

/**
 * Parses a Feishu / Lark webhook callback payload.
 * Handles both `url_verification` challenge handshakes and `im.message.receive_v1` text events.
 */
export function parseFeishuEvent(body: unknown): {
  challenge?: string;
  token?: string;
  message: BotInboundMessage | null;
} {
  if (!body || typeof body !== "object") return { message: null };
  const obj = body as Record<string, unknown>;
  const token =
    typeof obj.token === "string"
      ? obj.token
      : typeof (obj.header as Record<string, unknown> | undefined)?.token === "string"
        ? String((obj.header as Record<string, unknown>).token)
        : undefined;

  if (obj.type === "url_verification" && typeof obj.challenge === "string") {
    return { challenge: obj.challenge, token, message: null };
  }

  const event = obj.event as Record<string, unknown> | undefined;
  const messageObj = event?.message as Record<string, unknown> | undefined;
  if (!messageObj || messageObj.message_type !== "text") {
    return { token, message: null };
  }

  const chatId = typeof messageObj.chat_id === "string" ? messageObj.chat_id : "";
  const messageId = typeof messageObj.message_id === "string" ? messageObj.message_id : "";
  const rawContent = typeof messageObj.content === "string" ? messageObj.content : "";
  let text = "";
  try {
    const parsedContent = JSON.parse(rawContent) as Record<string, unknown>;
    text = typeof parsedContent.text === "string" ? parsedContent.text.trim() : "";
  } catch {
    text = rawContent.trim();
  }
  // Strip leading @bot mention tokens like "@_user_1 "
  text = text.replace(/^@_user_\d+\s+/i, "").trim();
  if (!chatId || !text) {
    return { token, message: null };
  }

  const sender = event?.sender as Record<string, unknown> | undefined;
  const senderIds = sender?.sender_id as Record<string, unknown> | undefined;
  const senderId =
    typeof senderIds?.open_id === "string"
      ? senderIds.open_id
      : typeof senderIds?.user_id === "string"
        ? senderIds.user_id
        : chatId;

  return {
    token,
    message: {
      channel: "feishu",
      chatId,
      senderId,
      text,
      messageId: messageId || crypto.randomUUID(),
      receivedAt: Date.now(),
    },
  };
}

class TelegramBotAdapter implements BotChannelAdapter {
  readonly kind = "telegram" as const;
  constructor(private readonly getCfg: () => BotGatewayConfig["telegram"]) {}

  parseInbound(payload: unknown): BotInboundMessage | null {
    return parseTelegramUpdate(payload);
  }

  isAuthorized(msg: BotInboundMessage): boolean {
    const allowed = this.getCfg().allowedChatIds;
    if (allowed.length === 0) return false;
    return allowed.includes(msg.chatId) || allowed.includes("*");
  }

  async sendReply(chatId: string, text: string): Promise<{ ok: boolean; error?: string }> {
    const token = this.getCfg().botToken.trim();
    if (!token) return { ok: false, error: "Telegram botToken is empty" };
    const chunks = splitBotMessageChunks(text, 3500);
    for (const chunk of chunks) {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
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
      const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
        signal: AbortSignal.timeout(8000),
      });
      const json = (await res.json()) as { ok?: boolean; result?: { username?: string }; description?: string };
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

class FeishuBotAdapter implements BotChannelAdapter {
  readonly kind = "feishu" as const;
  constructor(private readonly getCfg: () => BotGatewayConfig["feishu"]) {}

  parseInbound(payload: unknown): BotInboundMessage | null {
    return parseFeishuEvent(payload).message;
  }

  isAuthorized(msg: BotInboundMessage): boolean {
    const allowed = this.getCfg().allowedChatIds;
    if (allowed.length === 0) return false;
    return allowed.includes(msg.chatId) || allowed.includes("*");
  }

  async sendReply(_chatId: string, text: string): Promise<{ ok: boolean; error?: string }> {
    const webhookUrl = this.getCfg().webhookUrl.trim();
    if (!webhookUrl) return { ok: false, error: "Feishu webhookUrl is empty" };
    const chunks = splitBotMessageChunks(text, 3500);
    for (const chunk of chunks) {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ msg_type: "text", content: { text: chunk } }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return { ok: false, error: `Feishu webhook HTTP ${res.status}` };
      }
    }
    return { ok: true };
  }

  async testConnection(): Promise<BotTestResult> {
    const webhookUrl = this.getCfg().webhookUrl.trim();
    if (!webhookUrl) {
      return { ok: false, channel: "feishu", message: "Missing Feishu Webhook URL" };
    }
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          msg_type: "text",
          content: { text: "[agy-desktop] Bot connection test succeeded." },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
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

export class BotGatewayService {
  private readonly configPath: string;
  private readonly host: RustHostClient;
  private readonly agent: AgentBridge;
  private config: BotGatewayConfig = structuredClone(DEFAULT_BOT_GATEWAY_CONFIG);
  private status: BotGatewayStatus = {
    telegram: {
      channel: "telegram",
      enabled: false,
      connected: false,
      lastPollAt: null,
      lastError: null,
      messagesHandled: 0,
    },
    feishu: {
      channel: "feishu",
      enabled: false,
      connected: false,
      lastPollAt: null,
      lastError: null,
      messagesHandled: 0,
    },
  };
  private chatSessionMap = new Map<string, string>();
  private sessionToChatMap = new Map<string, { channel: BotChannelKind; chatId: string }>();
  private unsubTurnSettled: (() => void) | null = null;
  private telegramPollTimer: ReturnType<typeof setInterval> | null = null;
  private telegramOffset = 0;
  private pollingTelegram = false;

  private readonly telegramAdapter: TelegramBotAdapter;
  private readonly feishuAdapter: FeishuBotAdapter;

  constructor(deps: { activeDataDir: string; host: RustHostClient; agent: AgentBridge }) {
    this.configPath = path.join(deps.activeDataDir, "bot-channels.json");
    this.host = deps.host;
    this.agent = deps.agent;
    this.telegramAdapter = new TelegramBotAdapter(() => this.config.telegram);
    this.feishuAdapter = new FeishuBotAdapter(() => this.config.feishu);
    this.loadConfig();

    if (typeof deps.agent.subscribeTurnSettled === "function") {
      this.unsubTurnSettled = deps.agent.subscribeTurnSettled((info) => {
        const target = this.sessionToChatMap.get(info.sessionId);
        if (!target) return;
        const replyText =
          info.status === "completed"
            ? info.finalText
            : info.status === "error"
              ? `Error: ${info.errorMessage || "Turn failed"}`
              : "";
        if (!replyText) return;
        const adapter =
          target.channel === "telegram" ? this.telegramAdapter : this.feishuAdapter;
        void adapter
          .sendReply(target.chatId, replyText)
          .then((res) => {
            if (!res.ok && res.error) {
              this.status[target.channel].lastError = res.error;
            }
          })
          .catch((err) => {
            this.status[target.channel].lastError =
              err instanceof Error ? err.message : String(err);
          });
      });
    }
  }

  private loadConfig(): void {
    try {
      if (!fs.existsSync(this.configPath)) return;
      const raw = fs.readFileSync(this.configPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<BotGatewayConfig>;
      this.config = {
        telegram: { ...DEFAULT_BOT_GATEWAY_CONFIG.telegram, ...(parsed.telegram ?? {}) },
        feishu: { ...DEFAULT_BOT_GATEWAY_CONFIG.feishu, ...(parsed.feishu ?? {}) },
      };
    } catch {
      this.config = structuredClone(DEFAULT_BOT_GATEWAY_CONFIG);
    }
    this.status.telegram.enabled = this.config.telegram.enabled;
    this.status.feishu.enabled = this.config.feishu.enabled;
  }

  private saveConfig(): void {
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
    } catch {
      // Ignore transient disk write failures
    }
  }

  getConfig(): BotGatewayConfig {
    return structuredClone(this.config);
  }

  updateConfig(patch: {
    telegram?: Partial<BotGatewayConfig["telegram"]>;
    feishu?: Partial<BotGatewayConfig["feishu"]>;
  }): BotGatewayConfig {
    this.config = {
      telegram: { ...this.config.telegram, ...(patch.telegram ?? {}) },
      feishu: { ...this.config.feishu, ...(patch.feishu ?? {}) },
    };
    this.status.telegram.enabled = this.config.telegram.enabled;
    this.status.feishu.enabled = this.config.feishu.enabled;
    this.saveConfig();
    this.restartPollingIfNeeded();
    return this.getConfig();
  }

  getStatus(): BotGatewayStatus {
    return structuredClone(this.status);
  }

  async testChannel(kind: BotChannelKind): Promise<BotTestResult> {
    const adapter = kind === "telegram" ? this.telegramAdapter : this.feishuAdapter;
    const res = await adapter.testConnection();
    this.status[kind].connected = res.ok;
    this.status[kind].lastError = res.ok ? null : res.message;
    return res;
  }

  async handleInbound(
    kind: BotChannelKind,
    payload: unknown,
  ): Promise<{ ok: boolean; challenge?: string; ignored?: string }> {
    if (kind === "feishu") {
      const parsed = parseFeishuEvent(payload);
      if (parsed.challenge) {
        const expected = this.config.feishu.verificationToken.trim();
        if (expected && parsed.token !== expected) {
          return { ok: false, ignored: "invalid_verification_token" };
        }
        return { ok: true, challenge: parsed.challenge };
      }
    }

    const adapter = kind === "telegram" ? this.telegramAdapter : this.feishuAdapter;
    const msg = adapter.parseInbound(payload);
    if (!msg) return { ok: true, ignored: "empty_or_non_text" };
    if (!adapter.isAuthorized(msg)) return { ok: false, ignored: "unauthorized_chat" };

    const key = `${kind}:${msg.chatId}`;
    let sessionId = this.chatSessionMap.get(key);
    if (!sessionId) {
      const projectId =
        kind === "telegram"
          ? this.config.telegram.defaultProjectId
          : this.config.feishu.defaultProjectId;
      const created = await this.host.call("session.create", {
        projectId,
        title: `[${kind === "telegram" ? "Telegram" : "Feishu"}] ${msg.senderName ?? msg.chatId}`,
      });
      sessionId = created.id;
      this.chatSessionMap.set(key, sessionId);
    }
    this.sessionToChatMap.set(sessionId, { channel: kind, chatId: msg.chatId });

    await this.agent.sendPrompt({
      sessionId,
      text: `[IM Bot (${kind}) from ${msg.senderName ?? msg.senderId}]\n${msg.text}`,
    });
    this.status[kind].messagesHandled += 1;
    this.status[kind].connected = true;
    this.status[kind].lastError = null;
    return { ok: true };
  }

  private async pollTelegramOnce(): Promise<void> {
    if (this.pollingTelegram) return;
    const cfg = this.config.telegram;
    if (!cfg.enabled || !cfg.botToken.trim()) return;
    this.pollingTelegram = true;
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${cfg.botToken.trim()}/getUpdates?timeout=0&offset=${this.telegramOffset}`,
        { signal: AbortSignal.timeout(8000) },
      );
      this.status.telegram.lastPollAt = Date.now();
      if (!res.ok) {
        this.status.telegram.connected = false;
        this.status.telegram.lastError = `HTTP ${res.status}`;
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        result?: Array<Record<string, unknown>>;
      };
      if (!data.ok || !Array.isArray(data.result)) return;
      this.status.telegram.connected = true;
      this.status.telegram.lastError = null;
      for (const upd of data.result) {
        const uid = typeof upd.update_id === "number" ? upd.update_id : 0;
        if (uid >= this.telegramOffset) {
          this.telegramOffset = uid + 1;
        }
        await this.handleInbound("telegram", upd);
      }
    } catch (err) {
      this.status.telegram.connected = false;
      this.status.telegram.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.pollingTelegram = false;
    }
  }

  private restartPollingIfNeeded(): void {
    if (this.telegramPollTimer) {
      clearInterval(this.telegramPollTimer);
      this.telegramPollTimer = null;
    }
    if (this.config.telegram.enabled && this.config.telegram.botToken.trim()) {
      const intervalMs = Math.max(3000, (this.config.telegram.pollIntervalSec || 5) * 1000);
      this.telegramPollTimer = setInterval(() => {
        void this.pollTelegramOnce();
      }, intervalMs);
      this.telegramPollTimer.unref?.();
    }
  }

  start(): void {
    this.restartPollingIfNeeded();
  }

  dispose(): void {
    if (this.unsubTurnSettled) {
      this.unsubTurnSettled();
      this.unsubTurnSettled = null;
    }
    if (this.telegramPollTimer) {
      clearInterval(this.telegramPollTimer);
      this.telegramPollTimer = null;
    }
  }
}
