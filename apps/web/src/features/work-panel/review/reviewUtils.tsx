import type { ReviewSnapshot } from "@agy-desktop/shared";

export type ReviewPanelTab = "diff" | "delivery" | "issues" | "history";
export type ReviewSubMode = "turns" | "working";

export interface DiffLinesSummary {
  hunkCount: number;
  collapsedCount: number;
  hiddenWhitespaceLines: number;
}

export interface HunkFoldCommand {
  action: "collapse" | "expand";
  nonce: number;
}

export interface GroupedTurnSnapshots {
  turnId: string;
  seq: number;
  createdAt: number;
  items: ReviewSnapshot[];
  add: number;
  del: number;
}

export function renderDiffStatPair(add: number, del: number, sizeClass = "text-[10px]") {
  return (
    <span className={`shrink-0 font-mono ${sizeClass} tabular-nums`}>
      <span className="text-[var(--status-success)]">+{add}</span>{" "}
      <span className="text-[var(--status-error)]">-{del}</span>
    </span>
  );
}

export function getStatusDotClass(status: string): string {
  if (status === "added" || status === "untracked") return "bg-[var(--status-success)]";
  if (status === "deleted") return "bg-[var(--status-error)]";
  return "bg-[var(--status-warning)]";
}

export function getStatusCodeClass(status: string): string {
  if (status === "added" || status === "untracked") return "text-[var(--status-success)]";
  if (status === "deleted") return "text-[var(--status-error)]";
  return "text-[var(--status-warning)]";
}
