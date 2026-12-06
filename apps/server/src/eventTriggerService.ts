import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type AppConfig,
  type BotEventTrigger,
  type BotEventTriggerFireResult,
  BotEventTriggerSchema,
  type BotEventTriggerUpsertInput,
  BotEventTriggerUpsertInputSchema,
  clampPermissionMode,
  isSilentHeartbeatReply,
  matchesWatchPattern,
  renderEventTriggerPrompt,
  resolveBotPermissionCeiling,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import type { AgentBridge } from "./agentBridge.ts";
import type { RustHostClient } from "./hostClient.ts";
import { sanitizeInjectedMemorySnippet } from "./memory/sanitizeMemoryText.ts";
import type { SecretStore } from "./secrets.ts";

const MAX_TRIGGERS = 64;
const FILE_WATCH_DEBOUNCE_MS = 600;
const WEBHOOK_REPLAY_WINDOW_MS = 5 * 60 * 1000;
const HEARTBEAT_SILENT_PREFIX = [
  "[Event-Driven Trigger Execution]",
  "You were triggered automatically by an external webhook or local file change.",
  "If the event is benign, routine, or requires NO user attention, reply ONLY with `NO_REPLY` (no extra words) to suppress notifications.",
  "Otherwise, provide a concise, actionable summary.",
].join("\n");

export interface EventTriggerProactiveAlert {
  trigger: BotEventTrigger;
  botId: string;
  botName: string | null;
  sessionId: string;
  summary: string;
}

export interface EventTriggerServiceDeps {
  activeDataDir: string;
  host: RustHostClient;
  agent: Pick<AgentBridge, "getConfig" | "runTurnAndWait">;
  secrets?: SecretStore;
  onNotify?: (title: string, body: string, sessionId?: string) => void;
  onProactiveAlert?: (alert: EventTriggerProactiveAlert) => Promise<void> | void;
}

interface StoredTriggersFile {
  version: 1;
  triggers: BotEventTrigger[];
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractFinalAssistantText(blocks: readonly TranscriptBlock[]): string {
  const parts: string[] = [];
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const b = blocks[i];
    if (!b) continue;
    if (b.role === "user") break;
    if (b.role === "assistant" && b.kind === "text") {
      const payload = b.payload as Record<string, unknown> | null;
      const text = typeof payload?.text === "string" ? payload.text.trim() : "";
      if (text) parts.unshift(text);
    }
  }
  return parts.join("\n\n").trim();
}

export class EventTriggerService {
  private readonly storePath: string;
  private readonly host: RustHostClient;
  private readonly agent: Pick<AgentBridge, "getConfig" | "runTurnAndWait">;
  private readonly secrets?: SecretStore;
  private readonly onNotify?: (title: string, body: string, sessionId?: string) => void;
  private proactiveAlertHandler?: (alert: EventTriggerProactiveAlert) => Promise<void> | void;

  private triggers: BotEventTrigger[] = [];
  /** In-memory fallback secret store when `secrets` is omitted (e.g. unit tests). */
  private readonly memorySecrets = new Map<string, string>();
  private readonly watchers = new Map<string, fs.FSWatcher>();
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly inFlightTriggers = new Set<string>();
  private disposed = false;

  constructor(deps: EventTriggerServiceDeps) {
    this.storePath = path.join(deps.activeDataDir, "bot-event-triggers.json");
    this.host = deps.host;
    this.agent = deps.agent;
    this.secrets = deps.secrets;
    this.onNotify = deps.onNotify;
    this.proactiveAlertHandler = deps.onProactiveAlert;
    this.loadFromDisk();
  }

  setProactiveAlertHandler(
    handler: ((alert: EventTriggerProactiveAlert) => Promise<void> | void) | undefined,
  ): void {
    this.proactiveAlertHandler = handler;
  }

  start(): void {
    if (this.disposed) return;
    this.reconcileFileWatchers();
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    for (const watcher of this.watchers.values()) {
      try {
        watcher.close();
      } catch {
        // ignore close errors
      }
    }
    this.watchers.clear();
  }

  private secretKey(triggerId: string): string {
    return `event-trigger-secret:${triggerId}`;
  }

  private saveSecret(triggerId: string, secret: string): void {
    if (this.secrets) {
      this.secrets.set(this.secretKey(triggerId), secret);
    } else {
      this.memorySecrets.set(triggerId, secret);
    }
  }

  private readSecret(triggerId: string): string | null {
    if (this.secrets) {
      return this.secrets.get(this.secretKey(triggerId));
    }
    return this.memorySecrets.get(triggerId) ?? null;
  }

  private deleteSecret(triggerId: string): void {
    if (this.secrets) {
      this.secrets.delete(this.secretKey(triggerId));
    } else {
      this.memorySecrets.delete(triggerId);
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storePath)) {
        this.triggers = [];
        return;
      }
      const raw = JSON.parse(
        fs.readFileSync(this.storePath, "utf8"),
      ) as Partial<StoredTriggersFile>;
      const list = Array.isArray(raw.triggers) ? raw.triggers : [];
      const parsed: BotEventTrigger[] = [];
      for (const item of list) {
        const res = BotEventTriggerSchema.safeParse(item);
        if (res.success) {
          parsed.push({
            ...res.data,
            webhookSecret: "",
          });
        }
      }
      this.triggers = parsed;
    } catch {
      this.triggers = [];
    }
  }

  private persistToDisk(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const sanitized: StoredTriggersFile = {
        version: 1,
        triggers: this.triggers.map((t) => ({
          ...t,
          webhookSecret: "",
        })),
      };
      fs.writeFileSync(this.storePath, JSON.stringify(sanitized, null, 2), "utf8");
    } catch {
      // Non-fatal persistence failure
    }
  }

  private toPublicTrigger(t: BotEventTrigger): BotEventTrigger {
    const hasSecret =
      t.kind === "webhook" ? Boolean(this.readSecret(t.id) || t.hasWebhookSecret) : false;
    return {
      ...t,
      webhookSecret: "",
      hasWebhookSecret: hasSecret,
    };
  }

  listTriggers(): BotEventTrigger[] {
    return this.triggers.map((t) => this.toPublicTrigger(t));
  }

  upsertTrigger(rawInput: BotEventTriggerUpsertInput): {
    trigger: BotEventTrigger;
    plainSecret?: string;
  } {
    const input = BotEventTriggerUpsertInputSchema.parse(rawInput);
    if (input.kind === "file_watch" && !input.watchPath.trim()) {
      throw new Error("watchPath is required for file_watch triggers.");
    }

    const now = Date.now();
    const existingIdx = input.id ? this.triggers.findIndex((t) => t.id === input.id) : -1;
    const existing = existingIdx >= 0 ? this.triggers[existingIdx] : undefined;

    if (!existing && this.triggers.length >= MAX_TRIGGERS) {
      throw new Error(`Maximum number of event triggers (${MAX_TRIGGERS}) reached.`);
    }

    const id = existing?.id ?? input.id ?? `trig-${crypto.randomBytes(6).toString("hex")}`;

    let plainSecret: string | undefined;
    if (input.kind === "webhook") {
      const provided = typeof input.webhookSecret === "string" ? input.webhookSecret.trim() : "";
      if (provided) {
        this.saveSecret(id, provided);
        plainSecret = provided;
      } else if (!existing || !this.readSecret(id)) {
        const generated = `agy_wh_${crypto.randomBytes(18).toString("hex")}`;
        this.saveSecret(id, generated);
        plainSecret = generated;
      }
    }

    const next: BotEventTrigger = {
      id,
      name: input.name.trim(),
      enabled: input.enabled,
      kind: input.kind,
      botId: input.botId.trim(),
      projectId: input.projectId ?? null,
      promptTemplate: input.promptTemplate.trim(),
      webhookSecret: "",
      hasWebhookSecret: input.kind === "webhook" ? Boolean(this.readSecret(id)) : false,
      watchPath: input.kind === "file_watch" ? input.watchPath.trim() : "",
      watchPattern: input.kind === "file_watch" ? input.watchPattern.trim() : "",
      cooldownSec: input.cooldownSec,
      lastTriggeredAt: existing?.lastTriggeredAt ?? null,
      lastStatus: existing?.lastStatus ?? null,
      lastSummary: existing?.lastSummary ?? null,
      triggerCount: existing?.triggerCount ?? 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      this.triggers[existingIdx] = next;
    } else {
      this.triggers.unshift(next);
    }

    this.persistToDisk();
    this.reconcileFileWatchers();
    return {
      trigger: this.toPublicTrigger(next),
      ...(plainSecret ? { plainSecret } : {}),
    };
  }

  deleteTrigger(id: string): { ok: boolean } {
    const idx = this.triggers.findIndex((t) => t.id === id);
    if (idx < 0) return { ok: false };
    this.triggers.splice(idx, 1);
    this.deleteSecret(id);
    this.stopWatcher(id);
    this.persistToDisk();
    return { ok: true };
  }

  private verifyWebhookAuth(
    triggerId: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: string,
  ): boolean {
    const expected = this.readSecret(triggerId);
    // Fail-closed: refuse webhooks if secret is missing
    if (!expected) return false;

    const getHeader = (name: string): string => {
      const val = headers[name] ?? headers[name.toLowerCase()];
      if (Array.isArray(val)) return (val[0] ?? "").trim();
      return typeof val === "string" ? val.trim() : "";
    };

    // 1. Direct secret header (`X-AGY-Webhook-Secret`)
    const directSecret = getHeader("x-agy-webhook-secret");
    if (directSecret && timingSafeCompareStrings(directSecret, expected)) {
      return true;
    }

    // 2. `Authorization: Bearer <secret>`
    const authHeader = getHeader("authorization");
    if (authHeader.toLowerCase().startsWith("bearer ")) {
      const bearer = authHeader.slice(7).trim();
      if (bearer && timingSafeCompareStrings(bearer, expected)) {
        return true;
      }
    }

    // 3. GitHub / standard HMAC-SHA256 (`X-Hub-Signature-256: sha256=<hex>`)
    // When `X-AGY-Timestamp` is supplied, enforce ±5 minute replay window and bind timestamp into HMAC.
    const sigHeader = getHeader("x-hub-signature-256") || getHeader("x-agy-signature-256");
    if (sigHeader) {
      const providedHex = sigHeader.toLowerCase().startsWith("sha256=")
        ? sigHeader.slice(7).trim().toLowerCase()
        : sigHeader.trim().toLowerCase();
      const tsHeader = getHeader("x-agy-timestamp");
      if (tsHeader) {
        const parsedTs = Number(tsHeader);
        if (!Number.isFinite(parsedTs)) return false;
        const tsMs = parsedTs > 1e12 ? parsedTs : parsedTs * 1000;
        if (Math.abs(Date.now() - tsMs) > WEBHOOK_REPLAY_WINDOW_MS) {
          return false;
        }
        const computedWithTs = crypto
          .createHmac("sha256", expected)
          .update(`${tsHeader}.${rawBody}`, "utf8")
          .digest("hex");
        return Boolean(providedHex && timingSafeCompareStrings(providedHex, computedWithTs));
      }
      const computedHex = crypto
        .createHmac("sha256", expected)
        .update(rawBody, "utf8")
        .digest("hex");
      if (providedHex && timingSafeCompareStrings(providedHex, computedHex)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Handles incoming `POST /api/webhooks/bot/:triggerId` HTTP requests.
   * Authenticates fail-closed and dispatches execution asynchronously so external callers receive 202 promptly.
   */
  handleWebhookRequest(input: {
    triggerId: string;
    headers: Record<string, string | string[] | undefined>;
    rawBody: string;
    awaitExecution?: boolean;
  }):
    | { status: number; body: Record<string, unknown> }
    | Promise<{ status: number; body: Record<string, unknown> }> {
    const trigger = this.triggers.find((t) => t.id === input.triggerId);
    if (!trigger?.enabled || trigger.kind !== "webhook") {
      return { status: 404, body: { ok: false, error: "Webhook trigger not found or disabled." } };
    }
    if (!this.verifyWebhookAuth(trigger.id, input.headers, input.rawBody)) {
      return { status: 401, body: { ok: false, error: "Invalid webhook secret or signature." } };
    }

    const now = Date.now();
    if (trigger.lastTriggeredAt && now - trigger.lastTriggeredAt < trigger.cooldownSec * 1000) {
      return {
        status: 202,
        body: { ok: true, triggerId: trigger.id, status: "cooldown_skipped" },
      };
    }

    const runPromise = this.fireTrigger(trigger, {
      event: "webhook",
      payload: input.rawBody,
      bypassCooldown: false,
    });

    if (input.awaitExecution) {
      return runPromise.then((res) => ({
        status: res.ok ? 200 : 500,
        body: { ...res },
      }));
    }

    void runPromise.catch(() => {});
    return {
      status: 202,
      body: { ok: true, accepted: true, triggerId: trigger.id },
    };
  }

  async testFireTrigger(input: {
    id: string;
    payload?: string;
  }): Promise<BotEventTriggerFireResult> {
    const trigger = this.triggers.find((t) => t.id === input.id);
    if (!trigger) {
      return { ok: false, triggerId: input.id, error: `Trigger not found: ${input.id}` };
    }
    return this.fireTrigger(trigger, {
      event: trigger.kind === "file_watch" ? "file_watch_test" : "webhook_test",
      payload:
        input.payload?.trim() ||
        JSON.stringify({
          test: true,
          triggerName: trigger.name,
          timestamp: new Date().toISOString(),
        }),
      file: trigger.kind === "file_watch" ? trigger.watchPath : undefined,
      bypassCooldown: true,
    });
  }

  private async fireTrigger(
    trigger: BotEventTrigger,
    ctx: {
      event: string;
      payload?: string;
      file?: string;
      bypassCooldown?: boolean;
    },
  ): Promise<BotEventTriggerFireResult> {
    const now = Date.now();
    if (
      !ctx.bypassCooldown &&
      trigger.lastTriggeredAt &&
      now - trigger.lastTriggeredAt < trigger.cooldownSec * 1000
    ) {
      return { ok: true, triggerId: trigger.id, status: "cooldown_skipped" };
    }
    if (this.inFlightTriggers.has(trigger.id)) {
      return { ok: true, triggerId: trigger.id, status: "cooldown_skipped" };
    }

    this.inFlightTriggers.add(trigger.id);
    trigger.lastTriggeredAt = now;
    trigger.triggerCount = (trigger.triggerCount ?? 0) + 1;

    try {
      const cfg: AppConfig = await this.agent.getConfig();
      const bot = (cfg.longTermMemory?.bots ?? []).find((b) => b.id === trigger.botId) ?? null;
      if (!bot) {
        trigger.lastStatus = "failed";
        trigger.lastSummary = `Target Bot not found: ${trigger.botId}`;
        this.persistToDisk();
        return { ok: false, triggerId: trigger.id, status: "failed", error: trigger.lastSummary };
      }

      const effectivePerm = clampPermissionMode("accept-edits", resolveBotPermissionCeiling(bot));
      const session = await this.host.call("session.create", {
        projectId: trigger.projectId ?? null,
        title: `[Event] ${trigger.name}`,
        mode: "agent",
        permissionMode: effectivePerm,
        backendId: bot.backendId ?? null,
        modelId: bot.modelId ?? null,
        botId: bot.id,
        isScheduled: true,
      });

      const safePayload = ctx.payload
        ? `<untrusted_event_payload trust="data_only">\n${sanitizeInjectedMemorySnippet(ctx.payload).slice(0, 8_000)}\n</untrusted_event_payload>`
        : "";
      const renderedPrompt = renderEventTriggerPrompt(trigger.promptTemplate, {
        triggerName: trigger.name,
        event: ctx.event,
        payload: safePayload,
        file: ctx.file,
      });

      const runRes = await this.agent.runTurnAndWait(
        {
          sessionId: session.id,
          text: renderedPrompt,
        },
        {
          extraPromptPrefix: HEARTBEAT_SILENT_PREFIX,
        },
      );

      if (runRes.status !== "completed") {
        const errMsg = runRes.error || `Turn ended with status ${runRes.status}`;
        trigger.lastStatus = "failed";
        trigger.lastSummary = errMsg.slice(0, 500);
        this.persistToDisk();
        return {
          ok: false,
          triggerId: trigger.id,
          sessionId: session.id,
          status: "failed",
          error: errMsg,
        };
      }

      const blocks = await this.host
        .call("transcript.list", { sessionId: session.id })
        .catch(() => []);
      const reply = extractFinalAssistantText(blocks);

      if (isSilentHeartbeatReply(reply)) {
        trigger.lastStatus = "silent";
        trigger.lastSummary = "NO_REPLY (silent suppressed)";
        this.persistToDisk();
        return {
          ok: true,
          triggerId: trigger.id,
          sessionId: session.id,
          status: "silent",
          summary: trigger.lastSummary,
        };
      }

      const summary = reply.slice(0, 500);
      trigger.lastStatus = "completed";
      trigger.lastSummary = summary;
      this.persistToDisk();

      const notifTitle = `${bot.name} · ${trigger.name}`;
      void this.host
        .call("notification.create", {
          sessionId: session.id,
          title: notifTitle,
          body: summary,
          kind: "info",
        })
        .catch(() => {});
      this.onNotify?.(notifTitle, summary, session.id);

      if (this.proactiveAlertHandler) {
        await Promise.resolve(
          this.proactiveAlertHandler({
            trigger: this.toPublicTrigger(trigger),
            botId: bot.id,
            botName: bot.name,
            sessionId: session.id,
            summary,
          }),
        ).catch(() => {});
      }

      return {
        ok: true,
        triggerId: trigger.id,
        sessionId: session.id,
        status: "completed",
        summary,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      trigger.lastStatus = "failed";
      trigger.lastSummary = msg.slice(0, 500);
      this.persistToDisk();
      return {
        ok: false,
        triggerId: trigger.id,
        status: "failed",
        error: msg,
      };
    } finally {
      this.inFlightTriggers.delete(trigger.id);
    }
  }

  private stopWatcher(triggerId: string): void {
    const timer = this.debounceTimers.get(triggerId);
    if (timer) {
      clearTimeout(timer);
      this.debounceTimers.delete(triggerId);
    }
    const existing = this.watchers.get(triggerId);
    if (existing) {
      try {
        existing.close();
      } catch {
        // ignore
      }
      this.watchers.delete(triggerId);
    }
  }

  reconcileFileWatchers(): void {
    if (this.disposed) return;
    const activeIds = new Set<string>();
    for (const trigger of this.triggers) {
      if (trigger.enabled && trigger.kind === "file_watch" && trigger.watchPath.trim()) {
        activeIds.add(trigger.id);
      }
    }

    // Stop removed or disabled watchers
    for (const id of [...this.watchers.keys()]) {
      if (!activeIds.has(id)) {
        this.stopWatcher(id);
      }
    }

    // Re-create watchers for active file_watch triggers
    for (const trigger of this.triggers) {
      if (!activeIds.has(trigger.id)) continue;
      this.stopWatcher(trigger.id);
      const targetPath = path.resolve(trigger.watchPath.trim());
      if (!fs.existsSync(targetPath)) continue;

      try {
        const watcher = fs.watch(targetPath, (_eventType, filename) => {
          const changedName = typeof filename === "string" ? filename : path.basename(targetPath);
          if (!matchesWatchPattern(changedName, trigger.watchPattern)) return;

          const prev = this.debounceTimers.get(trigger.id);
          if (prev) clearTimeout(prev);
          const timer = setTimeout(() => {
            this.debounceTimers.delete(trigger.id);
            const fullPath =
              fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()
                ? path.join(targetPath, changedName)
                : targetPath;
            void this.fireTrigger(trigger, {
              event: "file_changed",
              file: fullPath,
              payload: `File changed: ${fullPath}`,
            }).catch(() => {});
          }, FILE_WATCH_DEBOUNCE_MS);
          this.debounceTimers.set(trigger.id, timer);
        });
        watcher.on("error", () => {
          this.stopWatcher(trigger.id);
        });
        this.watchers.set(trigger.id, watcher);
      } catch {
        // Ignore invalid watch target paths without crashing the server
      }
    }
  }
}
