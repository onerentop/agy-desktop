import crypto from "node:crypto";
import os from "node:os";
import { type AgyProfile, removeNativeSessionFiles } from "./profile.ts";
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

export interface AcpProjectStandbyPrewarmOptions extends AcpStandbyPrewarmOptions {
  /** Placeholder session ID used to bind per-session MCP credentials before claim/rebind. */
  prewarmSessionId: string;
  /** Stable fingerprint covering workspace cwd, additionalDirs, and user MCP topology. */
  projectKey: string;
  cwd: string;
  additionalDirs?: string[];
  mcpServers?: AcpSessionRuntimeOptions["mcpServers"];
  systemPromptAppend?: string | null;
  /** Optional default model to pre-select during idle prewarm so first prompt skips `setModel` RPC. */
  defaultModelId?: string | null;
  /** Optional default thought level to pre-select during idle prewarm so first prompt skips `setThoughtLevel` RPC. */
  defaultThoughtLevel?: string | null;
  /** Invoked if the pre-warmed project session is discarded without ever being claimed. */
  onRelease?: (prewarmSessionId: string) => void;
}

export interface AcpEnsureStartedOptions extends AcpSessionRuntimeOptions {
  /**
   * Optional fingerprint matching a project-ready standby entry. Only used for brand-new
   * sessions (`!resumeAcpSessionId`) that can safely claim a pre-attached `session/new`.
   */
  projectStandbyKey?: string | null;
  /**
   * Called synchronously right before rebinding a claimed project-ready standby to `sessionId`,
   * allowing the host to re-map per-session MCP tokens from `prewarmSessionId` to `sessionId`.
   */
  onRebindPrewarmSession?: (prewarmSessionId: string, sessionId: string) => void;
}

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

interface ProjectStandbyEntry {
  standbyKey: string;
  projectKey: string;
  prewarmSessionId: string;
  profile: AgyProfile;
  runtime: AcpSessionRuntime;
  readyPromise: Promise<void>;
  settled: boolean;
  onRelease?: (prewarmSessionId: string) => void;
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
      fromProjectStandby?: boolean;
    }>
  >();
  private standbys: StandbyEntry[] = [];
  private standbyKey: string | null = null;
  private projectStandby: ProjectStandbyEntry | null = null;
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

  hasWarmProjectStandby(projectKey?: string): boolean {
    const entry = this.projectStandby;
    if (!entry?.runtime.isSessionAttached) return false;
    if (projectKey !== undefined && entry.projectKey !== projectKey) return false;
    return true;
  }

  warmProjectStandbyCount(): number {
    return this.hasWarmProjectStandby() ? 1 : 0;
  }

  private async stopAndClearProjectStandby(): Promise<void> {
    const prev = this.projectStandby;
    this.projectStandby = null;
    if (prev) {
      const nativeId = prev.runtime.nativeSessionId;
      prev.onRelease?.(prev.prewarmSessionId);
      await prev.runtime.stop().catch(() => {});
      void removeNativeSessionFiles(prev.profile, nativeId).catch(() => {});
    }
  }

  private async stopAndClearStandbys(): Promise<void> {
    const prev = this.standbys;
    this.standbys = [];
    this.standbyKey = null;
    const prevProject = this.projectStandby;
    this.projectStandby = null;
    const prevProjectNativeId = prevProject?.runtime.nativeSessionId ?? null;
    if (prevProject) {
      prevProject.onRelease?.(prevProject.prewarmSessionId);
    }
    const toStop = [
      ...prev.map((entry) => entry.runtime),
      ...(prevProject ? [prevProject.runtime] : []),
    ];
    if (toStop.length > 0) {
      await Promise.allSettled(toStop.map((rt) => rt.stop()));
    }
    if (prevProject && prevProjectNativeId) {
      void removeNativeSessionFiles(prevProject.profile, prevProjectNativeId).catch(() => {});
    }
  }

  private pruneDeadStandbys(): void {
    this.standbys = this.standbys.filter((entry) => !entry.settled || entry.runtime.isRunning);
    if (this.projectStandby?.settled && !this.projectStandby.runtime.isSessionAttached) {
      const dead = this.projectStandby;
      this.projectStandby = null;
      dead.onRelease?.(dead.prewarmSessionId);
    }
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

  /**
   * Level-2 standby prewarm: maintains at most 1 project-ready ACP session that has already
   * completed `session/new` + MCP handshake for the active workspace (`cwd`, `additionalDirs`,
   * `mcpServers`). When a brand-new desktop session dispatches its first prompt in the same
   * workspace, it claims this runtime in ~0ms instead of paying 1.2s-2.5s for `session/new`.
   */
  async prewarmProjectSession(options: AcpProjectStandbyPrewarmOptions): Promise<void> {
    if (this.maxStandbyCount === 0) {
      options.onRelease?.(options.prewarmSessionId);
      return;
    }

    const genericOptions: AcpStandbyPrewarmOptions = {
      ...options,
      additionalDirs: [],
    };
    const standbyKey = computeStandbyKey(genericOptions);
    this.pruneDeadStandbys();

    // Already warm or warming for the exact same project & runtime configuration.
    if (
      this.projectStandby &&
      this.projectStandby.standbyKey === standbyKey &&
      this.projectStandby.projectKey === options.projectKey
    ) {
      options.onRelease?.(options.prewarmSessionId);
      await this.projectStandby.readyPromise.catch(() => {});
      return;
    }

    const gen = this.standbyGeneration;
    if (this.projectStandby) {
      await this.stopAndClearProjectStandby();
      if (gen !== this.standbyGeneration) {
        options.onRelease?.(options.prewarmSessionId);
        return;
      }
    }

    const hasAdditionalDirs = Boolean(options.additionalDirs?.some((d) => d.trim().length > 0));
    const claimedGeneric = this.claimStandbyEntry(standbyKey);
    let runtime: AcpSessionRuntime;
    let genericReadyPromise: Promise<void> | null = null;
    if (claimedGeneric) {
      runtime = claimedGeneric.runtime;
      genericReadyPromise = claimedGeneric.readyPromise;
    } else {
      runtime = new AcpSessionRuntime({
        ...options,
        sessionId: options.prewarmSessionId,
        callbacks: NOOP_CALLBACKS,
      });
    }

    const entry: ProjectStandbyEntry = {
      standbyKey,
      projectKey: options.projectKey,
      prewarmSessionId: options.prewarmSessionId,
      profile: options.profile,
      runtime,
      readyPromise: Promise.resolve(),
      settled: false,
      onRelease: options.onRelease,
    };
    this.projectStandby = entry;

    entry.readyPromise = (async () => {
      if (genericReadyPromise) {
        await genericReadyPromise;
        if (!runtime.isRunning) {
          throw new Error("Claimed standby exited before project prewarm");
        }
        if (hasAdditionalDirs && !runtime.supportsAdditionalDirectories) {
          // Legacy agy without `additionalDirectories`: replace with a dedicated runtime spawned with `--add-dir`.
          if (
            gen === this.standbyGeneration &&
            this.standbyKey === standbyKey &&
            this.standbys.length < this.maxStandbyCount
          ) {
            this.standbys.push(claimedGeneric as StandbyEntry);
          } else {
            await runtime.stop().catch(() => {});
          }
          const dedicated = new AcpSessionRuntime({
            ...options,
            sessionId: options.prewarmSessionId,
            callbacks: NOOP_CALLBACKS,
          });
          entry.runtime = dedicated;
          await dedicated.prewarm();
        }
      } else {
        await entry.runtime.prewarm();
      }

      if (gen !== this.standbyGeneration || this.projectStandby !== entry) {
        await entry.runtime.stop().catch(() => {});
        return;
      }

      await entry.runtime.attachSession({
        sessionId: options.prewarmSessionId,
        cwd: options.cwd,
        additionalDirs: options.additionalDirs,
        mcpServers: options.mcpServers,
        systemPromptAppend: options.systemPromptAppend,
        callbacks: NOOP_CALLBACKS,
      });

      // Pre-select default model & thought level while still idle in background prewarm
      // so the first user turn dispatches `session/prompt` with 0 config RPC round-trips.
      if (gen === this.standbyGeneration && this.projectStandby === entry) {
        if (options.defaultModelId && entry.runtime.currentModel !== options.defaultModelId) {
          await entry.runtime.setModel(options.defaultModelId).catch(() => {});
        }
        if (
          gen === this.standbyGeneration &&
          this.projectStandby === entry &&
          options.defaultThoughtLevel &&
          entry.runtime.currentThought !== options.defaultThoughtLevel
        ) {
          await entry.runtime.setThoughtLevel(options.defaultThoughtLevel).catch(() => {});
        }
      }

      entry.settled = true;

      if (gen !== this.standbyGeneration || this.projectStandby !== entry) {
        const nativeId = entry.runtime.nativeSessionId;
        entry.onRelease?.(entry.prewarmSessionId);
        await entry.runtime.stop().catch(() => {});
        void removeNativeSessionFiles(entry.profile, nativeId).catch(() => {});
        return;
      }

      // Replenish generic standby pool if we borrowed one for project-ready prewarm
      if (claimedGeneric) {
        void this.prewarmStandby(genericOptions).catch(() => {});
      }
    })().catch(async () => {
      entry.settled = true;
      if (this.projectStandby === entry) {
        this.projectStandby = null;
      }
      entry.onRelease?.(entry.prewarmSessionId);
      await entry.runtime.stop().catch(() => {});
    });

    await entry.readyPromise;
  }

  async invalidateStandby(): Promise<void> {
    this.standbyGeneration++;
    await this.stopAndClearStandbys();
  }

  private claimProjectStandbyEntry(
    standbyKey: string,
    projectKey: string,
  ): ProjectStandbyEntry | null {
    this.pruneDeadStandbys();
    const entry = this.projectStandby;
    if (!entry || entry.standbyKey !== standbyKey || entry.projectKey !== projectKey) {
      return null;
    }
    this.projectStandby = null;
    return entry;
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

  async ensureStarted(options: AcpEnsureStartedOptions): Promise<{
    runtime: AcpSessionRuntime;
    started?: AcpSessionStartResult;
    fromStandby?: boolean;
    fromProjectStandby?: boolean;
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

  private async ensureStartedInternal(options: AcpEnsureStartedOptions): Promise<{
    runtime: AcpSessionRuntime;
    started?: AcpSessionStartResult;
    fromStandby?: boolean;
    fromProjectStandby?: boolean;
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

    // Level-2 fast path: for brand-new sessions, claim an already-attached project standby
    // so `session/new` + MCP handshake takes ~0ms instead of 1.2s-2.5s.
    if (!options.resumeAcpSessionId && options.projectStandbyKey) {
      const claimedProject = this.claimProjectStandbyEntry(genericKey, options.projectStandbyKey);
      if (claimedProject) {
        await claimedProject.readyPromise;
        if (claimedProject.runtime.isSessionAttached) {
          this.runtimes.set(options.sessionId, claimedProject.runtime);
          this.lastUsedAt.set(options.sessionId, Date.now());
          try {
            options.onRebindPrewarmSession?.(claimedProject.prewarmSessionId, options.sessionId);
            const started = claimedProject.runtime.rebindSession(
              options.sessionId,
              options.callbacks,
            );
            return {
              runtime: claimedProject.runtime,
              started,
              fromStandby: true,
              fromProjectStandby: true,
            };
          } catch (err) {
            this.runtimes.delete(options.sessionId);
            this.lastUsedAt.delete(options.sessionId);
            claimedProject.onRelease?.(claimedProject.prewarmSessionId);
            await claimedProject.runtime.stop().catch(() => {});
            throw err;
          }
        }
        claimedProject.onRelease?.(claimedProject.prewarmSessionId);
        await claimedProject.runtime.stop().catch(() => {});
      }
    }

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
            systemPromptAppend: options.systemPromptAppend,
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
    const prevProject = this.projectStandby;
    this.projectStandby = null;
    if (prevProject) {
      prevProject.onRelease?.(prevProject.prewarmSessionId);
    }
    const all = [
      ...this.runtimes.values(),
      ...standbys.map((entry) => entry.runtime),
      ...(prevProject ? [prevProject.runtime] : []),
    ];
    this.runtimes.clear();
    this.lastUsedAt.clear();
    await Promise.allSettled(all.map((rt) => rt.stop()));
  }
}
