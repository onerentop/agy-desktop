import { z } from "zod";

export const AGY_RPC_IPC_CHANNEL = "agy:rpc" as const;

const DANGEROUS_RPC_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const DEFAULT_RPC_ARGS_MAX_DEPTH = 16;
const DEFAULT_RPC_ARGS_MAX_NODES = 4096;

/**
 * Validates that RPC `args` stay within safe nesting depth and total node limits,
 * and contain no dangerous own prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function validateRpcArgsSafety(
  args: unknown[],
  options?: { maxDepth?: number; maxNodes?: number },
): { ok: true } | { ok: false; reason: string } {
  const maxDepth = options?.maxDepth ?? DEFAULT_RPC_ARGS_MAX_DEPTH;
  const maxNodes = options?.maxNodes ?? DEFAULT_RPC_ARGS_MAX_NODES;
  let nodeCount = 0;

  const stack: Array<{ value: unknown; depth: number }> = [];
  for (let i = args.length - 1; i >= 0; i--) {
    stack.push({ value: args[i], depth: 1 });
  }

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    const { value, depth } = current;

    if (depth > maxDepth) {
      return {
        ok: false,
        reason: `RPC args exceed maximum nesting depth of ${maxDepth}.`,
      };
    }

    nodeCount += 1;
    if (nodeCount > maxNodes) {
      return {
        ok: false,
        reason: `RPC args exceed maximum node count of ${maxNodes}.`,
      };
    }

    if (value === null || typeof value !== "object") {
      continue;
    }

    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) {
        stack.push({ value: value[i], depth: depth + 1 });
      }
      continue;
    }

    const keys = Object.getOwnPropertyNames(value);
    for (const key of keys) {
      if (DANGEROUS_RPC_OBJECT_KEYS.has(key)) {
        return {
          ok: false,
          reason: `RPC args contain disallowed prototype key "${key}".`,
        };
      }
      stack.push({
        value: (value as Record<string, unknown>)[key],
        depth: depth + 1,
      });
    }
  }

  return { ok: true };
}

export const ControlPlaneRpcRequestSchema = z
  .object({
    method: z.string().min(1).max(160),
    args: z.array(z.unknown()).max(32).default([]),
  })
  .superRefine((val, ctx) => {
    const safety = validateRpcArgsSafety(val.args);
    if (!safety.ok) {
      ctx.addIssue({
        code: "custom",
        path: ["args"],
        message: safety.reason,
      });
    }
  });
export type ControlPlaneRpcRequest = z.infer<typeof ControlPlaneRpcRequestSchema>;

export const ControlPlaneRpcErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  statusCode: z.number().int().optional(),
});
export type ControlPlaneRpcError = z.infer<typeof ControlPlaneRpcErrorSchema>;

export const ControlPlaneRpcResponseSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    result: z.unknown(),
  }),
  z.object({
    ok: z.literal(false),
    error: ControlPlaneRpcErrorSchema,
  }),
]);
export type ControlPlaneRpcResponse = z.infer<typeof ControlPlaneRpcResponseSchema>;

export const ControlPlaneEventEnvelopeSchema = z.object({
  channel: z.string(),
  payload: z.unknown(),
  seq: z.number().int().nonnegative().optional(),
  ts: z.number().optional(),
});
export type ControlPlaneEventEnvelope = z.infer<typeof ControlPlaneEventEnvelopeSchema>;

export type AgyTransportMode = "electron" | "http";

export interface AgyTransport {
  readonly mode: AgyTransportMode;
  readonly platform: string;
  invoke<TResult = unknown>(method: string, args?: unknown[]): Promise<TResult>;
  subscribe(channel: string, listener: (payload: unknown) => void): () => void;
  getPathForFile?: (file: File) => string;
}

/**
 * 仅限桌面宿主机本地执行的 RPC 前缀（依赖 OS 窗口、托盘、嵌入 WebContentsView 或本机应用）。
 */
export const DESKTOP_ONLY_RPC_PREFIXES: readonly string[] = [
  "native:",
  "preview:",
  "localApps:",
] as const;

/**
 * 仅限桌面宿主机本地执行的 RPC 精确方法集合（依赖原生文件对话框、系统剪贴板、本地文件管理器或外部应用）。
 */
export const DESKTOP_ONLY_RPC_METHODS: ReadonlySet<string> = new Set([
  "agent:pickAttachments",
  "audit:exportJson",
  "auth:openCliUsage",
  "auth:pickCredentialsFile",
  "backends:openAuthTerminal",
  "daemon:enterDaemonMode",
  "daemon:respondClose",
  "diagnostics:exportBundle",
  "diagnostics:openLogsDir",
  "files:copyImageDataUrl",
  "files:copyRichMessage",
  "files:openWithSystemApp",
  "files:saveDocumentAs",
  "files:previewDocument",
  "files:saveImageAs",
  "genUi:openExternal",
  "genUi:openInBrowser",
  "gitDelivery:openExternalUrl",
  "plugins:importArchive",
  "plugins:importFolder",
  "projects:pickAndOpen",
  "projects:pickCloneParentDir",
  "projects:pickDirectory",
  "projects:revealInFolder",
  "sessions:exportSession",
  "sessions:importFile",
  "skills:importFolder",
  "storage:openDataDir",
  "storage:pickTargetDir",
  "storage:relaunch",
  "vaultSync:exportLocal",
  "vaultSync:inspectLocal",
  "worktree:openFolder",
]);

/**
 * 远程只读模式（allowRemoteFullAccess = false）下的严格白名单。
 * 仅包含无写副作用、无进程/命令执行、无敏感凭据修改的纯查询方法；未列入者默认 fail-closed 拒绝。
 */
export const REMOTE_READ_ONLY_RPC_METHODS: ReadonlySet<string> = new Set([
  "artifacts:list",
  "audit:list",
  "auth:getBinaryStatus",
  "auth:getQuotaStatus",
  "auth:getStatus",
  "autofix:getState",
  "backends:list",
  "backends:listExternalSessions",
  "backends:searchRegistry",
  "bg:getOutput",
  "bg:list",
  "bots:getStatus",
  "computer:cdpStatus",
  "computer:getDisplayMetrics",
  "computer:getPolicyState",
  "computer:listCaptureSources",
  "config:get",
  "context:listCheckpoints",
  "daemon:getAutostart",
  "daemon:getStatus",
  "diagnostics:getSnapshot",
  "diagnostics:readLogChannel",
  "eventTriggers:list",
  "files:listTree",
  "files:readImageDataUrl",
  "files:readText",
  "files:repoMap",
  "files:searchContent",
  "files:searchDirs",
  "files:searchNames",
  "fleet:getSnapshot",
  "fleet:listReusableWorkers",
  "gitDelivery:commitDiff",
  "gitDelivery:commitLog",
  "gitDelivery:detectChecks",
  "gitDelivery:getPrStatus",
  "gitDelivery:listBranches",
  "hooks:getSnapshot",
  "host:ping",
  "issues:get",
  "issues:getLinearStatus",
  "issues:list",
  "issueTriggers:list",
  "issueTriggers:listRuns",
  "longTermMemory:getBankHealth",
  "longTermMemory:getSecretState",
  "longTermMemory:getSessionState",
  "longTermMemory:listMemories",
  "longTermMemory:listMentalModels",
  "longTermMemory:recall",
  "longTermMemory:testConnection",
  "mcp:getOAuthStatus",
  "mcp:getSecurityStatus",
  "mcp:list",
  "memories:list",
  "modeRun:get",
  "modes:list",
  "notifications:list",
  "orchestrator:getWorkerMetrics",
  "orchestrator:listWorkers",
  "permissions:dryRun",
  "permissions:listRules",
  "plugins:list",
  "plugins:listCatalog",
  "plugins:listReviews",
  "pricing:getRates",
  "pricing:getStatus",
  "profiles:list",
  "projects:getInstructions",
  "projects:list",
  "relay:getStatus",
  "remoteHosts:list",
  "review:listTurnSnapshots",
  "review:status",
  "review:workingTreeDiff",
  "reviewQueue:count",
  "reviewQueue:list",
  "scheduled:list",
  "scheduled:listRuns",
  "scheduled:previewNextRun",
  "search:transcripts",
  "security:getCostGuardrailStatus",
  "security:getSandboxStatus",
  "security:getTurnTaintState",
  "sessions:buildContextPayload",
  "sessions:getTranscript",
  "sessions:list",
  "sessions:loadOlderBlocks",
  "sessions:scanImportSources",
  "skills:list",
  "stats:tokenUsage",
  "stats:unifiedUsage",
  "storage:getInfo",
  "subagents:list",
  "swarmBoard:list",
  "team:getSnapshot",
  "terminal:getBuffer",
  "terminal:list",
  "terminal:listDetectedPorts",
  "todos:list",
  "updater:getStatus",
  "vaultSync:getS3State",
  "visuals:read",
  "voice:getSecretState",
  "voice:listModels",
  "workflows:list",
  "workflows:listRuns",
  "workspaceTrust:list",
  "worktree:list",
  "worktree:probe",
  "worktree:status",
]);

export type RemoteRpcAccessResult =
  | { allowed: true }
  | { allowed: false; statusCode: number; code: string; reason: string };

export function isDesktopOnlyRpcMethod(method: string): boolean {
  if (DESKTOP_ONLY_RPC_METHODS.has(method)) {
    return true;
  }
  for (const prefix of DESKTOP_ONLY_RPC_PREFIXES) {
    if (method.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

export function isRemoteReadOnlyRpcMethod(method: string): boolean {
  if (isDesktopOnlyRpcMethod(method)) {
    return false;
  }
  return REMOTE_READ_ONLY_RPC_METHODS.has(method);
}

export function evaluateRemoteRpcAccess(
  method: string,
  allowRemoteFullAccess: boolean,
): RemoteRpcAccessResult {
  const normalized = typeof method === "string" ? method.trim() : "";
  if (normalized.length === 0 || normalized.length > 160 || normalized !== method) {
    return {
      allowed: false,
      statusCode: 400,
      code: "INVALID_RPC_METHOD",
      reason: "Invalid RPC method name.",
    };
  }

  if (isDesktopOnlyRpcMethod(method)) {
    return {
      allowed: false,
      statusCode: 403,
      code: "DESKTOP_ONLY_METHOD",
      reason: `RPC method "${method}" is only available on the desktop host.`,
    };
  }

  if (allowRemoteFullAccess) {
    return { allowed: true };
  }

  if (isRemoteReadOnlyRpcMethod(method)) {
    return { allowed: true };
  }

  return {
    allowed: false,
    statusCode: 403,
    code: "REMOTE_READ_ONLY",
    reason: `RPC method "${method}" requires remote full access.`,
  };
}
