import {
  buildSelectableModelCatalog,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type PermissionMode,
  type PlanApproval,
  type Session,
  type SessionMode,
} from "@agy-desktop/shared";
import {
  ArrowUp,
  AtSign,
  Bot,
  Brain,
  ChevronDown,
  Cpu,
  EyeOff,
  FileText,
  Loader2,
  Paperclip,
  Shield,
  Slash,
  SlidersHorizontal,
  Square,
  X,
  Zap,
} from "lucide-react";
import {
  type ChangeEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ResolvedPlanPill } from "../../components/ApprovalCards.tsx";
import {
  ComposerAssistOverlay,
  detectComposerTrigger,
  SnippetsSheet,
} from "../../components/ComposerAssistOverlay.tsx";
import {
  AttachmentPickerSheet,
  ModelPickerSheet,
  ModePermissionSheet,
} from "../../components/ComposerBottomSheets.tsx";
import { PromptQueueBar } from "../../components/PromptQueueBar.tsx";
import { showToast } from "../../components/ToastHost.tsx";
import {
  useVoiceDictation,
  VoiceDictationTray,
  VoiceMicButton,
} from "../../components/VoiceComposerBar.tsx";
import {
  formatFileSize,
  MAX_MOBILE_ATTACHMENTS,
  prepareFileForMobileUpload,
} from "../../services/attachmentHelper.ts";
import { mergeDictatedText } from "../../services/voiceService.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import type { RemoteSkillSummary } from "../../types/mobile.ts";

export function ChatComposerBar({
  activeSessionId,
  activeSession,
  activeBotName,
  isRunning,
  sessionPlans,
  controlsOpen,
  onToggleControls,
  onOpenNewSession,
  onAfterSendPrompt,
  textareaRef,
}: {
  activeSessionId: string | null;
  activeSession: Session | null;
  activeBotName?: string | null;
  isRunning: boolean;
  sessionPlans: PlanApproval[];
  controlsOpen: boolean;
  onToggleControls?: () => void;
  onOpenNewSession: () => void;
  onAfterSendPrompt: () => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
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
  const longTermMemoryConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const groupParticipantBots = useMemo(() => {
    const ids = activeSession?.participantBotIds;
    if (!ids || ids.length < 2) return [];
    const cfg = longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const byId = new Map(cfg.bots.map((b) => [b.id, b]));
    return ids.map((id) => ({
      id,
      name: byId.get(id)?.name ?? id,
    }));
  }, [activeSession?.participantBotIds, longTermMemoryConfig]);
  const isBotGroupSession = groupParticipantBots.length >= 2;
  const isBotOnlySession = Boolean(
    (activeBotName || isBotGroupSession) && !activeSession?.projectId,
  );
  const projects = useMobileStore((s) => s.projects);
  const canUploadAttachments = useMobileStore((s) => Boolean(s.capabilities.attachments));
  const canPromptQueue = useMobileStore((s) => Boolean(s.capabilities.promptQueue));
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

  const enabledBackends = useMemo(() => backends.filter((b) => b.enabled), [backends]);
  const sessionMemoryPill = useMemo(() => {
    if (!activeSession) return null;
    const cfg = longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    if (!cfg.enabled || cfg.provider !== "hindsight" || !cfg.baseUrl.trim()) {
      return null;
    }
    if (activeSession.botId) {
      const bot = cfg.bots.find((b) => b.id === activeSession.botId) ?? {
        ...DEFAULT_MEMORY_BOT_PROFILE,
        id: activeSession.botId,
        name: activeSession.botId,
      };
      if (!bot.memoryEnabled) return null;
      return {
        scope: "bot" as const,
        label: bot.name,
        paused: Boolean(activeSession.memoryPaused),
      };
    }
    if (activeSession.projectId) {
      const proj = projects.find((p) => p.id === activeSession.projectId);
      if (!proj?.longTermMemoryEnabled) return null;
      return {
        scope: "project" as const,
        label: "项目记忆",
        paused: Boolean(activeSession.memoryPaused),
      };
    }
    return null;
  }, [activeSession, longTermMemoryConfig, projects]);
  const [switchingBackend, setSwitchingBackend] = useState(false);
  const [attachmentSheetOpen, setAttachmentSheetOpen] = useState(false);
  const [modeSheetOpen, setModeSheetOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [snippetsSheetOpen, setSnippetsSheetOpen] = useState(false);
  const [planHistoryOpen, setPlanHistoryOpen] = useState(false);
  const [assistDismissedAt, setAssistDismissedAt] = useState<string | null>(null);
  const [cursorPos, setCursorPos] = useState<number>(0);
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset plan history drawer when session changes
  useEffect(() => {
    setPlanHistoryOpen(false);
  }, [activeSessionId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: resize textarea whenever draft text changes
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(132, Math.max(34, el.scrollHeight))}px`;
  }, [promptValue, textareaRef]);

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

  const handlePatchSession = async (patch: {
    mode?: SessionMode;
    permissionMode?: PermissionMode;
    modelId?: string | null;
    thoughtLevel?: string | null;
    memoryPaused?: boolean;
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
    const wasRunning = isRunning;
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
      onAfterSendPrompt();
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

  const focusComposerAt = useCallback(
    (nextCursor: number) => {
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
    },
    [textareaRef],
  );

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
    if (!activeSessionId || isRunning) return;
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
  }, [activeSessionId, isRunning, setSessionDraft, draftKey, compactSession]);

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

  const handleInsertBotMention = useCallback(
    (targetLabel: string) => {
      const needsSpace = promptValue.length > 0 && !/\s$/.test(promptValue);
      const inserted = `${needsSpace ? " " : ""}@${targetLabel} `;
      const next = `${promptValue}${inserted}`;
      setSessionDraft(draftKey, next);
      setCursorPos(next.length);
      setAssistDismissedAt(null);
      focusComposerAt(next.length);
    },
    [promptValue, setSessionDraft, draftKey, focusComposerAt],
  );

  const hasComposerPayload = Boolean(promptValue.trim() || readyAttachmentIds.length > 0);
  const canQueueWhileRunning = Boolean(isRunning && hasComposerPayload && canPromptQueue);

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
    <>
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
          isRunning={isRunning}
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
          {/* Multi-Bot Group Chat @Mention Chips */}
          {isBotGroupSession ? (
            <div
              role="toolbar"
              aria-label="群聊 Bot 点名"
              className="no-scrollbar mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5"
            >
              <button
                type="button"
                disabled={!activeSessionId || sending}
                onClick={() => handleInsertBotMention("全体")}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 text-[11.5px] font-semibold text-[var(--accent-brand-text)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
              >
                <AtSign className="h-3 w-3 shrink-0" />
                <span>全体</span>
              </button>
              {groupParticipantBots.map((bot) => (
                <button
                  key={bot.id}
                  type="button"
                  disabled={!activeSessionId || sending}
                  onClick={() => handleInsertBotMention(bot.name)}
                  className="inline-flex min-h-[36px] max-w-[160px] shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-accent)] enabled:active:scale-[0.96] disabled:opacity-45"
                >
                  <Bot className="h-3 w-3 shrink-0 text-[var(--accent-brand)]" />
                  <span className="truncate">@{bot.name}</span>
                </button>
              ))}
            </div>
          ) : null}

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
                (!isRunning || canQueueWhileRunning)
              ) {
                e.preventDefault();
                void handleSendPrompt();
              }
            }}
            placeholder={
              activeSessionId
                ? isRunning && canPromptQueue
                  ? "运行中可继续输入，发送后自动排队…"
                  : isBotGroupSession
                    ? "输入消息，点击上方胶囊 @点名 参会 Bot…"
                    : isBotOnlySession
                      ? `和「${activeBotName}」聊聊，或使用 / 命令…`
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

              {!isBotOnlySession ? (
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
              ) : null}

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
                  {isBotOnlySession &&
                  activeSession.mode === "agent" &&
                  !activeSession.customModeId ? (
                    <button
                      type="button"
                      aria-label="切换模式与权限"
                      title="展开模式与权限设置"
                      onClick={() => setModeSheetOpen(true)}
                      className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
                    >
                      <SlidersHorizontal className="h-[14px] w-[14px]" />
                    </button>
                  ) : (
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
                  )}

                  {enabledBackends.length >= 2 ? (
                    <button
                      type="button"
                      disabled={isRunning || switchingBackend}
                      aria-label="切换会话后端"
                      title={
                        isRunning
                          ? "当前轮次运行中，请先停止再切换后端"
                          : "点击一键切换当前会话 Agent 后端（自动携带上下文）"
                      }
                      onClick={() => {
                        if (!activeSessionId || isRunning || switchingBackend) return;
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

                  {sessionMemoryPill ? (
                    <button
                      type="button"
                      disabled={isRunning}
                      aria-pressed={!sessionMemoryPill.paused}
                      aria-label={
                        sessionMemoryPill.paused ? "恢复本会话长期记忆" : "暂停本会话长期记忆"
                      }
                      onClick={() => {
                        void handlePatchSession({
                          memoryPaused: !sessionMemoryPill.paused,
                        });
                      }}
                      className={`inline-flex h-[36px] max-w-[132px] shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-medium transition enabled:active:scale-[0.96] disabled:opacity-45 ${
                        sessionMemoryPill.paused
                          ? "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                          : "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                      }`}
                    >
                      {sessionMemoryPill.paused ? (
                        <EyeOff className="h-3 w-3 shrink-0" />
                      ) : sessionMemoryPill.scope === "bot" ? (
                        <Bot className="h-3 w-3 shrink-0" />
                      ) : (
                        <Brain className="h-3 w-3 shrink-0" />
                      )}
                      <span className="truncate">
                        {sessionMemoryPill.paused ? "记忆暂停" : sessionMemoryPill.label}
                      </span>
                    </button>
                  ) : null}
                </>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <VoiceMicButton controller={voiceDictation} disabled={!activeSessionId || sending} />

              {isRunning ? (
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

      <SnippetsSheet
        open={snippetsSheetOpen}
        onClose={() => setSnippetsSheetOpen(false)}
        onApplySnippet={handleApplySnippet}
      />
    </>
  );
}
