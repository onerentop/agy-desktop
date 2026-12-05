import type { FileTreeNode } from "@agy-desktop/shared";
import {
  ArrowLeft,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  Folder,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import type { SessionFileReadResponse } from "../../types/mobile.ts";
import { showToast } from "../ToastHost.tsx";
import { FOCUS_RING_CLS, filterFileTree, mergeChildrenIntoTree } from "./utils.ts";

export interface FilesTabContentProps {
  activeSessionId: string | null;
  canFiles: boolean;
  onClose: () => void;
  onInsertFileRef: (relPath: string) => void;
}

export function FilesTabContent({
  activeSessionId,
  canFiles,
  onClose,
  onInsertFileRef,
}: FilesTabContentProps) {
  const listSessionFileTree = useMobileStore((s) => s.listSessionFileTree);
  const readSessionFile = useMobileStore((s) => s.readSessionFile);

  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeProjectPath, setTreeProjectPath] = useState<string | null | undefined>(undefined);
  const [fileTree, setFileTree] = useState<FileTreeNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [loadingDirs, setLoadingDirs] = useState<Record<string, boolean>>({});
  const [fileFilter, setFileFilter] = useState("");
  const [selectedFile, setSelectedFile] = useState<SessionFileReadResponse | null>(null);
  const [fileReading, setFileReading] = useState(false);
  const [fileReadError, setFileReadError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const treeReqSeqRef = useRef(0);
  const fileReadSeqRef = useRef(0);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      treeReqSeqRef.current += 1;
      fileReadSeqRef.current += 1;
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    },
    [],
  );

  const prevSessionIdRef = useRef<string | null>(activeSessionId);

  useEffect(() => {
    if (prevSessionIdRef.current === activeSessionId) return;
    prevSessionIdRef.current = activeSessionId;
    treeReqSeqRef.current += 1;
    fileReadSeqRef.current += 1;
    setTreeLoading(false);
    setTreeError(null);
    setTreeProjectPath(undefined);
    setFileTree([]);
    setExpandedDirs({});
    setLoadingDirs({});
    setFileFilter("");
    setSelectedFile(null);
    setFileReading(false);
    setFileReadError(null);
  }, [activeSessionId]);

  const loadRootTree = useCallback(async () => {
    if (!activeSessionId || !canFiles) return;
    const seq = ++treeReqSeqRef.current;
    setTreeLoading(true);
    setTreeError(null);
    try {
      const res = await listSessionFileTree("", 2, activeSessionId);
      if (seq !== treeReqSeqRef.current) return;
      setTreeProjectPath(res.projectPath);
      setFileTree(res.entries);
    } catch (err) {
      if (seq !== treeReqSeqRef.current) return;
      setTreeError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === treeReqSeqRef.current) {
        setTreeLoading(false);
      }
    }
  }, [activeSessionId, canFiles, listSessionFileTree]);

  useEffect(() => {
    if (activeSessionId && canFiles) {
      void loadRootTree();
    }
  }, [activeSessionId, canFiles, loadRootTree]);

  const handleToggleDir = useCallback(
    async (node: FileTreeNode) => {
      const nextOpen = !expandedDirs[node.relPath];
      setExpandedDirs((prev) => ({ ...prev, [node.relPath]: nextOpen }));
      if (
        nextOpen &&
        activeSessionId &&
        (!node.children || node.children.length === 0) &&
        !loadingDirs[node.relPath]
      ) {
        const expectedTreeSeq = treeReqSeqRef.current;
        setLoadingDirs((prev) => ({ ...prev, [node.relPath]: true }));
        try {
          const res = await listSessionFileTree(node.relPath, 2, activeSessionId);
          if (expectedTreeSeq !== treeReqSeqRef.current) return;
          setFileTree((prev) => mergeChildrenIntoTree(prev, node.relPath, res.entries));
        } catch (err) {
          if (expectedTreeSeq === treeReqSeqRef.current) {
            showToast(err instanceof Error ? err.message : String(err), "error");
          }
        } finally {
          if (expectedTreeSeq === treeReqSeqRef.current) {
            setLoadingDirs((prev) => ({ ...prev, [node.relPath]: false }));
          }
        }
      }
    },
    [activeSessionId, expandedDirs, listSessionFileTree, loadingDirs],
  );

  const handleOpenFile = useCallback(
    async (relPath: string) => {
      if (!activeSessionId) return;
      const seq = ++fileReadSeqRef.current;
      setFileReading(true);
      setFileReadError(null);
      try {
        const res = await readSessionFile(relPath, activeSessionId);
        if (seq !== fileReadSeqRef.current) return;
        setSelectedFile(res);
      } catch (err) {
        if (seq !== fileReadSeqRef.current) return;
        setFileReadError(err instanceof Error ? err.message : String(err));
      } finally {
        if (seq === fileReadSeqRef.current) {
          setFileReading(false);
        }
      }
    },
    [activeSessionId, readSessionFile],
  );

  const handleCopyFileContent = useCallback(async () => {
    if (!selectedFile) return;
    const bridge = getMobileBridge();
    const ok = bridge.copyText ? await bridge.copyText(selectedFile.content) : false;
    if (ok) {
      setCopiedCode(true);
      showToast("已复制代码内容", "success");
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => setCopiedCode(false), 1600);
    } else {
      showToast("复制失败", "warn");
    }
  }, [selectedFile]);

  const normalizedFilter = fileFilter.trim().toLowerCase();
  const visibleFileTree = useMemo(
    () => filterFileTree(fileTree, normalizedFilter),
    [fileTree, normalizedFilter],
  );

  const codeLines = useMemo(() => {
    if (!selectedFile) return [];
    const pathPrefix = selectedFile.path;
    return selectedFile.content
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((text, index) => ({
        key: `${pathPrefix}:${index + 1}`,
        lineNumber: index + 1,
        text,
      }));
  }, [selectedFile]);

  const renderTreeNodes = (nodes: FileTreeNode[], depth = 0) =>
    nodes.map((node) => {
      const isExpanded = Boolean(normalizedFilter) || Boolean(expandedDirs[node.relPath]);
      const isLoading = Boolean(loadingDirs[node.relPath]);
      return (
        <div key={node.relPath}>
          <div
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className="flex items-center justify-between gap-1.5 rounded-[10px] py-1 pr-2 transition-colors hover:bg-[var(--bg-hover)]"
          >
            <button
              type="button"
              onClick={() => {
                if (node.isDir) {
                  void handleToggleDir(node);
                } else {
                  void handleOpenFile(node.relPath);
                }
              }}
              className={`flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 rounded-[8px] py-1 text-left transition enabled:active:scale-[0.98] ${FOCUS_RING_CLS}`}
            >
              {node.isDir ? (
                <>
                  {isLoading ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-brand)]" />
                  ) : isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  )}
                  {isExpanded ? (
                    <FolderOpen className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
                  ) : (
                    <Folder className="h-4 w-4 shrink-0 text-[var(--accent-brand)]/80" />
                  )}
                  <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                    {node.name}
                  </span>
                </>
              ) : (
                <>
                  <span className="w-3.5 shrink-0" />
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="truncate font-mono text-[12px] text-[var(--text-primary)]">
                    {node.name}
                  </span>
                </>
              )}
            </button>

            {!node.isDir ? (
              <button
                type="button"
                aria-label={`引用文件 ${node.relPath}`}
                onClick={() => {
                  onInsertFileRef(node.relPath);
                  onClose();
                }}
                className={`inline-flex min-h-[32px] shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--accent-brand)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
              >
                <AtSign className="h-3 w-3" />
                <span>引用</span>
              </button>
            ) : null}
          </div>

          {node.isDir && isExpanded && node.children && node.children.length > 0
            ? renderTreeNodes(node.children, depth + 1)
            : null}
        </div>
      );
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!canFiles ? (
        <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
          桌面端暂未启用工作区文件浏览能力，请更新并重启桌面端
        </div>
      ) : selectedFile ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="mb-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSelectedFile(null)}
              className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[11.5px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>文件树</span>
            </button>
            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] font-semibold text-[var(--text-primary)]">
              {selectedFile.path}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyFileContent()}
                aria-label="复制代码"
                className={`inline-flex h-9 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[11px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
              >
                {copiedCode ? (
                  <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedCode ? "已复制" : "复制"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onInsertFileRef(selectedFile.path);
                  onClose();
                }}
                className={`btn-cobalt inline-flex h-9 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
              >
                <AtSign className="h-3 w-3" />
                <span>引用</span>
              </button>
            </div>
          </div>

          {selectedFile.truncated ? (
            <div className="mb-2 rounded-[10px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-1.5 text-[11px] text-[var(--status-warning-fg)]">
              文件较大，当前仅展示前 200,000 字符只读预览
            </div>
          ) : null}

          <div className="selectable-content flex-1 overflow-auto overscroll-contain rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-code)] py-2 font-mono text-[11.5px] leading-[1.58]">
            {codeLines.map((row) => (
              <div key={row.key} className="flex min-w-max">
                <span
                  aria-hidden="true"
                  className="w-11 shrink-0 select-none border-r border-[var(--border-hairline)] pr-2 text-right text-[10px] text-[var(--text-muted)] tabular-nums"
                >
                  {row.lineNumber}
                </span>
                <span className="whitespace-pre px-3 text-[var(--text-primary)]">
                  {row.text || " "}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center gap-1.5">
            <div className="flex h-10 flex-1 items-center gap-2 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 transition focus-within:border-[var(--accent-brand)] focus-within:ring-2 focus-within:ring-[var(--accent-brand)]/25">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                type="search"
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder="过滤工作区文件名…"
                aria-label="过滤文件树"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus-visible:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={treeLoading}
              onClick={() => void loadRootTree()}
              aria-label="刷新文件树"
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-45 ${FOCUS_RING_CLS}`}
            >
              <RefreshCw className={`h-4 w-4 ${treeLoading ? "animate-spin" : ""}`} />
            </button>
          </div>

          {fileReading ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
              <span>正在加载文件内容…</span>
            </div>
          ) : fileReadError ? (
            <div className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-3 text-center text-[12px] text-[var(--status-error-fg)]">
              {fileReadError}
            </div>
          ) : treeLoading && fileTree.length === 0 ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
              <span>正在加载项目文件树…</span>
            </div>
          ) : treeError ? (
            <div className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-3 text-center text-[12px] text-[var(--status-error-fg)]">
              {treeError}
            </div>
          ) : treeProjectPath === null ? (
            <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
              当前会话未绑定本地项目目录
            </div>
          ) : visibleFileTree.length === 0 ? (
            <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
              {normalizedFilter ? "未找到匹配文件" : "当前项目目录为空"}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto overscroll-contain rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 p-1">
              {renderTreeNodes(visibleFileTree)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
