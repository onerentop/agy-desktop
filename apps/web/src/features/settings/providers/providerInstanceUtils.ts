import type { AgentBackendStatus } from "@agy-desktop/shared";

export function buildBackendBaseConfig(status: AgentBackendStatus, labelDraft?: string) {
  return {
    id: status.id,
    kind: status.kind,
    label: labelDraft?.trim() || status.label,
    enabled: status.enabled,
    configured: true,
    accentColor: status.accentColor ?? null,
    favoriteModels: status.favoriteModels,
    hiddenModels: status.hiddenModels,
    command: status.command ?? null,
    args: status.args,
    env: status.env,
    source: status.source,
    registryAgentId: status.registryAgentId,
    distribution: status.distribution,
    authMethodId: status.authMethodId,
    customModels: status.customModels,
    isolationMode: status.isolationMode,
    shadowHomeDir: status.shadowHomeDir,
    mirrorSharedConfig: status.mirrorSharedConfig,
  };
}
