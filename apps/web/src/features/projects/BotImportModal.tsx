import {
  type BotImportParseOutcome,
  type PortableBotCard,
  parseBotImportContent,
} from "@agy-desktop/shared";
import { AlertTriangle, FileUp, ShieldAlert, Trash2, Upload, X } from "lucide-react";
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";

export interface BotImportModalProps {
  open: boolean;
  onClose: () => void;
  onFillForm?: (card: PortableBotCard) => void;
  onImportBots?: (cards: PortableBotCard[]) => void | Promise<void>;
}

export function BotImportModal({ open, onClose, onFillForm, onImportBots }: BotImportModalProps) {
  const { t, i18n } = useTranslation();
  const localeTag = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN")
    .toLowerCase()
    .startsWith("zh")
    ? "zh-CN"
    : "en-US";
  const isZh = localeTag === "zh-CN";

  const dialogRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  useFocusTrap(dialogRef, { active: open, onEscape: onClose });

  const [rawText, setRawText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRawText("");
    setFileName(null);
    setFileError(null);
    setSelectedIndices([]);
    setImporting(false);
  }, [open]);

  const parsed: BotImportParseOutcome | null = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseBotImportContent(rawText, {
      fileName: fileName ?? undefined,
      locale: localeTag,
    });
  }, [rawText, fileName, localeTag]);

  useEffect(() => {
    const count = parsed?.ok ? parsed.bots.length : 0;
    if (count === 0) {
      setSelectedIndices([]);
      return;
    }
    setSelectedIndices(Array.from({ length: count }, (_, idx) => idx));
  }, [parsed]);

  const previewItems = useMemo(() => {
    const bots: PortableBotCard[] = parsed?.ok ? parsed.bots : [];
    const seen = new Map<string, number>();
    return bots.map((card, index) => {
      const prev = seen.get(card.name) ?? 0;
      seen.set(card.name, prev + 1);
      return {
        key: prev === 0 ? card.name : `${card.name}#${prev + 1}`,
        card,
        index,
      };
    });
  }, [parsed]);

  if (!open) return null;

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setFileError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setFileName(file.name);
        setRawText(reader.result);
      } else {
        setFileError(t("ltmBotImportFileReadError"));
      }
    };
    reader.onerror = () => {
      setFileError(t("ltmBotImportFileReadError"));
    };
    reader.readAsText(file, "utf-8");
  };

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx)
        ? prev.filter((item) => item !== idx)
        : [...prev, idx].sort((a, b) => a - b),
    );
  };

  const parsedBots: PortableBotCard[] = parsed?.ok ? parsed.bots : [];
  const selectedBots = parsedBots.filter((_, idx) => selectedIndices.includes(idx));
  const singleCard = parsedBots.length === 1 ? parsedBots[0] : undefined;

  const formatBadgeLabel =
    parsed?.ok && parsed.detectedFormat === "agy-bot-bundle"
      ? t("ltmBotImportFormatBundle")
      : parsed?.ok && parsed.detectedFormat === "soul-md"
        ? t("ltmBotImportFormatSoul")
        : t("ltmBotImportFormatJson");

  const handleFillFormClick = () => {
    if (!onFillForm || !singleCard) return;
    onFillForm(singleCard);
    onClose();
  };

  const handleConfirmImport = async () => {
    if (!onImportBots || selectedBots.length === 0 || importing) return;
    setImporting(true);
    try {
      await onImportBots(selectedBots);
      onClose();
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("ltmBotImportTitle")}
      className="fixed inset-0 z-[60] flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={onClose}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]"
      >
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Upload className="h-4 w-4 shrink-0 text-[var(--status-accent)]" />
            <span className="truncate">{t("ltmBotImportTitle")}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          {/* File Picker Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.md,.markdown,.txt,application/json,text/markdown,text/plain"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                <FileUp className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                <span>{t("ltmBotImportChooseFile")}</span>
              </button>
              {fileName && (
                <span className="max-w-[240px] truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)]">
                  {fileName}
                </span>
              )}
            </div>
            {rawText && (
              <button
                type="button"
                onClick={() => {
                  setRawText("");
                  setFileName(null);
                  setFileError(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Trash2 className="h-3 w-3" />
                <span>{t("ltmBotImportClear")}</span>
              </button>
            )}
          </div>

          {/* Paste Textarea */}
          <div>
            <label
              htmlFor="bot-import-textarea"
              className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {t("ltmBotImportPasteLabel")}
            </label>
            <textarea
              id="bot-import-textarea"
              rows={6}
              value={rawText}
              onChange={(e) => {
                setFileError(null);
                setRawText(e.target.value);
              }}
              placeholder={t("ltmBotImportPastePlaceholder")}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-strong)]"
            />
          </div>

          {/* Security Notice */}
          <div className="flex items-start gap-2 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-2 text-[11.5px] text-[var(--status-warning)]">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{t("ltmBotImportSecurityNotice")}</span>
          </div>

          {fileError && (
            <div className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] px-3 py-2 text-xs text-[var(--status-danger)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{fileError}</span>
            </div>
          )}

          {/* Parse Error */}
          {parsed && !parsed.ok && (
            <div className="flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] px-3 py-2 text-xs text-[var(--status-danger)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{parsed.error}</span>
            </div>
          )}

          {/* Static Security Risk Findings */}
          {parsed?.ok && parsed.securityWarnings.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] px-3 py-2.5 text-xs text-[var(--status-danger)]">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {isZh
                    ? `静态安全扫描发现 ${parsed.securityWarnings.length} 处高危/可疑指令特征，请务必核对后再导入：`
                    : `Static security scan detected ${parsed.securityWarnings.length} suspicious pattern(s) — review carefully before importing:`}
                </span>
              </div>
              <ul className="space-y-1 pl-5 text-[11px] list-disc">
                {parsed.securityWarnings.map((w) => (
                  <li key={`${w.botName}:${w.code}:${w.excerpt}`}>
                    <span className="font-mono font-semibold uppercase">[{w.severity}]</span>{" "}
                    <span>{w.botName}: </span>
                    <span>{w.message}</span>
                    {w.excerpt && (
                      <code className="ml-1 rounded bg-[var(--bg-surface)] px-1 py-px font-mono text-[10.5px]">
                        {w.excerpt}
                      </code>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Live Preview */}
          {parsed?.ok && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--status-accent)]">
                    {formatBadgeLabel}
                  </span>
                  <span className="text-xs font-medium text-[var(--text-primary)]">
                    {t("ltmBotImportPreviewCount", { count: parsedBots.length })}
                  </span>
                </div>
                {parsedBots.length > 1 && onImportBots && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIndices(Array.from({ length: parsedBots.length }, (_, i) => i))
                      }
                      className="text-[var(--status-accent)] hover:underline"
                    >
                      {t("ltmBotImportSelectAll")}
                    </button>
                    <span className="text-[var(--text-muted)]">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedIndices([])}
                      className="text-[var(--text-secondary)] hover:underline"
                    >
                      {t("ltmBotImportSelectNone")}
                    </button>
                  </div>
                )}
              </div>

              {parsed.warnings.includes("stripped_local_fields") && (
                <div className="text-[11px] text-[var(--text-muted)]">
                  {t("ltmBotImportStrippedNotice")}
                </div>
              )}

              <div className="flex max-h-60 flex-col gap-2 overflow-y-auto pr-0.5">
                {previewItems.map(({ key, card, index }) => {
                  const checked = selectedIndices.includes(index);
                  const showCheckbox = parsedBots.length > 1 && Boolean(onImportBots);
                  return (
                    <div
                      key={key}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                    >
                      <div className="flex items-start gap-2">
                        {showCheckbox && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleIndex(index)}
                            aria-label={card.name}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-[var(--status-accent)]"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {card.name}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                              <span>
                                {card.disposition.skepticism}/{card.disposition.literalism}/
                                {card.disposition.empathy}
                              </span>
                              <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-px">
                                {card.memoryEnabled ? t("ltmMemorySwitch") : t("disabled")}
                              </span>
                            </div>
                          </div>
                          {card.description && (
                            <p className="mt-1 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                              {card.description}
                            </p>
                          )}
                          <p className="mt-1.5 line-clamp-3 rounded-md bg-[var(--bg-elevated)] px-2 py-1.5 font-mono text-[10.5px] leading-relaxed text-[var(--text-muted)]">
                            {card.systemPrompt.trim() || t("ltmBotImportPromptEmpty")}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            {t("cancel")}
          </button>
          {onFillForm && singleCard && (
            <button
              type="button"
              onClick={handleFillFormClick}
              className="rounded-lg border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--status-accent)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              {t("ltmBotImportFillFormBtn")}
            </button>
          )}
          {onImportBots && (
            <button
              type="button"
              disabled={!parsed?.ok || selectedBots.length === 0 || importing}
              onClick={() => void handleConfirmImport()}
              className="rounded-lg bg-[var(--bg-active)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              {t("ltmBotImportConfirmBtn", { count: selectedBots.length })}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
