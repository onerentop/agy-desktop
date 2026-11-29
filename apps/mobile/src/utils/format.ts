import type { PermissionMode, SessionMode } from "@agy-desktop/shared";
import type { ConnectionStatus, HostConnectionKind } from "../types/mobile.ts";

export function formatRelativeTime(timestamp: number | null | undefined, now = Date.now()): string {
  if (!timestamp) return "从未";
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

export function getConnectionKindLabel(kind: HostConnectionKind): string {
  switch (kind) {
    case "lan":
      return "LAN 局域网";
    case "tailscale":
      return "Tailscale";
    case "tunnel":
      return "Tunnel 隧道";
    case "local":
      return "本地调试";
  }
}

export function getConnectionStatusMeta(status: ConnectionStatus): {
  label: string;
  tone: "ok" | "warn" | "err" | "muted";
  pulse: boolean;
} {
  switch (status) {
    case "live":
      return { label: "实时", tone: "ok", pulse: false };
    case "connecting":
      return { label: "连接中", tone: "warn", pulse: true };
    case "reconnecting":
      return { label: "重连中", tone: "warn", pulse: true };
    case "unauthorized":
      return { label: "需配对", tone: "err", pulse: false };
    case "offline":
      return { label: "离线", tone: "err", pulse: false };
    default:
      return { label: "未连接", tone: "muted", pulse: false };
  }
}

export function getSessionModeLabel(mode: SessionMode): string {
  switch (mode) {
    case "agent":
      return "Agent";
    case "plan":
      return "Plan";
    case "goal":
      return "Goal";
  }
}

export function getPermissionModeLabel(mode: PermissionMode): string {
  switch (mode) {
    case "ask":
      return "Ask";
    case "accept-edits":
      return "Accept Edits";
    case "auto":
      return "Auto";
    case "full-access":
      return "Full Access";
  }
}

export interface ParsedDiffLine {
  lineNumber: number;
  kind: "add" | "del" | "hunk" | "meta" | "context";
  text: string;
}

export interface DiffLineStats {
  additions: number;
  deletions: number;
}

export function parseUnifiedDiffLines(diffText: string): {
  lines: ParsedDiffLine[];
  stats: DiffLineStats;
} {
  const rawLines = String(diffText || "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const lines: ParsedDiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  let lineNumber = 1;

  for (const text of rawLines) {
    if (text.startsWith("+++") || text.startsWith("---") || text.startsWith("diff --git ")) {
      lines.push({ lineNumber: lineNumber++, kind: "meta", text });
    } else if (text.startsWith("+")) {
      additions += 1;
      lines.push({ lineNumber: lineNumber++, kind: "add", text });
    } else if (text.startsWith("-")) {
      deletions += 1;
      lines.push({ lineNumber: lineNumber++, kind: "del", text });
    } else if (text.startsWith("@@")) {
      lines.push({ lineNumber: lineNumber++, kind: "hunk", text });
    } else {
      lines.push({ lineNumber: lineNumber++, kind: "context", text });
    }
  }

  return { lines, stats: { additions, deletions } };
}
