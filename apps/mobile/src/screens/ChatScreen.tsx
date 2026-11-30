import type { PermissionMode, SessionMode, TranscriptBlock } from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronRight,
  FileCode2,
  FileDiff,
  Lightbulb,
  Loader2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  Wrench,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApprovalDock } from "../components/ApprovalDock.tsx";
import { MarkdownView } from "../components/MarkdownView.tsx";
import { showToast } from "../components/ToastHost.tsx";
import {
  useVoiceDictation,
  VoiceDictationTray,
  VoiceMicButton,
} from "../components/VoiceComposerBar.tsx";
import { mergeDictatedText } from "../services/voiceService.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import type { LiveToolCallItem } from "../types/mobile.ts";

interface ChatScreenProps {
  controlsOpen: boolean;
  onToggleControls?: () => void;
  onOpenApprovalsTab: () => void;
  onOpenDiffTab?: () => void;
  onJumpToSession: (sessionId: string) => void;
  onOpenNewSession: () => void;
}

interface NormalizedToolItem {
  id: string;
  title: string;
  kind: string;
  status: string;
  rawInput?: Record<string, unknown>;
  output?: string;
  changedPaths?: string[];
}

type GroupedTranscriptEntry =
  | { type: "block"; key: string; block: TranscriptBlock }
  | { type: "tool_group"; key: string; items: NormalizedToolItem[] };

function formatStepLabel(item: NormalizedToolItem): {
  label: string;
  category: "file" | "command" | "tool";
} {
  const rawTitle = (item.title || item.kind || "工具调用").trim();
  const kindLower = item.kind.toLowerCase();
  const isCommand =
    kindLower.includes("command") ||
    kindLower.includes("exec") ||
    kindLower.includes("bash") ||
    kindLower.includes("shell") ||
    /^(pnpm|npm|yarn|git|adb|cargo|python|node|pytest|vitest|gradlew)/i.test(rawTitle);

  if (item.changedPaths?.[0]) {
    const segs = item.changedPaths[0].replace(/\\/g, "/").split("/").filter(Boolean);
    return { label: segs[segs.length - 1] ?? item.changedPaths[0], category: "file" };
  }

  if (/^File\s+/i.test(rawTitle) || rawTitle.includes("/") || rawTitle.includes("\\")) {
    const cleaned = rawTitle.replace(/^File\s+/i, "").trim();
    const segs = cleaned.replace(/\\/g, "/").split("/").filter(Boolean);
    const tail = segs[segs.length - 1];
    if (tail?.includes(".")) {
      return { label: tail, category: "file" };
    }
  }

  return { label: rawTitle, category: isCommand ? "command" : "tool" };
}

function isProcessTranscriptBlock(block: TranscriptBlock): boolean {
  return (
    block.kind === "thinking" ||
    block.kind === "tool_call" ||
    block.kind === "permission" ||
    block.kind === "ask"
  );
}

/**
 * Repairs legacy turns where final assistant text was appended into an earlier open text block
 * before subsequent thinking/tool_call blocks. Hoists trailing process blocks ahead of the single
 * assistant text block within that turn while preserving chronological order.
 */
export function normalizeLegacyTurnBlockOrder(blocks: TranscriptBlock[]): TranscriptBlock[] {
  const normalized: TranscriptBlock[] = [];
  let i = 0;

  while (i < blocks.length) {
    const start = blocks[i];
    if (!start) break;

    if (!start.turnId || start.role === "user") {
      normalized.push(start);
      i += 1;
      continue;
    }

    const turnId = start.turnId;
    const slice: TranscriptBlock[] = [];
    while (i < blocks.length) {
      const cur = blocks[i];
      if (!cur || cur.turnId !== turnId || cur.role === "user") break;
      slice.push(cur);
      i += 1;
    }

    const textIndices: number[] = [];
    for (let j = 0; j < slice.length; j += 1) {
      const item = slice[j];
      if (item && item.role === "assistant" && item.kind === "text") {
        textIndices.push(j);
      }
    }

    if (textIndices.length === 1) {
      const textIdx = textIndices[0] ?? -1;
      const hasTrailingProcess = slice
        .slice(textIdx + 1)
        .some((item) => isProcessTranscriptBlock(item));
      if (hasTrailingProcess) {
        const textBlock = slice[textIdx];
        const processBlocks: TranscriptBlock[] = [];
        const otherBefore: TranscriptBlock[] = [];
        const otherAfter: TranscriptBlock[] = [];

        for (let j = 0; j < slice.length; j += 1) {
          if (j === textIdx) continue;
          const item = slice[j];
          if (!item) continue;
          if (isProcessTranscriptBlock(item)) {
            processBlocks.push(item);
          } else if (j < textIdx) {
            otherBefore.push(item);
          } else {
            otherAfter.push(item);
          }
        }

        normalized.push(...otherBefore, ...processBlocks);
        if (textBlock) normalized.push(textBlock);
        normalized.push(...otherAfter);
        continue;
      }
    }

    normalized.push(...slice);
  }

  return normalized;
}

function groupTranscriptBlocks(blocks: TranscriptBlock[]): GroupedTranscriptEntry[] {
  const orderedBlocks = normalizeLegacyTurnBlockOrder(blocks);
  const result: GroupedTranscriptEntry[] = [];
  let pendingTools: NormalizedToolItem[] = [];
  let pendingKey = "";

  const flushTools = () => {
    if (pendingTools.length === 0) return;
    result.push({ type: "tool_group", key: pendingKey, items: pendingTools });
    pendingTools = [];
    pendingKey = "";
  };

  for (const block of orderedBlocks) {
    if (block.kind === "tool_call") {
      const payload = (block.payload ?? {}) as Record<string, unknown>;
      const rawInput =
        payload.rawInput && typeof payload.rawInput === "object"
          ? (payload.rawInput as Record<string, unknown>)
          : undefined;
      const changedPaths = Array.isArray(payload.changedPaths)
        ? payload.changedPaths.map((p) => String(p))
        : undefined;
      if (!pendingKey) pendingKey = `tg-${block.id}`;
      pendingTools.push({
        id: block.id,
        title: String(payload.title ?? payload.name ?? "Tool"),
        kind: String(payload.kind ?? ""),
        status: String(payload.status ?? "completed"),
        rawInput,
        output: payload.output ? String(payload.output) : undefined,
        changedPaths,
      });
      continue;
    }

    flushTools();
    result.push({ type: "block", key: block.id, block });
  }

  flushTools();
  return result;
}

function StepSummaryCard({
  items,
  defaultOpen = false,
}: {
  items: NormalizedToolItem[];
  defaultOpen?: boolean;
}) {
  if (items.length === 0) return null;

  const completedCount = items.filter((it) => it.status === "completed").length;
  const failedCount = items.filter((it) => it.status === "failed").length;
  const runningItem = items.find((it) => it.status !== "completed" && it.status !== "failed");
  const latestItem = runningItem ?? items[items.length - 1];
  const latestMeta = latestItem ? formatStepLabel(latestItem) : null;

  const summaryTitle = runningItem
    ? `正在执行 · ${latestMeta?.label || "操作步骤"}`
    : failedCount > 0
      ? `已完成 ${items.length} 个步骤（${failedCount} 项异常）`
      : items.length === 1 && latestMeta
        ? `已完成 · ${latestMeta.label}`
        : `已完成 ${items.length} 个操作步骤`;

  return (
    <details open={defaultOpen} className="porcelain-card group overflow-hidden rounded-[14px]">
      <summary className="flex min-h-[42px] cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-hover)]">
        <span className="inline-flex min-w-0 flex-1 items-center gap-2">
          {runningItem ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-brand)]" />
          ) : failedCount > 0 ? (
            <XCircle className="h-4 w-4 shrink-0 text-[var(--status-error)]" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-success)]" />
          )}
          <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
            {summaryTitle}
          </span>
        </span>

        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-muted)]">
          <span>{runningItem ? `${completedCount}/${items.length}` : "详情"}</span>
          <ChevronRight className="h-3.5 w-3.5 transition-transform duration-150 group-open:rotate-90" />
        </span>
      </summary>

      <div className="hairline-t divide-y divide-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1">
        {items.map((item) => {
          const { label, category } = formatStepLabel(item);
          const Icon = category === "file" ? FileCode2 : category === "command" ? Terminal : Wrench;
          const isCompleted = item.status === "completed";
          const isFailed = item.status === "failed";
          const isRunning = !isCompleted && !isFailed;

          const detailsParts: string[] = [];
          if (item.rawInput && Object.keys(item.rawInput).length > 0) {
            detailsParts.push(`Input:\n${JSON.stringify(item.rawInput, null, 2).slice(0, 1600)}`);
          }
          if (Array.isArray(item.changedPaths) && item.changedPaths.length > 0) {
            detailsParts.push(`Files:\n${item.changedPaths.join("\n")}`);
          }
          if (item.output) {
            detailsParts.push(`Output:\n${String(item.output).slice(0, 2200)}`);
          }
          const hasDetails = detailsParts.length > 0;

          return (
            <details key={item.id} className="group/item py-1.5">
              <summary
                title={item.title}
                className={`flex min-h-[28px] list-none items-center justify-between gap-2 rounded-[8px] px-1 ${
                  hasDetails ? "cursor-pointer hover:bg-[var(--bg-hover)]" : "cursor-default"
                }`}
              >
                <span className="inline-flex min-w-0 flex-1 items-center gap-2">
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isRunning
                        ? "text-[var(--accent-brand)]"
                        : isFailed
                          ? "text-[var(--status-error)]"
                          : "text-[var(--text-muted)]"
                    }`}
                  />
                  <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
                    {label}
                  </span>
                </span>

                <span className="inline-flex shrink-0 items-center gap-1.5">
                  <span
                    className={`rounded-full px-2 py-[2px] text-[10px] font-semibold leading-none ${
                      isCompleted
                        ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                        : isFailed
                          ? "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                          : "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                    }`}
                  >
                    {isCompleted ? "完成" : isFailed ? "失败" : "运行中"}
                  </span>
                  {hasDetails ? (
                    <ChevronRight className="h-3 w-3 text-[var(--text-muted)] transition-transform duration-150 group-open/item:rotate-90" />
                  ) : null}
                </span>
              </summary>

              {hasDetails ? (
                <pre className="selectable-content mt-1.5 max-h-52 overflow-auto rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] leading-[1.55] text-[var(--text-secondary)]">
                  {detailsParts.join("\n\n")}
                </pre>
              ) : null}
            </details>
          );
        })}
      </div>
    </details>
  );
}

export function isLikelyEnglishThought(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 12) return false;
  let latinLetters = 0;
  let cjkChars = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
      cjkChars += 1;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      latinLetters += 1;
    }
  }
  if (latinLetters < 12) return false;
  const totalAlpha = latinLetters + cjkChars;
  if (totalAlpha === 0) return false;
  return cjkChars / totalAlpha < 0.18;
}

function ThinkingTimelineRow({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const canTranslate = useMobileStore((s) => Boolean(s.capabilities.translateThought));
  const translateThought = useMobileStore((s) => s.translateThought);
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const lastRequestedLenRef = useRef(0);

  const needsTranslation = canTranslate && isLikelyEnglishThought(text);

  useEffect(() => {
    if (!needsTranslation) {
      setTranslatedText(null);
      return;
    }
    let cancelled = false;
    const run = () => {
      lastRequestedLenRef.current = text.length;
      void translateThought(text, "zh-CN").then((res) => {
        if (cancelled || !res.translated || !res.text) return;
        setTranslatedText(res.text);
      });
    };

    if (!streaming) {
      run();
      return () => {
        cancelled = true;
      };
    }

    const delta = text.length - lastRequestedLenRef.current;
    const delayMs = delta >= 160 ? 500 : 1200;
    const timer = window.setTimeout(run, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, streaming, needsTranslation, translateThought]);

  const effectiveText = needsTranslation && translatedText && !showOriginal ? translatedText : text;

  return (
    <details
      open={streaming}
      className="group overflow-hidden rounded-[14px] border border-[var(--thought-border)] border-l-[3px] border-l-[var(--thought-accent)] bg-[var(--thought-bg)]"
    >
      <summary className="flex min-h-[38px] cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-[var(--bg-hover)]">
        <span className="inline-flex min-w-0 items-center gap-2">
          <Lightbulb className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
          <span className="truncate text-[12px] font-bold text-[var(--accent-brand)]">
            {streaming ? "正在思考…" : translatedText ? "思考摘要（中文）" : "思考摘要"}
          </span>
        </span>

        <span className="inline-flex shrink-0 items-center gap-1.5">
          {translatedText ? (
            <button
              type="button"
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                setShowOriginal((v) => !v);
              }}
              className="rounded-full border border-[var(--border-accent)] bg-[var(--bg-surface)] px-2 py-[2px] text-[10px] font-semibold text-[var(--accent-brand)] transition-opacity active:opacity-80"
            >
              {showOriginal ? "译文" : "原文"}
            </button>
          ) : null}
          {streaming ? (
            <span className="animate-agy-pulse h-1.5 w-1.5 rounded-full bg-[var(--accent-brand)]" />
          ) : (
            <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
              {effectiveText.length} 字
            </span>
          )}
          <ChevronRight className="h-3.5 w-3.5 text-[var(--accent-brand)] transition-transform duration-150 group-open:rotate-90" />
        </span>
      </summary>

      <div className="hairline-t bg-[var(--thought-body-bg)] px-3 py-2.5">
        <div className="selectable-content max-h-64 overflow-y-auto text-[12.5px] leading-[1.6] whitespace-pre-wrap text-[var(--thought-fg)]">
          {effectiveText}
        </div>
      </div>
    </details>
  );
}

function TranscriptBlockView({ block }: { block: TranscriptBlock }) {
  const speakingBlockId = useMobileStore((s) => s.speakingBlockId);
  const speakBlock = useMobileStore((s) => s.speakBlock);
  const payload = (block.payload ?? {}) as Record<string, unknown>;

  if (block.kind === "text") {
    const text = String(payload.text ?? "");
    if (!text) return null;
    if (block.role === "user") {
      return (
        <div className="flex justify-end pt-1">
          <div className="selectable-content max-w-[84%] rounded-[20px] rounded-br-[6px] bg-[var(--user-bubble-bg)] px-4 py-2.5 text-[14.5px] leading-[1.56] tracking-[-0.005em] whitespace-pre-wrap break-words text-[var(--user-bubble-fg)] shadow-[var(--shadow-user)]">
            {text}
          </div>
        </div>
      );
    }
    if (block.role === "system") {
      return (
        <div className="flex items-center gap-3 py-1 text-[11.5px] text-[var(--text-muted)]">
          <span className="hairline-t h-px flex-1" />
          <span className="shrink-0">{text}</span>
          <span className="hairline-t h-px flex-1" />
        </div>
      );
    }
    const isSpeakingThis = speakingBlockId === block.id;
    return (
      <div className="min-w-0 py-0.5">
        <MarkdownView text={text} />
        <div className="mt-1.5 flex items-center gap-1.5">
          <button
            type="button"
            aria-label={isSpeakingThis ? "停止朗读" : "朗读回复"}
            onClick={() => void speakBlock(block.id, text)}
            className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10.5px] font-medium transition active:scale-95 ${
              isSpeakingThis
                ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {isSpeakingThis ? (
              <>
                <VolumeX className="h-3 w-3 animate-pulse" />
                <span>停止朗读</span>
              </>
            ) : (
              <>
                <Volume2 className="h-3 w-3" />
                <span>朗读</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  if (block.kind === "thinking") {
    const text = String(payload.text ?? "");
    if (!text) return null;
    return <ThinkingTimelineRow text={text} />;
  }

  if (block.kind === "compaction") {
    return (
      <div className="flex items-center gap-3 py-1 text-[11.5px] text-[var(--text-muted)]">
        <span className="hairline-t h-px flex-1" />
        <span className="shrink-0">上下文已压缩摘要</span>
        <span className="hairline-t h-px flex-1" />
      </div>
    );
  }

  const errMsg = payload.message ?? payload.error;
  if (typeof errMsg === "string" && errMsg.trim()) {
    return (
      <div className="rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--status-error-fg)]">
        {errMsg}
      </div>
    );
  }

  return null;
}

export function ChatScreen({
  controlsOpen,
  onToggleControls,
  onOpenApprovalsTab,
  onOpenDiffTab,
  onJumpToSession,
  onOpenNewSession,
}: ChatScreenProps) {
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const sessions = useMobileStore((s) => s.sessions);
  const models = useMobileStore((s) => s.models);
  const defaultModelId = useMobileStore((s) => s.defaultModelId);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const transcript = useMobileStore((s) => s.transcript);
  const liveStream = useMobileStore((s) => s.liveStream);
  const approvals = useMobileStore((s) => s.approvals);
  const dirtyCount = useMobileStore((s) => s.diff.status?.dirtyCount ?? 0);

  const updateSession = useMobileStore((s) => s.updateSession);
  const sendPrompt = useMobileStore((s) => s.sendPrompt);
  const cancelTurn = useMobileStore((s) => s.cancelTurn);
  const setVoiceEngine = useMobileStore((s) => s.setVoiceEngine);

  const activeSession =
    transcript.session ?? sessions.find((s) => s.id === activeSessionId) ?? null;

  const [draftsBySession, setDraftsBySession] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);

  const msgListRef = useRef<HTMLDivElement | null>(null);
  const msgContentRef = useRef<HTMLDivElement | null>(null);
  const isPinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);
  const userScrolledUpRef = useRef(false);
  const touchStartYRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const draftKey = activeSessionId ?? "__none__";
  const promptValue = draftsBySession[draftKey] ?? "";

  const voiceDictation = useVoiceDictation({
    disabled: !activeSessionId || sending,
    onTranscriptReady: (dictatedText) => {
      setDraftsBySession((prev) => ({
        ...prev,
        [draftKey]: mergeDictatedText(prev[draftKey] ?? "", dictatedText),
      }));
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    },
  });

  const groupedTranscript = useMemo(
    () => groupTranscriptBlocks(transcript.blocks),
    [transcript.blocks],
  );

  const liveToolItems = useMemo<NormalizedToolItem[]>(
    () =>
      liveStream.toolCalls.map((tc: LiveToolCallItem) => ({
        id: tc.toolCallId,
        title: tc.title,
        kind: tc.kind,
        status: tc.status,
        rawInput: tc.rawInput,
        output: tc.output,
        changedPaths: tc.changedPaths,
      })),
    [liveStream.toolCalls],
  );

  const otherSessionApprovalIds = useMemo(() => {
    const ids: string[] = [];
    for (const p of approvals.permissions) {
      if (p.sessionId !== activeSessionId) ids.push(p.sessionId);
    }
    for (const a of approvals.asks) {
      if (a.sessionId !== activeSessionId) ids.push(a.sessionId);
    }
    for (const pl of approvals.plans) {
      if (pl.status === "pending" && pl.sessionId !== activeSessionId) ids.push(pl.sessionId);
    }
    return ids;
  }, [approvals, activeSessionId]);

  const showLiveArea =
    liveStream.active ||
    liveStream.settling ||
    Boolean(liveStream.text) ||
    Boolean(liveStream.thinking) ||
    liveStream.toolCalls.length > 0;

  const scrollToBottom = useCallback(() => {
    const el = msgListRef.current;
    if (!el) return;
    programmaticScrollUntilRef.current = performance.now() + 120;
    userScrolledUpRef.current = false;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll synchronously before paint when transcript or streaming text updates
  useLayoutEffect(() => {
    if (isPinnedRef.current) {
      scrollToBottom();
    }
  }, [
    autoScroll,
    scrollToBottom,
    activeSessionId,
    transcript.blocks.length,
    liveStream.text,
    liveStream.thinking,
    liveStream.toolCalls.length,
    liveStream.active,
    liveStream.settling,
  ]);

  // Observe both viewport and inner content container so dynamic height changes
  // (expanded <details> cards, code blocks, images, soft keyboard resize) stay pinned automatically.
  useEffect(() => {
    const listEl = msgListRef.current;
    if (!listEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (isPinnedRef.current) {
        scrollToBottom();
      }
    });
    observer.observe(listEl);
    const contentEl = msgContentRef.current;
    if (contentEl) observer.observe(contentEl);
    return () => observer.disconnect();
  }, [scrollToBottom]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset scroll tracking on session change
  useEffect(() => {
    isPinnedRef.current = true;
    userScrolledUpRef.current = false;
    programmaticScrollUntilRef.current = performance.now() + 200;
    setAutoScroll(true);
  }, [activeSessionId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: resize textarea whenever draft text changes
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(132, Math.max(34, el.scrollHeight))}px`;
  }, [promptValue]);

  const handleScroll = () => {
    const el = msgListRef.current;
    if (!el) return;
    const now = performance.now();
    const distFromBottom = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
    const movedUp = el.scrollTop < lastScrollTopRef.current - 2;

    if (now < programmaticScrollUntilRef.current && !userScrolledUpRef.current) {
      lastScrollTopRef.current = el.scrollTop;
      return;
    }

    if (distFromBottom <= 64 && !userScrolledUpRef.current) {
      isPinnedRef.current = true;
      setAutoScroll(true);
    } else if (userScrolledUpRef.current || (movedUp && distFromBottom > 72)) {
      if (distFromBottom > 72) {
        isPinnedRef.current = false;
        setAutoScroll(false);
      }
    } else if (isPinnedRef.current && distFromBottom > 0) {
      // Content grew downward while pinned -> keep locked and snap back to bottom
      scrollToBottom();
      return;
    }
    lastScrollTopRef.current = el.scrollTop;
    userScrolledUpRef.current = false;
  };

  const handlePatchSession = async (patch: {
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
  }) => {
    if (!activeSessionId) return;
    try {
      await updateSession(activeSessionId, patch);
      showToast("会话配置已更新", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleSendOrCancel = async () => {
    if (!activeSessionId) {
      showToast("请先新建或选择一个会话", "warn");
      onOpenNewSession();
      return;
    }

    if (transcript.isRunning) {
      setCancelling(true);
      try {
        await cancelTurn(activeSessionId);
        showToast("已发送停止生成信号", "default");
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setCancelling(false);
      }
      return;
    }

    const trimmed = promptValue.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await sendPrompt(trimmed, activeSessionId);
      setDraftsBySession((prev) => ({ ...prev, [draftKey]: "" }));
      isPinnedRef.current = true;
      userScrolledUpRef.current = false;
      setAutoScroll(true);
      scrollToBottom();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSending(false);
    }
  };

  const selectedModel =
    models.find((m) => m.id === (activeSession?.modelId ?? defaultModelId)) ?? models[0] ?? null;
  const thoughtLevels = selectedModel?.thoughtLevels ?? [];
  const fullAccessDisabled =
    !allowRemoteFullAccess && activeSession?.permissionMode !== "full-access";

  const shortModelName = selectedModel?.name
    ? selectedModel.name.length > 14
      ? `${selectedModel.name.slice(0, 12)}…`
      : selectedModel.name
    : "模型";

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)]">
      {/* Session Quick Controls Strip */}
      {controlsOpen && activeSession ? (
        <section
          aria-label="会话配置"
          className="animate-fade-in hairline-b shrink-0 space-y-2.5 bg-[var(--bg-surface)] px-3.5 py-3 shadow-[var(--shadow-card)]"
        >
          <div className="grid grid-cols-3 gap-1 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
            {(["agent", "plan", "goal"] as SessionMode[]).map((mode) => {
              const active = activeSession.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => void handlePatchSession({ mode })}
                  className={`h-8 rounded-[9px] text-[11.5px] uppercase tracking-[0.04em] transition active:opacity-80 ${
                    active
                      ? "bg-[var(--bg-surface)] font-bold text-[var(--accent-brand)] shadow-[var(--shadow-card)]"
                      : "font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {mode}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-muted)]">
              <span>权限模式</span>
              <select
                value={activeSession.permissionMode}
                onChange={(e) =>
                  void handlePatchSession({ permissionMode: e.target.value as PermissionMode })
                }
                className="h-9 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none transition focus:border-[var(--accent-brand)]"
              >
                <option value="ask">Ask（逐次确认）</option>
                <option value="accept-edits">Accept Edits</option>
                <option value="auto">Auto</option>
                <option value="full-access" disabled={fullAccessDisabled}>
                  Full Access{fullAccessDisabled ? "（受桌面保护）" : ""}
                </option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-muted)]">
              <span>模型</span>
              <select
                value={activeSession.modelId ?? ""}
                onChange={(e) => void handlePatchSession({ modelId: e.target.value || null })}
                className="h-9 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none transition focus:border-[var(--accent-brand)]"
              >
                <option value="">默认模型</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>

            {thoughtLevels.length > 0 ? (
              <label className="col-span-2 flex flex-col gap-1 text-[11px] font-medium text-[var(--text-muted)] sm:col-span-1">
                <span>思考深度</span>
                <select
                  value={activeSession.thoughtLevel ?? ""}
                  onChange={(e) =>
                    void handlePatchSession({ thoughtLevel: e.target.value || null })
                  }
                  className="h-9 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none transition focus:border-[var(--accent-brand)]"
                >
                  <option value="">默认</option>
                  {thoughtLevels.map((tl) => (
                    <option key={tl.value} value={tl.value}>
                      {tl.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Cross-session Pending Approval Banner */}
      {otherSessionApprovalIds.length > 0 ? (
        <button
          type="button"
          onClick={() => {
            const firstTarget = otherSessionApprovalIds[0];
            if (otherSessionApprovalIds.length === 1 && firstTarget) {
              onJumpToSession(firstTarget);
            } else {
              onOpenApprovalsTab();
            }
          }}
          className="hairline-b flex min-h-[38px] shrink-0 items-center justify-between gap-2 bg-[var(--status-warning-soft)] px-3.5 py-1.5 text-left text-[12px] text-[var(--status-warning-fg)] transition active:opacity-80"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>其他会话有 {otherSessionApprovalIds.length} 项待审批</span>
          </span>
          <span className="shrink-0 font-semibold">前往处理 →</span>
        </button>
      ) : null}

      {/* Transcript & Live Stream Container */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={msgListRef}
          onScroll={handleScroll}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              programmaticScrollUntilRef.current = 0;
              userScrolledUpRef.current = true;
            }
          }}
          onTouchStart={(e) => {
            touchStartYRef.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchMove={(e) => {
            const startY = touchStartYRef.current;
            const curY = e.touches[0]?.clientY;
            if (startY !== null && curY !== undefined && curY - startY > 4) {
              programmaticScrollUntilRef.current = 0;
              userScrolledUpRef.current = true;
            }
          }}
          onTouchEnd={() => {
            touchStartYRef.current = null;
          }}
          className="flex-1 overflow-y-auto px-4 py-4"
        >
          <div ref={msgContentRef} className="mx-auto flex w-full max-w-2xl flex-col gap-3.5 pb-4">
            {!activeSessionId ? (
              <div className="porcelain-card mx-auto mt-14 flex w-full max-w-[310px] flex-col items-center rounded-[20px] px-6 py-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-[15px] bg-[var(--accent-brand)] text-white shadow-[var(--shadow-cta)]">
                  <Sparkles className="h-5 w-5" />
                </div>
                <p className="m-0 mt-4 text-[16px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                  尚未选择会话
                </p>
                <p className="mt-1.5 text-[12.5px] leading-[1.6] text-[var(--text-muted)]">
                  打开左上角抽屉切换已有任务，或立即新建一个远程会话。
                </p>
                <button
                  type="button"
                  onClick={onOpenNewSession}
                  className="btn-cobalt mt-5 inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-5 text-[13px] font-semibold transition active:scale-[0.98]"
                >
                  <Plus className="h-4 w-4 stroke-[2.3]" />
                  <span>新建远程会话</span>
                </button>
              </div>
            ) : transcript.loading && transcript.blocks.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-14 text-[12.5px] text-[var(--text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                <span>正在加载对话记录…</span>
              </div>
            ) : transcript.error && transcript.blocks.length === 0 ? (
              <div className="rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-4 py-3 text-center text-[12.5px] text-[var(--status-error-fg)]">
                {transcript.error}
              </div>
            ) : transcript.blocks.length === 0 && !showLiveArea ? (
              <div className="porcelain-card mx-auto mt-14 flex w-full max-w-[300px] flex-col items-center rounded-[20px] px-6 py-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-[15px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                  <Sparkles className="h-5 w-5" />
                </div>
                <p className="m-0 mt-3.5 text-[15px] font-bold text-[var(--text-primary)]">
                  工作站已就绪
                </p>
                <p className="mt-1 text-[12.5px] leading-[1.6] text-[var(--text-muted)]">
                  在下方输入指令，随时远程驱动你的桌面端 AI 编程助手。
                </p>
              </div>
            ) : (
              <>
                {groupedTranscript.map((entry) =>
                  entry.type === "tool_group" ? (
                    <StepSummaryCard key={entry.key} items={entry.items} />
                  ) : (
                    <TranscriptBlockView key={entry.key} block={entry.block} />
                  ),
                )}

                {/* Zero-flicker Live Stream Area */}
                {showLiveArea ? (
                  <div className="flex flex-col gap-3">
                    {liveToolItems.length > 0 ? (
                      <StepSummaryCard items={liveToolItems} defaultOpen />
                    ) : null}

                    {liveStream.thinking ? (
                      <ThinkingTimelineRow
                        text={liveStream.thinking}
                        streaming={liveStream.active}
                      />
                    ) : null}

                    {liveStream.text ? (
                      <div className="min-w-0 py-0.5">
                        <MarkdownView text={liveStream.text} />
                        {liveStream.active ? (
                          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-brand)]">
                            <span className="animate-agy-breathe h-1.5 w-1.5 rounded-full bg-[var(--accent-brand)]" />
                            <span>正在输出…</span>
                          </div>
                        ) : null}
                      </div>
                    ) : liveStream.active ? (
                      <div className="porcelain-card inline-flex w-fit items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                        <span className="animate-agy-breathe h-2 w-2 rounded-full bg-[var(--accent-brand)]" />
                        <span>{liveStream.runtimeMessage || "Agent 正在响应…"}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>

        {!autoScroll ? (
          <button
            type="button"
            aria-label="回到底部"
            onClick={() => {
              isPinnedRef.current = true;
              userScrolledUpRef.current = false;
              setAutoScroll(true);
              scrollToBottom();
            }}
            className="porcelain-card absolute bottom-3 right-3.5 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--accent-brand)] shadow-[var(--shadow-float)] transition active:scale-95"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {/* Sticky Priority Approval Dock */}
      <ApprovalDock />

      {/* Quick Chips + Porcelain Floating Capsule Composer */}
      <div className="shrink-0 bg-[var(--bg-canvas)] px-3 pb-2.5 pt-1.5">
        {activeSession ? (
          <div className="no-scrollbar mx-auto mb-1.5 flex w-full max-w-2xl items-center gap-1.5 overflow-x-auto px-0.5">
            <button
              type="button"
              onClick={() =>
                void handlePatchSession({
                  mode: activeSession.mode === "plan" ? "agent" : "plan",
                })
              }
              className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition active:scale-95 ${
                activeSession.mode === "plan"
                  ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-[var(--shadow-card)]"
              }`}
            >
              <span className="font-mono">
                {activeSession.mode === "plan" ? "/agent" : "/plan"}
              </span>
              <span>{activeSession.mode === "plan" ? "切回执行" : "规划"}</span>
            </button>

            {onOpenDiffTab ? (
              <button
                type="button"
                onClick={onOpenDiffTab}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] shadow-[var(--shadow-card)] transition active:scale-95"
              >
                <FileDiff className="h-3 w-3 text-[var(--accent-brand)]" />
                <span>Diff</span>
                {dirtyCount > 0 ? (
                  <span className="rounded-full bg-[var(--accent-brand-soft)] px-1.5 font-mono text-[10px] font-semibold text-[var(--accent-brand)]">
                    {dirtyCount}
                  </span>
                ) : null}
              </button>
            ) : null}

            {onToggleControls ? (
              <button
                type="button"
                onClick={onToggleControls}
                className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition active:scale-95 ${
                  controlsOpen
                    ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-[var(--shadow-card)]"
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>{shortModelName}</span>
              </button>
            ) : null}
          </div>
        ) : null}

        <VoiceDictationTray
          controller={voiceDictation}
          onSwitchToDevice={() => {
            setVoiceEngine("device");
            voiceDictation.clearError();
            showToast("已切换为手机本机实时识别", "default");
          }}
        />

        <div className="composer-porcelain mx-auto flex w-full max-w-2xl items-end gap-1.5 rounded-[24px] py-1.5 pl-4 pr-1.5 transition-colors focus-within:border-[var(--accent-brand)]">
          <textarea
            ref={textareaRef}
            rows={1}
            value={promptValue}
            onChange={(e) =>
              setDraftsBySession((prev) => ({
                ...prev,
                [draftKey]: e.target.value,
              }))
            }
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !transcript.isRunning) {
                e.preventDefault();
                void handleSendOrCancel();
              }
            }}
            placeholder={activeSessionId ? "输入或语音听写指令…" : "请先选择或新建会话…"}
            className="min-h-[34px] max-h-[132px] min-w-0 flex-1 resize-none border-0 bg-transparent py-[6px] text-[14.5px] leading-[1.48] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />

          <VoiceMicButton controller={voiceDictation} disabled={!activeSessionId || sending} />

          {transcript.isRunning ? (
            <button
              type="button"
              disabled={cancelling}
              aria-label="停止生成"
              title="停止生成"
              onClick={() => void handleSendOrCancel()}
              className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error)] transition active:scale-95 disabled:opacity-45"
            >
              {cancelling ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Square className="h-3 w-3 fill-current" />
              )}
              <span className="sr-only">停止生成</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={sending || !promptValue.trim() || !activeSessionId}
              aria-label="发送"
              title="发送"
              onClick={() => void handleSendOrCancel()}
              className="btn-cobalt inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:bg-[var(--bg-active)] disabled:text-[var(--text-muted)] disabled:shadow-none"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-[17px] w-[17px] stroke-[2.5]" />
              )}
              <span className="sr-only">发送</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
