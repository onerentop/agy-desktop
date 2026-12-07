import type {
  BotEventTrigger,
  BotEventTriggerFireResult,
  GitCreatePrResult,
  McpServer,
  McpTestResult,
  ReviewQueueItem,
  ScheduledTask,
  ScheduledTriggerResult,
  Session,
  WorkspaceChecksRunResult,
  WorktreeInfo,
  WorktreeMergeResult,
} from "@agy-desktop/shared";
import type { MobileApiClient } from "./apiClient.ts";

export interface ReviewQueueRunChecksResult {
  ok: boolean;
  result?: WorkspaceChecksRunResult;
  error?: string;
}

export const REMOTE_WRITE_PROTECTED_MESSAGE =
  "当前受桌面策略保护：请在桌面端「远程访问」开启“允许远程完整访问”后再执行写操作。";

function assertRemoteWriteAllowed(allowRemoteFullAccess: boolean): void {
  if (!allowRemoteFullAccess) {
    throw new Error(REMOTE_WRITE_PROTECTED_MESSAGE);
  }
}

// ============================================================================
// 1. Review Queue
// ============================================================================

export async function listReviewQueueRpc(
  client: MobileApiClient,
  options?: { projectId?: string | null; includeDismissed?: boolean },
): Promise<ReviewQueueItem[]> {
  const res = await client.callRpc<ReviewQueueItem[]>(
    "reviewQueue:list",
    options ? [options] : [],
    { timeoutMs: 12_000 },
  );
  return Array.isArray(res) ? res : [];
}

export async function runReviewQueueChecksRpc(
  client: MobileApiClient,
  itemId: string,
  allowRemoteFullAccess: boolean,
): Promise<ReviewQueueRunChecksResult> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<ReviewQueueRunChecksResult>("reviewQueue:runChecks", [itemId], {
    timeoutMs: 60_000,
  });
}

export async function createReviewQueuePrRpc(
  client: MobileApiClient,
  input: {
    itemId: string;
    title?: string;
    body?: string;
    base?: string | null;
    draft?: boolean;
  },
  allowRemoteFullAccess: boolean,
): Promise<GitCreatePrResult> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<GitCreatePrResult>("reviewQueue:createPr", [input], {
    timeoutMs: 30_000,
  });
}

export async function mergeReviewQueueWorktreeRpc(
  client: MobileApiClient,
  input: { itemId: string; previewOnly?: boolean },
  allowRemoteFullAccess: boolean,
): Promise<WorktreeMergeResult> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<WorktreeMergeResult>("reviewQueue:mergeWorktree", [input], {
    timeoutMs: 30_000,
  });
}

export async function dismissReviewQueueItemRpc(
  client: MobileApiClient,
  itemId: string,
  allowRemoteFullAccess: boolean,
): Promise<{ ok: boolean }> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<{ ok: boolean }>("reviewQueue:dismiss", [itemId], {
    timeoutMs: 12_000,
  });
}

// ============================================================================
// 2. Automation (Scheduled Routines & Event Triggers)
// ============================================================================

export async function listScheduledTasksRpc(client: MobileApiClient): Promise<ScheduledTask[]> {
  const res = await client.callRpc<ScheduledTask[]>("scheduled:list", [], {
    timeoutMs: 12_000,
  });
  return Array.isArray(res) ? res : [];
}

export async function toggleScheduledTaskRpc(
  client: MobileApiClient,
  taskId: string,
  enabled: boolean,
  allowRemoteFullAccess: boolean,
): Promise<ScheduledTask> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<ScheduledTask>("scheduled:update", [{ id: taskId, enabled }], {
    timeoutMs: 12_000,
  });
}

export async function runScheduledTaskNowRpc(
  client: MobileApiClient,
  taskId: string,
  allowRemoteFullAccess: boolean,
): Promise<ScheduledTriggerResult> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<ScheduledTriggerResult>("scheduled:runNow", [taskId], {
    timeoutMs: 25_000,
  });
}

export async function listEventTriggersRpc(client: MobileApiClient): Promise<BotEventTrigger[]> {
  const res = await client.callRpc<BotEventTrigger[]>("eventTriggers:list", [], {
    timeoutMs: 12_000,
  });
  return Array.isArray(res) ? res : [];
}

export async function testFireEventTriggerRpc(
  client: MobileApiClient,
  input: { id: string; payload?: string },
  allowRemoteFullAccess: boolean,
): Promise<BotEventTriggerFireResult> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<BotEventTriggerFireResult>("eventTriggers:testFire", [input], {
    timeoutMs: 25_000,
  });
}

// ============================================================================
// 3. Subagents / Workers & Worktrees
// ============================================================================

export async function listOrchestratorWorkersRpc(
  client: MobileApiClient,
  parentSessionId: string,
): Promise<Session[]> {
  const res = await client.callRpc<Session[]>("orchestrator:listWorkers", [parentSessionId], {
    timeoutMs: 12_000,
  });
  return Array.isArray(res) ? res : [];
}

export async function listProjectWorktreesRpc(
  client: MobileApiClient,
  projectPath: string,
): Promise<WorktreeInfo[]> {
  const res = await client.callRpc<WorktreeInfo[]>("worktree:list", [projectPath], {
    timeoutMs: 12_000,
  });
  return Array.isArray(res) ? res : [];
}

// ============================================================================
// 4. MCP Servers
// ============================================================================

export async function listMcpServersRpc(
  client: MobileApiClient,
  projectId?: string,
): Promise<McpServer[]> {
  const res = await client.callRpc<McpServer[]>("mcp:list", projectId ? [projectId] : [], {
    timeoutMs: 12_000,
  });
  return Array.isArray(res) ? res : [];
}

export async function toggleMcpServerRpc(
  client: MobileApiClient,
  serverId: string,
  enabled: boolean,
  allowRemoteFullAccess: boolean,
): Promise<McpServer> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<McpServer>("mcp:toggle", [serverId, enabled], {
    timeoutMs: 15_000,
  });
}

export async function testMcpServerRpc(
  client: MobileApiClient,
  serverId: string,
  allowRemoteFullAccess: boolean,
): Promise<McpTestResult> {
  assertRemoteWriteAllowed(allowRemoteFullAccess);
  return client.callRpc<McpTestResult>("mcp:test", [serverId], {
    timeoutMs: 25_000,
  });
}
