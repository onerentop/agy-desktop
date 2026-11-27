import type { CustomSubagent, ModelOption, Session } from "@agy-desktop/shared";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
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

  const rawOutputText =
    !outObj && typeof tool.output === "string" ? tool.output.trim() || null : null;
  const parsedError =
    typeof outObj?.error === "string" && outObj.error.trim()
      ? outObj.error
      : status === "failed"
        ? rawOutputText
        : null;
  const parsedSummary =
    typeof outObj?.summary === "string" && outObj.summary.trim()
      ? outObj.summary
      : status !== "failed"
        ? rawOutputText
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
    summary: parsedSummary,
    error: parsedError,
  };
}

export function resolveEffectiveSubagentStatus(params: {
  toolStatus: LiveToolCall["status"];
  parsed: Pick<ParsedSubagentDelegation, "childSessionId" | "status" | "error">;
  childSession: Pick<Session, "workerStatus" | "archived"> | null;
  childRunning: boolean;
}): ParsedSubagentDelegation["status"] {
  const { toolStatus, parsed, childSession, childRunning } = params;
  if (childRunning) return "running";
  if (childSession?.workerStatus === "completed") return "completed";
  if (childSession?.workerStatus === "failed") return "failed";
  if (childSession?.workerStatus === "cancelled") return "cancelled";
  if (childSession && !childSession.archived && childSession.workerStatus === "running") {
    return "running";
  }
  if (
    parsed.status === "running" &&
    parsed.childSessionId &&
    toolStatus === "completed" &&
    (!childSession ||
      childSession.archived ||
      childSession.workerStatus === null ||
      childSession.workerStatus === "idle")
  ) {
    return parsed.error ? "failed" : "completed";
  }
  return parsed.status;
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

export function CompactSubagentCard({ tool }: { tool: LiveToolCall }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  const subagents = useAppStore((s) => s.subagents);
  const parsed = useMemo(() => parseSubagentDelegation(tool, subagents), [tool, subagents]);
  const childId = parsed.childSessionId;

  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const selectSession = useAppStore((s) => s.selectSession);

  const childSession: Session | null = useAppStore((s) => {
    if (!childId) return null;
    const direct = s.sessions.find((item) => item.id === childId);
    if (direct) return direct;
    for (const list of Object.values(s.workersByParent)) {
      const hit = list.find((w) => w.id === childId);
      if (hit) return hit;
    }
    return null;
  });

  const childRunning = useAppStore((s) => (childId ? s.runningSessions[childId] === true : false));
  const hasLiveText = useAppStore((s) =>
    childId ? Boolean(s.streamingTextBySession[childId]) : false,
  );
  const liveText = useAppStore((s) =>
    expanded && childId ? (s.streamingTextBySession[childId] ?? "") : "",
  );
  const liveLatestTool = useAppStore((s) => {
    if (!childId) return null;
    const list = s.streamingToolsBySession[childId];
    return list && list.length > 0 ? list[list.length - 1] : null;
  });

  const effectiveStatus = resolveEffectiveSubagentStatus({
    toolStatus: tool.status,
    parsed,
    childSession,
    childRunning,
  });

  const effectiveModelId = childSession?.modelId ?? parsed.modelId;
  const modelCatalog = models.length > 0 ? models : cachedModels;
  const effectiveModelName = effectiveModelId
    ? (modelCatalog.find((m) => m.id === effectiveModelId)?.name ?? effectiveModelId)
    : null;

  const effectiveSummary = childSession?.workerSummary ?? parsed.summary ?? parsed.error;
  const hasDetails = Boolean(parsed.task || effectiveSummary || hasLiveText || liveLatestTool);
  const headingName = parsed.subagentName ?? parsed.role ?? parsed.title;

  return (
    <div className="my-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-2 text-[11.5px] transition-colors hover:border-[var(--border-strong)]">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => hasDetails && setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-surface)] text-[var(--text-primary)]">
            <Bot className="h-3.5 w-3.5" />
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-[var(--text-primary)]">{headingName}</span>
              {parsed.subagentSlug && (
                <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                  Task({parsed.subagentSlug})
                </span>
              )}
              {effectiveModelName && (
                <span className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                  <Sparkles className="h-2.5 w-2.5 opacity-75" />
                  <span className="max-w-[120px] truncate">{effectiveModelName}</span>
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                  effectiveStatus === "running"
                    ? "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                    : effectiveStatus === "completed"
                      ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                      : effectiveStatus === "failed"
                        ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                        : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                }`}
              >
                {effectiveStatus === "running" ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                ) : effectiveStatus === "completed" ? (
                  <CheckCircle2 className="h-2.5 w-2.5" />
                ) : (
                  <XCircle className="h-2.5 w-2.5" />
                )}
                <span>
                  {effectiveStatus === "running"
                    ? t("subagentStatusRunning")
                    : effectiveStatus === "completed"
                      ? t("subagentStatusCompleted")
                      : effectiveStatus === "failed"
                        ? t("subagentStatusFailed")
                        : t("processCancelled")}
                </span>
              </span>
            </div>

            <div className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">
              {effectiveStatus === "running" && liveLatestTool
                ? `${liveLatestTool.title}`
                : effectiveStatus === "failed" && parsed.error
                  ? parsed.error
                  : parsed.title !== headingName
                    ? parsed.title
                    : parsed.task.replace(/\s+/g, " ").slice(0, 110)}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {parsed.childSessionId && (
            <button
              type="button"
              onClick={() => {
                if (parsed.childSessionId) void selectSession(parsed.childSessionId);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <span>{t("subagentOpenChild")}</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </button>
          )}
          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
        <div className="mt-2 space-y-1.5 border-t border-[var(--border-subtle)] pt-2 text-[11px]">
          {parsed.task && (
            <div className="selectable-content rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-secondary)]">
              <span className="mr-1.5 font-medium text-[var(--text-muted)]">
                {t("subagentTaskBriefLabel")}:
              </span>
              <span className="whitespace-pre-wrap">{parsed.task}</span>
            </div>
          )}
          {effectiveStatus === "running" && liveText && (
            <pre className="selectable-content max-h-36 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--text-primary)]">
              {liveText.slice(-1200)}
            </pre>
          )}
          {effectiveSummary && (
            <div className="selectable-content max-h-48 overflow-auto rounded-lg bg-[var(--bg-sidebar)] p-2 text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
              {effectiveSummary}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const EMPTY_SESSIONS: Session[] = [];

function ActiveSubagentsStripInner({
  workers,
  maxWidth,
  onSelectWorker,
}: {
  workers: Session[];
  maxWidth: number;
  onSelectWorker: (sessionId: string) => void;
}) {
  const { t } = useTranslation();
  const runningWorkerKey = useAppStore((s) => {
    let key = "";
    for (const w of workers) {
      if (s.runningSessions[w.id] === true || w.workerStatus === "running") {
        key += `${w.id}\0`;
      }
    }
    return key;
  });
  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);
  const modelCatalog = models.length > 0 ? models : cachedModels;

  const runningWorkers = useMemo(() => {
    if (!runningWorkerKey) return EMPTY_SESSIONS;
    const runningSet = new Set(runningWorkerKey.split("\0").filter(Boolean));
    return workers.filter((w) => runningSet.has(w.id));
  }, [workers, runningWorkerKey]);

  if (runningWorkers.length === 0) return null;

  return (
    <div
      style={{ maxWidth }}
      className="mx-auto mb-2 flex w-full flex-wrap items-center gap-1.5 rounded-xl border border-[var(--status-running)]/30 bg-[var(--ds-tile)] px-3 py-1.5 text-xs"
    >
      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--status-running)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{t("subagentActiveBanner", { count: runningWorkers.length })}</span>
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {runningWorkers.map((w) => {
          const modelLabel = w.modelId
            ? (modelCatalog.find((m) => m.id === w.modelId)?.name ?? w.modelId)
            : null;
          return (
            <button
              key={w.id}
              type="button"
              onClick={() => onSelectWorker(w.id)}
              className="inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <Bot className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
              <span className="truncate font-medium">{w.workerRole || w.title}</span>
              {modelLabel && (
                <span className="truncate text-[10px] text-[var(--text-muted)]">
                  · {modelLabel}
                </span>
              )}
              <ExternalLink className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ActiveSubagentsStrip({
  workers,
  maxWidth,
  onSelectWorker,
}: {
  workers: Session[];
  maxWidth: number;
  onSelectWorker: (sessionId: string) => void;
}) {
  if (workers.length === 0) return null;
  return (
    <ActiveSubagentsStripInner
      workers={workers}
      maxWidth={maxWidth}
      onSelectWorker={onSelectWorker}
    />
  );
}
