import {
  type AgentBackendStatus,
  type BackendIsolationMode,
  type ExternalAcpSessionEntry,
  type ProviderAccentKey,
  resolveBackendModelCatalog,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Gauge,
  Globe,
  Info,
  KeyRound,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Terminal,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ThemedSelect } from "../../../components/ThemedSelect.tsx";
import { useAppStore } from "../../../stores/appStore.ts";
import { OfficialQuotaBars } from "../../quota/OfficialQuotaBars.tsx";
import {
  formatArgsForDraft,
  getProviderAccentCssVar,
  parseArgsInput,
  PROVIDER_ACCENT_OPTIONS,
} from "./providerPresets.ts";

interface EnvRowDraft {
  id: string;
  key: string;
  value: string;
}

function toEnvRows(env?: Record<string, string>): EnvRowDraft[] {
  return Object.entries(env ?? {}).map(([key, value], idx) => ({
    id: `${idx}-${key}`,
    key,
    value,
  }));
}

export function ProviderInstanceDetail({
  status,
  onRemoved,
  onSelectBackend,
}: {
  status: AgentBackendStatus;
  onRemoved?: () => void;
  onSelectBackend?: (backendId: string) => void;
}) {
  const config = useAppStore((s) => s.config);
  const backends = useAppStore((s) => s.backends);
  const projects = useAppStore((s) => s.projects);
  const backendModels = useAppStore((s) => s.backendModels);
  const backendAuthFlows = useAppStore((s) => s.backendAuthFlows);
  const quotaStatusByBackend = useAppStore((s) => s.quotaStatusByBackend);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const applyOfficialQuotaSnapshot = useAppStore((s) => s.applyOfficialQuotaSnapshot);
  const saveBackend = useAppStore((s) => s.saveBackend);
  const removeBackend = useAppStore((s) => s.removeBackend);
  const setDefaultBackend = useAppStore((s) => s.setDefaultBackend);
  const probeBackends = useAppStore((s) => s.probeBackends);
  const refreshBackendModels = useAppStore((s) => s.refreshBackendModels);
  const installBackendBridge = useAppStore((s) => s.installBackendBridge);
  const startBackendAuth = useAppStore((s) => s.startBackendAuth);
  const respondBackendUrlAuth = useAppStore((s) => s.respondBackendUrlAuth);
  const submitBackendAuthCode = useAppStore((s) => s.submitBackendAuthCode);
  const saveBackendAuthCredentials = useAppStore((s) => s.saveBackendAuthCredentials);
  const verifyBackendAuth = useAppStore((s) => s.verifyBackendAuth);
  const cancelBackendAuth = useAppStore((s) => s.cancelBackendAuth);
  const logoutBackend = useAppStore((s) => s.logoutBackend);
  const listExternalBackendSessions = useAppStore((s) => s.listExternalBackendSessions);
  const importExternalBackendSession = useAppStore((s) => s.importExternalBackendSession);
  const deleteExternalBackendSession = useAppStore((s) => s.deleteExternalBackendSession);
  const toggleFavoriteBackendModel = useAppStore((s) => s.toggleFavoriteBackendModel);
  const toggleHiddenBackendModel = useAppStore((s) => s.toggleHiddenBackendModel);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [labelDraft, setLabelDraft] = useState(status.label);
  const [probing, setProbing] = useState(false);
  const [installingBridge, setInstallingBridge] = useState(false);
  const [selectedAuthMethodId, setSelectedAuthMethodId] = useState(status.authMethodId ?? "");
  const [envAuthValues, setEnvAuthValues] = useState<Record<string, string>>({});
  const [authCodeDraft, setAuthCodeDraft] = useState("");
  const [submittingAuthCode, setSubmittingAuthCode] = useState(false);

  // Models state
  const [modelSearch, setModelSearch] = useState("");
  const [customModelDraft, setCustomModelDraft] = useState("");
  const [syncingModels, setSyncingModels] = useState(false);

  // Per-instance quota state
  const [fetchingQuota, setFetchingQuota] = useState(false);
  const autoQuotaFetchedIdsRef = useRef<Set<string>>(new Set());

  // External ACP sessions state
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id ?? "");
  const [externalSessions, setExternalSessions] = useState<ExternalAcpSessionEntry[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsLoadedOnce, setSessionsLoadedOnce] = useState(false);

  // Advanced runtime & env folded section
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [commandDraft, setCommandDraft] = useState(status.command ?? "");
  const [argsDraft, setArgsDraft] = useState(formatArgsForDraft(status.args));
  const [isolationDraft, setIsolationDraft] = useState<BackendIsolationMode>(
    status.isolationMode ?? "inherit",
  );
  const [shadowDirDraft, setShadowDirDraft] = useState(status.shadowHomeDir ?? "");
  const [envRows, setEnvRows] = useState<EnvRowDraft[]>(() => toEnvRows(status.env));
  const [savingRuntime, setSavingRuntime] = useState(false);
  const autoVerifiedIdsRef = useRef<Set<string>>(new Set());
  const autoDiscoveredIdsRef = useRef<Set<string>>(new Set());
  const externalSessionsReqSeqRef = useRef(0);
  const activeStatusIdRef = useRef(status.id);
  activeStatusIdRef.current = status.id;

  // Reset form drafts and external sessions only when switching to a different instance ID
  // so background `backends_updated` refreshes never wipe user edits or loaded sessions.
  useEffect(() => {
    setLabelDraft(status.label);
    setSelectedAuthMethodId(status.authMethodId ?? "");
    setCommandDraft(status.command ?? "");
    setArgsDraft(formatArgsForDraft(status.args));
    setIsolationDraft(status.isolationMode ?? "inherit");
    setShadowDirDraft(status.shadowHomeDir ?? "");
    setEnvRows(toEnvRows(status.env));
    setExternalSessions([]);
    setSessionsLoadedOnce(false);
  }, [status.id]);

  // Auto-select first project once projects finish loading asynchronously
  useEffect(() => {
    if (!selectedProjectId && projects.length > 0) {
      setSelectedProjectId(projects[0]!.id);
    }
  }, [selectedProjectId, projects]);

  const instanceQuota = quotaStatusByBackend[status.id] ?? null;

  // Fetch per-instance quota status whenever switching provider or after auth succeeds
  useEffect(() => {
    const targetId = status.id;
    let cancelled = false;
    void refreshQuotaStatus(targetId).then(() => {
      if (cancelled) return;
      const latest = useAppStore.getState().quotaStatusByBackend[targetId];
      if (
        latest?.supportsOfficialQuota &&
        !latest.officialQuota &&
        !autoQuotaFetchedIdsRef.current.has(targetId)
      ) {
        autoQuotaFetchedIdsRef.current.add(targetId);
        setFetchingQuota(true);
        void window.agyDesktop.auth
          .fetchOfficialQuota({ backendId: targetId, force: false })
          .then((res) => {
            if (cancelled) return;
            if (res.ok && res.snapshot) {
              applyOfficialQuotaSnapshot(res.snapshot, targetId);
            }
            void refreshQuotaStatus(targetId);
          })
          .catch(() => {})
          .finally(() => {
            if (!cancelled) setFetchingQuota(false);
          });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [status.id, status.authState, refreshQuotaStatus, applyOfficialQuotaSnapshot]);

  const handleRefreshInstanceQuota = async (force: boolean) => {
    if (fetchingQuota) return;
    const targetId = status.id;
    setFetchingQuota(true);
    try {
      if (instanceQuota?.supportsOfficialQuota) {
        const res = await window.agyDesktop.auth.fetchOfficialQuota({
          backendId: targetId,
          force,
        });
        if (res.ok && res.snapshot) {
          applyOfficialQuotaSnapshot(res.snapshot, targetId);
        }
        await refreshQuotaStatus(targetId);
        if (res.ok) {
          if (!res.cached) showToast("已更新最新官方额度", "success");
        } else if (res.error) {
          showToast(res.error, "error");
        }
      } else {
        await refreshQuotaStatus(targetId);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "刷新额度失败", "error");
    } finally {
      setFetchingQuota(false);
    }
  };

  const isDefault = (config.defaultBackendId ?? "antigravity") === status.id;
  const authFlow = backendAuthFlows[status.id];
  const availableAuthMethods =
    authFlow?.availableMethods && authFlow.availableMethods.length > 0
      ? authFlow.availableMethods
      : (status.authMethods ?? []);

  const allModels = useMemo(
    () =>
      resolveBackendModelCatalog({
        backendId: status.id,
        backendKind: status.kind,
        agyModels: [],
        cachedBackendModels: {
          ...(config.cachedBackendModels ?? {}),
          ...backendModels,
        },
        customModels: status.customModels,
        learnedOptions: config.learnedBackendModelOptions?.[status.id],
      }),
    [status.id, status.kind, status.customModels, config.cachedBackendModels, backendModels, config.learnedBackendModelOptions],
  );

  // Auto-verify & sync models on first inspection when no models are cached yet, or lazily discover authMethods
  useEffect(() => {
    if (!status.available || !status.enabled || backendAuthFlows[status.id]) {
      return;
    }
    if (
      allModels.length === 0 &&
      status.authState !== "auth_required" &&
      !autoVerifiedIdsRef.current.has(status.id)
    ) {
      autoVerifiedIdsRef.current.add(status.id);
      void verifyBackendAuth(status.id)
        .then((res) => {
          if (res.availableMethods.length === 0) {
            return startBackendAuth({ backendId: status.id, discoverOnly: true });
          }
          return undefined;
        })
        .catch(() => {});
      return;
    }
    if (
      (!status.authMethods || status.authMethods.length === 0) &&
      !autoDiscoveredIdsRef.current.has(status.id)
    ) {
      autoDiscoveredIdsRef.current.add(status.id);
      void startBackendAuth({ backendId: status.id, discoverOnly: true }).catch(() => {});
    }
  }, [status.id, status.available, status.enabled, allModels.length, status.authState]);

  const favoriteSet = useMemo(
    () => new Set(status.favoriteModels ?? []),
    [status.favoriteModels],
  );
  const hiddenSet = useMemo(() => new Set(status.hiddenModels ?? []), [status.hiddenModels]);
  const customSet = useMemo(() => new Set(status.customModels ?? []), [status.customModels]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return allModels;
    return allModels.filter(
      (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
  }, [allModels, modelSearch]);

  const buildBaseConfig = () => ({
    id: status.id,
    kind: status.kind,
    label: labelDraft.trim() || status.label,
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
  });

  const handleSaveIdentity = async (patch: {
    label?: string;
    accentColor?: string | null;
    enabled?: boolean;
  }) => {
    try {
      await saveBackend({
        ...buildBaseConfig(),
        ...patch,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleAddCustomModel = async () => {
    const nextModel = customModelDraft.trim();
    if (!nextModel) return;
    const prevCustom = status.customModels ?? [];
    if (prevCustom.includes(nextModel)) {
      setCustomModelDraft("");
      return;
    }
    await saveBackend({
      ...buildBaseConfig(),
      customModels: [...prevCustom, nextModel],
    });
    setCustomModelDraft("");
    showToast(`已添加自定义模型 ${nextModel}`, "success");
  };

  const handleRemoveCustomModel = async (modelId: string) => {
    const nextCustom = (status.customModels ?? []).filter((m) => m !== modelId);
    await saveBackend({
      ...buildBaseConfig(),
      customModels: nextCustom,
    });
  };

  const handleSaveRuntime = async () => {
    setSavingRuntime(true);
    try {
      const nextEnv: Record<string, string> = {};
      for (const row of envRows) {
        const k = row.key.trim();
        if (!k) continue;
        nextEnv[k] = row.value;
      }
      await saveBackend({
        ...buildBaseConfig(),
        command: commandDraft.trim() || null,
        args: parseArgsInput(argsDraft),
        env: nextEnv,
        isolationMode: isolationDraft,
        shadowHomeDir: isolationDraft === "shadow" ? shadowDirDraft.trim() || null : null,
      });
      showToast("运行时与环境变量已保存", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingRuntime(false);
    }
  };

  const handleLoadExternalSessions = async () => {
    const reqSeq = ++externalSessionsReqSeqRef.current;
    const requestedBackendId = status.id;
    const project = projects.find((p) => p.id === selectedProjectId);
    setLoadingSessions(true);
    try {
      const res = await listExternalBackendSessions({
        backendId: requestedBackendId,
        cwd: project?.rootPath ?? null,
      });
      if (
        externalSessionsReqSeqRef.current !== reqSeq ||
        activeStatusIdRef.current !== requestedBackendId
      ) {
        return;
      }
      setExternalSessions(res.sessions);
      setSessionsLoadedOnce(true);
    } catch (err) {
      if (
        externalSessionsReqSeqRef.current === reqSeq &&
        activeStatusIdRef.current === requestedBackendId
      ) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (externalSessionsReqSeqRef.current === reqSeq) {
        setLoadingSessions(false);
      }
    }
  };

  const isReadyWithModels =
    status.authState === "ready" || (status.authState !== "auth_required" && allModels.length > 0);

  const statusBadgeText = !status.enabled
    ? "已禁用"
    : !status.available
      ? "未安装运行时"
      : status.authState === "auth_required"
        ? "需要登录鉴权"
        : authFlow?.phase === "verifying"
          ? "正在同步模型..."
          : !isReadyWithModels
            ? "待验证"
            : "已就绪";

  const statusBadgeClass = !status.enabled
    ? "bg-[var(--bg-hover)] text-[var(--text-muted)]"
    : !status.available
      ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
      : status.authState === "auth_required"
        ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
        : authFlow?.phase === "verifying"
          ? "bg-[var(--accent-neutral)]/15 text-[var(--accent-neutral)]"
          : !isReadyWithModels
            ? "bg-[var(--bg-hover)] text-[var(--text-secondary)]"
            : "bg-[var(--status-success)]/15 text-[var(--status-success)]";

  const isMainProcessStale =
    typeof window !== "undefined" &&
    typeof window.agyDesktop?.backends?.submitAuthCode !== "function";

  const builtinAntigravity = backends.find((b) => b.id === "antigravity" || b.kind === "antigravity");
  const isDuplicateOfficialAntigravity =
    status.id !== "antigravity" &&
    status.kind !== "antigravity" &&
    (status.registryAgentId?.trim().toLowerCase() === "antigravity-acp" ||
      status.id.trim().toLowerCase() === "antigravity-acp") &&
    Boolean(builtinAntigravity?.available);

  return (
    <div className="space-y-4">
      {isDuplicateOfficialAntigravity && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-4 py-3 text-xs">
          <div className="flex min-w-0 flex-1 items-start gap-2.5 text-[var(--text-primary)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold">检测到与内置 Antigravity (agy) 同源的重复实例</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                当前实例为官方 Registry 独立打包版 <span className="font-mono">antigravity-acp</span>
                ，推荐直接使用内置 <span className="font-medium text-[var(--text-primary)]">Antigravity (agy)</span>
                （支持多 Profile、配额与预热池，且免去独立包 20s+ 冷启动耗时）。
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {onSelectBackend && (
              <button
                type="button"
                onClick={() => onSelectBackend(builtinAntigravity?.id ?? "antigravity")}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                前往内置实例
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                await removeBackend(status.id);
                showToast(`已移除重复实例 ${status.label}`, "info");
                onRemoved?.();
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)]"
            >
              <Trash2 className="h-3 w-3" />
              <span>移除重复项</span>
            </button>
          </div>
        </div>
      )}

      {isMainProcessStale && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-4 py-3 text-xs">
          <div className="flex min-w-0 flex-1 items-start gap-2.5 text-[var(--text-primary)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold">检测到桌面端主进程尚未加载最新修复代码</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                当前界面已热更新，但后台 Electron 主进程仍停留在启动时的旧版本。请重启应用以使最新鉴权与模型同步修复生效。
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void window.agyDesktop?.storage?.relaunch?.()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>立即重启应用生效</span>
          </button>
        </div>
      )}

      {/* 1. Status & Identity */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="h-3 w-3 shrink-0 rounded-full"
              style={{ backgroundColor: getProviderAccentCssVar(status.accentColor) }}
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">{status.label}</h3>
                <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${statusBadgeClass}`}>
                  {statusBadgeText}
                </span>
                {isDefault && (
                  <span className="rounded-full bg-[var(--accent-neutral)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-neutral)]">
                    默认 Provider
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[var(--text-muted)]">
                <span>id: {status.id}</span>
                <span>·</span>
                <span>kind: {status.kind}</span>
                {status.version && (
                  <>
                    <span>·</span>
                    <span>v{status.version}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleSaveIdentity({ enabled: !status.enabled })}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              {status.enabled ? "已启用" : "已禁用"}
            </button>
            {!isDefault && status.enabled && (
              <button
                type="button"
                onClick={() => void setDefaultBackend(status.id)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                设为默认
              </button>
            )}
            <button
              type="button"
              disabled={probing}
              onClick={() => {
                setProbing(true);
                void probeBackends(status.id).finally(() => setProbing(false));
              }}
              title="重新探测运行时"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className={`h-3 w-3 ${probing ? "animate-spin" : ""}`} />
              <span>探测</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await removeBackend(status.id);
                showToast(`已移除实例 ${status.label}`, "info");
                onRemoved?.();
              }}
              title="移除实例"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10"
            >
              <Trash2 className="h-3 w-3" />
              <span>移除</span>
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              显示名称（实时热更新，不中断会话）
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onBlur={() => {
                  if (labelDraft.trim() && labelDraft.trim() !== status.label) {
                    void handleSaveIdentity({ label: labelDraft.trim() });
                  }
                }}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              {labelDraft.trim() !== status.label && (
                <button
                  type="button"
                  onClick={() => void handleSaveIdentity({ label: labelDraft.trim() })}
                  className="rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)]"
                >
                  保存
                </button>
              )}
            </div>
          </label>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
              实例强调色
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {PROVIDER_ACCENT_OPTIONS.map((opt) => {
                const active = (status.accentColor ?? "default") === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() =>
                      void handleSaveIdentity({ accentColor: opt.key as ProviderAccentKey })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                      active
                        ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: opt.cssVar }}
                    />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Setup & Authentication */}
      <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-[var(--text-primary)]">
              运行时与账号鉴权
            </h4>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              {status.available
                ? `可执行路径: ${status.resolvedPath ?? "自动解析"}${status.bridgeMode ? ` (${status.bridgeMode})` : ""}`
                : status.error || "未检测到可用 CLI，请安装桥接器或在下方指定命令路径。"}
            </p>
          </div>
          {status.canInstallBridge && (
            <button
              type="button"
              disabled={installingBridge}
              onClick={async () => {
                setInstallingBridge(true);
                try {
                  const res = await installBackendBridge(status.id);
                  if (res.ok) {
                    showToast("受管桥接运行时已安装", "success");
                  } else {
                    showToast(res.error ?? "安装失败", "error");
                  }
                } finally {
                  setInstallingBridge(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{installingBridge ? "安装中..." : "缓存桥接运行时"}</span>
            </button>
          )}
        </div>

        <div className="flex flex-col gap-2.5 border-t border-[var(--border-subtle)] pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-[180px] flex-1 break-words text-[11px] text-[var(--text-secondary)]">
            {authFlow?.phase === "starting" ? (
              <span>正在探测可用的鉴权方式...</span>
            ) : authFlow?.phase === "failed" ? (
              <span className="text-[var(--status-error)]">
                鉴权验证未通过，请查看下方详情或重试。
              </span>
            ) : authFlow?.message ? (
              <span>{authFlow.message}</span>
            ) : isReadyWithModels ? (
              <span className="text-[var(--status-success)]">
                账号鉴权有效（可用模型 {allModels.length} 个），可直接发起对话。
              </span>
            ) : (
              <span>选择鉴权方式并登录，完成后会自动同步可用模型。</span>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {availableAuthMethods.length > 0 && (
              <div className="w-44">
                <ThemedSelect
                  value={selectedAuthMethodId || availableAuthMethods[0]!.id}
                  onChange={setSelectedAuthMethodId}
                  options={availableAuthMethods.map((m) => ({ value: m.id, label: m.name }))}
                />
              </div>
            )}
            <button
              type="button"
              disabled={
                !status.available ||
                authFlow?.phase === "starting" ||
                authFlow?.phase === "verifying"
              }
              onClick={() => {
                const chosen = selectedAuthMethodId || availableAuthMethods[0]?.id || null;
                void startBackendAuth({ backendId: status.id, methodId: chosen });
              }}
              className={
                isReadyWithModels
                  ? "inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                  : "inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
              }
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>
                {isReadyWithModels
                  ? status.kind === "opencode"
                    ? "添加 / 管理凭据"
                    : "重新鉴权 / 切换账号"
                  : "登录账号"}
              </span>
            </button>
            {status.canLogout && status.authState === "ready" && (
              <button
                type="button"
                onClick={async () => {
                  const res = await logoutBackend(status.id);
                  showToast(res.ok ? "已退出当前账号" : res.error || "退出失败", res.ok ? "info" : "error");
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>退出登录</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Auth Interactions */}
        {authFlow?.authUrl && authFlow.flowId && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                <Globe className="h-3.5 w-3.5" />
                <span>浏览器 OAuth 授权</span>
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
                    backendId: status.id,
                    flowId: authFlow.flowId!,
                    accept: true,
                  })
                }
                className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-xs font-medium text-[var(--accent-contrast)]"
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
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Copy className="h-3 w-3" />
                <span>复制</span>
              </button>
              <button
                type="button"
                onClick={() => void cancelBackendAuth(status.id)}
                className="rounded-md px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                取消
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
              className="min-w-[200px] flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
            <button
              type="button"
              disabled={submittingAuthCode || !authCodeDraft.trim()}
              onClick={async () => {
                if (!authCodeDraft.trim()) return;
                setSubmittingAuthCode(true);
                try {
                  await submitBackendAuthCode({
                    backendId: status.id,
                    code: authCodeDraft.trim(),
                  });
                  setAuthCodeDraft("");
                } catch (err) {
                  showToast(err instanceof Error ? err.message : String(err), "error");
                } finally {
                  setSubmittingAuthCode(false);
                }
              }}
              className="rounded-md bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
            >
              {submittingAuthCode ? "提交中..." : "提交授权码"}
            </button>
          </div>
        )}

        {authFlow?.requiredEnvVars && authFlow.requiredEnvVars.length > 0 && (
          <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
            {authFlow.requiredEnvVars.map((envVar) => (
              <label key={envVar} className="block space-y-1">
                <span className="flex items-center gap-1 font-mono text-[11px] text-[var(--text-secondary)]">
                  <KeyRound className="h-3 w-3" />
                  <span>{envVar}</span>
                </span>
                <input
                  type="password"
                  value={envAuthValues[envVar] ?? ""}
                  onChange={(e) =>
                    setEnvAuthValues((prev) => ({ ...prev, [envVar]: e.target.value }))
                  }
                  placeholder={`输入 ${envVar}（通过 SecretStore 加密持久化）`}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </label>
            ))}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => void cancelBackendAuth(status.id)}
                className="rounded-md px-2.5 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() =>
                  void saveBackendAuthCredentials({
                    backendId: status.id,
                    values: envAuthValues,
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
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                <Terminal className="h-3.5 w-3.5" />
                <span>终端交互登录命令</span>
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
                    backendId: status.id,
                    methodId: authFlow.methodId ?? (selectedAuthMethodId || null),
                    preferExternalTerminal: true,
                  })
                }
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Terminal className="h-3 w-3" />
                <span>打开终端登录</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(authFlow.commandHint ?? "");
                  showToast("已复制登录命令", "info");
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Copy className="h-3 w-3" />
                <span>复制</span>
              </button>
              <button
                type="button"
                onClick={() => void verifyBackendAuth(status.id)}
                className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-xs font-medium text-[var(--accent-contrast)]"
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
      </section>

      {/* 2.5 Per-Instance Quota & Usage Card */}
      <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Gauge className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <h4 className="text-xs font-semibold text-[var(--text-primary)]">账户额度与用量统计</h4>
            {instanceQuota?.tierName && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
                <Sparkles className="h-2.5 w-2.5" />
                <span>{instanceQuota.tierName}</span>
              </span>
            )}
            {instanceQuota && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  instanceQuota.state === "available"
                    ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                    : instanceQuota.state === "degraded"
                      ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                      : "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                }`}
              >
                {instanceQuota.state === "available"
                  ? "可用"
                  : instanceQuota.state === "degraded"
                    ? "受限 / 降级"
                    : "未鉴权"}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={fetchingQuota}
            onClick={() => void handleRefreshInstanceQuota(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${fetchingQuota ? "animate-spin" : ""}`} />
            <span>
              {fetchingQuota
                ? "查询中..."
                : instanceQuota?.supportsOfficialQuota
                  ? "刷新官方额度"
                  : "刷新统计"}
            </span>
          </button>
        </div>

        {instanceQuota && (
          <div className="text-[11px] text-[var(--text-secondary)]">
            <span className="text-[var(--text-primary)]">{instanceQuota.summary}</span>
            {instanceQuota.credentialSource && instanceQuota.credentialSource !== "none" && (
              <>
                {" · "}
                <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                  {instanceQuota.credentialSource}
                </span>
              </>
            )}
          </div>
        )}

        {instanceQuota?.supportsOfficialQuota ? (
          <div className="space-y-2">
            <OfficialQuotaBars
              snapshot={instanceQuota.officialQuota}
              loading={fetchingQuota}
              onFetch={() => void handleRefreshInstanceQuota(true)}
              hideHeaderAction
              emptyTitle={`查询 ${status.label} 官方额度`}
              emptyDesc="通过本地凭据直查官方剩余百分比（0 Token 消耗，自动缓存并带 HTTP 429 冷却保护）。"
            />
            {instanceQuota.officialQuotaNotice && (
              <div className="flex items-start gap-1.5 rounded-lg border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 px-2.5 py-2 text-[11px] text-[var(--text-secondary)]">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />
                <span>{instanceQuota.officialQuotaNotice}</span>
              </div>
            )}
          </div>
        ) : instanceQuota?.officialQuotaNotice ? (
          <div className="flex items-start gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span>{instanceQuota.officialQuotaNotice}</span>
          </div>
        ) : null}

        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
            <div className="text-[10px] text-[var(--text-muted)]">5 小时窗口</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
              {(instanceQuota?.window5h?.totalTokens ?? 0).toLocaleString()}
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">
              {instanceQuota?.window5h?.turns ?? 0} 轮对话
            </div>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
            <div className="text-[10px] text-[var(--text-muted)]">24 小时窗口</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
              {(instanceQuota?.window24h?.totalTokens ?? 0).toLocaleString()}
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">
              {instanceQuota?.window24h?.turns ?? 0} 轮对话
            </div>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
            <div className="text-[10px] text-[var(--text-muted)]">7 天窗口</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
              {(instanceQuota?.window7d?.totalTokens ?? 0).toLocaleString()}
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">
              {instanceQuota?.window7d?.turns ?? 0} 轮对话
            </div>
          </div>
        </div>

        {instanceQuota?.rateLimitedModels && instanceQuota.rateLimitedModels.length > 0 && (
          <div className="rounded-lg border border-[var(--status-warning)]/45 bg-[var(--status-warning)]/10 p-2.5 text-[11px]">
            <div className="flex items-center gap-1.5 font-medium text-[var(--status-warning)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>检测到模型触发频率限制 (HTTP 429)</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {instanceQuota.rateLimitedModels.map((item) => (
                <span
                  key={`${item.backendId ?? status.id}-${item.modelId}`}
                  className="rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)]"
                >
                  {item.modelId} (#{item.retryAttempt})
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 3. Models & Preferences */}
      <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-[var(--text-primary)]">
              模型目录与偏好 ({allModels.length})
            </h4>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              可收藏置顶常用模型、隐藏不需要的模型或添加自定义模型 ID。
            </p>
          </div>
          <button
            type="button"
            disabled={!status.available || syncingModels}
            onClick={() => {
              setSyncingModels(true);
              void refreshBackendModels(status.id)
                .then((res) => {
                  if (res.ok) {
                    showToast(`已同步 ${res.count} 个模型`, "success");
                  } else {
                    showToast(res.error ?? "同步模型失败", "error");
                  }
                })
                .finally(() => setSyncingModels(false));
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${syncingModels ? "animate-spin" : ""}`} />
            <span>{syncingModels ? "同步中..." : "同步实时模型"}</span>
          </button>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
            placeholder="筛选模型名称或 ID..."
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
        </div>

        <div className="max-h-60 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {filteredModels.length === 0 ? (
            <div className="p-4 text-center text-xs text-[var(--text-muted)]">
              暂无模型，点击「同步实时模型」或下方添加自定义模型
            </div>
          ) : (
            filteredModels.map((m) => {
              const isFav = favoriteSet.has(m.id);
              const isHidden = hiddenSet.has(m.id);
              const isCustom = customSet.has(m.id);
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`truncate font-medium ${
                          isHidden ? "text-[var(--text-muted)] line-through" : "text-[var(--text-primary)]"
                        }`}
                      >
                        {m.name}
                      </span>
                      {m.thoughtLevels.length > 0 && (
                        <span className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                          推理 {m.thoughtLevels.length} 档
                        </span>
                      )}
                      {isCustom && (
                        <span className="rounded bg-[var(--accent-neutral)]/15 px-1.5 py-0.5 text-[10px] text-[var(--accent-neutral)]">
                          自定义
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                      {m.id}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      title={isFav ? "取消收藏" : "收藏置顶"}
                      onClick={() => void toggleFavoriteBackendModel(status.id, m.id)}
                      className={`rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] ${
                        isFav ? "text-[var(--status-warning)]" : "text-[var(--text-muted)]"
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${isFav ? "fill-current" : ""}`} />
                    </button>
                    <button
                      type="button"
                      title={isHidden ? "在选择器中显示" : "在选择器中隐藏"}
                      onClick={() => void toggleHiddenBackendModel(status.id, m.id)}
                      className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                    {isCustom && (
                      <button
                        type="button"
                        title="移除自定义模型"
                        onClick={() => void handleRemoveCustomModel(m.id)}
                        className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={customModelDraft}
            onChange={(e) => setCustomModelDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAddCustomModel();
              }
            }}
            placeholder="添加自定义模型 ID（例如：claude-opus-4-6）"
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <button
            type="button"
            disabled={!customModelDraft.trim()}
            onClick={() => void handleAddCustomModel()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加模型</span>
          </button>
        </div>
      </section>

      {/* 4. External ACP Session Management */}
      {(status.nativeSessions?.canList !== false && status.available) && (
        <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                外部 ACP 会话管理 (session/list)
              </h4>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                列出该 CLI 在目标工作区的历史会话，一键导入并恢复上下文或清理外部记录。
              </p>
            </div>
            <div className="flex items-center gap-2">
              {projects.length > 0 && (
                <div className="w-44">
                  <ThemedSelect
                    value={selectedProjectId}
                    onChange={setSelectedProjectId}
                    options={projects.map((p) => ({ value: p.id, label: p.name }))}
                  />
                </div>
              )}
              <button
                type="button"
                disabled={loadingSessions}
                onClick={() => void handleLoadExternalSessions()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{loadingSessions ? "查询中..." : "列出外部会话"}</span>
              </button>
            </div>
          </div>

          {sessionsLoadedOnce && (
            <div className="max-h-52 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              {externalSessions.length === 0 ? (
                <div className="p-4 text-center text-xs text-[var(--text-muted)]">
                  未发现可导入的外部 ACP 会话（或该 Agent 暂不支持 session/list）
                </div>
              ) : (
                externalSessions.map((ext) => {
                  const proj = projects.find((p) => p.id === selectedProjectId);
                  return (
                    <div
                      key={ext.sessionId}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {ext.title || ext.sessionId}
                          </span>
                          {ext.importedSessionId && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] text-[var(--status-success)]">
                              <Check className="h-2.5 w-2.5" />
                              <span>已导入</span>
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                          {ext.sessionId}
                          {ext.updatedAt ? ` · ${ext.updatedAt}` : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await importExternalBackendSession({
                              backendId: status.id,
                              projectId: proj?.id ?? null,
                              cwd: ext.cwd ?? proj?.rootPath ?? null,
                              externalSessionId: ext.sessionId,
                              title: ext.title,
                              openSession: true,
                            });
                            if (res.ok) {
                              showToast(
                                res.alreadyImported ? "已打开之前导入的会话" : "已导入并打开 ACP 会话",
                                "success",
                              );
                              closeSettings();
                            } else {
                              showToast(res.error ?? "导入失败", "error");
                            }
                          }}
                          className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)]"
                        >
                          {ext.importedSessionId ? "打开" : "导入会话"}
                        </button>
                        {status.nativeSessions?.canDelete !== false && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await deleteExternalBackendSession({
                                backendId: status.id,
                                cwd: ext.cwd ?? proj?.rootPath ?? null,
                                externalSessionId: ext.sessionId,
                              });
                              if (res.ok) {
                                setExternalSessions((prev) =>
                                  prev.filter((item) => item.sessionId !== ext.sessionId),
                                );
                                showToast("已删除外部会话", "info");
                              } else {
                                showToast(res.error ?? "删除失败", "error");
                              }
                            }}
                            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      )}

      {/* 5. Folded Runtime, Isolation & Environment Variables */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)]">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-[var(--text-primary)]"
        >
          <span>高级运行时、目录隔离与环境变量</span>
          {advancedOpen ? (
            <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
          )}
        </button>
        {advancedOpen && (
          <div className="space-y-4 border-t border-[var(--border-subtle)] p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  可执行命令覆盖 (Command)
                </span>
                <input
                  type="text"
                  value={commandDraft}
                  onChange={(e) => setCommandDraft(e.target.value)}
                  placeholder="留空自动解析"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  启动参数 (Args)
                </span>
                <input
                  type="text"
                  value={argsDraft}
                  onChange={(e) => setArgsDraft(e.target.value)}
                  placeholder="例如：--acp --stdio"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  账号目录隔离模式
                </span>
                <ThemedSelect
                  value={isolationDraft}
                  onChange={(val) => setIsolationDraft(val as BackendIsolationMode)}
                  options={[
                    { value: "inherit", label: "共享系统默认目录 (inherit)" },
                    { value: "shadow", label: "独立影子目录隔离 (shadow)" },
                  ]}
                />
              </div>
              {isolationDraft === "shadow" && (
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    自定义影子目录（留空自动分配）
                  </span>
                  <input
                    type="text"
                    value={shadowDirDraft}
                    onChange={(e) => setShadowDirDraft(e.target.value)}
                    placeholder="自动在 backend-profiles/<id> 创建"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                </label>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  环境变量 (Environment Variables，敏感密钥自动加密)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setEnvRows((prev) => [
                      ...prev,
                      { id: `${Date.now()}-${prev.length}`, key: "", value: "" },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Plus className="h-3 w-3" />
                  <span>新增变量</span>
                </button>
              </div>
              {envRows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
                  暂无自定义环境变量
                </div>
              ) : (
                <div className="space-y-1.5">
                  {envRows.map((row) => (
                    <div key={row.id} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={row.key}
                        onChange={(e) =>
                          setEnvRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)),
                          )
                        }
                        placeholder="KEY"
                        className="w-40 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-xs text-[var(--text-primary)] outline-none"
                      />
                      <input
                        type={/KEY|TOKEN|SECRET|PASSWORD/i.test(row.key) ? "password" : "text"}
                        value={row.value}
                        onChange={(e) =>
                          setEnvRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)),
                          )
                        }
                        placeholder="VALUE"
                        className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-xs text-[var(--text-primary)] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setEnvRows((prev) => prev.filter((r) => r.id !== row.id))}
                        className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingRuntime}
                onClick={() => void handleSaveRuntime()}
                className="rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-50"
              >
                {savingRuntime ? "保存中..." : "保存运行时配置"}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
