import type {
  CustomSubagent,
  InstalledPlugin,
  McpScope,
  McpServer,
  McpTestResult,
  McpTransport,
  PermissionMode,
  PluginCatalogEntry,
  SkillEntry,
} from "@agy-desktop/shared";
import {
  Archive,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Copy,
  Download,
  FolderInput,
  Info,
  Loader2,
  Pencil,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Save,
  Server,
  Sparkles,
  Star,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ExtensionsTab, useAppStore } from "../../stores/appStore.ts";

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

function McpTab({ activeProjectId }: { activeProjectId: string | null }) {
  const { t } = useTranslation();
  const mcpServers = useAppStore((s) => s.mcpServers);
  const allProjects = useAppStore((s) => s.allProjects);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const showToast = useAppStore((s) => s.showToast);

  const [scopeFilter, setScopeFilter] = useState<"all" | "global" | "project">("all");
  const [editing, setEditing] = useState<McpServer | "new" | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({});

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
    setTestingId(srv.id);
    try {
      const res = await window.agyDesktop.mcp.test(srv.id);
      setTestResults((prev) => ({ ...prev, [srv.id]: res }));
      showToast(
        res.ok
          ? t("mcpTestPassed", { ms: res.latencyMs, msg: res.message })
          : t("mcpTestFailed", { ms: res.latencyMs, msg: res.message }),
        res.ok ? "success" : "error",
      );
    } finally {
      setTestingId(null);
    }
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
            return (
              <div
                key={srv.id}
                className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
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
                      className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        if (confirmDeleteId === srv.id) {
                          setConfirmDeleteId(null);
                          await window.agyDesktop.mcp.delete(srv.id);
                          await refreshExtensions();
                          showToast(t("mcpDeleted"), "info");
                        } else {
                          setConfirmDeleteId(srv.id);
                        }
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] ${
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
                      onClick={async () => {
                        await window.agyDesktop.mcp.toggle(srv.id, !srv.enabled);
                        await refreshExtensions();
                      }}
                      className={`relative ml-1 h-5 w-9 shrink-0 rounded-full transition-colors ${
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

                <div className="selectable-content truncate font-mono text-[11px] text-[var(--text-muted)]">
                  {srv.transport === "stdio"
                    ? `${srv.command ?? ""} ${srv.args.join(" ")}`.trim()
                    : (srv.url ?? "")}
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
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SkillsTab({ activeProjectPath }: { activeProjectPath: string | null }) {
  const { t } = useTranslation();
  const skills = useAppStore((s) => s.skills);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const showToast = useAppStore((s) => s.showToast);

  const [selectedKey, setSelectedKey] = useState<string | null>(skills[0]?.key ?? null);
  const [editorContent, setEditorContent] = useState("");
  const [dirty, setDirty] = useState(false);

  const [creating, setCreating] = useState(false);
  const [newScope, setNewScope] = useState<"global" | "project">(
    activeProjectPath ? "project" : "global",
  );
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newBody, setNewBody] = useState("");

  const selectedSkill: SkillEntry | null =
    skills.find((s) => s.key === selectedKey) ?? skills[0] ?? null;

  const loadedSkillKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const nextKey = selectedSkill?.key ?? null;
    if (nextKey === loadedSkillKeyRef.current) return;
    loadedSkillKeyRef.current = nextKey;
    setEditorContent(selectedSkill?.content ?? "");
    setDirty(false);
  }, [selectedSkill]);

  const handleSaveSkill = async () => {
    if (!selectedSkill) return;
    try {
      await window.agyDesktop.skills.save({
        scope: selectedSkill.scope,
        projectPath: activeProjectPath,
        filePath: selectedSkill.filePath,
        relPath: selectedSkill.relPath,
        content: editorContent,
      });
      await refreshExtensions();
      setDirty(false);
      showToast(t("skillSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleCreateSkill = async () => {
    if (!newName.trim()) return;
    try {
      const created = await window.agyDesktop.skills.create({
        scope: newScope,
        projectPath: activeProjectPath,
        name: newName.trim(),
        description: newDesc.trim(),
        body: newBody,
      });
      setCreating(false);
      setNewName("");
      setNewDesc("");
      setNewBody("");
      await refreshExtensions();
      setSelectedKey(created.key);
      showToast(t("skillCreated", { name: created.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleImport = async (scope: "global" | "project") => {
    try {
      const imported = await window.agyDesktop.skills.importFolder(scope, activeProjectPath);
      if (!imported) return;
      await refreshExtensions();
      setSelectedKey(imported.key);
      showToast(t("skillImported", { name: imported.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[var(--text-secondary)]">
          {skills.length} {t("extTabSkills")}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleImport(activeProjectPath ? "project" : "global")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <FolderInput className="h-3.5 w-3.5" />
            <span>{t("skillImport")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setNewScope(activeProjectPath ? "project" : "global");
              setCreating((c) => !c);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("skillNew")}</span>
          </button>
        </div>
      </div>

      {creating && (
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("skillName")}</span>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="code-review"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("skillDesc")}</span>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Structured code review checklist"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <div className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("mcpScope")}</span>
              <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                {(["project", "global"] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    disabled={sc === "project" && !activeProjectPath}
                    onClick={() => setNewScope(sc)}
                    className={`flex-1 rounded-md py-1 text-xs disabled:opacity-40 ${
                      newScope === sc
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {sc === "project" ? t("scopeProject") : t("scopeGlobal")}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <label className="mt-3 flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("skillBody")}</span>
            <textarea
              rows={5}
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={!newName.trim()}
              onClick={() => void handleCreateSkill()}
              className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
            >
              {t("create")}
            </button>
          </div>
        </div>
      )}

      {skills.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
          {t("skillEmpty")}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="flex max-h-[520px] flex-col gap-1.5 overflow-y-auto lg:col-span-5">
            {skills.map((skill) => {
              const isSelected = selectedSkill?.key === skill.key;
              return (
                <div
                  key={skill.key}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors ${
                    isSelected
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                      : "border-[var(--border-subtle)] bg-[var(--ds-tile)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedKey(skill.key)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-xs font-semibold text-[var(--text-primary)]">
                        /skill:{skill.name}
                      </span>
                      <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                        {skill.scope === "project" ? t("scopeProject") : t("scopeGlobal")}
                      </span>
                    </div>
                    {skill.description && (
                      <div className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                        {skill.description}
                      </div>
                    )}
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={skill.enabled}
                    onClick={async () => {
                      await window.agyDesktop.skills.toggle(skill.key, !skill.enabled);
                      await refreshExtensions();
                    }}
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      skill.enabled ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
                        skill.enabled
                          ? "translate-x-4 bg-[var(--accent-contrast)]"
                          : "translate-x-0 bg-[var(--bg-surface)]"
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>

          {selectedSkill && (
            <div className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4 lg:col-span-7">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    {selectedSkill.name}
                  </div>
                  <div className="selectable-content truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                    {selectedSkill.filePath}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!dirty}
                  onClick={() => void handleSaveSkill()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{t("skillSaveFile")}</span>
                </button>
              </div>
              <textarea
                rows={18}
                value={editorContent}
                onChange={(e) => {
                  setEditorContent(e.target.value);
                  setDirty(true);
                }}
                className="selectable-content min-h-[360px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SubagentsTab() {
  const { t } = useTranslation();
  const subagents = useAppStore((s) => s.subagents);
  const models = useAppStore((s) => s.models);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const showToast = useAppStore((s) => s.showToast);

  const [editing, setEditing] = useState<CustomSubagent | "new" | null>(null);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [model, setModel] = useState("");
  const [permissionMode, setPermissionMode] = useState<string>("");

  const openEditor = (target: CustomSubagent | "new") => {
    setEditing(target);
    if (target === "new") {
      setSlug("");
      setName("");
      setDescription("");
      setSystemPrompt("");
      setModel("");
      setPermissionMode("");
    } else {
      setSlug(target.slug);
      setName(target.name);
      setDescription(target.description);
      setSystemPrompt(target.systemPrompt);
      setModel(target.model ?? "");
      setPermissionMode(target.permissionMode ?? "");
    }
  };

  const handleSave = async () => {
    if (!slug.trim() || !name.trim()) return;
    try {
      const permVal = (permissionMode || null) as PermissionMode | null;
      if (editing === "new") {
        await window.agyDesktop.subagents.create({
          slug: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          systemPrompt,
          model: model.trim() || null,
          permissionMode: permVal,
          enabled: true,
        });
      } else if (editing) {
        await window.agyDesktop.subagents.update({
          id: editing.id,
          slug: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          systemPrompt,
          model: model.trim() || null,
          permissionMode: permVal,
        });
      }
      setEditing(null);
      await refreshExtensions();
      showToast(t("subagentSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleDuplicate = async (sub: CustomSubagent) => {
    try {
      await window.agyDesktop.subagents.create({
        slug: `${sub.slug}-copy-${Date.now().toString(36).slice(-3)}`,
        name: `${sub.name} (Copy)`,
        description: sub.description,
        systemPrompt: sub.systemPrompt,
        model: sub.model,
        permissionMode: sub.permissionMode,
        enabled: sub.enabled,
      });
      await refreshExtensions();
      showToast(t("subagentDuplicated"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span className="text-xs text-[var(--text-secondary)]">
          {subagents.length} {t("extTabSubagents")}
        </span>
        <button
          type="button"
          onClick={() => openEditor("new")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t("subagentNew")}</span>
        </button>
      </div>

      {editing && (
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {editing === "new" ? t("subagentNew") : t("subagentEdit")}
            </span>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("subagentName")}</span>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (editing === "new" && !slug) {
                    setSlug(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9_-]+/g, "-")
                        .replace(/^-+|-+$/g, ""),
                    );
                  }
                }}
                placeholder="Security Auditor"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("subagentSlug")}</span>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="security-auditor"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs sm:col-span-2">
              <span className="text-[var(--text-secondary)]">{t("subagentDesc")}</span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("subagentModel")}</span>
              <input
                type="text"
                list="agy-subagent-models"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={t("subagentInherit")}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
              />
              <datalist id="agy-subagent-models">
                {models.map((m) => (
                  <option key={m.id} value={m.id} />
                ))}
              </datalist>
            </label>
            <div className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">{t("subagentPerm")}</span>
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ["", "subagentInherit"],
                    ["ask", "permAsk"],
                    ["accept-edits", "permAcceptEdits"],
                    ["auto", "permAuto"],
                    ["full-access", "permFullAccess"],
                  ] as const
                ).map(([val, key]) => (
                  <button
                    key={val || "inherit"}
                    type="button"
                    onClick={() => setPermissionMode(val)}
                    className={`rounded-md border px-2 py-1 text-[11px] ${
                      permissionMode === val
                        ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex flex-col gap-1 text-xs sm:col-span-2">
              <span className="text-[var(--text-secondary)]">{t("subagentPrompt")}</span>
              <textarea
                rows={5}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 font-mono text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={!slug.trim() || !name.trim()}
              onClick={() => void handleSave()}
              className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
            >
              {t("save")}
            </button>
          </div>
        </div>
      )}

      {subagents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
          {t("subagentEmpty")}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {subagents.map((sub) => (
            <div
              key={sub.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Bot className="h-4 w-4 text-[var(--text-secondary)]" />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {sub.name}
                  </span>
                  <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                    @agent:{sub.slug}
                  </span>
                </div>
                {sub.description && (
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">{sub.description}</p>
                )}
                {sub.systemPrompt && (
                  <p className="mt-1 line-clamp-2 font-mono text-[11px] text-[var(--text-muted)]">
                    {sub.systemPrompt}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  title={t("edit")}
                  onClick={() => openEditor(sub)}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={t("duplicate")}
                  onClick={() => void handleDuplicate(sub)}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={t("delete")}
                  onClick={async () => {
                    await window.agyDesktop.subagents.delete(sub.id);
                    await refreshExtensions();
                    showToast(t("subagentDeleted"), "info");
                  }}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sub.enabled}
                  onClick={async () => {
                    await window.agyDesktop.subagents.toggle(sub.id, !sub.enabled);
                    await refreshExtensions();
                  }}
                  className={`relative ml-1 h-5 w-9 shrink-0 rounded-full transition-colors ${
                    sub.enabled ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
                      sub.enabled
                        ? "translate-x-4 bg-[var(--accent-contrast)]"
                        : "translate-x-0 bg-[var(--bg-surface)]"
                    }`}
                  />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface PluginDetailTarget {
  pluginId: string;
  name: string;
  version: string;
  description: string;
  permissions: string[];
  installed?: InstalledPlugin;
  catalog?: PluginCatalogEntry;
}

function PluginsTab() {
  const { t } = useTranslation();
  const plugins = useAppStore((s) => s.plugins);
  const pluginCatalog = useAppStore((s) => s.pluginCatalog);
  const pluginReviewsById = useAppStore((s) => s.pluginReviewsById);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const closeExtensions = useAppStore((s) => s.closeExtensions);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const toggleFloatingWidget = useAppStore((s) => s.toggleFloatingWidget);
  const showToast = useAppStore((s) => s.showToast);

  const [subTab, setSubTab] = useState<"installed" | "catalog">("installed");
  const [busy, setBusy] = useState(false);
  const [detailTarget, setDetailTarget] = useState<PluginDetailTarget | null>(null);
  const [ratingDraft, setRatingDraft] = useState(0);
  const [notesDraft, setNotesDraft] = useState("");
  const [savingReview, setSavingReview] = useState(false);

  const installedIds = useMemo(() => new Set(plugins.map((p) => p.manifest.id)), [plugins]);

  const openDetail = (target: PluginDetailTarget) => {
    const existing = pluginReviewsById[target.pluginId];
    setDetailTarget(target);
    setRatingDraft(existing?.rating ?? 0);
    setNotesDraft(existing?.notes ?? "");
  };

  useEffect(() => {
    if (!detailTarget) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setDetailTarget(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [detailTarget]);

  const handleCreateSample = async () => {
    setBusy(true);
    try {
      await window.agyDesktop.plugins.createSample();
      await refreshExtensions();
      showToast(t("pluginSampleCreated"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setBusy(true);
    try {
      const loaded = await window.agyDesktop.plugins.importFolder();
      if (!loaded) return;
      await refreshExtensions();
      showToast(t("pluginImported", { name: loaded.manifest.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleImportArchive = async () => {
    setBusy(true);
    try {
      const loaded = await window.agyDesktop.plugins.importArchive();
      if (!loaded) return;
      await refreshExtensions();
      showToast(t("pluginImported", { name: loaded.manifest.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleInstallCatalog = async (entry: PluginCatalogEntry) => {
    setBusy(true);
    try {
      const installed = await window.agyDesktop.plugins.installCatalog(entry.id);
      await refreshExtensions();
      showToast(t("pluginCatalogInstallSuccess", { name: installed.manifest.name }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveReview = async () => {
    if (!detailTarget) return;
    setSavingReview(true);
    try {
      await window.agyDesktop.plugins.upsertReview({
        pluginId: detailTarget.pluginId,
        rating: ratingDraft,
        notes: notesDraft,
      });
      await refreshExtensions();
      showToast(t("pluginReviewSaved"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingReview(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab("installed")}
            className={`rounded-md px-2.5 py-1 ${
              subTab === "installed"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {t("pluginSubTabInstalled", { count: plugins.length })}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("catalog")}
            className={`rounded-md px-2.5 py-1 ${
              subTab === "catalog"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {t("pluginSubTabCatalog", { count: pluginCatalog.length })}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleImportArchive()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
          >
            <Archive className="h-3.5 w-3.5" />
            <span>{t("pluginImportArchive")}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleImport()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
          >
            <FolderInput className="h-3.5 w-3.5" />
            <span>{t("pluginImport")}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCreateSample()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{t("pluginCreateSample")}</span>
          </button>
        </div>
      </div>

      {subTab === "installed" ? (
        plugins.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
            {t("pluginEmpty")}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {plugins.map((plugin) => {
              const c = plugin.manifest.contributes;
              const review = pluginReviewsById[plugin.manifest.id];
              return (
                <div
                  key={plugin.manifest.id}
                  className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Puzzle className="h-4 w-4 text-[var(--text-secondary)]" />
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {plugin.manifest.name}
                        </span>
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                          v{plugin.manifest.version}
                        </span>
                        <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                          {plugin.manifest.id}
                        </span>
                        {review && review.rating > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-warning)]">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            <span>{review.rating}/5</span>
                          </span>
                        )}
                      </div>
                      {plugin.manifest.description && (
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          {plugin.manifest.description}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          openDetail({
                            pluginId: plugin.manifest.id,
                            name: plugin.manifest.name,
                            version: plugin.manifest.version,
                            description: plugin.manifest.description,
                            permissions: plugin.manifest.permissions,
                            installed: plugin,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                      >
                        <Info className="h-3 w-3" />
                        <span>{t("pluginDetailsBtn")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await window.agyDesktop.plugins.uninstall(plugin.manifest.id);
                          await refreshExtensions();
                          showToast(t("pluginUninstalled"), "info");
                        }}
                        className="rounded-lg border border-[var(--status-error)]/30 px-2.5 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                      >
                        {t("uninstall")}
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={plugin.enabled}
                        onClick={async () => {
                          await window.agyDesktop.plugins.toggle(
                            plugin.manifest.id,
                            !plugin.enabled,
                          );
                          await refreshExtensions();
                        }}
                        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                          plugin.enabled
                            ? "bg-[var(--accent-neutral)]"
                            : "bg-[var(--border-strong)]"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
                            plugin.enabled
                              ? "translate-x-4 bg-[var(--accent-contrast)]"
                              : "translate-x-0 bg-[var(--bg-surface)]"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Contribution badges */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {c.commands.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribCommands")}: {c.commands.length}
                      </span>
                    )}
                    {c.workPanelViews.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribViews")}: {c.workPanelViews.length}
                      </span>
                    )}
                    {c.themes.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribThemes")}: {c.themes.length}
                      </span>
                    )}
                    {c.mcpServers.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribMcp")}: {c.mcpServers.length}
                      </span>
                    )}
                    {c.floatingWidgets.length > 0 && (
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                        {t("pluginContribWidgets")}: {c.floatingWidgets.length}
                      </span>
                    )}
                  </div>

                  {/* Quick interactive launch actions when enabled */}
                  {plugin.enabled &&
                    (plugin.resolvedViews.length > 0 || plugin.resolvedWidgets.length > 0) && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2">
                        {plugin.resolvedViews.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => {
                              closeExtensions();
                              setWorkPanelOpen(true, `plugin:${v.id}`);
                            }}
                            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            {t("pluginOpenView")}: {v.title}
                          </button>
                        ))}
                        {plugin.resolvedWidgets.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => toggleFloatingWidget(w.id)}
                            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            {t("pluginToggleWidget")}: {w.title}
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* Built-in Offline Plugin Catalog (B7-PLUG-1) */
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {pluginCatalog.map((entry) => {
            const isInstalled = installedIds.has(entry.id);
            const review = pluginReviewsById[entry.id];
            return (
              <div
                key={entry.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Puzzle className="h-4 w-4 text-[var(--text-secondary)]" />
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {entry.name}
                      </span>
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        v{entry.version}
                      </span>
                    </div>
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-muted)]">
                      {entry.category}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{entry.description}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {entry.highlights.map((hl) => (
                      <span
                        key={hl}
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]"
                      >
                        {hl}
                      </span>
                    ))}
                    {review && review.rating > 0 && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-warning)]">
                        <Star className="h-2.5 w-2.5 fill-current" />
                        <span>{review.rating}/5</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      openDetail({
                        pluginId: entry.id,
                        name: entry.name,
                        version: entry.version,
                        description: entry.description,
                        permissions: entry.permissions,
                        catalog: entry,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <Info className="h-3 w-3" />
                    <span>{t("pluginDetailsBtn")}</span>
                  </button>

                  {isInstalled ? (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--status-success)]/15 px-2.5 py-1 text-[11px] font-medium text-[var(--status-success)]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{t("pluginCatalogInstalled")}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleInstallCatalog(entry)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{t("pluginCatalogInstall")}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Plugin Detail & Local Rating/Notes Drawer (B7-PLUG-1) */}
      {detailTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("pluginDetailsTitle")}
          className="fixed inset-0 z-50 flex justify-end"
        >
          <button
            type="button"
            aria-label={t("close")}
            onClick={() => setDetailTarget(null)}
            className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
          />
          <div className="relative z-10 flex h-full w-full max-w-[440px] flex-col border-l border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <Puzzle className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {detailTarget.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                aria-label={t("close")}
                className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[var(--ds-tile)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">
                  v{detailTarget.version}
                </span>
                <span className="selectable-content font-mono text-[11px] text-[var(--text-muted)]">
                  {detailTarget.pluginId}
                </span>
              </div>

              {detailTarget.description && (
                <p className="leading-relaxed text-[var(--text-secondary)]">
                  {detailTarget.description}
                </p>
              )}

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
                <div className="mb-1.5 text-[11px] font-medium text-[var(--text-primary)]">
                  {t("pluginPermissions")}
                </div>
                {detailTarget.permissions.length === 0 ? (
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {t("pluginNoPermissions")}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {detailTarget.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]"
                      >
                        {perm}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Contributions Breakdown (B7-PLUG-1) */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3">
                <div className="mb-2 text-[11px] font-medium text-[var(--text-primary)]">
                  {t("pluginContribsTitle")}
                </div>
                {detailTarget.installed ? (
                  (() => {
                    const c = detailTarget.installed.manifest.contributes;
                    const groups: Array<{ label: string; items: string[] }> = [
                      {
                        label: t("pluginContribCommands"),
                        items: c.commands.map((cmd) => cmd.title),
                      },
                      {
                        label: t("pluginContribViews"),
                        items: c.workPanelViews.map((v) => v.title),
                      },
                      {
                        label: t("pluginContribThemes"),
                        items: c.themes.map((th) => th.name),
                      },
                      {
                        label: t("pluginContribMcp"),
                        items: c.mcpServers.map((m) => m.name),
                      },
                      {
                        label: t("pluginContribWidgets"),
                        items: c.floatingWidgets.map((w) => w.title),
                      },
                    ].filter((g) => g.items.length > 0);
                    if (groups.length === 0) {
                      return (
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {t("pluginNoContribs")}
                        </div>
                      );
                    }
                    return (
                      <div className="flex flex-col gap-2">
                        {groups.map((group) => (
                          <div key={group.label}>
                            <div className="mb-1 text-[10.5px] font-medium text-[var(--text-secondary)]">
                              {group.label} ({group.items.length})
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {group.items.map((item) => (
                                <span
                                  key={`${group.label}:${item}`}
                                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-primary)]"
                                >
                                  {item}
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()
                ) : detailTarget.catalog ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-muted)]">
                        {detailTarget.catalog.category}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {detailTarget.catalog.highlights.map((hl) => (
                        <span
                          key={hl}
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-primary)]"
                        >
                          {hl}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {t("pluginNoContribs")}
                  </div>
                )}
              </div>

              {/* Local 1-5 Star Rating */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
                <div className="mb-2 text-[11px] font-medium text-[var(--text-primary)]">
                  {t("pluginRatingLabel")}
                </div>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = star <= ratingDraft;
                    return (
                      <button
                        key={star}
                        type="button"
                        aria-label={`${star} / 5`}
                        onClick={() => setRatingDraft((prev) => (prev === star ? 0 : star))}
                        className={`rounded-md p-1 transition-colors ${
                          active
                            ? "text-[var(--status-warning)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                        }`}
                      >
                        <Star className={`h-5 w-5 ${active ? "fill-current" : ""}`} />
                      </button>
                    );
                  })}
                  {ratingDraft > 0 && (
                    <span className="ml-2 font-mono text-xs text-[var(--text-secondary)]">
                      {ratingDraft} / 5
                    </span>
                  )}
                </div>
              </div>

              {/* Personal Notes */}
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-[var(--text-primary)]">
                  {t("pluginNotesLabel")}
                </span>
                <textarea
                  rows={6}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder={t("pluginNotesPlaceholder")}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {t("close")}
              </button>
              <button
                type="button"
                disabled={savingReview}
                onClick={() => void handleSaveReview()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-45"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{t("save")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ExtensionsCenter() {
  const { t } = useTranslation();
  const extensionsTab = useAppStore((s) => s.extensionsTab);
  const setExtensionsTab = useAppStore((s) => s.setExtensionsTab);
  const closeExtensions = useAppStore((s) => s.closeExtensions);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeProject = activeSession?.projectId
    ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;

  useEffect(() => {
    void refreshExtensions();
  }, [refreshExtensions]);

  const tabs: Array<{ id: ExtensionsTab; labelKey: string; icon: typeof Server }> = [
    { id: "mcp", labelKey: "extTabMcp", icon: Server },
    { id: "skills", labelKey: "extTabSkills", icon: Wrench },
    { id: "subagents", labelKey: "extTabSubagents", icon: Bot },
    { id: "plugins", labelKey: "extTabPlugins", icon: Puzzle },
  ];

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-6 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={closeExtensions}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("backToChat")}</span>
          </button>
          <h1 className="text-sm font-semibold text-[var(--text-primary)]">{t("extensions")}</h1>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = extensionsTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setExtensionsTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t(tab.labelKey)}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void refreshExtensions()}
            title={t("refresh")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto w-full max-w-[980px]">
          {extensionsTab === "mcp" && <McpTab activeProjectId={activeProject?.id ?? null} />}
          {extensionsTab === "skills" && (
            <SkillsTab activeProjectPath={activeProject?.rootPath ?? null} />
          )}
          {extensionsTab === "subagents" && <SubagentsTab />}
          {extensionsTab === "plugins" && <PluginsTab />}
        </div>
      </div>
    </div>
  );
}
