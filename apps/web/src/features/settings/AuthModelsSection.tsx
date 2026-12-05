import { type AgentBackendStatus, isConfiguredProviderInstance } from "@agy-desktop/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { ActiveProfileAuthSection } from "./auth/ActiveProfileAuthSection.tsx";
import { AuthProfilesCard } from "./auth/AuthProfilesCard.tsx";
import { CliRuntimeCard } from "./auth/CliRuntimeCard.tsx";
import { OAuthCodePasteCard } from "./auth/OAuthCodePasteCard.tsx";
import { ProviderSidebar } from "./auth/ProviderSidebar.tsx";
import { UsageQuotaSection } from "./auth/UsageQuotaSection.tsx";
import { AddProviderInstanceDialog } from "./providers/AddProviderInstanceDialog.tsx";
import { ProviderInstanceDetail } from "./providers/ProviderInstanceDetail.tsx";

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

  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const refreshAuthProfiles = useAppStore((s) => s.refreshAuthProfiles);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const showToast = useAppStore((s) => s.showToast);

  const [oauthUrl, setOauthUrl] = useState<string | null>(authStatus?.pendingAuthUrl ?? null);
  const [oauthCode, setOauthCode] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState<string>("antigravity");
  const [addProviderOpen, setAddProviderOpen] = useState(false);

  const oauthCardRef = useRef<HTMLElement>(null);
  const oauthInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadBackends();
  }, [loadBackends]);

  useEffect(() => {
    void refreshAuthProfiles();
    void refreshQuotaStatus();
  }, [refreshAuthProfiles, refreshQuotaStatus]);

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
    if (!oauthUrl) return;
    const raf = window.requestAnimationFrame(() => {
      oauthCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      oauthInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [oauthUrl]);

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

  const handleFocusOAuthCard = () => {
    oauthCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    oauthInputRef.current?.focus();
  };

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start">
      <ProviderSidebar
        configuredProviders={configuredProviders}
        detectedUnconfigured={detectedUnconfigured}
        selectedProviderId={selectedProvider?.id}
        defaultBackendId={config.defaultBackendId ?? "antigravity"}
        onSelectProvider={setSelectedProviderId}
        onOpenAddProvider={() => setAddProviderOpen(true)}
      />

      <div className="min-w-0 flex-1">
        {selectedProvider && selectedProvider.id !== "antigravity" ? (
          <ProviderInstanceDetail
            status={selectedProvider}
            onRemoved={() => setSelectedProviderId("antigravity")}
            onSelectBackend={(id) => setSelectedProviderId(id)}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {oauthUrl && (
              <OAuthCodePasteCard
                oauthUrl={oauthUrl}
                oauthCode={oauthCode}
                authBusy={authBusy}
                cardRef={oauthCardRef}
                inputRef={oauthInputRef}
                onChangeCode={setOauthCode}
                onCancel={handleCancelOAuth}
                onPasteAndSubmit={handlePasteAndSubmitOAuth}
                onSubmit={handleSubmitOAuthCode}
              />
            )}

            <CliRuntimeCard
              binaryOverride={binaryOverride}
              setBinaryOverride={setBinaryOverride}
              busy={busy}
              onSaveBinaryPath={onSaveBinaryPath}
            />

            <AuthProfilesCard authBusy={authBusy} setAuthBusy={setAuthBusy} />

            <ActiveProfileAuthSection
              busy={busy}
              authBusy={authBusy}
              setAuthBusy={setAuthBusy}
              oauthUrl={oauthUrl}
              onStartOAuth={handleStartOAuth}
              onFocusOAuthCard={handleFocusOAuthCard}
              onRefreshModels={onRefreshModels}
              onLogout={onLogout}
            />

            <UsageQuotaSection />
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
