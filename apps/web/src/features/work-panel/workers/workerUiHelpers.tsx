import type { Session } from "@agy-desktop/shared";
import {
  CheckCircle2,
  FileText,
  Loader2,
  Pencil,
  Search,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ToolCategory } from "../../../lib/turnProcessModel.ts";
import type { LiveToolCall } from "../../../stores/appStore.ts";

export interface DraftWorkerRow {
  id: string;
  role: string;
  task: string;
  subagentId: string;
}

export type InspectorTab = "summary" | "trace" | "prompt";
export type WorkerFilter = "all" | "active" | "done";
export type WorkersPanelView = "workers" | "hub" | "team";
export type WorkersViewMode = "list" | "graph";

export const EMPTY_LIVE_TOOLS: LiveToolCall[] = [];
export const COLLAPSED_HISTORY_LIMIT = 6;

export function stepCategoryIcon(category: ToolCategory) {
  switch (category) {
    case "read":
      return <FileText className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    case "search":
      return <Search className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    case "edit":
      return <Pencil className="h-3 w-3 shrink-0 text-[var(--status-running)]" />;
    case "execute":
      return <Terminal className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    default:
      return <Wrench className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
  }
}

export function workerStatusMeta(
  status: Session["workerStatus"],
  isRunning: boolean,
  t: ReturnType<typeof useTranslation>["t"],
) {
  const effective = isRunning ? "running" : status;
  if (effective === "running") {
    return {
      label: t("workersStatusRunning"),
      dotCls: "bg-[var(--status-running)] animate-pulse",
      badgeCls: "bg-[var(--status-running)]/15 text-[var(--status-running)]",
    };
  }
  if (effective === "completed") {
    return {
      label: t("workersStatusCompleted"),
      dotCls: "bg-[var(--status-success)]",
      badgeCls: "bg-[var(--status-success)]/15 text-[var(--status-success)]",
    };
  }
  if (effective === "failed") {
    return {
      label: t("workersStatusFailed"),
      dotCls: "bg-[var(--status-error)]",
      badgeCls: "bg-[var(--status-error)]/15 text-[var(--status-error)]",
    };
  }
  if (effective === "cancelled") {
    return {
      label: t("workersStatusCancelled"),
      dotCls: "bg-[var(--text-muted)]/50",
      badgeCls: "bg-[var(--ds-tile)] text-[var(--text-muted)]",
    };
  }
  return {
    label: t("workersStatusIdle"),
    dotCls: "bg-[var(--text-muted)]/50",
    badgeCls: "bg-[var(--ds-tile)] text-[var(--text-secondary)]",
  };
}

export function WorkerStatusBadge({
  status,
  isRunning = false,
}: {
  status: Session["workerStatus"];
  isRunning?: boolean;
}) {
  const { t } = useTranslation();
  const effective = isRunning ? "running" : status;
  if (effective === "running") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-running)]">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        <span>{t("workersStatusRunning")}</span>
      </span>
    );
  }
  if (effective === "completed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-success)]">
        <CheckCircle2 className="h-2.5 w-2.5" />
        <span>{t("workersStatusCompleted")}</span>
      </span>
    );
  }
  if (effective === "failed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-error)]">
        <XCircle className="h-2.5 w-2.5" />
        <span>{t("workersStatusFailed")}</span>
      </span>
    );
  }
  if (effective === "cancelled") {
    return (
      <span className="shrink-0 rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10px] whitespace-nowrap text-[var(--text-muted)]">
        {t("workersStatusCancelled")}
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full bg-[var(--ds-tile)] px-2 py-0.5 text-[10px] whitespace-nowrap text-[var(--text-secondary)]">
      {t("workersStatusIdle")}
    </span>
  );
}
