import {
  generateMemoryBotId,
  type MemoryBotProfile,
  type PortableBotCard,
  serializeBotBundleToJson,
  serializeBotToA2aCardJson,
  serializeBotToJson,
  serializeBotToSoulMd,
} from "@agy-desktop/shared";
import { Check, Copy, Download, FileText, Globe, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

function sanitizeFileSegment(name: string): string {
  let noControls = "";
  for (const ch of name.trim()) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) {
      noControls += ch;
    }
  }
  const cleaned = noControls
    .replace(/[<>:"/\\|?*]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 64);
  return cleaned || "bot";
}

export function downloadTextFile(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    textarea.remove();
  }
  return ok;
}

export function portableCardToMemoryBot(
  card: PortableBotCard,
  now: number = Date.now(),
): MemoryBotProfile {
  return {
    id: generateMemoryBotId(card.name),
    name: card.name,
    description: card.description,
    avatar: "bot",
    systemPrompt: card.systemPrompt,
    mission: card.mission,
    starterPrompts: [...card.starterPrompts],
    disposition: { ...card.disposition },
    memoryEnabled: card.memoryEnabled,
    bankId: "",
    backendId: null,
    modelId: null,
    enabledSkills: card.enabledSkills ? [...card.enabledSkills] : null,
    enabledMcpServers: card.enabledMcpServers ? [...card.enabledMcpServers] : null,
    maxPermissionMode: null,
    allowBuiltinMcp: true,
    sandboxPolicy: "inherit",
    pinnedNotes: [...(card.pinnedNotes ?? [])],
    knowledgePaths: [],
    roleTitle: "",
    reportsToBotId: null,
    monthlyBudgetUsd: null,
    paused: false,
    pinned: false,
    isDefault: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function exportAllBotsBundle(
  bots: readonly MemoryBotProfile[],
  onDone?: (count: number) => void,
): void {
  if (bots.length === 0) {
    onDone?.(0);
    return;
  }
  const content = serializeBotBundleToJson(bots);
  downloadTextFile(content, "agy-bots-bundle.json", "application/json;charset=utf-8");
  onDone?.(Math.min(bots.length, 50));
}

export function BotListPortabilityButtons({
  bots,
  onOpenImport,
}: {
  bots: readonly MemoryBotProfile[];
  onOpenImport: () => void;
}) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);

  return (
    <>
      <button
        type="button"
        onClick={onOpenImport}
        className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <Upload className="h-3.5 w-3.5" />
        <span>{t("ltmBotImportShortBtn")}</span>
      </button>
      <button
        type="button"
        onClick={() =>
          exportAllBotsBundle(bots, (count) =>
            showToast(
              count > 0 ? t("ltmBotExportedBundleToast", { count }) : t("ltmBotExportEmptyToast"),
              count > 0 ? "success" : "info",
            ),
          )
        }
        className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{t("ltmBotExportAllBtn")}</span>
      </button>
    </>
  );
}

export function BotCardExportButtons({ bot }: { bot: MemoryBotProfile }) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleExportJson = () => {
    const slug = sanitizeFileSegment(bot.name);
    downloadTextFile(serializeBotToJson(bot), `${slug}.bot.json`, "application/json;charset=utf-8");
    showToast(t("ltmBotExportedJsonToast", { name: bot.name }), "success");
  };

  const handleExportSoulMd = () => {
    const slug = sanitizeFileSegment(bot.name);
    downloadTextFile(serializeBotToSoulMd(bot), `${slug}.SOUL.md`, "text/markdown;charset=utf-8");
    showToast(t("ltmBotExportedSoulToast", { name: bot.name }), "success");
  };

  const handleExportA2aCard = () => {
    const slug = sanitizeFileSegment(bot.name);
    downloadTextFile(
      serializeBotToA2aCardJson(bot),
      `${slug}.agent-card.json`,
      "application/json;charset=utf-8",
    );
    showToast(`A2A Agent Card exported: ${bot.name}`, "success");
  };

  const handleCopySoulMd = async () => {
    const ok = await copyTextToClipboard(serializeBotToSoulMd(bot));
    if (ok) {
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1500);
      showToast(t("ltmBotCopiedSoulToast", { name: bot.name }), "success");
    } else {
      showToast(t("ltmBotCopyFailedToast"), "error");
    }
  };

  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={handleExportJson}
        title={t("ltmBotExportJsonTitle")}
        aria-label={t("ltmBotExportJsonTitle")}
        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-1.5 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <Download className="h-3 w-3" />
        <span>{t("ltmBotExportJsonBtn")}</span>
      </button>
      <button
        type="button"
        onClick={handleExportSoulMd}
        title={t("ltmBotExportSoulTitle")}
        aria-label={t("ltmBotExportSoulTitle")}
        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-1.5 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <FileText className="h-3 w-3" />
        <span>{t("ltmBotExportSoulBtn")}</span>
      </button>
      <button
        type="button"
        onClick={handleExportA2aCard}
        title="Export Google A2A Agent Card (.agent-card.json)"
        aria-label="Export Google A2A Agent Card"
        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-1.5 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <Globe className="h-3 w-3" />
        <span>A2A</span>
      </button>
      <button
        type="button"
        onClick={() => void handleCopySoulMd()}
        title={t("ltmBotCopySoulTitle")}
        aria-label={t("ltmBotCopySoulTitle")}
        className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </button>
    </div>
  );
}
