import {
  type AgentBackendStatus,
  type AttachmentInput,
  type CustomMode,
  formatSessionContextUri,
  type PermissionMode,
  parseSessionContextRefs,
  type Session,
  type SessionMode,
  stripSessionContextRefTokens,
} from "@agy-desktop/shared";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { extractFollowUpSuggestions } from "../../lib/followUpSuggestions.ts";
import { buildImageGenerationPrompt } from "../../lib/imageControlUtils.ts";
import { extractEmbeddedClipboardImages } from "../../lib/richClipboard.ts";
import { insertTextAtCursor } from "../../lib/voiceState.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { PrismComposerMascots } from "../prism/index.ts";
import { VoiceOverlay } from "../voice/index.ts";
import { ComposerChipsBar } from "./components/ComposerChipsBar.tsx";
import { ComposerQueueBar } from "./components/ComposerQueueBar.tsx";
import { ComposerSuggestionPopover } from "./components/ComposerSuggestionPopover.tsx";
import { ComposerToolbar } from "./components/ComposerToolbar.tsx";
import {
  createLargeTextChip,
  EMPTY_CLIPBOARD_HISTORY,
  EMPTY_DRAFT,
  EMPTY_INPUT_HISTORY,
  EMPTY_QUEUED_PROMPTS,
  type LargeTextChip,
  mergeUniqueAttachments,
  readFileAsBase64,
  type SessionContextChip,
  SLASH_MODE_ALIAS_MAP,
} from "./composerUtils.ts";
import { useComposerMenus } from "./hooks/useComposerMenus.ts";
import { useComposerModelState } from "./hooks/useComposerModelState.ts";

export const Composer = memo(function Composer({
  session,
  projectPath,
  activeBotName,
  lockedByPendingPlan = false,
  maxWidth = 760,
}: {
  session: Session;
  projectPath: string | null;
  activeBotName?: string | null;
  lockedByPendingPlan?: boolean;
  maxWidth?: number;
}) {
  const { t } = useTranslation();
  const voiceEnabled = useAppStore((s) => Boolean(s.config.voice?.enabled));
  const fontScale = useAppStore((s) => s.config.fontScale);
  const locale = useAppStore((s) => s.config.locale);
  const enterToSend = useAppStore((s) => s.config.enterToSend);
  const showFollowUpSuggestions = useAppStore((s) => s.config.showFollowUpSuggestions);
  const clipboardHistory = useAppStore((s) => s.config.clipboardHistory ?? EMPTY_CLIPBOARD_HISTORY);
  const jumpToSessionBlock = useAppStore((s) => s.jumpToSessionBlock);
  const availableCommands = useAppStore((s) => s.availableCommands);
  const skills = useAppStore((s) => s.skills);
  const subagents = useAppStore((s) => s.subagents);
  const customModes = useAppStore((s) => s.customModes);
  const isRunning = useAppStore((s) => s.runningSessions[session.id] === true);
  const queuedPrompts = useAppStore(
    (s) => s.queuedPromptsBySession[session.id] ?? EMPTY_QUEUED_PROMPTS,
  );
  const draft = useAppStore((s) => s.draftsBySession[session.id] ?? EMPTY_DRAFT);
  const inputHistory = useAppStore(
    (s) => s.inputHistoryBySession[session.id] ?? EMPTY_INPUT_HISTORY,
  );
  const composerInsertText = useAppStore((s) => s.composerInsertText);

  const consumeComposerInsertText = useAppStore((s) => s.consumeComposerInsertText);
  const setSessionDraft = useAppStore((s) => s.setSessionDraft);
  const clearSessionDraft = useAppStore((s) => s.clearSessionDraft);
  const beginOptimisticSend = useAppStore((s) => s.beginOptimisticSend);
  const rollbackOptimisticSend = useAppStore((s) => s.rollbackOptimisticSend);
  const pushInputHistory = useAppStore((s) => s.pushInputHistory);
  const removeQueuedPrompt = useAppStore((s) => s.removeQueuedPrompt);
  const steerQueuedPrompt = useAppStore((s) => s.steerQueuedPrompt);
  const updateSession = useAppStore((s) => s.updateSession);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const recordClipboardEntry = useAppStore((s) => s.recordClipboardEntry);
  const createSession = useAppStore((s) => s.createSession);
  const switchSessionBackend = useAppStore((s) => s.switchSessionBackend);
  const refreshBackendModels = useAppStore((s) => s.refreshBackendModels);
  const openSettings = useAppStore((s) => s.openSettings);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const showToast = useAppStore((s) => s.showToast);
  const hasAnyBlocks = useAppStore((s) => s.blocks.length > 0);
  const lastAssistantText = useAppStore((s) => {
    for (let i = s.blocks.length - 1; i >= 0; i -= 1) {
      const b = s.blocks[i];
      if (b && b.role === "assistant" && b.kind === "text" && typeof b.payload.text === "string") {
        return b.payload.text;
      }
    }
    return "";
  });
  const compactSession = useAppStore((s) => s.compactSession);
  const isCompacting = useAppStore((s) => s.compactingSessions[session.id] === true);

  const modelState = useComposerModelState(session);
  const isBlankSession = !hasAnyBlocks && !isRunning;

  const [largeTexts, setLargeTexts] = useState<LargeTextChip[]>([]);
  const [sessionChips, setSessionChips] = useState<SessionContextChip[]>([]);
  const [dictatingRequested, setDictatingRequested] = useState(false);
  const dictating = dictatingRequested && voiceEnabled && !lockedByPendingPlan;
  const [steeringQueueId, setSteeringQueueId] = useState<string | null>(null);
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wasEmptyBeforeCompRef = useRef(false);
  const sendingRef = useRef(false);

  const text = draft.text;
  const attachments = draft.attachments;

  const hasContent =
    text.trim().length > 0 ||
    attachments.length > 0 ||
    largeTexts.length > 0 ||
    sessionChips.length > 0;

  const focusTextarea = useCallback(() => {
    textareaRef.current?.focus();
  }, []);

  const setText = useCallback(
    (next: string | ((prev: string) => string)) => {
      const current = useAppStore.getState().draftsBySession[session.id]?.text ?? "";
      const resolved = typeof next === "function" ? next(current) : next;
      setSessionDraft(session.id, { text: resolved });
    },
    [session.id, setSessionDraft],
  );

  const setAttachments = useCallback(
    (next: AttachmentInput[] | ((prev: AttachmentInput[]) => AttachmentInput[])) => {
      const current = useAppStore.getState().draftsBySession[session.id]?.attachments ?? [];
      const resolved = typeof next === "function" ? next(current) : next;
      setSessionDraft(session.id, { attachments: resolved });
    },
    [session.id, setSessionDraft],
  );

  const addSessionChip = useCallback(
    (refSessionId: string, refBlockId?: string, overrideTitle?: string) => {
      const cleanSid = refSessionId.trim();
      if (!cleanSid || cleanSid === session.id) return false;
      const key = refBlockId ? `${cleanSid}#${refBlockId}` : cleanSid;
      const matched = useAppStore.getState().sessions.find((s) => s.id === cleanSid);
      const title = overrideTitle?.trim() || matched?.title || cleanSid.slice(0, 12);
      const uri = formatSessionContextUri(cleanSid, refBlockId);
      setSessionChips((prev) => {
        if (prev.some((c) => c.key === key)) return prev;
        return [...prev, { key, sessionId: cleanSid, blockId: refBlockId, title, uri }].slice(0, 5);
      });
      return true;
    },
    [session.id],
  );

  const menus = useComposerMenus({
    session,
    projectPath,
    lockedByPendingPlan,
    text,
    availableCommands,
    skills,
    subagents,
    models: modelState.models,
    clipboardHistory,
    setText,
    addSessionChip,
    focusTextarea,
  });

  const { resetMenusForSession } = menus;

  // Auto-resize textarea 3-12 lines for a comfortable default editing area
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || text.length < 0) return;
    el.style.height = "auto";
    const lineHeight = 22.75 * (fontScale || 1);
    const minHeight = Math.round(lineHeight * 3);
    const maxHeight = Math.round(lineHeight * 12 + 8);
    el.style.height = `${Math.max(minHeight, Math.min(el.scrollHeight, maxHeight))}px`;
  }, [text, fontScale]);

  // Reset transient states when switching sessions
  useEffect(() => {
    if (session.id) {
      resetMenusForSession();
      setHistoryCursor(null);
      setLargeTexts([]);
      setSessionChips([]);
      setDictatingRequested(false);
    }
  }, [session.id, resetMenusForSession]);

  // Consume external text insertions (e.g., Insert @path or cross-session URI from Work Panel)
  useEffect(() => {
    if (composerInsertText) {
      const refs = parseSessionContextRefs(composerInsertText);
      if (refs.length > 0) {
        for (const r of refs) {
          addSessionChip(r.sessionId, r.blockId);
        }
        const remainder = stripSessionContextRefTokens(composerInsertText);
        if (remainder) {
          setText((prev) => (prev ? `${prev} ${remainder}` : remainder));
        }
      } else {
        setText((prev) => (prev ? `${prev} ${composerInsertText}` : composerInsertText));
      }
      consumeComposerInsertText();
      textareaRef.current?.focus();
    }
  }, [composerInsertText, consumeComposerInsertText, setText, addSessionChip]);

  const handleSend = async (opts?: { steer?: boolean; overrideText?: string }) => {
    if (lockedByPendingPlan || sendingRef.current) return;
    if (isCompacting) {
      showToast(t("cannotSendWhileCompacting"), "info");
      return;
    }
    const mergedParts: string[] = [];
    if (!opts?.overrideText && sessionChips.length > 0) {
      mergedParts.push(sessionChips.map((chip) => chip.uri).join("\n"));
    }
    const baseText = (opts?.overrideText ?? text).trim();
    if (baseText) mergedParts.push(baseText);
    if (!opts?.overrideText && largeTexts.length > 0) {
      for (const chip of largeTexts) {
        if (chip.text.trim()) mergedParts.push(chip.text.trim());
      }
    }
    const trimmed = mergedParts.join("\n\n");
    if (!trimmed && attachments.length === 0) return;

    sendingRef.current = true;
    try {
      let payloadText = trimmed;

      // Built-in slash command handling (supporting aliases & inline prompt arguments)
      if (trimmed.startsWith("/")) {
        const match = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
        if (match) {
          const cmd = (match[1] ?? "").toLowerCase();
          const rest = (match[2] ?? "").trim();

          if (cmd === "image") {
            if (!rest) {
              setText("");
              menus.setOpenPopover("imageGen");
              return;
            }
            payloadText = buildImageGenerationPrompt({
              prompt: rest,
              aspectRatio: "1:1",
              style: "auto",
              referenceRole: "edit",
              hasReferenceImages: attachments.some((a) => a.type === "image"),
              locale,
            });
          }

          if (cmd === "new" || cmd === "clear") {
            clearSessionDraft(session.id);
            await createSession(session.projectId, { reuseEmpty: false });
            showToast(t("clearedContext"), "info");
            return;
          }

          if (cmd === "rewind") {
            clearSessionDraft(session.id);
            useAppStore.getState().requestRewindModal();
            return;
          }

          if (cmd === "compact") {
            if (isRunning) {
              showToast(
                t("cannotCompactWhileRunning", { defaultValue: "Cannot compact while running." }),
                "info",
              );
              return;
            }
            clearSessionDraft(session.id);
            await compactSession(session.id, rest ? { focus: rest } : undefined);
            return;
          }

          const targetMode = SLASH_MODE_ALIAS_MAP[cmd];
          if (targetMode) {
            await updateSession({ id: session.id, mode: targetMode, customModeId: null });
            const modeLabel =
              targetMode === "plan"
                ? t("modePlan")
                : targetMode === "goal"
                  ? t("modeGoal")
                  : t("modeAgent");
            if (!rest) {
              clearSessionDraft(session.id);
              showToast(t("switchedMode", { mode: modeLabel }), "info");
              return;
            }
            // Fall through to send `rest` immediately in the new mode
            pushInputHistory(session.id, trimmed);
            const payloadAttachments = [...attachments];
            clearSessionDraft(session.id);
            menus.clearAtFileMatches();
            const optimisticId = !isRunning
              ? beginOptimisticSend(session.id, rest, payloadAttachments)
              : null;
            try {
              const res = await window.agyDesktop.agent.sendPrompt({
                sessionId: session.id,
                text: rest,
                attachments: payloadAttachments,
                steer: opts?.steer,
              });
              if (res.queued) {
                if (optimisticId) {
                  rollbackOptimisticSend(session.id, optimisticId, { keepRunning: true });
                }
                showToast(opts?.steer ? t("steerFallbackQueued") : t("promptQueued"), "info");
              }
              await refreshActiveTranscript();
            } catch (err) {
              if (optimisticId) rollbackOptimisticSend(session.id, optimisticId);
              setSessionDraft(session.id, { text: trimmed, attachments: payloadAttachments });
              showToast(err instanceof Error ? err.message : String(err), "error");
            }
            return;
          }
        }
      }

      const payloadAttachments = [...attachments];
      if (payloadText) pushInputHistory(session.id, payloadText);
      clearSessionDraft(session.id);
      setLargeTexts([]);
      setSessionChips([]);
      setHistoryCursor(null);
      menus.clearAtFileMatches();

      const optimisticId = !isRunning
        ? beginOptimisticSend(session.id, payloadText, payloadAttachments)
        : null;

      try {
        const res = await window.agyDesktop.agent.sendPrompt({
          sessionId: session.id,
          text: payloadText,
          attachments: payloadAttachments,
          steer: opts?.steer,
        });
        if (res.queued) {
          if (optimisticId) {
            rollbackOptimisticSend(session.id, optimisticId, { keepRunning: true });
          }
          showToast(opts?.steer ? t("steerFallbackQueued") : t("promptQueued"), "info");
        }
        await refreshActiveTranscript();
      } catch (err) {
        if (optimisticId) rollbackOptimisticSend(session.id, optimisticId);
        setSessionDraft(session.id, { text: payloadText, attachments: payloadAttachments });
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      sendingRef.current = false;
    }
  };

  const handleStop = async () => {
    await window.agyDesktop.agent.cancelTurn(session.id);
    showToast(t("cancellationRequested"), "info");
  };

  const handlePickAttachments = async () => {
    if (lockedByPendingPlan) return;
    const picked = await window.agyDesktop.agent.pickAttachments();
    if (picked.length > 0) {
      setAttachments((prev) => mergeUniqueAttachments(prev, picked));
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (lockedByPendingPlan) return;
    const items = Array.from(e.clipboardData.items);
    const imageItems = items.filter((item) => item.type.startsWith("image/"));
    const plain = e.clipboardData.getData("text/plain");
    const html = e.clipboardData.getData("text/html");
    const embeddedImages = extractEmbeddedClipboardImages(html);

    if (imageItems.length === 0 && embeddedImages.length === 0) {
      if (plain && plain.trim().length > 0) {
        recordClipboardEntry(plain);
        const pastedRefs = parseSessionContextRefs(plain).filter((r) => r.sessionId !== session.id);
        if (pastedRefs.length > 0) {
          e.preventDefault();
          const titles: string[] = [];
          const currentSessions = useAppStore.getState().sessions;
          for (const r of pastedRefs) {
            addSessionChip(r.sessionId, r.blockId);
            const matched = currentSessions.find((s) => s.id === r.sessionId);
            titles.push(matched?.title ?? r.sessionId.slice(0, 10));
          }
          // If the pasted text is a full clipboard handoff dump (`> agy-context://...`), absorb it into the live chip
          // so the composer stays clean while the backend auto-injects fresh budgeted context on send.
          const isClipboardHandoffDump =
            plain.trimStart().startsWith("> agy-context://v1/session/") ||
            stripSessionContextRefTokens(plain).length === 0;
          if (!isClipboardHandoffDump) {
            const remainder = stripSessionContextRefTokens(plain);
            if (remainder) {
              const el = textareaRef.current;
              const start = el?.selectionStart ?? text.length;
              const end = el?.selectionEnd ?? text.length;
              const { nextText, nextCursor } = insertTextAtCursor(text, remainder, start, end);
              setText(nextText);
              window.requestAnimationFrame(() => {
                textareaRef.current?.focus();
                textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
              });
            }
          }
          showToast(t("composerSessionRefPastedToast", { title: titles.join(", ") }), "info");
          return;
        }
        if (plain.length > 600) {
          e.preventDefault();
          setLargeTexts((prev) => [...prev, createLargeTextChip(plain)]);
        }
      }
      return;
    }

    e.preventDefault();

    // Preserve accompanying text when pasting mixed text + image clipboard content
    if (plain && plain.trim().length > 0) {
      recordClipboardEntry(plain);
      if (plain.length > 600) {
        setLargeTexts((prev) => [...prev, createLargeTextChip(plain)]);
      } else {
        const el = textareaRef.current;
        const start = el?.selectionStart ?? text.length;
        const end = el?.selectionEnd ?? text.length;
        const { nextText, nextCursor } = insertTextAtCursor(text, plain, start, end);
        setText(nextText);
        window.requestAnimationFrame(() => {
          textareaRef.current?.focus();
          textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
        });
      }
    }

    // Prefer HTML-embedded data images when present so multi-image messages restore all images
    if (embeddedImages.length > 0) {
      const results = await Promise.all(
        embeddedImages.map((img) =>
          window.agyDesktop.agent
            .savePastedImage({
              dataBase64: img.dataBase64,
              mimeType: img.mimeType,
            })
            .catch((err) => {
              showToast(err instanceof Error ? err.message : String(err), "error");
              return null;
            }),
        ),
      );
      const savedList = results.filter((item): item is AttachmentInput => item !== null);
      if (savedList.length > 0) {
        setAttachments((prev) => [...prev, ...savedList]);
      }
      return;
    }

    const imageFiles = imageItems
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (imageFiles.length === 0) return;

    const results = await Promise.all(
      imageFiles.map(async (file) => {
        const base64 = await readFileAsBase64(file);
        if (!base64) return null;
        try {
          return await window.agyDesktop.agent.savePastedImage({
            dataBase64: base64,
            mimeType: file.type || "image/png",
            name: file.name || undefined,
          });
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err), "error");
          return null;
        }
      }),
    );
    const savedList = results.filter((item): item is AttachmentInput => item !== null);
    if (savedList.length > 0) {
      setAttachments((prev) => [...prev, ...savedList]);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (lockedByPendingPlan) return;

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const paths: string[] = [];
    for (const f of files) {
      try {
        const p = window.agyDesktop.files.getPathForFile(f);
        if (p) paths.push(p);
      } catch {
        // ignore
      }
    }
    if (paths.length === 0) return;

    try {
      const inspected = await window.agyDesktop.agent.inspectDroppedFiles(paths);
      if (inspected.length > 0) {
        setAttachments((prev) => mergeUniqueAttachments(prev, inspected));
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Critical IME guard: never intercept Enter/Escape/Arrows during CJK composition
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;

    // 1 & 2. Slash command / @ mention popover keyboard navigation
    if (menus.handleSuggestionKeyDown(e)) return;

    // 3. History recall when draft is empty (or already browsing history)
    if (inputHistory.length > 0 && (text === "" || historyCursor !== null)) {
      if (e.key === "ArrowUp" && textareaRef.current?.selectionStart === 0) {
        e.preventDefault();
        const nextIdx =
          historyCursor === null ? inputHistory.length - 1 : Math.max(0, historyCursor - 1);
        setHistoryCursor(nextIdx);
        setText(inputHistory[nextIdx] ?? "");
        return;
      }
      if (e.key === "ArrowDown" && historyCursor !== null) {
        e.preventDefault();
        if (historyCursor >= inputHistory.length - 1) {
          setHistoryCursor(null);
          setText("");
        } else {
          const nextIdx = historyCursor + 1;
          setHistoryCursor(nextIdx);
          setText(inputHistory[nextIdx] ?? "");
        }
        return;
      }
    }

    // 4. Direct steer shortcut while a turn is active:
    //    - Alt+Enter (Option+Enter on macOS) always steers
    //    - Ctrl+Enter / Cmd+Enter steers in default Enter-to-send mode (reliable under Windows/CJK IMEs)
    //    - Shift+Ctrl+Enter / Shift+Cmd+Enter steers when Ctrl+Enter is configured as normal send
    if (e.key === "Enter" && isRunning) {
      const isAltSteer = e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey;
      const isCtrlSteer = enterToSend
        ? (e.ctrlKey || e.metaKey) && !e.altKey
        : (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey;
      if (isAltSteer || isCtrlSteer) {
        e.preventDefault();
        void handleSend({ steer: true });
        return;
      }
    }

    // 5. Enter-to-send preference
    if (e.key === "Enter") {
      if (enterToSend) {
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          void handleSend();
        }
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        void handleSend();
      }
    }
  };

  const handleSteerQueued = (itemId: string) => {
    if (steeringQueueId) return;
    setSteeringQueueId(itemId);
    void steerQueuedPrompt(session.id, itemId)
      .then((res) => {
        if (!res.ok && res.reason === "steer_unavailable") {
          showToast(t("steerFallbackQueued"), "info");
        }
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : String(err), "error");
      })
      .finally(() => {
        setSteeringQueueId((cur) => (cur === itemId ? null : cur));
      });
  };

  const handleSwitchBackend = async (b: AgentBackendStatus) => {
    if (isRunning) {
      showToast(t("backendChipRunningDisabled"), "error");
      return;
    }
    try {
      await switchSessionBackend(session.id, b.id);
      if (b.id !== "antigravity") {
        void refreshBackendModels(b.id).catch(() => {});
      }
      showToast(
        isBlankSession
          ? t("backendSwitchedBlankToast", { label: b.label })
          : t("backendSwitchedCarryContextToast", { label: b.label }),
        "info",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleCreateSessionWithOtherBackend = async () => {
    const nextBackend =
      modelState.availableBackends.find((b) => b.id !== modelState.effectiveBackendId) ??
      modelState.activeBackend;
    try {
      await createSession(session.projectId, {
        reuseEmpty: false,
        backendId: nextBackend?.id ?? modelState.effectiveBackendId,
      });
      showToast(
        t("backendNewSessionCreatedToast", {
          label: nextBackend?.label ?? modelState.effectiveBackendId,
        }),
        "info",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const activeCustomMode = session.customModeId
    ? (customModes.find((m) => m.id === session.customModeId) ?? null)
    : null;

  const modeLabel = activeCustomMode
    ? activeCustomMode.name
    : session.mode === "plan"
      ? t("modePlan")
      : session.mode === "goal"
        ? t("modeGoal")
        : t("modeAgent");

  const followUpSuggestions = useMemo(() => {
    if (!showFollowUpSuggestions || isRunning || lockedByPendingPlan || !lastAssistantText) {
      return [];
    }
    return extractFollowUpSuggestions(lastAssistantText);
  }, [showFollowUpSuggestions, isRunning, lockedByPendingPlan, lastAssistantText]);

  const permLabel =
    session.permissionMode === "accept-edits"
      ? t("permAcceptEdits")
      : session.permissionMode === "auto"
        ? t("permAuto")
        : session.permissionMode === "full-access"
          ? t("permFullAccess")
          : t("permAsk");

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Drag-and-drop file zone wrapping composer
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!lockedByPendingPlan) setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={(e) => void handleDrop(e)}
      style={{ maxWidth }}
      className="relative mx-auto w-full"
    >
      <ComposerQueueBar
        followUpSuggestions={followUpSuggestions}
        queuedPrompts={queuedPrompts}
        steeringQueueId={steeringQueueId}
        lockedByPendingPlan={lockedByPendingPlan}
        onSelectFollowUp={(suggestion) => void handleSend({ overrideText: suggestion })}
        onSteerQueued={handleSteerQueued}
        onRemoveQueued={(itemId) => void removeQueuedPrompt(session.id, itemId)}
      />

      <ComposerSuggestionPopover
        slashMatches={menus.slashMatches}
        activeSlashIndex={menus.activeSlashIndex}
        onHoverSlashIndex={menus.setSlashIndex}
        onSelectSlashMatch={(cmd) => menus.selectSlashMatch(cmd, true)}
        atMatches={menus.atMatches}
        activeFileIndex={menus.activeFileIndex}
        onHoverFileIndex={menus.setFileIndex}
        onSelectAtMatch={(entry) => menus.selectAtMatch(entry, true)}
      />

      {/* Floating Command Capsule */}
      <div
        data-running={isRunning ? "true" : "false"}
        className={`prism-composer relative rounded-2xl border bg-[var(--bg-surface)] px-3.5 pt-3 pb-2.5 shadow-sm transition-colors ${
          isDraggingOver
            ? "border-[var(--accent-neutral)] ring-2 ring-[var(--accent-neutral)]/20"
            : "border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] focus-within:ring-1 focus-within:ring-[var(--border-strong)]"
        } ${lockedByPendingPlan ? "opacity-60" : ""}`}
      >
        <PrismComposerMascots
          isRunning={isRunning}
          activeModelId={modelState.activeModel?.id ?? null}
          obscured={
            menus.openPopover !== null ||
            menus.slashMatches.length > 0 ||
            menus.atMatches.length > 0
          }
        />
        {isDraggingOver && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-[var(--ds-bg-popover)]/90 text-xs font-medium text-[var(--text-primary)] backdrop-blur-sm">
            {t("dropFilesHint")}
          </div>
        )}

        <ComposerChipsBar
          projectPath={projectPath}
          lockedByPendingPlan={lockedByPendingPlan}
          sessionChips={sessionChips}
          largeTexts={largeTexts}
          attachments={attachments}
          onJumpToSessionBlock={(sid, bid) => void jumpToSessionBlock(sid, bid)}
          onRemoveSessionChip={(key) =>
            setSessionChips((prev) => prev.filter((item) => item.key !== key))
          }
          onToggleLargeTextExpand={(id) =>
            setLargeTexts((prev) =>
              prev.map((c) => (c.id === id ? { ...c, expanded: !c.expanded } : c)),
            )
          }
          onConvertLargeTextToPlain={(chip) => {
            setText((prev) => (prev ? `${prev}\n${chip.text}` : chip.text));
            setLargeTexts((prev) => prev.filter((c) => c.id !== chip.id));
          }}
          onRemoveLargeText={(id) => setLargeTexts((prev) => prev.filter((c) => c.id !== id))}
          onRemoveAttachment={(path) =>
            setAttachments((prev) => prev.filter((item) => item.path !== path))
          }
        />

        {dictating && (
          <VoiceOverlay
            onInsert={(spoken) => {
              const el = textareaRef.current;
              const start = el?.selectionStart ?? text.length;
              const end = el?.selectionEnd ?? text.length;
              const { nextText, nextCursor } = insertTextAtCursor(text, spoken, start, end);
              setText(nextText);
              requestAnimationFrame(() => {
                textareaRef.current?.focus();
                textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
              });
            }}
            onClose={() => setDictatingRequested(false)}
          />
        )}

        <textarea
          ref={textareaRef}
          rows={3}
          disabled={lockedByPendingPlan}
          autoComplete="off"
          aria-label={lockedByPendingPlan ? t("askPlaceholderLocked") : t("askPlaceholder")}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setHistoryCursor(null);
            menus.resetSuggestionsOnInputChange();
          }}
          onCompositionStart={() => {
            wasEmptyBeforeCompRef.current = text.length === 0;
          }}
          onCompositionEnd={(e) => {
            if (wasEmptyBeforeCompRef.current && e.currentTarget.value === "、") {
              setText("/");
              menus.setSlashDismissed(false);
            }
          }}
          onPaste={(e) => void handlePaste(e)}
          onKeyDown={handleKeyDown}
          placeholder={
            lockedByPendingPlan
              ? t("askPlaceholderLocked")
              : activeBotName && !projectPath
                ? t("ltmBotComposerPlaceholder", { name: activeBotName })
                : t("askPlaceholder")
          }
          className="min-h-[68px] w-full resize-none overflow-y-auto bg-transparent text-[14px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:cursor-not-allowed"
        />

        {/* Control Bar (Custom Anchored Menus, zero native <select>) */}
        <ComposerToolbar
          session={session}
          isBotOnlySession={Boolean(activeBotName && !projectPath)}
          lockedByPendingPlan={lockedByPendingPlan}
          isRunning={isRunning}
          isBlankSession={isBlankSession}
          hasContent={hasContent}
          text={text}
          hasReferenceImages={attachments.some((a) => a.type === "image")}
          voiceEnabled={voiceEnabled}
          dictating={dictating}
          openPopover={menus.openPopover}
          setOpenPopover={menus.setOpenPopover}
          onClosePopover={menus.handleClosePopover}
          clipboardHistory={clipboardHistory}
          clipboardQuery={menus.clipboardQuery}
          filteredClipboard={menus.filteredClipboard}
          onClipboardQueryChange={menus.setClipboardQuery}
          onClearClipboardHistory={() => void updateConfig({ clipboardHistory: [] })}
          onInsertClipboardEntry={(entry) => {
            setText((prev) => (prev ? `${prev}\n${entry}` : entry));
            menus.setOpenPopover(null);
            textareaRef.current?.focus();
          }}
          onPickAttachments={() => void handlePickAttachments()}
          onToggleDictating={() => setDictatingRequested(!dictating)}
          onSubmitImageGenPrompt={(built) => void handleSend({ overrideText: built })}
          onFillImageGenPrompt={(built) => {
            setText(built);
            textareaRef.current?.focus();
          }}
          customModes={customModes}
          activeCustomMode={activeCustomMode}
          modeLabel={modeLabel}
          permLabel={permLabel}
          onSelectBuiltinMode={(mode: SessionMode) =>
            void updateSession({ id: session.id, mode, customModeId: null })
          }
          onSelectCustomMode={(cm: CustomMode) =>
            void updateSession({
              id: session.id,
              mode: "agent",
              customModeId: cm.id,
              ...(cm.permissionMode ? { permissionMode: cm.permissionMode } : {}),
            })
          }
          onSelectPermissionMode={(perm: PermissionMode) =>
            void updateSession({ id: session.id, permissionMode: perm })
          }
          backends={modelState.backends}
          enabledConfiguredProviders={modelState.enabledConfiguredProviders}
          availableBackends={modelState.availableBackends}
          activeBackend={modelState.activeBackend}
          effectiveBackendId={modelState.effectiveBackendId}
          showBackendChip={modelState.showBackendChip}
          isAgySessionBackend={modelState.isAgySessionBackend}
          effectiveSessionModelId={modelState.effectiveSessionModelId}
          selectableModels={modelState.selectableModels}
          activeModel={modelState.activeModel}
          defaultModelChipLabel={modelState.defaultModelChipLabel}
          isCustomOrch={modelState.isCustomOrch}
          isCloudOrch={modelState.isCloudOrch}
          thoughtLevels={modelState.thoughtLevels}
          activeThought={modelState.activeThought}
          effectiveOrchPair={modelState.effectiveOrchPair}
          orchestratorModels={modelState.orchestratorModels}
          sessionOrchOverride={modelState.sessionOrchOverride}
          resolvedBackendModelsMap={modelState.resolvedBackendModelsMap}
          backendLabels={modelState.backendLabels}
          compactPlannerBadge={modelState.compactPlannerBadge}
          onSwitchBackend={(b) => void handleSwitchBackend(b)}
          onCreateSessionWithOtherBackend={() => void handleCreateSessionWithOtherBackend()}
          onOpenBackendSettings={() => openSettings("models-auth")}
          onStop={() => void handleStop()}
          onSteerSend={() => void handleSend({ steer: true })}
          onSend={() => void handleSend()}
        />
      </div>
    </div>
  );
});
