import { getVisualThemeVariables } from "@agy-desktop/shared";
import { Check, Code2, Copy, ExternalLink, Eye, Maximize2, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { buildGenUiSrcDoc } from "../lib/genUiUtils.ts";
import { useAppStore } from "../stores/appStore.ts";

export function GenUiCard({
  code,
  language,
  isDark,
}: {
  code: string;
  language: string;
  isDark: boolean;
}) {
  const { t } = useTranslation();
  const pushLightbox = useAppStore((s) => s.pushLightbox);
  const popLightbox = useAppStore((s) => s.popLightbox);
  const frameId = useId();
  const fullscreenFrameId = `${frameId}-fs`;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const fullscreenIframeRef = useRef<HTMLIFrameElement | null>(null);
  const initialIsDarkRef = useRef(isDark);
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [height, setHeight] = useState(260);
  const [copied, setCopied] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  // Build srcDoc once per code/language payload so theme changes switch live via postMessage without flashing
  const srcDoc = useMemo(
    () => buildGenUiSrcDoc(code, language, initialIsDarkRef.current, frameId),
    [code, language, frameId],
  );

  const fullscreenSrcDoc = useMemo(
    () => (fullscreen ? buildGenUiSrcDoc(code, language, isDark, fullscreenFrameId) : null),
    [code, language, isDark, fullscreen, fullscreenFrameId],
  );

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
    const onMessage = (ev: MessageEvent) => {
      // Sandboxed srcdoc iframes always post with opaque origin "null".
      if (ev.origin !== "null") return;
      if (!iframeRef.current?.contentWindow || ev.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = ev.data as { type?: string; frameId?: string; height?: number } | null;
      if (
        data &&
        (data.type === "agy-visual-height" || data.type === "agy-genui-height") &&
        data.frameId === frameId &&
        typeof data.height === "number" &&
        Number.isFinite(data.height)
      ) {
        setHeight(Math.min(2000, Math.max(80, Math.round(data.height) + 4)));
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
    void navigator.clipboard.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <>
      <div className="my-2.5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-transparent">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)]/80 bg-[var(--bg-surface)]/45 px-3 py-1.5 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="font-medium text-[var(--text-primary)]">{t("genUiTitle")}</span>
            <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
              {language}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <div className="mr-1 flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("preview")}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] ${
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
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] ${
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
              title={t("copy")}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {copied ? (
                <Check className="h-3 w-3 text-[var(--status-success)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setFullscreen(true)}
              title={t("genUiFullscreen")}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                const themedDoc = buildGenUiSrcDoc(code, language, isDark, `${frameId}-ext`);
                void window.agyDesktop.genUi.openExternal(themedDoc, language);
              }}
              title={t("genUiOpenExternal")}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>

        {viewMode === "preview" ? (
          <iframe
            ref={iframeRef}
            title={t("genUiTitle")}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            onLoad={() => postThemeToFrame(iframeRef.current, frameId)}
            style={{ height }}
            className="block w-full border-0 bg-transparent transition-[height] duration-150 ease-out"
          />
        ) : (
          <pre className="selectable-content m-0 max-h-96 overflow-auto p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)]">
            <code>{code}</code>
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
                aria-label={t("genUiTitle")}
                className="fixed inset-0 z-50 flex items-center justify-center p-6"
              >
                <button
                  type="button"
                  aria-label={t("close")}
                  onClick={() => setFullscreen(false)}
                  className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
                />
                <div className="relative z-10 flex h-[88vh] w-[min(1180px,92vw)] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
                  <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5 text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {t("genUiTitle")}
                    </span>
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
                    title={t("genUiTitle")}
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
