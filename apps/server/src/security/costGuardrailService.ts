import type {
  CostGuardrailConfig,
  CostGuardrailDecision,
  CostGuardrailStatus,
} from "@agy-desktop/shared";

const MAX_RECENT_TRIPS = 30;

export interface CostGuardrailServiceOptions {
  getConfig: () => Promise<CostGuardrailConfig>;
  now?: () => number;
}

export interface RecordUsageInput {
  sessionId?: string | null;
  botId?: string | null;
  costUsd: number;
}

export interface EvaluateBeforeTurnInput {
  sessionId: string;
  botId?: string | null;
  autoStepCount?: number;
}

type GuardrailScope = "daily" | "session" | "bot" | "auto_turns";

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function getUtcDayKey(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

/**
 * In-memory financial & autonomous-step circuit breaker (OWASP LLM06).
 * Tracks daily spend (auto-rolling on UTC day boundaries), per-session spend,
 * per-bot daily spend, and autonomous run turn counts.
 */
export class CostGuardrailService {
  private readonly getConfig: () => Promise<CostGuardrailConfig>;
  private readonly now: () => number;

  private currentDayKey: string;
  private dailySpentUsd = 0;
  private readonly sessionSpentUsd = new Map<string, number>();
  private readonly botSpentTodayUsd = new Map<string, number>();
  private recentTrips: CostGuardrailStatus["recentTrips"] = [];

  constructor(options: CostGuardrailServiceOptions) {
    this.getConfig = options.getConfig;
    this.now = options.now ?? (() => Date.now());
    this.currentDayKey = getUtcDayKey(this.now());
  }

  private ensureCurrentDay(): void {
    const today = getUtcDayKey(this.now());
    if (today !== this.currentDayKey) {
      this.currentDayKey = today;
      this.dailySpentUsd = 0;
      this.botSpentTodayUsd.clear();
    }
  }

  private pushTrip(trip: CostGuardrailStatus["recentTrips"][number]): void {
    this.recentTrips.unshift(trip);
    if (this.recentTrips.length > MAX_RECENT_TRIPS) {
      this.recentTrips.length = MAX_RECENT_TRIPS;
    }
  }

  private buildDecision(params: {
    config: CostGuardrailConfig;
    scope: GuardrailScope;
    spent: number;
    limit: number;
    sessionId: string | null;
    botId: string | null;
    message: string;
  }): CostGuardrailDecision {
    const blocked = params.config.action === "block";
    this.pushTrip({
      at: this.now(),
      scope: params.scope,
      spent: params.spent,
      limit: params.limit,
      sessionId: params.sessionId,
      botId: params.botId,
      blocked,
    });

    if (blocked) {
      return {
        allowed: false,
        warning: null,
        blockedReason: params.message,
        scope: params.scope,
        spent: params.spent,
        limit: params.limit,
      };
    }

    return {
      allowed: true,
      warning: params.message,
      blockedReason: null,
      scope: params.scope,
      spent: params.spent,
      limit: params.limit,
    };
  }

  recordUsage(input: RecordUsageInput): void {
    if (!Number.isFinite(input.costUsd) || input.costUsd <= 0) {
      return;
    }
    this.ensureCurrentDay();

    this.dailySpentUsd = roundUsd(this.dailySpentUsd + input.costUsd);

    const sessionId = input.sessionId?.trim();
    if (sessionId) {
      const prev = this.sessionSpentUsd.get(sessionId) ?? 0;
      this.sessionSpentUsd.set(sessionId, roundUsd(prev + input.costUsd));
    }

    const botId = input.botId?.trim();
    if (botId) {
      const prev = this.botSpentTodayUsd.get(botId) ?? 0;
      this.botSpentTodayUsd.set(botId, roundUsd(prev + input.costUsd));
    }
  }

  getBotSpentTodayUsd(botId: string): number {
    this.ensureCurrentDay();
    const clean = botId.trim();
    if (!clean) return 0;
    return this.botSpentTodayUsd.get(clean) ?? 0;
  }

  async evaluateBeforeTurn(input: EvaluateBeforeTurnInput): Promise<CostGuardrailDecision> {
    this.ensureCurrentDay();
    const config = await this.getConfig();

    if (!config.enabled) {
      return {
        allowed: true,
        warning: null,
        blockedReason: null,
      };
    }

    const sessionId = input.sessionId.trim() || null;
    const botId = input.botId?.trim() || null;

    if (
      typeof input.autoStepCount === "number" &&
      Number.isFinite(input.autoStepCount) &&
      input.autoStepCount >= config.maxTurnsPerAutoRun
    ) {
      return this.buildDecision({
        config,
        scope: "auto_turns",
        spent: input.autoStepCount,
        limit: config.maxTurnsPerAutoRun,
        sessionId,
        botId,
        message: `Autonomous turn limit reached (${input.autoStepCount}/${config.maxTurnsPerAutoRun} turns).`,
      });
    }

    if (config.dailyBudgetUsd !== null && this.dailySpentUsd >= config.dailyBudgetUsd) {
      return this.buildDecision({
        config,
        scope: "daily",
        spent: this.dailySpentUsd,
        limit: config.dailyBudgetUsd,
        sessionId,
        botId,
        message: `Daily budget exceeded ($${this.dailySpentUsd.toFixed(4)} / $${config.dailyBudgetUsd.toFixed(2)}).`,
      });
    }

    if (botId && config.perBotDailyBudgetUsd !== null) {
      const botSpent = this.botSpentTodayUsd.get(botId) ?? 0;
      if (botSpent >= config.perBotDailyBudgetUsd) {
        return this.buildDecision({
          config,
          scope: "bot",
          spent: botSpent,
          limit: config.perBotDailyBudgetUsd,
          sessionId,
          botId,
          message: `Bot "${botId}" daily budget exceeded ($${botSpent.toFixed(4)} / $${config.perBotDailyBudgetUsd.toFixed(2)}).`,
        });
      }
    }

    if (sessionId && config.sessionBudgetUsd !== null) {
      const sessionSpent = this.sessionSpentUsd.get(sessionId) ?? 0;
      if (sessionSpent >= config.sessionBudgetUsd) {
        return this.buildDecision({
          config,
          scope: "session",
          spent: sessionSpent,
          limit: config.sessionBudgetUsd,
          sessionId,
          botId,
          message: `Session budget exceeded ($${sessionSpent.toFixed(4)} / $${config.sessionBudgetUsd.toFixed(2)}).`,
        });
      }
    }

    return {
      allowed: true,
      warning: null,
      blockedReason: null,
    };
  }

  async getStatus(): Promise<CostGuardrailStatus> {
    this.ensureCurrentDay();
    const config = await this.getConfig();

    const dailyPercent =
      config.dailyBudgetUsd !== null && config.dailyBudgetUsd > 0
        ? Math.round((this.dailySpentUsd / config.dailyBudgetUsd) * 10_000) / 100
        : null;

    const botSpentTodayUsd: Record<string, number> = {};
    for (const [botId, spent] of this.botSpentTodayUsd.entries()) {
      botSpentTodayUsd[botId] = spent;
    }

    return {
      enabled: config.enabled,
      action: config.action,
      dailySpentUsd: this.dailySpentUsd,
      dailyBudgetUsd: config.dailyBudgetUsd,
      dailyPercent,
      sessionBudgetUsd: config.sessionBudgetUsd,
      perBotDailyBudgetUsd: config.perBotDailyBudgetUsd,
      maxTurnsPerAutoRun: config.maxTurnsPerAutoRun,
      botSpentTodayUsd,
      recentTrips: this.recentTrips.map((trip) => ({ ...trip })),
    };
  }

  resetForTests(): void {
    this.currentDayKey = getUtcDayKey(this.now());
    this.dailySpentUsd = 0;
    this.sessionSpentUsd.clear();
    this.botSpentTodayUsd.clear();
    this.recentTrips = [];
  }
}
