import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { HostRpcMethod, HostRpcMethods, RpcResponse } from "@agy-desktop/shared";

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

export interface HostClientOptions {
  dbPath: string;
  binaryPath?: string;
  onStderr?: (text: string) => void;
  onRespawn?: () => void;
}

export class RustHostClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private readonly dbPath: string;
  private readonly binaryPath: string;
  private readonly onStderr?: (text: string) => void;
  private onRespawn?: () => void;
  private hasStartedOnce = false;
  private stopping = false;

  constructor(options: HostClientOptions) {
    this.dbPath = options.dbPath;
    this.binaryPath = options.binaryPath ?? RustHostClient.resolveBinaryPath();
    this.onStderr = options.onStderr;
    this.onRespawn = options.onRespawn;
  }

  setOnRespawn(handler: (() => void) | undefined): void {
    this.onRespawn = handler;
  }

  static resolveBinaryPath(): string {
    const exeName =
      process.platform === "win32" ? "agy-desktop-host-core.exe" : "agy-desktop-host-core";
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    const explicit = [
      process.env.AGY_HOST_CORE_BIN,
      resourcesPath ? path.resolve(resourcesPath, "bin", exeName) : undefined,
    ].filter((value): value is string => Boolean(value));

    for (const candidate of explicit) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    // In development, both target/release and target/debug may exist; pick whichever was built most recently
    // so `pnpm run build:host` (debug) is never silently shadowed by a stale release binary.
    const devCandidates = [
      path.resolve(process.cwd(), "target", "release", exeName),
      path.resolve(process.cwd(), "target", "debug", exeName),
      path.resolve(process.cwd(), "..", "..", "target", "release", exeName),
      path.resolve(process.cwd(), "..", "..", "target", "debug", exeName),
    ];

    let newestPath: string | null = null;
    let newestMtime = -1;
    for (const candidate of devCandidates) {
      try {
        const st = fs.statSync(candidate);
        if (st.isFile() && st.mtimeMs > newestMtime) {
          newestMtime = st.mtimeMs;
          newestPath = candidate;
        }
      } catch {
        // Ignore missing candidates
      }
    }
    if (newestPath) {
      return newestPath;
    }
    return path.resolve(process.cwd(), "..", "..", "target", "debug", exeName);
  }

  start(): void {
    if (this.child) return;
    if (!fs.existsSync(this.binaryPath)) {
      throw new Error(
        `Rust host-core binary not found at ${this.binaryPath}. Run 'pnpm run build:host' first.`,
      );
    }

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.stopping = false;

    const isRespawn = this.hasStartedOnce;
    this.hasStartedOnce = true;

    const child = spawn(this.binaryPath, ["--db", this.dbPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;

    const rejectAllPending = (err: Error) => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(err);
      }
      this.pending.clear();
    };

    child.on("error", (err) => {
      if (this.child === child) {
        this.child = null;
      }
      const wrapped = new Error(`host-core failed to spawn: ${err.message}`);
      rejectAllPending(wrapped);
      if (!this.stopping) {
        console.error(wrapped.message);
      }
    });

    const rl = readline.createInterface({
      input: child.stdout,
      crlfDelay: Number.POSITIVE_INFINITY,
    });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as RpcResponse;
        if (typeof msg.id !== "number") {
          if (msg.error) {
            console.error(`[host-core ${msg.error.code}] ${msg.error.message}`);
          }
          return;
        }
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`[host-core ${msg.error.code}] ${msg.error.message}`));
        } else {
          entry.resolve(msg.result);
        }
      } catch (err) {
        console.error("[host-core] failed to parse response:", err);
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      process.stderr.write(`[host-core] ${text}`);
      this.onStderr?.(text);
    });

    child.on("exit", (code, signal) => {
      if (this.child === child) {
        this.child = null;
      }
      const err = new Error(
        `host-core exited unexpectedly (code=${String(code)}, signal=${String(signal)})`,
      );
      rejectAllPending(err);
      if (!this.stopping) {
        console.error(err.message);
      }
    });

    if (isRespawn && !this.stopping) {
      queueMicrotask(() => {
        try {
          this.onRespawn?.();
        } catch {
          // best-effort post-respawn rehydration
        }
      });
    }
  }

  async call<M extends HostRpcMethod>(
    method: M,
    params: HostRpcMethods[M]["params"],
    timeoutMs = 15_000,
  ): Promise<HostRpcMethods[M]["result"]> {
    if (!this.child) {
      this.start();
    }
    const child = this.child;
    if (!child?.stdin.writable) {
      throw new Error("host-core stdin is not writable");
    }

    const id = this.nextId++;
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    });

    return await new Promise<HostRpcMethods[M]["result"]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`host-core RPC timeout (${timeoutMs}ms) for ${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      child.stdin.write(`${payload}\n`, "utf8", (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const child = this.child;
    if (!child) return;

    try {
      await this.call("host.shutdown", {}, 2_000);
    } catch {
      // Fall through to process termination
    }

    await new Promise<void>((resolve) => {
      const forceTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve();
      }, 1_500);
      child.once("exit", () => {
        clearTimeout(forceTimer);
        resolve();
      });
      try {
        child.stdin.end();
      } catch {
        // ignore
      }
    });
    this.child = null;
  }
}
