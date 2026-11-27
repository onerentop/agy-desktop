import crypto from "node:crypto";
import os from "node:os";
import {
  type AcpHostCallbacks,
  AcpSessionRuntime,
  type AcpSessionRuntimeOptions,
  type AcpSessionStartResult,
} from "./session.ts";

export type AcpStandbyPrewarmOptions = Omit<
  AcpSessionRuntimeOptions,
  "sessionId" | "cwd" | "mcpServers" | "resumeAcpSessionId" | "callbacks"
> & {
  cwd?: string;
};

export interface AcpSessionPoolOptions {
  /** Number of pre-warmed standby ACP processes to keep ready (default: 2). */
  standbyPoolSize?: number;
}

interface StandbyEntry {
  key: string;
  runtime: AcpSessionRuntime;
  readyPromise: Promise<void>;
  settled: boolean;
}

const DEFAULT_STANDBY_POOL_SIZE = 2;

const NOOP_CALLBACKS: AcpHostCallbacks = {
  onEvent: () => {},
  evaluatePermission: async () => ({ decision: "deny", toolKey: "standby", reason: "standby" }),
  awaitUserPermission: async () => ({ decision: "deny" }),
  awaitUserAsk: async () => ({ optionIds: [] }),
  readWorkspaceTextFile: async () => "",
};

function computeStandbyKey(options: {
  binaryPath: string;
  profile: { geminiHome: string };
  authMethod: string;
  apiKey?: string | null;
  vertexProject?: string | null;
  vertexLocation?: string | null;
  vertexCredentialsPath?: string | null;
  networkProxy?: { mode?: string; url?: string; bypass?: string } | null;
  includeDefaultCustomizations?: boolean;
  agentName?: string | null;
  additionalDirs?: string[];
  customArgs?: string[];
}): string {
  const apiKeyHash = options.apiKey
    ? crypto.createHash("sha256").update(options.apiKey).digest("hex").slice(0, 12)
    : "";
  const sortedDirs = [...(options.additionalDirs ?? [])]
    .map((d) => d.trim())
    .filter(Boolean)
    .sort();
  return JSON.stringify({
    bin: options.binaryPath,
    home: options.profile.geminiHome,
    auth: options.authMethod,
    key: apiKeyHash,
    vp: options.vertexProject ?? "",
    vl: options.vertexLocation ?? "",
    vc: options.vertexCredentialsPath ?? "",
    px: options.networkProxy
      ? `${options.networkProxy.mode ?? "system"}|${options.networkProxy.url ?? ""}|${options.networkProxy.bypass ?? ""}`
      : "system",
    inc: options.includeDefaultCustomizations !== false,
    ag: options.agentName ?? "",
    dirs: sortedDirs,
    custom: options.customArgs ?? null,
  });
}

export class AcpSessionPool {
  private readonly maxStandbyCount: number;
  private readonly runtimes = new Map<string, AcpSessionRuntime>();
  private readonly lastUsedAt = new Map<string, number>();
  private readonly startingBySession = new Map<
    string,
    Promise<{
      runtime: AcpSessionRuntime;
      started?: AcpSessionStartResult;
      fromStandby?: boolean;
    }>
  >();
  private standbys: StandbyEntry[] = [];
  private standbyKey: string | null = null;
  private standbyGeneration = 0;

  constructor(options?: AcpSessionPoolOptions) {
    this.maxStandbyCount = Math.max(
      0,
      Math.min(4, Math.floor(options?.standbyPoolSize ?? DEFAULT_STANDBY_POOL_SIZE)),
    );
  }

  get(sessionId: string): AcpSessionRuntime | undefined {
    const rt = this.runtimes.get(sessionId);
    if (rt) {
      this.lastUsedAt.set(sessionId, Date.now());
    }
    return rt;
  }

  listSessionIds(): string[] {
    return [...this.runtimes.keys()];
  }

  hasWarmStandby(): boolean {
    return this.standbys.some((entry) => entry.runtime.isPrewarmed);
  }

  warmStandbyCount(): number {
    return this.standbys.filter((entry) => entry.runtime.isPrewarmed).length;
  }

  standbyCount(): number {
    return this.standbys.length;
  }

  private async stopAndClearStandbys(): Promise<void> {
    const prev = this.standbys;
    this.standbys = [];
    this.standbyKey = null;
    if (prev.length > 0) {
      await Promise.allSettled(prev.map((entry) => entry.runtime.stop()));
    }
  }

  private pruneDeadStandbys(): void {
    this.standbys = this.standbys.filter((entry) => !entry.settled || entry.runtime.isRunning);
  }

  /**
   * Spawns and authenticates up to `standbyPoolSize` standby `agy acp` processes in the background
   * so new sessions, cross-process `session/resume`, parallel workers, and multi-root sessions
   * attach in ~40-130ms instead of waiting ~3.5s for cold spawn + OAuth handshake.
   */
  async prewarmStandby(
    options: AcpStandbyPrewarmOptions,
    targetCount = this.maxStandbyCount,
  ): Promise<void> {
    const desired = Math.max(0, Math.min(targetCount, this.maxStandbyCount));
    if (desired === 0) return;

    // Standby processes are always spawned without CLI `--add-dir` so they can serve both
    // single-root and multi-root workspaces (via ACP `session/new` `additionalDirectories`).
    const genericOptions: AcpStandbyPrewarmOptions = {
      ...options,
      additionalDirs: [],
    };
    const key = computeStandbyKey(genericOptions);

    this.pruneDeadStandbys();

    if (this.standbyKey !== null && this.standbyKey !== key) {
      const gen = ++this.standbyGeneration;
      await this.stopAndClearStandbys();
      if (gen !== this.standbyGeneration) {
        return;
      }
    }

    const gen = this.standbyGeneration;
    this.standbyKey = key;

    const needed = Math.max(0, desired - this.standbys.length);
    if (needed === 0) {
      await Promise.allSettled(this.standbys.map((entry) => entry.readyPromise));
      return;
    }

    const created: StandbyEntry[] = [];
    for (let i = 0; i < needed; i++) {
      const runtime = new AcpSessionRuntime({
        ...genericOptions,
        sessionId: "",
        cwd: genericOptions.cwd ?? os.tmpdir(),
        callbacks: NOOP_CALLBACKS,
      });

      const entry: StandbyEntry = {
        key,
        runtime,
        readyPromise: Promise.resolve(),
        settled: false,
      };

      this.standbys.push(entry);
      created.push(entry);

      entry.readyPromise = runtime
        .prewarm()
        .then(async () => {
          entry.settled = true;
          if (gen !== this.standbyGeneration) {
            const idx = this.standbys.indexOf(entry);
            if (idx >= 0) this.standbys.splice(idx, 1);
            await runtime.stop().catch(() => {});
          }
        })
        .catch(async () => {
          entry.settled = true;
          const idx = this.standbys.indexOf(entry);
          if (idx >= 0) this.standbys.splice(idx, 1);
          await runtime.stop().catch(() => {});
        });
    }

    await Promise.allSettled(created.map((entry) => entry.readyPromise));
  }

  async invalidateStandby(): Promise<void> {
    this.standbyGeneration++;
    await this.stopAndClearStandbys();
  }

  private claimStandbyEntry(key: string): StandbyEntry | null {
    this.pruneDeadStandbys();
    if (this.standbyKey !== key || this.standbys.length === 0) {
      return null;
    }
    // Prefer an already-prewarmed process; otherwise claim the earliest in-flight prewarm
    // so the caller only waits for the remaining milliseconds of its auth handshake.
    let idx = this.standbys.findIndex((entry) => entry.key === key && entry.runtime.isPrewarmed);
    if (idx === -1) {
      idx = this.standbys.findIndex((entry) => entry.key === key);
    }
    if (idx === -1) return null;
    const [claimed] = this.standbys.splice(idx, 1);
    return claimed ?? null;
  }

  async ensureStarted(options: AcpSessionRuntimeOptions): Promise<{
    runtime: AcpSessionRuntime;
    started?: AcpSessionStartResult;
    fromStandby?: boolean;
  }> {
    const inFlight = this.startingBySession.get(options.sessionId);
    if (inFlight) {
      return await inFlight;
    }

    const startPromise = this.ensureStartedInternal(options).finally(() => {
      if (this.startingBySession.get(options.sessionId) === startPromise) {
        this.startingBySession.delete(options.sessionId);
      }
    });
    this.startingBySession.set(options.sessionId, startPromise);
    return await startPromise;
  }

  private async ensureStartedInternal(options: AcpSessionRuntimeOptions): Promise<{
    runtime: AcpSessionRuntime;
    started?: AcpSessionStartResult;
    fromStandby?: boolean;
  }> {
    const existing = this.runtimes.get(options.sessionId);
    if (existing?.isRunning) {
      this.lastUsedAt.set(options.sessionId, Date.now());
      return { runtime: existing, fromStandby: false };
    }
    if (existing) {
      await existing.stop();
      this.runtimes.delete(options.sessionId);
      this.lastUsedAt.delete(options.sessionId);
    }

    const hasAdditionalDirs = Boolean(options.additionalDirs?.some((d) => d.trim().length > 0));
    const genericKey = computeStandbyKey({ ...options, additionalDirs: [] });
    const standbyGen = this.standbyGeneration;
    const claimed = this.claimStandbyEntry(genericKey);

    if (claimed) {
      await claimed.readyPromise;
      const canUseClaimed =
        claimed.runtime.isRunning &&
        (!hasAdditionalDirs || claimed.runtime.supportsAdditionalDirectories);

      if (canUseClaimed) {
        this.runtimes.set(options.sessionId, claimed.runtime);
        this.lastUsedAt.set(options.sessionId, Date.now());
        try {
          const started = await claimed.runtime.attachSession({
            sessionId: options.sessionId,
            cwd: options.cwd,
            additionalDirs: options.additionalDirs,
            mcpServers: options.mcpServers,
            resumeAcpSessionId: options.resumeAcpSessionId,
            callbacks: options.callbacks,
          });
          // Replenish standby pool in the background for subsequent sessions
          void this.prewarmStandby(options).catch(() => {});
          return { runtime: claimed.runtime, started, fromStandby: true };
        } catch (err) {
          this.runtimes.delete(options.sessionId);
          this.lastUsedAt.delete(options.sessionId);
          await claimed.runtime.stop().catch(() => {});
          throw err;
        }
      }

      // If the runtime is healthy but doesn't advertise `additionalDirectories`, return it
      // to the standby pool for single-root sessions instead of wasting a warm process.
      if (
        claimed.runtime.isRunning &&
        hasAdditionalDirs &&
        !claimed.runtime.supportsAdditionalDirectories &&
        standbyGen === this.standbyGeneration &&
        this.standbyKey === genericKey &&
        this.standbys.length < this.maxStandbyCount
      ) {
        this.standbys.push(claimed);
      } else {
        await claimed.runtime.stop().catch(() => {});
      }
    }

    const runtime = new AcpSessionRuntime(options);
    this.runtimes.set(options.sessionId, runtime);
    this.lastUsedAt.set(options.sessionId, Date.now());
    try {
      const started = await runtime.start();
      // Warm generic standby processes for subsequent sessions after a cold start
      void this.prewarmStandby(options).catch(() => {});
      return { runtime, started, fromStandby: false };
    } catch (err) {
      this.runtimes.delete(options.sessionId);
      this.lastUsedAt.delete(options.sessionId);
      await runtime.stop();
      throw err;
    }
  }

  /**
   * Evicts the least-recently-used idle session runtimes when the count of idle runtimes
   * exceeds `maxIdle`, keeping memory bounded during speculative pre-attach browsing.
   */
  async evictIdleSessions(
    maxIdle: number,
    isBusy: (sessionId: string) => boolean,
    keepSessionId?: string,
  ): Promise<number> {
    const evictable: Array<{ id: string; lastUsed: number }> = [];
    let totalIdle = 0;
    for (const [id, runtime] of this.runtimes.entries()) {
      if (isBusy(id) || runtime.isTurnActive) continue;
      totalIdle++;
      if (id === keepSessionId) continue;
      evictable.push({ id, lastUsed: this.lastUsedAt.get(id) ?? 0 });
    }
    const excess = totalIdle - Math.max(0, maxIdle);
    if (excess <= 0 || evictable.length === 0) return 0;
    evictable.sort((a, b) => a.lastUsed - b.lastUsed);
    const toEvict = evictable.slice(0, excess);
    await Promise.allSettled(toEvict.map((item) => this.closeSession(item.id)));
    return toEvict.length;
  }

  async closeSession(sessionId: string): Promise<void> {
    const runtime = this.runtimes.get(sessionId);
    this.lastUsedAt.delete(sessionId);
    if (!runtime) return;
    this.runtimes.delete(sessionId);
    await runtime.stop();
  }

  async stopAll(): Promise<void> {
    this.standbyGeneration++;
    const standbys = this.standbys;
    this.standbys = [];
    this.standbyKey = null;
    const all = [...this.runtimes.values(), ...standbys.map((entry) => entry.runtime)];
    this.runtimes.clear();
    this.lastUsedAt.clear();
    await Promise.allSettled(all.map((rt) => rt.stop()));
  }
}
