import type { CustomSubagent, ModelOption, Session } from "@agy-desktop/shared";
import type { LiveToolCall } from "../../../stores/appStore.ts";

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
  if (rawIn && Array.isArray(rawIn.tasks) && rawIn.tasks.length > 0) {
    return true;
  }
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

/**
 * Expands batched `delegate_task({ tasks: [...] })` tool calls into per-subagent virtual
 * `LiveToolCall` items so both in-flight and settled parallel batches render as multi-branch
 * topology graphs and individual inspectable worker rows without losing single-task compatibility.
 */
export function expandDelegationTools(tools: LiveToolCall[]): LiveToolCall[] {
  const expanded: LiveToolCall[] = [];
  for (const tool of tools) {
    const rawIn = tool.rawInput ?? {};
    const inputTasks = Array.isArray(rawIn.tasks)
      ? rawIn.tasks.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object" && !Array.isArray(item),
        )
      : [];
    const outObj = tryParseJsonObject(tool.output);
    const outResults =
      outObj?.batch === true && Array.isArray(outObj.results)
        ? outObj.results.filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object" && !Array.isArray(item),
          )
        : [];

    const count = Math.max(inputTasks.length, outResults.length);
    if (count === 0) {
      expanded.push(tool);
      continue;
    }

    const inheritedInput: Record<string, unknown> = {};
    if (typeof rawIn.permissionMode === "string")
      inheritedInput.permissionMode = rawIn.permissionMode;
    if (typeof rawIn.isolation === "string") inheritedInput.isolation = rawIn.isolation;
    if (typeof rawIn.mode === "string") inheritedInput.mode = rawIn.mode;

    for (let i = 0; i < count; i += 1) {
      const itemIn = inputTasks[i] ?? {};
      const itemOut = outResults[i] ?? null;
      const itemOutStatus = typeof itemOut?.status === "string" ? itemOut.status : null;
      let itemStatus: LiveToolCall["status"] = tool.status;
      if (itemOutStatus === "failed") {
        itemStatus = "failed";
      } else if (itemOutStatus === "completed" || itemOutStatus === "cancelled") {
        itemStatus = "completed";
      } else if (itemOutStatus === "running") {
        itemStatus = "in_progress";
      }

      const itemTitle =
        (typeof itemOut?.title === "string" && itemOut.title) ||
        (typeof itemIn.title === "string" && itemIn.title) ||
        tool.title;

      expanded.push({
        ...tool,
        toolCallId: `${tool.toolCallId}#${i}`,
        title: itemTitle,
        status: itemStatus,
        rawInput: {
          ...inheritedInput,
          ...itemIn,
        },
        output: itemOut ? JSON.stringify(itemOut) : undefined,
      });
    }
  }
  return expanded;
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

export function resolveChildSessionFromState(
  parsed: ParsedSubagentDelegation,
  sessions: Session[],
  workersByParent: Record<string, Session[]>,
  activeSessionId: string | null,
  runningSessions: Record<string, boolean>,
  excludedIds?: ReadonlySet<string>,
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
  const available = excludedIds ? candidates.filter((w) => !excludedIds.has(w.id)) : candidates;
  if (available.length === 0) return null;

  const normTask = parsed.task.trim();
  const normTitle = parsed.title.trim();
  const normRole = (parsed.role ?? parsed.subagentName ?? "").trim();

  if (normTask) {
    const byTaskRunning = available.find(
      (w) =>
        (w.workerStatus === "running" || runningSessions[w.id] === true) &&
        (w.workerTask ?? "").trim() === normTask,
    );
    if (byTaskRunning) return byTaskRunning;
    const byTask = available.find((w) => (w.workerTask ?? "").trim() === normTask);
    if (byTask) return byTask;
  }
  if (normTitle) {
    const byTitleRunning = available.find(
      (w) =>
        (w.workerStatus === "running" || runningSessions[w.id] === true) &&
        w.title.trim() === normTitle,
    );
    if (byTitleRunning) return byTitleRunning;
    const byTitle = available.find((w) => w.title.trim() === normTitle);
    if (byTitle) return byTitle;
  }
  if (normRole) {
    const byRoleRunning = available.find(
      (w) =>
        (w.workerStatus === "running" || runningSessions[w.id] === true) &&
        (w.workerRole ?? "").trim() === normRole,
    );
    if (byRoleRunning) return byRoleRunning;
  }
  return null;
}

/**
 * Assigns each expanded delegation tool call a unique child `Session` (1-to-1) using a shared
 * consumed-ID set so parallel batch cards with similar/empty titles never collide onto the same
 * live worker session (preventing misdirected Stop clicks or duplicate metrics).
 */
export function assignChildSessionsToDelegations(
  tools: LiveToolCall[],
  subagents: CustomSubagent[],
  sessions: Session[],
  workersByParent: Record<string, Session[]>,
  activeSessionId: string | null,
  runningSessions: Record<string, boolean>,
): Map<string, { parsed: ParsedSubagentDelegation; childSession: Session | null }> {
  const parsedEntries = tools.map((tool) => ({
    tool,
    parsed: parseSubagentDelegation(tool, subagents),
  }));
  const result = new Map<
    string,
    { parsed: ParsedSubagentDelegation; childSession: Session | null }
  >();
  const consumedIds = new Set<string>();

  // Pass 1: lock in exact childSessionId matches first so fuzzy matches never steal them.
  for (const entry of parsedEntries) {
    if (!entry.parsed.childSessionId) continue;
    const matched = resolveChildSessionFromState(
      entry.parsed,
      sessions,
      workersByParent,
      activeSessionId,
      runningSessions,
    );
    if (matched) consumedIds.add(matched.id);
    result.set(entry.tool.toolCallId, { parsed: entry.parsed, childSession: matched });
  }

  // Pass 2: fuzzy-match remaining in-flight tools exclusively from unconsumed candidates.
  for (const entry of parsedEntries) {
    if (result.has(entry.tool.toolCallId)) continue;
    const matched = resolveChildSessionFromState(
      entry.parsed,
      sessions,
      workersByParent,
      activeSessionId,
      runningSessions,
      consumedIds,
    );
    if (matched) consumedIds.add(matched.id);
    result.set(entry.tool.toolCallId, { parsed: entry.parsed, childSession: matched });
  }

  return result;
}
