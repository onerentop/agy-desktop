import type { AuthMethod, AuthProfile } from "@agy-desktop/shared";
import { Pencil, Plus, Trash2, UserCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

const AUTH_METHODS: Array<{ id: AuthMethod; labelKey: string }> = [
  { id: "oauth-personal", labelKey: "authMethodPersonal" },
  { id: "oauth-business", labelKey: "authMethodBusiness" },
  { id: "gemini-api-key", labelKey: "authMethodApiKey" },
  { id: "agent-platform", labelKey: "authMethodVertex" },
];

export function AuthProfilesCard({
  authBusy,
  setAuthBusy,
}: {
  authBusy: boolean;
  setAuthBusy: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const authProfiles = useAppStore((s) => s.authProfiles);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const refreshAuthProfiles = useAppStore((s) => s.refreshAuthProfiles);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const showToast = useAppStore((s) => s.showToast);

  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileMethod, setNewProfileMethod] = useState<AuthMethod>("oauth-personal");
  const [confirmDeleteProfileId, setConfirmDeleteProfileId] = useState<string | null>(null);
  const [renamingProfileId, setRenamingProfileId] = useState<string | null>(null);
  const [renameProfileDraft, setRenameProfileDraft] = useState("");
  const [keychainProbe, setKeychainProbe] = useState<{
    available: boolean;
    email: string | null;
    expired: boolean;
  } | null>(null);
  const [importingKeychain, setImportingKeychain] = useState(false);

  useEffect(() => {
    void window.agyDesktop.auth
      .probeSystemKeychain()
      .then((res) => setKeychainProbe(res))
      .catch(() => setKeychainProbe(null));
  }, []);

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

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <UserCheck className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{t("profilesTitle")}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{t("profilesSubtitle")}</p>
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
                    {confirmDeleteProfileId === prof.id && <span>{t("confirmDelete")}</span>}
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
                    showToast(t("keychainImportNewSuccess", { name: profileName }), "success");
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
  );
}
