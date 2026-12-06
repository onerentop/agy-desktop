import {
  collectToolViewedImages,
  type ToolImageSource,
  type TurnStatus,
} from "@agy-desktop/shared";
import {
  ChevronRight,
  FileCode2,
  Loader2,
  MessageSquare,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isSubagentDelegationTool, SubagentGroupCard } from "./SubagentChatCard.tsx";
import { ToolImageGalleryStrip } from "./ToolImageGalleryStrip.tsx";
import {
  extractToolDiffSummary,
  isSubagentPlumbingTool,
  type NormalizedProcessTool,
  type ProcessEntry,
  type ProcessSummaryCounts,
  resolveProcessDisclosureState,
  splitPathForDisplay,
  type ToolCategory,
} from "./turnProcessModel.ts";

type TimelineNodeTone = "thinking" | "read" | "edit" | "execute" | "neutral" | "running" | "failed";

function TimelineNodeDot({ tone }: { tone: TimelineNodeTone }) {
  if (tone === "running") {
    return (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[10px] -left-[20px] h-[7px] w-[7px] rounded-full bg-[var(--status-running)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--status-running)_22%,transparent)]"
      />
    );
  }
  if (tone === "failed") {
    return (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[10px] -left-[20px] h-[7px] w-[7px] rounded-full bg-[var(--status-error)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--status-error)_20%,transparent)]"
      />
    );
  }
  const ringClass =
    tone === "thinking"
      ? "border-[var(--status-approval)]/75"
      : tone === "edit"
        ? "border-[var(--status-warning)]/85"
        : tone === "execute"
          ? "border-[var(--status-success)]/80"
          : tone === "read"
            ? "border-[var(--text-secondary)]/70"
            : "border-[var(--border-strong)]";
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute top-[10px] -left-[20px] h-[7px] w-[7px] rounded-full border-[1.5px] bg-[var(--bg-canvas)] ${ringClass}`}
    />
  );
}

function categoryToNodeTone(
  category: ToolCategory,
  status: NormalizedProcessTool["tool"]["status"],
): TimelineNodeTone {
  if (status === "in_progress" || status === "pending") return "running";
  if (status === "failed") return "failed";
  if (category === "edit") return "edit";
  if (category === "execute") return "execute";
  if (category === "read" || category === "search") return "read";
  return "neutral";
}

function DiffCountBadge({
  added,
  removed,
  extraLabel,
}: {
  added: number;
  removed: number;
  extraLabel?: string;
}) {
  if (added <= 0 && removed <= 0 && !extraLabel) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
      {added > 0 && <span className="text-[var(--status-success)]">+{added}</span>}
      {removed > 0 && <span className="text-[var(--status-error)]">-{removed}</span>}
      {(added > 0 || removed > 0) && extraLabel && (
        <span className="text-[var(--text-muted)]">·</span>
      )}
      {extraLabel && <span>{extraLabel}</span>}
    </span>
  );
}

function ScannablePathLabel({ pathText }: { pathText: string }) {
  const { dir, file } = splitPathForDisplay(pathText);
  return (
    <span className="min-w-0 truncate font-mono text-[11.5px]">
      {dir && <span className="text-[11px] text-[var(--text-muted)]">{dir}</span>}
      <span className="font-medium text-[var(--text-primary)]">{file}</span>
    </span>
  );
}

function extractThinkingPreview(text: string): string {
  const firstLine =
    text
      .split(/\r?\n/)
      .map((line) => line.replace(/^[\s#>*`-]+/, "").trim())
      .find((line) => line.length > 0) ?? "";
  const cleaned = firstLine.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\s+/g, " ");
  if (cleaned.length <= 110) return cleaned;
  return `${cleaned.slice(0, 107).trimEnd()}…`;
}

const MAX_RENDERER_THOUGHT_CACHE = 400;
const rendererThoughtTranslationCache = new Map<string, string>();

function isLikelyEnglishThought(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 12) return false;
  let latin = 0;
  let cjk = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
      cjk += 1;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      latin += 1;
    }
  }
  if (latin < 12) return false;
  const total = latin + cjk;
  return total > 0 && cjk / total < 0.18;
}

function cacheThoughtTranslation(source: string, translated: string): void {
  if (rendererThoughtTranslationCache.has(source)) {
    rendererThoughtTranslationCache.delete(source);
  } else if (rendererThoughtTranslationCache.size >= MAX_RENDERER_THOUGHT_CACHE) {
    const oldest = rendererThoughtTranslationCache.keys().next().value;
    if (oldest !== undefined) rendererThoughtTranslationCache.delete(oldest);
  }
  rendererThoughtTranslationCache.set(source, translated);
}

function CompactThinkingRow({
  text,
  streaming,
  autoCollapse,
  autoTranslate,
}: {
  text: string;
  streaming?: boolean;
  autoCollapse: boolean;
  autoTranslate: boolean;
}) {
  const { t } = useTranslation();
  const shouldAutoOpen = Boolean(streaming || !autoCollapse);
  const [open, setOpen] = useState(shouldAutoOpen);
  const [showOriginal, setShowOriginal] = useState(false);
  const [translatedText, setTranslatedText] = useState<string | null>(
    () => rendererThoughtTranslationCache.get(text) ?? null,
  );
  const userToggledRef = useRef(false);
  const thinkScrollRef = useRef<HTMLDivElement | null>(null);
  const thinkPinnedRef = useRef(true);
  const lastRequestedLenRef = useRef(0);

  const needsTranslation = autoTranslate && isLikelyEnglishThought(text);

  useEffect(() => {
    if (!needsTranslation) return;
    const cached = rendererThoughtTranslationCache.get(text);
    if (cached !== undefined) {
      setTranslatedText(cached);
      lastRequestedLenRef.current = text.length;
      return;
    }
    const translateApi = window.agyDesktop?.translate?.thought;
    if (typeof translateApi !== "function") return;

    let cancelled = false;
    const run = () => {
      lastRequestedLenRef.current = text.length;
      void translateApi(text, "zh-CN")
        .then((res) => {
          if (cancelled || !res.translated || !res.text) return;
          cacheThoughtTranslation(text, res.text);
          setTranslatedText(res.text);
        })
        .catch(() => {});
    };

    if (!streaming) {
      run();
      return () => {
        cancelled = true;
      };
    }

    // While streaming, throttle translation requests so Chinese appears smoothly without triggering HTTP 429
    const delta = text.length - lastRequestedLenRef.current;
    const delayMs = delta >= 160 ? 500 : 1200;
    const timer = window.setTimeout(run, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, streaming, needsTranslation]);

  const effectiveText = needsTranslation && translatedText && !showOriginal ? translatedText : text;
  const preview = useMemo(() => extractThinkingPreview(effectiveText), [effectiveText]);

  useEffect(() => {
    if (userToggledRef.current) return;
    setOpen(shouldAutoOpen);
  }, [shouldAutoOpen]);

  const textLength = effectiveText.length;
  useEffect(() => {
    if (!open || !streaming || !thinkPinnedRef.current || textLength === 0) return;
    const raf = window.requestAnimationFrame(() => {
      const el = thinkScrollRef.current;
      if (el && thinkPinnedRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, streaming, textLength]);

  return (
    <div className="group/step relative">
      <TimelineNodeDot tone={streaming ? "running" : "thinking"} />
      <div className="flex w-full min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-[var(--bg-hover)]">
        <button
          type="button"
          onClick={() => {
            userToggledRef.current = true;
            thinkPinnedRef.current = true;
            setOpen((v) => !v);
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px]"
        >
          {streaming && (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
          )}
          {!open && preview ? (
            <span className="min-w-0 flex-1 truncate italic text-[var(--text-secondary)] group-hover/step:text-[var(--text-primary)]">
              {preview}
            </span>
          ) : (
            <span className="shrink-0 font-medium text-[var(--text-secondary)]">
              {streaming ? t("thinkingStreaming") : t("thinking")}
            </span>
          )}
        </button>

        {needsTranslation && translatedText && (
          <button
            type="button"
            title={t("thinkingToggleOriginal")}
            onClick={(e) => {
              e.stopPropagation();
              setShowOriginal((v) => !v);
            }}
            className={`shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] transition-opacity hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus-visible:opacity-100 ${
              open || showOriginal ? "opacity-90" : "opacity-0 group-hover/step:opacity-100"
            }`}
          >
            {showOriginal ? t("thinkingBadgeOriginal") : t("thinkingBadgeTranslated")}
          </button>
        )}

        <button
          type="button"
          aria-label={t("thinking")}
          onClick={() => {
            userToggledRef.current = true;
            thinkPinnedRef.current = true;
            setOpen((v) => !v);
          }}
          className={`shrink-0 text-[var(--text-muted)] transition-all hover:text-[var(--text-primary)] ${
            open ? "opacity-100" : "opacity-0 group-hover/step:opacity-100"
          }`}
        >
          <ChevronRight
            className={`h-3 w-3 transition-transform duration-150 ${open ? "rotate-90" : ""}`}
          />
        </button>
      </div>

      {open && (
        <div
          ref={thinkScrollRef}
          data-streaming={streaming ? "true" : "false"}
          onScroll={(e) => {
            const el = e.currentTarget;
            thinkPinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 28;
          }}
          className="prism-thought-panel selectable-content mt-1 mb-1 ml-2 max-h-56 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile-deep)]/60 px-3 py-2 text-[11.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]"
        >
          {effectiveText}
        </div>
      )}
    </div>
  );
}

function CompactToolRow({
  item,
  projectPath,
  onOpenFile,
  nested = false,
}: {
  item: NormalizedProcessTool;
  projectPath: string | null;
  onOpenFile: (relPath: string) => void;
  nested?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { tool, category, relativePaths, displayLabel } = item;
  const hasDetails = Boolean(tool.rawInput || tool.output);
  const isRunningTool = tool.status === "in_progress" || tool.status === "pending";
  const isFailedTool = tool.status === "failed";
  const diffSummary = useMemo(
    () => (category === "edit" ? extractToolDiffSummary(tool) : null),
    [category, tool],
  );

  const categoryLabel =
    category === "read"
      ? t("processToolRead")
      : category === "search"
        ? t("processToolSearch")
        : category === "edit"
          ? t("processToolEdit")
          : category === "execute"
            ? t("processToolRun")
            : t("processToolOther");

  const isFileRow = (category === "read" || category === "edit") && Boolean(displayLabel);

  return (
    <div className="group/step relative rounded-lg transition-colors hover:bg-[var(--bg-hover)]">
      {!nested && <TimelineNodeDot tone={categoryToNodeTone(category, tool.status)} />}
      <div className="flex items-center gap-2 px-2 py-1 text-[12px]">
        <button
          type="button"
          onClick={() => hasDetails && setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {isRunningTool && (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
          )}
          {isFailedTool && <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />}
          <span className="shrink-0 text-[11px] text-[var(--text-muted)]">{categoryLabel}</span>
          {isFileRow ? (
            <ScannablePathLabel pathText={displayLabel} />
          ) : category === "execute" ? (
            <span className="min-w-0 truncate font-mono text-[11.5px] text-[var(--text-primary)]">
              <span className="mr-1 text-[var(--status-success)]/80">$</span>
              {displayLabel}
            </span>
          ) : (
            <span className="min-w-0 truncate font-mono text-[11.5px] text-[var(--text-primary)]">
              {displayLabel}
            </span>
          )}
        </button>

        {diffSummary && <DiffCountBadge added={diffSummary.added} removed={diffSummary.removed} />}

        {projectPath && relativePaths.length > 0 && category !== "read" && category !== "edit" && (
          <button
            type="button"
            title={relativePaths[0]}
            aria-label={relativePaths[0]}
            onClick={() => {
              if (relativePaths[0]) onOpenFile(relativePaths[0]);
            }}
            className="hidden max-w-[160px] shrink-0 items-center gap-1 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] opacity-0 transition-opacity group-hover/step:opacity-100 focus-visible:opacity-100 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] sm:inline-flex"
          >
            <FileCode2 className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{relativePaths[0]}</span>
          </button>
        )}

        {projectPath && (category === "read" || category === "edit") && relativePaths[0] && (
          <button
            type="button"
            title={relativePaths[0]}
            aria-label={relativePaths[0]}
            onClick={() => {
              if (relativePaths[0]) onOpenFile(relativePaths[0]);
            }}
            className="shrink-0 rounded p-0.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover/step:opacity-100 focus-visible:opacity-100 hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <FileCode2 className="h-3 w-3" />
          </button>
        )}

        {hasDetails && (
          <button
            type="button"
            aria-label={open ? t("hideDetails") : t("showDetails")}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className={`shrink-0 text-[var(--text-muted)] transition-all hover:text-[var(--text-primary)] focus-visible:opacity-100 ${
              open ? "opacity-100" : "opacity-0 group-hover/step:opacity-100"
            }`}
          >
            <ChevronRight
              className={`h-3 w-3 transition-transform duration-150 ${open ? "rotate-90" : ""}`}
            />
          </button>
        )}
      </div>

      {open && hasDetails && (
        <div className="mx-2 mb-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile-deep)] p-2.5 text-[11px]">
          {tool.rawInput && (
            <pre className="selectable-content mb-1.5 max-h-32 overflow-auto font-mono text-[10.5px] text-[var(--text-secondary)]">
              {JSON.stringify(tool.rawInput, null, 2)}
            </pre>
          )}
          {tool.output && (
            <pre className="selectable-content max-h-48 overflow-auto font-mono text-[10.5px] text-[var(--text-primary)]">
              {tool.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function CompactEditGroupRow({
  filePath,
  items,
  projectPath,
  onOpenFile,
}: {
  filePath: string;
  items: NormalizedProcessTool[];
  projectPath: string | null;
  onOpenFile: (relPath: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const hasRunning = items.some(
    (it) => it.tool.status === "in_progress" || it.tool.status === "pending",
  );
  const hasFailed = items.some((it) => it.tool.status === "failed");

  const totals = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const it of items) {
      const diff = extractToolDiffSummary(it.tool);
      if (diff) {
        added += diff.added;
        removed += diff.removed;
      }
    }
    return { added, removed };
  }, [items]);

  const tone: TimelineNodeTone = hasRunning ? "running" : hasFailed ? "failed" : "edit";

  return (
    <div className="group/step relative rounded-lg transition-colors hover:bg-[var(--bg-hover)]">
      <TimelineNodeDot tone={tone} />
      <div className="flex items-center gap-2 px-2 py-1 text-[12px]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {hasRunning && (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
          )}
          {!hasRunning && hasFailed && (
            <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />
          )}
          <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
            {t("processToolEdit")}
          </span>
          <ScannablePathLabel pathText={filePath} />
        </button>

        <DiffCountBadge
          added={totals.added}
          removed={totals.removed}
          extraLabel={t("processEditOps", { count: items.length })}
        />

        {projectPath && (
          <button
            type="button"
            title={filePath}
            onClick={() => onOpenFile(filePath)}
            className="shrink-0 rounded p-0.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover/step:opacity-100 hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <FileCode2 className="h-3 w-3" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={`shrink-0 text-[var(--text-muted)] transition-all hover:text-[var(--text-primary)] ${
            open ? "opacity-100" : "opacity-0 group-hover/step:opacity-100"
          }`}
        >
          <ChevronRight
            className={`h-3 w-3 transition-transform duration-150 ${open ? "rotate-90" : ""}`}
          />
        </button>
      </div>

      {open && (
        <div className="mt-0.5 ml-3 border-l border-[var(--border-subtle)] pl-2 pb-1">
          {items.map((it) => (
            <CompactToolRow
              key={it.id}
              item={it}
              projectPath={projectPath}
              onOpenFile={onOpenFile}
              nested
            />
          ))}
        </div>
      )}
    </div>
  );
}

function CompactToolBatchRow({
  category,
  items,
  projectPath,
  onOpenFile,
}: {
  category: "read" | "search";
  items: NormalizedProcessTool[];
  projectPath: string | null;
  onOpenFile: (relPath: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const hasRunning = items.some(
    (it) => it.tool.status === "in_progress" || it.tool.status === "pending",
  );
  const hasFailed = items.some((it) => it.tool.status === "failed");
  const previewNames = useMemo(() => {
    const unique = new Set<string>();
    const list: string[] = [];
    for (const it of items) {
      const name = it.relativePaths[0] ?? it.displayLabel;
      const short = name.includes("/") ? (name.split("/").slice(-1)[0] ?? name) : name;
      if (!unique.has(short.toLowerCase())) {
        unique.add(short.toLowerCase());
        list.push(short);
      }
    }
    return list;
  }, [items]);

  const headerLabel =
    category === "read"
      ? t("processReadFiles", { count: items.length })
      : t("processSearches", { count: items.length });

  const tone: TimelineNodeTone = hasRunning ? "running" : hasFailed ? "failed" : "read";

  return (
    <div className="group/step relative rounded-lg transition-colors hover:bg-[var(--bg-hover)]">
      <TimelineNodeDot tone={tone} />
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-2 py-1 text-left text-[12px]"
      >
        {hasRunning && (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
        )}
        {!hasRunning && hasFailed && (
          <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />
        )}
        <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
          {category === "read" ? t("processToolRead") : t("processToolSearch")}
        </span>
        {!open && previewNames.length > 0 ? (
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] font-medium text-[var(--text-primary)]">
            {previewNames.slice(0, 3).join(", ")}
            {previewNames.length > 3
              ? ` ${t("processMoreFiles", { count: previewNames.length - 3 })}`
              : ""}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-[var(--text-primary)]">
            {headerLabel}
          </span>
        )}
        <span className="shrink-0 rounded-md bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
          {headerLabel}
        </span>
        <ChevronRight
          className={`h-3 w-3 shrink-0 text-[var(--text-muted)] transition-all duration-150 ${
            open ? "rotate-90 opacity-100" : "opacity-0 group-hover/step:opacity-100"
          }`}
        />
      </button>

      {open && (
        <div className="mt-0.5 ml-3 border-l border-[var(--border-subtle)] pl-2 pb-1">
          {items.map((it) => (
            <CompactToolRow
              key={it.id}
              item={it}
              projectPath={projectPath}
              onOpenFile={onOpenFile}
              nested
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function TurnProcessDisclosure({
  entries,
  summary,
  isActive,
  turnStatus,
  hasAnswerText = false,
  forceReveal = false,
  projectPath,
  autoCollapseThinking,
  autoTranslateThinking = false,
  startedAt,
  durationLabel,
  onOpenFile,
}: {
  entries: ProcessEntry[];
  summary: ProcessSummaryCounts;
  isActive: boolean;
  turnStatus?: TurnStatus;
  hasAnswerText?: boolean;
  forceReveal?: boolean;
  projectPath: string | null;
  autoCollapseThinking: boolean;
  autoTranslateThinking?: boolean;
  startedAt?: number;
  durationLabel?: string;
  onOpenFile: (relPath: string) => void;
}) {
  const { t } = useTranslation();
  const hasSubagentDelegation = useMemo(
    () =>
      entries.some((entry) => entry.kind === "tool" && isSubagentDelegationTool(entry.item.tool)),
    [entries],
  );
  const { isWorking: processStillWorking, defaultOpen } = resolveProcessDisclosureState({
    isActive,
    hasAnswerText: Boolean(hasAnswerText),
    runningToolCount: summary.runningCount,
    autoCollapseThinking,
    thinkingCount: summary.thinkingCount,
    hasSubagentDelegation,
  });
  // Active processes start open with a capped compact height; settled turns fold cleanly when autoCollapseThinking is on.
  const [open, setOpen] = useState(defaultOpen || forceReveal);
  const userChoiceRef = useRef<boolean | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const listContentRef = useRef<HTMLDivElement | null>(null);
  const listPinnedRef = useRef(true);
  const [elapsedSec, setElapsedSec] = useState(0);

  const listScrollSignal = useMemo(() => {
    let sig = entries.length;
    for (const entry of entries) {
      if (entry.kind === "thinking") sig += entry.text.length;
      else if (entry.kind === "tool_batch") sig += entry.items.length * 17;
      else if (entry.kind === "tool") sig += (entry.item.tool.output?.length ?? 0) + 1;
    }
    return sig;
  }, [entries]);

  useEffect(() => {
    if (forceReveal) {
      setOpen(true);
    }
  }, [forceReveal]);

  useEffect(() => {
    if (userChoiceRef.current !== null || forceReveal) return;
    setOpen(defaultOpen);
  }, [defaultOpen, forceReveal]);

  useEffect(() => {
    if (open && isActive) {
      listPinnedRef.current = true;
    }
  }, [open, isActive]);

  useLayoutEffect(() => {
    if (!open || !isActive || !listPinnedRef.current) return;
    if (listScrollSignal < 0) return;
    const el = listScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, isActive, listScrollSignal]);

  useEffect(() => {
    if (!open || !isActive) return;
    const contentEl = listContentRef.current;
    if (!contentEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const scrollEl = listScrollRef.current;
      if (scrollEl && listPinnedRef.current) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [open, isActive]);

  useEffect(() => {
    if (!processStillWorking) return;
    const base = startedAt ?? Date.now();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [processStillWorking, startedAt]);

  const summaryParts = useMemo(() => {
    const parts: string[] = [];
    const displayReadCount = summary.readFileCount ?? summary.readCount;
    const displayEditCount = summary.editFileCount ?? summary.editCount;
    if (displayReadCount > 0) parts.push(t("processReadFiles", { count: displayReadCount }));
    if (summary.searchCount > 0) parts.push(t("processSearches", { count: summary.searchCount }));
    if (displayEditCount > 0) parts.push(t("processEdits", { count: displayEditCount }));
    if (summary.execCount > 0) parts.push(t("processCommands", { count: summary.execCount }));
    if (summary.otherToolCount > 0) {
      parts.push(t("processOtherTools", { count: summary.otherToolCount }));
    }
    if (parts.length === 0 && summary.thinkingCount > 0) {
      parts.push(t("thinking"));
    }
    return parts;
  }, [summary, t]);

  const displayEntries = useMemo(() => {
    type DisplayEntry =
      | ProcessEntry
      | { kind: "subagent_group"; id: string; tools: NormalizedProcessTool["tool"][] }
      | { kind: "subagent_wait"; id: string }
      | { kind: "edit_group"; id: string; filePath: string; items: NormalizedProcessTool[] };

    const out: DisplayEntry[] = [];
    for (const entry of entries) {
      if (entry.kind === "tool") {
        if (isSubagentDelegationTool(entry.item.tool)) {
          const prev = out[out.length - 1];
          if (prev && prev.kind === "subagent_group") {
            prev.tools.push(entry.item.tool);
          } else {
            out.push({
              kind: "subagent_group",
              id: `subgrp-${entry.id}`,
              tools: [entry.item.tool],
            });
          }
          continue;
        }
        if (isSubagentPlumbingTool(entry.item.tool) && entry.item.tool.status !== "failed") {
          // Completed session_wait / task_status plumbing calls are silently absorbed.
          // While actively waiting, show at most one clean human-readable waiting row.
          if (entry.item.tool.status === "in_progress" || entry.item.tool.status === "pending") {
            const prev = out[out.length - 1];
            if (prev?.kind !== "subagent_wait") {
              out.push({ kind: "subagent_wait", id: `subwait-${entry.id}` });
            }
          }
          continue;
        }
        // Collapse consecutive edits targeting the exact same file into a single scannable row
        if (entry.item.category === "edit") {
          const targetPath = entry.item.relativePaths[0] || entry.item.displayLabel;
          const prev = out[out.length - 1];
          if (
            targetPath &&
            prev &&
            prev.kind === "edit_group" &&
            prev.filePath.toLowerCase() === targetPath.toLowerCase()
          ) {
            prev.items.push(entry.item);
            continue;
          }
          if (
            targetPath &&
            prev &&
            prev.kind === "tool" &&
            prev.item.category === "edit" &&
            (prev.item.relativePaths[0] || prev.item.displayLabel).toLowerCase() ===
              targetPath.toLowerCase()
          ) {
            out[out.length - 1] = {
              kind: "edit_group",
              id: `editgrp-${prev.id}`,
              filePath: targetPath,
              items: [prev.item, entry.item],
            };
            continue;
          }
        }
      }
      out.push(entry);
    }
    return out;
  }, [entries]);

  const viewedImages = useMemo(() => {
    const tools: ToolImageSource[] = [];
    for (const entry of entries) {
      if (entry.kind === "tool") {
        tools.push(entry.item.tool);
      } else if (entry.kind === "tool_batch") {
        for (const item of entry.items) {
          tools.push(item.tool);
        }
      }
    }
    return collectToolViewedImages(tools);
  }, [entries]);

  if (displayEntries.length === 0) return null;

  const turnErrored = turnStatus === "error";
  const turnCancelled = turnStatus === "cancelled";

  const statusText = processStillWorking
    ? summary.totalTools === 0 && summary.thinkingCount > 0
      ? t("thinkingStreaming")
      : t("processRunning")
    : turnErrored
      ? t("processFailed")
      : turnCancelled
        ? t("processCancelled")
        : t("processCompleted");

  const timingText = processStillWorking
    ? elapsedSec > 0
      ? `${elapsedSec}s`
      : ""
    : (durationLabel ?? (elapsedSec > 0 ? `${elapsedSec}s` : ""));

  return (
    <section className="my-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          userChoiceRef.current = next;
          setOpen(next);
        }}
        className="group inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1 pr-2.5 pl-2.5 text-left text-xs text-[var(--text-secondary)] shadow-xs transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
      >
        {processStillWorking ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
        ) : turnErrored ? (
          <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-[var(--status-error)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--status-error)_18%,transparent)]" />
        ) : turnCancelled ? (
          <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-[var(--text-muted)]" />
        ) : (
          <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-[var(--status-success)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--status-success)_16%,transparent)]" />
        )}

        <span className="shrink-0 font-medium text-[var(--text-primary)]">{statusText}</span>

        {summaryParts.length > 0 && (
          <span className="flex min-w-0 items-center gap-1.5 truncate text-[11.5px] text-[var(--text-secondary)]">
            {summaryParts.slice(0, 3).map((part, idx) => (
              <span key={part} className="inline-flex items-center gap-1.5 truncate">
                {idx > 0 && <span className="opacity-35">·</span>}
                <span className="truncate">{part}</span>
              </span>
            ))}
          </span>
        )}

        {timingText && (
          <span className="shrink-0 border-l border-[var(--border-subtle)] pl-2 font-mono text-[11px] text-[var(--text-muted)]">
            {timingText}
          </span>
        )}

        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
            open ? "rotate-90" : ""
          }`}
        />
      </button>

      <ToolImageGalleryStrip images={viewedImages} workspacePath={projectPath} />

      {open && (
        <div
          ref={listScrollRef}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              listPinnedRef.current = false;
            }
          }}
          onScroll={(e) => {
            const el = e.currentTarget;
            const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
            if (dist <= 48) {
              listPinnedRef.current = true;
            }
          }}
          className={`mt-2 ml-1.5 ${
            isActive
              ? hasSubagentDelegation
                ? "max-h-[min(62vh,540px)] overflow-y-auto pr-1"
                : "max-h-[min(45vh,360px)] overflow-y-auto pr-1"
              : ""
          }`}
        >
          <div
            ref={listContentRef}
            className="group/timeline relative ml-1.5 flex min-w-0 flex-col gap-1 border-l border-[var(--border-subtle)] pl-4 transition-colors hover:border-[var(--border-strong)]"
          >
            <button
              type="button"
              title={t("processHideDetails")}
              aria-label={t("processHideDetails")}
              onClick={() => {
                userChoiceRef.current = false;
                setOpen(false);
              }}
              className="absolute top-0 bottom-0 -left-2 z-10 w-3.5 cursor-pointer bg-transparent"
            />
            {displayEntries.map((entry, idx) => {
              if (entry.kind === "subagent_group") {
                return (
                  <div key={entry.id} className="relative py-0.5">
                    <TimelineNodeDot tone="neutral" />
                    <SubagentGroupCard tools={entry.tools} />
                  </div>
                );
              }
              if (entry.kind === "subagent_wait") {
                return (
                  <div
                    key={entry.id}
                    className="relative flex items-center gap-1.5 px-2 py-1 text-[11.5px] text-[var(--text-muted)]"
                  >
                    <TimelineNodeDot tone="running" />
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
                    <span>{t("subagentWaitingPlumbing")}</span>
                  </div>
                );
              }
              if (entry.kind === "thinking") {
                const isActiveTailThinking =
                  processStillWorking &&
                  summary.runningCount === 0 &&
                  !hasAnswerText &&
                  idx === displayEntries.length - 1;
                return (
                  <CompactThinkingRow
                    key={entry.id}
                    text={entry.text}
                    streaming={isActiveTailThinking}
                    autoCollapse={autoCollapseThinking}
                    autoTranslate={autoTranslateThinking}
                  />
                );
              }
              if (entry.kind === "edit_group") {
                return (
                  <CompactEditGroupRow
                    key={entry.id}
                    filePath={entry.filePath}
                    items={entry.items}
                    projectPath={projectPath}
                    onOpenFile={onOpenFile}
                  />
                );
              }
              if (entry.kind === "tool_batch") {
                return (
                  <CompactToolBatchRow
                    key={entry.id}
                    category={entry.category}
                    items={entry.items}
                    projectPath={projectPath}
                    onOpenFile={onOpenFile}
                  />
                );
              }
              if (entry.kind === "tool") {
                return (
                  <CompactToolRow
                    key={entry.id}
                    item={entry.item}
                    projectPath={projectPath}
                    onOpenFile={onOpenFile}
                  />
                );
              }
              if (entry.kind === "permission") {
                const dec = entry.decision.toLowerCase();
                const decisionBadgeClass =
                  dec.includes("deny") || dec.includes("reject")
                    ? "border-[var(--status-error)]/30 bg-[var(--status-error)]/10 text-[var(--status-error)]"
                    : dec.includes("allow") || dec.includes("approve")
                      ? "border-[var(--status-success)]/30 bg-[var(--status-success)]/10 text-[var(--status-success)]"
                      : "border-[var(--border-subtle)] bg-[var(--ds-tile)] text-[var(--text-secondary)]";
                return (
                  <div
                    key={entry.id}
                    title={`${entry.toolTitle} → ${entry.decision}`}
                    className="relative flex items-center gap-1.5 px-2 py-0.5 text-[11px] text-[var(--text-muted)]"
                  >
                    <TimelineNodeDot tone="neutral" />
                    <ShieldCheck className="h-3 w-3 shrink-0 opacity-75" />
                    <span className="shrink-0">{t("permissionLogged")}</span>
                    <span
                      className={`shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-medium ${decisionBadgeClass}`}
                    >
                      {entry.decision}
                    </span>
                    <span className="min-w-0 truncate font-mono text-[10.5px] opacity-85">
                      {entry.toolTitle.replace(/\s+/g, " ")}
                    </span>
                  </div>
                );
              }
              return (
                <div
                  key={entry.id}
                  className="relative flex items-center gap-1.5 px-2 py-0.5 text-[11px] text-[var(--text-muted)]"
                >
                  <TimelineNodeDot tone="neutral" />
                  <MessageSquare className="h-3 w-3 shrink-0 opacity-75" />
                  <span
                    className={`shrink-0 ${
                      entry.declined
                        ? "rounded-full border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]"
                        : ""
                    }`}
                  >
                    {entry.declined ? t("askDeclinedLogged") : `${t("askLogged")}:`}
                  </span>
                  <span className="min-w-0 truncate text-[var(--text-secondary)]">
                    {entry.title}
                  </span>
                  {entry.customAnswer && (
                    <span className="max-w-[220px] shrink-0 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-primary)]">
                      {entry.customAnswer}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
