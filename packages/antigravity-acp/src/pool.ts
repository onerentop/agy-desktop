import {
  AcpSessionRuntime,
  type AcpSessionRuntimeOptions,
  type AcpSessionStartResult,
} from "./session.ts";

export class AcpSessionPool {
  private readonly runtimes = new Map<string, AcpSessionRuntime>();

  get(sessionId: string): AcpSessionRuntime | undefined {
    return this.runtimes.get(sessionId);
  }

  listSessionIds(): string[] {
    return [...this.runtimes.keys()];
  }

  async ensureStarted(
    options: AcpSessionRuntimeOptions,
  ): Promise<{ runtime: AcpSessionRuntime; started?: AcpSessionStartResult }> {
    const existing = this.runtimes.get(options.sessionId);
    if (existing?.isRunning) {
      return { runtime: existing };
    }
    if (existing) {
      await existing.stop();
      this.runtimes.delete(options.sessionId);
    }

    const runtime = new AcpSessionRuntime(options);
    this.runtimes.set(options.sessionId, runtime);
    try {
      const started = await runtime.start();
      return { runtime, started };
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
    const all = [...this.runtimes.values()];
    this.runtimes.clear();
    await Promise.allSettled(all.map((rt) => rt.stop()));
  }
}
