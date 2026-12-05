import type { RemoteDirEntry, RemoteHost, RemoteHostAuthKind } from "@agy-desktop/shared";
import {
  CheckCircle2,
  FolderOpen,
  Globe,
  Laptop,
  Link2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getActiveTransportInfo,
  switchToLocalElectron,
  switchToRemoteServer,
} from "../../lib/transport/agyTransport.ts";
import { pairWithRemoteServer } from "../../lib/transport/connectionTarget.ts";
import { useAppStore } from "../../stores/appStore.ts";

export function RemoteHostsSection() {
  const { t } = useTranslation();
  const remoteHosts = useAppStore((s) => s.remoteHosts);
  const refreshRemoteHosts = useAppStore((s) => s.refreshRemoteHosts);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const showToast = useAppStore((s) => s.showToast);

  const transportInfo = getActiveTransportInfo();
  const isRemoteControlPlane = transportInfo.mode === "http";
  const currentRemoteUrl =
    transportInfo.baseUrl ||
    (typeof window !== "undefined" && window.location?.origin ? window.location.origin : "");

  const [cpServerUrl, setCpServerUrl] = useState(transportInfo.baseUrl);
  const [cpPairingCode, setCpPairingCode] = useState("");
  const [cpConnecting, setCpConnecting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("");
  const [authKind, setAuthKind] = useState<RemoteHostAuthKind>("key");
  const [identityFile, setIdentityFile] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const [probingId, setProbingId] = useState<string | null>(null);
  const [browsingHostId, setBrowsingHostId] = useState<string | null>(null);
  const [browsePath, setBrowsePath] = useState("~");
  const [browseEntries, setBrowseEntries] = useState<RemoteDirEntry[]>([]);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [bindPathByHost, setBindPathByHost] = useState<Record<string, string>>({});

  useEffect(() => {
    void refreshRemoteHosts();
  }, [refreshRemoteHosts]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setHost("");
    setPort("22");
    setUsername("");
    setAuthKind("key");
    setIdentityFile("");
    setPassword("");
  };

  const startEdit = (item: RemoteHost) => {
    setEditingId(item.id);
    setName(item.name);
    setHost(item.host);
    setPort(String(item.port));
    setUsername(item.username);
    setAuthKind(item.authKind);
    setIdentityFile(item.identityFile ?? "");
    setPassword("");
  };

  const handleSave = async () => {
    if (!name.trim() || !host.trim() || !username.trim()) return;
    setSaving(true);
    try {
      const parsedPort = Math.max(1, Math.min(65535, Number.parseInt(port, 10) || 22));
      if (editingId) {
        await window.agyDesktop.remoteHosts.update({
          id: editingId,
          name: name.trim(),
          host: host.trim(),
          port: parsedPort,
          username: username.trim(),
          authKind,
          identityFile: identityFile.trim() || null,
          ...(password.trim() ? { password: password.trim() } : {}),
        });
      } else {
        await window.agyDesktop.remoteHosts.create({
          name: name.trim(),
          host: host.trim(),
          port: parsedPort,
          username: username.trim(),
          authKind,
          identityFile: identityFile.trim() || null,
          ...(password.trim() ? { password: password.trim() } : {}),
        });
      }
      await refreshRemoteHosts();
      resetForm();
      showToast(t("sshSavedToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await window.agyDesktop.remoteHosts.delete(id);
      if (editingId === id) resetForm();
      if (browsingHostId === id) setBrowsingHostId(null);
      await refreshRemoteHosts();
      showToast(t("sshDeletedToast"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleProbe = async (id: string) => {
    setProbingId(id);
    try {
      const res = await window.agyDesktop.remoteHosts.probe(id);
      await refreshRemoteHosts();
      showToast(res.message, res.ok ? "success" : "error");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setProbingId(null);
    }
  };

  const handleBrowse = async (id: string, targetPath = "~") => {
    setBrowsingHostId(id);
    setBrowsePath(targetPath);
    setBrowseLoading(true);
    try {
      const entries = await window.agyDesktop.remoteHosts.listRemoteDirs(id, targetPath);
      setBrowseEntries(entries);
    } catch (err) {
      setBrowseEntries([]);
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBrowseLoading(false);
    }
  };

  const handleBindProject = async (item: RemoteHost) => {
    const remotePath = (bindPathByHost[item.id] ?? "").trim();
    if (!remotePath) return;
    try {
      const proj = await window.agyDesktop.remoteHosts.bindRemoteProject({
        remoteHostId: item.id,
        remotePath,
      });
      await refreshProjectsAndSessions();
      showToast(t("sshBoundToast", { name: proj.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleConnectControlPlane = async () => {
    const trimmedUrl = cpServerUrl.trim();
    const trimmedCode = cpPairingCode.trim();
    if (!trimmedUrl || !trimmedCode) return;
    setCpConnecting(true);
    try {
      const deviceName = transportInfo.isElectron ? "AGY Desktop" : "AGY Web Client";
      const paired = await pairWithRemoteServer(trimmedUrl, trimmedCode, deviceName);
      showToast(t("cpSwitchedRemoteToast", { url: paired.baseUrl }), "success");
      switchToRemoteServer(paired.baseUrl, paired.token, paired.label);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCpConnecting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Control Plane Connection Mode (Local Electron IPC vs Remote AGY Server) */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              {isRemoteControlPlane ? (
                <Globe className="h-4 w-4 text-[var(--status-info)]" />
              ) : (
                <Laptop className="h-4 w-4 text-[var(--status-success)]" />
              )}
              <span>{t("cpSectionTitle")}</span>
            </div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{t("cpSectionSubtitle")}</p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              isRemoteControlPlane
                ? "border-[var(--status-info-border)] bg-[var(--status-info-soft)] text-[var(--status-info)]"
                : "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]"
            }`}
          >
            {isRemoteControlPlane ? t("cpModeRemoteBadge") : t("cpModeLocalBadge")}
          </span>
        </div>

        <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[var(--text-secondary)]">{t("cpCurrentEndpointLabel")}</span>
            <span className="font-mono text-[11.5px] text-[var(--text-primary)]">
              {isRemoteControlPlane ? currentRemoteUrl : t("cpLocalIpcEndpoint")}
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs sm:col-span-2">
            <span className="text-[var(--text-secondary)]">{t("cpServerUrlLabel")}</span>
            <input
              type="url"
              value={cpServerUrl}
              onChange={(e) => setCpServerUrl(e.target.value)}
              placeholder="http://192.168.1.50:3890"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("cpPairingCodeLabel")}</span>
            <input
              type="text"
              inputMode="numeric"
              maxLength={12}
              value={cpPairingCode}
              onChange={(e) => setCpPairingCode(e.target.value)}
              placeholder={t("cpPairingCodePlaceholder")}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs tracking-widest text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={cpConnecting || !cpServerUrl.trim() || !cpPairingCode.trim()}
            onClick={() => void handleConnectControlPlane()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            <Globe className="h-3.5 w-3.5" />
            <span>{cpConnecting ? t("cpConnecting") : t("cpSwitchToRemoteBtn")}</span>
          </button>
          {transportInfo.isElectron && isRemoteControlPlane && (
            <button
              type="button"
              onClick={() => switchToLocalElectron()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Laptop className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("cpSwitchToLocalBtn")}</span>
            </button>
          )}
        </div>
      </div>

      <div>
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Server className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("sshTitle")}</span>
        </div>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">{t("sshSubtitle")}</p>
      </div>

      {/* Add / Edit Form */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-3 text-xs font-medium text-[var(--text-primary)]">
          {editingId ? t("sshEditTitle") : t("sshAddBtn")}
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("sshNameLabel")}</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("sshNamePlaceholder")}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("sshHostLabel")}</span>
            <input
              type="text"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="192.168.1.50"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("sshUserLabel")}</span>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="ubuntu"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("sshPortLabel")}</span>
            <input
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
        </div>

        <div className="mt-3">
          <div className="mb-1 text-xs text-[var(--text-secondary)]">{t("sshAuthKindLabel")}</div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["key", "sshAuthKey"],
                ["agent", "sshAuthAgent"],
                ["password", "sshAuthPassword"],
              ] as Array<[RemoteHostAuthKind, string]>
            ).map(([kind, labelKey]) => (
              <button
                key={kind}
                type="button"
                onClick={() => setAuthKind(kind)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                  authKind === kind
                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {t(labelKey)}
              </button>
            ))}
          </div>
        </div>

        {authKind === "key" && (
          <label className="mt-3 flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("sshIdentityFileLabel")}</span>
            <input
              type="text"
              value={identityFile}
              onChange={(e) => setIdentityFile(e.target.value)}
              placeholder="~/.ssh/id_ed25519"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
        )}

        {authKind === "password" && (
          <label className="mt-3 flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("sshPasswordLabel")}</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
        )}

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            disabled={saving || !name.trim() || !host.trim() || !username.trim()}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("save")}</span>
          </button>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {t("cancel")}
            </button>
          )}
        </div>
      </div>

      {/* Host Registry List */}
      <div className="flex flex-col gap-2.5">
        {remoteHosts.length === 0 ? (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4 text-center text-xs text-[var(--text-muted)]">
            {t("sshEmpty")}
          </div>
        ) : (
          remoteHosts.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                    <span>{item.name}</span>
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                      {item.username}@{item.host}:{item.port}
                    </span>
                    {item.lastProbeStatus === "ok" && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-success)]" />
                    )}
                    {item.lastProbeStatus === "error" && (
                      <XCircle className="h-3.5 w-3.5 text-[var(--status-error)]" />
                    )}
                  </div>
                  {item.lastProbeMessage && (
                    <div className="mt-1 truncate text-[11px] text-[var(--text-muted)]">
                      {item.lastProbeMessage}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={probingId === item.id}
                    onClick={() => void handleProbe(item.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${probingId === item.id ? "animate-spin" : ""}`}
                    />
                    <span>{probingId === item.id ? t("sshProbing") : t("sshProbeBtn")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBrowse(item.id, bindPathByHost[item.id] || "~")}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{t("sshBrowseBtn")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(item)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {t("edit", { defaultValue: "Edit" })}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.id)}
                    className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Remote Workspace Binding Bar */}
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                <input
                  type="text"
                  value={bindPathByHost[item.id] ?? ""}
                  onChange={(e) =>
                    setBindPathByHost((prev) => ({ ...prev, [item.id]: e.target.value }))
                  }
                  placeholder={t("sshBindPathPlaceholder")}
                  className="min-w-[180px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
                <button
                  type="button"
                  disabled={!(bindPathByHost[item.id] ?? "").trim()}
                  onClick={() => void handleBindProject(item)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  <Link2 className="h-3 w-3" />
                  <span>{t("sshBindProjectBtn")}</span>
                </button>
              </div>

              {/* Remote Directory Browser Drawer */}
              {browsingHostId === item.id && (
                <div className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {browsePath !== "/" && browsePath !== "~" && (
                        <button
                          type="button"
                          onClick={() => {
                            const trimmed = browsePath.replace(/\/+$/, "");
                            const lastSlash = trimmed.lastIndexOf("/");
                            const parent =
                              lastSlash <= 0
                                ? trimmed.startsWith("~")
                                  ? "~"
                                  : "/"
                                : trimmed.slice(0, lastSlash);
                            void handleBrowse(item.id, parent);
                          }}
                          className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          ..
                        </button>
                      )}
                      <span className="truncate font-mono">{browsePath}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBrowsingHostId(null)}
                      className="shrink-0 hover:text-[var(--text-primary)]"
                    >
                      {t("close")}
                    </button>
                  </div>
                  {browseLoading ? (
                    <div className="py-2 text-center text-[11px] text-[var(--text-muted)]">
                      {t("loading")}
                    </div>
                  ) : browseEntries.length === 0 ? (
                    <div className="py-2 text-center text-[11px] text-[var(--text-muted)]">
                      {t("noResults")}
                    </div>
                  ) : (
                    <div className="flex max-h-36 flex-col gap-0.5 overflow-y-auto">
                      {browseEntries
                        .filter((e) => e.isDir)
                        .map((entry) => (
                          <div
                            key={entry.path}
                            className="flex items-center justify-between rounded px-2 py-1 hover:bg-[var(--bg-hover)]"
                          >
                            <button
                              type="button"
                              onClick={() => void handleBrowse(item.id, entry.path)}
                              className="truncate text-left font-mono text-[11px] text-[var(--text-primary)]"
                            >
                              {entry.name}/
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setBindPathByHost((prev) => ({ ...prev, [item.id]: entry.path }))
                              }
                              className="shrink-0 text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              {t("sshBindPathLabel")}
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
