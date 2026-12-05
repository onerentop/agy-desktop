import crypto from "node:crypto";
import type { BotChannelKind, BotInboundMessage, BotTestResult } from "@agy-desktop/shared";

export interface BotApprovalAction {
  channel: BotChannelKind;
  chatId: string;
  callbackId?: string;
  requestId: string;
  decision: "allow_once" | "allow_session" | "deny";
}

export interface BotChannelAdapter {
  readonly kind: BotChannelKind;
  parseInbound(payload: unknown): BotInboundMessage | null;
  isAuthorized(msg: BotInboundMessage): boolean;
  sendReply(chatId: string, text: string): Promise<{ ok: boolean; error?: string }>;
  testConnection(): Promise<BotTestResult>;
}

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
