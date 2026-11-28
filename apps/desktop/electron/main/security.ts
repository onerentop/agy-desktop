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
  try {
    const parsed = new URL(requestingUrl);
    if (parsed.protocol !== "file:") return false;
    if (expectedIndexFileUrl) {
      const expected = new URL(expectedIndexFileUrl);
      if (expected.protocol !== "file:") return false;
      const actualPath = decodeURIComponent(parsed.pathname);
      const expectedPath = decodeURIComponent(expected.pathname);
      return process.platform === "win32"
        ? actualPath.toLowerCase() === expectedPath.toLowerCase()
        : actualPath === expectedPath;
    }
    return parsed.pathname.toLowerCase().endsWith("/index.html");
  } catch {
    return false;
  }
}

export function isAllowedPermissionRequest(input: {
  isPreviewPartition: boolean;
  permission: string;
  requestingUrl: string | undefined | null;
  devRendererUrl?: string;
}): boolean {
  if (input.isPreviewPartition) {
    return PREVIEW_ALLOWED_PERMISSIONS.has(input.permission);
  }
  if (!isAppRendererOrigin(input.requestingUrl, input.devRendererUrl)) {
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
