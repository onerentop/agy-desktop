import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AgyBinaryStatus } from "@agy-desktop/shared";

const execFileAsync = promisify(execFile);

export const MIN_COMPATIBLE_VERSION = [1, 5, 1] as const;
export const RECOMMENDED_VERSION = [1, 5, 12] as const;
export const MIN_SUPPORTED_AGY_VERSION = "1.5.1";
export const RECOMMENDED_AGY_VERSION = "1.5.12";
export const STEERING_VERSION = [1, 5, 0] as const;

export function parseAntigravityVersion(
  raw: string | null | undefined,
): [number, number, number] | null {
  if (!raw) return null;
  const match = /(?:v|agy_acp_server_)?(\d+)\.(\d+)\.(\d+)/.exec(raw.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): number {
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function isCompatibleAntigravityVersion(raw: string | null | undefined): boolean {
  const parsed = parseAntigravityVersion(raw);
  if (!parsed) return true;
  return compareVersions(parsed, MIN_COMPATIBLE_VERSION) >= 0;
}

export function classifyAntigravityVersion(
  found: boolean,
  raw: string | null | undefined,
): "missing" | "outdated" | "compatible" | "recommended" {
  if (!found) return "missing";
  const parsed = parseAntigravityVersion(raw);
  if (!parsed) return "compatible";
  if (compareVersions(parsed, MIN_COMPATIBLE_VERSION) < 0) return "outdated";
  if (compareVersions(parsed, RECOMMENDED_VERSION) >= 0) return "recommended";
  return "compatible";
}

export function supportsPromptSteering(raw: string | null | undefined): boolean {
  const parsed = parseAntigravityVersion(raw);
  return parsed !== null && compareVersions(parsed, STEERING_VERSION) >= 0;
}

function findOnPath(exeNames: string[]): string | null {
  const pathEnv = process.env.PATH ?? process.env.Path ?? "";
  const sep = process.platform === "win32" ? ";" : ":";
  for (const dir of pathEnv.split(sep)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    for (const exe of exeNames) {
      const candidate = path.join(trimmed, exe);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

interface BinaryIdentity {
  realPath: string;
  size: number;
  mtimeMs: number;
}

const BINARY_RESOLVE_CACHE_TTL_MS = 30_000;
let cachedBinaryResolve: {
  overrideKey: string;
  pathEnv: string;
  checkedAt: number;
  result: { found: boolean; path: string | null; source: "override" | "path" | "default" | null };
} | null = null;
let cachedBinaryVersion: {
  identity: BinaryIdentity;
  version: string;
} | null = null;

function readBinaryIdentity(binaryPath: string): BinaryIdentity | null {
  try {
    const realPath = fs.realpathSync(binaryPath);
    const stat = fs.statSync(realPath);
    if (!stat.isFile()) return null;
    return { realPath, size: stat.size, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

function sameBinaryIdentity(a: BinaryIdentity | null, b: BinaryIdentity | null): boolean {
  return Boolean(
    a && b && a.realPath === b.realPath && a.size === b.size && a.mtimeMs === b.mtimeMs,
  );
}

/**
 * Records a live version observed from an ACP `initialize` handshake (or explicit probe)
 * keyed by the executable's `(realPath, size, mtimeMs)` so subsequent status checks return
 * instantaneously without cold-spawning the ~245 MB `agy` binary.
 */
export function recordObservedAntigravityVersion(
  binaryPath: string | null | undefined,
  rawVersion: string | null | undefined,
): void {
  if (!binaryPath || !rawVersion) return;
  const parsed = parseAntigravityVersion(rawVersion);
  const version = parsed ? parsed.join(".") : rawVersion.trim();
  if (!version) return;
  const identity = readBinaryIdentity(binaryPath);
  if (!identity) return;
  cachedBinaryVersion = { identity, version };
}

export function clearAgyBinaryCache(): void {
  cachedBinaryResolve = null;
  cachedBinaryVersion = null;
}

export function resolveAgyBinary(overridePath?: string | null): {
  found: boolean;
  path: string | null;
  source: "override" | "path" | "default" | null;
} {
  const trimmed = overridePath?.trim() ?? "";
  const pathEnv = process.env.PATH ?? process.env.Path ?? "";
  const now = Date.now();
  if (
    cachedBinaryResolve &&
    cachedBinaryResolve.overrideKey === trimmed &&
    cachedBinaryResolve.pathEnv === pathEnv &&
    now - cachedBinaryResolve.checkedAt < BINARY_RESOLVE_CACHE_TTL_MS &&
    (!cachedBinaryResolve.result.path || fs.existsSync(cachedBinaryResolve.result.path))
  ) {
    return cachedBinaryResolve.result;
  }

  const finish = (result: {
    found: boolean;
    path: string | null;
    source: "override" | "path" | "default" | null;
  }) => {
    cachedBinaryResolve = { overrideKey: trimmed, pathEnv, checkedAt: now, result };
    return result;
  };

  if (trimmed) {
    if (process.platform === "win32") {
      const lower = trimmed.toLowerCase();
      const hasWinExt = [".exe", ".cmd", ".bat", ".com"].some((ext) => lower.endsWith(ext));
      const candidates = hasWinExt
        ? [trimmed]
        : [`${trimmed}.exe`, `${trimmed}.cmd`, `${trimmed}.bat`, `${trimmed}.com`, trimmed];
      for (const candidate of candidates) {
        try {
          if (fs.statSync(candidate).isFile()) {
            return finish({ found: true, path: candidate, source: "override" });
          }
        } catch {
          // continue
        }
      }
    } else if (fs.existsSync(trimmed)) {
      return finish({ found: true, path: trimmed, source: "override" });
    }
  }

  const exeNames = process.platform === "win32" ? ["agy.EXE", "agy.exe", "agy.cmd"] : ["agy"];
  const onPath = findOnPath(exeNames);
  if (onPath) {
    return finish({ found: true, path: onPath, source: "path" });
  }

  const defaults =
    process.platform === "win32"
      ? [
          path.join(
            process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
            "agy",
            "bin",
            "agy.EXE",
          ),
        ]
      : [
          path.join(os.homedir(), ".local", "bin", "agy"),
          "/usr/local/bin/agy",
          "/opt/homebrew/bin/agy",
        ];

  for (const candidate of defaults) {
    if (fs.existsSync(candidate)) {
      return finish({ found: true, path: candidate, source: "default" });
    }
  }

  return finish({ found: false, path: null, source: null });
}

const CMD_METACHAR_PATTERN = /[\r\n&|<>^%!"]/;

function quoteWinCmdToken(token: string): string {
  if (token.length === 0 || /[\s(),;=]/.test(token)) {
    return `"${token}"`;
  }
  return token;
}

export function resolveAgySpawnSpec(
  binaryPath: string,
  args: string[],
): { command: string; args: string[]; windowsVerbatimArguments?: boolean } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(binaryPath)) {
    if (CMD_METACHAR_PATTERN.test(binaryPath)) {
      throw new Error("Refusing to invoke .cmd/.bat binary with cmd.exe metacharacters in path");
    }
    for (const arg of args) {
      if (CMD_METACHAR_PATTERN.test(arg)) {
        throw new Error(
          "Refusing to invoke .cmd/.bat binary with cmd.exe metacharacters in arguments",
        );
      }
    }
    const comspec = process.env.ComSpec || "cmd.exe";
    const innerCmd = [quoteWinCmdToken(binaryPath), ...args.map(quoteWinCmdToken)].join(" ");
    return {
      command: comspec,
      args: ["/d", "/s", "/c", `"${innerCmd}"`],
      windowsVerbatimArguments: true,
    };
  }
  return { command: binaryPath, args };
}

const STANDALONE_AGY_ACP_SERVER_RE = /^agy[_-]acp[_-]server(?:\.(?:exe|cmd|bat))?$/i;

/**
 * Returns true when `binaryPath` points to the standalone Google Antigravity ACP server
 * distribution (`agy_acp_server` / `agy_acp_server.exe` from the official ACP Registry),
 * which runs stdio ACP directly without the `agy acp` subcommand or `--version` flag.
 */
export function isStandaloneAgyAcpServerBinary(binaryPath: string | null | undefined): boolean {
  if (!binaryPath) return false;
  // Use win32.basename so both `/` and `\` separators are handled consistently across Linux/macOS/Windows.
  const base = path.win32.basename(binaryPath.trim());
  return STANDALONE_AGY_ACP_SERVER_RE.test(base);
}

/**
 * Probes the local `agy` binary status & version. Reuses the cached version observed from
 * live ACP `initialize` handshakes (or a previous probe) whenever the binary's on-disk
 * `(realPath, size, mtimeMs)` identity is unchanged, avoiding redundant ~245 MB cold spawns.
 */
export async function probeAgyBinaryStatus(
  overridePath?: string | null,
  options?: { forceSpawn?: boolean },
): Promise<AgyBinaryStatus> {
  const resolved = resolveAgyBinary(overridePath);
  if (!resolved.found || !resolved.path) {
    return {
      found: false,
      path: null,
      source: null,
      version: null,
      compatible: false,
      minSupportedVersion: MIN_SUPPORTED_AGY_VERSION,
      recommendedVersion: RECOMMENDED_AGY_VERSION,
      versionStatus: "missing",
      warning: "未检测到 agy 可执行文件，请安装 Antigravity CLI 或手动指定路径。",
    };
  }

  const currentIdentity = readBinaryIdentity(resolved.path);
  if (
    !options?.forceSpawn &&
    cachedBinaryVersion &&
    sameBinaryIdentity(cachedBinaryVersion.identity, currentIdentity)
  ) {
    const versionStr = cachedBinaryVersion.version;
    const compatible = isCompatibleAntigravityVersion(versionStr);
    const versionStatus = classifyAntigravityVersion(true, versionStr);
    return {
      found: true,
      path: resolved.path,
      source: resolved.source,
      version: versionStr,
      compatible,
      minSupportedVersion: MIN_SUPPORTED_AGY_VERSION,
      recommendedVersion: RECOMMENDED_AGY_VERSION,
      versionStatus,
      ...(compatible
        ? {}
        : {
            warning: `检测到 agy 版本 ${versionStr} 低于最低兼容版本 ${MIN_SUPPORTED_AGY_VERSION}，请升级 Antigravity CLI。`,
          }),
    };
  }

  if (isStandaloneAgyAcpServerBinary(resolved.path)) {
    return {
      found: true,
      path: resolved.path,
      source: resolved.source,
      version: null,
      compatible: true,
      minSupportedVersion: MIN_SUPPORTED_AGY_VERSION,
      recommendedVersion: RECOMMENDED_AGY_VERSION,
      versionStatus: "compatible",
    };
  }

  try {
    const spec = resolveAgySpawnSpec(resolved.path, ["--version"]);
    const { stdout } = await execFileAsync(spec.command, spec.args, {
      timeout: 30_000,
      windowsHide: true,
      windowsVerbatimArguments: spec.windowsVerbatimArguments,
    });
    const parsed = parseAntigravityVersion(stdout);
    const versionStr = parsed ? parsed.join(".") : stdout.trim() || null;
    if (versionStr && currentIdentity) {
      cachedBinaryVersion = { identity: currentIdentity, version: versionStr };
    }
    const compatible = isCompatibleAntigravityVersion(versionStr);
    const versionStatus = classifyAntigravityVersion(true, versionStr);
    return {
      found: true,
      path: resolved.path,
      source: resolved.source,
      version: versionStr,
      compatible,
      minSupportedVersion: MIN_SUPPORTED_AGY_VERSION,
      recommendedVersion: RECOMMENDED_AGY_VERSION,
      versionStatus,
      ...(compatible
        ? {}
        : {
            warning: `检测到 agy 版本 ${versionStr ?? "unknown"} 低于最低兼容版本 ${MIN_SUPPORTED_AGY_VERSION}，请升级 Antigravity CLI。`,
          }),
    };
  } catch (err) {
    return {
      found: true,
      path: resolved.path,
      source: resolved.source,
      version: null,
      compatible: true,
      minSupportedVersion: MIN_SUPPORTED_AGY_VERSION,
      recommendedVersion: RECOMMENDED_AGY_VERSION,
      versionStatus: "compatible",
      warning: `版本探测失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
