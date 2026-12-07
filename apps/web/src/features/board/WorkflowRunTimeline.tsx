import type { WorkflowRunTimelineEvent } from "@agy-desktop/shared";
import { Clock } from "lucide-react";

function eventMeta(event: WorkflowRunTimelineEvent["event"], isZh: boolean) {
  switch (event) {
    case "queued":
      return {
        label: isZh ? "排队" : "Queued",
        cls: "bg-[var(--status-warning-soft)] text-[var(--status-warning)]",
      };
    case "started":
      return {
        label: isZh ? "开始" : "Started",
        cls: "bg-[var(--status-running-soft)] text-[var(--status-running)]",
      };
    case "retry":
      return {
        label: isZh ? "重试" : "Retry",
        cls: "bg-[var(--status-warning-soft)] text-[var(--status-warning)]",
      };
    case "completed":
      return {
        label: isZh ? "完成" : "Completed",
        cls: "bg-[var(--status-success-soft)] text-[var(--status-success)]",
      };
    case "failed":
      return {
        label: isZh ? "失败" : "Failed",
        cls: "bg-[var(--status-error-soft)] text-[var(--status-error)]",
      };
    case "skipped":
      return {
        label: isZh ? "跳过" : "Skipped",
        cls: "bg-[var(--bg-hover)] text-[var(--text-muted)]",
      };
    case "stopped":
      return {
        label: isZh ? "停止" : "Stopped",
        cls: "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
      };
  }
}

export function WorkflowRunTimeline({
  timeline,
  isZh,
}: {
  timeline: WorkflowRunTimelineEvent[] | undefined;
  isZh: boolean;
}) {
  if (!timeline || timeline.length === 0) return null;

  return (
    <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2">
      <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
        <Clock className="h-3 w-3 text-[var(--text-muted)]" />
        <span>
          {isZh ? `执行时间线回放 (${timeline.length})` : `Execution Timeline (${timeline.length})`}
        </span>
      </div>
      <div className="flex max-h-36 flex-col gap-1 overflow-y-auto pr-1">
        {timeline.map((ev, idx) => {
          const meta = eventMeta(ev.event, isZh);
          return (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: append-only chronological timeline
              key={`${ev.at}-${ev.nodeId}-${idx}`}
              className="flex flex-wrap items-center gap-1.5 rounded-md bg-[var(--bg-canvas)] px-2 py-1 text-[10.5px]"
            >
              <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                {new Date(ev.at).toLocaleTimeString()}
              </span>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${meta.cls}`}
              >
                {meta.label}
              </span>
              <span className="font-medium text-[var(--text-primary)]">{ev.label}</span>
              {ev.detail && (
                <span
                  className="min-w-0 flex-1 truncate text-[var(--text-muted)]"
                  title={ev.detail}
                >
                  · {ev.detail}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
