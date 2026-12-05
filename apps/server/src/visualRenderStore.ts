import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clampVisualRenderHeight,
  isValidVisualRenderId,
  VISUAL_RENDER_MAX_HTML_BYTES,
} from "@agy-desktop/shared";

const MAX_STORED_VISUALS = 200;
const MAX_SINGLE_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_FINAL_VISUAL_HTML_BYTES = 12 * 1024 * 1024;

const ALLOWED_INLINE_IMAGE_MIMES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

const IMG_TAG_RE = /<img\b[^>]*>/gi;
const SRC_ATTR_RE = /(^|[\s/])src\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

export interface SaveVisualRenderInput {
  html?: string;
  path?: string;
  title?: string;
  height?: number;
  allowedRoots?: string[];
}

export interface SaveVisualRenderResult {
  visualId: string;
  title: string;
  height: number;
  byteLength: number;
  inlinedImages: number;
  createdAt: number;
}

export type ReadVisualRenderResult =
  | {
      ok: true;
      visualId: string;
      html: string;
      title?: string;
      height?: number;
    }
  | {
      ok: false;
      error: string;
      status: number;
    };

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function resolveCanonicalRoots(roots?: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of roots ?? []) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) continue;
    try {
      const real = fs.realpathSync(path.resolve(trimmed));
      const key = normalizePathForCompare(real);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(real);
      }
    } catch {
      // Skip non-existent roots
    }
  }
  return out;
}

function isRealPathWithinRoots(realTarget: string, canonicalRoots: readonly string[]): boolean {
  const targetNorm = normalizePathForCompare(realTarget);
  for (const root of canonicalRoots) {
    const rootNorm = normalizePathForCompare(root);
    const rel = path.relative(rootNorm, targetNorm);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      return true;
    }
  }
  return false;
}

function isRemoteOrSpecialSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("//") || trimmed.startsWith("#")) return true;
  if (/^(?:https?|data|blob|javascript|mailto|about):/i.test(trimmed)) return true;
  return false;
}

function decodeLocalImgSrc(rawSrc: string): string | null {
  const trimmed = rawSrc.trim().replace(/[?#].*$/, "");
  if (!trimmed) return null;
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return fileURLToPath(trimmed);
    } catch {
      return null;
    }
  }
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

function resolveAllowedLocalImage(
  rawSrc: string,
  canonicalRoots: readonly string[],
  sourceDir: string | null,
): string | null {
  if (canonicalRoots.length === 0 || isRemoteOrSpecialSrc(rawSrc)) return null;
  const decoded = decodeLocalImgSrc(rawSrc);
  if (!decoded) return null;

  const candidates: string[] = [];
  if (path.isAbsolute(decoded)) {
    candidates.push(decoded);
  } else {
    if (sourceDir) candidates.push(path.resolve(sourceDir, decoded));
    for (const root of canonicalRoots) {
      candidates.push(path.resolve(root, decoded));
    }
  }

  for (const candidate of candidates) {
    let realPath: string;
    try {
      realPath = fs.realpathSync(candidate);
    } catch {
      continue;
    }
    if (!isRealPathWithinRoots(realPath, canonicalRoots)) continue;
    const ext = path.extname(realPath).toLowerCase();
    if (!ALLOWED_INLINE_IMAGE_MIMES[ext]) continue;
    try {
      const stat = fs.statSync(realPath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_SINGLE_INLINE_IMAGE_BYTES) {
        continue;
      }
      return realPath;
    } catch {
      continue;
    }
  }
  return null;
}

function inlineAllowedLocalImages(
  html: string,
  canonicalRoots: readonly string[],
  sourceDir: string | null,
): { html: string; inlinedImages: number } {
  if (canonicalRoots.length === 0 || !/<img\b/i.test(html)) {
    return { html, inlinedImages: 0 };
  }

  let inlinedImages = 0;
  let totalInlinedBytes = 0;
  const dataUriCache = new Map<string, string>();

  const nextHtml = html.replace(IMG_TAG_RE, (imgTag) => {
    const srcMatch = SRC_ATTR_RE.exec(imgTag);
    if (!srcMatch) return imgTag;
    const rawSrc = srcMatch[2] ?? srcMatch[3] ?? "";
    const resolvedPath = resolveAllowedLocalImage(rawSrc, canonicalRoots, sourceDir);
    if (!resolvedPath) return imgTag;

    let dataUri = dataUriCache.get(resolvedPath);
    if (!dataUri) {
      try {
        const stat = fs.statSync(resolvedPath);
        const estimatedUriBytes = Math.ceil(stat.size / 3) * 4 + 32;
        if (
          stat.size > MAX_SINGLE_INLINE_IMAGE_BYTES ||
          totalInlinedBytes + estimatedUriBytes > MAX_TOTAL_INLINE_IMAGE_BYTES
        ) {
          return imgTag;
        }
        const bytes = fs.readFileSync(resolvedPath);
        if (bytes.length > MAX_SINGLE_INLINE_IMAGE_BYTES) {
          return imgTag;
        }
        const ext = path.extname(resolvedPath).toLowerCase();
        const mime = ALLOWED_INLINE_IMAGE_MIMES[ext];
        if (!mime) return imgTag;
        dataUri = `data:${mime};base64,${bytes.toString("base64")}`;
        dataUriCache.set(resolvedPath, dataUri);
      } catch {
        return imgTag;
      }
    }

    const expandedBytes = Buffer.byteLength(dataUri, "utf8");
    if (totalInlinedBytes + expandedBytes > MAX_TOTAL_INLINE_IMAGE_BYTES) {
      return imgTag;
    }
    totalInlinedBytes += expandedBytes;
    inlinedImages += 1;
    return imgTag.replace(SRC_ATTR_RE, (_full, prefix: string) => `${prefix}src="${dataUri}"`);
  });

  return { html: nextHtml, inlinedImages };
}

export class VisualRenderStore {
  readonly baseDir: string;

  constructor(userDataDir: string) {
    this.baseDir = path.join(path.resolve(userDataDir), "visual-renders");
  }

  private ensureDir(): void {
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  private pruneOldVisuals(): void {
    try {
      const entries = fs
        .readdirSync(this.baseDir)
        .filter((f) => f.endsWith(".html"))
        .map((name) => {
          const full = path.join(this.baseDir, name);
          let mtimeMs = 0;
          try {
            mtimeMs = fs.statSync(full).mtimeMs;
          } catch {
            mtimeMs = 0;
          }
          return { name, full, mtimeMs };
        });

      if (entries.length <= MAX_STORED_VISUALS) return;
      entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const excess = entries.length - MAX_STORED_VISUALS;
      for (const stale of entries.slice(0, excess)) {
        fs.rmSync(stale.full, { force: true });
        const metaPath = stale.full.replace(/\.html$/i, ".meta.json");
        fs.rmSync(metaPath, { force: true });
      }
    } catch {
      // Best-effort pruning
    }
  }

  saveVisualRender(input: SaveVisualRenderInput): SaveVisualRenderResult {
    const rawHtmlInput = typeof input.html === "string" ? input.html : "";
    const rawPathInput = typeof input.path === "string" ? input.path.trim() : "";

    if (!rawHtmlInput.trim() && !rawPathInput) {
      throw new Error("Either 'html' or 'path' must be provided.");
    }

    const canonicalRoots = resolveCanonicalRoots(input.allowedRoots);
    let rawHtml: string;
    let sourceDir: string | null = null;

    if (rawPathInput) {
      if (canonicalRoots.length === 0) {
        throw new Error("Reading HTML from 'path' requires at least one allowed workspace root.");
      }
      let realFilePath: string;
      try {
        realFilePath = fs.realpathSync(path.resolve(rawPathInput));
      } catch {
        throw new Error(`HTML file does not exist: ${rawPathInput}`);
      }
      if (!isRealPathWithinRoots(realFilePath, canonicalRoots)) {
        throw new Error(`Access denied: HTML path is outside allowed workspace roots.`);
      }
      const ext = path.extname(realFilePath).toLowerCase();
      if (ext !== ".html" && ext !== ".htm") {
        throw new Error(`Only .html / .htm files are supported (got "${ext || "none"}").`);
      }
      const stat = fs.statSync(realFilePath);
      if (!stat.isFile()) {
        throw new Error("Specified HTML path is not a regular file.");
      }
      if (stat.size <= 0) {
        throw new Error("Specified HTML file is empty.");
      }
      if (stat.size > VISUAL_RENDER_MAX_HTML_BYTES) {
        throw new Error(
          `HTML file exceeds max size of ${VISUAL_RENDER_MAX_HTML_BYTES} bytes (got ${stat.size}).`,
        );
      }
      rawHtml = fs.readFileSync(realFilePath, "utf8");
      sourceDir = path.dirname(realFilePath);
    } else {
      const byteLen = Buffer.byteLength(rawHtmlInput, "utf8");
      if (byteLen === 0) {
        throw new Error("'html' must not be empty.");
      }
      if (byteLen > VISUAL_RENDER_MAX_HTML_BYTES) {
        throw new Error(
          `HTML content exceeds max size of ${VISUAL_RENDER_MAX_HTML_BYTES} bytes (got ${byteLen}).`,
        );
      }
      rawHtml = rawHtmlInput;
    }

    const { html: finalHtml, inlinedImages } = inlineAllowedLocalImages(
      rawHtml,
      canonicalRoots,
      sourceDir,
    );

    const title =
      (typeof input.title === "string" && input.title.trim() ? input.title.trim() : "Visual Reply").slice(
        0,
        120,
      );
    const height = clampVisualRenderHeight(input.height);
    const createdAt = Date.now();
    const visualId = `vis_${crypto.randomBytes(12).toString("hex")}`;
    const byteLength = Buffer.byteLength(finalHtml, "utf8");
    if (byteLength > MAX_FINAL_VISUAL_HTML_BYTES) {
      throw new Error(
        `Final visual HTML exceeds max size of ${MAX_FINAL_VISUAL_HTML_BYTES} bytes (got ${byteLength}).`,
      );
    }

    this.ensureDir();
    const htmlPath = path.join(this.baseDir, `${visualId}.html`);
    const metaPath = path.join(this.baseDir, `${visualId}.meta.json`);
    fs.writeFileSync(htmlPath, finalHtml, "utf8");
    fs.writeFileSync(
      metaPath,
      JSON.stringify({ visualId, title, height, createdAt, byteLength, inlinedImages }),
      "utf8",
    );
    this.pruneOldVisuals();

    return {
      visualId,
      title,
      height,
      byteLength,
      inlinedImages,
      createdAt,
    };
  }

  readVisualRender(visualId: string): ReadVisualRenderResult {
    if (!isValidVisualRenderId(visualId)) {
      return { ok: false, error: "Invalid visualId", status: 400 };
    }
    const baseResolved = path.resolve(this.baseDir);
    const htmlPath = path.resolve(baseResolved, `${visualId}.html`);
    const rel = path.relative(baseResolved, htmlPath);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      return { ok: false, error: "Invalid visualId", status: 400 };
    }
    if (!fs.existsSync(htmlPath)) {
      return { ok: false, error: "Visual render not found", status: 404 };
    }
    try {
      const html = fs.readFileSync(htmlPath, "utf8");
      let title: string | undefined;
      let height: number | undefined;
      const metaPath = path.resolve(baseResolved, `${visualId}.meta.json`);
      if (fs.existsSync(metaPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
            title?: unknown;
            height?: unknown;
          };
          if (typeof parsed.title === "string") title = parsed.title;
          if (typeof parsed.height === "number") height = parsed.height;
        } catch {
          // Meta is optional
        }
      }
      return {
        ok: true,
        visualId,
        html,
        ...(title !== undefined ? { title } : {}),
        ...(height !== undefined ? { height } : {}),
      };
    } catch {
      return { ok: false, error: "Failed to read visual render", status: 500 };
    }
  }
}
