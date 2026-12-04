import type { TurnRecoveryContext } from "./types.ts";

export function buildToolFailureRecoveryPrompt(ctx: TurnRecoveryContext): string | null {
  const hasPolicyDenies = ctx.policyDeniedTools.length > 0;
  const hasUserDenies = ctx.userDeniedTools.length > 0;
  const hasFailedTools = ctx.failedTools.length > 0;
  if (!hasPolicyDenies && !hasUserDenies && !hasFailedTools) {
    return null;
  }

  const isZh = (ctx.locale ?? "zh-CN") === "zh-CN";
  const lines: string[] = [];

  if (hasPolicyDenies) {
    const sample = ctx.policyDeniedTools
      .slice(0, 4)
      .map((d) => `- ${d.toolTitle || d.toolKey}: ${d.reason}`)
      .join("\n");
    if (isZh) {
      lines.push(
        "[系统自动续跑 — 工具权限拦截恢复]",
        "你刚才发起的部分工具调用被系统权限策略拦截，导致上一轮在输出回复前提前中断：",
        sample,
        ctx.isPlanTurn
          ? "当前会话处于只读规划模式（Plan Mode）。请勿重试被禁止的写操作或受限命令，也不要尝试绕过权限限制；请立即改用允许的只读工具（例如 `read_file` 或纯只读检索命令）继续完成调研并输出完整答复。"
          : "请勿重试被拦截的操作或尝试绕过权限限制；请立即改用其他允许的工具继续完成当前任务，若确因权限受限无法完成，请直接向用户清晰说明阻塞原因与建议。",
      );
    } else {
      lines.push(
        "[AUTO-CONTINUE — TOOL PERMISSION BLOCKED]",
        "One or more tool calls were blocked by permission policy, causing the previous stage to terminate before replying:",
        sample,
        ctx.isPlanTurn
          ? "This session is in read-only Plan Mode. Do NOT retry blocked mutating/restricted commands or attempt to bypass restrictions; continue immediately using permitted read-only tools (such as `read_file`) and produce your response."
          : "Do NOT retry blocked actions or attempt to bypass restrictions; continue immediately with permitted alternatives, or explain the blocker clearly to the user if no permitted path exists.",
      );
    }
  } else if (hasUserDenies) {
    const sample = ctx.userDeniedTools
      .slice(0, 4)
      .map((d) => `- ${d.toolTitle || d.toolKey}`)
      .join("\n");
    if (isZh) {
      lines.push(
        "[系统自动续跑 — 用户拒绝了工具执行]",
        "用户刚刚拒绝了以下工具调用，导致上一轮提前中断：",
        sample,
        "请严格尊重用户的决定，切勿再次请求相同操作或试图绕过；请改用其他安全方式继续推进任务，或直接向用户说明当前进展与可选方案。",
      );
    } else {
      lines.push(
        "[AUTO-CONTINUE — USER DENIED TOOL EXECUTION]",
        "The user denied the following tool call(s), which interrupted the previous stage:",
        sample,
        "Respect the user's decision—do NOT re-request the denied action or attempt to bypass it. Continue using an alternative approach or clearly explain the status and next options to the user.",
      );
    }
  } else if (hasFailedTools) {
    const sample = ctx.failedTools
      .slice(0, 4)
      .map((f) => {
        const snippet = f.output ? ` (${f.output.replace(/\s+/g, " ").slice(0, 140)})` : "";
        return `- ${f.toolTitle}${snippet}`;
      })
      .join("\n");
    if (isZh) {
      lines.push(
        "[系统自动续跑 — 工具执行失败恢复]",
        "本轮中以下工具执行失败或被连带取消，导致回复中断：",
        sample,
        "请勿停在此处；请根据错误信息调整参数、改用其他可用工具继续完成任务，或汇总已有发现直接回复用户。",
      );
    } else {
      lines.push(
        "[AUTO-CONTINUE — TOOL EXECUTION FAILURE RECOVERY]",
        "The following tool call(s) failed or were canceled, interrupting the previous stage:",
        sample,
        "Do not stop silently; adapt your approach using available tools or summarize your findings and blockers directly.",
      );
    }
  }

  return lines.join("\n");
}

const ORCHESTRATOR_HANDOFF_TOOL_NAME_RE =
  /^(?:(?:mcp__[\w-]+__|call\s+|use\s+|tool[:\s]+)?(?:[\w-]+[/:.])*)?(?:orchestrator_exit_plan|orchestrator_enter_plan)(?:\s*\(.*\))?$/i;
const ORCHESTRATOR_PROXY_TOOL_TITLE_RE = /^(?:(?:mcp__[\w-]+__|[\w-]+[/:.])*)?tool_call$/i;
const ORCHESTRATOR_NON_HANDOFF_KINDS = /^(?:edit|write|delete|create|patch|save|read|search)$/i;
const ORCHESTRATOR_BLOCKED_KINDS = /^(?:edit|write|delete|create|patch|save)$/i;
const ORCHESTRATOR_BLOCKED_TOOL_RE =
  /(?:^|[\s/:._-])(write_file|write_to_file|edit_file|replace_file_content|multi_replace_file_content|patch|create_file|delete_file|remove_file|apply_diff|computer_batch|computer_click|computer_move|computer_drag|computer_scroll|computer_type|computer_press_key|computer_open_url|computer_focus_window|computer_ui_invoke|computer_ui_set_value|computer_cdp_action)(?:$|[\s/:._-])/i;

/**
 * Identifies legitimate invocations of `orchestrator_exit_plan` / `orchestrator_enter_plan`
 * based strictly on direct tool title, or declared target tool inside explicit `tool_call` proxy
 * invocations — never spoofed via `rawInput` on unrelated execution tools or content strings.
 */
export function isOrchestratorHandoffToolCall(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): boolean {
  const trimmedKind = toolKind.trim();
  if (trimmedKind && ORCHESTRATOR_NON_HANDOFF_KINDS.test(trimmedKind)) {
    return false;
  }
  const trimmedTitle = toolTitle.trim();
  if (!trimmedTitle || ORCHESTRATOR_BLOCKED_TOOL_RE.test(trimmedTitle)) {
    return false;
  }
  if (ORCHESTRATOR_HANDOFF_TOOL_NAME_RE.test(trimmedTitle)) {
    return true;
  }
  if (!ORCHESTRATOR_PROXY_TOOL_TITLE_RE.test(trimmedTitle) || !rawInput) {
    return false;
  }
  // BuiltInBrowserMcpServer proxy `tool_call` dispatches strictly by `args.name`.
  const targetName = rawInput.name;
  if (
    typeof targetName !== "string" ||
    !ORCHESTRATOR_HANDOFF_TOOL_NAME_RE.test(targetName.trim())
  ) {
    return false;
  }
  for (const aliasKey of ["tool", "toolName"] as const) {
    const aliasVal = rawInput[aliasKey];
    if (typeof aliasVal === "string" && aliasVal.trim()) {
      const trimmedAlias = aliasVal.trim();
      if (
        ORCHESTRATOR_BLOCKED_TOOL_RE.test(trimmedAlias) ||
        !ORCHESTRATOR_HANDOFF_TOOL_NAME_RE.test(trimmedAlias)
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Enforces read-only safety during the Planner phase of a Plan-and-Execute turn.
 * Always permits legitimate phase handoff MCP tools and read/search/verification commands while blocking
 * file-mutating or UI-actuating tools until `orchestrator_exit_plan` hands off to Executor.
 */
export function isOrchestratorPlanBlockedTool(
  toolKind: string,
  toolTitle: string,
  rawInput?: Record<string, unknown>,
): boolean {
  if (isOrchestratorHandoffToolCall(toolKind, toolTitle, rawInput)) {
    return false;
  }
  const trimmedKind = toolKind.trim();
  if (ORCHESTRATOR_BLOCKED_KINDS.test(trimmedKind)) {
    return true;
  }
  const header = `${toolKind} ${toolTitle}`.trim();
  if (ORCHESTRATOR_BLOCKED_TOOL_RE.test(header)) {
    return true;
  }
  for (const key of ["name", "tool", "toolName"] as const) {
    const val = rawInput?.[key];
    if (typeof val === "string" && ORCHESTRATOR_BLOCKED_TOOL_RE.test(val)) {
      return true;
    }
  }
  return false;
}

export function resolveAutomaticOrchestratorHandoff(input: {
  phase: "planning" | "executing";
  handoffCount: number;
  maxHandoffs: number;
  userSteeredDuringExec: boolean;
  reviewDueTriggered: boolean;
  lastStageHadText: boolean;
  hasTurnFailure: boolean;
  locale?: "zh-CN" | "en-US" | null;
}): { type: "enter_plan"; reason: string } | null {
  if (input.phase !== "executing" || input.handoffCount >= input.maxHandoffs - 1) {
    return null;
  }
  const isZh = (input.locale ?? "zh-CN") === "zh-CN";
  if (input.userSteeredDuringExec) {
    return {
      type: "enter_plan",
      reason: isZh
        ? "用户在执行阶段插话发出了新的引导要求，已交回 Planner 复核。"
        : "The user injected mid-execution steered guidance; returning to Planner for review.",
    };
  }
  if (input.hasTurnFailure) {
    return null;
  }
  if (input.reviewDueTriggered && !input.lastStageHadText) {
    return {
      type: "enter_plan",
      reason: isZh
        ? "执行阶段已触发周期复核且尚未向用户输出最终总结，已自动交回 Planner 核对进度并续派剩余步骤。"
        : "Periodic review cadence triggered without a final user summary; returning to Planner to verify progress and continue remaining steps.",
    };
  }
  if (!input.lastStageHadText) {
    return {
      type: "enter_plan",
      reason: isZh
        ? "执行阶段未输出面向用户的最终回复即提前结束，已自动交回 Planner 核对现状并决定继续执行或总结。"
        : "The Executor ended without producing a user-facing summary; returning to Planner to inspect state and resume or summarize.",
    };
  }
  return null;
}
