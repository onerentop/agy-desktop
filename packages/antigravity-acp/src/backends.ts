import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AgentBackendCapabilities,
  AgentBackendConfig,
  AgentBackendKind,
  AgentBackendStatus,
  AuthMethod,
  NetworkProxyConfig,
} from "@agy-desktop/shared";
import {
  type AcpInstallReceipt,
  OFFICIAL_ANTIGRAVITY_REGISTRY_ID,
  readInstalledRegistryReceipt,
} from "./acpRegistry.ts";
import {
  isStandaloneAgyAcpServerBinary,
  probeAgyBinaryStatus,
  resolveAgyBinary,
  resolveAgySpawnSpec,
} from "./binary.ts";
import { type AgyProfile, buildAgyArgs, buildAgyEnv, ensureLoopbackNoProxy } from "./profile.ts";
import { materializeBackendShadowHome } from "./shadowHome.ts";

const execFileAsync = promisify(execFile);

export interface AcpBackendSpawnSpec {
  command: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
  env: Record<string, string>;
  useStdoutFilter: boolean;
  enableAgyLogPoll: boolean;
  skipVersionCheck: boolean;
  configuredAuthMethodId?: string | null;
}

export interface ResolveBackendSpawnContext {
  binaryPath?: string | null;
  profile?: AgyProfile | null;
  authMethod?: AuthMethod;
  apiKey?: string | null;
  vertexProject?: string | null;
  vertexLocation?: string | null;
  vertexCredentialsPath?: string | null;
  networkProxy?: NetworkProxyConfig | null;
  includeDefaultCustomizations?: boolean;
  agentName?: string | null;
  additionalDirs?: string[];
  logFilePath?: string | null;
  tempDir?: string | null;
  baseEnv?: NodeJS.ProcessEnv;
  profilesRootDir?: string | null;
  bridgesRootDir?: string | null;
  acpToolsRootDir?: string | null;
}

export interface ProbeBackendOptions {
  agyBinaryOverride?: string | null;
  forceSpawn?: boolean;
  timeoutMs?: number;
  pathEnv?: string;
  skipVersionProbe?: boolean;
  bridgesRootDir?: string | null;
  acpToolsRootDir?: string | null;
  baseEnv?: NodeJS.ProcessEnv;
  networkProxy?: NetworkProxyConfig | null;
}

export interface AcpBackendAdapter {
  readonly kind: AgentBackendKind;
  readonly defaultId: string;
  readonly defaultLabel: string;
  readonly candidateCommands: readonly string[];
  readonly defaultArgs: readonly string[];
  readonly capabilities: AgentBackendCapabilities;
  resolveSpawnSpec(
    config: AgentBackendConfig,
    ctx?: ResolveBackendSpawnContext,
  ): AcpBackendSpawnSpec;
  probe(config: AgentBackendConfig, options?: ProbeBackendOptions): Promise<AgentBackendStatus>;
}

const ANTIGRAVITY_CAPABILITIES: AgentBackendCapabilities = {
  supportsProfileIsolation: true,
  supportsQuota: true,
  supportsPrewarmPool: true,
  supportsMcpServers: true,
  supportsCustomAuth: true,
};

const GENERIC_ACP_CAPABILITIES: AgentBackendCapabilities = {
  supportsProfileIsolation: true,
  supportsQuota: false,
  supportsPrewarmPool: false,
  supportsMcpServers: true,
  supportsCustomAuth: false,
};

const QUOTA_SUPPORTED_GENERIC_KINDS = new Set<AgentBackendKind>([
  "claude-code",
  "codex",
  "gemini-cli",
  "copilot",
  "opencode",
  "kiro",
]);

export function getBackendCapabilities(kind: AgentBackendKind): AgentBackendCapabilities {
  if (kind === "antigravity") {
    return { ...ANTIGRAVITY_CAPABILITIES };
  }
  if (QUOTA_SUPPORTED_GENERIC_KINDS.has(kind)) {
    return { ...GENERIC_ACP_CAPABILITIES, supportsQuota: true };
  }
  return { ...GENERIC_ACP_CAPABILITIES };
}

interface BuiltinPresetDefinition {
  config: AgentBackendConfig;
  candidateCommands: readonly string[];
  defaultArgs: readonly string[];
}

const BUILTIN_PRESET_DEFS: readonly BuiltinPresetDefinition[] = [
  {
    config: {
      id: "antigravity",
      kind: "antigravity",
      label: "Antigravity (agy)",
      enabled: true,
      command: null,
      args: [],
      env: {},
      builtin: true,
    },
    candidateCommands: ["agy"],
    defaultArgs: ["acp"],
  },
  {
    config: {
      id: "claude-code",
      kind: "claude-code",
      label: "Claude Code (ACP)",
      enabled: true,
      command: null,
      args: [],
      env: {},
      builtin: true,
    },
    candidateCommands: ["claude-agent-acp", "claude-code-acp"],
    defaultArgs: [],
  },
  {
    config: {
      id: "codex",
      kind: "codex",
      label: "OpenAI Codex (ACP)",
      enabled: true,
      command: null,
      args: [],
      env: {},
      builtin: true,
    },
    candidateCommands: ["codex-acp"],
    defaultArgs: [],
  },
  {
    config: {
      id: "opencode",
      kind: "opencode",
      label: "OpenCode (ACP)",
      enabled: true,
      command: null,
      args: ["acp"],
      env: {},
      builtin: true,
    },
    candidateCommands: ["opencode"],
    defaultArgs: ["acp"],
  },
  {
    config: {
      id: "gemini-cli",
      kind: "gemini-cli",
      label: "Gemini CLI (ACP)",
      enabled: true,
      command: null,
      args: ["--acp"],
      env: {},
      builtin: true,
    },
    candidateCommands: ["gemini"],
    defaultArgs: ["--acp"],
  },
  {
    config: {
      id: "copilot",
      kind: "copilot",
      label: "GitHub Copilot (ACP)",
      enabled: true,
      command: null,
      args: ["--acp", "--stdio"],
      env: {},
      builtin: true,
    },
    candidateCommands: ["copilot", "github-copilot-cli"],
    defaultArgs: ["--acp", "--stdio"],
  },
  {
    config: {
      id: "cursor",
      kind: "cursor",
      label: "Cursor Agent (ACP)",
      enabled: true,
      command: null,
      args: ["acp"],
      env: {},
      builtin: true,
    },
    candidateCommands: ["cursor-agent", "agent"],
    defaultArgs: ["acp"],
  },
  {
    config: {
      id: "kiro",
      kind: "kiro",
      label: "Kiro CLI (ACP)",
      enabled: true,
      command: null,
      args: ["acp"],
      env: {},
      builtin: true,
    },
    candidateCommands: ["kiro-cli"],
    defaultArgs: ["acp"],
  },
  {
    config: {
      id: "custom-acp",
      kind: "custom-acp",
      label: "Custom ACP",
      enabled: false,
      command: null,
      args: [],
      env: {},
      builtin: true,
    },
    candidateCommands: [],
    defaultArgs: [],
  },
];

export const BUILTIN_AGENT_BACKENDS: readonly AgentBackendConfig[] = BUILTIN_PRESET_DEFS.map(
  (def) => ({
    ...def.config,
    args: def.config.args ? [...def.config.args] : undefined,
    env: def.config.env ? { ...def.config.env } : undefined,
  }),
);

function getPresetDefByKind(kind: AgentBackendKind): BuiltinPresetDefinition {
  return (
    BUILTIN_PRESET_DEFS.find((def) => def.config.kind === kind) ??
    BUILTIN_PRESET_DEFS[BUILTIN_PRESET_DEFS.length - 1]!
  );
}

/**
 * Merges user-configured backends with the 6 built-in presets.
 * - Preserves built-in order and overrides matching built-in IDs with user values.
 * - Appends additional user-defined custom backends with `builtin: false`.
 */
export function mergeBackendConfigs(
  customBackends?: readonly AgentBackendConfig[] | null,
): AgentBackendConfig[] {
  const customList = Array.isArray(customBackends) ? customBackends : [];
  const customById = new Map<string, AgentBackendConfig>();
  for (const item of customList) {
    const id = item?.id?.trim();
    if (!id) continue;
    customById.set(id, item);
  }

  const merged: AgentBackendConfig[] = [];
  const seenIds = new Set<string>();

  for (const builtin of BUILTIN_AGENT_BACKENDS) {
    const override = customById.get(builtin.id);
    seenIds.add(builtin.id);
    if (override) {
      merged.push({
        id: builtin.id,
        kind: builtin.kind,
        label: override.label?.trim() || builtin.label,
        enabled: override.enabled ?? builtin.enabled,
        command: override.command !== undefined ? override.command : builtin.command,
        args:
          override.args !== undefined &&
          !(override.args.length === 0 && !override.command?.trim() && builtin.kind !== "custom-acp")
            ? [...override.args]
            : [...(builtin.args ?? [])],
        env:
          override.env !== undefined ? { ...override.env } : builtin.env ? { ...builtin.env } : {},
        builtin: true,
        configured: override.configured ?? true,
        ...(override.accentColor !== undefined ? { accentColor: override.accentColor } : {}),
        ...(override.favoriteModels !== undefined
          ? { favoriteModels: [...override.favoriteModels] }
          : {}),
        ...(override.hiddenModels !== undefined ? { hiddenModels: [...override.hiddenModels] } : {}),
        ...(override.source !== undefined ? { source: override.source } : {}),
        ...(override.registryAgentId !== undefined
          ? { registryAgentId: override.registryAgentId }
          : {}),
        ...(override.distribution !== undefined ? { distribution: override.distribution } : {}),
        ...(override.authMethodId !== undefined ? { authMethodId: override.authMethodId } : {}),
        ...(override.customModels !== undefined ? { customModels: [...override.customModels] } : {}),
        ...(override.isolationMode !== undefined ? { isolationMode: override.isolationMode } : {}),
        ...(override.shadowHomeDir !== undefined ? { shadowHomeDir: override.shadowHomeDir } : {}),
        ...(override.mirrorSharedConfig !== undefined
          ? { mirrorSharedConfig: override.mirrorSharedConfig }
          : {}),
      });
    } else {
      merged.push({
        ...builtin,
        args: builtin.args ? [...builtin.args] : [],
        env: builtin.env ? { ...builtin.env } : {},
        builtin: true,
        configured: builtin.id === "antigravity",
      });
    }
  }

  for (const item of customList) {
    const id = item?.id?.trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    merged.push({
      id,
      kind: item.kind,
      label: item.label?.trim() || id,
      enabled: item.enabled ?? true,
      command: item.command ?? null,
      args: item.args ? [...item.args] : [],
      env: item.env ? { ...item.env } : {},
      builtin: false,
      configured: item.configured ?? true,
      ...(item.accentColor !== undefined ? { accentColor: item.accentColor } : {}),
      ...(item.favoriteModels !== undefined
        ? { favoriteModels: [...item.favoriteModels] }
        : {}),
      ...(item.hiddenModels !== undefined ? { hiddenModels: [...item.hiddenModels] } : {}),
      ...(item.source !== undefined ? { source: item.source } : {}),
      ...(item.registryAgentId !== undefined ? { registryAgentId: item.registryAgentId } : {}),
      ...(item.distribution !== undefined ? { distribution: item.distribution } : {}),
      ...(item.authMethodId !== undefined ? { authMethodId: item.authMethodId } : {}),
      ...(item.customModels !== undefined ? { customModels: [...item.customModels] } : {}),
      ...(item.isolationMode !== undefined ? { isolationMode: item.isolationMode } : {}),
      ...(item.shadowHomeDir !== undefined ? { shadowHomeDir: item.shadowHomeDir } : {}),
      ...(item.mirrorSharedConfig !== undefined
        ? { mirrorSharedConfig: item.mirrorSharedConfig }
        : {}),
    });
  }

  return merged;
}

const WIN_EXECUTABLE_EXTS = [".exe", ".cmd", ".bat", ".com"] as const;

function hasWindowsPeHeader(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.allocUnsafe(2);
    const bytesRead = fs.readSync(fd, buf, 0, 2, 0);
    return bytesRead === 2 && buf[0] === 0x4d && buf[1] === 0x5a;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

function isExistingFile(filePath: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (platform === "win32") {
      const lower = filePath.toLowerCase();
      if (!WIN_EXECUTABLE_EXTS.some((ext) => lower.endsWith(ext))) {
        return hasWindowsPeHeader(filePath);
      }
      return true;
    }
    try {
      fs.accessSync(filePath, fs.constants.X_OK);
    } catch {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function buildCommandCandidates(cmd: string, platform: NodeJS.Platform): string[] {
  if (platform !== "win32") {
    return [cmd];
  }
  const lower = cmd.toLowerCase();
  const hasKnownExt = WIN_EXECUTABLE_EXTS.some((ext) => lower.endsWith(ext));
  if (hasKnownExt) {
    return [cmd];
  }
  return [`${cmd}.exe`, `${cmd}.cmd`, `${cmd}.bat`, `${cmd}.com`, cmd];
}

const CONTROL_CHAR_RE = /[\0\r\n]/;
const UNC_PATH_RE = /^(\\\\|\/\/)/;

const BLOCKED_EXACT_ENV_KEYS = new Set([
  "NODE_OPTIONS",
  "BASH_ENV",
  "ENV",
  "COMSPEC",
  "PATH",
  "ELECTRON_RUN_AS_NODE",
  "CHROME_CRASHPAD_PIPE_NAME",
]);

/**
 * Checks whether an environment variable key is disallowed for user-configured ACP backends
 * (case-insensitive check against dynamic linker / interpreter / shell / host injection keys).
 */
export function isBlockedBackendEnvKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(key) || trimmed.includes("=")) {
    return true;
  }
  const upper = trimmed.toUpperCase();
  if (upper.startsWith("LD_") || upper.startsWith("DYLD_") || upper.startsWith("PYTHON")) {
    return true;
  }
  return BLOCKED_EXACT_ENV_KEYS.has(upper);
}

/**
 * Validates and sanitizes user-supplied backend environment variables.
 * Throws a descriptive error if any key is blocked or contains control characters.
 */
export function sanitizeBackendEnv(
  env?: Record<string, string> | null,
): Record<string, string> {
  if (!env) return {};
  const result: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(env)) {
    if (CONTROL_CHAR_RE.test(rawKey)) {
      throw new Error(`环境变量名包含非法控制字符`);
    }
    const key = rawKey.trim();
    if (!key) continue;
    if (isBlockedBackendEnvKey(key)) {
      throw new Error(`出于安全限制，禁止配置受限环境变量: ${key}`);
    }
    const val = String(rawVal ?? "");
    if (CONTROL_CHAR_RE.test(val)) {
      throw new Error(`环境变量 "${key}" 的值包含非法控制字符`);
    }
    result[key] = val;
  }
  return result;
}

/**
 * Validates a backend executable command string against UNC network paths and control characters.
 * Returns the trimmed command string, or `null` when empty/unset.
 */
export function validateBackendCommand(command?: string | null): string | null {
  if (command === undefined || command === null) return null;
  if (CONTROL_CHAR_RE.test(command)) {
    throw new Error("后端命令包含非法控制字符");
  }
  const trimmed = command.trim();
  if (!trimmed) return null;
  if (UNC_PATH_RE.test(trimmed)) {
    throw new Error(`出于安全限制，不允许使用 UNC 网络路径作为后端命令: ${trimmed}`);
  }
  return trimmed;
}

/**
 * Resolves an executable name or path across `PATH` with Windows `.exe`/`.cmd`/`.bat`
 * and POSIX executable checks.
 */
export function resolveCommandInPath(
  cmd: string,
  options?: {
    pathEnv?: string;
    platform?: NodeJS.Platform;
    cwd?: string;
  },
): string | null {
  const trimmed = validateBackendCommand(cmd);
  if (!trimmed) return null;

  const platform = options?.platform ?? process.platform;
  const hasSeparator = trimmed.includes("/") || trimmed.includes("\\");
  if (hasSeparator || path.isAbsolute(trimmed)) {
    const resolvedBase =
      path.isAbsolute(trimmed) || !options?.cwd ? trimmed : path.resolve(options.cwd, trimmed);
    for (const candidate of buildCommandCandidates(resolvedBase, platform)) {
      if (isExistingFile(candidate, platform)) {
        return candidate;
      }
    }
    return null;
  }

  const rawPathEnv = options?.pathEnv ?? process.env.PATH ?? process.env.Path ?? "";
  const sep = platform === "win32" ? ";" : ":";
  const candidates = buildCommandCandidates(trimmed, platform);

  for (const rawDir of rawPathEnv.split(sep)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    for (const name of candidates) {
      const full = path.join(dir, name);
      if (isExistingFile(full, platform)) {
        return full;
      }
    }
  }
  return null;
}

const GENERIC_STRIPPED_ENV_KEYS = new Set([
  "ELECTRON_RUN_AS_NODE",
  "CHROME_CRASHPAD_PIPE_NAME",
  "NO_BROWSER",
  "SSH_CONNECTION",
  "SSH_CLIENT",
  "SSH_TTY",
  "CLAUDE_CODE_REMOTE",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
]);

const PROXY_ENV_KEYS = new Set([
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
]);

const SOCKS_PROXY_RE = /^socks(?:4|5|5h):\/\//i;
const HTTP_PROXY_RE = /^https?:\/\//i;

/**
 * Normalizes `ALL_PROXY` / `all_proxy` from `socks5://` (or `socks5h://` / `socks4://`)
 * to the configured HTTP/HTTPS proxy URL when both are present, preventing Bun/Node CLI
 * runtimes (such as `opencode`) from deadlocking on SOCKS `ALL_PROXY` in mixed-port setups.
 */
export function normalizeCompatibleAllProxy(
  env: Record<string, string>,
): Record<string, string> {
  const candidates = [env.HTTPS_PROXY, env.https_proxy, env.HTTP_PROXY, env.http_proxy];
  const httpProxyUrl = candidates.find((val) => typeof val === "string" && HTTP_PROXY_RE.test(val.trim()))?.trim();
  if (!httpProxyUrl) {
    return env;
  }
  if (typeof env.ALL_PROXY === "string" && SOCKS_PROXY_RE.test(env.ALL_PROXY.trim())) {
    env.ALL_PROXY = httpProxyUrl;
  }
  if (typeof env.all_proxy === "string" && SOCKS_PROXY_RE.test(env.all_proxy.trim())) {
    env.all_proxy = httpProxyUrl;
  }
  return env;
}

/**
 * Builds a sanitized environment for generic third-party ACP CLIs:
 * - Strips Electron host variables (`ELECTRON_RUN_AS_NODE`, `CHROME_CRASHPAD_PIPE_NAME`).
 * - Applies desktop network proxy settings and loopback `NO_PROXY` bypass.
 * - Preserves local CLI auth environment variables (e.g. `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`).
 * - Merges user-supplied non-restricted `extraEnv`.
 */
export function buildGenericAcpEnv(options?: {
  baseEnv?: NodeJS.ProcessEnv;
  networkProxy?: NetworkProxyConfig | null;
  extraEnv?: Record<string, string> | null;
  tempDir?: string | null;
}): Record<string, string> {
  const sourceEnv = options?.baseEnv ?? process.env;
  const proxyMode = options?.networkProxy?.mode ?? "system";
  const env: Record<string, string> = {};

  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    if (GENERIC_STRIPPED_ENV_KEYS.has(key) || GENERIC_STRIPPED_ENV_KEYS.has(key.toUpperCase())) {
      continue;
    }
    if ((proxyMode === "direct" || proxyMode === "custom") && PROXY_ENV_KEYS.has(key)) {
      continue;
    }
    env[key] = value;
  }

  if (proxyMode === "custom" && options?.networkProxy?.url?.trim()) {
    const proxyUrl = options.networkProxy.url.trim();
    env.HTTP_PROXY = proxyUrl;
    env.HTTPS_PROXY = proxyUrl;
    env.ALL_PROXY = proxyUrl;
    env.http_proxy = proxyUrl;
    env.https_proxy = proxyUrl;
    env.all_proxy = proxyUrl;
    if (options.networkProxy.bypass?.trim()) {
      const bypass = options.networkProxy.bypass.trim();
      env.NO_PROXY = bypass;
      env.no_proxy = bypass;
    }
  }

  if (proxyMode !== "direct") {
    const mergedNoProxy = ensureLoopbackNoProxy(env.NO_PROXY ?? env.no_proxy);
    env.NO_PROXY = mergedNoProxy;
    env.no_proxy = mergedNoProxy;
  }

  if (options?.tempDir?.trim()) {
    const tmp = options.tempDir.trim();
    if (process.platform === "win32") {
      env.TEMP = tmp;
      env.TMP = tmp;
    } else {
      env.TMPDIR = tmp;
    }
  }

  normalizeCompatibleAllProxy(env);

  if (options?.extraEnv) {
    const sanitized = sanitizeBackendEnv(options.extraEnv);
    for (const [key, val] of Object.entries(sanitized)) {
      env[key] = val;
    }
  }

  return env;
}

interface ManagedNpmBridgeSpec {
  npmPackage: string;
  binNames: readonly string[];
  upstreamCliCandidates: readonly string[];
  apiKeyEnv: string;
}

const MANAGED_NPM_BRIDGES: Partial<Record<AgentBackendKind, ManagedNpmBridgeSpec>> = {
  "claude-code": {
    npmPackage: "@agentclientprotocol/claude-agent-acp",
    binNames: ["claude-agent-acp", "claude-code-acp"],
    upstreamCliCandidates: ["claude"],
    apiKeyEnv: "ANTHROPIC_API_KEY",
  },
  codex: {
    npmPackage: "@agentclientprotocol/codex-acp",
    binNames: ["codex-acp"],
    upstreamCliCandidates: ["codex"],
    apiKeyEnv: "OPENAI_API_KEY",
  },
};

export function supportsManagedBridge(kind: AgentBackendKind): boolean {
  return Boolean(MANAGED_NPM_BRIDGES[kind]);
}

export function resolveManagedBridgeBinary(
  kind: AgentBackendKind,
  bridgesRootDir?: string | null,
): string | null {
  const spec = MANAGED_NPM_BRIDGES[kind];
  const root = bridgesRootDir?.trim();
  if (!spec || !root) return null;
  const binDir = path.join(path.resolve(root), kind, "node_modules", ".bin");
  if (!fs.existsSync(binDir)) return null;
  for (const binName of spec.binNames) {
    const hit = resolveCommandInPath(binName, { pathEnv: binDir });
    if (hit) return hit;
  }
  return null;
}

/**
 * Installs an allowlisted npm ACP bridge package into an isolated managed directory
 * (`<bridgesRootDir>/<kind>`) using parameterized `execFile` (`npm install --prefix ...`).
 */
export async function installManagedBackendBridge(
  kind: AgentBackendKind,
  bridgesRootDir: string,
  options?: {
    npmCommand?: string;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    pathEnv?: string;
    networkProxy?: NetworkProxyConfig | null;
  },
): Promise<{ installedPath: string; packageName: string }> {
  const spec = MANAGED_NPM_BRIDGES[kind];
  if (!spec) {
    throw new Error(`后端类型 "${kind}" 不需要或不支持受管 npm 桥接安装`);
  }
  const root = bridgesRootDir.trim();
  if (!root) {
    throw new Error("bridgesRootDir 不能为空");
  }
  const targetDir = path.join(path.resolve(root), kind);
  fs.mkdirSync(targetDir, { recursive: true });

  const npmBin =
    options?.npmCommand?.trim() ||
    resolveCommandInPath("npm", { pathEnv: options?.pathEnv }) ||
    (process.platform === "win32" ? "npm.cmd" : "npm");
  const spawnSpec = resolveAgySpawnSpec(npmBin, [
    "install",
    "--prefix",
    targetDir,
    "--no-audit",
    "--no-fund",
    spec.npmPackage,
  ]);
  await execFileAsync(spawnSpec.command, spawnSpec.args, {
    timeout: options?.timeoutMs ?? 120_000,
    windowsHide: true,
    windowsVerbatimArguments: spawnSpec.windowsVerbatimArguments,
    maxBuffer: 2 * 1024 * 1024,
    env: buildGenericAcpEnv({
      baseEnv: options?.env ?? process.env,
      networkProxy: options?.networkProxy,
    }),
  });

  const installedPath = resolveManagedBridgeBinary(kind, root);
  if (!installedPath) {
    throw new Error(`已执行安装 ${spec.npmPackage}，但未在 ${targetDir} 找到可执行桥接入口`);
  }
  return { installedPath, packageName: spec.npmPackage };
}

function resolveCandidateCommandForConfig(
  config: AgentBackendConfig,
  options?: {
    pathEnv?: string;
    bridgesRootDir?: string | null;
    acpToolsRootDir?: string | null;
  },
): {
  resolvedPath: string | null;
  searched: string[];
  bridgeMode: "native" | "managed" | null;
  receipt?: AcpInstallReceipt | null;
} {
  if (config.source === "registry" || config.registryAgentId?.trim()) {
    const registryId = config.registryAgentId?.trim() || config.id;
    const receipt = readInstalledRegistryReceipt(registryId, options?.acpToolsRootDir);
    if (receipt) {
      return {
        resolvedPath: receipt.executablePath,
        searched: [receipt.executablePath],
        bridgeMode: "managed",
        receipt,
      };
    }
  }
  const customCmd = validateBackendCommand(config.command);
  if (customCmd) {
    const hit = resolveCommandInPath(customCmd, { pathEnv: options?.pathEnv });
    return {
      resolvedPath: hit,
      searched: [customCmd],
      bridgeMode: hit ? "native" : null,
    };
  }
  const preset = getPresetDefByKind(config.kind);
  const searched = [...preset.candidateCommands];
  for (const candidate of searched) {
    const hit = resolveCommandInPath(candidate, { pathEnv: options?.pathEnv });
    if (hit) {
      return { resolvedPath: hit, searched, bridgeMode: "native" };
    }
  }
  const managedHit = resolveManagedBridgeBinary(config.kind, options?.bridgesRootDir);
  if (managedHit) {
    return { resolvedPath: managedHit, searched, bridgeMode: "managed" };
  }
  return { resolvedPath: null, searched, bridgeMode: null };
}

function hasUpstreamCliOrKey(
  spec: ManagedNpmBridgeSpec,
  configEnv: Record<string, string>,
  pathEnv?: string,
  baseEnv?: NodeJS.ProcessEnv,
): boolean {
  for (const cli of spec.upstreamCliCandidates) {
    if (resolveCommandInPath(cli, { pathEnv })) {
      return true;
    }
  }
  const envVal = configEnv[spec.apiKeyEnv] ?? baseEnv?.[spec.apiKeyEnv] ?? process.env[spec.apiKeyEnv];
  return typeof envVal === "string" && envVal.trim().length > 0;
}

export interface BackendLogicalCommand {
  command: string;
  args: string[];
  displayCommand: string;
  env: Record<string, string>;
}

function formatDisplayToken(token: string): string {
  if (!token) return '""';
  return /[\s"'`]/.test(token) ? `"${token.replace(/"/g, '\\"')}"` : token;
}

/**
 * Resolves the unwrapped logical command & base args (without `cmd.exe /d /s /c` wrapper)
 * for any non-Antigravity ACP backend, suitable for building interactive terminal auth invocations.
 */
export function resolveBackendLogicalCommand(
  config: AgentBackendConfig,
  ctx?: ResolveBackendSpawnContext,
): BackendLogicalCommand {
  const validatedConfigCommand = validateBackendCommand(config.command);
  const sanitizedConfigEnv = sanitizeBackendEnv(config.env);
  const preset = getPresetDefByKind(config.kind);
  const pathEnv = ctx?.baseEnv?.PATH ?? ctx?.baseEnv?.Path;
  const { resolvedPath, searched, receipt } = resolveCandidateCommandForConfig(
    {
      ...config,
      command: validatedConfigCommand,
    },
    {
      pathEnv,
      bridgesRootDir: ctx?.bridgesRootDir,
      acpToolsRootDir: ctx?.acpToolsRootDir,
    },
  );
  const rawArgs =
    config.args !== undefined &&
    !(config.args.length === 0 && !validatedConfigCommand && config.kind !== "custom-acp")
      ? [...config.args]
      : receipt
        ? [...receipt.defaultArgs]
        : [...preset.defaultArgs];

  let command: string;
  let args: string[];
  if (resolvedPath) {
    command = resolvedPath;
    args = rawArgs;
  } else {
    const managedSpec = !validatedConfigCommand ? MANAGED_NPM_BRIDGES[config.kind] : undefined;
    const npxPath = managedSpec ? resolveCommandInPath("npx", { pathEnv }) : null;
    if (managedSpec && npxPath) {
      command = npxPath;
      args = ["--yes", managedSpec.npmPackage, ...rawArgs];
    } else {
      throw new Error(`未找到 ACP 后端 "${config.label}" 的可执行文件 (${searched.join(", ")})`);
    }
  }

  let shadowEnvOverrides: Record<string, string> = {};
  if (config.isolationMode === "shadow") {
    const profilesRoot =
      ctx?.profilesRootDir?.trim() || path.join(os.tmpdir(), "agy-backend-profiles");
    const shadow = materializeBackendShadowHome({
      backendId: config.id,
      kind: config.kind,
      baseProfilesRoot: profilesRoot,
      customShadowDir: config.shadowHomeDir,
      mirrorSharedConfig: config.mirrorSharedConfig,
    });
    shadowEnvOverrides = shadow.envOverrides;
  }

  const env = buildGenericAcpEnv({
    baseEnv: ctx?.baseEnv,
    networkProxy: ctx?.networkProxy,
    extraEnv: {
      ...(receipt?.defaultEnv ?? {}),
      ...shadowEnvOverrides,
      ...sanitizedConfigEnv,
    },
    tempDir: ctx?.tempDir,
  });

  const displayCommand = [command, ...args].map(formatDisplayToken).join(" ");
  return { command, args, displayCommand, env };
}

const ACP_SUBCOMMAND_ARGS = new Set(["acp", "--acp", "--stdio", "--experimental-acp"]);

/**
 * Builds the concrete terminal command invocation for an ACP `type: "terminal"` auth method.
 * Strips ACP server flags (such as `acp`, `--acp`, `--stdio`) from `logical.args` before
 * appending `method.args` so CLIs like OpenCode / Gemini CLI / Copilot / Cursor / Kiro do not
 * receive invalid combined flags like `opencode acp auth login` or `gemini --acp login`.
 */
export function buildTerminalAuthInvocation(
  logical: { command: string; args: readonly string[] },
  methodArgs?: readonly string[] | null,
  fallbackCommandHint?: string | null,
  options?: { pathEnv?: string },
): { command: string; args: string[]; displayCommand: string } | null {
  if (methodArgs && methodArgs.length > 0) {
    const baseNonAcpArgs = logical.args.filter(
      (arg) => !ACP_SUBCOMMAND_ARGS.has(arg.trim().toLowerCase()),
    );
    const args = [...baseNonAcpArgs, ...methodArgs];
    return {
      command: logical.command,
      args,
      displayCommand: [logical.command, ...args].map(formatDisplayToken).join(" "),
    };
  }
  const hint = fallbackCommandHint?.trim();
  if (!hint) return null;
  const parts = hint.split(/\s+/).filter(Boolean);
  const rawBin = parts[0];
  if (!rawBin) return null;
  const resolvedBin = resolveCommandInPath(rawBin, { pathEnv: options?.pathEnv }) ?? rawBin;
  const args = parts.slice(1);
  return {
    command: resolvedBin,
    args,
    displayCommand: [resolvedBin, ...args].map(formatDisplayToken).join(" "),
  };
}

/**
 * Resolves the concrete spawn specification (`command`, `args`, `env`, and runtime flags)
 * for any supported ACP backend.
 */
export function resolveBackendSpawnSpec(
  config: AgentBackendConfig,
  ctx?: ResolveBackendSpawnContext,
): AcpBackendSpawnSpec {
  const validatedConfigCommand = validateBackendCommand(config.command);
  const sanitizedConfigEnv = sanitizeBackendEnv(config.env);

  if (config.kind === "antigravity") {
    const validatedCtxBin = validateBackendCommand(ctx?.binaryPath);
    const overrideBin = validatedConfigCommand || validatedCtxBin || null;
    const managedReceipt = !overrideBin
      ? readInstalledRegistryReceipt(OFFICIAL_ANTIGRAVITY_REGISTRY_ID, ctx?.acpToolsRootDir)
      : null;
    const resolvedBin =
      overrideBin ?? resolveAgyBinary(null).path ?? managedReceipt?.executablePath ?? null;
    if (!resolvedBin) {
      throw new Error("未检测到 agy 可执行文件，无法启动 Antigravity ACP 后端");
    }
    const profile = ctx?.profile;
    if (!profile) {
      throw new Error("Antigravity ACP 后端启动需要有效的 profile 配置");
    }
    const standaloneAcpServer = isStandaloneAgyAcpServerBinary(resolvedBin);
    const agyArgs = standaloneAcpServer
      ? [...(config.args ?? [])]
      : buildAgyArgs(profile, config.args ?? [], ctx?.additionalDirs ?? [], {
          includeDefaultCustomizations: ctx?.includeDefaultCustomizations,
          agentName: ctx?.agentName,
          logFilePath: ctx?.logFilePath,
        });
    const agyEnv = buildAgyEnv({
      profile,
      tempDir: ctx?.tempDir ?? profile.geminiHome,
      authMethod: ctx?.authMethod ?? "oauth-personal",
      apiKey: ctx?.apiKey,
      vertexProject: ctx?.vertexProject,
      vertexLocation: ctx?.vertexLocation,
      vertexCredentialsPath: ctx?.vertexCredentialsPath,
      networkProxy: ctx?.networkProxy,
    });
    const spec = resolveAgySpawnSpec(resolvedBin, agyArgs);
    return {
      command: spec.command,
      args: spec.args,
      ...(spec.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      env: { ...agyEnv, ...sanitizedConfigEnv },
      useStdoutFilter: true,
      enableAgyLogPoll: !standaloneAcpServer,
      skipVersionCheck: standaloneAcpServer,
    };
  }

  const preset = getPresetDefByKind(config.kind);
  const pathEnv = ctx?.baseEnv?.PATH ?? ctx?.baseEnv?.Path;
  const { resolvedPath, searched, receipt } = resolveCandidateCommandForConfig(
    {
      ...config,
      command: validatedConfigCommand,
    },
    {
      pathEnv,
      bridgesRootDir: ctx?.bridgesRootDir,
      acpToolsRootDir: ctx?.acpToolsRootDir,
    },
  );
  const rawArgs =
    config.args !== undefined &&
    !(config.args.length === 0 && !validatedConfigCommand && config.kind !== "custom-acp")
      ? [...config.args]
      : receipt
        ? [...receipt.defaultArgs]
        : [...preset.defaultArgs];
  let spec: ReturnType<typeof resolveAgySpawnSpec>;
  if (resolvedPath) {
    spec = resolveAgySpawnSpec(resolvedPath, rawArgs);
  } else {
    const managedSpec = !validatedConfigCommand ? MANAGED_NPM_BRIDGES[config.kind] : undefined;
    const npxPath = managedSpec ? resolveCommandInPath("npx", { pathEnv }) : null;
    if (managedSpec && npxPath) {
      spec = resolveAgySpawnSpec(npxPath, ["--yes", managedSpec.npmPackage, ...rawArgs]);
    } else {
      if (config.kind === "custom-acp" && searched.length === 0) {
        throw new Error(`自定义 ACP 后端 "${config.label}" 未配置 command`);
      }
      throw new Error(`未找到 ACP 后端 "${config.label}" 的可执行文件 (${searched.join(", ")})`);
    }
  }
  let shadowEnvOverrides: Record<string, string> = {};
  if (config.isolationMode === "shadow") {
    const profilesRoot =
      ctx?.profilesRootDir?.trim() || path.join(os.tmpdir(), "agy-backend-profiles");
    const shadow = materializeBackendShadowHome({
      backendId: config.id,
      kind: config.kind,
      baseProfilesRoot: profilesRoot,
      customShadowDir: config.shadowHomeDir,
      mirrorSharedConfig: config.mirrorSharedConfig,
    });
    shadowEnvOverrides = shadow.envOverrides;
  }
  const env = buildGenericAcpEnv({
    baseEnv: ctx?.baseEnv,
    networkProxy: ctx?.networkProxy,
    extraEnv: {
      ...(receipt?.defaultEnv ?? {}),
      ...shadowEnvOverrides,
      ...sanitizedConfigEnv,
    },
    tempDir: ctx?.tempDir,
  });

  return {
    command: spec.command,
    args: spec.args,
    ...(spec.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    env,
    useStdoutFilter: true,
    enableAgyLogPoll: false,
    skipVersionCheck: true,
    ...(config.authMethodId !== undefined ? { configuredAuthMethodId: config.authMethodId } : {}),
  };
}

function extractVersionFromOutput(raw: string): string | null {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return null;
  const semver = /\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/.exec(firstLine);
  if (semver?.[1]) return semver[1];
  return firstLine.slice(0, 64);
}

function parseSemverTuple(raw: string | null | undefined): [number, number, number] | null {
  if (!raw) return null;
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(raw);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareSemverTuple(
  a: [number, number, number],
  b: [number, number, number],
): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

export function checkBackendCliCompatibility(
  kind: AgentBackendKind,
  version: string | null | undefined,
): string | null {
  const parsed = parseSemverTuple(version);
  if (!parsed) return null;
  const minByKind: Partial<Record<AgentBackendKind, [number, number, number]>> = {
    codex: [0, 100, 0],
    opencode: [0, 10, 0],
  };
  const min = minByKind[kind];
  if (!min) return null;
  if (compareSemverTuple(parsed, min) < 0) {
    return `检测到 ${kind} CLI 版本 (${version}) 低于建议最低版本 (${min.join(".")})，部分 ACP 能力可能受限。`;
  }
  return null;
}

/**
 * Probes a single ACP backend configuration for binary availability and version metadata.
 */
export async function probeBackendStatus(
  config: AgentBackendConfig,
  options?: ProbeBackendOptions,
): Promise<AgentBackendStatus> {
  const capabilities = getBackendCapabilities(config.kind);
  const baseFields = {
    id: config.id,
    kind: config.kind,
    label: config.label,
    enabled: config.enabled ?? true,
    builtin: config.builtin ?? BUILTIN_AGENT_BACKENDS.some((b) => b.id === config.id),
    ...(config.configured !== undefined ? { configured: config.configured } : {}),
    ...(config.accentColor !== undefined ? { accentColor: config.accentColor } : {}),
    ...(config.favoriteModels !== undefined ? { favoriteModels: [...config.favoriteModels] } : {}),
    ...(config.hiddenModels !== undefined ? { hiddenModels: [...config.hiddenModels] } : {}),
    capabilities,
    command: config.command ?? null,
    args: config.args ? [...config.args] : [],
    env: config.env ? { ...config.env } : {},
    ...(config.source !== undefined ? { source: config.source } : {}),
    ...(config.registryAgentId !== undefined ? { registryAgentId: config.registryAgentId } : {}),
    ...(config.distribution !== undefined ? { distribution: config.distribution } : {}),
    ...(config.authMethodId !== undefined ? { authMethodId: config.authMethodId } : {}),
    ...(config.customModels !== undefined ? { customModels: [...config.customModels] } : {}),
    ...(config.isolationMode !== undefined ? { isolationMode: config.isolationMode } : {}),
    ...(config.shadowHomeDir !== undefined ? { shadowHomeDir: config.shadowHomeDir } : {}),
    ...(config.mirrorSharedConfig !== undefined
      ? { mirrorSharedConfig: config.mirrorSharedConfig }
      : {}),
  };

  if (config.kind === "antigravity") {
    const explicitOverride = config.command?.trim() || options?.agyBinaryOverride?.trim() || null;
    const agyStatus = await probeAgyBinaryStatus(explicitOverride, {
      forceSpawn: options?.forceSpawn,
    });
    const managedReceipt = readInstalledRegistryReceipt(
      OFFICIAL_ANTIGRAVITY_REGISTRY_ID,
      options?.acpToolsRootDir,
    );
    if (!agyStatus.found && !explicitOverride && managedReceipt?.executablePath) {
      return {
        ...baseFields,
        available: true,
        resolvedPath: managedReceipt.executablePath,
        version: managedReceipt.agentVersion ?? null,
        error: null,
        bridgeMode: "managed",
      };
    }
    const isStandaloneManaged =
      agyStatus.found &&
      agyStatus.path &&
      isStandaloneAgyAcpServerBinary(agyStatus.path);
    return {
      ...baseFields,
      available: agyStatus.found && agyStatus.compatible,
      resolvedPath: agyStatus.path,
      version:
        agyStatus.version ??
        (isStandaloneManaged && managedReceipt?.executablePath === agyStatus.path
          ? managedReceipt.agentVersion
          : null),
      error: agyStatus.found && agyStatus.compatible ? null : (agyStatus.warning ?? null),
      ...(isStandaloneManaged ? { bridgeMode: "managed" as const } : {}),
    };
  }

  let resolvedPath: string | null = null;
  let searched: string[] = [];
  let bridgeMode: "native" | "managed" | "npx-fallback" | null = null;
  let receipt: AcpInstallReceipt | null | undefined;
  try {
    const resolved = resolveCandidateCommandForConfig(config, {
      pathEnv: options?.pathEnv,
      bridgesRootDir: options?.bridgesRootDir,
      acpToolsRootDir: options?.acpToolsRootDir,
    });
    resolvedPath = resolved.resolvedPath;
    searched = resolved.searched;
    bridgeMode = resolved.bridgeMode;
    receipt = resolved.receipt;
  } catch (err) {
    return {
      ...baseFields,
      available: false,
      resolvedPath: null,
      version: null,
      error: err instanceof Error ? err.message : String(err),
      bridgeMode: null,
      canInstallBridge: false,
    };
  }

  if (!resolvedPath) {
    const managedSpec = !config.command?.trim() ? MANAGED_NPM_BRIDGES[config.kind] : undefined;
    if (managedSpec) {
      const npxPath = resolveCommandInPath("npx", { pathEnv: options?.pathEnv });
      const hasNpmOrNpx = Boolean(
        npxPath || resolveCommandInPath("npm", { pathEnv: options?.pathEnv }),
      );
      const hasUpstream = hasUpstreamCliOrKey(
        managedSpec,
        baseFields.env ?? {},
        options?.pathEnv,
        options?.baseEnv,
      );
      if (npxPath && hasUpstream) {
        return {
          ...baseFields,
          available: true,
          resolvedPath: `npx --yes ${managedSpec.npmPackage}`,
          version: null,
          error: null,
          bridgeMode: "npx-fallback",
          canInstallBridge: true,
        };
      }
      const errorMsg = hasUpstream
        ? `未检测到 ${searched.join(" / ")} 或 npx，请安装 ${managedSpec.npmPackage}`
        : `未检测到原生 ${managedSpec.upstreamCliCandidates.join(" / ")} CLI 或 ${managedSpec.apiKeyEnv}，请先安装或点击缓存桥接器`;
      return {
        ...baseFields,
        available: false,
        resolvedPath: null,
        version: null,
        error: errorMsg,
        bridgeMode: null,
        canInstallBridge: hasNpmOrNpx,
      };
    }

    const errorMsg =
      config.kind === "custom-acp" && searched.length === 0
        ? "未配置自定义 ACP 可执行命令"
        : `未在 PATH 中找到可执行文件: ${searched.join(", ")}`;
    return {
      ...baseFields,
      available: false,
      resolvedPath: null,
      version: null,
      error: errorMsg,
      bridgeMode: null,
      canInstallBridge: false,
    };
  }

  if (options?.skipVersionProbe) {
    return {
      ...baseFields,
      available: true,
      resolvedPath,
      version: receipt?.agentVersion ?? null,
      ...(receipt ? { installedVersion: receipt.agentVersion } : {}),
      error: null,
      bridgeMode,
      canInstallBridge: false,
    };
  }

  try {
    const spec = resolveAgySpawnSpec(resolvedPath, ["--version"]);
    const { stdout, stderr } = await execFileAsync(spec.command, spec.args, {
      timeout: options?.timeoutMs ?? 5_000,
      windowsHide: true,
      windowsVerbatimArguments: spec.windowsVerbatimArguments,
      maxBuffer: 256 * 1024,
      env: buildGenericAcpEnv({
        baseEnv: options?.baseEnv,
        networkProxy: options?.networkProxy,
        extraEnv: config.env,
      }),
    });
    const version = extractVersionFromOutput(stdout || stderr || "") ?? receipt?.agentVersion ?? null;
    const compatibilityWarning = checkBackendCliCompatibility(config.kind, version);
    return {
      ...baseFields,
      available: true,
      resolvedPath,
      version,
      ...(receipt ? { installedVersion: receipt.agentVersion } : {}),
      ...(compatibilityWarning ? { compatibilityWarning } : {}),
      error: null,
      bridgeMode,
      canInstallBridge: false,
    };
  } catch {
    return {
      ...baseFields,
      available: true,
      resolvedPath,
      version: receipt?.agentVersion ?? null,
      ...(receipt ? { installedVersion: receipt.agentVersion } : {}),
      error: null,
      bridgeMode,
      canInstallBridge: false,
    };
  }
}

/**
 * Merges built-in presets with custom backend configs and probes all of them in parallel.
 */
export async function probeAllBackends(
  customBackends?: readonly AgentBackendConfig[] | null,
  options?: ProbeBackendOptions,
): Promise<AgentBackendStatus[]> {
  const merged = mergeBackendConfigs(customBackends);
  return await Promise.all(merged.map((cfg) => probeBackendStatus(cfg, options)));
}

export function createBackendAdapter(kind: AgentBackendKind): AcpBackendAdapter {
  const preset = getPresetDefByKind(kind);
  const capabilities = getBackendCapabilities(kind);
  return {
    kind,
    defaultId: preset.config.id,
    defaultLabel: preset.config.label,
    candidateCommands: preset.candidateCommands,
    defaultArgs: preset.defaultArgs,
    capabilities,
    resolveSpawnSpec: (config, ctx) => resolveBackendSpawnSpec(config, ctx),
    probe: (config, options) => probeBackendStatus(config, options),
  };
}
