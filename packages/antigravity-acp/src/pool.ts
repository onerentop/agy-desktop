import crypto from "node:crypto";
import os from "node:os";
import { type AgentBackendKind, isCloudOrchestratorModel } from "@agy-desktop/shared";
import { AcpProcessHost, type AcpSpawnOverride } from "./processHost.ts";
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
   * Optional runtime slot key used inside `AcpSessionPool` (defaults to `sessionId`).
   * Enables a single desktop session to keep multiple backend runtimes alive concurrently
   * (e.g. cross-backend Orchestrator Planner + Executor) while all emitted events still carry
   * the canonical `sessionId`.
   */
  runtimeSlotId?: string;
  /**
   * Optional fingerprint matching a project-ready standby entry. Only used for brand-new
   * sessions (`!resumeAcpSessionId`) that can safely claim a pre-attached `session/new`.
   */
  projectStandbyKey?: string | null;
  /**
   * Optional shared-host isolation bucket (e.g. `"pure-bot"` for workspace-free Bot chats)
   * so pure Bot sessions never inherit `Active Workspaces` or repository `AGENTS.md` rules
   * from code-project sessions hosted in the default shared `agy acp` process.
   */
  hostIsolationKey?: string | null;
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
  backendId: string;
  host: AcpProcessHost;
  readyPromise: Promise<void>;
  settled: boolean;
  retired: boolean;
}

interface ProjectStandbyEntry {
  standbyKey: string;
  projectKey: string;
  backendId: string;
  prewarmSessionId: string;
  profile: AgyProfile;
  runtime: AcpSessionRuntime;
  readyPromise: Promise<void>;
  settled: boolean;
  claimed?: boolean;
  onRelease?: (prewarmSessionId: string) => void;
}

const DEFAULT_STANDBY_POOL_SIZE = 1;
const MAX_PROJECT_STANDBY_SLOTS = 3;

const NOOP_CALLBACKS: AcpHostCallbacks = {
  onEvent: () => {},
  evaluatePermission: async () => ({ decision: "deny", toolKey: "standby", reason: "standby" }),
  awaitUserPermission: async () => ({ decision: "deny" }),
  awaitUserAsk: async () => ({ optionIds: [] }),
  readWorkspaceTextFile: async () => "",
};

function hashSpawnOverride(spawnOverride?: AcpSpawnOverride): string {
  if (!spawnOverride) return "";
  const sortedEnvEntries = Object.entries(spawnOverride.env ?? {})
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        cmd: spawnOverride.command,
        args: spawnOverride.args,
        env: sortedEnvEntries,
        filter: spawnOverride.useStdoutFilter ?? true,
        logPoll: spawnOverride.enableAgyLogPoll ?? false,
        skipVer: spawnOverride.skipVersionCheck ?? true,
      }),
    )
    .digest("hex")
    .slice(0, 16);
}

function computeHostKey(options: {
  binaryPath: string;
  profile: { geminiHome: string };
  authMethod: string;
  backendId?: string;
  backendKind?: AgentBackendKind;
  spawnOverride?: AcpSpawnOverride;
  apiKey?: string | null;
  vertexProject?: string | null;
  vertexLocation?: string | null;
  vertexCredentialsPath?: string | null;
  networkProxy?: { mode?: string; url?: string; bypass?: string } | null;
  includeDefaultCustomizations?: boolean;
  agentName?: string | null;
  hostIsolationKey?: string | null;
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
    bid: options.backendId ?? "antigravity",
    bkind: options.backendKind ?? "antigravity",
    spov: hashSpawnOverride(options.spawnOverride),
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
    iso: options.hostIsolationKey?.trim() ?? "",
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
  private readonly runtimeHostKeys = new Map<string, string>();
  private readonly runtimeBackendIds = new Map<string, string>();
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
  /** LRU multi-slot Level-2 project standby cache (keyed by `standbyKey + projectKey`). */
  private readonly projectStandbys = new Map<string, ProjectStandbyEntry>();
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

  getSessionBackendId(sessionId: string): string | undefined {
    const direct = this.runtimeBackendIds.get(sessionId);
    if (direct) return direct;
    const orchIdx = sessionId.indexOf("::orch::");
    if (orchIdx >= 0) {
      const parsed = sessionId.slice(orchIdx + "::orch::".length).trim();
      if (parsed) return parsed;
    }
    return undefined;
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

  private makeProjectSlotKey(standbyKey: string, projectKey: string): string {
    return `${standbyKey}\0${projectKey}`;
  }

  hasWarmProjectStandby(projectKey?: string): boolean {
    this.pruneDeadEntries();
    for (const entry of this.projectStandbys.values()) {
      if (!entry.runtime.isSessionAttached) continue;
      if (projectKey !== undefined && entry.projectKey !== projectKey) continue;
      return true;
    }
    return false;
  }

  warmProjectStandbyCount(): number {
    this.pruneDeadEntries();
    let count = 0;
    for (const entry of this.projectStandbys.values()) {
      if (entry.runtime.isSessionAttached) count++;
    }
    return count;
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
    for (const [slotKey, entry] of this.projectStandbys.entries()) {
      if (entry.settled && !entry.runtime.isSessionAttached) {
        this.projectStandbys.delete(slotKey);
        entry.onRelease?.(entry.prewarmSessionId);
      }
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

  private async disposeProjectStandbyEntry(entry: ProjectStandbyEntry): Promise<void> {
    const nativeId = entry.runtime.nativeSessionId;
    entry.onRelease?.(entry.prewarmSessionId);
    await entry.runtime.stop().catch(() => {});
    void removeNativeSessionFiles(entry.profile, nativeId).catch(() => {});
  }

  private async stopAndClearProjectStandby(
    keepStandbyKey?: string,
    onlyStandbyKeys?: ReadonlySet<string>,
  ): Promise<void> {
    const toDispose: ProjectStandbyEntry[] = [];
    for (const [slotKey, entry] of this.projectStandbys.entries()) {
      if (keepStandbyKey !== undefined && entry.standbyKey === keepStandbyKey) continue;
      if (onlyStandbyKeys !== undefined && !onlyStandbyKeys.has(entry.standbyKey)) continue;
      this.projectStandbys.delete(slotKey);
      toDispose.push(entry);
    }
    if (toDispose.length > 0) {
      await Promise.allSettled(toDispose.map((entry) => this.disposeProjectStandbyEntry(entry)));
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
    const backendId = genericOptions.backendId ?? "antigravity";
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
      backendId: genericOptions.backendId,
      backendKind: genericOptions.backendKind,
      spawnOverride: genericOptions.spawnOverride,
      configuredAuthMethodId: genericOptions.spawnOverride?.configuredAuthMethodId ?? null,
      apiKey: genericOptions.apiKey,
      vertexProject: genericOptions.vertexProject,
      vertexLocation: genericOptions.vertexLocation,
      vertexCredentialsPath: genericOptions.vertexCredentialsPath,
      networkProxy: genericOptions.networkProxy,
      includeDefaultCustomizations: genericOptions.includeDefaultCustomizations,
      agentName: genericOptions.agentName,
      customArgs: genericOptions.customArgs,
      cwd: os.tmpdir(),
      onUnexpectedExit: (exitedHost) => {
        if (this.sharedHosts.get(key)?.host === exitedHost) {
          this.sharedHosts.delete(key);
        }
        this.retiredHosts.delete(exitedHost);
      },
    });

    const entry: SharedHostEntry = {
      key,
      backendId,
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
    const targetBackendId = options.backendId ?? "antigravity";
    this.pruneDeadEntries();

    // Retire only shared hosts belonging to the SAME backendId whose config changed
    const staleKeys: string[] = [];
    for (const [existingKey, existingEntry] of this.sharedHosts.entries()) {
      if (existingEntry.backendId === targetBackendId && existingKey !== key) {
        staleKeys.push(existingKey);
        existingEntry.retired = true;
        this.retiredHosts.add(existingEntry.host);
      }
    }
    for (const staleKey of staleKeys) {
      this.sharedHosts.delete(staleKey);
    }
    if (staleKeys.length > 0) {
      await this.stopAndClearProjectStandby(key, new Set(staleKeys));
      await this.cleanupRetiredHostsIfIdle();
    }

    const { entry } = this.getOrCreateSharedHost(options);
    await entry.readyPromise.catch(() => {});
  }

  /**
   * Level-2 standby prewarm: maintains up to `MAX_PROJECT_STANDBY_SLOTS` LRU project-ready ACP
   * sessions on the shared `AcpProcessHost` (0 extra OS processes) so brand-new sessions across
   * recently active workspaces rebind in ~0ms without paying the `session/new` round-trip.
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
    const slotKey = this.makeProjectSlotKey(standbyKey, options.projectKey);
    this.pruneDeadEntries();

    const existing = this.projectStandbys.get(slotKey);
    if (existing) {
      // Refresh LRU position
      this.projectStandbys.delete(slotKey);
      this.projectStandbys.set(slotKey, existing);
      options.onRelease?.(options.prewarmSessionId);
      await existing.readyPromise.catch(() => {});
      return;
    }

    const gen = this.standbyGeneration;
    // Evict oldest LRU slot(s) only when exceeding multi-slot capacity
    while (this.projectStandbys.size >= MAX_PROJECT_STANDBY_SLOTS) {
      const oldestKey = this.projectStandbys.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.projectStandbys.get(oldestKey);
      this.projectStandbys.delete(oldestKey);
      if (evicted) {
        void this.disposeProjectStandbyEntry(evicted).catch(() => {});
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
      backendId: options.backendId ?? "antigravity",
      prewarmSessionId: options.prewarmSessionId,
      profile: options.profile,
      runtime,
      readyPromise: Promise.resolve(),
      settled: false,
      claimed: false,
      onRelease: options.onRelease,
    };
    this.projectStandbys.set(slotKey, entry);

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

      const isStillTrackedOrClaimed =
        entry.claimed ||
        (gen === this.standbyGeneration && this.projectStandbys.get(slotKey) === entry);
      if (!isStillTrackedOrClaimed) {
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

      if (
        entry.claimed ||
        (gen === this.standbyGeneration && this.projectStandbys.get(slotKey) === entry)
      ) {
        if (options.defaultModelId && entry.runtime.currentModel !== options.defaultModelId) {
          await entry.runtime.setModel(options.defaultModelId).catch(() => {});
        }
        const standbyModelId = entry.runtime.currentModel ?? options.defaultModelId;
        const standbyModelObj =
          entry.runtime.availableModels.find((m) => m.id === standbyModelId) ?? standbyModelId;
        if (
          (entry.claimed ||
            (gen === this.standbyGeneration && this.projectStandbys.get(slotKey) === entry)) &&
          options.defaultThoughtLevel &&
          !isCloudOrchestratorModel(standbyModelObj) &&
          entry.runtime.currentThought !== options.defaultThoughtLevel
        ) {
          await entry.runtime.setThoughtLevel(options.defaultThoughtLevel).catch(() => {});
        }
      }

      entry.settled = true;

      if (
        !entry.claimed &&
        (gen !== this.standbyGeneration || this.projectStandbys.get(slotKey) !== entry)
      ) {
        await this.disposeProjectStandbyEntry(entry);
      }
    })().catch(async () => {
      entry.settled = true;
      if (this.projectStandbys.get(slotKey) === entry) {
        this.projectStandbys.delete(slotKey);
      }
      if (!entry.claimed) {
        entry.onRelease?.(entry.prewarmSessionId);
        await entry.runtime.stop().catch(() => {});
      }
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
    const slotKey = this.makeProjectSlotKey(standbyKey, projectKey);
    const entry = this.projectStandbys.get(slotKey);
    if (!entry) {
      return null;
    }
    entry.claimed = true;
    this.projectStandbys.delete(slotKey);
    return entry;
  }

  async ensureStarted(options: AcpEnsureStartedOptions): Promise<{
    runtime: AcpSessionRuntime;
    started?: AcpSessionStartResult;
    fromStandby?: boolean;
    fromProjectStandby?: boolean;
  }> {
    const slotId = options.runtimeSlotId?.trim() || options.sessionId;
    const inFlight = this.startingBySession.get(slotId);
    if (inFlight) {
      return await inFlight;
    }

    const startPromise = this.ensureStartedInternal(options, slotId).finally(() => {
      if (this.startingBySession.get(slotId) === startPromise) {
        this.startingBySession.delete(slotId);
      }
    });
    this.startingBySession.set(slotId, startPromise);
    return await startPromise;
  }

  private async ensureStartedInternal(
    options: AcpEnsureStartedOptions,
    slotId: string,
  ): Promise<{
    runtime: AcpSessionRuntime;
    started?: AcpSessionStartResult;
    fromStandby?: boolean;
    fromProjectStandby?: boolean;
  }> {
    const requestedHostKey = computeHostKey(options);
    const existing = this.runtimes.get(slotId);
    const existingHostKey = this.runtimeHostKeys.get(slotId);
    if (existing?.isRunning && existingHostKey === requestedHostKey) {
      this.lastUsedAt.set(slotId, Date.now());
      return { runtime: existing, fromStandby: false };
    }
    if (existing) {
      await existing.stop().catch(() => {});
      this.runtimes.delete(slotId);
      this.runtimeHostKeys.delete(slotId);
      this.runtimeBackendIds.delete(slotId);
      this.lastUsedAt.delete(slotId);
    }

    const effectiveBackendId = options.backendId?.trim() || "antigravity";
    const hasAdditionalDirs = Boolean(options.additionalDirs?.some((d) => d.trim().length > 0));
    const genericKey = computeHostKey({ ...options, additionalDirs: [] });

    // Level-2 fast path: claim pre-attached session on the shared host in ~0ms.
    if (!options.resumeAcpSessionId && options.projectStandbyKey) {
      const claimedProject = this.claimProjectStandbyEntry(genericKey, options.projectStandbyKey);
      if (claimedProject) {
        await claimedProject.readyPromise;
        if (claimedProject.runtime.isSessionAttached) {
          this.runtimes.set(slotId, claimedProject.runtime);
          this.runtimeHostKeys.set(slotId, requestedHostKey);
          this.runtimeBackendIds.set(slotId, effectiveBackendId);
          this.lastUsedAt.set(slotId, Date.now());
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
            this.runtimes.delete(slotId);
            this.runtimeHostKeys.delete(slotId);
            this.runtimeBackendIds.delete(slotId);
            this.lastUsedAt.delete(slotId);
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
      this.runtimes.set(slotId, runtime);
      this.runtimeHostKeys.set(slotId, requestedHostKey);
      this.runtimeBackendIds.set(slotId, effectiveBackendId);
      this.lastUsedAt.set(slotId, Date.now());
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
        this.runtimes.delete(slotId);
        this.runtimeHostKeys.delete(slotId);
        this.runtimeBackendIds.delete(slotId);
        this.lastUsedAt.delete(slotId);
        await runtime.stop().catch(() => {});
        throw err;
      }
    }

    // Dedicated fallback for legacy `agy` binaries that lack `additionalDirectories` capability
    const runtime = new AcpSessionRuntime(options);
    this.runtimes.set(slotId, runtime);
    this.runtimeHostKeys.set(slotId, requestedHostKey);
    this.runtimeBackendIds.set(slotId, effectiveBackendId);
    this.lastUsedAt.set(slotId, Date.now());
    try {
      const started = await runtime.start();
      return { runtime, started, fromStandby: false };
    } catch (err) {
      this.runtimes.delete(slotId);
      this.runtimeHostKeys.delete(slotId);
      this.runtimeBackendIds.delete(slotId);
      this.lastUsedAt.delete(slotId);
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
    this.runtimeHostKeys.delete(sessionId);
    this.runtimeBackendIds.delete(sessionId);
    if (runtime) {
      this.runtimes.delete(sessionId);
      await runtime.stop().catch(() => {});
    }
    await this.cleanupRetiredHostsIfIdle();
  }

  async closeSessionSlotsByPrefix(prefix: string): Promise<void> {
    if (!prefix) return;
    const matchingKeys: string[] = [];
    for (const key of this.runtimes.keys()) {
      if (key.startsWith(prefix)) {
        matchingKeys.push(key);
      }
    }
    for (const [key, pending] of this.startingBySession.entries()) {
      if (key.startsWith(prefix)) {
        await pending.catch(() => {});
        if (!matchingKeys.includes(key) && this.runtimes.has(key)) {
          matchingKeys.push(key);
        }
      }
    }
    await Promise.allSettled(matchingKeys.map((key) => this.closeSession(key)));
  }

  /**
   * Stops and removes only runtimes and shared hosts belonging to `backendId`,
   * leaving all other ProviderInstance runtimes and active sessions untouched.
   * When `options.isBusy` is provided, busy session slots are preserved until their
   * active turn finishes (notifying `options.onDeferred`) and matching shared hosts
   * are retired rather than force-stopped while still referenced.
   */
  async closeBackendRuntimes(
    backendId: string,
    options?: {
      isBusy?: (slotId: string) => boolean;
      onDeferred?: (slotId: string) => void;
    },
  ): Promise<void> {
    const targetId = backendId.trim();
    if (!targetId) return;

    const preserveBusy = typeof options?.isBusy === "function";
    const matchingHostKeys = new Set<string>();
    const hostsToStop: AcpProcessHost[] = [];
    for (const [key, entry] of this.sharedHosts.entries()) {
      if (entry.backendId === targetId) {
        matchingHostKeys.add(key);
        this.sharedHosts.delete(key);
        if (preserveBusy) {
          entry.retired = true;
          this.retiredHosts.add(entry.host);
        } else {
          hostsToStop.push(entry.host);
        }
      }
    }

    // Dispose only project standbys belonging to targetId (never clobber other backends' sharedHosts)
    const standbysToDispose: ProjectStandbyEntry[] = [];
    for (const [slotKey, entry] of this.projectStandbys.entries()) {
      if (entry.backendId === targetId) {
        this.projectStandbys.delete(slotKey);
        standbysToDispose.push(entry);
      }
    }

    const matchingSlotIds = new Set<string>();
    for (const [slotId, bId] of this.runtimeBackendIds.entries()) {
      if (bId === targetId) {
        matchingSlotIds.add(slotId);
      }
    }
    for (const [slotId, hostKey] of this.runtimeHostKeys.entries()) {
      if (matchingHostKeys.has(hostKey) || slotId.endsWith(`::orch::${targetId}`)) {
        matchingSlotIds.add(slotId);
      }
    }
    for (const slotId of this.runtimes.keys()) {
      if (slotId.endsWith(`::orch::${targetId}`)) {
        matchingSlotIds.add(slotId);
      }
    }

    const slotsToClose: string[] = [];
    for (const slotId of matchingSlotIds) {
      if (preserveBusy && (options.isBusy?.(slotId) || this.runtimes.get(slotId)?.isTurnActive)) {
        options.onDeferred?.(slotId);
      } else {
        slotsToClose.push(slotId);
      }
    }

    await Promise.allSettled([
      ...standbysToDispose.map((entry) => this.disposeProjectStandbyEntry(entry)),
      ...slotsToClose.map((slotId) => this.closeSession(slotId)),
      ...hostsToStop.map((host) => host.stop()),
    ]);
    if (preserveBusy) {
      await this.cleanupRetiredHostsIfIdle();
    }
  }

  getAllManagedPids(): number[] {
    const pids = new Set<number>();
    for (const rt of this.runtimes.values()) {
      if (rt.hostPid && rt.hostPid > 0) pids.add(rt.hostPid);
    }
    for (const standby of this.projectStandbys.values()) {
      if (standby.runtime.hostPid && standby.runtime.hostPid > 0) {
        pids.add(standby.runtime.hostPid);
      }
    }
    for (const entry of this.sharedHosts.values()) {
      if (entry.host.pid && entry.host.pid > 0) pids.add(entry.host.pid);
    }
    for (const host of this.retiredHosts) {
      if (host.pid && host.pid > 0) pids.add(host.pid);
    }
    return [...pids];
  }

  async stopAll(): Promise<void> {
    this.standbyGeneration++;
    const prevProjects = [...this.projectStandbys.values()];
    this.projectStandbys.clear();
    for (const prevProject of prevProjects) {
      prevProject.onRelease?.(prevProject.prewarmSessionId);
    }

    const activeRuntimes = [...this.runtimes.values(), ...prevProjects.map((p) => p.runtime)];
    this.runtimes.clear();
    this.runtimeHostKeys.clear();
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
