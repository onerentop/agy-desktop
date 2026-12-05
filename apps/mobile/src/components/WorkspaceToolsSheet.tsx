import { FolderOpen, Globe, Monitor, Terminal, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import { BgProcessesTabContent } from "./workspace-tools/BgProcessesTabContent.tsx";
import { FilesTabContent } from "./workspace-tools/FilesTabContent.tsx";
import {
  type PreviewFrameRenderParams,
  PreviewTabContent,
} from "./workspace-tools/PreviewTabContent.tsx";
import { TerminalTabContent } from "./workspace-tools/TerminalTabContent.tsx";
import { FOCUS_RING_CLS, type PendingPreviewPort } from "./workspace-tools/utils.ts";

export type WorkspaceToolTab = "files" | "terminal" | "bg" | "preview";

interface WorkspaceToolsSheetProps {
  open: boolean;
  initialTab?: WorkspaceToolTab;
  onClose: () => void;
  onInsertFileRef: (relPath: string) => void;
}

const WORKSPACE_TOOL_TABS: ReadonlyArray<{
  id: WorkspaceToolTab;
  label: string;
  Icon: typeof FolderOpen;
}> = [
  { id: "files", label: "文件", Icon: FolderOpen },
  { id: "terminal", label: "终端", Icon: Terminal },
  { id: "bg", label: "后台日志", Icon: Monitor },
  { id: "preview", label: "预览", Icon: Globe },
];

const renderSandboxedPreviewFrame = ({
  target,
  mode,
  viewport,
  srcDoc,
  url,
  onIframeError,
}: PreviewFrameRenderParams) => {
  if (mode === "srcdoc" && srcDoc !== null) {
    return (
      <iframe
        title={`预览 ${target.title}`}
        srcDoc={srcDoc}
        sandbox="allow-scripts allow-forms"
        className={`h-full rounded-[10px] border border-[var(--border-hairline)] bg-white ${
          viewport === "mobile" ? "w-full max-w-[390px]" : "w-full"
        }`}
      />
    );
  }
  if (url) {
    return (
      <iframe
        title={`预览 ${target.title}`}
        src={url}
        sandbox="allow-scripts allow-forms"
        onError={onIframeError}
        className={`h-full rounded-[10px] border border-[var(--border-hairline)] bg-white ${
          viewport === "mobile" ? "w-full max-w-[390px]" : "w-full"
        }`}
      />
    );
  }
  return (
    <div className="flex items-center justify-center text-[12px] text-[var(--text-muted)]">
      正在准备安全预览通道…
    </div>
  );
};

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

  const activeHost = useMemo(
    () => hosts.find((h) => h.id === activeHostId) ?? null,
    [hosts, activeHostId],
  );
  const isRelayHost = useMemo(() => {
    if (!activeHost) return false;
    return (
      /\/t\/[^/]+$/i.test(activeHost.baseUrl) || (activeHost.deviceLabel ?? "").includes("Relay")
    );
  }, [activeHost]);

  const [activeTab, setActiveTab] = useState<WorkspaceToolTab>(initialTab);
  const [pendingPreviewPort, setPendingPreviewPort] = useState<PendingPreviewPort | null>(null);
  const prevSessionIdRef = useRef<string | null>(activeSessionId);

  useEffect(() => {
    if (prevSessionIdRef.current === activeSessionId) return;
    prevSessionIdRef.current = activeSessionId;
    setPendingPreviewPort(null);
  }, [activeSessionId]);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  const handleOpenTerminalPortPreview = useCallback((port: number, termLabel?: string) => {
    const fallbackTitle = `${termLabel || "终端"} :${port}`;
    setPendingPreviewPort({ port, label: fallbackTitle });
    setActiveTab("preview");
  }, []);

  const handleConsumePendingPreviewPort = useCallback(() => {
    setPendingPreviewPort(null);
  }, []);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        type="button"
        aria-label="关闭工作区工具"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="工作区工具"
        data-testid="workspace-tools-sheet"
        className="animate-sheet-up relative z-10 flex h-[86dvh] w-full max-w-2xl flex-col rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 safe-px pb-[max(16px,env(safe-area-inset-bottom))] pt-2.5 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />

        {/* Header + 4-Segment Native Capsule Tabs */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="grid flex-1 grid-cols-4 gap-1 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
            {WORKSPACE_TOOL_TABS.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-[9px] text-[12px] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS} ${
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
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab 1: Read-only Workspace File Tree & Code Preview (#5) */}
        {activeTab === "files" ? (
          <FilesTabContent
            activeSessionId={activeSessionId}
            canFiles={Boolean(capabilities.files)}
            onClose={onClose}
            onInsertFileRef={onInsertFileRef}
          />
        ) : null}

        {/* Tab 1.5: Interactive Remote Terminal (#8) */}
        {activeTab === "terminal" ? (
          <TerminalTabContent
            activeSessionId={activeSessionId}
            canTerminals={Boolean(capabilities.terminals)}
            onOpenPortPreview={handleOpenTerminalPortPreview}
          />
        ) : null}

        {/* Tab 2: Background Processes & Logs (#6) */}
        {activeTab === "bg" ? (
          <BgProcessesTabContent
            activeSessionId={activeSessionId}
            canBgProcesses={Boolean(capabilities.bgProcesses)}
          />
        ) : null}

        {/* Tab 3: Local Dev Preview Discovery & Controlled Proxy (#8) */}
        {activeTab === "preview" ? (
          <PreviewTabContent
            activeSessionId={activeSessionId}
            canPreview={Boolean(capabilities.preview)}
            isRelayHost={isRelayHost}
            pendingPreviewPort={pendingPreviewPort}
            onConsumePendingPreviewPort={handleConsumePendingPreviewPort}
            renderPreviewFrame={renderSandboxedPreviewFrame}
          />
        ) : null}
      </div>
    </div>
  );
}
