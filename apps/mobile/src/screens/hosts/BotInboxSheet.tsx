import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type ScheduledTask,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Inbox,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { showToast } from "../../components/ToastHost.tsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import { formatRelativeTime } from "../../utils/format.ts";

export interface BotInboxSheetProps {
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

function formatScheduleFrequency(task: ScheduledTask): string {
  switch (task.scheduleKind) {
    case "daily":
      return `每日 ${task.timeOfDay || "09:00"}`;
    case "interval":
      return `每 ${task.intervalMinutes ?? 60} 分钟`;
    case "weekly": {
      const days =
        task.weekdays.length > 0
          ? task.weekdays.map((d) => WEEKDAY_LABELS[d] ?? `周${d}`).join("、")
          : "每周";
      return `${days} ${task.timeOfDay || "09:00"}`;
    }
    case "cron":
      return `Cron: ${task.cronExpr || "* * * * *"}`;
    default:
      return task.scheduleKind;
  }
}

function getStatusBadge(task: ScheduledTask): { label: string; className: string } {
  if (!task.enabled) {
    return {
      label: "已暂停",
      className: "bg-[var(--bg-active)] text-[var(--text-muted)]",
    };
  }
  switch (task.lastStatus) {
    case "running":
      return {
        label: "运行中",
        className: "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]",
      };
    case "completed":
      return {
        label: "已就绪",
        className: "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]",
      };
    case "failed":
      return {
        label: "上次失败",
        className: "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]",
      };
    case "rejected":
      return {
        label: "已跳过",
        className: "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]",
      };
    default:
      return {
        label: "已启用",
        className: "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]",
      };
  }
}

export default function BotInboxSheet({ onClose, onSelectSession }: BotInboxSheetProps) {
  const longTermMemoryConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const approvals = useMobileStore((s) => s.approvals);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const listScheduledTasks = useMobileStore((s) => s.listScheduledTasks);
  const createScheduledTask = useMobileStore((s) => s.createScheduledTask);
  const runScheduledTaskNow = useMobileStore((s) => s.runScheduledTaskNow);

  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [selectedBotId, setSelectedBotId] = useState<string>("");
  const [taskName, setTaskName] = useState("");
  const [scheduleKind, setScheduleKind] = useState<"daily" | "interval">("daily");
  const [timeOfDay, setTimeOfDay] = useState("09:00");
  const [intervalMinutes, setIntervalMinutes] = useState("60");
  const [prompt, setPrompt] = useState("");

  useEscapeToClose(true, onClose);

  const bots = useMemo<MemoryBotProfile[]>(() => {
    const cfg = longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    return cfg.bots.length > 0 ? cfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
  }, [longTermMemoryConfig]);

  const botNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of bots) map.set(b.id, b.name);
    return map;
  }, [bots]);

  useEffect(() => {
    if (!selectedBotId && bots[0]) {
      setSelectedBotId(bots[0].id);
    }
  }, [bots, selectedBotId]);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listScheduledTasks();
      setTasks(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [listScheduledTasks]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const sortedTasks = useMemo(() => {
    return [...tasks].sort((a, b) => {
      const aHasBot = a.botId ? 1 : 0;
      const bHasBot = b.botId ? 1 : 0;
      if (aHasBot !== bHasBot) return bHasBot - aHasBot;
      return b.updatedAt - a.updatedAt;
    });
  }, [tasks]);

  const pendingApprovals = useMemo(() => {
    const pendingPlans = approvals.plans.filter((p) => p.status === "pending");
    const total = approvals.permissions.length + approvals.asks.length + pendingPlans.length;
    const firstSessionId =
      approvals.permissions[0]?.sessionId ??
      approvals.asks[0]?.sessionId ??
      pendingPlans[0]?.sessionId ??
      null;
    return {
      total,
      permissions: approvals.permissions.length,
      asks: approvals.asks.length,
      plans: pendingPlans.length,
      firstSessionId,
    };
  }, [approvals]);

  const handleRunNow = async (task: ScheduledTask) => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    if (runningTaskId) return;
    setRunningTaskId(task.id);
    try {
      const res = await runScheduledTaskNow(task.id);
      if (res.ok) {
        showToast(`已触发「${task.name}」立即运行`, "success");
        void loadTasks();
        const targetSid = res.run?.sessionId ?? task.boundSessionId;
        if (targetSid) {
          onSelectSession(targetSid);
          onClose();
        }
      } else {
        showToast(res.errorMessage || "触发运行失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleCreateTask = async () => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    const trimmedName = taskName.trim();
    const trimmedPrompt = prompt.trim();
    if (!trimmedName) {
      showToast("请输入定时任务名称", "warn");
      return;
    }
    if (!trimmedPrompt) {
      showToast("请输入任务提示词", "warn");
      return;
    }
    const parsedInterval = Number.parseInt(intervalMinutes, 10);
    if (scheduleKind === "interval" && (!Number.isFinite(parsedInterval) || parsedInterval < 5)) {
      showToast("间隔分钟数需至少 5 分钟", "warn");
      return;
    }
    setCreating(true);
    try {
      const bot = bots.find((b) => b.id === selectedBotId) ?? null;
      await createScheduledTask({
        name: trimmedName,
        projectId: null,
        botId: bot?.id ?? null,
        prompt: trimmedPrompt,
        scheduleKind,
        timeOfDay: scheduleKind === "daily" ? timeOfDay || "09:00" : null,
        intervalMinutes: scheduleKind === "interval" ? parsedInterval : null,
        modelId: bot?.modelId ?? null,
        sessionStrategy: "reuse",
        enabled: true,
      });
      showToast(`已创建定时任务「${trimmedName}」`, "success");
      setTaskName("");
      setPrompt("");
      setCreateOpen(false);
      await loadTasks();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCreating(false);
    }
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
    }
  };

  const sheet = (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭 Bot 动态与定时任务面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bot 动态与定时 Routines"
        className="relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--border-subtle)]" />

        {/* Header */}
        <div className="hairline-b flex shrink-0 items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <Inbox className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-[15.5px] font-bold text-[var(--text-primary)]">
                Bot 动态与定时 Routines
              </div>
              <div className="truncate text-[11.5px] text-[var(--text-muted)]">
                管理 Bot 定时巡检任务与待审批动态
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-label="刷新定时任务"
              disabled={loading}
              onClick={() => void loadTasks()}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="safe-pb flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-4 py-3.5">
          {/* Pending Approvals Alert Card */}
          {pendingApprovals.total > 0 ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3.5 py-3"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning-fg)]" />
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[var(--status-warning-fg)]">
                    有 {pendingApprovals.total} 项待审批动态
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--status-warning-fg)] opacity-85">
                    权限 {pendingApprovals.permissions} · 提问 {pendingApprovals.asks} · 方案{" "}
                    {pendingApprovals.plans}
                  </div>
                </div>
              </div>
              {pendingApprovals.firstSessionId ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!pendingApprovals.firstSessionId) return;
                    onSelectSession(pendingApprovals.firstSessionId);
                    onClose();
                  }}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-[10px] bg-[var(--bg-surface)] px-3 text-[12px] font-semibold text-[var(--text-primary)] shadow-[var(--shadow-card)] transition-colors enabled:active:scale-[0.96]"
                >
                  <span>立即处理</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Collapsible Quick Create Form */}
          <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
            <button
              type="button"
              aria-expanded={createOpen}
              onClick={() => setCreateOpen((v) => !v)}
              className="flex min-h-[46px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors enabled:active:scale-[0.98]"
            >
              <span className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                <Plus className="h-4 w-4 text-[var(--accent-brand)]" />
                <span>快速新增 Bot 定时任务</span>
              </span>
              {createOpen ? (
                <ChevronUp className="h-4 w-4 text-[var(--text-muted)]" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
              )}
            </button>

            {createOpen ? (
              <div className="hairline-t space-y-3 px-3.5 py-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="inbox-routine-bot"
                      className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
                    >
                      绑定 Bot
                    </label>
                    <select
                      id="inbox-routine-bot"
                      value={selectedBotId}
                      onChange={(e) => setSelectedBotId(e.target.value)}
                      className="min-h-[42px] w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none focus:border-[var(--border-accent)]"
                    >
                      {bots.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="inbox-routine-name"
                      className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
                    >
                      任务名称
                    </label>
                    <input
                      id="inbox-routine-name"
                      type="text"
                      value={taskName}
                      onChange={(e) => setTaskName(e.target.value)}
                      onKeyDown={handleInputKeyDown}
                      placeholder="例如：每日晨报汇总"
                      className="min-h-[42px] w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none focus:border-[var(--border-accent)]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <span className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                      触发频率
                    </span>
                    <div className="grid grid-cols-2 gap-1 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
                      <button
                        type="button"
                        aria-pressed={scheduleKind === "daily"}
                        onClick={() => setScheduleKind("daily")}
                        className={`min-h-[36px] rounded-[8px] text-[12px] font-medium transition-colors enabled:active:scale-[0.96] ${
                          scheduleKind === "daily"
                            ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                            : "text-[var(--text-secondary)]"
                        }`}
                      >
                        每日定时
                      </button>
                      <button
                        type="button"
                        aria-pressed={scheduleKind === "interval"}
                        onClick={() => setScheduleKind("interval")}
                        className={`min-h-[36px] rounded-[8px] text-[12px] font-medium transition-colors enabled:active:scale-[0.96] ${
                          scheduleKind === "interval"
                            ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                            : "text-[var(--text-secondary)]"
                        }`}
                      >
                        固定间隔
                      </button>
                    </div>
                  </div>

                  <div>
                    {scheduleKind === "daily" ? (
                      <>
                        <label
                          htmlFor="inbox-routine-time"
                          className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
                        >
                          每日时间
                        </label>
                        <input
                          id="inbox-routine-time"
                          type="time"
                          value={timeOfDay}
                          onChange={(e) => setTimeOfDay(e.target.value)}
                          className="min-h-[44px] w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none focus:border-[var(--border-accent)]"
                        />
                      </>
                    ) : (
                      <>
                        <label
                          htmlFor="inbox-routine-interval"
                          className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
                        >
                          间隔（分钟）
                        </label>
                        <input
                          id="inbox-routine-interval"
                          type="number"
                          min={5}
                          max={1440}
                          value={intervalMinutes}
                          onChange={(e) => setIntervalMinutes(e.target.value)}
                          onKeyDown={handleInputKeyDown}
                          className="min-h-[44px] w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none focus:border-[var(--border-accent)]"
                        />
                      </>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="inbox-routine-prompt"
                    className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
                  >
                    定时执行提示词
                  </label>
                  <textarea
                    id="inbox-routine-prompt"
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="描述该 Bot 每次定时触发时要执行的指令…"
                    className="w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-accent)]"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={creating || !allowRemoteFullAccess}
                    onClick={() => void handleCreateTask()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[11px] bg-[var(--accent-brand)] px-4 text-[13px] font-semibold text-[var(--accent-brand-fg)] transition-opacity enabled:active:scale-[0.96] disabled:opacity-45"
                  >
                    {creating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Plus className="h-4 w-4" />
                    )}
                    <span>{creating ? "创建中…" : "一键创建"}</span>
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          {/* Scheduled Tasks List */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-0.5 text-[11.5px] font-semibold text-[var(--text-secondary)]">
              <span>定时任务列表（Bot Routines 优先）</span>
              <span className="font-mono tabular-nums text-[var(--text-muted)]">
                {sortedTasks.length}
              </span>
            </div>

            {loading && sortedTasks.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                <span>正在加载定时任务…</span>
              </div>
            ) : error ? (
              <div
                role="alert"
                className="rounded-[13px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3.5 py-3 text-[12.5px] text-[var(--status-error-fg)]"
              >
                {error}
              </div>
            ) : sortedTasks.length === 0 ? (
              <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
                暂无定时任务，点击上方「快速新增 Bot 定时任务」开始自动化巡检。
              </div>
            ) : (
              <div className="space-y-2.5">
                {sortedTasks.map((task) => {
                  const badge = getStatusBadge(task);
                  const boundBotName = task.botId
                    ? (botNameById.get(task.botId) ?? task.botId)
                    : null;
                  const isTriggering = runningTaskId === task.id;
                  return (
                    <div
                      key={task.id}
                      className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                              {task.name}
                            </span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3 shrink-0" />
                              <span>{formatScheduleFrequency(task)}</span>
                            </span>
                            {boundBotName ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-brand-text)]">
                                <Bot className="h-3 w-3 shrink-0" />
                                <span className="max-w-[120px] truncate">{boundBotName}</span>
                              </span>
                            ) : null}
                            {task.lastRunAt ? (
                              <span>上次 {formatRelativeTime(task.lastRunAt)}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      {task.prompt ? (
                        <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                          {task.prompt}
                        </p>
                      ) : null}

                      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
                        {task.boundSessionId ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (!task.boundSessionId) return;
                              onSelectSession(task.boundSessionId);
                              onClose();
                            }}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96]"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                            <span>打开会话</span>
                          </button>
                        ) : null}

                        <button
                          type="button"
                          disabled={isTriggering || !allowRemoteFullAccess}
                          onClick={() => void handleRunNow(task)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-3 text-[12px] font-semibold text-[var(--accent-brand-text)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                        >
                          {isTriggering ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          <span>{isTriggering ? "运行中…" : "立即运行"}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(sheet, document.body);
  }
  return sheet;
}
