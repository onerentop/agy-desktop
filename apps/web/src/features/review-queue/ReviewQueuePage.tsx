import type {
  IssueTrackerProvider,
  IssueTrigger,
  IssueTriggerRun,
  ReviewQueueItem,
  ReviewQueueSource,
  ReviewQueueStatus,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Inbox,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ThemedSelect } from "../../components/ThemedSelect.tsx";
import { useAppStore } from "../../stores/appStore.ts";

type QueueStatusFilter = "all" | "ready_for_review" | "running" | "pr_created" | "checks_failed";

function formatRelativeTime(ts: number | null | undefined): string {
  if (!ts) return "从未";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} 天前`;
  return new Date(ts).toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type ToastFn = (message: string, kind?: "info" | "success" | "error") => void;

function openExternal(url: string, showToast?: ToastFn) {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    showToast?.("仅支持打开 http:// 或 https:// 外部链接", "error");
    return;
  }
  void window.agyDesktop.gitDelivery.openExternalUrl(trimmed).catch((err) => {
    showToast?.(err instanceof Error ? err.message : "无法打开外部链接", "error");
  });
}

function SourceBadge({ source }: { source: ReviewQueueSource }) {
  if (source === "issue_trigger") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
        <Zap className="h-3 w-3 text-[var(--status-warning)]" />
        <span>Issue 自动任务</span>
      </span>
    );
  }
  if (source === "scheduled") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
        <CalendarClock className="h-3 w-3 text-[var(--status-running)]" />
        <span>定时任务</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
      <GitBranch className="h-3 w-3 text-[var(--text-muted)]" />
      <span>Worktree</span>
    </span>
  );
}

function QueueStatusBadge({ status }: { status: ReviewQueueStatus }) {
  switch (status) {
    case "running":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-running)]">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>运行中</span>
        </span>
      );
    case "ready_for_review":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]">
          <Inbox className="h-3 w-3" />
          <span>待审阅</span>
        </span>
      );
    case "pr_created":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
          <GitPullRequest className="h-3 w-3" />
          <span>已建 PR</span>
        </span>
      );
    case "checks_failed":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-error)]">
          <AlertTriangle className="h-3 w-3" />
          <span>检查失败</span>
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-error)]">
          <XCircle className="h-3 w-3" />
          <span>执行失败</span>
        </span>
      );
    case "merged":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
          <GitMerge className="h-3 w-3" />
          <span>已合并</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
          <span>已驳回</span>
        </span>
      );
  }
}

function ChecksStatusBadge({
  status,
}: {
  status: ReviewQueueItem["checksStatus"] | IssueTriggerRun["checksStatus"];
}) {
  if (!status) return null;
  if (status === "passed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-success)]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-success)]">
        <CheckCircle2 className="h-3 w-3" />
        <span>Checks 通过</span>
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-error)]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-error)]">
        <XCircle className="h-3 w-3" />
        <span>Checks 失败</span>
      </span>
    );
  }
  if (status === "running") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-running)]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-running)]">
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>Checks 运行中</span>
      </span>
    );
  }
  if (status === "pending") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)]">
        <Clock className="h-3 w-3" />
        <span>Checks 待运行</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)]">
      <span>Checks 已跳过</span>
    </span>
  );
}

interface TriggerFormDraft {
  id: string | null;
  projectId: string;
  name: string;
  provider: IssueTrackerProvider;
  labelFilterText: string;
  assigneeFilter: string;
  pollIntervalSeconds: number;
  maxConcurrentRuns: number;
  backendId: string;
  autoRunChecks: boolean;
  autoCreateDraftPr: boolean;
  promptTemplate: string;
  enabled: boolean;
}

function createEmptyTriggerDraft(defaultProjectId: string): TriggerFormDraft {
  return {
    id: null,
    projectId: defaultProjectId,
    name: "",
    provider: "github",
    labelFilterText: "",
    assigneeFilter: "",
    pollIntervalSeconds: 300,
    maxConcurrentRuns: 2,
    backendId: "",
    autoRunChecks: true,
    autoCreateDraftPr: false,
    promptTemplate: "",
    enabled: true,
  };
}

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
  const [pollFeedbackById, setPollFeedbackById] = useState<
    Record<string, { ok: boolean; triggeredCount: number; error?: string; at: number }>
  >({});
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
    setFormDraft({
      id: trigger.id,
      projectId: trigger.projectId,
      name: trigger.name,
      provider: trigger.provider,
      labelFilterText: trigger.labelFilter.join(", "),
      assigneeFilter: trigger.assigneeFilter ?? "",
      pollIntervalSeconds: trigger.pollIntervalSeconds,
      maxConcurrentRuns: trigger.maxConcurrentRuns,
      backendId: trigger.backendId ?? "",
      autoRunChecks: trigger.autoRunChecks,
      autoCreateDraftPr: trigger.autoCreateDraftPr,
      promptTemplate: trigger.promptTemplate ?? "",
      enabled: trigger.enabled,
    });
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
                  const isChecksFailed =
                    item.status === "checks_failed" || item.checksStatus === "failed";
                  const showBackendBadge =
                    Boolean(item.backendId) && item.backendId !== "antigravity";
                  const backendLabel = item.backendId
                    ? (backendNameMap.get(item.backendId) ?? item.backendId)
                    : "";
                  const issueKey =
                    item.issueRef?.key ??
                    (item.issueRef?.number ? `#${item.issueRef.number}` : null);
                  const isItemBusy = busyActionKey?.endsWith(`:${item.id}`) ?? false;

                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border bg-[var(--ds-tile)] p-4 transition-colors ${
                        isChecksFailed
                          ? "border-[var(--status-error)]/40"
                          : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      {/* Row 1: Badges + Title + Timestamp */}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <SourceBadge source={item.source} />
                          <QueueStatusBadge status={item.status} />
                          <ChecksStatusBadge status={item.checksStatus} />
                          {showBackendBadge && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                              <Bot className="h-3 w-3" />
                              <span>{backendLabel}</span>
                            </span>
                          )}
                          {item.hasPendingApprovals && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-warning)]/15 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-warning)]">
                              <ShieldCheck className="h-3 w-3" />
                              <span>等待审批</span>
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                          {formatRelativeTime(item.updatedAt)}
                        </span>
                      </div>

                      {/* Row 2: Title & Issue Link */}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!item.sessionId}
                          onClick={() => void handleOpenSession(item.sessionId)}
                          className="truncate text-left text-sm font-medium text-[var(--text-primary)] hover:underline disabled:cursor-not-allowed disabled:opacity-60 disabled:no-underline"
                        >
                          {item.title}
                        </button>
                        {item.issueRef && issueKey && (
                          <button
                            type="button"
                            onClick={() => {
                              if (item.issueRef?.url) openExternal(item.issueRef.url, showToast);
                            }}
                            title={item.issueRef.title}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                          >
                            <span>{issueKey}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                        {item.prUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              if (item.prUrl) openExternal(item.prUrl, showToast);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--status-success)]/30 bg-[var(--status-success)]/10 px-2 py-0.5 font-mono text-[11px] text-[var(--status-success)] hover:opacity-90"
                          >
                            <GitPullRequest className="h-3 w-3" />
                            <span>{item.prNumber ? `PR #${item.prNumber}` : "查看 PR"}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      {/* Row 3: Meta (Project + Branch + Diff Stats) */}
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--text-secondary)]">
                        {item.projectName && (
                          <span className="truncate font-medium text-[var(--text-secondary)]">
                            {item.projectName}
                          </span>
                        )}
                        {item.branchName && (
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-muted)]">
                            <GitBranch className="h-3 w-3" />
                            <span>{item.branchName}</span>
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                          <span className="text-[var(--status-success)]">+{item.insertions}</span>
                          <span className="text-[var(--text-muted)]">/</span>
                          <span className="text-[var(--status-error)]">-{item.deletions}</span>
                          <span className="text-[var(--text-muted)]">
                            · {item.changedFilesCount} files
                          </span>
                        </span>
                      </div>

                      {/* Row 4: Error Summary */}
                      {item.lastError && (
                        <div className="mt-2.5 rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-3 py-2 text-[11.5px] leading-relaxed text-[var(--status-error)]">
                          {item.lastError}
                        </div>
                      )}

                      {/* Row 5: Quick Actions */}
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)]/70 pt-3">
                        <button
                          type="button"
                          disabled={!item.sessionId}
                          onClick={() => void handleInspectDiff(item.sessionId)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                        >
                          <FileDiff className="h-3.5 w-3.5" />
                          <span>查看 Diff</span>
                        </button>

                        <button
                          type="button"
                          disabled={isItemBusy}
                          onClick={() => void handleRunChecks(item)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                        >
                          {busyActionKey === `checks:${item.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          <span>跑检查</span>
                        </button>

                        {!item.prUrl && (
                          <>
                            <button
                              type="button"
                              disabled={isItemBusy}
                              onClick={() => void handleCreatePr(item, false)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                            >
                              {busyActionKey === `pr:ready:${item.id}` ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <GitPullRequest className="h-3.5 w-3.5" />
                              )}
                              <span>创建 PR</span>
                            </button>
                            <button
                              type="button"
                              disabled={isItemBusy}
                              onClick={() => void handleCreatePr(item, true)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                            >
                              {busyActionKey === `pr:draft:${item.id}` ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <GitPullRequest className="h-3.5 w-3.5" />
                              )}
                              <span>Draft PR</span>
                            </button>
                          </>
                        )}

                        {item.worktreePath && item.status !== "merged" && (
                          <button
                            type="button"
                            disabled={isItemBusy}
                            onClick={() => void handleMergeWorktree(item)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                          >
                            {busyActionKey === `merge:${item.id}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <GitMerge className="h-3.5 w-3.5" />
                            )}
                            <span>合并分支</span>
                          </button>
                        )}

                        {isChecksFailed && (
                          <button
                            type="button"
                            disabled={isItemBusy}
                            onClick={() => void handleFixChecksWithAi(item)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--status-error)] px-2.5 py-1.5 text-xs font-medium text-[var(--status-contrast)] hover:opacity-90 disabled:opacity-40"
                          >
                            {busyActionKey === `fix:${item.id}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Wand2 className="h-3.5 w-3.5" />
                            )}
                            <span>AI 修检查</span>
                          </button>
                        )}

                        <div className="flex-1" />

                        <button
                          type="button"
                          disabled={isItemBusy}
                          onClick={() => void handleDismiss(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-transparent px-2 py-1.5 text-xs text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          {busyActionKey === `dismiss:${item.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <X className="h-3.5 w-3.5" />
                          )}
                          <span>驳回</span>
                        </button>
                      </div>
                    </div>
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
                <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                      <Sparkles className="h-4 w-4 text-[var(--status-warning)]" />
                      <span>
                        {formDraft.id ? "编辑 Issue 自动触发器" : "新建 Issue 自动触发器"}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label="关闭触发器表单"
                      onClick={() => setFormOpen(false)}
                      className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <ThemedSelect
                      label="所属项目"
                      value={formDraft.projectId}
                      disabled={Boolean(formDraft.id)}
                      options={
                        activeProjectOptions.length > 0
                          ? activeProjectOptions
                          : [{ value: "", label: "请先添加项目" }]
                      }
                      onChange={(val) => setFormDraft((d) => ({ ...d, projectId: val }))}
                    />

                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-[var(--text-secondary)]">规则名称</span>
                      <input
                        type="text"
                        value={formDraft.name}
                        onChange={(e) => setFormDraft((d) => ({ ...d, name: e.target.value }))}
                        placeholder="例如：自动修复 bug 标签工单"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </label>

                    <ThemedSelect
                      label="工单来源 (Provider)"
                      value={formDraft.provider}
                      disabled={Boolean(formDraft.id)}
                      options={[
                        { value: "github", label: "GitHub Issues" },
                        { value: "linear", label: "Linear" },
                      ]}
                      onChange={(val) =>
                        setFormDraft((d) => ({ ...d, provider: val as IssueTrackerProvider }))
                      }
                    />

                    <ThemedSelect
                      label="执行后端"
                      value={formDraft.backendId}
                      options={backendSelectOptions}
                      onChange={(val) => setFormDraft((d) => ({ ...d, backendId: val }))}
                    />

                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-[var(--text-secondary)]">标签过滤（逗号分隔）</span>
                      <input
                        type="text"
                        value={formDraft.labelFilterText}
                        onChange={(e) =>
                          setFormDraft((d) => ({ ...d, labelFilterText: e.target.value }))
                        }
                        placeholder="bug, auto-fix, p1"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-[var(--text-secondary)]">指派人过滤（可选）</span>
                      <input
                        type="text"
                        value={formDraft.assigneeFilter}
                        onChange={(e) =>
                          setFormDraft((d) => ({ ...d, assigneeFilter: e.target.value }))
                        }
                        placeholder="留空则不限指派人"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-[var(--text-secondary)]">轮询间隔（秒，最小 30）</span>
                      <input
                        type="number"
                        min={30}
                        max={86400}
                        value={formDraft.pollIntervalSeconds}
                        onChange={(e) =>
                          setFormDraft((d) => ({
                            ...d,
                            pollIntervalSeconds: Number.parseInt(e.target.value, 10) || 300,
                          }))
                        }
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-[var(--text-secondary)]">最大并发数（1 - 10）</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={formDraft.maxConcurrentRuns}
                        onChange={(e) =>
                          setFormDraft((d) => ({
                            ...d,
                            maxConcurrentRuns: Number.parseInt(e.target.value, 10) || 2,
                          }))
                        }
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </label>
                  </div>

                  {/* Automation Switches */}
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                      <div>
                        <div className="text-xs font-medium text-[var(--text-primary)]">
                          自动跑 Checks
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          任务完成后自动运行项目检查脚本
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-label="自动跑 Checks"
                        aria-checked={formDraft.autoRunChecks}
                        onClick={() =>
                          setFormDraft((d) => ({ ...d, autoRunChecks: !d.autoRunChecks }))
                        }
                        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                          formDraft.autoRunChecks
                            ? "bg-[var(--status-success)]"
                            : "bg-[var(--border-strong)]"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[var(--status-contrast)] transition-transform ${
                            formDraft.autoRunChecks ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-medium text-[var(--text-primary)]">
                            自动提 Draft PR
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            检查通过后自动推送并创建草稿 PR
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-label="自动提 Draft PR"
                          aria-checked={formDraft.autoCreateDraftPr}
                          onClick={() =>
                            setFormDraft((d) => ({
                              ...d,
                              autoCreateDraftPr: !d.autoCreateDraftPr,
                            }))
                          }
                          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                            formDraft.autoCreateDraftPr
                              ? "bg-[var(--status-warning)]"
                              : "bg-[var(--border-strong)]"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[var(--status-contrast)] transition-transform ${
                              formDraft.autoCreateDraftPr ? "translate-x-4" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                      {formDraft.autoCreateDraftPr && (
                        <div className="flex items-start gap-1.5 rounded-md bg-[var(--status-warning)]/10 px-2 py-1 text-[10.5px] text-[var(--status-warning)]">
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                          <span>
                            安全提示：开启后将在后台自动推送分支并创建 Draft
                            PR，请确认仓库分支保护与凭据权限受控。
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Custom Prompt */}
                  <label className="mt-3 flex flex-col gap-1 text-xs">
                    <span className="text-[var(--text-secondary)]">自定义附加提示词（可选）</span>
                    <textarea
                      rows={3}
                      value={formDraft.promptTemplate}
                      onChange={(e) =>
                        setFormDraft((d) => ({ ...d, promptTemplate: e.target.value }))
                      }
                      placeholder="例如：优先补充对应单元测试，不要修改公共 API 签名…"
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </label>

                  <div className="mt-4 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setFormOpen(false)}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={formSaving}
                      onClick={() => void handleSaveTriggerForm()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                    >
                      {formSaving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      <span>{formDraft.id ? "保存修改" : "创建触发器"}</span>
                    </button>
                  </div>
                </div>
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
                    const isBusy = busyTriggerId === trigger.id;
                    const pollFeedback = pollFeedbackById[trigger.id];
                    const runsExpanded = Boolean(expandedRunsByTrigger[trigger.id]);
                    const runs = runsByTrigger[trigger.id] ?? [];
                    const runsLoading = Boolean(runsLoadingByTrigger[trigger.id]);

                    return (
                      <div
                        key={trigger.id}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-[var(--text-primary)]">
                                {trigger.name}
                              </span>
                              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] uppercase text-[var(--text-secondary)]">
                                {trigger.provider === "github" ? "GitHub" : "Linear"}
                              </span>
                              <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                                {projectName}
                              </span>
                              {!trigger.enabled && (
                                <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                                  已停用
                                </span>
                              )}
                            </div>

                            {/* Meta Grid */}
                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--text-secondary)]">
                              <span>
                                标签:{" "}
                                {trigger.labelFilter.length > 0 ? (
                                  <span className="font-mono text-[var(--text-primary)]">
                                    {trigger.labelFilter.join(", ")}
                                  </span>
                                ) : (
                                  <span className="text-[var(--text-muted)]">全部</span>
                                )}
                              </span>
                              {trigger.assigneeFilter && (
                                <span>
                                  指派人:{" "}
                                  <span className="font-mono text-[var(--text-primary)]">
                                    {trigger.assigneeFilter}
                                  </span>
                                </span>
                              )}
                              <span>
                                并发上限:{" "}
                                <span className="font-mono text-[var(--text-primary)]">
                                  {trigger.maxConcurrentRuns}
                                </span>
                              </span>
                              <span>
                                间隔:{" "}
                                <span className="font-mono text-[var(--text-primary)]">
                                  {trigger.pollIntervalSeconds}s
                                </span>
                              </span>
                              <span>
                                后端:{" "}
                                <span className="font-mono text-[var(--text-primary)]">
                                  {backendLabel}
                                </span>
                              </span>
                              <span>
                                上次扫描:{" "}
                                <span className="text-[var(--text-primary)]">
                                  {formatRelativeTime(trigger.lastPolledAt)}
                                </span>
                              </span>
                            </div>

                            {/* Flags */}
                            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 ${
                                  trigger.autoRunChecks
                                    ? "bg-[var(--status-success)]/12 text-[var(--status-success)]"
                                    : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                                }`}
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                <span>自动跑 Checks: {trigger.autoRunChecks ? "开" : "关"}</span>
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 ${
                                  trigger.autoCreateDraftPr
                                    ? "bg-[var(--status-warning)]/12 text-[var(--status-warning)]"
                                    : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                                }`}
                              >
                                <GitPullRequest className="h-3 w-3" />
                                <span>
                                  自动提 Draft PR: {trigger.autoCreateDraftPr ? "开" : "关"}
                                </span>
                              </span>
                            </div>
                          </div>

                          {/* Enable Switch + Actions */}
                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              disabled={isBusy}
                              aria-label={
                                trigger.enabled
                                  ? `停用触发器 ${trigger.name}`
                                  : `启用触发器 ${trigger.name}`
                              }
                              aria-checked={trigger.enabled}
                              title={trigger.enabled ? "点击停用" : "点击启用"}
                              onClick={() => void handleToggleTriggerEnabled(trigger)}
                              className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                                trigger.enabled
                                  ? "bg-[var(--status-success)]"
                                  : "bg-[var(--border-strong)]"
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[var(--status-contrast)] transition-transform ${
                                  trigger.enabled ? "translate-x-4" : "translate-x-0"
                                }`}
                              />
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handlePollTriggerNow(trigger)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Play className="h-3.5 w-3.5" />
                              )}
                              <span>立即扫描</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => openEditTriggerForm(trigger)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>编辑</span>
                            </button>

                            {confirmDeleteTriggerId === trigger.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteTrigger(trigger.id)}
                                  className="rounded-lg bg-[var(--status-error)] px-2 py-1 text-xs font-medium text-[var(--status-contrast)] hover:opacity-90"
                                >
                                  确认删除
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTriggerId(null)}
                                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-secondary)]"
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTriggerId(trigger.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-transparent px-2 py-1 text-xs text-[var(--text-muted)] hover:border-[var(--status-error)]/30 hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>删除</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Inline Poll Feedback */}
                        {pollFeedback && (
                          <div
                            className={`mt-2.5 flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-[11.5px] ${
                              pollFeedback.ok
                                ? "border-[var(--status-success)]/30 bg-[var(--status-success)]/10 text-[var(--status-success)]"
                                : "border-[var(--status-error)]/30 bg-[var(--status-error)]/10 text-[var(--status-error)]"
                            }`}
                          >
                            <span>
                              {pollFeedback.ok
                                ? `本次扫描触发 ${pollFeedback.triggeredCount} 个任务`
                                : `扫描失败：${pollFeedback.error || "未知错误"}`}
                            </span>
                            <span className="text-[10.5px] opacity-80">
                              {formatRelativeTime(pollFeedback.at)}
                            </span>
                          </div>
                        )}

                        {/* Expandable Recent Runs */}
                        <div className="mt-3 border-t border-[var(--border-subtle)]/70 pt-2.5">
                          <button
                            type="button"
                            onClick={() => toggleTriggerRuns(trigger.id)}
                            className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {runsExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            <span>最近运行记录</span>
                          </button>

                          {runsExpanded && (
                            <div className="mt-2 flex flex-col gap-1.5">
                              {runsLoading ? (
                                <div className="flex items-center gap-1.5 py-2 text-xs text-[var(--text-muted)]">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  <span>加载运行记录…</span>
                                </div>
                              ) : runs.length === 0 ? (
                                <div className="py-2 text-xs text-[var(--text-muted)]">
                                  暂无运行记录
                                </div>
                              ) : (
                                runs.map((run) => (
                                  <div
                                    key={run.id}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                                  >
                                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => openExternal(run.issueUrl, showToast)}
                                        className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[var(--text-primary)] hover:underline"
                                      >
                                        <span>{run.issueKey}</span>
                                        <ExternalLink className="h-3 w-3 text-[var(--text-muted)]" />
                                      </button>
                                      <span className="truncate text-[var(--text-secondary)]">
                                        {run.issueTitle}
                                      </span>
                                      <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                                        {run.status}
                                      </span>
                                      <ChecksStatusBadge status={run.checksStatus} />
                                      {run.lastError && (
                                        <span className="truncate text-[11px] text-[var(--status-error)]">
                                          {run.lastError}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                      {run.status === "failed" && (
                                        <button
                                          type="button"
                                          disabled={retryingRunId === run.id}
                                          onClick={() => void handleRetryTriggerRun(trigger.id, run)}
                                          className="inline-flex items-center gap-1 rounded-md border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/20 disabled:opacity-40"
                                        >
                                          {retryingRunId === run.id ? (
                                            <Loader2 className="h-3 w-3 animate-spin" />
                                          ) : (
                                            <RefreshCw className="h-3 w-3" />
                                          )}
                                          <span>重试</span>
                                        </button>
                                      )}
                                      {run.prUrl && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (run.prUrl) openExternal(run.prUrl, showToast);
                                          }}
                                          className="inline-flex items-center gap-1 text-[11px] text-[var(--status-success)] hover:underline"
                                        >
                                          <GitPullRequest className="h-3 w-3" />
                                          <span>{run.prNumber ? `#${run.prNumber}` : "PR"}</span>
                                        </button>
                                      )}
                                      {run.sessionId && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (run.sessionId)
                                              void handleOpenSession(run.sessionId);
                                          }}
                                          className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                        >
                                          打开会话
                                        </button>
                                      )}
                                      <span className="text-[10.5px] text-[var(--text-muted)]">
                                        {formatRelativeTime(run.updatedAt)}
                                      </span>
                                    </div>
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      </div>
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
