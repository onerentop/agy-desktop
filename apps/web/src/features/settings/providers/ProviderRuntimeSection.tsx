import type { AgentBackendStatus, BackendIsolationMode } from "@agy-desktop/shared";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemedSelect } from "../../../components/ThemedSelect.tsx";
import { useAppStore } from "../../../stores/appStore.ts";
import { buildBackendBaseConfig } from "./providerInstanceUtils.ts";
import { formatArgsForDraft, parseArgsInput } from "./providerPresets.ts";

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

interface ProviderRuntimeSectionProps {
  status: AgentBackendStatus;
  labelDraft: string;
}

export function ProviderRuntimeSection({ status, labelDraft }: ProviderRuntimeSectionProps) {
  const saveBackend = useAppStore((s) => s.saveBackend);
  const showToast = useAppStore((s) => s.showToast);

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [commandDraft, setCommandDraft] = useState(status.command ?? "");
  const [argsDraft, setArgsDraft] = useState(formatArgsForDraft(status.args));
  const [isolationDraft, setIsolationDraft] = useState<BackendIsolationMode>(
    status.isolationMode ?? "inherit",
  );
  const [shadowDirDraft, setShadowDirDraft] = useState(status.shadowHomeDir ?? "");
  const [envRows, setEnvRows] = useState<EnvRowDraft[]>(() => toEnvRows(status.env));
  const [savingRuntime, setSavingRuntime] = useState(false);

  const prevStatusIdRef = useRef(status.id);

  // Reset form drafts only when switching to a different instance ID
  // so background `backends_updated` refreshes never wipe user edits.
  useEffect(() => {
    if (prevStatusIdRef.current !== status.id) {
      prevStatusIdRef.current = status.id;
      setCommandDraft(status.command ?? "");
      setArgsDraft(formatArgsForDraft(status.args));
      setIsolationDraft(status.isolationMode ?? "inherit");
      setShadowDirDraft(status.shadowHomeDir ?? "");
      setEnvRows(toEnvRows(status.env));
    }
  }, [
    status.id,
    status.command,
    status.args,
    status.isolationMode,
    status.shadowHomeDir,
    status.env,
  ]);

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
        ...buildBackendBaseConfig(status, labelDraft),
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

  return (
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
  );
}
