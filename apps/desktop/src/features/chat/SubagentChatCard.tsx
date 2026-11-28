import type {
  CustomSubagent,
  ModelOption,
  Session,
  WorkerMetricsSummary,
  WorkerStepPreview,
} from "@agy-desktop/shared";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Layers,
  Loader2,
  PanelRight,
  Square,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  formatCompactTokens,
  formatDurationCompact,
  mergeTimeIntervalsMs,
} from "../../lib/contextUsageMetrics.ts";
import { type LiveToolCall, useAppStore } from "../../stores/appStore.ts";

export interface ParsedSubagentDelegation {
  taskId: string | null;
  childSessionId: string | null;
  subagentSlug: string | null;
  subagentName: string | null;
  subagentTools: string[];
  modelId: string | null;
  role: string | null;
  title: string;
  task: string;
  status: "running" | "completed" | "failed" | "cancelled";
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  summary: string | null;
  error: string | null;
}

export function isSubagentDelegationTool(tool: LiveToolCall): boolean {
  const title = tool.title.toLowerCase();
  if (title.includes("delegate_task")) return true;
  const rawIn = tool.rawInput;
  if (
    rawIn &&
    typeof rawIn.task === "string" &&
    (typeof rawIn.subagent === "string" ||
      typeof rawIn.isolation === "string" ||
      typeof rawIn.role === "string")
  ) {
    return true;
  }
  return false;
}

function tryParseJsonObject(raw?: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseSubagentDelegation(
  tool: LiveToolCall,
  subagents: CustomSubagent[],
): ParsedSubagentDelegation {
  const rawIn = tool.rawInput ?? {};
  const outObj = tryParseJsonObject(tool.output);
  const plainOutput = !outObj && typeof tool.output === "string" ? tool.output.trim() : "";

  const rawSlug =
    (typeof outObj?.subagentSlug === "string" && outObj.subagentSlug) ||
    (typeof rawIn.subagent === "string" && rawIn.subagent) ||
    null;
  const normalizedSlug = rawSlug ? rawSlug.trim().toLowerCase() : null;

  const matchedSub = normalizedSlug
    ? (subagents.find((s) => s.slug.toLowerCase() === normalizedSlug) ?? null)
    : null;

  const subagentName =
    (typeof outObj?.subagentName === "string" && outObj.subagentName) || matchedSub?.name || null;

  const subagentTools = Array.isArray(outObj?.subagentTools)
    ? outObj.subagentTools.filter((x): x is string => typeof x === "string")
    : (matchedSub?.tools ?? []);

  const role =
    (typeof outObj?.role === "string" && outObj.role) ||
    (typeof rawIn.role === "string" && rawIn.role) ||
    null;

  const task = typeof rawIn.task === "string" ? rawIn.task : "";
  const title =
    (typeof outObj?.title === "string" && outObj.title) ||
    (typeof rawIn.title === "string" && rawIn.title) ||
    subagentName ||
    role ||
    "Subagent Task";

  const modelId =
    (typeof outObj?.modelId === "string" && outObj.modelId) ||
    (typeof rawIn.modelId === "string" && rawIn.modelId) ||
    matchedSub?.model ||
    null;

  const outStatus = typeof outObj?.status === "string" ? outObj.status : null;
  let status: "running" | "completed" | "failed" | "cancelled" = "running";
  if (tool.status === "failed" || outStatus === "failed") {
    status = "failed";
  } else if (outStatus === "cancelled") {
    status = "cancelled";
  } else if (outStatus === "completed") {
    status = "completed";
  } else if (
    outStatus === "running" ||
    tool.status === "in_progress" ||
    tool.status === "pending"
  ) {
    status = "running";
  } else if (tool.status === "completed") {
    status = "completed";
  }

  const parsedSummary = typeof outObj?.summary === "string" ? outObj.summary : null;
  const parsedError = typeof outObj?.error === "string" ? outObj.error : null;
  const startedAt = typeof outObj?.startedAt === "number" ? outObj.startedAt : null;
  const finishedAt = typeof outObj?.finishedAt === "number" ? outObj.finishedAt : null;
  const durationMs =
    typeof outObj?.durationMs === "number"
      ? outObj.durationMs
      : startedAt && finishedAt && finishedAt > startedAt
        ? finishedAt - startedAt
        : null;

  return {
    taskId: typeof outObj?.taskId === "string" ? outObj.taskId : null,
    childSessionId: typeof outObj?.childSessionId === "string" ? outObj.childSessionId : null,
    subagentSlug: normalizedSlug,
    subagentName,
    subagentTools,
    modelId,
    role,
    title,
    task,
    status,
    startedAt,
    finishedAt,
    durationMs,
    summary: parsedSummary ?? (status !== "failed" && plainOutput ? plainOutput : null),
    error: parsedError ?? (status === "failed" && plainOutput ? plainOutput : null),
  };
}

export function resolveEffectiveSubagentStatus(params: {
  toolStatus: LiveToolCall["status"];
  parsed: Pick<ParsedSubagentDelegation, "childSessionId" | "status" | "error">;
  childSession: Pick<Session, "workerStatus" | "archived"> | null;
  childRunning: boolean;
}): "running" | "completed" | "failed" | "cancelled" {
  const { toolStatus, parsed, childSession, childRunning } = params;
  if (childRunning) return "running";
  if (childSession?.workerStatus === "completed") return "completed";
  if (childSession?.workerStatus === "failed") return "failed";
  if (childSession?.workerStatus === "cancelled") return "cancelled";
  if (childSession?.workerStatus === "running") {
    if (childSession.archived) {
      return parsed.error ? "failed" : "completed";
    }
    return "running";
  }
  if (
    parsed.status === "running" &&
    parsed.childSessionId &&
    toolStatus === "completed" &&
    (!childSession ||
      childSession.archived ||
      childSession.workerStatus === "idle" ||
      childSession.workerStatus == null)
  ) {
    return parsed.error ? "failed" : "completed";
  }
  return parsed.status;
}

export function parseDelegatedWakeupMessage(text: string): {
  count: number;
  titles: string[];
  rawText: string;
} | null {
  const trimmed = text.trim();
  const headerMatch = /^\[DELEGATED TASKS SETTLED\s*[—-]\s*(\d+)\s+completed\]/i.exec(trimmed);
  if (!headerMatch) return null;
  const count = Number.parseInt(headerMatch[1] ?? "1", 10) || 1;
  const titles: string[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const m = /^###\s+(.+?)\s+[—-]\s+status:/i.exec(line.trim());
    if (m?.[1]) titles.push(m[1].trim());
  }
  return { count, titles, rawText: trimmed };
}

export function DelegatedWakeupBar({ text }: { text: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const parsed = useMemo(() => parseDelegatedWakeupMessage(text), [text]);
  if (!parsed) return null;

  return (
    <div className="my-1 select-none">
      <div className="flex items-center gap-2">
        <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex max-w-[85%] items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
          <span className="shrink-0 font-medium text-[var(--text-secondary)]">
            {t("subagentWakeupSummary", { count: parsed.count })}
          </span>
          {parsed.titles.length > 0 && (
            <span className="hidden max-w-[240px] truncate text-[10.5px] text-[var(--text-muted)] sm:inline">
              · {parsed.titles.join(" / ")}
            </span>
          )}
          {open ? (
            <ChevronDown className="h-3 w-3 shrink-0" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0" />
          )}
        </button>
        <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
      </div>
      {open && (
        <pre className="selectable-content mt-1.5 max-h-60 w-full overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
          {parsed.rawText}
        </pre>
      )}
    </div>
  );
}

export function extractInlineSubagentMention(
  text: string,
  subagents: CustomSubagent[],
  models: ModelOption[],
): {
  slug: string;
  name: string;
  modelName: string | null;
  cleanedText: string;
} | null {
  let rawSlug: string | null = null;
  let cleanedText = text;
  const atMatch = /(?:^|\s)@agent:([a-zA-Z0-9_-]+)/i.exec(text);
  if (atMatch?.[1]) {
    rawSlug = atMatch[1].toLowerCase();
    const escaped = atMatch[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cleanedText = text.replace(new RegExp(`@agent:${escaped}(?![a-zA-Z0-9_-])`, "i"), "").trim();
  } else {
    const taskMatch = /(?:^|\s)Task\(([a-zA-Z0-9_-]+)\)/i.exec(text);
    if (taskMatch?.[1]) {
      rawSlug = taskMatch[1].toLowerCase();
      const escaped = taskMatch[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      cleanedText = text.replace(new RegExp(`Task\\(${escaped}\\)`, "i"), "").trim();
    }
  }
  if (!rawSlug) return null;

  const scopeRank = (scope?: CustomSubagent["scope"]) =>
    scope === "project" ? 3 : scope === "global" ? 2 : 1;
  const matched = subagents
    .filter((s) => s.slug.toLowerCase() === rawSlug)
    .sort((a, b) => scopeRank(b.scope) - scopeRank(a.scope))[0];

  const modelId = matched?.model ?? null;
  const modelName = modelId ? (models.find((m) => m.id === modelId)?.name ?? modelId) : null;

  return {
    slug: rawSlug,
    name: matched?.name ?? rawSlug,
    modelName,
    cleanedText,
  };
}

const EMPTY_LIVE_TOOLS: LiveToolCall[] = [];

function resolveChildSessionFromState(
  parsed: ParsedSubagentDelegation,
  sessions: Session[],
  workersByParent: Record<string, Session[]>,
  activeSessionId: string | null,
  runningSessions: Record<string, boolean>,
): Session | null {
  if (parsed.childSessionId) {
    const direct = sessions.find((item) => item.id === parsed.childSessionId);
    if (direct) return direct;
    for (const list of Object.values(workersByParent)) {
      const hit = list.find((w) => w.id === parsed.childSessionId);
      if (hit) return hit;
    }
    return null;
  }
  const candidates = activeSessionId ? workersByParent[activeSessionId] : undefined;
  if (!candidates || candidates.length === 0) return null;
  const normTask = parsed.task.trim();
  const normTitle = parsed.title.trim();
  if (normTask) {
    const byTask = candidates.find((w) => (w.workerTask ?? "").trim() === normTask);
    if (byTask) return byTask;
  }
  if (normTitle) {
    const byTitle = candidates.find(
      (w) =>
        (w.workerStatus === "running" || runningSessions[w.id] === true) &&
        w.title.trim() === normTitle,
    );
    if (byTitle) return byTitle;
  }
  return null;
}

export function CompactSubagentCard({
  tool,
  embedded = false,
}: {
  tool: LiveToolCall;
  embedded?: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const stepsScrollRef = useRef<HTMLDivElement | null>(null);
  const stepsPinnedRef = useRef(true);

  const subagents = useAppStore((s) => s.subagents);
  const parsed = useMemo(() => parseSubagentDelegation(tool, subagents), [tool, subagents]);

  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const selectSession = useAppStore((s) => s.selectSession);
  const inspectWorkerInPanel = useAppStore((s) => s.inspectWorkerInPanel);

  const childSession: Session | null = useAppStore((s) =>
    resolveChildSessionFromState(
      parsed,
      s.sessions,
      s.workersByParent,
      s.activeSessionId,
      s.runningSessions,
    ),
  );
  const childId = parsed.childSessionId ?? childSession?.id ?? null;

  const workerMetric: WorkerMetricsSummary | null = useAppStore((s) => {
    if (!childId) return null;
    for (const list of Object.values(s.workerMetricsByParent)) {
      const hit = list.find((m) => m.sessionId === childId);
      if (hit) return hit;
    }
    return null;
  });

  const childRunning = useAppStore((s) => (childId ? s.runningSessions[childId] === true : false));
  const childStartedAt = useAppStore((s) =>
    childId ? (s.turnStartedAtBySession[childId] ?? null) : null,
  );
  const childPendingApprovalCount = useAppStore((s) => {
    if (!childId) return 0;
    return (
      (s.pendingPermissionsBySession[childId]?.length ?? 0) +
      (s.pendingAsksBySession[childId]?.length ?? 0)
    );
  });
  const hasLiveText = useAppStore((s) =>
    childId ? Boolean(s.streamingTextBySession[childId]) : false,
  );
  const liveText = useAppStore((s) =>
    expanded && childId ? (s.streamingTextBySession[childId] ?? "") : "",
  );
  const childLiveTools = useAppStore((s) =>
    childId ? (s.streamingToolsBySession[childId] ?? EMPTY_LIVE_TOOLS) : EMPTY_LIVE_TOOLS,
  );

  const effectiveStatus = resolveEffectiveSubagentStatus({
    toolStatus: tool.status,
    parsed,
    childSession,
    childRunning,
  });

  useEffect(() => {
    if (effectiveStatus !== "running") return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [effectiveStatus]);

  const effectiveStartAt =
    childStartedAt ??
    workerMetric?.activeTurnStartedAt ??
    workerMetric?.startedAt ??
    parsed.startedAt ??
    childSession?.createdAt ??
    null;
  const effectiveDurationMs =
    effectiveStatus === "running"
      ? effectiveStartAt
        ? Math.max(0, nowMs - effectiveStartAt)
        : 0
      : (workerMetric?.durationMs ?? parsed.durationMs ?? 0);

  const stepItems: WorkerStepPreview[] = useMemo(() => {
    const persisted = workerMetric?.recentSteps ?? [];
    if (childLiveTools.length === 0) return persisted;
    if (persisted.length === 0) {
      return childLiveTools.map((lt) => ({
        toolCallId: lt.toolCallId,
        title: lt.title,
        kind: lt.kind,
        status: lt.status,
      }));
    }
    const merged = [...persisted];
    const indexById = new Map<string, number>();
    for (let i = 0; i < merged.length; i += 1) {
      const item = merged[i];
      if (item) indexById.set(item.toolCallId, i);
    }
    for (const lt of childLiveTools) {
      const nextItem: WorkerStepPreview = {
        toolCallId: lt.toolCallId,
        title: lt.title,
        kind: lt.kind,
        status: lt.status,
      };
      const existingIdx = indexById.get(lt.toolCallId);
      if (existingIdx !== undefined) {
        merged[existingIdx] = nextItem;
      } else {
        indexById.set(lt.toolCallId, merged.length);
        merged.push(nextItem);
      }
    }
    return merged;
  }, [childLiveTools, workerMetric]);

  const stepItemsLength = stepItems.length;
  useEffect(() => {
    if (expanded && effectiveStatus === "running") {
      stepsPinnedRef.current = true;
    }
  }, [expanded, effectiveStatus]);

  useEffect(() => {
    if (!expanded || effectiveStatus !== "running" || !stepsPinnedRef.current) return;
    if (stepItemsLength === 0) return;
    const raf = window.requestAnimationFrame(() => {
      const el = stepsScrollRef.current;
      if (el && stepsPinnedRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [expanded, effectiveStatus, stepItemsLength]);

  const stepCount = Math.max(stepItems.length, childLiveTools.length, workerMetric?.stepCount ?? 0);
  const liveLatestTool =
    childLiveTools.length > 0 ? childLiveTools[childLiveTools.length - 1] : null;
  const totalTokens = workerMetric?.totalTokens ?? 0;

  const effectiveModelId = childSession?.modelId ?? workerMetric?.modelId ?? parsed.modelId;
  const modelCatalog = models.length > 0 ? models : cachedModels;
  const effectiveModelName = effectiveModelId
    ? (modelCatalog.find((m) => m.id === effectiveModelId)?.name ?? effectiveModelId)
    : null;

  const effectiveSummary = childSession?.workerSummary ?? parsed.summary ?? parsed.error;
  const hasDetails = Boolean(
    parsed.task || effectiveSummary || hasLiveText || stepItems.length > 0,
  );
  const roleLabel = parsed.subagentName ?? parsed.subagentSlug ?? parsed.role ?? "Worker";
  const primaryTitle =
    effectiveStatus === "running" && liveLatestTool
      ? liveLatestTool.title.replace(/\s+/g, " ")
      : effectiveStatus === "failed" && parsed.error
        ? parsed.error.replace(/\s+/g, " ").slice(0, 120)
        : parsed.title !== roleLabel
          ? parsed.title
          : parsed.task.replace(/\s+/g, " ").slice(0, 100);

  const handleStopChild = async () => {
    if (!childId || stopping) return;
    setStopping(true);
    try {
      await window.agyDesktop.orchestrator.stopWorker(childId);
    } catch {
      await window.agyDesktop.agent.cancelTurn(childId).catch(() => {});
    } finally {
      setStopping(false);
    }
  };

  const containerCls = embedded
    ? `group/row px-2.5 py-1.5 text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]/45 ${
        childPendingApprovalCount > 0 ? "bg-[var(--status-warning)]/6" : ""
      }`
    : `group/row my-1 rounded-xl border bg-[var(--ds-tile)]/85 px-2.5 py-1.5 text-[11.5px] transition-colors ${
        childPendingApprovalCount > 0
          ? "border-[var(--status-warning)]/60"
          : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
      }`;

  return (
    <div className={containerCls}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => hasDetails && setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {/* Minimalist Status Indicator */}
          {effectiveStatus === "running" ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
          ) : effectiveStatus === "completed" ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
          ) : effectiveStatus === "failed" ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
          ) : (
            <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          )}

          <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[var(--text-primary)]">
            {roleLabel}
          </span>

          <span
            className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text-secondary)]"
            title={primaryTitle}
          >
            {primaryTitle}
          </span>

          {childPendingApprovalCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-warning)]/20 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[var(--status-warning)]">
              <AlertCircle className="h-2.5 w-2.5" />
              <span>{t("subagentNeedsApproval")}</span>
            </span>
          )}
        </button>

        {/* Compact Telemetry + Subtle Hover Actions */}
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] whitespace-nowrap text-[var(--text-muted)] tabular-nums">
          {effectiveModelName && (
            <span
              className="hidden max-w-[100px] truncate font-sans text-[10px] opacity-80 md:inline"
              title={effectiveModelName}
            >
              {effectiveModelName}
            </span>
          )}
          {stepCount > 0 && <span>{t("subagentStepCount", { count: stepCount })}</span>}
          {effectiveDurationMs > 0 && <span>{formatDurationCompact(effectiveDurationMs)}</span>}
          {totalTokens > 0 && <span>{formatCompactTokens(totalTokens)}</span>}

          {effectiveStatus === "running" && childId && (
            <button
              type="button"
              disabled={stopping}
              title={t("stop")}
              onClick={() => void handleStopChild()}
              className="rounded p-1 text-[var(--status-error)] hover:bg-[var(--status-error)]/15 disabled:opacity-40"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
            </button>
          )}

          {childId && childPendingApprovalCount > 0 ? (
            <button
              type="button"
              onClick={() => void selectSession(childId)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--status-warning)]/60 bg-[var(--status-warning)]/15 px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-[var(--status-warning)] hover:bg-[var(--status-warning)]/25"
            >
              <span>{t("subagentHandleApproval")}</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </button>
          ) : (
            childId && (
              <div className="flex items-center gap-0.5 opacity-60 transition-opacity group-hover/row:opacity-100">
                <button
                  type="button"
                  title={t("subagentInspectInPanel")}
                  onClick={() => inspectWorkerInPanel(childId)}
                  className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <PanelRight className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={t("subagentOpenChild")}
                  onClick={() => void selectSession(childId)}
                  className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            )
          )}

          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {expanded && hasDetails && (
        <div className="mt-1.5 space-y-1.5 border-t border-[var(--border-subtle)]/70 pt-1.5 text-[11px]">
          {stepItems.length > 0 && (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
              <div className="mb-1 flex items-center justify-between text-[10.5px] font-medium text-[var(--text-muted)]">
                <span>{t("subagentStepsHeader", { count: stepCount })}</span>
                {effectiveDurationMs > 0 && (
                  <span className="font-mono">{formatDurationCompact(effectiveDurationMs)}</span>
                )}
              </div>
              <div
                ref={stepsScrollRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  stepsPinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
                }}
                className="max-h-36 space-y-0.5 overflow-y-auto"
              >
                {stepItems.map((st) => (
                  <div
                    key={st.toolCallId}
                    className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--text-secondary)]"
                  >
                    {st.status === "completed" ? (
                      <CheckCircle2 className="h-2.5 w-2.5 shrink-0 text-[var(--status-success)]" />
                    ) : st.status === "failed" ? (
                      <XCircle className="h-2.5 w-2.5 shrink-0 text-[var(--status-error)]" />
                    ) : (
                      <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin text-[var(--status-running)]" />
                    )}
                    <span className="truncate">{st.title.replace(/\s+/g, " ")}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {effectiveStatus === "running" && liveText && (
            <pre className="selectable-content max-h-32 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--text-primary)]">
              {liveText.slice(-1200)}
            </pre>
          )}
          {effectiveSummary && (
            <div className="selectable-content max-h-44 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-2 text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
              {effectiveSummary}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Clean grouped container for 2+ parallel `delegate_task` calls in the same turn.
 * Displays a single concise aggregate header (status counts, merged wall time, total steps/tokens)
 * with compact single-line rows underneath.
 */
export function SubagentGroupCard({ tools }: { tools: LiveToolCall[] }) {
  const { t } = useTranslation();
  const subagents = useAppStore((s) => s.subagents);
  const sessions = useAppStore((s) => s.sessions);
  const workersByParent = useAppStore((s) => s.workersByParent);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const workerMetricsByParent = useAppStore((s) => s.workerMetricsByParent);
  const streamingToolsBySession = useAppStore((s) => s.streamingToolsBySession);
  const turnStartedAtBySession = useAppStore((s) => s.turnStartedAtBySession);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [open, setOpen] = useState(true);

  const stats = useMemo(() => {
    const metricById = new Map<string, WorkerMetricsSummary>();
    for (const list of Object.values(workerMetricsByParent)) {
      for (const m of list) metricById.set(m.sessionId, m);
    }

    let runningCount = 0;
    let completedCount = 0;
    let failedCount = 0;
    let cancelledCount = 0;
    let totalSteps = 0;
    let totalTokens = 0;
    const intervals: Array<[number, number]> = [];
    let fallbackDurationMs = 0;

    for (const tool of tools) {
      const parsed = parseSubagentDelegation(tool, subagents);
      const childSession = resolveChildSessionFromState(
        parsed,
        sessions,
        workersByParent,
        activeSessionId,
        runningSessions,
      );
      const childId = parsed.childSessionId ?? childSession?.id ?? null;
      const childRunning = childId ? runningSessions[childId] === true : false;
      const status = resolveEffectiveSubagentStatus({
        toolStatus: tool.status,
        parsed,
        childSession,
        childRunning,
      });

      if (status === "running") runningCount += 1;
      else if (status === "completed") completedCount += 1;
      else if (status === "failed") failedCount += 1;
      else if (status === "cancelled") cancelledCount += 1;

      const metric = childId ? metricById.get(childId) : undefined;
      const liveSteps = childId ? (streamingToolsBySession[childId]?.length ?? 0) : 0;
      totalSteps += Math.max(liveSteps, metric?.stepCount ?? 0);
      totalTokens += metric?.totalTokens ?? 0;

      const start =
        (childId ? turnStartedAtBySession[childId] : undefined) ??
        metric?.activeTurnStartedAt ??
        metric?.startedAt ??
        parsed.startedAt ??
        childSession?.createdAt ??
        null;
      const end =
        status === "running"
          ? nowMs
          : (parsed.finishedAt ??
            (start && metric?.durationMs ? start + metric.durationMs : null) ??
            (start && parsed.durationMs ? start + parsed.durationMs : null));
      if (start && end && end > start) {
        intervals.push([start, end]);
      } else {
        fallbackDurationMs = Math.max(
          fallbackDurationMs,
          metric?.durationMs ?? parsed.durationMs ?? 0,
        );
      }
    }

    const wallDurationMs =
      intervals.length > 0 ? mergeTimeIntervalsMs(intervals) : fallbackDurationMs;

    return {
      total: tools.length,
      runningCount,
      completedCount,
      failedCount,
      cancelledCount,
      totalSteps,
      totalTokens,
      wallDurationMs,
    };
  }, [
    tools,
    subagents,
    sessions,
    workersByParent,
    activeSessionId,
    runningSessions,
    workerMetricsByParent,
    streamingToolsBySession,
    turnStartedAtBySession,
    nowMs,
  ]);

  useEffect(() => {
    if (stats.runningCount === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [stats.runningCount]);

  if (tools.length === 0) return null;

  const isMulti = tools.length > 1;
  const allCancelled =
    stats.runningCount === 0 &&
    stats.failedCount === 0 &&
    stats.completedCount === 0 &&
    stats.cancelledCount > 0;
  const headerText =
    stats.runningCount > 0
      ? t("subagentGroupRunning", { running: stats.runningCount, total: stats.total })
      : stats.failedCount > 0
        ? t("subagentGroupFailed", { failed: stats.failedCount, total: stats.total })
        : allCancelled
          ? `${t("processCancelled")} (${stats.cancelledCount}/${stats.total})`
          : t("subagentGroupCompleted", { completed: stats.completedCount, total: stats.total });

  return (
    <div className="my-1 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)]/75">
      {isMulti && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 bg-[var(--bg-surface)]/55 px-2.5 py-1.5 text-left text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]/50"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {stats.runningCount > 0 ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-running)]" />
            ) : stats.failedCount > 0 ? (
              <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
            ) : allCancelled ? (
              <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
            )}
            <span className="truncate font-medium text-[var(--text-primary)]">{headerText}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] whitespace-nowrap text-[var(--text-muted)] tabular-nums">
            {stats.totalSteps > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Layers className="h-2.5 w-2.5 opacity-70" />
                {t("subagentStepCount", { count: stats.totalSteps })}
              </span>
            )}
            {stats.wallDurationMs > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Clock className="h-2.5 w-2.5 opacity-70" />
                {formatDurationCompact(stats.wallDurationMs)}
              </span>
            )}
            {stats.totalTokens > 0 && <span>{formatCompactTokens(stats.totalTokens)} tok</span>}
            {open ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </div>
        </button>
      )}

      {(!isMulti || open) && (
        <div
          className={`divide-y divide-[var(--border-subtle)]/60 ${
            isMulti ? "border-t border-[var(--border-subtle)]/70" : ""
          }`}
        >
          {tools.map((tool) => (
            <CompactSubagentCard key={tool.toolCallId} tool={tool} embedded />
          ))}
        </div>
      )}
    </div>
  );
}

const EMPTY_WORKER_METRICS: WorkerMetricsSummary[] = [];

function ActiveSubagentsStripInner({
  parentSessionId,
  workers,
  maxWidth,
  onSelectWorker,
}: {
  parentSessionId: string;
  workers: Session[];
  maxWidth: number;
  onSelectWorker: (sessionId: string) => void;
}) {
  const { t } = useTranslation();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const inspectWorkerInPanel = useAppStore((s) => s.inspectWorkerInPanel);
  const workerMetrics =
    useAppStore((s) => s.workerMetricsByParent[parentSessionId]) ?? EMPTY_WORKER_METRICS;
  const turnStartedAtBySession = useAppStore((s) => s.turnStartedAtBySession);
  const streamingToolsBySession = useAppStore((s) => s.streamingToolsBySession);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);

  const runningWorkerIdsKey = useAppStore((s) => {
    let key = "";
    for (const w of workers) {
      if (s.runningSessions[w.id] === true || w.workerStatus === "running") {
        key += key ? `,${w.id}` : w.id;
      }
    }
    return key;
  });

  const runningWorkers = useMemo(() => {
    if (!runningWorkerIdsKey) return [];
    const activeIds = new Set(runningWorkerIdsKey.split(","));
    return workers.filter((w) => activeIds.has(w.id));
  }, [workers, runningWorkerIdsKey]);

  useEffect(() => {
    if (runningWorkers.length === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [runningWorkers.length]);

  if (runningWorkers.length === 0) return null;

  const modelCatalog = models.length > 0 ? models : cachedModels;
  const metricById = new Map(workerMetrics.map((m) => [m.sessionId, m]));

  let totalRunningSteps = 0;
  const intervals: Array<[number, number]> = [];
  for (const w of runningWorkers) {
    const m = metricById.get(w.id);
    const liveCount = streamingToolsBySession[w.id]?.length ?? 0;
    totalRunningSteps += Math.max(liveCount, m?.stepCount ?? 0);
    const start =
      turnStartedAtBySession[w.id] ?? m?.activeTurnStartedAt ?? m?.startedAt ?? w.createdAt;
    if (start && nowMs > start) intervals.push([start, nowMs]);
  }
  const activeWallMs = mergeTimeIntervalsMs(intervals);

  return (
    <div
      style={{ maxWidth }}
      className="mx-auto mb-2 flex w-full flex-wrap items-center gap-1.5 rounded-xl border border-[var(--status-running)]/30 bg-[var(--ds-tile)] px-3 py-1.5 text-xs"
    >
      <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap text-[var(--status-running)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{t("subagentActiveBanner", { count: runningWorkers.length })}</span>
        {totalRunningSteps > 0 && (
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
            · {t("subagentStepCount", { count: totalRunningSteps })}
          </span>
        )}
        {activeWallMs > 0 && (
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            · {formatDurationCompact(activeWallMs)}
          </span>
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {runningWorkers.map((w) => {
          const modelLabel = w.modelId
            ? (modelCatalog.find((m) => m.id === w.modelId)?.name ?? w.modelId)
            : null;
          const m = metricById.get(w.id);
          const steps = Math.max(streamingToolsBySession[w.id]?.length ?? 0, m?.stepCount ?? 0);
          const start =
            turnStartedAtBySession[w.id] ?? m?.activeTurnStartedAt ?? m?.startedAt ?? w.createdAt;
          const durMs = start ? Math.max(0, nowMs - start) : 0;
          const needsApproval =
            (pendingPermissionsBySession[w.id]?.length ?? 0) +
              (pendingAsksBySession[w.id]?.length ?? 0) >
            0;

          return (
            <div
              key={w.id}
              className={`inline-flex max-w-[300px] items-center gap-1 rounded-lg border bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] ${
                needsApproval
                  ? "border-[var(--status-warning)]/60"
                  : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
              }`}
            >
              <button
                type="button"
                onClick={() => (needsApproval ? onSelectWorker(w.id) : inspectWorkerInPanel(w.id))}
                className="flex min-w-0 items-center gap-1.5"
              >
                <Bot className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate font-medium">{w.workerRole || w.title}</span>
                {steps > 0 && (
                  <span className="shrink-0 font-mono text-[10px] text-[var(--text-secondary)]">
                    {t("subagentStepCount", { count: steps })}
                  </span>
                )}
                {durMs > 0 && (
                  <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                    {formatDurationCompact(durMs)}
                  </span>
                )}
                {needsApproval ? (
                  <AlertCircle className="h-3 w-3 shrink-0 text-[var(--status-warning)]" />
                ) : (
                  modelLabel && (
                    <span className="hidden truncate text-[10px] text-[var(--text-muted)] sm:inline">
                      · {modelLabel}
                    </span>
                  )
                )}
              </button>
              <button
                type="button"
                title={t("stop")}
                onClick={() => {
                  void window.agyDesktop.orchestrator.stopWorker(w.id).catch(() => {});
                }}
                className="ml-0.5 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--status-error)]/15 hover:text-[var(--status-error)]"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ActiveSubagentsStrip({
  parentSessionId,
  workers,
  maxWidth,
  onSelectWorker,
}: {
  parentSessionId: string;
  workers: Session[];
  maxWidth: number;
  onSelectWorker: (sessionId: string) => void;
}) {
  if (workers.length === 0) return null;
  return (
    <ActiveSubagentsStripInner
      parentSessionId={parentSessionId}
      workers={workers}
      maxWidth={maxWidth}
      onSelectWorker={onSelectWorker}
    />
  );
}
