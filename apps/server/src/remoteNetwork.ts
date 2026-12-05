import { type ChildProcess, execFile, spawn } from "node:child_process";
import os from "node:os";
import type { RemoteAccessEndpoint, RemoteTunnelState, TailscaleStatus } from "@agy-desktop/shared";

export interface ClassifiedNetworkAddresses {
  lanIps: string[];
  tailscaleIps: string[];
  otherIps: string[];
}

export interface CloudflaredProbeResult {
  available: boolean;
  version?: string;
}

const TAILSCALE_CACHE_TTL_MS = 30_000;
const TAILSCALE_CMD_TIMEOUT_MS = 1_500;
const CLOUDFLARED_PROBE_TIMEOUT_MS = 2_000;
const CLOUDFLARED_START_TIMEOUT_MS = 20_000;
const TRY_CLOUDFLARE_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

const VIRTUAL_INTERFACE_NAME_RE =
  /(?:vmware|vmnet|vethernet|hyper-?v|default\s*switch|\bwsl\b|virtualbox|vboxnet|docker|podman|virbr|\bveth\b|^br-|cni\d*|mihomo|clash|sing-?box|flclash|metacube|wintun|v2ray|xray|nekoray|parallels|npcap|loopback|teredo|isatap|bluetooth|蓝牙)/i;

/**
 * Checks whether an IPv4 address belongs to RFC1918 private LAN space:
 * 10.0.0.0/8, 172.16.0.0/12, or 192.168.0.0/16.
 */
export function isLanIpv4(addr: string): boolean {
  if (addr.startsWith("192.168.") || addr.startsWith("10.")) {
    return true;
  }
  return /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr);
}

/**
 * Checks whether an IPv4 address belongs to Tailscale's CGNAT range:
 * 100.64.0.0/10 (100.64.0.0 - 100.127.255.255).
 */
export function isTailscaleIpv4(addr: string): boolean {
  const match = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (!match) return false;
  const second = Number.parseInt(match[1] ?? "", 10);
  const third = Number.parseInt(match[2] ?? "", 10);
  const fourth = Number.parseInt(match[3] ?? "", 10);
  return second >= 64 && second <= 127 && third <= 255 && fourth <= 255;
}

/**
 * Checks whether an IPv4 address belongs to RFC2544 benchmark space (198.18.0.0/15),
 * widely used by Clash / Mihomo / sing-box TUN Fake-IP adapters and never reachable from LAN peers.
 */
export function isFakeIpOrBenchmarkIpv4(addr: string): boolean {
  return /^198\.(18|19)\./.test(addr);
}

/**
 * Identifies virtual / container / proxy-TUN network adapter names whose local subnets
 * (e.g., VMware VMnet, Hyper-V vEthernet, WSL, Docker, VirtualBox, Mihomo/Clash) are
 * host-only and unreachable from phones on the physical Wi-Fi/LAN.
 */
export function isVirtualInterfaceName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  return VIRTUAL_INTERFACE_NAME_RE.test(trimmed);
}

export function classifyNetworkAddresses(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): ClassifiedNetworkAddresses {
  const lanIps: string[] = [];
  const tailscaleIps: string[] = [];
  const otherIps: string[] = [];

  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    const isVirtualIface = isVirtualInterfaceName(ifaceName);
    for (const info of entries) {
      if (info.family !== "IPv4" || info.internal) continue;
      const addr = info.address.trim();
      if (!addr || addr.startsWith("169.254.")) continue;
      if (isTailscaleIpv4(addr)) {
        tailscaleIps.push(addr);
        continue;
      }
      if (isVirtualIface || isFakeIpOrBenchmarkIpv4(addr)) {
        continue;
      }
      if (isLanIpv4(addr)) {
        lanIps.push(addr);
      } else {
        otherIps.push(addr);
      }
    }
  }

  return {
    lanIps: Array.from(new Set(lanIps)),
    tailscaleIps: Array.from(new Set(tailscaleIps)),
    otherIps: Array.from(new Set(otherIps)),
  };
}

export function listLanIpv4Addresses(
  interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>,
): string[] {
  const { lanIps, tailscaleIps, otherIps } = classifyNetworkAddresses(interfaces);
  const combined = Array.from(new Set([...lanIps, ...otherIps, ...tailscaleIps]));
  if (combined.length === 0) {
    combined.push("127.0.0.1");
  }
  return combined;
}

function runExecFileText(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 512 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
  });
}

let cachedTailscale: { status: TailscaleStatus; fetchedAt: number } | null = null;

export function clearTailscaleCache(): void {
  cachedTailscale = null;
}

export async function detectTailscaleInfo(options?: {
  force?: boolean;
  interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  execText?: (cmd: string, args: string[], timeoutMs: number) => Promise<{ stdout: string }>;
}): Promise<TailscaleStatus> {
  const now = Date.now();
  if (
    !options?.force &&
    cachedTailscale &&
    now - cachedTailscale.fetchedAt < TAILSCALE_CACHE_TTL_MS
  ) {
    return cachedTailscale.status;
  }

  const { tailscaleIps } = classifyNetworkAddresses(options?.interfaces);
  const fallbackIp = tailscaleIps[0] ?? null;
  const execFn = options?.execText ?? runExecFileText;

  try {
    const { stdout } = await execFn("tailscale", ["status", "--json"], TAILSCALE_CMD_TIMEOUT_MS);
    const parsed = JSON.parse(stdout) as {
      BackendState?: unknown;
      Self?: {
        DNSName?: unknown;
        TailscaleIPs?: unknown;
      };
    };
    const dnsRaw = typeof parsed.Self?.DNSName === "string" ? parsed.Self.DNSName.trim() : "";
    const magicDnsName = dnsRaw ? dnsRaw.replace(/\.+$/, "") : null;
    const cliIps = Array.isArray(parsed.Self?.TailscaleIPs)
      ? parsed.Self.TailscaleIPs.filter(
          (item): item is string => typeof item === "string" && isTailscaleIpv4(item),
        )
      : [];
    const ip = cliIps[0] ?? fallbackIp;
    const connected =
      parsed.BackendState === "Running" || (Boolean(ip) && parsed.BackendState !== "Stopped");

    const status: TailscaleStatus = {
      installed: true,
      connected,
      ip,
      magicDnsName: connected ? magicDnsName : null,
    };
    if (!options?.interfaces && !options?.execText) {
      cachedTailscale = { status, fetchedAt: now };
    }
    return status;
  } catch {
    const status: TailscaleStatus = {
      installed: false,
      connected: Boolean(fallbackIp),
      ip: fallbackIp,
      magicDnsName: null,
    };
    if (!options?.interfaces && !options?.execText) {
      cachedTailscale = { status, fetchedAt: now };
    }
    return status;
  }
}

export function buildRemoteAccessEndpoints(params: {
  port: number;
  classified: ClassifiedNetworkAddresses;
  tailscale: TailscaleStatus;
  tunnel: RemoteTunnelState;
}): RemoteAccessEndpoint[] {
  const endpoints: RemoteAccessEndpoint[] = [];
  const seen = new Set<string>();

  const pushEndpoint = (ep: RemoteAccessEndpoint) => {
    if (seen.has(ep.url)) return;
    seen.add(ep.url);
    endpoints.push(ep);
  };

  for (const ip of params.classified.lanIps) {
    pushEndpoint({
      kind: "lan",
      label: `LAN (${ip})`,
      url: `http://${ip}:${params.port}`,
      secure: false,
    });
  }

  for (const ip of params.classified.otherIps) {
    pushEndpoint({
      kind: "lan",
      label: `LAN (${ip})`,
      url: `http://${ip}:${params.port}`,
      secure: false,
    });
  }

  if (params.tailscale.connected && params.tailscale.magicDnsName) {
    pushEndpoint({
      kind: "tailscale",
      label: `Tailscale (${params.tailscale.magicDnsName})`,
      url: `http://${params.tailscale.magicDnsName}:${params.port}`,
      secure: true,
    });
  }

  const tsIps = Array.from(
    new Set([
      ...(params.tailscale.ip ? [params.tailscale.ip] : []),
      ...params.classified.tailscaleIps,
    ]),
  );
  for (const ip of tsIps) {
    pushEndpoint({
      kind: "tailscale",
      label: `Tailscale (${ip})`,
      url: `http://${ip}:${params.port}`,
      secure: true,
    });
  }

  if (params.tunnel.status === "running" && params.tunnel.publicUrl) {
    pushEndpoint({
      kind: "tunnel",
      label: "Cloudflare Tunnel",
      url: params.tunnel.publicUrl,
      secure: true,
    });
  }

  if (endpoints.length === 0) {
    pushEndpoint({
      kind: "lan",
      label: "Localhost (127.0.0.1)",
      url: `http://127.0.0.1:${params.port}`,
      secure: false,
    });
  }

  return endpoints;
}

export function extractTryCloudflareUrl(text: string): string | null {
  const match = TRY_CLOUDFLARE_URL_RE.exec(text);
  return match ? match[0].toLowerCase() : null;
}

export interface CloudflareTunnelControllerOptions {
  binary?: string;
  startTimeoutMs?: number;
  probeFn?: () => Promise<CloudflaredProbeResult>;
  spawnFn?: (
    command: string,
    args: string[],
    options: { windowsHide: boolean; stdio: ["ignore", "pipe", "pipe"] },
  ) => ChildProcess;
  onStateChange?: (state: RemoteTunnelState) => void;
}

export class CloudflareTunnelController {
  private readonly binary: string;
  private readonly startTimeoutMs: number;
  private readonly probeFn: () => Promise<CloudflaredProbeResult>;
  private readonly spawnFn: NonNullable<CloudflareTunnelControllerOptions["spawnFn"]>;
  private readonly onStateChange?: (state: RemoteTunnelState) => void;

  private proc: ChildProcess | null = null;
  private activePort: number | null = null;
  private probed = false;
  private opGeneration = 0;
  private activeStartAbort: (() => void) | null = null;
  private state: RemoteTunnelState = {
    provider: "cloudflare",
    available: false,
    status: "stopped",
    publicUrl: null,
    error: null,
  };

  constructor(options: CloudflareTunnelControllerOptions = {}) {
    this.binary = options.binary ?? "cloudflared";
    this.startTimeoutMs = options.startTimeoutMs ?? CLOUDFLARED_START_TIMEOUT_MS;
    this.probeFn = options.probeFn ?? (() => this.defaultProbe());
    this.spawnFn =
      options.spawnFn ??
      ((command, args, opts) =>
        spawn(command, args, {
          windowsHide: opts.windowsHide,
          stdio: opts.stdio,
        }));
    this.onStateChange = options.onStateChange;
  }

  private async defaultProbe(): Promise<CloudflaredProbeResult> {
    try {
      const { stdout, stderr } = await runExecFileText(
        this.binary,
        ["--version"],
        CLOUDFLARED_PROBE_TIMEOUT_MS,
      );
      const combined = `${stdout}\n${stderr}`.trim();
      const verMatch = /version\s+([^\s]+)/i.exec(combined);
      return {
        available: true,
        version: verMatch?.[1] ?? (combined.split(/\r?\n/)[0]?.slice(0, 48) || undefined),
      };
    } catch {
      return { available: false };
    }
  }

  getState(): RemoteTunnelState {
    return { ...this.state };
  }

  getPublicHostname(): string | null {
    if (this.state.status !== "running" || !this.state.publicUrl) return null;
    try {
      return new URL(this.state.publicUrl).hostname.toLowerCase();
    } catch {
      return null;
    }
  }

  private setState(next: RemoteTunnelState): void {
    this.state = next;
    this.onStateChange?.(this.getState());
  }

  async detectCloudflared(force = false): Promise<CloudflaredProbeResult> {
    if (this.probed && !force && this.state.status !== "unavailable") {
      return { available: this.state.available };
    }
    const result = await this.probeFn();
    this.probed = true;
    if (!result.available) {
      if (this.state.status !== "running") {
        this.setState({
          provider: "cloudflare",
          available: false,
          status: "unavailable",
          publicUrl: null,
          error: "cloudflared CLI not detected in PATH",
        });
      }
    } else if (this.state.status === "unavailable" || !this.state.available) {
      this.setState({
        ...this.state,
        available: true,
        status: this.state.status === "unavailable" ? "stopped" : this.state.status,
        error: this.state.status === "unavailable" ? null : this.state.error,
      });
    }
    return result;
  }

  async start(localPort: number): Promise<RemoteTunnelState> {
    if (this.proc && this.state.status === "running" && this.activePort === localPort) {
      return this.getState();
    }
    if (this.proc || this.activeStartAbort) {
      await this.stop();
    }

    const gen = ++this.opGeneration;

    const probe = await this.detectCloudflared(true);
    if (gen !== this.opGeneration) {
      return this.getState();
    }
    if (!probe.available) {
      return this.getState();
    }

    this.setState({
      provider: "cloudflare",
      available: true,
      status: "starting",
      publicUrl: null,
      error: null,
    });

    const args = ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${localPort}`];
    let child: ChildProcess;
    try {
      child = this.spawnFn(this.binary, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      if (gen !== this.opGeneration) {
        return this.getState();
      }
      this.setState({
        provider: "cloudflare",
        available: false,
        status: "unavailable",
        publicUrl: null,
        error: err instanceof Error ? err.message : String(err),
      });
      return this.getState();
    }

    if (gen !== this.opGeneration) {
      void this.terminateProcessAndWait(child);
      return this.getState();
    }

    this.proc = child;
    this.activePort = localPort;

    return new Promise<RemoteTunnelState>((resolve) => {
      let settled = false;
      let outputBuffer = "";
      let lineRemainder = "";
      let lastStderrLine = "";
      let timeoutId: NodeJS.Timeout | undefined;

      const finish = (nextState: RemoteTunnelState, applyState = true) => {
        if (settled) return;
        settled = true;
        if (this.activeStartAbort === abortStart) {
          this.activeStartAbort = null;
        }
        if (timeoutId) clearTimeout(timeoutId);
        if (applyState) {
          this.setState(nextState);
        }
        resolve(this.getState());
      };

      const abortStart = () => {
        finish(this.getState(), false);
      };
      this.activeStartAbort = abortStart;

      const handleChunk = (chunk: Buffer | string) => {
        if (settled || gen !== this.opGeneration) return;
        const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
        outputBuffer = (outputBuffer + text).slice(-16_384);

        const combinedLines = (lineRemainder + text).split(/\r?\n/);
        lineRemainder = combinedLines.pop() ?? "";
        for (const rawLine of combinedLines) {
          const trimmed = rawLine.trim();
          if (trimmed) lastStderrLine = trimmed;
        }
        if (lineRemainder.trim()) {
          lastStderrLine = lineRemainder.trim();
        }

        const matchedUrl = extractTryCloudflareUrl(outputBuffer);
        if (matchedUrl) {
          finish({
            provider: "cloudflare",
            available: true,
            status: "running",
            publicUrl: matchedUrl,
            error: null,
          });
        }
      };

      timeoutId = setTimeout(() => {
        if (settled || gen !== this.opGeneration) return;
        void this.terminateProcessAndWait(child);
        if (this.proc === child) {
          this.proc = null;
          this.activePort = null;
        }
        finish({
          provider: "cloudflare",
          available: true,
          status: "error",
          publicUrl: null,
          error: lastStderrLine || "Timed out waiting for Cloudflare Quick Tunnel URL",
        });
      }, this.startTimeoutMs);
      timeoutId.unref?.();

      child.stderr?.on("data", handleChunk);
      child.stdout?.on("data", handleChunk);

      child.once("error", (err) => {
        if (this.proc === child) {
          this.proc = null;
          this.activePort = null;
        }
        if (gen !== this.opGeneration) {
          finish(this.getState(), false);
          return;
        }
        const isNotFound = (err as NodeJS.ErrnoException).code === "ENOENT";
        finish({
          provider: "cloudflare",
          available: !isNotFound,
          status: isNotFound ? "unavailable" : "error",
          publicUrl: null,
          error: err.message,
        });
      });

      child.once("exit", (code, signal) => {
        if (this.proc === child) {
          this.proc = null;
          this.activePort = null;
        }
        if (gen !== this.opGeneration) {
          finish(this.getState(), false);
          return;
        }
        if (!settled) {
          finish({
            provider: "cloudflare",
            available: true,
            status: "error",
            publicUrl: null,
            error:
              lastStderrLine || `cloudflared exited unexpectedly (${signal ?? code ?? "unknown"})`,
          });
        } else if (this.state.status === "running") {
          this.setState({
            provider: "cloudflare",
            available: true,
            status: "stopped",
            publicUrl: null,
            error: null,
          });
        }
      });
    });
  }

  private terminateProcessAndWait(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      let done = false;
      let forceTimer: NodeJS.Timeout | undefined;
      let waitTimer: NodeJS.Timeout | undefined;
      const finish = () => {
        if (done) return;
        done = true;
        if (forceTimer) clearTimeout(forceTimer);
        if (waitTimer) clearTimeout(waitTimer);
        resolve();
      };

      child.once("exit", finish);
      child.once("error", finish);

      // On Windows, kill the whole process tree if a real OS PID is available so shims/children do not leak
      if (process.platform === "win32" && typeof child.pid === "number" && child.pid > 0) {
        execFile(
          "taskkill",
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, timeout: 1_500 },
          () => {
            // Ignore taskkill errors (process may already have exited)
          },
        );
      }

      try {
        if (!child.killed) {
          child.kill("SIGTERM");
        }
      } catch {
        // Ignore already exited processes
      }

      if (done) return;

      forceTimer = setTimeout(() => {
        try {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill("SIGKILL");
          }
        } catch {
          // Ignore
        }
      }, 1_000);
      forceTimer.unref?.();

      waitTimer = setTimeout(finish, 1_800);
      waitTimer.unref?.();
    });
  }

  async stop(): Promise<RemoteTunnelState> {
    this.opGeneration += 1;
    const abortStart = this.activeStartAbort;
    this.activeStartAbort = null;
    const child = this.proc;
    this.proc = null;
    this.activePort = null;

    const nextStatus = this.probed && !this.state.available ? "unavailable" : "stopped";
    this.setState({
      provider: "cloudflare",
      available: this.state.available,
      status: nextStatus,
      publicUrl: null,
      error: nextStatus === "unavailable" ? this.state.error : null,
    });

    if (abortStart) {
      abortStart();
    }
    if (child) {
      await this.terminateProcessAndWait(child);
    }
    return this.getState();
  }
}
