import { Check, Copy } from "lucide-react";
import mermaid from "mermaid";
import { memo, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { codeToHtml } from "shiki";
import { useAppStore } from "../../stores/appStore.ts";

function MermaidBlock({ code, isDark }: { code: string; isDark: boolean }) {
  const id = useId().replace(/:/g, "");
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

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

  if (error) {
    return (
      <pre className="selectable-content my-2 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3 text-xs text-[var(--text-secondary)]">
        {code}
      </pre>
    );
  }

  return (
    <div
      className="my-2 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: Mermaid renders local SVG
      dangerouslySetInnerHTML={{ __html: svg }}
    />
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

  return (
    <div className="agy-prose selectable-content">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          code({ className, children, ...props }) {
            const match = /language-([\w-]+)/.exec(className ?? "");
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
            return <CodeBlock language={lang} code={raw} isDark={isDark} />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
