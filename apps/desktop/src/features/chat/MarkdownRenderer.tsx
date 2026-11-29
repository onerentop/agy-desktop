import { Check, Copy, Download, FolderOpen, ImageOff, Maximize2, X } from "lucide-react";
import { memo, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { isGenUiLanguage } from "../../lib/genUiUtils.ts";
import { highlightCodeLazy, renderMermaidLazy } from "../../lib/lazyHighlight.ts";
import { splitStableMarkdownBlocks } from "../../lib/markdownStreaming.ts";
import {
  markdownUrlTransform,
  normalizeCjkAutolinks,
  sanitizeExternalHref,
  stripProtocolMarkers,
} from "../../lib/protocolMarkers.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { GenUiCard } from "./GenUiCard.tsx";

const WINDOWS_DRIVE_PATH_RE = /^[a-zA-Z]:[\\/]/;

function isRemoteOrInlineImageSrc(src: string): boolean {
  return /^(https?:\/\/|data:image\/|blob:)/i.test(src.trim());
}

function MarkdownImage({
  src,
  alt,
  workspacePath,
}: {
  src?: string;
  alt?: string;
  workspacePath: string | null;
}) {
  const { t } = useTranslation();
  const pushLightbox = useAppStore((s) => s.pushLightbox);
  const popLightbox = useAppStore((s) => s.popLightbox);
  const rawSrc = src?.trim() ?? "";
  const isDirect = isRemoteOrInlineImageSrc(rawSrc);

  const [resolvedSrc, setResolvedSrc] = useState<string | null>(isDirect ? rawSrc : null);
  const [resolvedPath, setResolvedPath] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!rawSrc) {
      setResolvedSrc(null);
      setLoadError("Empty image source");
      return;
    }
    if (isRemoteOrInlineImageSrc(rawSrc)) {
      setResolvedSrc(rawSrc);
      setResolvedPath(null);
      setLoadError(null);
      return;
    }
    let active = true;
    setResolvedSrc(null);
    setLoadError(null);
    void window.agyDesktop.files
      .readImageDataUrl(rawSrc, workspacePath)
      .then((res) => {
        if (!active) return;
        if (res.ok && res.dataUrl) {
          setResolvedSrc(res.dataUrl);
          setResolvedPath(res.resolvedPath ?? null);
          setLoadError(null);
        } else {
          setLoadError(res.error ?? "Image not found");
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, [rawSrc, workspacePath]);

  useEffect(() => {
    if (!zoomed) return;
    pushLightbox();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setZoomed(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      popLightbox();
    };
  }, [zoomed, pushLightbox, popLightbox]);

  if (loadError) {
    return (
      <span className="my-2 inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-xs text-[var(--text-muted)]">
        <ImageOff className="h-3.5 w-3.5 shrink-0 opacity-70" />
        <span className="truncate">{alt || rawSrc || "Image"}</span>
      </span>
    );
  }

  if (!resolvedSrc) {
    return (
      <span className="my-2 inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 text-xs text-[var(--text-muted)]">
        <span>{alt || rawSrc}</span>
      </span>
    );
  }

  return (
    <>
      <span className="group relative my-2 inline-block max-w-full overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
        <button
          type="button"
          onClick={() => setZoomed(true)}
          title={alt || rawSrc}
          className="block cursor-zoom-in border-0 bg-transparent p-0 text-left"
        >
          <img
            src={resolvedSrc}
            alt={alt ?? ""}
            loading="lazy"
            decoding="async"
            onError={() => setLoadError("Failed to load image")}
            className="block max-h-[460px] max-w-full object-contain"
          />
        </button>
        {resolvedPath && (
          <button
            type="button"
            onClick={(ev) => {
              ev.stopPropagation();
              void window.agyDesktop.projects.revealInFolder(resolvedPath);
            }}
            title={resolvedPath}
            className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-2 py-1 text-[10.5px] text-[var(--text-secondary)] opacity-0 backdrop-blur-sm transition-opacity hover:text-[var(--text-primary)] group-hover:opacity-100"
          >
            <FolderOpen className="h-3 w-3" />
          </button>
        )}
      </span>

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt || "Image preview"}
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
        >
          <button
            type="button"
            aria-label={t("close")}
            onClick={() => setZoomed(false)}
            className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
          />
          <div className="relative z-10 flex max-h-[92vh] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-4 py-2 text-xs">
              <span className="truncate font-medium text-[var(--text-primary)]">
                {alt || resolvedPath || rawSrc}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                {resolvedPath && (
                  <button
                    type="button"
                    onClick={() => void window.agyDesktop.projects.revealInFolder(resolvedPath)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <FolderOpen className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setZoomed(false)}
                  className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex flex-1 items-center justify-center overflow-auto bg-[var(--bg-sidebar)] p-4">
              <img
                src={resolvedSrc}
                alt={alt ?? ""}
                className="max-h-[82vh] max-w-[88vw] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function MermaidBlock({ code, isDark }: { code: string; isDark: boolean }) {
  const { t } = useTranslation();
  const pushLightbox = useAppStore((s) => s.pushLightbox);
  const popLightbox = useAppStore((s) => s.popLightbox);
  const id = useId().replace(/:/g, "");
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let active = true;
    const renderId = `mmd_${id}_${isDark ? "d" : "l"}_${Date.now()}`;
    renderMermaidLazy(renderId, code, isDark)
      .then((renderedSvg) => {
        if (active) {
          setSvg(renderedSvg);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [code, id, isDark]);

  useEffect(() => {
    if (!zoomed) return;
    pushLightbox();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setZoomed(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      popLightbox();
    };
  }, [zoomed, pushLightbox, popLightbox]);

  const handleDownloadSvg = () => {
    if (!svg) return;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `diagram-${Date.now()}.svg`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (error) {
    return (
      <pre className="selectable-content my-2 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3 text-xs text-[var(--text-secondary)]">
        {code}
      </pre>
    );
  }

  return (
    <>
      <div className="my-2 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
          <span className="font-mono">mermaid</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleDownloadSvg}
              title={t("mermaidDownloadSvg")}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3 w-3" />
              <span>{t("mermaidDownloadSvg")}</span>
            </button>
            <button
              type="button"
              onClick={() => setZoomed(true)}
              title={t("mermaidZoom")}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Maximize2 className="h-3 w-3" />
              <span>{t("mermaidZoom")}</span>
            </button>
          </div>
        </div>
        <div
          className="overflow-x-auto p-3"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: Mermaid renders local SVG
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("mermaidZoom")}
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
        >
          <button
            type="button"
            aria-label={t("close")}
            onClick={() => setZoomed(false)}
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
          />
          <div className="relative z-10 flex max-h-[90vh] w-[min(1120px,92vw)] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5 text-xs">
              <span className="font-mono font-semibold text-[var(--text-primary)]">mermaid</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadSvg}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Download className="h-3 w-3" />
                  <span>{t("mermaidDownloadSvg")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setZoomed(false)}
                  className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div
              className="flex flex-1 items-center justify-center overflow-auto bg-[var(--bg-sidebar)] p-6"
              // biome-ignore lint/security/noDangerouslySetInnerHtml: Mermaid renders local SVG
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>
        </div>
      )}
    </>
  );
}

function CodeBlock({
  language,
  code,
  isDark,
  deferHighlight = false,
}: {
  language: string;
  code: string;
  isDark: boolean;
  deferHighlight?: boolean;
}) {
  const { t } = useTranslation();
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (deferHighlight) {
      setHtml(null);
      return;
    }
    let active = true;
    highlightCodeLazy(code, language || "text", isDark)
      .then((rendered) => {
        if (active) setHtml(rendered);
      })
      .catch(() => {
        if (active) setHtml(null);
      });
    return () => {
      active = false;
    };
  }, [code, language, isDark, deferHighlight]);

  const onCopy = () => {
    void navigator.clipboard.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
        <span className="font-mono">{language || "text"}</span>
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {copied ? (
            <Check className="h-3 w-3 text-[var(--status-success)]" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
          <span>{copied ? t("copied") : t("copy")}</span>
        </button>
      </div>
      {html ? (
        <div
          className="selectable-content overflow-x-auto p-3 text-[12.5px] leading-relaxed [&>pre]:!bg-transparent [&>pre]:!m-0 [&>pre]:!p-0"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: Shiki static syntax HTML
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="selectable-content m-0 overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed text-[var(--text-primary)]">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

export function ShikiCodeView({
  code,
  language,
  showLineNumbers = true,
}: {
  code: string;
  language: string;
  showLineNumbers?: boolean;
}) {
  const isDark = useAppStore((s) => s.resolvedIsDark);
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    highlightCodeLazy(code, language || "text", isDark)
      .then((rendered) => {
        if (active) setHtml(rendered);
      })
      .catch(() => {
        if (active) setHtml(null);
      });
    return () => {
      active = false;
    };
  }, [code, language, isDark]);

  const lines = code.split("\n");

  return (
    <div className="selectable-content flex min-w-0 flex-1 overflow-auto font-mono text-[11.5px] leading-[1.6]">
      {showLineNumbers && (
        <div
          aria-hidden="true"
          className="shrink-0 select-none border-r border-[var(--border-subtle)] bg-[var(--ds-tile-deep)] px-2.5 py-3 text-right text-[11px] text-[var(--text-muted)]"
        >
          {lines.map((_, idx) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static line numbers
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>
      )}
      <div className="min-w-0 flex-1 p-3">
        {html ? (
          <div
            className="[&>pre]:!bg-transparent [&>pre]:!m-0 [&>pre]:!p-0 [&>pre]:!leading-[1.6]"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: Shiki static syntax HTML
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <pre className="m-0 text-[var(--text-primary)]">
            <code>{code}</code>
          </pre>
        )}
      </div>
    </div>
  );
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

const MarkdownChunk = memo(function MarkdownChunk({
  content,
  isDark,
  activeWorkspacePath,
  deferHighlight = false,
}: {
  content: string;
  isDark: boolean;
  activeWorkspacePath: string | null;
  deferHighlight?: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      urlTransform={(url, key) => markdownUrlTransform(url, key)}
      components={{
        img({ src, alt }) {
          return <MarkdownImage src={src} alt={alt} workspacePath={activeWorkspacePath} />;
        },
        a({ href, children, ...props }) {
          return (
            <a
              {...props}
              href={href}
              rel="noopener noreferrer"
              onClick={(ev) => {
                ev.preventDefault();
                const rawTarget = href?.trim();
                if (!rawTarget) return;
                if (/^(https?:\/\/|mailto:)/i.test(rawTarget)) {
                  const cleanTarget = /^https?:\/\//i.test(rawTarget)
                    ? sanitizeExternalHref(rawTarget)
                    : rawTarget;
                  if (cleanTarget) {
                    void window.agyDesktop.preview.openExternal(cleanTarget);
                  }
                } else if (/^file:\/\//i.test(rawTarget)) {
                  const cleanPath = rawTarget.replace(/#.*$/, "");
                  if (/\.html?$/i.test(cleanPath)) {
                    void useAppStore.getState().openPreviewHtmlInWorkPanel({
                      filePath: cleanPath,
                      workspacePath: activeWorkspacePath,
                    });
                  } else {
                    void window.agyDesktop.projects.revealInFolder(cleanPath);
                  }
                } else if (WINDOWS_DRIVE_PATH_RE.test(rawTarget)) {
                  const cleanPath = rawTarget.replace(/#.*$/, "");
                  if (/\.html?$/i.test(cleanPath)) {
                    void useAppStore.getState().openPreviewHtmlInWorkPanel({
                      filePath: cleanPath,
                      workspacePath: activeWorkspacePath,
                    });
                  } else {
                    void window.agyDesktop.projects.revealInFolder(cleanPath);
                  }
                } else if (
                  activeWorkspacePath &&
                  !rawTarget.startsWith("#") &&
                  !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawTarget)
                ) {
                  const cleanRel = rawTarget.replace(/#.*$/, "").replace(/^\.\//, "");
                  if (cleanRel && !cleanRel.split(/[/\\]/).includes("..")) {
                    const sep = activeWorkspacePath.includes("\\") ? "\\" : "/";
                    const base = activeWorkspacePath.replace(/[/\\]+$/, "");
                    const joined = `${base}${sep}${cleanRel.replace(/[/\\]+/g, sep)}`;
                    if (/\.html?$/i.test(cleanRel)) {
                      void useAppStore.getState().openPreviewHtmlInWorkPanel({
                        filePath: joined,
                        workspacePath: activeWorkspacePath,
                      });
                    } else {
                      void window.agyDesktop.projects.revealInFolder(joined);
                    }
                  }
                }
              }}
              className="cursor-pointer underline decoration-[var(--border-strong)] underline-offset-2 hover:decoration-current"
            >
              {children}
            </a>
          );
        },
        code({ className, children, ...props }) {
          const match = /language-([\w:-]+)/.exec(className ?? "");
          const raw = String(children).replace(/\n$/, "");
          const isBlock = Boolean(match) || raw.includes("\n");
          if (!isBlock) {
            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          }
          const lang = match?.[1] ?? "text";
          if (lang === "mermaid") {
            return <MermaidBlock code={raw} isDark={isDark} />;
          }
          if (isGenUiLanguage(lang)) {
            return <GenUiCard code={raw} language={lang} isDark={isDark} />;
          }
          return (
            <CodeBlock language={lang} code={raw} isDark={isDark} deferHighlight={deferHighlight} />
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
});

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  const isDark = useAppStore((s) => s.resolvedIsDark);
  const activeWorkspacePath = useAppStore((s) => {
    const sess = s.sessions.find((x) => x.id === s.activeSessionId);
    if (!sess) return null;
    if (sess.worktreePath) return sess.worktreePath;
    if (!sess.projectId) return null;
    return s.allProjects.find((p) => p.id === sess.projectId)?.rootPath ?? null;
  });
  const displayContent = useMemo(
    () => normalizeCjkAutolinks(stripProtocolMarkers(content)),
    [content],
  );
  const streamChunks = useMemo(
    () => (streaming ? splitStableMarkdownBlocks(displayContent) : null),
    [streaming, displayContent],
  );

  return (
    <div className="agy-prose selectable-content">
      {streamChunks ? (
        streamChunks.map((chunk, idx) => (
          <MarkdownChunk
            // Index key is stable for append-only streaming blocks: completed chunks [0..n-2]
            // keep identical string content and skip re-parsing via React.memo.
            // biome-ignore lint/suspicious/noArrayIndexKey: append-only streaming block cache
            key={idx}
            content={chunk}
            isDark={isDark}
            activeWorkspacePath={activeWorkspacePath}
            deferHighlight={idx === streamChunks.length - 1}
          />
        ))
      ) : (
        <MarkdownChunk
          content={displayContent}
          isDark={isDark}
          activeWorkspacePath={activeWorkspacePath}
        />
      )}
    </div>
  );
});
