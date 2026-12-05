import type { FileTreeNode, ProjectRoot, SessionArtifact } from "@agy-desktop/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isPreviewableDocumentPath } from "../../components/FileAttachmentCard.tsx";
import { useAppStore } from "../../stores/appStore.ts";
import { FileExplorerPane } from "./files/FileExplorerPane.tsx";
import { FileReaderPane } from "./files/FileReaderPane.tsx";
import {
  type ContentSearchMatchItem,
  type ContentSearchMeta,
  filterTreeNodes,
  IMAGE_FILE_EXT_RE,
  MARKDOWN_FILE_EXT_RE,
  WIDE_LAYOUT_BREAKPOINT_PX,
} from "./files/fileUtils.ts";

const EMPTY_ARTIFACTS: SessionArtifact[] = [];

/**
 * T3-Code-inspired Files Explorer + Slide-in Full-Height Reader & Light Editor.
 * - Single-row ultra-compact top toolbar (search + mode segmented pill + optional root switcher + refresh/reveal)
 * - Narrow sidebar mode: clean inbox-style file/search browser that slides into a full-height reader/editor drawer
 * - Wide / maximized panel mode: balanced master-detail split without sacrificing vertical breathing room
 */
export function FilesTab({
  projectPath,
  roots,
}: {
  projectPath: string | null;
  roots: ProjectRoot[];
}) {
  const { t } = useTranslation();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const artifacts =
    useAppStore((s) => (activeSessionId ? s.artifactsBySession[activeSessionId] : undefined)) ??
    EMPTY_ARTIFACTS;
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const selectedFile = useAppStore((s) => s.workPanelSelectedFile);
  const setSelectedFile = useAppStore((s) => s.setWorkPanelSelectedFile);
  const revealProjectInFolder = useAppStore((s) => s.revealProjectInFolder);
  const openLocalHtmlInPreview = useAppStore((s) => s.openLocalHtmlInPreview);
  const previewDocumentInWorkPanel = useAppStore((s) => s.previewDocumentInWorkPanel);
  const showToast = useAppStore((s) => s.showToast);
  const searchFocusNonce = useAppStore((s) => s.workPanelFilesSearchFocusNonce);

  const rootContainerRef = useRef<HTMLDivElement>(null);
  const [isWideLayout, setIsWideLayout] = useState(false);

  const [activeRootPath, setActiveRootPath] = useState<string | null>(projectPath);
  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [searchMode, setSearchMode] = useState<"name" | "content">("name");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [contentSearching, setContentSearching] = useState(false);
  const [contentMatches, setContentMatches] = useState<ContentSearchMatchItem[]>([]);
  const [contentSearchMeta, setContentSearchMeta] = useState<ContentSearchMeta | null>(null);

  const [fileContent, setFileContent] = useState<string>("");
  const [loadingFile, setLoadingFile] = useState(false);
  const [editDraft, setEditDraft] = useState<string>("");
  const [isEditing, setIsEditing] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [mdViewMode, setMdViewMode] = useState<"rendered" | "source">("rendered");
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageLightboxOpen, setImageLightboxOpen] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [lineStart, setLineStart] = useState("");
  const [lineEnd, setLineEnd] = useState("");
  const [jumpNonce, setJumpNonce] = useState(0);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const handledSearchNonceRef = useRef(searchFocusNonce);

  // Responsive container observation: narrow drawer vs wide split view
  useEffect(() => {
    const el = rootContainerRef.current;
    if (!el) return;
    const updateWidth = (width: number) => {
      setIsWideLayout(width >= WIDE_LAYOUT_BREAKPOINT_PX);
    };
    updateWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setActiveRootPath(projectPath);
  }, [projectPath]);

  const effectiveRoot = activeRootPath ?? projectPath;

  const focusContentSearch = useCallback(() => {
    setSearchMode("content");
    // In narrow mode, close reader drawer so search bar & results are immediately visible
    if (!isWideLayout && selectedFile) {
      setSelectedFile(null);
    }
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, [isWideLayout, selectedFile, setSelectedFile]);

  // Respond to Ctrl+Shift+F global workspace content search shortcut
  useEffect(() => {
    if (searchFocusNonce === handledSearchNonceRef.current) return;
    handledSearchNonceRef.current = searchFocusNonce;
    focusContentSearch();
  }, [searchFocusNonce, focusContentSearch]);

  // Also respond to custom window event for focusing workspace content search
  useEffect(() => {
    const onCustomFocus = () => focusContentSearch();
    window.addEventListener("agy:focus-files-search", onCustomFocus);
    return () => window.removeEventListener("agy:focus-files-search", onCustomFocus);
  }, [focusContentSearch]);

  const loadTree = useCallback(() => {
    if (!effectiveRoot) {
      setTree([]);
      return;
    }
    setLoadingTree(true);
    void window.agyDesktop.files
      .listTree(effectiveRoot, undefined, 4)
      .then(setTree)
      .catch(() => setTree([]))
      .finally(() => setLoadingTree(false));
  }, [effectiveRoot]);

  useEffect(() => {
    loadTree();
  }, [loadTree]);

  const isSelectedImage = Boolean(selectedFile && IMAGE_FILE_EXT_RE.test(selectedFile));
  const isSelectedOfficeDoc = Boolean(selectedFile && isPreviewableDocumentPath(selectedFile));
  const isSelectedMarkdown = Boolean(selectedFile && MARKDOWN_FILE_EXT_RE.test(selectedFile));
  const hasUnsavedChanges = isEditing && editDraft !== fileContent;

  const parsedLineStart = useMemo(() => {
    const n = Number.parseInt(lineStart, 10);
    return Number.isFinite(n) && n >= 1 ? n : null;
  }, [lineStart]);

  const parsedLineEnd = useMemo(() => {
    const n = Number.parseInt(lineEnd, 10);
    return Number.isFinite(n) && n >= 1 ? n : null;
  }, [lineEnd]);

  const runContentSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!effectiveRoot || !q) {
      setContentMatches([]);
      setContentSearchMeta(null);
      return;
    }
    setContentSearching(true);
    try {
      const res = await window.agyDesktop.files.searchContent({
        projectPath: effectiveRoot,
        query: q,
        isRegex: searchRegex,
        caseSensitive: searchCaseSensitive,
        maxMatches: 200,
      });
      setContentMatches(res.matches);
      setContentSearchMeta({
        scannedFiles: res.scannedFiles,
        truncated: res.truncated,
        error: res.error,
      });
    } catch (err) {
      setContentMatches([]);
      setContentSearchMeta({
        scannedFiles: 0,
        truncated: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setContentSearching(false);
    }
  }, [effectiveRoot, searchQuery, searchRegex, searchCaseSensitive]);

  useEffect(() => {
    setIsEditing(false);
    setEditDraft("");
    setImagePreviewUrl(null);
    setImageLightboxOpen(false);
    setReadError(null);
    if (!effectiveRoot || !selectedFile) {
      setFileContent("");
      setLoadingFile(false);
      return;
    }

    let active = true;
    if (IMAGE_FILE_EXT_RE.test(selectedFile)) {
      setFileContent("");
      setLoadingFile(true);
      void window.agyDesktop.files
        .readImageDataUrl(selectedFile, effectiveRoot)
        .then((res) => {
          if (!active) return;
          if (res.ok && res.dataUrl) {
            setImagePreviewUrl(res.dataUrl);
          } else {
            setReadError(res.error ?? "Failed to load image preview");
          }
        })
        .catch((err: unknown) => {
          if (active) setReadError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (active) setLoadingFile(false);
        });
      return () => {
        active = false;
      };
    }

    if (isPreviewableDocumentPath(selectedFile)) {
      setFileContent("");
      setLoadingFile(false);
      return () => {
        active = false;
      };
    }

    setLoadingFile(true);
    void window.agyDesktop.files
      .readText(effectiveRoot, selectedFile)
      .then((res) => {
        if (!active) return;
        const text = res.content + (res.truncated ? "\n\n... [truncated]" : "");
        setFileContent(text);
        setEditDraft(res.content);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setReadError(err instanceof Error ? err.message : String(err));
        setFileContent("");
      })
      .finally(() => {
        if (active) setLoadingFile(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveRoot, selectedFile]);

  const handleSaveEditedFile = useCallback(async () => {
    if (!effectiveRoot || !selectedFile || savingFile) return;
    setSavingFile(true);
    try {
      const res = await window.agyDesktop.files.writeText(effectiveRoot, selectedFile, editDraft);
      if (!res.ok) {
        showToast(res.error || "Save failed", "error");
        return;
      }
      setFileContent(editDraft);
      setIsEditing(false);
      showToast(t("filesTabSavedToast", { path: selectedFile }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Save failed", "error");
    } finally {
      setSavingFile(false);
    }
  }, [effectiveRoot, selectedFile, editDraft, savingFile, showToast, t]);

  const handleSendFileSelectionToAi = useCallback(() => {
    if (!selectedFile) return;
    const editor = editorRef.current;
    if (isEditing && editor && editor.selectionStart !== editor.selectionEnd) {
      const selectedSnippet = editDraft.slice(editor.selectionStart, editor.selectionEnd).trim();
      if (selectedSnippet) {
        const before = editDraft.slice(0, editor.selectionStart);
        const startLine = before.split("\n").length;
        const endLine = startLine + selectedSnippet.split("\n").length - 1;
        insertComposerText(
          `@${selectedFile}:L${startLine}-L${endLine}\n\`\`\`\n${selectedSnippet}\n\`\`\`\n请帮我优化或修改这段代码：`,
        );
        return;
      }
    }
    if (parsedLineStart !== null) {
      const suffix =
        parsedLineEnd !== null && parsedLineEnd >= parsedLineStart
          ? `:L${parsedLineStart}-L${parsedLineEnd}`
          : `:L${parsedLineStart}`;
      insertComposerText(`@${selectedFile}${suffix} 请帮我改写这部分代码：`);
    } else {
      insertComposerText(`@${selectedFile} 请帮我审查并优化这个文件：`);
    }
  }, [selectedFile, isEditing, editDraft, parsedLineStart, parsedLineEnd, insertComposerText]);

  const handleCopyPath = useCallback((pathToCopy: string) => {
    void navigator.clipboard.writeText(pathToCopy);
    setCopiedPath(true);
    window.setTimeout(() => setCopiedPath(false), 1500);
  }, []);

  const handleSelectLine = useCallback(
    (lineNo: number, extendRange: boolean) => {
      if (extendRange && parsedLineStart !== null) {
        if (lineNo >= parsedLineStart) {
          setLineEnd(String(lineNo));
        } else {
          setLineEnd(String(parsedLineStart));
          setLineStart(String(lineNo));
        }
        return;
      }
      if (parsedLineStart === lineNo && (parsedLineEnd === null || parsedLineEnd === lineNo)) {
        setLineStart("");
        setLineEnd("");
      } else {
        setLineStart(String(lineNo));
        setLineEnd(String(lineNo));
      }
    },
    [parsedLineStart, parsedLineEnd],
  );

  const openFileFromTree = useCallback(
    (relPath: string) => {
      setSelectedFile(relPath);
      setLineStart("");
      setLineEnd("");
    },
    [setSelectedFile],
  );

  const openFileAtLine = useCallback(
    (relPath: string, lineNo: number) => {
      setSelectedFile(relPath);
      setLineStart(String(lineNo));
      setLineEnd(String(lineNo));
      setJumpNonce((n) => n + 1);
    },
    [setSelectedFile],
  );

  const visibleTree = useMemo(
    () => (searchMode === "name" ? filterTreeNodes(tree, searchQuery) : tree),
    [tree, searchQuery, searchMode],
  );

  if (!effectiveRoot) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg-canvas)] p-6 text-center text-xs text-[var(--text-muted)]">
        {t("noWorkspaceTemp")}
      </div>
    );
  }

  const explorerPane = (
    <FileExplorerPane
      isWideLayout={isWideLayout}
      roots={roots}
      effectiveRoot={effectiveRoot}
      artifacts={artifacts}
      visibleTree={visibleTree}
      loadingTree={loadingTree}
      expanded={expanded}
      selectedFile={selectedFile}
      parsedLineStart={parsedLineStart}
      searchMode={searchMode}
      searchQuery={searchQuery}
      searchRegex={searchRegex}
      searchCaseSensitive={searchCaseSensitive}
      contentSearching={contentSearching}
      contentMatches={contentMatches}
      contentSearchMeta={contentSearchMeta}
      searchInputRef={searchInputRef}
      onSearchQueryChange={setSearchQuery}
      onClearSearch={() => {
        setSearchQuery("");
        setContentMatches([]);
        setContentSearchMeta(null);
      }}
      onSearchModeChange={(mode) => {
        setSearchMode(mode);
        if (mode === "content") {
          window.requestAnimationFrame(() => searchInputRef.current?.focus());
        }
      }}
      onToggleCaseSensitive={() => setSearchCaseSensitive((v) => !v)}
      onToggleRegex={() => setSearchRegex((v) => !v)}
      onRunContentSearch={() => void runContentSearch()}
      onSelectRoot={(rootPath) => {
        setActiveRootPath(rootPath);
        setSelectedFile(null);
        setExpanded({});
      }}
      onRefreshTree={loadTree}
      onRevealFolder={(rootPath) => void revealProjectInFolder(rootPath)}
      onToggleDir={(relPath) => setExpanded((e) => ({ ...e, [relPath]: !e[relPath] }))}
      onOpenFileFromTree={openFileFromTree}
      onOpenFileAtLine={openFileAtLine}
      onInsertAtPath={(relPath) => insertComposerText(`@${relPath}`)}
      onCopyPath={handleCopyPath}
    />
  );

  const readerPane = (
    <FileReaderPane
      isWideLayout={isWideLayout}
      effectiveRoot={effectiveRoot}
      selectedFile={selectedFile}
      fileContent={fileContent}
      loadingFile={loadingFile}
      editDraft={editDraft}
      isEditing={isEditing}
      savingFile={savingFile}
      hasUnsavedChanges={hasUnsavedChanges}
      mdViewMode={mdViewMode}
      isSelectedImage={isSelectedImage}
      isSelectedOfficeDoc={isSelectedOfficeDoc}
      isSelectedMarkdown={isSelectedMarkdown}
      imagePreviewUrl={imagePreviewUrl}
      imageLightboxOpen={imageLightboxOpen}
      readError={readError}
      copiedPath={copiedPath}
      lineStart={lineStart}
      lineEnd={lineEnd}
      parsedLineStart={parsedLineStart}
      parsedLineEnd={parsedLineEnd}
      jumpNonce={jumpNonce}
      editorRef={editorRef}
      onCloseReader={() => {
        setSelectedFile(null);
        setIsEditing(false);
      }}
      onMdViewModeChange={setMdViewMode}
      onStartEdit={() => {
        setEditDraft(fileContent);
        setIsEditing(true);
      }}
      onCancelEdit={() => {
        setIsEditing(false);
        setEditDraft(fileContent);
      }}
      onSaveEdit={() => void handleSaveEditedFile()}
      onEditDraftChange={setEditDraft}
      onInsertAtPath={() => {
        if (!selectedFile) return;
        if (parsedLineStart !== null) {
          const suffix =
            parsedLineEnd !== null && parsedLineEnd >= parsedLineStart
              ? `:L${parsedLineStart}-L${parsedLineEnd}`
              : `:L${parsedLineStart}`;
          insertComposerText(`@${selectedFile}${suffix}`);
        } else {
          insertComposerText(`@${selectedFile}`);
        }
      }}
      onCopyPath={handleCopyPath}
      onLineStartChange={(value) => {
        setLineStart(value);
        setJumpNonce((n) => n + 1);
      }}
      onLineEndChange={setLineEnd}
      onSelectLine={handleSelectLine}
      onSendSelectionToAi={handleSendFileSelectionToAi}
      onOpenHtmlPreview={(rootPath, relPath) => void openLocalHtmlInPreview(rootPath, relPath)}
      onOpenImageLightbox={() => setImageLightboxOpen(true)}
      onCloseImageLightbox={() => setImageLightboxOpen(false)}
      onPreviewDocument={(params) => void previewDocumentInWorkPanel(params)}
    />
  );

  return (
    <div
      ref={rootContainerRef}
      className="flex h-full min-h-0 w-full overflow-hidden bg-[var(--bg-canvas)]"
    >
      {isWideLayout ? (
        <>
          {explorerPane}
          {readerPane}
        </>
      ) : selectedFile ? (
        readerPane
      ) : (
        explorerPane
      )}
    </div>
  );
}
