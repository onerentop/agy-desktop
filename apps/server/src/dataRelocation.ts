import fs from "node:fs";
import path from "node:path";
import type {
  StorageCleanupResult,
  StorageInfo,
  StorageRelocateResult,
} from "@agy-desktop/shared";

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

const STORAGE_INFO_CACHE_TTL_MS = 60_000;
const ASYNC_STAT_CONCURRENCY = 32;
const ASYNC_COPY_CONCURRENCY = 16;

interface CachedStorageInfoEntry {
  info: StorageInfo;
  cachedAt: number;
}

const storageInfoCache = new Map<string, CachedStorageInfoEntry>();
const storageInfoInFlight = new Map<string, Promise<StorageInfo>>();

export function invalidateStorageInfoCache(dir?: string): void {
  if (!dir) {
    storageInfoCache.clear();
    return;
  }
  storageInfoCache.delete(normalizePathForCompare(dir));
}

async function getDirSizeBytesAsync(targetPath: string): Promise<number> {
  let rootStat: fs.Stats;
  try {
    rootStat = await fs.promises.lstat(targetPath);
  } catch {
    return 0;
  }
  if (rootStat.isSymbolicLink()) return 0;
  if (rootStat.isFile()) return rootStat.size;
  if (!rootStat.isDirectory()) return 0;

  let total = 0;
  const dirQueue: string[] = [targetPath];
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < dirQueue.length) {
      const currentDir = dirQueue[cursor++]!;
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
      } catch {
        continue;
      }
      const filePaths: string[] = [];
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          dirQueue.push(full);
        } else if (entry.isFile()) {
          filePaths.push(full);
        }
      }
      if (filePaths.length > 0) {
        const stats = await Promise.all(
          filePaths.map((p) => fs.promises.lstat(p).catch(() => null)),
        );
        for (const st of stats) {
          if (st && !st.isSymbolicLink()) {
            total += st.size;
          }
        }
      }
    }
  };

  // Start one worker first to seed initial subdirectories, then fan out bounded workers
  const firstDir = dirQueue[cursor++]!;
  try {
    const entries = await fs.promises.readdir(firstDir, { withFileTypes: true });
    const filePaths: string[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(firstDir, entry.name);
      if (entry.isDirectory()) {
        dirQueue.push(full);
      } else if (entry.isFile()) {
        filePaths.push(full);
      }
    }
    if (filePaths.length > 0) {
      const stats = await Promise.all(
        filePaths.map((p) => fs.promises.lstat(p).catch(() => null)),
      );
      for (const st of stats) {
        if (st && !st.isSymbolicLink()) {
          total += st.size;
        }
      }
    }
  } catch {
    return 0;
  }

  const remaining = dirQueue.length - cursor;
  if (remaining > 0) {
    const workerCount = Math.min(ASYNC_STAT_CONCURRENCY, Math.max(4, remaining));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  return total;
}

/**
 * Non-blocking storage usage scanner backed by libuv async I/O, bounded concurrency,
 * single-flight deduplication, and a 60s TTL cache so opening Settings -> Storage never freezes Electron.
 */
export async function computeStorageInfoAsync(
  defaultDataDir: string,
  activeDataDir: string,
  options?: { force?: boolean },
): Promise<StorageInfo> {
  const defaultAbs = path.resolve(defaultDataDir);
  const activeAbs = path.resolve(activeDataDir);
  const cacheKey = normalizePathForCompare(activeAbs);

  if (!options?.force) {
    const cached = storageInfoCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < STORAGE_INFO_CACHE_TTL_MS) {
      return cached.info;
    }
    const inflight = storageInfoInFlight.get(cacheKey);
    if (inflight) {
      return inflight;
    }
  }

  const task = (async (): Promise<StorageInfo> => {
    const dbPath = path.join(activeAbs, "data", "agy-desktop.sqlite");
    const [
      dbMain,
      dbWal,
      dbShm,
      pluginsSizeBytes,
      logsSizeBytes,
      profilesSizeBytes,
      secretsSizeBytes,
      dataPlansBytes,
      rootPlansBytes,
      voiceModelsBytes,
      screenshotsBytes,
      instructionsBytes,
    ] = await Promise.all([
      getDirSizeBytesAsync(dbPath),
      getDirSizeBytesAsync(`${dbPath}-wal`),
      getDirSizeBytesAsync(`${dbPath}-shm`),
      getDirSizeBytesAsync(path.join(activeAbs, "plugins")),
      getDirSizeBytesAsync(path.join(activeAbs, "logs")),
      getDirSizeBytesAsync(path.join(activeAbs, "profiles")),
      getDirSizeBytesAsync(path.join(activeAbs, "secrets")),
      getDirSizeBytesAsync(path.join(activeAbs, "data", "plans")),
      getDirSizeBytesAsync(path.join(activeAbs, "plans")),
      getDirSizeBytesAsync(path.join(activeAbs, "voice-models")),
      getDirSizeBytesAsync(path.join(activeAbs, "browser-screenshots")),
      getDirSizeBytesAsync(path.join(activeAbs, "instructions.md")),
    ]);

    const dbSizeBytes = dbMain + dbWal + dbShm;
    const plansSizeBytes = dataPlansBytes + rootPlansBytes;
    const info: StorageInfo = {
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
    storageInfoCache.set(cacheKey, { info, cachedAt: Date.now() });
    return info;
  })().finally(() => {
    if (storageInfoInFlight.get(cacheKey) === task) {
      storageInfoInFlight.delete(cacheKey);
    }
  });

  storageInfoInFlight.set(cacheKey, task);
  return task;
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

async function copyTreeWithoutSymlinksAsync(src: string, dest: string): Promise<void> {
  let rootStat: fs.Stats;
  try {
    rootStat = await fs.promises.lstat(src);
  } catch {
    return;
  }
  if (rootStat.isSymbolicLink()) return;
  if (rootStat.isFile()) {
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.copyFile(src, dest);
    return;
  }
  if (!rootStat.isDirectory()) return;

  const filesToCopy: Array<{ src: string; dest: string }> = [];
  const dirQueue: Array<{ src: string; dest: string }> = [{ src, dest }];
  let cursor = 0;

  while (cursor < dirQueue.length) {
    const item = dirQueue[cursor++]!;
    await fs.promises.mkdir(item.dest, { recursive: true });
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(item.src, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const nextSrc = path.join(item.src, entry.name);
      const nextDest = path.join(item.dest, entry.name);
      if (entry.isDirectory()) {
        dirQueue.push({ src: nextSrc, dest: nextDest });
      } else if (entry.isFile()) {
        filesToCopy.push({ src: nextSrc, dest: nextDest });
      }
    }
  }

  let fileIdx = 0;
  const copyWorker = async (): Promise<void> => {
    while (fileIdx < filesToCopy.length) {
      const pair = filesToCopy[fileIdx++]!;
      await fs.promises.copyFile(pair.src, pair.dest);
    }
  };
  if (filesToCopy.length > 0) {
    const workers = Math.min(ASYNC_COPY_CONCURRENCY, filesToCopy.length);
    await Promise.all(Array.from({ length: workers }, () => copyWorker()));
  }
}

export async function relocateDataDirAsync(input: {
  defaultDataDir: string;
  currentDataDir: string;
  targetDir: string;
}): Promise<StorageRelocateResult> {
  const safeTarget = validateRelocationTarget(input.currentDataDir, input.targetDir);

  for (const item of MANAGED_DATA_ITEMS) {
    const src = path.join(input.currentDataDir, item);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(safeTarget, item);
    await copyTreeWithoutSymlinksAsync(src, dst);
  }

  const srcDb = path.join(input.currentDataDir, "data", "agy-desktop.sqlite");
  const dstDb = path.join(safeTarget, "data", "agy-desktop.sqlite");
  if (fs.existsSync(srcDb)) {
    const [srcStat, dstStat] = await Promise.all([
      fs.promises.stat(srcDb),
      fs.promises.stat(dstDb).catch(() => null),
    ]);
    if (!dstStat || dstStat.size !== srcStat.size) {
      throw new Error("Database verification failed after copying to target directory.");
    }
    for (const suffix of ["-wal", "-shm"] as const) {
      const srcSidecar = `${srcDb}${suffix}`;
      const dstSidecar = `${dstDb}${suffix}`;
      if (!fs.existsSync(srcSidecar) && fs.existsSync(dstSidecar)) {
        await fs.promises.rm(dstSidecar, { force: true });
      }
    }
  }

  const pointerPath = path.join(path.resolve(input.defaultDataDir), DATA_DIR_POINTER_FILE);
  await fs.promises.mkdir(path.dirname(pointerPath), { recursive: true });
  const pointer: DataDirPointer = {
    dataDir: safeTarget,
    updatedAt: Date.now(),
  };
  await fs.promises.writeFile(pointerPath, `${JSON.stringify(pointer, null, 2)}\n`, "utf8");
  invalidateStorageInfoCache();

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
  invalidateStorageInfoCache();
  return {
    ok: true,
    newDataDir: defaultAbs,
    requiresRestart: true,
  };
}

const DEFAULT_STEP_FRAGMENTS_MIN_AGE_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_EMPTY_BRAIN_MIN_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEFAULT_SCREENSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DEFAULT_CRASH_LOG_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const EMPTY_BRAIN_MAX_FILES = 3;
const EMPTY_BRAIN_MAX_BYTES = 50 * 1024;

interface SubtreeSummary {
  bytes: number;
  files: number;
  dirs: number;
  newestMtimeMs: number;
  hasSubstantialTranscript: boolean;
}

async function inspectSubtreeAsync(targetPath: string): Promise<SubtreeSummary | null> {
  let rootStat: fs.Stats;
  try {
    rootStat = await fs.promises.lstat(targetPath);
  } catch {
    return null;
  }
  if (rootStat.isSymbolicLink()) return null;
  if (rootStat.isFile()) {
    return {
      bytes: rootStat.size,
      files: 1,
      dirs: 0,
      newestMtimeMs: rootStat.mtimeMs,
      hasSubstantialTranscript:
        path.basename(targetPath) === "transcript.jsonl" && rootStat.size > 256,
    };
  }
  if (!rootStat.isDirectory()) return null;

  let bytes = 0;
  let files = 0;
  let dirs = 1;
  let newestMtimeMs = rootStat.mtimeMs;
  let hasSubstantialTranscript = false;
  const queue: string[] = [targetPath];
  let cursor = 0;

  while (cursor < queue.length) {
    const cur = queue[cursor++]!;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        dirs += 1;
        queue.push(full);
      } else if (entry.isFile()) {
        try {
          const st = await fs.promises.lstat(full);
          if (st.isSymbolicLink()) continue;
          files += 1;
          bytes += st.size;
          if (st.mtimeMs > newestMtimeMs) newestMtimeMs = st.mtimeMs;
          if (
            (entry.name === "transcript.jsonl" || entry.name === "transcript_full.jsonl") &&
            st.size > 256
          ) {
            hasSubstantialTranscript = true;
          }
        } catch {
          // ignore
        }
      }
    }
  }

  return { bytes, files, dirs, newestMtimeMs, hasSubstantialTranscript };
}

async function safeRemoveTreeAsync(
  targetPath: string,
  summary: SubtreeSummary,
): Promise<{ removed: boolean; bytes: number; files: number; dirs: number }> {
  try {
    const st = await fs.promises.lstat(targetPath);
    if (st.isSymbolicLink()) {
      return { removed: false, bytes: 0, files: 0, dirs: 0 };
    }
    await fs.promises.rm(targetPath, { recursive: true, force: true, maxRetries: 2 });
    return {
      removed: true,
      bytes: summary.bytes,
      files: summary.files,
      dirs: summary.dirs,
    };
  } catch {
    return { removed: false, bytes: 0, files: 0, dirs: 0 };
  }
}

/**
 * Safely cleans redundant runtime fragments (expired ACP tool `steps/` output directories,
 * abandoned empty brain directories, legacy nested `profiles/<slug>/profiles` remnants,
 * and expired screenshots/logs) while strictly preserving SQLite DB, conversations, secrets,
 * plugins, voice models, and active/recent sessions.
 */
export async function cleanupStorageFragmentsAsync(
  activeDataDir: string,
  options?: {
    protectSessionIds?: Iterable<string>;
    nowMs?: number;
    stepMinAgeMs?: number;
    emptyBrainMinAgeMs?: number;
    screenshotMaxAgeMs?: number;
    crashLogMaxAgeMs?: number;
  },
): Promise<StorageCleanupResult> {
  const activeAbs = path.resolve(activeDataDir);
  const now = options?.nowMs ?? Date.now();
  const stepMinAgeMs = options?.stepMinAgeMs ?? DEFAULT_STEP_FRAGMENTS_MIN_AGE_MS;
  const emptyBrainMinAgeMs = options?.emptyBrainMinAgeMs ?? DEFAULT_EMPTY_BRAIN_MIN_AGE_MS;
  const screenshotMaxAgeMs = options?.screenshotMaxAgeMs ?? DEFAULT_SCREENSHOT_MAX_AGE_MS;
  const crashLogMaxAgeMs = options?.crashLogMaxAgeMs ?? DEFAULT_CRASH_LOG_MAX_AGE_MS;
  const protectedIds = new Set<string>(
    Array.from(options?.protectSessionIds ?? [], (id) => id.trim()).filter(Boolean),
  );

  let freedBytes = 0;
  let removedFiles = 0;
  let removedDirs = 0;
  const details = {
    stepFragmentsDirs: 0,
    emptyBrainSessions: 0,
    nestedProfileDirs: 0,
    oldScreenshots: 0,
    oldCrashLogs: 0,
  };

  // 1. Scan profiles/* for nested legacy profiles/, brain/*/steps/, empty brain dirs, and old crash/log files
  const profilesRoot = path.join(activeAbs, "profiles");
  let profileEntries: fs.Dirent[] = [];
  try {
    profileEntries = await fs.promises.readdir(profilesRoot, { withFileTypes: true });
  } catch {
    profileEntries = [];
  }

  for (const pEntry of profileEntries) {
    if (!pEntry.isDirectory() || pEntry.isSymbolicLink()) continue;
    const profileDir = path.join(profilesRoot, pEntry.name);

    // 1a. Remove accidental legacy nested `<profile>/profiles` directory
    const nestedProfiles = path.join(profileDir, "profiles");
    const nestedSummary = await inspectSubtreeAsync(nestedProfiles);
    if (nestedSummary) {
      const rmRes = await safeRemoveTreeAsync(nestedProfiles, nestedSummary);
      if (rmRes.removed) {
        freedBytes += rmRes.bytes;
        removedFiles += rmRes.files;
        removedDirs += rmRes.dirs;
        details.nestedProfileDirs += 1;
      }
    }

    const acpDir = path.join(profileDir, "antigravity-acp");

    // 1b. Clean expired `brain/<convId>/.system_generated/steps` & abandoned tiny brain dirs
    const brainDir = path.join(acpDir, "brain");
    let convEntries: fs.Dirent[] = [];
    try {
      convEntries = await fs.promises.readdir(brainDir, { withFileTypes: true });
    } catch {
      convEntries = [];
    }

    for (const cEntry of convEntries) {
      if (!cEntry.isDirectory() || cEntry.isSymbolicLink()) continue;
      if (protectedIds.has(cEntry.name)) continue;
      const convDir = path.join(brainDir, cEntry.name);

      // Remove `.system_generated/steps` fragments older than `stepMinAgeMs`
      const stepsDir = path.join(convDir, ".system_generated", "steps");
      const stepsSummary = await inspectSubtreeAsync(stepsDir);
      if (stepsSummary && now - stepsSummary.newestMtimeMs >= stepMinAgeMs) {
        const rmSteps = await safeRemoveTreeAsync(stepsDir, stepsSummary);
        if (rmSteps.removed) {
          freedBytes += rmSteps.bytes;
          removedFiles += rmSteps.files;
          removedDirs += rmSteps.dirs;
          details.stepFragmentsDirs += Math.max(1, rmSteps.dirs);
        }
      }

      // Check whether the conversation brain dir itself is an abandoned empty/warmup stub
      const convSummary = await inspectSubtreeAsync(convDir);
      if (
        convSummary &&
        !convSummary.hasSubstantialTranscript &&
        convSummary.files <= EMPTY_BRAIN_MAX_FILES &&
        convSummary.bytes < EMPTY_BRAIN_MAX_BYTES &&
        now - convSummary.newestMtimeMs >= emptyBrainMinAgeMs
      ) {
        const rmConv = await safeRemoveTreeAsync(convDir, convSummary);
        if (rmConv.removed) {
          freedBytes += rmConv.bytes;
          removedFiles += rmConv.files;
          removedDirs += rmConv.dirs;
          details.emptyBrainSessions += 1;
        }
      }
    }

    // 1c. Remove expired crash dumps & archived ACP logs (> 14 days)
    for (const sub of ["crashes", "log"] as const) {
      const subDir = path.join(acpDir, sub);
      let subEntries: fs.Dirent[] = [];
      try {
        subEntries = await fs.promises.readdir(subDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of subEntries) {
        if (!entry.isFile() || entry.isSymbolicLink()) continue;
        const filePath = path.join(subDir, entry.name);
        try {
          const st = await fs.promises.lstat(filePath);
          if (st.isSymbolicLink() || now - st.mtimeMs < crashLogMaxAgeMs) continue;
          await fs.promises.unlink(filePath);
          freedBytes += st.size;
          removedFiles += 1;
          details.oldCrashLogs += 1;
        } catch {
          // ignore locked log files
        }
      }
    }
  }

  // 2. Remove expired browser debug screenshots (> 7 days)
  const screenshotsDir = path.join(activeAbs, "browser-screenshots");
  let shotEntries: fs.Dirent[] = [];
  try {
    shotEntries = await fs.promises.readdir(screenshotsDir, { withFileTypes: true });
  } catch {
    shotEntries = [];
  }
  for (const entry of shotEntries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    const filePath = path.join(screenshotsDir, entry.name);
    try {
      const st = await fs.promises.lstat(filePath);
      if (st.isSymbolicLink() || now - st.mtimeMs < screenshotMaxAgeMs) continue;
      await fs.promises.unlink(filePath);
      freedBytes += st.size;
      removedFiles += 1;
      details.oldScreenshots += 1;
    } catch {
      // ignore
    }
  }

  invalidateStorageInfoCache(activeAbs);

  return {
    ok: true,
    freedBytes,
    removedFiles,
    removedDirs,
    details,
  };
}
