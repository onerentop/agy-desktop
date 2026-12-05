import {
  formatSessionContextUri,
  parseSessionContextRefs,
  type Session,
  stripSessionContextRefTokens,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import {
  ArrowLeft,
  BellRing,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  GitBranch,
  Link2,
  Loader2,
  Radio,
  RefreshCw,
  Send,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { MarkdownRenderer } from "../../../components/MarkdownRenderer.tsx";
import { stripProtocolMarkers } from "../../../lib/protocolMarkers.ts";
import { parseDelegatedWakeupMessage, parsePeerWakeupMessage } from "../../chat/index.ts";

export function SessionDetailDrawer({
  inspectedSession,
  sessions,
  activeSessionId,
  isRunning,
  projName,
  loadingPreview,
  previewBlocks,
  drawerDispatchText,
  sending,
  includeCurrentContext,
  notifyWhenIdle,
  dispatchModeLabel,
  onBack,
  onQuoteSession,
  onQuoteMessage,
  onCopySessionContext,
  onCopySessionRef,
  onOpenSession,
  onRefreshPreview,
  onChangeDrawerDispatchText,
  onSingleDrawerDispatch,
  onToggleIncludeContext,
  onToggleNotifyWhenIdle,
  onCycleDispatchMode,
}: {
  inspectedSession: Session;
  sessions: Session[];
  activeSessionId: string | null;
  isRunning: boolean;
  projName: string | null;
  loadingPreview: boolean;
  previewBlocks: TranscriptBlock[];
  drawerDispatchText: string;
  sending: boolean;
  includeCurrentContext: boolean;
  notifyWhenIdle: boolean;
  dispatchModeLabel: string;
  onBack: () => void;
  onQuoteSession: (uri: string) => void;
  onQuoteMessage: (uri: string) => void;
  onCopySessionContext: () => void;
  onCopySessionRef: () => void;
  onOpenSession: () => void;
  onRefreshPreview: () => void;
  onChangeDrawerDispatchText: (next: string) => void;
  onSingleDrawerDispatch: () => void;
  onToggleIncludeContext: () => void;
  onToggleNotifyWhenIdle: () => void;
  onCycleDispatchMode: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Drawer Header Bar */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t("sessionsHubBackToList")}</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onQuoteSession(formatSessionContextUri(inspectedSession.id))}
            title={t("sessionsHubQuoteToCurrent")}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--status-approval)] hover:bg-[var(--status-approval)]/25"
          >
            <Link2 className="h-3 w-3" />
            <span>{t("sessionsHubQuoteShort")}</span>
          </button>
          <button
            type="button"
            onClick={onCopySessionContext}
            title={t("copySessionContextTooltip")}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ClipboardCopy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenSession}
            title={t("sessionsHubOpenSession")}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefreshPreview}
            title={t("refresh")}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingPreview ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Session Meta Header */}
      <div className="shrink-0 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/40 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                isRunning ? "animate-pulse bg-[var(--status-running)]" : "bg-[var(--text-muted)]/50"
              }`}
            />
            <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
              {inspectedSession.title}
            </span>
          </div>
          <button
            type="button"
            onClick={onCopySessionRef}
            title={t("copySessionRefTooltip")}
            className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] hover:text-[var(--status-approval)]"
          >
            #{inspectedSession.id.slice(0, 8)}
          </button>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
          {projName && <span>{projName}</span>}
          {inspectedSession.modelId && <span>· {inspectedSession.modelId}</span>}
          {inspectedSession.worktreeBranch && (
            <span className="inline-flex items-center gap-0.5 font-mono">
              · <GitBranch className="h-2.5 w-2.5" />
              {inspectedSession.worktreeBranch}
            </span>
          )}
        </div>
      </div>

      {/* Full-Height Rendered Conversation Transcript */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
        {loadingPreview ? (
          <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{t("loading")}</span>
          </div>
        ) : previewBlocks.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            {t("sessionsHubNoMessages")}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {previewBlocks.map((b) => {
              const rawText = typeof b.payload.text === "string" ? b.payload.text : "";
              const isUser = b.role === "user";

              // Render system wakeup messages cleanly inside the drawer as well
              if (isUser) {
                const peerWake = parsePeerWakeupMessage(rawText);
                if (peerWake) {
                  return (
                    <div
                      key={b.id}
                      className="flex items-center gap-1.5 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-2.5 py-1.5 text-[11px] text-[var(--status-success)]"
                    >
                      <Radio className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {peerWake.kind === "batch"
                          ? t("peerWakeupBatchSummary", { count: peerWake.entries.length })
                          : `${t("peerWakeupSingleSummary")} · ${peerWake.entries[0]?.title ?? ""}`}
                      </span>
                    </div>
                  );
                }
                const delWake = parseDelegatedWakeupMessage(rawText);
                if (delWake) {
                  return (
                    <div
                      key={b.id}
                      className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]"
                    >
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
                      <span className="truncate">
                        {t("subagentWakeupSummary", { count: delWake.count })}
                      </span>
                    </div>
                  );
                }
              }

              const cleaned = stripProtocolMarkers(rawText);
              const refs = isUser ? parseSessionContextRefs(cleaned) : [];
              const displayBody = refs.length > 0 ? stripSessionContextRefTokens(cleaned) : cleaned;
              const clippedBody =
                displayBody.length > 1200 ? `${displayBody.slice(0, 1200)}\n…` : displayBody;

              return (
                <div
                  key={b.id}
                  className={`group relative rounded-xl border px-2.5 py-2 text-[12px] ${
                    isUser
                      ? "ml-4 border-[var(--border-subtle)] bg-[var(--ds-tile)]"
                      : "border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]"
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                    <span className="font-medium">{isUser ? "User" : "Assistant"}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onQuoteMessage(formatSessionContextUri(inspectedSession.id, b.id))
                      }
                      title={t("copyMessageSessionRefTooltip")}
                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-[var(--status-approval)] opacity-0 transition-opacity hover:bg-[var(--status-approval-soft)] group-hover:opacity-100"
                    >
                      <Link2 className="h-2.5 w-2.5" />
                      <span>{t("copyMessageSessionRef")}</span>
                    </button>
                  </div>
                  {refs.length > 0 && (
                    <div className="mb-1 flex flex-wrap gap-1">
                      {refs.map((r) => (
                        <span
                          key={`${r.sessionId}:${r.blockId ?? ""}`}
                          className="inline-flex items-center gap-0.5 rounded bg-[var(--status-approval-soft)] px-1.5 py-0.5 text-[10px] text-[var(--status-approval)]"
                        >
                          <Link2 className="h-2.5 w-2.5" />
                          <span className="max-w-[140px] truncate">
                            {sessions.find((s) => s.id === r.sessionId)?.title ??
                              r.sessionId.slice(0, 10)}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                  {isUser ? (
                    <div className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                      {clippedBody}
                    </div>
                  ) : (
                    <div className="text-[12px] leading-relaxed text-[var(--text-primary)]">
                      <MarkdownRenderer content={clippedBody} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Drawer Bottom Compact Single-Session Dispatch Bar */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5">
        <div className="flex items-end gap-1.5">
          <textarea
            rows={2}
            value={drawerDispatchText}
            onChange={(e) => onChangeDrawerDispatchText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                onSingleDrawerDispatch();
              }
            }}
            placeholder={t("sessionsHubDispatchPlaceholder")}
            className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
          />
          <button
            type="button"
            disabled={sending || !drawerDispatchText.trim()}
            onClick={onSingleDrawerDispatch}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            {sending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
          {activeSessionId && (
            <>
              <button
                type="button"
                onClick={onToggleIncludeContext}
                className={`rounded-md border px-1.5 py-0.5 transition-colors ${
                  includeCurrentContext
                    ? "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[var(--status-approval)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                }`}
              >
                {t("sessionsHubContextShort")}
              </button>
              <button
                type="button"
                onClick={onToggleNotifyWhenIdle}
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                  notifyWhenIdle
                    ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                }`}
              >
                <BellRing className="h-2.5 w-2.5" />
                <span>{t("sessionsHubNotifyShort")}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onCycleDispatchMode}
            className="ml-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {dispatchModeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
