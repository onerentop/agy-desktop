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

interface StandbyEntry {
  key: string;
  runtime: AcpSessionRuntime;
  readyPromise: Promise<void>;
}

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
  const sortedDirs = [...(options.additionalDirs ?? [])].map((d) => d.trim()).filter(Boolean);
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
  private readonly runtimes = new Map<string, AcpSessionRuntime>();
  private standby: StandbyEntry | null = null;

  get(sessionId: string): AcpSessionRuntime | undefined {
    return this.runtimes.get(sessionId);
  }

  listSessionIds(): string[] {
    return [...this.runtimes.keys()];
  }

  hasWarmStandby(): boolean {
    return Boolean(this.standby?.runtime.isPrewarmed);
  }

  /**
   * Spawns and authenticates a standby `agy acp` process in the background so the next
   * new session attaches in ~35-70ms instead of waiting ~3.2s for cold spawn + OAuth handshake.
   */
  async prewarmStandby(options: AcpStandbyPrewarmOptions): Promise<void> {
    const key = computeStandbyKey(options);
    if (this.standby && this.standby.key === key && this.standby.runtime.isRunning) {
      return await this.standby.readyPromise;
    }

    await this.invalidateStandby();

    const runtime = new AcpSessionRuntime({
      ...options,
      sessionId: "",
      cwd: options.cwd ?? os.tmpdir(),
      callbacks: NOOP_CALLBACKS,
    });

    const entry: StandbyEntry = {
      key,
      runtime,
      readyPromise: Promise.resolve(),
    };

    entry.readyPromise = runtime.prewarm().catch(async () => {
      if (this.standby === entry) {
        this.standby = null;
      }
      await runtime.stop().catch(() => {});
    });

    this.standby = entry;
    await entry.readyPromise;
  }

  async invalidateStandby(): Promise<void> {
    const prev = this.standby;
    this.standby = null;
    if (prev) {
      await prev.runtime.stop().catch(() => {});
    }
  }

  async ensureStarted(options: AcpSessionRuntimeOptions): Promise<{
    runtime: AcpSessionRuntime;
    started?: AcpSessionStartResult;
    fromStandby?: boolean;
  }> {
    const existing = this.runtimes.get(options.sessionId);
    if (existing?.isRunning) {
      return { runtime: existing, fromStandby: false };
    }
    if (existing) {
      await existing.stop();
      this.runtimes.delete(options.sessionId);
    }

    const key = computeStandbyKey(options);
    const standby = this.standby;
    if (standby && standby.key === key) {
      // Claim atomically before awaiting so concurrent sessions never collide on one standby
      this.standby = null;
      await standby.readyPromise;
      if (standby.runtime.isRunning) {
        this.runtimes.set(options.sessionId, standby.runtime);
        try {
          const started = await standby.runtime.attachSession({
            sessionId: options.sessionId,
            cwd: options.cwd,
            mcpServers: options.mcpServers,
            resumeAcpSessionId: options.resumeAcpSessionId,
            callbacks: options.callbacks,
          });
          // Replenish standby in the background for the next new session
          if (!options.additionalDirs || options.additionalDirs.length === 0) {
            void this.prewarmStandby(options).catch(() => {});
          }
          return { runtime: standby.runtime, started, fromStandby: true };
        } catch (err) {
          this.runtimes.delete(options.sessionId);
          await standby.runtime.stop().catch(() => {});
          throw err;
        }
      }
      await standby.runtime.stop().catch(() => {});
    }

    const runtime = new AcpSessionRuntime(options);
    this.runtimes.set(options.sessionId, runtime);
    try {
      const started = await runtime.start();
      // Warm a standby for subsequent new sessions after a cold start
      if (!options.additionalDirs || options.additionalDirs.length === 0) {
        void this.prewarmStandby(options).catch(() => {});
      }
      return { runtime, started, fromStandby: false };
    } catch (err) {
      this.runtimes.delete(options.sessionId);
      await runtime.stop();
      throw err;
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    const runtime = this.runtimes.get(sessionId);
    if (!runtime) return;
    this.runtimes.delete(sessionId);
    await runtime.stop();
  }

  async stopAll(): Promise<void> {
    const standby = this.standby;
    this.standby = null;
    const all = [...this.runtimes.values()];
    this.runtimes.clear();
    if (standby) all.push(standby.runtime);
    await Promise.allSettled(all.map((rt) => rt.stop()));
  }
}
