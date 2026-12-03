import type { BackgroundTaskSummary, FileTreeNode } from "@agy-desktop/shared";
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
  Globe,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { getMobileBridge } from "../services/nativeBridge.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import type {
  RemotePreviewTarget,
  RemoteTerminalSummary,
  SessionFileReadResponse,
} from "../types/mobile.ts";
import { parseAnsiTerminalLines } from "../utils/ansiTerminal.ts";
import { formatRelativeTime } from "../utils/format.ts";
import { showToast } from "./ToastHost.tsx";

export type WorkspaceToolTab = "files" | "terminal" | "bg" | "preview";

interface WorkspaceToolsSheetProps {
  open: boolean;
  initialTab?: WorkspaceToolTab;
  onClose: () => void;
  onInsertFileRef: (relPath: string) => void;
}

function mergeChildrenIntoTree(
  nodes: FileTreeNode[],
  targetRelPath: string,
  children: FileTreeNode[],
): FileTreeNode[] {
  return nodes.map((node) => {
    if (node.relPath === targetRelPath) {
      return { ...node, children };
    }
    if (node.children && node.children.length > 0) {
      return {
        ...node,
        children: mergeChildrenIntoTree(node.children, targetRelPath, children),
      };
    }
    return node;
  });
}

function filterFileTree(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  if (!query) return nodes;
  const out: FileTreeNode[] = [];
  for (const node of nodes) {
    const selfMatch =
      node.name.toLowerCase().includes(query) || node.relPath.toLowerCase().includes(query);
    const filteredKids = node.children ? filterFileTree(node.children, query) : [];
    if (selfMatch || filteredKids.length > 0) {
      out.push({
        ...node,
        ...(node.isDir ? { children: selfMatch ? (node.children ?? filteredKids) : filteredKids } : {}),
      });
    }
  }
  return out;
}

function bgStatusBadge(status: BackgroundTaskSummary["status"]): { label: string; cls: string } {
  switch (status) {
    case "running":
      return {
        label: "运行中",
        cls: "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]",
      };
    case "completed":
      return {
        label: "已完成",
        cls: "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]",
      };
    case "stopped":
      return {
        label: "已停止",
        cls: "bg-[var(--bg-active)] text-[var(--text-muted)]",
      };
    default:
      return {
        label: "失败",
        cls: "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]",
      };
  }
}

export function WorkspaceToolsSheet({
  open,
  initialTab = "files",
  onClose,
  onInsertFileRef,
}: WorkspaceToolsSheetProps) {
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const capabilities = useMobileStore((s) => s.capabilities);
  const listSessionFileTree = useMobileStore((s) => s.listSessionFileTree);
  const readSessionFile = useMobileStore((s) => s.readSessionFile);
  const listBgProcesses = useMobileStore((s) => s.listBgProcesses);
  const getBgOutput = useMobileStore((s) => s.getBgOutput);
  const stopBgProcess = useMobileStore((s) => s.stopBgProcess);
  const listPreviewTargets = useMobileStore((s) => s.listPreviewTargets);
  const issuePreviewProxyUrl = useMobileStore((s) => s.issuePreviewProxyUrl);
  const fetchPreviewContent = useMobileStore((s) => s.fetchPreviewContent);
  const terminalBuffers = useMobileStore((s) => s.terminalBuffers);
  const listTerminals = useMobileStore((s) => s.listTerminals);
  const createTerminal = useMobileStore((s) => s.createTerminal);
  const getTerminalOutput = useMobileStore((s) => s.getTerminalOutput);
  const writeTerminal = useMobileStore((s) => s.writeTerminal);
  const writeTerminalRaw = useMobileStore((s) => s.writeTerminalRaw);
  const interruptTerminal = useMobileStore((s) => s.interruptTerminal);
  const clearTerminalBuffer = useMobileStore((s) => s.clearTerminalBuffer);
  const closeTerminal = useMobileStore((s) => s.closeTerminal);

  const activeHost = useMemo(
    () => hosts.find((h) => h.id === activeHostId) ?? null,
    [hosts, activeHostId],
  );
  const isRelayHost = useMemo(() => {
    if (!activeHost) return false;
    return (
      /\/t\/[^/]+$/i.test(activeHost.baseUrl) ||
      (activeHost.deviceLabel ?? "").includes("Relay")
    );
  }, [activeHost]);

  const [activeTab, setActiveTab] = useState<WorkspaceToolTab>(initialTab);

  // Tab 1: Files state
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

  // Tab 2: Background processes state
  const [bgLoading, setBgLoading] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);
  const [bgProcesses, setBgProcesses] = useState<BackgroundTaskSummary[]>([]);
  const [selectedBgId, setSelectedBgId] = useState<string | null>(null);
  const [bgOutput, setBgOutput] = useState<{ output: string; truncated: boolean } | null>(null);
  const [bgOutputLoading, setBgOutputLoading] = useState(false);
  const [stoppingBgId, setStoppingBgId] = useState<string | null>(null);

  // Tab 3: Preview state
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewTargets, setPreviewTargets] = useState<RemotePreviewTarget[]>([]);
  const [selectedPreviewId, setSelectedPreviewId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<"iframe" | "srcdoc">("iframe");

  // Tab 1.5: Interactive Terminal state (#8)
  const [termLoading, setTermLoading] = useState(false);
  const [termError, setTermError] = useState<string | null>(null);
  const [terminals, setTerminals] = useState<RemoteTerminalSummary[]>([]);
  const [termAllowWrite, setTermAllowWrite] = useState(false);
  const [selectedTermId, setSelectedTermId] = useState<string | null>(null);
  const [termInput, setTermInput] = useState("");
  const [termSending, setTermSending] = useState(false);
  const termOutputEndRef = useRef<HTMLDivElement | null>(null);

  const syncTerminalOutput = useCallback(
    async (id: string) => {
      try {
        const out = await getTerminalOutput(id, { incremental: true });
        setTerminals((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  running: out.running,
                  cwd: out.cwd ?? item.cwd,
                  ...(out.exitCode !== undefined ? { exitCode: out.exitCode } : {}),
                  ...(out.detectedPorts !== undefined ? { detectedPorts: out.detectedPorts } : {}),
                }
              : item,
          ),
        );
      } catch {
        // Ignore transient output sync failures
      }
    },
    [getTerminalOutput],
  );

  const loadTerminals = useCallback(async () => {
    if (!capabilities.terminals) return;
    setTermLoading(true);
    setTermError(null);
    try {
      const res = await listTerminals();
      setTerminals(res.terminals);
      setTermAllowWrite(res.allowWrite);
      const nextId =
        res.terminals.find((t) => t.id === selectedTermId)?.id ?? res.terminals[0]?.id ?? null;
      setSelectedTermId(nextId);
      if (nextId) {
        await syncTerminalOutput(nextId);
      }
    } catch (err) {
      setTermError(err instanceof Error ? err.message : String(err));
    } finally {
      setTermLoading(false);
    }
  }, [capabilities.terminals, listTerminals, selectedTermId, syncTerminalOutput]);

  useEffect(() => {
    if (open && activeTab === "terminal") {
      void loadTerminals();
    }
  }, [open, activeTab, loadTerminals]);

  const selectedTerminal = useMemo(
    () => terminals.find((t) => t.id === selectedTermId) ?? null,
    [terminals, selectedTermId],
  );
  const activeTermOutput = selectedTermId ? (terminalBuffers[selectedTermId] ?? "") : "";
  const parsedTermLines = useMemo(
    () => parseAnsiTerminalLines(activeTermOutput),
    [activeTermOutput],
  );

  useEffect(() => {
    if (open && activeTab === "terminal" && activeTermOutput) {
      termOutputEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [open, activeTab, activeTermOutput]);

  const handleCreateTerminal = async () => {
    setTermSending(true);
    try {
      const created = await createTerminal({ sessionId: activeSessionId });
      const res = await listTerminals();
      setTerminals(
        res.terminals.some((t) => t.id === created.id)
          ? res.terminals
          : [...res.terminals, created],
      );
      setTermAllowWrite(res.allowWrite);
      setSelectedTermId(created.id);
      await syncTerminalOutput(created.id);
      showToast("已新建远程终端", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setTermSending(false);
    }
  };

  const handleSendTerminalCmd = async () => {
    const cmd = termInput.trim();
    if (!selectedTermId || !cmd) return;
    setTermSending(true);
    try {
      await writeTerminal(selectedTermId, cmd);
      setTermInput("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setTermSending(false);
    }
  };

  const handleSendRawTerminalKey = async (rawData: string) => {
    if (!selectedTermId) return;
    try {
      await writeTerminalRaw(selectedTermId, rawData);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleInterruptSelectedTerminal = async () => {
    if (!selectedTermId) return;
    try {
      await interruptTerminal(selectedTermId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleClearSelectedTerminal = async () => {
    if (!selectedTermId) return;
    try {
      await clearTerminalBuffer(selectedTermId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };
  const [previewViewport, setPreviewViewport] = useState<"mobile" | "desktop">("mobile");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewSrcDoc, setPreviewSrcDoc] = useState<string | null>(null);
  const [previewFrameLoading, setPreviewFrameLoading] = useState(false);

  // Sequence guards & stable refs to prevent double fetches and stale async races
  const selectedPreviewIdRef = useRef<string | null>(null);
  const pendingPreviewPortRef = useRef<{ port: number; label: string } | null>(null);
  const treeReqSeqRef = useRef(0);
  const fileReadSeqRef = useRef(0);
  const bgListSeqRef = useRef(0);
  const bgOutputSeqRef = useRef(0);
  const previewListSeqRef = useRef(0);
  const previewTargetSeqRef = useRef(0);

  const selectPreviewTargetId = useCallback((id: string | null) => {
    selectedPreviewIdRef.current = id;
    setSelectedPreviewId(id);
  }, []);

  // Invalidate in-flight requests on unmount
  useEffect(
    () => () => {
      treeReqSeqRef.current += 1;
      fileReadSeqRef.current += 1;
      bgListSeqRef.current += 1;
      bgOutputSeqRef.current += 1;
      previewListSeqRef.current += 1;
      previewTargetSeqRef.current += 1;
    },
    [],
  );

  // Reset all tab states cleanly whenever activeSessionId changes
  useEffect(() => {
    treeReqSeqRef.current += 1;
    fileReadSeqRef.current += 1;
    bgListSeqRef.current += 1;
    bgOutputSeqRef.current += 1;
    previewListSeqRef.current += 1;
    previewTargetSeqRef.current += 1;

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

    setBgLoading(false);
    setBgError(null);
    setBgProcesses([]);
    setSelectedBgId(null);
    setBgOutput(null);
    setBgOutputLoading(false);
    setStoppingBgId(null);

    setPreviewLoading(false);
    setPreviewError(null);
    setPreviewTargets([]);
    selectedPreviewIdRef.current = null;
    pendingPreviewPortRef.current = null;
    setSelectedPreviewId(null);
    setPreviewUrl(null);
    setPreviewSrcDoc(null);
    setPreviewFrameLoading(false);
  }, [activeSessionId]);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  // Load File Tree
  const loadRootTree = useCallback(async () => {
    if (!activeSessionId || !capabilities.files) return;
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
  }, [activeSessionId, capabilities.files, listSessionFileTree]);

  useEffect(() => {
    if (open && activeTab === "files" && activeSessionId && capabilities.files) {
      void loadRootTree();
    }
  }, [open, activeTab, activeSessionId, capabilities.files, loadRootTree]);

  const handleToggleDir = async (node: FileTreeNode) => {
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
  };

  const handleOpenFile = async (relPath: string) => {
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
  };

  const handleCopyFileContent = async () => {
    if (!selectedFile) return;
    const bridge = getMobileBridge();
    const ok = bridge.copyText ? await bridge.copyText(selectedFile.content) : false;
    if (ok) {
      setCopiedCode(true);
      showToast("已复制代码内容", "success");
      setTimeout(() => setCopiedCode(false), 1600);
    } else {
      showToast("复制失败", "warn");
    }
  };

  // Load Background Processes
  const loadBgList = useCallback(async () => {
    if (!activeSessionId || !capabilities.bgProcesses) return;
    const seq = ++bgListSeqRef.current;
    setBgLoading(true);
    setBgError(null);
    try {
      const list = await listBgProcesses(true, activeSessionId);
      if (seq !== bgListSeqRef.current) return;
      setBgProcesses(list);
      setSelectedBgId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      if (seq !== bgListSeqRef.current) return;
      setBgError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === bgListSeqRef.current) {
        setBgLoading(false);
      }
    }
  }, [activeSessionId, capabilities.bgProcesses, listBgProcesses]);

  useEffect(() => {
    if (open && activeTab === "bg" && activeSessionId && capabilities.bgProcesses) {
      void loadBgList();
    }
  }, [open, activeTab, activeSessionId, capabilities.bgProcesses, loadBgList]);

  const loadBgOutputFor = useCallback(
    async (bgId: string, silent = false) => {
      const seq = ++bgOutputSeqRef.current;
      if (!silent) setBgOutputLoading(true);
      try {
        const res = await getBgOutput(bgId);
        if (seq !== bgOutputSeqRef.current) return;
        setBgOutput({ output: res.output, truncated: res.truncated });
      } catch (err) {
        if (seq !== bgOutputSeqRef.current) return;
        if (!silent) {
          showToast(err instanceof Error ? err.message : String(err), "error");
        }
      } finally {
        if (!silent && seq === bgOutputSeqRef.current) {
          setBgOutputLoading(false);
        }
      }
    },
    [getBgOutput],
  );

  const selectedBgProcess = useMemo(
    () => bgProcesses.find((p) => p.id === selectedBgId) ?? null,
    [bgProcesses, selectedBgId],
  );

  useEffect(() => {
    if (!open || activeTab !== "bg" || !selectedBgId || !capabilities.bgProcesses) {
      return;
    }
    void loadBgOutputFor(selectedBgId, false);
    if (selectedBgProcess?.status !== "running") {
      return;
    }
    const timer = setInterval(() => {
      void loadBgOutputFor(selectedBgId, true);
    }, 3_000);
    return () => {
      bgOutputSeqRef.current += 1;
      clearInterval(timer);
    };
  }, [open, activeTab, selectedBgId, selectedBgProcess?.status, capabilities.bgProcesses, loadBgOutputFor]);

  const handleStopBg = async (id: string) => {
    if (stoppingBgId) return;
    setStoppingBgId(id);
    try {
      await stopBgProcess(id);
      showToast("已停止后台命令", "default");
      await loadBgList();
      if (selectedBgId === id) {
        await loadBgOutputFor(id, true);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setStoppingBgId(null);
    }
  };

  // Load Preview Targets
  const loadPreviewForTarget = useCallback(
    async (target: RemotePreviewTarget, preferSrcDoc = false) => {
      const seq = ++previewTargetSeqRef.current;
      setPreviewFrameLoading(true);
      setPreviewError(null);
      try {
        if (preferSrcDoc) {
          const htmlRes = await fetchPreviewContent(target.port, target.path);
          if (seq !== previewTargetSeqRef.current) return;
          setPreviewMode("srcdoc");
          setPreviewSrcDoc(htmlRes.body);
          setPreviewUrl(htmlRes.url);
        } else {
          const proxiedUrl = await issuePreviewProxyUrl(target.port, target.path);
          if (seq !== previewTargetSeqRef.current) return;
          setPreviewMode("iframe");
          setPreviewUrl(proxiedUrl);
          setPreviewSrcDoc(null);
        }
      } catch (err) {
        if (seq !== previewTargetSeqRef.current) return;
        // Fallback to native fetch srcDoc when ticket/iframe fails
        if (!preferSrcDoc) {
          try {
            const htmlRes = await fetchPreviewContent(target.port, target.path);
            if (seq !== previewTargetSeqRef.current) return;
            setPreviewMode("srcdoc");
            setPreviewSrcDoc(htmlRes.body);
            setPreviewUrl(htmlRes.url);
            return;
          } catch {
            // Fall through to error display
          }
        }
        if (seq === previewTargetSeqRef.current) {
          setPreviewError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (seq === previewTargetSeqRef.current) {
          setPreviewFrameLoading(false);
        }
      }
    },
    [fetchPreviewContent, issuePreviewProxyUrl],
  );

  const handleOpenTerminalPortPreview = useCallback(
    (port: number, termLabel?: string) => {
      const fallbackTitle = `${termLabel || "终端"} :${port}`;
      pendingPreviewPortRef.current = { port, label: fallbackTitle };
      setActiveTab("preview");
      if (!capabilities.preview) {
        return;
      }
      if (!activeSessionId) {
        pendingPreviewPortRef.current = null;
        const syntheticTarget: RemotePreviewTarget = {
          id: `terminal-port-${port}`,
          title: fallbackTitle,
          url: `http://127.0.0.1:${port}/`,
          port,
          path: "/",
          source: "bg_process",
        };
        setPreviewTargets((prev) => {
          const existing = prev.find((t) => t.port === port);
          return existing ? prev : [syntheticTarget, ...prev];
        });
        selectPreviewTargetId(syntheticTarget.id);
        const useSrcDocByDefault = isRelayHost || getMobileBridge().mode === "native";
        void loadPreviewForTarget(syntheticTarget, useSrcDocByDefault);
      }
    },
    [
      activeSessionId,
      capabilities.preview,
      isRelayHost,
      loadPreviewForTarget,
      selectPreviewTargetId,
    ],
  );

  const loadPreviewList = useCallback(async () => {
    if (!activeSessionId || !capabilities.preview) return;
    const seq = ++previewListSeqRef.current;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const list = await listPreviewTargets(activeSessionId);
      if (seq !== previewListSeqRef.current) return;
      const requestedPort = pendingPreviewPortRef.current;
      pendingPreviewPortRef.current = null;
      let resolvedList = list;
      let nextTarget: RemotePreviewTarget | null = null;
      if (requestedPort) {
        const matched = list.find((t) => t.port === requestedPort.port);
        if (matched) {
          nextTarget = matched;
        } else {
          const syntheticTarget: RemotePreviewTarget = {
            id: `terminal-port-${requestedPort.port}`,
            title: requestedPort.label,
            url: `http://127.0.0.1:${requestedPort.port}/`,
            port: requestedPort.port,
            path: "/",
            source: "bg_process",
          };
          resolvedList = [syntheticTarget, ...list];
          nextTarget = syntheticTarget;
        }
      } else {
        const currentSelectedId = selectedPreviewIdRef.current;
        nextTarget = list.find((t) => t.id === currentSelectedId) ?? list[0] ?? null;
      }
      setPreviewTargets(resolvedList);
      selectPreviewTargetId(nextTarget?.id ?? null);
      if (nextTarget) {
        const useSrcDocByDefault = isRelayHost || getMobileBridge().mode === "native";
        await loadPreviewForTarget(nextTarget, useSrcDocByDefault);
      } else {
        setPreviewUrl(null);
        setPreviewSrcDoc(null);
      }
    } catch (err) {
      if (seq !== previewListSeqRef.current) return;
      setPreviewError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === previewListSeqRef.current) {
        setPreviewLoading(false);
      }
    }
  }, [
    activeSessionId,
    capabilities.preview,
    isRelayHost,
    listPreviewTargets,
    selectPreviewTargetId,
    loadPreviewForTarget,
  ]);

  useEffect(() => {
    if (open && activeTab === "preview" && activeSessionId && capabilities.preview) {
      void loadPreviewList();
    }
  }, [open, activeTab, activeSessionId, capabilities.preview, loadPreviewList]);

  const normalizedFilter = fileFilter.trim().toLowerCase();
  const visibleFileTree = useMemo(
    () => filterFileTree(fileTree, normalizedFilter),
    [fileTree, normalizedFilter],
  );

  const selectedPreviewTarget = useMemo(
    () => previewTargets.find((t) => t.id === selectedPreviewId) ?? null,
    [previewTargets, selectedPreviewId],
  );

  useEscapeToClose(open, onClose);
  if (!open) return null;

  const renderTreeNodes = (nodes: FileTreeNode[], depth = 0) =>
    nodes.map((node) => {
      const isExpanded = Boolean(normalizedFilter) || Boolean(expandedDirs[node.relPath]);
      const isLoading = Boolean(loadingDirs[node.relPath]);
      return (
        <div key={node.relPath}>
          <div
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className="flex items-center justify-between gap-1.5 rounded-[10px] py-1.5 pr-2 transition-colors hover:bg-[var(--bg-hover)]"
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
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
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
                className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[10.5px] font-medium text-[var(--accent-brand)] transition active:scale-95"
              >
                <AtSign className="h-2.5 w-2.5" />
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

  const codeLines = selectedFile ? selectedFile.content.replace(/\r\n?/g, "\n").split("\n") : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="工作区工具"
        data-testid="workspace-tools-sheet"
        onClick={(e) => e.stopPropagation()}
        className="flex h-[86vh] w-full max-w-2xl flex-col rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 pb-[max(16px,env(safe-area-inset-bottom))] pt-2.5 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />

        {/* Header + 4-Segment Native Capsule Tabs */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="grid flex-1 grid-cols-4 gap-1 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
            {(
              [
                { id: "files", label: "文件", Icon: FolderOpen },
                { id: "terminal", label: "终端", Icon: Terminal },
                { id: "bg", label: "后台日志", Icon: Monitor },
                { id: "preview", label: "预览", Icon: Globe },
              ] as Array<{ id: WorkspaceToolTab; label: string; Icon: typeof FolderOpen }>
            ).map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-[9px] text-[12px] transition ${
                    active
                      ? "bg-[var(--bg-surface)] font-bold text-[var(--accent-brand)] shadow-[var(--shadow-card)]"
                      : "font-medium text-[var(--text-secondary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭工作区工具"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab 1: Read-only Workspace File Tree & Code Preview (#5) */}
        {activeTab === "files" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {!capabilities.files ? (
              <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                桌面端暂未启用工作区文件浏览能力，请更新并重启桌面端
              </div>
            ) : selectedFile ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedFile(null)}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] active:scale-95"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>文件树</span>
                  </button>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] font-semibold text-[var(--text-primary)]">
                    {selectedFile.path}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleCopyFileContent()}
                      aria-label="复制代码"
                      className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] active:scale-95"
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
                      className="btn-cobalt inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold active:scale-95"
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

                <div className="selectable-content flex-1 overflow-auto rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-code)] py-2 font-mono text-[11.5px] leading-[1.58]">
                  {codeLines.map((line, idx) => (
                    <div key={`line-${idx + 1}`} className="flex min-w-max">
                      <span
                        aria-hidden="true"
                        className="w-11 shrink-0 select-none border-r border-[var(--border-hairline)] pr-2 text-right text-[10px] text-[var(--text-muted)] tabular-nums"
                      >
                        {idx + 1}
                      </span>
                      <span className="whitespace-pre px-3 text-[var(--text-primary)]">
                        {line || " "}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="mb-2 flex items-center gap-1.5">
                  <div className="flex h-9 flex-1 items-center gap-2 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5">
                    <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    <input
                      type="search"
                      value={fileFilter}
                      onChange={(e) => setFileFilter(e.target.value)}
                      placeholder="过滤工作区文件名…"
                      aria-label="过滤文件树"
                      className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={treeLoading}
                    onClick={() => void loadRootTree()}
                    aria-label="刷新文件树"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] active:scale-95 disabled:opacity-45"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${treeLoading ? "animate-spin" : ""}`} />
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
                  <div className="flex-1 overflow-y-auto rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 p-1">
                    {renderTreeNodes(visibleFileTree)}
                  </div>
                )}
              </>
            )}
          </div>
        ) : null}

        {/* Tab 1.5: Interactive Remote Terminal (#8) */}
        {activeTab === "terminal" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5">
            {!capabilities.terminals ? (
              <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                桌面端暂未启用远程终端能力，请更新并重启桌面端
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                    {terminals.map((term, idx) => {
                      const pillLabel = term.title?.trim() || term.shell || `#${idx + 1}`;
                      return (
                        <button
                          key={term.id}
                          type="button"
                          onClick={() => {
                            setSelectedTermId(term.id);
                            void syncTerminalOutput(term.id);
                          }}
                          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 font-mono text-[11px] transition active:scale-95 ${
                            selectedTermId === term.id
                              ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              term.running ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]"
                            }`}
                          />
                          <span>#{idx + 1}</span>
                          <span className="max-w-[96px] truncate">{pillLabel}</span>
                        </button>
                      );
                    })}
                    {termAllowWrite ? (
                      <button
                        type="button"
                        disabled={termSending}
                        onClick={() => void handleCreateTerminal()}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] active:scale-95 disabled:opacity-45"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>新建</span>
                      </button>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    disabled={termLoading}
                    onClick={() => void loadTerminals()}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] active:scale-95 disabled:opacity-45"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${termLoading ? "animate-spin" : ""}`} />
                    <span>刷新</span>
                  </button>
                </div>

                {!termAllowWrite ? (
                  <div className="rounded-[12px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-2 text-[11.5px] text-[var(--status-warning-fg)]">
                    当前为只读观察模式。如需从手机输入终端命令，请在桌面端开启「允许远程完全访问」。
                  </div>
                ) : null}

                {termError ? (
                  <div className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]">
                    {termError}
                  </div>
                ) : terminals.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                    <span>桌面端当前暂无打开的交互终端</span>
                    {termAllowWrite ? (
                      <button
                        type="button"
                        disabled={termSending}
                        onClick={() => void handleCreateTerminal()}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent-brand)] px-4 text-[12px] font-semibold text-white active:scale-95 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>新建桌面终端</span>
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col gap-2">
                    <div className="flex flex-col gap-1.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 px-2.5 py-2 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              selectedTerminal?.running
                                ? "bg-[var(--status-success)]"
                                : "bg-[var(--text-muted)]"
                            }`}
                          />
                          <span className="truncate font-mono text-[11.5px] font-semibold text-[var(--text-primary)]">
                            {selectedTerminal?.title?.trim() || selectedTerminal?.shell || "Shell"}
                          </span>
                          {selectedTerminal &&
                          (typeof selectedTerminal.exitCode === "number" ||
                            !selectedTerminal.running) ? (
                            <span
                              data-testid="terminal-exit-badge"
                              className={`shrink-0 rounded-full border px-1.5 py-px font-mono text-[10px] font-semibold ${
                                typeof selectedTerminal.exitCode === "number" &&
                                selectedTerminal.exitCode !== 0
                                  ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                              }`}
                            >
                              {typeof selectedTerminal.exitCode === "number"
                                ? `exit ${selectedTerminal.exitCode}`
                                : "已退出"}
                            </span>
                          ) : null}
                          <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                            {selectedTerminal?.cwd ?? ""}
                          </span>
                        </div>

                        {termAllowWrite && selectedTermId ? (
                          <button
                            type="button"
                            onClick={async () => {
                              await closeTerminal(selectedTermId);
                              await loadTerminals();
                            }}
                            aria-label="关闭终端"
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--status-error-fg)] active:scale-95"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>

                      {selectedTerminal?.detectedPorts &&
                      selectedTerminal.detectedPorts.length > 0 ? (
                        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pt-0.5">
                          <span className="shrink-0 text-[10.5px] text-[var(--text-muted)]">
                            监听端口
                          </span>
                          {selectedTerminal.detectedPorts.map((port) => (
                            <button
                              key={`term-port-${port}`}
                              type="button"
                              onClick={() =>
                                handleOpenTerminalPortPreview(
                                  port,
                                  selectedTerminal.title?.trim() || selectedTerminal.shell,
                                )
                              }
                              aria-label={`预览端口 ${port}`}
                              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2 font-mono text-[10.5px] font-semibold text-[var(--accent-brand)] transition active:scale-95"
                            >
                              <Globe className="h-2.5 w-2.5" />
                              <span>:{port}</span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div
                      role="log"
                      aria-live="polite"
                      data-testid="mobile-terminal-output"
                      className="selectable-content min-h-0 flex-1 overflow-auto rounded-[14px] border border-[var(--border-hairline)] bg-[#0f1117] p-3 font-mono text-[11.5px] leading-[1.45] whitespace-pre-wrap break-all text-[#e5e7eb]"
                    >
                      {parsedTermLines.length === 0 ? (
                        <span className="text-[#9ca3af]">（终端输出为空）</span>
                      ) : (
                        parsedTermLines.map((line) => {
                          let charOffset = 0;
                          return (
                            <div key={line.key} className="min-h-[1.45em]">
                              {line.spans.length === 0
                                ? "\u00a0"
                                : line.spans.map((span) => {
                                    const spanKey = `${line.key}-${charOffset}`;
                                    charOffset += span.text.length;
                                    return (
                                      <span
                                        key={spanKey}
                                        style={span.color ? { color: span.color } : undefined}
                                        className={
                                          `${span.bold ? "font-bold " : ""}${span.dim ? "opacity-65" : ""}`.trim() ||
                                          undefined
                                        }
                                      >
                                        {span.text}
                                      </span>
                                    );
                                  })}
                            </div>
                          );
                        })
                      )}
                      <div ref={termOutputEndRef} />
                    </div>

                    {termAllowWrite && selectedTermId ? (
                      <>
                        <div
                          role="toolbar"
                          aria-label="终端快捷按键"
                          data-testid="terminal-quick-keys"
                          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto py-0.5"
                        >
                          <button
                            type="button"
                            onClick={() => void handleSendRawTerminalKey("\t")}
                            className="inline-flex h-7 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 font-mono text-[11px] font-medium text-[var(--text-primary)] active:scale-95"
                          >
                            Tab
                          </button>
                          <button
                            type="button"
                            aria-label="历史上一条"
                            onClick={() => void handleSendRawTerminalKey("\x1b[A")}
                            className="inline-flex h-7 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 font-mono text-[11px] font-medium text-[var(--text-primary)] active:scale-95"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label="历史下一条"
                            onClick={() => void handleSendRawTerminalKey("\x1b[B")}
                            className="inline-flex h-7 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 font-mono text-[11px] font-medium text-[var(--text-primary)] active:scale-95"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleInterruptSelectedTerminal()}
                            className="inline-flex h-7 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 font-mono text-[11px] font-semibold text-[var(--status-warning-fg)] active:scale-95"
                          >
                            Ctrl+C
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSendRawTerminalKey("\x04")}
                            className="inline-flex h-7 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 font-mono text-[11px] font-medium text-[var(--text-primary)] active:scale-95"
                          >
                            Ctrl+D
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleClearSelectedTerminal()}
                            className="inline-flex h-7 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] active:scale-95"
                          >
                            清屏
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={termInput}
                            onChange={(e) => setTermInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void handleSendTerminalCmd();
                              }
                            }}
                            placeholder="输入 Shell 命令后回车…"
                            className="h-10 min-w-0 flex-1 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-brand)]"
                          />
                          <button
                            type="button"
                            disabled={termSending || !termInput.trim()}
                            onClick={() => void handleSendTerminalCmd()}
                            aria-label="发送终端命令"
                            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-brand)] text-white transition active:scale-95 disabled:opacity-40"
                          >
                            <Send className="h-4 w-4" />
                          </button>
                        </div>
                      </>
                    ) : null}
                  </div>
                )}
              </>
            )}
          </div>
        ) : null}

        {/* Tab 2: Background Processes & Logs (#6) */}
        {activeTab === "bg" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5">
            {!capabilities.bgProcesses ? (
              <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                桌面端暂未启用后台日志能力，请更新并重启桌面端
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                    后台命令 · {bgProcesses.length} 个任务
                  </span>
                  <button
                    type="button"
                    disabled={bgLoading}
                    onClick={() => void loadBgList()}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] active:scale-95 disabled:opacity-45"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${bgLoading ? "animate-spin" : ""}`} />
                    <span>刷新</span>
                  </button>
                </div>

                {bgError ? (
                  <div className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]">
                    {bgError}
                  </div>
                ) : bgProcesses.length === 0 ? (
                  <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                    当前暂无后台运行或历史命令
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col gap-2">
                    <div className="flex max-h-[168px] shrink-0 flex-col gap-1.5 overflow-y-auto">
                      {bgProcesses.map((proc) => {
                        const meta = bgStatusBadge(proc.status);
                        const selected = proc.id === selectedBgId;
                        return (
                          <div
                            key={proc.id}
                            className={`flex items-center justify-between gap-2 rounded-[12px] border px-3 py-2 ${
                              selected
                                ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]/50"
                                : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedBgId(proc.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold ${meta.cls}`}
                                >
                                  {meta.label}
                                </span>
                                <span className="truncate font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                                  {proc.command}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                                <span>{formatRelativeTime(proc.startedAt)}</span>
                                {proc.exitCode !== null ? (
                                  <span className="font-mono">exit {proc.exitCode}</span>
                                ) : null}
                              </div>
                            </button>

                            {proc.status === "running" ? (
                              <button
                                type="button"
                                disabled={stoppingBgId === proc.id}
                                onClick={() => void handleStopBg(proc.id)}
                                aria-label={`停止命令 ${proc.command}`}
                                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-2.5 text-[11px] font-semibold text-[var(--status-error)] active:scale-95 disabled:opacity-45"
                              >
                                {stoppingBgId === proc.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Square className="h-2.5 w-2.5 fill-current" />
                                )}
                                <span>停止</span>
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    {selectedBgProcess ? (
                      <div className="flex min-h-0 flex-1 flex-col rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-code)]">
                        <div className="hairline-b flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
                          <span className="truncate font-mono">
                            {selectedBgProcess.command}
                            {selectedBgProcess.status === "running" ? " · 每 3s 自动刷新" : ""}
                          </span>
                          <button
                            type="button"
                            onClick={() => void loadBgOutputFor(selectedBgProcess.id, false)}
                            className="inline-flex items-center gap-1 text-[var(--accent-brand)]"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${bgOutputLoading ? "animate-spin" : ""}`}
                            />
                            <span>拉取</span>
                          </button>
                        </div>
                        <pre className="selectable-content m-0 flex-1 overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-[11px] leading-[1.52] text-[var(--text-primary)]">
                          {bgOutputLoading && !bgOutput
                            ? "正在加载终端日志…"
                            : bgOutput?.output || "（暂无标准输出）"}
                        </pre>
                        {bgOutput?.truncated ? (
                          <div className="hairline-t px-3 py-1 text-[10px] text-[var(--text-muted)]">
                            日志已截断，仅展示尾部最新 120,000 字符
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )}
              </>
            )}
          </div>
        ) : null}

        {/* Tab 3: Local Dev Preview Discovery & Controlled Proxy (#8) */}
        {activeTab === "preview" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5">
            {!capabilities.preview ? (
              <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                桌面端暂未启用本地实时预览能力，请更新并重启桌面端
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                    {previewTargets.map((target) => {
                      const active = target.id === selectedPreviewId;
                      return (
                        <button
                          key={target.id}
                          type="button"
                          onClick={() => {
                            selectPreviewTargetId(target.id);
                            void loadPreviewForTarget(target, previewMode === "srcdoc");
                          }}
                          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-medium transition active:scale-95 ${
                            active
                              ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <Globe className="h-3 w-3" />
                          <span className="max-w-[120px] truncate">{target.title}</span>
                          <span className="font-mono text-[10px] opacity-80">:{target.port}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewViewport((v) => (v === "mobile" ? "desktop" : "mobile"))
                      }
                      aria-label={previewViewport === "mobile" ? "切换桌面视口" : "切换手机视口"}
                      title={previewViewport === "mobile" ? "手机视口" : "桌面视口"}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                    >
                      {previewViewport === "mobile" ? (
                        <Smartphone className="h-3.5 w-3.5" />
                      ) : (
                        <Monitor className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={previewLoading || previewFrameLoading}
                      onClick={() => {
                        if (selectedPreviewTarget) {
                          void loadPreviewForTarget(selectedPreviewTarget, previewMode === "srcdoc");
                        } else {
                          void loadPreviewList();
                        }
                      }}
                      aria-label="刷新预览"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] disabled:opacity-45"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${previewLoading || previewFrameLoading ? "animate-spin" : ""}`}
                      />
                    </button>
                  </div>
                </div>

                {previewError ? (
                  <div className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]">
                    {previewError}
                  </div>
                ) : previewLoading && previewTargets.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-[var(--text-muted)]">
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                    <span>正在发现桌面端本地预览端口…</span>
                  </div>
                ) : !selectedPreviewTarget ? (
                  <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                    未发现活跃的本地 Dev Server 或桌面预览标签页，请先在桌面端启动开发服务器后点击刷新
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
                    <div className="hairline-b flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
                      <span className="truncate font-mono">
                        127.0.0.1:{selectedPreviewTarget.port}
                        {selectedPreviewTarget.path}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void loadPreviewForTarget(
                            selectedPreviewTarget,
                            previewMode !== "srcdoc",
                          )
                        }
                        className="shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-brand)]"
                      >
                        {previewMode === "srcdoc" ? "切实时代理" : "切快照渲染"}
                      </button>
                    </div>
                    <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-[var(--bg-canvas)] p-2">
                      {previewMode === "srcdoc" && previewSrcDoc !== null ? (
                        <iframe
                          title={`预览 ${selectedPreviewTarget.title}`}
                          srcDoc={previewSrcDoc}
                          sandbox="allow-scripts allow-forms"
                          className={`h-full rounded-[10px] border border-[var(--border-hairline)] bg-white ${
                            previewViewport === "mobile" ? "w-full max-w-[390px]" : "w-full"
                          }`}
                        />
                      ) : previewUrl ? (
                        <iframe
                          title={`预览 ${selectedPreviewTarget.title}`}
                          src={previewUrl}
                          sandbox="allow-scripts allow-forms"
                          onError={() => {
                            if (selectedPreviewTarget) {
                              void loadPreviewForTarget(selectedPreviewTarget, true);
                            }
                          }}
                          className={`h-full rounded-[10px] border border-[var(--border-hairline)] bg-white ${
                            previewViewport === "mobile" ? "w-full max-w-[390px]" : "w-full"
                          }`}
                        />
                      ) : (
                        <div className="flex items-center justify-center text-[12px] text-[var(--text-muted)]">
                          正在准备安全预览通道…
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
