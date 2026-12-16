import type {
  AppConfig,
  CreateMentalModelInput,
  DeleteMentalModelInput,
  LongTermMemoryBankHealth,
  LongTermMemoryBudget,
  LongTermMemoryConfig,
  LongTermMemoryListResult,
  LongTermMemoryMentalModel,
  LongTermMemoryRecallItem,
  LongTermMemoryReflectResult,
  LongTermMemoryTestResult,
  MemoryAttribution,
  MemoryBotDisposition,
  MemoryBotProfile,
  Project,
  RecalledMemorySnippet,
  Session,
  SessionLongTermMemoryState,
} from "@agy-desktop/shared";
import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  isSilentHeartbeatReply,
  resolveBotBankId,
  resolveProjectBankId,
} from "@agy-desktop/shared";
import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { RustHostClient } from "../hostClient.ts";
import type { SecretStore } from "../secrets.ts";
import { HindsightClient, type HindsightConnectionConfig } from "./hindsightClient.ts";
import {
  formatMentalModelsBlock,
  formatRecalledMemoriesBlock,
  formatReflectedMemoryBlock,
  prepareTurnContentForRetain,
  redactSensitiveMemoryText,
  sanitizeInjectedMemorySnippet,
  stripInvisibleControlChars,
} from "./sanitizeMemoryText.ts";

const HINDSIGHT_API_KEY_SECRET = "long-term-memory-hindsight-api-key";
const MENTAL_MODEL_CACHE_TTL_MS = 60_000;

interface CachedMentalModelsEntry {
  fetchedAt: number;
  items: LongTermMemoryMentalModel[];
}

export interface LongTermMemoryServiceDeps {
  host: RustHostClient;
  secrets: SecretStore;
  getAppConfig: () => Promise<AppConfig>;
  logger?: DiagnosticsLogger;
  client?: HindsightClient;
}

export interface ResolvedTurnMemoryPayload {
  state: SessionLongTermMemoryState;
  botProfile: MemoryBotProfile | null;
  staticMentalModelsBlock: string;
  dynamicRecallBlock: string;
  recalledCount: number;
  attribution: MemoryAttribution | null;
}

function buildMemoryAttribution(
  models: ReadonlyArray<LongTermMemoryMentalModel>,
  recalledItems: ReadonlyArray<LongTermMemoryRecallItem>,
  bankIds: ReadonlyArray<string>,
): MemoryAttribution | null {
  const nonEmptyModels = models.filter((m) => sanitizeInjectedMemorySnippet(m.content).length > 0);
  const mentalModelNames = nonEmptyModels
    .slice(0, 5)
    .map((m) => sanitizeInjectedMemorySnippet(m.name).slice(0, 80) || m.id);

  const seen = new Set<string>();
  const snippets: RecalledMemorySnippet[] = [];
  for (const item of recalledItems) {
    const clean = sanitizeInjectedMemorySnippet(item.text).replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const dedupeKey = clean.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    snippets.push({
      id: item.id,
      text: clean.length > 240 ? `${clean.slice(0, 240).trimEnd()}…` : clean,
      type: item.type || "fact",
      bankId: item.bankId,
      source: item.source,
      score: typeof item.score === "number" && Number.isFinite(item.score) ? item.score : null,
      occurredStart: item.occurredStart ? item.occurredStart.slice(0, 10) : null,
    });
    if (snippets.length >= 8) break;
  }

  const recalledCount = seen.size;
  const mentalModelCount = nonEmptyModels.length;
  if (recalledCount === 0 && mentalModelCount === 0) {
    return null;
  }

  const uniqueBanks = Array.from(
    new Set([...bankIds.filter(Boolean), ...snippets.map((s) => s.bankId).filter(Boolean)]),
  );

  return {
    recalledCount,
    mentalModelCount,
    mentalModelNames,
    bankIds: uniqueBanks,
    items: snippets,
  };
}

/**
 * Orchestrates L2 Long-Term Memory (remote self-hosted Hindsight) across:
 * - L0 Global switch & remote connection
 * - L1 Bot mode profiles (independent bank_id + mission/disposition)
 * - L2 Project-level switches (independent bank_id + optional read-only bot preference sharing)
 * - L3 Session-level pause/incognito switch
 */
export class LongTermMemoryService {
  private readonly host: RustHostClient;
  private readonly secrets: SecretStore;
  private readonly getAppConfig: () => Promise<AppConfig>;
  private readonly logger?: DiagnosticsLogger;
  private readonly client: HindsightClient;
  private readonly mentalModelCache = new Map<string, CachedMentalModelsEntry>();
  private readonly lastRetainErrorByBank = new Map<string, { error: string; at: number }>();

  constructor(deps: LongTermMemoryServiceDeps) {
    this.host = deps.host;
    this.secrets = deps.secrets;
    this.getAppConfig = deps.getAppConfig;
    this.logger = deps.logger;
    this.client = deps.client ?? new HindsightClient();
  }

  getSecretState(): { hasApiKey: boolean } {
    return { hasApiKey: Boolean(this.secrets.get(HINDSIGHT_API_KEY_SECRET)) };
  }

  async saveApiKey(apiKey: string): Promise<{ ok: boolean; hasApiKey: boolean }> {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      await this.secrets.delete(HINDSIGHT_API_KEY_SECRET);
      return { ok: true, hasApiKey: false };
    }
    await this.secrets.set(HINDSIGHT_API_KEY_SECRET, trimmed);
    this.client.resetCircuit();
    return { ok: true, hasApiKey: true };
  }

  async clearApiKey(): Promise<{ ok: boolean; hasApiKey: boolean }> {
    await this.secrets.delete(HINDSIGHT_API_KEY_SECRET);
    return { ok: true, hasApiKey: false };
  }

  private async getConfig(): Promise<LongTermMemoryConfig> {
    try {
      const cfg = await this.getAppConfig();
      return cfg.longTermMemory ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    } catch {
      return DEFAULT_LONG_TERM_MEMORY_CONFIG;
    }
  }

  invalidateCaches(): void {
    this.mentalModelCache.clear();
    this.client.resetCircuit();
  }

  private makeMentalModelCacheKey(conn: HindsightConnectionConfig, bankId: string): string {
    return `${conn.baseUrl.trim()}::${bankId}`;
  }

  private isSameOrigin(urlA: string, urlB: string): boolean {
    if (!urlA || !urlB) return false;
    try {
      return new URL(urlA).origin === new URL(urlB).origin;
    } catch {
      return false;
    }
  }

  private async getConnection(override?: {
    baseUrl?: string;
    apiKey?: string;
  }): Promise<HindsightConnectionConfig> {
    const cfg = await this.getConfig();
    const savedBaseUrl = (cfg.baseUrl ?? "").trim();
    const overrideBaseUrl = override?.baseUrl?.trim();
    const baseUrl = overrideBaseUrl || savedBaseUrl;

    // Security (P0): Never forward the stored SecretStore API key to a different origin
    // supplied via `override.baseUrl`, preventing credential exfiltration via testConnection.
    let apiKey: string | null;
    if (override?.apiKey !== undefined) {
      apiKey = override.apiKey.trim() || null;
    } else if (overrideBaseUrl && !this.isSameOrigin(overrideBaseUrl, savedBaseUrl)) {
      apiKey = null;
    } else {
      apiKey = this.secrets.get(HINDSIGHT_API_KEY_SECRET)?.trim() ?? null;
    }
    return { baseUrl, apiKey };
  }

  findBotProfile(
    cfg: LongTermMemoryConfig,
    botId: string | null | undefined,
  ): MemoryBotProfile | null {
    const targetId = botId?.trim();
    if (!targetId) return null;
    const found = cfg.bots.find((b) => b.id === targetId);
    if (found) return found;
    if (targetId === DEFAULT_MEMORY_BOT_ID) return DEFAULT_MEMORY_BOT_PROFILE;
    return null;
  }

  findDefaultBotProfile(cfg: LongTermMemoryConfig): MemoryBotProfile {
    return (
      cfg.bots.find((b) => b.id === cfg.defaultBotId) ??
      cfg.bots.find((b) => b.isDefault) ??
      cfg.bots[0] ??
      DEFAULT_MEMORY_BOT_PROFILE
    );
  }

  async resolveSessionState(
    session: Session,
    project?: Project | null,
    cfgOverride?: LongTermMemoryConfig,
  ): Promise<{ state: SessionLongTermMemoryState; botProfile: MemoryBotProfile | null }> {
    const cfg = cfgOverride ?? (await this.getConfig());
    const globalReady =
      cfg.enabled && cfg.provider === "hindsight" && cfg.baseUrl.trim().length > 0;
    const prefix = cfg.bankPrefix || "agy";

    // Resolve Bot Profile if session is bound to a Bot
    const botProfile = session.botId ? this.findBotProfile(cfg, session.botId) : null;

    if (session.botId) {
      if (!botProfile) {
        // Bot has been deleted; never fall back to DEFAULT_MEMORY_BOT_PROFILE
        // which would silently read/write into the wrong bank.
        return {
          botProfile: null,
          state: {
            active: false,
            globalEnabled: cfg.enabled,
            provider: cfg.provider,
            scope: "bot",
            primaryBankId: null,
            readBankIds: [],
            botId: session.botId,
            botName: null,
            projectId: session.projectId,
            paused: Boolean(session.memoryPaused),
            autoRecall: false,
            autoRetain: false,
            mcpToolsEnabled: false,
            shareBotMemory: false,
            reason: "bot_deleted",
          },
        };
      }
      const effectiveBot = botProfile;
      const primaryBankId = resolveBotBankId(effectiveBot, prefix);
      const botEnabled = effectiveBot.memoryEnabled;
      const paused = Boolean(session.memoryPaused);
      const active = globalReady && botEnabled && !paused;
      return {
        botProfile: effectiveBot,
        state: {
          active,
          globalEnabled: cfg.enabled,
          provider: cfg.provider,
          scope: "bot",
          primaryBankId,
          readBankIds: active ? [primaryBankId] : [],
          botId: effectiveBot.id,
          botName: effectiveBot.name,
          projectId: session.projectId,
          paused,
          autoRecall: active && cfg.autoRecall,
          autoRetain:
            active && cfg.autoRetain && (!session.isScheduled || Boolean(cfg.retainScheduledTurns)),
          mcpToolsEnabled: active && cfg.mcpToolsEnabled,
          shareBotMemory: false,
          reason: !cfg.enabled
            ? "global_disabled"
            : !cfg.baseUrl.trim()
              ? "missing_base_url"
              : !botEnabled
                ? "bot_memory_disabled"
                : paused
                  ? "session_paused"
                  : undefined,
        },
      };
    }

    if (session.projectId) {
      let resolvedProject = project ?? null;
      if (!resolvedProject) {
        const projects = await this.host
          .call("project.list", { includeArchived: true })
          .catch(() => []);
        resolvedProject = projects.find((p) => p.id === session.projectId) ?? null;
      }
      const primaryBankId = resolvedProject
        ? resolveProjectBankId(resolvedProject, prefix)
        : resolveProjectBankId({ id: session.projectId }, prefix);
      const projectEnabled = Boolean(resolvedProject?.longTermMemoryEnabled);
      const shareBotMemory = Boolean(resolvedProject?.shareBotMemory);
      const paused = Boolean(session.memoryPaused);
      const active = globalReady && projectEnabled && !paused;

      const readBankIds: string[] = [];
      if (active) {
        readBankIds.push(primaryBankId);
        if (shareBotMemory) {
          const defaultBot = this.findDefaultBotProfile(cfg);
          if (defaultBot.memoryEnabled) {
            const botBank = resolveBotBankId(defaultBot, prefix);
            if (botBank && !readBankIds.includes(botBank)) {
              readBankIds.push(botBank);
            }
          }
        }
      }

      return {
        botProfile: null,
        state: {
          active,
          globalEnabled: cfg.enabled,
          provider: cfg.provider,
          scope: "project",
          primaryBankId,
          readBankIds,
          botId: null,
          botName: null,
          projectId: session.projectId,
          paused,
          autoRecall: active && cfg.autoRecall,
          autoRetain:
            active && cfg.autoRetain && (!session.isScheduled || Boolean(cfg.retainScheduledTurns)),
          mcpToolsEnabled: active && cfg.mcpToolsEnabled,
          shareBotMemory,
          reason: !cfg.enabled
            ? "global_disabled"
            : !cfg.baseUrl.trim()
              ? "missing_base_url"
              : !projectEnabled
                ? "project_memory_disabled"
                : paused
                  ? "session_paused"
                  : undefined,
        },
      };
    }

    return {
      botProfile: null,
      state: {
        active: false,
        globalEnabled: cfg.enabled,
        provider: cfg.provider,
        scope: "none",
        primaryBankId: null,
        readBankIds: [],
        botId: null,
        botName: null,
        projectId: null,
        paused: Boolean(session.memoryPaused),
        autoRecall: false,
        autoRetain: false,
        mcpToolsEnabled: false,
        shareBotMemory: false,
        reason: "no_memory_scope",
      },
    };
  }

  async getSessionStateById(sessionId: string): Promise<SessionLongTermMemoryState> {
    const session = await this.host.call("session.get", { id: sessionId }).catch(() => null);
    if (!session) {
      const cfg = await this.getConfig();
      return {
        active: false,
        globalEnabled: cfg.enabled,
        provider: cfg.provider,
        scope: "none",
        primaryBankId: null,
        readBankIds: [],
        botId: null,
        botName: null,
        projectId: null,
        paused: false,
        autoRecall: false,
        autoRetain: false,
        mcpToolsEnabled: false,
        shareBotMemory: false,
        reason: "session_not_found",
      };
    }
    const { state } = await this.resolveSessionState(session);
    return state;
  }

  async isMcpMemoryEnabledForSession(sessionId: string | null): Promise<boolean> {
    if (!sessionId) return false;
    const state = await this.getSessionStateById(sessionId);
    return state.active && state.mcpToolsEnabled;
  }

  /**
   * Prepare two-tier memory blocks for a turn:
   * - Tier 1 (Static / First-Turn Only): Mental Models cached per bank to preserve LLM KV/Prompt Cache.
   * - Tier 2 (Dynamic / Per-Turn User Prefix): Auto-Recall snippets wrapped in `<recalled_memory trust="data_only">`.
   */
  async prepareForTurn(input: {
    session: Session;
    project?: Project | null;
    queryText: string;
    includeStaticMentalModels: boolean;
  }): Promise<ResolvedTurnMemoryPayload> {
    const cfg = await this.getConfig();
    const { state, botProfile } = await this.resolveSessionState(input.session, input.project, cfg);

    if (!state.active) {
      return {
        state,
        botProfile,
        staticMentalModelsBlock: "",
        dynamicRecallBlock: "",
        recalledCount: 0,
        attribution: null,
      };
    }

    const conn = await this.getConnection();
    const query = input.queryText.trim();

    const staticModelsPromise =
      input.includeStaticMentalModels && cfg.injectMentalModels && state.primaryBankId
        ? this.getCachedMentalModels(conn, state.primaryBankId, cfg.recallTimeoutMs).catch(
            () => [] as LongTermMemoryMentalModel[],
          )
        : Promise.resolve<LongTermMemoryMentalModel[]>([]);

    const recallPromise =
      state.autoRecall && query.length >= 2 && state.readBankIds.length > 0
        ? this.recallAcrossBanks(conn, state, query, cfg)
        : Promise.resolve<LongTermMemoryRecallItem[]>([]);

    const [staticModels, recalledItems] = await Promise.all([staticModelsPromise, recallPromise]);
    const staticMentalModelsBlock = formatMentalModelsBlock(staticModels);

    const maxChars = Math.max(800, Math.min(12_000, cfg.recallMaxTokens * 3));
    const dynamicRecallBlock = formatRecalledMemoriesBlock(recalledItems, maxChars);
    const attribution = buildMemoryAttribution(
      staticModels,
      recalledItems,
      state.readBankIds.length > 0
        ? state.readBankIds
        : state.primaryBankId
          ? [state.primaryBankId]
          : [],
    );

    return {
      state,
      botProfile,
      staticMentalModelsBlock,
      dynamicRecallBlock,
      recalledCount: recalledItems.length,
      attribution,
    };
  }

  private async getCachedMentalModels(
    conn: HindsightConnectionConfig,
    bankId: string,
    timeoutMs: number,
  ): Promise<LongTermMemoryMentalModel[]> {
    const cacheKey = this.makeMentalModelCacheKey(conn, bankId);
    const cached = this.mentalModelCache.get(cacheKey);
    const now = Date.now();
    if (cached && now - cached.fetchedAt < MENTAL_MODEL_CACHE_TTL_MS) {
      return cached.items;
    }
    const res = await this.client.listMentalModels(
      conn,
      bankId,
      Math.max(1500, Math.min(timeoutMs, 10_000)),
    );
    if (!res.ok) {
      return cached?.items ?? [];
    }
    this.mentalModelCache.set(cacheKey, { fetchedAt: now, items: res.items });
    return res.items;
  }

  async loadStaticMentalModelsWithMeta(
    bankId: string,
  ): Promise<{ block: string; models: LongTermMemoryMentalModel[] }> {
    const cfg = await this.getConfig();
    if (!cfg.enabled || !cfg.injectMentalModels || !cfg.baseUrl.trim()) {
      return { block: "", models: [] };
    }
    const conn = await this.getConnection();
    const models = await this.getCachedMentalModels(conn, bankId, cfg.recallTimeoutMs);
    return { block: formatMentalModelsBlock(models), models };
  }

  async loadStaticMentalModelsBlock(bankId: string): Promise<string> {
    const { block } = await this.loadStaticMentalModelsWithMeta(bankId);
    return block;
  }

  private async recallAcrossBanks(
    conn: HindsightConnectionConfig,
    state: SessionLongTermMemoryState,
    query: string,
    cfg: LongTermMemoryConfig,
  ): Promise<LongTermMemoryRecallItem[]> {
    const perBankTokens =
      state.readBankIds.length > 1
        ? Math.max(300, Math.floor(cfg.recallMaxTokens / state.readBankIds.length))
        : cfg.recallMaxTokens;

    const results = await Promise.all(
      state.readBankIds.map(async (bankId) => {
        const source: "bot" | "project" =
          state.scope === "bot" || bankId !== state.primaryBankId ? "bot" : "project";
        const res = await this.client.recall(conn, bankId, {
          query,
          budget: cfg.recallBudget,
          maxTokens: perBankTokens,
          timeoutMs: cfg.recallTimeoutMs,
          source,
        });
        if (!res.ok && res.error) {
          this.logger?.log(
            "acp",
            "warn",
            `LongTermMemory recall skipped for bank=${bankId}: ${res.error}`,
          );
        }
        return res.items;
      }),
    );

    const flat = results.flat();
    // Sort merged multi-bank recalls by descending relevance score when present
    if (state.readBankIds.length > 1 && flat.some((item) => typeof item.score === "number")) {
      flat.sort((a, b) => {
        const sa = typeof a.score === "number" ? a.score : -1;
        const sb = typeof b.score === "number" ? b.score : -1;
        return sb - sa;
      });
    }
    return flat;
  }

  /**
   * Fire-and-forget post-turn retention into Hindsight with `async: true`,
   * echo-chamber stripping, credential redaction, and stable document_id tracing.
   */
  retainTurnAsync(input: {
    sessionId: string;
    turnId: string;
    userText: string;
    assistantText: string;
    overrideBotId?: string | null;
  }): void {
    void (async () => {
      try {
        const session = await this.host
          .call("session.get", { id: input.sessionId })
          .catch(() => null);
        if (!session || session.archived) return;
        // Skip silent heartbeat replies (`NO_REPLY` / `HEARTBEAT_OK`) to prevent memory noise
        if (isSilentHeartbeatReply(input.assistantText)) return;
        const effectiveSession = input.overrideBotId?.trim()
          ? { ...session, botId: input.overrideBotId.trim() }
          : session;
        const { state } = await this.resolveSessionState(effectiveSession);
        if (!state.active || !state.autoRetain || !state.primaryBankId) return;

        const content = prepareTurnContentForRetain({
          userText: input.userText,
          assistantText: input.assistantText,
        });
        if (!content) return;

        const conn = await this.getConnection();
        const originTag = session.isScheduled
          ? "origin:scheduled_routine"
          : (session.participantBotIds?.length ?? 0) > 1
            ? "origin:group_relay"
            : session.title.startsWith("[Telegram]") || session.title.startsWith("[Feishu]")
              ? "origin:im_channel"
              : "origin:owner_chat";
        const tags = [
          `scope:${state.scope}`,
          originTag,
          `session:${session.id}`,
          ...(state.botId ? [`bot:${state.botId}`] : []),
          ...(state.projectId ? [`project:${state.projectId}`] : []),
        ];

        const res = await this.client.retain(
          conn,
          state.primaryBankId,
          [
            {
              content,
              context:
                state.scope === "bot"
                  ? `Bot conversation (${state.botName ?? state.botId ?? "assistant"}): ${session.title}`
                  : `Project conversation: ${session.title}`,
              timestamp: new Date().toISOString(),
              documentId: `session:${session.id}:turn:${input.turnId}`,
              tags,
              metadata: {
                sessionId: session.id,
                turnId: input.turnId,
                scope: state.scope,
                origin: originTag.slice("origin:".length),
              },
            },
          ],
          { async: true, timeoutMs: 8000 },
        );
        if (!res.ok && res.error) {
          this.lastRetainErrorByBank.set(state.primaryBankId, {
            error: res.error.slice(0, 240),
            at: Date.now(),
          });
          this.logger?.log(
            "acp",
            "warn",
            `LongTermMemory auto-retain failed for bank=${state.primaryBankId}: ${res.error}`,
          );
        } else if (res.ok) {
          this.lastRetainErrorByBank.delete(state.primaryBankId);
        }
      } catch (err) {
        this.logger?.log(
          "acp",
          "warn",
          `LongTermMemory retainTurnAsync error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    })();
  }

  async getBankHealth(bankId: string): Promise<LongTermMemoryBankHealth> {
    const checkedAt = Date.now();
    const localErr = this.lastRetainErrorByBank.get(bankId) ?? null;
    const conn = await this.getConnection();
    if (!conn.baseUrl) {
      return {
        bankId,
        ok: false,
        failedCount: 0,
        pendingCount: 0,
        recentError: "Hindsight baseUrl is not configured.",
        lastRetainError: localErr?.error ?? null,
        lastRetainErrorAt: localErr?.at ?? null,
        checkedAt,
      };
    }
    const summary = await this.client.getBankOperationsSummary(conn, bankId);
    return {
      bankId,
      ok: summary.ok && summary.failedCount === 0 && !localErr,
      failedCount: summary.failedCount,
      pendingCount: summary.pendingCount,
      recentError: summary.recentError ?? summary.error ?? null,
      lastRetainError: localErr?.error ?? null,
      lastRetainErrorAt: localErr?.at ?? null,
      checkedAt,
    };
  }

  // --- Direct management & MCP operations ---

  async testConnection(override?: {
    baseUrl?: string;
    apiKey?: string;
  }): Promise<LongTermMemoryTestResult> {
    const conn = await this.getConnection(override);
    return this.client.testConnection(conn);
  }

  async recall(input: {
    bankId: string;
    query: string;
    maxTokens?: number;
    budget?: LongTermMemoryBudget;
    tags?: string[];
  }): Promise<{ bankId: string; items: LongTermMemoryRecallItem[] }> {
    const cfg = await this.getConfig();
    const conn = await this.getConnection();
    const res = await this.client.recall(conn, input.bankId, {
      query: input.query,
      maxTokens: input.maxTokens ?? cfg.recallMaxTokens,
      budget: input.budget ?? cfg.recallBudget,
      tags: input.tags,
      timeoutMs: Math.max(cfg.recallTimeoutMs, 6000),
    });
    if (!res.ok) {
      throw new Error(res.error ?? "Hindsight recall failed");
    }
    return { bankId: input.bankId, items: res.items };
  }

  async reflect(input: {
    bankId: string;
    query: string;
    budget?: LongTermMemoryBudget;
    context?: string;
  }): Promise<LongTermMemoryReflectResult> {
    const cfg = await this.getConfig();
    const conn = await this.getConnection();
    const res = await this.client.reflect(conn, input.bankId, {
      query: input.query,
      budget: input.budget ?? cfg.recallBudget,
      context: input.context,
    });
    if (!res.ok || !res.result) {
      throw new Error(res.error ?? "Hindsight reflect failed");
    }
    return res.result;
  }

  async retain(input: {
    bankId: string;
    content: string;
    context?: string;
    documentId?: string;
    tags?: string[];
    async?: boolean;
  }): Promise<{ ok: boolean; async?: boolean; operationId?: string | null; error?: string }> {
    const conn = await this.getConnection();
    const cleanRaw = redactSensitiveMemoryText(stripInvisibleControlChars(input.content)).trim();
    if (!cleanRaw) {
      return { ok: false, error: "Content is empty" };
    }
    const clean = cleanRaw.length > 16_000 ? `${cleanRaw.slice(0, 16_000).trimEnd()}…` : cleanRaw;
    const cleanContext = input.context
      ? redactSensitiveMemoryText(stripInvisibleControlChars(input.context)).trim().slice(0, 500) ||
        undefined
      : undefined;
    const cleanTags = input.tags
      ? input.tags
          .map((t) => redactSensitiveMemoryText(stripInvisibleControlChars(t)).trim().slice(0, 64))
          .filter((t) => t.length > 0)
          .slice(0, 16)
      : undefined;
    return this.client.retain(
      conn,
      input.bankId,
      [
        {
          content: clean,
          context: cleanContext,
          timestamp: new Date().toISOString(),
          documentId: input.documentId?.trim().slice(0, 160),
          tags: cleanTags && cleanTags.length > 0 ? cleanTags : undefined,
        },
      ],
      { async: input.async ?? true },
    );
  }

  async listMemories(input: {
    bankId: string;
    q?: string;
    type?: string;
    limit?: number;
  }): Promise<LongTermMemoryListResult> {
    const conn = await this.getConnection();
    const res = await this.client.listMemories(conn, input.bankId, input);
    if (!res.ok) {
      throw new Error(res.error ?? "Failed to list Hindsight memories");
    }
    return res.result;
  }

  async invalidateMemory(input: {
    bankId: string;
    memoryId: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const conn = await this.getConnection();
    return this.client.invalidateMemory(conn, input.bankId, input.memoryId);
  }

  async listMentalModels(input: {
    bankId: string;
  }): Promise<{ bankId: string; items: LongTermMemoryMentalModel[] }> {
    const conn = await this.getConnection();
    const res = await this.client.listMentalModels(conn, input.bankId, 8000);
    if (!res.ok) {
      throw new Error(res.error ?? "Failed to list Hindsight mental models");
    }
    this.mentalModelCache.set(this.makeMentalModelCacheKey(conn, input.bankId), {
      fetchedAt: Date.now(),
      items: res.items,
    });
    return { bankId: input.bankId, items: res.items };
  }

  async createMentalModel(input: CreateMentalModelInput): Promise<{
    ok: boolean;
    mentalModelId?: string | null;
    operationId?: string | null;
    error?: string;
  }> {
    const conn = await this.getConnection();
    const cleanName = redactSensitiveMemoryText(stripInvisibleControlChars(input.name))
      .trim()
      .slice(0, 120);
    const cleanQuery = redactSensitiveMemoryText(stripInvisibleControlChars(input.sourceQuery))
      .trim()
      .slice(0, 2000);
    if (!cleanName) {
      return { ok: false, error: "Mental model name is empty" };
    }
    if (!cleanQuery) {
      return { ok: false, error: "Mental model source query is empty" };
    }
    const cleanTags = input.tags
      ?.map((t) => redactSensitiveMemoryText(stripInvisibleControlChars(t)).trim().slice(0, 64))
      .filter((t) => t.length > 0)
      .slice(0, 16);

    const res = await this.client.createMentalModel(conn, input.bankId, {
      name: cleanName,
      sourceQuery: cleanQuery,
      tags: cleanTags && cleanTags.length > 0 ? cleanTags : undefined,
      maxTokens: input.maxTokens,
      trigger: input.trigger,
    });
    if (res.ok) {
      this.mentalModelCache.delete(this.makeMentalModelCacheKey(conn, input.bankId));
    }
    return res;
  }

  async deleteMentalModel(input: DeleteMentalModelInput): Promise<{ ok: boolean; error?: string }> {
    const conn = await this.getConnection();
    const res = await this.client.deleteMentalModel(conn, input.bankId, input.mentalModelId);
    if (res.ok) {
      this.mentalModelCache.delete(this.makeMentalModelCacheKey(conn, input.bankId));
    }
    return res;
  }

  async refreshMentalModel(input: {
    bankId: string;
    mentalModelId: string;
  }): Promise<{ ok: boolean; operationId?: string | null; error?: string }> {
    const conn = await this.getConnection();
    const res = await this.client.refreshMentalModel(conn, input.bankId, input.mentalModelId);
    if (res.ok) {
      this.mentalModelCache.delete(this.makeMentalModelCacheKey(conn, input.bankId));
    }
    return res;
  }

  async syncBankProfile(input: {
    bankId: string;
    mission?: string;
    disposition?: MemoryBotDisposition;
  }): Promise<{ ok: boolean; error?: string }> {
    const conn = await this.getConnection();
    return this.client.syncBankConfig(conn, input.bankId, {
      mission: input.mission,
      disposition: input.disposition,
    });
  }

  async syncProjectMemories(
    projectId: string,
  ): Promise<{ ok: boolean; syncedCount: number; bankId: string; error?: string }> {
    const cfg = await this.getConfig();
    const projects = await this.host.call("project.list", { includeArchived: true });
    const project = projects.find((p) => p.id === projectId);
    if (!project) {
      return { ok: false, syncedCount: 0, bankId: "", error: "Project not found" };
    }
    const bankId = resolveProjectBankId(project, cfg.bankPrefix || "agy");
    const memories = await this.host.call("memory.list", {
      projectId,
      includeInvalidated: false,
    });
    const enabled = memories.filter(
      (m) => m.enabled && !m.invalidatedAt && (m.title.trim() || m.content.trim()),
    );
    if (enabled.length === 0) {
      return { ok: true, syncedCount: 0, bankId };
    }

    const conn = await this.getConnection();
    const items = enabled.map((m) => ({
      content: redactSensitiveMemoryText(
        m.title.trim() ? `${m.title.trim()}\n${m.content.trim()}` : m.content.trim(),
      ),
      context: `Pinned local project memory for ${project.name}`,
      documentId: `project-memory:${m.id}`,
      tags: ["scope:project", `project:${project.id}`, "source:pinned_local"],
      metadata: {
        projectId: project.id,
        localMemoryId: m.id,
      },
    }));

    const res = await this.client.retain(conn, bankId, items, { async: true, timeoutMs: 12_000 });
    return {
      ok: res.ok,
      syncedCount: res.ok ? items.length : 0,
      bankId,
      error: res.error,
    };
  }

  // --- Session-scoped MCP execution helpers ---

  async executeMcpMemoryTool(
    sessionId: string | null,
    toolName: "memory_recall" | "memory_retain" | "memory_reflect",
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; text: string }> {
    if (!sessionId) {
      return { ok: false, text: "Memory tools require an active session." };
    }
    const state = await this.getSessionStateById(sessionId);
    if (!state.active || !state.mcpToolsEnabled || !state.primaryBankId) {
      return {
        ok: false,
        text: `Long-term memory is not active for this session (${state.reason ?? "disabled"}).`,
      };
    }

    const cfg = await this.getConfig();
    const conn = await this.getConnection();

    if (toolName === "memory_recall") {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (!query) return { ok: false, text: "Missing required parameter: query" };
      const maxTokens =
        typeof args.maxTokens === "number" && Number.isFinite(args.maxTokens)
          ? Math.max(256, Math.min(4096, Math.round(args.maxTokens)))
          : cfg.recallMaxTokens;
      const budget: LongTermMemoryBudget =
        args.budget === "low" || args.budget === "mid" || args.budget === "high"
          ? args.budget
          : cfg.recallBudget;

      const items = await this.recallAcrossBanks(conn, state, query, {
        ...cfg,
        recallMaxTokens: maxTokens,
        recallBudget: budget,
        recallTimeoutMs: Math.max(cfg.recallTimeoutMs, 6000),
      });
      if (items.length === 0) {
        return {
          ok: true,
          text: `No matching long-term memories found in ${state.readBankIds.join(", ")}.`,
        };
      }
      const formatted = formatRecalledMemoriesBlock(items, maxTokens * 3);
      return { ok: true, text: formatted };
    }

    if (toolName === "memory_retain") {
      const content = typeof args.content === "string" ? args.content.trim() : "";
      if (!content) return { ok: false, text: "Missing required parameter: content" };
      const context = typeof args.context === "string" ? args.context.trim() : undefined;
      const tags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        : [];
      const res = await this.retain({
        bankId: state.primaryBankId,
        content,
        context: context || `Explicit agent retain from session ${sessionId}`,
        documentId: `agent-retain:${sessionId}:${Date.now()}`,
        tags: [`scope:${state.scope}`, "source:agent_tool", ...tags],
        async: true,
      });
      if (!res.ok) {
        return { ok: false, text: `Failed to store memory: ${res.error ?? "unknown error"}` };
      }
      return {
        ok: true,
        text: `Memory queued for bank "${state.primaryBankId}"${res.operationId ? ` (operation: ${res.operationId})` : ""}.`,
      };
    }

    // memory_reflect
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) return { ok: false, text: "Missing required parameter: query" };
    const budget: LongTermMemoryBudget =
      args.budget === "low" || args.budget === "mid" || args.budget === "high"
        ? args.budget
        : cfg.recallBudget;
    try {
      const reflected = await this.reflect({
        bankId: state.primaryBankId,
        query,
        budget,
      });
      const formatted = formatReflectedMemoryBlock(reflected, 6000);
      return {
        ok: true,
        text: formatted || "No synthesized reflection available for this query.",
      };
    } catch (err) {
      return {
        ok: false,
        text: `Reflect failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
