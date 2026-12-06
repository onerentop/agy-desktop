import {
  extractMemoryAttributionFromPayload,
  extractSpeakerBotFromPayload,
  type TranscriptBlock,
} from "@agy-desktop/shared";
import { Bot, Check, Copy, FileText, Quote, Volume2, VolumeX } from "lucide-react";
import { memo, useState } from "react";
import { MarkdownView } from "../../components/MarkdownView.tsx";
import { MobileToolImageGallery } from "../../components/MobileToolImageGallery.tsx";
import { showToast } from "../../components/ToastHost.tsx";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import { MobileMemoryAttributionBadge } from "./MobileMemoryAttributionBadge.tsx";

export function buildQuoteExcerpt(rawText: string): string {
  const compact = rawText.replace(/\r\n/g, "\n").trim();
  const excerpt = compact.length > 160 ? `${compact.slice(0, 160).trimEnd()}…` : compact;
  return excerpt
    .split("\n")
    .slice(0, 4)
    .map((line) => `> ${line}`)
    .join("\n");
}

export const TranscriptBlockView = memo(function TranscriptBlockView({
  block,
  onQuote,
  searchMatched = false,
  searchCurrent = false,
}: {
  block: TranscriptBlock;
  onQuote?: (text: string) => void;
  searchMatched?: boolean;
  searchCurrent?: boolean;
}) {
  const isSpeakingThis = useMobileStore((s) => s.speakingBlockId === block.id);
  const speakBlock = useMobileStore((s) => s.speakBlock);
  const [copied, setCopied] = useState(false);
  const payload = (block.payload ?? {}) as Record<string, unknown>;

  const highlightRing = searchCurrent
    ? "rounded-[14px] ring-2 ring-[var(--accent-brand)] bg-[var(--accent-brand-soft)]/35"
    : searchMatched
      ? "rounded-[14px] ring-1 ring-[var(--status-warning)]/60 bg-[var(--status-warning-soft)]/35"
      : "";

  if (block.kind === "text") {
    const text = String(payload.text ?? "");
    if (block.role === "user") {
      const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];
      const imageAttachments: Array<{ path: string; label: string; pending: boolean }> = [];
      const fileAttachments: Array<{ key: string; name: string }> = [];
      for (const rawAtt of rawAttachments) {
        if (!rawAtt || typeof rawAtt !== "object") continue;
        const att = rawAtt as Record<string, unknown>;
        const attPath = typeof att.path === "string" ? att.path.trim() : "";
        const attName =
          typeof att.name === "string" && att.name.trim()
            ? att.name.trim()
            : attPath
              ? attPath.split(/[\\/]/).pop() || attPath
              : "";
        if (att.type === "image" && attPath) {
          imageAttachments.push({ path: attPath, label: attName || "图片", pending: false });
        } else if (attName || attPath) {
          fileAttachments.push({
            key: `${String(att.type ?? "file")}:${attPath || attName}`,
            name: attName || attPath,
          });
        }
      }
      if (!text && imageAttachments.length === 0 && fileAttachments.length === 0) return null;
      const isSteered = payload.steered === true;
      return (
        <div
          data-block-id={block.id}
          className={`flex flex-col items-end gap-1.5 pt-1 transition-[box-shadow,background-color] [content-visibility:auto] ${highlightRing}`}
        >
          {imageAttachments.length > 0 ? (
            <MobileToolImageGallery
              images={imageAttachments}
              sessionId={block.sessionId}
              align="end"
              showFailedFallback
            />
          ) : null}
          {fileAttachments.length > 0 ? (
            <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
              {fileAttachments.map((file) => (
                <span
                  key={file.key}
                  className="inline-flex max-w-[220px] items-center gap-1.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] text-[var(--text-secondary)] shadow-[var(--shadow-card)]"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                  <span className="truncate">{file.name}</span>
                </span>
              ))}
            </div>
          ) : null}
          {text ? (
            <div className="selectable-content max-w-[85%] rounded-[20px] rounded-br-[6px] bg-[var(--user-bubble-bg)] px-4 py-2.5 text-[14.5px] leading-[1.56] tracking-[-0.005em] whitespace-pre-wrap break-words text-[var(--user-bubble-fg)] shadow-[var(--shadow-user)]">
              {isSteered ? (
                <span className="mr-1.5 inline-flex items-center rounded-full border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2 py-0.5 align-middle text-[10px] font-semibold text-[var(--status-warning-fg)]">
                  引导
                </span>
              ) : null}
              <span>{text}</span>
            </div>
          ) : null}
        </div>
      );
    }
    if (!text) return null;
    if (block.role === "system") {
      return (
        <div
          data-block-id={block.id}
          className={`flex items-center gap-3 py-1 text-[11.5px] text-[var(--text-muted)] transition-[box-shadow,background-color] [content-visibility:auto] ${highlightRing}`}
        >
          <span className="hairline-t h-px flex-1" />
          <span className="shrink-0">{text}</span>
          <span className="hairline-t h-px flex-1" />
        </div>
      );
    }
    const handleCopy = async () => {
      const bridge = getMobileBridge();
      const ok = bridge.copyText ? await bridge.copyText(text) : false;
      if (ok) {
        setCopied(true);
        showToast("已复制回复内容", "success");
        setTimeout(() => setCopied(false), 1600);
      } else {
        showToast("复制失败，请长按文本手动选择", "warn");
      }
    };
    const memoryAttribution = extractMemoryAttributionFromPayload(payload);
    const speakerBot = extractSpeakerBotFromPayload(payload);
    return (
      <div
        data-block-id={block.id}
        className={`min-w-0 py-0.5 transition-[box-shadow,background-color] [content-visibility:auto] ${highlightRing}`}
      >
        {speakerBot ? (
          <div className="mb-1 flex items-center">
            <span className="inline-flex max-w-[220px] items-center gap-1 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-brand-text)]">
              <Bot className="h-3 w-3 shrink-0 text-[var(--accent-brand)]" />
              <span className="truncate">{speakerBot.botName}</span>
            </span>
          </div>
        ) : null}
        {memoryAttribution ? (
          <MobileMemoryAttributionBadge attribution={memoryAttribution} />
        ) : null}
        <MarkdownView text={text} />
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-label={isSpeakingThis ? "停止朗读" : "朗读回复"}
            onClick={() => void speakBlock(block.id, text)}
            className={`inline-flex min-h-[28px] items-center gap-1 rounded-full border px-2.5 text-[10.5px] font-medium transition enabled:active:scale-[0.96] ${
              isSpeakingThis
                ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {isSpeakingThis ? (
              <>
                <VolumeX className="h-3 w-3 animate-pulse" />
                <span>停止朗读</span>
              </>
            ) : (
              <>
                <Volume2 className="h-3 w-3" />
                <span>朗读</span>
              </>
            )}
          </button>

          <button
            type="button"
            aria-label="复制回复"
            onClick={() => void handleCopy()}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[10.5px] font-medium text-[var(--text-muted)] transition enabled:active:scale-[0.96] hover:text-[var(--text-primary)]"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[var(--status-success)]" />
                <span>已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>复制</span>
              </>
            )}
          </button>

          {onQuote ? (
            <button
              type="button"
              aria-label="引用回复"
              onClick={() => onQuote(text)}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[10.5px] font-medium text-[var(--text-muted)] transition enabled:active:scale-[0.96] hover:text-[var(--text-primary)]"
            >
              <Quote className="h-3 w-3" />
              <span>引用</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if (block.kind === "compaction") {
    return (
      <div className="flex items-center gap-3 py-1 text-[11.5px] text-[var(--text-muted)] [content-visibility:auto]">
        <span className="hairline-t h-px flex-1" />
        <span className="shrink-0">上下文已压缩摘要</span>
        <span className="hairline-t h-px flex-1" />
      </div>
    );
  }

  const errMsg = payload.message ?? payload.error;
  if (typeof errMsg === "string" && errMsg.trim()) {
    return (
      <div className="rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--status-error-fg)] [content-visibility:auto]">
        {errMsg}
      </div>
    );
  }

  return null;
});
