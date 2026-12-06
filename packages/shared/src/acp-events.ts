import type {
  AppNotification,
  AttachmentInput,
  BackendAuthFlowState,
  LauncherAction,
  ModelOption,
  SlashCommand,
  TodoStep,
} from "./domain.ts";

export interface PermissionOptionItem {
  optionId: string;
  name: string;
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" | string;
  description?: string;
  warning?: string;
}

export interface PendingPermissionRequest {
  requestId: string;
  sessionId: string;
  toolCallId: string;
  toolKind: string;
  toolTitle: string;
  toolKey: string;
  reason?: string;
  rawInput?: Record<string, unknown>;
  options: PermissionOptionItem[];
  createdAt: number;
}

export interface QueuedPromptItem {
  id: string;
  text: string;
  attachments: AttachmentInput[];
  createdAt: number;
}

export interface AskQuestionOption {
  optionId: string;
  label: string;
  description?: string;
}

export interface PendingAskRequest {
  requestId: string;
  sessionId: string;
  toolCallId: string;
  title: string;
  prompt: string;
  multiSelect: boolean;
  options: AskQuestionOption[];
  source?: "permission" | "elicitation";
  createdAt: number;
}

export type AcpNormalizedEvent =
  | {
      type: "turn_started";
      sessionId: string;
      turnId: string;
      startedAt: number;
    }
  | {
      type: "turn_steered";
      sessionId: string;
      turnId: string;
      startedAt: number;
    }
  | {
      type: "runtime_status";
      sessionId: string;
      status: "preparing" | "starting" | "waiting_model" | "ready" | "idle" | "error";
      message?: string;
      isRateLimit?: boolean;
      retryAttempt?: number;
      modelId?: string | null;
    }
  | { type: "auth_url"; url: string }
  | { type: "text_delta"; sessionId: string; turnId: string; delta: string }
  | { type: "thinking_delta"; sessionId: string; turnId: string; delta: string }
  | {
      type: "tool_call";
      sessionId: string;
      turnId: string;
      toolCallId: string;
      title: string;
      kind: string;
      status: "pending" | "in_progress" | "completed" | "failed";
      rawInput?: Record<string, unknown>;
      output?: string;
      changedPaths?: string[];
    }
  | { type: "todo_steps_updated"; sessionId: string; steps: TodoStep[] }
  | { type: "permission_request"; request: PendingPermissionRequest }
  | { type: "ask_question"; request: PendingAskRequest }
  | {
      type: "config_options_updated";
      sessionId: string;
      backendId?: string;
      models: ModelOption[];
      currentModelId: string | null;
      currentThoughtLevel: string | null;
    }
  | { type: "available_commands_updated"; sessionId: string; commands: SlashCommand[] }
  | {
      type: "usage_updated";
      sessionId: string;
      turnId: string;
      inputTokens: number;
      outputTokens: number;
      thinkingTokens: number;
      cachedReadTokens?: number;
      cachedWriteTokens?: number;
      turnTotalTokens?: number;
      contextUsed?: number;
      contextWindow?: number;
      costAmount?: number;
      costCurrency?: string;
      ttftMs?: number | null;
      activeDecodeMs?: number;
      isSteerDelta?: boolean;
    }
  | {
      type: "turn_completed";
      sessionId: string;
      turnId: string;
      stopReason: string;
      status: "completed" | "cancelled" | "error";
      error?: string;
      ttftMs?: number | null;
      activeDecodeMs?: number;
    }
  | { type: "queue_updated"; sessionId: string; queue: QueuedPromptItem[] }
  | { type: "scheduled_updated"; taskId?: string }
  | { type: "workers_updated"; parentSessionId: string }
  | { type: "fleet_updated" }
  | { type: "sessions_updated"; sessionId?: string }
  | { type: "notification_created"; notification: AppNotification }
  | { type: "navigate_session"; sessionId: string; blockId?: string }
  | { type: "open_work_panel"; tab: "review" | "files" | "preview" | "workers" }
  | { type: "close_requested" }
  | { type: "launcher_action"; action: LauncherAction }
  | { type: "mode_run_updated"; sessionId: string }
  | { type: "todos_updated"; sessionId: string }
  | { type: "artifacts_updated"; sessionId: string }
  | { type: "plan_updated"; sessionId: string }
  | { type: "backend_auth_updated"; state: BackendAuthFlowState }
  | { type: "backends_updated" }
  | { type: "error"; sessionId: string; message: string; code?: string };
