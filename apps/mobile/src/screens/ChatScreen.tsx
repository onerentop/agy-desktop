import {
  anchorResolvedPlansToBlocks,
  buildSelectableModelCatalog,
  type PermissionMode,
  type SessionMode,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Cpu,
  FileText,
  FolderCode,
  FolderGit2,
  GitBranch,
  Loader2,
  Network,
  Paperclip,
  Plus,
  Quote,
  Search,
  Shield,
  Slash,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import {
  type ChangeEvent,
  Fragment,
  lazy,
  memo,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ResolvedPlanPill } from "../components/ApprovalCards.tsx";
import { ApprovalDock } from "../components/ApprovalDock.tsx";
import {
  ComposerAssistOverlay,
  detectComposerTrigger,
  SnippetsSheet,
} from "../components/ComposerAssistOverlay.tsx";
import {
  AttachmentPickerSheet,
  ModelPickerSheet,
  ModePermissionSheet,
} from "../components/ComposerBottomSheets.tsx";
import { ComputerUseBanner } from "../components/ComputerUseBanner.tsx";
import { MarkdownView } from "../components/MarkdownView.tsx";
import {
  isLikelyEnglishThought,
  MobileProcessDisclosure,
} from "../components/MobileProcessDisclosure.tsx";
import { MobileToolImageGallery } from "../components/MobileToolImageGallery.tsx";
import { PromptQueueBar } from "../components/PromptQueueBar.tsx";
import { showToast } from "../components/ToastHost.tsx";
import { TodoListSheet, TodoProgressStrip } from "../components/TodoListSheet.tsx";
import { VisualRenderCard } from "../components/VisualRenderCard.tsx";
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
import { getMobileBridge } from "../services/nativeBridge.ts";
import { mergeDictatedText } from "../services/voiceService.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import type { RemoteSkillSummary } from "../types/mobile.ts";
import { buildSessionFamilyTree } from "../utils/topologyLayout.ts";
import {
  buildProcessSummary,
  filterSupersededLiveBlocks,
  mergePersistedAndLiveProcessEntries,
  normalizeLegacyTurnBlockOrder,
  partitionLiveMobileVisualRenders,
  projectMobileTranscriptSegments,
  resolveEffectiveLiveTimeline,
} from "../utils/turnProcessModel.ts";

export { isLikelyEnglishThought, normalizeLegacyTurnBlockOrder };

const LazySessionTopologySheet = lazy(() =>
  import("../components/MobileTopologyGraph.tsx").then((m) => ({
    default: m.SessionTopologySheet,
  })),
);

interface ChatScreenProps {
  controlsOpen: boolean;
  onToggleControls?: () => void;
  onOpenApprovalsTab: () => void;
  onOpenDiffTab?: () => void;
  onOpenWorkspaceTools?: (tab?: "files" | "bg" | "preview") => void;
  onJumpToSession: (sessionId: string) => void;
  onOpenNewSession: () => void;
}

function buildQuoteExcerpt(rawText: string): string {
  const compact = rawText.replace(/\r\n/g, "\n").trim();
  const excerpt = compact.length > 160 ? `${compact.slice(0, 160).trimEnd()}…` : compact;
  return excerpt
    .split("\n")
    .slice(0, 4)
    .map((line) => `> ${line}`)
    .join("\n");
}

const LiveStreamBubble = memo(function LiveStreamBubble({
  text,
  active,
}: {
  text: string;
  active: boolean;
}) {
  const deferredText = useDeferredValue(text);
  return (
    <div className="min-w-0 py-0.5">
      <MarkdownView text={deferredText} />
      {active ? (
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-brand)]">
          <span className="animate-agy-breathe h-1.5 w-1.5 rounded-full bg-[var(--accent-brand)]" />
          <span>正在输出…</span>
        </div>
      ) : null}
    </div>
  );
});

const TranscriptBlockView = memo(function TranscriptBlockView({
  block,
  onQuote,
  searchMatched = false,
  searchCurrent = false,
}: {
  block: TranscriptBlock;
  onQuote?: (text: string) => void;
  searchMatched?: boolean;
  searchCurrent?: boolean;
}) {
  const isSpeakingThis = useMobileStore((s) => s.speakingBlockId === block.id);
  const speakBlock = useMobileStore((s) => s.speakBlock);
  const [copied, setCopied] = useState(false);
  const payload = (block.payload ?? {}) as Record<string, unknown>;

  const highlightRing = searchCurrent
    ? "rounded-[14px] ring-2 ring-[var(--accent-brand)] bg-[var(--accent-brand-soft)]/35"
    : searchMatched
      ? "rounded-[14px] ring-1 ring-[var(--status-warning)]/60 bg-[var(--status-warning-soft)]/35"
      : "";

  if (block.kind === "text") {
    const text = String(payload.text ?? "");
    if (block.role === "user") {
      const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];
      const imageAttachments: Array<{ path: string; label: string; pending: boolean }> = [];
      const fileAttachments: Array<{ key: string; name: string }> = [];
      for (const rawAtt of rawAttachments) {
        if (!rawAtt || typeof rawAtt !== "object") continue;
        const att = rawAtt as Record<string, unknown>;
        const attPath = typeof att.path === "string" ? att.path.trim() : "";
        const attName =
          typeof att.name === "string" && att.name.trim()
            ? att.name.trim()
            : attPath
              ? attPath.split(/[\\/]/).pop() || attPath
              : "";
        if (att.type === "image" && attPath) {
          imageAttachments.push({ path: attPath, label: attName || "图片", pending: false });
        } else if (attName || attPath) {
          fileAttachments.push({
            key: `${String(att.type ?? "file")}:${attPath || attName}`,
            name: attName || attPath,
          });
        }
      }
      if (!text && imageAttachments.length === 0 && fileAttachments.length === 0) return null;
      const isSteered = payload.steered === true;
      return (
        <div
          data-block-id={block.id}
          className={`flex flex-col items-end gap-1.5 pt-1 transition-[box-shadow,background-color] [content-visibility:auto] ${highlightRing}`}
        >
          {imageAttachments.length > 0 ? (
            <MobileToolImageGallery
              images={imageAttachments}
              sessionId={block.sessionId}
              align="end"
              showFailedFallback
            />
          ) : null}
          {fileAttachments.length > 0 ? (
            <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
              {fileAttachments.map((file) => (
                <span
                  key={file.key}
                  className="inline-flex max-w-[220px] items-center gap-1.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] text-[var(--text-secondary)] shadow-[var(--shadow-card)]"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                  <span className="truncate">{file.name}</span>
                </span>
              ))}
            </div>
          ) : null}
          {text ? (
            <div className="selectable-content max-w-[85%] rounded-[20px] rounded-br-[6px] bg-[var(--user-bubble-bg)] px-4 py-2.5 text-[14.5px] leading-[1.56] tracking-[-0.005em] whitespace-pre-wrap break-words text-[var(--user-bubble-fg)] shadow-[var(--shadow-user)]">
              {isSteered ? (
                <span className="mr-1.5 inline-flex items-center rounded-full border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2 py-0.5 align-middle text-[10px] font-semibold text-[var(--status-warning-fg)]">
                  引导
                </span>
              ) : null}
              <span>{text}</span>
            </div>
          ) : null}
        </div>
      );
    }
    if (!text) return null;
    if (block.role === "system") {
      return (
        <div
          data-block-id={block.id}
          className={`flex items-center gap-3 py-1 text-[11.5px] text-[var(--text-muted)] transition-[box-shadow,background-color] [content-visibility:auto] ${highlightRing}`}
        >
          <span className="hairline-t h-px flex-1" />
          <span className="shrink-0">{text}</span>
          <span className="hairline-t h-px flex-1" />
        </div>
      );
    }
    const handleCopy = async () => {
      const bridge = getMobileBridge();
      const ok = bridge.copyText ? await bridge.copyText(text) : false;
      if (ok) {
        setCopied(true);
        showToast("已复制回复内容", "success");
        setTimeout(() => setCopied(false), 1600);
      } else {
        showToast("复制失败，请长按文本手动选择", "warn");
      }
    };
    return (
      <div
        data-block-id={block.id}
        className={`min-w-0 py-0.5 transition-[box-shadow,background-color] [content-visibility:auto] ${highlightRing}`}
      >
        <MarkdownView text={text} />
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-label={isSpeakingThis ? "停止朗读" : "朗读回复"}
            onClick={() => void speakBlock(block.id, text)}
            className={`inline-flex min-h-[28px] items-center gap-1 rounded-full border px-2.5 text-[10.5px] font-medium transition enabled:active:scale-[0.96] ${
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

          <button
            type="button"
            aria-label="复制回复"
            onClick={() => void handleCopy()}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[10.5px] font-medium text-[var(--text-muted)] transition enabled:active:scale-[0.96] hover:text-[var(--text-primary)]"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[var(--status-success)]" />
                <span>已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>复制</span>
              </>
            )}
          </button>

          {onQuote ? (
            <button
              type="button"
              aria-label="引用回复"
              onClick={() => onQuote(text)}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[10.5px] font-medium text-[var(--text-muted)] transition enabled:active:scale-[0.96] hover:text-[var(--text-primary)]"
            >
              <Quote className="h-3 w-3" />
              <span>引用</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if (block.kind === "compaction") {
    return (
      <div className="flex items-center gap-3 py-1 text-[11.5px] text-[var(--text-muted)] [content-visibility:auto]">
        <span className="hairline-t h-px flex-1" />
        <span className="shrink-0">上下文已压缩摘要</span>
        <span className="hairline-t h-px flex-1" />
      </div>
    );
  }

  const errMsg = payload.message ?? payload.error;
  if (typeof errMsg === "string" && errMsg.trim()) {
    return (
      <div className="rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--status-error-fg)] [content-visibility:auto]">
        {errMsg}
      </div>
    );
  }

  return null;
});

export function ChatScreen({
  controlsOpen,
  onToggleControls,
  onOpenApprovalsTab,
  onOpenWorkspaceTools,
  onJumpToSession,
  onOpenNewSession,
}: ChatScreenProps) {
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const activeSessionFromList = useMobileStore((s) =>
    s.activeSessionId ? (s.sessions.find((item) => item.id === s.activeSessionId) ?? null) : null,
  );
  const projects = useMobileStore((s) => s.projects);
  const models = useMobileStore((s) => s.models);
  const backendModels = useMobileStore((s) => s.backendModels);
  const backends = useMobileStore((s) => s.backends);
  const defaultModelId = useMobileStore((s) => s.defaultModelId);
  const orchestratorSettings = useMobileStore((s) => s.orchestratorSettings);
  const sessionOrchestratorOverrides = useMobileStore((s) => s.sessionOrchestratorOverrides);
  const cliModelLabels = useMobileStore((s) => s.cliModelLabels);
  const supportsCustomOrchestrator = useMobileStore((s) =>
    Boolean(s.capabilities.orchestratorSettings || s.orchestratorSettings !== null),
  );
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const canUploadAttachments = useMobileStore((s) => Boolean(s.capabilities.attachments));
  const canPromptQueue = useMobileStore((s) => Boolean(s.capabilities.promptQueue));
  const hasWorkspaceToolsCap = useMobileStore((s) =>
    Boolean(s.capabilities.files || s.capabilities.bgProcesses || s.capabilities.preview),
  );
  const transcript = useMobileStore((s) => s.transcript);
  const liveStream = useMobileStore((s) => s.liveStream);
  const approvals = useMobileStore((s) => s.approvals);
  const draftsBySession = useMobileStore((s) => s.draftsBySession);
  const attachmentsBySession = useMobileStore((s) => s.attachmentsBySession);

  const updateSession = useMobileStore((s) => s.updateSession);
  const switchSessionBackend = useMobileStore((s) => s.switchSessionBackend);
  const updateOrchestratorSettings = useMobileStore((s) => s.updateOrchestratorSettings);
  const sendPrompt = useMobileStore((s) => s.sendPrompt);
  const uploadAttachment = useMobileStore((s) => s.uploadAttachment);
  const cancelTurn = useMobileStore((s) => s.cancelTurn);
  const compactSession = useMobileStore((s) => s.compactSession);
  const setVoiceEngine = useMobileStore((s) => s.setVoiceEngine);
  const setSessionDraft = useMobileStore((s) => s.setSessionDraft);
  const setSessionAttachments = useMobileStore((s) => s.setSessionAttachments);
  const clearSessionComposer = useMobileStore((s) => s.clearSessionComposer);

  const activeSession = transcript.session ?? activeSessionFromList;
  const enabledBackends = useMemo(() => backends.filter((b) => b.enabled), [backends]);
  const [switchingBackend, setSwitchingBackend] = useState(false);
  const activeProjectName = useMemo(() => {
    if (!activeSession) return null;
    if (!activeSession.projectId) return "临时会话";
    return projects.find((p) => p.id === activeSession.projectId)?.name ?? "项目会话";
  }, [activeSession, projects]);

  const [attachmentSheetOpen, setAttachmentSheetOpen] = useState(false);
  const [modeSheetOpen, setModeSheetOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [topologySheetOpen, setTopologySheetOpen] = useState(false);
  const [todoSheetOpen, setTodoSheetOpen] = useState(false);
  const [snippetsSheetOpen, setSnippetsSheetOpen] = useState(false);
  const [assistDismissedAt, setAssistDismissedAt] = useState<string | null>(null);
  const [cursorPos, setCursorPos] = useState<number>(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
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
      setSessionAttachments(draftKey, (prev) => prev.filter((a) => a.localId !== localId));
    },
    [draftKey, setSessionAttachments],
  );

  const handleFilesSelected = useCallback(
    async (ev: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(ev.target.files ?? []);
      ev.target.value = "";
      if (files.length === 0) return;

      const existingCount = (useMobileStore.getState().attachmentsBySession[draftKey] ?? []).length;
      const availableSlots = Math.max(0, MAX_MOBILE_ATTACHMENTS - existingCount);
      if (availableSlots === 0) {
        showToast(`单次最多添加 ${MAX_MOBILE_ATTACHMENTS} 个附件`, "warn");
        return;
      }
      const selected = files.slice(0, availableSlots);
      if (files.length > selected.length) {
        showToast(
          `已截取前 ${selected.length} 个附件（上限 ${MAX_MOBILE_ATTACHMENTS} 个）`,
          "warn",
        );
      }

      const now = Date.now();
      const tasks = selected.map((file, idx) => {
        const localId = `att_${now}_${idx}_${Math.random().toString(36).slice(2, 7)}`;
        const isImg =
          (file.type || "").startsWith("image/") ||
          /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(file.name);
        return {
          file,
          localId,
          placeholder: {
            localId,
            remoteId: null,
            name: file.name || (isImg ? "图片.jpg" : "附件"),
            type: (isImg ? "image" : "file") as "image" | "file",
            sizeBytes: file.size,
            uploading: true,
          },
        };
      });

      setSessionAttachments(draftKey, (prev) => [...prev, ...tasks.map((t) => t.placeholder)]);

      await Promise.allSettled(
        tasks.map(async ({ file, localId }) => {
          try {
            const prepared = await prepareFileForMobileUpload(file);
            setSessionAttachments(draftKey, (prev) =>
              prev.map((item) =>
                item.localId === localId
                  ? {
                      ...item,
                      name: prepared.name,
                      sizeBytes: prepared.sizeBytes,
                      previewDataUrl: prepared.previewDataUrl,
                    }
                  : item,
              ),
            );

            const uploaded = await uploadAttachment({
              name: prepared.name,
              mimeType: prepared.mimeType,
              dataBase64: prepared.dataBase64,
              type: prepared.type,
            });
            setSessionAttachments(draftKey, (prev) =>
              prev.map((item) =>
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
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            showToast(msg || "附件上传失败", "error");
            setSessionAttachments(draftKey, (prev) =>
              prev.map((item) =>
                item.localId === localId ? { ...item, uploading: false, error: msg } : item,
              ),
            );
          }
        }),
      );
    },
    [draftKey, setSessionAttachments, uploadAttachment],
  );

  const voiceDictation = useVoiceDictation({
    disabled: !activeSessionId || sending,
    onTranscriptReady: (dictatedText) => {
      setSessionDraft(draftKey, (prev) => mergeDictatedText(prev, dictatedText));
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

  const hasLiveText = Boolean(liveStream.text);

  const showLiveArea =
    liveStream.active || liveStream.settling || hasLiveText || effectiveLiveTimeline.length > 0;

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

  const { processEntries: liveProcessEntries, visualRenders: liveVisualRenders } = useMemo(
    () => partitionLiveMobileVisualRenders(mergedLiveEntries),
    [mergedLiveEntries],
  );

  const mergedLiveSummary = useMemo(
    () => buildProcessSummary(liveProcessEntries),
    [liveProcessEntries],
  );

  const visibleSegments = useMemo(() => {
    const filtered = showLiveArea
      ? filterSupersededLiveBlocks(transcript.blocks, {
          activeRunningTurnId,
          hasLiveProcess: liveProcessEntries.length > 0 || liveVisualRenders.length > 0,
          hasLiveText,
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
    liveProcessEntries.length,
    liveVisualRenders.length,
    hasLiveText,
  ]);

  const sessionPlans = useMemo(
    () => (Array.isArray(transcript.plans) ? transcript.plans : transcript.pendingPlans),
    [transcript.plans, transcript.pendingPlans],
  );
  const resolvedPlans = useMemo(
    () => sessionPlans.filter((p) => p.status !== "pending"),
    [sessionPlans],
  );
  const anchoredResolvedPlans = useMemo(
    () => anchorResolvedPlansToBlocks(resolvedPlans, transcript.blocks),
    [resolvedPlans, transcript.blocks],
  );
  const [planHistoryOpen, setPlanHistoryOpen] = useState(false);

  useEffect(() => {
    setPlanHistoryOpen(false);
  }, [activeSessionId]);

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
    for (const s of useMobileStore.getState().sessions) {
      if (s.workerStatus === "running") set.add(s.id);
    }
    return set;
  }, [activeSessionId, transcript.isRunning, liveStream.active]);

  const pendingApprovalCountBySession = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of approvals.permissions) {
      map[p.sessionId] = (map[p.sessionId] ?? 0) + 1;
    }
    for (const a of approvals.asks) {
      map[a.sessionId] = (map[a.sessionId] ?? 0) + 1;
    }
    for (const pl of approvals.plans) {
      if (pl.status === "pending") {
        map[pl.sessionId] = (map[pl.sessionId] ?? 0) + 1;
      }
    }
    return map;
  }, [approvals.permissions, approvals.asks, approvals.plans]);

  const sessionFamily = useMemo(
    () =>
      buildSessionFamilyTree({
        sessions: useMobileStore.getState().sessions,
        activeSessionId,
        runningSessionIds,
        pendingApprovalCountBySession,
      }),
    [activeSessionId, runningSessionIds, pendingApprovalCountBySession],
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
    setSearchMatchIdx(0);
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

  const handleCancelTurn = async () => {
    if (!activeSessionId || cancelling) return;
    setCancelling(true);
    try {
      await cancelTurn(activeSessionId);
      showToast("已发送停止生成信号", "default");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCancelling(false);
    }
  };

  const handleSendPrompt = async () => {
    if (!activeSessionId) {
      showToast("请先新建或选择一个会话", "warn");
      onOpenNewSession();
      return;
    }

    if (uploadingAttachmentCount > 0) {
      showToast("附件正在上传，请稍候…", "default");
      return;
    }

    const trimmed = promptValue.trim();
    if ((!trimmed && readyAttachmentIds.length === 0) || sending) return;
    const wasRunning = transcript.isRunning;
    setSending(true);
    try {
      const res = await sendPrompt(
        trimmed,
        activeSessionId,
        readyAttachmentIds.length > 0 ? readyAttachmentIds : undefined,
      );
      clearSessionComposer(draftKey);
      setCursorPos(0);
      setAssistDismissedAt(null);
      if (wasRunning || res.queued) {
        showToast("已加入发送队列，可在上方一键引导", "success");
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

  const rawAssistTrigger = useMemo(
    () => detectComposerTrigger(promptValue, cursorPos),
    [promptValue, cursorPos],
  );
  const assistTrigger =
    rawAssistTrigger &&
    assistDismissedAt ===
      `${rawAssistTrigger.kind}:${rawAssistTrigger.query}:${rawAssistTrigger.end}`
      ? null
      : rawAssistTrigger;

  const focusComposerAt = useCallback((nextCursor: number) => {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      try {
        el.setSelectionRange(nextCursor, nextCursor);
      } catch {
        // ignore selection range failures
      }
    });
  }, []);

  const handleSelectAssistFile = useCallback(
    (relPath: string) => {
      if (!rawAssistTrigger) return;
      const before = promptValue.slice(0, rawAssistTrigger.start);
      const after = promptValue.slice(rawAssistTrigger.end);
      const inserted = `@${relPath} `;
      const next = `${before}${inserted}${after}`;
      const nextPos = before.length + inserted.length;
      setSessionDraft(draftKey, next);
      setCursorPos(nextPos);
      setAssistDismissedAt(null);
      focusComposerAt(nextPos);
    },
    [rawAssistTrigger, promptValue, setSessionDraft, draftKey, focusComposerAt],
  );

  const handleSelectAssistSkill = useCallback(
    (skill: RemoteSkillSummary) => {
      if (!rawAssistTrigger) return;
      const after = promptValue.slice(rawAssistTrigger.end);
      const inserted = `/${skill.slug || skill.name} `;
      const next = `${inserted}${after}`;
      const nextPos = inserted.length;
      setSessionDraft(draftKey, next);
      setCursorPos(nextPos);
      setAssistDismissedAt(null);
      focusComposerAt(nextPos);
    },
    [rawAssistTrigger, promptValue, setSessionDraft, draftKey, focusComposerAt],
  );

  const handleRunCompact = useCallback(async () => {
    if (!activeSessionId || transcript.isRunning) return;
    setSessionDraft(draftKey, "");
    setCursorPos(0);
    setAssistDismissedAt(null);
    showToast("正在压缩会话上下文…", "default");
    try {
      await compactSession(undefined, activeSessionId);
      showToast("会话上下文已压缩", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }, [activeSessionId, transcript.isRunning, setSessionDraft, draftKey, compactSession]);

  const handleInsertTriggerPrefix = useCallback(
    (prefix: "@" | "/") => {
      setAssistDismissedAt(null);
      if (prefix === "/") {
        const trimmed = promptValue.trimStart();
        const next = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
        setSessionDraft(draftKey, next);
        setCursorPos(1);
        focusComposerAt(1);
        return;
      }
      const needsSpace = promptValue.length > 0 && !/\s$/.test(promptValue);
      const next = `${promptValue}${needsSpace ? " " : ""}@`;
      setSessionDraft(draftKey, next);
      setCursorPos(next.length);
      focusComposerAt(next.length);
    },
    [promptValue, setSessionDraft, draftKey, focusComposerAt],
  );

  const handleApplySnippet = useCallback(
    (content: string) => {
      const next = promptValue.trim() ? `${promptValue.trimEnd()}\n${content}` : content;
      setSessionDraft(draftKey, next);
      setCursorPos(next.length);
      focusComposerAt(next.length);
    },
    [promptValue, setSessionDraft, draftKey, focusComposerAt],
  );

  const handleQuoteBlock = useCallback(
    (text: string) => {
      const currentDraft = useMobileStore.getState().draftsBySession[draftKey] ?? "";
      const quoted = `${buildQuoteExcerpt(text)}\n\n`;
      const next = currentDraft.trim() ? `${quoted}${currentDraft}` : quoted;
      setSessionDraft(draftKey, next);
      setCursorPos(next.length);
      focusComposerAt(next.length);
    },
    [setSessionDraft, draftKey, focusComposerAt],
  );

  const transcriptTodos = transcript.todos ?? [];

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const matchedBlockIds = useMemo(() => {
    if (!searchOpen || !normalizedSearch) return [];
    const ids: string[] = [];
    for (const seg of visibleSegments) {
      if (seg.type !== "block") continue;
      if (seg.block.kind !== "text") continue;
      const rawText = String(
        (seg.block.payload as Record<string, unknown> | undefined)?.text ?? "",
      );
      if (rawText.toLowerCase().includes(normalizedSearch)) {
        ids.push(seg.block.id);
      }
    }
    return ids;
  }, [searchOpen, normalizedSearch, visibleSegments]);

  const matchedBlockIdSet = useMemo(() => new Set(matchedBlockIds), [matchedBlockIds]);
  const safeSearchIndex = matchedBlockIds.length > 0 ? searchMatchIdx % matchedBlockIds.length : 0;
  const activeSearchBlockId = matchedBlockIds[safeSearchIndex] ?? null;

  useEffect(() => {
    if (!activeSearchBlockId || !msgListRef.current) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(activeSearchBlockId)
        : activeSearchBlockId.replace(/"/g, '\\"');
    const el = msgListRef.current.querySelector(`[data-block-id="${escaped}"]`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeSearchBlockId, safeSearchIndex]);

  const hasComposerPayload = Boolean(promptValue.trim() || readyAttachmentIds.length > 0);
  const canQueueWhileRunning = Boolean(
    transcript.isRunning && hasComposerPayload && canPromptQueue,
  );

  const activeBackendId = activeSession?.backendId ?? "antigravity";
  const activeBackendModels = useMemo(() => {
    if (activeBackendId && activeBackendId !== "antigravity") {
      const targetModels = backendModels[activeBackendId];
      if (targetModels && targetModels.length > 0) {
        return targetModels;
      }
    }
    return models;
  }, [activeBackendId, backendModels, models]);

  const activeSessionOverride = activeSession
    ? (sessionOrchestratorOverrides[activeSession.id] ?? null)
    : null;
  const selectableModels = useMemo(
    () =>
      supportsCustomOrchestrator && activeBackendId === "antigravity"
        ? buildSelectableModelCatalog(
            activeBackendModels,
            orchestratorSettings,
            activeSessionOverride,
            cliModelLabels,
          )
        : activeBackendModels,
    [
      supportsCustomOrchestrator,
      activeBackendId,
      activeBackendModels,
      orchestratorSettings,
      activeSessionOverride,
      cliModelLabels,
    ],
  );
  const selectedModel =
    selectableModels.find((m) => m.id === (activeSession?.modelId ?? defaultModelId)) ??
    selectableModels[0] ??
    null;

  const shortModelName = selectedModel?.name
    ? selectedModel.name.length > 15
      ? `${selectedModel.name.slice(0, 13)}…`
      : selectedModel.name
    : "模型";

  const modeDisplayLabel =
    activeSession?.mode === "plan" ? "Plan" : activeSession?.mode === "goal" ? "Goal" : "Agent";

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
                className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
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
            className="inline-flex min-h-[28px] shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-brand-text)] transition enabled:active:scale-[0.96]"
          >
            <span>拓扑图</span>
            <ChevronRight className="h-3 w-3" />
          </button>
        </div>
      ) : null}

      {/* Todo Progress Strip (#4) */}
      <TodoProgressStrip todos={transcriptTodos} onOpenSheet={() => setTodoSheetOpen(true)} />

      {/* Compact In-Session Search & Workspace Tools Bar (#8) */}
      {activeSessionId &&
      (searchOpen ||
        transcript.blocks.length > 0 ||
        onOpenWorkspaceTools ||
        hasWorkspaceToolsCap) ? (
        searchOpen ? (
          <div
            data-testid="chat-search-bar"
            className="hairline-b flex min-h-[44px] shrink-0 items-center gap-1.5 bg-[var(--bg-surface)] px-3 py-1.5"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="search"
              autoFocus
              autoComplete="off"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSearchOpen(false);
                  setSearchQuery("");
                  setSearchMatchIdx(0);
                } else if (e.key === "Enter" && matchedBlockIds.length > 0) {
                  e.preventDefault();
                  setSearchMatchIdx((i) =>
                    e.shiftKey
                      ? (i - 1 + matchedBlockIds.length) % matchedBlockIds.length
                      : (i + 1) % matchedBlockIds.length,
                  );
                }
              }}
              placeholder="搜索当前对话消息…"
              aria-label="搜索当前对话"
              className="min-w-0 flex-1 rounded-[8px] bg-transparent px-1 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/40"
            />
            {normalizedSearch ? (
              <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
                {matchedBlockIds.length > 0
                  ? `${safeSearchIndex + 1}/${matchedBlockIds.length}`
                  : "0/0"}
              </span>
            ) : null}
            <button
              type="button"
              disabled={matchedBlockIds.length === 0}
              aria-label="上一条匹配"
              onClick={() =>
                setSearchMatchIdx((i) =>
                  matchedBlockIds.length > 0
                    ? (i - 1 + matchedBlockIds.length) % matchedBlockIds.length
                    : 0,
                )
              }
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-35"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={matchedBlockIds.length === 0}
              aria-label="下一条匹配"
              onClick={() =>
                setSearchMatchIdx((i) =>
                  matchedBlockIds.length > 0 ? (i + 1) % matchedBlockIds.length : 0,
                )
              }
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-35"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="关闭搜索"
              onClick={() => {
                setSearchOpen(false);
                setSearchQuery("");
                setSearchMatchIdx(0);
              }}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="hairline-b flex min-h-[34px] shrink-0 items-center justify-between gap-2 bg-[var(--bg-surface)]/75 px-3 py-1">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              {activeProjectName ? (
                <span className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-[var(--text-secondary)]">
                  <FolderGit2 className="h-3 w-3 shrink-0 opacity-75" />
                  <span className="truncate">{activeProjectName}</span>
                </span>
              ) : null}
              {activeSession?.worktreeBranch ? (
                <span className="inline-flex max-w-[110px] shrink-0 items-center gap-0.5 rounded bg-[var(--accent-brand-soft)] px-1.5 py-px font-mono text-[10px] font-medium text-[var(--accent-brand)]">
                  <GitBranch className="h-2.5 w-2.5 shrink-0" />
                  <span className="truncate">{activeSession.worktreeBranch}</span>
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {transcript.blocks.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="搜索当前对话"
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
                >
                  <Search className="h-3 w-3 text-[var(--text-muted)]" />
                  <span>搜索对话</span>
                </button>
              ) : null}
              {onOpenWorkspaceTools || hasWorkspaceToolsCap ? (
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenWorkspaceTools) {
                      onOpenWorkspaceTools("files");
                    } else {
                      showToast("工作区工具面板即将开放", "default");
                    }
                  }}
                  aria-label="打开工作区工具"
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
                >
                  <FolderCode className="h-3 w-3 text-[var(--accent-brand)]" />
                  <span>工作区工具</span>
                </button>
              ) : null}
            </div>
          </div>
        )
      ) : null}

      {/* Computer Use Active Lease / Grant Prompt Banner */}
      <ComputerUseBanner sessionId={activeSessionId} className="shrink-0 px-3 pt-2" />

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
          className="flex-1 overflow-y-auto px-4 pb-4 pt-3"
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
                  className="btn-cobalt mt-5 inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-5 text-[13px] font-semibold transition enabled:active:scale-[0.96]"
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
                {visibleSegments.map((segment) => {
                  const anchorBlockId =
                    segment.type === "process"
                      ? segment.lastBlockId
                      : segment.type === "visual_render"
                        ? segment.blockId
                        : segment.block.id;
                  const anchoredPlansHere =
                    anchoredResolvedPlans.byAnchorBlockId.get(anchorBlockId);
                  const node =
                    segment.type === "process" ? (
                      <MobileProcessDisclosure
                        key={segment.key}
                        entries={segment.entries}
                        summary={segment.summary}
                        isRunning={segment.isRunning}
                        hasAnswerText={!segment.isRunning}
                        durationMs={segment.durationMs}
                        sessionId={activeSessionId}
                        onSelectSession={onJumpToSession}
                      />
                    ) : segment.type === "visual_render" ? (
                      <VisualRenderCard
                        key={segment.key}
                        reference={segment.reference}
                        status={segment.status}
                      />
                    ) : (
                      <TranscriptBlockView
                        key={segment.key}
                        block={segment.block}
                        onQuote={handleQuoteBlock}
                        searchMatched={matchedBlockIdSet.has(segment.block.id)}
                        searchCurrent={activeSearchBlockId === segment.block.id}
                      />
                    );

                  if (!anchoredPlansHere || anchoredPlansHere.length === 0) {
                    return node;
                  }
                  return (
                    <Fragment key={`seg-plans-${anchorBlockId}`}>
                      {node}
                      {anchoredPlansHere.map((plan) => (
                        <ResolvedPlanPill key={plan.id} plan={plan} />
                      ))}
                    </Fragment>
                  );
                })}

                {anchoredResolvedPlans.unanchored.map((plan) => (
                  <ResolvedPlanPill key={plan.id} plan={plan} />
                ))}

                {/* Zero-flicker Live Stream Area (matches Desktop chronological timeline) */}
                {showLiveArea ? (
                  <div className="flex flex-col gap-3">
                    {liveProcessEntries.length > 0 ? (
                      <MobileProcessDisclosure
                        entries={liveProcessEntries}
                        summary={mergedLiveSummary}
                        isRunning={liveStream.active}
                        hasAnswerText={Boolean(liveStream.text) && !liveStream.settling}
                        startedAt={liveStream.startedAt ?? null}
                        defaultExpanded={liveStream.settling ? true : undefined}
                        sessionId={activeSessionId}
                        onSelectSession={onJumpToSession}
                      />
                    ) : null}

                    {liveVisualRenders.map((visual) => (
                      <VisualRenderCard
                        key={visual.key}
                        reference={visual.reference}
                        status={visual.status}
                      />
                    ))}

                    {liveStream.text ? (
                      <LiveStreamBubble text={liveStream.text} active={liveStream.active} />
                    ) : liveStream.active &&
                      liveProcessEntries.length === 0 &&
                      liveVisualRenders.length === 0 ? (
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
            className="porcelain-card absolute bottom-3 right-3.5 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--accent-brand)] shadow-[var(--shadow-float)] transition enabled:active:scale-[0.96]"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {/* Sticky Priority Approval Dock */}
      <ApprovalDock />

      {/* Modern Two-Tier Mobile Composer Card + Queue Bar + Assist Overlay + Voice Tray */}
      <div className="shrink-0 bg-[var(--bg-canvas)] px-3 pb-2.5 pt-1.5">
        {sessionPlans.length > 0 ? (
          <div className="mb-1.5 flex flex-col gap-1.5">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPlanHistoryOpen((v) => !v)}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
              >
                <FileText className="h-3 w-3 text-[var(--accent-brand)]" />
                <span>方案历史 ({sessionPlans.length})</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${planHistoryOpen ? "rotate-180" : ""}`}
                />
              </button>
            </div>
            {planHistoryOpen ? (
              <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-2">
                {sessionPlans.map((plan) => (
                  <ResolvedPlanPill key={`hist-${plan.id}`} plan={plan} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <PromptQueueBar />

        <ComposerAssistOverlay
          trigger={assistTrigger}
          sessionId={activeSessionId}
          isRunning={transcript.isRunning}
          onClose={() => {
            if (rawAssistTrigger) {
              setAssistDismissedAt(
                `${rawAssistTrigger.kind}:${rawAssistTrigger.query}:${rawAssistTrigger.end}`,
              );
            }
          }}
          onSelectFile={handleSelectAssistFile}
          onSelectSkill={handleSelectAssistSkill}
          onRunCompact={() => void handleRunCompact()}
        />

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
          accept="*/*"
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
                      className="h-8 w-8 shrink-0 rounded-[7px] object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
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
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[var(--text-muted)] transition enabled:active:scale-[0.96]"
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
            aria-label="输入消息"
            autoComplete="off"
            enterKeyHint="send"
            value={promptValue}
            onChange={(e) => {
              setSessionDraft(draftKey, e.target.value);
              setCursorPos(e.target.selectionStart ?? e.target.value.length);
              setAssistDismissedAt(null);
            }}
            onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? promptValue.length)}
            onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? promptValue.length)}
            onSelect={(e) => setCursorPos(e.currentTarget.selectionStart ?? promptValue.length)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (
                (e.ctrlKey || e.metaKey) &&
                e.key === "Enter" &&
                (!transcript.isRunning || canQueueWhileRunning)
              ) {
                e.preventDefault();
                void handleSendPrompt();
              }
            }}
            placeholder={
              activeSessionId
                ? transcript.isRunning && canPromptQueue
                  ? "运行中可继续输入，发送后自动排队…"
                  : "输入或语音听写指令（支持 @文件 /命令）…"
                : "请先选择或新建会话…"
            }
            className="min-h-[34px] max-h-[132px] w-full resize-none rounded-[8px] border-0 bg-transparent px-1 py-[4px] text-[16px] leading-[1.48] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/40"
          />

          {/* Unified Bottom Action Bar: Left (+ Attachment, @, /, Snippets, Mode/Perm, Model) | Right (Mic, Send/Queue/Stop) */}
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
                className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-40"
              >
                <Paperclip className="h-[15px] w-[15px]" />
              </button>

              <button
                type="button"
                disabled={!activeSessionId || sending}
                aria-label="引用项目文件"
                title="输入 @ 检索项目文件"
                onClick={() => handleInsertTriggerPrefix("@")}
                className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-40"
              >
                <AtSign className="h-[14px] w-[14px]" />
              </button>

              <button
                type="button"
                disabled={!activeSessionId || sending}
                aria-label="命令与 Skills"
                title="输入 / 呼出命令与 Skills"
                onClick={() => handleInsertTriggerPrefix("/")}
                className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-40"
              >
                <Slash className="h-[13.5px] w-[13.5px]" />
              </button>

              <button
                type="button"
                disabled={!activeSessionId || sending}
                aria-label="快捷指令"
                title="常用快捷指令模板"
                onClick={() => setSnippetsSheetOpen(true)}
                className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--accent-brand)] transition enabled:active:scale-[0.96] disabled:opacity-40"
              >
                <Zap className="h-[14px] w-[14px]" />
              </button>

              {activeSession ? (
                <>
                  <button
                    type="button"
                    aria-label="切换模式与权限"
                    onClick={() => setModeSheetOpen(true)}
                    className={`inline-flex h-[36px] shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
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

                  {enabledBackends.length >= 2 ? (
                    <button
                      type="button"
                      disabled={transcript.isRunning || switchingBackend}
                      aria-label="切换会话后端"
                      title={
                        transcript.isRunning
                          ? "当前轮次运行中，请先停止再切换后端"
                          : "点击一键切换当前会话 Agent 后端（自动携带上下文）"
                      }
                      onClick={() => {
                        if (!activeSessionId || transcript.isRunning || switchingBackend) return;
                        const currentId =
                          activeSession.backendId ?? enabledBackends[0]?.id ?? "antigravity";
                        const curIdx = enabledBackends.findIndex((b) => b.id === currentId);
                        const nextBackend =
                          enabledBackends[
                            (curIdx + 1 + enabledBackends.length) % enabledBackends.length
                          ];
                        if (!nextBackend || nextBackend.id === currentId) return;
                        setSwitchingBackend(true);
                        void switchSessionBackend(activeSessionId, nextBackend.id)
                          .then(() => {
                            showToast(
                              `已切换至 ${nextBackend.label}，下一轮将自动携带当前上下文继续`,
                              "success",
                            );
                          })
                          .catch((err) => {
                            showToast(err instanceof Error ? err.message : String(err), "error");
                          })
                          .finally(() => {
                            setSwitchingBackend(false);
                          });
                      }}
                      className="inline-flex h-[36px] max-w-[132px] shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-45"
                    >
                      <Cpu className="h-3 w-3 shrink-0 text-[var(--accent-brand)]" />
                      <span className="truncate">
                        {enabledBackends.find(
                          (b) => b.id === (activeSession.backendId ?? enabledBackends[0]?.id),
                        )?.label ??
                          activeSession.backendId ??
                          "Antigravity"}
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    aria-label="切换模型与思考深度"
                    onClick={() => setModelSheetOpen(true)}
                    className="inline-flex h-[36px] max-w-[152px] shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96]"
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
                <>
                  <button
                    type="button"
                    disabled={cancelling}
                    aria-label="停止生成"
                    title="停止生成"
                    onClick={() => void handleCancelTurn()}
                    className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full border border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error)] transition enabled:active:scale-[0.96] disabled:opacity-45"
                  >
                    {cancelling ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Square className="h-3 w-3 fill-current" />
                    )}
                    <span className="sr-only">停止生成</span>
                  </button>
                  {canQueueWhileRunning ? (
                    <button
                      type="button"
                      disabled={sending || uploadingAttachmentCount > 0}
                      aria-label="加入发送队列"
                      title="加入发送队列"
                      onClick={() => void handleSendPrompt()}
                      className="btn-cobalt inline-flex h-[36px] shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-45"
                    >
                      {sending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <>
                          <ArrowUp className="h-3.5 w-3.5 stroke-[2.5]" />
                          <span>排队</span>
                        </>
                      )}
                    </button>
                  ) : null}
                </>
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
                  onClick={() => void handleSendPrompt()}
                  className="btn-cobalt inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full transition enabled:active:scale-[0.96] disabled:bg-[var(--bg-active)] disabled:text-[var(--text-muted)] disabled:shadow-none"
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
            models={activeBackendModels}
            selectedModelId={activeSession.modelId ?? defaultModelId ?? ""}
            selectedThoughtLevel={activeSession.thoughtLevel ?? ""}
            supportsCustomOrchestrator={
              supportsCustomOrchestrator && activeBackendId === "antigravity"
            }
            orchestratorSettings={orchestratorSettings}
            sessionOrchestratorOverride={activeSessionOverride}
            cliModelLabels={cliModelLabels}
            onClose={() => setModelSheetOpen(false)}
            onSelectModel={(modelId, defaultThoughtLevel) =>
              void handlePatchSession({
                modelId,
                ...(defaultThoughtLevel !== undefined ? { thoughtLevel: defaultThoughtLevel } : {}),
              })
            }
            onSelectThoughtLevel={(level) => void handlePatchSession({ thoughtLevel: level })}
            onUpdateOrchestratorSettings={async (patch) => {
              try {
                await updateOrchestratorSettings({
                  orchestratorSettings: patch.orchestratorSettings,
                  ...(patch.resetSessionOverride
                    ? { sessionId: activeSession.id, sessionOverride: null }
                    : {}),
                });
                showToast("Orchestrator 编排配置已更新", "success");
              } catch (err) {
                showToast(
                  err instanceof Error ? err.message : "Orchestrator 编排更新失败",
                  "error",
                );
              }
            }}
          />
        </>
      ) : null}

      {topologySheetOpen ? (
        <Suspense fallback={null}>
          <LazySessionTopologySheet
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
                .catch((err) =>
                  showToast(err instanceof Error ? err.message : String(err), "error"),
                );
            }}
          />
        </Suspense>
      ) : null}

      <TodoListSheet
        open={todoSheetOpen}
        todos={transcriptTodos}
        onClose={() => setTodoSheetOpen(false)}
      />

      <SnippetsSheet
        open={snippetsSheetOpen}
        onClose={() => setSnippetsSheetOpen(false)}
        onApplySnippet={handleApplySnippet}
      />
    </div>
  );
}
