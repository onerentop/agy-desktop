import type { useMobileStore } from "../../stores/mobileStore.ts";
import type { HostConnectionKind } from "../../types/mobile.ts";

export function getKindPill(kind: HostConnectionKind): { label: string; className: string } {
  switch (kind) {
    case "tailscale":
      return {
        label: "Tailscale",
        className:
          "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border-[var(--border-accent)]",
      };
    case "tunnel":
      return {
        label: "公网",
        className:
          "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)] border-[var(--status-warning-border)]",
      };
    case "local":
      return {
        label: "Local",
        className:
          "bg-[var(--status-success-soft)] text-[var(--status-success-fg)] border-[var(--status-success-border)]",
      };
    default:
      return {
        label: "LAN",
        className:
          "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]",
      };
  }
}

export function getLatencyBadgeClass(ms: number): string {
  if (ms < 50) {
    return "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]";
  }
  if (ms <= 200) {
    return "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]";
  }
  return "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]";
}

export function getLatencyTextClass(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "text-[var(--text-muted)]";
  if (ms < 50) return "text-[var(--status-success-fg)]";
  if (ms <= 200) return "text-[var(--status-warning-fg)]";
  return "text-[var(--status-error-fg)]";
}

export type MobileCapabilityKey = keyof ReturnType<typeof useMobileStore.getState>["capabilities"];

export const CAPABILITY_ITEMS: ReadonlyArray<{ key: MobileCapabilityKey; label: string }> = [
  { key: "projects", label: "项目" },
  { key: "models", label: "模型" },
  { key: "createSession", label: "新建会话" },
  { key: "updateSession", label: "配置更新" },
  { key: "diff", label: "只读 Diff" },
  { key: "plans", label: "Plan" },
  { key: "approvals", label: "审批" },
  { key: "translateThought", label: "中文思考" },
  { key: "voiceTranscribe", label: "语音听写" },
  { key: "voiceSynthesize", label: "神经音色" },
  { key: "attachments", label: "附件上传" },
  { key: "quota", label: "额度查询" },
  { key: "promptQueue", label: "排队引导" },
  { key: "contextPicker", label: "上下文补全" },
  { key: "snapshots", label: "快照回滚" },
  { key: "files", label: "文件浏览" },
  { key: "bgProcesses", label: "后台日志" },
  { key: "worktree", label: "Worktree" },
  { key: "gitCommit", label: "Git 提交" },
  { key: "preview", label: "本地预览" },
  { key: "visualRenders", label: "内联图表" },
];
