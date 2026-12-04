import { collectToolViewedImages, type ToolImageSource } from "@agy-desktop/shared";
import {
  Bot,
  ChevronRight,
  FileCode2,
  FilePenLine,
  Globe,
  HelpCircle,
  Lightbulb,
  Loader2,
  Search,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMobileStore } from "../stores/mobileStore.ts";
import {
  isSubagentDelegationTool,
  isSubagentPlumbingTool,
  type MobileToolEntry,
} from "../utils/topologyLayout.ts";
import type {
  MobileProcessEntry,
  MobileProcessSummary,
  MobileProcessToolCategory,
} from "../utils/turnProcessModel.ts";
import { MobileSubagentGroupCard } from "./MobileSubagentGroupCard.tsx";
import { MobileToolImageGallery } from "./MobileToolImageGallery.tsx";

export function isLikelyEnglishThought(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 12) return false;
  let latinLetters = 0;
  let cjkChars = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
      cjkChars += 1;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      latinLetters += 1;
    }
  }
  if (latinLetters < 12) return false;
  const totalAlpha = latinLetters + cjkChars;
  if (totalAlpha === 0) return false;
  return cjkChars / totalAlpha < 0.18;
}

function formatElapsed(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 200) return null;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${m}m ${rem}s`;
}

function getFirstLinePreview(text: string): string {
  const first =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? text.trim();
  return first.replace(/^[#>*`-\s]+/, "").trim() || "思考过程";
}

function getToolCategoryIcon(category: MobileProcessToolCategory) {
  switch (category) {
    case "read":
      return FileCode2;
    case "edit":
      return FilePenLine;
    case "command":
      return Terminal;
    case "search":
      return Search;
    case "web":
      return Globe;
    case "agent":
      return Bot;
    default:
      return Wrench;
  }
}

function TimelineNodeDot({
  tone,
  running = false,
}: {
  tone: "thinking" | "read" | "edit" | "command" | "search" | "failed" | "neutral";
  running?: boolean;
}) {
  if (running) {
    return (
      <span className="absolute -left-[19px] top-[9px] h-2 w-2 rounded-full bg-[var(--accent-brand)] ring-4 ring-[var(--accent-brand-soft)]" />
    );
  }
  const colorClass =
    tone === "thinking"
      ? "border-[var(--accent-brand)] bg-[var(--bg-canvas)]"
      : tone === "read"
        ? "border-[var(--text-secondary)]/70 bg-[var(--bg-canvas)]"
        : tone === "edit"
          ? "border-[var(--status-warning)] bg-[var(--bg-canvas)]"
          : tone === "command"
            ? "border-[var(--status-success)] bg-[var(--bg-canvas)]"
            : tone === "search"
              ? "border-[var(--accent-brand)]/75 bg-[var(--bg-canvas)]"
              : tone === "failed"
                ? "border-[var(--status-error)] bg-[var(--status-error)]"
                : "border-[var(--text-muted)]/60 bg-[var(--bg-canvas)]";

  return (
    <span className={`absolute -left-[19px] top-[9px] h-2 w-2 rounded-full border-[1.75px] ${colorClass}`} />
  );
}

function ThinkingTimelineStep({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  const canTranslate = useMobileStore((s) => Boolean(s.capabilities.translateThought));
  const translateThought = useMobileStore((s) => s.translateThought);
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [expanded, setExpanded] = useState(streaming);
  const userToggledRef = useRef(false);
  const lastRequestedLenRef = useRef(0);

  const needsTranslation = canTranslate && isLikelyEnglishThought(text);

  useEffect(() => {
    if (!userToggledRef.current) {
      setExpanded(streaming);
    }
  }, [streaming]);

  useEffect(() => {
    if (!needsTranslation) {
      setTranslatedText(null);
      return;
    }
    let cancelled = false;
    const run = () => {
      lastRequestedLenRef.current = text.length;
      void translateThought(text, "zh-CN").then((res) => {
        if (cancelled || !res.translated || !res.text) return;
        setTranslatedText(res.text);
      });
    };

    if (!streaming) {
      run();
      return () => {
        cancelled = true;
      };
    }

    const delta = text.length - lastRequestedLenRef.current;
    const delayMs = delta >= 160 ? 500 : 1200;
    const timer = window.setTimeout(run, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, streaming, needsTranslation, translateThought]);

  const effectiveText = needsTranslation && translatedText && !showOriginal ? translatedText : text;
  const previewLine = getFirstLinePreview(effectiveText);

  return (
    <div className="relative py-1">
      <TimelineNodeDot tone="thinking" running={streaming} />
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              userToggledRef.current = true;
              setExpanded((v) => !v);
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <Lightbulb className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[12px] italic text-[var(--text-secondary)]">
              {streaming ? "正在思考…" : previewLine}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            {translatedText ? (
              <button
                type="button"
                onClick={() => setShowOriginal((v) => !v)}
                className="rounded-full border border-[var(--border-accent)] bg-[var(--bg-surface)] px-1.5 py-[1px] text-[10px] font-medium text-[var(--accent-brand)] active:scale-95"
              >
                {showOriginal ? "译文" : "原文"}
              </button>
            ) : null}
            <button
              type="button"
              aria-label={expanded ? "收起思考" : "展开思考"}
              onClick={() => {
                userToggledRef.current = true;
                setExpanded((v) => !v);
              }}
              className="rounded p-0.5 text-[var(--text-muted)]"
            >
              <ChevronRight
                className={`h-3 w-3 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
              />
            </button>
          </div>
        </div>

        {expanded ? (
          <div className="selectable-content mt-1.5 max-h-56 overflow-y-auto rounded-[10px] border border-[var(--thought-border)] bg-[var(--thought-body-bg)] px-2.5 py-2 text-[12px] leading-[1.6] whitespace-pre-wrap text-[var(--thought-fg)]">
            {effectiveText}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ToolTimelineStep({
  entry,
}: {
  entry: Extract<MobileProcessEntry, { kind: "tool" }>;
}) {
  const Icon = getToolCategoryIcon(entry.category);
  const isCompleted = entry.status === "completed";
  const isFailed = entry.status === "failed";
  const isRunning = !isCompleted && !isFailed;

  const detailsParts: string[] = [];
  if (entry.rawInput && Object.keys(entry.rawInput).length > 0) {
    detailsParts.push(`Input:\n${JSON.stringify(entry.rawInput, null, 2).slice(0, 1600)}`);
  }
  if (Array.isArray(entry.changedPaths) && entry.changedPaths.length > 0) {
    detailsParts.push(`Files:\n${entry.changedPaths.join("\n")}`);
  }
  if (entry.output) {
    detailsParts.push(`Output:\n${String(entry.output).slice(0, 2200)}`);
  }
  const hasDetails = detailsParts.length > 0;

  const dotTone = isFailed
    ? "failed"
    : entry.category === "read"
      ? "read"
      : entry.category === "edit"
        ? "edit"
        : entry.category === "command"
          ? "command"
          : entry.category === "search" || entry.category === "web"
            ? "search"
            : "neutral";

  return (
    <div className="relative py-1">
      <TimelineNodeDot tone={dotTone} running={isRunning} />
      <details className="group/tool min-w-0">
        <summary
          title={entry.rawTitle}
          className={`flex min-h-[24px] list-none items-center justify-between gap-2 rounded-[8px] px-1 py-0.5 ${
            hasDetails ? "cursor-pointer hover:bg-[var(--bg-hover)]" : "cursor-default"
          }`}
        >
          <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
            <Icon
              className={`h-3.5 w-3.5 shrink-0 ${
                isRunning
                  ? "text-[var(--accent-brand)]"
                  : isFailed
                    ? "text-[var(--status-error)]"
                    : "text-[var(--text-muted)]"
              }`}
            />
            <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
              {entry.title}
            </span>
          </span>

          <span className="inline-flex shrink-0 items-center gap-1.5">
            {isRunning ? (
              <span className="rounded-full bg-[var(--accent-brand-soft)] px-1.5 py-[1px] text-[10px] font-semibold text-[var(--accent-brand-text)]">
                运行中
              </span>
            ) : isFailed ? (
              <span className="rounded-full bg-[var(--status-error-soft)] px-1.5 py-[1px] text-[10px] font-semibold text-[var(--status-error-fg)]">
                失败
              </span>
            ) : null}
            {hasDetails ? (
              <ChevronRight className="h-3 w-3 text-[var(--text-muted)] transition-transform duration-150 group-open/tool:rotate-90" />
            ) : null}
          </span>
        </summary>

        {hasDetails ? (
          <pre className="selectable-content mt-1.5 max-h-52 overflow-auto rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] leading-[1.55] text-[var(--text-secondary)]">
            {detailsParts.join("\n\n")}
          </pre>
        ) : null}
      </details>
    </div>
  );
}

export function MobileProcessDisclosure({
  entries,
  summary,
  isRunning,
  hasAnswerText = false,
  durationMs = null,
  startedAt = null,
  defaultExpanded,
  sessionId = null,
  onSelectSession,
}: {
  entries: MobileProcessEntry[];
  summary: MobileProcessSummary;
  isRunning: boolean;
  hasAnswerText?: boolean;
  durationMs?: number | null;
  startedAt?: number | null;
  defaultExpanded?: boolean;
  sessionId?: string | null;
  onSelectSession?: (sessionId: string) => void;
}) {
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const effectiveSessionId = sessionId ?? activeSessionId;
  // Desktop-identical auto-disclosure: expand while running before answer text arrives,
  // auto-collapse into a clean pill once answer text streams or turn finishes.
  const autoOpen = defaultExpanded ?? (isRunning && !hasAnswerText);
  const [open, setOpen] = useState(autoOpen);
  const userToggledRef = useRef(false);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number | null>(durationMs);

  useEffect(() => {
    if (!userToggledRef.current) {
      setOpen(defaultExpanded ?? (isRunning && !hasAnswerText));
    }
  }, [defaultExpanded, isRunning, hasAnswerText]);

  useEffect(() => {
    if (!isRunning || !startedAt) {
      setLiveElapsedMs(durationMs);
      return;
    }
    const update = () => setLiveElapsedMs(Math.max(0, Date.now() - startedAt));
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [isRunning, startedAt, durationMs]);

  type DisplayEntry =
    | MobileProcessEntry
    | { kind: "subagent_group"; id: string; tools: MobileToolEntry[] }
    | { kind: "subagent_wait"; id: string };

  const displayEntries = useMemo(() => {
    const out: DisplayEntry[] = [];
    for (const entry of entries) {
      if (entry.kind === "tool") {
        if (isSubagentDelegationTool(entry)) {
          const prev = out[out.length - 1];
          if (prev && prev.kind === "subagent_group") {
            prev.tools.push(entry);
          } else {
            out.push({
              kind: "subagent_group",
              id: `subgrp-${entry.id}`,
              tools: [entry],
            });
          }
          continue;
        }
        if (isSubagentPlumbingTool(entry) && entry.status !== "failed") {
          if (entry.status === "in_progress" || entry.status === "pending") {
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

  const subagentGroups = useMemo(
    () =>
      displayEntries.filter(
        (e): e is Extract<DisplayEntry, { kind: "subagent_group" }> => e.kind === "subagent_group",
      ),
    [displayEntries],
  );

  const viewedImages = useMemo(() => {
    const tools: ToolImageSource[] = [];
    for (const entry of entries) {
      if (entry.kind === "tool") {
        tools.push({
          title: entry.rawTitle || entry.title,
          status: entry.status,
          rawInput: entry.rawInput,
          output: entry.output,
          changedPaths: entry.changedPaths,
        });
      }
    }
    return collectToolViewedImages(tools);
  }, [entries]);

  if (displayEntries.length === 0) return null;

  const elapsedLabel = formatElapsed(liveElapsedMs);
  const statusLabel = isRunning
    ? "正在执行"
    : summary.failedCount > 0
      ? "执行含异常"
      : "已完成执行";

  const lastEntryIdx = displayEntries.length - 1;

  return (
    <div className="min-w-0">
      {/* Desktop-style pill disclosure trigger */}
      <button
        type="button"
        onClick={() => {
          userToggledRef.current = true;
          setOpen((v) => !v);
        }}
        className={`inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-left text-[11.5px] transition active:scale-[0.99] ${
          isRunning
            ? "border-[var(--border-accent)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]"
            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] hover:border-[var(--border-accent)]"
        }`}
      >
        {isRunning ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-brand)]" />
        ) : summary.failedCount > 0 ? (
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-error)]" />
        ) : (
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-success)] shadow-[0_0_0_3px_var(--status-success-soft)]" />
        )}

        <span className="shrink-0 font-semibold text-[var(--text-primary)]">{statusLabel}</span>
        <span className="text-[var(--text-muted)]">·</span>
        <span className="min-w-0 truncate text-[var(--text-secondary)]">{summary.headline}</span>

        {elapsedLabel ? (
          <>
            <span className="h-3 w-px shrink-0 bg-[var(--border-hairline)]" />
            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
              {elapsedLabel}
            </span>
          </>
        ) : null}

        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
            open ? "rotate-90" : ""
          }`}
        />
      </button>

      {/* Tool viewed/saved images gallery strip */}
      <MobileToolImageGallery images={viewedImages} sessionId={effectiveSessionId} />

      {/* Keep delegation topology graphs visible directly in chat even when process pill is collapsed */}
      {!open && subagentGroups.length > 0 ? (
        <div className="mt-2 space-y-2">
          {subagentGroups.map((group) => (
            <MobileSubagentGroupCard
              key={group.id}
              tools={group.tools}
              onSelectSession={onSelectSession}
            />
          ))}
        </div>
      ) : null}

      {/* Desktop-style vertical timeline rail */}
      {open ? (
        <div className="ml-3 mt-2 border-l border-[var(--border-hairline)] pl-3.5">
          {displayEntries.map((entry, idx) => {
            if (entry.kind === "subagent_group") {
              return (
                <div key={entry.id} className="relative py-1">
                  <TimelineNodeDot tone="neutral" />
                  <MobileSubagentGroupCard
                    tools={entry.tools}
                    onSelectSession={onSelectSession}
                  />
                </div>
              );
            }
            if (entry.kind === "subagent_wait") {
              return (
                <div
                  key={entry.id}
                  className="relative flex items-center gap-1.5 py-1 text-[11.5px] text-[var(--text-muted)]"
                >
                  <TimelineNodeDot tone="neutral" running />
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-brand)]" />
                  <span>正在等待子智能体返回…</span>
                </div>
              );
            }
            if (entry.kind === "thinking") {
              return (
                <ThinkingTimelineStep
                  key={entry.id}
                  text={entry.text}
                  streaming={isRunning && idx === lastEntryIdx}
                />
              );
            }
            if (entry.kind === "tool") {
              return <ToolTimelineStep key={entry.id} entry={entry} />;
            }
            if (entry.kind === "permission") {
              const dec = String(entry.decision ?? "").toLowerCase();
              const decBadgeClass =
                dec.includes("deny") || dec.includes("reject")
                  ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                  : dec.includes("allow") || dec.includes("approve")
                    ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]";
              return (
                <div
                  key={entry.id}
                  className="relative flex items-center gap-1.5 py-1 text-[11.5px] text-[var(--text-secondary)]"
                >
                  <TimelineNodeDot tone="neutral" />
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                  <span className="shrink-0 text-[var(--text-muted)]">权限确认</span>
                  {entry.decision ? (
                    <span
                      className={`shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-medium ${decBadgeClass}`}
                    >
                      {entry.decision}
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate">{entry.title}</span>
                </div>
              );
            }
            return (
              <div
                key={entry.id}
                className="relative flex items-center gap-1.5 py-1 text-[11.5px] text-[var(--text-secondary)]"
              >
                <TimelineNodeDot tone="neutral" />
                <HelpCircle className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                <span className="shrink-0 text-[var(--text-muted)]">交互确认:</span>
                <span className="min-w-0 truncate">{entry.title}</span>
                {entry.answer ? (
                  <span className="max-w-[160px] shrink-0 truncate rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-primary)]">
                    {entry.answer}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
