import {
  type CustomSubagent,
  extractMemoryAttributionFromPayload,
  extractSpeakerBotFromPayload,
  type ModelOption,
  parseSessionContextRefs,
  type Session,
  stripSessionContextRefTokens,
  type Turn,
} from "@agy-desktop/shared";
import {
  Bot,
  ChevronDown,
  ChevronRight,
  History,
  Link2,
  Minimize2,
  Pencil,
  Play,
  Star,
  X,
} from "lucide-react";
import {
  type Dispatch,
  Fragment,
  memo,
  type RefObject,
  type SetStateAction,
  useCallback,
  useMemo,
} from "react";
import { useTranslation } from "react-i18next";
import type { anchorResolvedPlansToBlocks } from "../../../lib/planTimeline.ts";
import { useAppStore } from "../../../stores/appStore.ts";
import { PlanApprovalBar } from "../../approvals/index.ts";
import { type AppStoreState, formatDuration, type TurnFooterData } from "../chatPaneUtils.ts";
import { FileAttachmentCard } from "../FileAttachmentCard.tsx";
import { ImageAttachmentThumb } from "../ImageAttachmentThumb.tsx";
import { MarkdownRenderer } from "../MarkdownRenderer.tsx";
import { PeerWakeupBar, parsePeerWakeupMessage } from "../PeerWakeupCard.tsx";
import type { RewindTarget } from "../RewindTurnModal.tsx";
import {
  DelegatedWakeupBar,
  extractInlineSubagentMention,
  parseDelegatedWakeupMessage,
} from "../SubagentChatCard.tsx";
import { TurnEditSummaryCard } from "../TurnEditSummaryCard.tsx";
import { TurnProcessDisclosure } from "../TurnProcessDisclosure.tsx";
import { type TranscriptSegment, toProjectRelativePath } from "../turnProcessModel.ts";
import { VisualRenderCard } from "../VisualRenderCard.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { MemoryAttributionBadge } from "./MemoryAttributionBadge.tsx";
import { TurnMetaFooter } from "./TurnMetaFooter.tsx";

export interface TranscriptSegmentListProps {
  activeSessionId: string;
  activeSessionModelId: string | null | undefined;
  activeSessionPermissionMode: Session["permissionMode"];
  defaultModelId: string | null | undefined;
  visibleSegments: TranscriptSegment[];
  anchoredResolvedPlans: ReturnType<typeof anchorResolvedPlansToBlocks>;
  showBookmarksOnly: boolean;
  bookmarkedSet: Set<string>;
  turnById: Map<string, Turn>;
  turnFooterByLastBlockId: Map<string, TurnFooterData>;
  userTextByTurnId: Map<string, string>;
  userBlockByTurnId: Map<string, string>;
  snapshotTurnIds: Set<string>;
  highlightBlockId: string | null;
  isRunning: boolean;
  effectiveWorkspacePath: string | null;
  autoCollapseThinking: boolean;
  autoTranslateThinking: boolean;
  resolvedIsDark: boolean;
  availableModelCatalog: ModelOption[];
  subagents: CustomSubagent[];
  editingBlockId: string | null;
  editDraft: string;
  submittingEdit: boolean;
  expandedCompactions: Record<string, boolean>;
  dismissedErrorIds: Record<string, boolean>;
  blockRefs: RefObject<Map<string, HTMLDivElement>>;
  userMessageRefs: RefObject<Map<string, HTMLDivElement>>;
  onOpenFile: AppStoreState["openFileInWorkPanel"];
  onRegenerateTurn: AppStoreState["regenerateTurn"];
  onToggleBookmark: AppStoreState["toggleBookmarkBlock"];
  onCopySessionRef: AppStoreState["copySessionRef"];
  onJumpToSessionBlock: AppStoreState["jumpToSessionBlock"];
  onBranchAndEditPrompt: AppStoreState["branchAndEditPrompt"];
  onResolvePlan: AppStoreState["resolvePlan"];
  onSetRewindTarget: Dispatch<SetStateAction<RewindTarget | null>>;
  onSetEditingBlockId: Dispatch<SetStateAction<string | null>>;
  onSetEditDraft: Dispatch<SetStateAction<string>>;
  onSetSubmittingEdit: Dispatch<SetStateAction<boolean>>;
  onSetExpandedCompactions: Dispatch<SetStateAction<Record<string, boolean>>>;
  onSetDismissedErrorIds: Dispatch<SetStateAction<Record<string, boolean>>>;
  onContinueAfterError: () => Promise<void>;
}

const SessionRefChip = memo(function SessionRefChip({
  sessionId,
  blockId,
  onJumpToSessionBlock,
}: {
  sessionId: string;
  blockId?: string;
  onJumpToSessionBlock: AppStoreState["jumpToSessionBlock"];
}) {
  const { t } = useTranslation();
  const title = useAppStore((s) => s.sessions.find((item) => item.id === sessionId)?.title ?? null);
  return (
    <button
      type="button"
      title={t("crossSessionRefBadgeTooltip")}
      onClick={() => void onJumpToSessionBlock(sessionId, blockId)}
      className="inline-flex max-w-full items-center gap-1 rounded-full border border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--status-approval)] transition-colors hover:border-[var(--status-approval)] hover:bg-[var(--status-approval)]/15"
    >
      <Link2 className="h-3 w-3 shrink-0 text-[var(--status-approval)]" />
      <span className="max-w-[200px] truncate">{title ?? sessionId.slice(0, 12)}</span>
      {blockId && (
        <span className="shrink-0 rounded-full bg-[var(--status-approval-soft)] px-1.5 py-px text-[9.5px] font-medium text-[var(--status-approval)]">
          {t("composerSessionChipFocused")}
        </span>
      )}
    </button>
  );
});

export const TranscriptSegmentList = memo(function TranscriptSegmentList({
  activeSessionId,
  activeSessionModelId,
  activeSessionPermissionMode,
  defaultModelId,
  visibleSegments,
  anchoredResolvedPlans,
  showBookmarksOnly,
  bookmarkedSet,
  turnById,
  turnFooterByLastBlockId,
  userTextByTurnId,
  userBlockByTurnId,
  snapshotTurnIds,
  highlightBlockId,
  isRunning,
  effectiveWorkspacePath,
  autoCollapseThinking,
  autoTranslateThinking,
  resolvedIsDark,
  availableModelCatalog,
  subagents,
  editingBlockId,
  editDraft,
  submittingEdit,
  expandedCompactions,
  dismissedErrorIds,
  blockRefs,
  userMessageRefs,
  onOpenFile,
  onRegenerateTurn,
  onToggleBookmark,
  onCopySessionRef,
  onJumpToSessionBlock,
  onBranchAndEditPrompt,
  onResolvePlan,
  onSetRewindTarget,
  onSetEditingBlockId,
  onSetEditDraft,
  onSetSubmittingEdit,
  onSetExpandedCompactions,
  onSetDismissedErrorIds,
  onContinueAfterError,
}: TranscriptSegmentListProps) {
  const { t } = useTranslation();
  const setWorkPanelTab = useAppStore((s) => s.setWorkPanelTab);
  const handleOpenReview = useCallback(() => {
    setWorkPanelTab("review");
  }, [setWorkPanelTab]);

  const changedPathsByTurnId = useMemo(() => {
    const map = new Map<string, string[]>();
    const seenByTurn = new Map<string, Set<string>>();

    const pushPath = (turnId: string, raw: unknown) => {
      if (typeof raw !== "string" || !raw.trim()) return;
      const rel = toProjectRelativePath(raw, effectiveWorkspacePath).replace(/^\.\//, "");
      if (!rel || rel === ".") return;
      let seen = seenByTurn.get(turnId);
      if (!seen) {
        seen = new Set<string>();
        seenByTurn.set(turnId, seen);
      }
      const key = rel.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const list = map.get(turnId);
      if (list) {
        list.push(rel);
      } else {
        map.set(turnId, [rel]);
      }
    };

    const isNonEditToolItem = (kind: string | undefined, category?: string) => {
      if (category === "command" || category === "read" || category === "search") return true;
      return typeof kind === "string" && kind.trim().toLowerCase() === "execute";
    };

    for (const seg of visibleSegments) {
      if (seg.type === "process" && seg.turnId) {
        for (const entry of seg.entries) {
          if (entry.kind === "tool") {
            if (isNonEditToolItem(entry.item.tool.kind, entry.item.category)) continue;
            const explicit = entry.item.tool.changedPaths ?? [];
            if (explicit.length > 0) {
              for (const p of explicit) pushPath(seg.turnId, p);
            } else if (entry.item.category === "edit") {
              for (const p of entry.item.relativePaths) pushPath(seg.turnId, p);
            }
          } else if (entry.kind === "tool_batch") {
            for (const item of entry.items) {
              if (isNonEditToolItem(item.tool.kind, item.category)) continue;
              for (const p of item.tool.changedPaths ?? []) pushPath(seg.turnId, p);
            }
          }
        }
      } else if (seg.type === "block" && seg.block.kind === "tool_call" && seg.block.turnId) {
        const payload = seg.block.payload as Record<string, unknown>;
        if (isNonEditToolItem(typeof payload.kind === "string" ? payload.kind : undefined)) {
          continue;
        }
        const rawChanged = payload.changedPaths;
        if (Array.isArray(rawChanged)) {
          for (const p of rawChanged) pushPath(seg.block.turnId, p);
        }
      }
    }

    return map;
  }, [effectiveWorkspacePath, visibleSegments]);

  const renderTurnEditSummary = (turnFooter: TurnFooterData | undefined) => {
    if (!turnFooter || turnFooter.turn.status === "running") return null;
    const paths = changedPathsByTurnId.get(turnFooter.turn.id);
    if (!paths || paths.length === 0) return null;
    return (
      <TurnEditSummaryCard
        sessionId={activeSessionId}
        turnId={turnFooter.turn.id}
        changedPaths={paths}
        projectPath={effectiveWorkspacePath}
        onOpenReview={handleOpenReview}
      />
    );
  };

  return (
    <>
      {visibleSegments.map((segment) => {
        const anchorBlockId =
          segment.type === "process"
            ? segment.lastBlockId
            : segment.type === "visual_render"
              ? segment.blockId
              : segment.block.id;
        const anchoredPlansHere = anchoredResolvedPlans.byAnchorBlockId.get(anchorBlockId);
        const segmentNode = (() => {
          if (segment.type === "process") {
            if (showBookmarksOnly && !segment.blockIds.some((bid) => bookmarkedSet.has(bid))) {
              return null;
            }
            const turn = segment.turnId ? turnById.get(segment.turnId) : undefined;
            const turnFooter = turnFooterByLastBlockId.get(segment.lastBlockId);
            const hasHighlighted = Boolean(
              highlightBlockId && segment.blockIds.includes(highlightBlockId),
            );
            const origUserText = turnFooter ? userTextByTurnId.get(turnFooter.turn.id) : undefined;
            const footerRegenerate =
              turnFooter && origUserText
                ? (modelId?: string) => {
                    void onRegenerateTurn(
                      activeSessionId,
                      turnFooter.turn.id,
                      origUserText,
                      modelId ? { modelId } : undefined,
                    );
                  }
                : undefined;
            const footerUserBlockId = turnFooter
              ? userBlockByTurnId.get(turnFooter.turn.id)
              : undefined;
            const footerRewind =
              turnFooter && footerUserBlockId
                ? () =>
                    onSetRewindTarget({
                      blockId: footerUserBlockId,
                      turnId: turnFooter.turn.id,
                      turnSeq: turnFooter.turn.seq,
                      promptPreview: (origUserText ?? "").slice(0, 200),
                      hasFileSnapshot: Boolean(
                        effectiveWorkspacePath && snapshotTurnIds.has(turnFooter.turn.id),
                      ),
                    })
                : undefined;
            const isBookmarked = bookmarkedSet.has(segment.lastBlockId);
            return (
              <div
                key={segment.key}
                ref={(el) => {
                  if (el) {
                    for (const bid of segment.blockIds) blockRefs.current.set(bid, el);
                  } else {
                    for (const bid of segment.blockIds) blockRefs.current.delete(bid);
                  }
                }}
                className={
                  hasHighlighted
                    ? "group rounded-xl ring-2 ring-[var(--status-running)] bg-[var(--status-running)]/10 transition-all"
                    : "group"
                }
              >
                <TurnProcessDisclosure
                  entries={segment.entries}
                  summary={segment.summary}
                  isActive={Boolean(
                    !segment.sealedBySteer && turn?.status === "running" && isRunning,
                  )}
                  turnStatus={segment.sealedBySteer ? "completed" : turn?.status}
                  forceReveal={hasHighlighted}
                  projectPath={effectiveWorkspacePath}
                  autoCollapseThinking={autoCollapseThinking}
                  autoTranslateThinking={autoTranslateThinking}
                  startedAt={segment.startedAt ?? turn?.startedAt}
                  durationLabel={
                    segment.startedAt !== undefined
                      ? formatDuration(segment.startedAt, segment.endedAt ?? null)
                      : turn
                        ? formatDuration(turn.startedAt, turn.endedAt)
                        : undefined
                  }
                  onOpenFile={onOpenFile}
                />
                {renderTurnEditSummary(turnFooter)}
                {turnFooter && (
                  <TurnMetaFooter
                    turn={turnFooter.turn}
                    copyText={turnFooter.copyText}
                    models={availableModelCatalog}
                    currentModelId={activeSessionModelId ?? defaultModelId}
                    onRegenerate={footerRegenerate}
                    disabledRegenerate={isRunning}
                    bookmarked={isBookmarked}
                    onToggleBookmark={() => onToggleBookmark(activeSessionId, segment.lastBlockId)}
                    onRewind={footerRewind}
                    onCopySessionRef={() =>
                      void onCopySessionRef(activeSessionId, segment.lastBlockId)
                    }
                  />
                )}
              </div>
            );
          }

          if (segment.type === "visual_render") {
            if (showBookmarksOnly && !bookmarkedSet.has(segment.blockId)) {
              return null;
            }
            const turnFooter = turnFooterByLastBlockId.get(segment.blockId);
            const isHighlighted = highlightBlockId === segment.blockId;
            const origUserText = turnFooter ? userTextByTurnId.get(turnFooter.turn.id) : undefined;
            const footerRegenerate =
              turnFooter && origUserText
                ? (modelId?: string) => {
                    void onRegenerateTurn(
                      activeSessionId,
                      turnFooter.turn.id,
                      origUserText,
                      modelId ? { modelId } : undefined,
                    );
                  }
                : undefined;
            const footerUserBlockId = turnFooter
              ? userBlockByTurnId.get(turnFooter.turn.id)
              : undefined;
            const footerRewind =
              turnFooter && footerUserBlockId
                ? () =>
                    onSetRewindTarget({
                      blockId: footerUserBlockId,
                      turnId: turnFooter.turn.id,
                      turnSeq: turnFooter.turn.seq,
                      promptPreview: (origUserText ?? "").slice(0, 200),
                      hasFileSnapshot: Boolean(
                        effectiveWorkspacePath && snapshotTurnIds.has(turnFooter.turn.id),
                      ),
                    })
                : undefined;
            const isBookmarked = bookmarkedSet.has(segment.blockId);
            return (
              <div
                key={segment.key}
                ref={(el) => {
                  if (el) blockRefs.current.set(segment.blockId, el);
                  else blockRefs.current.delete(segment.blockId);
                }}
                className={
                  isHighlighted
                    ? "group rounded-xl ring-2 ring-[var(--status-running)] bg-[var(--status-running)]/10 transition-all"
                    : "group"
                }
              >
                <VisualRenderCard
                  reference={segment.reference}
                  isDark={resolvedIsDark}
                  status={segment.status}
                />
                {renderTurnEditSummary(turnFooter)}
                {turnFooter && (
                  <TurnMetaFooter
                    turn={turnFooter.turn}
                    copyText={turnFooter.copyText}
                    models={availableModelCatalog}
                    currentModelId={activeSessionModelId ?? defaultModelId}
                    onRegenerate={footerRegenerate}
                    disabledRegenerate={isRunning}
                    bookmarked={isBookmarked}
                    onToggleBookmark={() => onToggleBookmark(activeSessionId, segment.blockId)}
                    onRewind={footerRewind}
                    onCopySessionRef={() => void onCopySessionRef(activeSessionId, segment.blockId)}
                  />
                )}
              </div>
            );
          }

          const block = segment.block;
          if (showBookmarksOnly && !bookmarkedSet.has(block.id)) {
            return null;
          }
          const payload = block.payload as Record<string, unknown>;
          const turnFooter = turnFooterByLastBlockId.get(block.id);
          const isHighlighted = highlightBlockId === block.id;
          const highlightClass = isHighlighted
            ? "rounded-xl ring-2 ring-[var(--status-running)] bg-[var(--status-running)]/10 transition-all"
            : "";
          const setBlockRef = (el: HTMLDivElement | null) => {
            if (el) blockRefs.current.set(block.id, el);
            else blockRefs.current.delete(block.id);
          };
          const origUserText = turnFooter ? userTextByTurnId.get(turnFooter.turn.id) : undefined;
          const footerRegenerate =
            turnFooter && origUserText
              ? (modelId?: string) => {
                  void onRegenerateTurn(
                    activeSessionId,
                    turnFooter.turn.id,
                    origUserText,
                    modelId ? { modelId } : undefined,
                  );
                }
              : undefined;
          const footerUserBlockId = turnFooter
            ? userBlockByTurnId.get(turnFooter.turn.id)
            : undefined;
          const footerRewind =
            turnFooter && footerUserBlockId
              ? () =>
                  onSetRewindTarget({
                    blockId: footerUserBlockId,
                    turnId: turnFooter.turn.id,
                    turnSeq: turnFooter.turn.seq,
                    promptPreview: (origUserText ?? "").slice(0, 200),
                    hasFileSnapshot: Boolean(
                      effectiveWorkspacePath && snapshotTurnIds.has(turnFooter.turn.id),
                    ),
                  })
              : undefined;
          const isBookmarked = bookmarkedSet.has(block.id);

          if (block.role === "user" && block.kind === "text") {
            const text = typeof payload.text === "string" ? payload.text : "";
            if (parseDelegatedWakeupMessage(text)) {
              return (
                <div key={block.id} ref={setBlockRef} className={highlightClass}>
                  <DelegatedWakeupBar text={text} />
                </div>
              );
            }
            if (parsePeerWakeupMessage(text)) {
              return (
                <div key={block.id} ref={setBlockRef} className={highlightClass}>
                  <PeerWakeupBar text={text} />
                </div>
              );
            }
            const steered = Boolean(payload.steered);
            const isEditingHere = editingBlockId === block.id;
            return (
              <div
                key={block.id}
                data-block-id={block.id}
                ref={(el) => {
                  setBlockRef(el);
                  if (el) userMessageRefs.current.set(block.id, el);
                  else userMessageRefs.current.delete(block.id);
                }}
                className={`group flex flex-col items-end gap-1 ${highlightClass}`}
              >
                {isEditingHere ? (
                  <div className="w-full max-w-[85%] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 pt-3 pb-2.5 shadow-sm transition-colors focus-within:border-[var(--accent-neutral)]">
                    <textarea
                      rows={3}
                      aria-label={t("editMessage")}
                      autoComplete="off"
                      value={editDraft}
                      onChange={(e) => onSetEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          onSetEditingBlockId(null);
                          onSetEditDraft("");
                        } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          if (!editDraft.trim() || submittingEdit) return;
                          onSetSubmittingEdit(true);
                          const nextText = editDraft;
                          onSetEditingBlockId(null);
                          void onBranchAndEditPrompt(activeSessionId, block.id, nextText).finally(
                            () => onSetSubmittingEdit(false),
                          );
                        }
                      }}
                      className="w-full resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-3 py-2 text-[13.5px] leading-relaxed text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-strong)]"
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {t("editSubmitHint")}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onSetEditingBlockId(null);
                            onSetEditDraft("");
                          }}
                          className="rounded-md px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {t("cancel")}
                        </button>
                        <button
                          type="button"
                          disabled={submittingEdit || !editDraft.trim()}
                          onClick={() => {
                            if (!editDraft.trim() || submittingEdit) return;
                            onSetSubmittingEdit(true);
                            const nextText = editDraft;
                            onSetEditingBlockId(null);
                            void onBranchAndEditPrompt(activeSessionId, block.id, nextText).finally(
                              () => onSetSubmittingEdit(false),
                            );
                          }}
                          className="rounded-md bg-[var(--accent-neutral)] px-3 py-1 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
                        >
                          {t("editSaveAndResend")}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {(() => {
                      const inlineSub = extractInlineSubagentMention(
                        text,
                        subagents,
                        availableModelCatalog,
                      );
                      const sessionRefs = parseSessionContextRefs(text);
                      const baseDisplayText = inlineSub?.cleanedText || text;
                      const displayUserText =
                        sessionRefs.length > 0
                          ? stripSessionContextRefTokens(baseDisplayText)
                          : baseDisplayText;
                      return (
                        <div className="selectable-content max-w-[85%] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)] shadow-2xs">
                          {sessionRefs.length > 0 && (
                            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                              {sessionRefs.map((ref) => (
                                <SessionRefChip
                                  key={`${ref.sessionId}:${ref.blockId ?? ""}`}
                                  sessionId={ref.sessionId}
                                  blockId={ref.blockId}
                                  onJumpToSessionBlock={onJumpToSessionBlock}
                                />
                              ))}
                            </div>
                          )}
                          {inlineSub && (
                            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/90 px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                                <Bot className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                                <span>{inlineSub.name}</span>
                                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                  Task({inlineSub.slug})
                                </span>
                                {inlineSub.modelName && (
                                  <span className="text-[10px] text-[var(--text-secondary)]">
                                    · {inlineSub.modelName}
                                  </span>
                                )}
                              </span>
                            </div>
                          )}
                          {steered && (
                            <span className="mr-1.5 inline-block rounded-full bg-[var(--status-running)]/15 px-2 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
                              {t("steeredBadge")}
                            </span>
                          )}
                          {Array.isArray(payload.attachments) && payload.attachments.length > 0 && (
                            <div className="mb-2 flex flex-wrap items-start gap-2">
                              {(
                                payload.attachments as Array<{
                                  name?: string;
                                  type?: string;
                                  path?: string;
                                  mimeType?: string;
                                }>
                              ).map((att) =>
                                att.type === "image" ? (
                                  <ImageAttachmentThumb
                                    key={`img:${att.path ?? att.name ?? ""}`}
                                    attachment={att}
                                    workspacePath={effectiveWorkspacePath}
                                    variant="bubble"
                                  />
                                ) : (
                                  <FileAttachmentCard
                                    key={`${att.type ?? "file"}:${att.path ?? att.name ?? ""}`}
                                    attachment={att}
                                    workspacePath={effectiveWorkspacePath}
                                    variant="bubble"
                                  />
                                ),
                              )}
                            </div>
                          )}
                          {displayUserText}
                        </div>
                      );
                    })()}
                    <div className="mt-0.5 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        disabled={isRunning || submittingEdit}
                        onClick={() => {
                          onSetEditingBlockId(block.id);
                          onSetEditDraft(text);
                        }}
                        title={t("editMessage")}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        <Pencil className="h-3 w-3" />
                        <span>{t("editMessage")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => {
                          const turn = block.turnId ? turnById.get(block.turnId) : undefined;
                          onSetRewindTarget({
                            blockId: block.id,
                            turnId: block.turnId ?? null,
                            turnSeq: turn?.seq ?? null,
                            promptPreview: text.slice(0, 200),
                            hasFileSnapshot: Boolean(
                              effectiveWorkspacePath &&
                                block.turnId &&
                                snapshotTurnIds.has(block.turnId),
                            ),
                          });
                        }}
                        title={t("rewindBtnTooltip")}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        <History className="h-3 w-3" />
                        <span>{t("rewindBtn")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onCopySessionRef(activeSessionId, block.id)}
                        title={t("copyMessageSessionRefTooltip")}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Link2 className="h-3 w-3" />
                        <span>{t("copyMessageSessionRef")}</span>
                      </button>
                      <CopyButton
                        text={text}
                        imagePaths={
                          Array.isArray(payload.attachments)
                            ? (
                                payload.attachments as Array<{
                                  type?: string;
                                  path?: string;
                                }>
                              )
                                .filter(
                                  (att): att is { type: "image"; path: string } =>
                                    att.type === "image" &&
                                    typeof att.path === "string" &&
                                    att.path.trim().length > 0,
                                )
                                .map((att) => att.path)
                            : undefined
                        }
                        workspacePath={effectiveWorkspacePath}
                      />
                    </div>
                  </>
                )}
              </div>
            );
          }

          if (block.kind === "compaction") {
            const summary = typeof payload.summary === "string" ? payload.summary : "";
            const count = Number(payload.compactedBlockCount ?? 0);
            const before = Number(payload.estimatedTokensBefore ?? 0);
            const after = Number(payload.estimatedTokensAfter ?? 0);
            const strategy =
              payload.strategy === "llm" || payload.strategy === "fallback"
                ? payload.strategy
                : null;
            const isOpen = Boolean(expandedCompactions[block.id]);
            return (
              <div
                key={block.id}
                ref={setBlockRef}
                className={`my-2 select-none ${highlightClass}`}
              >
                <div className="flex items-center gap-2">
                  <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
                  <button
                    type="button"
                    onClick={() =>
                      onSetExpandedCompactions((prev) => ({
                        ...prev,
                        [block.id]: !prev[block.id],
                      }))
                    }
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-3 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <Minimize2 className="h-3 w-3 text-[var(--status-running)]" />
                    {strategy && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                          strategy === "llm"
                            ? "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                            : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                        }`}
                      >
                        {strategy === "llm"
                          ? t("compactStrategyLlm")
                          : t("compactStrategyFallback")}
                      </span>
                    )}
                    <span className="tabular-nums">
                      {t("compactDividerLabel", { count, before, after })}
                    </span>
                    {isOpen ? (
                      <ChevronDown className="h-3 w-3" />
                    ) : (
                      <ChevronRight className="h-3 w-3" />
                    )}
                  </button>
                  <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
                </div>
                {isOpen && summary && (
                  <div className="selectable-content mt-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3 text-xs text-[var(--text-secondary)]">
                    <MarkdownRenderer content={summary} />
                  </div>
                )}
              </div>
            );
          }

          if (block.kind === "text") {
            const text = typeof payload.text === "string" ? payload.text : "";
            const isError = Boolean(payload.isError);
            if (isError) {
              if (dismissedErrorIds[block.id]) return null;
              return (
                <div
                  key={block.id}
                  ref={setBlockRef}
                  role="alert"
                  className={`rounded-xl border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3.5 py-2.5 text-xs text-[var(--status-error)] ${highlightClass}`}
                >
                  <div className="selectable-content whitespace-pre-wrap">{text}</div>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onContinueAfterError()}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
                    >
                      <Play className="h-3 w-3" />
                      <span>{t("continueAction")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onSetDismissedErrorIds((prev) => ({ ...prev, [block.id]: true }))
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--status-error)]/30 px-2 py-1 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                    >
                      <X className="h-3 w-3" />
                      <span>{t("dismiss")}</span>
                    </button>
                  </div>
                </div>
              );
            }
            const memoryAttribution = extractMemoryAttributionFromPayload(payload);
            const speakerBot = extractSpeakerBotFromPayload(payload);
            return (
              <div
                key={block.id}
                ref={setBlockRef}
                className={`group ${highlightClass ? highlightClass : "agy-transcript-item"}`}
              >
                {speakerBot && (
                  <div className="mb-1.5 flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--status-accent)]">
                      <Bot className="h-3 w-3 shrink-0" />
                      <span>{speakerBot.botName}</span>
                    </span>
                  </div>
                )}
                {memoryAttribution && <MemoryAttributionBadge attribution={memoryAttribution} />}
                <MarkdownRenderer content={text} />
                {renderTurnEditSummary(turnFooter)}
                {turnFooter ? (
                  <TurnMetaFooter
                    turn={turnFooter.turn}
                    copyText={turnFooter.copyText}
                    models={availableModelCatalog}
                    currentModelId={activeSessionModelId ?? defaultModelId}
                    onRegenerate={footerRegenerate}
                    disabledRegenerate={isRunning}
                    bookmarked={isBookmarked}
                    onToggleBookmark={() => onToggleBookmark(activeSessionId, block.id)}
                    onRewind={footerRewind}
                    onCopySessionRef={() => void onCopySessionRef(activeSessionId, block.id)}
                  />
                ) : (
                  <div className="mt-1.5 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                    <CopyButton text={text} />
                    <button
                      type="button"
                      onClick={() => void onCopySessionRef(activeSessionId, block.id)}
                      title={t("copyMessageSessionRefTooltip")}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Link2 className="h-3 w-3" />
                      <span>{t("copyMessageSessionRef")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleBookmark(activeSessionId, block.id)}
                      title={isBookmarked ? t("bookmarkRemove") : t("bookmarkAdd")}
                      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-hover)] ${
                        isBookmarked
                          ? "text-[var(--status-warning)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Star className={`h-3 w-3 ${isBookmarked ? "fill-current" : ""}`} />
                    </button>
                  </div>
                )}
              </div>
            );
          }

          return null;
        })();
        if (!segmentNode) return null;
        if (!anchoredPlansHere || anchoredPlansHere.length === 0) {
          return segmentNode;
        }
        return (
          <Fragment key={`seg-plans-${anchorBlockId}`}>
            {segmentNode}
            {anchoredPlansHere.map((approval) => (
              <PlanApprovalBar
                key={approval.id}
                approval={approval}
                defaultPermissionMode={activeSessionPermissionMode}
                onResolve={(id, decision, perm) => void onResolvePlan(id, decision, perm)}
              />
            ))}
          </Fragment>
        );
      })}

      {/* Unanchored resolved plans only when transcript has no blocks at all */}
      {anchoredResolvedPlans.unanchored.map((approval) => (
        <PlanApprovalBar
          key={approval.id}
          approval={approval}
          defaultPermissionMode={activeSessionPermissionMode}
          onResolve={(id, decision, perm) => void onResolvePlan(id, decision, perm)}
        />
      ))}
    </>
  );
});
