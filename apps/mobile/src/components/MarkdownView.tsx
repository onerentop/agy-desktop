import { Check, Copy } from "lucide-react";
import { useMemo, useState } from "react";
import { getMobileBridge } from "../services/nativeBridge.ts";
import { type MarkdownInlineNode, parseSafeMarkdown } from "../utils/markdown.ts";
import { showToast } from "./ToastHost.tsx";
import { VisualRenderCard } from "./VisualRenderCard.tsx";

interface MarkdownViewProps {
  text: string;
  className?: string;
}

function InlineNodes({ nodes }: { nodes: MarkdownInlineNode[] }) {
  return (
    <>
      {nodes.map((node) => {
        switch (node.type) {
          case "text":
            return <span key={node.id}>{node.text}</span>;
          case "code":
            return (
              <code
                key={node.id}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--code-inline-bg)] px-1.5 py-[1px] font-mono text-[12.5px] text-[var(--code-inline-fg)]"
              >
                {node.text}
              </code>
            );
          case "strong":
            return (
              <strong key={node.id} className="font-semibold text-[var(--text-primary)]">
                <InlineNodes nodes={node.children} />
              </strong>
            );
          case "em":
            return (
              <em key={node.id} className="italic text-[var(--text-secondary)]">
                <InlineNodes nodes={node.children} />
              </em>
            );
          case "link":
            return (
              <a
                key={node.id}
                href={node.href}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[var(--accent-brand)] underline decoration-[var(--border-accent)] underline-offset-2 transition-opacity active:opacity-75"
              >
                {node.label}
              </a>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

function CodeBlockCard({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const bridge = getMobileBridge();
    const ok = bridge.copyText ? await bridge.copyText(code) : false;
    if (ok) {
      setCopied(true);
      void bridge.haptic({ style: "light" });
      showToast("代码已复制", "success");
      setTimeout(() => setCopied(false), 1600);
    } else {
      showToast("复制失败，请手动长按选择", "warn");
    }
  };

  return (
    <div className="porcelain-card my-2.5 overflow-hidden rounded-[14px]">
      <div className="hairline-b flex h-8 items-center justify-between bg-[var(--bg-subtle)] px-3">
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-muted)]">
          {lang || "code"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copied ? "已复制代码" : "复制代码"}
          className="inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11px] font-semibold text-[var(--accent-brand)] transition-colors hover:bg-[var(--accent-brand-soft)] active:opacity-80"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[var(--status-success)]" />
              <span className="text-[var(--status-success-fg)]">已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="selectable-content m-0 overflow-x-auto bg-[var(--bg-surface)] p-3 font-mono text-[12px] leading-[1.58] text-[var(--code-block-fg)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownView({ text, className = "" }: MarkdownViewProps) {
  const blocks = useMemo(() => parseSafeMarkdown(text), [text]);

  if (blocks.length === 0) return null;

  return (
    <div
      className={`selectable-content space-y-2.5 text-[14.5px] leading-[1.66] tracking-[-0.005em] text-[var(--text-primary)] ${className}`}
    >
      {blocks.map((block) => {
        switch (block.type) {
          case "heading": {
            const headingCls =
              block.level === 1
                ? "pt-1.5 text-[17px] font-bold leading-[1.3] tracking-[-0.015em] text-[var(--text-primary)]"
                : block.level === 2
                  ? "pt-1 text-[15.5px] font-bold leading-[1.35] tracking-[-0.01em] text-[var(--text-primary)]"
                  : "pt-0.5 text-[14.5px] font-semibold leading-[1.4] text-[var(--text-primary)]";
            return (
              <div key={block.id} className={headingCls}>
                <InlineNodes nodes={block.children} />
              </div>
            );
          }
          case "paragraph":
            return (
              <p
                key={block.id}
                className="m-0 whitespace-pre-wrap break-words text-[var(--text-primary)]"
              >
                <InlineNodes nodes={block.children} />
              </p>
            );
          case "code_block": {
            const normalizedLang = block.lang.trim().toLowerCase();
            if (
              normalizedLang === "html:viz" ||
              normalizedLang === "viz" ||
              normalizedLang === "svg"
            ) {
              return (
                <VisualRenderCard
                  key={block.id}
                  inlineCode={block.code}
                  language={normalizedLang}
                />
              );
            }
            return <CodeBlockCard key={block.id} lang={block.lang} code={block.code} />;
          }
          case "blockquote":
            return (
              <blockquote
                key={block.id}
                className="m-0 rounded-r-[10px] border-l-[3px] border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] py-2 pl-3.5 pr-3 text-[13.5px] leading-[1.55] text-[var(--thought-fg)]"
              >
                <InlineNodes nodes={block.children} />
              </blockquote>
            );
          case "list": {
            const ListTag = block.ordered ? "ol" : "ul";
            return (
              <ListTag
                key={block.id}
                start={
                  block.ordered && block.start !== undefined && block.start !== 1
                    ? block.start
                    : undefined
                }
                className={`m-0 space-y-1.5 pl-5 text-[var(--text-primary)] marker:text-[var(--accent-brand)] ${block.ordered ? "list-decimal" : "list-disc"}`}
              >
                {block.items.map((item) => (
                  <li
                    key={item.id}
                    value={block.ordered ? item.value : undefined}
                    className="break-words pl-0.5"
                  >
                    <InlineNodes nodes={item.children} />
                    {item.subList &&
                      item.subList.items.length > 0 &&
                      (item.subList.ordered ? (
                        <ol
                          start={
                            item.subList.start !== undefined && item.subList.start !== 1
                              ? item.subList.start
                              : undefined
                          }
                          className="mt-1.5 space-y-1 pl-4 text-[var(--text-primary)] marker:text-[var(--accent-brand)] list-decimal"
                        >
                          {item.subList.items.map((sub) => (
                            <li key={sub.id} value={sub.value} className="break-words pl-0.5">
                              <InlineNodes nodes={sub.children} />
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <ul className="mt-1.5 space-y-1 pl-4 text-[var(--text-primary)] marker:text-[var(--accent-brand)] list-disc">
                          {item.subList.items.map((sub) => (
                            <li key={sub.id} className="break-words pl-0.5">
                              <InlineNodes nodes={sub.children} />
                            </li>
                          ))}
                        </ul>
                      ))}
                  </li>
                ))}
              </ListTag>
            );
          }
          case "hr":
            return <hr key={block.id} className="hairline-t my-3 border-0" />;
          default:
            return null;
        }
      })}
    </div>
  );
}
