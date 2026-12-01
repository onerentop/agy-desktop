export const PREVIEWABLE_IMAGE_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".ico",
  ".avif",
  ".svg",
] as const;

export interface ToolImageSource {
  title?: string;
  kind?: string;
  status?: string;
  rawInput?: Record<string, unknown>;
  output?: string;
  changedPaths?: string[];
}

export interface ToolViewedImage {
  path: string;
  label: string;
  pending: boolean;
}

const MAX_IMAGES_PER_TOOL = 8;

const EXPLICIT_INPUT_PATH_KEYS = [
  "path",
  "Path",
  "filePath",
  "file_path",
  "TargetFile",
  "relPath",
  "outputPath",
  "imagePath",
  "AbsolutePath",
] as const;

function cleanRawImagePathCandidate(rawPath: string): string {
  let cleaned = rawPath.trim();
  if (
    (cleaned.startsWith("<") && cleaned.endsWith(">")) ||
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that a candidate string represents a safe local/workspace previewable image path
 * (rejects remote http/https/data URIs and control/newline characters).
 */
export function isPreviewableImagePath(rawPath: string): boolean {
  if (typeof rawPath !== "string") return false;
  const cleaned = cleanRawImagePathCandidate(rawPath);
  if (!cleaned || hasControlChar(cleaned)) {
    return false;
  }
  if (/^(?:https?:|data:|blob:|javascript:|vbscript:|about:)/i.test(cleaned)) {
    return false;
  }
  let normalized = cleaned.replace(/[?#].*$/, "");
  if (/^file:\/\//i.test(normalized)) {
    normalized = normalized.replace(/^file:\/\//i, "");
    try {
      normalized = decodeURIComponent(normalized);
    } catch {
      // Keep raw decoded string on malformed percent-encoding
    }
  }
  const lower = normalized.replace(/\\/g, "/").toLowerCase();
  const baseName = lower.split("/").pop() ?? "";
  return PREVIEWABLE_IMAGE_EXTENSIONS.some(
    (ext) => baseName.length > ext.length && baseName.endsWith(ext),
  );
}

function normalizeImagePathKey(rawPath: string): string {
  let cleaned = cleanRawImagePathCandidate(rawPath).replace(/[?#].*$/, "");
  if (/^file:\/\//i.test(cleaned)) {
    cleaned = cleaned.replace(/^file:\/\//i, "");
    try {
      cleaned = decodeURIComponent(cleaned);
    } catch {
      // ignore malformed URI sequences
    }
  }
  cleaned = cleaned.replace(/\\/g, "/");
  cleaned = cleaned.replace(/^\/([a-zA-Z]:\/)/, "$1");
  cleaned = cleaned.replace(/^\.\//, "");
  return cleaned.toLowerCase();
}

function extractImageBasename(rawPath: string): string {
  const cleaned = cleanRawImagePathCandidate(rawPath).replace(/[?#].*$/, "");
  const normalized = cleaned.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? (cleaned || "image");
}

function unescapeJsonPathString(raw: string): string {
  return raw.replace(/\\\\/g, "\\").replace(/\\\//g, "/").replace(/\\"/g, '"');
}

/**
 * Extracts deduplicated local/workspace image paths from a single tool call payload
 * (`changedPaths`, explicit `rawInput` path fields, and known screenshot/save lines in `output`).
 */
export function extractToolCallImagePaths(tool: ToolImageSource): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const pushIfImage = (raw: unknown) => {
    if (out.length >= MAX_IMAGES_PER_TOOL) return;
    if (typeof raw !== "string") return;
    const candidate = cleanRawImagePathCandidate(raw);
    if (!isPreviewableImagePath(candidate)) return;
    const key = normalizeImagePathKey(candidate);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(candidate);
  };

  if (Array.isArray(tool.changedPaths)) {
    for (const p of tool.changedPaths) {
      pushIfImage(p);
    }
  }

  if (tool.rawInput && typeof tool.rawInput === "object") {
    for (const key of EXPLICIT_INPUT_PATH_KEYS) {
      pushIfImage(tool.rawInput[key]);
    }
  }

  if (typeof tool.output === "string" && tool.output.trim()) {
    const output = tool.output;

    const savedLineRe = /Saved(?:\s+image)?(?:\s+file)?\s*(?:to)?:\s*([^\r\n]+)/gi;
    for (const match of output.matchAll(savedLineRe)) {
      if (match[1]) pushIfImage(match[1]);
    }

    const markdownImgRe = /!\[[^\]]*\]\(([^)\r\n]+)\)/g;
    for (const match of output.matchAll(markdownImgRe)) {
      if (match[1]) {
        // Strip optional Markdown title: `path "title"`
        const rawDest = match[1].trim().replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, "");
        pushIfImage(rawDest);
      }
    }

    const jsonPathRe =
      /"(?:savedPath|filePath|imagePath|outputPath|path)"\s*:\s*"((?:[^"\\]|\\.)+)"/gi;
    for (const match of output.matchAll(jsonPathRe)) {
      if (match[1]) {
        pushIfImage(unescapeJsonPathString(match[1]));
      }
    }
  }

  return out;
}

/**
 * Collects distinct previewable images referenced across a sequence of tool calls,
 * skipping failed calls and marking images as `pending` only when all references are still running.
 */
export function collectToolViewedImages(
  tools: ReadonlyArray<ToolImageSource>,
  maxImages = 12,
): ToolViewedImage[] {
  if (maxImages <= 0 || tools.length === 0) return [];
  const entries = new Map<string, { path: string; pending: boolean }>();

  for (const tool of tools) {
    if (tool.status === "failed") continue;
    const isInFlight = tool.status === "pending" || tool.status === "in_progress";
    const paths = extractToolCallImagePaths(tool);
    for (const p of paths) {
      const key = normalizeImagePathKey(p);
      if (!key) continue;
      const existing = entries.get(key);
      if (existing) {
        if (!isInFlight) {
          existing.pending = false;
        }
      } else if (entries.size < maxImages) {
        entries.set(key, { path: p, pending: isInFlight });
      }
    }
  }

  return Array.from(entries.values()).map(({ path, pending }) => ({
    path,
    label: extractImageBasename(path),
    pending,
  }));
}
