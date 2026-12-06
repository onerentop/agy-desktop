import crypto from "node:crypto";
import path from "node:path";
import type {
  BotChannelKind,
  BotGatewayConfig,
  BotGatewayStatus,
  BotInboundMessage,
  BotTestResult,
} from "@agy-desktop/shared";
import * as Lark from "@larksuiteoapi/node-sdk";
import type { AgentBridge } from "./agentBridge.ts";
import {
  DEFAULT_BOT_GATEWAY_CONFIG,
  loadBotGatewayConfig,
  saveBotGatewayConfig,
} from "./botGateway/configStore.ts";
import { FeishuBotAdapter } from "./botGateway/feishuTransport.ts";
import {
  type BotApprovalAction,
  type BotChannelAdapter,
  parseFeishuCardAction,
  parseFeishuEvent,
  parseTelegramCallbackQuery,
  parseTelegramUpdate,
  splitBotMessageChunks,
} from "./botGateway/parsers.ts";
import { TelegramBotAdapter } from "./botGateway/telegramTransport.ts";
import {
  assertSafeHttpsWebhookUrl,
  type PinnedHttpsWebhookTarget,
  postPinnedHttpsJson,
  timingSafeEqualToken,
} from "./botGateway/webhookSecurity.ts";
import type { RustHostClient } from "./hostClient.ts";
import { proxyFetch } from "./networkProxy.ts";
import type { SecretStore } from "./secrets.ts";

export type { BotApprovalAction, BotChannelAdapter, PinnedHttpsWebhookTarget };
export {
  assertSafeHttpsWebhookUrl,
  parseFeishuCardAction,
  parseFeishuEvent,
  parseTelegramCallbackQuery,
  parseTelegramUpdate,
  postPinnedHttpsJson,
  splitBotMessageChunks,
};

const EVENT_DEDUP_TTL_MS = 10 * 60 * 1000;
const MAX_SEEN_EVENT_IDS = 2000;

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
  private chatBotOverrideMap = new Map<string, string | null>();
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
        const adapter = target.channel === "telegram" ? this.telegramAdapter : this.feishuAdapter;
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
    const loaded = loadBotGatewayConfig(this.configPath, this.secrets);
    this.config = loaded.config;
    if (loaded.migratedPlaintextSecrets) {
      this.saveConfig();
    }
    this.status.telegram.enabled = this.config.telegram.enabled;
    this.status.feishu.enabled = this.config.feishu.enabled;
  }

  private saveConfig(): void {
    saveBotGatewayConfig(this.configPath, this.config, this.secrets);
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

  private async sendChannelReply(
    kind: BotChannelKind,
    chatId: string,
    text: string,
  ): Promise<void> {
    const adapter = kind === "telegram" ? this.telegramAdapter : this.feishuAdapter;
    const res = await adapter.sendReply(chatId, text).catch((err) => ({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }));
    if (!res.ok && res.error) {
      this.status[kind].lastError = res.error;
    }
  }

  /**
   * Persist the latest authorized chat target (and optional per-Bot chat binding) to `bot-channels.json`
   * so proactive Routine/Heartbeat alerts still reach the user after a restart.
   */
  private rememberActiveChat(kind: BotChannelKind, chatId: string, botId?: string | null): void {
    const cleanChat = chatId.trim();
    if (!cleanChat) return;
    const cfg = this.config[kind];
    let dirty = false;
    if (cfg.lastActiveChatId !== cleanChat) {
      cfg.lastActiveChatId = cleanChat;
      dirty = true;
    }
    const cleanBot = botId?.trim() || "";
    if (cleanBot) {
      const map = { ...(cfg.lastActiveChatByBot ?? {}) };
      if (map[cleanBot] !== cleanChat) {
        map[cleanBot] = cleanChat;
        // Cap persisted map size to 64 entries
        const keys = Object.keys(map);
        if (keys.length > 64 && keys[0]) {
          delete map[keys[0]];
        }
        cfg.lastActiveChatByBot = map;
        dirty = true;
      }
    }
    if (dirty) {
      this.saveConfig();
    }
  }

  /**
   * Push a proactive Routine / Heartbeat alert to the most relevant enabled IM channel
   * (Telegram / Feishu): prioritizes in-memory active chat matching `botId`, persisted
   * `lastActiveChatByBot[botId]`, channel `defaultBotId` + `allowedChatIds`/`lastActiveChatId`,
   * then any enabled channel's persisted last active chat.
   */
  async pushProactiveBotMessage(input: {
    botId?: string | null;
    title: string;
    body: string;
  }): Promise<{ delivered: number }> {
    const cleanBody = input.body.trim();
    if (!cleanBody) return { delivered: 0 };
    const message = `🔔 ${input.title}\n\n${cleanBody}`;
    const targets = new Map<string, { channel: BotChannelKind; chatId: string }>();
    const targetBotId = input.botId?.trim() || null;
    const channels: BotChannelKind[] = ["feishu", "telegram"];

    // 1. In-memory active chats currently mapped to this Bot
    if (targetBotId) {
      for (const [key, overrideBotId] of this.chatBotOverrideMap.entries()) {
        if (overrideBotId !== targetBotId) continue;
        const sep = key.indexOf(":");
        if (sep <= 0) continue;
        const channel = key.slice(0, sep) as BotChannelKind;
        const chatId = key.slice(sep + 1);
        if (chatId && this.config[channel].enabled) {
          targets.set(key, { channel, chatId });
        }
      }
      // 2. Persisted per-Bot last active chat across restarts
      for (const channel of channels) {
        const cfg = this.config[channel];
        if (!cfg.enabled) continue;
        const persistedChat = cfg.lastActiveChatByBot?.[targetBotId]?.trim();
        if (persistedChat) {
          targets.set(`${channel}:${persistedChat}`, { channel, chatId: persistedChat });
        }
      }
    }

    // 3. Channels whose defaultBotId matches this Bot (using allowedChatIds[0] or persisted lastActiveChatId)
    for (const channel of channels) {
      const cfg = this.config[channel];
      if (!cfg.enabled) continue;
      const matchesDefaultBot =
        !targetBotId || !cfg.defaultBotId || cfg.defaultBotId === targetBotId;
      if (!matchesDefaultBot && targets.size > 0) continue;
      const fallbackChat = cfg.allowedChatIds?.[0]?.trim() || cfg.lastActiveChatId?.trim() || "";
      if (fallbackChat && matchesDefaultBot) {
        targets.set(`${channel}:${fallbackChat}`, { channel, chatId: fallbackChat });
      }
    }

    // 4. Final fallback: any enabled channel with an explicit or persisted chatId
    if (targets.size === 0) {
      for (const channel of channels) {
        const cfg = this.config[channel];
        if (!cfg.enabled) continue;
        const fallbackChat = cfg.allowedChatIds?.[0]?.trim() || cfg.lastActiveChatId?.trim() || "";
        if (fallbackChat) {
          targets.set(`${channel}:${fallbackChat}`, { channel, chatId: fallbackChat });
        }
      }
    }

    let delivered = 0;
    for (const target of targets.values()) {
      await this.sendChannelReply(target.channel, target.chatId, message);
      delivered += 1;
    }
    return { delivered };
  }

  private async dispatchInboundMessage(
    kind: BotChannelKind,
    msg: BotInboundMessage,
  ): Promise<void> {
    const key = `${kind}:${msg.chatId}`;
    const trimmed = msg.text.trim();
    const channelDefaultBotId =
      kind === "telegram"
        ? (this.config.telegram.defaultBotId ?? null)
        : (this.config.feishu.defaultBotId ?? null);

    // Support `/bot` and `/bot <name|id|clear>` command directly inside Feishu / Telegram chats
    if (/^\/bot(?:\s|$)/i.test(trimmed)) {
      const arg = trimmed.replace(/^\/bot\s*/i, "").trim();
      const appCfg = await this.agent.getConfig().catch(() => null);
      const bots = appCfg?.longTermMemory?.bots ?? [];
      const currentBotId = this.chatBotOverrideMap.has(key)
        ? (this.chatBotOverrideMap.get(key) ?? null)
        : channelDefaultBotId;
      const currentBot = bots.find((b) => b.id === currentBotId) ?? null;

      if (!arg || arg.toLowerCase() === "list") {
        const lines = bots.map((b) => `${b.id === currentBotId ? "👉 " : "• "}${b.name} (${b.id})`);
        const reply = [
          `当前绑定 Bot：${currentBot ? `${currentBot.name} (${currentBot.id})` : "无（普通项目模式）"}`,
          lines.length > 0 ? `可用 Bot：\n${lines.join("\n")}` : "暂无已配置的 Bot。",
          "发送 `/bot <名称或ID>` 切换 Bot，发送 `/bot none` 恢复普通模式。",
        ].join("\n\n");
        await this.sendChannelReply(kind, msg.chatId, reply);
        return;
      }

      if (["none", "clear", "off", "无"].includes(arg.toLowerCase())) {
        this.chatBotOverrideMap.set(key, null);
        this.chatSessionMap.delete(key);
        await this.sendChannelReply(
          kind,
          msg.chatId,
          "已取消当前聊天的 Bot 绑定，恢复普通会话模式。",
        );
        return;
      }

      const lowerArg = arg.toLowerCase();
      const matched = bots.find(
        (b) =>
          b.id.toLowerCase() === lowerArg ||
          b.name.toLowerCase() === lowerArg ||
          b.name.toLowerCase().includes(lowerArg),
      );
      if (!matched) {
        await this.sendChannelReply(
          kind,
          msg.chatId,
          `未找到匹配「${arg}」的 Bot，可发送 \`/bot list\` 查看可用列表。`,
        );
        return;
      }
      this.chatBotOverrideMap.set(key, matched.id);
      this.chatSessionMap.delete(key);
      this.rememberActiveChat(kind, msg.chatId, matched.id);
      await this.sendChannelReply(
        kind,
        msg.chatId,
        `已切换当前聊天至 Bot「${matched.name}」${matched.description ? `：${matched.description}` : ""}`,
      );
      return;
    }

    const activeBotId = this.chatBotOverrideMap.has(key)
      ? (this.chatBotOverrideMap.get(key) ?? null)
      : channelDefaultBotId;
    let sessionId = this.chatSessionMap.get(key);
    if (!sessionId) {
      const projectId =
        kind === "telegram"
          ? this.config.telegram.defaultProjectId
          : this.config.feishu.defaultProjectId;
      const appCfg = activeBotId ? await this.agent.getConfig().catch(() => null) : null;
      const boundBot = activeBotId
        ? (appCfg?.longTermMemory?.bots?.find((b) => b.id === activeBotId) ?? null)
        : null;
      const channelLabel = kind === "telegram" ? "Telegram" : "Feishu";
      const created = await this.host.call("session.create", {
        projectId: boundBot ? null : projectId,
        botId: boundBot ? boundBot.id : undefined,
        backendId: boundBot?.backendId ?? undefined,
        modelId: boundBot?.modelId ?? undefined,
        title: boundBot
          ? `[${channelLabel} · ${boundBot.name}] ${msg.senderName ?? msg.chatId}`
          : `[${channelLabel}] ${msg.senderName ?? msg.chatId}`,
      });
      sessionId = created.id;
      this.chatSessionMap.set(key, sessionId);
    }
    this.sessionToChatMap.set(sessionId, { channel: kind, chatId: msg.chatId });
    this.rememberActiveChat(kind, msg.chatId, activeBotId);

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
        const tip = claim.reason === "unauthorized_chat" ? "未授权的会话" : "该审批已处理";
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
