import type {
  McpOAuthStatus,
  McpScope,
  McpServer,
  McpServerPolicyOverride,
  McpServerSecurityStatus,
  McpTestResult,
  McpTransport,
} from "@agy-desktop/shared";
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Pencil,
  Plug,
  Plus,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

function parseKeyValueLines(raw: string, separator: "=" | ":"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(separator);
    if (idx <= 0) continue;
    const k = trimmed.slice(0, idx).trim();
    const v = trimmed.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function formatKeyValueLines(map: Record<string, string>, separator: "=" | ":"): string {
  return Object.entries(map)
    .map(([k, v]) => `${k}${separator === ":" ? ": " : "="}${v}`)
    .join("\n");
}

export function McpTab({ activeProjectId }: { activeProjectId: string | null }) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const mcpServers = useAppStore((s) => s.mcpServers);
  const allProjects = useAppStore((s) => s.allProjects);
  const mcpServerPolicies = useAppStore((s) => s.config.mcpServerPolicies);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const showToast = useAppStore((s) => s.showToast);

  const [scopeFilter, setScopeFilter] = useState<"all" | "global" | "project">("all");
  const [editing, setEditing] = useState<McpServer | "new" | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [busyMcpId, setBusyMcpId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({});
  const [securityByServer, setSecurityByServer] = useState<Record<string, McpServerSecurityStatus>>(
    {},
  );
  const [oauthByServer, setOauthByServer] = useState<Record<string, McpOAuthStatus>>({});

  useEffect(() => {
    if (!editing) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        setEditing(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing]);

  useEffect(() => {
    void mcpServers.length;
    void window.agyDesktop.mcp
      .getSecurityStatus()
      .then((res) => setSecurityByServer(res))
      .catch(() => {});

    const getOAuthStatus = window.agyDesktop.mcp.getOAuthStatus;
    if (!getOAuthStatus) return;
    let cancelled = false;
    const remoteServers = mcpServers.filter((srv) => srv.transport !== "stdio");
    if (remoteServers.length === 0) return;
    void Promise.all(
      remoteServers.map(async (srv) => {
        const st = await getOAuthStatus(srv.id).catch(() => null);
        return st ? ([srv.id, st] as const) : null;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const next: Record<string, McpOAuthStatus> = {};
      for (const pair of pairs) {
        if (pair) next[pair[0]] = pair[1];
      }
      setOauthByServer(next);
    });
    return () => {
      cancelled = true;
    };
  }, [mcpServers]);

  // Form fields
  const [name, setName] = useState("");
  const [scope, setScope] = useState<McpScope>("global");
  const [transport, setTransport] = useState<McpTransport>("stdio");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [envText, setEnvText] = useState("");
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState("");

  const openEditor = (target: McpServer | "new") => {
    setEditing(target);
    if (target === "new") {
      setName("");
      setScope(activeProjectId ? "project" : "global");
      setTransport("stdio");
      setCommand("npx");
      setArgsText("");
      setEnvText("");
      setUrl("http://localhost:8080/mcp");
      setHeadersText("");
    } else {
      setName(target.name);
      setScope(target.scope);
      setTransport(target.transport);
      setCommand(target.command ?? "");
      setArgsText(target.args.join("\n"));
      setEnvText(formatKeyValueLines(target.env, "="));
      setUrl(target.url ?? "");
      setHeadersText(formatKeyValueLines(target.headers, ":"));
    }
  };

  const visibleServers = useMemo(() => {
    return mcpServers.filter((srv) => {
      if (scopeFilter === "global") return srv.scope === "global";
      if (scopeFilter === "project")
        return srv.scope === "project" && srv.projectId === activeProjectId;
      return srv.scope === "global" || !activeProjectId || srv.projectId === activeProjectId;
    });
  }, [mcpServers, scopeFilter, activeProjectId]);

  const handleSave = async () => {
    if (!name.trim()) return;
    const args = argsText
      .split(/\r?\n/)
      .flatMap((line) => {
        const matches = line.trim().match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
        return matches.map((tok) => tok.replace(/^(['"])(.*)\1$/, "$2"));
      })
      .filter(Boolean);
    const env = parseKeyValueLines(envText, "=");
    const headers = parseKeyValueLines(headersText, ":");
    const projectId =
      scope === "project"
        ? editing && editing !== "new" && editing.scope === "project" && editing.projectId
          ? editing.projectId
          : activeProjectId
        : null;

    try {
      if (editing === "new") {
        await window.agyDesktop.mcp.create({
          name: name.trim(),
          scope,
          projectId,
          transport,
          command: transport === "stdio" ? command.trim() : null,
          args: transport === "stdio" ? args : [],
          env: transport === "stdio" ? env : {},
          url: transport !== "stdio" ? url.trim() : null,
          headers: transport !== "stdio" ? headers : {},
          enabled: true,
        });
      } else if (editing) {
        await window.agyDesktop.mcp.update({
          id: editing.id,
          name: name.trim(),
          scope,
          projectId,
          transport,
          command: transport === "stdio" ? command.trim() : null,
          args: transport === "stdio" ? args : [],
          env: transport === "stdio" ? env : {},
          url: transport !== "stdio" ? url.trim() : null,
          headers: transport !== "stdio" ? headers : {},
        });
      }
      setEditing(null);
      await refreshExtensions();
      showToast(t("mcpSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleTest = async (srv: McpServer) => {
    if (testingId) return;
    setTestingId(srv.id);
    try {
      const res = await window.agyDesktop.mcp.test(srv.id);
      setTestResults((prev) => ({ ...prev, [srv.id]: res }));
      const sec = await window.agyDesktop.mcp.getSecurityStatus().catch(() => null);
      if (sec) setSecurityByServer(sec);
      showToast(
        res.rugPullDrift?.hasDrift
          ? t("mcpRugPullToast", { name: srv.name })
          : res.ok
            ? t("mcpTestPassed", { ms: res.latencyMs, msg: res.message })
            : t("mcpTestFailed", { ms: res.latencyMs, msg: res.message }),
        res.rugPullDrift?.hasDrift ? "error" : res.ok ? "success" : "error",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setTestingId(null);
    }
  };

  const handleTrustBaseline = async (serverId: string) => {
    if (busyMcpId) return;
    setBusyMcpId(`trust:${serverId}`);
    try {
      const updated = await window.agyDesktop.mcp.trustBaseline(serverId);
      if (updated) {
        setSecurityByServer((prev) => ({ ...prev, [serverId]: updated }));
        showToast(t("mcpBaselineTrustedToast"), "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyMcpId(null);
    }
  };

  const handleStartOAuth = async (srv: McpServer) => {
    if (busyMcpId || !window.agyDesktop.mcp.startOAuth) return;
    setBusyMcpId(`oauth:${srv.id}`);
    try {
      const st = await window.agyDesktop.mcp.startOAuth(srv.id);
      setOauthByServer((prev) => ({ ...prev, [srv.id]: st }));
      showToast(
        st.authorized
          ? isZh
            ? `${srv.name} OAuth 2.1 授权成功`
            : `${srv.name} OAuth 2.1 authorized`
          : st.error || (isZh ? "OAuth 授权未完成" : "OAuth authorization incomplete"),
        st.authorized ? "success" : "error",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyMcpId(null);
    }
  };

  const handleRevokeOAuth = async (srv: McpServer) => {
    if (busyMcpId || !window.agyDesktop.mcp.revokeOAuth) return;
    setBusyMcpId(`oauth-revoke:${srv.id}`);
    try {
      await window.agyDesktop.mcp.revokeOAuth(srv.id);
      setOauthByServer((prev) => ({
        ...prev,
        [srv.id]: {
          serverId: srv.id,
          authorized: false,
          expiresAt: null,
          scope: null,
          authorizationServer: prev[srv.id]?.authorizationServer ?? null,
          tokenEndpoint: prev[srv.id]?.tokenEndpoint ?? null,
        },
      }));
      showToast(
        isZh ? `已撤销 ${srv.name} 的 OAuth 授权` : `Revoked OAuth for ${srv.name}`,
        "info",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyMcpId(null);
    }
  };

  const handleToggleSampling = async (srv: McpServer, allowSampling: boolean) => {
    const current = useAppStore.getState().config.mcpServerPolicies ?? {};
    const prevPolicy = current[srv.id];
    const nextPolicy: McpServerPolicyOverride = {
      allowSampling,
      samplingMaxTokens: prevPolicy?.samplingMaxTokens ?? 1024,
      ...(prevPolicy?.oauthClientId ? { oauthClientId: prevPolicy.oauthClientId } : {}),
      ...(prevPolicy?.oauthScopes ? { oauthScopes: prevPolicy.oauthScopes } : {}),
    };
    await updateConfig({
      mcpServerPolicies: {
        ...current,
        [srv.id]: nextPolicy,
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
          {(["all", "global", "project"] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => setScopeFilter(sc)}
              className={`rounded-md px-2.5 py-1 ${
                scopeFilter === sc
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              {sc === "all"
                ? t("scopeAll")
                : sc === "global"
                  ? t("scopeGlobal")
                  : t("scopeProject")}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => openEditor("new")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t("mcpAddServer")}</span>
        </button>
      </div>

      {editing && (
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {editing === "new" ? t("mcpAddServer") : t("mcpEditServer")}
            </span>
            <button
              type="button"
              aria-label={t("close")}
              onClick={() => setEditing(null)}
              className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("mcpName")}</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="filesystem"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>

            <div className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("mcpScope")}</span>
              <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                {(["global", "project"] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    disabled={sc === "project" && !activeProjectId}
                    onClick={() => setScope(sc)}
                    className={`flex-1 rounded-md py-1 text-xs disabled:opacity-40 ${
                      scope === sc
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {sc === "global" ? t("scopeGlobal") : t("scopeProject")}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("mcpTransport")}</span>
              <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                {(["stdio", "http", "sse"] as const).map((tr) => (
                  <button
                    key={tr}
                    type="button"
                    onClick={() => setTransport(tr)}
                    className={`flex-1 rounded-md py-1 font-mono text-[11px] uppercase ${
                      transport === tr
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {tr}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {transport === "stdio" ? (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs sm:col-span-2">
                <span className="text-[var(--text-secondary)]">{t("mcpCommand")}</span>
                <input
                  type="text"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="npx"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[var(--text-secondary)]">{t("mcpArgs")}</span>
                <textarea
                  rows={3}
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                  placeholder="-y @modelcontextprotocol/server-filesystem ."
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[var(--text-secondary)]">{t("mcpEnv")}</span>
                <textarea
                  rows={3}
                  value={envText}
                  onChange={(e) => setEnvText(e.target.value)}
                  placeholder="API_TOKEN=..."
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                />
              </label>
            </div>
          ) : (
            <div className="mt-3 flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[var(--text-secondary)]">{t("mcpUrl")}</span>
                <input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="http://localhost:8080/mcp"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[var(--text-secondary)]">{t("mcpHeaders")}</span>
                <textarea
                  rows={3}
                  value={headersText}
                  onChange={(e) => setHeadersText(e.target.value)}
                  placeholder="Authorization: Bearer ..."
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                />
              </label>
            </div>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={!name.trim()}
              onClick={() => void handleSave()}
              className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
            >
              {t("save")}
            </button>
          </div>
        </div>
      )}

      {visibleServers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
          {t("mcpEmpty")}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {visibleServers.map((srv) => {
            const projName = srv.projectId
              ? allProjects.find((p) => p.id === srv.projectId)?.name
              : null;
            const testRes = testResults[srv.id];
            const sec = securityByServer[srv.id];
            const drift = sec?.drift?.hasDrift ? sec.drift : null;
            const isRemoteTransport = srv.transport === "http" || srv.transport === "sse";
            const oauthState = oauthByServer[srv.id];
            const allowSampling = Boolean(mcpServerPolicies?.[srv.id]?.allowSampling);
            return (
              <div
                key={srv.id}
                className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Server className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                    <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {srv.name}
                    </span>
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                      {srv.transport}
                    </span>
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {srv.scope === "global" ? t("scopeGlobal") : (projName ?? t("scopeProject"))}
                    </span>
                    {isRemoteTransport && (
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          oauthState?.authorized
                            ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                            : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                        }`}
                      >
                        <KeyRound className="h-2.5 w-2.5" />
                        <span>
                          {oauthState?.authorized
                            ? isZh
                              ? "OAuth 2.1 已授权"
                              : "OAuth Authorized"
                            : isZh
                              ? "OAuth 未授权"
                              : "OAuth Unauthorized"}
                        </span>
                      </span>
                    )}
                    {drift ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[var(--status-error)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-error)]">
                        <ShieldAlert className="h-3 w-3" />
                        <span>{t("mcpRugPullBadge")}</span>
                      </span>
                    ) : sec ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[var(--status-success)]/12 px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                        <ShieldCheck className="h-3 w-3" />
                        <span>{t("mcpToolsVerifiedBadge", { count: sec.baselineCount })}</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={testingId === srv.id}
                      onClick={() => void handleTest(srv)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-50"
                    >
                      {testingId === srv.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Plug className="h-3 w-3" />
                      )}
                      <span>{testingId === srv.id ? t("mcpTesting") : t("mcpTestConn")}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditor(srv)}
                      title={t("edit")}
                      aria-label={t("edit")}
                      className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      aria-label={confirmDeleteId === srv.id ? t("confirmDelete") : t("delete")}
                      disabled={busyMcpId !== null}
                      onClick={async () => {
                        if (confirmDeleteId === srv.id) {
                          setConfirmDeleteId(null);
                          setBusyMcpId(`delete:${srv.id}`);
                          try {
                            await window.agyDesktop.mcp.delete(srv.id);
                            await refreshExtensions();
                            showToast(t("mcpDeleted"), "info");
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : String(err), "error");
                          } finally {
                            setBusyMcpId(null);
                          }
                        } else {
                          setConfirmDeleteId(srv.id);
                        }
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] disabled:opacity-40 ${
                        confirmDeleteId === srv.id
                          ? "bg-[var(--status-error)]/15 font-medium text-[var(--status-error)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {confirmDeleteId === srv.id && <span>{t("confirmDelete")}</span>}
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={srv.enabled}
                      aria-label={srv.name}
                      disabled={busyMcpId !== null}
                      onClick={async () => {
                        if (busyMcpId) return;
                        setBusyMcpId(`toggle:${srv.id}`);
                        try {
                          await window.agyDesktop.mcp.toggle(srv.id, !srv.enabled);
                          await refreshExtensions();
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : String(err), "error");
                        } finally {
                          setBusyMcpId(null);
                        }
                      }}
                      className={`relative ml-1 h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                        srv.enabled ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
                          srv.enabled
                            ? "translate-x-4 bg-[var(--accent-contrast)]"
                            : "translate-x-0 bg-[var(--bg-surface)]"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="selectable-content min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                    {srv.transport === "stdio"
                      ? `${srv.command ?? ""} ${srv.args.join(" ")}`.trim()
                      : (srv.url ?? "")}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {isRemoteTransport &&
                      window.agyDesktop.mcp.startOAuth &&
                      (oauthState?.authorized ? (
                        <button
                          type="button"
                          disabled={busyMcpId !== null}
                          onClick={() => void handleRevokeOAuth(srv)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/35 px-2 py-0.5 text-[10.5px] text-[var(--status-error)] hover:bg-[var(--status-error-soft)] disabled:opacity-40"
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>{isZh ? "撤销 OAuth" : "Revoke OAuth"}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyMcpId !== null}
                          onClick={() => void handleStartOAuth(srv)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--status-info)]/40 bg-[var(--status-info-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-info)] hover:opacity-90 disabled:opacity-40"
                        >
                          {busyMcpId === `oauth:${srv.id}` ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <KeyRound className="h-3 w-3" />
                          )}
                          <span>{isZh ? "OAuth 2.1 授权" : "Authorize OAuth"}</span>
                        </button>
                      ))}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                      <Sparkles className="h-3 w-3 text-[var(--status-info)]" />
                      <input
                        type="checkbox"
                        checked={allowSampling}
                        onChange={(e) => void handleToggleSampling(srv, e.target.checked)}
                        className="h-3 w-3 rounded accent-[var(--accent-neutral)]"
                      />
                      <span>{isZh ? "允许 Sampling" : "Allow Sampling"}</span>
                    </label>
                  </div>
                </div>

                {testRes && (
                  <div
                    className={`flex items-center gap-1.5 text-[11px] ${
                      testRes.ok ? "text-[var(--status-success)]" : "text-[var(--status-error)]"
                    }`}
                  >
                    {testRes.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {testRes.latencyMs}ms · {testRes.message}
                    </span>
                  </div>
                )}

                {drift && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3 py-2 text-[11px] text-[var(--status-error)]">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">
                        {t("mcpSchemaDriftTitle", {
                          baseline: drift.baselineHash,
                          current: drift.currentHash,
                        })}
                      </div>
                      <div className="truncate text-[10.5px] opacity-90">
                        {drift.added.length > 0 &&
                          t("mcpSchemaDriftAdded", { items: drift.added.join(", ") })}
                        {drift.modified.length > 0 &&
                          t("mcpSchemaDriftModified", { items: drift.modified.join(", ") })}
                        {drift.removed.length > 0 &&
                          t("mcpSchemaDriftRemoved", { items: drift.removed.join(", ") })}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyMcpId !== null}
                      onClick={() => void handleTrustBaseline(srv.id)}
                      className="shrink-0 rounded-md bg-[var(--status-error)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
                    >
                      {t("mcpTrustNewBaselineBtn")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
