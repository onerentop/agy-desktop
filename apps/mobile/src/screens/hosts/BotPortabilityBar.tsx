import {
  type BotImportParseOutcome,
  MAX_BOT_IMPORT_BYTES,
  type MemoryBotProfile,
  type PortableBotCard,
  parseBotImportContent,
  serializeBotToA2aCardJson,
  serializeBotToJson,
  serializeBotToSoulMd,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  FileText,
  Globe,
  ShieldAlert,
  Upload,
  X,
} from "lucide-react";
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";

export type BotPortabilityBarProps =
  | {
      mode: "new";
      onImportCard: (card: PortableBotCard) => void;
    }
  | {
      mode: "edit";
      bot: MemoryBotProfile;
    };

const FORMAT_LABELS: Record<"agy-bot-card" | "agy-bot-bundle" | "soul-md", string> = {
  "agy-bot-card": "AGY Bot JSON",
  "agy-bot-bundle": "AGY Bundle JSON",
  "soul-md": "SOUL.md",
};

const WARNING_LABELS: Record<string, string> = {
  stripped_local_fields: "已自动剥离外部携带的本地绑定字段（ID / Bank / 引擎 / 模型 / 密钥）。",
  mission_auto_filled: "导入内容未包含 Mission，已按角色自动补全。",
  starters_auto_filled: "导入内容未包含开场白，已按角色自动补全。",
};

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy fallback
  }

  if (typeof document === "undefined" || !document.body) {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return Boolean(document.execCommand("copy"));
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export function BotPortabilityBar(props: BotPortabilityBarProps) {
  if (props.mode === "edit") {
    return <BotExportBar bot={props.bot} />;
  }
  return <BotImportPanel onImportCard={props.onImportCard} />;
}

function BotExportBar({ bot }: { bot: MemoryBotProfile }) {
  const [copiedKind, setCopiedKind] = useState<"soul" | "json" | "a2a" | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async (kind: "soul" | "json" | "a2a") => {
    const trimmedName = bot.name.trim();
    if (!trimmedName) {
      showToast("请先填写 Bot 名称后再导出", "warn");
      return;
    }
    try {
      const sanitizedBot: MemoryBotProfile = { ...bot, name: trimmedName };
      const content =
        kind === "soul"
          ? serializeBotToSoulMd(sanitizedBot)
          : kind === "a2a"
            ? serializeBotToA2aCardJson(sanitizedBot)
            : serializeBotToJson(sanitizedBot);
      const ok = await copyTextWithFallback(content);
      if (!ok) {
        showToast("复制失败，请检查剪贴板权限", "error");
        return;
      }
      setCopiedKind(kind);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setCopiedKind(null);
      }, 1600);
      showToast(
        kind === "soul"
          ? `已脱敏复制「${trimmedName}」SOUL.md`
          : kind === "a2a"
            ? `已复制「${trimmedName}」Google A2A Agent Card`
            : `已脱敏复制「${trimmedName}」JSON`,
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "导出失败，请检查 Bot 配置", "error");
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void handleCopy("soul")}
        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96]"
      >
        {copiedKind === "soul" ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success-fg)]" />
        ) : (
          <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
        )}
        <span>{copiedKind === "soul" ? "已复制 SOUL.md" : "SOUL.md"}</span>
      </button>

      <button
        type="button"
        onClick={() => void handleCopy("json")}
        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96]"
      >
        {copiedKind === "json" ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success-fg)]" />
        ) : (
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
        )}
        <span>{copiedKind === "json" ? "已复制 JSON" : "JSON"}</span>
      </button>

      <button
        type="button"
        onClick={() => void handleCopy("a2a")}
        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96]"
      >
        {copiedKind === "a2a" ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success-fg)]" />
        ) : (
          <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
        )}
        <span>{copiedKind === "a2a" ? "已复制 A2A" : "A2A Card"}</span>
      </button>
    </div>
  );
}

function BotImportPanel({ onImportCard }: { onImportCard: (card: PortableBotCard) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [rawText, setRawText] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const parseOutcome: BotImportParseOutcome | null = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseBotImportContent(rawText, {
      fileName: fileName || undefined,
      locale: "zh-CN",
    });
  }, [rawText, fileName]);

  const parsedBots = parseOutcome?.ok ? parseOutcome.bots : [];
  const botChoices = useMemo(() => {
    const seen = new Map<string, number>();
    return parsedBots.map((bot, idx) => {
      const base = `${bot.name}::${bot.description.slice(0, 24)}::${bot.systemPrompt.slice(0, 24)}`;
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      return {
        key: `${base}#${count}`,
        index: idx,
        bot,
      };
    });
  }, [parsedBots]);
  const safeIndex =
    parsedBots.length > 0 ? Math.min(Math.max(selectedIndex, 0), parsedBots.length - 1) : 0;
  const selectedCard = parsedBots[safeIndex] ?? null;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_BOT_IMPORT_BYTES) {
      setFileError(`文件过大，请控制在 ${Math.round(MAX_BOT_IMPORT_BYTES / 1024)} KB 以内。`);
      return;
    }
    try {
      const content = await file.text();
      setFileError(null);
      setFileName(file.name);
      setRawText(content);
      setSelectedIndex(0);
    } catch {
      setFileError("读取文件失败，请重试或直接粘贴文本内容。");
    }
  };

  const handleClear = () => {
    setRawText("");
    setFileName("");
    setFileError(null);
    setSelectedIndex(0);
  };

  const handleApply = () => {
    if (!selectedCard) return;
    onImportCard(selectedCard);
    setExpanded(false);
  };

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-[12px] border px-3 py-2 text-[12.5px] font-medium transition-colors enabled:active:scale-[0.96] ${
            expanded
              ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
          }`}
        >
          <Upload className="h-3.5 w-3.5 shrink-0" />
          <span>导入 JSON / SOUL.md</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          )}
        </button>

        {expanded && (rawText || fileName) ? (
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-[10px] px-2.5 text-[12px] font-medium text-[var(--text-muted)] transition-colors enabled:active:scale-[0.96]"
          >
            <X className="h-3.5 w-3.5" />
            <span>清空</span>
          </button>
        ) : null}
      </div>

      {expanded ? (
        <div className="space-y-3 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.md,.markdown,.txt"
              onChange={(e) => void handleFileChange(e)}
              className="sr-only"
              aria-label="选择 Bot JSON 或 SOUL.md 文件"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96]"
            >
              <Upload className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
              <span>选择本地文件</span>
            </button>
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text-muted)]">
              {fileName ? `已选：${fileName}` : "支持 .json / .md / .markdown / .txt"}
            </span>
          </div>

          <div>
            <label
              htmlFor="mobile-bot-import-text"
              className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
            >
              或直接粘贴 JSON / SOUL.md 内容
            </label>
            <textarea
              id="mobile-bot-import-text"
              rows={4}
              value={rawText}
              onChange={(e) => {
                setFileError(null);
                setRawText(e.target.value);
                setSelectedIndex(0);
              }}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={"粘贴 AGY Bot JSON、Bundle JSON 或 SOUL.md 文本…"}
              className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 font-mono text-[16px] leading-relaxed text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)]"
            />
          </div>

          {fileError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[11px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[12px] text-[var(--status-error-fg)]"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{fileError}</span>
            </div>
          ) : null}

          {parseOutcome && !parseOutcome.ok ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[11px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[12px] text-[var(--status-error-fg)]"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{parseOutcome.error}</span>
            </div>
          ) : null}

          {parseOutcome?.ok && parseOutcome.securityWarnings.length > 0 ? (
            <div
              role="alert"
              className="space-y-1.5 rounded-[11px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[11.5px] text-[var(--status-error-fg)]"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  安全扫描发现 {parseOutcome.securityWarnings.length}{" "}
                  处高危/可疑指令，请核对后再导入：
                </span>
              </div>
              <ul className="list-disc space-y-1 pl-4">
                {parseOutcome.securityWarnings.map((w) => (
                  <li key={`${w.botName}:${w.code}:${w.excerpt}`}>
                    <span className="font-mono font-semibold uppercase">[{w.severity}]</span>{" "}
                    {w.message}
                    {w.excerpt ? (
                      <code className="ml-1 rounded bg-[var(--bg-surface)] px-1 py-px font-mono text-[10.5px]">
                        {w.excerpt}
                      </code>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {parseOutcome?.ok && selectedCard ? (
            <div className="space-y-2.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--accent-brand-text)]">
                    {FORMAT_LABELS[parseOutcome.detectedFormat]}
                  </span>
                  {parsedBots.length > 1 ? (
                    <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                      共 {parsedBots.length} 个 Bot
                    </span>
                  ) : null}
                </div>
                <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                  性格 {selectedCard.disposition.skepticism}/{selectedCard.disposition.literalism}/
                  {selectedCard.disposition.empathy}
                </span>
              </div>

              {parsedBots.length > 1 ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    检测到 Bundle 包含 {parsedBots.length} 个 Bot，请选择要填入表单的一个：
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {botChoices.map(({ key, index, bot }) => {
                      const active = index === safeIndex;
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedIndex(index)}
                          className={`min-h-[36px] max-w-full truncate rounded-full border px-3 text-[12px] font-medium transition-colors enabled:active:scale-[0.96] ${
                            active
                              ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {index + 1}. {bot.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="space-y-1 rounded-[10px] bg-[var(--bg-subtle)] px-2.5 py-2">
                <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                  {selectedCard.name}
                </div>
                {selectedCard.description ? (
                  <div className="line-clamp-2 text-[11.5px] text-[var(--text-secondary)]">
                    {selectedCard.description}
                  </div>
                ) : null}
                {selectedCard.systemPrompt ? (
                  <div className="line-clamp-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {selectedCard.systemPrompt}
                  </div>
                ) : null}
              </div>

              <div className="space-y-1 rounded-[10px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2.5 py-2 text-[11px] leading-relaxed text-[var(--status-warning-fg)]">
                <div className="flex items-center gap-1.5 font-semibold">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>安全审阅提醒</span>
                </div>
                <div>导入前请核对系统提示词、工具白名单（Skills / MCP）是否存在未预期指令。</div>
                {parseOutcome.warnings.map((code) => (
                  <div key={code}>• {WARNING_LABELS[code] ?? code}</div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleApply}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-[11px] bg-[var(--accent-cta-bg)] px-4 text-[13px] font-semibold text-[var(--accent-cta-fg)] transition-opacity enabled:active:scale-[0.96]"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>填入表单</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
