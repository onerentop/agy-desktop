import {
  type AgentBackendCapabilities,
  type AgentBackendConfig,
  type AgentBackendKind,
  type AgentBackendStatus,
  type AuthMethod,
  backendNativelyReadsAgentsMd,
  type NetworkProxyConfig,
} from "@agy-desktop/shared";
import type { AgyProfile } from "../profile.ts";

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

export interface BackendLogicalCommand {
  command: string;
  args: string[];
  displayCommand: string;
  env: Record<string, string>;
}

export interface BuiltinPresetDefinition {
  config: AgentBackendConfig;
  candidateCommands: readonly string[];
  defaultArgs: readonly string[];
}

export interface ManagedNpmBridgeSpec {
  npmPackage: string;
  binNames: readonly string[];
  upstreamCliCandidates: readonly string[];
  apiKeyEnv: string;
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

export { backendNativelyReadsAgentsMd };

export function getBackendCapabilities(kind: AgentBackendKind): AgentBackendCapabilities {
  if (kind === "antigravity") {
    return { ...ANTIGRAVITY_CAPABILITIES };
  }
  if (QUOTA_SUPPORTED_GENERIC_KINDS.has(kind)) {
    return { ...GENERIC_ACP_CAPABILITIES, supportsQuota: true };
  }
  return { ...GENERIC_ACP_CAPABILITIES };
}

export const BUILTIN_PRESET_DEFS: readonly BuiltinPresetDefinition[] = [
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

export function getPresetDefByKind(kind: AgentBackendKind): BuiltinPresetDefinition {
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
          !(
            override.args.length === 0 &&
            !override.command?.trim() &&
            builtin.kind !== "custom-acp"
          )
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
        ...(override.hiddenModels !== undefined
          ? { hiddenModels: [...override.hiddenModels] }
          : {}),
        ...(override.source !== undefined ? { source: override.source } : {}),
        ...(override.registryAgentId !== undefined
          ? { registryAgentId: override.registryAgentId }
          : {}),
        ...(override.distribution !== undefined ? { distribution: override.distribution } : {}),
        ...(override.authMethodId !== undefined ? { authMethodId: override.authMethodId } : {}),
        ...(override.customModels !== undefined
          ? { customModels: [...override.customModels] }
          : {}),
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
      ...(item.favoriteModels !== undefined ? { favoriteModels: [...item.favoriteModels] } : {}),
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

export const MANAGED_NPM_BRIDGES: Partial<Record<AgentBackendKind, ManagedNpmBridgeSpec>> = {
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
