import type {
  PendingAskRequest,
  PendingPermissionRequest,
  Session,
  TranscriptBlock,
} from "@agy-desktop/shared";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ExternalLink,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  PanelLeft,
  Search,
  Send,
  Square,
  Wrench,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "../../stores/appStore.ts";
import type { LiveToolCall } from "../../stores/slices/types.ts";
import { MarkdownRenderer } from "../chat/index.ts";

const STORAGE_KEY = "agy-multipane-board-v1";
const MAX_PANES = 12;
const MIN_FONT_SIZE = 11;
const MAX_FONT_SIZE = 16;
const DEFAULT_FONT_SIZE = 12;

type ColumnOption = 0 | 2 | 3 | 4 | 6;

const COLUMN_OPTIONS: ReadonlyArray<{ value: ColumnOption; label: string }> = [
  { value: 0, label: "自动" },
  { value: 2, label: "2 列" },
  { value: 3, label: "3 列" },
  { value: 4, label: "4 列" },
  { value: 6, label: "6 列" },
];

const EMPTY_PERMISSIONS: PendingPermissionRequest[] = [];
const EMPTY_ASKS: PendingAskRequest[] = [];
const EMPTY_TOOLS: LiveToolCall[] = [];

interface PersistedBoardState {
  sessionIds: string[];
  columns: ColumnOption;
  fontSize: number;
  hasStored: boolean;
}

function clampFontSize(val: unknown): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return DEFAULT_FONT_SIZE;
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(val)));
}

function normalizeColumns(val: unknown): ColumnOption {
  if (val === 0 || val === 2 || val === 3 || val === 4 || val === 6) return val;
  return 0;
}

function loadPersistedState(): PersistedBoardState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { sessionIds: [], columns: 0, fontSize: DEFAULT_FONT_SIZE, hasStored: false };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { sessionIds: [], columns: 0, fontSize: DEFAULT_FONT_SIZE, hasStored: false };
    }
    const rec = parsed as Record<string, unknown>;
    const rawIds = Array.isArray(rec.sessionIds) ? rec.sessionIds : [];
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const item of rawIds) {
      if (typeof item === "string" && item.trim() && !seen.has(item)) {
        seen.add(item);
        deduped.push(item);
        if (deduped.length >= MAX_PANES) break;
      }
    }
    return {
      sessionIds: deduped,
      columns: normalizeColumns(rec.columns),
      fontSize: clampFontSize(rec.fontSize),
      hasStored: true,
    };
  } catch {
    return { sessionIds: [], columns: 0, fontSize: DEFAULT_FONT_SIZE, hasStored: false };
  }
}

function savePersistedState(state: {
  sessionIds: string[];
  columns: ColumnOption;
  fontSize: number;
}): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function resolveGridColumns(columns: ColumnOption, paneCount: number): number {
  if (columns !== 0) return columns;
  if (paneCount <= 1) return 1;
  if (paneCount <= 4) return 2;
  if (paneCount <= 6) return 3;
  return 4;
}

function extractBlockText(block: TranscriptBlock): string {
  const payload = (block.payload ?? {}) as Record<string, unknown>;
  if (typeof payload.text === "string") return payload.text;
  if (typeof payload.message === "string") return payload.message;
  if (typeof payload.title === "string") return payload.title;
  return "";
}

interface MultiPaneCardProps {
  session: Session;
  fontSize: number;
  focused: boolean;
  onToggleFocus: (sessionId: string) => void;
  onOpenInSingleChat: (sessionId: string) => void;
  onRemoveFromGrid: (sessionId: string) => void;
}

const MultiPaneCard = memo(function MultiPaneCard({
  session,
  fontSize,
  focused,
  onToggleFocus,
  onOpenInSingleChat,
  onRemoveFromGrid,
}: MultiPaneCardProps) {
  const sessionId = session.id;
  const running = useAppStore((s) => s.runningSessions[sessionId] === true);
  const streamingText = useAppStore((s) => s.streamingTextBySession[sessionId] ?? "");
  const streamingThinking = useAppStore((s) => s.streamingThinkingBySession[sessionId] ?? "");
  const streamingTools = useAppStore((s) => s.streamingToolsBySession[sessionId] ?? EMPTY_TOOLS);
  const pendingPermissions = useAppStore(
    (s) => s.pendingPermissionsBySession[sessionId] ?? EMPTY_PERMISSIONS,
  );
  const pendingAsks = useAppStore((s) => s.pendingAsksBySession[sessionId] ?? EMPTY_ASKS);
  const showToast = useAppStore((s) => s.showToast);

  const pendingCount = pendingPermissions.length + pendingAsks.length;

  const [blocks, setBlocks] = useState<TranscriptBlock[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");

  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const prevRunningRef = useRef(running);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
    };
  }, []);

  const loadTranscript = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (mountedRef.current) setLoading(true);
    try {
      const res = await window.agyDesktop.sessions.getTranscript(sessionId, { limit: 80 });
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

  // Initial load & refresh whenever session.updatedAt advances
  useEffect(() => {
    void session.updatedAt;
    void loadTranscript();
  }, [loadTranscript, session.updatedAt]);

  // Refresh immediately when background turn finishes
  useEffect(() => {
    if (prevRunningRef.current && !running) {
      void loadTranscript();
    }
    prevRunningRef.current = running;
  }, [running, loadTranscript]);

  // Keep scrolled to bottom when pinned and new content arrives
  useEffect(() => {
    if (blocks.length < 0 && streamingText.length < 0 && streamingTools.length < 0) return;
    const el = scrollRef.current;
    if (!el || !pinnedToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [blocks.length, streamingText, streamingTools.length]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedToBottomRef.current = distanceFromBottom < 48;
  }, []);

  const handleSend = useCallback(async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");
    pinnedToBottomRef.current = true;
    try {
      await window.agyDesktop.agent.sendPrompt({ sessionId, text });
      if (!mountedRef.current) return;
      void loadTranscript();
    } catch (err) {
      if (mountedRef.current) {
        setDraft(text);
      }
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current) {
        setSending(false);
      }
    }
  }, [draft, sending, sessionId, loadTranscript, showToast]);

  const handleStop = useCallback(async () => {
    try {
      await window.agyDesktop.agent.cancelTurn(sessionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }, [sessionId, showToast]);

  const recentBlocks = useMemo(() => {
    if (blocks.length <= 40) return blocks;
    return blocks.slice(blocks.length - 40);
  }, [blocks]);

  const displayTitle = session.title === "New Session" ? "新会话" : session.title;

  return (
    <article
      className={`flex min-h-0 flex-col overflow-hidden rounded-xl border bg-[var(--bg-surface)] shadow-2xs transition-colors ${
        pendingCount > 0
          ? "border-[var(--status-approval)]/70"
          : running
            ? "border-[var(--status-running)]/55"
            : "border-[var(--border-subtle)]"
      }`}
    >
      {/* Card Header */}
      <header className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/70 px-2.5 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            title={displayTitle}
            className="truncate text-[12px] font-semibold text-[var(--text-primary)]"
          >
            {displayTitle}
          </span>

          {pendingCount > 0 && (
            <button
              type="button"
              onClick={() => onOpenInSingleChat(sessionId)}
              title="点击直达单聊处理待审批请求"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--status-approval)]/45 bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-approval)] transition-opacity hover:opacity-85"
            >
              <AlertCircle className="h-2.5 w-2.5 shrink-0" />
              <span>待审批 {pendingCount}</span>
            </button>
          )}

          {running && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-running)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--status-running)]" />
              <span>运行中</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => onToggleFocus(sessionId)}
            title={focused ? "退出聚焦 (Esc)" : "放大聚焦查看"}
            aria-label={focused ? "退出聚焦" : "放大聚焦查看"}
            className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
              focused
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            {focused ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onOpenInSingleChat(sessionId)}
            title="在单聊打开"
            aria-label="在单聊打开"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onRemoveFromGrid(sessionId)}
            title="移出网格（不关闭会话）"
            aria-label="移出网格"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Transcript Stream */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        style={{ fontSize: `${fontSize}px` }}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-[var(--bg-canvas)]/55 px-2.5 py-2 leading-relaxed"
      >
        {loading && recentBlocks.length === 0 ? (
          <div className="flex items-center justify-center gap-1.5 py-8 text-[11px] text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>加载对话中…</span>
          </div>
        ) : recentBlocks.length === 0 && !running && !streamingText ? (
          <div className="py-8 text-center text-[11px] text-[var(--text-muted)]">
            暂无消息，可在下方直接输入推进该会话
          </div>
        ) : (
          recentBlocks.map((b) => {
            if (b.kind === "thinking") return null;
            if (b.kind === "tool_call") {
              const title = extractBlockText(b) || "Tool";
              return (
                <div
                  key={b.id}
                  className="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[0.9em] text-[var(--text-secondary)]"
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
                  <div className="max-w-[88%] rounded-xl bg-[var(--ds-tile)] px-2.5 py-1.5 whitespace-pre-wrap text-[var(--text-primary)]">
                    {text}
                  </div>
                ) : isError ? (
                  <div className="rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1.5 text-[var(--status-error)]">
                    {text}
                  </div>
                ) : (
                  <div className="selectable-content text-[var(--text-primary)]">
                    <MarkdownRenderer content={text} />
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Live streaming section */}
        {(running || Boolean(streamingText)) && (
          <div className="space-y-1.5 rounded-lg border border-[var(--status-running)]/30 bg-[var(--bg-surface)]/80 p-2">
            {running && (
              <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--status-running)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>正在生成…</span>
              </div>
            )}
            {streamingThinking && (
              <div className="line-clamp-2 text-[0.9em] text-[var(--text-muted)]">
                {streamingThinking}
              </div>
            )}
            {streamingTools.length > 0 && (
              <div className="space-y-1">
                {streamingTools.slice(-3).map((tool) => (
                  <div
                    key={tool.toolCallId}
                    className="flex items-center gap-1.5 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[0.85em] text-[var(--text-secondary)]"
                  >
                    <Wrench className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">{tool.title}</span>
                  </div>
                ))}
              </div>
            )}
            {streamingText && (
              <div className="selectable-content text-[var(--text-primary)]">
                <MarkdownRenderer content={streamingText} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Independent Draft Composer */}
      <footer className="flex shrink-0 items-end gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5">
        <textarea
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder="输入指令，回车直接发送…"
          aria-label={`向 ${displayTitle} 发送消息`}
          className="max-h-20 min-h-[28px] flex-1 resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors focus:border-[var(--border-strong)]"
        />
        {running ? (
          <button
            type="button"
            onClick={() => void handleStop()}
            title="停止当前生成"
            aria-label="停止当前生成"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--status-error)]/15 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/25"
          >
            <Square className="h-3 w-3 fill-current" />
          </button>
        ) : null}
        <button
          type="button"
          disabled={!draft.trim() || sending}
          onClick={() => void handleSend()}
          title="发送 (Enter)"
          aria-label="发送"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-neutral)] text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-35"
        >
          {sending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
        </button>
      </footer>
    </article>
  );
});

export function MultiPaneBoard() {
  const sessions = useAppStore((s) => s.sessions);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);
  const selectSession = useAppStore((s) => s.selectSession);
  const showToast = useAppStore((s) => s.showToast);

  const [initial] = useState<PersistedBoardState>(() => loadPersistedState());
  const [selectedIds, setSelectedIds] = useState<string[]>(initial.sessionIds);
  const [columns, setColumns] = useState<ColumnOption>(initial.columns);
  const [fontSize, setFontSize] = useState<number>(initial.fontSize);
  const [hasSeededDefaults, setHasSeededDefaults] = useState<boolean>(initial.hasStored);
  const [pickerOpen, setPickerOpen] = useState<boolean>(true);
  const [pickerQuery, setPickerQuery] = useState<string>("");
  const [focusedSessionId, setFocusedSessionId] = useState<string | null>(null);

  const sessionMap = useMemo(() => {
    const map = new Map<string, Session>();
    for (const s of sessions) {
      map.set(s.id, s);
    }
    return map;
  }, [sessions]);

  const sortedAvailableSessions = useMemo(() => {
    const list = sessions.filter((s) => !s.archived);
    list.sort((a, b) => b.updatedAt - a.updatedAt);
    return list;
  }, [sessions]);

  // First-time visit: auto-populate up to 4 recent sessions so board is immediately useful
  useEffect(() => {
    if (hasSeededDefaults) return;
    if (sortedAvailableSessions.length === 0) return;
    const defaults = sortedAvailableSessions.slice(0, 4).map((s) => s.id);
    setSelectedIds(defaults);
    setHasSeededDefaults(true);
  }, [hasSeededDefaults, sortedAvailableSessions]);

  // Persist to localStorage
  useEffect(() => {
    if (!hasSeededDefaults && selectedIds.length === 0) return;
    savePersistedState({ sessionIds: selectedIds, columns, fontSize });
  }, [selectedIds, columns, fontSize, hasSeededDefaults]);

  // Resolve valid visible sessions while keeping user ordering
  const activePaneSessions = useMemo(() => {
    const list: Session[] = [];
    for (const id of selectedIds) {
      const found = sessionMap.get(id);
      if (found) list.push(found);
    }
    return list;
  }, [selectedIds, sessionMap]);

  // Clear focus if focused session is removed
  useEffect(() => {
    if (focusedSessionId && !activePaneSessions.some((s) => s.id === focusedSessionId)) {
      setFocusedSessionId(null);
    }
  }, [focusedSessionId, activePaneSessions]);

  // Escape exits focus mode
  useEffect(() => {
    if (!focusedSessionId) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        setFocusedSessionId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusedSessionId]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filteredPickerSessions = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return sortedAvailableSessions;
    return sortedAvailableSessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sortedAvailableSessions, pickerQuery]);

  const toggleSessionSelection = useCallback(
    (sessionId: string) => {
      setHasSeededDefaults(true);
      setSelectedIds((prev) => {
        if (prev.includes(sessionId)) {
          return prev.filter((id) => id !== sessionId);
        }
        if (prev.length >= MAX_PANES) {
          showToast(`最多同屏监控 ${MAX_PANES} 个会话`, "info");
          return prev;
        }
        return [...prev, sessionId];
      });
    },
    [showToast],
  );

  const handleRemoveFromGrid = useCallback((sessionId: string) => {
    setHasSeededDefaults(true);
    setSelectedIds((prev) => prev.filter((id) => id !== sessionId));
  }, []);

  const handleToggleFocus = useCallback((sessionId: string) => {
    setFocusedSessionId((prev) => (prev === sessionId ? null : sessionId));
  }, []);

  const handleOpenInSingleChat = useCallback(
    (sessionId: string) => {
      useAppStore.setState({ mainView: "chat" });
      void selectSession(sessionId);
    },
    [selectSession],
  );

  const handleBackToSingleChat = useCallback(() => {
    useAppStore.setState({ mainView: "chat" });
  }, []);

  const focusedSession = focusedSessionId ? (sessionMap.get(focusedSessionId) ?? null) : null;
  const effectiveCols = resolveGridColumns(columns, activePaneSessions.length);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleBackToSingleChat}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回单对话</span>
          </button>

          <div className="h-3.5 w-px bg-[var(--border-subtle)]" />

          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
            <LayoutGrid className="h-3.5 w-3.5 text-[var(--status-accent)]" />
            <span>多屏并行板</span>
          </div>

          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
            {activePaneSessions.length}/{MAX_PANES}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Column Switcher Capsules */}
          <fieldset
            aria-label="列数切换"
            className="m-0 inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5"
          >
            {COLUMN_OPTIONS.map((opt) => {
              const active = columns === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setColumns(opt.value)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    active
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-2xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </fieldset>

          {/* Font Size Controls */}
          <fieldset
            aria-label="字号调节"
            className="m-0 inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5"
          >
            <button
              type="button"
              disabled={fontSize <= MIN_FONT_SIZE}
              onClick={() => setFontSize((v) => Math.max(MIN_FONT_SIZE, v - 1))}
              title="缩小字号"
              className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              A-
            </button>
            <span className="px-1.5 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
              {fontSize}px
            </span>
            <button
              type="button"
              disabled={fontSize >= MAX_FONT_SIZE}
              onClick={() => setFontSize((v) => Math.min(MAX_FONT_SIZE, v + 1))}
              title="放大字号"
              className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              A+
            </button>
          </fieldset>

          {/* Session Picker Drawer Toggle */}
          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
              pickerOpen
                ? "border-[var(--border-strong)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <PanelLeft className="h-3.5 w-3.5" />
            <span>选择会话</span>
          </button>
        </div>
      </header>

      {/* Body: Collapsible Picker + Grid */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {pickerOpen && (
          <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
              <span className="text-[11.5px] font-semibold text-[var(--text-primary)]">
                选择监控会话
              </span>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setHasSeededDefaults(true);
                    setSelectedIds([]);
                  }}
                  className="text-[11px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                >
                  清空
                </button>
              )}
            </div>

            <div className="shrink-0 border-b border-[var(--border-subtle)] p-2">
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1">
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="搜索会话标题…"
                  aria-label="搜索会话标题"
                  className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                />
                {pickerQuery && (
                  <button
                    type="button"
                    onClick={() => setPickerQuery("")}
                    aria-label="清除搜索"
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
              {filteredPickerSessions.length === 0 ? (
                <div className="py-8 text-center text-[11.5px] text-[var(--text-muted)]">
                  没有匹配的会话
                </div>
              ) : (
                filteredPickerSessions.map((session) => {
                  const checked = selectedSet.has(session.id);
                  const isRunning = runningSessions[session.id] === true;
                  const permCount = pendingPermissionsBySession[session.id]?.length ?? 0;
                  const askCount = pendingAsksBySession[session.id]?.length ?? 0;
                  const pendingTotal = permCount + askCount;
                  const disabled = !checked && selectedIds.length >= MAX_PANES;
                  const title = session.title === "New Session" ? "新会话" : session.title;

                  return (
                    <button
                      key={session.id}
                      type="button"
                      aria-pressed={checked}
                      disabled={disabled}
                      onClick={() => toggleSessionSelection(session.id)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                        checked
                          ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      } disabled:cursor-not-allowed disabled:opacity-45`}
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                          checked
                            ? "border-[var(--accent-neutral)] bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        }`}
                      >
                        {checked && <Check className="h-3 w-3 stroke-[2.5]" />}
                      </span>

                      <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
                        {title}
                      </span>

                      <div className="flex shrink-0 items-center gap-1">
                        {pendingTotal > 0 && (
                          <span className="rounded-full bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--status-approval)]">
                            审批 {pendingTotal}
                          </span>
                        )}
                        {isRunning && (
                          <span
                            title="运行中"
                            className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--status-running)]"
                          />
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {/* Main Parallel Grid / Focused Pane */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-2.5">
          {focusedSession ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="flex shrink-0 items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] text-[var(--text-secondary)]">
                <span>正在单格聚焦查看</span>
                <button
                  type="button"
                  onClick={() => setFocusedSessionId(null)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Minimize2 className="h-3 w-3" />
                  <span>恢复网格 (Esc)</span>
                </button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col">
                <MultiPaneCard
                  key={focusedSession.id}
                  session={focusedSession}
                  fontSize={fontSize}
                  focused
                  onToggleFocus={handleToggleFocus}
                  onOpenInSingleChat={handleOpenInSingleChat}
                  onRemoveFromGrid={handleRemoveFromGrid}
                />
              </div>
            </div>
          ) : activePaneSessions.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/40 p-8 text-center">
              <LayoutGrid className="h-8 w-8 text-[var(--text-muted)]" />
              <h2 className="mt-3 text-[15px] font-semibold text-[var(--text-primary)]">
                尚未选择同屏会话
              </h2>
              <p className="mt-1 max-w-sm text-[12.5px] text-[var(--text-secondary)]">
                在左侧勾选最多 {MAX_PANES}{" "}
                个会话，即可在一个视图内并行监控输出、处理审批并独立发送指令。
              </p>
              {!pickerOpen && (
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
                >
                  <PanelLeft className="h-3.5 w-3.5" />
                  <span>打开会话选择器</span>
                </button>
              )}
            </div>
          ) : (
            <div
              className="grid min-h-0 flex-1 gap-2.5 overflow-hidden"
              style={{
                gridTemplateColumns: `repeat(${effectiveCols}, minmax(0, 1fr))`,
                gridAutoRows: "minmax(0, 1fr)",
              }}
            >
              {activePaneSessions.map((session) => (
                <MultiPaneCard
                  key={session.id}
                  session={session}
                  fontSize={fontSize}
                  focused={false}
                  onToggleFocus={handleToggleFocus}
                  onOpenInSingleChat={handleOpenInSingleChat}
                  onRemoveFromGrid={handleRemoveFromGrid}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
