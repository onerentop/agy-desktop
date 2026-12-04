import {
  type AgentBackendStatus,
  type AuthMethod,
  type AuthProfile,
  buildSelectableModelCatalog,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  formatAgyEffortLabel,
  getSupportedEffortsForModel,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  isConfiguredProviderInstance,
  isCustomOrchestratorModel,
  resolveBackendModelCatalog,
  resolveEffectiveOrchestratorPair,
  type TokenUsageStats,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardPaste,
  Cloud,
  Copy,
  ExternalLink,
  FolderOpen,
  KeyRound,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  UserCheck,
  Workflow,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { OfficialQuotaBars } from "../quota/index.ts";
import { AddProviderInstanceDialog } from "./providers/AddProviderInstanceDialog.tsx";
import { ProviderInstanceDetail } from "./providers/ProviderInstanceDetail.tsx";
import { getProviderAccentCssVar, getProviderShortBadge } from "./providers/providerPresets.ts";

const AUTH_METHODS: Array<{ id: AuthMethod; labelKey: string }> = [
  { id: "oauth-personal", labelKey: "authMethodPersonal" },
  { id: "oauth-business", labelKey: "authMethodBusiness" },
  { id: "gemini-api-key", labelKey: "authMethodApiKey" },
  { id: "agent-platform", labelKey: "authMethodVertex" },
];

export function AuthModelsSection({
  binaryOverride,
  setBinaryOverride,
  busy,
  onSaveBinaryPath,
  onRefreshModels,
  onLogout,
}: {
  binaryOverride: string;
  setBinaryOverride: (v: string) => void;
  busy: boolean;
  onSaveBinaryPath: () => Promise<void>;
  onRefreshModels: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const backends = useAppStore((s) => s.backends);
  const loadBackends = useAppStore((s) => s.loadBackends);
  const binaryStatus = useAppStore((s) => s.binaryStatus);
  const authStatus = useAppStore((s) => s.authStatus);
  const authProfiles = useAppStore((s) => s.authProfiles);
  const quotaStatus = useAppStore((s) => s.quotaStatus);
  const models = useAppStore((s) => s.models);
  const backendModels = useAppStore((s) => s.backendModels);
  const refreshBackendModels = useAppStore((s) => s.refreshBackendModels);

  const updateConfig = useAppStore((s) => s.updateConfig);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const refreshAuthProfiles = useAppStore((s) => s.refreshAuthProfiles);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const openSettings = useAppStore((s) => s.openSettings);
  const openExtensions = useAppStore((s) => s.openExtensions);
  const showToast = useAppStore((s) => s.showToast);

  // Profile creation state
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileMethod, setNewProfileMethod] = useState<AuthMethod>("oauth-personal");
  const [confirmDeleteProfileId, setConfirmDeleteProfileId] = useState<string | null>(null);
  const [renamingProfileId, setRenamingProfileId] = useState<string | null>(null);
  const [renameProfileDraft, setRenameProfileDraft] = useState("");

  // Auth form state
  const [oauthUrl, setOauthUrl] = useState<string | null>(authStatus?.pendingAuthUrl ?? null);
  const [oauthCode, setOauthCode] = useState("");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [vertexProject, setVertexProject] = useState(authStatus?.vertexProject ?? "");
  const [vertexLocation, setVertexLocation] = useState(authStatus?.vertexLocation ?? "us-central1");
  const [vertexCreds, setVertexCreds] = useState(authStatus?.vertexCredentialsPath ?? "");
  const [authBusy, setAuthBusy] = useState(false);
  const [keychainProbe, setKeychainProbe] = useState<{
    available: boolean;
    email: string | null;
    expired: boolean;
  } | null>(null);
  const [importingKeychain, setImportingKeychain] = useState(false);

  // Usage & Quota state
  const [usageDays, setUsageDays] = useState<7 | 30>(30);
  const [usageStats, setUsageStats] = useState<TokenUsageStats | null>(null);
  const [fetchingOfficialQuota, setFetchingOfficialQuota] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<string>("antigravity");
  const [addProviderOpen, setAddProviderOpen] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const saveBackend = useAppStore((s) => s.saveBackend);

  useEffect(() => {
    void loadBackends();
  }, [loadBackends]);

  const persistedBackendIds = useMemo(
    () => new Set((config.agentBackends ?? []).map((b) => b.id)),
    [config.agentBackends],
  );
  const configuredProviders = useMemo(() => {
    const list = backends.filter((b) => isConfiguredProviderInstance(b, persistedBackendIds));
    if (!list.some((b) => b.id === "antigravity")) {
      return [
        {
          id: "antigravity",
          kind: "antigravity" as const,
          label: "Antigravity (Built-in)",
          enabled: true,
          builtin: true,
          configured: true,
          available: binaryStatus?.found ?? true,
          resolvedPath: binaryStatus?.path ?? null,
          version: binaryStatus?.version ?? null,
          error: null,
          capabilities: {
            supportsProfileIsolation: true,
            supportsQuota: true,
            supportsPrewarmPool: true,
            supportsMcpServers: true,
            supportsCustomAuth: true,
          },
        } satisfies AgentBackendStatus,
        ...list,
      ];
    }
    return list;
  }, [backends, persistedBackendIds, binaryStatus]);

  const detectedUnconfigured = useMemo(
    () =>
      backends.filter((b) => !isConfiguredProviderInstance(b, persistedBackendIds) && b.available),
    [backends, persistedBackendIds],
  );

  const selectedProvider = useMemo(
    () => configuredProviders.find((b) => b.id === selectedProviderId) ?? configuredProviders[0],
    [configuredProviders, selectedProviderId],
  );

  const loadUsage = useCallback(async (days: number) => {
    const res = await window.agyDesktop.stats.tokenUsage(days).catch(() => null);
    setUsageStats(res);
  }, []);

  useEffect(() => {
    void refreshAuthProfiles();
    void refreshQuotaStatus();
    void loadUsage(usageDays);
    void window.agyDesktop.auth
      .probeSystemKeychain()
      .then((res) => setKeychainProbe(res))
      .catch(() => setKeychainProbe(null));
  }, [refreshAuthProfiles, refreshQuotaStatus, loadUsage, usageDays]);

  useEffect(() => {
    setOauthUrl(authStatus?.pendingAuthUrl ?? null);
  }, [authStatus?.pendingAuthUrl]);

  // While an OAuth flow is waiting on browser callback, poll auth status every 2s so
  // localhost auto-callback completion immediately updates the UI & top quota pill without manual reload.
  useEffect(() => {
    if (!oauthUrl) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void window.agyDesktop.auth
        .getStatus()
        .then(async (latest) => {
          if (cancelled) return;
          if (latest.authenticated && !latest.loginInProgress) {
            window.clearInterval(timer);
            setOauthUrl(null);
            setOauthCode("");
            await Promise.all([
              refreshAuthAndBinary(),
              refreshAuthProfiles(),
              refreshQuotaStatus(),
            ]);
            void window.agyDesktop.auth
              .fetchOfficialQuota({ force: true })
              .then(() => refreshQuotaStatus())
              .catch(() => {});
            showToast(t("authSignedIn"), "success");
          }
        })
        .catch(() => {});
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [oauthUrl, refreshAuthAndBinary, refreshAuthProfiles, refreshQuotaStatus, showToast, t]);

  useEffect(() => {
    setVertexProject(authStatus?.vertexProject ?? "");
    setVertexLocation(authStatus?.vertexLocation ?? "us-central1");
    setVertexCreds(authStatus?.vertexCredentialsPath ?? "");
  }, [authStatus?.vertexProject, authStatus?.vertexLocation, authStatus?.vertexCredentialsPath]);

  const [orchPopoverRole, setOrchPopoverRole] = useState<"planner" | "executor" | null>(null);
  const [orchCustomModelDraft, setOrchCustomModelDraft] = useState("");
  const [orchSyncingBackend, setOrchSyncingBackend] = useState(false);
  const orchSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (backends.length === 0) {
      void loadBackends();
    }
  }, [backends.length, loadBackends]);
  const oauthCardRef = useRef<HTMLElement>(null);
  const oauthInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!oauthUrl) return;
    const raf = window.requestAnimationFrame(() => {
      oauthCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      oauthInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [oauthUrl]);

  useEffect(() => {
    if (!orchPopoverRole) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-orch-popover]")) {
        setOrchPopoverRole(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOrchPopoverRole(null);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [orchPopoverRole]);

  const backendLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of backends) {
      map[b.id] = b.label;
    }
    return map;
  }, [backends]);

  const selectableModels = useMemo(
    () =>
      buildSelectableModelCatalog(
        models,
        config.orchestratorSettings,
        null,
        config.cachedCliModelLabels,
        { backendLabels },
      ),
    [models, config.orchestratorSettings, config.cachedCliModelLabels, backendLabels],
  );

  const standardModels = useMemo(() => models.filter((m) => !isAnyOrchestratorModel(m)), [models]);

  const enabledBackends = useMemo(() => backends.filter((b) => b.enabled !== false), [backends]);

  const resolvedBackendModelsMap = useMemo(() => {
    const map: Record<string, typeof models> = {};
    for (const b of backends) {
      map[b.id] = resolveBackendModelCatalog({
        backendId: b.id,
        backendKind: b.kind,
        agyModels: models,
        cachedBackendModels: backendModels,
        customModels: b.customModels,
        learnedOptions: config.learnedBackendModelOptions?.[b.id],
      });
    }
    return map;
  }, [backends, models, backendModels, config.learnedBackendModelOptions]);

  const effectivePair = useMemo(
    () =>
      resolveEffectiveOrchestratorPair({
        settings: config.orchestratorSettings,
        models,
        cliLabels: config.cachedCliModelLabels,
        backendLabels,
        backendModels: resolvedBackendModelsMap,
      }),
    [
      config.orchestratorSettings,
      models,
      config.cachedCliModelLabels,
      backendLabels,
      resolvedBackendModelsMap,
    ],
  );

  const selectedModelObj =
    selectableModels.find((m) => m.id === (config.defaultModelId ?? selectableModels[0]?.id)) ??
    selectableModels[0] ??
    null;

  const handleSelectOrchBackend = async (
    role: "planner" | "executor",
    backendId: string | null,
  ) => {
    const normalized = backendId?.trim() || null;
    const isSwitchingToNonAgy = Boolean(normalized && normalized !== "antigravity");
    const nextSettings =
      role === "planner"
        ? {
            ...config.orchestratorSettings,
            plannerBackendId: normalized,
            ...(isSwitchingToNonAgy ? { plannerModelId: null, plannerThoughtLevel: null } : {}),
          }
        : {
            ...config.orchestratorSettings,
            executorBackendId: normalized,
            ...(isSwitchingToNonAgy ? { executorModelId: null, executorThoughtLevel: null } : {}),
          };
    setOrchCustomModelDraft("");
    await updateConfig({ orchestratorSettings: nextSettings });
    showToast(t("orchestratorSavedToast"), "success");
  };

  const handleSelectOrchRole = async (
    role: "planner" | "executor",
    modelId: string,
    thoughtLevel?: string | null,
  ) => {
    const normalizedModel = modelId.trim();
    const targetModel = normalizedModel
      ? standardModels.find((m) => m.id === normalizedModel)
      : undefined;
    const supported = targetModel
      ? getSupportedEffortsForModel(targetModel, config.cachedCliModelLabels)
      : [];
    const currentThought =
      role === "planner"
        ? (config.orchestratorSettings.plannerThoughtLevel ?? effectivePair?.planner.thoughtLevel)
        : (config.orchestratorSettings.executorThoughtLevel ??
          effectivePair?.executor.thoughtLevel);
    const fallbackDefault = role === "planner" ? "high" : "medium";
    const resolvedThought = thoughtLevel
      ? thoughtLevel
      : targetModel
        ? currentThought && supported.some((e) => e.value === currentThought)
          ? currentThought
          : supported.some((e) => e.value === fallbackDefault)
            ? fallbackDefault
            : (supported[0]?.value ?? null)
        : null;

    const nextSettings =
      role === "planner"
        ? {
            ...config.orchestratorSettings,
            plannerModelId: normalizedModel || null,
            plannerThoughtLevel: normalizedModel ? resolvedThought : null,
          }
        : {
            ...config.orchestratorSettings,
            executorModelId: normalizedModel || null,
            executorThoughtLevel: normalizedModel ? resolvedThought : null,
          };
    await updateConfig({ orchestratorSettings: nextSettings });
    showToast(t("orchestratorSavedToast"), "success");
  };

  const handleResetOrchDefaults = async () => {
    setOrchPopoverRole(null);
    await updateConfig({
      orchestratorSettings: {
        plannerBackendId: null,
        plannerModelId: null,
        plannerThoughtLevel: null,
        executorBackendId: null,
        executorModelId: null,
        executorThoughtLevel: null,
      },
    });
    showToast(t("orchestratorSavedToast"), "success");
  };

  const handleCopyCommand = async (cmd: string) => {
    await navigator.clipboard.writeText(cmd).catch(() => {});
    setCopiedCmd(cmd);
    showToast(t("binaryCopiedCmd"), "success");
    window.setTimeout(() => setCopiedCmd(null), 1500);
  };

  const handleCreateProfile = async () => {
    if (!newProfileName.trim()) return;
    setAuthBusy(true);
    try {
      const created = await window.agyDesktop.profiles.create({
        name: newProfileName.trim(),
        authMethod: newProfileMethod,
      });
      setNewProfileName("");
      setCreatingProfile(false);
      await refreshAuthProfiles();
      showToast(t("profileCreatedToast", { name: created.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleActivateProfile = async (profile: AuthProfile) => {
    setAuthBusy(true);
    try {
      await window.agyDesktop.profiles.activate(profile.id);
      await Promise.all([refreshAuthProfiles(), refreshAuthAndBinary(), refreshQuotaStatus()]);
      showToast(t("profileActivatedToast", { name: profile.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDeleteProfile = async (profileId: string) => {
    if (confirmDeleteProfileId !== profileId) {
      setConfirmDeleteProfileId(profileId);
      return;
    }
    setAuthBusy(true);
    try {
      await window.agyDesktop.profiles.delete(profileId);
      setConfirmDeleteProfileId(null);
      await refreshAuthProfiles();
      showToast(t("profileDeletedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCommitProfileRename = async (profile: AuthProfile) => {
    const trimmed = renameProfileDraft.trim();
    setRenamingProfileId(null);
    if (!trimmed || trimmed === profile.name) return;
    setAuthBusy(true);
    try {
      await window.agyDesktop.profiles.update({ id: profile.id, name: trimmed });
      await Promise.all([refreshAuthProfiles(), refreshAuthAndBinary()]);
      showToast(t("profileRenamedToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleStartOAuth = async (mode: "oauth-personal" | "oauth-business") => {
    setAuthBusy(true);
    try {
      const res = await window.agyDesktop.auth.startOAuthLogin(mode);
      setOauthUrl(res.authUrl);
      await Promise.all([refreshAuthAndBinary(), refreshAuthProfiles(), refreshQuotaStatus()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCancelOAuth = async () => {
    setAuthBusy(true);
    try {
      await window.agyDesktop.auth.cancelOAuthLogin();
      setOauthUrl(null);
      setOauthCode("");
      await Promise.all([refreshAuthAndBinary(), refreshAuthProfiles(), refreshQuotaStatus()]);
      showToast(t("oauthCancelledToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSubmitOAuthCode = async (overrideCode?: string) => {
    const raw = (overrideCode ?? oauthCode).trim();
    if (!raw || authBusy) return;
    setAuthBusy(true);
    try {
      const res = await window.agyDesktop.auth.submitOAuthCode(raw);
      if (res.ok) {
        setOauthUrl(null);
        setOauthCode("");
        await Promise.all([refreshAuthAndBinary(), refreshAuthProfiles(), refreshQuotaStatus()]);
        void window.agyDesktop.auth
          .fetchOfficialQuota({ force: true })
          .then(() => refreshQuotaStatus())
          .catch(() => {});
        showToast(t("authSignedIn"), "success");
      } else {
        showToast(res.error ?? t("authLoginFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("authLoginFailed"), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasteAndSubmitOAuth = async () => {
    if (authBusy) return;
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        showToast(t("oauthClipboardEmpty"), "info");
        oauthInputRef.current?.focus();
        return;
      }
      setOauthCode(text);
      await handleSubmitOAuthCode(text);
    } catch {
      oauthInputRef.current?.focus();
      showToast(t("oauthClipboardEmpty"), "info");
    }
  };

  const handleSaveApiKey = async () => {
    if (!apiKeyDraft.trim()) return;
    setAuthBusy(true);
    try {
      await window.agyDesktop.auth.saveApiKey(apiKeyDraft.trim());
      setApiKeyDraft("");
      await Promise.all([refreshAuthAndBinary(), refreshAuthProfiles(), refreshQuotaStatus()]);
      showToast(t("authKeySaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveVertex = async () => {
    if (!vertexProject.trim() || !vertexLocation.trim()) return;
    setAuthBusy(true);
    try {
      await window.agyDesktop.auth.saveVertexConfig({
        vertexProject: vertexProject.trim(),
        vertexLocation: vertexLocation.trim(),
        vertexCredentialsPath: vertexCreds.trim() || null,
      });
      await Promise.all([refreshAuthAndBinary(), refreshAuthProfiles(), refreshQuotaStatus()]);
      showToast(t("vertexSavedToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setAuthBusy(false);
    }
  };

  const maxDayTokens = Math.max(
    1,
    ...(usageStats?.byDay.map((d) => d.inputTokens + d.outputTokens + d.thinkingTokens) ?? [1]),
  );

  const versionStatus =
    binaryStatus?.versionStatus ?? (binaryStatus?.found ? "compatible" : "missing");
  const showInstallGuide = versionStatus === "missing" || versionStatus === "outdated";

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start">
      {/* Master Sidebar: Configured Provider Instances */}
      <aside className="w-full shrink-0 space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-2.5 md:sticky md:top-0 md:w-60">
        <div className="flex items-center justify-between px-1.5 pt-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Providers ({configuredProviders.length})
          </span>
          <button
            type="button"
            onClick={() => setAddProviderOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
          >
            <Plus className="h-3 w-3" />
            <span>添加</span>
          </button>
        </div>

        <div className="space-y-1">
          {configuredProviders.map((provider) => {
            const active = selectedProvider?.id === provider.id;
            const isDefault = (config.defaultBackendId ?? "antigravity") === provider.id;
            const isReady =
              provider.enabled && provider.available && provider.authState !== "auth_required";
            const statusDotClass = !provider.enabled
              ? "bg-[var(--text-muted)]"
              : !provider.available
                ? "bg-[var(--status-error)]"
                : provider.authState === "auth_required"
                  ? "bg-[var(--status-warning)]"
                  : "bg-[var(--status-success)]";
            return (
              <button
                key={provider.id}
                type="button"
                onClick={() => setSelectedProviderId(provider.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                  active
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-[10px] font-semibold text-[var(--text-primary)]"
                  style={{
                    borderColor: active ? getProviderAccentCssVar(provider.accentColor) : undefined,
                  }}
                >
                  {getProviderShortBadge(provider.kind, provider.label)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium">{provider.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                    <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
                    <span className="truncate">
                      {!provider.enabled
                        ? "已禁用"
                        : isReady
                          ? isDefault
                            ? "默认 · 就绪"
                            : "已就绪"
                          : !provider.available
                            ? "未就绪"
                            : "需鉴权"}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {detectedUnconfigured.length > 0 && (
          <div className="border-t border-[var(--border-subtle)] pt-2">
            <div className="mb-1.5 px-1.5 text-[10px] font-medium text-[var(--text-muted)]">
              本机已检测到可用 CLI
            </div>
            <div className="space-y-1">
              {detectedUnconfigured.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={activatingId === item.id}
                  onClick={async () => {
                    setActivatingId(item.id);
                    try {
                      await saveBackend({
                        id: item.id,
                        kind: item.kind,
                        label: item.label,
                        enabled: true,
                        configured: true,
                        command: item.command ?? null,
                        args: item.args,
                        env: item.env,
                        source: "builtin",
                      });
                      setSelectedProviderId(item.id);
                      showToast(`已添加 ${item.label}`, "success");
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : String(err), "error");
                    } finally {
                      setActivatingId(null);
                    }
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-dashed border-[var(--border-subtle)] px-2.5 py-1.5 text-left text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  <span className="truncate">{item.label}</span>
                  <span className="shrink-0 text-[10px] text-[var(--accent-neutral)]">
                    {activatingId === item.id ? "添加中..." : "+ 接入"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* Detail Pane */}
      <div className="min-w-0 flex-1">
        {selectedProvider && selectedProvider.id !== "antigravity" ? (
          <ProviderInstanceDetail
            status={selectedProvider}
            onRemoved={() => setSelectedProviderId("antigravity")}
            onSelectBackend={(id) => setSelectedProviderId(id)}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {/* 0. Active OAuth Code Paste Card — pinned at very top so users never miss Step 2/2 */}
            {oauthUrl && (
              <section
                ref={oauthCardRef}
                className="rounded-xl border-2 border-[var(--status-warning)]/70 bg-[var(--status-warning)]/10 p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <KeyRound className="h-4 w-4 text-[var(--status-warning)]" />
                    <span>{t("oauthStepTitle")}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void window.agyDesktop.preview.openExternal(oauthUrl)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>{t("oauthReopenBrowserBtn")}</span>
                    </button>
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void handleCancelOAuth()}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      {t("oauthCancelLogin")}
                    </button>
                  </div>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                  {t("oauthPasteHint")}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <input
                    ref={oauthInputRef}
                    type="text"
                    value={oauthCode}
                    onChange={(e) => setOauthCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && oauthCode.trim() && !authBusy) {
                        e.preventDefault();
                        void handleSubmitOAuthCode();
                      }
                    }}
                    placeholder={t("oauthCodePlaceholder")}
                    className="min-w-[220px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--status-warning)]"
                  />
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handlePasteAndSubmitOAuth()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    <span>{t("oauthPasteAndSubmitBtn")}</span>
                  </button>
                  <button
                    type="button"
                    disabled={authBusy || !oauthCode.trim()}
                    onClick={() => void handleSubmitOAuthCode()}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                  >
                    {t("submitCode")}
                  </button>
                </div>
              </section>
            )}

            {/* 1. CLI Binary Runtime & Version Guide (B4-AUTH-5) */}
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />
                  <span>{t("cliRuntimeTitle")}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                    {t("binaryVersionReq", {
                      min: binaryStatus?.minSupportedVersion ?? "1.5.1",
                      rec: binaryStatus?.recommendedVersion ?? "1.5.12",
                    })}
                  </span>
                  {versionStatus === "recommended" || versionStatus === "compatible" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2.5 py-0.5 text-[11px] text-[var(--status-success)]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>
                        v{binaryStatus?.version ?? "detected"} ·{" "}
                        {versionStatus === "recommended"
                          ? t("binaryStatusRecommended")
                          : t("binaryStatusCompatible")}
                      </span>
                    </span>
                  ) : versionStatus === "outdated" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning)]/15 px-2.5 py-0.5 text-[11px] text-[var(--status-warning)]">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>
                        v{binaryStatus?.version ?? "?"} · {t("binaryStatusOutdated")}
                      </span>
                    </span>
                  ) : (
                    <span className="rounded-full bg-[var(--status-error)]/15 px-2.5 py-0.5 text-[11px] text-[var(--status-error)]">
                      {t("binaryStatusMissing")}
                    </span>
                  )}
                </div>
              </div>

              {binaryStatus?.path && (
                <p className="selectable-content mt-2 font-mono text-[11.5px] text-[var(--text-secondary)]">
                  {t("cliResolvedFrom", { source: binaryStatus.source ?? "auto" })}:{" "}
                  {binaryStatus.path}
                </p>
              )}
              {binaryStatus?.warning && (
                <p className="mt-1.5 text-xs text-[var(--status-warning)]">
                  {binaryStatus.warning}
                </p>
              )}

              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={binaryOverride}
                  onChange={(e) => setBinaryOverride(e.target.value)}
                  placeholder={t("cliOverridePlaceholder")}
                  className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onSaveBinaryPath()}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
                >
                  {t("saveAndProbe")}
                </button>
              </div>

              {showInstallGuide && (
                <div className="mt-3 rounded-lg border border-[var(--status-warning)]/35 bg-[var(--bg-surface)] p-3 text-xs">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-medium text-[var(--text-primary)]">
                      {t("binaryInstallGuideTitle")}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void window.agyDesktop.preview.openExternal(
                          "https://antigravity.google/docs",
                        )
                      }
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--status-running)] hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>{t("binaryOpenDocs")}</span>
                    </button>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {["npm i -g @google/antigravity-cli", "agy update"].map((cmd) => (
                      <div
                        key={cmd}
                        className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-[11px]"
                      >
                        <span className="selectable-content text-[var(--text-primary)]">{cmd}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopyCommand(cmd)}
                          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {copiedCmd === cmd ? (
                            <Check className="h-3 w-3 text-[var(--status-success)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{t("binaryCopyCmd")}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* 2. Multi-Profile Instances (B4-AUTH-1) */}
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <UserCheck className="h-4 w-4 text-[var(--text-secondary)]" />
                    <span>{t("profilesTitle")}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {t("profilesSubtitle")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreatingProfile((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t("profileNewBtn")}</span>
                </button>
              </div>

              {creatingProfile && (
                <div className="mt-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3">
                  <div className="flex flex-col gap-2">
                    <input
                      type="text"
                      value={newProfileName}
                      onChange={(e) => setNewProfileName(e.target.value)}
                      placeholder={t("profileNamePlaceholder")}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {AUTH_METHODS.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setNewProfileMethod(m.id)}
                          className={`rounded-md border px-2 py-1 text-[11px] ${
                            newProfileMethod === m.id
                              ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {t(m.labelKey)}
                        </button>
                      ))}
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setCreatingProfile(false)}
                        className="rounded-md px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      >
                        {t("cancel")}
                      </button>
                      <button
                        type="button"
                        disabled={authBusy || !newProfileName.trim()}
                        onClick={() => void handleCreateProfile()}
                        className="rounded-md bg-[var(--accent-neutral)] px-3 py-1 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
                      >
                        {t("save")}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="mt-3 flex flex-col gap-2">
                {authProfiles.map((prof) => {
                  const methodMeta = AUTH_METHODS.find((m) => m.id === prof.authMethod);
                  const canDelete = !prof.isActive && authProfiles.length > 1;
                  return (
                    <div
                      key={prof.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        prof.isActive
                          ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {renamingProfileId === prof.id ? (
                            <input
                              type="text"
                              value={renameProfileDraft}
                              onChange={(e) => setRenameProfileDraft(e.target.value)}
                              onBlur={() => void handleCommitProfileRename(prof)}
                              onKeyDown={(e) => {
                                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void handleCommitProfileRename(prof);
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setRenamingProfileId(null);
                                }
                              }}
                              className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs text-[var(--text-primary)] outline-none"
                            />
                          ) : (
                            <span className="font-medium text-[var(--text-primary)]">
                              {prof.name}
                            </span>
                          )}
                          {prof.isActive && (
                            <span className="rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
                              {t("profileActiveBadge")}
                            </span>
                          )}
                          <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                            {methodMeta ? t(methodMeta.labelKey) : prof.authMethod}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                          profiles/{prof.slug}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          title={t("rename")}
                          aria-label={t("rename")}
                          disabled={authBusy}
                          onClick={() => {
                            setRenameProfileDraft(prof.name);
                            setRenamingProfileId(prof.id);
                          }}
                          className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        {!prof.isActive && (
                          <button
                            type="button"
                            disabled={authBusy}
                            onClick={() => void handleActivateProfile(prof)}
                            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            {t("profileSwitchBtn")}
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            aria-label={
                              confirmDeleteProfileId === prof.id ? t("confirmDelete") : t("delete")
                            }
                            disabled={authBusy}
                            onClick={() => void handleDeleteProfile(prof.id)}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] ${
                              confirmDeleteProfileId === prof.id
                                ? "bg-[var(--status-error)] text-[var(--status-contrast)]"
                                : "text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                            }`}
                          >
                            <Trash2 className="h-3 w-3" />
                            {confirmDeleteProfileId === prof.id && (
                              <span>{t("confirmDelete")}</span>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {keychainProbe?.available && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-running)]/35 bg-[var(--status-running)]/10 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)]">
                      {t("keychainDetectedTitle")}
                      {keychainProbe.email ? ` (${keychainProbe.email})` : ""}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {t("keychainDetectedDesc")}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={importingKeychain || authBusy}
                      onClick={async () => {
                        if (importingKeychain) return;
                        setImportingKeychain(true);
                        try {
                          const res = await window.agyDesktop.auth.importSystemKeychain();
                          if (res.ok) {
                            await Promise.all([
                              refreshAuthProfiles(),
                              refreshAuthAndBinary(),
                              refreshQuotaStatus(),
                            ]);
                            showToast(
                              res.email
                                ? t("keychainImportSuccess", { email: res.email })
                                : t("keychainImportSuccessGeneric"),
                              "success",
                            );
                          } else {
                            showToast(res.error ?? t("keychainImportFailed"), "error");
                          }
                        } catch (err) {
                          showToast(
                            err instanceof Error ? err.message : t("keychainImportFailed"),
                            "error",
                          );
                        } finally {
                          setImportingKeychain(false);
                        }
                      }}
                      className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
                    >
                      {importingKeychain ? t("keychainImporting") : t("keychainImportCurrentBtn")}
                    </button>
                    <button
                      type="button"
                      disabled={importingKeychain || authBusy}
                      onClick={async () => {
                        if (importingKeychain) return;
                        setImportingKeychain(true);
                        try {
                          const profileName = keychainProbe.email
                            ? keychainProbe.email.split("@")[0] || "Keychain"
                            : "Keychain";
                          const res = await window.agyDesktop.auth.importSystemKeychain({
                            createProfileName: profileName,
                          });
                          if (res.ok) {
                            await Promise.all([
                              refreshAuthProfiles(),
                              refreshAuthAndBinary(),
                              refreshQuotaStatus(),
                            ]);
                            showToast(
                              t("keychainImportNewSuccess", { name: profileName }),
                              "success",
                            );
                          } else {
                            showToast(res.error ?? t("keychainImportNewFailed"), "error");
                          }
                        } catch (err) {
                          showToast(
                            err instanceof Error ? err.message : t("keychainImportNewFailed"),
                            "error",
                          );
                        } finally {
                          setImportingKeychain(false);
                        }
                      }}
                      className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    >
                      {t("keychainImportNewBtn")}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* 3. Active Profile Auth (All 4 Methods) & Models (B4-AUTH-2) */}
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  {t("authModelsTitle")} · {authStatus?.activeProfileName ?? "Default"}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      closeSettings();
                      openExtensions("mcp");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <Puzzle className="h-3.5 w-3.5" />
                    <span>{t("extensions")}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRefreshModels()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                    <span>{t("refreshModelsBtn", { count: models.length })}</span>
                  </button>
                  {authStatus?.authenticated && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onLogout()}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/30 px-2.5 py-1 text-xs text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>{t("signOut")}</span>
                    </button>
                  )}
                </div>
              </div>

              <p className="selectable-content mt-1.5 font-mono text-[11px] text-[var(--text-muted)]">
                {t("isolatedProfile")}: {authStatus?.profileDir ?? "default"}
              </p>

              {/* Default Model & Thought Level */}
              {selectableModels.length > 0 && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                    <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
                      {t("defaultModelLabelSetting")}
                    </div>
                    <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
                      {selectableModels.map((m) => {
                        const isCustomOrch = isCustomOrchestratorModel(m);
                        const isCloudOrch = isCloudOrchestratorModel(m);
                        const isSelected =
                          (config.defaultModelId ?? selectableModels[0]?.id) === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() =>
                              void updateConfig({
                                defaultModelId: m.id,
                                ...(isCustomOrch || isCloudOrch
                                  ? { defaultThoughtLevel: null }
                                  : {}),
                              })
                            }
                            className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs ${
                              isSelected
                                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                            }`}
                          >
                            <span className="truncate">{m.name}</span>
                            {isCustomOrch ? (
                              <span className="shrink-0 rounded bg-[var(--accent-neutral)]/15 px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--accent-neutral)]">
                                {t("orchestratorCustomBadge")}
                              </span>
                            ) : (
                              isCloudOrch && (
                                <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)]">
                                  {t("cloudOrchestratorBadge")}
                                </span>
                              )
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {selectedModelObj && isCustomOrchestratorModel(selectedModelObj) ? (
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-primary)]">
                        <Workflow className="h-3.5 w-3.5 text-[var(--accent-neutral)]" />
                        <span>{t("orchestratorCustomBadge")}</span>
                      </div>
                      {effectivePair && (
                        <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                          <span className="font-medium text-[var(--text-primary)]">
                            {effectivePair.planner.label}
                          </span>{" "}
                          →{" "}
                          <span className="font-medium text-[var(--text-primary)]">
                            {effectivePair.executor.label}
                          </span>
                        </p>
                      )}
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                        {t("orchestratorSettingsSubtitle")}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            orchSectionRef.current?.scrollIntoView({
                              behavior: "smooth",
                              block: "nearest",
                            })
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-neutral)] hover:underline"
                        >
                          <span>{t("configureOrchestratorModels")} →</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openSettings("subagents")}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:underline"
                        >
                          <span>{t("configureLocalSubagents")} →</span>
                        </button>
                      </div>
                    </div>
                  ) : selectedModelObj && isCloudOrchestratorModel(selectedModelObj) ? (
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                        {t("cloudOrchestratorBadge")}
                      </div>
                      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                        {t("cloudOrchestratorHint")}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        {standardModels.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              void updateConfig({
                                defaultModelId: CUSTOM_ORCHESTRATOR_MODEL_ID,
                                defaultThoughtLevel: null,
                              })
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-neutral)] hover:underline"
                          >
                            <span>{t("orchestratorSwitchToCustom")} →</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openSettings("subagents")}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:underline"
                        >
                          <span>{t("configureLocalSubagents")} →</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    selectedModelObj &&
                    selectedModelObj.thoughtLevels.length > 0 && (
                      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                        <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
                          {t("defaultThoughtLabelSetting")}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedModelObj.thoughtLevels.map((lvl) => (
                            <button
                              key={lvl.value}
                              type="button"
                              onClick={() => void updateConfig({ defaultThoughtLevel: lvl.value })}
                              className={`rounded-md border px-2.5 py-1 text-xs ${
                                config.defaultThoughtLevel === lvl.value
                                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                  : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                              }`}
                            >
                              {lvl.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}

              {/* Official-style 2-row Orchestrator Settings (Planner & Executor Models) */}
              {effectivePair && (
                <div
                  ref={orchSectionRef}
                  className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                        <Workflow className="h-3.5 w-3.5 text-[var(--accent-neutral)]" />
                        <span>{t("orchestratorSettingsTitle")}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                        {t("orchestratorSettingsSubtitle")}
                      </p>
                    </div>
                    {(effectivePair.hasCustomPlanner || effectivePair.hasCustomExecutor) && (
                      <button
                        type="button"
                        onClick={() => void handleResetOrchDefaults()}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{t("orchestratorResetDefault")}</span>
                      </button>
                    )}
                  </div>

                  <div className="mt-2.5 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                    {(
                      [
                        {
                          role: "planner" as const,
                          titleKey: "orchestratorModelRowTitle",
                          descKey: "orchestratorModelRowDesc",
                          info: effectivePair.planner,
                        },
                        {
                          role: "executor" as const,
                          titleKey: "executorModelRowTitle",
                          descKey: "executorModelRowDesc",
                          info: effectivePair.executor,
                        },
                      ] as const
                    ).map((row) => {
                      const activeRoleModel =
                        standardModels.find((m) => m.id === row.info.modelId) ??
                        standardModels[0] ??
                        null;
                      const supportedEfforts = activeRoleModel
                        ? getSupportedEffortsForModel(activeRoleModel, config.cachedCliModelLabels)
                        : [];
                      const isOpen = orchPopoverRole === row.role;
                      const roleBackendId = row.info.backendId ?? null;
                      const isNonAgyBackend = Boolean(
                        roleBackendId && roleBackendId !== "antigravity",
                      );
                      const roleBackendLabel = roleBackendId
                        ? (backendLabels[roleBackendId] ?? roleBackendId)
                        : null;
                      return (
                        <div
                          key={row.role}
                          className="flex flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 flex-1 pr-2">
                            <div className="text-xs font-medium text-[var(--text-primary)]">
                              {t(row.titleKey)}
                            </div>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                              {t(row.descKey)}
                            </p>
                          </div>

                          <div
                            className="relative shrink-0 self-start sm:self-center"
                            data-orch-popover
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setOrchCustomModelDraft(isNonAgyBackend ? row.info.modelId : "");
                                setOrchPopoverRole(isOpen ? null : row.role);
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${
                                isOpen
                                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                              }`}
                            >
                              {roleBackendLabel && (
                                <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                                  {roleBackendLabel}
                                </span>
                              )}
                              <span className="font-medium">{row.info.modelName}</span>
                              {row.info.thoughtLevel && (
                                <span className="text-[var(--text-muted)]">
                                  {formatAgyEffortLabel(row.info.thoughtLevel)}
                                </span>
                              )}
                              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                            </button>

                            {isOpen && (
                              <div
                                role="menu"
                                className="absolute right-0 top-full z-40 mt-1.5 w-76 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-2 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                              >
                                {enabledBackends.length > 0 && (
                                  <div className="mb-2 border-b border-[var(--border-subtle)] pb-2">
                                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                      运行后端 (Backend)
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      <button
                                        type="button"
                                        onClick={() => void handleSelectOrchBackend(row.role, null)}
                                        className={`rounded-full border px-2 py-0.5 text-[10.5px] transition-colors ${
                                          !roleBackendId
                                            ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                            : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                        }`}
                                      >
                                        跟随会话
                                      </button>
                                      {enabledBackends.map((b) => {
                                        const activeB = roleBackendId === b.id;
                                        return (
                                          <button
                                            key={b.id}
                                            type="button"
                                            onClick={() =>
                                              void handleSelectOrchBackend(row.role, b.id)
                                            }
                                            className={`rounded-full border px-2 py-0.5 text-[10.5px] transition-colors ${
                                              activeB
                                                ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                                : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                            }`}
                                          >
                                            {b.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                {isNonAgyBackend && roleBackendId ? (
                                  (() => {
                                    const roleModels =
                                      resolvedBackendModelsMap[roleBackendId] ?? [];
                                    const selectedNonAgyModel = roleModels.find(
                                      (m) => m.id === row.info.modelId,
                                    );
                                    const nonAgyEfforts = selectedNonAgyModel?.thoughtLevels.length
                                      ? selectedNonAgyModel.thoughtLevels
                                      : (roleModels.find((m) => m.thoughtLevels.length > 0)
                                          ?.thoughtLevels ?? []);
                                    return (
                                      <div className="space-y-2">
                                        <div className="flex items-center justify-between gap-2 px-1">
                                          <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                                            {roleBackendLabel}
                                          </span>
                                          <button
                                            type="button"
                                            disabled={orchSyncingBackend}
                                            onClick={() => {
                                              setOrchSyncingBackend(true);
                                              void refreshBackendModels(roleBackendId)
                                                .then((res) => {
                                                  if (!res.ok) {
                                                    showToast(res.error ?? "同步模型失败", "error");
                                                  } else if (res.count > 0) {
                                                    showToast(
                                                      t("backendModelsSyncedToast", {
                                                        backend: roleBackendLabel ?? roleBackendId,
                                                        count: res.count,
                                                      }),
                                                      "success",
                                                    );
                                                  } else {
                                                    showToast(
                                                      t("backendModelsPresetToast", {
                                                        backend: roleBackendLabel ?? roleBackendId,
                                                      }),
                                                      "info",
                                                    );
                                                  }
                                                })
                                                .finally(() => setOrchSyncingBackend(false));
                                            }}
                                            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                                          >
                                            <RefreshCw
                                              className={`h-3 w-3 ${orchSyncingBackend ? "animate-spin" : ""}`}
                                            />
                                            <span>
                                              {orchSyncingBackend
                                                ? t("syncingBackendModels")
                                                : t("syncBackendModels")}
                                            </span>
                                          </button>
                                        </div>
                                        <div className="max-h-40 space-y-0.5 overflow-y-auto">
                                          <button
                                            type="button"
                                            role="menuitem"
                                            onClick={() => {
                                              void handleSelectOrchRole(row.role, "", null);
                                              setOrchPopoverRole(null);
                                            }}
                                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                              !row.info.modelId
                                                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                            }`}
                                          >
                                            <span>使用后端默认模型 (Default)</span>
                                            {!row.info.modelId && (
                                              <Check className="h-3.5 w-3.5 shrink-0" />
                                            )}
                                          </button>
                                          {roleModels.map((m) => {
                                            const picked = m.id === row.info.modelId;
                                            return (
                                              <button
                                                key={m.id}
                                                type="button"
                                                role="menuitem"
                                                onClick={() => {
                                                  const defaultEff =
                                                    m.thoughtLevels.length > 0
                                                      ? (m.thoughtLevels.find(
                                                          (e) =>
                                                            e.value ===
                                                            (row.role === "planner"
                                                              ? "high"
                                                              : "medium"),
                                                        )?.value ??
                                                        m.thoughtLevels[0]?.value ??
                                                        null)
                                                      : null;
                                                  void handleSelectOrchRole(
                                                    row.role,
                                                    m.id,
                                                    defaultEff,
                                                  );
                                                }}
                                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                                  picked
                                                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                                }`}
                                              >
                                                <span className="truncate">{m.name}</span>
                                                {picked && (
                                                  <Check className="h-3.5 w-3.5 shrink-0" />
                                                )}
                                              </button>
                                            );
                                          })}
                                        </div>
                                        {nonAgyEfforts.length > 0 && (
                                          <div className="border-t border-[var(--border-subtle)] pt-2">
                                            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                              {t("reasoningLevel")}
                                            </div>
                                            <div className="flex flex-wrap gap-1">
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  void handleSelectOrchRole(
                                                    row.role,
                                                    row.info.modelId,
                                                    null,
                                                  );
                                                }}
                                                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                                  !row.info.thoughtLevel
                                                    ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                                }`}
                                              >
                                                {t("defaultEffortLabel")}
                                              </button>
                                              {nonAgyEfforts.map((eff) => {
                                                const effSelected =
                                                  row.info.thoughtLevel === eff.value;
                                                return (
                                                  <button
                                                    key={eff.value}
                                                    type="button"
                                                    onClick={() => {
                                                      void handleSelectOrchRole(
                                                        row.role,
                                                        row.info.modelId,
                                                        eff.value,
                                                      );
                                                      setOrchPopoverRole(null);
                                                    }}
                                                    className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                                      effSelected
                                                        ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                                        : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                                    }`}
                                                  >
                                                    {eff.label}
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        )}
                                        <div className="flex items-center gap-1.5 border-t border-[var(--border-subtle)] px-1 pt-2">
                                          <input
                                            type="text"
                                            value={orchCustomModelDraft}
                                            onChange={(ev) =>
                                              setOrchCustomModelDraft(ev.target.value)
                                            }
                                            onKeyDown={(ev) => {
                                              if (ev.key === "Enter") {
                                                ev.preventDefault();
                                                void handleSelectOrchRole(
                                                  row.role,
                                                  orchCustomModelDraft,
                                                  null,
                                                );
                                                setOrchPopoverRole(null);
                                              }
                                            }}
                                            placeholder="可选模型 ID（如 gpt-5.4 / claude-opus-4-6）"
                                            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
                                          />
                                          <button
                                            type="button"
                                            onClick={() => {
                                              void handleSelectOrchRole(
                                                row.role,
                                                orchCustomModelDraft,
                                                null,
                                              );
                                              setOrchPopoverRole(null);
                                            }}
                                            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                                          >
                                            应用
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })()
                                ) : (
                                  <>
                                    <div className="max-h-48 space-y-0.5 overflow-y-auto">
                                      {standardModels.map((m) => {
                                        const picked = m.id === row.info.modelId;
                                        return (
                                          <button
                                            key={m.id}
                                            type="button"
                                            role="menuitem"
                                            onClick={() =>
                                              void handleSelectOrchRole(row.role, m.id)
                                            }
                                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                              picked
                                                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                            }`}
                                          >
                                            <span className="truncate">{m.name}</span>
                                            {picked && <Check className="h-3.5 w-3.5 shrink-0" />}
                                          </button>
                                        );
                                      })}
                                    </div>
                                    {supportedEfforts.length > 0 && activeRoleModel && (
                                      <div className="mt-2 border-t border-[var(--border-subtle)] pt-2">
                                        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                          {t("reasoningLevel")}
                                        </div>
                                        <div className="flex flex-wrap gap-1">
                                          {supportedEfforts.map((eff) => {
                                            const effSelected = row.info.thoughtLevel === eff.value;
                                            return (
                                              <button
                                                key={eff.value}
                                                type="button"
                                                onClick={() => {
                                                  void handleSelectOrchRole(
                                                    row.role,
                                                    activeRoleModel.id,
                                                    eff.value,
                                                  );
                                                  setOrchPopoverRole(null);
                                                }}
                                                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                                  effSelected
                                                    ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                                }`}
                                              >
                                                {eff.label}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {effectivePair.isSingleModelDegenerate && (
                    <p className="mt-2 rounded-lg bg-[var(--bg-hover)]/60 px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
                      {t("orchestratorSameModelHint")}
                    </p>
                  )}
                </div>
              )}

              {/* 1) Personal Google OAuth & 2) Business Workspace OAuth */}
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {t("oauthTitle")}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {t("oauthDesc")}
                  </p>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleStartOAuth("oauth-personal")}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    <span>
                      {authStatus?.method === "oauth-personal" && authStatus.hasOAuthToken
                        ? t("reSignIn")
                        : t("signInGoogle")}
                    </span>
                  </button>
                </div>

                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {t("oauthBusinessTitle")}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {t("oauthBusinessDesc")}
                  </p>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleStartOAuth("oauth-business")}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{t("signInBusiness")}</span>
                  </button>
                </div>
              </div>

              {oauthUrl && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[var(--status-warning)]/50 bg-[var(--status-warning)]/10 px-3 py-2 text-[11px] text-[var(--text-primary)]">
                  <span>{t("oauthWaitingHint")}</span>
                  <button
                    type="button"
                    onClick={() => {
                      oauthCardRef.current?.scrollIntoView({
                        behavior: "smooth",
                        block: "nearest",
                      });
                      oauthInputRef.current?.focus();
                    }}
                    className="shrink-0 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                  >
                    {t("submitCode")}
                  </button>
                </div>
              )}

              {/* 3) Gemini API Key */}
              <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>{t("apiKeyTitle")}</span>
                  {authStatus?.hasApiKey && (
                    <span className="ml-1 rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                      {t("apiKeySavedBadge")}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{t("apiKeyDesc")}</p>
                <div className="mt-2.5 flex gap-2">
                  <input
                    type="password"
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    placeholder={t("apiKeyPlaceholder")}
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                  <button
                    type="button"
                    disabled={authBusy || !apiKeyDraft.trim()}
                    onClick={() => void handleSaveApiKey()}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-40"
                  >
                    {t("saveKey")}
                  </button>
                </div>
              </div>

              {/* 4) Vertex AI / Agent Platform */}
              <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                  <Cloud className="h-3.5 w-3.5" />
                  <span>{t("vertexTitle")}</span>
                  {authStatus?.method === "agent-platform" && authStatus.authenticated && (
                    <span className="ml-1 rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                      {t("profileActiveBadge")}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{t("vertexDesc")}</p>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={vertexProject}
                    onChange={(e) => setVertexProject(e.target.value)}
                    placeholder={t("vertexProjectLabel")}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                  <input
                    type="text"
                    value={vertexLocation}
                    onChange={(e) => setVertexLocation(e.target.value)}
                    placeholder={t("vertexLocationLabel")}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                </div>
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    value={vertexCreds}
                    onChange={(e) => setVertexCreds(e.target.value)}
                    placeholder={t("vertexCredsLabel")}
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await window.agyDesktop.auth.pickCredentialsFile();
                      if (picked) setVertexCreds(picked);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>{t("vertexPickFile")}</span>
                  </button>
                  <button
                    type="button"
                    disabled={authBusy || !vertexProject.trim() || !vertexLocation.trim()}
                    onClick={() => void handleSaveVertex()}
                    className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
                  >
                    {t("vertexSaveBtn")}
                  </button>
                </div>
              </div>
            </section>

            {/* 4. Token Usage Analytics & Fail-safe Quota Panel (B4-AUTH-3) */}
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <BarChart3 className="h-4 w-4 text-[var(--text-secondary)]" />
                  <span>{t("usageQuotaTitle")}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {([7, 30] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setUsageDays(d)}
                      className={`rounded-md border px-2 py-0.5 text-[11px] ${
                        usageDays === d
                          ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {d === 7 ? t("usageDays7") : t("usageDays30")}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      void refreshQuotaStatus();
                      void loadUsage(usageDays);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{t("quotaRefresh")}</span>
                  </button>
                </div>
              </div>

              {/* Fail-safe Quota Status Card */}
              {quotaStatus && (
                <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[var(--text-primary)]">
                        {t("quotaCardTitle")}
                      </span>
                      {quotaStatus.tierName && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
                          <Sparkles className="h-2.5 w-2.5" />
                          <span>{quotaStatus.tierName}</span>
                          {quotaStatus.tierMultiple ? (
                            <span className="font-mono text-[10px] font-semibold opacity-90">
                              {quotaStatus.tierMultiple}
                            </span>
                          ) : null}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await window.agyDesktop.auth.openCliUsage();
                            showToast(
                              res.ok
                                ? t("quotaOpenCliUsageLaunched")
                                : (res.error ?? t("quotaOpenCliUsageFailed")),
                              res.ok ? "success" : "error",
                            );
                          } catch (err) {
                            showToast(
                              err instanceof Error ? err.message : t("quotaOpenCliUsageFailed"),
                              "error",
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                      >
                        <Terminal className="h-3 w-3" />
                        <span>{t("quotaOpenCliUsageBtn")}</span>
                      </button>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                          quotaStatus.state === "available"
                            ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                            : quotaStatus.state === "degraded"
                              ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                              : "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                        }`}
                      >
                        {quotaStatus.state === "available"
                          ? t("quotaAvailable")
                          : quotaStatus.state === "degraded"
                            ? t("quotaDegraded")
                            : t("quotaUnauthenticated")}
                      </span>
                    </div>
                  </div>
                  <div className="mt-1 text-[11.5px] text-[var(--text-primary)]">
                    {quotaStatus.summary} ·{" "}
                    <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                      {quotaStatus.credentialSource}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    {quotaStatus.details}
                  </p>

                  {quotaStatus.state !== "unauthenticated" && (
                    <div className="mt-3">
                      <OfficialQuotaBars
                        snapshot={quotaStatus.officialQuota}
                        loading={fetchingOfficialQuota}
                        onFetch={async () => {
                          if (fetchingOfficialQuota) return;
                          setFetchingOfficialQuota(true);
                          try {
                            const res = await window.agyDesktop.auth.fetchOfficialQuota({
                              force: true,
                            });
                            if (res.ok && res.snapshot) {
                              useAppStore.getState().applyOfficialQuotaSnapshot(res.snapshot);
                            }
                            void refreshQuotaStatus();
                            if (res.ok) {
                              if (!res.cached) showToast(t("quotaOfficialUpdatedToast"), "success");
                            } else {
                              showToast(res.error ?? t("quotaOfficialFailedToast"), "error");
                            }
                          } catch (err) {
                            showToast(
                              err instanceof Error ? err.message : t("quotaOfficialFailedToast"),
                              "error",
                            );
                          } finally {
                            setFetchingOfficialQuota(false);
                          }
                        }}
                      />
                    </div>
                  )}

                  {(quotaStatus.window5h || quotaStatus.window24h || quotaStatus.window7d) && (
                    <div className="mt-2.5 grid grid-cols-3 gap-2">
                      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t("quotaWindow5h")}
                        </div>
                        <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {(quotaStatus.window5h?.totalTokens ?? 0).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t("quotaTurnsCount", { count: quotaStatus.window5h?.turns ?? 0 })}
                        </div>
                      </div>
                      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t("quotaWindow24h")}
                        </div>
                        <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {(quotaStatus.window24h?.totalTokens ?? 0).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t("quotaTurnsCount", { count: quotaStatus.window24h?.turns ?? 0 })}
                        </div>
                      </div>
                      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t("quotaWindow7d")}
                        </div>
                        <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {(quotaStatus.window7d?.totalTokens ?? 0).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t("quotaTurnsCount", { count: quotaStatus.window7d?.turns ?? 0 })}
                        </div>
                      </div>
                    </div>
                  )}

                  {quotaStatus.rateLimitedModels && quotaStatus.rateLimitedModels.length > 0 && (
                    <div className="mt-2.5 rounded-md border border-[var(--status-warning)]/45 bg-[var(--status-warning)]/10 p-2 text-[11px]">
                      <div className="flex items-center gap-1.5 font-medium text-[var(--status-warning)]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>{t("quotaRateLimitBannerTitle")}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {quotaStatus.rateLimitedModels.map((item) => (
                          <span
                            key={item.modelId}
                            className="rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)]"
                          >
                            {item.modelId} (#{item.retryAttempt})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* KPI Cards */}
              {usageStats && (
                <>
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        {t("usageTotalTokens")}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-[var(--text-primary)]">
                        {(
                          usageStats.totalInputTokens +
                          usageStats.totalOutputTokens +
                          usageStats.totalThinkingTokens
                        ).toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        {t("usageEstimatedCost")}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-[var(--text-primary)]">
                        ${usageStats.estimatedCostUsd.toFixed(4)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        {t("usageTotalTurns")}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-[var(--text-primary)]">
                        {usageStats.totalTurns}
                      </div>
                    </div>
                  </div>

                  {usageStats.totalTurns === 0 ? (
                    <div className="mt-3 rounded-lg border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                      {t("usageEmpty")}
                    </div>
                  ) : (
                    <>
                      {/* Daily Bar Trend */}
                      <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                        <div className="mb-2 text-[11px] font-medium text-[var(--text-secondary)]">
                          {t("usageDailyTrend")}
                        </div>
                        <div className="flex h-20 items-end gap-1">
                          {usageStats.byDay.map((d) => {
                            const total = d.inputTokens + d.outputTokens + d.thinkingTokens;
                            const heightPct = Math.max(8, Math.round((total / maxDayTokens) * 100));
                            return (
                              <div
                                key={d.day}
                                title={`${d.day}: ${total.toLocaleString()} tok ($${d.estimatedCostUsd.toFixed(4)})`}
                                className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                              >
                                <div
                                  style={{ height: `${heightPct}%` }}
                                  className="w-full max-w-[18px] rounded-t bg-[var(--status-running)]/75"
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* By Model & By Project Breakdown */}
                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                          <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                            {t("usageByModel")}
                          </div>
                          <div className="flex flex-col gap-1 text-[11px]">
                            {usageStats.byModel.map((m) => (
                              <div
                                key={m.modelId}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate font-mono text-[var(--text-primary)]">
                                  {m.modelId}
                                </span>
                                <span className="shrink-0 font-mono text-[var(--text-muted)]">
                                  {(
                                    m.inputTokens +
                                    m.outputTokens +
                                    m.thinkingTokens
                                  ).toLocaleString()}{" "}
                                  · ${m.estimatedCostUsd.toFixed(3)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                          <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                            {t("usageByProject")}
                          </div>
                          <div className="flex flex-col gap-1 text-[11px]">
                            {usageStats.byProject.map((p) => (
                              <div
                                key={p.projectId ?? "__temp__"}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate text-[var(--text-primary)]">
                                  {p.projectName}
                                </span>
                                <span className="shrink-0 font-mono text-[var(--text-muted)]">
                                  {(
                                    p.inputTokens +
                                    p.outputTokens +
                                    p.thinkingTokens
                                  ).toLocaleString()}{" "}
                                  · ${p.estimatedCostUsd.toFixed(3)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </div>

      <AddProviderInstanceDialog
        open={addProviderOpen}
        onClose={() => setAddProviderOpen(false)}
        onCreated={(newId) => setSelectedProviderId(newId)}
      />
    </div>
  );
}
