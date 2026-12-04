import {
  type AttachmentInput,
  buildSelectableModelCatalog,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  filterVisibleProviderModels,
  formatAgyEffortLabel,
  formatSessionContextUri,
  getSupportedEffortsForModel,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  isConfiguredProviderInstance,
  isCustomOrchestratorModel,
  type ModelOption,
  type PermissionMode,
  parseSessionContextRefs,
  type QueuedPromptItem,
  resolveBackendModelCatalog,
  resolveEffectiveOrchestratorPair,
  type Session,
  type SessionMode,
  stripSessionContextRefTokens,
} from "@agy-desktop/shared";
import {
  ArrowUp,
  ChevronDown,
  ClipboardList,
  Cpu,
  FileText,
  Folder,
  Link2,
  MessageSquare,
  Mic,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Square,
  Star,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { extractFollowUpSuggestions } from "../../lib/followUpSuggestions.ts";
import { buildImageGenerationPrompt } from "../../lib/imageControlUtils.ts";
import { extractEmbeddedClipboardImages } from "../../lib/richClipboard.ts";
import { insertTextAtCursor } from "../../lib/voiceState.ts";
import { type SessionDraft, useAppStore } from "../../stores/appStore.ts";
import { FileAttachmentCard } from "../chat/FileAttachmentCard.tsx";
import { ImageAttachmentThumb } from "../chat/ImageAttachmentThumb.tsx";
import { PrismComposerMascots } from "../prism/PrismMascot.tsx";
import { VoiceOverlay } from "../voice/VoiceOverlay.tsx";
import { ContextUsagePopover } from "./ContextUsagePopover.tsx";
import { ImageGenPopover } from "./ImageGenPopover.tsx";
import { PromptCachePill } from "./PromptCachePill.tsx";
import {
  getProviderAccentCssVar,
  getProviderShortBadge,
} from "../settings/providers/providerPresets.ts";

const BUILTIN_SLASH_COMMANDS: Array<{ name: string; description: string }> = [
  { name: "new", description: "Start a new session" },
  { name: "compact", description: "Compact context into a checkpoint (/compact)" },
  {
    name: "rewind",
    description: "Rewind chat and/or workspace files to a previous turn (/rewind)",
  },
  { name: "image", description: "Generate or edit an image with aspect ratio & style controls" },
  { name: "plan", description: "Switch to Plan mode (/plan [prompt])" },
  { name: "goal", description: "Switch to Goal mode (/goal [prompt])" },
  { name: "agent", description: "Switch to Agent mode (/agent [prompt])" },
  { name: "clear", description: "Start a fresh session context" },
];

type OpenPopover =
  | null
  | "mode"
  | "perm"
  | "model"
  | "context"
  | "clipboard"
  | "imageGen"
  | "backend";

interface LargeTextChip {
  id: string;
  text: string;
  expanded: boolean;
}

interface SessionContextChip {
  key: string;
  sessionId: string;
  blockId?: string;
  title: string;
  uri: string;
}

const EMPTY_DRAFT: SessionDraft = { text: "", attachments: [] };
const EMPTY_QUEUED_PROMPTS: QueuedPromptItem[] = [];
const EMPTY_INPUT_HISTORY: string[] = [];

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
  const backendModels = useAppStore((s) => s.backendModels);
  const backends = useAppStore((s) => s.backends);
  const sessions = useAppStore((s) => s.sessions);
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
  const blocks = useAppStore((s) => s.blocks);
  const compactSession = useAppStore((s) => s.compactSession);
  const isCompacting = useAppStore((s) => s.compactingSessions[session.id] === true);

  const effectiveBackendId = session.backendId ?? config.defaultBackendId ?? "antigravity";
  const persistedBackendIds = useMemo(
    () => new Set((config.agentBackends ?? []).map((b) => b.id)),
    [config.agentBackends],
  );
  const enabledConfiguredProviders = useMemo(
    () =>
      backends.filter(
        (b) => isConfiguredProviderInstance(b, persistedBackendIds) && b.enabled,
      ),
    [backends, persistedBackendIds],
  );
  const availableBackends = useMemo(
    () => enabledConfiguredProviders.filter((b) => b.available),
    [enabledConfiguredProviders],
  );
  const activeBackend = useMemo(
    () => backends.find((b) => b.id === effectiveBackendId) ?? null,
    [backends, effectiveBackendId],
  );
  const showBackendChip = effectiveBackendId !== "antigravity" || availableBackends.length > 1;
  const toggleFavoriteBackendModel = useAppStore((s) => s.toggleFavoriteBackendModel);
  const [pickerProviderTab, setPickerProviderTab] = useState<string>(effectiveBackendId);
  const isBlankSession = blocks.length === 0 && !isRunning;
  const [largeTexts, setLargeTexts] = useState<LargeTextChip[]>([]);
  const [sessionChips, setSessionChips] = useState<SessionContextChip[]>([]);
  const [clipboardQuery, setClipboardQuery] = useState("");
  const [dictating, setDictating] = useState(false);
  const [steeringQueueId, setSteeringQueueId] = useState<string | null>(null);

  const text = draft.text;
  const attachments = draft.attachments;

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
      group: "subagents" | "sessions" | "folders" | "files";
      sessionId?: string;
    }>
  >([]);
  const [fileIndex, setFileIndex] = useState(0);
  const [fileDismissed, setFileDismissed] = useState(false);

  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [customModelDraft, setCustomModelDraft] = useState("");
  const [syncingBackendModels, setSyncingBackendModels] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelSearchInputRef = useRef<HTMLInputElement>(null);
  const wasEmptyBeforeCompRef = useRef(false);
  const sendingRef = useRef(false);

  const backendLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of backends) {
      map[b.id] = b.label;
    }
    return map;
  }, [backends]);

  const sessionOrchOverride = config.sessionOrchestratorOverrides?.[session.id] ?? null;
  const isAgySessionBackend = effectiveBackendId === "antigravity";
  const resolvedBackendModelsMap = useMemo(() => {
    const map: Record<string, typeof models> = {};
    for (const b of backends) {
      map[b.id] = resolveBackendModelCatalog({
        backendId: b.id,
        backendKind: b.kind,
        agyModels: models,
        cachedBackendModels: backendModels,
        customModels: b.customModels,
        learnedOptions: config.learnedBackendModelOptions?.[b.id],
      });
    }
    if (!map[effectiveBackendId]) {
      map[effectiveBackendId] = resolveBackendModelCatalog({
        backendId: effectiveBackendId,
        backendKind: activeBackend?.kind ?? null,
        agyModels: models,
        cachedBackendModels: backendModels,
        customModels: activeBackend?.customModels,
        learnedOptions: config.learnedBackendModelOptions?.[effectiveBackendId],
      });
    }
    return map;
  }, [
    backends,
    models,
    backendModels,
    effectiveBackendId,
    activeBackend?.kind,
    activeBackend?.customModels,
    config.learnedBackendModelOptions,
  ]);
  const currentBackendModels = resolvedBackendModelsMap[effectiveBackendId] ?? [];
  const agyOnlyModelIdSet = useMemo(
    () => new Set(models.filter((m) => !isCustomOrchestratorModel(m)).map((m) => m.id)),
    [models],
  );
  const effectiveSessionModelId =
    !isAgySessionBackend &&
    session.modelId &&
    !isCustomOrchestratorModel(session.modelId) &&
    !currentBackendModels.some((m) => m.id === session.modelId) &&
    (isCloudOrchestratorModel(session.modelId) || agyOnlyModelIdSet.has(session.modelId))
      ? null
      : session.modelId;

  const agyFullCatalog = useMemo(
    () =>
      buildSelectableModelCatalog(
        models,
        config.orchestratorSettings,
        sessionOrchOverride,
        config.cachedCliModelLabels,
        {
          sessionBackendId: "antigravity",
          backendLabels,
        },
      ),
    [models, config.orchestratorSettings, sessionOrchOverride, config.cachedCliModelLabels, backendLabels],
  );

  const selectableModels = useMemo(() => {
    const fullCatalog = buildSelectableModelCatalog(
      models,
      config.orchestratorSettings,
      sessionOrchOverride,
      config.cachedCliModelLabels,
      {
        sessionBackendId: effectiveBackendId,
        backendLabels,
      },
    );
    if (isAgySessionBackend) {
      return fullCatalog;
    }
    const orchItems = fullCatalog.filter((m) => isCustomOrchestratorModel(m));
    const nonAgyCatalog = [...orchItems, ...currentBackendModels];
    if (
      effectiveSessionModelId &&
      !isCustomOrchestratorModel(effectiveSessionModelId) &&
      !nonAgyCatalog.some((m) => m.id === effectiveSessionModelId)
    ) {
      nonAgyCatalog.push({
        id: effectiveSessionModelId,
        name: effectiveSessionModelId,
        thoughtLevels: [],
      });
    }
    return nonAgyCatalog;
  }, [
    models,
    currentBackendModels,
    config.orchestratorSettings,
    sessionOrchOverride,
    config.cachedCliModelLabels,
    effectiveBackendId,
    backendLabels,
    isAgySessionBackend,
    effectiveSessionModelId,
  ]);
  const activeModel = useMemo(() => {
    if (isAgySessionBackend) {
      return (
        selectableModels.find((m) => m.id === (effectiveSessionModelId ?? config.defaultModelId)) ??
        selectableModels[0] ??
        null
      );
    }
    const targetId =
      effectiveSessionModelId ??
      (isCustomOrchestratorModel(config.defaultModelId) ? config.defaultModelId : null);
    return targetId ? (selectableModels.find((m) => m.id === targetId) ?? null) : null;
  }, [isAgySessionBackend, selectableModels, effectiveSessionModelId, config.defaultModelId]);
  const defaultModelChipLabel = isAgySessionBackend
    ? t("defaultModelLabel")
    : t("backendDefaultModelLabel");
  const isCustomOrch = isCustomOrchestratorModel(activeModel);
  const isCloudOrch = isCloudOrchestratorModel(activeModel);
  const isOrchestratorModel = isAnyOrchestratorModel(activeModel);
  const defaultBackendThoughtLevels = useMemo(
    () => currentBackendModels.find((m) => m.thoughtLevels.length > 0)?.thoughtLevels ?? [],
    [currentBackendModels],
  );
  const thoughtLevels = isOrchestratorModel
    ? []
    : isAgySessionBackend
      ? (activeModel?.thoughtLevels ?? [])
      : activeModel
        ? activeModel.thoughtLevels
        : defaultBackendThoughtLevels;
  const activeThought = isAgySessionBackend
    ? (thoughtLevels.find((l) => l.value === (session.thoughtLevel ?? config.defaultThoughtLevel)) ??
      thoughtLevels[0] ??
      null)
    : session.thoughtLevel
      ? (thoughtLevels.find((l) => l.value === session.thoughtLevel) ?? {
          value: session.thoughtLevel,
          label: formatAgyEffortLabel(session.thoughtLevel),
        })
      : null;
  const effectiveOrchPair = useMemo(
    () =>
      resolveEffectiveOrchestratorPair({
        models,
        settings: config.orchestratorSettings,
        sessionOverride: sessionOrchOverride,
        cliLabels: config.cachedCliModelLabels,
        sessionBackendId: effectiveBackendId,
        backendLabels,
        backendModels: resolvedBackendModelsMap,
      }),
    [
      models,
      config.orchestratorSettings,
      sessionOrchOverride,
      config.cachedCliModelLabels,
      effectiveBackendId,
      backendLabels,
      resolvedBackendModelsMap,
    ],
  );
  const orchestratorModels = useMemo(
    () =>
      isCustomOrch && effectiveOrchPair
        ? {
            plannerModelId: effectiveOrchPair.planner.modelId,
            executorModelId: effectiveOrchPair.executor.modelId,
          }
        : undefined,
    [isCustomOrch, effectiveOrchPair?.planner.modelId, effectiveOrchPair?.executor.modelId],
  );
  const compactPlannerBadge = useMemo(() => {
    if (!effectiveOrchPair) return t("orchestratorCustomBadge");
    const { modelName, thoughtLevel } = effectiveOrchPair.planner;
    const shortName =
      modelName
        .replace(/^Gemini\s+\d+(?:\.\d+)?\s+/i, "")
        .replace(/^Claude\s+/i, "")
        .trim() || modelName;
    const effort = thoughtLevel ? formatAgyEffortLabel(thoughtLevel) : "";
    return effort ? `${shortName} · ${effort}` : shortName;
  }, [effectiveOrchPair, t]);
  const effectivePlannerBackendId =
    sessionOrchOverride?.plannerBackendId ??
    config.orchestratorSettings.plannerBackendId ??
    effectiveBackendId;
  const isEffectivePlannerAgy = effectivePlannerBackendId === "antigravity";

  const plannerOverrideOptions = useMemo(() => {
    const opts: Array<{
      key: string;
      modelId: string;
      thoughtLevel: string | null;
      label: string;
    }> = [];
    const sourceModels =
      effectivePlannerBackendId === "antigravity"
        ? models
        : (resolvedBackendModelsMap[effectivePlannerBackendId] ?? []);
    for (const m of sourceModels) {
      if (isAnyOrchestratorModel(m)) continue;
      const efforts =
        effectivePlannerBackendId === "antigravity"
          ? getSupportedEffortsForModel(m, config.cachedCliModelLabels)
          : m.thoughtLevels.map((lvl) => ({ value: lvl.value, label: lvl.label }));
      if (efforts.length === 0) {
        opts.push({
          key: `${m.id}::`,
          modelId: m.id,
          thoughtLevel: null,
          label: m.name,
        });
      } else {
        for (const eff of efforts) {
          opts.push({
            key: `${m.id}::${eff.value}`,
            modelId: m.id,
            thoughtLevel: eff.value,
            label: `${m.name} (${eff.label})`,
          });
        }
      }
    }
    return opts;
  }, [models, resolvedBackendModelsMap, effectivePlannerBackendId, config.cachedCliModelLabels]);
  const selectedPlannerOverrideKey = sessionOrchOverride?.plannerModelId
    ? `${sessionOrchOverride.plannerModelId}::${sessionOrchOverride.plannerThoughtLevel ?? ""}`
    : "";
  const hasContent =
    text.trim().length > 0 ||
    attachments.length > 0 ||
    largeTexts.length > 0 ||
    sessionChips.length > 0;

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

  // Auto-resize textarea 3-12 lines for a comfortable default editing area
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || text.length < 0) return;
    el.style.height = "auto";
    const lineHeight = 22.75 * (config.fontScale || 1);
    const minHeight = Math.round(lineHeight * 3);
    const maxHeight = Math.round(lineHeight * 12 + 8);
    el.style.height = `${Math.max(minHeight, Math.min(el.scrollHeight, maxHeight))}px`;
  }, [text, config.fontScale]);

  // Reset transient states when switching sessions
  useEffect(() => {
    if (session.id) {
      setOpenPopover(null);
      setHistoryCursor(null);
      setSlashDismissed(false);
      setFileDismissed(false);
      setLargeTexts([]);
      setSessionChips([]);
      setClipboardQuery("");
      setDictating(false);
    }
  }, [session.id]);

  const addSessionChip = useCallback(
    (refSessionId: string, refBlockId?: string, overrideTitle?: string) => {
      const cleanSid = refSessionId.trim();
      if (!cleanSid || cleanSid === session.id) return false;
      const key = refBlockId ? `${cleanSid}#${refBlockId}` : cleanSid;
      const matched = sessions.find((s) => s.id === cleanSid);
      const title = overrideTitle?.trim() || matched?.title || cleanSid.slice(0, 12);
      const uri = formatSessionContextUri(cleanSid, refBlockId);
      setSessionChips((prev) => {
        if (prev.some((c) => c.key === key)) return prev;
        return [...prev, { key, sessionId: cleanSid, blockId: refBlockId, title, uri }].slice(0, 5);
      });
      return true;
    },
    [session.id, sessions],
  );

  // Close inline dictation if voice is disabled or plan approval locks the composer
  useEffect(() => {
    if (dictating && (!config.voice?.enabled || lockedByPendingPlan)) {
      setDictating(false);
    }
  }, [dictating, config.voice?.enabled, lockedByPendingPlan]);

  useEffect(() => {
    if (openPopover === "model") {
      modelSearchInputRef.current?.focus();
    }
  }, [openPopover]);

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
      const scopeRank = (scope?: string) => (scope === "project" ? 3 : scope === "global" ? 2 : 1);
      const dedupedSubs = new Map<string, (typeof subagents)[number]>();
      for (const sub of subagents) {
        if (!sub.enabled) continue;
        const key = sub.slug.toLowerCase();
        const prev = dedupedSubs.get(key);
        if (!prev || scopeRank(sub.scope) >= scopeRank(prev.scope)) {
          dedupedSubs.set(key, sub);
        }
      }
      const subHits = [...dedupedSubs.values()]
        .filter(
          (sub) =>
            `agent:${sub.slug}`.toLowerCase().includes(query) ||
            sub.slug.toLowerCase().includes(query) ||
            sub.name.toLowerCase().includes(query),
        )
        .slice(0, 8)
        .map((sub) => {
          const modelName = sub.model
            ? (models.find((m) => m.id === sub.model)?.name ?? sub.model)
            : null;
          return {
            value: `agent:${sub.slug}`,
            label: `@agent:${sub.slug}`,
            description: modelName ? `${sub.name} · ${modelName}` : sub.name,
            group: "subagents" as const,
          };
        });

      const sessionHits = sessions
        .filter((s) => {
          if (s.id === session.id || s.archived) return false;
          if (!query) return true;
          return (
            `session:${s.id}`.toLowerCase().includes(query) ||
            s.title.toLowerCase().includes(query) ||
            s.id.toLowerCase().includes(query) ||
            "session".includes(query)
          );
        })
        .sort((a, b) => {
          const aSame = a.projectId === session.projectId ? 1 : 0;
          const bSame = b.projectId === session.projectId ? 1 : 0;
          if (aSame !== bSame) return bSame - aSame;
          return b.updatedAt - a.updatedAt;
        })
        .slice(0, 6)
        .map((s) => ({
          value: `session:${s.id}`,
          label: s.title,
          description: s.worktreeBranch ? `branch: ${s.worktreeBranch}` : s.id.slice(0, 8),
          group: "sessions" as const,
          sessionId: s.id,
        }));

      if (!projectPath) {
        setAtMatches([...subHits, ...sessionHits]);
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
        setAtMatches([...subHits, ...sessionHits, ...folderHits, ...fileHits]);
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
    sessions,
    session.id,
    session.projectId,
    models,
    projectPath,
    slashDismissed,
    fileDismissed,
    lockedByPendingPlan,
  ]);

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
              setSlashMatches([]);
              setOpenPopover("imageGen");
              return;
            }
            payloadText = buildImageGenerationPrompt({
              prompt: rest,
              aspectRatio: "1:1",
              style: "auto",
              referenceRole: "edit",
              hasReferenceImages: attachments.some((a) => a.type === "image"),
              locale: config.locale,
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
            setSlashMatches([]);
            setAtMatches([]);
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
      setSlashMatches([]);
      setAtMatches([]);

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
          for (const r of pastedRefs) {
            addSessionChip(r.sessionId, r.blockId);
            const matched = sessions.find((s) => s.id === r.sessionId);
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

    // Preserve accompanying text when pasting mixed text + image clipboard content
    if (plain && plain.trim().length > 0) {
      recordClipboardEntry(plain);
      if (plain.length > 600) {
        setLargeTexts((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            text: plain,
            expanded: false,
          },
        ]);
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
      for (const img of embeddedImages) {
        try {
          const saved = await window.agyDesktop.agent.savePastedImage({
            dataBase64: img.dataBase64,
            mimeType: img.mimeType,
          });
          setAttachments((prev) => [...prev, saved]);
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err), "error");
        }
      }
      return;
    }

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
          if (picked.group === "sessions" && picked.sessionId) {
            setText((prev) => prev.replace(/@([^\s@]*)$/, ""));
            addSessionChip(picked.sessionId, undefined, picked.label);
          } else {
            setText((prev) => prev.replace(/@([^\s@]*)$/, `@${picked.value} `));
          }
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

    // 4. Direct steer shortcut while a turn is active:
    //    - Alt+Enter (Option+Enter on macOS) always steers
    //    - Ctrl+Enter / Cmd+Enter steers in default Enter-to-send mode (reliable under Windows/CJK IMEs)
    //    - Shift+Ctrl+Enter / Shift+Cmd+Enter steers when Ctrl+Enter is configured as normal send
    if (e.key === "Enter" && isRunning) {
      const isAltSteer = e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey;
      const isCtrlSteer = config.enterToSend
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
      if (config.enterToSend) {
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
    return extractFollowUpSuggestions(lastAssistant);
  }, [config.showFollowUpSuggestions, isRunning, lockedByPendingPlan, blocks]);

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

  const filteredModels = selectableModels.filter((m) => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return true;
    return m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q);
  });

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
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {suggestion}
            </button>
          ))}
        </div>
      )}
      {/* Queued Prompts Bar */}
      {queuedPrompts.length > 0 && (
        <div className="mb-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/95 px-3 py-2 text-xs shadow-xs backdrop-blur-sm">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
              <span>{t("queuedPromptsTitle", { count: queuedPrompts.length })}</span>
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">{t("steerHint")}</span>
          </div>
          <div className="flex flex-col gap-1">
            {queuedPrompts.map((item) => {
              const isSteeringThis = steeringQueueId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--bg-surface)] px-2.5 py-1.5 transition-colors hover:border-[var(--border-strong)]"
                >
                  <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                    {item.text || `[${item.attachments.length} attachment(s)]`}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={isSteeringThis || lockedByPendingPlan}
                      title={t("steerQueuedNow")}
                      onClick={() => {
                        if (steeringQueueId) return;
                        setSteeringQueueId(item.id);
                        void steerQueuedPrompt(session.id, item.id)
                          .then((res) => {
                            if (!res.ok && res.reason === "steer_unavailable") {
                              showToast(t("steerFallbackQueued"), "info");
                            }
                          })
                          .catch((err) => {
                            showToast(err instanceof Error ? err.message : String(err), "error");
                          })
                          .finally(() => {
                            setSteeringQueueId((cur) => (cur === item.id ? null : cur));
                          });
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-500 transition-colors hover:bg-amber-500/20 disabled:opacity-40"
                    >
                      <Zap className="h-2.5 w-2.5" />
                      <span>{t("steerSend")}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSteeringThis}
                      title={t("removeFromQueue")}
                      onClick={() => void removeQueuedPrompt(session.id, item.id)}
                      className="shrink-0 rounded-md p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] disabled:opacity-40"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Slash Command & Skills Popover */}
      {slashMatches.length > 0 && (
        <div className="absolute bottom-full left-0 z-30 mb-2 max-h-72 w-80 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1.5 shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
          {(["commands", "skills"] as const).map((groupKey) => {
            const items = slashMatches
              .map((cmd, idx) => ({ cmd, idx }))
              .filter((entry) => entry.cmd.group === groupKey);
            if (items.length === 0) return null;
            return (
              <div key={groupKey} className="mb-1 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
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
                    className={`flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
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

      {/* @ Subagent, Session, Folder & File Mention Popover */}
      {atMatches.length > 0 && (
        <div className="absolute bottom-full left-0 z-30 mb-2 max-h-64 w-96 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1.5 shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
          {(["subagents", "sessions", "folders", "files"] as const).map((groupKey) => {
            const items = atMatches
              .map((entry, idx) => ({ entry, idx }))
              .filter((x) => x.entry.group === groupKey);
            if (items.length === 0) return null;
            return (
              <div key={groupKey} className="mb-1 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {groupKey === "subagents"
                    ? t("subagentAtGroup")
                    : groupKey === "sessions"
                      ? t("composerAtSessionsGroup")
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
                      if (entry.group === "sessions" && entry.sessionId) {
                        setText((prev) => prev.replace(/@([^\s@]*)$/, ""));
                        addSessionChip(entry.sessionId, undefined, entry.label);
                      } else {
                        setText((prev) => prev.replace(/@([^\s@]*)$/, `@${entry.value} `));
                      }
                      setAtMatches([]);
                      textareaRef.current?.focus();
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] transition-colors ${
                      idx === fileIndex ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate font-mono">
                      {groupKey === "folders" && <Folder className="h-3 w-3 shrink-0 opacity-70" />}
                      {groupKey === "sessions" && (
                        <MessageSquare className="h-3 w-3 shrink-0 text-indigo-400" />
                      )}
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

      {/* Floating Command Capsule */}
      <div
        data-running={isRunning ? "true" : "false"}
        className={`prism-composer relative rounded-2xl border bg-[var(--bg-surface)] px-3.5 pt-3 pb-2.5 shadow-sm transition-colors ${
          isDraggingOver
            ? "border-[var(--accent-neutral)] ring-2 ring-[var(--accent-neutral)]/20"
            : "border-[var(--border-subtle)] focus-within:border-[var(--border-strong)]"
        } ${lockedByPendingPlan ? "opacity-60" : ""}`}
      >
        <PrismComposerMascots
          isRunning={isRunning}
          activeModelId={activeModel?.id ?? null}
          obscured={openPopover !== null || slashMatches.length > 0 || atMatches.length > 0}
        />
        {isDraggingOver && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-[var(--ds-bg-popover)]/90 text-xs font-medium text-[var(--text-primary)] backdrop-blur-sm">
            {t("dropFilesHint")}
          </div>
        )}

        {/* Cross-Session Context Chips (T3 Code inspired) */}
        {sessionChips.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {sessionChips.map((chip) => (
              <div
                key={chip.key}
                title={t("composerSessionChipHint")}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-indigo-400/35 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] text-indigo-300 transition-colors hover:border-indigo-400/55 hover:bg-indigo-500/15"
              >
                <button
                  type="button"
                  onClick={() => void jumpToSessionBlock(chip.sessionId, chip.blockId)}
                  className="inline-flex min-w-0 items-center gap-1 text-left hover:underline"
                >
                  <Link2 className="h-3 w-3 shrink-0 text-indigo-400" />
                  <span className="max-w-[180px] truncate font-medium">{chip.title}</span>
                  {chip.blockId && (
                    <span className="shrink-0 rounded-full bg-indigo-500/25 px-1.5 py-px text-[9.5px] font-medium text-indigo-200">
                      {t("composerSessionChipFocused")}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  disabled={lockedByPendingPlan}
                  onClick={() =>
                    setSessionChips((prev) => prev.filter((item) => item.key !== chip.key))
                  }
                  className="rounded-full p-0.5 text-indigo-300/75 transition-colors hover:bg-indigo-500/25 hover:text-indigo-100 disabled:opacity-40"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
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
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/85 px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                      <FileText className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                      <span>
                        {t("largeTextChipLabel", { chars: chip.text.length, lines: linesCount })}
                      </span>
                    </span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          setLargeTexts((prev) =>
                            prev.map((c) =>
                              c.id === chip.id ? { ...c, expanded: !c.expanded } : c,
                            ),
                          )
                        }
                        className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {chip.expanded ? t("largeTextCollapse") : t("largeTextExpand")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setText((prev) => (prev ? `${prev}\n${chip.text}` : chip.text));
                          setLargeTexts((prev) => prev.filter((c) => c.id !== chip.id));
                        }}
                        className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {t("largeTextToPlain")}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setLargeTexts((prev) => prev.filter((c) => c.id !== chip.id))
                        }
                        className="rounded-md p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  {chip.expanded && (
                    <pre className="selectable-content mt-1.5 max-h-36 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                      {chip.text}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Attachments Chips & Image Thumbnails */}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {attachments.map((att) =>
              att.type === "image" ? (
                <ImageAttachmentThumb
                  key={att.path}
                  attachment={att}
                  workspacePath={projectPath}
                  variant="composer"
                  onRemove={
                    lockedByPendingPlan
                      ? undefined
                      : () =>
                          setAttachments((prev) => prev.filter((item) => item.path !== att.path))
                  }
                />
              ) : (
                <FileAttachmentCard
                  key={att.path}
                  attachment={att}
                  workspacePath={projectPath}
                  variant="composer"
                  onRemove={
                    lockedByPendingPlan
                      ? undefined
                      : () =>
                          setAttachments((prev) => prev.filter((item) => item.path !== att.path))
                  }
                />
              ),
            )}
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
          rows={3}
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
          className="min-h-[68px] w-full resize-none overflow-y-auto bg-transparent text-[14px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:cursor-not-allowed"
        />

        {/* Control Bar (Custom Anchored Menus, zero native <select>) */}
        <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-[var(--border-subtle)]/80 pt-2">
          <div className="flex min-w-0 shrink items-center gap-0.5">
            <button
              type="button"
              disabled={lockedByPendingPlan}
              onClick={() => void handlePickAttachments()}
              title={t("attachFiles")}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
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
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${
                  dictating
                    ? "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Clipboard History Popover */}
            <div className="relative shrink-0" data-composer-popover>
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
                className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${
                  openPopover === "clipboard"
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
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
                        className="text-[10.5px] text-[var(--text-muted)] transition-colors hover:text-[var(--status-error)]"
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
                  <div className="max-h-56 overflow-y-auto p-1.5">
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
                          className="mb-0.5 line-clamp-2 w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {entry}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Image Generation Controls Popover (/image) */}
            <ImageGenPopover
              open={openPopover === "imageGen"}
              disabled={lockedByPendingPlan}
              initialPrompt={text}
              hasReferenceImages={attachments.some((a) => a.type === "image")}
              onToggle={() => setOpenPopover(openPopover === "imageGen" ? null : "imageGen")}
              onClose={() => setOpenPopover(null)}
              onSubmitPrompt={(built) => void handleSend({ overrideText: built })}
              onFillPrompt={(built) => {
                setText(built);
                textareaRef.current?.focus();
              }}
            />

            <div className="mx-1 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

            {/* Mode Chip (Built-in + Custom Modes) */}
            <div className="relative shrink-0" data-composer-popover>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                onClick={() => setOpenPopover(openPopover === "mode" ? null : "mode")}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-medium transition-colors disabled:opacity-40 ${
                  openPopover === "mode"
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : activeCustomMode || session.mode !== "agent"
                      ? "bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/15"
                      : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <span className="max-w-[88px] truncate">{modeLabel}</span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
              </button>
              {openPopover === "mode" && (
                <div
                  role="menu"
                  className="absolute bottom-full left-0 z-40 mb-2 max-h-80 w-64 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1.5 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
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
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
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

            {/* Permission Chip */}
            <div className="relative min-w-0 shrink" data-composer-popover>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                title={session.mode === "goal" ? t("permGoalHint") : permLabel}
                onClick={() => setOpenPopover(openPopover === "perm" ? null : "perm")}
                className={`inline-flex h-7 max-w-full items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs transition-colors disabled:opacity-40 ${
                  openPopover === "perm"
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Shield className="h-3 w-3 shrink-0 opacity-75" />
                <span className="truncate">{permLabel}</span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
              </button>
              {openPopover === "perm" && (
                <div
                  role="menu"
                  className="absolute bottom-full left-0 z-40 mb-2 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1.5 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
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
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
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

            {/* Multi-ACP Backend Badge & Switcher */}
            {showBackendChip && (
              <div className="relative shrink-0" data-composer-popover>
                <button
                  type="button"
                  disabled={lockedByPendingPlan}
                  title={
                    isBlankSession
                      ? `当前 ACP 后端：${activeBackend?.label ?? effectiveBackendId}（点击切换）`
                      : `当前会话 ACP 后端：${activeBackend?.label ?? effectiveBackendId}（支持会话内无缝切换）`
                  }
                  onClick={() => setOpenPopover(openPopover === "backend" ? null : "backend")}
                  className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs transition-colors disabled:opacity-40 ${
                    openPopover === "backend"
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : effectiveBackendId !== "antigravity"
                        ? "border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Cpu className="h-3 w-3 shrink-0 opacity-75" />
                  <span className="max-w-[96px] truncate">
                    {activeBackend?.label ?? effectiveBackendId}
                  </span>
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
                </button>
                {openPopover === "backend" && (
                  <div
                    role="menu"
                    className="absolute bottom-full left-0 z-40 mb-2 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1.5 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                  >
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      {isBlankSession ? "选择本次会话 ACP 后端" : "切换当前会话 ACP 后端"}
                    </div>
                    {(availableBackends.length > 0 ? availableBackends : backends).map((b) => {
                      const isCurrent = b.id === effectiveBackendId;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          role="menuitem"
                          disabled={!b.available || (!isCurrent && isRunning)}
                          onClick={async () => {
                            setOpenPopover(null);
                            if (isCurrent) return;
                            if (isRunning) {
                              showToast("当前会话正在运行中，请先停止当前轮次再切换后端", "error");
                              return;
                            }
                            try {
                              await switchSessionBackend(session.id, b.id);
                              showToast(
                                isBlankSession
                                  ? `已切换至 ${b.label}`
                                  : `已将当前会话切换至 ${b.label}，下一轮将自动携带历史上下文续跑`,
                                "info",
                              );
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : String(err), "error");
                            }
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors disabled:opacity-40 ${
                            isCurrent
                              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                b.available
                                  ? "bg-[var(--status-success)]"
                                  : "bg-[var(--text-muted)]"
                              }`}
                            />
                            <span className="truncate">{b.label}</span>
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                            {isCurrent ? "当前" : b.kind}
                          </span>
                        </button>
                      );
                    })}
                    {!isBlankSession && (
                      <>
                        <div className="my-1 h-px bg-[var(--border-subtle)]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={async () => {
                            setOpenPopover(null);
                            const nextBackend =
                              availableBackends.find((b) => b.id !== effectiveBackendId) ??
                              activeBackend;
                            try {
                              await createSession(session.projectId, {
                                reuseEmpty: false,
                                backendId: nextBackend?.id ?? effectiveBackendId,
                              });
                              showToast(
                                `已使用 ${nextBackend?.label ?? effectiveBackendId} 新建空白会话`,
                                "info",
                              );
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : String(err), "error");
                            }
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Plus className="h-3 w-3" />
                          <span>用其他后端新建空白会话</span>
                        </button>
                      </>
                    )}
                    <div className="my-1 h-px bg-[var(--border-subtle)]" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenPopover(null);
                        openSettings("models-auth");
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Settings className="h-3 w-3" />
                      <span>管理 ACP 运行时后端...</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex min-w-0 shrink items-center gap-1">
            {/* Ephemeral Prompt Cache TTL Countdown */}
            <PromptCachePill
              sessionId={session.id}
              modelId={activeModel?.id ?? effectiveSessionModelId}
              isRunning={isRunning}
            />

            {/* Context Usage Ring, Live Token Speed & Inspector Popover */}
            <div className="shrink-0">
              <ContextUsagePopover
                sessionId={session.id}
                modelId={activeModel?.id ?? effectiveSessionModelId}
                orchestratorModels={orchestratorModels}
                open={openPopover === "context"}
                onToggle={() => setOpenPopover(openPopover === "context" ? null : "context")}
                onClose={() => setOpenPopover(null)}
              />
            </div>

            {/* Combined Model × Reasoning Chip */}
            <div className="relative min-w-0 shrink" data-composer-popover>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                title={activeModel?.name ?? defaultModelChipLabel}
                onClick={() => {
                  setModelSearch("");
                  setPickerProviderTab(effectiveBackendId);
                  setCustomModelDraft(
                    effectiveSessionModelId && !isCustomOrchestratorModel(effectiveSessionModelId)
                      ? effectiveSessionModelId
                      : "",
                  );
                  setOpenPopover(openPopover === "model" ? null : "model");
                }}
                className={`inline-flex h-7 max-w-[195px] min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs transition-colors disabled:opacity-40 ${
                  openPopover === "model"
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <Sparkles className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate font-medium">
                  {activeModel?.name ?? defaultModelChipLabel}
                </span>
                {isCustomOrch ? (
                  <span className="shrink-0 rounded-md bg-[var(--accent-neutral)]/15 px-1.5 py-px text-[10px] font-medium text-[var(--accent-neutral)]">
                    {compactPlannerBadge}
                  </span>
                ) : isCloudOrch ? (
                  <span className="shrink-0 rounded-md bg-[var(--bg-hover)] px-1.5 py-px text-[10px] font-medium text-[var(--text-secondary)]">
                    {t("cloudOrchestratorBadge")}
                  </span>
                ) : (
                  activeThought && (
                    <span className="shrink-0 rounded-md bg-[var(--bg-hover)] px-1.5 py-px text-[10px] font-medium text-[var(--text-secondary)]">
                      {activeThought.label}
                    </span>
                  )
                )}
                <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
              </button>

              {openPopover === "model" && (() => {
                const totalFavorites = enabledConfiguredProviders.reduce(
                  (acc, p) => acc + (p.favoriteModels?.length ?? 0),
                  0,
                );
                const showProviderRail =
                  enabledConfiguredProviders.length > 1 || totalFavorites > 0;
                const isFavoritesTab = pickerProviderTab === "__favorites__";
                const previewProviderId = isFavoritesTab
                  ? effectiveBackendId
                  : enabledConfiguredProviders.some((p) => p.id === pickerProviderTab)
                    ? pickerProviderTab
                    : effectiveBackendId;
                const previewProvider =
                  backends.find((b) => b.id === previewProviderId) ?? activeBackend;
                const isPreviewAgy = previewProviderId === "antigravity";
                const isPreviewCurrent = previewProviderId === effectiveBackendId;

                const previewBaseCatalog: ModelOption[] = isPreviewAgy
                  ? isAgySessionBackend
                    ? selectableModels
                    : agyFullCatalog
                  : resolvedBackendModelsMap[previewProviderId] ?? [];
                const previewVisibleModels = filterVisibleProviderModels(previewBaseCatalog, {
                  hiddenModels: previewProvider?.hiddenModels,
                  favoriteModels: previewProvider?.favoriteModels,
                  activeModelId: isPreviewCurrent
                    ? (effectiveSessionModelId ?? activeModel?.id ?? null)
                    : null,
                });
                const queryLower = modelSearch.trim().toLowerCase();
                const previewFilteredModels = queryLower
                  ? previewVisibleModels.filter(
                      (m) =>
                        m.name.toLowerCase().includes(queryLower) ||
                        m.id.toLowerCase().includes(queryLower),
                    )
                  : previewVisibleModels;

                const favoriteEntries: Array<{
                  providerId: string;
                  providerLabel: string;
                  model: ModelOption;
                }> = [];
                if (isFavoritesTab) {
                  for (const prov of enabledConfiguredProviders) {
                    const favSet = new Set(prov.favoriteModels ?? []);
                    if (favSet.size === 0) continue;
                    const catalog =
                      prov.id === "antigravity"
                        ? models
                        : (resolvedBackendModelsMap[prov.id] ?? []);
                    for (const m of catalog) {
                      if (!favSet.has(m.id)) continue;
                      if (
                        queryLower &&
                        !m.name.toLowerCase().includes(queryLower) &&
                        !m.id.toLowerCase().includes(queryLower) &&
                        !prov.label.toLowerCase().includes(queryLower)
                      ) {
                        continue;
                      }
                      favoriteEntries.push({
                        providerId: prov.id,
                        providerLabel: prov.label,
                        model: m,
                      });
                    }
                  }
                }

                const handlePickModelFromProvider = async (
                  targetProviderId: string,
                  m: ModelOption,
                ) => {
                  const itemIsOrch = isAnyOrchestratorModel(m);
                  if (targetProviderId !== effectiveBackendId) {
                    if (isRunning) {
                      showToast("当前会话正在运行中，请先停止当前轮次再切换 Provider", "error");
                      return;
                    }
                    try {
                      await switchSessionBackend(session.id, targetProviderId);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : String(err), "error");
                      return;
                    }
                  }
                  const nextLevels = itemIsOrch ? [] : (m.thoughtLevels ?? []);
                  const keepThought =
                    targetProviderId === effectiveBackendId &&
                    session.thoughtLevel &&
                    nextLevels.some((lvl) => lvl.value === session.thoughtLevel);
                  void updateSession({
                    id: session.id,
                    modelId: m.id,
                    ...(itemIsOrch
                      ? { thoughtLevel: null }
                      : session.thoughtLevel && !keepThought
                        ? { thoughtLevel: nextLevels[0]?.value ?? null }
                        : {}),
                  });
                  if (targetProviderId !== effectiveBackendId) {
                    setOpenPopover(null);
                  }
                };

                return (
                <div
                  role="menu"
                  className={`absolute right-0 bottom-full z-40 mb-2 flex overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md ${
                    showProviderRail ? "w-[380px] max-w-[92vw]" : "w-80"
                  }`}
                >
                  {showProviderRail && (
                    <div className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/70 py-1.5">
                      <button
                        type="button"
                        title="收藏模型 (Favorites)"
                        onClick={() => setPickerProviderTab("__favorites__")}
                        className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                          isFavoritesTab
                            ? "bg-[var(--bg-active)] text-[var(--status-warning)]"
                            : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${isFavoritesTab ? "fill-current" : ""}`} />
                      </button>
                      <div className="my-0.5 h-px w-6 bg-[var(--border-subtle)]" />
                      {enabledConfiguredProviders.map((prov) => {
                        const selected = !isFavoritesTab && previewProviderId === prov.id;
                        const isSessionActive = prov.id === effectiveBackendId;
                        return (
                          <button
                            key={prov.id}
                            type="button"
                            title={`${prov.label}${prov.available ? "" : "（未就绪）"}`}
                            onClick={() => setPickerProviderTab(prov.id)}
                            className={`relative flex h-8 w-8 items-center justify-center rounded-lg font-mono text-[10px] font-semibold transition-colors ${
                              selected
                                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            }`}
                            style={{
                              boxShadow: selected
                                ? `inset 0 0 0 1px ${getProviderAccentCssVar(prov.accentColor)}`
                                : undefined,
                            }}
                          >
                            <span>{getProviderShortBadge(prov.kind, prov.label)}</span>
                            <span
                              className={`absolute right-0.5 bottom-0.5 h-1.5 w-1.5 rounded-full ${
                                !prov.available
                                  ? "bg-[var(--status-error)]"
                                  : prov.authState === "auth_required"
                                    ? "bg-[var(--status-warning)]"
                                    : isSessionActive
                                      ? "bg-[var(--status-success)]"
                                      : "bg-[var(--text-muted)]"
                              }`}
                            />
                          </button>
                        );
                      })}
                      <div className="mt-auto pt-1">
                        <button
                          type="button"
                          title="管理 Provider 实例"
                          onClick={() => {
                            setOpenPopover(null);
                            openSettings("models-auth");
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Settings className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                  {!isFavoritesTab && !isPreviewAgy && (
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 py-1.5">
                      <span className="truncate text-[10.5px] font-medium text-[var(--text-muted)]">
                        {previewProvider?.label ?? previewProviderId}
                      </span>
                      <button
                        type="button"
                        disabled={syncingBackendModels}
                        onClick={() => {
                          setSyncingBackendModels(true);
                          void refreshBackendModels(previewProviderId)
                            .then((res) => {
                              if (!res.ok) {
                                showToast(res.error ?? "同步模型失败", "error");
                              } else if (res.count > 0) {
                                showToast(
                                  t("backendModelsSyncedToast", {
                                    backend: previewProvider?.label ?? previewProviderId,
                                    count: res.count,
                                  }),
                                  "success",
                                );
                              } else {
                                showToast(
                                  t("backendModelsPresetToast", {
                                    backend: previewProvider?.label ?? previewProviderId,
                                  }),
                                  "info",
                                );
                              }
                            })
                            .finally(() => setSyncingBackendModels(false));
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${syncingBackendModels ? "animate-spin" : ""}`}
                        />
                        <span>
                          {syncingBackendModels
                            ? t("syncingBackendModels")
                            : t("syncBackendModels")}
                        </span>
                      </button>
                    </div>
                  )}

                  {!isFavoritesTab &&
                    !isPreviewAgy &&
                    previewProvider &&
                    (!previewProvider.available || previewProvider.authState === "auth_required") && (
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-hover)] px-2.5 py-2 text-[11px]">
                        <span className="min-w-0 flex-1 text-[var(--status-warning)]">
                          {!previewProvider.available
                            ? "未检测到 CLI，请先在设置中安装或指定路径"
                            : "尚未完成账号鉴权，请先登录后同步模型"}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenPopover(null);
                            openSettings("models-auth");
                          }}
                          className="shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
                        >
                          前往设置
                        </button>
                      </div>
                    )}

                  {(isFavoritesTab || previewBaseCatalog.length > 4) && (
                    <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
                      <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      <input
                        ref={modelSearchInputRef}
                        type="text"
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder={isFavoritesTab ? "搜索收藏的模型..." : t("searchModels")}
                        className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                      />
                    </div>
                  )}

                  <div className="max-h-52 overflow-y-auto p-1.5">
                    {isFavoritesTab ? (
                      favoriteEntries.length === 0 ? (
                        <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                          暂无收藏模型，可点击模型右侧星标收藏
                        </div>
                      ) : (
                        favoriteEntries.map((entry) => {
                          const isActiveEntry =
                            entry.providerId === effectiveBackendId &&
                            (effectiveSessionModelId ?? activeModel?.id) === entry.model.id;
                          return (
                            <div
                              key={`${entry.providerId}:${entry.model.id}`}
                              className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                                isActiveEntry
                                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() =>
                                  void handlePickModelFromProvider(entry.providerId, entry.model)
                                }
                                className="flex min-w-0 flex-1 flex-col items-start text-left"
                              >
                                <span className="truncate">{entry.model.name}</span>
                                <span className="truncate text-[10px] text-[var(--text-muted)]">
                                  {entry.providerLabel}
                                </span>
                              </button>
                              <button
                                type="button"
                                title="取消收藏"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  void toggleFavoriteBackendModel(entry.providerId, entry.model.id);
                                }}
                                className="shrink-0 rounded p-1 text-[var(--status-warning)] hover:bg-[var(--bg-surface)]"
                              >
                                <Star className="h-3 w-3 fill-current" />
                              </button>
                            </div>
                          );
                        })
                      )
                    ) : (
                      <>
                    {!isPreviewAgy && isPreviewCurrent && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setCustomModelDraft("");
                          void updateSession({
                            id: session.id,
                            modelId: null,
                            thoughtLevel: null,
                          });
                        }}
                        className={`flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                          !activeModel
                            ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span className="truncate">{t("backendDefaultModelLabel")}</span>
                        <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                          {t("backendDefaultModelDesc", {
                            backend: previewProvider?.label ?? previewProviderId,
                          })}
                        </span>
                      </button>
                    )}
                    {previewFilteredModels.length === 0 ? (
                      isPreviewAgy ? (
                        <div className="px-3 py-2 text-xs text-[var(--text-muted)]">
                          {previewBaseCatalog.length === 0 ? defaultModelChipLabel : t("noResults")}
                        </div>
                      ) : null
                    ) : (
                      previewFilteredModels.map((m) => {
                        const itemIsCustomOrch = isCustomOrchestratorModel(m);
                        const itemIsCloudOrch = isCloudOrchestratorModel(m);
                        const itemIsOrch = isAnyOrchestratorModel(m);
                        const isFav = (previewProvider?.favoriteModels ?? []).includes(m.id);
                        const isSelectedRow =
                          isPreviewCurrent &&
                          (effectiveSessionModelId ?? activeModel?.id) === m.id;
                        return (
                          <div
                            key={m.id}
                            className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                              isSelectedRow
                                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void handlePickModelFromProvider(previewProviderId, m)}
                            className="flex min-w-0 flex-1 flex-col items-start text-left"
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="truncate">{m.name}</span>
                              {itemIsCustomOrch ? (
                                <span className="shrink-0 rounded bg-[var(--accent-neutral)]/15 px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--accent-neutral)]">
                                  {t("orchestratorCustomBadge")}
                                </span>
                              ) : itemIsCloudOrch ? (
                                <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)]">
                                  {t("cloudOrchestratorBadge")}
                                </span>
                              ) : null}
                            </div>
                            {m.description && (
                              <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                                {m.description}
                              </span>
                            )}
                          </button>
                          {!itemIsOrch && (
                            <button
                              type="button"
                              title={isFav ? "取消收藏" : "收藏模型"}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                void toggleFavoriteBackendModel(previewProviderId, m.id);
                              }}
                              className={`shrink-0 rounded p-1 transition-colors hover:bg-[var(--bg-surface)] ${
                                isFav
                                  ? "text-[var(--status-warning)]"
                                  : "text-[var(--text-muted)] opacity-50 hover:opacity-100"
                              }`}
                            >
                              <Star className={`h-3 w-3 ${isFav ? "fill-current" : ""}`} />
                            </button>
                          )}
                          </div>
                        );
                      })
                    )}
                      </>
                    )}
                  </div>

                  {!isFavoritesTab && isPreviewCurrent && (isCustomOrch ? (
                    <div className="space-y-2 border-t border-[var(--border-subtle)] px-2.5 py-2.5">
                      {effectiveOrchPair && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[var(--text-muted)]">Planner</span>
                            <span className="truncate font-medium text-[var(--text-primary)]">
                              {effectiveOrchPair.planner.label}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[var(--text-muted)]">Executor</span>
                            <span className="truncate font-medium text-[var(--text-primary)]">
                              {effectiveOrchPair.executor.label}
                            </span>
                          </div>
                          {effectiveOrchPair.isSingleModelDegenerate && (
                            <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
                              {t("orchestratorSameModelHint")}
                            </p>
                          )}
                        </div>
                      )}
                      {isEffectivePlannerAgy && plannerOverrideOptions.length > 0 && (
                        <label className="block">
                          <span className="mb-1 block text-[10.5px] font-medium text-[var(--text-muted)]">
                            {t("orchestratorSessionOverrideTitle")}
                          </span>
                          <select
                            aria-label={t("orchestratorSessionOverrideTitle")}
                            value={selectedPlannerOverrideKey}
                            onChange={(e) => {
                              const val = e.target.value;
                              const nextOverrides = {
                                ...(config.sessionOrchestratorOverrides ?? {}),
                              };
                              const keptPlannerBackendId = sessionOrchOverride?.plannerBackendId;
                              if (!val) {
                                if (keptPlannerBackendId) {
                                  nextOverrides[session.id] = {
                                    plannerBackendId: keptPlannerBackendId,
                                    plannerModelId: null,
                                    plannerThoughtLevel: null,
                                  };
                                } else {
                                  delete nextOverrides[session.id];
                                }
                              } else {
                                const hit = plannerOverrideOptions.find((o) => o.key === val);
                                if (!hit) return;
                                nextOverrides[session.id] = {
                                  ...(keptPlannerBackendId
                                    ? { plannerBackendId: keptPlannerBackendId }
                                    : {}),
                                  plannerModelId: hit.modelId,
                                  plannerThoughtLevel: hit.thoughtLevel,
                                };
                              }
                              void updateConfig({
                                sessionOrchestratorOverrides: nextOverrides,
                              }).then(() => {
                                showToast(t("orchestratorSavedToast"), "success");
                              });
                            }}
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                          >
                            <option value="">{t("orchestratorUseGlobalDefault")}</option>
                            {plannerOverrideOptions.map((opt) => (
                              <option key={opt.key} value={opt.key}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setOpenPopover(null);
                          openSettings("models-auth");
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-neutral)] hover:underline"
                      >
                        <span>{t("configureOrchestratorModels")} →</span>
                      </button>
                    </div>
                  ) : isCloudOrch ? (
                    <div className="space-y-1.5 border-t border-[var(--border-subtle)] px-2.5 py-2">
                      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                        {t("cloudOrchestratorHint")}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            void updateSession({
                              id: session.id,
                              modelId: CUSTOM_ORCHESTRATOR_MODEL_ID,
                              thoughtLevel: null,
                            });
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-neutral)] hover:underline"
                        >
                          <span>{t("orchestratorSwitchToCustom")} →</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenPopover(null);
                            openSettings("models-auth");
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:underline"
                        >
                          <span>{t("configureOrchestratorModels")} →</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    thoughtLevels.length > 0 && (
                      <div className="border-t border-[var(--border-subtle)] px-2.5 py-2">
                        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          {t("reasoningLevel")}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {!isAgySessionBackend && (
                            <button
                              type="button"
                              onClick={() => {
                                void updateSession({
                                  id: session.id,
                                  thoughtLevel: null,
                                });
                              }}
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                !session.thoughtLevel
                                  ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                  : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {t("defaultEffortLabel")}
                            </button>
                          )}
                          {thoughtLevels.map((lvl) => {
                            const isSelected = isAgySessionBackend
                              ? activeThought?.value === lvl.value
                              : session.thoughtLevel === lvl.value;
                            return (
                              <button
                                key={lvl.value}
                                type="button"
                                onClick={() => {
                                  void updateSession({
                                    id: session.id,
                                    thoughtLevel: lvl.value,
                                  });
                                }}
                                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                  isSelected
                                    ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                }`}
                              >
                                {lvl.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )
                  ))}

                  {!isFavoritesTab && !isPreviewAgy && isPreviewCurrent && !isCustomOrch && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextModelId = customModelDraft.trim() || null;
                        void updateSession({
                          id: session.id,
                          modelId: nextModelId,
                          thoughtLevel: null,
                        });
                      }}
                      className="space-y-1.5 border-t border-[var(--border-subtle)] px-2.5 py-2"
                    >
                      <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)]">
                        {t("customModelIdLabel")}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={customModelDraft}
                          onChange={(e) => setCustomModelDraft(e.target.value)}
                          placeholder={t("customModelIdPlaceholder")}
                          className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
                        />
                        <button
                          type="submit"
                          className="shrink-0 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {t("applyCustomModel")}
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="border-t border-[var(--border-subtle)] p-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPopover(null);
                        openSettings("models-auth");
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      <span>{t("manageModelsInSettings")}</span>
                    </button>
                  </div>
                  </div>
                </div>
                );
              })()}
            </div>

            {/* Stop / Send primary action logic */}
            {isRunning && !hasContent ? (
              <button
                type="button"
                onClick={() => void handleStop()}
                title={t("stop")}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--status-error)]/30 bg-[var(--status-error)]/12 px-2.5 text-xs font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/20"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>{t("stop")}</span>
              </button>
            ) : (
              <>
                {isRunning && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleStop()}
                      title={t("stop")}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--status-error)]/35 bg-[var(--status-error)]/10 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/20"
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSend({ steer: true })}
                      disabled={lockedByPendingPlan || !hasContent}
                      title={t("steerHint")}
                      className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 text-xs font-medium text-amber-500 transition-colors hover:bg-amber-500/20 disabled:opacity-30"
                    >
                      <Zap className="h-3 w-3" />
                      <span>{t("steerSend")}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={lockedByPendingPlan || !hasContent}
                  title={isRunning ? `${t("queueSend")} (${t("steerHint")})` : t("send")}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-neutral)] text-[var(--accent-contrast)] shadow-xs transition-all hover:opacity-90 active:scale-95 disabled:opacity-30 disabled:active:scale-100"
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
