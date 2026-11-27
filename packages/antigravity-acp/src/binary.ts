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

const BINARY_RESOLVE_CACHE_TTL_MS = 30_000;
let cachedBinaryResolve: {
  overrideKey: string;
  pathEnv: string;
  checkedAt: number;
  result: { found: boolean; path: string | null; source: "override" | "path" | "default" | null };
} | null = null;

export function clearAgyBinaryCache(): void {
  cachedBinaryResolve = null;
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

  if (trimmed && fs.existsSync(trimmed)) {
    return finish({ found: true, path: trimmed, source: "override" });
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

export function resolveAgySpawnSpec(
  binaryPath: string,
  args: string[],
): { command: string; args: string[] } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(binaryPath)) {
    const comspec = process.env.ComSpec || "cmd.exe";
    return { command: comspec, args: ["/d", "/c", binaryPath, ...args] };
  }
  return { command: binaryPath, args };
}

/**
 * Explicitly probes `<binaryPath> --version`. Only call on user-initiated settings checks,
 * never inside periodic background health loops (agy is a PyInstaller single-file binary).
 */
export async function probeAgyBinaryStatus(overridePath?: string | null): Promise<AgyBinaryStatus> {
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

  try {
    const spec = resolveAgySpawnSpec(resolved.path, ["--version"]);
    const { stdout } = await execFileAsync(spec.command, spec.args, {
      timeout: 30_000,
      windowsHide: true,
    });
    const parsed = parseAntigravityVersion(stdout);
    const versionStr = parsed ? parsed.join(".") : stdout.trim() || null;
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
