import {
  type AcpDistributionPreference,
  type AcpRegistryAgentSummary,
  type AgentBackendKind,
  type AgentBackendStatus,
  isConfiguredProviderInstance,
  type ProviderAccentKey,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Package,
  RefreshCw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ThemedSelect } from "../../../components/ThemedSelect.tsx";
import { useAppStore } from "../../../stores/appStore.ts";
import {
  deriveUniqueInstanceId,
  FEATURED_ACP_PROVIDERS,
  type FeaturedProviderPreset,
  PROVIDER_ACCENT_OPTIONS,
  parseArgsInput,
} from "./providerPresets.ts";

type WizardSourceTab = "featured" | "registry" | "local";
type WizardStep = 1 | 2 | 3;
const OFFICIAL_ANTIGRAVITY_REGISTRY_ID = "antigravity-acp";

interface SelectedDraftSource {
  mode: WizardSourceTab;
  kind: AgentBackendKind;
  baseId: string;
  defaultLabel: string;
  supportsShadow: boolean;
  registryAgent?: AcpRegistryAgentSummary;
  distribution: AcpDistributionPreference;
  command: string;
  argsRaw: string;
}

export function AddProviderInstanceDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (instanceId: string) => void;
}) {
  const config = useAppStore((s) => s.config);
  const backends = useAppStore((s) => s.backends);
  const backendAuthFlows = useAppStore((s) => s.backendAuthFlows);
  const saveBackend = useAppStore((s) => s.saveBackend);
  const installBackendBridge = useAppStore((s) => s.installBackendBridge);
  const searchAcpRegistry = useAppStore((s) => s.searchAcpRegistry);
  const installAcpRegistryAgent = useAppStore((s) => s.installAcpRegistryAgent);
  const startBackendAuth = useAppStore((s) => s.startBackendAuth);
  const respondBackendUrlAuth = useAppStore((s) => s.respondBackendUrlAuth);
  const submitBackendAuthCode = useAppStore((s) => s.submitBackendAuthCode);
  const saveBackendAuthCredentials = useAppStore((s) => s.saveBackendAuthCredentials);
  const verifyBackendAuth = useAppStore((s) => s.verifyBackendAuth);
  const cancelBackendAuth = useAppStore((s) => s.cancelBackendAuth);
  const showToast = useAppStore((s) => s.showToast);

  const [step, setStep] = useState<WizardStep>(1);
  const [sourceTab, setSourceTab] = useState<WizardSourceTab>("featured");
  const [selectedSource, setSelectedSource] = useState<SelectedDraftSource | null>(null);

  // Registry search state
  const [registryQuery, setRegistryQuery] = useState("");
  const [registryLoading, setRegistryLoading] = useState(false);
  const [registryAgents, setRegistryAgents] = useState<AcpRegistryAgentSummary[]>([]);
  const [registryVersion, setRegistryVersion] = useState<string | null>(null);
  const [registryDist, setRegistryDist] = useState<AcpDistributionPreference>("auto");
  const [installingBuiltinAntigravity, setInstallingBuiltinAntigravity] = useState(false);

  // Step 2 identity state
  const [instanceId, setInstanceId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accentColor, setAccentColor] = useState<ProviderAccentKey>("running");
  const [isolationShadow, setIsolationShadow] = useState(false);
  const [localCommand, setLocalCommand] = useState("");
  const [localArgs, setLocalArgs] = useState("");
  const [creating, setCreating] = useState(false);

  // Step 3 setup & auth state
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [selectedMethodId, setSelectedMethodId] = useState<string>("");
  const [envDrafts, setEnvDrafts] = useState<Record<string, string>>({});
  const [authCodeDraft, setAuthCodeDraft] = useState("");
  const [submittingAuthCode, setSubmittingAuthCode] = useState(false);
  const [installingPrep, setInstallingPrep] = useState(false);

  const persistedIds = useMemo(
    () => new Set((config.agentBackends ?? []).map((b) => b.id)),
    [config.agentBackends],
  );
  const configuredBackends = useMemo(
    () => backends.filter((b) => isConfiguredProviderInstance(b, persistedIds)),
    [backends, persistedIds],
  );
  const allExistingIds = useMemo(
    () => new Set(configuredBackends.map((b) => b.id)),
    [configuredBackends],
  );
  const builtinAntigravity = useMemo(
    () => backends.find((b) => b.id === "antigravity" || b.kind === "antigravity") ?? null,
    [backends],
  );

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setSourceTab("featured");
    setSelectedSource(null);
    setInstanceId("");
    setDisplayName("");
    setAccentColor("running");
    setIsolationShadow(false);
    setLocalCommand("");
    setLocalArgs("");
    setCreatedId(null);
    setSelectedMethodId("");
    setEnvDrafts({});
    setAuthCodeDraft("");
    setSubmittingAuthCode(false);
    setCreating(false);
    setInstallingPrep(false);
  }, [open]);

  const handleCloseDialog = () => {
    if (createdId) {
      const activeFlow = backendAuthFlows[createdId];
      if (activeFlow && (activeFlow.phase === "starting" || activeFlow.phase === "waiting")) {
        void cancelBackendAuth(createdId).catch(() => {});
      }
    }
    onClose();
  };

  useEffect(() => {
    if (!open || sourceTab !== "registry") return;
    let cancelled = false;
    setRegistryLoading(true);
    const timer = setTimeout(() => {
      void searchAcpRegistry(registryQuery)
        .then((res) => {
          if (cancelled) return;
          setRegistryAgents(res.agents);
          setRegistryVersion(res.registryVersion);
        })
        .catch(() => {
          if (!cancelled) setRegistryAgents([]);
        })
        .finally(() => {
          if (!cancelled) setRegistryLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, sourceTab, registryQuery, searchAcpRegistry]);

  if (!open) return null;

  const createdStatus: AgentBackendStatus | undefined = createdId
    ? backends.find((b) => b.id === createdId)
    : undefined;
  const authFlow = createdId ? backendAuthFlows[createdId] : undefined;
  const availableMethods =
    authFlow?.availableMethods && authFlow.availableMethods.length > 0
      ? authFlow.availableMethods
      : (createdStatus?.authMethods ?? []);

  const chooseFeatured = (preset: FeaturedProviderPreset) => {
    const existingSameKindCount = configuredBackends.filter((b) => b.kind === preset.kind).length;
    const nextId = deriveUniqueInstanceId(preset.baseId, allExistingIds);
    const nextLabel =
      existingSameKindCount > 0 ? `${preset.name} (${existingSameKindCount + 1})` : preset.name;
    setSelectedSource({
      mode: "featured",
      kind: preset.kind,
      baseId: preset.baseId,
      defaultLabel: nextLabel,
      supportsShadow: preset.supportsShadow,
      distribution: "auto",
      command: "",
      argsRaw: "",
    });
    setInstanceId(nextId);
    setDisplayName(nextLabel);
    setIsolationShadow(preset.supportsShadow && existingSameKindCount > 0);
    setLocalCommand("");
    setLocalArgs("");
    setStep(2);
  };

  const chooseRegistryAgent = (agent: AcpRegistryAgentSummary) => {
    const nextId = deriveUniqueInstanceId(`registry-${agent.id}`, allExistingIds);
    setSelectedSource({
      mode: "registry",
      kind: "custom-acp",
      baseId: `registry-${agent.id}`,
      defaultLabel: agent.name,
      supportsShadow: true,
      registryAgent: agent,
      distribution: registryDist,
      command: "",
      argsRaw: "",
    });
    setInstanceId(nextId);
    setDisplayName(agent.name);
    setIsolationShadow(false);
    setLocalCommand("");
    setLocalArgs("");
    setStep(2);
  };

  const chooseLocalCommand = () => {
    const nextId = deriveUniqueInstanceId("local-acp", allExistingIds);
    setSelectedSource({
      mode: "local",
      kind: "custom-acp",
      baseId: "local-acp",
      defaultLabel: "Local ACP Agent",
      supportsShadow: false,
      distribution: "auto",
      command: "",
      argsRaw: "",
    });
    setInstanceId(nextId);
    setDisplayName("Local ACP Agent");
    setIsolationShadow(false);
    setLocalCommand("");
    setLocalArgs("");
    setStep(2);
  };

  const instanceIdValid = /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(instanceId.trim());
  const instanceIdConflict = allExistingIds.has(instanceId.trim());
  const localCommandInvalid = selectedSource?.mode === "local" && !localCommand.trim();
  const canCreate =
    Boolean(selectedSource) &&
    instanceIdValid &&
    !instanceIdConflict &&
    Boolean(displayName.trim()) &&
    !localCommandInvalid &&
    !creating;

  const handleCreateInstance = async () => {
    if (!selectedSource || !canCreate) return;
    const trimmedId = instanceId.trim();
    const trimmedLabel = displayName.trim();
    setCreating(true);
    try {
      if (selectedSource.mode === "registry" && selectedSource.registryAgent) {
        const res = await installAcpRegistryAgent({
          agentId: selectedSource.registryAgent.id,
          distribution: registryDist,
          customLabel: trimmedLabel,
          instanceId: trimmedId,
        });
        if (!res.ok) {
          showToast(res.error ?? "Registry 安装失败", "error");
          return;
        }
        const installedId = res.status?.id ?? trimmedId;
        if (res.status) {
          await saveBackend({
            id: installedId,
            kind: res.status.kind,
            label: trimmedLabel,
            enabled: true,
            configured: true,
            accentColor,
            command: res.status.command ?? null,
            args: res.status.args,
            env: res.status.env,
            source: "registry",
            registryAgentId: selectedSource.registryAgent.id,
            distribution: registryDist,
            isolationMode: isolationShadow ? "shadow" : "inherit",
          });
        }
        setCreatedId(installedId);
        setStep(3);
        void startBackendAuth({ backendId: installedId, discoverOnly: true }).catch(() => {});
        return;
      }

      await saveBackend({
        id: trimmedId,
        kind: selectedSource.kind,
        label: trimmedLabel,
        enabled: true,
        configured: true,
        accentColor,
        command: selectedSource.mode === "local" ? localCommand.trim() : null,
        args: selectedSource.mode === "local" ? parseArgsInput(localArgs) : undefined,
        env: {},
        source: selectedSource.mode === "local" ? "local" : "builtin",
        isolationMode: isolationShadow ? "shadow" : "inherit",
      });
      setCreatedId(trimmedId);
      setStep(3);
      void startBackendAuth({ backendId: trimmedId, discoverOnly: true }).catch(() => {});
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-canvas)]/70 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl"
      >
        {/* Header & Stepper */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              添加 ACP Provider 实例
            </h3>
            <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
              <span className={step === 1 ? "font-semibold text-[var(--text-primary)]" : ""}>
                1. 选择 Provider
              </span>
              <span>→</span>
              <span className={step === 2 ? "font-semibold text-[var(--text-primary)]" : ""}>
                2. 实例身份与隔离
              </span>
              <span>→</span>
              <span className={step === 3 ? "font-semibold text-[var(--text-primary)]" : ""}>
                3. 环境准备与登录
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCloseDialog}
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1">
                {(
                  [
                    ["featured", "精选 Provider"],
                    ["registry", "官方 ACP Registry"],
                    ["local", "本地自定义 ACP 命令"],
                  ] as const
                ).map(([tabKey, tabLabel]) => (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => setSourceTab(tabKey)}
                    className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      sourceTab === tabKey
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {tabLabel}
                  </button>
                ))}
              </div>

              {sourceTab === "featured" && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {FEATURED_ACP_PROVIDERS.map((preset) => {
                    const detected = backends.find((b) => b.kind === preset.kind && b.available);
                    const instanceCount = configuredBackends.filter(
                      (b) => b.kind === preset.kind,
                    ).length;
                    return (
                      <button
                        key={preset.kind}
                        type="button"
                        onClick={() => chooseFeatured(preset)}
                        className="flex flex-col items-start gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-[10px] font-semibold text-[var(--text-primary)]">
                              {preset.badge}
                            </span>
                            <span className="text-xs font-semibold text-[var(--text-primary)]">
                              {preset.name}
                            </span>
                          </div>
                          {detected ? (
                            <span className="rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
                              本机就绪
                            </span>
                          ) : null}
                        </div>
                        <p className="line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                          {preset.description}
                        </p>
                        {instanceCount > 0 && (
                          <span className="text-[10px] text-[var(--text-muted)]">
                            已配置 {instanceCount} 个实例（支持添加多账号）
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {sourceTab === "registry" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                      <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      <input
                        type="text"
                        value={registryQuery}
                        onChange={(e) => setRegistryQuery(e.target.value)}
                        placeholder="搜索官方 ACP Registry（如 devin, goose, cline）..."
                        className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                      />
                    </div>
                    <div className="w-40">
                      <ThemedSelect
                        value={registryDist}
                        onChange={(val) => setRegistryDist(val as AcpDistributionPreference)}
                        options={[
                          { value: "auto", label: "分发: 自动 (Auto)" },
                          { value: "binary", label: "仅 Binary" },
                          { value: "npx", label: "仅 NPX" },
                          { value: "uvx", label: "仅 UVX" },
                        ]}
                      />
                    </div>
                  </div>
                  {registryVersion && (
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      Registry v{registryVersion} · 来源 cdn.agentclientprotocol.com
                    </div>
                  )}
                  <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                    {registryLoading ? (
                      <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--text-muted)]">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        <span>正在检索官方 ACP Registry...</span>
                      </div>
                    ) : registryAgents.length === 0 ? (
                      <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                        未找到匹配的 Registry Agent
                      </div>
                    ) : (
                      registryAgents.map((agent) => {
                        const isOfficialAntigravity =
                          agent.id.trim().toLowerCase() === OFFICIAL_ANTIGRAVITY_REGISTRY_ID;
                        const builtinAgyReady = Boolean(builtinAntigravity?.available);
                        return (
                          <div
                            key={agent.id}
                            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-[var(--text-primary)]">
                                  {agent.name}
                                </span>
                                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                  v{agent.version}
                                </span>
                                {isOfficialAntigravity && (
                                  <span className="rounded-full bg-[var(--accent-neutral)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--accent-neutral)]">
                                    已内置（Antigravity）
                                  </span>
                                )}
                                {agent.distributions.map((d) => (
                                  <span
                                    key={d}
                                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-px font-mono text-[9.5px] text-[var(--text-secondary)]"
                                  >
                                    {d}
                                  </span>
                                ))}
                                {agent.installedVersion && (
                                  <span className="rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
                                    已安装 v{agent.installedVersion}
                                  </span>
                                )}
                              </div>
                              {isOfficialAntigravity ? (
                                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                                  {builtinAgyReady
                                    ? `AGY Desktop 已内置原生 Antigravity (agy${builtinAntigravity?.version ? ` v${builtinAntigravity.version}` : ""})，支持多 Profile、实时配额与预热池，无需重复安装独立版。`
                                    : "未检测到全局 agy CLI；可直接下载官方独立包并绑定到内置 Antigravity 实例，复用多 Profile 与预热能力。"}
                                </p>
                              ) : (
                                agent.description && (
                                  <p className="mt-1 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                                    {agent.description}
                                  </p>
                                )
                              )}
                            </div>
                            {isOfficialAntigravity ? (
                              builtinAgyReady ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onCreated(builtinAntigravity?.id ?? "antigravity");
                                    onClose();
                                  }}
                                  className="shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                                >
                                  前往使用内置实例
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={installingBuiltinAntigravity}
                                  onClick={async () => {
                                    setInstallingBuiltinAntigravity(true);
                                    try {
                                      const res = await installAcpRegistryAgent({
                                        agentId: agent.id,
                                        distribution: registryDist,
                                        instanceId: "antigravity",
                                      });
                                      if (!res.ok) {
                                        showToast(
                                          res.error ?? "安装至内置 Antigravity 失败",
                                          "error",
                                        );
                                        return;
                                      }
                                      showToast("已安装并绑定到内置 Antigravity 实例", "success");
                                      onCreated(res.status?.id ?? "antigravity");
                                      onClose();
                                    } finally {
                                      setInstallingBuiltinAntigravity(false);
                                    }
                                  }}
                                  className="shrink-0 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-50"
                                >
                                  {installingBuiltinAntigravity ? "安装中..." : "安装至内置实例"}
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => chooseRegistryAgent(agent)}
                                className="shrink-0 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
                              >
                                选择
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {sourceTab === "local" && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                        手动配置本地 ACP 可执行命令
                      </h4>
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        接入任意兼容 stdio JSON-RPC ACP 协议的本地脚本、自研 Agent 或包装器命令。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={chooseLocalCommand}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)]"
                    >
                      <span>配置本地命令</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 2 && selectedSource && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    显示名称 (Display Name)
                  </span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="例如：Claude Code (工作号)"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    实例 ID (Instance ID)
                  </span>
                  <input
                    type="text"
                    value={instanceId}
                    onChange={(e) => setInstanceId(e.target.value)}
                    placeholder="例如：claude-code-work"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                  {!instanceIdValid && (
                    <span className="block text-[10.5px] text-[var(--status-error)]">
                      需以字母开头，仅包含字母、数字、- 或 _
                    </span>
                  )}
                  {instanceIdValid && instanceIdConflict && (
                    <span className="block text-[10.5px] text-[var(--status-error)]">
                      该实例 ID 已存在，请更换（支持多账号后缀）
                    </span>
                  )}
                </label>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  实例强调色标识
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {PROVIDER_ACCENT_OPTIONS.map((opt) => {
                    const selected = accentColor === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setAccentColor(opt.key)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                          selected
                            ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: opt.cssVar }}
                        />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedSource.mode === "local" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      可执行命令路径 *
                    </span>
                    <input
                      type="text"
                      value={localCommand}
                      onChange={(e) => setLocalCommand(e.target.value)}
                      placeholder="例如：my-acp-agent 或 C:\tools\agent.exe"
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      启动参数 (Args)
                    </span>
                    <input
                      type="text"
                      value={localArgs}
                      onChange={(e) => setLocalArgs(e.target.value)}
                      placeholder="例如：--acp --stdio"
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </label>
                </div>
              )}

              {selectedSource.supportsShadow && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
                  <input
                    type="checkbox"
                    checked={isolationShadow}
                    onChange={(e) => setIsolationShadow(e.target.checked)}
                    className="mt-0.5"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-[var(--text-primary)]">
                      启用独立影子账号目录隔离 (Shadow Home)
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      为该实例分配独立认证与配置目录，适合同一工具同时登录个人号与工作号。
                    </div>
                  </div>
                </label>
              )}
            </div>
          )}

          {step === 3 && createdId && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <CheckCircle2 className="h-4 w-4 text-[var(--status-success)]" />
                    <span>实例 {displayName} 已创建</span>
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    {createdStatus?.available
                      ? `运行时已就绪：${createdStatus.resolvedPath ?? ""}`
                      : (createdStatus?.error ?? "请先准备运行时或完成账号登录")}
                  </div>
                </div>
                {createdStatus?.canInstallBridge && !createdStatus.available && (
                  <button
                    type="button"
                    disabled={installingPrep}
                    onClick={async () => {
                      setInstallingPrep(true);
                      try {
                        const res = await installBackendBridge(createdId);
                        if (res.ok) {
                          showToast("桥接运行时安装成功", "success");
                          void startBackendAuth({ backendId: createdId, discoverOnly: true });
                        } else {
                          showToast(res.error ?? "安装失败", "error");
                        }
                      } finally {
                        setInstallingPrep(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{installingPrep ? "安装中..." : "一键安装桥接"}</span>
                  </button>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-[180px] flex-1 break-words">
                    <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                      账号鉴权与模型同步
                    </h4>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {authFlow?.phase === "starting"
                        ? "正在探测支持的登录方式..."
                        : authFlow?.phase === "failed"
                          ? "鉴权验证未通过，请查看下方详情或重试。"
                          : authFlow?.message || "可立即登录或稍后在详情页完成配置。"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {availableMethods.length > 0 && (
                      <div className="w-44">
                        <ThemedSelect
                          value={selectedMethodId || availableMethods[0]!.id}
                          onChange={setSelectedMethodId}
                          options={availableMethods.map((m) => ({ value: m.id, label: m.name }))}
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={authFlow?.phase === "starting" || authFlow?.phase === "verifying"}
                      onClick={() => {
                        const chosen = selectedMethodId || availableMethods[0]?.id || null;
                        void startBackendAuth({ backendId: createdId, methodId: chosen });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-50"
                    >
                      <Package className="h-3.5 w-3.5" />
                      <span>登录 / 连接</span>
                    </button>
                  </div>
                </div>

                {authFlow?.authUrl && authFlow.flowId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                    <div className="min-w-0 flex-1 text-[11px] text-[var(--text-secondary)]">
                      <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                        <Globe className="h-3.5 w-3.5" />
                        <span>浏览器授权链接已就绪</span>
                      </div>
                      <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                        {authFlow.authUrl}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void respondBackendUrlAuth({
                            backendId: createdId,
                            flowId: authFlow.flowId!,
                            accept: true,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)]"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>打开浏览器</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(authFlow.authUrl ?? "");
                          showToast("已复制授权链接", "info");
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      >
                        <Copy className="h-3 w-3" />
                        <span>复制</span>
                      </button>
                    </div>
                  </div>
                )}

                {authFlow?.acceptsAuthCode && authFlow.phase === "waiting" && (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                    <input
                      type="text"
                      value={authCodeDraft}
                      onChange={(e) => setAuthCodeDraft(e.target.value)}
                      placeholder="若浏览器页面提示复制授权码，可粘贴至此处并提交..."
                      className="min-w-[180px] flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                    <button
                      type="button"
                      disabled={submittingAuthCode || !authCodeDraft.trim()}
                      onClick={async () => {
                        if (!authCodeDraft.trim()) return;
                        setSubmittingAuthCode(true);
                        try {
                          await submitBackendAuthCode({
                            backendId: createdId,
                            code: authCodeDraft.trim(),
                          });
                          setAuthCodeDraft("");
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : String(err), "error");
                        } finally {
                          setSubmittingAuthCode(false);
                        }
                      }}
                      className="rounded-md bg-[var(--accent-neutral)] px-3 py-1.5 text-[11px] font-medium text-[var(--accent-contrast)] disabled:opacity-40"
                    >
                      {submittingAuthCode ? "提交中..." : "提交授权码"}
                    </button>
                  </div>
                )}

                {authFlow?.requiredEnvVars && authFlow.requiredEnvVars.length > 0 && (
                  <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                    {authFlow.requiredEnvVars.map((envName) => (
                      <label key={envName} className="block space-y-1">
                        <span className="flex items-center gap-1 font-mono text-[11px] text-[var(--text-secondary)]">
                          <KeyRound className="h-3 w-3" />
                          <span>{envName}</span>
                        </span>
                        <input
                          type="password"
                          value={envDrafts[envName] ?? ""}
                          onChange={(e) =>
                            setEnvDrafts((prev) => ({ ...prev, [envName]: e.target.value }))
                          }
                          placeholder={`输入 ${envName}（将加密存储）`}
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </label>
                    ))}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => void cancelBackendAuth(createdId)}
                        className="rounded-md px-2.5 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void saveBackendAuthCredentials({
                            backendId: createdId,
                            values: envDrafts,
                          })
                        }
                        className="rounded-md bg-[var(--accent-neutral)] px-3 py-1 text-xs font-medium text-[var(--accent-contrast)]"
                      >
                        保存并验证
                      </button>
                    </div>
                  </div>
                )}

                {authFlow?.commandHint && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-primary)]">
                        <Terminal className="h-3.5 w-3.5" />
                        <span>终端登录命令</span>
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] text-[var(--text-secondary)]">
                        {authFlow.commandHint}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void startBackendAuth({
                            backendId: createdId,
                            methodId: authFlow.methodId ?? (selectedMethodId || null),
                            preferExternalTerminal: true,
                          })
                        }
                        className="rounded-md border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        打开终端登录
                      </button>
                      <button
                        type="button"
                        onClick={() => void verifyBackendAuth(createdId)}
                        className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)]"
                      >
                        已完成登录，立即验证
                      </button>
                    </div>
                  </div>
                )}

                {authFlow?.phase === "failed" && (
                  <div className="flex items-start gap-2 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 p-2.5 text-[11px] text-[var(--status-error)]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{authFlow.message}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-5 py-3">
          <div>
            {step === 2 && (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>上一步</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {step < 3 ? (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                取消
              </button>
            ) : null}
            {step === 2 && (
              <button
                type="button"
                disabled={!canCreate}
                onClick={() => void handleCreateInstance()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
              >
                <span>{creating ? "创建中..." : "创建并准备环境"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            {step === 3 && createdId && (
              <button
                type="button"
                onClick={() => {
                  onCreated(createdId);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)]"
              >
                <Check className="h-3.5 w-3.5" />
                <span>完成并打开实例</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
