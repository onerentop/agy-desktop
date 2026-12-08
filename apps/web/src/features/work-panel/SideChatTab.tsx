import type { Session } from "@agy-desktop/shared";
import {
  ArrowUp,
  Check,
  Copy,
  CornerDownLeft,
  Loader2,
  MessageSquareText,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MarkdownRenderer } from "../../components/MarkdownRenderer.tsx";
import { type SideChatMessage, useAppStore } from "../../stores/appStore.ts";

const EMPTY_SIDE_CHAT_MESSAGES: SideChatMessage[] = [];

export function SideChatTab({ session }: { session: Session | null }) {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const sessionId = session?.id ?? null;

  const pendingSideChatQuote = useAppStore((s) => s.pendingSideChatQuote);
  const clearPendingSideChatQuote = useAppStore((s) => s.clearPendingSideChatQuote);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const showToast = useAppStore((s) => s.showToast);
  const setSideChatInput = useAppStore((s) => s.setSideChatInput);
  const setSideChatQuote = useAppStore((s) => s.setSideChatQuote);
  const clearSideChatHistory = useAppStore((s) => s.clearSideChatHistory);
  const sendSideChatQuestion = useAppStore((s) => s.sendSideChatQuestion);

  const messages = useAppStore((s) =>
    sessionId
      ? (s.sideChatHistoryBySession[sessionId] ?? EMPTY_SIDE_CHAT_MESSAGES)
      : EMPTY_SIDE_CHAT_MESSAGES,
  );
  const input = useAppStore((s) => (sessionId ? (s.sideChatInputBySession[sessionId] ?? "") : ""));
  const activeQuote = useAppStore((s) =>
    sessionId ? (s.sideChatQuoteBySession[sessionId] ?? null) : null,
  );
  const loading = useAppStore((s) =>
    sessionId ? s.sideChatLoadingBySession[sessionId] === true : false,
  );

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!sessionId || !pendingSideChatQuote) return;
    if (pendingSideChatQuote.sessionId !== sessionId) return;
    setSideChatQuote(sessionId, pendingSideChatQuote.quote);
    clearPendingSideChatQuote();
    const rafId = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(rafId);
  }, [sessionId, pendingSideChatQuote, setSideChatQuote, clearPendingSideChatQuote]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: messages.length/loading are intentional triggers to scroll the list to the bottom
  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, loading]);

  if (!session) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-[var(--text-muted)]">
        <MessageSquareText className="mb-2 h-6 w-6 opacity-50" />
        <span>
          {isZh ? "请先选择一个会话后再使用侧边追问。" : "Select a session to use Side Chat."}
        </span>
      </div>
    );
  }

  const handleSend = async () => {
    await sendSideChatQuestion(session.id, isZh);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-sidebar)]">
      {/* Info bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
        <span className="truncate">
          {isZh
            ? "仅作临时追问参考，不写入或污染主会话历史"
            : "Ephemeral side Q&A — never pollutes main session"}
        </span>
        {messages.length > 0 && (
          <button
            type="button"
            title={isZh ? "清空侧边记录" : "Clear side chat"}
            onClick={() => clearSideChatHistory(session.id)}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3 w-3" />
            <span>{isZh ? "清空" : "Clear"}</span>
          </button>
        )}
      </div>

      {/* Messages */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {messages.length === 0 ? (
          <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-1.5 text-center text-xs text-[var(--text-muted)]">
            <MessageSquareText className="h-5 w-5 opacity-60" />
            <p className="font-medium text-[var(--text-secondary)]">
              {isZh ? "基于当前会话随时提问" : "Ask anything about this session"}
            </p>
            <p className="max-w-[240px] text-[11px] leading-relaxed">
              {isZh
                ? "也可在主对话区划选文字后点击「侧边追问」，快速解释代码或方案。"
                : "Select text in chat and click Side Chat to explain code or ideas without cluttering the thread."}
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col gap-1 ${m.role === "user" ? "items-end" : "items-start"}`}
            >
              {m.role === "user" ? (
                <div className="max-w-[90%] rounded-2xl bg-[var(--bg-active)] px-3 py-2 text-xs text-[var(--text-primary)]">
                  {m.quote && (
                    <div className="mb-1.5 line-clamp-3 border-l-2 border-[var(--border-strong)] pl-2 text-[10.5px] text-[var(--text-muted)]">
                      {m.quote}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap break-words">{m.text}</div>
                </div>
              ) : (
                <div
                  className={`group/msg w-full rounded-xl border px-3 py-2 text-xs ${
                    m.error
                      ? "border-[var(--status-error)]/40 bg-[var(--status-error)]/10 text-[var(--status-error)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                  }`}
                >
                  {m.error ? (
                    <div className="whitespace-pre-wrap break-words">{m.text}</div>
                  ) : (
                    <MarkdownRenderer content={m.text} />
                  )}
                  {!m.error && (
                    <div className="mt-1.5 flex items-center justify-end gap-1.5 border-t border-[var(--border-subtle)]/60 pt-1.5 text-[10.5px] text-[var(--text-muted)]">
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(m.text);
                          setCopiedId(m.id);
                          if (copyTimerRef.current !== null) {
                            window.clearTimeout(copyTimerRef.current);
                          }
                          copyTimerRef.current = window.setTimeout(() => {
                            copyTimerRef.current = null;
                            setCopiedId(null);
                          }, 1500);
                        }}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {copiedId === m.id ? (
                          <Check className="h-3 w-3 text-[var(--status-success)]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{isZh ? "复制" : "Copy"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          insertComposerText(m.text);
                          showToast(
                            isZh ? "已插入主输入框" : "Inserted into main composer",
                            "success",
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <CornerDownLeft className="h-3 w-3" />
                        <span>{isZh ? "插入主框" : "Insert"}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}

        {loading && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--status-running)]" />
            <span>{isZh ? "正在思考回答…" : "Thinking…"}</span>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      <div className="border-t border-[var(--border-subtle)] p-2.5">
        {activeQuote && (
          <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
            <span className="line-clamp-2 flex-1 border-l-2 border-[var(--accent-neutral)] pl-2">
              {activeQuote}
            </span>
            <button
              type="button"
              onClick={() => setSideChatQuote(session.id, null)}
              className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        <div className="flex items-end gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 focus-within:border-[var(--accent-neutral)]">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => {
              setSideChatInput(session.id, e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              isZh ? "输入侧边追问（Enter 发送）…" : "Ask a side question (Enter to send)…"
            }
            className="max-h-28 min-h-[38px] flex-1 resize-none bg-transparent text-xs leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
          <button
            type="button"
            disabled={!input.trim() || loading}
            onClick={() => void handleSend()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-neutral)] text-[var(--accent-contrast)] transition hover:opacity-90 disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
