import { Bot, CheckCircle2, Loader2, XCircle } from "lucide-react";
import type { TopologyEdge, TopologyNodeStatus } from "../utils/topologyLayout.ts";

export const FLOW_KEYFRAMES = `
@keyframes agyMobileTopologyFlow {
  from { stroke-dashoffset: 24; }
  to { stroke-dashoffset: 0; }
}
`;

export const DOT_GRID_STYLE = {
  backgroundImage:
    "radial-gradient(color-mix(in srgb, var(--border-strong) 45%, transparent) 1px, transparent 1px)",
  backgroundSize: "15px 15px",
} as const;

export function edgeStrokeColor(status: TopologyEdge["status"]): string {
  if (status === "running") return "var(--accent-brand)";
  if (status === "completed") return "var(--status-success)";
  if (status === "failed") return "var(--status-error)";
  if (status === "waiting") return "var(--border-strong)";
  return "var(--text-muted)";
}

export function statusDotClass(status: TopologyNodeStatus): string {
  if (status === "running") return "animate-pulse bg-[var(--accent-brand)]";
  if (status === "completed") return "bg-[var(--status-success)]";
  if (status === "failed") return "bg-[var(--status-error)]";
  if (status === "cancelled") return "bg-[var(--text-muted)]/60";
  return "bg-[var(--text-muted)]/45";
}

export function statusBorderClass(status: TopologyNodeStatus, highlighted: boolean): string {
  if (highlighted) return "border-[var(--accent-brand)] ring-2 ring-[var(--accent-brand-soft)]";
  if (status === "running") return "border-[var(--border-accent)]";
  if (status === "failed") return "border-[var(--status-error-border)]";
  if (status === "completed") return "border-[var(--status-success-border)]";
  return "border-[var(--border-subtle)]";
}

export function StatusMiniIcon({ status }: { status: TopologyNodeStatus }) {
  if (status === "running") {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-brand)]" />;
  }
  if (status === "completed") {
    return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />;
  }
  if (status === "failed") {
    return <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />;
  }
  return <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />;
}
