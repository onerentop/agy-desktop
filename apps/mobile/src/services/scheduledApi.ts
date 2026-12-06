import type {
  PermissionMode,
  ScheduledTask,
  ScheduledTriggerResult,
  ScheduleKind,
  SessionMode,
  SessionStrategy,
} from "@agy-desktop/shared";
import type { MobileApiClient } from "./apiClient.ts";

export interface CreateScheduledTaskInput {
  name: string;
  projectId?: string | null;
  botId?: string | null;
  prompt: string;
  scheduleKind: ScheduleKind;
  intervalMinutes?: number | null;
  timeOfDay?: string | null;
  weekdays?: number[];
  cronExpr?: string | null;
  sessionMode?: SessionMode;
  permissionMode?: PermissionMode;
  modelId?: string | null;
  thoughtLevel?: string | null;
  sessionStrategy?: SessionStrategy;
  enabled?: boolean;
}

export async function listScheduledTasksRpc(client: MobileApiClient): Promise<ScheduledTask[]> {
  const res = await client.callRpc<ScheduledTask[]>("scheduled:list", []);
  return Array.isArray(res) ? res : [];
}

export async function createScheduledTaskRpc(
  client: MobileApiClient,
  input: CreateScheduledTaskInput,
): Promise<ScheduledTask> {
  return client.callRpc<ScheduledTask>("scheduled:create", [input]);
}

export async function runScheduledTaskNowRpc(
  client: MobileApiClient,
  taskId: string,
): Promise<ScheduledTriggerResult> {
  return client.callRpc<ScheduledTriggerResult>("scheduled:runNow", [taskId], {
    timeoutMs: 20_000,
  });
}
