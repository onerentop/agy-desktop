import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface WorkspaceScriptTrustEntry {
  projectPath: string;
  fileRelPath: string;
  sha256: string;
  trustedAt: number;
}

const TRUST_STORE_FILENAME = "trusted-workspace-scripts.json";

let configuredStorePath: string | null = null;

function resolveCanonicalProjectPath(projectPath: string): string {
  const abs = path.resolve(projectPath);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function normalizeProjectKey(projectPath: string): string {
  const canonical = resolveCanonicalProjectPath(projectPath);
  return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

function normalizeLegacyProjectKey(projectPath: string): string {
  const resolved = path.resolve(projectPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function normalizeRelPath(fileRelPath: string): string {
  return fileRelPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function makeTrustKey(projectPath: string, fileRelPath: string): string {
  return `${normalizeProjectKey(projectPath)}::${normalizeRelPath(fileRelPath)}`;
}

export function configureWorkspaceTrustStore(userDataDir: string | null): void {
  configuredStorePath = userDataDir ? path.join(userDataDir, TRUST_STORE_FILENAME) : null;
}

export function computeFileSha256(filePath: string): string | null {
  try {
    const lstat = fs.lstatSync(filePath);
    if (lstat.isSymbolicLink() || !lstat.isFile()) return null;
    const content = fs.readFileSync(filePath);
    return crypto.createHash("sha256").update(content).digest("hex");
  } catch {
    return null;
  }
}

function readTrustMap(
  storePath: string | null = configuredStorePath,
): Record<string, WorkspaceScriptTrustEntry> {
  if (!storePath) return {};
  try {
    if (!fs.existsSync(storePath) || !fs.statSync(storePath).isFile()) return {};
    const parsed = JSON.parse(fs.readFileSync(storePath, "utf8")) as Record<
      string,
      WorkspaceScriptTrustEntry
    >;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

function writeTrustMap(
  map: Record<string, WorkspaceScriptTrustEntry>,
  storePath: string | null = configuredStorePath,
): void {
  if (!storePath) return;
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, `${JSON.stringify(map, null, 2)}\n`, "utf8");
}

function isFileRealPathInsideProject(projectReal: string, filePath: string): boolean {
  try {
    const lstat = fs.lstatSync(filePath);
    if (lstat.isSymbolicLink() || !lstat.isFile()) return false;
    const fileReal = fs.realpathSync(filePath);
    const normRoot = process.platform === "win32" ? projectReal.toLowerCase() : projectReal;
    const normFile = process.platform === "win32" ? fileReal.toLowerCase() : fileReal;
    const rootWithSep = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
    return normFile.startsWith(rootWithSep);
  } catch {
    return false;
  }
}

export function isTrustedWorkspaceScript(
  projectPath: string,
  fileRelPath: string,
  filePath: string,
  storePath?: string | null,
): boolean {
  const projectReal = resolveCanonicalProjectPath(projectPath);
  if (!isFileRealPathInsideProject(projectReal, filePath)) return false;
  const actualHash = computeFileSha256(filePath);
  if (!actualHash) return false;
  const map = readTrustMap(storePath ?? configuredStorePath);
  const entry = map[makeTrustKey(projectReal, fileRelPath)];
  return Boolean(entry && entry.sha256 === actualHash);
}

export function trustWorkspaceScript(
  projectPath: string,
  fileRelPath: string,
  filePath: string,
  storePath?: string | null,
): WorkspaceScriptTrustEntry {
  const projectReal = resolveCanonicalProjectPath(projectPath);
  if (!isFileRealPathInsideProject(projectReal, filePath)) {
    throw new Error(
      `Workspace script file is missing, symlinked, or outside project root: ${fileRelPath}`,
    );
  }
  const actualHash = computeFileSha256(filePath);
  if (!actualHash) {
    throw new Error(`Workspace script file not found or unreadable: ${fileRelPath}`);
  }
  const targetStore = storePath ?? configuredStorePath;
  const map = readTrustMap(targetStore);
  const entry: WorkspaceScriptTrustEntry = {
    projectPath: projectReal,
    fileRelPath: normalizeRelPath(fileRelPath),
    sha256: actualHash,
    trustedAt: Date.now(),
  };
  map[makeTrustKey(projectReal, fileRelPath)] = entry;
  writeTrustMap(map, targetStore);
  return entry;
}

export function revokeWorkspaceScriptTrust(
  projectPath: string,
  fileRelPath?: string,
  storePath?: string | null,
): void {
  const targetStore = storePath ?? configuredStorePath;
  const map = readTrustMap(targetStore);
  const projKeys = Array.from(
    new Set([normalizeProjectKey(projectPath), normalizeLegacyProjectKey(projectPath)]),
  );
  let changed = false;
  if (fileRelPath) {
    const normRel = normalizeRelPath(fileRelPath);
    for (const pk of projKeys) {
      const key = `${pk}::${normRel}`;
      if (key in map) {
        delete map[key];
        changed = true;
      }
    }
  } else {
    for (const pk of projKeys) {
      const prefix = `${pk}::`;
      for (const key of Object.keys(map)) {
        if (key.startsWith(prefix)) {
          delete map[key];
          changed = true;
        }
      }
    }
  }
  if (changed) {
    writeTrustMap(map, targetStore);
  }
}

export function listTrustedWorkspaceScripts(
  storePath?: string | null,
): WorkspaceScriptTrustEntry[] {
  const map = readTrustMap(storePath ?? configuredStorePath);
  return Object.values(map).sort((a, b) => b.trustedAt - a.trustedAt);
}
