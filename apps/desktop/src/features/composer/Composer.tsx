import type { AttachmentInput, PermissionMode, Session, SessionMode } from "@agy-desktop/shared";
import {
  ArrowUp,
  ChevronDown,
  ClipboardList,
  FileText,
  Folder,
  Mic,
  Minimize2,
  Paperclip,
  Search,
  Settings,
  Shield,
  Sparkles,
  Square,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { generateFollowUpSuggestions } from "../../lib/followUpSuggestions.ts";
import { insertTextAtCursor } from "../../lib/voiceState.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { VoiceOverlay } from "../voice/VoiceOverlay.tsx";

const CONTEXT_WINDOW_TOKENS = 200_000;

const BUILTIN_SLASH_COMMANDS: Array<{ name: string; description: string }> = [
  { name: "new", description: "Start a new session" },
  { name: "compact", description: "Compact context into a checkpoint (/compact)" },
  { name: "plan", description: "Switch to Plan mode (/plan [prompt])" },
  { name: "goal", description: "Switch to Goal mode (/goal [prompt])" },
  { name: "agent", description: "Switch to Agent mode (/agent [prompt])" },
  { name: "clear", description: "Start a fresh session context" },
];

type OpenPopover = null | "mode" | "perm" | "model" | "context" | "clipboard";

interface LargeTextChip {
  id: string;
  text: string;
  expanded: boolean;
}

export function Composer({
  session,
  projectPath,
  lockedByPendingPlan = false,
  maxWidth = 760,
}: {
  session: Session;
  projectPath: string | null;
  lockedByPendingPlan?: boolean;
  maxWidth?: number;
}) {
  const { t } = useTranslation();
  const config = useAppStore((s) => s.config);
  const models = useAppStore((s) => s.models);
  const availableCommands = useAppStore((s) => s.availableCommands);
  const skills = useAppStore((s) => s.skills);
  const subagents = useAppStore((s) => s.subagents);
  const customModes = useAppStore((s) => s.customModes);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const queuedPromptsBySession = useAppStore((s) => s.queuedPromptsBySession);
  const draftsBySession = useAppStore((s) => s.draftsBySession);
  const inputHistoryBySession = useAppStore((s) => s.inputHistoryBySession);
  const composerInsertText = useAppStore((s) => s.composerInsertText);

  const consumeComposerInsertText = useAppStore((s) => s.consumeComposerInsertText);
  const setSessionDraft = useAppStore((s) => s.setSessionDraft);
  const clearSessionDraft = useAppStore((s) => s.clearSessionDraft);
  const pushInputHistory = useAppStore((s) => s.pushInputHistory);
  const removeQueuedPrompt = useAppStore((s) => s.removeQueuedPrompt);
  const updateSession = useAppStore((s) => s.updateSession);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const recordClipboardEntry = useAppStore((s) => s.recordClipboardEntry);
  const createSession = useAppStore((s) => s.createSession);
  const openSettings = useAppStore((s) => s.openSettings);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const showToast = useAppStore((s) => s.showToast);
  const blocks = useAppStore((s) => s.blocks);
  const turns = useAppStore((s) => s.turns);
  const contextCheckpoints = useAppStore((s) => s.contextCheckpoints);
  const compactSession = useAppStore((s) => s.compactSession);
  const [showRemainingPct, setShowRemainingPct] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [largeTexts, setLargeTexts] = useState<LargeTextChip[]>([]);
  const [clipboardQuery, setClipboardQuery] = useState("");
  const [dictating, setDictating] = useState(false);

  const draft = draftsBySession[session.id] ?? { text: "", attachments: [] };
  const text = draft.text;
  const attachments = draft.attachments;
  const queuedPrompts = queuedPromptsBySession[session.id] ?? [];
  const inputHistory = inputHistoryBySession[session.id] ?? [];

  const [slashMatches, setSlashMatches] = useState<
    Array<{ name: string; description?: string; group: "commands" | "skills" }>
  >([]);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);

  const [atMatches, setAtMatches] = useState<
    Array<{
      value: string;
      label: string;
      description?: string;
      group: "subagents" | "folders" | "files";
    }>
  >([]);
  const [fileIndex, setFileIndex] = useState(0);
  const [fileDismissed, setFileDismissed] = useState(false);

  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelSearchInputRef = useRef<HTMLInputElement>(null);
  const wasEmptyBeforeCompRef = useRef(false);

  const isRunning = runningSessions[session.id] === true;
  const activeModel = models.find((m) => m.id === session.modelId) ?? models[0] ?? null;
  const thoughtLevels = activeModel?.thoughtLevels ?? [];
  const activeThought =
    thoughtLevels.find((l) => l.value === session.thoughtLevel) ?? thoughtLevels[0] ?? null;
  const hasContent = text.trim().length > 0 || attachments.length > 0 || largeTexts.length > 0;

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

  // Merge builtin commands with ACP discovered commands
  const mergedCommands = useMemo(() => {
    const map = new Map<string, { name: string; description?: string }>();
    for (const c of BUILTIN_SLASH_COMMANDS) map.set(c.name, c);
    for (const c of availableCommands) map.set(c.name, c);
    return [...map.values()];
  }, [availableCommands]);

  // Auto-resize textarea 1-7 lines
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || text.length < 0) return;
    el.style.height = "auto";
    const lineHeight = 22 * (config.fontScale || 1);
    const maxHeight = Math.round(lineHeight * 7 + 8);
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  }, [text, config.fontScale]);

  // Reset transient states when switching sessions
  useEffect(() => {
    if (session.id) {
      setOpenPopover(null);
      setHistoryCursor(null);
      setSlashDismissed(false);
      setFileDismissed(false);
      setLargeTexts([]);
      setClipboardQuery("");
    }
  }, [session.id]);

  useEffect(() => {
    if (openPopover === "model") {
      modelSearchInputRef.current?.focus();
    }
  }, [openPopover]);

  // Consume external text insertions (e.g., Insert @path from Work Panel)
  useEffect(() => {
    if (composerInsertText) {
      setText((prev) => (prev ? `${prev} ${composerInsertText}` : composerInsertText));
      consumeComposerInsertText();
      textareaRef.current?.focus();
    }
  }, [composerInsertText, consumeComposerInsertText, setText]);

  // Close custom popovers on outside click / Escape
  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest("[data-composer-popover]")) return;
      setOpenPopover(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setOpenPopover(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [openPopover]);

  // Detect `/` slash commands + enabled skills OR `@` subagents + workspace file mentions
  useEffect(() => {
    if (lockedByPendingPlan) {
      setSlashMatches([]);
      setAtMatches([]);
      return;
    }

    if (text.startsWith("/") && !text.includes(" ") && !slashDismissed) {
      const q = text.slice(1).toLowerCase();
      const cmdHits = mergedCommands
        .filter((c) => c.name.toLowerCase().includes(q))
        .slice(0, 6)
        .map((c) => ({ ...c, group: "commands" as const }));
      const skillHits = skills
        .filter(
          (sk) =>
            sk.enabled &&
            (`skill:${sk.name}`.toLowerCase().includes(q) ||
              sk.name.toLowerCase().includes(q) ||
              sk.description.toLowerCase().includes(q)),
        )
        .slice(0, 8)
        .map((sk) => ({
          name: `skill:${sk.name}`,
          description: sk.description,
          group: "skills" as const,
        }));
      setSlashMatches([...cmdHits, ...skillHits]);
      setSlashIndex(0);
      setAtMatches([]);
      return;
    }
    setSlashMatches([]);

    const atMatch = /@([^\s@]*)$/.exec(text);
    if (atMatch && !fileDismissed) {
      const query = (atMatch[1] ?? "").toLowerCase();
      const subHits = subagents
        .filter(
          (sub) =>
            sub.enabled &&
            (`agent:${sub.slug}`.toLowerCase().includes(query) ||
              sub.slug.toLowerCase().includes(query) ||
              sub.name.toLowerCase().includes(query)),
        )
        .slice(0, 6)
        .map((sub) => ({
          value: `agent:${sub.slug}`,
          label: `@agent:${sub.slug}`,
          description: sub.name,
          group: "subagents" as const,
        }));

      if (!projectPath) {
        setAtMatches(subHits);
        setFileIndex(0);
        return;
      }

      let active = true;
      void Promise.all([
        window.agyDesktop.files.searchDirs(projectPath, query, 6).catch(() => []),
        window.agyDesktop.files.searchNames(projectPath, query, 10).catch(() => []),
      ]).then(([dirs, files]) => {
        if (!active) return;
        const folderHits = dirs.map((relDir) => ({
          value: relDir,
          label: relDir,
          group: "folders" as const,
        }));
        const fileHits = files.map((relPath) => ({
          value: relPath,
          label: relPath,
          group: "files" as const,
        }));
        setAtMatches([...subHits, ...folderHits, ...fileHits]);
        setFileIndex(0);
      });
      return () => {
        active = false;
      };
    }
    setAtMatches([]);
  }, [
    text,
    mergedCommands,
    skills,
    subagents,
    projectPath,
    slashDismissed,
    fileDismissed,
    lockedByPendingPlan,
  ]);

  const handleSend = async (opts?: { steer?: boolean; overrideText?: string }) => {
    if (lockedByPendingPlan) return;
    const mergedParts: string[] = [];
    const baseText = (opts?.overrideText ?? text).trim();
    if (baseText) mergedParts.push(baseText);
    if (!opts?.overrideText && largeTexts.length > 0) {
      for (const chip of largeTexts) {
        if (chip.text.trim()) mergedParts.push(chip.text.trim());
      }
    }
    const trimmed = mergedParts.join("\n\n");
    if (!trimmed && attachments.length === 0) return;

    // Built-in slash command handling (supporting aliases & inline prompt arguments)
    if (trimmed.startsWith("/")) {
      const match = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
      if (match) {
        const cmd = (match[1] ?? "").toLowerCase();
        const rest = (match[2] ?? "").trim();

        if (cmd === "new" || cmd === "clear") {
          clearSessionDraft(session.id);
          await createSession(session.projectId, { reuseEmpty: false });
          showToast(t("clearedContext"), "info");
          return;
        }

        if (cmd === "compact") {
          clearSessionDraft(session.id);
          setCompacting(true);
          try {
            await compactSession(session.id);
          } finally {
            setCompacting(false);
          }
          return;
        }

        const modeMap: Record<string, SessionMode> = {
          plan: "plan",
          "plan-mode": "plan",
          goal: "goal",
          "goal-mode": "goal",
          agent: "agent",
          "agent-mode": "agent",
        };
        const targetMode = modeMap[cmd];
        if (targetMode) {
          await updateSession({ id: session.id, mode: targetMode });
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
          setSlashMatches([]);
          setAtMatches([]);
          try {
            const res = await window.agyDesktop.agent.sendPrompt({
              sessionId: session.id,
              text: rest,
              attachments: payloadAttachments,
              steer: opts?.steer,
            });
            if (res.queued) showToast(t("promptQueued"), "info");
            await refreshActiveTranscript();
          } catch (err) {
            showToast(err instanceof Error ? err.message : String(err), "error");
          }
          return;
        }
      }
    }

    const payloadText = trimmed;
    const payloadAttachments = [...attachments];
    if (payloadText) pushInputHistory(session.id, payloadText);
    clearSessionDraft(session.id);
    setLargeTexts([]);
    setHistoryCursor(null);
    setSlashMatches([]);
    setAtMatches([]);

    try {
      const res = await window.agyDesktop.agent.sendPrompt({
        sessionId: session.id,
        text: payloadText,
        attachments: payloadAttachments,
        steer: opts?.steer,
      });
      if (res.queued) {
        showToast(t("promptQueued"), "info");
      }
      await refreshActiveTranscript();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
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
      setAttachments((prev) => {
        const seen = new Set(prev.map((a) => a.path));
        return [...prev, ...picked.filter((a) => !seen.has(a.path))];
      });
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (lockedByPendingPlan) return;
    const items = Array.from(e.clipboardData.items);
    const imageItems = items.filter((item) => item.type.startsWith("image/"));
    if (imageItems.length === 0) {
      const plain = e.clipboardData.getData("text/plain");
      if (plain && plain.trim().length > 0) {
        recordClipboardEntry(plain);
        if (plain.length > 600) {
          e.preventDefault();
          setLargeTexts((prev) => [
            ...prev,
            {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              text: plain,
              expanded: false,
            },
          ]);
        }
      }
      return;
    }

    e.preventDefault();
    for (const item of imageItems) {
      const file = item.getAsFile();
      if (!file) continue;
      const base64 = await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === "string" ? reader.result : "";
          const idx = result.indexOf(",");
          resolve(idx >= 0 ? result.slice(idx + 1) : null);
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
      if (!base64) continue;
      try {
        const saved = await window.agyDesktop.agent.savePastedImage({
          dataBase64: base64,
          mimeType: file.type || "image/png",
          name: file.name || undefined,
        });
        setAttachments((prev) => [...prev, saved]);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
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
        setAttachments((prev) => {
          const seen = new Set(prev.map((a) => a.path));
          return [...prev, ...inspected.filter((a) => !seen.has(a.path))];
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Critical IME guard: never intercept Enter/Escape/Arrows during CJK composition
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;

    // 1. Slash command popover keyboard navigation
    if (slashMatches.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashIndex((i) => (i + 1) % slashMatches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const picked = slashMatches[slashIndex];
        if (picked) {
          setText(`/${picked.name} `);
          setSlashMatches([]);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSlashDismissed(true);
        setSlashMatches([]);
        return;
      }
    }

    // 2. @ subagent & file mention popover keyboard navigation
    if (atMatches.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setFileIndex((i) => (i + 1) % atMatches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setFileIndex((i) => (i - 1 + atMatches.length) % atMatches.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const picked = atMatches[fileIndex];
        if (picked) {
          setText((prev) => prev.replace(/@([^\s@]*)$/, `@${picked.value} `));
          setAtMatches([]);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setFileDismissed(true);
        setAtMatches([]);
        return;
      }
    }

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

    // 4. Alt+Enter (Option+Enter on macOS) steers active turn
    if (e.key === "Enter" && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      void handleSend({ steer: true });
      return;
    }

    // 5. Enter-to-send preference
    if (e.key === "Enter") {
      if (config.enterToSend) {
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          void handleSend();
        }
      } else if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        void handleSend();
      }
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
    if (!config.showFollowUpSuggestions || isRunning || lockedByPendingPlan) return [];
    let lastAssistant = "";
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const b = blocks[i];
      if (b && b.role === "assistant" && b.kind === "text" && typeof b.payload.text === "string") {
        lastAssistant = b.payload.text;
        break;
      }
    }
    return generateFollowUpSuggestions(lastAssistant, session.mode, config.locale);
  }, [
    config.showFollowUpSuggestions,
    config.locale,
    isRunning,
    lockedByPendingPlan,
    blocks,
    session.mode,
  ]);

  const filteredClipboard = useMemo(() => {
    const q = clipboardQuery.trim().toLowerCase();
    const list = config.clipboardHistory ?? [];
    if (!q) return list;
    return list.filter((item) => item.toLowerCase().includes(q));
  }, [config.clipboardHistory, clipboardQuery]);

  const permLabel =
    session.permissionMode === "accept-edits"
      ? t("permAcceptEdits")
      : session.permissionMode === "auto"
        ? t("permAuto")
        : session.permissionMode === "full-access"
          ? t("permFullAccess")
          : t("permAsk");

  const filteredModels = models.filter((m) => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return true;
    return m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q);
  });

  const contextStats = useMemo(() => {
    let startIdx = 0;
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (blocks[i]?.kind === "compaction") {
        startIdx = i;
        break;
      }
    }
    let charCount = 0;
    for (let i = startIdx; i < blocks.length; i += 1) {
      const b = blocks[i];
      if (!b) continue;
      const p = b.payload as Record<string, unknown>;
      if (typeof p.text === "string") charCount += p.text.length;
      if (typeof p.summary === "string") charCount += p.summary.length;
      if (typeof p.output === "string") charCount += Math.min(400, p.output.length);
    }
    const estTokens = Math.max(0, Math.ceil(charCount / 3.2));
    const usedRatio = Math.min(1, estTokens / CONTEXT_WINDOW_TOKENS);
    const usedPct = Math.round(usedRatio * 100);
    const remainPct = Math.max(0, 100 - usedPct);

    let totalIn = 0;
    let totalOut = 0;
    let totalThink = 0;
    let totalDurationMs = 0;
    for (const tr of turns) {
      totalIn += tr.inputTokens;
      totalOut += tr.outputTokens;
      totalThink += tr.thinkingTokens;
      if (tr.endedAt && tr.endedAt > tr.startedAt) {
        totalDurationMs += tr.endedAt - tr.startedAt;
      }
    }
    return {
      estTokens,
      usedRatio,
      usedPct,
      remainPct,
      totalIn,
      totalOut,
      totalThink,
      totalDurationMs,
      latestCheckpoint: contextCheckpoints[0] ?? null,
    };
  }, [blocks, turns, contextCheckpoints]);

  const ringRadius = 7;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - contextStats.usedRatio);
  const ringStrokeClass =
    contextStats.usedPct >= 80
      ? "stroke-[var(--status-error)]"
      : contextStats.usedPct >= 55
        ? "stroke-[var(--status-warning)]"
        : "stroke-[var(--status-success)]";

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
      {/* Smart Follow-up Suggestions */}
      {followUpSuggestions.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
            {t("followUpLabel")}:
          </span>
          {followUpSuggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => void handleSend({ overrideText: suggestion })}
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--ds-tile-hover)] hover:text-[var(--text-primary)]"
            >
              {suggestion}
            </button>
          ))}
        </div>
      )}
      {/* Queued Prompts Bar */}
      {queuedPrompts.length > 0 && (
        <div className="mb-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-2 text-xs">
          <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
            <span>{t("queuedPromptsTitle", { count: queuedPrompts.length })}</span>
            <span className="text-[10.5px] text-[var(--text-muted)]">{t("steerHint")}</span>
          </div>
          <div className="flex flex-col gap-1">
            {queuedPrompts.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                  {item.text || `[${item.attachments.length} attachment(s)]`}
                </span>
                <button
                  type="button"
                  title={t("removeFromQueue")}
                  onClick={() => void removeQueuedPrompt(session.id, item.id)}
                  className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Slash Command & Skills Popover */}
      {slashMatches.length > 0 && (
        <div className="absolute bottom-full left-0 z-30 mb-2 max-h-72 w-80 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
          {(["commands", "skills"] as const).map((groupKey) => {
            const items = slashMatches
              .map((cmd, idx) => ({ cmd, idx }))
              .filter((entry) => entry.cmd.group === groupKey);
            if (items.length === 0) return null;
            return (
              <div key={groupKey} className="mb-1 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  {groupKey === "commands" ? t("paletteCommands") : t("skillSlashGroup")}
                </div>
                {items.map(({ cmd, idx }) => (
                  <button
                    key={cmd.name}
                    type="button"
                    onMouseEnter={() => setSlashIndex(idx)}
                    onClick={() => {
                      setText(`/${cmd.name} `);
                      setSlashMatches([]);
                      textareaRef.current?.focus();
                    }}
                    className={`flex w-full flex-col items-start rounded-lg px-3 py-1.5 text-left text-xs ${
                      idx === slashIndex ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="font-mono font-medium text-[var(--text-primary)]">
                      /{cmd.name}
                    </span>
                    {cmd.description && (
                      <span className="line-clamp-1 text-[11px] text-[var(--text-muted)]">
                        {cmd.description}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* @ Subagent, Folder & File Mention Popover */}
      {atMatches.length > 0 && (
        <div className="absolute bottom-full left-0 z-30 mb-2 max-h-64 w-96 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
          {(["subagents", "folders", "files"] as const).map((groupKey) => {
            const items = atMatches
              .map((entry, idx) => ({ entry, idx }))
              .filter((x) => x.entry.group === groupKey);
            if (items.length === 0) return null;
            return (
              <div key={groupKey} className="mb-1 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  {groupKey === "subagents"
                    ? t("subagentAtGroup")
                    : groupKey === "folders"
                      ? t("atFoldersGroup")
                      : t("files")}
                </div>
                {items.map(({ entry, idx }) => (
                  <button
                    key={`${entry.group}:${entry.value}`}
                    type="button"
                    onMouseEnter={() => setFileIndex(idx)}
                    onClick={() => {
                      setText((prev) => prev.replace(/@([^\s@]*)$/, `@${entry.value} `));
                      setAtMatches([]);
                      textareaRef.current?.focus();
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-[var(--text-primary)] ${
                      idx === fileIndex ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate font-mono">
                      {groupKey === "folders" && <Folder className="h-3 w-3 shrink-0 opacity-70" />}
                      <span className="truncate">{entry.label}</span>
                    </span>
                    {entry.description && (
                      <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                        {entry.description}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* Floating Capsule */}
      <div
        className={`relative rounded-2xl border bg-[var(--ds-bg-composer)] px-3.5 pt-3 pb-2.5 shadow-[var(--ds-shadow-composer)] transition-colors ${
          isDraggingOver
            ? "border-[var(--accent-neutral)] ring-2 ring-[var(--accent-neutral)]/20"
            : "border-[var(--border-strong)]"
        } ${lockedByPendingPlan ? "opacity-60" : ""}`}
      >
        {isDraggingOver && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-[var(--ds-bg-popover)]/90 text-xs font-medium text-[var(--text-primary)]">
            {t("dropFilesHint")}
          </div>
        )}

        {/* LargeTextPreview Chips (>600 char pastes) */}
        {largeTexts.length > 0 && (
          <div className="mb-2 flex flex-col gap-1.5">
            {largeTexts.map((chip) => {
              const linesCount = chip.text.split(/\r?\n/).length;
              return (
                <div
                  key={chip.id}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                      <FileText className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                      <span>
                        {t("largeTextChipLabel", { chars: chip.text.length, lines: linesCount })}
                      </span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setLargeTexts((prev) =>
                            prev.map((c) =>
                              c.id === chip.id ? { ...c, expanded: !c.expanded } : c,
                            ),
                          )
                        }
                        className="rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {chip.expanded ? t("largeTextCollapse") : t("largeTextExpand")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setText((prev) => (prev ? `${prev}\n${chip.text}` : chip.text));
                          setLargeTexts((prev) => prev.filter((c) => c.id !== chip.id));
                        }}
                        className="rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {t("largeTextToPlain")}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setLargeTexts((prev) => prev.filter((c) => c.id !== chip.id))
                        }
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--status-error)]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  {chip.expanded && (
                    <pre className="selectable-content mt-1.5 max-h-36 overflow-auto rounded bg-[var(--bg-sidebar)] p-2 font-mono text-[11px] whitespace-pre-wrap text-[var(--text-secondary)]">
                      {chip.text}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Attachments Chips */}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((att) => (
              <span
                key={att.path}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
              >
                <span className="max-w-[160px] truncate">{att.name}</span>
                {!lockedByPendingPlan && (
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((item) => item.path !== att.path))
                    }
                    className="hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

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
            onClose={() => setDictating(false)}
          />
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          disabled={lockedByPendingPlan}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setHistoryCursor(null);
            setSlashDismissed(false);
            setFileDismissed(false);
          }}
          onCompositionStart={() => {
            wasEmptyBeforeCompRef.current = text.length === 0;
          }}
          onCompositionEnd={(e) => {
            if (wasEmptyBeforeCompRef.current && e.currentTarget.value === "、") {
              setText("/");
              setSlashDismissed(false);
            }
          }}
          onPaste={(e) => void handlePaste(e)}
          onKeyDown={handleKeyDown}
          placeholder={lockedByPendingPlan ? t("askPlaceholderLocked") : t("askPlaceholder")}
          className="w-full resize-none overflow-y-auto bg-transparent text-[14px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:cursor-not-allowed"
        />

        {/* Control Bar (Custom Anchored Menus, zero native <select>) */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={lockedByPendingPlan}
              onClick={() => void handlePickAttachments()}
              title={t("attachFiles")}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <Paperclip className="h-3.5 w-3.5" />
            </button>

            {config.voice?.enabled && (
              <button
                type="button"
                disabled={lockedByPendingPlan}
                onClick={() => setDictating((v) => !v)}
                title={dictating ? t("voiceMicStop") : t("voiceMicStart")}
                aria-label={dictating ? t("voiceMicStop") : t("voiceMicStart")}
                className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors disabled:opacity-40 ${
                  dictating
                    ? "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Clipboard History Popover */}
            <div className="relative" data-composer-popover>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                onClick={() => {
                  setClipboardQuery("");
                  setOpenPopover(openPopover === "clipboard" ? null : "clipboard");
                }}
                title={t("clipboardHistoryTitle", {
                  count: (config.clipboardHistory ?? []).length,
                })}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <ClipboardList className="h-3.5 w-3.5" />
              </button>
              {openPopover === "clipboard" && (
                <div
                  role="dialog"
                  className="absolute bottom-full left-0 z-40 mb-2 w-80 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2 text-[11px]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {t("clipboardHistoryTitle", {
                        count: (config.clipboardHistory ?? []).length,
                      })}
                    </span>
                    {(config.clipboardHistory ?? []).length > 0 && (
                      <button
                        type="button"
                        onClick={() => void updateConfig({ clipboardHistory: [] })}
                        className="text-[10.5px] text-[var(--text-muted)] hover:text-[var(--status-error)]"
                      >
                        {t("clipboardHistoryClear")}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-1.5">
                    <Search className="h-3 w-3 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={clipboardQuery}
                      onChange={(e) => setClipboardQuery(e.target.value)}
                      placeholder={t("clipboardHistorySearch")}
                      className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                    />
                  </div>
                  <div className="max-h-56 overflow-y-auto p-1">
                    {filteredClipboard.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                        {t("clipboardHistoryEmpty")}
                      </div>
                    ) : (
                      filteredClipboard.map((entry) => (
                        <button
                          key={entry}
                          type="button"
                          onClick={() => {
                            setText((prev) => (prev ? `${prev}\n${entry}` : entry));
                            setOpenPopover(null);
                            textareaRef.current?.focus();
                          }}
                          className="mb-0.5 line-clamp-2 w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {entry}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Mode Chip (Built-in + Custom Modes) */}
            <div className="relative" data-composer-popover>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                onClick={() => setOpenPopover(openPopover === "mode" ? null : "mode")}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40"
              >
                <span>{modeLabel}</span>
                <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
              </button>
              {openPopover === "mode" && (
                <div
                  role="menu"
                  className="absolute bottom-full left-0 z-40 mb-2 max-h-80 w-64 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  {(
                    [
                      ["agent", "modeAgent", "modeAgentDesc"],
                      ["plan", "modePlan", "modePlanDesc"],
                      ["goal", "modeGoal", "modeGoalDesc"],
                    ] as Array<[SessionMode, string, string]>
                  ).map(([mode, titleKey, descKey]) => (
                    <button
                      key={mode}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenPopover(null);
                        void updateSession({ id: session.id, mode, customModeId: null });
                      }}
                      className={`flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left transition-colors ${
                        !session.customModeId && session.mode === mode
                          ? "bg-[var(--bg-active)]"
                          : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className="text-xs font-medium text-[var(--text-primary)]">
                        {t(titleKey)}
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)]">{t(descKey)}</span>
                    </button>
                  ))}
                  {customModes.length > 0 && (
                    <>
                      <div className="my-1 h-px bg-[var(--border-subtle)]" />
                      <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                        {t("modesCustomGroup")}
                      </div>
                      {customModes.map((cm) => (
                        <button
                          key={cm.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenPopover(null);
                            void updateSession({
                              id: session.id,
                              mode: "agent",
                              customModeId: cm.id,
                              ...(cm.permissionMode ? { permissionMode: cm.permissionMode } : {}),
                            });
                          }}
                          className={`flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                            session.customModeId === cm.id
                              ? "bg-[var(--bg-active)]"
                              : "hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          <span className="text-xs font-medium text-[var(--text-primary)]">
                            {cm.name}
                          </span>
                          {cm.description && (
                            <span className="line-clamp-1 text-[11px] text-[var(--text-secondary)]">
                              {cm.description}
                            </span>
                          )}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Fast Mode Pill */}
            <button
              type="button"
              disabled={lockedByPendingPlan}
              title={t("fastModeTooltip")}
              onClick={() => void updateSession({ id: session.id, fastMode: !session.fastMode })}
              className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors disabled:opacity-40 ${
                session.fastMode
                  ? "border-[var(--status-warning)]/60 bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                  : "border-[var(--border-subtle)] bg-[var(--ds-tile)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Zap className="h-3 w-3" />
              <span>{t("fastModeLabel")}</span>
            </button>

            {/* Permission Chip */}
            <div className="relative" data-composer-popover>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                title={session.mode === "goal" ? t("permGoalHint") : undefined}
                onClick={() => setOpenPopover(openPopover === "perm" ? null : "perm")}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <Shield className="h-3 w-3 opacity-75" />
                <span>{permLabel}</span>
                <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
              </button>
              {openPopover === "perm" && (
                <div
                  role="menu"
                  className="absolute bottom-full left-0 z-40 mb-2 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  {session.mode === "goal" && (
                    <div className="mb-1 rounded-lg bg-[var(--status-warning)]/10 px-2.5 py-1.5 text-[10.5px] text-[var(--status-warning)]">
                      {t("permGoalHint")}
                    </div>
                  )}
                  {(
                    [
                      ["ask", "permAsk"],
                      ["accept-edits", "permAcceptEdits"],
                      ["auto", "permAuto"],
                      ["full-access", "permFullAccess"],
                    ] as Array<[PermissionMode, string]>
                  ).map(([perm, labelKey]) => (
                    <button
                      key={perm}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenPopover(null);
                        void updateSession({ id: session.id, permissionMode: perm });
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                        session.permissionMode === perm
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span>{t(labelKey)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Context Usage Ring & Inspector Popover */}
            <div className="relative" data-composer-popover>
              <button
                type="button"
                onClick={() => setOpenPopover(openPopover === "context" ? null : "context")}
                title={t("contextInspectorTitle")}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <svg className="h-4 w-4 -rotate-90" viewBox="0 0 18 18" aria-hidden="true">
                  <circle
                    cx="9"
                    cy="9"
                    r={ringRadius}
                    fill="none"
                    strokeWidth="2"
                    className="stroke-[var(--border-strong)]"
                  />
                  <circle
                    cx="9"
                    cy="9"
                    r={ringRadius}
                    fill="none"
                    strokeWidth="2"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                    strokeLinecap="round"
                    className={ringStrokeClass}
                  />
                </svg>
                <span className="font-mono">
                  {showRemainingPct ? `${contextStats.remainPct}%` : `${contextStats.usedPct}%`}
                </span>
              </button>

              {openPopover === "context" && (
                <div
                  role="dialog"
                  className="absolute right-0 bottom-full z-40 mb-2 w-72 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-3 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {t("contextInspectorTitle")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowRemainingPct((v) => !v)}
                      className="rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {showRemainingPct
                        ? t("contextRemainPct", { pct: contextStats.remainPct })
                        : t("contextUsedPct", { pct: contextStats.usedPct })}
                    </button>
                  </div>

                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                      <span>{t("contextWindowEst")}</span>
                      <span className="font-mono">
                        ~{contextStats.estTokens.toLocaleString()} /{" "}
                        {CONTEXT_WINDOW_TOKENS.toLocaleString()}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                      <div
                        style={{ width: `${Math.min(100, contextStats.usedPct)}%` }}
                        className={`h-full rounded-full transition-all ${
                          contextStats.usedPct >= 80
                            ? "bg-[var(--status-error)]"
                            : contextStats.usedPct >= 55
                              ? "bg-[var(--status-warning)]"
                              : "bg-[var(--status-success)]"
                        }`}
                      />
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[11px]">
                    <div className="mb-1 font-medium text-[var(--text-secondary)]">
                      {t("contextTurnsSummary")} ({turns.length})
                    </div>
                    <div className="grid grid-cols-2 gap-1 font-mono text-[10.5px] text-[var(--text-muted)]">
                      <span>
                        {t("contextTokensIn")}: {contextStats.totalIn.toLocaleString()}
                      </span>
                      <span>
                        {t("contextTokensOut")}: {contextStats.totalOut.toLocaleString()}
                      </span>
                      <span>
                        {t("contextTokensThink")}: {contextStats.totalThink.toLocaleString()}
                      </span>
                      <span>
                        {t("contextDuration")}:{" "}
                        {contextStats.totalDurationMs > 0
                          ? `${(contextStats.totalDurationMs / 1000).toFixed(1)}s`
                          : "—"}
                      </span>
                    </div>
                  </div>

                  <div className="mt-2.5 text-[11px] text-[var(--text-secondary)]">
                    <div className="font-medium">{t("contextLatestCheckpoint")}</div>
                    {contextStats.latestCheckpoint ? (
                      <div className="mt-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                        {new Date(contextStats.latestCheckpoint.createdAt).toLocaleTimeString()} ·{" "}
                        {contextStats.latestCheckpoint.estimatedTokensBefore} →{" "}
                        {contextStats.latestCheckpoint.estimatedTokensAfter} tok
                      </div>
                    ) : (
                      <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                        {t("contextNoCheckpoint")}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isRunning || compacting || blocks.length === 0}
                    onClick={async () => {
                      setCompacting(true);
                      try {
                        await compactSession(session.id);
                        setOpenPopover(null);
                      } finally {
                        setCompacting(false);
                      }
                    }}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                  >
                    <Minimize2 className="h-3.5 w-3.5" />
                    <span>{t("compactBtn")}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Combined Model × Reasoning Chip */}
            <div className="relative" data-composer-popover>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                onClick={() => {
                  setModelSearch("");
                  setOpenPopover(openPopover === "model" ? null : "model");
                }}
                className="inline-flex h-7 max-w-[220px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40"
              >
                <Sparkles className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate">{activeModel?.name ?? t("defaultModelLabel")}</span>
                {activeThought && (
                  <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1 text-[10px] text-[var(--text-secondary)]">
                    {activeThought.label}
                  </span>
                )}
                <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
              </button>

              {openPopover === "model" && (
                <div
                  role="menu"
                  className="absolute right-0 bottom-full z-40 mb-2 w-72 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  {models.length > 4 && (
                    <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
                      <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      <input
                        ref={modelSearchInputRef}
                        type="text"
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder={t("searchModels")}
                        className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                      />
                    </div>
                  )}

                  <div className="max-h-52 overflow-y-auto p-1">
                    {filteredModels.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-[var(--text-muted)]">
                        {models.length === 0 ? t("defaultModelLabel") : t("noResults")}
                      </div>
                    ) : (
                      filteredModels.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            void updateSession({ id: session.id, modelId: m.id });
                          }}
                          className={`flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left text-xs ${
                            (session.modelId ?? activeModel?.id) === m.id
                              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <span className="truncate">{m.name}</span>
                          {m.description && (
                            <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                              {m.description}
                            </span>
                          )}
                        </button>
                      ))
                    )}
                  </div>

                  {thoughtLevels.length > 0 && (
                    <div className="border-t border-[var(--border-subtle)] px-2.5 py-2">
                      <div className="mb-1.5 text-[10.5px] font-medium text-[var(--text-muted)]">
                        {t("reasoningLevel")}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {thoughtLevels.map((lvl) => (
                          <button
                            key={lvl.value}
                            type="button"
                            onClick={() => {
                              void updateSession({ id: session.id, thoughtLevel: lvl.value });
                            }}
                            className={`rounded-md border px-2 py-0.5 text-[11px] ${
                              (session.thoughtLevel ?? thoughtLevels[0]?.value) === lvl.value
                                ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                            }`}
                          >
                            {lvl.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="border-t border-[var(--border-subtle)] p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPopover(null);
                        openSettings("models-auth");
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      <span>{t("manageModelsInSettings")}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Stop / Send primary action logic */}
            {isRunning && !hasContent ? (
              <button
                type="button"
                onClick={() => void handleStop()}
                title={t("stop")}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--status-error)]/15 px-2.5 text-xs font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/25"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>{t("stop")}</span>
              </button>
            ) : (
              <>
                {isRunning && (
                  <button
                    type="button"
                    onClick={() => void handleStop()}
                    title={t("stop")}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--status-error)]/40 text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={lockedByPendingPlan || !hasContent}
                  title={isRunning ? `${t("queueSend")} (${t("steerHint")})` : t("send")}
                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-neutral)] text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-30"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
