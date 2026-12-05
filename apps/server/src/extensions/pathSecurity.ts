import fs from "node:fs";
import path from "node:path";

// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control character rejection for cmd.exe safety
const CMD_METACHAR_RE = /[\0\r\n&|<>^%!"();,=]/;
const ALLOWED_PROJECT_SKILL_PREFIXES = [".gemini/skills/", ".agents/skills/", ".agent/skills/"];
const ALLOWED_PROJECT_INSTRUCTION_FILES = new Set(["AGENTS.md", ".agy/instructions.md"]);
export const UNC_PATH_RE = /^(\\\\|\/\/)/;
const WINDOWS_RESERVED_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function parseSkillFrontmatter(
  raw: string,
  fallbackName: string,
): {
  name: string;
  description: string;
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!match?.[1]) {
    return { name: fallbackName, description: "" };
  }
  const block = match[1];
  let name = fallbackName;
  let description = "";
  for (const line of block.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key === "name" && val) name = val;
    if (key === "description" && val) description = val;
  }
  return { name, description };
}

export function slugifyName(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "custom-skill"
  );
}

export function hasUnsafeCmdMetachars(value: string): boolean {
  return CMD_METACHAR_RE.test(value);
}

export function resolveWindowsExecutableFromPath(
  command: string,
  env: Record<string, string> = {},
): string {
  const trimmed = command.trim();
  if (!trimmed) return trimmed;

  const pathExtRaw = env.PATHEXT ?? process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD";
  const pathExts = pathExtRaw
    .split(";")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const isExistingFile = (p: string): boolean => {
    try {
      return fs.existsSync(p) && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };

  const hasExplicitSep =
    trimmed.includes("/") || trimmed.includes("\\") || /^[a-zA-Z]:/.test(trimmed);
  if (hasExplicitSep) {
    if (isExistingFile(trimmed)) return trimmed;
    if (!path.extname(trimmed)) {
      for (const ext of pathExts) {
        const candidate = `${trimmed}${ext}`;
        if (isExistingFile(candidate)) return candidate;
      }
    }
    return trimmed;
  }

  const pathEnv = env.PATH ?? env.Path ?? process.env.PATH ?? process.env.Path ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const hasExt = Boolean(path.extname(trimmed));

  for (const dir of dirs) {
    if (hasExt) {
      const candidate = path.join(dir, trimmed);
      if (isExistingFile(candidate)) return candidate;
    } else {
      for (const ext of pathExts) {
        const candidate = path.join(dir, `${trimmed}${ext}`);
        if (isExistingFile(candidate)) return candidate;
      }
      const exact = path.join(dir, trimmed);
      if (isExistingFile(exact)) return exact;
    }
  }
  return trimmed;
}

export function normalizeAndValidateProjectSkillRelPath(relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = normalized.split("/");
  if (
    segments.length < 4 ||
    segments.some((s) => s === "" || s === "." || s === "..") ||
    !normalized.endsWith("/SKILL.md") ||
    !ALLOWED_PROJECT_SKILL_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  ) {
    throw new Error(
      `Invalid project skill path: "${relPath}" (must be under .gemini/skills/, .agents/skills/, or .agent/skills/ and end with /SKILL.md)`,
    );
  }
  return normalized;
}

export function assertValidProjectInstructionFile(
  projectFile?: string,
): "AGENTS.md" | ".agy/instructions.md" | undefined {
  if (projectFile === undefined) return undefined;
  if (!ALLOWED_PROJECT_INSTRUCTION_FILES.has(projectFile)) {
    throw new Error(
      `Invalid project instruction file: "${String(projectFile)}" (allowed: AGENTS.md, .agy/instructions.md)`,
    );
  }
  return projectFile as "AGENTS.md" | ".agy/instructions.md";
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

export function isContainedWithTrailingSep(basePath: string, candidatePath: string): boolean {
  const normBase = process.platform === "win32" ? basePath.toLowerCase() : basePath;
  const normCand = process.platform === "win32" ? candidatePath.toLowerCase() : candidatePath;
  if (normCand === normBase) return true;
  const baseWithSep = normBase.endsWith(path.sep) ? normBase : `${normBase}${path.sep}`;
  return normCand.startsWith(baseWithSep);
}

function findNearestExistingAncestor(targetPath: string): string | null {
  let curr = path.resolve(targetPath);
  while (true) {
    try {
      fs.lstatSync(curr);
      return curr;
    } catch {
      const parent = path.dirname(curr);
      if (parent === curr) return null;
      curr = parent;
    }
  }
}

function resolveRealPathViaNearestAncestor(targetPath: string): string | null {
  if (!targetPath || targetPath.includes("\0") || UNC_PATH_RE.test(targetPath)) {
    return null;
  }
  const abs = path.resolve(targetPath);
  const ancestor = findNearestExistingAncestor(abs);
  if (!ancestor) return null;
  try {
    if (fs.lstatSync(ancestor).isSymbolicLink()) return null;
    const ancestorReal = fs.realpathSync(ancestor);
    const tail = path.relative(ancestor, abs);
    if (tail && hasWindowsReservedSegment(tail)) return null;
    return tail ? path.join(ancestorReal, tail) : ancestorReal;
  } catch {
    return null;
  }
}

/**
 * Strictly validates that `candidateOrRel` resolves within `baseDir`:
 * - Blocks UNC paths, NUL bytes, and Windows reserved device names
 * - Walks every path segment under `baseDir` with `lstatSync` to reject symlinks, NTFS junctions, and dangling links
 * - Verifies `fs.realpathSync` containment with trailing `path.sep`
 */
export function resolveInsideDir(baseDir: string, relFile: string): string | null {
  if (
    !baseDir ||
    !relFile ||
    baseDir.includes("\0") ||
    relFile.includes("\0") ||
    UNC_PATH_RE.test(baseDir) ||
    UNC_PATH_RE.test(relFile)
  ) {
    return null;
  }
  const cleanRel = relFile.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = cleanRel.split("/").filter(Boolean);
  if (segments.some((s) => s === ".." || s === ".") || hasWindowsReservedSegment(cleanRel)) {
    return null;
  }
  const base = path.resolve(baseDir);
  const full = path.resolve(base, cleanRel);
  if (!isContainedWithTrailingSep(base, full)) {
    return null;
  }

  // Validate baseDir & existing ancestors contain no symlink/junction escape
  const baseReal = resolveRealPathViaNearestAncestor(base);
  if (!baseReal) return null;

  // Walk every segment from base -> full using lstatSync (detects symlinks, junctions, and dangling links)
  let curr = base;
  let deepestExisting = base;
  let baseExists = false;
  try {
    const baseSt = fs.lstatSync(base);
    if (baseSt.isSymbolicLink() || !baseSt.isDirectory()) return null;
    baseExists = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") return null;
  }

  if (baseExists) {
    for (const seg of segments) {
      curr = path.join(curr, seg);
      try {
        const st = fs.lstatSync(curr);
        if (st.isSymbolicLink()) return null;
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
      if (!isContainedWithTrailingSep(baseReal, existingReal)) {
        return null;
      }
    } catch {
      return null;
    }
  } else {
    const fullReal = resolveRealPathViaNearestAncestor(full);
    if (!fullReal || !isContainedWithTrailingSep(baseReal, fullReal)) {
      return null;
    }
  }

  return full;
}
