import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

export interface MobileWebHostingOptions {
  mobileWebDistDir?: string;
  preferMobileWebDist?: boolean;
  desktopWebDistDir?: string;
}

export interface MobileWebHostingConfig {
  /** Resolved valid mobile dist directory (containing index.html), or null if unavailable. */
  distDir: string | null;
  /** Whether root (`/`, `/index.html`, static assets, SPA fallback) should prefer mobile/dist. */
  preferAtRoot: boolean;
  /** Resolved valid desktop web renderer dist directory (containing index.html), or null if unavailable. */
  desktopDistDir: string | null;
}

const MOBILE_WEB_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' http: https: ws: wss:; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: data:; manifest-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self';";

const STATIC_MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function hasValidIndexHtml(dirPath: string): boolean {
  try {
    const stat = fs.statSync(dirPath);
    if (!stat.isDirectory()) return false;
    const indexStat = fs.statSync(path.join(dirPath, "index.html"));
    return indexStat.isFile();
  } catch {
    return false;
  }
}

function detectAutoMobileDistDir(): string | null {
  const candidates: string[] = [];
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (typeof resourcesPath === "string" && resourcesPath.trim()) {
    candidates.push(path.join(resourcesPath, "mobile-web"));
  }
  if (typeof import.meta.dirname === "string") {
    // Source: apps/server/src/remote -> apps/mobile/dist; Built desktop main: apps/desktop/out/main -> apps/mobile/dist
    candidates.push(path.resolve(import.meta.dirname, "../../../mobile/dist"));
    // Built standalone server bundle: apps/server/dist -> apps/mobile/dist
    candidates.push(path.resolve(import.meta.dirname, "../../mobile/dist"));
  }
  candidates.push(path.resolve(process.cwd(), "apps/mobile/dist"));
  candidates.push(path.resolve(process.cwd(), "../mobile/dist"));

  for (const candidate of candidates) {
    if (hasValidIndexHtml(candidate)) {
      return path.resolve(candidate);
    }
  }
  return null;
}

function detectAutoDesktopDistDir(): string | null {
  const candidates: string[] = [];
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (typeof resourcesPath === "string" && resourcesPath.trim()) {
    candidates.push(path.join(resourcesPath, "desktop-web"));
    candidates.push(path.join(resourcesPath, "renderer"));
    candidates.push(path.join(resourcesPath, "app.asar", "out", "renderer"));
  }
  if (typeof import.meta.dirname === "string") {
    // Source: apps/server/src/remote -> apps/web/dist; Built desktop main: apps/desktop/out/main -> apps/web/dist
    candidates.push(path.resolve(import.meta.dirname, "../../../web/dist"));
    // Built standalone server bundle: apps/server/dist -> apps/web/dist
    candidates.push(path.resolve(import.meta.dirname, "../../web/dist"));
    // Source: apps/server/src/remote -> apps/desktop/out/renderer
    candidates.push(path.resolve(import.meta.dirname, "../../../desktop/out/renderer"));
    // Built standalone server bundle: apps/server/dist -> apps/desktop/out/renderer
    candidates.push(path.resolve(import.meta.dirname, "../../desktop/out/renderer"));
    // Built desktop main bundle: apps/desktop/out/main -> apps/desktop/out/renderer
    candidates.push(path.resolve(import.meta.dirname, "../renderer"));
  }
  candidates.push(path.resolve(process.cwd(), "apps/web/dist"));
  candidates.push(path.resolve(process.cwd(), "../web/dist"));
  candidates.push(path.resolve(process.cwd(), "apps/desktop/out/renderer"));
  candidates.push(path.resolve(process.cwd(), "out/renderer"));

  for (const candidate of candidates) {
    if (hasValidIndexHtml(candidate)) {
      return path.resolve(candidate);
    }
  }
  return null;
}

export function resolveMobileWebHosting(options: MobileWebHostingOptions): MobileWebHostingConfig {
  const envPreferDisabled =
    process.env.AGY_PREFER_MOBILE_WEB_DIST === "0" ||
    process.env.AGY_PREFER_MOBILE_WEB_DIST === "false";
  const explicitDir = options.mobileWebDistDir?.trim() || "";
  const wantPreferAtRoot =
    options.preferMobileWebDist === true ||
    (options.preferMobileWebDist !== false && !envPreferDisabled);

  let resolvedDir: string | null = null;
  if (explicitDir) {
    const abs = path.resolve(explicitDir);
    if (hasValidIndexHtml(abs)) {
      resolvedDir = abs;
    }
  } else {
    resolvedDir = detectAutoMobileDistDir();
  }

  const explicitDesktopDir = options.desktopWebDistDir?.trim() || "";
  let resolvedDesktopDir: string | null = null;
  if (explicitDesktopDir) {
    const abs = path.resolve(explicitDesktopDir);
    if (hasValidIndexHtml(abs)) {
      resolvedDesktopDir = abs;
    }
  } else {
    resolvedDesktopDir = detectAutoDesktopDistDir();
  }

  return {
    distDir: resolvedDir,
    preferAtRoot: Boolean(resolvedDir) && wantPreferAtRoot,
    desktopDistDir: resolvedDesktopDir,
  };
}

/**
 * Detect path traversal attempts from the raw HTTP request URL BEFORE URL normalization
 * (because `new URL("/../secret", ...)` collapses `..` before `pathname` is inspected).
 */
export function hasPathTraversalAttempt(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const rawPath = rawUrl.split(/[?#]/, 1)[0] ?? "";
  if (rawPath.includes("\0") || rawPath.includes("\\")) return true;
  if (/%00|%5c/i.test(rawPath)) return true;

  const rawSegments = rawPath.split("/");
  for (const seg of rawSegments) {
    if (!seg) continue;
    let decoded = seg;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return true;
    }
    if (
      decoded === ".." ||
      decoded === "." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return true;
    }
  }
  return false;
}

function isInsideRoot(realRoot: string, candidatePath: string): boolean {
  const normalizedRoot = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  if (process.platform === "win32") {
    const lowerRoot = realRoot.toLowerCase();
    const lowerNormRoot = normalizedRoot.toLowerCase();
    const lowerCand = candidatePath.toLowerCase();
    return lowerCand === lowerRoot || lowerCand.startsWith(lowerNormRoot);
  }
  return candidatePath === realRoot || candidatePath.startsWith(normalizedRoot);
}

function writeSecurityHeaders(
  res: ServerResponse,
  statusCode: number,
  contentType: string,
  cacheControl: string,
  extraHeaders?: Record<string, string>,
): void {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), geolocation=(), payment=()",
    ...extraHeaders,
  });
}

function sendFileResponse(
  res: ServerResponse,
  filePath: string,
  isHtml: boolean,
  isHashedAsset: boolean,
): void {
  const ext = path.extname(filePath).toLowerCase();
  const mime = STATIC_MIME_TYPES[ext] ?? "application/octet-stream";
  const cacheControl = isHtml
    ? "no-store"
    : isHashedAsset
      ? "public, max-age=31536000, immutable"
      : "public, max-age=3600";
  const extraHeaders = isHtml ? { "Content-Security-Policy": MOBILE_WEB_CSP } : undefined;
  const content = fs.readFileSync(filePath);
  writeSecurityHeaders(res, 200, mime, cacheControl, extraHeaders);
  res.end(content);
}

/**
 * Attempt to serve a static asset or SPA index.html from `distDir`.
 * Returns `true` if a response was sent (including 403/404), or `false` if not handled.
 */
export function tryServeMobileWebRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  distDir: string,
  options?: { mountPrefix?: string },
): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;

  if (hasPathTraversalAttempt(req.url)) {
    writeSecurityHeaders(res, 403, "application/json; charset=utf-8", "no-store");
    res.end(JSON.stringify({ error: "Forbidden path" }));
    return true;
  }

  let effectivePath = pathname;
  if (options?.mountPrefix) {
    const prefix = options.mountPrefix.replace(/\/+$/, "");
    if (prefix && effectivePath === prefix) {
      // Redirect `/app` -> `/app/` (preserving sanitized ?query) so relative `./assets/*`
      // paths in apps/mobile/dist resolve under `/app/assets/*` instead of `/assets/*`.
      let rawQuery = "";
      if (typeof req.url === "string") {
        const qIdx = req.url.indexOf("?");
        if (qIdx >= 0) {
          const hashIdx = req.url.indexOf("#", qIdx);
          const queryPart = hashIdx >= 0 ? req.url.slice(qIdx, hashIdx) : req.url.slice(qIdx);
          rawQuery = queryPart.replace(/[\r\n]/g, "");
        }
      }
      const safeLocation = `${prefix.replace(/[\r\n]/g, "")}/${rawQuery}`;
      writeSecurityHeaders(res, 302, "text/plain; charset=utf-8", "no-store", {
        Location: safeLocation,
      });
      res.end();
      return true;
    }
    if (effectivePath === `${prefix}/`) {
      effectivePath = "/";
    } else if (effectivePath.startsWith(`${prefix}/`)) {
      effectivePath = effectivePath.slice(prefix.length);
    } else {
      return false;
    }
  }

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(distDir);
  } catch {
    return false;
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(effectivePath);
  } catch {
    writeSecurityHeaders(res, 403, "application/json; charset=utf-8", "no-store");
    res.end(JSON.stringify({ error: "Malformed path" }));
    return true;
  }

  if (decodedPath.includes("\0") || decodedPath.includes("\\")) {
    writeSecurityHeaders(res, 403, "application/json; charset=utf-8", "no-store");
    res.end(JSON.stringify({ error: "Forbidden path" }));
    return true;
  }

  const trimmedRel = decodedPath.replace(/^\/+/, "");
  const isRootRequest = trimmedRel === "" || trimmedRel === "index.html";
  const candidatePath = path.resolve(realRoot, isRootRequest ? "index.html" : trimmedRel);

  if (!isInsideRoot(realRoot, candidatePath)) {
    writeSecurityHeaders(res, 403, "application/json; charset=utf-8", "no-store");
    res.end(JSON.stringify({ error: "Path outside dist root" }));
    return true;
  }

  // Check if file exists and verify symlink target does not escape realRoot
  try {
    const lstat = fs.lstatSync(candidatePath);
    const realTarget = fs.realpathSync(candidatePath);
    if (!isInsideRoot(realRoot, realTarget)) {
      writeSecurityHeaders(res, 403, "application/json; charset=utf-8", "no-store");
      res.end(JSON.stringify({ error: "Symlink outside dist root" }));
      return true;
    }
    const stat = lstat.isSymbolicLink() ? fs.statSync(realTarget) : lstat;
    if (stat.isFile()) {
      const isHtml = path.extname(realTarget).toLowerCase() === ".html";
      const isHashedAsset = trimmedRel.startsWith("assets/");
      if (method === "HEAD") {
        const ext = path.extname(realTarget).toLowerCase();
        const mime = STATIC_MIME_TYPES[ext] ?? "application/octet-stream";
        writeSecurityHeaders(
          res,
          200,
          mime,
          isHtml
            ? "no-store"
            : isHashedAsset
              ? "public, max-age=31536000, immutable"
              : "public, max-age=3600",
          isHtml ? { "Content-Security-Policy": MOBILE_WEB_CSP } : undefined,
        );
        res.end();
      } else {
        sendFileResponse(res, realTarget, isHtml, isHashedAsset);
      }
      return true;
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      writeSecurityHeaders(res, 403, "application/json; charset=utf-8", "no-store");
      res.end(JSON.stringify({ error: "Unable to read resource" }));
      return true;
    }
  }

  // Missing file with an explicit static asset extension -> 404 (do not mask as HTML)
  const ext = path.extname(trimmedRel).toLowerCase();
  if (ext && ext !== ".html") {
    writeSecurityHeaders(res, 404, "application/json; charset=utf-8", "no-store");
    res.end(JSON.stringify({ error: "Static asset not found" }));
    return true;
  }

  // Unknown SPA client-side route -> fallback to index.html
  const indexPath = path.resolve(realRoot, "index.html");
  try {
    const realIndex = fs.realpathSync(indexPath);
    if (!isInsideRoot(realRoot, realIndex)) {
      writeSecurityHeaders(res, 403, "application/json; charset=utf-8", "no-store");
      res.end(JSON.stringify({ error: "Invalid index.html path" }));
      return true;
    }
    if (method === "HEAD") {
      writeSecurityHeaders(res, 200, "text/html; charset=utf-8", "no-store", {
        "Content-Security-Policy": MOBILE_WEB_CSP,
      });
      res.end();
    } else {
      sendFileResponse(res, realIndex, true, false);
    }
    return true;
  } catch {
    return false;
  }
}
