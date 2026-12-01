import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { App, Session } from "electron";

export const PREVIEW_SESSION_PARTITION = "persist:preview";

const APP_ALLOWED_PERMISSIONS = new Set<string>([
  "media",
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "notifications",
]);

const PREVIEW_ALLOWED_PERMISSIONS = new Set<string>(["fullscreen", "clipboard-sanitized-write"]);

let runtimeExpectedRendererIndexUrls: string[] | null = null;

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
  appInstance?: Pick<App, "getAppPath"> | null,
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
  appInstance?: Pick<App, "getAppPath"> | null,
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

export function isAllowedPermissionRequest(input: {
  isPreviewPartition: boolean;
  permission: string;
  requestingUrl: string | undefined | null;
  devRendererUrl?: string;
  expectedIndexFileUrl?: string;
}): boolean {
  if (input.isPreviewPartition) {
    return PREVIEW_ALLOWED_PERMISSIONS.has(input.permission);
  }
  if (!isAppRendererOrigin(input.requestingUrl, input.devRendererUrl, input.expectedIndexFileUrl)) {
    return false;
  }
  return APP_ALLOWED_PERMISSIONS.has(input.permission);
}

export function buildAppCspHeader(devRendererUrl?: string): string {
  if (devRendererUrl) {
    let origin = "http://localhost:5173";
    let wsOrigin = "ws://localhost:5173";
    try {
      const parsed = new URL(devRendererUrl);
      origin = parsed.origin;
      wsOrigin = `${parsed.protocol === "https:" ? "wss:" : "ws:"}//${parsed.host}`;
    } catch {
      // fall back to default Vite dev origin
    }
    return [
      `default-src 'self' ${origin}`,
      `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${origin}`,
      `style-src 'self' 'unsafe-inline' ${origin}`,
      `img-src 'self' data: blob: https: ${origin}`,
      `font-src 'self' data: ${origin}`,
      `media-src 'self' data: blob: ${origin}`,
      `connect-src 'self' ${origin} ${wsOrigin}`,
      `worker-src 'self' blob: ${origin}`,
      "frame-src 'self' data: blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'none'",
    ].join("; ");
  }

  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join("; ");
}

function attachPermissionPolicy(
  targetSession: Session,
  isPreviewPartition: boolean,
  devRendererUrl?: string,
): void {
  targetSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestingUrl = details?.requestingUrl || webContents.getURL();
    callback(
      isAllowedPermissionRequest({
        isPreviewPartition,
        permission,
        requestingUrl,
        devRendererUrl,
      }),
    );
  });

  targetSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const requestingUrl = requestingOrigin || webContents?.getURL() || "";
    return isAllowedPermissionRequest({
      isPreviewPartition,
      permission,
      requestingUrl,
      devRendererUrl,
    });
  });
}

export function installSessionSecurityPolicies(options: {
  app: App;
  defaultSession: Session;
  previewSession: Session;
  devRendererUrl?: string;
}): void {
  const { app, defaultSession, previewSession, devRendererUrl } = options;
  runtimeExpectedRendererIndexUrls = getDefaultAppRendererIndexFileUrls(app);

  attachPermissionPolicy(defaultSession, false, devRendererUrl);
  attachPermissionPolicy(previewSession, true, devRendererUrl);

  const cspHeader = buildAppCspHeader(devRendererUrl);
  defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!isAppRendererOrigin(details.url, devRendererUrl)) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    const headers: Record<string, string[]> = { ...(details.responseHeaders ?? {}) };
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === "content-security-policy") {
        delete headers[key];
      }
    }
    headers["Content-Security-Policy"] = [cspHeader];
    callback({ responseHeaders: headers });
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (ev) => {
      ev.preventDefault();
    });
  });
}
