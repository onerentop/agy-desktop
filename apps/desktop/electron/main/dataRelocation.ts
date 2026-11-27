import fs from "node:fs";
import path from "node:path";
import type { StorageInfo, StorageRelocateResult } from "@agy-desktop/shared";

export const DATA_DIR_POINTER_FILE = "data-dir-pointer.json";

interface DataDirPointer {
  dataDir: string;
  updatedAt: number;
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isSameOrNested(parentDir: string, childDir: string): boolean {
  const p = normalizePathForCompare(parentDir);
  const c = normalizePathForCompare(childDir);
  if (p === c) return true;
  const rel = path.relative(p, c);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Reads `data-dir-pointer.json` inside the fixed default Electron `userData` folder.
 * Falls back cleanly to `defaultUserDataDir` if absent, corrupt, or unreadable.
 */
export function readEffectiveDataDir(defaultUserDataDir: string): {
  dataDir: string;
  isRelocated: boolean;
} {
  const defaultResolved = path.resolve(defaultUserDataDir);
  const pointerPath = path.join(defaultResolved, DATA_DIR_POINTER_FILE);
  if (!fs.existsSync(pointerPath)) {
    return { dataDir: defaultResolved, isRelocated: false };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(pointerPath, "utf8")) as Partial<DataDirPointer>;
    const candidate = typeof raw.dataDir === "string" ? raw.dataDir.trim() : "";
    if (!candidate || !path.isAbsolute(candidate)) {
      return { dataDir: defaultResolved, isRelocated: false };
    }
    const resolved = path.resolve(candidate);
    if (normalizePathForCompare(resolved) === normalizePathForCompare(defaultResolved)) {
      return { dataDir: defaultResolved, isRelocated: false };
    }
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      fs.accessSync(resolved, fs.constants.R_OK | fs.constants.W_OK);
      return { dataDir: resolved, isRelocated: true };
    }
  } catch {
    // Fall back to default location
  }
  return { dataDir: defaultResolved, isRelocated: false };
}

/**
 * Strictly validates a target relocation directory against self/nested loops, symlinks, and writability.
 */
export function validateRelocationTarget(currentDir: string, targetDir: string): string {
  const trimmed = targetDir.trim();
  if (!trimmed || !path.isAbsolute(trimmed)) {
    throw new Error("Target data directory must be an absolute path.");
  }

  const currentAbs = path.resolve(currentDir);
  const targetAbs = path.resolve(trimmed);

  // Reject symlink target to prevent escape / circular links
  if (fs.existsSync(targetAbs)) {
    const lstat = fs.lstatSync(targetAbs);
    if (lstat.isSymbolicLink()) {
      throw new Error("Target directory cannot be a symbolic link.");
    }
    if (!lstat.isDirectory()) {
      throw new Error("Target path exists and is not a directory.");
    }
  }

  const currentReal = fs.existsSync(currentAbs) ? fs.realpathSync(currentAbs) : currentAbs;
  const targetReal = fs.existsSync(targetAbs) ? fs.realpathSync(targetAbs) : targetAbs;

  if (normalizePathForCompare(currentReal) === normalizePathForCompare(targetReal)) {
    throw new Error("Target directory is identical to the current data directory.");
  }
  if (isSameOrNested(currentReal, targetReal)) {
    throw new Error("Target directory cannot be nested inside the current data directory.");
  }
  if (isSameOrNested(targetReal, currentReal)) {
    throw new Error("Current data directory cannot be nested inside the target directory.");
  }

  fs.mkdirSync(targetAbs, { recursive: true });
  // Probe write permission explicitly
  const probeFile = path.join(targetAbs, `.agy-write-probe-${Date.now()}.tmp`);
  try {
    fs.writeFileSync(probeFile, "ok", "utf8");
    fs.rmSync(probeFile, { force: true });
  } catch {
    throw new Error(`Target directory is not writable: ${targetAbs}`);
  }

  return fs.realpathSync(targetAbs);
}

function getDirSizeBytes(targetPath: string): number {
  if (!fs.existsSync(targetPath)) return 0;
  let total = 0;
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) return 0;
    if (stat.isFile()) return stat.size;
    if (!stat.isDirectory()) return 0;
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      const full = path.join(targetPath, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore
        }
      } else if (entry.isDirectory()) {
        total += getDirSizeBytes(full);
      }
    }
  } catch {
    // ignore
  }
  return total;
}

export function computeStorageInfo(defaultDataDir: string, activeDataDir: string): StorageInfo {
  const defaultAbs = path.resolve(defaultDataDir);
  const activeAbs = path.resolve(activeDataDir);
  const dbPath = path.join(activeAbs, "data", "agy-desktop.sqlite");
  const dbWalPath = `${dbPath}-wal`;
  const dbShmPath = `${dbPath}-shm`;
  const dbSizeBytes =
    getDirSizeBytes(dbPath) + getDirSizeBytes(dbWalPath) + getDirSizeBytes(dbShmPath);
  const pluginsSizeBytes = getDirSizeBytes(path.join(activeAbs, "plugins"));
  const logsSizeBytes = getDirSizeBytes(path.join(activeAbs, "logs"));
  const profilesSizeBytes = getDirSizeBytes(path.join(activeAbs, "profiles"));
  const secretsSizeBytes = getDirSizeBytes(path.join(activeAbs, "secrets"));
  const plansSizeBytes =
    getDirSizeBytes(path.join(activeAbs, "data", "plans")) +
    getDirSizeBytes(path.join(activeAbs, "plans"));
  const voiceModelsBytes = getDirSizeBytes(path.join(activeAbs, "voice-models"));
  const screenshotsBytes = getDirSizeBytes(path.join(activeAbs, "browser-screenshots"));
  const instructionsBytes = getDirSizeBytes(path.join(activeAbs, "instructions.md"));

  return {
    dataDir: activeAbs,
    defaultDataDir: defaultAbs,
    isRelocated: normalizePathForCompare(defaultAbs) !== normalizePathForCompare(activeAbs),
    dbSizeBytes,
    pluginsSizeBytes,
    logsSizeBytes,
    totalSizeBytes:
      dbSizeBytes +
      pluginsSizeBytes +
      logsSizeBytes +
      profilesSizeBytes +
      secretsSizeBytes +
      plansSizeBytes +
      voiceModelsBytes +
      screenshotsBytes +
      instructionsBytes,
  };
}

function copyTreeWithoutSymlinks(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  const stat = fs.lstatSync(src);
  if (stat.isSymbolicLink()) return;
  if (stat.isFile()) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    return;
  }
  if (!stat.isDirectory()) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    copyTreeWithoutSymlinks(path.join(src, entry.name), path.join(dest, entry.name));
  }
}

const MANAGED_DATA_ITEMS = [
  "data",
  "plugins",
  "profiles",
  "secrets",
  "plans",
  "logs",
  "voice-models",
  "browser-screenshots",
  "instructions.md",
];

/**
 * Safely copies managed application data from `currentDataDir` to `targetDir`, verifies SQLite DB
 * integrity copy, writes `data-dir-pointer.json` in `defaultDataDir`, and preserves the source backup.
 */
export function relocateDataDir(input: {
  defaultDataDir: string;
  currentDataDir: string;
  targetDir: string;
}): StorageRelocateResult {
  const safeTarget = validateRelocationTarget(input.currentDataDir, input.targetDir);

  for (const item of MANAGED_DATA_ITEMS) {
    const src = path.join(input.currentDataDir, item);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(safeTarget, item);
    copyTreeWithoutSymlinks(src, dst);
  }

  // Verify database copy if source DB exists, and remove any stale target -wal/-shm sidecars
  const srcDb = path.join(input.currentDataDir, "data", "agy-desktop.sqlite");
  const dstDb = path.join(safeTarget, "data", "agy-desktop.sqlite");
  if (fs.existsSync(srcDb)) {
    if (!fs.existsSync(dstDb) || fs.statSync(dstDb).size !== fs.statSync(srcDb).size) {
      throw new Error("Database verification failed after copying to target directory.");
    }
    for (const suffix of ["-wal", "-shm"] as const) {
      const srcSidecar = `${srcDb}${suffix}`;
      const dstSidecar = `${dstDb}${suffix}`;
      if (!fs.existsSync(srcSidecar) && fs.existsSync(dstSidecar)) {
        fs.rmSync(dstSidecar, { force: true });
      }
    }
  }

  const pointerPath = path.join(path.resolve(input.defaultDataDir), DATA_DIR_POINTER_FILE);
  fs.mkdirSync(path.dirname(pointerPath), { recursive: true });
  const pointer: DataDirPointer = {
    dataDir: safeTarget,
    updatedAt: Date.now(),
  };
  fs.writeFileSync(pointerPath, `${JSON.stringify(pointer, null, 2)}\n`, "utf8");

  return {
    ok: true,
    newDataDir: safeTarget,
    requiresRestart: true,
  };
}

export function resetDataDirToDefault(defaultDataDir: string): StorageRelocateResult {
  const defaultAbs = path.resolve(defaultDataDir);
  const pointerPath = path.join(defaultAbs, DATA_DIR_POINTER_FILE);
  if (fs.existsSync(pointerPath)) {
    fs.rmSync(pointerPath, { force: true });
  }
  return {
    ok: true,
    newDataDir: defaultAbs,
    requiresRestart: true,
  };
}
