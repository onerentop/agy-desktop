import type { IssueTrigger, IssueTriggerRun, ReviewQueueItem } from "@agy-desktop/shared";
import { ArrowLeft, Inbox, Loader2, Plus, RefreshCw, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ThemedSelect } from "../../components/ThemedSelect.tsx";
import { useAppStore } from "../../stores/appStore.ts";
import { IssueTriggerCard } from "./IssueTriggerCard.tsx";
import { IssueTriggerForm } from "./IssueTriggerForm.tsx";
import { ReviewQueueCard } from "./ReviewQueueCard.tsx";
import type {
  QueueStatusFilter,
  TriggerFormDraft,
  TriggerPollFeedback,
} from "./reviewQueueUtils.ts";
import { createEmptyTriggerDraft, openExternal, triggerToFormDraft } from "./reviewQueueUtils.ts";

export function ReviewQueuePage() {
  const config = useAppStore((s) => s.config);
  const allProjects = useAppStore((s) => s.allProjects);
  const projects = useAppStore((s) => s.projects);
  const backends = useAppStore((s) => s.backends);
  const reviewQueueTab = useAppStore((s) => s.reviewQueueTab);
  const setReviewQueueTab = useAppStore((s) => s.setReviewQueueTab);
  const closeReviewQueue = useAppStore((s) => s.closeReviewQueue);
  const selectSession = useAppStore((s) => s.selectSession);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const refreshReviewQueueCount = useAppStore((s) => s.refreshReviewQueueCount);
  const loadBackends = useAppStore((s) => s.loadBackends);
  const showToast = useAppStore((s) => s.showToast);

  // Tab 1: Review Queue state
  const [queueItems, setQueueItems] = useState<ReviewQueueItem[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<QueueStatusFilter>("all");
  const [projectFilter, setProjectFilter] = useState<string>("__all__");
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);

  // Tab 2: Issue Triggers state
  const [triggers, setTriggers] = useState<IssueTrigger[]>([]);
  const [triggersLoading, setTriggersLoading] = useState(false);
  const [triggersError, setTriggersError] = useState<string | null>(null);
  const [triggerProjectFilter, setTriggerProjectFilter] = useState<string>("__all__");
  const [busyTriggerId, setBusyTriggerId] = useState<string | null>(null);
  const [pollFeedbackById, setPollFeedbackById] = useState<Record<string, TriggerPollFeedback>>({});
  const [expandedRunsByTrigger, setExpandedRunsByTrigger] = useState<Record<string, boolean>>({});
  const [runsByTrigger, setRunsByTrigger] = useState<Record<string, IssueTriggerRun[]>>({});
  const [runsLoadingByTrigger, setRunsLoadingByTrigger] = useState<Record<string, boolean>>({});
  const [retryingRunId, setRetryingRunId] = useState<string | null>(null);
  const [confirmDeleteTriggerId, setConfirmDeleteTriggerId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const queueReqSeqRef = useRef(0);
  const triggersReqSeqRef = useRef(0);
  const expandedRunsByTriggerRef = useRef(expandedRunsByTrigger);
  expandedRunsByTriggerRef.current = expandedRunsByTrigger;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Trigger create/edit form
  const [formOpen, setFormOpen] = useState(false);
  const [formSaving, setFormSaving] = useState(false);
  const [formDraft, setFormDraft] = useState<TriggerFormDraft>(() =>
    createEmptyTriggerDraft(projects[0]?.id ?? allProjects[0]?.id ?? ""),
  );

  const projectNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProjects) {
      map.set(p.id, p.name);
    }
    return map;
  }, [allProjects]);

  const backendNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of backends) {
      map.set(b.id, b.label || b.id);
    }
    return map;
  }, [backends]);

  const loadQueue = useCallback(async () => {
    const seq = ++queueReqSeqRef.current;
    setQueueLoading(true);
    setQueueError(null);
    try {
      const list = await window.agyDesktop.reviewQueue.list({
        projectId: projectFilter === "__all__" ? undefined : projectFilter,
      });
      if (!mountedRef.current || seq !== queueReqSeqRef.current) return;
      setQueueItems(list);
      void refreshReviewQueueCount();
    } catch (err) {
      if (!mountedRef.current || seq !== queueReqSeqRef.current) return;
      setQueueError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current && seq === queueReqSeqRef.current) {
        setQueueLoading(false);
      }
    }
  }, [projectFilter, refreshReviewQueueCount]);

  const loadTriggers = useCallback(async () => {
    const seq = ++triggersReqSeqRef.current;
    setTriggersLoading(true);
    setTriggersError(null);
    try {
      const list = await window.agyDesktop.issueTriggers.list(
        triggerProjectFilter === "__all__" ? undefined : triggerProjectFilter,
      );
      if (!mountedRef.current || seq !== triggersReqSeqRef.current) return;
      setTriggers(list);
    } catch (err) {
      if (!mountedRef.current || seq !== triggersReqSeqRef.current) return;
      setTriggersError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current && seq === triggersReqSeqRef.current) {
        setTriggersLoading(false);
      }
    }
  }, [triggerProjectFilter]);

  const loadTriggerRuns = useCallback(
    async (triggerId: string) => {
      setRunsLoadingByTrigger((prev) => ({ ...prev, [triggerId]: true }));
      try {
        const runs = await window.agyDesktop.issueTriggers.listRuns(triggerId, 15);
        if (!mountedRef.current) return;
        setRunsByTrigger((prev) => ({ ...prev, [triggerId]: runs }));
      } catch (err) {
        if (!mountedRef.current) return;
        showToast(err instanceof Error ? err.message : String(err), "error");
      } finally {
        if (mountedRef.current) {
          setRunsLoadingByTrigger((prev) => ({ ...prev, [triggerId]: false }));
        }
      }
    },
    [showToast],
  );

  useEffect(() => {
    void loadBackends();
  }, [loadBackends]);

  useEffect(() => {
    if (reviewQueueTab === "queue") {
      void loadQueue();
    } else {
      void loadTriggers();
    }
  }, [reviewQueueTab, loadQueue, loadTriggers]);

  const projectFilterOptions = useMemo(
    () => [
      { value: "__all__", label: "全部项目" },
      ...allProjects.map((p) => ({
        value: p.id,
        label: p.archived ? `${p.name} (已归档)` : p.name,
      })),
    ],
    [allProjects],
  );

  const activeProjectOptions = useMemo(() => {
    const base = projects.length > 0 ? projects : allProjects;
    return base.map((p) => ({ value: p.id, label: p.name }));
  }, [projects, allProjects]);

  const backendSelectOptions = useMemo(
    () => [
      { value: "", label: "跟随全局默认" },
      ...backends
        .filter((b) => b.enabled !== false)
        .map((b) => ({
          value: b.id,
          label: config.defaultBackendId === b.id ? `${b.label} (默认)` : b.label,
        })),
    ],
    [backends, config.defaultBackendId],
  );

  // Queue status counts
  const statusCounts = useMemo(() => {
    const counts = {
      all: queueItems.length,
      ready_for_review: 0,
      running: 0,
      pr_created: 0,
      checks_failed: 0,
    };
    for (const item of queueItems) {
      if (item.status === "ready_for_review") counts.ready_for_review += 1;
      else if (item.status === "running") counts.running += 1;
      else if (item.status === "pr_created") counts.pr_created += 1;
      else if (item.status === "checks_failed") counts.checks_failed += 1;
    }
    return counts;
  }, [queueItems]);

  const filteredQueueItems = useMemo(() => {
    if (statusFilter === "all") return queueItems;
    return queueItems.filter((item) => item.status === statusFilter);
  }, [queueItems, statusFilter]);

  // Queue Item Actions
  const handleInspectDiff = async (sessionId: string) => {
    if (!sessionId) return;
    await selectSession(sessionId);
    closeReviewQueue();
    setWorkPanelOpen(true, "review");
  };

  const handleOpenSession = async (sessionId: string) => {
    if (!sessionId) return;
    await selectSession(sessionId);
    closeReviewQueue();
  };

  const handleRunChecks = async (item: ReviewQueueItem) => {
    setBusyActionKey(`checks:${item.id}`);
    try {
      const res = await window.agyDesktop.reviewQueue.runChecks(item.id);
      if (res.ok) {
        const passed = res.result?.allPassed ?? true;
        showToast(
          passed ? "Checks 检查全部通过" : "Checks 检查存在失败项",
          passed ? "success" : "error",
        );
      } else {
        showToast(res.error || "执行 Checks 失败", "error");
      }
      await loadQueue();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleCreatePr = async (item: ReviewQueueItem, draft: boolean) => {
    setBusyActionKey(`pr:${draft ? "draft" : "ready"}:${item.id}`);
    try {
      const res = await window.agyDesktop.reviewQueue.createPr({
        itemId: item.id,
        draft,
      });
      if (res.ok) {
        showToast(
          res.url ? `${draft ? "Draft PR" : "PR"} 创建成功` : `${draft ? "Draft PR" : "PR"} 已创建`,
          "success",
        );
        if (res.url) openExternal(res.url, showToast);
      } else if (res.fallbackCompareUrl) {
        showToast(res.error || "未能直接创建 PR，已打开对比链接", "info");
        openExternal(res.fallbackCompareUrl, showToast);
      } else {
        showToast(res.error || "创建 PR 失败", "error");
      }
      await loadQueue();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleMergeWorktree = async (item: ReviewQueueItem) => {
    setBusyActionKey(`merge:${item.id}`);
    try {
      const res = await window.agyDesktop.reviewQueue.mergeWorktree({ itemId: item.id });
      if (res.ok) {
        showToast(res.message || "Worktree 分支已合并", "success");
      } else if (res.conflicted) {
        showToast(`合并存在冲突 (${res.conflictFiles.length} 个文件): ${res.message}`, "error");
      } else {
        showToast(res.message || "合并分支失败", "error");
      }
      await loadQueue();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleFixChecksWithAi = async (item: ReviewQueueItem) => {
    setBusyActionKey(`fix:${item.id}`);
    try {
      const res = await window.agyDesktop.reviewQueue.fixChecksWithAi(item.id);
      if (res.ok) {
        showToast("已派发 AI 修复失败的 Checks，正在跳转到会话…", "success");
        const targetSessionId = res.sessionId || item.sessionId;
        await loadQueue();
        if (targetSessionId) {
          await handleOpenSession(targetSessionId);
        }
      } else {
        showToast(res.error || "派发 AI 修复失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleDismiss = async (item: ReviewQueueItem) => {
    setBusyActionKey(`dismiss:${item.id}`);
    try {
      await window.agyDesktop.reviewQueue.dismiss(item.id);
      showToast("已从审阅队列中驳回", "info");
      await loadQueue();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyActionKey(null);
    }
  };

  // Trigger Actions
  const openCreateTriggerForm = () => {
    const defaultProjId =
      triggerProjectFilter !== "__all__"
        ? triggerProjectFilter
        : (projects[0]?.id ?? allProjects[0]?.id ?? "");
    setFormDraft(createEmptyTriggerDraft(defaultProjId));
    setFormOpen(true);
  };

  const openEditTriggerForm = (trigger: IssueTrigger) => {
    setFormDraft(triggerToFormDraft(trigger));
    setFormOpen(true);
  };

  const handleSaveTriggerForm = async () => {
    const trimmedName = formDraft.name.trim();
    if (!trimmedName) {
      showToast("请输入规则名称", "error");
      return;
    }
    if (!formDraft.projectId) {
      showToast("请选择所属项目", "error");
      return;
    }

    const labelFilter = formDraft.labelFilterText
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const assigneeFilter = formDraft.assigneeFilter.trim() || null;
    const pollIntervalSeconds = Math.max(
      30,
      Math.min(86400, Number(formDraft.pollIntervalSeconds) || 300),
    );
    const maxConcurrentRuns = Math.max(1, Math.min(10, Number(formDraft.maxConcurrentRuns) || 2));
    const backendId = formDraft.backendId.trim() || null;
    const promptTemplate = formDraft.promptTemplate.trim() || null;

    setFormSaving(true);
    try {
      if (formDraft.id) {
        await window.agyDesktop.issueTriggers.update({
          id: formDraft.id,
          name: trimmedName,
          enabled: formDraft.enabled,
          labelFilter,
          assigneeFilter,
          pollIntervalSeconds,
          maxConcurrentRuns,
          backendId,
          autoRunChecks: formDraft.autoRunChecks,
          autoCreateDraftPr: formDraft.autoCreateDraftPr,
          promptTemplate,
        });
        showToast("触发器已更新", "success");
      } else {
        await window.agyDesktop.issueTriggers.create({
          projectId: formDraft.projectId,
          name: trimmedName,
          provider: formDraft.provider,
          enabled: formDraft.enabled,
          labelFilter,
          assigneeFilter,
          pollIntervalSeconds,
          maxConcurrentRuns,
          backendId,
          autoRunChecks: formDraft.autoRunChecks,
          autoCreateDraftPr: formDraft.autoCreateDraftPr,
          promptTemplate,
        });
        showToast("触发器已创建", "success");
      }
      setFormOpen(false);
      await loadTriggers();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setFormSaving(false);
    }
  };

  const handleToggleTriggerEnabled = async (trigger: IssueTrigger) => {
    setBusyTriggerId(trigger.id);
    try {
      await window.agyDesktop.issueTriggers.update({
        id: trigger.id,
        enabled: !trigger.enabled,
      });
      await loadTriggers();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyTriggerId(null);
    }
  };

  const handlePollTriggerNow = async (trigger: IssueTrigger) => {
    setBusyTriggerId(trigger.id);
    try {
      const res = await window.agyDesktop.issueTriggers.pollNow(trigger.id);
      setPollFeedbackById((prev) => ({
        ...prev,
        [trigger.id]: {
          ok: res.ok,
          triggeredCount: res.triggeredCount,
          error: res.error,
          at: Date.now(),
        },
      }));
      if (res.ok) {
        showToast(
          res.triggeredCount > 0
            ? `扫描完成，触发了 ${res.triggeredCount} 个 Issue 任务`
            : "扫描完成，暂无新匹配的 Issue",
          res.triggeredCount > 0 ? "success" : "info",
        );
      } else {
        showToast(res.error || "扫描失败", "error");
      }
      await loadTriggers();
      void refreshReviewQueueCount();
      if (expandedRunsByTriggerRef.current[trigger.id]) {
        await loadTriggerRuns(trigger.id);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPollFeedbackById((prev) => ({
        ...prev,
        [trigger.id]: {
          ok: false,
          triggeredCount: 0,
          error: message,
          at: Date.now(),
        },
      }));
      showToast(message, "error");
    } finally {
      setBusyTriggerId(null);
    }
  };

  const handleRetryTriggerRun = async (triggerId: string, run: IssueTriggerRun) => {
    setRetryingRunId(run.id);
    try {
      const res = await window.agyDesktop.issueTriggers.retryRun(run.id);
      if (res.ok) {
        showToast(`已重新派发 ${run.issueKey} 任务`, "success");
      } else {
        showToast(res.error || "重试失败", "error");
      }
      await Promise.all([loadTriggerRuns(triggerId), loadQueue()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current) {
        setRetryingRunId(null);
      }
    }
  };

  const handleDeleteTrigger = async (triggerId: string) => {
    setBusyTriggerId(triggerId);
    try {
      await window.agyDesktop.issueTriggers.remove(triggerId);
      setConfirmDeleteTriggerId(null);
      showToast("触发器已删除", "info");
      await loadTriggers();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyTriggerId(null);
    }
  };

  const toggleTriggerRuns = (triggerId: string) => {
    const next = !expandedRunsByTrigger[triggerId];
    setExpandedRunsByTrigger((prev) => ({ ...prev, [triggerId]: next }));
    if (next) {
      void loadTriggerRuns(triggerId);
    }
  };

  const statusFilterPills: Array<{ id: QueueStatusFilter; label: string; count: number }> = [
    { id: "all", label: "全部", count: statusCounts.all },
    { id: "ready_for_review", label: "待审阅", count: statusCounts.ready_for_review },
    { id: "running", label: "运行中", count: statusCounts.running },
    { id: "pr_created", label: "已建 PR", count: statusCounts.pr_created },
    { id: "checks_failed", label: "检查失败", count: statusCounts.checks_failed },
  ];

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Top Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={closeReviewQueue}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回对话</span>
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">审阅队列</h1>
            <p className="truncate text-[11px] text-[var(--text-muted)]">
              统一审阅自动任务、定时任务与 Worktree 变更，管理 Issue 自动触发规则
            </p>
          </div>
        </div>

        {/* Dual Tab Switcher */}
        <div className="flex shrink-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setReviewQueueTab("queue")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition-colors ${
              reviewQueueTab === "queue"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Inbox className="h-3.5 w-3.5" />
            <span>待审阅队列</span>
            {statusCounts.ready_for_review + statusCounts.checks_failed > 0 && (
              <span className="rounded-full bg-[var(--status-warning)]/20 px-1.5 py-0.2 text-[10px] font-semibold text-[var(--status-warning)]">
                {statusCounts.ready_for_review + statusCounts.checks_failed}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setReviewQueueTab("triggers")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition-colors ${
              reviewQueueTab === "triggers"
                ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            <span>Issue 自动触发器</span>
          </button>
        </div>
      </div>

      {/* Tab 1: Review Queue */}
      {reviewQueueTab === "queue" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Filter Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-5 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {statusFilterPills.map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
                    statusFilter === pill.id
                      ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                    {pill.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <ThemedSelect
                compact
                ariaLabel="按项目筛选审阅队列"
                value={projectFilter}
                options={projectFilterOptions}
                onChange={setProjectFilter}
              />
              <button
                type="button"
                disabled={queueLoading}
                onClick={() => void loadQueue()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${queueLoading ? "animate-spin" : ""}`} />
                <span>刷新</span>
              </button>
            </div>
          </div>

          {/* Queue Cards List */}
          <div className="flex-1 overflow-y-auto p-5">
            {queueError && (
              <div className="mb-4 rounded-xl border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-4 py-3 text-xs text-[var(--status-error)]">
                {queueError}
              </div>
            )}

            {queueLoading && queueItems.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>正在加载审阅队列…</span>
              </div>
            ) : filteredQueueItems.length === 0 ? (
              <div className="mx-auto flex max-w-md flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--ds-tile)] px-6 py-14 text-center">
                <Inbox className="mb-3 h-8 w-8 text-[var(--text-muted)]" />
                <div className="text-sm font-medium text-[var(--text-primary)]">
                  当前没有待审阅项
                </div>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  通过 Issue 自动触发器、定时任务或 Worktree 隔离会话产生的代码变更会汇总到这里。
                </p>
                <button
                  type="button"
                  onClick={() => setReviewQueueTab("triggers")}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>配置 Issue 自动触发器</span>
                </button>
              </div>
            ) : (
              <div className="mx-auto flex max-w-5xl flex-col gap-3">
                {filteredQueueItems.map((item) => {
                  const backendLabel = item.backendId
                    ? (backendNameMap.get(item.backendId) ?? item.backendId)
                    : "";
                  return (
                    <ReviewQueueCard
                      key={item.id}
                      item={item}
                      backendLabel={backendLabel}
                      busyActionKey={busyActionKey}
                      showToast={showToast}
                      onOpenSession={(sessionId) => void handleOpenSession(sessionId)}
                      onInspectDiff={(sessionId) => void handleInspectDiff(sessionId)}
                      onRunChecks={(queueItem) => void handleRunChecks(queueItem)}
                      onCreatePr={(queueItem, draft) => void handleCreatePr(queueItem, draft)}
                      onMergeWorktree={(queueItem) => void handleMergeWorktree(queueItem)}
                      onFixChecksWithAi={(queueItem) => void handleFixChecksWithAi(queueItem)}
                      onDismiss={(queueItem) => void handleDismiss(queueItem)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Tab 2: Issue Auto Triggers */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-5 py-2.5">
            <div className="text-xs text-[var(--text-secondary)]">
              共{" "}
              <span className="font-mono font-medium text-[var(--text-primary)]">
                {triggers.length}
              </span>{" "}
              条自动触发规则
            </div>
            <div className="flex items-center gap-2">
              <ThemedSelect
                compact
                ariaLabel="按项目筛选触发器"
                value={triggerProjectFilter}
                options={projectFilterOptions}
                onChange={setTriggerProjectFilter}
              />
              <button
                type="button"
                disabled={triggersLoading}
                onClick={() => void loadTriggers()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${triggersLoading ? "animate-spin" : ""}`} />
                <span>刷新</span>
              </button>
              <button
                type="button"
                onClick={openCreateTriggerForm}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建触发器</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            <div className="mx-auto flex max-w-5xl flex-col gap-4">
              {triggersError && (
                <div className="rounded-xl border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-4 py-3 text-xs text-[var(--status-error)]">
                  {triggersError}
                </div>
              )}

              {/* Create / Edit Form Card */}
              {formOpen && (
                <IssueTriggerForm
                  formDraft={formDraft}
                  setFormDraft={setFormDraft}
                  formSaving={formSaving}
                  activeProjectOptions={activeProjectOptions}
                  backendSelectOptions={backendSelectOptions}
                  onClose={() => setFormOpen(false)}
                  onSave={() => void handleSaveTriggerForm()}
                />
              )}

              {/* Triggers List */}
              {triggersLoading && triggers.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--text-muted)]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在加载触发器…</span>
                </div>
              ) : triggers.length === 0 ? (
                <div className="mx-auto flex max-w-md flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--ds-tile)] px-6 py-14 text-center">
                  <Zap className="mb-3 h-8 w-8 text-[var(--text-muted)]" />
                  <div className="text-sm font-medium text-[var(--text-primary)]">
                    尚未配置 Issue 自动触发器
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    自动轮询 GitHub / Linear 工单，匹配标签后在隔离 Worktree 中拉起 AI
                    任务并汇入审阅队列。
                  </p>
                  <button
                    type="button"
                    onClick={openCreateTriggerForm}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新建第一条触发器</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {triggers.map((trigger) => {
                    const projectName = projectNameMap.get(trigger.projectId) ?? trigger.projectId;
                    const backendLabel = trigger.backendId
                      ? (backendNameMap.get(trigger.backendId) ?? trigger.backendId)
                      : "跟随全局默认";
                    return (
                      <IssueTriggerCard
                        key={trigger.id}
                        trigger={trigger}
                        projectName={projectName}
                        backendLabel={backendLabel}
                        isBusy={busyTriggerId === trigger.id}
                        isConfirmDelete={confirmDeleteTriggerId === trigger.id}
                        pollFeedback={pollFeedbackById[trigger.id]}
                        runsExpanded={Boolean(expandedRunsByTrigger[trigger.id])}
                        runs={runsByTrigger[trigger.id] ?? []}
                        runsLoading={Boolean(runsLoadingByTrigger[trigger.id])}
                        retryingRunId={retryingRunId}
                        showToast={showToast}
                        onToggleEnabled={(t) => void handleToggleTriggerEnabled(t)}
                        onPollNow={(t) => void handlePollTriggerNow(t)}
                        onEdit={openEditTriggerForm}
                        onRequestDelete={setConfirmDeleteTriggerId}
                        onConfirmDelete={(id) => void handleDeleteTrigger(id)}
                        onCancelDelete={() => setConfirmDeleteTriggerId(null)}
                        onToggleRuns={toggleTriggerRuns}
                        onRetryRun={(id, run) => void handleRetryTriggerRun(id, run)}
                        onOpenSession={(sessionId) => void handleOpenSession(sessionId)}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
