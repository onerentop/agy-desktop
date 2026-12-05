export interface BroadcastReceiptItem {
  sessionId: string;
  title?: string;
  ok: boolean;
  turnId?: string;
  queued?: boolean;
  error?: string;
}

export const DISPATCH_MODES = ["auto", "queue", "steer"] as const;
export type DispatchMode = (typeof DISPATCH_MODES)[number];
export type SessionsHubScope = "project" | "all";
export type SessionsHubViewMode = "tree" | "graph";
export type SummaryAction = "preview" | "insert_record" | "synthesize_with_ai";

export function formatRelativeShort(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}
