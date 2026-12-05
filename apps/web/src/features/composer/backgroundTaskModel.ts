import type { BackgroundTaskSummary, Session } from "@agy-desktop/shared";
import { classifyToolCategory } from "../../lib/turnProcessModel.ts";
import type { LiveToolCall } from "../../stores/appStore.ts";

export type UnifiedBgTaskSource = "manual" | "agent" | "worker";
export type UnifiedBgTaskStatus = "running";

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

/**
 * Collects ONLY actively running background tasks for the active session across:
 *   1. User-launched persistent background shell tasks (Rust BackgroundTaskManager)
 *   2. Actively executing AI shell/command tool calls (streamingTools)
 *   3. Actively running delegated child worker sessions
 */
export function buildUnifiedBackgroundTasks(input: {
  manualTasks: readonly BackgroundTaskSummary[];
  streamingTools: readonly LiveToolCall[];
  workers: readonly Session[];
  runningSessions: Record<string, boolean>;
}): UnifiedBackgroundTask[] {
  const items: UnifiedBackgroundTask[] = [];

  // 1. Running manual background shell processes
  for (const task of input.manualTasks) {
    if (task.status !== "running") continue;
    items.push({
      id: `manual:${task.id}`,
      source: "manual",
      command: task.command,
      status: "running",
      exitCode: task.exitCode,
      startedAt: task.startedAt,
      manualTask: task,
    });
  }

  // 2. Actively running AI shell/command tool calls
  const nowBase = Date.now();
  const seenAgent = new Set<string>();
  input.streamingTools.forEach((tool, idx) => {
    if (tool.status !== "pending" && tool.status !== "in_progress") return;
    if (classifyToolCategory(tool.kind, tool.title) !== "execute") return;
    const id = `agent:${tool.toolCallId}`;
    if (seenAgent.has(id)) return;
    seenAgent.add(id);
    items.push({
      id,
      source: "agent",
      command: extractCommandText(tool.title, tool.rawInput),
      subtitle:
        typeof tool.rawInput?.toolSummary === "string" && tool.rawInput.toolSummary.trim()
          ? tool.rawInput.toolSummary.trim()
          : undefined,
      status: "running",
      exitCode: null,
      output: tool.output ?? "",
      startedAt: nowBase + idx,
    });
  });

  // 3. Actively running delegated child worker sessions
  for (const worker of input.workers) {
    const isRunning =
      input.runningSessions[worker.id] === true || worker.workerStatus === "running";
    if (!isRunning) continue;
    items.push({
      id: `worker:${worker.id}`,
      source: "worker",
      command: worker.title || worker.workerRole || worker.id,
      subtitle: worker.workerRole ?? undefined,
      status: "running",
      exitCode: null,
      workerSessionId: worker.id,
      startedAt: worker.updatedAt || worker.createdAt || 0,
    });
  }

  items.sort((a, b) => b.startedAt - a.startedAt);
  return items;
}
