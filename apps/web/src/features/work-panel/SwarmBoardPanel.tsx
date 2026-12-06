import type { SwarmBoardMessage, SwarmMessageKind } from "@agy-desktop/shared";
import {
  ArrowRight,
  Check,
  Loader2,
  MessageSquareText,
  Radio,
  RefreshCw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

export interface SwarmBoardPanelProps {
  projectId?: string | null;
  activeSessionId?: string | null;
  compact?: boolean;
}

type SwarmFilterKind = "all" | SwarmMessageKind;

interface KindMeta {
  id: SwarmMessageKind;
  label: string;
  badgeCls: string;
}

const SWARM_KIND_META: Record<SwarmMessageKind, KindMeta> = {
  brief: {
    id: "brief",
    label: "任务简报",
    badgeCls:
      "border-[var(--status-info-border)] bg-[var(--status-info-soft)] text-[var(--status-info)]",
  },
  handoff: {
    id: "handoff",
    label: "交接",
    badgeCls:
      "border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] text-[var(--status-approval)]",
  },
  review: {
    id: "review",
    label: "评审",
    badgeCls:
      "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning)]",
  },
  question: {
    id: "question",
    label: "提问",
    badgeCls:
      "border-[var(--status-running)]/35 bg-[var(--status-running-soft)] text-[var(--status-running)]",
  },
  decision: {
    id: "decision",
    label: "决策",
    badgeCls:
      "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]",
  },
};

const FILTER_OPTIONS: Array<{ id: SwarmFilterKind; label: string }> = [
  { id: "all", label: "全部" },
  { id: "brief", label: "任务简报" },
  { id: "handoff", label: "交接" },
  { id: "review", label: "评审" },
  { id: "question", label: "提问" },
  { id: "decision", label: "决策" },
];

const POST_KIND_OPTIONS: SwarmMessageKind[] = [
  "brief",
  "handoff",
  "review",
  "question",
  "decision",
];

function formatHandle(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "@all";
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

function formatMessageTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "--:--";
  const date = new Date(ts);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  if (sameDay) {
    return `${hh}:${mm}:${ss}`;
  }
  const mon = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${mon}-${day} ${hh}:${mm}`;
}

export function SwarmBoardPanel({
  projectId = null,
  activeSessionId = null,
  compact = false,
}: SwarmBoardPanelProps) {
  const [messages, setMessages] = useState<SwarmBoardMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterKind, setFilterKind] = useState<SwarmFilterKind>("all");

  const [draftKind, setDraftKind] = useState<SwarmMessageKind>("brief");
  const [draftTarget, setDraftTarget] = useState("@all");
  const [draftContent, setDraftContent] = useState("");
  const [posting, setPosting] = useState(false);

  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const loadMessages = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const snap = await window.agyDesktop.swarmBoard.list(projectId ?? null);
        setMessages(snap.messages ?? []);
      } catch (err) {
        if (!silent) {
          setNotice({
            tone: "error",
            text: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    setConfirmingClear(false);
    setNotice(null);
    void loadMessages(false);
    const unsub = window.agyDesktop.agent.onEvent((event) => {
      if (
        event.type === "fleet_updated" ||
        event.type === "workers_updated" ||
        event.type === "sessions_updated"
      ) {
        void loadMessages(true);
      }
    });
    return () => unsub();
  }, [loadMessages]);

  const countsByKind = useMemo(() => {
    const counts: Record<SwarmFilterKind, number> = {
      all: messages.length,
      brief: 0,
      handoff: 0,
      review: 0,
      question: 0,
      decision: 0,
    };
    for (const msg of messages) {
      counts[msg.kind] += 1;
    }
    return counts;
  }, [messages]);

  const filteredMessages = useMemo(() => {
    if (filterKind === "all") return messages;
    return messages.filter((msg) => msg.kind === filterKind);
  }, [filterKind, messages]);

  const handlePostMessage = async () => {
    const content = draftContent.trim();
    if (!content || posting) return;
    setPosting(true);
    setNotice(null);
    try {
      const normalizedTarget = formatHandle(draftTarget || "@all");
      const res = await window.agyDesktop.swarmBoard.post({
        projectId: projectId ?? null,
        fromSessionId: activeSessionId ?? "human-operator",
        fromRole: "user",
        toTarget: normalizedTarget,
        kind: draftKind,
        content,
      });
      if (!res.ok) {
        setNotice({
          tone: "error",
          text: res.error?.trim() || "发送蜂群消息失败。",
        });
        return;
      }
      setDraftContent("");
      await loadMessages(true);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPosting(false);
    }
  };

  const handleConfirmClear = async () => {
    if (clearing) return;
    setClearing(true);
    setNotice(null);
    try {
      const res = await window.agyDesktop.swarmBoard.clear(projectId ?? null);
      setConfirmingClear(false);
      if (res.ok) {
        setMessages([]);
        setNotice({
          tone: "success",
          text: `已清空 ${res.removedCount} 条共享消息。`,
        });
      } else {
        setNotice({
          tone: "error",
          text: "清空消息板失败。",
        });
      }
    } catch (err) {
      setConfirmingClear(false);
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setClearing(false);
    }
  };

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)] ${
        compact ? "" : "rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
      }`}
    >
      {/* Top Header Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Radio className="h-3.5 w-3.5 shrink-0 text-[var(--status-info)]" />
          <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
            蜂群共享消息板
          </span>
          <span className="rounded-full bg-[var(--bg-hover)] px-1.5 py-px font-mono text-[10px] font-medium text-[var(--text-secondary)] tabular-nums">
            {messages.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadMessages(false)}
            title="刷新消息板"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            {!compact && <span>刷新</span>}
          </button>

          {confirmingClear ? (
            <div className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-1.5 py-0.5">
              <button
                type="button"
                disabled={clearing}
                onClick={() => void handleConfirmClear()}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/15 disabled:opacity-50"
              >
                {clearing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Check className="h-3 w-3" />
                )}
                <span>确认清空？</span>
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={() => setConfirmingClear(false)}
                className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                <X className="h-3 w-3" />
                <span>取消</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={messages.length === 0 || clearing}
              onClick={() => {
                setNotice(null);
                setConfirmingClear(true);
              }}
              title="清空消息板"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--status-error-border)] hover:bg-[var(--status-error-soft)] hover:text-[var(--status-error)] disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
              <span>清空消息板</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)]/80 bg-[var(--bg-canvas)] px-3 py-2">
        {FILTER_OPTIONS.map((opt) => {
          const active = filterKind === opt.id;
          const count = countsByKind[opt.id];
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilterKind(opt.id)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                active
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>{opt.label}</span>
              <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Inline Notice Banner */}
      {notice && (
        <div
          className={`flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px] ${
            notice.tone === "success"
              ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success)]"
              : "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error)]"
          }`}
        >
          <span className="min-w-0 break-words">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="关闭提示"
            className="shrink-0 rounded p-0.5 opacity-75 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Messages Feed */}
      <div
        className={`min-h-0 flex-1 overflow-y-auto px-3 py-2.5 ${compact ? "" : "max-h-[480px]"}`}
      >
        {filteredMessages.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
            <MessageSquareText className="h-6 w-6 text-[var(--text-muted)]/50" />
            <p className="max-w-[260px] text-xs text-[var(--text-muted)]">
              {messages.length === 0
                ? "当前项目蜂群消息板暂无记录。Agent 间的协作简报、交接、评审与决策会实时汇总在此，也可在下方直接人工插话。"
                : "当前筛选条件下暂无匹配消息。"}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {filteredMessages.map((msg) => {
              const meta = SWARM_KIND_META[msg.kind];
              return (
                <article
                  key={msg.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full border px-2 py-px text-[10px] font-medium ${meta.badgeCls}`}
                      >
                        {meta.label}
                      </span>

                      <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)]">
                        <span className="truncate font-medium text-[var(--status-approval)]">
                          {formatHandle(msg.fromRole)}
                        </span>
                        <ArrowRight className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]" />
                        <span className="truncate font-medium text-[var(--status-info)]">
                          {formatHandle(msg.toTarget)}
                        </span>
                      </span>

                      <span className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-px font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
                        R{msg.round}/{msg.maxRounds}
                      </span>
                    </div>

                    <time className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                      {formatMessageTime(msg.createdAt)}
                    </time>
                  </div>

                  <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--text-primary)]">
                    {msg.content}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Human Intervention Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handlePostMessage();
        }}
        className="flex shrink-0 flex-col gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="消息类型"
            value={draftKind}
            onChange={(e) => setDraftKind(e.target.value as SwarmMessageKind)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          >
            {POST_KIND_OPTIONS.map((kind) => (
              <option key={kind} value={kind}>
                {SWARM_KIND_META[kind].label}
              </option>
            ))}
          </select>

          <input
            type="text"
            aria-label="目标成员"
            value={draftTarget}
            onChange={(e) => setDraftTarget(e.target.value)}
            placeholder="@all 或 @成员名"
            className="min-w-[110px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
          />
        </div>

        <div className="flex items-end gap-1.5">
          <textarea
            rows={2}
            aria-label="人工插话内容"
            value={draftContent}
            onChange={(e) => setDraftContent(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handlePostMessage();
              }
            }}
            placeholder="向蜂群发送人工指令、评审意见或决策结论…（Ctrl+Enter 发送）"
            className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
          />
          <button
            type="submit"
            disabled={posting || !draftContent.trim()}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {posting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>发送</span>
          </button>
        </div>
      </form>
    </div>
  );
}
