import type { TurnStatus } from "@agy-desktop/shared";
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  Loader2,
  MessageSquare,
  Pencil,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isSubagentDelegationTool, SubagentGroupCard } from "./SubagentChatCard.tsx";
import {
  isSubagentPlumbingTool,
  type NormalizedProcessTool,
  type ProcessEntry,
  type ProcessSummaryCounts,
  resolveProcessDisclosureState,
  type ToolCategory,
} from "./turnProcessModel.ts";

function categoryIcon(category: ToolCategory) {
  switch (category) {
    case "read":
      return <FileText className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    case "search":
      return <Search className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    case "edit":
      return <Pencil className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    case "execute":
      return <Terminal className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
    default:
      return <Wrench className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />;
  }
}

function statusDot(status: NormalizedProcessTool["tool"]["status"]) {
  if (status === "completed") {
    return <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />;
  }
  if (status === "failed") {
    return <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />;
  }
  return <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />;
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
    <div className="py-0.5">
      <div className="flex w-full min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={() => {
            userToggledRef.current = true;
            thinkPinnedRef.current = true;
            setOpen((v) => !v);
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {open ? (
            <ChevronDown className="h-3 w-3 shrink-0" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0" />
          )}
          <Brain className="h-3 w-3 shrink-0 opacity-75" />
          <span className="shrink-0 font-medium">
            {streaming ? t("thinkingStreaming") : t("thinking")}
          </span>
          {!open && preview && (
            <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)]">
              {preview}
            </span>
          )}
          {streaming && (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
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
            className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.2 text-[10px] font-medium text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            {showOriginal ? t("thinkingBadgeOriginal") : t("thinkingBadgeTranslated")}
          </button>
        )}
      </div>
      {open && (
        <div
          ref={thinkScrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            thinkPinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 28;
          }}
          className="selectable-content mt-1 ml-2.5 max-h-56 overflow-y-auto border-l border-[var(--border-subtle)] pl-2.5 text-[11.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]"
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
}: {
  item: NormalizedProcessTool;
  projectPath: string | null;
  onOpenFile: (relPath: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { tool, category, relativePaths, displayLabel } = item;
  const hasDetails = Boolean(tool.rawInput || tool.output);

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

  return (
    <div className="rounded-lg transition-colors hover:bg-[var(--bg-hover)]/50">
      <div className="flex items-center gap-2 px-2 py-1 text-[11.5px]">
        <button
          type="button"
          onClick={() => hasDetails && setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {statusDot(tool.status)}
          {categoryIcon(category)}
          <span className="shrink-0 text-[10.5px] text-[var(--text-muted)]">{categoryLabel}</span>
          <span className="truncate font-mono text-[11px] text-[var(--text-primary)]">
            {displayLabel}
          </span>
        </button>

        {projectPath && relativePaths.length > 0 && category !== "read" && category !== "edit" && (
          <button
            type="button"
            title={relativePaths[0]}
            onClick={() => {
              if (relativePaths[0]) onOpenFile(relativePaths[0]);
            }}
            className="hidden max-w-[160px] shrink-0 items-center gap-1 truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] sm:inline-flex"
          >
            <FileCode2 className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{relativePaths[0]}</span>
          </button>
        )}

        {projectPath && (category === "read" || category === "edit") && relativePaths[0] && (
          <button
            type="button"
            title={relativePaths[0]}
            onClick={() => {
              if (relativePaths[0]) onOpenFile(relativePaths[0]);
            }}
            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <FileCode2 className="h-3 w-3" />
          </button>
        )}

        {hasDetails && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          </button>
        )}
      </div>

      {open && hasDetails && (
        <div className="mx-2 mb-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2 text-[11px]">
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

  return (
    <div className="rounded-lg transition-colors hover:bg-[var(--bg-hover)]/40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11.5px]"
      >
        {hasRunning ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-running)]" />
        ) : hasFailed ? (
          <XCircle className="h-3 w-3 shrink-0 text-[var(--status-error)]" />
        ) : (
          <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
        )}
        {categoryIcon(category)}
        <span className="shrink-0 font-medium text-[var(--text-primary)]">{headerLabel}</span>
        {!open && previewNames.length > 0 && (
          <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
            {previewNames.slice(0, 3).join(", ")}
            {previewNames.length > 3
              ? ` ${t("processMoreFiles", { count: previewNames.length - 3 })}`
              : ""}
          </span>
        )}
        {open ? (
          <ChevronDown className="ml-auto h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="ml-auto h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        )}
      </button>

      {open && (
        <div className="ml-3 border-l border-[var(--border-subtle)] pl-2 pb-1">
          {items.map((it) => (
            <CompactToolRow
              key={it.id}
              item={it}
              projectPath={projectPath}
              onOpenFile={onOpenFile}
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

  useEffect(() => {
    if (!open || !isActive || !listPinnedRef.current) return;
    if (listScrollSignal < 0) return;
    const raf = window.requestAnimationFrame(() => {
      const el = listScrollRef.current;
      if (el && listPinnedRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, isActive, listScrollSignal]);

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
    if (summary.readCount > 0) parts.push(t("processReadFiles", { count: summary.readCount }));
    if (summary.searchCount > 0) parts.push(t("processSearches", { count: summary.searchCount }));
    if (summary.editCount > 0) parts.push(t("processEdits", { count: summary.editCount }));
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
      | { kind: "subagent_wait"; id: string };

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
      }
      out.push(entry);
    }
    return out;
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
    <section className="my-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          userChoiceRef.current = next;
          setOpen(next);
        }}
        className="group inline-flex max-w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]/70 hover:text-[var(--text-primary)]"
      >
        {processStillWorking ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
        ) : turnErrored ? (
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
        ) : turnCancelled ? (
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text-primary)]" />
        )}

        <span className="shrink-0 font-medium text-[var(--text-primary)]">{statusText}</span>

        {summaryParts.length > 0 && (
          <>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="truncate text-[var(--text-secondary)]">
              {summaryParts.slice(0, 3).join(" · ")}
            </span>
          </>
        )}

        {timingText && (
          <>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
              {timingText}
            </span>
          </>
        )}

        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        )}
      </button>

      {open && (
        <div className="relative mt-1 ml-2 flex">
          <button
            type="button"
            title={t("processHideDetails")}
            aria-label={t("processHideDetails")}
            onClick={() => {
              userChoiceRef.current = false;
              setOpen(false);
            }}
            className="group/rail mr-2.5 flex w-2 shrink-0 justify-center py-0.5"
          >
            <span className="h-full w-[2px] rounded-full bg-[var(--border-subtle)] transition-colors group-hover/rail:bg-[var(--text-muted)]" />
          </button>

          <div
            ref={listScrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              listPinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 28;
            }}
            className={`flex min-w-0 flex-1 flex-col gap-0.5 ${
              isActive ? "max-h-56 overflow-y-auto pr-1" : ""
            }`}
          >
            {displayEntries.map((entry, idx) => {
              if (entry.kind === "subagent_group") {
                return <SubagentGroupCard key={entry.id} tools={entry.tools} />;
              }
              if (entry.kind === "subagent_wait") {
                return (
                  <div
                    key={entry.id}
                    className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-[var(--text-muted)]"
                  >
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
                return (
                  <div
                    key={entry.id}
                    title={`${entry.toolTitle} → ${entry.decision}`}
                    className="flex items-center gap-1.5 px-2 py-0.5 text-[11px] text-[var(--text-muted)]"
                  >
                    <ShieldCheck className="h-3 w-3 shrink-0 opacity-75" />
                    <span className="shrink-0">{t("permissionLogged")}</span>
                    <span className="shrink-0 rounded bg-[var(--bg-sidebar)] px-1 py-0.2 font-mono text-[10px]">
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
                  className="flex items-center gap-1.5 px-2 py-0.5 text-[11px] text-[var(--text-muted)]"
                >
                  <MessageSquare className="h-3 w-3 shrink-0 opacity-75" />
                  <span className="shrink-0">
                    {entry.declined ? t("askDeclinedLogged") : t("askLogged")}:
                  </span>
                  <span className="min-w-0 truncate text-[var(--text-secondary)]">
                    {entry.title}
                  </span>
                  {entry.customAnswer && (
                    <span className="truncate opacity-80">({entry.customAnswer})</span>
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
