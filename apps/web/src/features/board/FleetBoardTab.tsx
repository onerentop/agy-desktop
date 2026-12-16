import {
  type FleetAgentItem,
  type FleetBoardStatus,
  type FleetPolicyMode,
  type FleetQueueReason,
  type FleetSnapshot,
  resolveFleetPolicyMaxSlots,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  Building2,
  Cpu,
  ExternalLink,
  Flame,
  GitBranch,
  Layers,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { SwarmBoardPanel } from "../work-panel/index.ts";
import { OrgCompanyPanel } from "./OrgCompanyPanel.tsx";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

function formatQueueReason(reason: FleetQueueReason | null, isZh: boolean): string {
  switch (reason) {
    case "memory":
      return isZh ? "内存压力排队" : "Queued: Memory";
    case "cpu":
      return isZh ? "CPU 高负载排队" : "Queued: CPU";
    case "slot":
      return isZh ? "并发槽位已满" : "Queued: Slots Full";
    case "retry":
      return isZh ? "等待重试" : "Queued: Retry";
    default:
      return "";
  }
}

const BOARD_COLUMNS: Array<{
  id: FleetBoardStatus;
  titleZh: string;
  titleEn: string;
  dotCls: string;
}> = [
  {
    id: "todo",
    titleZh: "待处理 / 排队",
    titleEn: "Todo / Queued",
    dotCls: "bg-[var(--status-warning)]",
  },
  {
    id: "running",
    titleZh: "运行中",
    titleEn: "Running",
    dotCls: "bg-[var(--status-running)] animate-pulse",
  },
  {
    id: "paused",
    titleZh: "已暂停 / 冻结",
    titleEn: "Paused / Frozen",
    dotCls: "bg-[var(--status-approval)]",
  },
  {
    id: "done",
    titleZh: "已完成 / 暖池",
    titleEn: "Done / Warm",
    dotCls: "bg-[var(--status-success)]",
  },
];

function buildPolicyOptions(configuredMaxWorkers?: number): Array<{
  id: FleetPolicyMode;
  labelZh: string;
  labelEn: string;
  hintZh: string;
  hintEn: string;
}> {
  const saverMax = resolveFleetPolicyMaxSlots("saver", configuredMaxWorkers);
  const balancedMax = resolveFleetPolicyMaxSlots("balanced", configuredMaxWorkers);
  return [
    {
      id: "saver",
      labelZh: "省资源",
      labelEn: "Saver",
      hintZh: `≤${saverMax} 并发`,
      hintEn: `≤${saverMax} slots`,
    },
    {
      id: "balanced",
      labelZh: "均衡",
      labelEn: "Balanced",
      hintZh: `≤${balancedMax} 并发`,
      hintEn: `≤${balancedMax} slots`,
    },
    { id: "max", labelZh: "全速", labelEn: "Max", hintZh: "动态资源准入", hintEn: "CPU/Mem gated" },
  ];
}

export function FleetBoardTab() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const selectSession = useAppStore((s) => s.selectSession);
  const closeBoard = useAppStore((s) => s.closeBoard);
  const showToast = useAppStore((s) => s.showToast);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const configuredMaxWorkers = useAppStore((s) => s.config.maxConcurrentWorkers);
  const policyOptions = useMemo(
    () => buildPolicyOptions(configuredMaxWorkers),
    [configuredMaxWorkers],
  );
  const activeProjectId = useAppStore(
    (s) => s.sessions.find((item) => item.id === s.activeSessionId)?.projectId ?? null,
  );

  const [subTab, setSubTab] = useState<"fleet" | "swarm" | "company">("fleet");
  const [snapshot, setSnapshot] = useState<FleetSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedExtPids, setSelectedExtPids] = useState<Record<number, boolean>>({});
  const [cleaningExt, setCleaningExt] = useState(false);

  const loadSnapshot = useCallback(
    async (includeExternalProcesses = true) => {
      setLoading(true);
      try {
        const next = await window.agyDesktop.fleet.getSnapshot({ includeExternalProcesses });
        setSnapshot(next);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setLoading(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    void loadSnapshot(true);
    const timer = window.setInterval(() => {
      void loadSnapshot(true);
    }, 5_000);
    const unsub = window.agyDesktop.agent.onEvent((event) => {
      if (event.type === "fleet_updated" || event.type === "workers_updated") {
        void loadSnapshot(false);
      }
    });
    return () => {
      window.clearInterval(timer);
      unsub();
    };
  }, [loadSnapshot]);

  const groupedAgents = useMemo(() => {
    const groups: Record<FleetBoardStatus, FleetAgentItem[]> = {
      todo: [],
      running: [],
      paused: [],
      done: [],
    };
    for (const item of snapshot?.agents ?? []) {
      groups[item.status].push(item);
    }
    return groups;
  }, [snapshot]);

  const handleSetPolicy = async (mode: FleetPolicyMode) => {
    setBusyId(`policy:${mode}`);
    try {
      const next = await window.agyDesktop.fleet.setPolicy(mode);
      setSnapshot(next);
      showToast(
        isZh ? `已切换蜂群调度策略为「${mode}」` : `Fleet policy set to "${mode}"`,
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handlePauseOrResume = async (agent: FleetAgentItem) => {
    setBusyId(agent.id);
    try {
      if (agent.frozen) {
        const res = await window.agyDesktop.fleet.resumeAgent(agent.sessionId);
        if (!res.ok) throw new Error(res.error ?? "Resume failed");
        showToast(isZh ? `已解冻恢复：${agent.title}` : `Resumed: ${agent.title}`, "success");
      } else {
        const res = await window.agyDesktop.fleet.pauseAgent(agent.sessionId);
        if (!res.ok) throw new Error(res.error ?? "Pause failed");
        showToast(isZh ? `已无损冻结：${agent.title}` : `Frozen: ${agent.title}`, "info");
      }
      await loadSnapshot(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleStopAgent = async (agent: FleetAgentItem) => {
    setBusyId(agent.id);
    try {
      await window.agyDesktop.agent.cancelTurn(agent.sessionId);
      showToast(isZh ? `已停止：${agent.title}` : `Stopped: ${agent.title}`, "info");
      await loadSnapshot(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleClearReusePool = async () => {
    setBusyId("clear-reuse");
    try {
      const res = await window.agyDesktop.fleet.clearReusableWorkers();
      showToast(
        isZh ? `已清空 ${res.cleared} 个空闲复用会话` : `Cleared ${res.cleared} warm worker(s)`,
        "info",
      );
      await loadSnapshot(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleCleanupExternal = async () => {
    const extList = snapshot?.externalProcesses ?? [];
    const selectedProcs = extList.filter((p) => selectedExtPids[p.pid]);
    const targets = selectedProcs.map((p) => ({ pid: p.pid, expectedName: p.name }));
    if (targets.length === 0) return;

    const activeSelected = selectedProcs.filter((p) => !p.idle);
    if (activeSelected.length > 0) {
      const pidList = activeSelected.map((p) => `${p.name} (PID ${p.pid})`).join(", ");
      const confirmMsg = isZh
        ? `以下外部 CLI 进程可能仍在活跃运行：${pidList}。强行终止可能导致其他窗口任务中断，确认继续？`
        : `These external CLI process(es) may still be active: ${pidList}. Terminating them could interrupt another running session. Continue?`;
      if (!window.confirm(confirmMsg)) return;
    }

    setCleaningExt(true);
    try {
      const res = await window.agyDesktop.fleet.cleanupExternalProcesses(targets);
      setSelectedExtPids({});
      showToast(
        isZh
          ? `已安全清理 ${res.terminated.length} 个外部 CLI 进程${res.failed.length > 0 ? `（${res.failed.length} 个失败）` : ""}`
          : `Terminated ${res.terminated.length} external CLI process(es)${res.failed.length > 0 ? ` (${res.failed.length} failed)` : ""}`,
        res.failed.length > 0 ? "info" : "success",
      );
      await loadSnapshot(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCleaningExt(false);
    }
  };

  const resources = snapshot?.resources;
  const pressure = resources?.pressure ?? "normal";
  const pressureBadgeCls =
    pressure === "critical"
      ? "bg-[var(--status-error)]/15 text-[var(--status-error)] border-[var(--status-error)]/40"
      : pressure === "warning"
        ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)] border-[var(--status-warning)]/40"
        : "bg-[var(--status-success)]/15 text-[var(--status-success)] border-[var(--status-success)]/40";

  const selectedExternalCount = Object.values(selectedExtPids).filter(Boolean).length;

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5">
      {/* Sub-Tab Switcher: Fleet Board / Swarm Shared Message Board */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab("fleet")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition-colors ${
              subTab === "fleet"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            <span>{isZh ? "任务调度看板" : "Fleet Board"}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("swarm")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition-colors ${
              subTab === "swarm"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            <span>{isZh ? "蜂群消息板" : "Swarm Board"}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("company")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition-colors ${
              subTab === "company"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            <span>{isZh ? "AI 组织与工单" : "Org & Tickets"}</span>
          </button>
        </div>
      </div>

      {subTab === "swarm" ? (
        <SwarmBoardPanel projectId={activeProjectId} activeSessionId={activeSessionId} />
      ) : subTab === "company" ? (
        <OrgCompanyPanel defaultProjectId={activeProjectId} />
      ) : (
        <>
          {/* Top Control Strip: Policy + OS Resource Gauges + Reuse Pool */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {/* Policy Switcher */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <Zap className="h-3.5 w-3.5 text-[var(--status-running)]" />
                  <span>{isZh ? "蜂群调度策略" : "Fleet Policy"}</span>
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadSnapshot(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
                  <span>{isZh ? "刷新" : "Refresh"}</span>
                </button>
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                {policyOptions.map((opt) => {
                  const active = (snapshot?.policyMode ?? "balanced") === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleSetPolicy(opt.id)}
                      className={`flex flex-col items-start rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                        active
                          ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className="text-xs font-medium">
                        {isZh ? opt.labelZh : opt.labelEn}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {isZh ? opt.hintZh : opt.hintEn}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)] tabular-nums">
                <span>
                  {isZh ? "槽位" : "Slots"}: <strong>{snapshot?.activeSlots ?? 0}</strong>/
                  {snapshot?.maxSlots ?? 10}
                </span>
                <span>
                  {isZh ? "排队" : "Queued"}: <strong>{snapshot?.queuedCount ?? 0}</strong>
                </span>
                <span>
                  {isZh ? "借位防死锁" : "Borrowed"}:{" "}
                  <strong>{snapshot?.borrowedSlots ?? 0}</strong>
                </span>
                <span>
                  {isZh ? "已冻结" : "Frozen"}: <strong>{snapshot?.frozenCount ?? 0}</strong>
                </span>
              </div>
            </div>

            {/* OS Memory & CPU Governor */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <Cpu className="h-3.5 w-3.5 text-[var(--status-info)]" />
                  <span>{isZh ? "OS 资源压力守护" : "OS Memory & CPU Governor"}</span>
                </div>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${pressureBadgeCls}`}
                >
                  {pressure === "critical"
                    ? isZh
                      ? "内存危险 · 自动冻结"
                      : "Critical · Freezing"
                    : pressure === "warning"
                      ? isZh
                        ? "内存告警 · 回收空闲"
                        : "Warning · Evicting"
                      : isZh
                        ? "压力正常"
                        : "Normal"}
                </span>
              </div>
              <div className="mt-3 space-y-2.5">
                <div>
                  <div className="flex justify-between text-[11px] text-[var(--text-secondary)] tabular-nums">
                    <span>{isZh ? "物理内存占用" : "Physical Memory"}</span>
                    <span>
                      {resources
                        ? `${Math.round(resources.memoryUsedPercent)}% (${formatBytes(resources.usedMemoryBytes)} / ${formatBytes(resources.totalMemoryBytes)})`
                        : "--"}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-hover)]">
                    <div
                      className={`h-full rounded-full transition-all ${
                        pressure === "critical"
                          ? "bg-[var(--status-error)]"
                          : pressure === "warning"
                            ? "bg-[var(--status-warning)]"
                            : "bg-[var(--status-running)]"
                      }`}
                      style={{
                        width: `${Math.min(100, Math.round(resources?.memoryUsedPercent ?? 0))}%`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-[var(--text-secondary)] tabular-nums">
                    <span>{isZh ? "整机 CPU 负载" : "System CPU"}</span>
                    <span>{resources ? `${Math.round(resources.cpuUsagePercent)}%` : "--"}</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-hover)]">
                    <div
                      className="h-full rounded-full bg-[var(--status-info)] transition-all"
                      style={{
                        width: `${Math.min(100, Math.round(resources?.cpuUsagePercent ?? 0))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Prompt Cache Warm Reuse Pool */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <Sparkles className="h-3.5 w-3.5 text-[var(--status-success)]" />
                  <span>{isZh ? "Prompt Cache 复用池" : "Warm Worker Reuse Pool"}</span>
                </div>
                <button
                  type="button"
                  disabled={busyId !== null || (snapshot?.reusableWorkersCount ?? 0) === 0}
                  onClick={() => void handleClearReusePool()}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{isZh ? "清空" : "Clear"}</span>
                </button>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
                  {snapshot?.reusableWorkersCount ?? 0}
                </span>
                <span className="text-xs text-[var(--text-muted)]">
                  {isZh ? "个空闲暖会话可直接命中缓存" : "warm idle worker(s) ready"}
                </span>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
                {isZh
                  ? "60 分钟内同指纹委派自动复用空闲子会话，免冷启动、省重复上下文 Token；内存告警时优先无损回收。"
                  : "Matching delegations reuse warm workers within 60m to preserve Prompt Cache; evicted losslessly under memory warning."}
              </p>
            </div>
          </div>

          {/* 4-Column Fleet Board */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {BOARD_COLUMNS.map((col) => {
              const items = groupedAgents[col.id];
              return (
                <section
                  key={col.id}
                  className="flex min-h-[260px] flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                      <span className={`h-2 w-2 rounded-full ${col.dotCls}`} />
                      <span>{isZh ? col.titleZh : col.titleEn}</span>
                    </div>
                    <span className="rounded-full bg-[var(--bg-hover)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] tabular-nums">
                      {items.length}
                    </span>
                  </div>

                  <div className="flex flex-1 flex-col gap-2 p-2.5">
                    {items.length === 0 ? (
                      <div className="flex flex-1 items-center justify-center py-8 text-[11.5px] text-[var(--text-muted)]">
                        {isZh ? "暂无任务" : "No agents"}
                      </div>
                    ) : (
                      items.map((agent) => (
                        <div
                          key={agent.id}
                          className={`rounded-lg border p-2.5 transition-colors ${
                            agent.needsAttention
                              ? "border-[var(--status-warning)]/60 bg-[var(--status-warning)]/5"
                              : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                                {agent.title}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-[var(--text-muted)]">
                                {agent.projectName && (
                                  <span className="truncate max-w-[120px]">
                                    {agent.projectName}
                                  </span>
                                )}
                                {agent.backendId && (
                                  <span className="rounded bg-[var(--bg-hover)] px-1 py-0.2">
                                    {agent.backendId}
                                  </span>
                                )}
                                {agent.isWorktree && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-[var(--status-approval-soft)] px-1 text-[var(--status-approval)]">
                                    <GitBranch className="h-2.5 w-2.5" />
                                    WT
                                  </span>
                                )}
                                {agent.borrowedSlot && (
                                  <span className="rounded bg-[var(--status-running)]/15 px-1 text-[var(--status-running)]">
                                    {isZh ? "借位" : "Borrow"}
                                  </span>
                                )}
                                {agent.reusableUntil && (
                                  <span className="rounded bg-[var(--status-success)]/15 px-1 text-[var(--status-success)]">
                                    {isZh ? "暖池" : "Warm"}
                                  </span>
                                )}
                              </div>
                            </div>
                            {agent.priority !== "medium" && (
                              <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                                {agent.priority}
                              </span>
                            )}
                          </div>

                          {agent.needsAttention && agent.attentionReason && (
                            <div className="mt-1.5 flex items-center gap-1 rounded bg-[var(--status-warning)]/15 px-1.5 py-1 text-[10.5px] text-[var(--status-warning)]">
                              <ShieldAlert className="h-3 w-3 shrink-0" />
                              <span className="truncate">{agent.attentionReason}</span>
                            </div>
                          )}

                          {agent.queueReason && (
                            <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10.5px] text-[var(--status-warning)]">
                              <Flame className="h-3 w-3 shrink-0" />
                              <span>{formatQueueReason(agent.queueReason, isZh)}</span>
                            </div>
                          )}

                          {agent.lastSteerMessage && (
                            <div className="mt-1.5 flex items-start gap-1 rounded bg-[var(--status-error)]/10 px-1.5 py-1 text-[10px] text-[var(--status-error)]">
                              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span className="line-clamp-2">{agent.lastSteerMessage}</span>
                            </div>
                          )}

                          <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-[var(--border-subtle)]/70 pt-1.5">
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              {agent.pid ? `PID ${agent.pid}` : agent.kind}
                            </span>
                            <div className="flex items-center gap-1">
                              {!agent.id.startsWith("queued:") && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    selectSession(agent.sessionId);
                                    closeBoard();
                                  }}
                                  title={isZh ? "打开会话" : "Open session"}
                                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-1.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              )}
                              {(agent.status === "running" || agent.frozen) && agent.pid && (
                                <button
                                  type="button"
                                  disabled={busyId === agent.id}
                                  onClick={() => void handlePauseOrResume(agent)}
                                  title={
                                    agent.frozen
                                      ? isZh
                                        ? "解冻恢复"
                                        : "Thaw & Resume"
                                      : isZh
                                        ? "无损冻结进程树"
                                        : "Suspend Process Tree"
                                  }
                                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-1.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                                >
                                  {agent.frozen ? (
                                    <Play className="h-3 w-3 text-[var(--status-success)]" />
                                  ) : (
                                    <Pause className="h-3 w-3 text-[var(--status-warning)]" />
                                  )}
                                </button>
                              )}
                              {agent.status === "running" && (
                                <button
                                  type="button"
                                  disabled={busyId === agent.id}
                                  onClick={() => void handleStopAgent(agent)}
                                  title={isZh ? "停止" : "Stop"}
                                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-1.5 text-[10.5px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-40"
                                >
                                  <Square className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Bottom Row: Live File Conflicts & External CLI Process Observer */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Recent File Conflict Resolutions */}
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <Layers className="h-3.5 w-3.5 text-[var(--status-warning)]" />
                  <span>{isZh ? "并行写冲突自动裁决记录" : "Live File-Conflict Steer Log"}</span>
                </div>
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {snapshot?.recentConflicts.length ?? 0}
                </span>
              </div>
              {(snapshot?.recentConflicts.length ?? 0) === 0 ? (
                <p className="mt-3 text-xs text-[var(--text-muted)]">
                  {isZh
                    ? "暂无并发写冲突。共享工作区下多个 Worker 撞文件时会自动按优先级裁决并插话让路。"
                    : "No file collisions recorded. Concurrent shared-workspace edits auto-arbitrate and steer losers to yield."}
                </p>
              ) : (
                <div className="mt-3 flex max-h-56 flex-col gap-2 overflow-y-auto">
                  {(snapshot?.recentConflicts ?? []).map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[11.5px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[var(--text-primary)]">
                          {ev.path}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                            ev.steered
                              ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                              : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                          }`}
                        >
                          {ev.steered
                            ? isZh
                              ? "已自动让路"
                              : "Steered"
                            : isZh
                              ? "已记录"
                              : "Logged"}
                        </span>
                      </div>
                      <div className="mt-1 text-[10.5px] text-[var(--text-secondary)]">
                        {isZh ? "保留" : "Winner"}: <strong>{ev.winnerTitle}</strong> (
                        {ev.winnerPriority}){" · "}
                        {isZh ? "让路" : "Yield"}: {ev.loserTitle} ({ev.loserPriority})
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* External CLI Process Observer & Safe Cleanup */}
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <Terminal className="h-3.5 w-3.5 text-[var(--status-running)]" />
                  <span>{isZh ? "外部本机 CLI 进程观测与清理" : "External CLI Processes"}</span>
                </div>
                <button
                  type="button"
                  disabled={cleaningExt || selectedExternalCount === 0}
                  onClick={() => void handleCleanupExternal()}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/15 disabled:opacity-40"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>
                    {isZh
                      ? `安全清理已选 (${selectedExternalCount})`
                      : `Terminate Selected (${selectedExternalCount})`}
                  </span>
                </button>
              </div>
              {(snapshot?.externalProcesses.length ?? 0) === 0 ? (
                <p className="mt-3 text-xs text-[var(--text-muted)]">
                  {isZh
                    ? "未检测到未托管的外部 AI CLI 进程（Claude / Codex / Gemini / OpenCode 等）。"
                    : "No unmanaged external AI CLI processes detected on host."}
                </p>
              ) : (
                <div className="mt-3 flex max-h-56 flex-col gap-1.5 overflow-y-auto">
                  {(snapshot?.externalProcesses ?? []).map((proc) => (
                    <label
                      key={proc.pid}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs hover:bg-[var(--bg-hover)]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedExtPids[proc.pid])}
                          onChange={(e) =>
                            setSelectedExtPids((prev) => ({
                              ...prev,
                              [proc.pid]: e.target.checked,
                            }))
                          }
                          className="h-3.5 w-3.5 rounded border-[var(--border-strong)]"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-[var(--text-primary)]">
                              {proc.name}
                            </span>
                            <span className="rounded bg-[var(--bg-hover)] px-1.5 py-0.2 text-[10px] uppercase text-[var(--text-secondary)]">
                              {proc.cliKind}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-[var(--text-muted)]">
                            PID {proc.pid}
                            {proc.commandLine ? ` · ${proc.commandLine.slice(0, 48)}` : ""}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {formatBytes(proc.rssBytes)}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
