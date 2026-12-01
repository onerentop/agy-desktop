import {
  type AuthMethod,
  type AuthProfile,
  isCloudOrchestratorModel,
  type TokenUsageStats,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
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
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  UserCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { OfficialQuotaBars } from "../quota/OfficialQuotaBars.tsx";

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
  const binaryStatus = useAppStore((s) => s.binaryStatus);
  const authStatus = useAppStore((s) => s.authStatus);
  const authProfiles = useAppStore((s) => s.authProfiles);
  const quotaStatus = useAppStore((s) => s.quotaStatus);
  const models = useAppStore((s) => s.models);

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

  // Usage & Quota state
  const [usageDays, setUsageDays] = useState<7 | 30>(30);
  const [usageStats, setUsageStats] = useState<TokenUsageStats | null>(null);
  const [fetchingOfficialQuota, setFetchingOfficialQuota] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const loadUsage = useCallback(async (days: number) => {
    const res = await window.agyDesktop.stats.tokenUsage(days).catch(() => null);
    setUsageStats(res);
  }, []);

  useEffect(() => {
    void refreshAuthProfiles();
    void refreshQuotaStatus();
    void loadUsage(usageDays);
  }, [refreshAuthProfiles, refreshQuotaStatus, loadUsage, usageDays]);

  useEffect(() => {
    setOauthUrl(authStatus?.pendingAuthUrl ?? null);
  }, [authStatus?.pendingAuthUrl]);

  useEffect(() => {
    setVertexProject(authStatus?.vertexProject ?? "");
    setVertexLocation(authStatus?.vertexLocation ?? "us-central1");
    setVertexCreds(authStatus?.vertexCredentialsPath ?? "");
  }, [authStatus?.vertexProject, authStatus?.vertexLocation, authStatus?.vertexCredentialsPath]);

  const selectedModelObj =
    models.find((m) => m.id === (config.defaultModelId ?? models[0]?.id)) ?? models[0] ?? null;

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

  const handleSubmitOAuthCode = async () => {
    if (!oauthCode.trim()) return;
    setAuthBusy(true);
    try {
      const res = await window.agyDesktop.auth.submitOAuthCode(oauthCode.trim());
      if (res.ok) {
        setOauthUrl(null);
        setOauthCode("");
        await Promise.all([refreshAuthAndBinary(), refreshAuthProfiles(), refreshQuotaStatus()]);
        showToast(t("authSignedIn"), "success");
      } else {
        showToast(res.error ?? t("authLoginFailed"), "error");
      }
    } finally {
      setAuthBusy(false);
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
    <div className="flex flex-col gap-4">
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
            {t("cliResolvedFrom", { source: binaryStatus.source ?? "auto" })}: {binaryStatus.path}
          </p>
        )}
        {binaryStatus?.warning && (
          <p className="mt-1.5 text-xs text-[var(--status-warning)]">{binaryStatus.warning}</p>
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
                  void window.agyDesktop.preview.openExternal("https://antigravity.google/docs")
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
                            setRenamingProfileId(null);
                          }
                        }}
                        className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs text-[var(--text-primary)] outline-none"
                      />
                    ) : (
                      <span className="font-medium text-[var(--text-primary)]">{prof.name}</span>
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
                      disabled={authBusy}
                      onClick={() => void handleDeleteProfile(prof.id)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] ${
                        confirmDeleteProfileId === prof.id
                          ? "bg-[var(--status-error)] text-white"
                          : "text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                      }`}
                    >
                      <Trash2 className="h-3 w-3" />
                      {confirmDeleteProfileId === prof.id && <span>{t("confirmDelete")}</span>}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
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
        {models.length > 0 && (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
                {t("defaultModelLabelSetting")}
              </div>
              <div className="flex max-h-32 flex-col gap-1 overflow-y-auto">
                {models.map((m) => {
                  const isOrch = isCloudOrchestratorModel(m);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        void updateConfig({
                          defaultModelId: m.id,
                          ...(isOrch ? { defaultThoughtLevel: null } : {}),
                        })
                      }
                      className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs ${
                        (config.defaultModelId ?? models[0]?.id) === m.id
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className="truncate">{m.name}</span>
                      {isOrch && (
                        <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)]">
                          {t("cloudOrchestratorBadge")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedModelObj && isCloudOrchestratorModel(selectedModelObj) ? (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  {t("cloudOrchestratorBadge")}
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {t("cloudOrchestratorHint")}
                </p>
                <button
                  type="button"
                  onClick={() => openSettings("subagents")}
                  className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-neutral)] hover:underline"
                >
                  <span>{t("configureLocalSubagents")} →</span>
                </button>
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

        {/* 1) Personal Google OAuth & 2) Business Workspace OAuth */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
            <div className="text-xs font-medium text-[var(--text-primary)]">{t("oauthTitle")}</div>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{t("oauthDesc")}</p>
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
          <div className="mt-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3">
            <p className="text-[11px] text-[var(--text-secondary)]">{t("oauthPasteHint")}</p>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={oauthCode}
                onChange={(e) => setOauthCode(e.target.value)}
                placeholder={t("oauthCodePlaceholder")}
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
              />
              <button
                type="button"
                disabled={authBusy || !oauthCode.trim()}
                onClick={() => void handleSubmitOAuthCode()}
                className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
              >
                {t("submitCode")}
              </button>
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleCancelOAuth()}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                {t("oauthCancelLogin")}
              </button>
            </div>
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
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await window.agyDesktop.auth.openCliUsage();
                    showToast(
                      res.ok
                        ? t("quotaOpenCliUsageLaunched")
                        : (res.error ?? t("quotaOpenCliUsageFailed")),
                      res.ok ? "success" : "error",
                    );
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
            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{quotaStatus.details}</p>

            {quotaStatus.state !== "unauthenticated" && (
              <div className="mt-3">
                <OfficialQuotaBars
                  snapshot={quotaStatus.officialQuota}
                  loading={fetchingOfficialQuota}
                  onFetch={async () => {
                    setFetchingOfficialQuota(true);
                    try {
                      const res = await window.agyDesktop.auth.fetchOfficialQuota({ force: true });
                      if (res.ok && res.snapshot) {
                        useAppStore.getState().applyOfficialQuotaSnapshot(res.snapshot);
                      }
                      void refreshQuotaStatus();
                      if (res.ok) {
                        if (!res.cached) showToast(t("quotaOfficialUpdatedToast"), "success");
                      } else {
                        showToast(res.error ?? t("quotaOfficialFailedToast"), "error");
                      }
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
                  <div className="text-[10px] text-[var(--text-muted)]">{t("quotaWindow5h")}</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                    {(quotaStatus.window5h?.totalTokens ?? 0).toLocaleString()}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    {t("quotaTurnsCount", { count: quotaStatus.window5h?.turns ?? 0 })}
                  </div>
                </div>
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                  <div className="text-[10px] text-[var(--text-muted)]">{t("quotaWindow24h")}</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                    {(quotaStatus.window24h?.totalTokens ?? 0).toLocaleString()}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    {t("quotaTurnsCount", { count: quotaStatus.window24h?.turns ?? 0 })}
                  </div>
                </div>
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
                  <div className="text-[10px] text-[var(--text-muted)]">{t("quotaWindow7d")}</div>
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
                <div className="text-[10.5px] text-[var(--text-muted)]">{t("usageTotalTurns")}</div>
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
                        <div key={m.modelId} className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[var(--text-primary)]">
                            {m.modelId}
                          </span>
                          <span className="shrink-0 font-mono text-[var(--text-muted)]">
                            {(m.inputTokens + m.outputTokens + m.thinkingTokens).toLocaleString()} ·
                            ${m.estimatedCostUsd.toFixed(3)}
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
                            {(p.inputTokens + p.outputTokens + p.thinkingTokens).toLocaleString()} ·
                            ${p.estimatedCostUsd.toFixed(3)}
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
  );
}
