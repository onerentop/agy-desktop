import type {
  AgentBackendConfig,
  AgentBackendKind,
  AgentBackendStatus,
  BackendIsolationMode,
} from "@agy-desktop/shared";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Pencil,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ThemedSelect } from "../../components/ThemedSelect.tsx";
import { useAppStore } from "../../stores/appStore.ts";

const BUILTIN_KIND_OPTIONS: Array<{ value: AgentBackendKind; label: string }> = [
  { value: "custom-acp", label: "自定义 ACP (custom-acp)" },
  { value: "antigravity", label: "覆盖 Antigravity CLI" },
  { value: "claude-code", label: "覆盖 Claude Code CLI" },
  { value: "codex", label: "覆盖 Codex CLI" },
  { value: "opencode", label: "覆盖 OpenCode CLI" },
  { value: "gemini-cli", label: "覆盖 Gemini CLI" },
  { value: "copilot", label: "覆盖 GitHub Copilot CLI" },
  { value: "cursor", label: "覆盖 Cursor Agent CLI" },
  { value: "kiro", label: "覆盖 Kiro CLI" },
];

const ISOLATION_MODE_OPTIONS: Array<{ value: BackendIsolationMode; label: string }> = [
  { value: "inherit", label: "共享系统默认目录 (inherit)" },
  { value: "shadow", label: "独立影子目录隔离 (shadow)" },
];

function parseArgsInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const result: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i] ?? "";
    if (quote) {
      if (quote === '"' && ch === "\\" && i + 1 < trimmed.length) {
        const next = trimmed[i + 1] ?? "";
        if (next === '"' || next === "\\") {
          current += next;
          i += 1;
          continue;
        }
      }
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        result.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) result.push(current);
  return result;
}

function formatArgsForDraft(args?: string[]): string {
  if (!args || args.length === 0) return "";
  return args
    .map((arg) => {
      if (arg === "") return '""';
      if (/[\s"'\\]/.test(arg)) {
        return `"${arg.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
      }
      return arg;
    })
    .join(" ");
}

function parseEnvInput(raw: string): { env?: Record<string, string>; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { env: undefined };
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { error: "环境变量 JSON 必须是键值对象" };
      }
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        const key = k.trim();
        if (!key) continue;
        env[key] = typeof v === "string" ? v : String(v ?? "");
      }
      return { env: Object.keys(env).length > 0 ? env : undefined };
    } catch {
      return { error: "环境变量 JSON 格式无效" };
    }
  }
  const env: Record<string, string> = {};
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean || clean.startsWith("#")) continue;
    const eqIdx = clean.indexOf("=");
    if (eqIdx <= 0) {
      return { error: `环境变量行格式无效（需为 KEY=VALUE）：${clean}` };
    }
    const key = clean.slice(0, eqIdx).trim();
    const val = clean.slice(eqIdx + 1).trim();
    if (key) env[key] = val;
  }
  return { env: Object.keys(env).length > 0 ? env : undefined };
}

function formatEnvForDraft(env?: Record<string, string>): string {
  if (!env || Object.keys(env).length === 0) return "";
  return Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

function makeSlugId(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `custom-${slug}` : `custom-${Date.now().toString(36)}`;
}

function makeUniqueSlugId(label: string, existingIds: ReadonlySet<string>): string {
  const base = makeSlugId(label);
  if (!existingIds.has(base)) return base;
  let suffix = 2;
  while (existingIds.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function AgentBackendsPanel() {
  const config = useAppStore((s) => s.config);
  const backends = useAppStore((s) => s.backends);
  const loadBackends = useAppStore((s) => s.loadBackends);
  const probeBackends = useAppStore((s) => s.probeBackends);
  const saveBackend = useAppStore((s) => s.saveBackend);
  const removeBackend = useAppStore((s) => s.removeBackend);
  const setDefaultBackend = useAppStore((s) => s.setDefaultBackend);
  const installBackendBridge = useAppStore((s) => s.installBackendBridge);
  const attachTerminalDrawer = useAppStore((s) => s.attachTerminalDrawer);
  const showToast = useAppStore((s) => s.showToast);

  const [probing, setProbing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [installingBridgeId, setInstallingBridgeId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<AgentBackendKind>("custom-acp");
  const [label, setLabel] = useState("");
  const [command, setCommand] = useState("");
  const [argsDraft, setArgsDraft] = useState("");
  const [envDraft, setEnvDraft] = useState("");
  const [isolationMode, setIsolationMode] = useState<BackendIsolationMode>("inherit");
  const [shadowHomeDir, setShadowHomeDir] = useState("");
  const [mirrorSharedConfig, setMirrorSharedConfig] = useState(true);
  const [openingAuthId, setOpeningAuthId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const defaultBackendId = config.defaultBackendId || "antigravity";

  useEffect(() => {
    void loadBackends();
  }, [loadBackends]);

  const handleProbeAll = async () => {
    setProbing(true);
    try {
      const ok = await probeBackends();
      if (ok) {
        showToast("已完成全部 ACP 后端环境探测", "success");
      }
    } finally {
      setProbing(false);
    }
  };

  const handleSetDefault = async (backend: AgentBackendStatus) => {
    setBusyId(backend.id);
    try {
      await setDefaultBackend(backend.id);
      showToast(`已将默认后端设为 ${backend.label}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (backend: AgentBackendStatus) => {
    setBusyId(backend.id);
    try {
      await removeBackend(backend.id);
      showToast(`已移除自定义后端 ${backend.label}`, "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  const openEditForBackend = (backend: AgentBackendStatus) => {
    setEditingId(backend.id);
    setKind(backend.kind);
    setLabel(backend.label);
    setCommand(backend.command ?? "");
    setArgsDraft(formatArgsForDraft(backend.args));
    setEnvDraft(formatEnvForDraft(backend.env));
    setIsolationMode(backend.isolationMode ?? "inherit");
    setShadowHomeDir(backend.shadowHomeDir ?? "");
    setMirrorSharedConfig(backend.mirrorSharedConfig !== false);
    setFormOpen(true);
  };

  const openCloneForBackend = (backend: AgentBackendStatus) => {
    const baseName = backend.label.replace(/\s*\(ACP\)\s*/i, "").trim() || backend.kind;
    const siblingCount = backends.filter((b) => b.kind === backend.kind).length;
    setEditingId(null);
    setKind(backend.kind);
    setLabel(`${baseName} (账号 ${siblingCount + 1})`);
    setCommand(backend.command ?? "");
    setArgsDraft(formatArgsForDraft(backend.args));
    setEnvDraft("");
    setIsolationMode("shadow");
    setShadowHomeDir("");
    setMirrorSharedConfig(true);
    setFormOpen(true);
  };

  const handleOpenAuthTerminal = async (backend: AgentBackendStatus) => {
    setOpeningAuthId(backend.id);
    try {
      const res = await window.agyDesktop.backends.openAuthTerminal(backend.id);
      if (!res.ok) {
        showToast(res.error || "无法打开隔离登录终端", "error");
        return;
      }
      if (!res.launchedExternal && res.terminalId) {
        attachTerminalDrawer({
          terminalId: res.terminalId,
          commandHint: res.commandHint,
        });
      }
      const hint = res.commandHint ? `，请执行：${res.commandHint}` : "";
      showToast(`已打开「${backend.label}」隔离登录终端${hint}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setOpeningAuthId(null);
    }
  };

  const handleInstallBridge = async (backend: AgentBackendStatus) => {
    setInstallingBridgeId(backend.id);
    try {
      const res = await installBackendBridge(backend.id);
      if (!res.ok) {
        showToast(res.error || "安装 ACP 桥接器失败", "error");
        return;
      }
      showToast(`已将「${backend.label}」桥接器缓存到本地`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setInstallingBridgeId(null);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setKind("custom-acp");
    setLabel("");
    setCommand("");
    setArgsDraft("");
    setEnvDraft("");
    setIsolationMode("inherit");
    setShadowHomeDir("");
    setMirrorSharedConfig(true);
  };

  const handleSaveForm = async () => {
    const trimmedLabel = label.trim() || (kind === "custom-acp" ? "" : kind);
    const trimmedCommand = command.trim();
    if (!trimmedLabel) {
      showToast("请填写后端名称", "error");
      return;
    }
    if (!trimmedCommand && kind === "custom-acp") {
      showToast("请填写可执行命令路径或名称", "error");
      return;
    }
    const { env, error } = parseEnvInput(envDraft);
    if (error) {
      showToast(error, "error");
      return;
    }
    const editingTarget = editingId ? backends.find((b) => b.id === editingId) : null;
    const isBuiltInEdit = Boolean(editingTarget?.builtin);
    const existingIds = new Set(backends.map((b) => b.id));
    const id = editingId ?? makeUniqueSlugId(trimmedLabel, existingIds);
    const parsedArgs = parseArgsInput(argsDraft);
    const omitEmptyBuiltinArgs =
      parsedArgs.length === 0 && kind !== "custom-acp" && !trimmedCommand;
    const cfg: AgentBackendConfig = {
      id,
      kind,
      label: trimmedLabel,
      enabled: true,
      command: trimmedCommand || null,
      ...(omitEmptyBuiltinArgs ? {} : { args: parsedArgs }),
      ...(env ? { env } : {}),
      ...(kind !== "antigravity"
        ? {
            isolationMode,
            shadowHomeDir: isolationMode === "shadow" ? shadowHomeDir.trim() || null : null,
            mirrorSharedConfig: isolationMode === "shadow" ? mirrorSharedConfig : true,
          }
        : {}),
      ...(isBuiltInEdit ? { builtin: true } : {}),
    };
    setSaving(true);
    try {
      await saveBackend(cfg);
      showToast(`已保存后端配置：${trimmedLabel}`, "success");
      resetForm();
      setFormOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <Cpu className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>ACP 运行时后端（Multi-Agent Backends）</span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
            管理本机已安装的 ACP 协议代理后端（Antigravity、Claude Code、Codex、OpenCode、Gemini CLI
            或自定义 ACP 命令）。
          </p>
        </div>

        <button
          type="button"
          disabled={probing}
          onClick={() => void handleProbeAll()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${probing ? "animate-spin" : ""}`} />
          <span>重新探测全部</span>
        </button>
      </div>

      {/* Backends List */}
      <div className="mt-3 flex flex-col gap-2">
        {backends.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-xs text-[var(--text-muted)]">
            尚未检测到任何 ACP 运行时后端，点击右上角「重新探测全部」刷新。
          </div>
        ) : (
          backends.map((backend) => {
            const isDefault = defaultBackendId === backend.id;
            const isBusy = busyId === backend.id;
            return (
              <div
                key={backend.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      title={backend.available ? "可用" : "未检测到"}
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        backend.available
                          ? "bg-[var(--status-success)] ring-2 ring-[var(--status-success)]/20"
                          : "bg-[var(--text-muted)]/50"
                      }`}
                    />
                    <span className="text-xs font-medium text-[var(--text-primary)]">
                      {backend.label}
                    </span>
                    <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                      {backend.kind}
                    </span>
                    {isDefault && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--status-success)]">
                        <Check className="h-2.5 w-2.5" />
                        默认
                      </span>
                    )}
                    {backend.kind !== "antigravity" && backend.isolationMode === "shadow" && (
                      <span className="rounded-full bg-[var(--accent-neutral)]/10 px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)]">
                        影子隔离
                      </span>
                    )}
                    {backend.bridgeMode === "npx-fallback" && (
                      <span className="rounded-full bg-[var(--status-warning)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-warning)]">
                        NPX 自动桥接
                      </span>
                    )}
                    {backend.bridgeMode === "managed" && (
                      <span className="rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
                        本地桥接缓存
                      </span>
                    )}
                    {backend.version && (
                      <span className="font-mono text-[10.5px] text-[var(--text-secondary)]">
                        v{backend.version.replace(/^v/i, "")}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                    {backend.resolvedPath
                      ? backend.resolvedPath
                      : backend.command
                        ? `命令：${backend.command}`
                        : backend.error || "未在 PATH 中检测到可执行文件"}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {backend.canInstallBridge && (
                    <button
                      type="button"
                      disabled={isBusy || installingBridgeId === backend.id}
                      onClick={() => void handleInstallBridge(backend)}
                      title="在本地独立目录预装并缓存该后端的 ACP 桥接器，加速后续启动"
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <span>{installingBridgeId === backend.id ? "缓存中..." : "缓存桥接器"}</span>
                    </button>
                  )}
                  {backend.kind !== "antigravity" && backend.isolationMode === "shadow" && (
                    <button
                      type="button"
                      disabled={isBusy || openingAuthId === backend.id}
                      onClick={() => void handleOpenAuthTerminal(backend)}
                      aria-label={`打开 ${backend.label} 隔离登录终端`}
                      title="打开隔离环境变量的终端以登录此账号"
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <Terminal className="h-3 w-3" />
                      <span>{openingAuthId === backend.id ? "启动中..." : "登录账号"}</span>
                    </button>
                  )}
                  {backend.kind !== "antigravity" && backend.kind !== "custom-acp" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openCloneForBackend(backend)}
                      aria-label={`克隆 ${backend.label} 多账号实例`}
                      title="基于此 CLI 克隆一个独立影子目录多账号实例"
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <Copy className="h-3 w-3" />
                      <span>克隆多账号</span>
                    </button>
                  )}
                  {!isDefault && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSetDefault(backend)}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      设为默认
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openEditForBackend(backend)}
                    aria-label={
                      backend.builtin
                        ? `覆盖 ${backend.label} CLI 命令`
                        : `编辑自定义后端 ${backend.label}`
                    }
                    title={backend.builtin ? "自定义覆盖 CLI 命令" : "编辑自定义后端"}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>{backend.builtin ? "覆盖命令" : "编辑"}</span>
                  </button>
                  {!backend.builtin && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRemove(backend)}
                      aria-label={`删除自定义后端 ${backend.label}`}
                      title="删除自定义后端"
                      className="inline-flex items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1 text-[var(--text-muted)] transition-colors hover:border-[var(--status-error)]/50 hover:text-[var(--status-error)] disabled:opacity-40"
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

      {/* Collapsible Add / Override Form */}
      <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
        <button
          type="button"
          onClick={() => {
            if (formOpen && editingId) {
              resetForm();
            }
            setFormOpen((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
        >
          {formOpen ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <Plus className="h-3.5 w-3.5" />
          <span>
            {editingId ? `编辑后端配置（${editingId}）` : "添加自定义 ACP 后端 / 覆盖 CLI 命令"}
          </span>
        </button>

        {formOpen && (
          <div className="mt-3 flex flex-col gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <ThemedSelect
                label="后端类型 / 目标"
                value={kind}
                disabled={Boolean(editingId)}
                options={BUILTIN_KIND_OPTIONS}
                triggerClassName="bg-[var(--bg-canvas)]"
                onChange={(nextValue) => {
                  const nextKind = nextValue as AgentBackendKind;
                  setKind(nextKind);
                  if (nextKind !== "custom-acp" && !label.trim()) {
                    const existing = backends.find((b) => b.kind === nextKind);
                    if (existing) setLabel(existing.label);
                  }
                }}
              />

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[var(--text-secondary)]">显示名称</span>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="例如：My Custom ACP / Claude Code"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  可执行命令 (Command)
                </span>
                <input
                  type="text"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="例如：npx / claude / /usr/local/bin/my-acp"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  启动参数 (Args，空格分隔)
                </span>
                <input
                  type="text"
                  value={argsDraft}
                  onChange={(e) => setArgsDraft(e.target.value)}
                  placeholder="例如：--acp --stdio"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-[var(--text-secondary)]">
                环境变量（可选，支持 JSON 对象或每行 KEY=VALUE）
              </span>
              <textarea
                rows={2}
                value={envDraft}
                onChange={(e) => setEnvDraft(e.target.value)}
                placeholder={'ANTHROPIC_API_KEY=sk-...\n或 {"OPENAI_API_KEY": "sk-..."}'}
                className="resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
              />
              <span className="text-[10.5px] text-[var(--text-muted)]">
                安全提示：变量名包含 Key / Token / Secret 的敏感项将加密存储并脱敏展示。
              </span>
            </label>

            {kind !== "antigravity" && (
              <div className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                <ThemedSelect
                  label="账号目录隔离（Shadow Home）"
                  value={isolationMode}
                  options={ISOLATION_MODE_OPTIONS}
                  triggerClassName="bg-[var(--bg-surface)]"
                  onChange={(val) => setIsolationMode(val as BackendIsolationMode)}
                />

                {isolationMode === "shadow" && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        自定义影子目录（可选，留空自动分配到独立 Profile 目录）
                      </span>
                      <input
                        type="text"
                        value={shadowHomeDir}
                        onChange={(e) => setShadowHomeDir(e.target.value)}
                        placeholder="留空即自动管理，禁止 UNC 网络路径"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                      <span>镜像共享技能与配置（严格排除登录凭据与历史会话）</span>
                      <input
                        type="checkbox"
                        checked={mirrorSharedConfig}
                        aria-label="镜像共享技能与配置"
                        onChange={(e) => setMirrorSharedConfig(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--accent-neutral)]"
                      />
                    </label>
                  </>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setFormOpen(false);
                }}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveForm()}
                className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                {saving ? "保存中..." : "保存后端配置"}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
