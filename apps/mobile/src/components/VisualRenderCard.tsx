import {
  buildVisualRenderSrcDoc,
  clampVisualRenderHeight,
  getVisualThemeVariables,
  type VisualRenderReference,
} from "@agy-desktop/shared";
import { Check, Code2, Copy, Eye, Loader2, Maximize2, RotateCw, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getMobileBridge } from "../services/nativeBridge.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import { useThemeStore } from "../utils/theme.ts";
import { showToast } from "./ToastHost.tsx";

const MOBILE_VISUAL_MAX_HEIGHT = 2000;

export type VisualRenderCardProps =
  | {
      reference: VisualRenderReference;
      status?: string;
      inlineCode?: undefined;
      language?: undefined;
      title?: undefined;
    }
  | {
      reference?: undefined;
      status?: undefined;
      inlineCode: string;
      language: "html:viz" | "viz" | "svg";
      title?: string;
    };

function clampMobileHeight(h?: number): number {
  return Math.min(MOBILE_VISUAL_MAX_HEIGHT, clampVisualRenderHeight(h));
}

export function VisualRenderCard(props: VisualRenderCardProps) {
  const isInlineMode = typeof props.inlineCode === "string";
  const refInlineHtml =
    !isInlineMode &&
    typeof props.reference.inlineHtml === "string" &&
    props.reference.inlineHtml.trim().length > 0
      ? props.reference.inlineHtml
      : null;
  const visualId = isInlineMode ? null : props.reference.visualId;
  const displayTitle = isInlineMode
    ? props.title || (props.language === "svg" ? "SVG 矢量图" : "内联视觉卡片")
    : props.reference.title;
  const initialSuggestedHeight = isInlineMode ? 280 : props.reference.height;
  const isSvg = isInlineMode && props.language === "svg";

  const activeHostId = useMobileStore((s) => s.activeHostId);
  const getVisualRender = useMobileStore((s) => s.getVisualRender);
  const theme = useThemeStore((s) => s.theme);
  const isDark = theme === "dark";

  const frameId = useId();
  const fullscreenFrameId = `${frameId}-fs`;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const fullscreenIframeRef = useRef<HTMLIFrameElement | null>(null);
  const initialIsDarkRef = useRef(isDark);
  const fullscreenInitialIsDarkRef = useRef(isDark);

  const [html, setHtml] = useState<string | null>(() =>
    isInlineMode ? props.inlineCode : refInlineHtml,
  );
  const [loading, setLoading] = useState<boolean>(() => !isInlineMode && refInlineHtml === null);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [height, setHeight] = useState<number>(() => clampMobileHeight(initialSuggestedHeight));
  const [copied, setCopied] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: visualId is an intentional trigger to reset the height for a different visual
  useEffect(() => {
    setHeight(clampMobileHeight(initialSuggestedHeight));
  }, [visualId, initialSuggestedHeight]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: activeHostId/reloadNonce are intentional triggers to refetch after a host switch or manual reload
  useEffect(() => {
    if (isInlineMode) {
      setHtml(props.inlineCode);
      setLoading(false);
      setError(null);
      return;
    }
    if (refInlineHtml !== null) {
      setHtml(refInlineHtml);
      setLoading(false);
      setError(null);
      return;
    }
    if (!visualId) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    void getVisualRender(visualId)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.html) {
          setHtml(res.html);
          setError(null);
        } else {
          setHtml(null);
          setError("未能加载视觉图表内容");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setHtml(null);
        setError(err instanceof Error ? err.message : "加载视觉图表失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    isInlineMode,
    props.inlineCode,
    refInlineHtml,
    visualId,
    activeHostId,
    reloadNonce,
    getVisualRender,
  ]);

  // Build srcDoc once per HTML payload / preview mount so theme switches update live via postMessage without reload
  const srcDoc = useMemo(() => {
    if (!html || viewMode !== "preview") return null;
    return buildVisualRenderSrcDoc(html, {
      isDark: initialIsDarkRef.current,
      frameId,
      isSvg,
    });
  }, [html, frameId, isSvg, viewMode]);

  const fullscreenSrcDoc = useMemo(() => {
    if (!html || !fullscreen) return null;
    return buildVisualRenderSrcDoc(html, {
      isDark: fullscreenInitialIsDarkRef.current,
      frameId: fullscreenFrameId,
      isSvg,
    });
  }, [html, fullscreen, fullscreenFrameId, isSvg]);

  const postThemeToFrame = useCallback(
    (frame: HTMLIFrameElement | null, targetFrameId: string) => {
      if (!frame?.contentWindow) return;
      try {
        frame.contentWindow.postMessage(
          {
            type: "agy-visual-theme",
            frameId: targetFrameId,
            isDark,
            variables: getVisualThemeVariables(isDark),
          },
          "*",
        );
      } catch {
        // Ignore teardown messaging errors
      }
    },
    [isDark],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: srcDoc is an intentional trigger to re-post the theme after the iframe document reloads
  useEffect(() => {
    postThemeToFrame(iframeRef.current, frameId);
  }, [postThemeToFrame, frameId, srcDoc]);

  useEffect(() => {
    if (fullscreen) {
      postThemeToFrame(fullscreenIframeRef.current, fullscreenFrameId);
    }
  }, [fullscreen, postThemeToFrame, fullscreenFrameId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onMessage = (ev: MessageEvent) => {
      // Opaque-origin sandboxed srcdoc iframes always post with origin "null".
      if (ev.origin !== "null") return;
      if (!iframeRef.current?.contentWindow || ev.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = ev.data as { type?: string; frameId?: string; height?: number } | null;
      if (
        data &&
        data.type === "agy-visual-height" &&
        data.frameId === frameId &&
        typeof data.height === "number" &&
        Number.isFinite(data.height)
      ) {
        setHeight(clampMobileHeight(data.height + 4));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frameId]);

  useEffect(() => {
    if (!fullscreen || typeof window === "undefined") return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [fullscreen]);

  const handleCopy = async () => {
    if (!html) return;
    const bridge = getMobileBridge();
    const ok = bridge.copyText ? await bridge.copyText(html) : false;
    if (ok) {
      setCopied(true);
      void bridge.haptic({ style: "light" });
      showToast("图表代码已复制", "success");
      setTimeout(() => setCopied(false), 1500);
    } else {
      showToast("复制失败，请切换源码手动复制", "warn");
    }
  };

  const isRunning = !isInlineMode && (props.status === "in_progress" || props.status === "pending");

  return (
    <>
      <div
        data-testid="mobile-visual-render-card"
        data-visual-id={visualId ?? "inline"}
        className="porcelain-card my-2 overflow-hidden rounded-[15px] border border-[var(--border-hairline)] bg-transparent"
      >
        {/* Minimal header toolbar */}
        <div className="hairline-b flex items-center justify-between gap-2 bg-[var(--bg-subtle)]/75 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
              {displayTitle}
            </span>
            {isRunning ? (
              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent-brand)]" />
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <div className="flex rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
              <button
                type="button"
                onClick={() => {
                  initialIsDarkRef.current = isDark;
                  setViewMode("preview");
                }}
                aria-label="预览图表"
                className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[10.5px] font-semibold transition-colors ${
                  viewMode === "preview"
                    ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                    : "text-[var(--text-muted)]"
                }`}
              >
                <Eye className="h-3 w-3" />
                <span>预览</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("source")}
                aria-label="查看源码"
                className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[10.5px] font-semibold transition-colors ${
                  viewMode === "source"
                    ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                    : "text-[var(--text-muted)]"
                }`}
              >
                <Code2 className="h-3 w-3" />
                <span>源码</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!html}
              aria-label="复制 HTML"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] active:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                fullscreenInitialIsDarkRef.current = isDark;
                setFullscreen(true);
              }}
              disabled={!html}
              aria-label="全屏查看图表"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] active:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Content */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-4 py-7 text-[12px] text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
            <span>正在加载内联图表…</span>
          </div>
        ) : error ? (
          <div className="flex items-center justify-between gap-2 px-3 py-3 text-[12px] text-[var(--status-error-fg)]">
            <span className="min-w-0 truncate">{error}</span>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)]"
            >
              <RotateCw className="h-3 w-3" />
              <span>重试</span>
            </button>
          </div>
        ) : viewMode === "preview" && srcDoc ? (
          <iframe
            ref={iframeRef}
            title={displayTitle}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            onLoad={() => postThemeToFrame(iframeRef.current, frameId)}
            style={{ height }}
            className="block w-full border-0 bg-transparent transition-[height] duration-150 ease-out"
          />
        ) : (
          <pre className="selectable-content m-0 max-h-80 overflow-auto bg-[var(--bg-surface)] p-3 font-mono text-[11.5px] leading-[1.55] text-[var(--code-block-fg)]">
            <code>{html ?? ""}</code>
          </pre>
        )}
      </div>

      {fullscreen &&
        fullscreenSrcDoc &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={displayTitle}
            className="fixed inset-0 z-[110] flex flex-col bg-[var(--bg-canvas)]"
            style={{
              paddingTop: "env(safe-area-inset-top)",
              paddingBottom: "env(safe-area-inset-bottom)",
              paddingLeft: "env(safe-area-inset-left)",
              paddingRight: "env(safe-area-inset-right)",
            }}
          >
            <div className="hairline-b flex shrink-0 items-center justify-between gap-2 bg-[var(--bg-surface)] px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
                <span className="truncate text-[14px] font-bold text-[var(--text-primary)]">
                  {displayTitle}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                aria-label="关闭全屏图表"
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 text-[12.5px] font-semibold text-[var(--text-primary)] transition active:scale-95"
              >
                <X className="h-4 w-4" />
                <span>关闭</span>
              </button>
            </div>
            <iframe
              ref={fullscreenIframeRef}
              title={displayTitle}
              sandbox="allow-scripts allow-forms"
              referrerPolicy="no-referrer"
              srcDoc={fullscreenSrcDoc}
              onLoad={() => postThemeToFrame(fullscreenIframeRef.current, fullscreenFrameId)}
              className="min-h-0 w-full flex-1 border-0 bg-transparent"
            />
            <div
              className="hairline-t flex shrink-0 items-center justify-center bg-[var(--bg-surface)] px-4 pt-2"
              style={{ paddingBottom: "max(10px, env(safe-area-inset-bottom, 0px))" }}
            >
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent-cta-bg)] px-5 text-[12.5px] font-semibold text-[var(--accent-cta-fg)] shadow-[var(--shadow-cta)] transition active:scale-95"
              >
                <X className="h-3.5 w-3.5" />
                <span>关闭全屏预览</span>
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
