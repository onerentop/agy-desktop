import type { FileTreeNode, ProjectRoot, SessionArtifact } from "@agy-desktop/shared";
import {
  AtSign,
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  Copy,
  File,
  FileSearch,
  Folder,
  FolderOpen,
  Loader2,
  RefreshCw,
  Regex,
  Search,
  X,
} from "lucide-react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { FileTypeIcon } from "./FileTypeIcon.tsx";
import {
  type ContentSearchMatchItem,
  type ContentSearchMeta,
  splitPathDirAndBase,
} from "./fileUtils.ts";

export interface FileExplorerPaneProps {
  isWideLayout: boolean;
  roots: ProjectRoot[];
  effectiveRoot: string;
  artifacts: SessionArtifact[];
  visibleTree: FileTreeNode[];
  loadingTree: boolean;
  expanded: Record<string, boolean>;
  selectedFile: string | null;
  parsedLineStart: number | null;
  searchMode: "name" | "content";
  searchQuery: string;
  searchRegex: boolean;
  searchCaseSensitive: boolean;
  contentSearching: boolean;
  contentMatches: ContentSearchMatchItem[];
  contentSearchMeta: ContentSearchMeta | null;
  searchInputRef: RefObject<HTMLInputElement | null>;
  onSearchQueryChange: (value: string) => void;
  onClearSearch: () => void;
  onSearchModeChange: (mode: "name" | "content") => void;
  onToggleCaseSensitive: () => void;
  onToggleRegex: () => void;
  onRunContentSearch: () => void;
  onSelectRoot: (rootPath: string) => void;
  onRefreshTree: () => void;
  onRevealFolder: (rootPath: string) => void;
  onToggleDir: (relPath: string) => void;
  onOpenFileFromTree: (relPath: string) => void;
  onOpenFileAtLine: (relPath: string, lineNo: number) => void;
  onInsertAtPath: (relPath: string) => void;
  onCopyPath: (relPath: string) => void;
}

export function FileExplorerPane({
  isWideLayout,
  roots,
  effectiveRoot,
  artifacts,
  visibleTree,
  loadingTree,
  expanded,
  selectedFile,
  parsedLineStart,
  searchMode,
  searchQuery,
  searchRegex,
  searchCaseSensitive,
  contentSearching,
  contentMatches,
  contentSearchMeta,
  searchInputRef,
  onSearchQueryChange,
  onClearSearch,
  onSearchModeChange,
  onToggleCaseSensitive,
  onToggleRegex,
  onRunContentSearch,
  onSelectRoot,
  onRefreshTree,
  onRevealFolder,
  onToggleDir,
  onOpenFileFromTree,
  onOpenFileAtLine,
  onInsertAtPath,
  onCopyPath,
}: FileExplorerPaneProps) {
  const { t } = useTranslation();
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
                  onToggleDir(node.relPath);
                } else {
                  onOpenFileFromTree(node.relPath);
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
                    onInsertAtPath(node.relPath);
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
                    onCopyPath(node.relPath);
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

  return (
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
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && searchMode === "content") {
                e.preventDefault();
                onRunContentSearch();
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
                onClick={onToggleCaseSensitive}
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
                onClick={onToggleRegex}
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
                onClick={onRunContentSearch}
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
              onClick={onClearSearch}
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
            onClick={() => onSearchModeChange("name")}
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
            onClick={() => onSearchModeChange("content")}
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
            onChange={(e) => onSelectRoot(e.target.value)}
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
            onClick={onRefreshTree}
            title={t("refresh")}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingTree ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => onRevealFolder(effectiveRoot)}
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
                  onClick={() => onOpenFileFromTree(art.path)}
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
                    onClick={() => onOpenFileAtLine(m.relPath, m.lineNo)}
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
}
