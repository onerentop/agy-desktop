import { Check, Copy, Download, Maximize2, X } from "lucide-react";
import mermaid from "mermaid";
import { memo, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { codeToHtml } from "shiki";
import { isGenUiLanguage } from "../../lib/genUiUtils.ts";
import { stripProtocolMarkers } from "../../lib/protocolMarkers.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { GenUiCard } from "./GenUiCard.tsx";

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
    mermaid.initialize({
      startOnLoad: false,
      theme: isDark ? "dark" : "default",
    });
    const renderId = `mmd_${id}_${isDark ? "d" : "l"}_${Date.now()}`;
    mermaid
      .render(renderId, code)
      .then((res) => {
        if (active) {
          setSvg(res.svg);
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
}: {
  language: string;
  code: string;
  isDark: boolean;
}) {
  const { t } = useTranslation();
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    codeToHtml(code, {
      lang: language || "text",
      theme: isDark ? "github-dark-default" : "github-light-default",
    })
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
    codeToHtml(code, {
      lang: language || "text",
      theme: isDark ? "github-dark-default" : "github-light-default",
    })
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

export const MarkdownRenderer = memo(function MarkdownRenderer({ content }: { content: string }) {
  const isDark = useAppStore((s) => s.resolvedIsDark);
  const displayContent = stripProtocolMarkers(content);

  return (
    <div className="agy-prose selectable-content">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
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
            return <CodeBlock language={lang} code={raw} isDark={isDark} />;
          },
        }}
      >
        {displayContent}
      </ReactMarkdown>
    </div>
  );
});
