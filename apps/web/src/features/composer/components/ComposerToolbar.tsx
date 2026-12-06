import type {
  AgentBackendStatus,
  CustomMode,
  ModelOption,
  PermissionMode,
  resolveEffectiveOrchestratorPair,
  Session,
  SessionMode,
  SessionOrchestratorOverride,
  ThoughtLevelOption,
} from "@agy-desktop/shared";
import {
  ArrowUp,
  ChevronDown,
  ClipboardList,
  Mic,
  Paperclip,
  Plus,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  Zap,
} from "lucide-react";
import { memo, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getProviderShortBadge } from "../../settings/index.ts";
import { ContextUsagePopover } from "../ContextUsagePopover.tsx";
import {
  BUILTIN_MODE_OPTIONS,
  type OpenPopover,
  PERMISSION_MODE_OPTIONS,
} from "../composerUtils.ts";
import { ImageGenPopover } from "../ImageGenPopover.tsx";
import { ModelPickerPopover } from "../ModelPickerPopover.tsx";
import { PromptCachePill } from "../PromptCachePill.tsx";
import { SessionMemoryPill } from "./SessionMemoryPill.tsx";

export interface ComposerToolbarProps {
  session: Session;
  isBotOnlySession?: boolean;
  lockedByPendingPlan: boolean;
  isRunning: boolean;
  isBlankSession: boolean;
  hasContent: boolean;
  text: string;
  hasReferenceImages: boolean;
  voiceEnabled: boolean;
  dictating: boolean;
  openPopover: OpenPopover;
  setOpenPopover: (next: OpenPopover) => void;
  onClosePopover: () => void;
  clipboardHistory: ReadonlyArray<string>;
  clipboardQuery: string;
  filteredClipboard: ReadonlyArray<string>;
  onClipboardQueryChange: (q: string) => void;
  onClearClipboardHistory: () => void;
  onInsertClipboardEntry: (entry: string) => void;
  onPickAttachments: () => void;
  onToggleDictating: () => void;
  onSubmitImageGenPrompt: (built: string) => void;
  onFillImageGenPrompt: (built: string) => void;
  customModes: ReadonlyArray<CustomMode>;
  activeCustomMode: CustomMode | null;
  modeLabel: string;
  permLabel: string;
  onSelectBuiltinMode: (mode: SessionMode) => void;
  onSelectCustomMode: (cm: CustomMode) => void;
  onSelectPermissionMode: (perm: PermissionMode) => void;
  // Backend & Model state
  backends: ReadonlyArray<AgentBackendStatus>;
  enabledConfiguredProviders: AgentBackendStatus[];
  availableBackends: ReadonlyArray<AgentBackendStatus>;
  activeBackend: AgentBackendStatus | null;
  effectiveBackendId: string;
  showBackendChip: boolean;
  isAgySessionBackend: boolean;
  effectiveSessionModelId: string | null;
  selectableModels: ModelOption[];
  activeModel: ModelOption | null;
  defaultModelChipLabel: string;
  isCustomOrch: boolean;
  isCloudOrch: boolean;
  thoughtLevels: ThoughtLevelOption[];
  activeThought: ThoughtLevelOption | null;
  effectiveOrchPair: ReturnType<typeof resolveEffectiveOrchestratorPair>;
  orchestratorModels: { plannerModelId: string; executorModelId: string } | undefined;
  sessionOrchOverride: SessionOrchestratorOverride | null;
  resolvedBackendModelsMap: Record<string, ModelOption[]>;
  backendLabels: Record<string, string>;
  compactPlannerBadge: string;
  onSwitchBackend: (backend: AgentBackendStatus) => void;
  onCreateSessionWithOtherBackend: () => void;
  onOpenBackendSettings: () => void;
  onStop: () => void;
  onSteerSend: () => void;
  onSend: () => void;
}

export const ComposerToolbar = memo(function ComposerToolbar({
  session,
  isBotOnlySession = false,
  lockedByPendingPlan,
  isRunning,
  isBlankSession,
  hasContent,
  text,
  hasReferenceImages,
  voiceEnabled,
  dictating,
  openPopover,
  setOpenPopover,
  onClosePopover,
  clipboardHistory,
  clipboardQuery,
  filteredClipboard,
  onClipboardQueryChange,
  onClearClipboardHistory,
  onInsertClipboardEntry,
  onPickAttachments,
  onToggleDictating,
  onSubmitImageGenPrompt,
  onFillImageGenPrompt,
  customModes,
  activeCustomMode,
  modeLabel,
  permLabel,
  onSelectBuiltinMode,
  onSelectCustomMode,
  onSelectPermissionMode,
  backends,
  enabledConfiguredProviders,
  activeBackend,
  effectiveBackendId,
  showBackendChip,
  isAgySessionBackend,
  effectiveSessionModelId,
  selectableModels,
  activeModel,
  defaultModelChipLabel,
  isCustomOrch,
  isCloudOrch,
  thoughtLevels,
  activeThought,
  effectiveOrchPair,
  orchestratorModels,
  sessionOrchOverride,
  resolvedBackendModelsMap,
  backendLabels,
  compactPlannerBadge,
  onSwitchBackend,
  onCreateSessionWithOtherBackend,
  onOpenBackendSettings,
  onStop,
  onSteerSend,
  onSend,
}: ComposerToolbarProps) {
  const { t } = useTranslation();
  const [showBotAgentControls, setShowBotAgentControls] = useState(false);

  useEffect(() => {
    void session.id;
    setShowBotAgentControls(false);
  }, [session.id]);

  const showAgentControls =
    !isBotOnlySession ||
    showBotAgentControls ||
    session.mode !== "agent" ||
    Boolean(session.customModeId);

  return (
    <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-[var(--border-subtle)]/80 pt-2">
      <div className="flex min-w-0 shrink items-center gap-0.5">
        <button
          type="button"
          disabled={lockedByPendingPlan}
          onClick={onPickAttachments}
          title={t("attachFiles")}
          aria-label={t("attachFiles")}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
        >
          <Paperclip className="h-3.5 w-3.5" />
        </button>

        {voiceEnabled && (
          <button
            type="button"
            disabled={lockedByPendingPlan}
            onClick={onToggleDictating}
            title={dictating ? t("voiceMicStop") : t("voiceMicStart")}
            aria-label={dictating ? t("voiceMicStop") : t("voiceMicStart")}
            aria-pressed={dictating}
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
            aria-haspopup="dialog"
            aria-expanded={openPopover === "clipboard"}
            aria-label={t("clipboardHistoryTitle", {
              count: clipboardHistory.length,
            })}
            onClick={() => {
              onClipboardQueryChange("");
              setOpenPopover(openPopover === "clipboard" ? null : "clipboard");
            }}
            title={t("clipboardHistoryTitle", {
              count: clipboardHistory.length,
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
              aria-label={t("clipboardHistoryTitle", {
                count: clipboardHistory.length,
              })}
              className="absolute bottom-full left-0 z-40 mb-2 w-80 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
            >
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2 text-[11px]">
                <span className="font-semibold text-[var(--text-primary)]">
                  {t("clipboardHistoryTitle", {
                    count: clipboardHistory.length,
                  })}
                </span>
                {clipboardHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearClipboardHistory}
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
                  autoComplete="off"
                  aria-label={t("clipboardHistorySearch")}
                  value={clipboardQuery}
                  onChange={(e) => onClipboardQueryChange(e.target.value)}
                  placeholder={t("clipboardHistorySearch")}
                  className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-strong)]"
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
                      onClick={() => onInsertClipboardEntry(entry)}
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
          hasReferenceImages={hasReferenceImages}
          onToggle={() => setOpenPopover(openPopover === "imageGen" ? null : "imageGen")}
          onClose={onClosePopover}
          onSubmitPrompt={onSubmitImageGenPrompt}
          onFillPrompt={onFillImageGenPrompt}
        />

        {isBotOnlySession && (
          <button
            type="button"
            aria-expanded={showAgentControls}
            onClick={() => setShowBotAgentControls((prev) => !prev)}
            title={
              showAgentControls ? t("ltmBotHideAdvancedControls") : t("ltmBotShowAdvancedControls")
            }
            aria-label={
              showAgentControls ? t("ltmBotHideAdvancedControls") : t("ltmBotShowAdvancedControls")
            }
            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
              showAgentControls
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
        )}

        {showAgentControls && (
          <>
            <div className="mx-1 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

            {/* Mode Chip (Built-in + Custom Modes) */}
            <div className="relative shrink-0" data-composer-popover>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                aria-haspopup="menu"
                aria-expanded={openPopover === "mode"}
                onClick={() => setOpenPopover(openPopover === "mode" ? null : "mode")}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-medium transition-colors disabled:opacity-40 ${
                  openPopover === "mode"
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : activeCustomMode || session.mode !== "agent"
                      ? "bg-[var(--prism-chip-bg)] text-[var(--prism-1)] hover:bg-[var(--prism-1)]/20"
                      : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <span className="max-w-[88px] truncate">{modeLabel}</span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
              </button>
              {openPopover === "mode" && (
                <div
                  role="menu"
                  className="absolute bottom-full left-0 z-40 mb-2 max-h-80 w-64 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  {BUILTIN_MODE_OPTIONS.map(([mode, titleKey, descKey]) => (
                    <button
                      key={mode}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenPopover(null);
                        onSelectBuiltinMode(mode);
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
                            onSelectCustomMode(cm);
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
                aria-haspopup="menu"
                aria-expanded={openPopover === "perm"}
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
                  className="absolute bottom-full left-0 z-40 mb-2 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
                >
                  {session.mode === "goal" && (
                    <div className="mb-1 rounded-lg bg-[var(--status-warning)]/10 px-2.5 py-1.5 text-[10.5px] text-[var(--status-warning)]">
                      {t("permGoalHint")}
                    </div>
                  )}
                  {PERMISSION_MODE_OPTIONS.map(([perm, labelKey]) => (
                    <button
                      key={perm}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenPopover(null);
                        onSelectPermissionMode(perm);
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
          </>
        )}
      </div>

      <div className="flex min-w-0 shrink items-center gap-1">
        {/* Session Long-Term Memory Status & One-Click Pause Pill */}
        <SessionMemoryPill session={session} disabled={isRunning} />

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
            onClose={onClosePopover}
          />
        </div>

        {/* Quick Mid-Thread Agent Backend Switcher (adjacent to Model picker) */}
        {showBackendChip && (
          <div className="relative shrink-0" data-composer-popover>
            <button
              type="button"
              disabled={lockedByPendingPlan || isRunning}
              aria-haspopup="menu"
              aria-expanded={openPopover === "backend"}
              title={
                isRunning
                  ? t("backendChipRunningDisabled")
                  : isBlankSession
                    ? t("backendChipTitleBlank", {
                        label: activeBackend?.label ?? effectiveBackendId,
                      })
                    : t("backendChipTitleActive", {
                        label: activeBackend?.label ?? effectiveBackendId,
                      })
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
              <span className="inline-flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded bg-[var(--bg-hover)] px-1 font-mono text-[9.5px] font-semibold text-[var(--text-secondary)]">
                {getProviderShortBadge(activeBackend?.kind ?? "antigravity")}
              </span>
              <span className="max-w-[84px] truncate">
                {activeBackend?.label ?? effectiveBackendId}
              </span>
              <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
            </button>
            {openPopover === "backend" && (
              <div
                role="menu"
                className="absolute right-0 bottom-full z-40 mb-2 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {isBlankSession ? t("backendMenuTitleBlank") : t("backendMenuTitleSwitch")}
                </div>
                {(enabledConfiguredProviders.length > 0
                  ? enabledConfiguredProviders
                  : backends
                ).map((b) => {
                  const isCurrent = b.id === effectiveBackendId;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      role="menuitem"
                      disabled={!b.available || (!isCurrent && isRunning)}
                      onClick={() => {
                        setOpenPopover(null);
                        if (!isCurrent) onSwitchBackend(b);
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
                            b.available ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]"
                          }`}
                        />
                        <span className="inline-flex h-4 min-w-[20px] shrink-0 items-center justify-center rounded bg-[var(--bg-hover)] px-1 font-mono text-[9.5px] font-semibold text-[var(--text-secondary)]">
                          {getProviderShortBadge(b.kind)}
                        </span>
                        <span className="truncate">{b.label}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                        {isCurrent ? t("backendCurrentBadge") : b.kind}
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
                      onClick={() => {
                        setOpenPopover(null);
                        onCreateSessionWithOtherBackend();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{t("backendNewSessionWithOther")}</span>
                    </button>
                  </>
                )}
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover(null);
                    onOpenBackendSettings();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Settings className="h-3 w-3" />
                  <span>{t("backendManageAction")}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Combined Model × Reasoning Chip */}
        <div className="relative min-w-0 shrink" data-composer-popover>
          <button
            type="button"
            disabled={lockedByPendingPlan}
            aria-haspopup="dialog"
            aria-expanded={openPopover === "model"}
            title={activeModel?.name ?? defaultModelChipLabel}
            onClick={() => setOpenPopover(openPopover === "model" ? null : "model")}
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

          {openPopover === "model" && (
            <ModelPickerPopover
              session={session}
              effectiveBackendId={effectiveBackendId}
              activeBackend={activeBackend}
              isAgySessionBackend={isAgySessionBackend}
              effectiveSessionModelId={effectiveSessionModelId}
              selectableModels={selectableModels}
              activeModel={activeModel}
              defaultModelChipLabel={defaultModelChipLabel}
              isCustomOrch={isCustomOrch}
              isCloudOrch={isCloudOrch}
              thoughtLevels={thoughtLevels}
              activeThought={activeThought}
              effectiveOrchPair={effectiveOrchPair}
              sessionOrchOverride={sessionOrchOverride}
              enabledConfiguredProviders={enabledConfiguredProviders}
              resolvedBackendModelsMap={resolvedBackendModelsMap}
              backendLabels={backendLabels}
              isRunning={isRunning}
              onClose={onClosePopover}
            />
          )}
        </div>

        {/* Stop / Send primary action logic */}
        {isRunning && !hasContent ? (
          <button
            type="button"
            onClick={onStop}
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
                  onClick={onStop}
                  title={t("stop")}
                  aria-label={t("stop")}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--status-error)]/35 bg-[var(--status-error)]/10 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/20"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
                <button
                  type="button"
                  onClick={onSteerSend}
                  disabled={lockedByPendingPlan || !hasContent}
                  title={t("steerHint")}
                  className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/12 px-2.5 text-xs font-medium text-[var(--status-warning)] transition-colors hover:bg-[var(--status-warning)]/20 disabled:opacity-30"
                >
                  <Zap className="h-3 w-3" />
                  <span>{t("steerSend")}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onSend}
              disabled={lockedByPendingPlan || !hasContent}
              title={isRunning ? `${t("queueSend")} (${t("steerHint")})` : t("send")}
              aria-label={isRunning ? `${t("queueSend")} (${t("steerHint")})` : t("send")}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-neutral)] text-[var(--accent-contrast)] shadow-xs transition-[opacity,transform] hover:opacity-90 active:scale-95 disabled:opacity-30 disabled:active:scale-100"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
    </div>
  );
});
