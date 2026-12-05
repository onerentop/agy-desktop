import fs from "node:fs";
import path from "node:path";

const UNC_PATH_RE = /^(\\\\|\/\/)/;
const WINDOWS_RESERVED_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function normalizeAdditionalDirs(dirs?: string[]): string[] {
  if (!dirs || dirs.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of dirs) {
    const trimmed = raw.trim();
    if (!trimmed || !path.isAbsolute(trimmed)) continue;
    const key = process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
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

export function normalizeRelativeReadPath(root: string, requestedPath: string): string | null {
  const trimmedRoot = (root ?? "").trim();
  const trimmedReq = (requestedPath ?? "").trim();
  if (!trimmedRoot || !trimmedReq) return null;
  if (trimmedRoot.includes("\0") || trimmedReq.includes("\0")) return null;
  if (UNC_PATH_RE.test(trimmedRoot) || UNC_PATH_RE.test(trimmedReq)) return null;

  const normalizedRoot = path.resolve(trimmedRoot);
  const resolved = path.resolve(normalizedRoot, trimmedReq);
  if (!isContainedWithTrailingSep(normalizedRoot, resolved)) {
    return null;
  }
  const rel = path.relative(normalizedRoot, resolved);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return null;
  }
  if (hasWindowsReservedSegment(rel)) {
    return null;
  }

  // Walk each segment under root with lstatSync to block symlinks, NTFS junctions, and dangling links
  let rootReal: string | null = null;
  try {
    const rootLstat = fs.lstatSync(normalizedRoot);
    if (rootLstat.isSymbolicLink() || !rootLstat.isDirectory()) {
      return null;
    }
    rootReal = fs.realpathSync(normalizedRoot);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      return null;
    }
  }

  if (rootReal) {
    const segments = rel ? rel.split(/[\\/]+/).filter(Boolean) : [];
    let curr = normalizedRoot;
    let deepestExisting = normalizedRoot;
    for (const seg of segments) {
      curr = path.join(curr, seg);
      try {
        const st = fs.lstatSync(curr);
        if (st.isSymbolicLink()) {
          return null;
        }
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
      if (!isContainedWithTrailingSep(rootReal, existingReal)) {
        return null;
      }
      if (deepestExisting === resolved) {
        if (!isContainedWithTrailingSep(rootReal, existingReal)) {
          return null;
        }
      }
    } catch {
      return null;
    }
  }

  return rel;
}
