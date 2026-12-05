import type { IssueTrackerProvider, IssueTrigger } from "@agy-desktop/shared";

export type QueueStatusFilter =
  | "all"
  | "ready_for_review"
  | "running"
  | "pr_created"
  | "checks_failed";

export type ToastFn = (message: string, kind?: "info" | "success" | "error") => void;

export interface TriggerPollFeedback {
  ok: boolean;
  triggeredCount: number;
  error?: string;
  at: number;
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface TriggerFormDraft {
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

export function formatRelativeTime(ts: number | null | undefined): string {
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

export function openExternal(url: string, showToast?: ToastFn): void {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    showToast?.("仅支持打开 http:// 或 https:// 外部链接", "error");
    return;
  }
  void window.agyDesktop.gitDelivery.openExternalUrl(trimmed).catch((err) => {
    showToast?.(err instanceof Error ? err.message : "无法打开外部链接", "error");
  });
}

export function createEmptyTriggerDraft(defaultProjectId: string): TriggerFormDraft {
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

export function triggerToFormDraft(trigger: IssueTrigger): TriggerFormDraft {
  return {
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
  };
}
