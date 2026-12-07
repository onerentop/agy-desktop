import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AgentBackendConfig, AgentBackendKind, NetworkProxyConfig } from "@agy-desktop/shared";
import {
  type AcpInstallReceipt,
  OFFICIAL_ANTIGRAVITY_REGISTRY_ID,
  readInstalledRegistryReceipt,
} from "../acpRegistry.ts";
import {
  isStandaloneAgyAcpServerBinary,
  resolveAgyBinary,
  resolveAgySpawnSpec,
} from "../binary.ts";
import { buildAgyArgs, buildAgyEnv, ensureLoopbackNoProxy } from "../profile.ts";
import {
  materializeBackendShadowHome,
  OPENCODE_HOST_PERMISSION_CONFIG_JSON,
} from "../shadowHome.ts";
import {
  type AcpBackendSpawnSpec,
  type BackendLogicalCommand,
  getPresetDefByKind,
  MANAGED_NPM_BRIDGES,
  type ManagedNpmBridgeSpec,
  type ResolveBackendSpawnContext,
} from "./builtinCatalog.ts";

const execFileAsync = promisify(execFile);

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
export function sanitizeBackendEnv(env?: Record<string, string> | null): Record<string, string> {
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
export function normalizeCompatibleAllProxy(env: Record<string, string>): Record<string, string> {
  const candidates = [env.HTTPS_PROXY, env.https_proxy, env.HTTP_PROXY, env.http_proxy];
  const httpProxyUrl = candidates
    .find((val) => typeof val === "string" && HTTP_PROXY_RE.test(val.trim()))
    ?.trim();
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

export function resolveCandidateCommandForConfig(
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

export function hasUpstreamCliOrKey(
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
  const envVal =
    configEnv[spec.apiKeyEnv] ?? baseEnv?.[spec.apiKeyEnv] ?? process.env[spec.apiKeyEnv];
  return typeof envVal === "string" && envVal.trim().length > 0;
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

  const opencodeDefaultEnv: Record<string, string> =
    config.kind === "opencode"
      ? { OPENCODE_CONFIG_CONTENT: OPENCODE_HOST_PERMISSION_CONFIG_JSON }
      : {};

  const env = buildGenericAcpEnv({
    baseEnv: ctx?.baseEnv,
    networkProxy: ctx?.networkProxy,
    extraEnv: {
      ...(receipt?.defaultEnv ?? {}),
      ...opencodeDefaultEnv,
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
  const opencodeDefaultEnv: Record<string, string> =
    config.kind === "opencode"
      ? { OPENCODE_CONFIG_CONTENT: OPENCODE_HOST_PERMISSION_CONFIG_JSON }
      : {};

  const env = buildGenericAcpEnv({
    baseEnv: ctx?.baseEnv,
    networkProxy: ctx?.networkProxy,
    extraEnv: {
      ...(receipt?.defaultEnv ?? {}),
      ...opencodeDefaultEnv,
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
