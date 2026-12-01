import crypto from "node:crypto";
import os from "node:os";
import { isCloudOrchestratorModel } from "@agy-desktop/shared";
import { AcpProcessHost } from "./processHost.ts";
import { type AgyProfile, removeNativeSessionFiles } from "./profile.ts";
import {
  type AcpHostCallbacks,
  AcpSessionRuntime,
  type AcpSessionRuntimeOptions,
  type AcpSessionStartResult,
} from "./session.ts";

export type AcpStandbyPrewarmOptions = Omit<
  AcpSessionRuntimeOptions,
  "sessionId" | "cwd" | "mcpServers" | "resumeAcpSessionId" | "callbacks" | "sharedHost"
> & {
  cwd?: string;
};

export interface AcpProjectStandbyPrewarmOptions extends AcpStandbyPrewarmOptions {
  /** Placeholder session ID used to bind per-session MCP credentials before claim/rebind. */
  prewarmSessionId: string;
  /** Stable fingerprint covering workspace cwd, additionalDirs, user MCP topology, and system prompt. */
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
  /**
   * Kept for backward compatibility; in single-process multiplexing mode, any value >= 1
   * maintains 1 shared long-lived `AcpProcessHost` per process configuration key (0 disables prewarm).
   */
  standbyPoolSize?: number;
}

interface SharedHostEntry {
  key: string;
  host: AcpProcessHost;
  readyPromise: Promise<void>;
  settled: boolean;
  retired: boolean;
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

const DEFAULT_STANDBY_POOL_SIZE = 1;

const NOOP_CALLBACKS: AcpHostCallbacks = {
  onEvent: () => {},
  evaluatePermission: async () => ({ decision: "deny", toolKey: "standby", reason: "standby" }),
  awaitUserPermission: async () => ({ decision: "deny" }),
  awaitUserAsk: async () => ({ optionIds: [] }),
  readWorkspaceTextFile: async () => "",
};

function computeHostKey(options: {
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

/**
 * Manages ACP session runtimes backed by a single shared long-lived `AcpProcessHost` per
 * process configuration key (binary/profile/auth/proxy).
 *
 * Multiple concurrent sessions, subagent workers, and the optional Level-2 project standby
 * share the same `agy acp` process over multiplexed `sessionId` routing (~50ms per new session,
 * ~0ms on Level-2 standby hit, ~250-300 MB lower RAM than multi-process standby pools).
 */
export class AcpSessionPool {
  private readonly prewarmEnabled: boolean;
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
  private readonly sharedHosts = new Map<string, SharedHostEntry>();
  private readonly retiredHosts = new Set<AcpProcessHost>();
  private projectStandby: ProjectStandbyEntry | null = null;
  private standbyGeneration = 0;

  constructor(options?: AcpSessionPoolOptions) {
    const requested = options?.standbyPoolSize ?? DEFAULT_STANDBY_POOL_SIZE;
    this.prewarmEnabled = Math.floor(requested) > 0;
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
    this.pruneDeadEntries();
    for (const entry of this.sharedHosts.values()) {
      if (!entry.retired && entry.host.isReady) return true;
    }
    return false;
  }

  warmStandbyCount(): number {
    this.pruneDeadEntries();
    let count = 0;
    for (const entry of this.sharedHosts.values()) {
      if (!entry.retired && entry.host.isReady) count++;
    }
    return count;
  }

  standbyCount(): number {
    this.pruneDeadEntries();
    let count = 0;
    for (const entry of this.sharedHosts.values()) {
      if (!entry.retired && (!entry.settled || entry.host.isRunning)) count++;
    }
    return count;
  }

  sharedHostCount(): number {
    this.pruneDeadEntries();
    return this.sharedHosts.size;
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

  private pruneDeadEntries(): void {
    for (const [key, entry] of this.sharedHosts.entries()) {
      if (entry.settled && !entry.host.isRunning) {
        this.sharedHosts.delete(key);
      }
    }
    for (const host of this.retiredHosts) {
      if (!host.isRunning || host.isClosed) {
        this.retiredHosts.delete(host);
      }
    }
    if (this.projectStandby?.settled && !this.projectStandby.runtime.isSessionAttached) {
      const dead = this.projectStandby;
      this.projectStandby = null;
      dead.onRelease?.(dead.prewarmSessionId);
    }
  }

  private async cleanupRetiredHostsIfIdle(): Promise<void> {
    const idle: AcpProcessHost[] = [];
    for (const host of this.retiredHosts) {
      if (!host.isRunning || host.sessionCount === 0) {
        this.retiredHosts.delete(host);
        idle.push(host);
      }
    }
    if (idle.length > 0) {
      await Promise.allSettled(idle.map((host) => host.stop()));
    }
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

  private getOrCreateSharedHost(options: AcpStandbyPrewarmOptions): {
    entry: SharedHostEntry;
    existed: boolean;
  } {
    const genericOptions: AcpStandbyPrewarmOptions = {
      ...options,
      additionalDirs: [],
    };
    const key = computeHostKey(genericOptions);
    this.pruneDeadEntries();

    const existing = this.sharedHosts.get(key);
    if (existing && !existing.retired && (!existing.settled || existing.host.isRunning)) {
      return { entry: existing, existed: true };
    }

    const gen = this.standbyGeneration;
    const host = new AcpProcessHost({
      binaryPath: genericOptions.binaryPath,
      profile: genericOptions.profile,
      authMethod: genericOptions.authMethod,
      apiKey: genericOptions.apiKey,
      vertexProject: genericOptions.vertexProject,
      vertexLocation: genericOptions.vertexLocation,
      vertexCredentialsPath: genericOptions.vertexCredentialsPath,
      networkProxy: genericOptions.networkProxy,
      includeDefaultCustomizations: genericOptions.includeDefaultCustomizations,
      agentName: genericOptions.agentName,
      customArgs: genericOptions.customArgs,
      cwd: genericOptions.cwd ?? os.tmpdir(),
      onUnexpectedExit: (exitedHost) => {
        if (this.sharedHosts.get(key)?.host === exitedHost) {
          this.sharedHosts.delete(key);
        }
        this.retiredHosts.delete(exitedHost);
      },
    });

    const entry: SharedHostEntry = {
      key,
      host,
      readyPromise: Promise.resolve(),
      settled: false,
      retired: false,
    };
    this.sharedHosts.set(key, entry);

    entry.readyPromise = host
      .ensureReady()
      .then(async () => {
        entry.settled = true;
        if (entry.retired || gen !== this.standbyGeneration) {
          if (this.sharedHosts.get(key) === entry) {
            this.sharedHosts.delete(key);
          }
          if (host.sessionCount === 0) {
            this.retiredHosts.delete(host);
            await host.stop().catch(() => {});
          }
        }
      })
      .catch(async (err) => {
        entry.settled = true;
        if (this.sharedHosts.get(key) === entry) {
          this.sharedHosts.delete(key);
        }
        this.retiredHosts.delete(host);
        await host.stop().catch(() => {});
        throw err;
      });

    return { entry, existed: false };
  }

  /**
   * Ensures a single long-lived shared `AcpProcessHost` is spawned and authenticated for the
   * current profile/proxy configuration so all subsequent sessions and subagents attach in ~50ms.
   */
  async prewarmStandby(options: AcpStandbyPrewarmOptions, targetCount = 1): Promise<void> {
    if (!this.prewarmEnabled || targetCount <= 0) return;

    const key = computeHostKey({ ...options, additionalDirs: [] });
    this.pruneDeadEntries();

    // Retire any shared hosts belonging to a stale profile/proxy configuration
    const staleKeys: string[] = [];
    for (const [existingKey, existingEntry] of this.sharedHosts.entries()) {
      if (existingKey !== key) {
        staleKeys.push(existingKey);
        existingEntry.retired = true;
        this.retiredHosts.add(existingEntry.host);
      }
    }
    for (const staleKey of staleKeys) {
      this.sharedHosts.delete(staleKey);
    }
    if (staleKeys.length > 0) {
      if (this.projectStandby && this.projectStandby.standbyKey !== key) {
        await this.stopAndClearProjectStandby();
      }
      await this.cleanupRetiredHostsIfIdle();
    }

    const { entry } = this.getOrCreateSharedHost(options);
    await entry.readyPromise.catch(() => {});
  }

  /**
   * Level-2 standby prewarm: maintains at most 1 project-ready ACP session on the shared
   * `AcpProcessHost` (0 extra OS processes) so brand-new sessions in the active workspace
   * rebind in ~0ms without paying even the ~50ms `session/new` round-trip.
   */
  async prewarmProjectSession(options: AcpProjectStandbyPrewarmOptions): Promise<void> {
    if (!this.prewarmEnabled) {
      options.onRelease?.(options.prewarmSessionId);
      return;
    }

    const genericOptions: AcpStandbyPrewarmOptions = {
      ...options,
      additionalDirs: [],
    };
    const standbyKey = computeHostKey(genericOptions);
    this.pruneDeadEntries();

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
    const { entry: sharedEntry } = this.getOrCreateSharedHost(genericOptions);
    const runtime = new AcpSessionRuntime({
      ...options,
      sessionId: options.prewarmSessionId,
      sharedHost: sharedEntry.host,
      callbacks: NOOP_CALLBACKS,
    });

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
      await sharedEntry.readyPromise;
      if (!sharedEntry.host.isRunning) {
        throw new Error("Shared ACP process host exited before project prewarm");
      }

      if (hasAdditionalDirs && !sharedEntry.host.supportsAdditionalDirectories) {
        // Legacy agy without `additionalDirectories`: replace with a dedicated runtime spawned with `--add-dir`.
        const dedicated = new AcpSessionRuntime({
          ...options,
          sessionId: options.prewarmSessionId,
          callbacks: NOOP_CALLBACKS,
        });
        entry.runtime = dedicated;
        await dedicated.prewarm();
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

      if (gen === this.standbyGeneration && this.projectStandby === entry) {
        if (options.defaultModelId && entry.runtime.currentModel !== options.defaultModelId) {
          await entry.runtime.setModel(options.defaultModelId).catch(() => {});
        }
        const standbyModelId = entry.runtime.currentModel ?? options.defaultModelId;
        const standbyModelObj =
          entry.runtime.availableModels.find((m) => m.id === standbyModelId) ?? standbyModelId;
        if (
          gen === this.standbyGeneration &&
          this.projectStandby === entry &&
          options.defaultThoughtLevel &&
          !isCloudOrchestratorModel(standbyModelObj) &&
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
    await this.stopAndClearProjectStandby();
    for (const entry of this.sharedHosts.values()) {
      entry.retired = true;
      this.retiredHosts.add(entry.host);
    }
    this.sharedHosts.clear();
    await this.cleanupRetiredHostsIfIdle();
  }

  private claimProjectStandbyEntry(
    standbyKey: string,
    projectKey: string,
  ): ProjectStandbyEntry | null {
    this.pruneDeadEntries();
    const entry = this.projectStandby;
    if (!entry || entry.standbyKey !== standbyKey || entry.projectKey !== projectKey) {
      return null;
    }
    this.projectStandby = null;
    return entry;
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
      await existing.stop().catch(() => {});
      this.runtimes.delete(options.sessionId);
      this.lastUsedAt.delete(options.sessionId);
    }

    const hasAdditionalDirs = Boolean(options.additionalDirs?.some((d) => d.trim().length > 0));
    const genericKey = computeHostKey({ ...options, additionalDirs: [] });

    // Level-2 fast path: claim pre-attached session on the shared host in ~0ms.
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

    // Shared single-process multiplexing path
    const { entry: sharedEntry, existed } = this.getOrCreateSharedHost(options);
    await sharedEntry.readyPromise;

    const canUseShared =
      sharedEntry.host.isRunning &&
      (!hasAdditionalDirs || sharedEntry.host.supportsAdditionalDirectories);

    if (canUseShared) {
      const runtime = new AcpSessionRuntime({
        ...options,
        sharedHost: sharedEntry.host,
      });
      this.runtimes.set(options.sessionId, runtime);
      this.lastUsedAt.set(options.sessionId, Date.now());
      try {
        const started = await runtime.attachSession({
          sessionId: options.sessionId,
          cwd: options.cwd,
          additionalDirs: options.additionalDirs,
          mcpServers: options.mcpServers,
          systemPromptAppend: options.systemPromptAppend,
          resumeAcpSessionId: options.resumeAcpSessionId,
          callbacks: options.callbacks,
        });
        return { runtime, started, fromStandby: existed };
      } catch (err) {
        this.runtimes.delete(options.sessionId);
        this.lastUsedAt.delete(options.sessionId);
        await runtime.stop().catch(() => {});
        throw err;
      }
    }

    // Dedicated fallback for legacy `agy` binaries that lack `additionalDirectories` capability
    const runtime = new AcpSessionRuntime(options);
    this.runtimes.set(options.sessionId, runtime);
    this.lastUsedAt.set(options.sessionId, Date.now());
    try {
      const started = await runtime.start();
      return { runtime, started, fromStandby: false };
    } catch (err) {
      this.runtimes.delete(options.sessionId);
      this.lastUsedAt.delete(options.sessionId);
      await runtime.stop().catch(() => {});
      throw err;
    }
  }

  /**
   * Evicts the least-recently-used idle session handles (calling `session/close` without
   * killing the shared `agy acp` process) when idle handles exceed `maxIdle`.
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
    if (runtime) {
      this.runtimes.delete(sessionId);
      await runtime.stop().catch(() => {});
    }
    await this.cleanupRetiredHostsIfIdle();
  }

  async stopAll(): Promise<void> {
    this.standbyGeneration++;
    const prevProject = this.projectStandby;
    this.projectStandby = null;
    if (prevProject) {
      prevProject.onRelease?.(prevProject.prewarmSessionId);
    }

    const activeRuntimes = [
      ...this.runtimes.values(),
      ...(prevProject ? [prevProject.runtime] : []),
    ];
    this.runtimes.clear();
    this.lastUsedAt.clear();
    await Promise.allSettled(activeRuntimes.map((rt) => rt.stop()));

    const hostsToStop: AcpProcessHost[] = [
      ...[...this.sharedHosts.values()].map((entry) => entry.host),
      ...this.retiredHosts,
    ];
    this.sharedHosts.clear();
    this.retiredHosts.clear();
    await Promise.allSettled(hostsToStop.map((host) => host.stop()));
  }
}
