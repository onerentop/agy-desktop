import {
  buildVisualRenderSrcDoc,
  clampVisualRenderHeight,
  getVisualThemeVariables,
  type VisualRenderReference,
} from "@agy-desktop/shared";
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  Loader2,
  Maximize2,
  RotateCw,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

const MAX_VISUAL_HTML_CACHE = 60;
const visualHtmlCache = new Map<string, string>();

function getCachedVisualHtml(visualId: string): string | undefined {
  const hit = visualHtmlCache.get(visualId);
  if (hit !== undefined) {
    // Refresh LRU recency
    visualHtmlCache.delete(visualId);
    visualHtmlCache.set(visualId, hit);
  }
  return hit;
}

function setCachedVisualHtml(visualId: string, html: string): void {
  if (visualHtmlCache.has(visualId)) {
    visualHtmlCache.delete(visualId);
  } else if (visualHtmlCache.size >= MAX_VISUAL_HTML_CACHE) {
    const oldest = visualHtmlCache.keys().next().value;
    if (oldest !== undefined) visualHtmlCache.delete(oldest);
  }
  visualHtmlCache.set(visualId, html);
}

export function VisualRenderCard({
  reference,
  isDark,
  status,
}: {
  reference: VisualRenderReference;
  isDark: boolean;
  status?: string;
}) {
  const { t } = useTranslation();
  const pushLightbox = useAppStore((s) => s.pushLightbox);
  const popLightbox = useAppStore((s) => s.popLightbox);
  const frameId = useId();
  const fullscreenFrameId = `${frameId}-fs`;

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const fullscreenIframeRef = useRef<HTMLIFrameElement | null>(null);
  const initialIsDarkRef = useRef(isDark);
  const fullscreenInitialIsDarkRef = useRef(isDark);

  const [html, setHtml] = useState<string | null>(
    () => reference.inlineHtml ?? getCachedVisualHtml(reference.visualId) ?? null,
  );
  const [loading, setLoading] = useState<boolean>(
    () =>
      reference.inlineHtml === undefined && getCachedVisualHtml(reference.visualId) === undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [height, setHeight] = useState<number>(() => clampVisualRenderHeight(reference.height));
  const [copied, setCopied] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reference.visualId is an intentional trigger to reset the height for a different visual
  useEffect(() => {
    setHeight(clampVisualRenderHeight(reference.height));
  }, [reference.visualId, reference.height]);

  useEffect(() => {
    if (typeof reference.inlineHtml === "string" && reference.inlineHtml.trim().length > 0) {
      setHtml(reference.inlineHtml);
      setLoading(false);
      setError(null);
      return;
    }
    const cached = getCachedVisualHtml(reference.visualId);
    if (cached !== undefined && reloadNonce === 0) {
      setHtml(cached);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const readApi = window.agyDesktop?.visuals?.read;
    if (typeof readApi !== "function") {
      setLoading(false);
      setError("Visual render bridge is unavailable.");
      return;
    }

    void readApi(reference.visualId)
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setCachedVisualHtml(reference.visualId, res.html);
          setHtml(res.html);
          setError(null);
        } else {
          setHtml(null);
          setError(res.error || "Failed to load visual render.");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setHtml(null);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reference.visualId, reference.inlineHtml, reloadNonce]);

  // Build srcDoc once per HTML payload / preview mount so toggling light/dark never reloads the iframe
  const srcDoc = useMemo(() => {
    if (!html || viewMode !== "preview") return null;
    return buildVisualRenderSrcDoc(html, {
      isDark: initialIsDarkRef.current,
      frameId,
    });
  }, [html, frameId, viewMode]);

  const fullscreenSrcDoc = useMemo(() => {
    if (!html || !fullscreen) return null;
    return buildVisualRenderSrcDoc(html, {
      isDark: fullscreenInitialIsDarkRef.current,
      frameId: fullscreenFrameId,
    });
  }, [html, fullscreen, fullscreenFrameId]);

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
        // Ignore cross-frame messaging errors during teardown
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
        setHeight(clampVisualRenderHeight(data.height + 4));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frameId]);

  useEffect(() => {
    if (!fullscreen) return;
    pushLightbox();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      popLightbox();
    };
  }, [fullscreen, pushLightbox, popLightbox]);

  const handleCopy = () => {
    if (!html) return;
    void navigator.clipboard.writeText(html);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const handleOpenExternal = () => {
    if (!html) return;
    const themedDoc = buildVisualRenderSrcDoc(html, { isDark, frameId: `${frameId}-ext` });
    void window.agyDesktop?.genUi?.openExternal(themedDoc, "html:viz");
  };

  const isRunning = status === "in_progress" || status === "pending";

  return (
    <>
      <div
        data-testid="visual-render-card"
        data-visual-id={reference.visualId}
        className="my-2.5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-transparent transition-colors hover:border-[var(--border-strong)]"
      >
        {/* Minimal seamless header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)]/80 bg-[var(--bg-surface)]/45 px-3 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span className="truncate font-medium text-[var(--text-primary)]">
              {reference.title}
            </span>
            {isRunning && (
              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <div className="mr-0.5 flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-0.5">
              <button
                type="button"
                onClick={() => {
                  initialIsDarkRef.current = isDark;
                  setViewMode("preview");
                }}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] transition-colors ${
                  viewMode === "preview"
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Eye className="h-3 w-3" />
                <span>{t("genUiPreview")}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("source")}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] transition-colors ${
                  viewMode === "source"
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Code2 className="h-3 w-3" />
                <span>{t("genUiSource")}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              disabled={!html}
              title={t("copy")}
              className="inline-flex items-center rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              {copied ? (
                <Check className="h-3 w-3 text-[var(--status-success)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                fullscreenInitialIsDarkRef.current = isDark;
                setFullscreen(true);
              }}
              disabled={!html}
              title={t("genUiFullscreen")}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={handleOpenExternal}
              disabled={!html}
              title={t("genUiOpenExternal")}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Body */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            <span>正在加载内联视觉图表…</span>
          </div>
        ) : error ? (
          <div className="flex items-center justify-between gap-3 px-3.5 py-3 text-xs text-[var(--status-error)]">
            <span className="min-w-0 truncate">{error}</span>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RotateCw className="h-3 w-3" />
              <span>重试</span>
            </button>
          </div>
        ) : viewMode === "preview" && srcDoc ? (
          <iframe
            ref={iframeRef}
            title={reference.title}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            onLoad={() => postThemeToFrame(iframeRef.current, frameId)}
            style={{ height }}
            className="block w-full border-0 bg-transparent transition-[height] duration-150 ease-out"
          />
        ) : (
          <pre className="selectable-content m-0 max-h-96 overflow-auto p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)]">
            <code>{html ?? ""}</code>
          </pre>
        )}
      </div>

      {fullscreen &&
        fullscreenSrcDoc &&
        (typeof document !== "undefined"
          ? createPortal(
              <div
                role="dialog"
                aria-modal="true"
                aria-label={reference.title}
                className="fixed inset-0 z-50 flex items-center justify-center p-6"
              >
                <button
                  type="button"
                  aria-label={t("close")}
                  onClick={() => setFullscreen(false)}
                  className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
                />
                <div className="relative z-10 flex h-[88vh] w-[min(1200px,92vw)] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
                  <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      <span className="truncate font-semibold text-[var(--text-primary)]">
                        {reference.title}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFullscreen(false)}
                      className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <iframe
                    ref={fullscreenIframeRef}
                    title={reference.title}
                    sandbox="allow-scripts allow-forms"
                    referrerPolicy="no-referrer"
                    srcDoc={fullscreenSrcDoc}
                    onLoad={() => postThemeToFrame(fullscreenIframeRef.current, fullscreenFrameId)}
                    className="min-h-0 w-full flex-1 border-0 bg-transparent"
                  />
                </div>
              </div>,
              document.body,
            )
          : null)}
    </>
  );
}
