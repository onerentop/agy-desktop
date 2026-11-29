import type { BackgroundTaskSummary, Session, TranscriptBlock } from "@agy-desktop/shared";
import type { LiveToolCall } from "../../stores/appStore.ts";
import { classifyToolCategory } from "../chat/turnProcessModel.ts";

export type UnifiedBgTaskSource = "manual" | "agent" | "worker";
export type UnifiedBgTaskStatus = "running" | "completed" | "failed" | "stopped";

export interface UnifiedBackgroundTask {
  id: string;
  source: UnifiedBgTaskSource;
  command: string;
  subtitle?: string;
  status: UnifiedBgTaskStatus;
  exitCode: number | null;
  output?: string;
  workerSessionId?: string;
  startedAt: number;
  manualTask?: BackgroundTaskSummary;
}

export function extractCommandText(
  title: string,
  rawInput?: Record<string, unknown> | null,
): string {
  if (rawInput) {
    for (const key of ["CommandLine", "commandLine", "command", "cmd", "script"]) {
      const val = rawInput[key];
      if (typeof val === "string" && val.trim().length > 0) {
        return val.trim();
      }
    }
  }
  return title.trim() || "command";
}

function normalizeLiveToolStatus(status: LiveToolCall["status"]): UnifiedBgTaskStatus {
  if (status === "pending" || status === "in_progress") return "running";
  if (status === "failed") return "failed";
  return "completed";
}

function extractToolOutputText(payload: Record<string, unknown>): string {
  if (typeof payload.output === "string") return payload.output;
  if (typeof payload.content === "string") return payload.content;
  if (typeof payload.text === "string") return payload.text;
  if (typeof payload.result === "string") return payload.result;
  return "";
}

/**
 * Merges three live background activity streams for the active session into a single
 * prioritized list for TaskDock:
 *   1. User-launched persistent background shell tasks (Rust BackgroundTaskManager)
 *   2. Active & recent AI shell/command executions (streamingTools + persisted tool blocks)
 *   3. Spawned child worker sessions (delegate_task / orchestrator)
 */
export function buildUnifiedBackgroundTasks(input: {
  manualTasks: readonly BackgroundTaskSummary[];
  streamingTools: readonly LiveToolCall[];
  blocks: readonly TranscriptBlock[];
  workers: readonly Session[];
  runningSessions: Record<string, boolean>;
  maxAgentHistory?: number;
}): UnifiedBackgroundTask[] {
  const maxAgentHistory = input.maxAgentHistory ?? 15;
  const items: UnifiedBackgroundTask[] = [];

  // 1. User-launched persistent background shell processes
  for (const task of input.manualTasks) {
    items.push({
      id: `manual:${task.id}`,
      source: "manual",
      command: task.command,
      status: task.status,
      exitCode: task.exitCode,
      startedAt: task.startedAt,
      manualTask: task,
    });
  }

  // 2. Active & recent AI shell/command tool calls (deduped by toolCallId; live overrides persisted)
  const agentToolMap = new Map<string, UnifiedBackgroundTask>();
  const persistedById = new Map<string, UnifiedBackgroundTask>();

  for (const block of input.blocks) {
    if (block.kind !== "tool_call") continue;
    const title = typeof block.payload.title === "string" ? block.payload.title : "";
    const kind = typeof block.payload.kind === "string" ? block.payload.kind : "";
    if (classifyToolCategory(kind, title) !== "execute") continue;

    const toolCallId =
      typeof block.payload.toolCallId === "string" && block.payload.toolCallId
        ? block.payload.toolCallId
        : block.id;
    const rawInput =
      block.payload.rawInput && typeof block.payload.rawInput === "object"
        ? (block.payload.rawInput as Record<string, unknown>)
        : undefined;
    const rawStatus = typeof block.payload.status === "string" ? block.payload.status : "completed";
    const status: UnifiedBgTaskStatus =
      rawStatus === "failed" || rawStatus === "error"
        ? "failed"
        : rawStatus === "in_progress" || rawStatus === "pending"
          ? "running"
          : "completed";
    const output = extractToolOutputText(block.payload);
    const id = `agent:${toolCallId}`;
    const prev = persistedById.get(id);

    persistedById.set(id, {
      id,
      source: "agent",
      command: extractCommandText(title, rawInput),
      subtitle:
        typeof rawInput?.toolSummary === "string" && rawInput.toolSummary.trim()
          ? rawInput.toolSummary.trim()
          : prev?.subtitle,
      status,
      exitCode: null,
      output: output || prev?.output || "",
      startedAt: block.createdAt || prev?.startedAt || 0,
    });
  }

  for (const cmd of Array.from(persistedById.values()).slice(-maxAgentHistory)) {
    agentToolMap.set(cmd.id, cmd);
  }

  const nowBase = Date.now();
  input.streamingTools.forEach((tool, idx) => {
    if (classifyToolCategory(tool.kind, tool.title) !== "execute") return;
    const id = `agent:${tool.toolCallId}`;
    const existing = agentToolMap.get(id);
    agentToolMap.set(id, {
      id,
      source: "agent",
      command: extractCommandText(tool.title, tool.rawInput),
      subtitle:
        typeof tool.rawInput?.toolSummary === "string" && tool.rawInput.toolSummary.trim()
          ? tool.rawInput.toolSummary.trim()
          : existing?.subtitle,
      status: normalizeLiveToolStatus(tool.status),
      exitCode: null,
      output: tool.output ?? existing?.output ?? "",
      startedAt: existing?.startedAt || nowBase + idx,
    });
  });

  items.push(...agentToolMap.values());

  // 3. Delegated child worker sessions
  for (const worker of input.workers) {
    const isRunning =
      input.runningSessions[worker.id] === true || worker.workerStatus === "running";
    const status: UnifiedBgTaskStatus = isRunning
      ? "running"
      : worker.workerStatus === "failed"
        ? "failed"
        : worker.workerStatus === "cancelled"
          ? "stopped"
          : "completed";
    items.push({
      id: `worker:${worker.id}`,
      source: "worker",
      command: worker.title || worker.workerRole || worker.id,
      subtitle: worker.workerRole ?? undefined,
      status,
      exitCode: null,
      workerSessionId: worker.id,
      startedAt: worker.updatedAt || worker.createdAt || 0,
    });
  }

  // Sort: running tasks first, then newest first
  items.sort((a, b) => {
    const aRun = a.status === "running" ? 1 : 0;
    const bRun = b.status === "running" ? 1 : 0;
    if (aRun !== bRun) return bRun - aRun;
    return b.startedAt - a.startedAt;
  });

  return items;
}
