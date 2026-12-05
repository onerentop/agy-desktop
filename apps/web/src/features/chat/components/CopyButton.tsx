import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { stripProtocolMarkers } from "../../../lib/protocolMarkers.ts";

export function CopyButton({
  text,
  label,
  imagePaths,
  workspacePath,
}: {
  text: string;
  label?: string;
  imagePaths?: string[];
  workspacePath?: string | null;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      onClick={() => {
        const cleanText = stripProtocolMarkers(text);
        if (imagePaths && imagePaths.length > 0 && window.agyDesktop?.files?.copyRichMessage) {
          void window.agyDesktop.files
            .copyRichMessage({
              text: cleanText,
              imagePaths,
              workspacePath: workspacePath ?? null,
            })
            .catch(() => {
              void navigator.clipboard.writeText(cleanText);
            });
        } else {
          void navigator.clipboard.writeText(cleanText);
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
      title={copied ? t("copied") : (label ?? t("copy"))}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
    >
      {copied ? (
        <Check className="h-3 w-3 text-[var(--status-success)]" />
      ) : (
        <Copy className="h-3 w-3" />
      )}
      <span>{copied ? t("copied") : t("copy")}</span>
    </button>
  );
}
