import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PreviewChoiceSelection } from "@agy-desktop/shared";
import type { Session } from "electron";

export const PREVIEW_ARTIFACT_SCHEME = "agy-preview";
export const PREVIEW_ARTIFACT_HOST = "artifact";
export const CHOICE_CONSOLE_PREFIX = "__AGY_CHOICE__:";
export const UNC_PATH_RE = /^(\\\\|\/\/)/;
const MAX_REGISTERED_ARTIFACTS = 64;

const ALLOWED_SUBRESOURCE_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

interface RegisteredPreviewArtifact {
  id: string;
  filePath: string;
  title: string;
  managedTempFile: boolean;
  entryFileName?: string;
  contentType?: string;
}

/**
 * Checks whether `candidatePath` stays strictly inside `rootPath` (using realpath when existing)
 * to prevent `..` traversal and symlink escapes.
 */
export function isPathWithinAllowedRoot(rootPath: string, candidatePath: string): boolean {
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

export function isPreviewArtifactUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      parsed.protocol === `${PREVIEW_ARTIFACT_SCHEME}:` &&
      parsed.hostname.toLowerCase() === PREVIEW_ARTIFACT_HOST
    );
  } catch {
    return false;
  }
}

/**
 * Registry & Electron custom-protocol handler for `agy-preview://artifact/<id>/index.html`.
 * Serves ONLY explicitly registered preview HTML artifacts (and same-directory static assets),
 * avoiding localhost TCP port exposure while preserving strict origin & path isolation.
 */
export class PreviewArtifactRegistry {
  private readonly artifacts = new Map<string, RegisteredPreviewArtifact>();
  private readonly artifactsDir: string;
  private readonly getExtraAllowedRoots: () => string[];

  constructor(artifactsDir: string, getExtraAllowedRoots: () => string[] = () => []) {
    this.artifactsDir = path.resolve(artifactsDir);
    this.getExtraAllowedRoots = getExtraAllowedRoots;
  }

  private ensureDir(): void {
    fs.mkdirSync(this.artifactsDir, { recursive: true });
  }

  private evictIfNeeded(): void {
    while (this.artifacts.size > MAX_REGISTERED_ARTIFACTS) {
      const oldestKey = this.artifacts.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.artifacts.get(oldestKey);
      this.artifacts.delete(oldestKey);
      if (oldest?.managedTempFile) {
        try {
          fs.unlinkSync(oldest.filePath);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  registerHtml(
    html: string,
    title?: string,
  ): { id: string; url: string; filePath: string; title: string } {
    this.ensureDir();
    const id = crypto.randomBytes(8).toString("hex");
    const filePath = path.join(this.artifactsDir, `${id}.html`);
    fs.writeFileSync(filePath, html, "utf8");
    const resolvedTitle = title?.trim() || "Interactive Preview";
    const entry: RegisteredPreviewArtifact = {
      id,
      filePath,
      title: resolvedTitle,
      managedTempFile: true,
    };
    this.artifacts.set(id, entry);
    this.evictIfNeeded();
    return {
      id,
      url: `${PREVIEW_ARTIFACT_SCHEME}://${PREVIEW_ARTIFACT_HOST}/${id}/index.html`,
      filePath,
      title: resolvedTitle,
    };
  }

  registerLocalFile(
    rawFilePath: string,
    extraRoots: string[] = [],
    title?: string,
  ): { id: string; url: string; filePath: string; title: string } {
    const candidate = normalizeLocalPreviewFilePath(rawFilePath);
    if (!candidate) {
      throw new Error("HTML file path is required.");
    }
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      throw new Error(`Preview HTML file not found: ${rawFilePath}`);
    }
    const ext = path.extname(candidate).toLowerCase();
    if (ext !== ".html" && ext !== ".htm") {
      throw new Error("Only .html and .htm files can be opened in built-in HTML preview.");
    }

    const roots = [this.artifactsDir, ...this.getExtraAllowedRoots(), ...extraRoots].filter(
      (r) => typeof r === "string" && r.trim().length > 0,
    );
    const allowed = roots.some((root) => isPathWithinAllowedRoot(root, candidate));
    if (!allowed) {
      throw new Error(`Access denied: "${rawFilePath}" is outside allowed preview directories.`);
    }

    const realFile = fs.realpathSync(candidate);
    for (const existing of this.artifacts.values()) {
      if (existing.filePath === realFile) {
        if (title?.trim()) existing.title = title.trim();
        return {
          id: existing.id,
          url: `${PREVIEW_ARTIFACT_SCHEME}://${PREVIEW_ARTIFACT_HOST}/${existing.id}/index.html`,
          filePath: existing.filePath,
          title: existing.title,
        };
      }
    }

    const id = crypto.randomBytes(8).toString("hex");
    const resolvedTitle = title?.trim() || path.basename(realFile);
    this.artifacts.set(id, {
      id,
      filePath: realFile,
      title: resolvedTitle,
      managedTempFile: false,
      entryFileName: "index.html",
      contentType: "text/html; charset=utf-8",
    });
    this.evictIfNeeded();
    return {
      id,
      url: `${PREVIEW_ARTIFACT_SCHEME}://${PREVIEW_ARTIFACT_HOST}/${id}/index.html`,
      filePath: realFile,
      title: resolvedTitle,
    };
  }

  /**
   * Registers an allowlisted local `.pdf` file for rendering in Chromium's built-in PDF viewer
   * via `agy-preview://artifact/<id>/document.pdf`.
   */
  registerLocalPdf(
    rawFilePath: string,
    extraRoots: string[] = [],
    title?: string,
  ): { id: string; url: string; filePath: string; title: string } {
    const candidate = normalizeLocalPreviewFilePath(rawFilePath);
    if (!candidate) {
      throw new Error("PDF file path is required.");
    }
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      throw new Error(`PDF file not found: ${rawFilePath}`);
    }
    const ext = path.extname(candidate).toLowerCase();
    if (ext !== ".pdf") {
      throw new Error("Only .pdf files can be opened in built-in PDF preview.");
    }

    const roots = [this.artifactsDir, ...this.getExtraAllowedRoots(), ...extraRoots].filter(
      (r) => typeof r === "string" && r.trim().length > 0,
    );
    const allowed = roots.some((root) => isPathWithinAllowedRoot(root, candidate));
    if (!allowed) {
      throw new Error(`Access denied: "${rawFilePath}" is outside allowed preview directories.`);
    }

    const realFile = fs.realpathSync(candidate);
    for (const existing of this.artifacts.values()) {
      if (existing.filePath === realFile && existing.contentType === "application/pdf") {
        if (title?.trim()) existing.title = title.trim();
        return {
          id: existing.id,
          url: `${PREVIEW_ARTIFACT_SCHEME}://${PREVIEW_ARTIFACT_HOST}/${existing.id}/document.pdf`,
          filePath: existing.filePath,
          title: existing.title,
        };
      }
    }

    const id = crypto.randomBytes(8).toString("hex");
    const resolvedTitle = title?.trim() || path.basename(realFile);
    this.artifacts.set(id, {
      id,
      filePath: realFile,
      title: resolvedTitle,
      managedTempFile: false,
      entryFileName: "document.pdf",
      contentType: "application/pdf",
    });
    this.evictIfNeeded();
    return {
      id,
      url: `${PREVIEW_ARTIFACT_SCHEME}://${PREVIEW_ARTIFACT_HOST}/${id}/document.pdf`,
      filePath: realFile,
      title: resolvedTitle,
    };
  }

  resolveRequest(rawUrl: string): { filePath: string; contentType: string } | null {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return null;
    }
    if (
      parsed.protocol !== `${PREVIEW_ARTIFACT_SCHEME}:` ||
      parsed.hostname.toLowerCase() !== PREVIEW_ARTIFACT_HOST
    ) {
      return null;
    }

    const segments = parsed.pathname.split("/").filter(Boolean);
    const id = segments[0];
    if (!id) return null;
    const entry = this.artifacts.get(id);
    if (!entry) return null;

    const restPath = segments.slice(1).map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });

    const expectedEntry = entry.entryFileName ?? "index.html";
    if (
      restPath.length === 0 ||
      (restPath.length === 1 && (restPath[0] === expectedEntry || restPath[0] === "index.html"))
    ) {
      if (!fs.existsSync(entry.filePath) || !fs.statSync(entry.filePath).isFile()) return null;
      return {
        filePath: entry.filePath,
        contentType: entry.contentType ?? "text/html; charset=utf-8",
      };
    }

    // PDF entries never expose sibling files
    if (entry.contentType === "application/pdf") return null;

    // Subresource requests are strictly confined to the artifact's containing directory
    const baseDir = path.dirname(entry.filePath);
    const candidate = path.resolve(baseDir, ...restPath);
    if (!isPathWithinAllowedRoot(baseDir, candidate)) return null;
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return null;
    const ext = path.extname(candidate).toLowerCase();
    const contentType = ALLOWED_SUBRESOURCE_MIME[ext];
    if (!contentType) return null;
    return { filePath: fs.realpathSync(candidate), contentType };
  }

  installOnSession(targetSession: Session): void {
    targetSession.protocol.handle(PREVIEW_ARTIFACT_SCHEME, async (request) => {
      const resolved = this.resolveRequest(request.url);
      if (!resolved) {
        return new Response("Preview artifact not found", {
          status: 404,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
      try {
        const buf = await fs.promises.readFile(resolved.filePath);
        return new Response(buf, {
          status: 200,
          headers: {
            "Content-Type": resolved.contentType,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
          },
        });
      } catch {
        return new Response("Failed to read preview artifact", {
          status: 500,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
    });
  }
}

/**
 * Generates an isolated, nonce-authenticated DOM choice bridge injected ONLY into
 * `agy-preview://` pages so users can click `[data-agy-choice]` buttons (or call
 * `window.agyPreview.select(...)`) to send their chosen option directly back to AGY Desktop.
 */
export function buildPreviewChoiceBridgeScript(nonce: string): string {
  const safeNonce = JSON.stringify(nonce);
  const safePrefix = JSON.stringify(CHOICE_CONSOLE_PREFIX);
  return `(() => {
    const NONCE = ${safeNonce};
    const PREFIX = ${safePrefix};
    const emitChoice = (raw) => {
      if (!raw || typeof raw !== 'object') return;
      const choiceId = String(raw.choiceId || raw.id || raw.label || '').trim().slice(0, 120);
      const label = String(raw.label || raw.choiceId || raw.id || '').trim().slice(0, 200);
      if (!choiceId && !label) return;
      const prompt = typeof raw.prompt === 'string' && raw.prompt.trim()
        ? raw.prompt.trim().slice(0, 2000)
        : undefined;
      const autoSend = Boolean(raw.autoSend);
      console.log(PREFIX + NONCE + ':' + JSON.stringify({
        choiceId: choiceId || label,
        label: label || choiceId,
        prompt,
        autoSend,
      }));
    };
    window.agyPreview = Object.freeze({ select: emitChoice });
    if (window.__agyChoiceBridgeBound) return;
    window.__agyChoiceBridgeBound = true;
    document.addEventListener('click', (ev) => {
      const target = ev.target && ev.target.closest ? ev.target.closest('[data-agy-choice]') : null;
      if (!target) return;
      const choiceId = target.getAttribute('data-agy-choice') || '';
      const label = target.getAttribute('data-agy-label') || target.textContent || choiceId;
      const prompt = target.getAttribute('data-agy-prompt') || undefined;
      const autoSend = target.getAttribute('data-agy-auto-send') === 'true';
      const card = target.closest('[data-agy-card]');
      if (card) {
        for (const el of document.querySelectorAll('[data-agy-card][data-agy-selected="true"]')) {
          el.removeAttribute('data-agy-selected');
        }
        card.setAttribute('data-agy-selected', 'true');
      }
      emitChoice({ choiceId, label, prompt, autoSend });
    }, true);
  })();`;
}

export function parseChoiceConsoleMessage(
  msg: string,
  expectedNonce: string | null,
): Omit<PreviewChoiceSelection, "tabId" | "url" | "title"> | null {
  if (!expectedNonce || !msg.startsWith(CHOICE_CONSOLE_PREFIX)) return null;
  const rest = msg.slice(CHOICE_CONSOLE_PREFIX.length);
  const sepIdx = rest.indexOf(":");
  if (sepIdx <= 0) return null;
  const nonce = rest.slice(0, sepIdx);
  if (nonce !== expectedNonce) return null;
  try {
    const parsed = JSON.parse(rest.slice(sepIdx + 1)) as Record<string, unknown>;
    const choiceId =
      typeof parsed.choiceId === "string" ? parsed.choiceId.trim().slice(0, 120) : "";
    const label = typeof parsed.label === "string" ? parsed.label.trim().slice(0, 200) : "";
    if (!choiceId && !label) return null;
    const prompt =
      typeof parsed.prompt === "string" && parsed.prompt.trim()
        ? parsed.prompt.trim().slice(0, 2000)
        : undefined;
    return {
      choiceId: choiceId || label,
      label: label || choiceId,
      prompt,
      autoSend: Boolean(parsed.autoSend),
    };
  } catch {
    return null;
  }
}
