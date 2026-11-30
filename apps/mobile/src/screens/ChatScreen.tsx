import type { PermissionMode, SessionMode, TranscriptBlock } from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Network,
  Paperclip,
  Plus,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApprovalDock } from "../components/ApprovalDock.tsx";
import {
  AttachmentPickerSheet,
  ModePermissionSheet,
  ModelPickerSheet,
} from "../components/ComposerBottomSheets.tsx";
import { MarkdownView } from "../components/MarkdownView.tsx";
import {
  isLikelyEnglishThought,
  MobileProcessDisclosure,
} from "../components/MobileProcessDisclosure.tsx";
import { SessionTopologySheet } from "../components/MobileTopologyGraph.tsx";
import { showToast } from "../components/ToastHost.tsx";
import {
  useVoiceDictation,
  VoiceDictationTray,
  VoiceMicButton,
} from "../components/VoiceComposerBar.tsx";
import {
  formatFileSize,
  MAX_MOBILE_ATTACHMENTS,
  prepareFileForMobileUpload,
} from "../services/attachmentHelper.ts";
import { mergeDictatedText } from "../services/voiceService.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import { buildSessionFamilyTree } from "../utils/topologyLayout.ts";
import {
  buildProcessSummary,
  filterSupersededLiveBlocks,
  mergePersistedAndLiveProcessEntries,
  normalizeLegacyTurnBlockOrder,
  projectMobileTranscriptSegments,
  resolveEffectiveLiveTimeline,
} from "../utils/turnProcessModel.ts";

export { isLikelyEnglishThought, normalizeLegacyTurnBlockOrder };

interface ChatScreenProps {
  controlsOpen: boolean;
  onToggleControls?: () => void;
  onOpenApprovalsTab: () => void;
  onOpenDiffTab?: () => void;
  onJumpToSession: (sessionId: string) => void;
  onOpenNewSession: () => void;
}

function TranscriptBlockView({ block }: { block: TranscriptBlock }) {
  const speakingBlockId = useMobileStore((s) => s.speakingBlockId);
  const speakBlock = useMobileStore((s) => s.speakBlock);
  const payload = (block.payload ?? {}) as Record<string, unknown>;

  if (block.kind === "text") {
    const text = String(payload.text ?? "");
    if (!text) return null;
    if (block.role === "user") {
      const isSteered = payload.steered === true;
      return (
        <div className="flex justify-end pt-1">
          <div className="selectable-content max-w-[85%] rounded-[20px] rounded-br-[6px] bg-[var(--user-bubble-bg)] px-4 py-2.5 text-[14.5px] leading-[1.56] tracking-[-0.005em] whitespace-pre-wrap break-words text-[var(--user-bubble-fg)] shadow-[var(--shadow-user)]">
            {isSteered ? (
              <span className="mr-1.5 inline-flex items-center rounded-full bg-amber-500/20 px-2 py-0.5 align-middle text-[10px] font-semibold text-amber-200">
                引导
              </span>
            ) : null}
            <span>{text}</span>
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

interface ComposerAttachmentDraft {
  localId: string;
  remoteId: string | null;
  name: string;
  type: "image" | "file";
  sizeBytes: number;
  previewDataUrl?: string;
  uploading: boolean;
  error?: string;
}

export function ChatScreen({
  controlsOpen,
  onToggleControls,
  onOpenApprovalsTab,
  onJumpToSession,
  onOpenNewSession,
}: ChatScreenProps) {
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const sessions = useMobileStore((s) => s.sessions);
  const models = useMobileStore((s) => s.models);
  const defaultModelId = useMobileStore((s) => s.defaultModelId);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const canUploadAttachments = useMobileStore((s) => Boolean(s.capabilities.attachments));
  const transcript = useMobileStore((s) => s.transcript);
  const liveStream = useMobileStore((s) => s.liveStream);
  const approvals = useMobileStore((s) => s.approvals);

  const updateSession = useMobileStore((s) => s.updateSession);
  const sendPrompt = useMobileStore((s) => s.sendPrompt);
  const uploadAttachment = useMobileStore((s) => s.uploadAttachment);
  const cancelTurn = useMobileStore((s) => s.cancelTurn);
  const setVoiceEngine = useMobileStore((s) => s.setVoiceEngine);

  const activeSession =
    transcript.session ?? sessions.find((s) => s.id === activeSessionId) ?? null;

  const [draftsBySession, setDraftsBySession] = useState<Record<string, string>>({});
  const [attachmentsBySession, setAttachmentsBySession] = useState<
    Record<string, ComposerAttachmentDraft[]>
  >({});
  const [attachmentSheetOpen, setAttachmentSheetOpen] = useState(false);
  const [modeSheetOpen, setModeSheetOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [topologySheetOpen, setTopologySheetOpen] = useState(false);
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
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draftKey = activeSessionId ?? "__none__";
  const promptValue = draftsBySession[draftKey] ?? "";
  const activeAttachments = attachmentsBySession[draftKey] ?? [];
  const uploadingAttachmentCount = activeAttachments.filter((a) => a.uploading).length;
  const readyAttachmentIds = activeAttachments
    .filter((a) => !a.uploading && !a.error && a.remoteId)
    .map((a) => a.remoteId as string);

  const handleRemoveAttachment = useCallback(
    (localId: string) => {
      setAttachmentsBySession((prev) => ({
        ...prev,
        [draftKey]: (prev[draftKey] ?? []).filter((a) => a.localId !== localId),
      }));
    },
    [draftKey],
  );

  const handleFilesSelected = useCallback(
    async (ev: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(ev.target.files ?? []);
      ev.target.value = "";
      if (files.length === 0) return;

      const existingCount = (attachmentsBySession[draftKey] ?? []).length;
      const availableSlots = Math.max(0, MAX_MOBILE_ATTACHMENTS - existingCount);
      if (availableSlots === 0) {
        showToast(`单次最多添加 ${MAX_MOBILE_ATTACHMENTS} 个附件`, "warn");
        return;
      }
      const selected = files.slice(0, availableSlots);
      if (files.length > selected.length) {
        showToast(`已截取前 ${selected.length} 个附件（上限 ${MAX_MOBILE_ATTACHMENTS} 个）`, "warn");
      }

      for (const file of selected) {
        const localId = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const isImg =
          (file.type || "").startsWith("image/") ||
          /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(file.name);
        setAttachmentsBySession((prev) => ({
          ...prev,
          [draftKey]: [
            ...(prev[draftKey] ?? []),
            {
              localId,
              remoteId: null,
              name: file.name || (isImg ? "图片.jpg" : "附件"),
              type: isImg ? "image" : "file",
              sizeBytes: file.size,
              uploading: true,
            },
          ],
        }));

        try {
          const prepared = await prepareFileForMobileUpload(file);
          setAttachmentsBySession((prev) => ({
            ...prev,
            [draftKey]: (prev[draftKey] ?? []).map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    name: prepared.name,
                    sizeBytes: prepared.sizeBytes,
                    previewDataUrl: prepared.previewDataUrl,
                  }
                : item,
            ),
          }));

          const uploaded = await uploadAttachment({
            name: prepared.name,
            mimeType: prepared.mimeType,
            dataBase64: prepared.dataBase64,
            type: prepared.type,
          });
          setAttachmentsBySession((prev) => ({
            ...prev,
            [draftKey]: (prev[draftKey] ?? []).map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    remoteId: uploaded.id,
                    name: uploaded.name,
                    sizeBytes: uploaded.sizeBytes,
                    uploading: false,
                  }
                : item,
            ),
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          showToast(msg || "附件上传失败", "error");
          setAttachmentsBySession((prev) => ({
            ...prev,
            [draftKey]: (prev[draftKey] ?? []).map((item) =>
              item.localId === localId ? { ...item, uploading: false, error: msg } : item,
            ),
          }));
        }
      }
    },
    [attachmentsBySession, draftKey, uploadAttachment],
  );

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

  const activeRunningTurnId = useMemo(() => {
    if (liveStream.turnId) return liveStream.turnId;
    if (!transcript.isRunning) return null;
    for (let i = transcript.blocks.length - 1; i >= 0; i -= 1) {
      const tid = transcript.blocks[i]?.turnId;
      if (tid) return tid;
    }
    return null;
  }, [liveStream.turnId, transcript.isRunning, transcript.blocks]);

  const effectiveLiveTimeline = useMemo(
    () => resolveEffectiveLiveTimeline(liveStream),
    [liveStream],
  );

  const showLiveArea =
    liveStream.active ||
    liveStream.settling ||
    Boolean(liveStream.text) ||
    effectiveLiveTimeline.length > 0;

  const mergedLiveEntries = useMemo(() => {
    if (!showLiveArea) return [];
    return mergePersistedAndLiveProcessEntries(
      transcript.blocks,
      activeRunningTurnId,
      effectiveLiveTimeline,
      !liveStream.active,
    );
  }, [
    showLiveArea,
    transcript.blocks,
    activeRunningTurnId,
    effectiveLiveTimeline,
    liveStream.active,
  ]);

  const mergedLiveSummary = useMemo(
    () => buildProcessSummary(mergedLiveEntries),
    [mergedLiveEntries],
  );

  const visibleSegments = useMemo(() => {
    const filtered = showLiveArea
      ? filterSupersededLiveBlocks(transcript.blocks, {
          activeRunningTurnId,
          hasLiveProcess: mergedLiveEntries.length > 0,
          hasLiveText: Boolean(liveStream.text),
        })
      : transcript.blocks;
    return projectMobileTranscriptSegments(filtered, {
      activeRunningTurnId: transcript.isRunning ? activeRunningTurnId : null,
    });
  }, [
    showLiveArea,
    transcript.blocks,
    transcript.isRunning,
    activeRunningTurnId,
    mergedLiveEntries.length,
    liveStream.text,
  ]);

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

  const runningSessionIds = useMemo(() => {
    const set = new Set<string>();
    if (activeSessionId && (transcript.isRunning || liveStream.active)) {
      set.add(activeSessionId);
    }
    for (const s of sessions) {
      if (s.workerStatus === "running") set.add(s.id);
    }
    return set;
  }, [sessions, activeSessionId, transcript.isRunning, liveStream.active]);

  const pendingApprovalCountBySession = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of approvals.permissions) {
      map[p.sessionId] = (map[p.sessionId] ?? 0) + 1;
    }
    for (const a of approvals.asks) {
      map[a.sessionId] = (map[a.sessionId] ?? 0) + 1;
    }
    return map;
  }, [approvals.permissions, approvals.asks]);

  const sessionFamily = useMemo(
    () =>
      buildSessionFamilyTree({
        sessions,
        activeSessionId,
        runningSessionIds,
        pendingApprovalCountBySession,
      }),
    [sessions, activeSessionId, runningSessionIds, pendingApprovalCountBySession],
  );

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
    mergedLiveEntries.length,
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
    setTopologySheetOpen(false);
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

    if (uploadingAttachmentCount > 0) {
      showToast("附件正在上传，请稍候…", "default");
      return;
    }

    const trimmed = promptValue.trim();
    if ((!trimmed && readyAttachmentIds.length === 0) || sending) return;
    setSending(true);
    try {
      await sendPrompt(
        trimmed,
        activeSessionId,
        readyAttachmentIds.length > 0 ? readyAttachmentIds : undefined,
      );
      setDraftsBySession((prev) => ({ ...prev, [draftKey]: "" }));
      if (activeAttachments.length > 0) {
        setAttachmentsBySession((prev) => ({ ...prev, [draftKey]: [] }));
      }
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

  const shortModelName = selectedModel?.name
    ? selectedModel.name.length > 15
      ? `${selectedModel.name.slice(0, 13)}…`
      : selectedModel.name
    : "模型";

  const modeDisplayLabel =
    activeSession?.mode === "plan"
      ? "Plan"
      : activeSession?.mode === "goal"
        ? "Goal"
        : "Agent";

  const permissionShortLabel =
    activeSession?.permissionMode === "full-access"
      ? "Full"
      : activeSession?.permissionMode === "accept-edits"
        ? "Edits"
        : activeSession?.permissionMode === "auto"
          ? "Auto"
          : "Ask";

  const effectiveModeSheetOpen = modeSheetOpen || Boolean(controlsOpen && activeSession);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)]">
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

      {/* Session Multi-Agent Topology Strip (appears when current session has parent/child tree) */}
      {sessionFamily ? (
        <div
          data-testid="chat-topology-banner"
          className="hairline-b flex min-h-[38px] shrink-0 items-center justify-between gap-2 bg-[var(--bg-surface)]/92 px-3 py-1.5 text-[11.5px]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {sessionFamily.isViewingChild ? (
              <button
                type="button"
                onClick={() => onJumpToSession(sessionFamily.rootSessionId)}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] active:scale-95"
              >
                <ArrowLeft className="h-3 w-3" />
                <span>主会话</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setTopologySheetOpen(true)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <Network className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
              <span className="truncate font-semibold text-[var(--text-primary)]">
                会话拓扑 · {sessionFamily.totalNodes} 节点
              </span>
              {sessionFamily.runningNodes > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-brand-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--accent-brand-text)]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-brand)]" />
                  {sessionFamily.runningNodes} 运行中
                </span>
              ) : null}
              {sessionFamily.pendingApprovalNodes > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--status-warning-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--status-warning-fg)]">
                  <AlertTriangle className="h-2.5 w-2.5" />
                  {sessionFamily.pendingApprovalNodes}
                </span>
              ) : null}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setTopologySheetOpen(true)}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-brand-text)] transition active:scale-95"
          >
            <span>拓扑图</span>
            <ChevronRight className="h-3 w-3" />
          </button>
        </div>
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
                {visibleSegments.map((segment) =>
                  segment.type === "process" ? (
                    <MobileProcessDisclosure
                      key={segment.key}
                      entries={segment.entries}
                      summary={segment.summary}
                      isRunning={segment.isRunning}
                      hasAnswerText={!segment.isRunning}
                      durationMs={segment.durationMs}
                      onSelectSession={onJumpToSession}
                    />
                  ) : (
                    <TranscriptBlockView key={segment.key} block={segment.block} />
                  ),
                )}

                {/* Zero-flicker Live Stream Area (matches Desktop chronological timeline) */}
                {showLiveArea ? (
                  <div className="flex flex-col gap-3">
                    {mergedLiveEntries.length > 0 ? (
                      <MobileProcessDisclosure
                        entries={mergedLiveEntries}
                        summary={mergedLiveSummary}
                        isRunning={liveStream.active}
                        hasAnswerText={Boolean(liveStream.text) && !liveStream.settling}
                        startedAt={liveStream.startedAt ?? null}
                        defaultExpanded={liveStream.settling ? true : undefined}
                        onSelectSession={onJumpToSession}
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
                    ) : liveStream.active && mergedLiveEntries.length === 0 ? (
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

      {/* Modern Two-Tier Mobile Composer Card + Voice Tray + Bottom Sheets */}
      <div className="shrink-0 bg-[var(--bg-canvas)] px-3 pb-2.5 pt-1.5">
        <VoiceDictationTray
          controller={voiceDictation}
          onSwitchToDevice={() => {
            setVoiceEngine("device");
            voiceDictation.clearError();
            showToast("已切换为手机本机实时识别", "default");
          }}
        />

        {/* Hidden file inputs for gallery / camera / code & document picker */}
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(ev) => void handleFilesSelected(ev)}
          className="hidden"
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(ev) => void handleFilesSelected(ev)}
          className="hidden"
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".ts,.tsx,.js,.jsx,.mjs,.cjs,.py,.go,.rs,.java,.kt,.swift,.c,.cpp,.h,.json,.md,.txt,.yaml,.yml,.toml,.sql,.css,.html,.xml,.csv,.log,.pdf,text/*"
          multiple
          onChange={(ev) => void handleFilesSelected(ev)}
          className="hidden"
        />

        <div className="composer-porcelain mx-auto flex w-full max-w-2xl flex-col rounded-[22px] px-3 pb-2 pt-2.5 transition-colors focus-within:border-[var(--accent-brand)]">
          {/* Selected Attachment Chips Strip */}
          {activeAttachments.length > 0 ? (
            <div className="no-scrollbar mb-2 flex items-center gap-2 overflow-x-auto pb-0.5">
              {activeAttachments.map((att) => (
                <div
                  key={att.localId}
                  className={`relative flex shrink-0 items-center gap-2 rounded-[12px] border px-2 py-1.5 text-[11.5px] ${
                    att.error
                      ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                  }`}
                >
                  {att.type === "image" && att.previewDataUrl ? (
                    <img
                      src={att.previewDataUrl}
                      alt={att.name}
                      className="h-8 w-8 shrink-0 rounded-[7px] object-cover"
                    />
                  ) : (
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] bg-[var(--bg-surface)] text-[var(--accent-brand)]">
                      <FileText className="h-4 w-4" />
                    </span>
                  )}
                  <div className="min-w-0 max-w-[120px]">
                    <div className="truncate font-medium leading-tight">{att.name}</div>
                    <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                      {att.uploading ? (
                        <>
                          <Loader2 className="h-2.5 w-2.5 animate-spin text-[var(--accent-brand)]" />
                          <span>上传中…</span>
                        </>
                      ) : att.error ? (
                        <span className="truncate text-[var(--status-error)]">失败</span>
                      ) : (
                        <span className="font-mono">{formatFileSize(att.sizeBytes)}</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`移除附件 ${att.name}`}
                    onClick={() => handleRemoveAttachment(att.localId)}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[var(--text-muted)] active:scale-90"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {/* Multiline Input */}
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
            className="min-h-[34px] max-h-[132px] w-full resize-none border-0 bg-transparent px-1 py-[4px] text-[14.5px] leading-[1.48] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />

          {/* Unified Bottom Action Bar: Left (+ Attachment, Mode/Perm, Model) | Right (Mic, Send/Stop) */}
          <div className="mt-1.5 flex items-center justify-between gap-1.5">
            <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
              <button
                type="button"
                disabled={!activeSessionId || sending}
                aria-label="添加附件"
                title="上传图片、拍照或代码文件"
                onClick={() => {
                  if (!canUploadAttachments) {
                    showToast("请先更新并重启桌面端以启用附件上传", "warn");
                    return;
                  }
                  setAttachmentSheetOpen(true);
                }}
                className="inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition active:scale-95 disabled:opacity-40"
              >
                <Paperclip className="h-[15px] w-[15px]" />
              </button>

              {activeSession ? (
                <>
                  <button
                    type="button"
                    aria-label="切换模式与权限"
                    onClick={() => setModeSheetOpen(true)}
                    className={`inline-flex h-[32px] shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-semibold transition active:scale-95 ${
                      activeSession.mode === "plan"
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                    }`}
                  >
                    <Shield className="h-3 w-3 shrink-0 text-[var(--accent-brand)]" />
                    <span>{modeDisplayLabel}</span>
                    <span className="text-[10px] font-medium text-[var(--text-muted)]">
                      · {permissionShortLabel}
                    </span>
                    <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  </button>

                  <button
                    type="button"
                    aria-label="切换模型与思考深度"
                    onClick={() => setModelSheetOpen(true)}
                    className="inline-flex h-[32px] max-w-[152px] shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition active:scale-95"
                  >
                    <SlidersHorizontal className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                    <span className="truncate">{shortModelName}</span>
                    <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  </button>
                </>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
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
                  disabled={
                    sending ||
                    uploadingAttachmentCount > 0 ||
                    (!promptValue.trim() && readyAttachmentIds.length === 0) ||
                    !activeSessionId
                  }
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
      </div>

      {/* Native-feel Bottom Sheets */}
      <AttachmentPickerSheet
        open={attachmentSheetOpen}
        onClose={() => setAttachmentSheetOpen(false)}
        onPickGallery={() => galleryInputRef.current?.click()}
        onPickCamera={() => cameraInputRef.current?.click()}
        onPickDocument={() => fileInputRef.current?.click()}
      />

      {activeSession ? (
        <>
          <ModePermissionSheet
            open={effectiveModeSheetOpen}
            mode={activeSession.mode}
            permissionMode={activeSession.permissionMode}
            allowRemoteFullAccess={allowRemoteFullAccess}
            onClose={() => {
              setModeSheetOpen(false);
              if (controlsOpen && onToggleControls) onToggleControls();
            }}
            onChangeMode={(nextMode) => void handlePatchSession({ mode: nextMode })}
            onChangePermission={(nextPerm) => void handlePatchSession({ permissionMode: nextPerm })}
          />

          <ModelPickerSheet
            open={modelSheetOpen}
            models={models}
            selectedModelId={activeSession.modelId ?? defaultModelId ?? ""}
            selectedThoughtLevel={activeSession.thoughtLevel ?? ""}
            onClose={() => setModelSheetOpen(false)}
            onSelectModel={(modelId, defaultThoughtLevel) =>
              void handlePatchSession({
                modelId,
                ...(defaultThoughtLevel !== undefined ? { thoughtLevel: defaultThoughtLevel } : {}),
              })
            }
            onSelectThoughtLevel={(level) => void handlePatchSession({ thoughtLevel: level })}
          />
        </>
      ) : null}

      <SessionTopologySheet
        open={topologySheetOpen}
        onClose={() => setTopologySheetOpen(false)}
        family={sessionFamily}
        runningSessionIds={runningSessionIds}
        activeSessionId={activeSessionId}
        pendingApprovalCountBySession={pendingApprovalCountBySession}
        onSelectSession={onJumpToSession}
        onStopSession={(sid) => {
          void cancelTurn(sid)
            .then(() => showToast("已发送停止子智能体信号", "default"))
            .catch((err) => showToast(err instanceof Error ? err.message : String(err), "error"));
        }}
      />
    </div>
  );
}
