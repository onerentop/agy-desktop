import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AcpDistributionKind,
  AcpDistributionPreference,
  AcpRegistryAgentSummary,
  NetworkProxyConfig,
} from "@agy-desktop/shared";
import { resolveAgySpawnSpec } from "./binary.ts";

const execFileAsync = promisify(execFile);

export const OFFICIAL_ACP_REGISTRY_URL =
  "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
export const OFFICIAL_ACP_REGISTRY_ORIGIN = "https://cdn.agentclientprotocol.com";
export const OFFICIAL_ANTIGRAVITY_REGISTRY_ID = "antigravity-acp";
const REGISTRY_CACHE_TTL_MS = 5 * 60_000;

export function isOfficialAntigravityRegistryId(agentId: string | null | undefined): boolean {
  return (agentId ?? "").trim().toLowerCase() === OFFICIAL_ANTIGRAVITY_REGISTRY_ID;
}

const AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
const AGENT_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const EXACT_NPM_SPEC_RE = /^(?:@[^/\s]+\/)?[^@\s]+@[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/;
const EXACT_UVX_SPEC_RE = /^[A-Za-z0-9._-]+(?:==|@)[0-9]+\.[0-9]+\.[0-9]+(?:[A-Za-z0-9._+-]*)?$/;

export type AcpPlatformTarget =
  | "darwin-aarch64"
  | "darwin-x86_64"
  | "linux-aarch64"
  | "linux-x86_64"
  | "windows-aarch64"
  | "windows-x86_64";

export interface AcpRegistryBinaryDistribution {
  archive: string;
  cmd: string;
  sha256?: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface AcpRegistryPackageDistribution {
  package: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface AcpRegistryAgentEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  authors: string[];
  license: string | null;
  website: string | null;
  repository: string | null;
  icon: string | null;
  distribution: {
    binary?: Partial<Record<AcpPlatformTarget, AcpRegistryBinaryDistribution>>;
    npx?: AcpRegistryPackageDistribution;
    uvx?: AcpRegistryPackageDistribution;
  };
}

export interface AcpRegistryCatalog {
  version: string | null;
  agents: AcpRegistryAgentEntry[];
  fetchedAt: number;
}

export interface AcpInstallReceipt {
  agentId: string;
  agentVersion: string;
  distribution: AcpDistributionKind;
  packageSpec?: string;
  archiveUrl?: string;
  executablePath: string;
  defaultArgs: string[];
  defaultEnv: Record<string, string>;
  installedAt: number;
}

export function validateRegistryAgentId(rawId: unknown): string {
  if (typeof rawId !== "string") {
    throw new Error("ACP Registry agent id must be a string.");
  }
  const id = rawId.trim();
  if (!id || id.length > 128 || !AGENT_ID_RE.test(id)) {
    throw new Error(`Invalid ACP Registry agent id: ${String(rawId)}`);
  }
  return id;
}

export function validateRegistryVersion(rawVersion: unknown): string {
  if (typeof rawVersion !== "string") {
    throw new Error("ACP Registry agent version must be a string.");
  }
  const version = rawVersion.trim();
  if (
    !version ||
    version === "." ||
    version === ".." ||
    version.includes("..") ||
    !AGENT_VERSION_RE.test(version)
  ) {
    throw new Error(`Invalid ACP Registry agent version: ${String(rawVersion)}`);
  }
  return version;
}

export function validateRegistryHttpsUrl(
  rawUrl: unknown,
  options?: { allowedOrigin?: string },
): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject control characters
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (options?.allowedOrigin && parsed.origin !== options.allowedOrigin) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function validatePinnedPackageSpec(pkg: string, kind: "npx" | "uvx"): string {
  const trimmed = pkg.trim();
  if (!trimmed || /[\s;&|<>`$]/.test(trimmed)) {
    throw new Error(`Invalid ${kind} package specification: ${pkg}`);
  }
  if (kind === "npx" && !EXACT_NPM_SPEC_RE.test(trimmed)) {
    throw new Error(`Registry npx package must pin an exact semver version: ${pkg}`);
  }
  if (kind === "uvx" && !EXACT_UVX_SPEC_RE.test(trimmed)) {
    throw new Error(`Registry uvx package must pin an exact version: ${pkg}`);
  }
  return trimmed;
}

export function resolveCurrentPlatformTargets(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): AcpPlatformTarget[] {
  if (platform === "win32") {
    return arch === "arm64" ? ["windows-aarch64", "windows-x86_64"] : ["windows-x86_64"];
  }
  if (platform === "darwin") {
    return arch === "arm64" ? ["darwin-aarch64", "darwin-x86_64"] : ["darwin-x86_64"];
  }
  return arch === "arm64" ? ["linux-aarch64", "linux-x86_64"] : ["linux-x86_64"];
}

export function resolveRegistryDistribution(
  agent: AcpRegistryAgentEntry,
  preference: AcpDistributionPreference = "auto",
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
):
  | { kind: "binary"; target: AcpPlatformTarget; spec: AcpRegistryBinaryDistribution }
  | { kind: "npx"; spec: AcpRegistryPackageDistribution }
  | { kind: "uvx"; spec: AcpRegistryPackageDistribution }
  | null {
  const order: AcpDistributionKind[] =
    preference === "auto" ? ["binary", "npx", "uvx"] : [preference];
  const platformTargets = resolveCurrentPlatformTargets(platform, arch);

  for (const kind of order) {
    if (kind === "binary" && agent.distribution.binary) {
      for (const target of platformTargets) {
        const binSpec = agent.distribution.binary[target];
        if (binSpec?.archive && binSpec?.cmd) {
          return { kind: "binary", target, spec: binSpec };
        }
      }
    }
    if (kind === "npx" && agent.distribution.npx?.package) {
      return { kind: "npx", spec: agent.distribution.npx };
    }
    if (kind === "uvx" && agent.distribution.uvx?.package) {
      return { kind: "uvx", spec: agent.distribution.uvx };
    }
  }
  return null;
}

export function listAvailableDistributions(
  agent: AcpRegistryAgentEntry,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): AcpDistributionKind[] {
  const kinds: AcpDistributionKind[] = [];
  const targets = resolveCurrentPlatformTargets(platform, arch);
  if (agent.distribution.binary && targets.some((t) => Boolean(agent.distribution.binary?.[t]))) {
    kinds.push("binary");
  }
  if (agent.distribution.npx?.package) {
    kinds.push("npx");
  }
  if (agent.distribution.uvx?.package) {
    kinds.push("uvx");
  }
  return kinds;
}

function normalizeRegistryEntry(raw: unknown): AcpRegistryAgentEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  let id: string;
  let version: string;
  try {
    id = validateRegistryAgentId(obj.id);
    version = validateRegistryVersion(obj.version);
  } catch {
    return null;
  }
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : id;
  const description = typeof obj.description === "string" ? obj.description.trim() : "";
  const authors = Array.isArray(obj.authors)
    ? obj.authors.filter((a): a is string => typeof a === "string" && Boolean(a.trim()))
    : [];
  const license = typeof obj.license === "string" && obj.license.trim() ? obj.license.trim() : null;
  const website = validateRegistryHttpsUrl(obj.website);
  const repository = validateRegistryHttpsUrl(obj.repository);
  const icon =
    validateRegistryHttpsUrl(obj.icon, { allowedOrigin: OFFICIAL_ACP_REGISTRY_ORIGIN }) ??
    `${OFFICIAL_ACP_REGISTRY_ORIGIN}/registry/v1/latest/${id}.svg`;

  const distRaw =
    obj.distribution && typeof obj.distribution === "object"
      ? (obj.distribution as Record<string, unknown>)
      : {};
  const distribution: AcpRegistryAgentEntry["distribution"] = {};

  if (distRaw.binary && typeof distRaw.binary === "object") {
    const binMap: Partial<Record<AcpPlatformTarget, AcpRegistryBinaryDistribution>> = {};
    for (const [targetKey, rawTargetSpec] of Object.entries(
      distRaw.binary as Record<string, unknown>,
    )) {
      if (!rawTargetSpec || typeof rawTargetSpec !== "object") continue;
      const spec = rawTargetSpec as Record<string, unknown>;
      const archive = validateRegistryHttpsUrl(spec.archive);
      const cmd = typeof spec.cmd === "string" ? spec.cmd.trim() : "";
      if (!archive || !cmd) continue;
      let normalizedSha256: string | undefined;
      if (spec.sha256 !== undefined && spec.sha256 !== null && String(spec.sha256).trim() !== "") {
        const candidateSha = typeof spec.sha256 === "string" ? spec.sha256.trim() : "";
        if (!/^[a-fA-F0-9]{64}$/.test(candidateSha)) {
          // Reject malformed checksum entries rather than silently stripping verification
          continue;
        }
        normalizedSha256 = candidateSha.toLowerCase();
      }
      binMap[targetKey as AcpPlatformTarget] = {
        archive,
        cmd,
        ...(normalizedSha256 ? { sha256: normalizedSha256 } : {}),
        ...(Array.isArray(spec.args)
          ? { args: spec.args.filter((a): a is string => typeof a === "string") }
          : {}),
        ...(spec.env && typeof spec.env === "object"
          ? {
              env: Object.fromEntries(
                Object.entries(spec.env as Record<string, unknown>)
                  .filter(([, v]) => typeof v === "string")
                  .map(([k, v]) => [k, String(v)]),
              ),
            }
          : {}),
      };
    }
    if (Object.keys(binMap).length > 0) {
      distribution.binary = binMap;
    }
  }

  for (const pkgKind of ["npx", "uvx"] as const) {
    const rawPkg = distRaw[pkgKind];
    if (rawPkg && typeof rawPkg === "object") {
      const spec = rawPkg as Record<string, unknown>;
      const pkg = typeof spec.package === "string" ? spec.package.trim() : "";
      if (pkg) {
        distribution[pkgKind] = {
          package: pkg,
          ...(Array.isArray(spec.args)
            ? { args: spec.args.filter((a): a is string => typeof a === "string") }
            : {}),
          ...(spec.env && typeof spec.env === "object"
            ? {
                env: Object.fromEntries(
                  Object.entries(spec.env as Record<string, unknown>)
                    .filter(([, v]) => typeof v === "string")
                    .map(([k, v]) => [k, String(v)]),
                ),
              }
            : {}),
        };
      }
    }
  }

  if (!distribution.binary && !distribution.npx && !distribution.uvx) {
    return null;
  }

  return {
    id,
    name,
    version,
    description,
    authors,
    license,
    website,
    repository,
    icon,
    distribution,
  };
}

export function parseOfficialAcpRegistryPayload(
  payload: unknown,
  fetchedAt = Date.now(),
): AcpRegistryCatalog {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid ACP Registry payload: expected JSON object.");
  }
  const obj = payload as Record<string, unknown>;
  const rawAgents = Array.isArray(obj.agents) ? obj.agents : [];
  const agents = rawAgents
    .map(normalizeRegistryEntry)
    .filter((entry): entry is AcpRegistryAgentEntry => entry !== null);
  return {
    version: typeof obj.version === "string" && obj.version.trim() ? obj.version.trim() : null,
    agents,
    fetchedAt,
  };
}

let memoryRegistryCache: AcpRegistryCatalog | null = null;

export function clearOfficialAcpRegistryCache(): void {
  memoryRegistryCache = null;
}

export async function fetchOfficialAcpRegistry(options?: {
  toolsRootDir?: string | null;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<AcpRegistryCatalog> {
  const now = Date.now();
  if (
    !options?.forceRefresh &&
    memoryRegistryCache &&
    now - memoryRegistryCache.fetchedAt < REGISTRY_CACHE_TTL_MS
  ) {
    return memoryRegistryCache;
  }

  const diskCachePath = options?.toolsRootDir?.trim()
    ? path.join(path.resolve(options.toolsRootDir), "registry-cache.json")
    : null;
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 12_000);
    try {
      const res = await fetchFn(OFFICIAL_ACP_REGISTRY_URL, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ACP Registry`);
      }
      const json = (await res.json()) as unknown;
      const catalog = parseOfficialAcpRegistryPayload(json, now);
      memoryRegistryCache = catalog;
      if (diskCachePath) {
        try {
          fs.mkdirSync(path.dirname(diskCachePath), { recursive: true });
          fs.writeFileSync(diskCachePath, JSON.stringify(catalog, null, 2), "utf8");
        } catch {
          // non-fatal cache write failure
        }
      }
      return catalog;
    } finally {
      clearTimeout(timer);
    }
  } catch (fetchErr) {
    if (diskCachePath && fs.existsSync(diskCachePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(diskCachePath, "utf8")) as unknown;
        const parsed = parseOfficialAcpRegistryPayload(raw, now);
        memoryRegistryCache = parsed;
        return parsed;
      } catch {
        // ignore corrupt disk cache
      }
    }
    throw fetchErr;
  }
}

export function toRegistryAgentSummary(
  agent: AcpRegistryAgentEntry,
  installedVersion: string | null,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): AcpRegistryAgentSummary {
  const distributions = listAvailableDistributions(agent, platform, arch);
  return {
    id: agent.id,
    name: agent.name,
    version: agent.version,
    description: agent.description,
    authors: agent.authors,
    license: agent.license,
    website: agent.website,
    repository: agent.repository,
    icon: agent.icon,
    distributions,
    installedVersion,
    compatible: distributions.length > 0,
  };
}

function isContainedInsideDir(rootDir: string, candidatePath: string): boolean {
  let resolvedRoot = path.resolve(rootDir);
  let resolvedCandidate = path.resolve(candidatePath);
  try {
    if (fs.existsSync(resolvedRoot)) {
      resolvedRoot = fs.realpathSync(resolvedRoot);
    }
    if (fs.existsSync(resolvedCandidate)) {
      resolvedCandidate = fs.realpathSync(resolvedCandidate);
    }
  } catch {
    return false;
  }
  const normRoot = process.platform === "win32" ? resolvedRoot.toLowerCase() : resolvedRoot;
  const normCand =
    process.platform === "win32" ? resolvedCandidate.toLowerCase() : resolvedCandidate;
  if (normCand === normRoot) return true;
  const withSep = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
  return normCand.startsWith(withSep);
}

function assertSafeArchiveEntryPaths(entries: string[]): void {
  for (const rawEntry of entries) {
    const entry = rawEntry.replace(/\r$/, "").trim();
    if (!entry) continue;
    if (entry.startsWith("/") || entry.startsWith("\\") || /^[a-zA-Z]:/.test(entry)) {
      throw new Error(`Unsafe absolute path in ACP archive: ${entry}`);
    }
    const parts = entry.split(/[\\/]+/);
    if (parts.some((p) => p === "..")) {
      throw new Error(`Unsafe path traversal segment in ACP archive: ${entry}`);
    }
  }
}

function assertSafeTarVerboseListing(lines: string[]): void {
  const pathEntries: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line) continue;
    // Reject symlinks ('l'), hardlinks ('h'), block/char devices ('b','c'), FIFOs ('p')
    const modeChar = line[0];
    if (
      modeChar === "l" ||
      modeChar === "h" ||
      modeChar === "b" ||
      modeChar === "c" ||
      modeChar === "p"
    ) {
      throw new Error(`Unsafe link or special file entry in ACP archive: ${line}`);
    }
    if (/\s->\s|\slink\s+to\s+/i.test(line)) {
      throw new Error(`Unsafe link target in ACP archive: ${line}`);
    }
    // Extract entry path (last field after timestamp/size metadata in `tar -tvf` output)
    const parts = line.split(/\s+/);
    const extractedPath = parts.length >= 6 ? parts.slice(5).join(" ") : line;
    pathEntries.push(extractedPath);
  }
  assertSafeArchiveEntryPaths(pathEntries);
}

function resolveExtractedCommand(targetDir: string, rawCmd: string): string {
  const trimmed = rawCmd.trim().replace(/^\.[\\/]+/, "");
  const direct = path.resolve(targetDir, trimmed);
  if (!isContainedInsideDir(targetDir, direct)) {
    throw new Error(`Archive command escapes install directory: ${rawCmd}`);
  }
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
    return direct;
  }
  const base = path.basename(trimmed);
  const stack = [targetDir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        if (
          entry.name === base ||
          (process.platform === "win32" && entry.name.toLowerCase() === `${base.toLowerCase()}.exe`)
        ) {
          if (isContainedInsideDir(targetDir, full)) {
            return full;
          }
        }
      }
    }
  }
  throw new Error(`Extracted archive does not contain expected command "${rawCmd}".`);
}

function buildCleanInstallEnv(
  baseEnv: NodeJS.ProcessEnv | undefined,
  networkProxy?: NetworkProxyConfig | null,
): Record<string, string> {
  const src = baseEnv ?? process.env;
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (v === undefined) continue;
    const upper = k.toUpperCase();
    if (
      upper === "NPM_CONFIG_PREFIX" ||
      upper === "ELECTRON_RUN_AS_NODE" ||
      upper === "CHROME_CRASHPAD_PIPE_NAME"
    ) {
      continue;
    }
    env[k] = v;
  }
  if (networkProxy?.mode === "custom" && networkProxy.url?.trim()) {
    const u = networkProxy.url.trim();
    env.HTTP_PROXY = u;
    env.HTTPS_PROXY = u;
    env.http_proxy = u;
    env.https_proxy = u;
  }
  return env;
}

function findBinInDir(binDir: string, candidates: string[]): string | null {
  if (!fs.existsSync(binDir)) return null;
  const entries = fs.readdirSync(binDir);
  for (const cand of candidates) {
    const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
    for (const ext of exts) {
      const match = entries.find((e) => e.toLowerCase() === `${cand}${ext}`.toLowerCase());
      if (match) {
        return path.join(binDir, match);
      }
    }
  }
  const fallback = entries.find((e) =>
    process.platform === "win32" ? /\.(exe|cmd|bat)$/i.test(e) : !e.startsWith("."),
  );
  return fallback ? path.join(binDir, fallback) : null;
}

export async function installRegistryAgentPackage(options: {
  agent: AcpRegistryAgentEntry;
  preference?: AcpDistributionPreference;
  toolsRootDir: string;
  pathEnv?: string;
  baseEnv?: NodeJS.ProcessEnv;
  networkProxy?: NetworkProxyConfig | null;
  fetchImpl?: typeof fetch;
  platform?: NodeJS.Platform;
  arch?: string;
}): Promise<AcpInstallReceipt> {
  const agentId = validateRegistryAgentId(options.agent.id);
  const version = validateRegistryVersion(options.agent.version);
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;

  const chosen = resolveRegistryDistribution(
    options.agent,
    options.preference ?? "auto",
    platform,
    arch,
  );
  if (!chosen) {
    throw new Error(
      `ACP agent "${agentId}" (${version}) has no compatible distribution for ${platform}/${arch}.`,
    );
  }

  const rootDir = path.resolve(options.toolsRootDir);
  const targetDir = path.join(rootDir, agentId, version);
  if (!isContainedInsideDir(rootDir, targetDir)) {
    throw new Error("Resolved install path escapes ACP tools root.");
  }
  fs.mkdirSync(targetDir, { recursive: true });

  const env = buildCleanInstallEnv(options.baseEnv, options.networkProxy);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  let receipt: AcpInstallReceipt;

  if (chosen.kind === "binary") {
    const archiveUrl = validateRegistryHttpsUrl(chosen.spec.archive);
    if (!archiveUrl) {
      throw new Error(`Invalid ACP binary archive URL: ${chosen.spec.archive}`);
    }
    const tmpDownloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-acp-dl-"));
    const urlPathLower = new URL(archiveUrl).pathname.toLowerCase();
    const archiveExt = urlPathLower.endsWith(".zip")
      ? ".zip"
      : urlPathLower.endsWith(".tar.xz")
        ? ".tar.xz"
        : ".tar.gz";
    const archivePath = path.join(tmpDownloadDir, `bundle${archiveExt}`);
    try {
      const downloadCtrl = new AbortController();
      const downloadTimer = setTimeout(() => downloadCtrl.abort(), 60_000);
      let res: Response;
      try {
        res = await fetchFn(archiveUrl, { signal: downloadCtrl.signal });
      } finally {
        clearTimeout(downloadTimer);
      }
      if (!res.ok) {
        throw new Error(`Failed to download ACP binary archive (HTTP ${res.status})`);
      }
      const contentLen = Number(res.headers?.get?.("content-length") ?? "0");
      const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
      if (Number.isFinite(contentLen) && contentLen > MAX_ARCHIVE_BYTES) {
        throw new Error(`ACP binary archive exceeds 256 MiB safety limit (${contentLen} bytes).`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > MAX_ARCHIVE_BYTES) {
        throw new Error(
          `ACP binary archive exceeds 256 MiB safety limit (${buf.byteLength} bytes).`,
        );
      }
      if (chosen.spec.sha256) {
        const actualSha = crypto.createHash("sha256").update(buf).digest("hex").toLowerCase();
        if (actualSha !== chosen.spec.sha256.toLowerCase()) {
          throw new Error(
            `SHA-256 verification failed for ${agentId}@${version}: expected ${chosen.spec.sha256}, got ${actualSha}`,
          );
        }
      }
      fs.writeFileSync(archivePath, buf);

      if (archiveExt === ".zip" && platform === "win32") {
        await execFileAsync(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            `Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip = [System.IO.Compression.ZipFile]::OpenRead('${archivePath.replace(/'/g, "''")}'); try { $zip.Entries | ForEach-Object { $_.FullName } } finally { $zip.Dispose() }`,
          ],
          { windowsHide: true, timeout: 20_000 },
        ).then(({ stdout }) => {
          assertSafeArchiveEntryPaths(stdout.split(/\r?\n/));
        });
        await execFileAsync(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`,
          ],
          { windowsHide: true, timeout: 60_000 },
        );
      } else {
        const listOut = await execFileAsync("tar", ["-tvf", archivePath], {
          windowsHide: true,
          timeout: 20_000,
        });
        assertSafeTarVerboseListing(listOut.stdout.split(/\r?\n/));
        await execFileAsync("tar", ["-xf", archivePath, "-C", targetDir], {
          windowsHide: true,
          timeout: 60_000,
        });
      }
    } finally {
      fs.rmSync(tmpDownloadDir, { recursive: true, force: true });
    }

    const executablePath = resolveExtractedCommand(targetDir, chosen.spec.cmd);
    if (platform !== "win32") {
      try {
        fs.chmodSync(executablePath, 0o755);
      } catch {
        // ignore chmod errors on unsupported fs
      }
    }
    receipt = {
      agentId,
      agentVersion: version,
      distribution: "binary",
      archiveUrl,
      executablePath,
      defaultArgs: chosen.spec.args ? [...chosen.spec.args] : [],
      defaultEnv: chosen.spec.env ? { ...chosen.spec.env } : {},
      installedAt: Date.now(),
    };
  } else if (chosen.kind === "npx") {
    const pkgSpec = validatePinnedPackageSpec(chosen.spec.package, "npx");
    const npmBin = platform === "win32" ? "npm.cmd" : "npm";
    const spawnSpec = resolveAgySpawnSpec(npmBin, [
      "install",
      "--prefix",
      targetDir,
      "--no-audit",
      "--no-fund",
      pkgSpec,
    ]);
    await execFileAsync(spawnSpec.command, spawnSpec.args, {
      env,
      windowsHide: true,
      windowsVerbatimArguments: spawnSpec.windowsVerbatimArguments,
      timeout: 120_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const pkgBaseName = pkgSpec.replace(/^@[^/]+\//, "").replace(/@[^@]+$/, "");
    const binDir = path.join(targetDir, "node_modules", ".bin");
    const executablePath = findBinInDir(binDir, [agentId, pkgBaseName]);
    if (!executablePath) {
      throw new Error(`Installed ${pkgSpec}, but no executable binary was found in ${binDir}`);
    }
    receipt = {
      agentId,
      agentVersion: version,
      distribution: "npx",
      packageSpec: pkgSpec,
      executablePath,
      defaultArgs: chosen.spec.args ? [...chosen.spec.args] : [],
      defaultEnv: chosen.spec.env ? { ...chosen.spec.env } : {},
      installedAt: Date.now(),
    };
  } else {
    const pkgSpec = validatePinnedPackageSpec(chosen.spec.package, "uvx");
    const uvToolsDir = path.join(targetDir, "uv-tools");
    const uvBinDir = path.join(targetDir, "bin");
    fs.mkdirSync(uvToolsDir, { recursive: true });
    fs.mkdirSync(uvBinDir, { recursive: true });
    const uvEnv = {
      ...env,
      UV_TOOL_DIR: uvToolsDir,
      UV_TOOL_BIN_DIR: uvBinDir,
    };
    const uvBin = platform === "win32" ? "uv.exe" : "uv";
    await execFileAsync(uvBin, ["tool", "install", "--force", pkgSpec], {
      env: uvEnv,
      windowsHide: true,
      timeout: 120_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const pkgBaseName = pkgSpec.replace(/(?:==|@).+$/, "");
    const executablePath = findBinInDir(uvBinDir, [agentId, pkgBaseName]);
    if (!executablePath) {
      throw new Error(`Installed ${pkgSpec}, but no executable binary was found in ${uvBinDir}`);
    }
    receipt = {
      agentId,
      agentVersion: version,
      distribution: "uvx",
      packageSpec: pkgSpec,
      executablePath,
      defaultArgs: chosen.spec.args ? [...chosen.spec.args] : [],
      defaultEnv: chosen.spec.env ? { ...chosen.spec.env } : {},
      installedAt: Date.now(),
    };
  }

  const receiptPath = path.join(targetDir, "install-receipt.json");
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2), "utf8");
  return receipt;
}

export function readInstalledRegistryReceipt(
  rawAgentId: string,
  toolsRootDir?: string | null,
): AcpInstallReceipt | null {
  const root = toolsRootDir?.trim();
  if (!root) return null;
  let agentId: string;
  try {
    agentId = validateRegistryAgentId(rawAgentId);
  } catch {
    return null;
  }
  const agentDir = path.join(path.resolve(root), agentId);
  if (!isContainedInsideDir(root, agentDir) || !fs.existsSync(agentDir)) {
    return null;
  }
  let latest: AcpInstallReceipt | null = null;
  for (const entry of fs.readdirSync(agentDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const receiptPath = path.join(agentDir, entry.name, "install-receipt.json");
    if (!fs.existsSync(receiptPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(receiptPath, "utf8")) as AcpInstallReceipt;
      if (
        parsed?.executablePath &&
        fs.existsSync(parsed.executablePath) &&
        (!latest || parsed.installedAt > latest.installedAt)
      ) {
        latest = parsed;
      }
    } catch {
      // ignore invalid receipt
    }
  }
  return latest;
}

export function uninstallRegistryAgentFiles(rawAgentId: string, toolsRootDir: string): boolean {
  const agentId = validateRegistryAgentId(rawAgentId);
  const root = path.resolve(toolsRootDir);
  const agentDir = path.join(root, agentId);
  if (!isContainedInsideDir(root, agentDir)) {
    throw new Error("Refused to delete path outside ACP tools root.");
  }
  if (!fs.existsSync(agentDir)) {
    return false;
  }
  fs.rmSync(agentDir, { recursive: true, force: true });
  return true;
}
