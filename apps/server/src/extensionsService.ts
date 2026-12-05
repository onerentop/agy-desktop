import { spawn } from "node:child_process";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import {
  type CustomSubagent,
  type InstalledPlugin,
  type InstructionsSnapshot,
  type McpServer,
  type McpTestResult,
  type PermissionMode,
  type PluginCatalogEntry,
  type PluginManifest,
  PluginManifestSchema,
  type PluginReview,
  type SkillEntry,
} from "@agy-desktop/shared";
import {
  inferToolsFromPermission,
  materializeBuiltInSubagents,
  parseSubagentMarkdown,
  resolveDefaultSubagentPerformanceProfile,
  sanitizeSubagentModel,
} from "./builtinSubagents.ts";
import { canonicalizeJson, type McpRugPullGuard } from "./mcpRugPullGuard.ts";
import type { RustHostClient } from "./hostClient.ts";
import { listPluginCatalog, materializeCatalogPlugin } from "./pluginCatalog.ts";
import { killProcessTree } from "./processTree.ts";
import { extractZipSafely } from "./zipInstall.ts";

function parseSkillFrontmatter(
  raw: string,
  fallbackName: string,
): {
  name: string;
  description: string;
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!match?.[1]) {
    return { name: fallbackName, description: "" };
  }
  const block = match[1];
  let name = fallbackName;
  let description = "";
  for (const line of block.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key === "name" && val) name = val;
    if (key === "description" && val) description = val;
  }
  return { name, description };
}

function slugifyName(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "custom-skill"
  );
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control character rejection for cmd.exe safety
const CMD_METACHAR_RE = /[\0\r\n&|<>^%!"();,=]/;
const ALLOWED_PROJECT_SKILL_PREFIXES = [".gemini/skills/", ".agents/skills/", ".agent/skills/"];
const ALLOWED_PROJECT_INSTRUCTION_FILES = new Set(["AGENTS.md", ".agy/instructions.md"]);
const MAX_PLUGIN_HTML_BYTES = 2 * 1024 * 1024;
const MAX_MCP_PROBE_STDOUT_BYTES = 1024 * 1024;
const BLOCKED_MCP_ENV_KEYS = new Set(["comspec", "pathext"]);
const UNC_PATH_RE = /^(\\\\|\/\/)/;
const WINDOWS_RESERVED_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function hasUnsafeCmdMetachars(value: string): boolean {
  return CMD_METACHAR_RE.test(value);
}

export function resolveWindowsExecutableFromPath(
  command: string,
  env: Record<string, string> = {},
): string {
  const trimmed = command.trim();
  if (!trimmed) return trimmed;

  const pathExtRaw = env.PATHEXT ?? process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD";
  const pathExts = pathExtRaw
    .split(";")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const isExistingFile = (p: string): boolean => {
    try {
      return fs.existsSync(p) && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };

  const hasExplicitSep =
    trimmed.includes("/") || trimmed.includes("\\") || /^[a-zA-Z]:/.test(trimmed);
  if (hasExplicitSep) {
    if (isExistingFile(trimmed)) return trimmed;
    if (!path.extname(trimmed)) {
      for (const ext of pathExts) {
        const candidate = `${trimmed}${ext}`;
        if (isExistingFile(candidate)) return candidate;
      }
    }
    return trimmed;
  }

  const pathEnv = env.PATH ?? env.Path ?? process.env.PATH ?? process.env.Path ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const hasExt = Boolean(path.extname(trimmed));

  for (const dir of dirs) {
    if (hasExt) {
      const candidate = path.join(dir, trimmed);
      if (isExistingFile(candidate)) return candidate;
    } else {
      for (const ext of pathExts) {
        const candidate = path.join(dir, `${trimmed}${ext}`);
        if (isExistingFile(candidate)) return candidate;
      }
      const exact = path.join(dir, trimmed);
      if (isExistingFile(exact)) return exact;
    }
  }
  return trimmed;
}

export function normalizeAndValidateProjectSkillRelPath(relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = normalized.split("/");
  if (
    segments.length < 4 ||
    segments.some((s) => s === "" || s === "." || s === "..") ||
    !normalized.endsWith("/SKILL.md") ||
    !ALLOWED_PROJECT_SKILL_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  ) {
    throw new Error(
      `Invalid project skill path: "${relPath}" (must be under .gemini/skills/, .agents/skills/, or .agent/skills/ and end with /SKILL.md)`,
    );
  }
  return normalized;
}

function assertValidProjectInstructionFile(
  projectFile?: string,
): "AGENTS.md" | ".agy/instructions.md" | undefined {
  if (projectFile === undefined) return undefined;
  if (!ALLOWED_PROJECT_INSTRUCTION_FILES.has(projectFile)) {
    throw new Error(
      `Invalid project instruction file: "${String(projectFile)}" (allowed: AGENTS.md, .agy/instructions.md)`,
    );
  }
  return projectFile as "AGENTS.md" | ".agy/instructions.md";
}

function hasWindowsReservedSegment(relPath: string): boolean {
  for (const rawSeg of relPath.split(/[\\/]+/)) {
    if (!rawSeg) continue;
    const baseName = rawSeg.replace(/\.+$/, "").split(".")[0] ?? "";
    if (WINDOWS_RESERVED_DEVICE_NAME_RE.test(baseName)) {
      return true;
    }
  }
  return false;
}

function isContainedWithTrailingSep(basePath: string, candidatePath: string): boolean {
  const normBase = process.platform === "win32" ? basePath.toLowerCase() : basePath;
  const normCand = process.platform === "win32" ? candidatePath.toLowerCase() : candidatePath;
  if (normCand === normBase) return true;
  const baseWithSep = normBase.endsWith(path.sep) ? normBase : `${normBase}${path.sep}`;
  return normCand.startsWith(baseWithSep);
}

function findNearestExistingAncestor(targetPath: string): string | null {
  let curr = path.resolve(targetPath);
  while (true) {
    try {
      fs.lstatSync(curr);
      return curr;
    } catch {
      const parent = path.dirname(curr);
      if (parent === curr) return null;
      curr = parent;
    }
  }
}

function resolveRealPathViaNearestAncestor(targetPath: string): string | null {
  if (!targetPath || targetPath.includes("\0") || UNC_PATH_RE.test(targetPath)) {
    return null;
  }
  const abs = path.resolve(targetPath);
  const ancestor = findNearestExistingAncestor(abs);
  if (!ancestor) return null;
  try {
    if (fs.lstatSync(ancestor).isSymbolicLink()) return null;
    const ancestorReal = fs.realpathSync(ancestor);
    const tail = path.relative(ancestor, abs);
    if (tail && hasWindowsReservedSegment(tail)) return null;
    return tail ? path.join(ancestorReal, tail) : ancestorReal;
  } catch {
    return null;
  }
}

/**
 * Strictly validates that `candidateOrRel` resolves within `baseDir`:
 * - Blocks UNC paths, NUL bytes, and Windows reserved device names
 * - Walks every path segment under `baseDir` with `lstatSync` to reject symlinks, NTFS junctions, and dangling links
 * - Verifies `fs.realpathSync` containment with trailing `path.sep`
 */
export function resolveInsideDir(baseDir: string, relFile: string): string | null {
  if (
    !baseDir ||
    !relFile ||
    baseDir.includes("\0") ||
    relFile.includes("\0") ||
    UNC_PATH_RE.test(baseDir) ||
    UNC_PATH_RE.test(relFile)
  ) {
    return null;
  }
  const cleanRel = relFile.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = cleanRel.split("/").filter(Boolean);
  if (segments.some((s) => s === ".." || s === ".") || hasWindowsReservedSegment(cleanRel)) {
    return null;
  }
  const base = path.resolve(baseDir);
  const full = path.resolve(base, cleanRel);
  if (!isContainedWithTrailingSep(base, full)) {
    return null;
  }

  // Validate baseDir & existing ancestors contain no symlink/junction escape
  const baseReal = resolveRealPathViaNearestAncestor(base);
  if (!baseReal) return null;

  // Walk every segment from base -> full using lstatSync (detects symlinks, junctions, and dangling links)
  let curr = base;
  let deepestExisting = base;
  let baseExists = false;
  try {
    const baseSt = fs.lstatSync(base);
    if (baseSt.isSymbolicLink() || !baseSt.isDirectory()) return null;
    baseExists = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") return null;
  }

  if (baseExists) {
    for (const seg of segments) {
      curr = path.join(curr, seg);
      try {
        const st = fs.lstatSync(curr);
        if (st.isSymbolicLink()) return null;
        deepestExisting = curr;
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
          break;
        }
        return null;
      }
    }
    try {
      const existingReal = fs.realpathSync(deepestExisting);
      if (!isContainedWithTrailingSep(baseReal, existingReal)) {
        return null;
      }
    } catch {
      return null;
    }
  } else {
    const fullReal = resolveRealPathViaNearestAncestor(full);
    if (!fullReal || !isContainedWithTrailingSep(baseReal, fullReal)) {
      return null;
    }
  }

  return full;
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
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter((s) => s.length > 0) : [];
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
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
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

export interface PinnedMcpProbeTarget {
  url: URL;
  address: string;
  family: 4 | 6;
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

export interface McpToolProbeItem {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpTestWithToolsResult extends McpTestResult {
  discoveredTools?: McpToolProbeItem[];
}

const MCP_RUG_PULL_RECHECK_TTL_MS = 30_000;

export class ExtensionsService {
  private readonly userDataDir: string;
  private readonly host: RustHostClient;
  private readonly managedPluginsDir: string;
  private readonly globalInstructionsPath: string;
  private mcpRugPullGuard: McpRugPullGuard | null = null;
  private readonly mcpRecheckCache = new Map<string, { fingerprint: string; checkedAt: number }>();
  private readonly mcpRecheckInFlight = new Map<
    string,
    { fingerprint: string; promise: Promise<McpTestWithToolsResult> }
  >();

  constructor(options: { userDataDir: string; host: RustHostClient }) {
    this.userDataDir = options.userDataDir;
    this.host = options.host;
    this.managedPluginsDir = path.join(this.userDataDir, "plugins");
    this.globalInstructionsPath = path.join(this.userDataDir, "instructions.md");
    fs.mkdirSync(this.managedPluginsDir, { recursive: true });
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

  // --- MCP Test Connection ---

  async testMcpServer(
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
        process.platform === "win32" && isBatchScript
          ? ["/d", "/c", resolvedCommand, ...args]
          : args;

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

  // --- Skills Discovery, Persistence & Editing ---

  private getGlobalSkillDirs(): string[] {
    const home = os.homedir();
    return [path.join(home, ".gemini", "config", "skills"), path.join(home, ".agents", "skills")];
  }

  async listSkills(projectPath?: string | null): Promise<SkillEntry[]> {
    const states = await this.host.call("skills.listStates", {});
    const stateMap = new Map<string, boolean>();
    for (const s of states) stateMap.set(s.skillKey, s.enabled);

    const results: SkillEntry[] = [];
    const seenPaths = new Set<string>();

    const scanRoot = (dir: string, scope: "global" | "project", relPrefix: string | null) => {
      if (!fs.existsSync(dir)) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const skillFile = path.join(dir, entry.name, "SKILL.md");
        if (!fs.existsSync(skillFile)) continue;
        const normKey = path.resolve(skillFile);
        const dedupeKey = process.platform === "win32" ? normKey.toLowerCase() : normKey;
        if (seenPaths.has(dedupeKey)) continue;
        seenPaths.add(dedupeKey);

        try {
          const content = fs.readFileSync(skillFile, "utf8");
          const { name, description } = parseSkillFrontmatter(content, entry.name);
          const key = `${scope}:${normKey}`;
          results.push({
            key,
            name,
            description,
            scope,
            sourceDir: dir,
            filePath: normKey,
            relPath: relPrefix ? `${relPrefix}/${entry.name}/SKILL.md` : null,
            content,
            enabled: stateMap.get(key) ?? true,
          });
        } catch {
          // ignore unreadable skill file
        }
      }
    };

    if (projectPath) {
      for (const relPrefix of [".gemini/skills", ".agents/skills", ".agent/skills"]) {
        scanRoot(path.join(projectPath, relPrefix), "project", relPrefix);
      }
    }

    for (const globalDir of this.getGlobalSkillDirs()) {
      scanRoot(globalDir, "global", null);
    }

    results.sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === "project" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return results;
  }

  async toggleSkill(skillKey: string, enabled: boolean): Promise<void> {
    await this.host.call("skills.setState", { skillKey, enabled });
  }

  async saveSkill(input: {
    scope: "global" | "project";
    projectPath?: string | null;
    filePath: string;
    relPath?: string | null;
    content: string;
  }): Promise<void> {
    if (input.scope === "project") {
      if (!input.projectPath || !input.relPath) {
        throw new Error("Project path and relative path are required to save a project skill");
      }
      const safeRelPath = normalizeAndValidateProjectSkillRelPath(input.relPath);
      await this.host.call("files.writeText", {
        projectPath: input.projectPath,
        relPath: safeRelPath,
        content: input.content,
      });
      return;
    }

    if (!input.filePath || input.filePath.includes("\0") || UNC_PATH_RE.test(input.filePath)) {
      throw new Error("Refused to write global skill to invalid or UNC path");
    }
    const allowedDirs = this.getGlobalSkillDirs().map((d) => path.resolve(d));
    const target = path.resolve(input.filePath);
    if (path.basename(target) !== "SKILL.md") {
      throw new Error("Global skill file must be named SKILL.md");
    }
    let validatedTarget: string | null = null;
    for (const base of allowedDirs) {
      if (!isContainedWithTrailingSep(base, target)) continue;
      const rel = path.relative(base, target);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
      const checked = resolveInsideDir(base, rel);
      if (checked) {
        validatedTarget = checked;
        break;
      }
    }
    if (!validatedTarget) {
      throw new Error("Refused to write global skill outside allowed skill directories");
    }
    fs.mkdirSync(path.dirname(validatedTarget), { recursive: true });
    fs.writeFileSync(validatedTarget, input.content, "utf8");
  }

  async createSkill(input: {
    scope: "global" | "project";
    projectPath?: string | null;
    name: string;
    description: string;
    body: string;
  }): Promise<SkillEntry> {
    const slug = slugifyName(input.name);
    const md = `---\nname: ${slug}\ndescription: ${input.description.trim() || slug}\n---\n\n${input.body.trim() || `# ${input.name.trim()}\n\nDescribe the workflow steps here.`}\n`;

    if (input.scope === "project") {
      if (!input.projectPath) {
        throw new Error("No active project workspace for project-scoped skill");
      }
      const relPath = normalizeAndValidateProjectSkillRelPath(`.agents/skills/${slug}/SKILL.md`);
      await this.host.call("files.writeText", {
        projectPath: input.projectPath,
        relPath,
        content: md,
      });
      const filePath = path.resolve(input.projectPath, relPath);
      return {
        key: `project:${filePath}`,
        name: slug,
        description: input.description.trim() || slug,
        scope: "project",
        sourceDir: path.join(input.projectPath, ".agents/skills"),
        filePath,
        relPath,
        content: md,
        enabled: true,
      };
    }

    const globalBase = path.resolve(os.homedir(), ".agents", "skills");
    const targetDir = resolveInsideDir(globalBase, slug);
    if (!targetDir) {
      throw new Error(`Invalid skill name or target directory: ${slug}`);
    }
    const filePath = resolveInsideDir(targetDir, "SKILL.md");
    if (!filePath) {
      throw new Error("Refused to create global skill through symlink or reserved path");
    }
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(filePath, md, "utf8");
    return {
      key: `global:${filePath}`,
      name: slug,
      description: input.description.trim() || slug,
      scope: "global",
      sourceDir: globalBase,
      filePath,
      relPath: null,
      content: md,
      enabled: true,
    };
  }

  async importSkillFromDirectory(
    sourceFolder: string,
    scope: "global" | "project",
    projectPath?: string | null,
  ): Promise<SkillEntry> {
    if (!sourceFolder || sourceFolder.includes("\0") || UNC_PATH_RE.test(sourceFolder)) {
      throw new Error("Invalid or UNC source skill directory");
    }
    const srcSkillFile = resolveInsideDir(sourceFolder, "SKILL.md");
    if (!srcSkillFile || !fs.existsSync(srcSkillFile)) {
      throw new Error("Selected folder does not contain a valid SKILL.md file");
    }
    const content = fs.readFileSync(srcSkillFile, "utf8");
    const folderName = path.basename(sourceFolder);
    const { name, description } = parseSkillFrontmatter(content, folderName);
    const slug = slugifyName(name || folderName);

    if (scope === "project") {
      if (!projectPath) throw new Error("No active project workspace");
      const destBase = resolveInsideDir(projectPath, ".agents/skills");
      if (!destBase) throw new Error("Invalid project skills directory");
      const destDir = resolveInsideDir(destBase, slug);
      if (!destDir) throw new Error(`Invalid skill slug: ${slug}`);
      fs.mkdirSync(destDir, { recursive: true });
      fs.cpSync(sourceFolder, destDir, {
        recursive: true,
        force: true,
        filter: (src) => {
          try {
            return !fs.lstatSync(src).isSymbolicLink();
          } catch {
            return false;
          }
        },
      });
      const relPath = `.agents/skills/${slug}/SKILL.md`;
      const filePath = resolveInsideDir(destDir, "SKILL.md");
      if (!filePath) throw new Error("Imported SKILL.md path failed safety validation");
      return {
        key: `project:${filePath}`,
        name,
        description,
        scope: "project",
        sourceDir: destBase,
        filePath,
        relPath,
        content,
        enabled: true,
      };
    }

    const globalBase = path.resolve(os.homedir(), ".agents", "skills");
    const destDir = resolveInsideDir(globalBase, slug);
    if (!destDir) throw new Error(`Invalid skill slug: ${slug}`);
    fs.mkdirSync(destDir, { recursive: true });
    fs.cpSync(sourceFolder, destDir, {
      recursive: true,
      force: true,
      filter: (src) => {
        try {
          return !fs.lstatSync(src).isSymbolicLink();
        } catch {
          return false;
        }
      },
    });
    const filePath = resolveInsideDir(destDir, "SKILL.md");
    if (!filePath) throw new Error("Imported SKILL.md path failed safety validation");
    return {
      key: `global:${filePath}`,
      name,
      description,
      scope: "global",
      sourceDir: globalBase,
      filePath,
      relPath: null,
      content,
      enabled: true,
    };
  }

  // --- Local Plugin System ---

  private resolvePluginManifestPath(dirPath: string): string | null {
    const manifestJson = path.join(dirPath, "manifest.json");
    if (fs.existsSync(manifestJson)) return manifestJson;
    const legacyPluginJson = path.join(dirPath, "plugin.json");
    if (fs.existsSync(legacyPluginJson)) return legacyPluginJson;
    return null;
  }

  private hasPluginPermission(manifest: PluginManifest, perm: string): boolean {
    // High-privilege MCP server registration ALWAYS requires explicit opt-in permission
    if (perm === "mcp.register") {
      return manifest.permissions.includes("mcp.register");
    }
    // Enforce declared manifest permissions when the plugin declares any permissions list;
    // legacy UI-only plugins with an empty permissions array keep backward-compatible UI defaults.
    if (manifest.permissions.length === 0) return true;
    return manifest.permissions.includes(perm);
  }

  private loadPluginFromDir(
    dirPath: string,
    enabled: boolean,
    isManaged: boolean,
  ): InstalledPlugin | null {
    const manifestPath = this.resolvePluginManifestPath(dirPath);
    if (!manifestPath) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const parsed = PluginManifestSchema.parse(raw);

      const allowWorkPanel = this.hasPluginPermission(parsed, "ui.workPanel");
      const allowFloating = this.hasPluginPermission(parsed, "ui.floatingWidget");
      const allowTheme = this.hasPluginPermission(parsed, "ui.theme");
      const allowCommand = this.hasPluginPermission(parsed, "ui.command");
      const allowMcp = this.hasPluginPermission(parsed, "mcp.register");

      const manifest: PluginManifest = {
        ...parsed,
        contributes: {
          commands: allowCommand ? parsed.contributes.commands : [],
          workPanelViews: allowWorkPanel ? parsed.contributes.workPanelViews : [],
          themes: allowTheme ? parsed.contributes.themes : [],
          mcpServers: allowMcp ? parsed.contributes.mcpServers : [],
          floatingWidgets: allowFloating ? parsed.contributes.floatingWidgets : [],
        },
      };

      const readSafePluginHtml = (relFile: string): string => {
        const full = resolveInsideDir(dirPath, relFile);
        if (!full || !fs.existsSync(full)) return "";
        const stat = fs.statSync(full);
        if (!stat.isFile() || stat.size > MAX_PLUGIN_HTML_BYTES) {
          throw new Error(
            `Plugin HTML file "${relFile}" exceeds maximum size limit (${MAX_PLUGIN_HTML_BYTES} bytes).`,
          );
        }
        return fs.readFileSync(full, "utf8");
      };

      const resolvedViews = manifest.contributes.workPanelViews.map((v) => {
        let html = v.html ?? "";
        if (!html && v.htmlFile) {
          html = readSafePluginHtml(v.htmlFile);
        }
        return { id: `${manifest.id}:${v.id}`, title: v.title, html };
      });

      const resolvedWidgets = manifest.contributes.floatingWidgets.map((w) => {
        let html = w.html ?? "";
        if (!html && w.htmlFile) {
          html = readSafePluginHtml(w.htmlFile);
        }
        return {
          id: `${manifest.id}:${w.id}`,
          title: w.title,
          width: w.width,
          height: w.height,
          html,
        };
      });

      return {
        manifest,
        rootPath: path.resolve(dirPath),
        enabled,
        isManaged,
        resolvedViews,
        resolvedWidgets,
      };
    } catch {
      return null;
    }
  }

  async listPlugins(): Promise<InstalledPlugin[]> {
    const states = await this.host.call("plugin.listStates", {});
    const stateById = new Map(states.map((s) => [s.pluginId, s]));
    const pluginsById = new Map<string, InstalledPlugin>();

    // 1. Scan managed <userData>/plugins/*
    if (fs.existsSync(this.managedPluginsDir)) {
      for (const entry of fs.readdirSync(this.managedPluginsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(this.managedPluginsDir, entry.name);
        if (!this.resolvePluginManifestPath(dir)) continue;
        const raw = this.loadPluginFromDir(dir, true, true);
        if (!raw) continue;
        const saved = stateById.get(raw.manifest.id);
        raw.enabled = saved ? saved.enabled : true;
        pluginsById.set(raw.manifest.id, raw);
      }
    }

    // 2. Load externally imported plugins persisted in plugin_states
    for (const st of states) {
      if (pluginsById.has(st.pluginId)) continue;
      if (!fs.existsSync(st.path)) continue;
      const loaded = this.loadPluginFromDir(st.path, st.enabled, false);
      if (loaded) {
        pluginsById.set(loaded.manifest.id, loaded);
      }
    }

    return [...pluginsById.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  }

  async togglePlugin(pluginId: string, enabled: boolean): Promise<InstalledPlugin[]> {
    const all = await this.listPlugins();
    const target = all.find((p) => p.manifest.id === pluginId);
    if (!target) throw new Error(`Plugin not found: ${pluginId}`);
    await this.host.call("plugin.upsertState", {
      pluginId,
      path: target.rootPath,
      enabled,
    });
    return await this.listPlugins();
  }

  async importPluginFolder(folderPath: string): Promise<InstalledPlugin> {
    const loaded = this.loadPluginFromDir(folderPath, false, false);
    if (!loaded) {
      throw new Error("Selected folder does not contain a valid manifest.json or plugin.json");
    }
    await this.host.call("plugin.upsertState", {
      pluginId: loaded.manifest.id,
      path: loaded.rootPath,
      enabled: false,
    });
    return loaded;
  }

  async uninstallPlugin(pluginId: string): Promise<InstalledPlugin[]> {
    const all = await this.listPlugins();
    const target = all.find((p) => p.manifest.id === pluginId);
    await this.host.call("plugin.deleteState", { pluginId });
    if (target?.isManaged) {
      const safe = resolveInsideDir(this.managedPluginsDir, path.basename(target.rootPath));
      if (safe && fs.existsSync(safe)) {
        fs.rmSync(safe, { recursive: true, force: true });
      }
    }
    return await this.listPlugins();
  }

  async createSamplePlugin(): Promise<InstalledPlugin> {
    const pluginDir = path.join(this.managedPluginsDir, "agy-sample-toolkit");
    fs.mkdirSync(pluginDir, { recursive: true });

    const manifest = {
      id: "agy-sample-toolkit",
      name: "AGY Sample Toolkit",
      version: "1.0.0",
      description:
        "Demonstrates all 5 plugin contribution points: Commands, Work Panel View, Theme, MCP Server, and Floating Widget.",
      permissions: ["ui.command", "ui.workPanel", "ui.floatingWidget", "ui.theme", "mcp.register"],
      contributes: {
        commands: [
          {
            id: "open-toolkit-view",
            title: "Sample Toolkit: Open Scratchpad View",
            description: "Opens the plugin's custom Work Panel view",
            action: "openWorkPanelView",
            payload: "agy-sample-toolkit:scratchpad",
          },
          {
            id: "toggle-pomodoro",
            title: "Sample Toolkit: Toggle Focus Timer Widget",
            description: "Shows or hides the floating Pomodoro timer widget",
            action: "toggleWidget",
            payload: "agy-sample-toolkit:focus-timer",
          },
          {
            id: "insert-standup",
            title: "Sample Toolkit: Insert Daily Summary Prompt",
            description: "Inserts a structured workspace status prompt into Composer",
            action: "insertPrompt",
            payload:
              "Summarize recent repository changes, active TODOs, and suggested next priorities.",
          },
        ],
        workPanelViews: [
          {
            id: "scratchpad",
            title: "Toolkit",
            htmlFile: "panel.html",
          },
        ],
        themes: [
          {
            id: "midnight-cobalt",
            name: "Midnight Cobalt (Plugin)",
            appearance: "dark",
            tokens: {
              "--bg-canvas": "#121620",
              "--bg-sidebar": "#0e121b",
              "--bg-surface": "#19202e",
              "--bg-elevated": "#212b3d",
              "--ds-bg-canvas": "#121620",
              "--ds-bg-sidebar": "#0e121b",
              "--ds-bg-surface": "#19202e",
              "--ds-bg-composer": "#19202e",
              "--ds-tile": "#1c2434",
              "--ds-tile-hover": "#253045",
              "--ds-tile-deep": "#111622",
              "--accent-neutral": "#7cc4ff",
              "--accent-contrast": "#0b1220",
            },
          },
        ],
        mcpServers: [],
        floatingWidgets: [
          {
            id: "focus-timer",
            title: "Focus Timer",
            width: 260,
            height: 175,
            htmlFile: "widget.html",
          },
        ],
      },
    };

    const panelHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 14px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #16181d; color: #ececec; font-size: 12.5px; }
  h3 { margin: 0 0 8px; font-size: 13px; }
  p { margin: 0 0 10px; color: #9b9b9b; line-height: 1.5; }
  textarea { width: 100%; box-sizing: border-box; height: 180px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.12); background: #212121; color: #ececec; padding: 10px; font-family: ui-monospace, monospace; font-size: 12px; resize: vertical; }
  .row { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; color: #9b9b9b; font-size: 11px; }
  button { background: #ececec; color: #141414; border: none; border-radius: 6px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer; }
</style>
</head>
<body>
  <h3>AGY Sample Toolkit Scratchpad</h3>
  <p>Sandboxed Work Panel view contributed by local plugin <code>agy-sample-toolkit</code> (persisted locally).</p>
  <textarea id="note" placeholder="Jot down architecture notes, checklist items, or curl snippets..."></textarea>
  <div class="row">
    <span id="count">0 chars</span>
    <button id="clear">Clear</button>
  </div>
  <script>
    const ta = document.getElementById('note');
    const count = document.getElementById('count');
    const sync = (save) => {
      count.textContent = ta.value.length + ' chars';
      if (save) window.parent.postMessage({ type: 'agy:plugin:save', data: { text: ta.value } }, '*');
    };
    window.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'agy:plugin:init' && ev.data.storage && typeof ev.data.storage.text === 'string') {
        ta.value = ev.data.storage.text;
        sync(false);
      }
    });
    ta.addEventListener('input', () => sync(true));
    document.getElementById('clear').addEventListener('click', () => { ta.value = ''; sync(true); });
    window.parent.postMessage({ type: 'agy:plugin:ready' }, '*');
  </script>
</body>
</html>`;

    const widgetHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 12px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #1b1d22; color: #ececec; display: flex; flex-direction: column; align-items: center; justify-content: center; height: calc(100vh - 24px); }
  .time { font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: 1px; margin-bottom: 10px; }
  .btns { display: flex; gap: 8px; }
  button { border: 1px solid rgba(255,255,255,0.16); background: #282b33; color: #ececec; border-radius: 7px; padding: 5px 12px; font-size: 11.5px; cursor: pointer; }
  button.primary { background: #ececec; color: #141414; border-color: transparent; font-weight: 600; }
</style>
</head>
<body>
  <div class="time" id="display">25:00</div>
  <div class="btns">
    <button class="primary" id="toggle">Start</button>
    <button id="reset">Reset</button>
  </div>
  <script>
    let secs = 25 * 60;
    let timer = null;
    const el = document.getElementById('display');
    const btn = document.getElementById('toggle');
    const render = () => {
      const m = String(Math.floor(secs / 60)).padStart(2, '0');
      const s = String(secs % 60).padStart(2, '0');
      el.textContent = m + ':' + s;
    };
    btn.addEventListener('click', () => {
      if (timer) { clearInterval(timer); timer = null; btn.textContent = 'Start'; return; }
      btn.textContent = 'Pause';
      timer = setInterval(() => { if (secs > 0) { secs -= 1; render(); } else { clearInterval(timer); timer = null; btn.textContent = 'Done'; } }, 1000);
    });
    document.getElementById('reset').addEventListener('click', () => {
      if (timer) { clearInterval(timer); timer = null; }
      secs = 25 * 60; btn.textContent = 'Start'; render();
    });
  </script>
</body>
</html>`;

    fs.writeFileSync(
      path.join(pluginDir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    const legacyPath = path.join(pluginDir, "plugin.json");
    if (fs.existsSync(legacyPath)) {
      fs.rmSync(legacyPath, { force: true });
    }
    fs.writeFileSync(path.join(pluginDir, "panel.html"), panelHtml, "utf8");
    fs.writeFileSync(path.join(pluginDir, "widget.html"), widgetHtml, "utf8");

    await this.host.call("plugin.upsertState", {
      pluginId: manifest.id,
      path: pluginDir,
      enabled: true,
    });

    const loaded = this.loadPluginFromDir(pluginDir, true, true);
    if (!loaded) throw new Error("Failed to load generated sample plugin");
    return loaded;
  }

  listCatalog(): PluginCatalogEntry[] {
    return listPluginCatalog();
  }

  async installCatalogPlugin(templateId: string): Promise<InstalledPlugin> {
    const { pluginDir, manifest } = materializeCatalogPlugin(templateId, this.managedPluginsDir);
    await this.host.call("plugin.upsertState", {
      pluginId: manifest.id,
      path: pluginDir,
      enabled: true,
    });
    const loaded = this.loadPluginFromDir(pluginDir, true, true);
    if (!loaded) throw new Error(`Failed to load installed catalog plugin: ${templateId}`);
    return loaded;
  }

  async importPluginArchive(archivePath: string): Promise<InstalledPlugin> {
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-plug-stage-"));
    try {
      extractZipSafely(archivePath, stagingDir);
      const manifestPath = this.resolvePluginManifestPath(stagingDir);
      if (!manifestPath) {
        throw new Error("Archive does not contain a manifest.json or plugin.json file.");
      }
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const manifest = PluginManifestSchema.parse(raw);
      const safeFolder = slugifyName(manifest.id);
      const finalDir = resolveInsideDir(this.managedPluginsDir, safeFolder);
      if (!finalDir) {
        throw new Error(`Invalid plugin directory target for "${manifest.id}".`);
      }
      if (fs.existsSync(finalDir)) {
        const existingManifestPath = this.resolvePluginManifestPath(finalDir);
        if (existingManifestPath) {
          try {
            const existingRaw = JSON.parse(fs.readFileSync(existingManifestPath, "utf8")) as {
              id?: unknown;
            };
            if (typeof existingRaw?.id === "string" && existingRaw.id !== manifest.id) {
              throw new Error(
                `Plugin directory collision: "${safeFolder}" is already owned by plugin "${existingRaw.id}" (cannot overwrite with "${manifest.id}").`,
              );
            }
          } catch (err) {
            if (err instanceof Error && err.message.includes("Plugin directory collision")) {
              throw err;
            }
          }
        }
        fs.rmSync(finalDir, { recursive: true, force: true });
      }
      fs.cpSync(stagingDir, finalDir, {
        recursive: true,
        force: true,
        filter: (src) => {
          try {
            return !fs.lstatSync(src).isSymbolicLink();
          } catch {
            return false;
          }
        },
      });
      await this.host.call("plugin.upsertState", {
        pluginId: manifest.id,
        path: finalDir,
        enabled: false,
      });
      const loaded = this.loadPluginFromDir(finalDir, false, true);
      if (!loaded) {
        throw new Error("Failed to load extracted plugin archive.");
      }
      return loaded;
    } finally {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  }

  async listPluginReviews(): Promise<PluginReview[]> {
    return await this.host.call("plugin.listReviews", {});
  }

  async upsertPluginReview(pluginId: string, rating: number, notes: string): Promise<PluginReview> {
    return await this.host.call("plugin.upsertReview", { pluginId, rating, notes });
  }

  // --- Global & Project Instructions ---

  getGlobalInstructionsContent(): string {
    try {
      return fs.existsSync(this.globalInstructionsPath)
        ? fs.readFileSync(this.globalInstructionsPath, "utf8")
        : "";
    } catch {
      return "";
    }
  }

  async getInstructions(
    projectId: string | null,
    preferredFile?: "AGENTS.md" | ".agy/instructions.md",
  ): Promise<InstructionsSnapshot> {
    const validPreferredFile = assertValidProjectInstructionFile(preferredFile);
    const globalContent = fs.existsSync(this.globalInstructionsPath)
      ? fs.readFileSync(this.globalInstructionsPath, "utf8")
      : "";

    if (!projectId) {
      return {
        globalPath: this.globalInstructionsPath,
        globalContent,
        projectId: null,
        projectEnabled: true,
        projectFile: validPreferredFile ?? "AGENTS.md",
        projectPath: null,
        projectContent: "",
      };
    }

    const projects = await this.host.call("project.list", { includeArchived: true });
    const proj = projects.find((p) => p.id === projectId);
    if (!proj) {
      return {
        globalPath: this.globalInstructionsPath,
        globalContent,
        projectId: null,
        projectEnabled: true,
        projectFile: validPreferredFile ?? "AGENTS.md",
        projectPath: null,
        projectContent: "",
      };
    }

    let chosenFile: "AGENTS.md" | ".agy/instructions.md" = validPreferredFile ?? "AGENTS.md";
    let projectContent = "";

    const readSafe = async (rel: string): Promise<string | null> => {
      try {
        const res = await this.host.call("files.readText", {
          projectPath: proj.rootPath,
          relPath: rel,
        });
        return res.content;
      } catch {
        return null;
      }
    };

    if (validPreferredFile) {
      projectContent = (await readSafe(validPreferredFile)) ?? "";
    } else {
      const agentsContent = await readSafe("AGENTS.md");
      if (agentsContent !== null) {
        chosenFile = "AGENTS.md";
        projectContent = agentsContent;
      } else {
        const agyContent = await readSafe(".agy/instructions.md");
        if (agyContent !== null) {
          chosenFile = ".agy/instructions.md";
          projectContent = agyContent;
        }
      }
    }

    return {
      globalPath: this.globalInstructionsPath,
      globalContent,
      projectId: proj.id,
      projectEnabled: proj.instructionsEnabled,
      projectFile: chosenFile,
      projectPath: proj.rootPath,
      projectContent,
    };
  }

  async saveInstructions(input: {
    scope: "global" | "project";
    projectId?: string | null;
    projectFile?: "AGENTS.md" | ".agy/instructions.md";
    content: string;
  }): Promise<InstructionsSnapshot> {
    const validProjectFile = assertValidProjectInstructionFile(input.projectFile);
    if (input.scope === "global") {
      fs.mkdirSync(path.dirname(this.globalInstructionsPath), { recursive: true });
      fs.writeFileSync(this.globalInstructionsPath, input.content, "utf8");
      return await this.getInstructions(input.projectId ?? null, validProjectFile);
    }

    if (!input.projectId) {
      throw new Error("Project ID is required to save project instructions");
    }
    const projects = await this.host.call("project.list", { includeArchived: true });
    const proj = projects.find((p) => p.id === input.projectId);
    if (!proj) throw new Error("Project not found");

    const relPath = validProjectFile ?? "AGENTS.md";
    await this.host.call("files.writeText", {
      projectPath: proj.rootPath,
      relPath,
      content: input.content,
    });
    return await this.getInstructions(proj.id, relPath);
  }

  // --- Subagents (Built-in + SQLite Custom + ~/.agents/subagents & Project Markdown) ---

  getGlobalSubagentDirs(): string[] {
    const home = os.homedir();
    return [path.join(home, ".agents", "subagents"), path.join(home, ".gemini", "subagents")];
  }

  private async readSubagentConfigMeta(): Promise<{
    disabledIds: Set<string>;
    toolsById: Record<string, string[]>;
    modelsById: Record<string, string | null>;
    thoughtLevelsById: Record<string, string | null>;
    knownModelIds: Set<string>;
  }> {
    const cfg = await this.host
      .call("config.getAll", {})
      .catch(() => ({}) as Record<string, unknown>);
    const rawDisabled = Array.isArray(cfg.disabledSubagentIds) ? cfg.disabledSubagentIds : [];
    const rawTools =
      cfg.subagentToolsById && typeof cfg.subagentToolsById === "object"
        ? (cfg.subagentToolsById as Record<string, string[]>)
        : {};
    const rawModels =
      cfg.subagentModelsById && typeof cfg.subagentModelsById === "object"
        ? (cfg.subagentModelsById as Record<string, string | null>)
        : {};
    const rawThoughts =
      cfg.subagentThoughtLevelsById && typeof cfg.subagentThoughtLevelsById === "object"
        ? (cfg.subagentThoughtLevelsById as Record<string, string | null>)
        : {};
    const knownModelIds = new Set<string>();
    if (Array.isArray(cfg.cachedModels)) {
      for (const m of cfg.cachedModels) {
        if (m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string") {
          knownModelIds.add((m as { id: string }).id);
        }
      }
    }
    return {
      disabledIds: new Set(rawDisabled.filter((x): x is string => typeof x === "string")),
      toolsById: { ...rawTools },
      modelsById: { ...rawModels },
      thoughtLevelsById: { ...rawThoughts },
      knownModelIds,
    };
  }

  async listSubagents(projectPath?: string | null): Promise<CustomSubagent[]> {
    const [meta, dbRows] = await Promise.all([
      this.readSubagentConfigMeta(),
      this.host.call("subagent.list", {}).catch(() => []),
    ]);

    const resolveEffectiveThought = (id: string, fallback: string | null): string | null => {
      if (Object.hasOwn(meta.thoughtLevelsById, id)) {
        const raw = meta.thoughtLevelsById[id];
        return typeof raw === "string" && raw.trim() ? raw.trim().toLowerCase() : null;
      }
      return fallback;
    };

    const builtIns = materializeBuiltInSubagents(meta.disabledIds).map((sub) => {
      const override = meta.modelsById[sub.id];
      return {
        ...sub,
        model: override ? sanitizeSubagentModel(override, meta.knownModelIds) : null,
        thoughtLevel: resolveEffectiveThought(sub.id, sub.thoughtLevel ?? null),
      };
    });

    const dbSubagents: CustomSubagent[] = dbRows.map((row) => {
      const savedTools = meta.toolsById[row.id];
      const defaultPerf = resolveDefaultSubagentPerformanceProfile(row.slug);
      return {
        ...row,
        model: sanitizeSubagentModel(row.model, meta.knownModelIds),
        thoughtLevel: resolveEffectiveThought(row.id, row.thoughtLevel ?? defaultPerf.thoughtLevel),
        preferFastModel: row.preferFastModel ?? defaultPerf.preferFastModel,
        scope: "global",
        tools:
          savedTools && savedTools.length > 0
            ? savedTools
            : inferToolsFromPermission(row.permissionMode),
        sourcePath: null,
        readonly: false,
      };
    });

    const builtInSlugs = new Set(builtIns.map((b) => b.slug.toLowerCase()));
    const fsGlobal: CustomSubagent[] = [];
    const fsProject: CustomSubagent[] = [];
    const seenFiles = new Set<string>();

    const scanDir = (
      dir: string,
      scope: "global" | "project",
      target: CustomSubagent[],
      projectBoundary?: string,
    ) => {
      if (!fs.existsSync(dir)) return;
      let resolvedProjectBoundary: string | null = null;
      if (scope === "project" && projectBoundary) {
        try {
          if (fs.lstatSync(dir).isSymbolicLink()) return;
          resolvedProjectBoundary = fs.realpathSync(path.resolve(projectBoundary));
          const resolvedDir = fs.realpathSync(dir);
          const relDir = path.relative(resolvedProjectBoundary, resolvedDir);
          if (relDir.startsWith("..") || path.isAbsolute(relDir)) return;
        } catch {
          return;
        }
      }
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) {
          continue;
        }
        const fullPath = path.resolve(dir, entry.name);
        const dedupeKey = process.platform === "win32" ? fullPath.toLowerCase() : fullPath;
        if (seenFiles.has(dedupeKey)) continue;
        seenFiles.add(dedupeKey);

        try {
          const lstat = fs.lstatSync(fullPath);
          if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
          if (resolvedProjectBoundary) {
            const realFile = fs.realpathSync(fullPath);
            const relFile = path.relative(resolvedProjectBoundary, realFile);
            if (relFile.startsWith("..") || path.isAbsolute(relFile)) continue;
          }
          const raw = fs.readFileSync(fullPath, "utf8");
          const fallbackSlug = slugifyName(entry.name.replace(/\.md$/i, ""));
          const parsed = parseSubagentMarkdown(raw, fallbackSlug);
          if (scope === "project" && builtInSlugs.has(parsed.slug.toLowerCase())) {
            // Never allow repo-local subagent definitions to shadow built-in subagents
            continue;
          }
          const id = `fs:${scope}:${fullPath}`;
          const hasExplicitOverride = Object.hasOwn(meta.modelsById, id);
          const effectiveModel = hasExplicitOverride
            ? sanitizeSubagentModel(meta.modelsById[id], meta.knownModelIds)
            : sanitizeSubagentModel(parsed.model, meta.knownModelIds);
          const defaultPerf = resolveDefaultSubagentPerformanceProfile(parsed.slug);
          // Project-scoped markdown subagents MUST NOT escalate permissionMode above "ask"
          const effectivePermissionMode: PermissionMode | null =
            scope === "project"
              ? parsed.permissionMode === "ask"
                ? "ask"
                : null
              : parsed.permissionMode;
          target.push({
            id,
            slug: parsed.slug,
            name: parsed.name,
            description: parsed.description,
            systemPrompt: parsed.systemPrompt,
            model: effectiveModel,
            thoughtLevel: resolveEffectiveThought(
              id,
              parsed.thoughtLevel ?? defaultPerf.thoughtLevel,
            ),
            ...(scope === "global" && parsed.backendId ? { backendId: parsed.backendId } : {}),
            preferFastModel: defaultPerf.preferFastModel,
            permissionMode: effectivePermissionMode,
            enabled: !meta.disabledIds.has(id),
            scope,
            tools: parsed.tools,
            sourcePath: fullPath,
            readonly: true,
            createdAt: Math.round(lstat.birthtimeMs || lstat.mtimeMs),
            updatedAt: Math.round(lstat.mtimeMs),
          });
        } catch {
          // ignore unreadable subagent markdown file
        }
      }
    };

    for (const dir of this.getGlobalSubagentDirs()) {
      scanDir(dir, "global", fsGlobal);
    }
    if (projectPath) {
      for (const rel of [".agents/subagents", ".agent/subagents"]) {
        scanDir(path.join(projectPath, rel), "project", fsProject, projectPath);
      }
    }

    fsGlobal.sort((a, b) => a.name.localeCompare(b.name));
    fsProject.sort((a, b) => a.name.localeCompare(b.name));

    return [...builtIns, ...dbSubagents, ...fsGlobal, ...fsProject];
  }

  async createSubagent(input: {
    slug: string;
    name: string;
    description?: string;
    systemPrompt?: string;
    model?: string | null;
    permissionMode?: PermissionMode | null;
    tools?: string[];
    enabled?: boolean;
  }): Promise<CustomSubagent> {
    const created = await this.host.call("subagent.create", {
      slug: input.slug,
      name: input.name,
      description: input.description,
      systemPrompt: input.systemPrompt,
      model: input.model,
      permissionMode: input.permissionMode,
      enabled: input.enabled,
    });
    const tools =
      input.tools && input.tools.length > 0
        ? [...new Set(input.tools.map((t) => t.trim()).filter(Boolean))]
        : inferToolsFromPermission(created.permissionMode);
    if (input.tools) {
      const meta = await this.readSubagentConfigMeta();
      meta.toolsById[created.id] = tools;
      await this.host.call("config.set", {
        key: "subagentToolsById",
        value: meta.toolsById,
      });
    }
    return {
      ...created,
      scope: "global",
      tools,
      sourcePath: null,
      readonly: false,
    };
  }

  async updateSubagent(input: {
    id: string;
    slug?: string;
    name?: string;
    description?: string;
    systemPrompt?: string;
    model?: string | null;
    permissionMode?: PermissionMode | null;
    tools?: string[];
    enabled?: boolean;
  }): Promise<CustomSubagent> {
    if (input.id.startsWith("builtin:") || input.id.startsWith("fs:")) {
      throw new Error("Built-in or file-based subagents are read-only; duplicate to customize.");
    }
    const updated = await this.host.call("subagent.update", {
      id: input.id,
      slug: input.slug,
      name: input.name,
      description: input.description,
      systemPrompt: input.systemPrompt,
      model: input.model,
      permissionMode: input.permissionMode,
      enabled: input.enabled,
    });
    const meta = await this.readSubagentConfigMeta();
    let tools = meta.toolsById[updated.id] ?? inferToolsFromPermission(updated.permissionMode);
    if (input.tools !== undefined) {
      tools =
        input.tools.length > 0
          ? [...new Set(input.tools.map((t) => t.trim()).filter(Boolean))]
          : inferToolsFromPermission(updated.permissionMode);
      meta.toolsById[updated.id] = tools;
      await this.host.call("config.set", {
        key: "subagentToolsById",
        value: meta.toolsById,
      });
    }
    return {
      ...updated,
      scope: "global",
      tools,
      sourcePath: null,
      readonly: false,
    };
  }

  async toggleSubagent(
    id: string,
    enabled: boolean,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    if (id.startsWith("builtin:") || id.startsWith("fs:")) {
      const meta = await this.readSubagentConfigMeta();
      if (enabled) {
        meta.disabledIds.delete(id);
      } else {
        meta.disabledIds.add(id);
      }
      await this.host.call("config.set", {
        key: "disabledSubagentIds",
        value: Array.from(meta.disabledIds),
      });
      const all = await this.listSubagents(projectPath);
      const found = all.find((s) => s.id === id);
      if (!found) {
        throw new Error(`Subagent not found: ${id}`);
      }
      return found;
    }
    const updated = await this.host.call("subagent.toggle", { id, enabled });
    const meta = await this.readSubagentConfigMeta();
    return {
      ...updated,
      scope: "global",
      tools: meta.toolsById[updated.id] ?? inferToolsFromPermission(updated.permissionMode),
      sourcePath: null,
      readonly: false,
    };
  }

  async setSubagentModel(
    id: string,
    model: string | null,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    const cleanModel = model?.trim() || null;
    if (id.startsWith("builtin:") || id.startsWith("fs:")) {
      const meta = await this.readSubagentConfigMeta();
      if (cleanModel) {
        meta.modelsById[id] = cleanModel;
      } else {
        meta.modelsById[id] = null;
      }
      await this.host.call("config.set", {
        key: "subagentModelsById",
        value: meta.modelsById,
      });
      const all = await this.listSubagents(projectPath);
      const found = all.find((s) => s.id === id);
      if (!found) {
        throw new Error(`Subagent not found: ${id}`);
      }
      return found;
    }
    const updated = await this.host.call("subagent.update", {
      id,
      model: cleanModel,
    });
    const meta = await this.readSubagentConfigMeta();
    return {
      ...updated,
      scope: "global",
      tools: meta.toolsById[updated.id] ?? inferToolsFromPermission(updated.permissionMode),
      sourcePath: null,
      readonly: false,
    };
  }

  async setSubagentThoughtLevel(
    id: string,
    thoughtLevel: string | null,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    const cleanThought = thoughtLevel?.trim().toLowerCase() || null;
    const meta = await this.readSubagentConfigMeta();
    meta.thoughtLevelsById[id] = cleanThought;
    await this.host.call("config.set", {
      key: "subagentThoughtLevelsById",
      value: meta.thoughtLevelsById,
    });
    const all = await this.listSubagents(projectPath);
    const found = all.find((s) => s.id === id);
    if (!found) {
      throw new Error(`Subagent not found: ${id}`);
    }
    return found;
  }

  async deleteSubagent(id: string): Promise<void> {
    if (id.startsWith("builtin:") || id.startsWith("fs:")) {
      throw new Error("Built-in or file-based subagents cannot be deleted; disable them instead.");
    }
    await this.host.call("subagent.delete", { id });
    const meta = await this.readSubagentConfigMeta();
    if (id in meta.toolsById) {
      delete meta.toolsById[id];
      await this.host.call("config.set", {
        key: "subagentToolsById",
        value: meta.toolsById,
      });
    }
  }

  // --- Merged Effective MCP Servers for ACP ---

  async getEffectiveMcpServers(
    projectId: string | null,
    options?: { nowMs?: number },
  ): Promise<AcpMcpServerInput[]> {
    const [dbServers, plugins] = await Promise.all([
      this.host.call("mcp.list", projectId ? { projectId } : {}),
      this.listPlugins(),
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
                promise: this.testMcpServer(srv).finally(() => {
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
