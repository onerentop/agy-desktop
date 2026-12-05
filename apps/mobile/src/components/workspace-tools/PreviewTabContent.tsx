import { Globe, Loader2, Monitor, RefreshCw, Smartphone } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import type { RemotePreviewTarget } from "../../types/mobile.ts";
import { FOCUS_RING_CLS, type PendingPreviewPort } from "./utils.ts";

export interface PreviewFrameRenderParams {
  target: RemotePreviewTarget;
  mode: "iframe" | "srcdoc";
  viewport: "mobile" | "desktop";
  srcDoc: string | null;
  url: string | null;
  onIframeError: () => void;
}

export interface PreviewTabContentProps {
  activeSessionId: string | null;
  canPreview: boolean;
  isRelayHost: boolean;
  pendingPreviewPort: PendingPreviewPort | null;
  onConsumePendingPreviewPort: () => void;
  renderPreviewFrame: (params: PreviewFrameRenderParams) => ReactNode;
}

export function PreviewTabContent({
  activeSessionId,
  canPreview,
  isRelayHost,
  pendingPreviewPort,
  onConsumePendingPreviewPort,
  renderPreviewFrame,
}: PreviewTabContentProps) {
  const listPreviewTargets = useMobileStore((s) => s.listPreviewTargets);
  const issuePreviewProxyUrl = useMobileStore((s) => s.issuePreviewProxyUrl);
  const fetchPreviewContent = useMobileStore((s) => s.fetchPreviewContent);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewTargets, setPreviewTargets] = useState<RemotePreviewTarget[]>([]);
  const [selectedPreviewId, setSelectedPreviewId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<"iframe" | "srcdoc">("iframe");
  const [previewViewport, setPreviewViewport] = useState<"mobile" | "desktop">("mobile");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewSrcDoc, setPreviewSrcDoc] = useState<string | null>(null);
  const [previewFrameLoading, setPreviewFrameLoading] = useState(false);

  const selectedPreviewIdRef = useRef<string | null>(null);
  const pendingPreviewPortRef = useRef<PendingPreviewPort | null>(pendingPreviewPort);
  const previewListSeqRef = useRef(0);
  const previewTargetSeqRef = useRef(0);

  pendingPreviewPortRef.current = pendingPreviewPort;

  const selectPreviewTargetId = useCallback((id: string | null) => {
    selectedPreviewIdRef.current = id;
    setSelectedPreviewId(id);
  }, []);

  useEffect(
    () => () => {
      previewListSeqRef.current += 1;
      previewTargetSeqRef.current += 1;
    },
    [],
  );

  const prevSessionIdRef = useRef<string | null>(activeSessionId);

  useEffect(() => {
    if (prevSessionIdRef.current === activeSessionId) return;
    prevSessionIdRef.current = activeSessionId;
    previewListSeqRef.current += 1;
    previewTargetSeqRef.current += 1;
    setPreviewLoading(false);
    setPreviewError(null);
    setPreviewTargets([]);
    selectedPreviewIdRef.current = null;
    setSelectedPreviewId(null);
    setPreviewUrl(null);
    setPreviewSrcDoc(null);
    setPreviewFrameLoading(false);
  }, [activeSessionId]);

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

  const loadPreviewList = useCallback(async () => {
    if (!activeSessionId || !canPreview) return;
    const seq = ++previewListSeqRef.current;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const list = await listPreviewTargets(activeSessionId);
      if (seq !== previewListSeqRef.current) return;
      const requestedPort = pendingPreviewPortRef.current;
      if (requestedPort) {
        pendingPreviewPortRef.current = null;
        onConsumePendingPreviewPort();
      }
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
    canPreview,
    isRelayHost,
    listPreviewTargets,
    onConsumePendingPreviewPort,
    selectPreviewTargetId,
    loadPreviewForTarget,
  ]);

  useEffect(() => {
    if (!canPreview) return;
    if (activeSessionId) {
      void loadPreviewList();
      return;
    }
    if (pendingPreviewPort) {
      const requestedPort = pendingPreviewPort;
      pendingPreviewPortRef.current = null;
      onConsumePendingPreviewPort();
      const syntheticTarget: RemotePreviewTarget = {
        id: `terminal-port-${requestedPort.port}`,
        title: requestedPort.label,
        url: `http://127.0.0.1:${requestedPort.port}/`,
        port: requestedPort.port,
        path: "/",
        source: "bg_process",
      };
      setPreviewTargets((prev) => {
        const existing = prev.find((t) => t.port === requestedPort.port);
        return existing ? prev : [syntheticTarget, ...prev];
      });
      selectPreviewTargetId(syntheticTarget.id);
      const useSrcDocByDefault = isRelayHost || getMobileBridge().mode === "native";
      void loadPreviewForTarget(syntheticTarget, useSrcDocByDefault);
    }
  }, [
    activeSessionId,
    canPreview,
    isRelayHost,
    loadPreviewForTarget,
    loadPreviewList,
    onConsumePendingPreviewPort,
    pendingPreviewPort,
    selectPreviewTargetId,
  ]);

  const selectedPreviewTarget = useMemo(
    () => previewTargets.find((t) => t.id === selectedPreviewId) ?? null,
    [previewTargets, selectedPreviewId],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      {!canPreview ? (
        <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
          桌面端暂未启用本地实时预览能力，请更新并重启桌面端
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-contain">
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
                    className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-medium transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS} ${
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

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewViewport((v) => (v === "mobile" ? "desktop" : "mobile"))}
                aria-label={previewViewport === "mobile" ? "切换桌面视口" : "切换手机视口"}
                title={previewViewport === "mobile" ? "手机视口" : "桌面视口"}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
              >
                {previewViewport === "mobile" ? (
                  <Smartphone className="h-4 w-4" />
                ) : (
                  <Monitor className="h-4 w-4" />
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
                className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-45 ${FOCUS_RING_CLS}`}
              >
                <RefreshCw
                  className={`h-4 w-4 ${previewLoading || previewFrameLoading ? "animate-spin" : ""}`}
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
                    void loadPreviewForTarget(selectedPreviewTarget, previewMode !== "srcdoc")
                  }
                  className={`inline-flex h-8 shrink-0 items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--accent-brand)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                >
                  {previewMode === "srcdoc" ? "切实时代理" : "切快照渲染"}
                </button>
              </div>
              <div className="flex min-h-0 flex-1 justify-center overflow-auto overscroll-contain bg-[var(--bg-canvas)] p-2">
                {renderPreviewFrame({
                  target: selectedPreviewTarget,
                  mode: previewMode,
                  viewport: previewViewport,
                  srcDoc: previewSrcDoc,
                  url: previewUrl,
                  onIframeError: () => {
                    if (selectedPreviewTarget) {
                      void loadPreviewForTarget(selectedPreviewTarget, true);
                    }
                  },
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
