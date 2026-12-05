import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import * as Lark from "@larksuiteoapi/node-sdk";
import type {
  BotChannelKind,
  BotGatewayConfig,
  BotGatewayStatus,
  BotInboundMessage,
  BotTestResult,
  PendingPermissionRequest,
} from "@agy-desktop/shared";
import type { AgentBridge } from "./agentBridge.ts";
import type { RustHostClient } from "./hostClient.ts";
import { proxyFetch } from "./networkProxy.ts";
import type { SecretStore } from "./secrets.ts";

export interface BotApprovalAction {
  channel: BotChannelKind;
  chatId: string;
  callbackId?: string;
  requestId: string;
  decision: "allow_once" | "allow_session" | "deny";
}

const BOT_SECRET_TELEGRAM_TOKEN = "bot-gateway-telegram-token";
const BOT_SECRET_FEISHU_APP_SECRET = "bot-gateway-feishu-app-secret";
const BOT_SECRET_FEISHU_VERIFICATION_TOKEN = "bot-gateway-feishu-verification-token";
const BOT_SECRET_FEISHU_WEBHOOK_URL = "bot-gateway-feishu-webhook-url";

const EVENT_DEDUP_TTL_MS = 10 * 60 * 1000;
const MAX_SEEN_EVENT_IDS = 2000;

function timingSafeEqualToken(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function isBlockedIpv4Bytes(a: number, b: number, c: number, d: number): boolean {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / shared address space)
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function expandIpv6ToWords(rawIp: string): number[] | null {
  const ip = rawIp.split("%")[0]?.toLowerCase() ?? "";
  if (!ip) return null;
  let working = ip;
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1) into two 16-bit hex words
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const v4Part = working.slice(lastColon + 1);
    const octets = v4Part.split(".").map((n) => Number.parseInt(n, 10));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter((s) => s.length > 0) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter((s) => s.length > 0) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;

  const full = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (full.length !== 8) return null;

  const words: number[] = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    words.push(Number.parseInt(part, 16));
  }
  return words;
}

function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    const parts = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4) return true;
    return isBlockedIpv4Bytes(parts[0]!, parts[1]!, parts[2]!, parts[3]!);
  }
  if (ipVersion === 6) {
    const words = expandIpv6ToWords(cleaned);
    if (!words) return true;
    const isAllZero = words.every((w) => w === 0);
    if (isAllZero) return true; // ::
    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true; // ::1
    const isIpv4Compatible = words.slice(0, 6).every((w) => w === 0);
    if (isIpv4Compatible) return true; // ::/96 (deprecated IPv4-compatible IPv6)
    const isIpv4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    if (isIpv4Mapped) {
      const w6 = words[6]!;
      const w7 = words[7]!;
      return isBlockedIpv4Bytes(w6 >> 8, w6 & 0xff, w7 >> 8, w7 & 0xff);
    }
    const isNat64WellKnown =
      words[0] === 0x0064 &&
      words[1] === 0xff9b &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0 &&
      words[5] === 0;
    if (isNat64WellKnown) return true; // 64:ff9b::/96 (NAT64 well-known prefix)
    const first = words[0]!;
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
    if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 (deprecated site-local)
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
    if (first === 0x2002) return true; // 2002::/16 (6to4)
    if (first === 0x2001 && words[1] === 0x0000) return true; // 2001:0000::/32 (Teredo)
    return false;
  }
  return true;
}

export interface PinnedHttpsWebhookTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

/**
 * Validates that an outbound webhook URL uses HTTPS, carries no embedded credentials,
 * does not target localhost/.local/private IP literals, and resolves via DNS only to public IPs.
 * Returns the parsed URL alongside a validated pinned IP address & family to prevent DNS rebinding TOCTOU.
 */
export async function assertSafeHttpsWebhookUrl(
  rawUrl: string,
): Promise<PinnedHttpsWebhookTarget> {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid webhook URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Webhook URL must use https:");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Webhook URL must not include embedded credentials");
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    throw new Error("Webhook URL missing hostname");
  }
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local")
  ) {
    throw new Error("Webhook URL host is not allowed");
  }

  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error("Webhook URL targets a blocked private or internal IP");
    }
    return {
      url: parsed,
      address: hostname,
      family: literalFamily === 6 ? 6 : 4,
    };
  }

  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error("Webhook URL hostname did not resolve");
  }
  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new Error("Webhook URL resolved to a blocked private or internal IP");
    }
  }
  const pinned = records[0]!;
  return {
    url: parsed,
    address: pinned.address,
    family: pinned.family === 6 ? 6 : 4,
  };
}

export function postPinnedHttpsJson(
  target: PinnedHttpsWebhookTarget,
  payload: unknown,
  timeoutMs: number,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const bodyStr = typeof payload === "string" ? payload : JSON.stringify(payload);
  const bodyBuf = Buffer.from(bodyStr, "utf8");
  const cleanHost = target.url.hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishOk = (status: number, body: string) => {
      if (!settled) {
        settled = true;
        resolve({ status, body });
      }
    };
    const finishErr = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const req = https.request(
      {
        protocol: target.url.protocol,
        hostname: target.url.hostname,
        port: target.url.port ? Number(target.url.port) : 443,
        path: `${target.url.pathname || "/"}${target.url.search || ""}`,
        method: "POST",
        servername: net.isIP(cleanHost) === 0 ? target.url.hostname : undefined,
        headers: {
          ...extraHeaders,
          host: target.url.host,
          "content-type": "application/json; charset=utf-8",
          "content-length": String(bodyBuf.length),
        },
        timeout: timeoutMs,
        lookup: (_hostname, options, callback) => {
          if (typeof options === "object" && options?.all) {
            callback(null, [{ address: target.address, family: target.family }]);
          } else {
            callback(null, target.address, target.family);
          }
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          if (total < 64 * 1024) {
            chunks.push(chunk);
            total += chunk.length;
          }
        });
        res.on("end", () => {
          finishOk(res.statusCode ?? 0, Buffer.concat(chunks).toString("utf8"));
        });
        res.on("error", (err) => {
          finishErr(err instanceof Error ? err : new Error(String(err)));
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("Webhook request timed out"));
    });
    req.on("error", (err) => {
      finishErr(err instanceof Error ? err : new Error(String(err)));
    });
    req.write(bodyBuf);
    req.end();
  });
}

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
 * Parses a Telegram `callback_query` update produced by an interactive approval inline button.
 * Expects `callback_data` formatted as `perm:<decision>:<requestId>`.
 */
export function parseTelegramCallbackQuery(update: unknown): BotApprovalAction | null {
  if (!update || typeof update !== "object") return null;
  const u = update as Record<string, unknown>;
  const cb = u.callback_query as Record<string, unknown> | undefined;
  if (!cb || typeof cb !== "object") return null;
  const callbackId = typeof cb.id === "string" ? cb.id : undefined;
  const data = typeof cb.data === "string" ? cb.data.trim() : "";
  const match = /^perm:(allow_once|allow_session|deny):([a-zA-Z0-9._:-]{4,128})$/.exec(data);
  if (!match?.[1] || !match[2]) return null;
  const msg = cb.message as Record<string, unknown> | undefined;
  const chat = msg?.chat as Record<string, unknown> | undefined;
  const from = cb.from as Record<string, unknown> | undefined;
  const chatId =
    chat?.id !== undefined && chat?.id !== null
      ? String(chat.id)
      : from?.id !== undefined && from?.id !== null
        ? String(from.id)
        : "";
  if (!chatId) return null;
  return {
    channel: "telegram",
    chatId,
    callbackId,
    decision: match[1] as BotApprovalAction["decision"],
    requestId: match[2],
  };
}

/**
 * Parses a Feishu `card.action.trigger` event payload into a normalized approval action.
 */
export function parseFeishuCardAction(payload: unknown): BotApprovalAction | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const action = obj.action as Record<string, unknown> | undefined;
  const value = action?.value as Record<string, unknown> | undefined;
  if (!value || value.kind !== "perm") return null;
  const decision = value.decision;
  const requestId = typeof value.requestId === "string" ? value.requestId.trim() : "";
  if (
    (decision !== "allow_once" && decision !== "allow_session" && decision !== "deny") ||
    !requestId
  ) {
    return null;
  }
  const ctx = obj.context as Record<string, unknown> | undefined;
  const operator = obj.operator as Record<string, unknown> | undefined;
  const chatId =
    typeof ctx?.open_chat_id === "string" && ctx.open_chat_id
      ? ctx.open_chat_id
      : typeof value.chatId === "string" && value.chatId
        ? value.chatId
        : typeof operator?.open_id === "string"
          ? operator.open_id
          : "";
  if (!chatId) return null;
  return {
    channel: "feishu",
    chatId,
    requestId,
    decision,
  };
}

/**
 * Parses a Feishu / Lark webhook callback payload.
 * Handles both `url_verification` challenge handshakes and `im.message.receive_v1` text events.
 */
export function parseFeishuEvent(body: unknown): {
  challenge?: string;
  token?: string;
  eventId?: string;
  message: BotInboundMessage | null;
} {
  if (!body || typeof body !== "object") return { message: null };
  const obj = body as Record<string, unknown>;
  const header = obj.header as Record<string, unknown> | undefined;
  const token =
    typeof obj.token === "string"
      ? obj.token
      : typeof header?.token === "string"
        ? String(header.token)
        : undefined;
  const headerEventId =
    typeof header?.event_id === "string" && header.event_id.trim()
      ? header.event_id.trim()
      : undefined;

  if (obj.type === "url_verification" && typeof obj.challenge === "string") {
    return { challenge: obj.challenge, token, eventId: headerEventId, message: null };
  }

  const event = obj.event as Record<string, unknown> | undefined;
  const messageObj = event?.message as Record<string, unknown> | undefined;
  const rawMessageId =
    typeof messageObj?.message_id === "string" ? messageObj.message_id.trim() : "";
  const eventId = headerEventId ?? (rawMessageId || undefined);

  if (!messageObj || messageObj.message_type !== "text") {
    return { token, eventId, message: null };
  }

  const chatId = typeof messageObj.chat_id === "string" ? messageObj.chat_id : "";
  const messageId = rawMessageId;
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
    return { token, eventId, message: null };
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
    eventId,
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
      await proxyFetch(`https://api.telegram.org/bot${token}/deleteWebhook?drop_pending_updates=false`, {
        method: "POST",
        signal: signal ?? AbortSignal.timeout(8_000),
      });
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

export class BotGatewayService {
  private readonly configPath: string;
  private readonly host: RustHostClient;
  private readonly agent: AgentBridge;
  private readonly secrets?: SecretStore;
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
  private seenEventIds = new Map<string, number>();
  private processedApprovalIds = new Set<string>();
  private unsubTurnSettled: (() => void) | null = null;
  private unsubPermissionRequest: (() => void) | null = null;
  private telegramPollTimer: ReturnType<typeof setTimeout> | null = null;
  private telegramAbortController: AbortController | null = null;
  private telegramWebhookCleared = false;
  private telegramConflictBackoffMs = 0;
  private telegramOffset = 0;
  private pollingTelegram = false;
  private feishuWsClient: Lark.WSClient | null = null;
  private feishuWsCredKey = "";

  private readonly telegramAdapter: TelegramBotAdapter;
  private readonly feishuAdapter: FeishuBotAdapter;

  constructor(deps: {
    activeDataDir: string;
    host: RustHostClient;
    agent: AgentBridge;
    secrets?: SecretStore;
  }) {
    this.configPath = path.join(deps.activeDataDir, "bot-channels.json");
    this.host = deps.host;
    this.agent = deps.agent;
    this.secrets = deps.secrets;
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

    if (typeof deps.agent.subscribePermissionRequest === "function") {
      this.unsubPermissionRequest = deps.agent.subscribePermissionRequest((req) => {
        const target = this.sessionToChatMap.get(req.sessionId);
        if (!target) return;
        if (target.channel === "telegram") {
          void this.telegramAdapter.sendApprovalPrompt(target.chatId, req).catch((err) => {
            this.status.telegram.lastError = err instanceof Error ? err.message : String(err);
          });
        } else {
          void this.feishuAdapter.sendApprovalCard(target.chatId, req).catch((err) => {
            this.status.feishu.lastError = err instanceof Error ? err.message : String(err);
          });
        }
      });
    }
  }

  private loadConfig(): void {
    let migratedPlaintextSecrets = false;
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = fs.readFileSync(this.configPath, "utf8");
        const parsed = JSON.parse(raw) as Partial<BotGatewayConfig>;
        this.config = {
          telegram: { ...DEFAULT_BOT_GATEWAY_CONFIG.telegram, ...(parsed.telegram ?? {}) },
          feishu: { ...DEFAULT_BOT_GATEWAY_CONFIG.feishu, ...(parsed.feishu ?? {}) },
        };
      }
    } catch {
      this.config = structuredClone(DEFAULT_BOT_GATEWAY_CONFIG);
    }

    if (this.secrets) {
      const resolveField = (secretKey: string, diskValue: string): string => {
        const stored = this.secrets?.get(secretKey);
        if (stored !== null && stored !== undefined && stored.length > 0) {
          if (diskValue.trim().length > 0) {
            migratedPlaintextSecrets = true;
          }
          return stored;
        }
        if (diskValue.trim().length > 0) {
          try {
            this.secrets?.set(secretKey, diskValue.trim());
            migratedPlaintextSecrets = true;
          } catch {
            // Keep in-memory value even if secret migration fails
          }
          return diskValue.trim();
        }
        return "";
      };

      this.config.telegram.botToken = resolveField(
        BOT_SECRET_TELEGRAM_TOKEN,
        this.config.telegram.botToken,
      );
      this.config.feishu.appSecret = resolveField(
        BOT_SECRET_FEISHU_APP_SECRET,
        this.config.feishu.appSecret,
      );
      this.config.feishu.verificationToken = resolveField(
        BOT_SECRET_FEISHU_VERIFICATION_TOKEN,
        this.config.feishu.verificationToken,
      );
      this.config.feishu.webhookUrl = resolveField(
        BOT_SECRET_FEISHU_WEBHOOK_URL,
        this.config.feishu.webhookUrl,
      );
    }

    if (migratedPlaintextSecrets) {
      this.saveConfig();
    }

    this.status.telegram.enabled = this.config.telegram.enabled;
    this.status.feishu.enabled = this.config.feishu.enabled;
  }

  private saveConfig(): void {
    try {
      const diskConfig: BotGatewayConfig = structuredClone(this.config);
      if (this.secrets) {
        const persistSecret = (secretKey: string, value: string): boolean => {
          try {
            const trimmed = value.trim();
            if (trimmed) {
              this.secrets?.set(secretKey, trimmed);
            } else {
              this.secrets?.delete(secretKey);
            }
            return true;
          } catch {
            return false;
          }
        };
        if (persistSecret(BOT_SECRET_TELEGRAM_TOKEN, this.config.telegram.botToken)) {
          diskConfig.telegram.botToken = "";
        }
        if (persistSecret(BOT_SECRET_FEISHU_APP_SECRET, this.config.feishu.appSecret)) {
          diskConfig.feishu.appSecret = "";
        }
        if (
          persistSecret(BOT_SECRET_FEISHU_VERIFICATION_TOKEN, this.config.feishu.verificationToken)
        ) {
          diskConfig.feishu.verificationToken = "";
        }
        if (persistSecret(BOT_SECRET_FEISHU_WEBHOOK_URL, this.config.feishu.webhookUrl)) {
          diskConfig.feishu.webhookUrl = "";
        }
      }

      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      const tmpPath = `${this.configPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      const payload = JSON.stringify(diskConfig, null, 2);
      fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
      try {
        fs.renameSync(tmpPath, this.configPath);
      } catch {
        fs.writeFileSync(this.configPath, payload, { encoding: "utf8", mode: 0o600 });
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
      try {
        fs.chmodSync(this.configPath, 0o600);
      } catch {
        // ignore
      }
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

  private isDuplicateEvent(eventKey: string, nowMs = Date.now()): boolean {
    for (const [key, seenAt] of this.seenEventIds) {
      if (nowMs - seenAt > EVENT_DEDUP_TTL_MS) {
        this.seenEventIds.delete(key);
      }
    }
    if (this.seenEventIds.has(eventKey)) {
      return true;
    }
    while (this.seenEventIds.size >= MAX_SEEN_EVENT_IDS) {
      const oldestKey = this.seenEventIds.keys().next().value;
      if (oldestKey === undefined) break;
      this.seenEventIds.delete(oldestKey);
    }
    this.seenEventIds.set(eventKey, nowMs);
    return false;
  }

  private async dispatchInboundMessage(kind: BotChannelKind, msg: BotInboundMessage): Promise<void> {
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
  }

  private tryAuthorizeAndClaimApproval(
    action: BotApprovalAction,
  ): { allowed: true } | { allowed: false; reason: "unauthorized_chat" | "duplicate_approval" } {
    const adapter = action.channel === "telegram" ? this.telegramAdapter : this.feishuAdapter;
    if (!adapter.isAuthorizedChatId(action.chatId)) {
      return { allowed: false, reason: "unauthorized_chat" };
    }
    const idempotencyKey = `${action.channel}:perm:${action.requestId}`;
    if (this.processedApprovalIds.has(idempotencyKey)) {
      return { allowed: false, reason: "duplicate_approval" };
    }
    this.processedApprovalIds.add(idempotencyKey);
    if (this.processedApprovalIds.size > 1000) {
      const oldest = this.processedApprovalIds.values().next().value;
      if (oldest) this.processedApprovalIds.delete(oldest);
    }
    return { allowed: true };
  }

  private async executeClaimedApprovalAction(action: BotApprovalAction): Promise<{ ok: boolean }> {
    const label =
      action.decision === "deny"
        ? "已拒绝"
        : action.decision === "allow_session"
          ? "已设为本会话允许"
          : "已允许一次";
    if (action.channel === "telegram" && action.callbackId) {
      void this.telegramAdapter.answerCallbackQuery(action.callbackId, label);
    }
    await this.agent.respondPermission({
      requestId: action.requestId,
      decision: action.decision,
    });
    this.status[action.channel].messagesHandled += 1;
    this.status[action.channel].connected = true;
    this.status[action.channel].lastError = null;
    return { ok: true };
  }

  private async handleApprovalAction(
    action: BotApprovalAction,
  ): Promise<{ ok: boolean; ignored?: string }> {
    const claim = this.tryAuthorizeAndClaimApproval(action);
    if (!claim.allowed) {
      if (action.channel === "telegram" && action.callbackId) {
        const tip =
          claim.reason === "unauthorized_chat" ? "未授权的会话" : "该审批已处理";
        void this.telegramAdapter.answerCallbackQuery(action.callbackId, tip);
      }
      return {
        ok: claim.reason === "duplicate_approval",
        ignored: claim.reason,
      };
    }
    return this.executeClaimedApprovalAction(action);
  }

  async handleInbound(
    kind: BotChannelKind,
    payload: unknown,
  ): Promise<{ ok: boolean; challenge?: string; ignored?: string }> {
    if (kind === "feishu") {
      if (!this.config.feishu.enabled) {
        return { ok: false, ignored: "disabled" };
      }
      const parsed = parseFeishuEvent(payload);
      const expected = this.config.feishu.verificationToken.trim();
      if (!expected || !parsed.token || !timingSafeEqualToken(parsed.token, expected)) {
        return { ok: false, ignored: "invalid_verification_token" };
      }
      if (parsed.challenge) {
        return { ok: true, challenge: parsed.challenge };
      }
      const msg = parsed.message;
      if (!msg) return { ok: true, ignored: "empty_or_non_text" };
      if (!this.feishuAdapter.isAuthorized(msg)) {
        return { ok: false, ignored: "unauthorized_chat" };
      }
      const eventId = parsed.eventId ?? msg.messageId;
      if (eventId && this.isDuplicateEvent(`feishu:${eventId}`)) {
        return { ok: true, ignored: "duplicate_event" };
      }
      void this.dispatchInboundMessage("feishu", msg).catch((err) => {
        this.status.feishu.lastError = err instanceof Error ? err.message : String(err);
      });
      return { ok: true };
    }

    const cbAction = parseTelegramCallbackQuery(payload);
    if (cbAction) {
      return this.handleApprovalAction(cbAction);
    }

    const adapter = this.telegramAdapter;
    const msg = adapter.parseInbound(payload);
    if (!msg) return { ok: true, ignored: "empty_or_non_text" };
    if (!adapter.isAuthorized(msg)) return { ok: false, ignored: "unauthorized_chat" };

    await this.dispatchInboundMessage("telegram", msg);
    return { ok: true };
  }

  private async pollTelegramOnce(): Promise<void> {
    if (this.pollingTelegram) return;
    const cfg = this.config.telegram;
    if (!cfg.enabled || !cfg.botToken.trim()) return;
    this.pollingTelegram = true;
    const controller = new AbortController();
    this.telegramAbortController = controller;
    const timeoutId = setTimeout(() => controller.abort(), 12_000);
    try {
      if (!this.telegramWebhookCleared) {
        await this.telegramAdapter.deleteWebhook(controller.signal);
        this.telegramWebhookCleared = true;
      }
      const res = await proxyFetch(
        `https://api.telegram.org/bot${cfg.botToken.trim()}/getUpdates?timeout=0&offset=${this.telegramOffset}`,
        { signal: controller.signal },
      );
      this.status.telegram.lastPollAt = Date.now();
      if (res.status === 409) {
        this.telegramConflictBackoffMs = Math.min(
          60_000,
          this.telegramConflictBackoffMs > 0 ? this.telegramConflictBackoffMs * 2 : 5_000,
        );
        this.status.telegram.connected = false;
        this.status.telegram.lastError = `HTTP 409 Conflict (backing off ${Math.round(this.telegramConflictBackoffMs / 1000)}s)`;
        return;
      }
      if (!res.ok) {
        this.status.telegram.connected = false;
        this.status.telegram.lastError = `HTTP ${res.status}`;
        return;
      }
      this.telegramConflictBackoffMs = 0;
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
      if (!controller.signal.aborted) {
        this.status.telegram.connected = false;
        this.status.telegram.lastError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      clearTimeout(timeoutId);
      if (this.telegramAbortController === controller) {
        this.telegramAbortController = null;
      }
      this.pollingTelegram = false;
      this.scheduleNextTelegramPoll();
    }
  }

  private scheduleNextTelegramPoll(): void {
    if (this.telegramPollTimer) {
      clearTimeout(this.telegramPollTimer);
      this.telegramPollTimer = null;
    }
    if (!this.config.telegram.enabled || !this.config.telegram.botToken.trim()) {
      return;
    }
    const baseMs = Math.max(3000, (this.config.telegram.pollIntervalSec || 5) * 1000);
    const delayMs = Math.max(baseMs, this.telegramConflictBackoffMs);
    this.telegramPollTimer = setTimeout(() => {
      this.telegramPollTimer = null;
      void this.pollTelegramOnce();
    }, delayMs);
    this.telegramPollTimer.unref?.();
  }

  private stopFeishuWsClient(): void {
    if (this.feishuWsClient) {
      try {
        (this.feishuWsClient as unknown as { close?: () => void }).close?.();
      } catch {
        // ignore close errors
      }
      this.feishuWsClient = null;
      this.feishuWsCredKey = "";
    }
  }

  private syncFeishuWsClient(): void {
    const cfg = this.config.feishu;
    const appId = cfg.appId.trim();
    const appSecret = cfg.appSecret.trim();
    if (!cfg.enabled || !appId || !appSecret) {
      this.stopFeishuWsClient();
      return;
    }
    const credKey = `${appId}:${crypto.createHash("sha256").update(appSecret).digest("hex").slice(0, 12)}`;
    if (this.feishuWsClient && this.feishuWsCredKey === credKey) {
      return;
    }
    this.stopFeishuWsClient();
    try {
      const dispatcher = new Lark.EventDispatcher({}).register({
        "im.message.receive_v1": async (data: unknown) => {
          const parsed = parseFeishuEvent({ event: data });
          const msg = parsed.message;
          if (!msg) return;
          if (!this.feishuAdapter.isAuthorized(msg)) return;
          const eventId = parsed.eventId ?? msg.messageId;
          if (eventId && this.isDuplicateEvent(`feishu:${eventId}`)) return;
          this.status.feishu.lastPollAt = Date.now();
          void this.dispatchInboundMessage("feishu", msg).catch((err) => {
            this.status.feishu.lastError = err instanceof Error ? err.message : String(err);
          });
        },
        "card.action.trigger": async (data: unknown) => {
          const action = parseFeishuCardAction(data);
          if (!action) {
            return { toast: { type: "warning", content: "无效审批操作" } };
          }
          // Synchronously verify authorization & idempotency before returning toast (O(1) in-memory)
          const claim = this.tryAuthorizeAndClaimApproval(action);
          if (!claim.allowed) {
            if (claim.reason === "unauthorized_chat") {
              return { toast: { type: "error", content: "未授权的会话，已拒绝审批操作" } };
            }
            return { toast: { type: "info", content: "该审批已处理，请勿重复操作" } };
          }
          // Immediately ACK within Feishu's 3-second card callback window while executing asynchronously
          void this.executeClaimedApprovalAction(action).catch((err) => {
            this.status.feishu.lastError = err instanceof Error ? err.message : String(err);
          });
          return {
            toast: {
              type: "success",
              content:
                action.decision === "deny"
                  ? "已提交拒绝"
                  : action.decision === "allow_session"
                    ? "已提交本会话允许"
                    : "已提交允许一次",
            },
          };
        },
      });

      const wsClient = new Lark.WSClient({
        appId,
        appSecret,
        loggerLevel: Lark.LoggerLevel.error,
      });
      this.feishuWsClient = wsClient;
      this.feishuWsCredKey = credKey;
      void wsClient
        .start({ eventDispatcher: dispatcher })
        .then(() => {
          this.status.feishu.connected = true;
          this.status.feishu.lastError = null;
        })
        .catch((err: unknown) => {
          this.status.feishu.connected = false;
          this.status.feishu.lastError = err instanceof Error ? err.message : String(err);
        });
    } catch (err) {
      this.status.feishu.connected = false;
      this.status.feishu.lastError = err instanceof Error ? err.message : String(err);
    }
  }

  private restartPollingIfNeeded(): void {
    if (this.telegramPollTimer) {
      clearTimeout(this.telegramPollTimer);
      this.telegramPollTimer = null;
    }
    this.telegramAbortController?.abort();
    this.telegramAbortController = null;
    this.telegramWebhookCleared = false;
    this.telegramConflictBackoffMs = 0;

    if (this.config.telegram.enabled && this.config.telegram.botToken.trim()) {
      this.scheduleNextTelegramPoll();
    }
    this.syncFeishuWsClient();
  }

  start(): void {
    this.restartPollingIfNeeded();
  }

  dispose(): void {
    if (this.unsubTurnSettled) {
      this.unsubTurnSettled();
      this.unsubTurnSettled = null;
    }
    if (this.unsubPermissionRequest) {
      this.unsubPermissionRequest();
      this.unsubPermissionRequest = null;
    }
    if (this.telegramPollTimer) {
      clearTimeout(this.telegramPollTimer);
      this.telegramPollTimer = null;
    }
    this.telegramAbortController?.abort();
    this.telegramAbortController = null;
    this.stopFeishuWsClient();
  }
}
