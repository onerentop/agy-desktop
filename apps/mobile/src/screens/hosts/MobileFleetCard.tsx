import type { FleetAgentItem, FleetPolicyMode, FleetSnapshot } from "@agy-desktop/shared";
import { Cpu, Pause, Play, RefreshCw, Sparkles, Terminal, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";
import {
  cleanupExternalCliProcessesRpc,
  clearFleetReusableWorkersRpc,
  getFleetSnapshotRpc,
  pauseFleetAgentRpc,
  resumeFleetAgentRpc,
  setFleetPolicyRpc,
} from "../../services/fleetApi.ts";
import { mobileRuntime } from "../../stores/slices/runtime.ts";

interface MobileFleetCardProps {
  activeHostAuthed: boolean;
}

const POLICY_ITEMS: Array<{ id: FleetPolicyMode; label: string; sub: string }> = [
  { id: "saver", label: "省资源", sub: "≤5" },
  { id: "balanced", label: "均衡", sub: "≤10" },
  { id: "max", label: "全速", sub: "动态" },
];

function formatMemGb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

export function MobileFleetCard({ activeHostAuthed }: MobileFleetCardProps) {
  const [snapshot, setSnapshot] = useState<FleetSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    const client = mobileRuntime.activeApiClient;
    if (!activeHostAuthed || !client) return;
    setLoading(true);
    try {
      const next = await getFleetSnapshotRpc(client, { includeExternalProcesses: true });
      setSnapshot(next);
    } catch {
      // Host may be older or temporarily offline
    } finally {
      setLoading(false);
    }
  }, [activeHostAuthed]);

  useEffect(() => {
    if (!activeHostAuthed) {
      setSnapshot(null);
      return;
    }
    void loadSnapshot();
  }, [activeHostAuthed, loadSnapshot]);

  if (!activeHostAuthed) return null;

  const handleSetPolicy = async (mode: FleetPolicyMode) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`policy:${mode}`);
    try {
      const next = await setFleetPolicyRpc(client, mode);
      setSnapshot(next);
      showToast(`已切换蜂群策略为 ${mode}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "策略切换失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleFreeze = async (agent: FleetAgentItem) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(agent.id);
    try {
      if (agent.frozen) {
        const res = await resumeFleetAgentRpc(client, agent.sessionId);
        if (!res.ok) throw new Error(res.error ?? "恢复失败");
        showToast(`已解冻：${agent.title}`, "success");
      } else {
        const res = await pauseFleetAgentRpc(client, agent.sessionId);
        if (!res.ok) throw new Error(res.error ?? "冻结失败");
        showToast(`已无损冻结：${agent.title}`, "default");
      }
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "操作失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearWarmPool = async () => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey("clear-warm");
    try {
      const res = await clearFleetReusableWorkersRpc(client);
      showToast(`已清空 ${res.cleared} 个暖池复用会话`, "default");
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "清空失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCleanupExternal = async (pid: number, expectedName: string) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`ext:${pid}`);
    try {
      const res = await cleanupExternalCliProcessesRpc(client, [{ pid, expectedName }]);
      if (res.terminated.length > 0) {
        showToast(`已清理外部进程 ${expectedName} (PID ${pid})`, "success");
      } else {
        showToast(res.failed[0]?.error ?? "清理失败", "error");
      }
      await loadSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "清理失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const resources = snapshot?.resources;
  const pressure = resources?.pressure ?? "normal";
  const pressureClass =
    pressure === "critical"
      ? "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
      : pressure === "warning"
        ? "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]"
        : "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]";

  const controllableAgents = (snapshot?.agents ?? [])
    .filter((a) => (a.status === "running" || a.frozen) && a.pid)
    .slice(0, 6);
  const externalProcs = (snapshot?.externalProcesses ?? []).slice(0, 5);

  return (
    <section className="porcelain-card space-y-3.5 rounded-[18px] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--bg-subtle)] text-[var(--accent-brand)]">
            <Cpu className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-1.5">
              <h2 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                蜂群调度 & 资源守护
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${pressureClass}`}
              >
                {pressure === "critical" ? "危险" : pressure === "warning" ? "告警" : "正常"}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {snapshot
                ? `槽位 ${snapshot.activeSlots}/${snapshot.maxSlots} · 排队 ${snapshot.queuedCount} · 冻结 ${snapshot.frozenCount}`
                : "正在获取宿主机蜂群状态…"}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadSnapshot()}
          aria-label="刷新蜂群状态"
          className="inline-flex h-11 w-11 items-center justify-center rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-95 disabled:opacity-45"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Memory & CPU Strip */}
      {resources ? (
        <div className="grid grid-cols-2 gap-2.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 p-3 text-[11.5px]">
          <div>
            <div className="text-[var(--text-muted)]">宿主机内存</div>
            <div className="mt-0.5 font-mono text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">
              {Math.round(resources.memoryUsedPercent)}%
              <span className="ml-1 text-[10.5px] font-normal text-[var(--text-muted)]">
                ({formatMemGb(resources.usedMemoryBytes)})
              </span>
            </div>
          </div>
          <div>
            <div className="text-[var(--text-muted)]">整机 CPU / 暖池</div>
            <div className="mt-0.5 font-mono text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">
              {Math.round(resources.cpuUsagePercent)}%
              <span className="ml-1.5 text-[10.5px] font-normal text-[var(--text-muted)]">
                · {snapshot?.reusableWorkersCount ?? 0} 暖池
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {/* Policy Switcher */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11.5px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1">
            <Zap className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
            调度策略
          </span>
          {(snapshot?.reusableWorkersCount ?? 0) > 0 ? (
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => void handleClearWarmPool()}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--accent-brand)] active:opacity-70"
            >
              <Sparkles className="h-3 w-3" />
              清空暖池
            </button>
          ) : null}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {POLICY_ITEMS.map((item) => {
            const active = (snapshot?.policyMode ?? "balanced") === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleSetPolicy(item.id)}
                className={`flex min-h-[44px] flex-col items-center justify-center rounded-[12px] border px-2 py-1.5 text-center transition enabled:active:scale-[0.97] ${
                  active
                    ? "border-[var(--accent-brand)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                <span className="text-[12px] font-semibold">{item.label}</span>
                <span className="text-[10px] text-[var(--text-muted)]">{item.sub}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Controllable Running / Frozen Agents */}
      {controllableAgents.length > 0 ? (
        <div className="space-y-2">
          <div className="text-[11.5px] font-medium text-[var(--text-muted)]">
            运行中 / 已冻结 Agent ({controllableAgents.length})
          </div>
          <div className="space-y-1.5">
            {controllableAgents.map((agent) => (
              <div
                key={agent.id}
                className="flex items-center justify-between gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                    {agent.title}
                  </div>
                  <div className="font-mono text-[10.5px] text-[var(--text-muted)]">
                    PID {agent.pid} · {agent.frozen ? "已冻结" : "运行中"}
                    {agent.isWorktree ? " · WT" : ""}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyKey === agent.id}
                  onClick={() => void handleToggleFreeze(agent)}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] active:scale-95 disabled:opacity-45"
                >
                  {agent.frozen ? (
                    <Play className="h-3.5 w-3.5" />
                  ) : (
                    <Pause className="h-3.5 w-3.5" />
                  )}
                  <span>{agent.frozen ? "解冻" : "冻结"}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* External Unmanaged CLI Processes */}
      {externalProcs.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-muted)]">
            <Terminal className="h-3.5 w-3.5" />
            <span>外部未托管 CLI 进程 ({externalProcs.length})</span>
          </div>
          <div className="space-y-1.5">
            {externalProcs.map((proc) => (
              <div
                key={proc.pid}
                className="flex items-center justify-between gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                    {proc.name}{" "}
                    <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                      #{proc.pid}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[var(--text-muted)]">
                    {proc.cliKind} · {formatMemGb(proc.rssBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyKey === `ext:${proc.pid}`}
                  onClick={() => void handleCleanupExternal(proc.pid, proc.name)}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-2.5 text-[11.5px] font-medium text-[var(--status-error-fg)] active:scale-95 disabled:opacity-45"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
