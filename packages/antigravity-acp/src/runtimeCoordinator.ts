import { EventEmitter } from "node:events";
import type {
  AcpAuthMethod,
  AgentBackendConfig,
  BackendAuthState,
  BackendNativeSessionCaps,
  ModelOption,
  SlashCommand,
} from "@agy-desktop/shared";

export const ACP_PROBE_SUCCESS_TTL_MS = 15 * 60_000;
export const ACP_PROBE_PROVISIONAL_TTL_MS = 30_000;

export interface AcpEnrichmentEntry {
  fingerprint: string;
  revision: number;
  models: ModelOption[];
  commands: SlashCommand[];
  currentModelId: string | null;
  currentThoughtLevel: string | null;
  authState: BackendAuthState;
  authMethods: AcpAuthMethod[];
  canLogout: boolean;
  nativeSessions?: BackendNativeSessionCaps;
  agentVersion: string | null;
  updatedAt: number;
  expiresAt: number;
}

/**
 * Computes a deterministic runtime fingerprint containing ONLY fields that affect
 * subprocess spawning, authentication, isolation, or capabilities.
 * Presentation/UI preference fields (`label`, `accentColor`, `favoriteModels`,
 * `hiddenModels`, `customModels`, `configured`) are intentionally excluded so editing
 * them never invalidates active runtimes or enrichment caches.
 */
export function computeBackendRuntimeFingerprint(config: AgentBackendConfig): string {
  const sortedEnv = Object.entries(config.env ?? {})
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify({
    kind: config.kind,
    enabled: config.enabled ?? true,
    command: config.command?.trim() || null,
    args: config.args ?? [],
    env: sortedEnv,
    source: config.source ?? null,
    registryAgentId: config.registryAgentId?.trim() || null,
    distribution: config.distribution ?? null,
    authMethodId: config.authMethodId?.trim() || null,
    isolationMode: config.isolationMode ?? "inherit",
    shadowHomeDir: config.shadowHomeDir?.trim() || null,
    mirrorSharedConfig: config.mirrorSharedConfig ?? true,
  });
}

export function hasBackendRuntimeConfigChanged(
  prev: AgentBackendConfig | undefined,
  next: AgentBackendConfig,
): boolean {
  if (!prev) return true;
  return computeBackendRuntimeFingerprint(prev) !== computeBackendRuntimeFingerprint(next);
}

/**
 * Coordinates foreground session startups against background capability/model probes
 * per ProviderInstance ID, plus TTL-backed enrichment caching and optimistic revision guards.
 */
export class AcpRuntimeCoordinator {
  private readonly activeForegroundCounts = new Map<string, number>();
  private readonly probeControllers = new Map<string, Set<AbortController>>();
  private readonly enrichmentCache = new Map<string, AcpEnrichmentEntry>();
  private readonly revisions = new Map<string, number>();
  private readonly events = new EventEmitter();

  isForegroundActive(instanceId: string): boolean {
    return (this.activeForegroundCounts.get(instanceId) ?? 0) > 0;
  }

  getRevision(instanceId: string): number {
    return this.revisions.get(instanceId) ?? 0;
  }

  bumpRevision(instanceId: string): number {
    const next = this.getRevision(instanceId) + 1;
    this.revisions.set(instanceId, next);
    return next;
  }

  /**
   * Runs a foreground session startup task, immediately aborting any active
   * background probe for `instanceId` so probes never contend with user turns.
   */
  async withForegroundStartup<T>(instanceId: string, task: () => Promise<T>): Promise<T> {
    const nextCount = (this.activeForegroundCounts.get(instanceId) ?? 0) + 1;
    this.activeForegroundCounts.set(instanceId, nextCount);
    this.abortBackgroundProbes(instanceId);
    this.events.emit("foreground-start", instanceId);
    try {
      return await task();
    } finally {
      const remaining = (this.activeForegroundCounts.get(instanceId) ?? 1) - 1;
      if (remaining <= 0) {
        this.activeForegroundCounts.delete(instanceId);
      } else {
        this.activeForegroundCounts.set(instanceId, remaining);
      }
    }
  }

  /**
   * Runs a background probe if no foreground startup is active for `instanceId`.
   * Returns `null` immediately if preempted before or during execution.
   */
  async runBackgroundProbe<T>(
    instanceId: string,
    task: (signal: AbortSignal) => Promise<T>,
  ): Promise<T | null> {
    if (this.isForegroundActive(instanceId)) {
      return null;
    }
    const controller = new AbortController();
    let set = this.probeControllers.get(instanceId);
    if (!set) {
      set = new Set();
      this.probeControllers.set(instanceId, set);
    }
    set.add(controller);

    const onForegroundStart = (startedId: string) => {
      if (startedId === instanceId && !controller.signal.aborted) {
        controller.abort();
      }
    };
    this.events.on("foreground-start", onForegroundStart);

    try {
      if (this.isForegroundActive(instanceId) || controller.signal.aborted) {
        return null;
      }
      const abortPromise = new Promise<never>((_, reject) => {
        const onAbort = () => reject(new Error("ACP_PROBE_PREEMPTED"));
        if (controller.signal.aborted) {
          onAbort();
        } else {
          controller.signal.addEventListener("abort", onAbort, { once: true });
        }
      });
      abortPromise.catch(() => {});
      const taskPromise = Promise.resolve().then(() => task(controller.signal));
      taskPromise.catch(() => {});
      const result = await Promise.race([taskPromise, abortPromise]);
      if (controller.signal.aborted) {
        return null;
      }
      return result;
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof Error && err.message === "ACP_PROBE_PREEMPTED")
      ) {
        return null;
      }
      throw err;
    } finally {
      this.events.off("foreground-start", onForegroundStart);
      set.delete(controller);
      if (set.size === 0) {
        this.probeControllers.delete(instanceId);
      }
    }
  }

  private abortBackgroundProbes(instanceId: string): void {
    const set = this.probeControllers.get(instanceId);
    if (!set) return;
    for (const controller of set) {
      if (!controller.signal.aborted) {
        controller.abort();
      }
    }
  }

  getCachedEnrichment(
    instanceId: string,
    config: AgentBackendConfig,
    now = Date.now(),
  ): AcpEnrichmentEntry | null {
    const entry = this.enrichmentCache.get(instanceId);
    if (!entry) return null;
    const fp = computeBackendRuntimeFingerprint(config);
    if (entry.fingerprint !== fp) {
      return null;
    }
    if (entry.expiresAt <= now) {
      this.enrichmentCache.delete(instanceId);
      return null;
    }
    return entry;
  }

  setCachedEnrichment(
    instanceId: string,
    config: AgentBackendConfig,
    payload: Omit<AcpEnrichmentEntry, "fingerprint" | "updatedAt" | "expiresAt" | "revision">,
    expectedRevision?: number,
    now = Date.now(),
  ): AcpEnrichmentEntry | null {
    const currentRev = this.getRevision(instanceId);
    if (expectedRevision !== undefined && expectedRevision !== currentRev) {
      return null;
    }
    const ttl = payload.models.length > 1 ? ACP_PROBE_SUCCESS_TTL_MS : ACP_PROBE_PROVISIONAL_TTL_MS;
    const entry: AcpEnrichmentEntry = {
      ...payload,
      fingerprint: computeBackendRuntimeFingerprint(config),
      revision: currentRev,
      updatedAt: now,
      expiresAt: now + ttl,
    };
    this.enrichmentCache.set(instanceId, entry);
    return entry;
  }

  invalidateInstance(instanceId: string): void {
    this.enrichmentCache.delete(instanceId);
    this.bumpRevision(instanceId);
    this.abortBackgroundProbes(instanceId);
  }

  clear(): void {
    this.enrichmentCache.clear();
    for (const id of this.probeControllers.keys()) {
      this.abortBackgroundProbes(id);
    }
  }
}
