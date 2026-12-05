import {
  buildSelectableModelCatalog,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  isCustomOrchestratorModel,
  resolveBackendModelCatalog,
  resolveEffectiveOrchestratorPair,
} from "@agy-desktop/shared";
import {
  Cloud,
  FolderOpen,
  KeyRound,
  LogIn,
  LogOut,
  Puzzle,
  RefreshCw,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { OrchestratorSettingsCard } from "./OrchestratorSettingsCard.tsx";

export function ActiveProfileAuthSection({
  busy,
  authBusy,
  setAuthBusy,
  oauthUrl,
  onStartOAuth,
  onFocusOAuthCard,
  onRefreshModels,
  onLogout,
}: {
  busy: boolean;
  authBusy: boolean;
  setAuthBusy: (busy: boolean) => void;
  oauthUrl: string | null;
  onStartOAuth: (mode: "oauth-personal" | "oauth-business") => Promise<void>;
  onFocusOAuthCard: () => void;
  onRefreshModels: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const backends = useAppStore((s) => s.backends);
  const authStatus = useAppStore((s) => s.authStatus);
  const models = useAppStore((s) => s.models);
  const backendModels = useAppStore((s) => s.backendModels);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const refreshAuthProfiles = useAppStore((s) => s.refreshAuthProfiles);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const openSettings = useAppStore((s) => s.openSettings);
  const openExtensions = useAppStore((s) => s.openExtensions);
  const showToast = useAppStore((s) => s.showToast);

  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [vertexProject, setVertexProject] = useState(authStatus?.vertexProject ?? "");
  const [vertexLocation, setVertexLocation] = useState(authStatus?.vertexLocation ?? "us-central1");
  const [vertexCreds, setVertexCreds] = useState(authStatus?.vertexCredentialsPath ?? "");
  const orchSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVertexProject(authStatus?.vertexProject ?? "");
    setVertexLocation(authStatus?.vertexLocation ?? "us-central1");
    setVertexCreds(authStatus?.vertexCredentialsPath ?? "");
  }, [authStatus?.vertexProject, authStatus?.vertexLocation, authStatus?.vertexCredentialsPath]);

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

  return (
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
                const isSelected = (config.defaultModelId ?? selectableModels[0]?.id) === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      void updateConfig({
                        defaultModelId: m.id,
                        ...(isCustomOrch || isCloudOrch ? { defaultThoughtLevel: null } : {}),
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
        <OrchestratorSettingsCard
          orchSectionRef={orchSectionRef}
          effectivePair={effectivePair}
          standardModels={standardModels}
          enabledBackends={enabledBackends}
          backendLabels={backendLabels}
          resolvedBackendModelsMap={resolvedBackendModelsMap}
        />
      )}

      {/* 1) Personal Google OAuth & 2) Business Workspace OAuth */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
          <div className="text-xs font-medium text-[var(--text-primary)]">{t("oauthTitle")}</div>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{t("oauthDesc")}</p>
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void onStartOAuth("oauth-personal")}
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
            onClick={() => void onStartOAuth("oauth-business")}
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
            onClick={onFocusOAuthCard}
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
  );
}
