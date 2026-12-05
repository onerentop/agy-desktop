import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Radio,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { MarkdownRenderer } from "./MarkdownRenderer.tsx";

export interface ParsedPeerWakeupEntry {
  sessionId: string;
  title: string;
  status: "completed" | "cancelled" | "error";
  body: string;
  note?: string;
}

export interface ParsedPeerWakeup {
  kind: "batch" | "single";
  batchId?: string;
  entries: ParsedPeerWakeupEntry[];
  rawText: string;
}

const TRAILING_HINT_RE = /\n*Use `session_read\([\s\S]*$/i;

function normalizeWakeupStatus(raw?: string | null): "completed" | "cancelled" | "error" {
  const clean = (raw ?? "").trim().toLowerCase();
  if (clean === "error" || clean === "failed") return "error";
  if (clean === "cancelled" || clean === "canceled") return "cancelled";
  return "completed";
}

function cleanPeerBody(raw: string): string {
  return raw
    .replace(TRAILING_HINT_RE, "")
    .replace(/^agy-context:\/\/v1\/session\/[a-zA-Z0-9_-]+(?:\/block\/[a-zA-Z0-9_-]+)?\s*/gm, "")
    .trim();
}

/**
 * Parses system-injected `notify_when_idle` messages (`[PEER BROADCAST BATCH SETTLED]` and
 * `[PEER SESSION IDLE NOTIFICATION]`) so the chat stream renders them as clean, collapsible
 * system event pills instead of raw English protocol user bubbles.
 */
export function parsePeerWakeupMessage(text: string): ParsedPeerWakeup | null {
  const trimmed = text.trim();

  // 1) Coalesced Fan-In broadcast batch receipt
  const batchHeader =
    /^\[PEER BROADCAST BATCH SETTLED\s*[—-]\s*(\d+)\s+session\(s\)\s+finished\]/i.exec(trimmed);
  if (batchHeader) {
    const batchIdMatch = /^-\s*Batch ID:\s*`([^`]+)`/im.exec(trimmed);
    const bodyWithoutHint = trimmed.replace(TRAILING_HINT_RE, "");
    const sectionRe = /^###\s+"([^"]+)"\s+\(`([^`]+)`\s*·\s*`([^`]+)`\)\s*$/gm;
    const matches = [...bodyWithoutHint.matchAll(sectionRe)];
    const entries: ParsedPeerWakeupEntry[] = [];

    for (let i = 0; i < matches.length; i += 1) {
      const m = matches[i];
      if (!m || m.index === undefined) continue;
      const start = m.index + m[0].length;
      const end = matches[i + 1]?.index ?? bodyWithoutHint.length;
      const sectionBody = cleanPeerBody(bodyWithoutHint.slice(start, end));
      entries.push({
        title: (m[1] ?? "").trim(),
        sessionId: (m[2] ?? "").trim(),
        status: normalizeWakeupStatus(m[3]),
        body: sectionBody,
      });
    }

    if (entries.length === 0) return null;
    return {
      kind: "batch",
      batchId: batchIdMatch?.[1]?.trim(),
      entries,
      rawText: trimmed,
    };
  }

  // 2) Single peer session idle notification
  const singleHeader = /^\[PEER SESSION IDLE NOTIFICATION\s*[—-]\s*"([^"]+)"\]/i.exec(trimmed);
  if (singleHeader) {
    const title = (singleHeader[1] ?? "").trim();
    const idMatch =
      /^-\s*Peer Session ID:\s*`([^`]+)`/im.exec(trimmed) ??
      /agy-context:\/\/v1\/session\/([a-zA-Z0-9_-]+)/i.exec(trimmed);
    const statusMatch = /^-\s*Turn Status:\s*`([^`]+)`/im.exec(trimmed);
    const sessionId = idMatch?.[1]?.trim() ?? "";
    if (!sessionId) return null;

    // Extract everything after the metadata header block (after the first blank line)
    const splitIdx = trimmed.search(/\r?\n\r?\n/);
    const bodyRaw = splitIdx >= 0 ? trimmed.slice(splitIdx + 2) : "";
    // If Watched Context itself contained a blank line (e.g. multi-line prompt), find the last blank line before body
    const cleanedBody = cleanPeerBody(
      bodyRaw.replace(/^-\s*(?:Peer Session ID|Turn Status|Watched Context):.*$/gm, "").trim(),
    );

    return {
      kind: "single",
      entries: [
        {
          sessionId,
          title,
          status: normalizeWakeupStatus(statusMatch?.[1]),
          body: cleanedBody,
        },
      ],
      rawText: trimmed,
    };
  }

  return null;
}

export function PeerWakeupBar({ text }: { text: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const sessions = useAppStore((s) => s.sessions);
  const selectSession = useAppStore((s) => s.selectSession);

  const parsed = useMemo(() => parsePeerWakeupMessage(text), [text]);
  if (!parsed) return null;

  const hasError = parsed.entries.some((e) => e.status === "error");
  const hasCancelled = !hasError && parsed.entries.some((e) => e.status === "cancelled");

  const resolvedEntries = parsed.entries.map((entry) => {
    const live = sessions.find((s) => s.id === entry.sessionId);
    return {
      ...entry,
      displayTitle: live?.title || entry.title || entry.sessionId.slice(0, 12),
    };
  });

  const visibleChips = resolvedEntries.slice(0, 3);
  const extraCount = Math.max(0, resolvedEntries.length - visibleChips.length);

  return (
    <div className="my-1.5 select-none">
      <div className="flex items-center gap-2">
        <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex max-w-[92%] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
            hasError
              ? "border-[var(--status-error)]/35 bg-[var(--status-error)]/8 text-[var(--text-primary)] hover:bg-[var(--status-error)]/14"
              : hasCancelled
                ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--text-primary)] hover:bg-[var(--status-warning)]/14"
                : "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--text-primary)] hover:bg-[var(--status-success)]/14"
          }`}
        >
          {hasError ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
          ) : hasCancelled ? (
            <Ban className="h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />
          ) : parsed.kind === "batch" ? (
            <Radio className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
          )}

          <span className="shrink-0 font-medium">
            {parsed.kind === "batch"
              ? t("peerWakeupBatchSummary", { count: resolvedEntries.length })
              : t("peerWakeupSingleSummary")}
          </span>

          <span className="hidden items-center gap-1 sm:inline-flex">
            {visibleChips.map((item) => (
              <span
                key={item.sessionId}
                className="max-w-[140px] truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-1.5 py-0.5 text-[10.5px] text-[var(--status-approval)]"
              >
                {item.displayTitle}
              </span>
            ))}
            {extraCount > 0 && (
              <span className="text-[10.5px] text-[var(--text-muted)]">+{extraCount}</span>
            )}
          </span>

          {parsed.batchId && (
            <span className="hidden font-mono text-[10px] text-[var(--text-muted)] md:inline">
              #{parsed.batchId.slice(-4)}
            </span>
          )}

          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
        </button>
        <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
      </div>

      {open && (
        <div className="selectable-content mt-2 flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/90 p-2.5">
          {resolvedEntries.map((item) => {
            const statusColor =
              item.status === "error"
                ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                : item.status === "cancelled"
                  ? "bg-[var(--status-warning-soft)] text-[var(--status-warning)]"
                  : "bg-[var(--status-success-soft)] text-[var(--status-success)]";
            const statusLabel =
              item.status === "error"
                ? t("peerWakeupStatusError")
                : item.status === "cancelled"
                  ? t("peerWakeupStatusCancelled")
                  : t("peerWakeupStatusCompleted");

            return (
              <div
                key={item.sessionId}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        item.status === "error"
                          ? "bg-[var(--status-error)]"
                          : item.status === "cancelled"
                            ? "bg-[var(--status-warning)]"
                            : "bg-[var(--status-success)]"
                      }`}
                    />
                    <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                      {item.displayTitle}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${statusColor}`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void selectSession(item.sessionId)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--status-approval)] transition-colors hover:bg-[var(--status-approval-soft)]"
                  >
                    <span>{t("sessionsHubOpenSession")}</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>

                <div className="max-h-56 overflow-y-auto text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                  {item.body ? (
                    <MarkdownRenderer content={item.body} />
                  ) : (
                    <span className="italic text-[var(--text-muted)]">
                      {t("peerWakeupEmptyOutput")}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
