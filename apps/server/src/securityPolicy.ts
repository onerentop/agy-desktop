import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PREVIEW_SESSION_PARTITION = "persist:preview";
export const UNC_PATH_RE = /^(\\\\|\/\/)/;

let runtimeExpectedRendererIndexUrls: string[] | null = null;

export function setRuntimeExpectedRendererIndexUrls(urls: string[] | null): void {
  runtimeExpectedRendererIndexUrls = urls;
}

function resolveMainModuleDir(): string | null {
  if (typeof __dirname === "string" && __dirname.length > 0) {
    return __dirname;
  }
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return null;
  }
}

function normalizeFileUrlPathname(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "file:") return null;
    if (parsed.hostname && parsed.hostname.toLowerCase() !== "localhost") {
      return null;
    }
    const decoded = decodeURIComponent(parsed.pathname);
    if (decoded.includes("\0")) return null;
    return process.platform === "win32" ? decoded.toLowerCase() : decoded;
  } catch {
    return null;
  }
}

export function getDefaultAppRendererIndexFileUrls(
  appInstance?: { getAppPath?: () => string } | null,
): string[] {
  const urls = new Set<string>();
  const mainDir = resolveMainModuleDir();
  if (mainDir) {
    urls.add(pathToFileURL(path.resolve(mainDir, "../renderer/index.html")).href);
  }
  try {
    const appPath = appInstance?.getAppPath?.();
    if (appPath) {
      urls.add(pathToFileURL(path.resolve(appPath, "out/renderer/index.html")).href);
    }
  } catch {
    // ignore if Electron app is unavailable
  }
  return Array.from(urls);
}

export function getDefaultAppRendererIndexFileUrl(
  appInstance?: { getAppPath?: () => string } | null,
): string {
  const urls = getDefaultAppRendererIndexFileUrls(appInstance);
  return urls[0] ?? pathToFileURL(path.resolve("out/renderer/index.html")).href;
}

export function isAppRendererOrigin(
  requestingUrl: string | undefined | null,
  devRendererUrl?: string,
  expectedIndexFileUrl?: string,
): boolean {
  if (!requestingUrl) return false;
  if (devRendererUrl) {
    try {
      return new URL(requestingUrl).origin === new URL(devRendererUrl).origin;
    } catch {
      return false;
    }
  }
  if (!requestingUrl.startsWith("file://")) return false;
  const actualPath = normalizeFileUrlPathname(requestingUrl);
  if (!actualPath) return false;

  const expectedUrls = expectedIndexFileUrl
    ? [expectedIndexFileUrl]
    : (runtimeExpectedRendererIndexUrls ?? getDefaultAppRendererIndexFileUrls());

  if (expectedUrls.length === 0) return false;
  for (const candidateUrl of expectedUrls) {
    const expectedPath = normalizeFileUrlPathname(candidateUrl);
    if (expectedPath && actualPath === expectedPath) {
      return true;
    }
  }
  return false;
}

/**
 * Strictly checks whether `candidatePath` resides inside `rootPath` (using realpath when existing),
 * rejecting `..` traversal, out-of-root paths, and symlink escapes.
 */
export function isWithinRoot(rootPath: string, candidatePath: string): boolean {
  if (!rootPath.trim() || !candidatePath.trim()) return false;
  let rootReal: string;
  let targetReal: string;
  try {
    rootReal = fs.realpathSync(path.resolve(rootPath));
    targetReal = fs.realpathSync(path.resolve(candidatePath));
  } catch {
    const rootAbs = path.resolve(rootPath);
    const targetAbs = path.resolve(candidatePath);
    const rel = path.relative(rootAbs, targetAbs);
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  }
  const rel = path.relative(rootReal, targetReal);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export const isPathWithinAllowedRoot = isWithinRoot;

export function normalizeLocalPreviewFilePath(rawPath: string): string {
  let cleaned = rawPath.trim().replace(/#.*$/, "");
  if (!cleaned) return "";
  if (UNC_PATH_RE.test(cleaned)) {
    return "";
  }
  if (/^file:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.hostname && parsed.hostname.toLowerCase() !== "localhost") {
        return "";
      }
      cleaned = fileURLToPath(parsed);
    } catch {
      return "";
    }
  }
  if (UNC_PATH_RE.test(cleaned)) {
    return "";
  }
  if (/^\/[A-Za-z]:\//.test(cleaned)) {
    cleaned = cleaned.slice(1);
  }
  const resolved = path.resolve(cleaned);
  if (UNC_PATH_RE.test(resolved)) {
    return "";
  }
  return resolved;
}
