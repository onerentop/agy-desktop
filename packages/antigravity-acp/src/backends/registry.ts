import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AgentBackendConfig, AgentBackendKind, AgentBackendStatus } from "@agy-desktop/shared";
import {
  type AcpInstallReceipt,
  OFFICIAL_ANTIGRAVITY_REGISTRY_ID,
  readInstalledRegistryReceipt,
} from "../acpRegistry.ts";
import {
  isStandaloneAgyAcpServerBinary,
  probeAgyBinaryStatus,
  resolveAgySpawnSpec,
} from "../binary.ts";
import {
  type AcpBackendAdapter,
  BUILTIN_AGENT_BACKENDS,
  getBackendCapabilities,
  getPresetDefByKind,
  MANAGED_NPM_BRIDGES,
  mergeBackendConfigs,
  type ProbeBackendOptions,
} from "./builtinCatalog.ts";
import {
  buildGenericAcpEnv,
  hasUpstreamCliOrKey,
  resolveBackendSpawnSpec,
  resolveCandidateCommandForConfig,
  resolveCommandInPath,
} from "./spawnConfig.ts";

const execFileAsync = promisify(execFile);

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

function compareSemverTuple(a: [number, number, number], b: [number, number, number]): number {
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
      agyStatus.found && agyStatus.path && isStandaloneAgyAcpServerBinary(agyStatus.path);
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
    const version =
      extractVersionFromOutput(stdout || stderr || "") ?? receipt?.agentVersion ?? null;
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
