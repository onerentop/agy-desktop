import { formatSessionContextUri, type Session, type TranscriptBlock } from "@agy-desktop/shared";
import {
  ClipboardCopy,
  ExternalLink,
  GitBranch,
  Link2,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { stripProtocolMarkers } from "../../lib/protocolMarkers.ts";
import { useAppStore } from "../../stores/appStore.ts";

/**
 * T3-Code-inspired Cross-Session Communication & Orchestration Hub inside the Work Panel.
 * Lets users inspect other sessions' recent exchanges, one-click inject another session as a
 * live context chip into the current composer, copy budgeted handoff context, or dispatch
 * instructions directly to another session (optionally carrying the current session's context).
 */
export function SessionsHubPanel() {
  const { t } = useTranslation();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const selectSession = useAppStore((s) => s.selectSession);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const copySessionContext = useAppStore((s) => s.copySessionContext);
  const copySessionRef = useAppStore((s) => s.copySessionRef);
  const showToast = useAppStore((s) => s.showToast);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const [scope, setScope] = useState<"project" | "all">("project");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewBlocks, setPreviewBlocks] = useState<TranscriptBlock[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [dispatchText, setDispatchText] = useState("");
  const [dispatchMode, setDispatchMode] = useState<"auto" | "queue" | "steer">("auto");
  const [includeCurrentContext, setIncludeCurrentContext] = useState(true);
  const [sending, setSending] = useState(false);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProjects) map.set(p.id, p.name);
    return map;
  }, [allProjects]);

  const candidateSessions = useMemo<Session[]>(() => {
    const q = query.trim().toLowerCase();
    return sessions
      .filter((s) => {
        if (s.id === activeSessionId || s.archived) return false;
        if (scope === "project" && activeSession?.projectId) {
          if (s.projectId !== activeSession.projectId) return false;
        }
        if (!q) return true;
        const projName = (
          s.projectId ? (projectNameById.get(s.projectId) ?? "") : ""
        ).toLowerCase();
        return (
          s.title.toLowerCase().includes(q) ||
          s.id.toLowerCase().includes(q) ||
          projName.includes(q) ||
          (s.worktreeBranch ?? "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aRun = runningSessions[a.id] ? 1 : 0;
        const bRun = runningSessions[b.id] ? 1 : 0;
        if (aRun !== bRun) return bRun - aRun;
        return b.updatedAt - a.updatedAt;
      });
  }, [
    sessions,
    activeSessionId,
    activeSession?.projectId,
    scope,
    query,
    projectNameById,
    runningSessions,
  ]);

  const selectedSession =
    candidateSessions.find((s) => s.id === selectedId) ?? candidateSessions[0] ?? null;

  const loadPreview = useCallback(async (targetId: string) => {
    setLoadingPreview(true);
    try {
      const res = await window.agyDesktop.sessions.getTranscript(targetId, { limit: 24 });
      const textOnly = res.blocks.filter(
        (b) =>
          b.kind === "text" &&
          typeof b.payload.text === "string" &&
          b.payload.text.trim().length > 0,
      );
      setPreviewBlocks(textOnly.slice(-8));
    } catch {
      setPreviewBlocks([]);
    } finally {
      setLoadingPreview(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedSession) {
      setPreviewBlocks([]);
      return;
    }
    void loadPreview(selectedSession.id);
  }, [selectedSession, loadPreview]);

  const handleDispatch = async () => {
    if (!selectedSession || !dispatchText.trim() || sending) return;
    setSending(true);
    try {
      const res = await window.agyDesktop.sessions.dispatchToSession({
        sourceSessionId: activeSessionId,
        targetSessionId: selectedSession.id,
        message: dispatchText.trim(),
        mode: dispatchMode,
        includeSourceContext: includeCurrentContext && Boolean(activeSessionId),
      });
      if (!res.ok) {
        showToast(res.error || "Dispatch failed", "error");
        return;
      }
      setDispatchText("");
      showToast(
        res.queued
          ? t("sessionsHubQueuedToast", { title: selectedSession.title })
          : t("sessionsHubDispatchedToast", { title: selectedSession.title }),
        "success",
      );
      window.setTimeout(() => {
        void loadPreview(selectedSession.id);
      }, 600);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Scope Filter + Search Bar */}
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <div className="flex items-center justify-between gap-1.5">
          <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => setScope("project")}
              className={`rounded px-2 py-0.5 transition-colors ${
                scope === "project"
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t("sessionsHubScopeProject")}
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`rounded px-2 py-0.5 transition-colors ${
                scope === "all"
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t("sessionsHubScopeAll")}
            </button>
          </div>
          {selectedSession && (
            <button
              type="button"
              onClick={() => void loadPreview(selectedSession.id)}
              title={t("refresh")}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingPreview ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("sessionsHubSearchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
        </div>
      </div>

      {/* Session Picker List */}
      <div className="max-h-48 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-1.5">
        {candidateSessions.length === 0 ? (
          <div className="p-4 text-center text-xs text-[var(--text-muted)]">
            {t("sessionsHubEmpty")}
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {candidateSessions.map((sess) => {
              const isSelected = selectedSession?.id === sess.id;
              const isRunning = runningSessions[sess.id] === true;
              const projName = sess.projectId ? projectNameById.get(sess.projectId) : null;
              return (
                <button
                  key={sess.id}
                  type="button"
                  onClick={() => setSelectedId(sess.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                    isSelected
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {isRunning ? (
                      <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--status-running)]" />
                    ) : (
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{sess.title}</div>
                      <div className="flex items-center gap-1.5 truncate text-[10px] text-[var(--text-muted)]">
                        {projName && <span className="truncate">{projName}</span>}
                        {sess.worktreeBranch && (
                          <span className="inline-flex items-center gap-0.5 font-mono">
                            <GitBranch className="h-2.5 w-2.5" />
                            {sess.worktreeBranch}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                      isRunning
                        ? "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                        : "bg-[var(--ds-tile)] text-[var(--text-muted)]"
                    }`}
                  >
                    {isRunning ? t("sessionsHubRunning") : t("sessionsHubIdle")}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Session Inspector + Cross-Session Actions & Dispatch */}
      {selectedSession && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
          {/* Quick Action Strip */}
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/60 px-2.5 py-2">
            <button
              type="button"
              onClick={() => {
                insertComposerText(formatSessionContextUri(selectedSession.id));
                showToast(
                  t("composerSessionRefPastedToast", { title: selectedSession.title }),
                  "success",
                );
              }}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-400/40 bg-indigo-500/15 px-2 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/25"
            >
              <Link2 className="h-3 w-3" />
              <span>{t("sessionsHubQuoteToCurrent")}</span>
            </button>
            <button
              type="button"
              onClick={() => void copySessionRef(selectedSession.id)}
              title={t("copySessionRefTooltip")}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Link2 className="h-3 w-3" />
              <span>{t("copySessionRef")}</span>
            </button>
            <button
              type="button"
              onClick={() => void copySessionContext(selectedSession.id)}
              title={t("copySessionContextTooltip")}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ClipboardCopy className="h-3 w-3" />
              <span>{t("sessionsHubCopyContext")}</span>
            </button>
            <button
              type="button"
              onClick={() => void selectSession(selectedSession.id)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ExternalLink className="h-3 w-3" />
              <span>{t("sessionsHubOpenSession")}</span>
            </button>
          </div>

          {/* Recent Conversation Preview */}
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
            <div className="mb-1.5 text-[10.5px] font-medium text-[var(--text-muted)]">
              {t("sessionsHubPreviewTitle")}
            </div>
            {loadingPreview ? (
              <div className="flex items-center gap-1.5 py-4 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t("loading")}</span>
              </div>
            ) : previewBlocks.length === 0 ? (
              <div className="py-4 text-xs text-[var(--text-muted)]">
                {t("sessionsHubNoMessages")}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {previewBlocks.map((b) => {
                  const raw =
                    typeof b.payload.text === "string" ? stripProtocolMarkers(b.payload.text) : "";
                  const snippet = raw.length > 360 ? `${raw.slice(0, 360)}…` : raw;
                  const isUser = b.role === "user";
                  return (
                    <div
                      key={b.id}
                      className={`group rounded-lg border px-2.5 py-2 text-[11.5px] ${
                        isUser
                          ? "border-[var(--border-subtle)] bg-[var(--ds-tile)]"
                          : "border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                        <span className="font-medium uppercase">
                          {isUser ? "User" : "Assistant"}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            insertComposerText(formatSessionContextUri(selectedSession.id, b.id));
                            showToast(
                              t("composerSessionRefPastedToast", { title: selectedSession.title }),
                              "success",
                            );
                          }}
                          title={t("copyMessageSessionRefTooltip")}
                          className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-indigo-300 opacity-0 transition-opacity hover:bg-indigo-500/15 group-hover:opacity-100"
                        >
                          <Link2 className="h-2.5 w-2.5" />
                          <span>{t("copyMessageSessionRef")}</span>
                        </button>
                      </div>
                      <div className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                        {snippet}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Direct Cross-Session Dispatch Form */}
          <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-[var(--text-primary)]">
                {t("sessionsHubDispatchTitle")}
              </span>
              <div className="inline-flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10px]">
                {(
                  [
                    { id: "auto", label: t("sessionsHubDispatchAuto") },
                    { id: "queue", label: t("sessionsHubDispatchQueue") },
                    { id: "steer", label: t("sessionsHubDispatchSteer") },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setDispatchMode(m.id)}
                    className={`rounded px-1.5 py-0.5 ${
                      dispatchMode === m.id
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              rows={2}
              value={dispatchText}
              onChange={(e) => setDispatchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleDispatch();
                }
              }}
              placeholder={t("sessionsHubDispatchPlaceholder")}
              className="w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
            />

            <div className="mt-1.5 flex items-center justify-between gap-2">
              {activeSessionId ? (
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={includeCurrentContext}
                    onChange={(e) => setIncludeCurrentContext(e.target.checked)}
                    className="accent-[var(--accent-neutral)]"
                  />
                  <span>{t("sessionsHubIncludeCurrentContext")}</span>
                </label>
              ) : (
                <span />
              )}
              <button
                type="button"
                disabled={sending || !dispatchText.trim()}
                onClick={() => void handleDispatch()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                {sending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
                <span>{t("sessionsHubDispatchSend")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
