import type { BotEventTrigger, ScheduledTask } from "@agy-desktop/shared";
import { Clock, Loader2, Play, Power, RefreshCw, ShieldAlert, Webhook, X, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.ts";
import {
  listEventTriggersRpc,
  listScheduledTasksRpc,
  REMOTE_WRITE_PROTECTED_MESSAGE,
  runScheduledTaskNowRpc,
  testFireEventTriggerRpc,
  toggleScheduledTaskRpc,
} from "../../services/mobileOpsApi.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import { mobileRuntime } from "../../stores/slices/runtime.ts";
import { formatRelativeTime } from "../../utils/format.ts";

interface MobileRoutinesSheetProps {
  open: boolean;
  onClose: () => void;
}

type RoutinesTab = "scheduled" | "triggers";

function formatScheduleSummary(task: ScheduledTask): string {
  switch (task.scheduleKind) {
    case "interval":
      return `每 ${task.intervalMinutes ?? 60} 分钟`;
    case "hourly":
      return "每小时";
    case "daily":
      return `每日 ${task.timeOfDay ?? "09:00"}`;
    case "weekly":
      return `每周 ${task.timeOfDay ?? "09:00"}`;
    case "cron":
      return task.cronExpr ? `Cron: ${task.cronExpr}` : "Cron";
    default:
      return "手动触发";
  }
}

export default function MobileRoutinesSheet({ open, onClose }: MobileRoutinesSheetProps) {
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);

  const [tab, setTab] = useState<RoutinesTab>("scheduled");
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [triggers, setTriggers] = useState<BotEventTrigger[]>([]);
  const [testPayload, setTestPayload] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const client = mobileRuntime.activeApiClient;
    if (!client) {
      setError("当前未连接到任何桌面主机");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [taskList, triggerList] = await Promise.all([
        listScheduledTasksRpc(client),
        listEventTriggersRpc(client),
      ]);
      setTasks(taskList);
      setTriggers(triggerList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载自动化任务失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadAll();
  }, [open, loadAll]);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  const handleToggleTask = async (task: ScheduledTask) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`toggle:${task.id}`);
    try {
      const updated = await toggleScheduledTaskRpc(
        client,
        task.id,
        !task.enabled,
        allowRemoteFullAccess,
      );
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      showToast(
        updated.enabled ? `已启用「${updated.name}」` : `已暂停「${updated.name}」`,
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "切换状态失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunTaskNow = async (task: ScheduledTask) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`run:${task.id}`);
    try {
      const res = await runScheduledTaskNowRpc(client, task.id, allowRemoteFullAccess);
      if (!res.ok) {
        throw new Error(res.errorMessage ?? res.errorCode ?? "触发执行失败");
      }
      showToast(`已触发「${task.name}」立即运行`, "success");
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "立即运行失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestFireTrigger = async (trigger: BotEventTrigger) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`fire:${trigger.id}`);
    try {
      const payload = testPayload.trim() || undefined;
      const res = await testFireEventTriggerRpc(
        client,
        { id: trigger.id, payload },
        allowRemoteFullAccess,
      );
      if (!res.ok) {
        throw new Error(res.error ?? "测试触发失败");
      }
      showToast(res.summary ? `已触发：${res.summary}` : `已触发「${trigger.name}」`, "success");
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "测试触发失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const writeDisabled = !allowRemoteFullAccess || busyKey !== null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭自动化面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="定时与事件触发"
        className="safe-pb relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex shrink-0 items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Clock className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[15px] font-bold text-[var(--text-primary)]">
              定时与事件触发
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="刷新自动化列表"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-transform enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-transform enabled:active:scale-[0.96]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Segmented Tab Switcher */}
        <div className="shrink-0 px-4 pt-3">
          <div className="grid grid-cols-2 gap-1.5 rounded-[12px] bg-[var(--bg-subtle)] p-1">
            <button
              type="button"
              onClick={() => setTab("scheduled")}
              className={`min-h-[40px] rounded-[9px] text-[12.5px] font-semibold transition-colors enabled:active:scale-[0.96] ${
                tab === "scheduled"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              定时任务 ({tasks.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("triggers")}
              className={`min-h-[40px] rounded-[9px] text-[12.5px] font-semibold transition-colors enabled:active:scale-[0.96] ${
                tab === "triggers"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              事件触发器 ({triggers.length})
            </button>
          </div>
        </div>

        <div className="overscroll-contain flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
          {!allowRemoteFullAccess ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-[13px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--status-warning-fg)]"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{REMOTE_WRITE_PROTECTED_MESSAGE}</span>
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              aria-live="assertive"
              className="rounded-[13px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]"
            >
              {error}
            </div>
          ) : null}

          {loading && tasks.length === 0 && triggers.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>正在加载自动化配置…</span>
            </div>
          ) : tab === "scheduled" ? (
            tasks.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
                暂无定时任务，请在桌面端创建 Scheduled Routines
              </div>
            ) : (
              <div className="space-y-2.5">
                {tasks.map((task) => (
                  <article
                    key={task.id}
                    className="rounded-[15px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                          {task.name}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                          <span>{formatScheduleSummary(task)}</span>
                          <span>·</span>
                          <span>上次：{formatRelativeTime(task.lastRunAt)}</span>
                          {task.lastStatus ? (
                            <span className="font-mono uppercase">{task.lastStatus}</span>
                          ) : null}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          task.enabled
                            ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                            : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                        }`}
                      >
                        {task.enabled ? "已启用" : "已暂停"}
                      </span>
                    </div>

                    <div className="mt-2 line-clamp-2 text-[12px] text-[var(--text-secondary)]">
                      {task.prompt}
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={writeDisabled}
                        onClick={() => void handleToggleTask(task)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {busyKey === `toggle:${task.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Power className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                        )}
                        <span>{task.enabled ? "暂停" : "启用"}</span>
                      </button>

                      <button
                        type="button"
                        disabled={writeDisabled}
                        onClick={() => void handleRunTaskNow(task)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] bg-[var(--accent-brand)] px-2.5 text-[12px] font-semibold text-[var(--text-on-brand)] transition-transform enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {busyKey === `run:${task.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        <span>立即运行</span>
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )
          ) : (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="mobile-event-trigger-payload"
                  className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
                >
                  测试载荷（可选 JSON / 文本）
                </label>
                <input
                  id="mobile-event-trigger-payload"
                  type="text"
                  value={testPayload}
                  onChange={(e) => setTestPayload(e.target.value)}
                  placeholder='例如：{"event":"ping"}'
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="min-h-[42px] w-full rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:outline-none"
                />
              </div>

              {triggers.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
                  暂无事件触发器（Webhook / 文件监听）
                </div>
              ) : (
                <div className="space-y-2.5">
                  {triggers.map((trigger) => (
                    <article
                      key={trigger.id}
                      className="rounded-[15px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Webhook className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                            <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                              {trigger.name}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                            <span>{trigger.kind === "webhook" ? "Webhook" : "文件监听"}</span>
                            <span>·</span>
                            <span>冷却 {trigger.cooldownSec}s</span>
                            <span>·</span>
                            <span>触发 {trigger.triggerCount} 次</span>
                            {trigger.lastTriggeredAt ? (
                              <>
                                <span>·</span>
                                <span>{formatRelativeTime(trigger.lastTriggeredAt)}</span>
                              </>
                            ) : null}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                            trigger.enabled
                              ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                              : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                          }`}
                        >
                          {trigger.enabled ? "启用" : "停用"}
                        </span>
                      </div>

                      {trigger.lastSummary ? (
                        <div className="mt-2 line-clamp-2 text-[11.5px] text-[var(--text-secondary)]">
                          {trigger.lastSummary}
                        </div>
                      ) : null}

                      <div className="mt-3">
                        <button
                          type="button"
                          disabled={writeDisabled}
                          onClick={() => void handleTestFireTrigger(trigger)}
                          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-semibold text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                        >
                          {busyKey === `fire:${trigger.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Zap className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                          )}
                          <span>测试触发</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
