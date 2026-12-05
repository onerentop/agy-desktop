import {
  ArrowLeft,
  AtSign,
  Check,
  Code,
  Copy,
  Eye,
  FileCode2,
  Globe,
  Loader2,
  Pencil,
  Save,
  Sparkles,
} from "lucide-react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { FileAttachmentCard } from "../../../components/FileAttachmentCard.tsx";
import { ImageLightboxModal } from "../../../components/ImageLightboxModal.tsx";
import { MarkdownRenderer } from "../../../components/MarkdownRenderer.tsx";
import { FileTypeIcon } from "./FileTypeIcon.tsx";
import { inferLanguageFromPath, splitPathDirAndBase } from "./fileUtils.ts";
import { HighlightedFileCodeView } from "./HighlightedFileCodeView.tsx";

export interface FileReaderPaneProps {
  isWideLayout: boolean;
  effectiveRoot: string;
  selectedFile: string | null;
  fileContent: string;
  loadingFile: boolean;
  editDraft: string;
  isEditing: boolean;
  savingFile: boolean;
  hasUnsavedChanges: boolean;
  mdViewMode: "rendered" | "source";
  isSelectedImage: boolean;
  isSelectedOfficeDoc: boolean;
  isSelectedMarkdown: boolean;
  imagePreviewUrl: string | null;
  imageLightboxOpen: boolean;
  readError: string | null;
  copiedPath: boolean;
  lineStart: string;
  lineEnd: string;
  parsedLineStart: number | null;
  parsedLineEnd: number | null;
  jumpNonce: number;
  editorRef: RefObject<HTMLTextAreaElement | null>;
  onCloseReader: () => void;
  onMdViewModeChange: (mode: "rendered" | "source") => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onEditDraftChange: (value: string) => void;
  onInsertAtPath: () => void;
  onCopyPath: (path: string) => void;
  onLineStartChange: (value: string) => void;
  onLineEndChange: (value: string) => void;
  onSelectLine: (lineNo: number, extendRange: boolean) => void;
  onSendSelectionToAi: () => void;
  onOpenHtmlPreview: (rootPath: string, relPath: string) => void;
  onOpenImageLightbox: () => void;
  onCloseImageLightbox: () => void;
  onPreviewDocument: (params: { filePath: string; workspacePath: string; title: string }) => void;
}

export function FileReaderPane({
  isWideLayout,
  effectiveRoot,
  selectedFile,
  fileContent,
  loadingFile,
  editDraft,
  isEditing,
  savingFile,
  hasUnsavedChanges,
  mdViewMode,
  isSelectedImage,
  isSelectedOfficeDoc,
  isSelectedMarkdown,
  imagePreviewUrl,
  imageLightboxOpen,
  readError,
  copiedPath,
  lineStart,
  lineEnd,
  parsedLineStart,
  parsedLineEnd,
  jumpNonce,
  editorRef,
  onCloseReader,
  onMdViewModeChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onEditDraftChange,
  onInsertAtPath,
  onCopyPath,
  onLineStartChange,
  onLineEndChange,
  onSelectLine,
  onSendSelectionToAi,
  onOpenHtmlPreview,
  onOpenImageLightbox,
  onCloseImageLightbox,
  onPreviewDocument,
}: FileReaderPaneProps) {
  const { t } = useTranslation();

  if (!selectedFile) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[var(--bg-canvas)] p-6 text-center text-xs text-[var(--text-muted)]">
        <FileCode2 className="h-7 w-7 opacity-30" />
        <span>{t("selectFileHint")}</span>
      </div>
    );
  }

  const selectedMeta = splitPathDirAndBase(selectedFile);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Drawer / Reader Top Header Bar */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {!isWideLayout && (
            <button
              type="button"
              onClick={onCloseReader}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t("files")}</span>
            </button>
          )}
          <div className="flex min-w-0 items-center gap-1.5" title={selectedFile}>
            <FileTypeIcon name={selectedMeta.base} />
            <span className="truncate font-mono text-[12px] font-semibold text-[var(--text-primary)]">
              {selectedMeta.base}
            </span>
            {hasUnsavedChanges && (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warning)]"
                title={t("filesTabSaveBtn")}
              />
            )}
          </div>
        </div>

        {/* Primary Action Buttons */}
        <div className="flex shrink-0 items-center gap-1">
          {!isSelectedImage && !isSelectedOfficeDoc && (
            <>
              {/* Markdown Preview / Source Segmented Switch */}
              {isSelectedMarkdown && !isEditing && (
                <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => onMdViewModeChange("rendered")}
                    className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 transition-colors ${
                      mdViewMode === "rendered"
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Eye className="h-2.5 w-2.5" />
                    <span>{t("filesTabRenderedBtn")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onMdViewModeChange("source")}
                    className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 transition-colors ${
                      mdViewMode === "source"
                        ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Code className="h-2.5 w-2.5" />
                    <span>{t("filesTabSourceBtn")}</span>
                  </button>
                </div>
              )}

              {/* Edit / Save / Cancel */}
              {isEditing ? (
                <>
                  <button
                    type="button"
                    disabled={savingFile}
                    onClick={onSaveEdit}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                  >
                    {savingFile ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Save className="h-3 w-3" />
                    )}
                    <span>{t("filesTabSaveBtn")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    {t("filesTabCancelEditBtn")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onStartEdit}
                  title={t("filesTabEditBtn")}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Pencil className="h-3 w-3" />
                  <span>{t("filesTabEditBtn")}</span>
                </button>
              )}
            </>
          )}

          {/* Insert @path */}
          <button
            type="button"
            onClick={onInsertAtPath}
            title={parsedLineStart !== null ? t("insertLineRangeBtn") : t("insertAtPath")}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <AtSign className="h-3 w-3" />
            <span>{parsedLineStart !== null ? t("insertLineRangeBtn") : t("insertAtPath")}</span>
          </button>

          {/* Copy Path */}
          <button
            type="button"
            onClick={() => onCopyPath(selectedFile)}
            title={copiedPath ? t("copied") : t("copyPath")}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {copiedPath ? (
              <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Compact Secondary Path & Line-Range / AI Utility Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/40 px-3 py-1.5 text-[10.5px]">
        <span className="min-w-0 truncate font-mono text-[var(--text-muted)]" title={selectedFile}>
          {selectedFile}
        </span>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {!isSelectedImage && !isSelectedOfficeDoc && (
            <>
              <div className="inline-flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  value={lineStart}
                  onChange={(e) => onLineStartChange(e.target.value)}
                  placeholder={t("lineStartPlaceholder")}
                  className="w-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
                <span className="text-[var(--text-muted)]">-</span>
                <input
                  type="number"
                  min={1}
                  value={lineEnd}
                  onChange={(e) => onLineEndChange(e.target.value)}
                  placeholder={t("lineEndPlaceholder")}
                  className="w-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </div>
              <button
                type="button"
                onClick={onSendSelectionToAi}
                title={t("filesTabSendSelectionToAi")}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--accent-neutral)]/35 bg-[var(--accent-neutral)]/10 px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--accent-neutral)]/20"
              >
                <Sparkles className="h-3 w-3 text-[var(--status-warning)]" />
                <span>{t("filesTabSendSelectionToAi")}</span>
              </button>
            </>
          )}
          {/\.html?$/i.test(selectedFile) && (
            <button
              type="button"
              onClick={() => onOpenHtmlPreview(effectiveRoot, selectedFile)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--accent-neutral)]/45 bg-[var(--accent-neutral)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--accent-neutral)]/25"
            >
              <Globe className="h-3 w-3" />
              <span>{t("previewOpenHtmlBtn")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Reader / Editor Surface */}
      {readError ? (
        <div className="p-4 text-xs text-[var(--status-error)]">{readError}</div>
      ) : loadingFile ? (
        <div className="flex flex-1 items-center justify-center gap-1.5 text-xs text-[var(--text-muted)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>{t("loading")}</span>
        </div>
      ) : isSelectedImage ? (
        <div className="flex flex-1 flex-col items-center justify-center overflow-auto p-4">
          {imagePreviewUrl ? (
            <>
              <button
                type="button"
                onClick={onOpenImageLightbox}
                className="group relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shadow-md transition-transform hover:scale-[1.01]"
              >
                <img
                  src={imagePreviewUrl}
                  alt={selectedFile}
                  className="max-h-[460px] max-w-full object-contain"
                />
              </button>
              {imageLightboxOpen && (
                <ImageLightboxModal
                  items={[
                    {
                      src: imagePreviewUrl,
                      label: selectedFile,
                      resolvedPath: selectedFile,
                    },
                  ]}
                  initialIndex={0}
                  onClose={onCloseImageLightbox}
                />
              )}
            </>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">{t("loading")}</div>
          )}
        </div>
      ) : isSelectedOfficeDoc ? (
        <div className="flex flex-1 flex-col items-start gap-3 overflow-auto p-4">
          <FileAttachmentCard
            attachment={{
              name: selectedMeta.base,
              path: selectedFile,
              type: "file",
            }}
            workspacePath={effectiveRoot}
            variant="bubble"
          />
          <button
            type="button"
            onClick={() =>
              onPreviewDocument({
                filePath: selectedFile,
                workspacePath: effectiveRoot,
                title: selectedMeta.base,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{t("docPreviewBtn")}</span>
          </button>
        </div>
      ) : isEditing ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <textarea
            ref={editorRef}
            value={editDraft}
            onChange={(e) => onEditDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                onSaveEdit();
              }
            }}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none bg-[var(--bg-canvas)] p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] outline-none"
          />
          <div className="flex shrink-0 items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1 text-[10.5px] text-[var(--text-muted)]">
            <span className="font-mono">Ctrl+S · {t("filesTabSaveBtn")}</span>
            <span className="font-mono tabular-nums">{editDraft.split("\n").length} lines</span>
          </div>
        </div>
      ) : isSelectedMarkdown && mdViewMode === "rendered" ? (
        <div className="selectable-content min-h-0 flex-1 overflow-auto p-4">
          <MarkdownRenderer content={fileContent} />
        </div>
      ) : (
        <HighlightedFileCodeView
          code={fileContent}
          language={inferLanguageFromPath(selectedFile)}
          highlightStart={parsedLineStart}
          highlightEnd={parsedLineEnd}
          jumpNonce={jumpNonce}
          onSelectLine={onSelectLine}
        />
      )}
    </div>
  );
}
