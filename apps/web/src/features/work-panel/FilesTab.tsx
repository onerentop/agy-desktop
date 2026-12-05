import type { FileTreeNode, ProjectRoot, SessionArtifact } from "@agy-desktop/shared";
import {
  ArrowLeft,
  AtSign,
  CaseSensitive,
  Check,
  ChevronDown,
  ChevronRight,
  Code,
  Copy,
  Eye,
  File,
  FileCode2,
  FileSearch,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Loader2,
  Pencil,
  RefreshCw,
  Regex,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FileAttachmentCard,
  isPreviewableDocumentPath,
} from "../../components/FileAttachmentCard.tsx";
import { ImageLightboxModal } from "../../components/ImageLightboxModal.tsx";
import { MarkdownRenderer } from "../../components/MarkdownRenderer.tsx";
import { highlightCodeLazy } from "../../lib/lazyHighlight.ts";
import { useAppStore } from "../../stores/appStore.ts";

const EMPTY_ARTIFACTS: SessionArtifact[] = [];
const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|ico)$/i;
const MARKDOWN_FILE_EXT_RE = /\.(md|mdx|markdown)$/i;
const CODE_FILE_EXT_RE =
  /\.(tsx?|jsx?|mjs|cjs|rs|py|json|css|scss|html?|xml|ya?ml|toml|sh|bash|ps1|sql|go|java|kt|c|cpp|h|hpp)$/i;
const WIDE_LAYOUT_BREAKPOINT_PX = 680;

interface ContentSearchMatchItem {
  relPath: string;
  lineNo: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

function inferLanguageFromPath(relPath: string): string {
  const lower = relPath.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot === -1) return "text";
  const ext = lower.slice(dot + 1);
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    mjs: "javascript",
    cjs: "javascript",
    rs: "rust",
    py: "python",
    json: "json",
    md: "markdown",
    css: "css",
    scss: "scss",
    html: "html",
    xml: "xml",
    yaml: "yaml",
    yml: "yaml",
    toml: "toml",
    sh: "bash",
    bash: "bash",
    ps1: "powershell",
    sql: "sql",
    go: "go",
    java: "java",
    kt: "kotlin",
    c: "c",
    cpp: "cpp",
    h: "c",
    hpp: "cpp",
  };
  return map[ext] ?? "text";
}

function filterTreeNodes(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: FileTreeNode[] = [];
  for (const node of nodes) {
    if (node.isDir) {
      const matchedChildren = node.children ? filterTreeNodes(node.children, q) : [];
      if (node.name.toLowerCase().includes(q) || matchedChildren.length > 0) {
        out.push({ ...node, children: matchedChildren });
      }
    } else if (node.name.toLowerCase().includes(q) || node.relPath.toLowerCase().includes(q)) {
      out.push(node);
    }
  }
  return out;
}

function extractShikiLineHtmls(shikiHtml: string | null): string[] | null {
  if (!shikiHtml) return null;
  const codeMatch = shikiHtml.match(/<code[^>]*>([\s\S]*?)<\/code>/);
  if (!codeMatch) return null;
  const inner = codeMatch[1] ?? "";
  const lines: string[] = [];
  const lineRe = /<span class="line">([\s\S]*?)<\/span>(?=\n|$)/g;
  for (let m = lineRe.exec(inner); m !== null; m = lineRe.exec(inner)) {
    lines.push(m[1] ?? "");
  }
  return lines.length > 0 ? lines : null;
}

function splitPathDirAndBase(relPath: string): { dir: string; base: string } {
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx === -1) return { dir: "", base: normalized };
  return { dir: normalized.slice(0, idx), base: normalized.slice(idx + 1) };
}

function FileTypeIcon({
  name,
  className = "h-3.5 w-3.5 shrink-0",
}: {
  name: string;
  className?: string;
}) {
  if (IMAGE_FILE_EXT_RE.test(name)) {
    return <ImageIcon className={`${className} text-[var(--status-info)]/85`} />;
  }
  if (MARKDOWN_FILE_EXT_RE.test(name)) {
    return <FileText className={`${className} text-[var(--status-approval)]/80`} />;
  }
  if (CODE_FILE_EXT_RE.test(name)) {
    return <FileCode2 className={`${className} text-[var(--text-secondary)] opacity-80`} />;
  }
  return <File className={`${className} opacity-60`} />;
}

/**
 * Shiki syntax-highlighted code viewer with clickable line numbers, highlighted line range,
 * and automatic smooth scrolling when jumping to a full-text search hit.
 */
function HighlightedFileCodeView({
  code,
  language,
  highlightStart,
  highlightEnd,
  jumpNonce,
  onSelectLine,
}: {
  code: string;
  language: string;
  highlightStart: number | null;
  highlightEnd: number | null;
  jumpNonce: number;
  onSelectLine: (lineNo: number, extendRange: boolean) => void;
}) {
  const isDark = useAppStore((s) => s.resolvedIsDark);
  const [shikiHtml, setShikiHtml] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    setShikiHtml(null);
    highlightCodeLazy(code, language || "text", isDark)
      .then((rendered) => {
        if (active) setShikiHtml(rendered);
      })
      .catch(() => {
        if (active) setShikiHtml(null);
      });
    return () => {
      active = false;
    };
  }, [code, language, isDark]);

  const rawLines = useMemo(() => code.split("\n"), [code]);
  const highlightedLines = useMemo(() => extractShikiLineHtmls(shikiHtml), [shikiHtml]);
  const effectiveEnd =
    highlightStart !== null && highlightEnd !== null && highlightEnd >= highlightStart
      ? highlightEnd
      : highlightStart;

  useEffect(() => {
    void jumpNonce;
    void code.length;
    if (!highlightStart || highlightStart < 1) return;
    const container = containerRef.current;
    if (!container) return;
    const raf = window.requestAnimationFrame(() => {
      const target = container.querySelector<HTMLElement>(`[data-line-no="${highlightStart}"]`);
      target?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [highlightStart, jumpNonce, code.length]);

  return (
    <div
      ref={containerRef}
      className="selectable-content min-h-0 flex-1 overflow-auto bg-[var(--bg-canvas)] py-2 font-mono text-[12px] leading-[1.55]"
    >
      <div className="min-w-max">
        {rawLines.map((lineText, idx) => {
          const lineNo = idx + 1;
          const isHighlighted =
            highlightStart !== null &&
            effectiveEnd !== null &&
            lineNo >= highlightStart &&
            lineNo <= effectiveEnd;
          const htmlLine = highlightedLines?.[idx];

          return (
            <div
              key={lineNo}
              data-line-no={lineNo}
              className={`group flex items-stretch px-2 transition-colors ${
                isHighlighted
                  ? "bg-[var(--status-warning-soft)] ring-1 ring-inset ring-[var(--status-warning-border)]"
                  : "hover:bg-[var(--bg-hover)]/50"
              }`}
            >
              <button
                type="button"
                onClick={(e) => onSelectLine(lineNo, e.shiftKey)}
                className={`mr-3 w-9 shrink-0 select-none text-right font-mono text-[11px] tabular-nums transition-colors ${
                  isHighlighted
                    ? "font-semibold text-[var(--status-warning)]"
                    : "text-[var(--text-muted)]/70 group-hover:text-[var(--text-primary)]"
                }`}
              >
                {lineNo}
              </button>
              {htmlLine !== undefined ? (
                <span
                  className="whitespace-pre pr-4 text-[var(--text-primary)]"
                  // biome-ignore lint/security/noDangerouslySetInnerHtml: Shiki static syntax HTML
                  dangerouslySetInnerHTML={{ __html: htmlLine || "&nbsp;" }}
                />
              ) : (
                <span className="whitespace-pre pr-4 text-[var(--text-primary)]">
                  {lineText || " "}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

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
  const [contentSearchMeta, setContentSearchMeta] = useState<{
    scannedFiles: number;
    truncated: boolean;
    error?: string;
  } | null>(null);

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

  const isFiltering = searchMode === "name" && searchQuery.trim().length > 0;

  const renderTreeNodes = (nodes: FileTreeNode[], depth = 0) =>
    nodes.map((node) => {
      const isOpen = isFiltering || Boolean(expanded[node.relPath]);
      const isSelected = !node.isDir && selectedFile === node.relPath;
      return (
        <div key={node.relPath}>
          <div
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            className={`group flex w-full items-center gap-1 rounded-lg py-1 pr-1.5 transition-colors ${
              isSelected
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                if (node.isDir) {
                  setExpanded((e) => ({ ...e, [node.relPath]: !e[node.relPath] }));
                } else {
                  openFileFromTree(node.relPath);
                }
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              {node.isDir ? (
                <>
                  {isOpen ? (
                    <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  )}
                  {isOpen ? (
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)] opacity-80" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" />
                  )}
                </>
              ) : (
                <>
                  <span className="w-3 shrink-0" />
                  <FileTypeIcon name={node.name} />
                </>
              )}
              <span className="truncate font-mono text-[11.5px]">{node.name}</span>
            </button>

            {/* Hover Quick Actions — Zero Clutter at Rest */}
            {!node.isDir && (
              <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    insertComposerText(`@${node.relPath}`);
                  }}
                  title={t("insertAtPath")}
                  className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <AtSign className="h-2.5 w-2.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCopyPath(node.relPath);
                  }}
                  title={t("copyPath")}
                  className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <Copy className="h-2.5 w-2.5" />
                </button>
              </div>
            )}
          </div>
          {node.isDir && isOpen && node.children && renderTreeNodes(node.children, depth + 1)}
        </div>
      );
    });

  // Explorer Pane: Single-Row Toolbar + Artifacts Strip + Tree / Full-text Search Results
  const explorerPane = (
    <div
      className={`flex min-h-0 flex-col overflow-hidden bg-[var(--bg-canvas)] ${
        isWideLayout ? "w-[300px] shrink-0 border-r border-[var(--border-subtle)]" : "flex-1"
      }`}
    >
      {/* Ultra-Compact Single-Row Toolbar */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        {/* Search Input + Inline Content Search Toggles */}
        <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 focus-within:border-[var(--border-strong)]">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && searchMode === "content") {
                e.preventDefault();
                void runContentSearch();
              }
            }}
            placeholder={
              searchMode === "content"
                ? t("filesContentSearchPlaceholder")
                : t("searchFilesPlaceholder")
            }
            className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          {searchMode === "content" && (
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => setSearchCaseSensitive((v) => !v)}
                title={t("filesContentSearchCase")}
                className={`rounded p-0.5 transition-colors ${
                  searchCaseSensitive
                    ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <CaseSensitive className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setSearchRegex((v) => !v)}
                title={t("filesContentSearchRegex")}
                className={`rounded p-0.5 transition-colors ${
                  searchRegex
                    ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Regex className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={contentSearching || !searchQuery.trim()}
                onClick={() => void runContentSearch()}
                title={t("search")}
                className="rounded bg-[var(--accent-neutral)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
              >
                {contentSearching ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : t("search")}
              </button>
            </div>
          )}
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setContentMatches([]);
                setContentSearchMeta(null);
              }}
              className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Compact Segmented Pill: File Name vs Full Text */}
        <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setSearchMode("name")}
            title={t("filesSearchByName")}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
              searchMode === "name"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <File className="h-2.5 w-2.5" />
            <span>{t("filesSearchByName")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchMode("content");
              window.requestAnimationFrame(() => searchInputRef.current?.focus());
            }}
            title={t("filesSearchByContent")}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
              searchMode === "content"
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FileSearch className="h-2.5 w-2.5" />
            <span>{t("filesSearchByContent")}</span>
          </button>
        </div>

        {/* Multi-Root Compact Switcher (Only When > 1 Roots) */}
        {roots.length > 1 && (
          <select
            aria-label={t("workspaceRootSelect")}
            title={effectiveRoot}
            value={effectiveRoot}
            onChange={(e) => {
              setActiveRootPath(e.target.value);
              setSelectedFile(null);
              setExpanded({});
            }}
            className="max-w-[96px] shrink-0 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 font-mono text-[10.5px] text-[var(--text-primary)] outline-none hover:border-[var(--border-strong)]"
          >
            {roots.map((r) => {
              const parts = r.path.replace(/\\/g, "/").split("/").filter(Boolean);
              const label = parts[parts.length - 1] ?? r.path;
              return (
                <option key={r.id} value={r.path}>
                  {label}
                  {r.isPrimary ? " ★" : ""}
                </option>
              );
            })}
          </select>
        )}

        {/* Refresh + Reveal Folder */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={loadTree}
            title={t("refresh")}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingTree ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => void revealProjectInFolder(effectiveRoot)}
            title={t("openInExplorer")}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Session Artifacts Quick Strip */}
      {artifacts.length > 0 && (
        <div className="shrink-0 border-b border-[var(--border-subtle)]/70 bg-[var(--bg-sidebar)]/40 px-2.5 py-1.5">
          <div className="mb-1 text-[10px] font-medium text-[var(--text-muted)]">
            {t("artifactsTitle", { count: artifacts.length })}
          </div>
          <div className="flex flex-wrap gap-1">
            {artifacts.slice(0, 10).map((art) => {
              const base = art.path.split("/").pop() ?? art.path;
              return (
                <button
                  key={`${art.sessionId}:${art.path}`}
                  type="button"
                  title={art.path}
                  onClick={() => openFileFromTree(art.path)}
                  className={`inline-flex max-w-[160px] items-center gap-1 truncate rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                    selectedFile === art.path
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <FileTypeIcon name={base} className="h-2.5 w-2.5 shrink-0" />
                  <span className="truncate">{base}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Full-Height Scrollable File Tree OR Full-Text Search Results */}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {searchMode === "content" ? (
          contentSearchMeta?.error ? (
            <div className="rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error)]/8 p-2.5 text-xs text-[var(--status-error)]">
              {contentSearchMeta.error}
            </div>
          ) : contentMatches.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center text-xs text-[var(--text-muted)]">
              {contentSearching ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin opacity-70" />
                  <span>{t("loading")}</span>
                </>
              ) : contentSearchMeta ? (
                <span>{t("noResults")}</span>
              ) : (
                <>
                  <FileSearch className="h-5 w-5 opacity-40" />
                  <span>{t("filesContentSearchPlaceholder")}</span>
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {contentSearchMeta && (
                <div className="px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                  {t("filesContentSearchHits", {
                    count: contentMatches.length,
                    files: contentSearchMeta.scannedFiles,
                  })}
                  {contentSearchMeta.truncated ? "+" : ""}
                </div>
              )}
              {contentMatches.map((m) => {
                const before = m.lineText.slice(0, m.matchStart);
                const hit = m.lineText.slice(m.matchStart, m.matchEnd);
                const after = m.lineText.slice(m.matchEnd);
                const { dir, base } = splitPathDirAndBase(m.relPath);
                const isActiveHit = selectedFile === m.relPath && parsedLineStart === m.lineNo;

                return (
                  <button
                    key={`${m.relPath}:${m.lineNo}:${m.matchStart}:${m.matchEnd}`}
                    type="button"
                    onClick={() => openFileAtLine(m.relPath, m.lineNo)}
                    className={`flex flex-col gap-0.5 rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
                      isActiveHit
                        ? "border-[var(--border-strong)] bg-[var(--bg-active)]"
                        : "border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <FileTypeIcon name={base} className="h-3 w-3 shrink-0" />
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {base}
                        </span>
                        {dir && (
                          <span className="truncate text-[10px] text-[var(--text-muted)]">
                            {dir}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1 py-0.2 font-mono text-[10px] font-medium text-[var(--status-running)]">
                        L{m.lineNo}
                      </span>
                    </div>
                    <div className="truncate pl-4 font-mono text-[10.5px] text-[var(--text-secondary)]">
                      {before}
                      <mark className="rounded bg-[var(--status-warning-soft)] px-0.5 text-[var(--text-primary)]">
                        {hit}
                      </mark>
                      {after}
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : visibleTree.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--text-muted)]">
            {loadingTree ? t("loading") : t("noResults")}
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">{renderTreeNodes(visibleTree)}</div>
        )}
      </div>
    </div>
  );

  // Reader & Light Editor Pane (Slide-in Full-Height Drawer on narrow width; Right Split Pane on wide width)
  const selectedMeta = selectedFile ? splitPathDirAndBase(selectedFile) : null;

  const readerPane = selectedFile ? (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Drawer / Reader Top Header Bar */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {!isWideLayout && (
            <button
              type="button"
              onClick={() => {
                setSelectedFile(null);
                setIsEditing(false);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t("files")}</span>
            </button>
          )}
          <div className="flex min-w-0 items-center gap-1.5" title={selectedFile}>
            <FileTypeIcon name={selectedMeta?.base ?? selectedFile} />
            <span className="truncate font-mono text-[12px] font-semibold text-[var(--text-primary)]">
              {selectedMeta?.base ?? selectedFile}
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
                    onClick={() => setMdViewMode("rendered")}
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
                    onClick={() => setMdViewMode("source")}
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
                    onClick={() => void handleSaveEditedFile()}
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
                    onClick={() => {
                      setIsEditing(false);
                      setEditDraft(fileContent);
                    }}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    {t("filesTabCancelEditBtn")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setEditDraft(fileContent);
                    setIsEditing(true);
                  }}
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
            onClick={() => {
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
            title={parsedLineStart !== null ? t("insertLineRangeBtn") : t("insertAtPath")}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <AtSign className="h-3 w-3" />
            <span>{parsedLineStart !== null ? t("insertLineRangeBtn") : t("insertAtPath")}</span>
          </button>

          {/* Copy Path */}
          <button
            type="button"
            onClick={() => handleCopyPath(selectedFile)}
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
                  onChange={(e) => {
                    setLineStart(e.target.value);
                    setJumpNonce((n) => n + 1);
                  }}
                  placeholder={t("lineStartPlaceholder")}
                  className="w-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
                <span className="text-[var(--text-muted)]">-</span>
                <input
                  type="number"
                  min={1}
                  value={lineEnd}
                  onChange={(e) => setLineEnd(e.target.value)}
                  placeholder={t("lineEndPlaceholder")}
                  className="w-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </div>
              <button
                type="button"
                onClick={handleSendFileSelectionToAi}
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
              onClick={() => void openLocalHtmlInPreview(effectiveRoot, selectedFile)}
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
                onClick={() => setImageLightboxOpen(true)}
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
                  onClose={() => setImageLightboxOpen(false)}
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
              name: selectedMeta?.base ?? selectedFile,
              path: selectedFile,
              type: "file",
            }}
            workspacePath={effectiveRoot}
            variant="bubble"
          />
          <button
            type="button"
            onClick={() =>
              void previewDocumentInWorkPanel({
                filePath: selectedFile,
                workspacePath: effectiveRoot,
                title: selectedMeta?.base ?? selectedFile,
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
            onChange={(e) => setEditDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                void handleSaveEditedFile();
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
          onSelectLine={handleSelectLine}
        />
      )}
    </div>
  ) : (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[var(--bg-canvas)] p-6 text-center text-xs text-[var(--text-muted)]">
      <FileCode2 className="h-7 w-7 opacity-30" />
      <span>{t("selectFileHint")}</span>
    </div>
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
