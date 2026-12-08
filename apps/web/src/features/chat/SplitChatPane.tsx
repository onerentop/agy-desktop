import type { TranscriptBlock } from "@agy-desktop/shared";
import { ArrowLeftRight, Loader2, Maximize2, Send, Square, Wrench, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { MarkdownRenderer } from "./MarkdownRenderer.tsx";

const EMPTY_TOOLS: Array<{ toolCallId: string; title: string; status: string }> = [];

function extractBlockText(block: TranscriptBlock): string {
  const payload = (block.payload ?? {}) as Record<string, unknown>;
  if (typeof payload.text === "string") return payload.text;
  if (typeof payload.message === "string") return payload.message;
  if (typeof payload.title === "string") return payload.title;
  return "";
}

export function SplitChatPane({ sessionId }: { sessionId: string }) {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");

  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const running = useAppStore((s) => s.runningSessions[sessionId] === true);
  const streamingText = useAppStore((s) => s.streamingTextBySession[sessionId] ?? "");
  const streamingThinking = useAppStore((s) => s.streamingThinkingBySession[sessionId] ?? "");
  const streamingTools = useAppStore((s) => s.streamingToolsBySession[sessionId] ?? EMPTY_TOOLS);
  const selectSession = useAppStore((s) => s.selectSession);
  const openSplitSession = useAppStore((s) => s.openSplitSession);
  const closeSplitSession = useAppStore((s) => s.closeSplitSession);
  const swapSplitSession = useAppStore((s) => s.swapSplitSession);
  const showToast = useAppStore((s) => s.showToast);

  const [blocks, setBlocks] = useState<TranscriptBlock[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const prevSessionIdRef = useRef(sessionId);
  const prevRunningRef = useRef(running);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
    };
  }, []);

  const currentSession = useMemo(
    () => sessions.find((s) => s.id === sessionId) ?? null,
    [sessions, sessionId],
  );
  const otherSessions = useMemo(
    () =>
      sessions
        .filter((s) => !s.archived && s.id !== activeSessionId)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 40),
    [sessions, activeSessionId],
  );

  const loadTranscript = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (mountedRef.current) setLoading(true);
    try {
      const res = await window.agyDesktop.sessions.getTranscript(sessionId, { limit: 200 });
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setBlocks(res.blocks ?? []);
    } catch {
      // Ignore transient read errors
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [sessionId]);

  useEffect(() => {
    void loadTranscript();
  }, [loadTranscript]);

  // Auto-refresh transcript when background turn finishes; sync ref when switching sessions
  useEffect(() => {
    if (prevSessionIdRef.current !== sessionId) {
      prevSessionIdRef.current = sessionId;
      prevRunningRef.current = running;
      return;
    }
    if (prevRunningRef.current && !running) {
      void loadTranscript();
    }
    prevRunningRef.current = running;
  }, [sessionId, running, loadTranscript]);

  // Auto-scroll to bottom when new blocks or streaming output arrive
  // biome-ignore lint/correctness/useExhaustiveDependencies: blocks.length/streamingText/streamingTools.length are intentional scroll triggers
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [blocks.length, streamingText, streamingTools.length]);

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || running || sending) return;
    const targetSessionId = sessionId;
    setSending(true);
    setDraft("");
    try {
      await window.agyDesktop.agent.sendPrompt({ sessionId: targetSessionId, text });
      if (!mountedRef.current || prevSessionIdRef.current !== targetSessionId) return;
      void loadTranscript();
    } catch (err) {
      if (mountedRef.current && prevSessionIdRef.current === targetSessionId) {
        setDraft(text);
      }
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current && prevSessionIdRef.current === targetSessionId) {
        setSending(false);
      }
    }
  };

  const handleStop = async () => {
    try {
      await window.agyDesktop.agent.cancelTurn(sessionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <section className="flex min-h-0 min-w-[300px] flex-1 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
      {/* Split Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
            {isZh ? "分屏" : "Split"}
          </span>
          <select
            value={sessionId}
            onChange={(e) => openSplitSession(e.target.value)}
            className="min-w-0 flex-1 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] outline-none"
          >
            {currentSession && !otherSessions.some((s) => s.id === currentSession.id) && (
              <option value={currentSession.id}>{currentSession.title}</option>
            )}
            {otherSessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={swapSplitSession}
            title={isZh ? "主副栏互换" : "Swap Panes"}
            className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              closeSplitSession();
              void selectSession(sessionId);
            }}
            title={isZh ? "切为主会话" : "Focus in Main"}
            className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={closeSplitSession}
            title={isZh ? "关闭分屏" : "Close Split"}
            className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Split Transcript */}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {loading && blocks.length === 0 ? (
          <div className="flex items-center justify-center py-8 text-xs text-[var(--text-muted)]">
            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
            <span>{isZh ? "加载会话内容…" : "Loading transcript…"}</span>
          </div>
        ) : blocks.length === 0 && !running ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            {isZh ? "暂无消息，可在下方直接发送指令" : "No messages yet. Send a prompt below."}
          </div>
        ) : (
          blocks.map((b) => {
            if (b.kind === "thinking") return null;
            if (b.kind === "tool_call") {
              const title = extractBlockText(b) || "Tool";
              return (
                <div
                  key={b.id}
                  className="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)]"
                >
                  <Wrench className="h-3 w-3 shrink-0 opacity-70" />
                  <span className="truncate font-mono">{title}</span>
                </div>
              );
            }
            const text = extractBlockText(b);
            if (!text) return null;
            const isUser = b.role === "user";
            const isError = Boolean((b.payload as Record<string, unknown> | undefined)?.isError);
            return (
              <div key={b.id} className={isUser ? "flex justify-end" : ""}>
                {isUser ? (
                  <div className="max-w-[85%] rounded-2xl bg-[var(--ds-tile)] px-3 py-2 text-xs whitespace-pre-wrap text-[var(--text-primary)]">
                    {text}
                  </div>
                ) : isError ? (
                  <div className="rounded-xl border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3 py-2 text-xs text-[var(--status-error)]">
                    {text}
                  </div>
                ) : (
                  <div className="selectable-content text-xs leading-relaxed text-[var(--text-primary)]">
                    <MarkdownRenderer content={text} />
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Live streaming state for split session */}
        {running && (
          <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--status-running)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{isZh ? "正在生成…" : "Running…"}</span>
            </div>
            {streamingThinking && (
              <div className="line-clamp-3 text-[11px] text-[var(--text-muted)]">
                {streamingThinking}
              </div>
            )}
            {streamingTools.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {streamingTools.slice(-4).map((t) => (
                  <span
                    key={t.toolCallId}
                    className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                  >
                    {t.title}
                  </span>
                ))}
              </div>
            )}
            {streamingText && (
              <div className="selectable-content text-xs leading-relaxed text-[var(--text-primary)]">
                <MarkdownRenderer content={streamingText} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact Composer */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
        <div className="flex items-end gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={isZh ? "在右侧分屏发送指令… (Enter 发送)" : "Send to split session…"}
            className="min-h-[36px] flex-1 resize-none bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
          {running ? (
            <button
              type="button"
              onClick={() => void handleStop()}
              title={isZh ? "停止" : "Stop"}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--status-error)] text-[var(--status-contrast)] hover:opacity-90"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!draft.trim() || sending}
              onClick={() => void handleSend()}
              title={isZh ? "发送" : "Send"}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-neutral)] text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Send className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
