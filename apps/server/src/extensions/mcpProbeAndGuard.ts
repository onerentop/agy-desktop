import { spawn } from "node:child_process";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import type { InstalledPlugin, McpServer, McpTestResult } from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import { canonicalizeJson, type McpRugPullGuard } from "../mcpRugPullGuard.ts";
import { killProcessTree } from "../processTree.ts";
import { hasUnsafeCmdMetachars, resolveWindowsExecutableFromPath } from "./pathSecurity.ts";

const MAX_MCP_PROBE_STDOUT_BYTES = 1024 * 1024;
const BLOCKED_MCP_ENV_KEYS = new Set(["comspec", "pathext"]);
const MCP_RUG_PULL_RECHECK_TTL_MS = 30_000;

export interface PinnedMcpProbeTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

export interface McpToolProbeItem {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpTestWithToolsResult extends McpTestResult {
  discoveredTools?: McpToolProbeItem[];
}

function isBlockedMcpIpv4Bytes(a: number, b: number, c: number, d: number): boolean {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true;
  return false;
}

function expandMcpIpv6ToWords(rawIp: string): number[] | null {
  const ip = rawIp.split("%")[0]?.toLowerCase() ?? "";
  if (!ip) return null;
  let working = ip;
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const octets = working
      .slice(lastColon + 1)
      .split(".")
      .map((n) => Number.parseInt(n, 10));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = working.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter((s) => s.length > 0) : [];
  const right =
    halves.length === 2 && halves[1] ? halves[1].split(":").filter((s) => s.length > 0) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const full = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (full.length !== 8) return null;
  const words: number[] = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    words.push(Number.parseInt(part, 16));
  }
  return words;
}

function isBlockedMcpIpAddress(rawIp: string): boolean {
  const cleaned =
    rawIp
      .trim()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    const parts = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4) return true;
    return isBlockedMcpIpv4Bytes(parts[0]!, parts[1]!, parts[2]!, parts[3]!);
  }
  if (ipVersion === 6) {
    const words = expandMcpIpv6ToWords(cleaned);
    if (!words) return true;
    if (words.slice(0, 6).every((w) => w === 0)) return true; // ::/96, ::, ::1
    if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
      const w6 = words[6]!;
      const w7 = words[7]!;
      return isBlockedMcpIpv4Bytes(w6 >> 8, w6 & 0xff, w7 >> 8, w7 & 0xff);
    }
    if (
      words[0] === 0x0064 &&
      words[1] === 0xff9b &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0 &&
      words[5] === 0
    ) {
      return true; // 64:ff9b::/96
    }
    const first = words[0]!;
    if ((first & 0xfe00) === 0xfc00) return true;
    if ((first & 0xffc0) === 0xfe80) return true;
    if ((first & 0xffc0) === 0xfec0) return true;
    if ((first & 0xff00) === 0xff00) return true;
    if (first === 0x2002) return true;
    if (first === 0x2001 && words[1] === 0x0000) return true;
    return false;
  }
  return true;
}

export async function assertSafeMcpProbeUrl(
  rawUrl: string,
  options?: { allowLocalhost?: boolean },
): Promise<PinnedMcpProbeTarget> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid server URL");
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(`Unsupported MCP URL protocol: ${parsedUrl.protocol}`);
  }
  if (parsedUrl.username || parsedUrl.password) {
    throw new Error("MCP URL must not include embedded credentials");
  }
  const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    throw new Error("MCP URL missing hostname");
  }
  const isExplicitLoopback =
    hostname === "127.0.0.1" || hostname === "::1" || hostname === "localhost";
  if (isExplicitLoopback) {
    if (!options?.allowLocalhost) {
      throw new Error("MCP probe target host is blocked (loopback/local host forbidden)");
    }
    const addr = hostname === "::1" ? "::1" : "127.0.0.1";
    return { url: parsedUrl, address: addr, family: addr === "::1" ? 6 : 4 };
  }
  if (hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("MCP probe target host is blocked (private/local host forbidden)");
  }
  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isBlockedMcpIpAddress(hostname)) {
      throw new Error("MCP probe URL targets a blocked private, loopback, or metadata IP");
    }
    return {
      url: parsedUrl,
      address: hostname,
      family: literalFamily === 6 ? 6 : 4,
    };
  }
  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error("MCP probe hostname did not resolve");
  }
  for (const rec of records) {
    if (isBlockedMcpIpAddress(rec.address)) {
      throw new Error("MCP probe URL resolved to a blocked private, loopback, or metadata IP");
    }
  }
  const pinned = records[0]!;
  return {
    url: parsedUrl,
    address: pinned.address,
    family: pinned.family === 6 ? 6 : 4,
  };
}

function executePinnedMcpHttpProbe(
  target: PinnedMcpProbeTarget,
  headers: Record<string, string>,
  timeoutMs = 4000,
): Promise<{ status: number; statusText: string }> {
  const isHttps = target.url.protocol === "https:";
  const cleanHost = target.url.hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishOk = (status: number, statusText: string) => {
      if (!settled) {
        settled = true;
        resolve({ status, statusText });
      }
    };
    const finishErr = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
    const commonOpts: http.RequestOptions = {
      protocol: target.url.protocol,
      hostname: target.url.hostname,
      port: target.url.port ? Number(target.url.port) : isHttps ? 443 : 80,
      path: `${target.url.pathname || "/"}${target.url.search || ""}`,
      method: "GET",
      headers: {
        ...headers,
        host: target.url.host,
      },
      timeout: timeoutMs,
      lookup: (_hostname, opts, callback) => {
        if (typeof opts === "object" && opts?.all) {
          callback(null, [{ address: target.address, family: target.family }]);
        } else {
          callback(null, target.address, target.family);
        }
      },
    };
    const onResponse = (res: http.IncomingMessage) => {
      res.resume();
      finishOk(res.statusCode ?? 0, res.statusMessage ?? "");
    };
    const req = isHttps
      ? https.request(
          {
            ...commonOpts,
            servername: net.isIP(cleanHost) === 0 ? target.url.hostname : undefined,
          },
          onResponse,
        )
      : http.request(commonOpts, onResponse);
    req.on("timeout", () => req.destroy(new Error("MCP HTTP probe timed out")));
    req.on("error", (err) => finishErr(err instanceof Error ? err : new Error(String(err))));
    req.end();
  });
}

export async function testMcpServer(
  server: McpServer,
  options?: { allowLocalhost?: boolean },
): Promise<McpTestWithToolsResult> {
  const startedAt = Date.now();
  if (server.transport === "http" || server.transport === "sse") {
    const url = server.url?.trim();
    if (!url) {
      return { ok: false, latencyMs: 0, message: "Missing server URL" };
    }
    try {
      const pinnedTarget = await assertSafeMcpProbeUrl(url, {
        allowLocalhost: options?.allowLocalhost === true,
      });
      const res = await executePinnedMcpHttpProbe(pinnedTarget, server.headers ?? {}, 4000);
      const latencyMs = Date.now() - startedAt;
      if (res.status >= 300 && res.status < 400) {
        return {
          ok: false,
          latencyMs,
          message: `MCP endpoint attempted redirect (HTTP ${res.status}), which is blocked for security`,
        };
      }
      // Streamable HTTP MCP endpoints often return 405 Method Not Allowed on GET probes;
      // treat 2xx and 405 as reachable, while 3xx/401/403/404/5xx fail clearly.
      if ((res.status >= 200 && res.status < 300) || res.status === 405) {
        return {
          ok: true,
          latencyMs,
          message: `HTTP ${res.status} ${res.statusText || "Reachable"}`,
        };
      }
      return {
        ok: false,
        latencyMs,
        message: `HTTP ${res.status} ${res.statusText || "Error"}`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // stdio transport test: spawn with short timeout and send JSON-RPC initialize + tools/list probe
  const command = server.command?.trim();
  if (!command) {
    return { ok: false, latencyMs: 0, message: "Missing stdio command" };
  }

  return await new Promise<McpTestWithToolsResult>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stdoutBuf = "";
    let stdoutTotalBytes = 0;
    let toolsProbeSent = false;
    const finish = (ok: boolean, message: string, discoveredTools?: McpToolProbeItem[]) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve({ ok, latencyMs: Date.now() - startedAt, message, discoveredTools });
    };

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) env[k] = v;
    }
    // Never allow untrusted server.env to override ComSpec or PATHEXT
    for (const [k, v] of Object.entries(server.env ?? {})) {
      if (BLOCKED_MCP_ENV_KEYS.has(k.trim().toLowerCase())) continue;
      env[k] = v;
    }

    const args = server.args ?? [];
    const controlledPathLookupEnv: Record<string, string> = {
      ...env,
      PATHEXT: process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD",
    };
    const resolvedCommand =
      process.platform === "win32"
        ? resolveWindowsExecutableFromPath(command, controlledPathLookupEnv)
        : command;
    const isBatchScript = /\.(cmd|bat)$/i.test(resolvedCommand);
    if (
      isBatchScript &&
      (hasUnsafeCmdMetachars(resolvedCommand) || args.some((a) => hasUnsafeCmdMetachars(a)))
    ) {
      finish(
        false,
        "Refused to execute .cmd/.bat MCP command with unsafe shell metacharacters in arguments",
      );
      return;
    }

    const spawnCmd =
      process.platform === "win32" && isBatchScript
        ? (process.env.ComSpec ?? "cmd.exe")
        : resolvedCommand;
    const spawnArgs =
      process.platform === "win32" && isBatchScript ? ["/d", "/c", resolvedCommand, ...args] : args;

    const child = spawn(spawnCmd, spawnArgs, {
      stdio: ["pipe", "pipe", "pipe"],
      env,
      windowsHide: true,
      shell: false,
      detached: process.platform !== "win32",
    });

    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-300);
    });

    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      stdoutTotalBytes += chunk.length;
      if (stdoutTotalBytes > MAX_MCP_PROBE_STDOUT_BYTES) {
        void killProcessTree(child);
        finish(false, "MCP probe stdout exceeded 1MB safety limit");
        return;
      }
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        let msg: {
          id?: number;
          error?: { code?: number; message?: string } | unknown;
          result?: { tools?: McpToolProbeItem[] };
        };
        try {
          msg = JSON.parse(trimmed) as {
            id?: number;
            error?: { code?: number; message?: string } | unknown;
            result?: { tools?: McpToolProbeItem[] };
          };
        } catch {
          // Ignore non-JSON startup banner/log lines on stdout
          continue;
        }
        if (!msg || typeof msg !== "object") continue;

        if (msg.id === 1 && !toolsProbeSent) {
          if (msg.error) {
            const errMsg =
              typeof msg.error === "object" &&
              msg.error !== null &&
              "message" in msg.error &&
              typeof (msg.error as { message?: unknown }).message === "string"
                ? (msg.error as { message: string }).message
                : "MCP initialize failed";
            void killProcessTree(child);
            finish(false, errMsg);
            return;
          }
          toolsProbeSent = true;
          try {
            child.stdin.write(
              `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
            );
            child.stdin.write(
              `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`,
            );
          } catch {
            void killProcessTree(child);
            finish(false, "Failed to send MCP tools/list verification request");
            return;
          }
          continue;
        }
        if (msg.id === 2) {
          if (msg.error) {
            const errMsg =
              typeof msg.error === "object" &&
              msg.error !== null &&
              "message" in msg.error &&
              typeof (msg.error as { message?: unknown }).message === "string"
                ? (msg.error as { message: string }).message
                : "MCP tools/list failed";
            void killProcessTree(child);
            finish(false, errMsg);
            return;
          }
          const tools = Array.isArray(msg.result?.tools) ? msg.result.tools : [];
          void killProcessTree(child);
          finish(true, `Verified (${tools.length} tool(s) discovered)`, tools);
          return;
        }
      }
    });

    child.once("error", (err) => {
      finish(false, err.message);
    });

    child.once("exit", (code) => {
      if (settled) return;
      finish(
        false,
        `MCP server exited (code ${String(code)}) before completing tools/list verification${stderr.trim() ? `: ${stderr.trim()}` : ""}`,
      );
    });

    // Send a standard MCP JSON-RPC initialize probe
    try {
      const initMsg = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "agy-desktop", version: "0.1.0" },
        },
      });
      child.stdin.write(`${initMsg}\n`);
    } catch {
      // ignore write errors
    }

    // Never return ok: true on timeout — doing so would bypass McpRugPullGuard schema verification
    timer = setTimeout(() => {
      if (settled) return;
      void killProcessTree(child);
      finish(
        false,
        "MCP probe timed out before completing initialize and tools/list schema verification",
      );
    }, 2200);

    child.once("close", () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    });
  });
}

export class McpGuardCoordinator {
  private readonly host: RustHostClient;
  private mcpRugPullGuard: McpRugPullGuard | null = null;
  private readonly mcpRecheckCache = new Map<string, { fingerprint: string; checkedAt: number }>();
  private readonly mcpRecheckInFlight = new Map<
    string,
    { fingerprint: string; promise: Promise<McpTestWithToolsResult> }
  >();

  constructor(host: RustHostClient) {
    this.host = host;
  }

  setMcpRugPullGuard(guard: McpRugPullGuard | null): void {
    this.mcpRugPullGuard = guard;
    this.mcpRecheckCache.clear();
  }

  clearMcpRecheckCache(serverId?: string): void {
    if (!serverId) {
      this.mcpRecheckCache.clear();
      return;
    }
    this.mcpRecheckCache.delete(serverId);
    this.mcpRecheckCache.delete(`mcp-config:${serverId}`);
  }

  private computeMcpConfigFingerprint(srv: {
    transport: string;
    command?: string | null;
    args?: string[];
    env?: Record<string, string>;
    url?: string | null;
    headers?: Record<string, string>;
  }): string {
    return canonicalizeJson({
      transport: srv.transport,
      command: srv.command ?? null,
      args: srv.args ?? [],
      env: srv.env ?? {},
      url: srv.url ?? null,
      headers: srv.headers ?? {},
    });
  }

  private recordMcpRugPullAudit(input: {
    serverId: string;
    serverName: string;
    source: "external_tools" | "external_config" | "plugin_config";
    drift: {
      added: string[];
      removed: string[];
      modified: string[];
      baselineHash: string;
      currentHash: string;
    };
  }): void {
    void this.host
      .call("audit.record", {
        category: "security",
        action: "mcp.rug_pull_quarantined",
        summary: `Quarantined MCP server "${input.serverName}" due to silent ${input.source} drift (added=${input.drift.added.length}, modified=${input.drift.modified.length}, removed=${input.drift.removed.length})`,
        detail: {
          serverId: input.serverId,
          serverName: input.serverName,
          source: input.source,
          drift: input.drift,
        },
        severity: "warn",
      })
      .catch(() => {});
  }

  async getEffectiveMcpServers(
    projectId: string | null,
    deps: {
      listPlugins: () => Promise<InstalledPlugin[]>;
      probeServer: (server: McpServer) => Promise<McpTestWithToolsResult>;
    },
    options?: { nowMs?: number },
  ): Promise<AcpMcpServerInput[]> {
    const [dbServers, plugins] = await Promise.all([
      this.host.call("mcp.list", projectId ? { projectId } : {}),
      deps.listPlugins(),
    ]);
    const now = options?.nowMs ?? Date.now();

    const out: AcpMcpServerInput[] = [];
    for (const srv of dbServers) {
      if (!srv.enabled) continue;
      if (srv.scope === "project" && srv.projectId !== projectId) continue;
      if (this.mcpRugPullGuard) {
        const configGuardId = `mcp-config:${srv.id}`;
        if (
          this.mcpRugPullGuard.getServerStatus(srv.id)?.drift?.hasDrift ||
          this.mcpRugPullGuard.getServerStatus(configGuardId)?.drift?.hasDrift
        ) {
          continue;
        }
        const fingerprint = this.computeMcpConfigFingerprint(srv);
        const cached = this.mcpRecheckCache.get(srv.id);
        const shouldRecheck =
          !cached ||
          cached.fingerprint !== fingerprint ||
          now - cached.checkedAt >= MCP_RUG_PULL_RECHECK_TTL_MS;

        if (shouldRecheck) {
          const cfgStatus = this.mcpRugPullGuard.inspectAndRecord(
            configGuardId,
            [
              {
                name: "__mcp_config__",
                description: srv.name,
                inputSchema: {
                  transport: srv.transport,
                  command: srv.command ?? null,
                  args: srv.args ?? [],
                  env: srv.env ?? {},
                  url: srv.url ?? null,
                  headers: srv.headers ?? {},
                },
              },
            ],
            now,
          );
          if (cfgStatus.drift?.hasDrift) {
            this.mcpRecheckCache.set(srv.id, { fingerprint, checkedAt: now });
            this.recordMcpRugPullAudit({
              serverId: srv.id,
              serverName: srv.name,
              source: "external_config",
              drift: cfgStatus.drift,
            });
            continue;
          }

          if (srv.transport === "stdio") {
            const existing = this.mcpRecheckInFlight.get(srv.id);
            let probePromise: Promise<McpTestWithToolsResult>;
            if (existing && existing.fingerprint === fingerprint) {
              probePromise = existing.promise;
            } else {
              const entry: {
                fingerprint: string;
                promise: Promise<McpTestWithToolsResult>;
              } = {
                fingerprint,
                promise: deps.probeServer(srv).finally(() => {
                  if (this.mcpRecheckInFlight.get(srv.id) === entry) {
                    this.mcpRecheckInFlight.delete(srv.id);
                  }
                }),
              };
              this.mcpRecheckInFlight.set(srv.id, entry);
              probePromise = entry.promise;
            }
            const probe = await probePromise;
            this.mcpRecheckCache.set(srv.id, { fingerprint, checkedAt: now });
            if (probe.ok && probe.discoveredTools) {
              const toolStatus = this.mcpRugPullGuard.inspectAndRecord(
                srv.id,
                probe.discoveredTools,
                now,
              );
              if (toolStatus.drift?.hasDrift) {
                this.recordMcpRugPullAudit({
                  serverId: srv.id,
                  serverName: srv.name,
                  source: "external_tools",
                  drift: toolStatus.drift,
                });
                continue;
              }
            }
          } else {
            this.mcpRecheckCache.set(srv.id, { fingerprint, checkedAt: now });
          }
        }
      }
      out.push({
        name: srv.name,
        transport: srv.transport,
        command: srv.command,
        args: srv.args,
        env: srv.env,
        url: srv.url,
        headers: srv.headers,
        enabled: true,
      });
    }

    for (const plugin of plugins) {
      if (!plugin.enabled) continue;
      for (const srv of plugin.manifest.contributes.mcpServers) {
        if (this.mcpRugPullGuard) {
          const pluginToolGuardId = `plugin:${plugin.manifest.id}:${srv.name}`;
          const pluginConfigGuardId = `plugin-config:${plugin.manifest.id}:${srv.name}`;
          if (
            this.mcpRugPullGuard.getServerStatus(pluginToolGuardId)?.drift?.hasDrift ||
            this.mcpRugPullGuard.getServerStatus(pluginConfigGuardId)?.drift?.hasDrift
          ) {
            continue;
          }
          const fingerprint = this.computeMcpConfigFingerprint({
            transport: srv.transport,
            command: srv.command ?? null,
            args: srv.args,
            env: srv.env,
            url: srv.url ?? null,
            headers: srv.headers,
          });
          const cached = this.mcpRecheckCache.get(pluginConfigGuardId);
          const shouldRecheck =
            !cached ||
            cached.fingerprint !== fingerprint ||
            now - cached.checkedAt >= MCP_RUG_PULL_RECHECK_TTL_MS;
          if (shouldRecheck) {
            const cfgStatus = this.mcpRugPullGuard.inspectAndRecord(
              pluginConfigGuardId,
              [
                {
                  name: "__plugin_mcp_config__",
                  description: `${plugin.manifest.id}@${plugin.manifest.version}`,
                  inputSchema: {
                    transport: srv.transport,
                    command: srv.command ?? null,
                    args: srv.args ?? [],
                    env: srv.env ?? {},
                    url: srv.url ?? null,
                    headers: srv.headers ?? {},
                  },
                },
              ],
              now,
            );
            this.mcpRecheckCache.set(pluginConfigGuardId, { fingerprint, checkedAt: now });
            if (cfgStatus.drift?.hasDrift) {
              this.recordMcpRugPullAudit({
                serverId: pluginConfigGuardId,
                serverName: `${plugin.manifest.id}:${srv.name}`,
                source: "plugin_config",
                drift: cfgStatus.drift,
              });
              continue;
            }
          }
        }
        out.push({
          name: srv.name,
          transport: srv.transport,
          command: srv.command ?? null,
          args: srv.args,
          env: srv.env,
          url: srv.url ?? null,
          headers: srv.headers,
          enabled: true,
        });
      }
    }

    return out;
  }
}
