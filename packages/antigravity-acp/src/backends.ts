export type {
  AcpBackendAdapter,
  AcpBackendSpawnSpec,
  BackendLogicalCommand,
  ProbeBackendOptions,
  ResolveBackendSpawnContext,
} from "./backends/builtinCatalog.ts";
export {
  BUILTIN_AGENT_BACKENDS,
  backendNativelyReadsAgentsMd,
  getBackendCapabilities,
  mergeBackendConfigs,
  supportsManagedBridge,
} from "./backends/builtinCatalog.ts";
export {
  checkBackendCliCompatibility,
  createBackendAdapter,
  probeAllBackends,
  probeBackendStatus,
} from "./backends/registry.ts";
export {
  buildGenericAcpEnv,
  buildTerminalAuthInvocation,
  installManagedBackendBridge,
  isBlockedBackendEnvKey,
  normalizeCompatibleAllProxy,
  resolveBackendLogicalCommand,
  resolveBackendSpawnSpec,
  resolveCommandInPath,
  resolveManagedBridgeBinary,
  sanitizeBackendEnv,
  validateBackendCommand,
} from "./backends/spawnConfig.ts";
