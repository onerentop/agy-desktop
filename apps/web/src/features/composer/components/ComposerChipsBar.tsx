import type { AttachmentInput } from "@agy-desktop/shared";
import { FileText, Link2, X } from "lucide-react";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { FileAttachmentCard } from "../../../components/FileAttachmentCard.tsx";
import { ImageAttachmentThumb } from "../../../components/ImageAttachmentThumb.tsx";
import type { LargeTextChip, SessionContextChip } from "../composerUtils.ts";

export interface ComposerChipsBarProps {
  projectPath: string | null;
  lockedByPendingPlan: boolean;
  sessionChips: SessionContextChip[];
  largeTexts: LargeTextChip[];
  attachments: AttachmentInput[];
  onJumpToSessionBlock: (sessionId: string, blockId?: string) => void;
  onRemoveSessionChip: (key: string) => void;
  onToggleLargeTextExpand: (id: string) => void;
  onConvertLargeTextToPlain: (chip: LargeTextChip) => void;
  onRemoveLargeText: (id: string) => void;
  onRemoveAttachment: (path: string) => void;
}

export const ComposerChipsBar = memo(function ComposerChipsBar({
  projectPath,
  lockedByPendingPlan,
  sessionChips,
  largeTexts,
  attachments,
  onJumpToSessionBlock,
  onRemoveSessionChip,
  onToggleLargeTextExpand,
  onConvertLargeTextToPlain,
  onRemoveLargeText,
  onRemoveAttachment,
}: ComposerChipsBarProps) {
  const { t } = useTranslation();

  return (
    <>
      {/* Cross-Session Context Chips (T3 Code inspired) */}
      {sessionChips.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {sessionChips.map((chip) => (
            <div
              key={chip.key}
              title={t("composerSessionChipHint")}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--prism-1)]/35 bg-[var(--prism-chip-bg)] px-2.5 py-0.5 text-[11px] text-[var(--prism-1)] transition-colors hover:border-[var(--prism-1)]/55 hover:bg-[var(--prism-1)]/20"
            >
              <button
                type="button"
                onClick={() => onJumpToSessionBlock(chip.sessionId, chip.blockId)}
                className="inline-flex min-w-0 items-center gap-1 text-left hover:underline"
              >
                <Link2 className="h-3 w-3 shrink-0 text-[var(--prism-1)]" />
                <span className="max-w-[180px] truncate font-medium">{chip.title}</span>
                {chip.blockId && (
                  <span className="shrink-0 rounded-full bg-[var(--prism-1)]/20 px-1.5 py-px text-[9.5px] font-medium text-[var(--prism-1)]">
                    {t("composerSessionChipFocused")}
                  </span>
                )}
              </button>
              <button
                type="button"
                disabled={lockedByPendingPlan}
                aria-label={t("remove")}
                onClick={() => onRemoveSessionChip(chip.key)}
                className="rounded-full p-0.5 text-[var(--prism-1)]/75 transition-colors hover:bg-[var(--prism-1)]/20 hover:text-[var(--prism-1)] disabled:opacity-40"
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
                      onClick={() => onToggleLargeTextExpand(chip.id)}
                      className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {chip.expanded ? t("largeTextCollapse") : t("largeTextExpand")}
                    </button>
                    <button
                      type="button"
                      onClick={() => onConvertLargeTextToPlain(chip)}
                      className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {t("largeTextToPlain")}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveLargeText(chip.id)}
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
                onRemove={lockedByPendingPlan ? undefined : () => onRemoveAttachment(att.path)}
              />
            ) : (
              <FileAttachmentCard
                key={att.path}
                attachment={att}
                workspacePath={projectPath}
                variant="composer"
                onRemove={lockedByPendingPlan ? undefined : () => onRemoveAttachment(att.path)}
              />
            ),
          )}
        </div>
      )}
    </>
  );
});
