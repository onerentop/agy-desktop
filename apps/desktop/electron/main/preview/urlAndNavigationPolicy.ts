import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isWithinRoot } from "@agy-desktop/server/securityPolicy";
import { isPreviewArtifactUrl } from "../previewArtifactProtocol.ts";

const BLOCKED_PREVIEW_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
  "metadata.azure.com",
  "fd00:ec2::254",
  "[fd00:ec2::254]",
]);

/**
 * Rejects cloud instance metadata endpoints and link-local addresses (`169.254.0.0/16`,
 * IPv4-mapped IPv6 equivalents, AWS/GCP/Azure metadata hostnames) to prevent SSRF via
 * direct navigation or 302 redirects inside the embedded preview browser.
 */
export function isBlockedPreviewHost(rawHostname: string): boolean {
  const hostLower = rawHostname.trim().toLowerCase().replace(/\.$/, "");
  if (!hostLower) return false;
  if (BLOCKED_PREVIEW_HOSTS.has(hostLower)) return true;
  const unwrapped =
    hostLower.startsWith("[") && hostLower.endsWith("]") ? hostLower.slice(1, -1) : hostLower;
  if (BLOCKED_PREVIEW_HOSTS.has(unwrapped)) return true;
  // IPv4 link-local / cloud metadata subnet 169.254.0.0/16
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(unwrapped)) return true;
  // IPv4-mapped IPv6 (e.g. ::ffff:169.254.169.254 or ::ffff:a9fe:a9fe)
  if (/^::ffff:169\.254\.\d{1,3}\.\d{1,3}$/.test(unwrapped)) return true;
  if (/^::ffff:a9fe:[0-9a-f]{1,4}$/.test(unwrapped)) return true;
  return false;
}

export function sanitizePreviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "about:blank";
  if (trimmed === "about:blank") return "about:blank";
  if (isPreviewArtifactUrl(trimmed)) return trimmed;

  const hasExplicitScheme =
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^[a-zA-Z0-9.-]+:\d+(?:[/?#]|$)/.test(trimmed);
  if (hasExplicitScheme && !/^https?:\/\//i.test(trimmed)) {
    return "about:blank";
  }

  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.startsWith("localhost") || trimmed.startsWith("127.0.0.1")
      ? `http://${trimmed}`
      : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      if (isBlockedPreviewHost(parsed.hostname)) {
        return "about:blank";
      }
      return parsed.href;
    }
  } catch {
    // ignore invalid URL
  }
  return "about:blank";
}

/**
 * Resolves and validates a local HTML file inside `workspacePath`.
 * Rejects path traversal, files outside workspace root, and non-HTML extensions.
 */
export function resolveWorkspaceHtmlFile(workspacePath: string, relOrAbsPath: string): string {
  const cleaned = relOrAbsPath.trim();
  if (!cleaned) {
    throw new Error("HTML file path is required.");
  }
  const candidate = path.isAbsolute(cleaned)
    ? path.resolve(cleaned)
    : path.resolve(workspacePath, cleaned);
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    throw new Error(`HTML file not found: ${cleaned}`);
  }
  if (!isWithinRoot(workspacePath, candidate)) {
    throw new Error(`Access denied: "${cleaned}" escapes the workspace root.`);
  }
  const ext = path.extname(candidate).toLowerCase();
  if (ext !== ".html" && ext !== ".htm") {
    throw new Error("Only .html and .htm workspace files can be opened in local HTML preview.");
  }
  return fs.realpathSync(candidate);
}

/**
 * Validates whether an in-page navigation inside the embedded preview browser is permitted.
 * Allows http:, https:, and about:blank; allows file: ONLY when `allowedLocalDir` is set and
 * the target path remains strictly inside that directory boundary.
 */
export function isAllowedPreviewNavigation(url: string, allowedLocalDir: string | null): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed === "about:blank") return true;
  if (isPreviewArtifactUrl(trimmed)) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return !isBlockedPreviewHost(parsed.hostname);
  }
  if (parsed.protocol === "file:") {
    if (!allowedLocalDir) return false;
    try {
      const targetPath = fileURLToPath(parsed);
      return isWithinRoot(allowedLocalDir, targetPath);
    } catch {
      return false;
    }
  }
  return false;
}
