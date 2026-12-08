import crypto from "node:crypto";
import type * as acp from "@agentclientprotocol/sdk";
import {
  isCloudOrchestratorModel,
  type ModelOption,
  mergeNormalizedModelCatalog,
  type PendingAskRequest,
  type PendingPermissionRequest,
  type SlashCommand,
} from "@agy-desktop/shared";
import {
  type createReadCompletionRepair,
  extractAskQuestionFromPermission,
  extractChangedPaths,
  extractPlanTodoSteps,
  extractQuestionsFromElicitation,
  extractTodoSteps,
  extractToolOutputText,
  isInteractionQuestion,
  isUpdateStepsTool,
  normalizePermissionOptions,
  normalizeSlashCommands,
  parseAcpConfigOptions,
  selectPermissionOptionId,
  validateElicitationUrl,
} from "../protocol.ts";
import type { TurnStreamTimer, UsageLedgerNormalizer } from "../usage-telemetry.ts";
import type { AcpHostCallbacks } from "./types.ts";

const COMMAND_INPUT_KEYS = [
  "CommandLine",
  "command",
  "cmd",
  "commandLine",
  "command_line",
] as const;

function hasNonEmptyCommandInput(rawInput?: Record<string, unknown>): boolean {
  if (!rawInput || typeof rawInput !== "object") return false;
  for (const key of COMMAND_INPUT_KEYS) {
    const val = rawInput[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return true;
    }
  }
  const nested = rawInput.arguments;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const argsObj = nested as Record<string, unknown>;
    for (const key of COMMAND_INPUT_KEYS) {
      const val = argsObj[key];
      if (typeof val === "string" && val.trim().length > 0) {
        return true;
      }
    }
  }
  return false;
}

function isDeferredProxyToolTitle(rawTitle: unknown): boolean {
  if (typeof rawTitle !== "string") return false;
  const normalized = rawTitle
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "_");
  return normalized === "tool_call" || normalized.endsWith("_tool_call");
}

/**
 * Normalizes ACP tool kinds with Fail-Closed escalation: if a third-party ACP backend
 * (e.g. OpenCode) reports a shell command as `"other"` or omits `kind` while carrying a
 * shell command in `rawInput`, escalate it to `"execute"` so host permission rules,
 * risk classification, hooks, and UI cards treat it as command execution.
 * Deferred MCP proxy invocations (`tool_call` / `*_tool_call`) keep their proxy kind so
 * subtool permission isolation (`other:tool_call:<subtool>`) remains intact.
 */
export function canonicalizeAcpToolKind(
  rawKind: unknown,
  rawInput?: Record<string, unknown>,
  rawTitle?: unknown,
): string {
  const kind = typeof rawKind === "string" ? rawKind.trim() : "";
  const lower = kind.toLowerCase();
  if (
    (!lower || lower === "other" || lower === "unknown") &&
    !isDeferredProxyToolTitle(rawTitle) &&
    hasNonEmptyCommandInput(rawInput)
  ) {
    return "execute";
  }
  return kind || "other";
}

export interface AcpUpdateHandlerContext {
  getBoundSessionId: () => string;
  getBoundCallbacks: () => AcpHostCallbacks;
  isSuppressingLoadReplay: () => boolean;
  getActiveTurnId: () => string | null;
  markTurnEmittedText: () => void;
  getModels: () => ModelOption[];
  setModels: (models: ModelOption[]) => void;
  getCurrentModelId: () => string | null;
  setCurrentModelId: (modelId: string | null) => void;
  getCurrentThoughtLevel: () => string | null;
  setCurrentThoughtLevel: (level: string | null) => void;
  setModelConfigId: (id: string) => void;
  setThoughtConfigId: (id: string) => void;
  setCommands: (commands: SlashCommand[]) => void;
  setCurrentModeId: (modeId: string) => void;
  streamTimer: TurnStreamTimer;
  usageLedger: UsageLedgerNormalizer;
  readRepair: ReturnType<typeof createReadCompletionRepair>;
}

export function handleAcpSessionUpdate(
  ctx: AcpUpdateHandlerContext,
  notification: acp.SessionNotification,
): void {
  const update = notification.update as unknown as Record<string, unknown> | undefined;
  if (!update || typeof update.sessionUpdate !== "string") return;

  const sessionId = ctx.getBoundSessionId();
  const callbacks = ctx.getBoundCallbacks();
  if (!sessionId) return;

  // During `session/load`, agents replay historical chat chunks via `session/update`.
  // Allow session metadata updates (config/commands/mode) while dropping replayed chat frames
  // so they never pollute the next live turn's accumulator.
  if (
    ctx.isSuppressingLoadReplay() &&
    update.sessionUpdate !== "config_options_update" &&
    update.sessionUpdate !== "available_commands_update" &&
    update.sessionUpdate !== "current_mode_update"
  ) {
    return;
  }
  const turnId = ctx.getActiveTurnId() ?? "post-settle";

  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      const content = update.content as Record<string, unknown> | undefined;
      if (content?.type === "text" && typeof content.text === "string") {
        if (content.text.length > 0) {
          ctx.streamTimer.onContentChunk(content.text);
        }
        if (content.text.trim().length > 0) {
          ctx.markTurnEmittedText();
        }
        callbacks.onEvent({
          type: "text_delta",
          sessionId,
          turnId,
          delta: content.text,
        });
      }
      break;
    }
    case "agent_thought_chunk": {
      const content = update.content as Record<string, unknown> | undefined;
      if (content?.type === "text" && typeof content.text === "string") {
        if (content.text.length > 0) {
          ctx.streamTimer.onContentChunk(content.text);
        }
        callbacks.onEvent({
          type: "thinking_delta",
          sessionId,
          turnId,
          delta: content.text,
        });
      }
      break;
    }
    case "tool_call":
    case "tool_call_update": {
      const title = typeof update.title === "string" ? update.title : "Tool Call";
      const toolCallId =
        typeof update.toolCallId === "string" ? update.toolCallId : crypto.randomUUID();
      const rawInput =
        update.rawInput && typeof update.rawInput === "object"
          ? (update.rawInput as Record<string, unknown>)
          : undefined;
      const kind = canonicalizeAcpToolKind(update.kind, rawInput, title);

      if (isUpdateStepsTool(title)) {
        const steps = extractTodoSteps(rawInput);
        if (steps) {
          callbacks.onEvent({
            type: "todo_steps_updated",
            sessionId,
            steps,
          });
          return;
        }
      }

      const rawStatus = typeof update.status === "string" ? update.status : "in_progress";
      const status: "pending" | "in_progress" | "completed" | "failed" =
        rawStatus === "completed" || rawStatus === "failed" || rawStatus === "pending"
          ? rawStatus
          : "in_progress";

      const changedPaths = extractChangedPaths(rawInput, update.locations, kind);
      ctx.streamTimer.onToolCall(toolCallId, status);
      ctx.readRepair.trackToolCall({
        toolCallId,
        title,
        kind,
        status,
        changedPaths,
      });

      callbacks.onEvent({
        type: "tool_call",
        sessionId,
        turnId,
        toolCallId,
        title,
        kind,
        status,
        rawInput,
        output: extractToolOutputText(update.rawOutput, update.content),
        changedPaths,
      });
      break;
    }
    case "plan": {
      const steps = extractPlanTodoSteps(update.entries);
      if (steps) {
        callbacks.onEvent({
          type: "todo_steps_updated",
          sessionId,
          steps,
        });
      }
      break;
    }
    case "config_option_update":
    case "config_options_update": {
      const parsed = parseAcpConfigOptions(update.configOptions);
      if (parsed.modelConfigId) ctx.setModelConfigId(parsed.modelConfigId);
      if (parsed.thoughtConfigId) ctx.setThoughtConfigId(parsed.thoughtConfigId);
      const hasModels = parsed.models.length > 0;
      const hasChanges =
        hasModels ||
        (parsed.currentModelId !== null && parsed.currentModelId !== ctx.getCurrentModelId()) ||
        (parsed.currentThoughtLevel !== null &&
          parsed.currentThoughtLevel !== ctx.getCurrentThoughtLevel());
      if (hasChanges) {
        if (hasModels) {
          ctx.setModels(mergeNormalizedModelCatalog(parsed.models, ctx.getModels()));
        }
        if (parsed.currentModelId !== null) {
          ctx.setCurrentModelId(parsed.currentModelId);
        }
        const models = ctx.getModels();
        const currentModelId = ctx.getCurrentModelId();
        const activeObj = models.find((m) => m.id === currentModelId) ?? currentModelId;
        if (isCloudOrchestratorModel(activeObj)) {
          ctx.setCurrentThoughtLevel(null);
        } else if (parsed.currentThoughtLevel !== null) {
          ctx.setCurrentThoughtLevel(parsed.currentThoughtLevel);
        }
        callbacks.onEvent({
          type: "config_options_updated",
          sessionId,
          models: ctx.getModels(),
          currentModelId: ctx.getCurrentModelId(),
          currentThoughtLevel: ctx.getCurrentThoughtLevel(),
        });
      }
      break;
    }
    case "available_commands_update": {
      const cmds = normalizeSlashCommands(update.availableCommands);
      ctx.setCommands(cmds);
      callbacks.onEvent({
        type: "available_commands_updated",
        sessionId,
        commands: cmds,
      });
      break;
    }
    case "usage_update": {
      const used = typeof update.used === "number" ? update.used : undefined;
      const size = typeof update.size === "number" && update.size > 0 ? update.size : undefined;
      const cost = update.cost as Record<string, unknown> | undefined;
      const costAmount = typeof cost?.amount === "number" ? cost.amount : undefined;
      const costCurrency = typeof cost?.currency === "string" ? cost.currency : undefined;
      const meta = update._meta as Record<string, unknown> | undefined;
      // Never treat ACP `usage_update.used` (total active context occupancy, mostly cached reads)
      // as uncached `inputTokens`, otherwise turn billing & SQLite persistence get inflated.
      const normalizedMeta = ctx.usageLedger.normalizeMetaUsage(meta);
      const timing = ctx.streamTimer.snapshot();
      callbacks.onEvent({
        type: "usage_updated",
        sessionId,
        turnId,
        inputTokens: normalizedMeta.inputTokens,
        outputTokens: normalizedMeta.outputTokens,
        thinkingTokens: normalizedMeta.thinkingTokens,
        cachedReadTokens: normalizedMeta.cachedReadTokens,
        cachedWriteTokens: normalizedMeta.cachedWriteTokens,
        contextUsed: used,
        contextWindow: size,
        costAmount,
        costCurrency,
        ttftMs: timing.ttftMs,
        activeDecodeMs: timing.activeDecodeMs,
      });
      break;
    }
    case "current_mode_update": {
      const nextModeId =
        typeof update.currentModeId === "string"
          ? update.currentModeId.trim()
          : typeof update.modeId === "string"
            ? update.modeId.trim()
            : "";
      if (nextModeId) {
        ctx.setCurrentModeId(nextModeId);
      }
      break;
    }
    default:
      // Forward-compatible: safely ignore unknown ACP notification shapes.
      break;
  }
}

export async function handleAcpPermissionRequest(
  ctx: Pick<AcpUpdateHandlerContext, "getBoundSessionId" | "getBoundCallbacks" | "streamTimer">,
  params: acp.RequestPermissionRequest,
): Promise<acp.RequestPermissionResponse> {
  const sessionId = ctx.getBoundSessionId();
  const callbacks = ctx.getBoundCallbacks();
  const toolCall = (params.toolCall ?? {}) as unknown as Record<string, unknown>;
  const toolCallId =
    typeof toolCall.toolCallId === "string" ? toolCall.toolCallId : crypto.randomUUID();
  const options = normalizePermissionOptions(params.options);

  // 1. Route `interaction_*` requests to AskToolCard instead of PermissionCard.
  if (isInteractionQuestion(toolCallId)) {
    const ask = extractAskQuestionFromPermission(toolCall, options);
    const request: PendingAskRequest = {
      requestId: crypto.randomUUID(),
      sessionId,
      toolCallId,
      title: ask.title,
      prompt: ask.prompt,
      multiSelect: ask.multiSelect,
      options: ask.askOptions,
      source: "permission",
      createdAt: Date.now(),
    };
    callbacks.onEvent({ type: "ask_question", request });
    const waitKey = `ask:${request.requestId}`;
    ctx.streamTimer.beginWait(waitKey);
    const answer = await callbacks.awaitUserAsk(request).finally(() => {
      ctx.streamTimer.endWait(waitKey);
    });
    const selected = answer.optionIds[0];
    if (!selected) {
      return { outcome: { outcome: "cancelled" } };
    }
    return {
      outcome: {
        outcome: "selected",
        optionId: selected,
      },
    };
  }

  // 2. Normal tool permission request: evaluate via Rust host-core policy first.
  const toolTitle = typeof toolCall.title === "string" ? toolCall.title : "Tool Action";
  const rawInput =
    toolCall.rawInput && typeof toolCall.rawInput === "object"
      ? (toolCall.rawInput as Record<string, unknown>)
      : undefined;
  const toolKind = canonicalizeAcpToolKind(toolCall.kind, rawInput, toolTitle);

  const evaluated = await callbacks.evaluatePermission({
    sessionId,
    toolKind,
    toolTitle,
    rawInput,
  });

  if (evaluated.decision === "allow") {
    const optionId = selectPermissionOptionId(options, "allow_once");
    if (optionId) {
      return { outcome: { outcome: "selected", optionId } };
    }
  } else if (evaluated.decision === "deny") {
    const optionId = selectPermissionOptionId(options, "deny");
    return optionId
      ? { outcome: { outcome: "selected", optionId } }
      : { outcome: { outcome: "cancelled" } };
  }

  // 3. Escalate to inline queued PermissionCard (no automatic timeout).
  const request: PendingPermissionRequest = {
    requestId: crypto.randomUUID(),
    sessionId,
    toolCallId,
    toolKind,
    toolTitle,
    toolKey: evaluated.toolKey,
    reason: evaluated.reason,
    rawInput,
    options,
    createdAt: Date.now(),
  };
  callbacks.onEvent({ type: "permission_request", request });

  const waitKey = `perm:${request.requestId}`;
  ctx.streamTimer.beginWait(waitKey);
  const userResponse = await callbacks.awaitUserPermission(request).finally(() => {
    ctx.streamTimer.endWait(waitKey);
  });
  const chosenId =
    userResponse.optionId ?? selectPermissionOptionId(options, userResponse.decision);
  if (!chosenId) {
    return { outcome: { outcome: "cancelled" } };
  }
  return {
    outcome: {
      outcome: "selected",
      optionId: chosenId,
    },
  };
}

export async function handleAcpElicitationRequest(
  ctx: Pick<AcpUpdateHandlerContext, "getBoundSessionId" | "getBoundCallbacks" | "streamTimer">,
  params: acp.CreateElicitationRequest,
): Promise<acp.CreateElicitationResponse> {
  const sessionId = ctx.getBoundSessionId();
  const callbacks = ctx.getBoundCallbacks();
  if (!sessionId) {
    return { action: "decline" };
  }

  const rawParams = params as unknown as Record<string, unknown>;
  if (rawParams.mode === "url") {
    const validatedUrl = validateElicitationUrl(rawParams.url);
    if (!validatedUrl || !callbacks.onUrlElicitation) {
      return { action: "decline" };
    }
    const elicitationId =
      typeof rawParams.elicitationId === "string" && rawParams.elicitationId.trim()
        ? rawParams.elicitationId.trim()
        : `url_${crypto.randomUUID().slice(0, 8)}`;
    const message =
      typeof rawParams.message === "string" && rawParams.message.trim()
        ? rawParams.message.trim()
        : "请在浏览器中完成授权验证";
    return await callbacks.onUrlElicitation({
      elicitationId,
      url: validatedUrl,
      message,
      sessionId,
    });
  }

  const questions = extractQuestionsFromElicitation(rawParams);
  if (questions.length === 0) {
    return { action: "decline" };
  }

  const baseToolCallId =
    typeof rawParams.toolCallId === "string" && rawParams.toolCallId
      ? rawParams.toolCallId
      : `elicitation_${crypto.randomUUID().slice(0, 8)}`;

  const content: Record<string, acp.ElicitationContentValue> = {};

  for (let idx = 0; idx < questions.length; idx++) {
    const q = questions[idx];
    if (!q) continue;
    const prefix = questions.length > 1 ? `(${idx + 1}/${questions.length}) ` : "";
    const request: PendingAskRequest = {
      requestId: crypto.randomUUID(),
      sessionId,
      toolCallId: questions.length > 1 ? `${baseToolCallId}_${idx + 1}` : baseToolCallId,
      title: `${prefix}${q.title}`,
      prompt: q.prompt === q.title ? `${prefix}${q.title}` : q.prompt,
      multiSelect: q.multiSelect,
      options: q.askOptions,
      source: "elicitation",
      createdAt: Date.now(),
    };
    callbacks.onEvent({ type: "ask_question", request });
    const waitKey = `ask:${request.requestId}`;
    ctx.streamTimer.beginWait(waitKey);
    const answer = await callbacks.awaitUserAsk(request).finally(() => {
      ctx.streamTimer.endWait(waitKey);
    });
    const trimmedCustom = answer.customAnswer?.trim();

    if (answer.optionIds.length === 0 && !trimmedCustom) {
      return { action: "decline" };
    }

    if (answer.optionIds.length > 0) {
      if (q.fieldType === "array") {
        content[q.fieldKey] =
          trimmedCustom && !q.otherFieldKey
            ? [...answer.optionIds, trimmedCustom]
            : answer.optionIds;
      } else if (q.fieldType === "boolean") {
        content[q.fieldKey] = answer.optionIds[0] === "true";
      } else {
        const first = answer.optionIds[0];
        if (first !== undefined) {
          content[q.fieldKey] = first;
        }
      }
      if (trimmedCustom && q.otherFieldKey) {
        content[q.otherFieldKey] = trimmedCustom;
      }
    } else if (trimmedCustom) {
      if (q.otherFieldKey) {
        content[q.otherFieldKey] = trimmedCustom;
      } else if (q.fieldType === "string") {
        content[q.fieldKey] = trimmedCustom;
      } else if (q.fieldType === "array") {
        content[q.fieldKey] = [trimmedCustom];
      } else {
        return { action: "decline" };
      }
    }
  }

  return {
    action: "accept",
    content,
  };
}
