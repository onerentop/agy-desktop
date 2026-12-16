import type { Session } from "@agy-desktop/shared";
import { sharedTurnTaintTracker } from "../security/taintGuard.ts";
import { runVerificationGate } from "../security/verificationGateService.ts";
import {
  type IdleWakeupDelivery,
  resolveTeamProjectKey,
  type TeamCoordinationService,
} from "../teamCoordinationService.ts";
import {
  asBoolean,
  asNumber,
  asString,
  asStringArray,
  asTeamTaskStatus,
  type SessionOrchestrationDeps,
  stripInternalHtmlComments,
} from "./orchestrationHelpers.ts";

export interface OrchestrationTeamContext {
  deps: SessionOrchestrationDeps;
  requireLiveCaller: (callerSessionId: string | null) => Promise<Session>;
}

function requireTeamService(deps: SessionOrchestrationDeps): TeamCoordinationService {
  if (!deps.teamCoordination) {
    throw new Error("Team coordination service is unavailable.");
  }
  return deps.teamCoordination;
}

/**
 * A session that has ingested external/untrusted content must not assign or auto-wake Bots: the woken
 * Bot runs in its own untainted session (often `auto`), which would launder prompt injection past the
 * taint guard. Assignment from tainted sessions requires a human via the Org board.
 */
function assertUntaintedForBotAssignment(callerSessionId: string, args: Record<string, unknown>) {
  const touchesAssignment =
    (args.assigneeBotId !== undefined &&
      args.assigneeBotId !== null &&
      args.assigneeBotId !== "") ||
    args.autoWakeOnAssign === true;
  if (touchesAssignment && sharedTurnTaintTracker.getState(callerSessionId).tainted) {
    throw new Error(
      "This session has read external content (taint guard active); assigning or auto-waking Bots is blocked. Ask the user to assign the ticket from the Org & Tickets board.",
    );
  }
}

export async function executeTeamTaskCreate(
  ctx: OrchestrationTeamContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const team = requireTeamService(ctx.deps);
  const title = asString(args.title)?.trim();
  if (!title) throw new Error("'title' is required.");
  assertUntaintedForBotAssignment(caller.id, args);
  const claimForSelf = asBoolean(args.claimForSelf) ?? false;
  const files = asStringArray(args.files);
  const blockedBy = asStringArray(args.blockedBy);

  const task = team.createTask({
    projectId: caller.projectId,
    title,
    description: asString(args.description) ?? "",
    files,
    blockedBy,
    createdBySessionId: caller.id,
    ownerSessionId: null,
    ownerTitle: null,
    goalSummary: asString(args.goalSummary) ?? "",
    parentGoalId: asString(args.parentGoalId) ?? null,
    assigneeBotId: asString(args.assigneeBotId) ?? null,
    autoWakeOnAssign: asBoolean(args.autoWakeOnAssign),
    verificationCommand: asString(args.verificationCommand) ?? "",
  });

  if (claimForSelf) {
    const claimRes = team.claimTask({
      taskId: task.id,
      sessionId: caller.id,
      sessionTitle: caller.title,
      expectedProjectKey: resolveTeamProjectKey(caller.projectId),
      claimFiles: true,
    });
    return {
      task: claimRes.task ?? task,
      claimed: claimRes.ok,
      ...(claimRes.conflicts ? { conflicts: claimRes.conflicts } : {}),
      ...(claimRes.error ? { warning: claimRes.error } : {}),
    };
  }

  return { task };
}
export async function executeTeamTaskList(
  ctx: OrchestrationTeamContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const team = requireTeamService(ctx.deps);
  const snap = team.getSnapshot(caller.projectId);
  const statusFilter = asTeamTaskStatus(args.status);
  const tasks = statusFilter ? snap.tasks.filter((t) => t.status === statusFilter) : snap.tasks;
  return {
    projectKey: snap.projectKey,
    currentSessionId: caller.id,
    tasks,
    fileClaims: snap.fileClaims,
    idleSubscriptions: snap.idleSubscriptions,
  };
}
export async function executeTeamTaskClaim(
  ctx: OrchestrationTeamContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const team = requireTeamService(ctx.deps);
  const taskId = asString(args.taskId)?.trim();
  if (!taskId) throw new Error("'taskId' is required.");
  return team.claimTask({
    taskId,
    sessionId: caller.id,
    sessionTitle: caller.title,
    expectedProjectKey: resolveTeamProjectKey(caller.projectId),
    force: asBoolean(args.force) ?? false,
    claimFiles: true,
  });
}
export async function executeTeamTaskUpdate(
  ctx: OrchestrationTeamContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const team = requireTeamService(ctx.deps);
  const taskId = asString(args.taskId)?.trim();
  if (!taskId) throw new Error("'taskId' is required.");
  assertUntaintedForBotAssignment(caller.id, args);
  const status = asTeamTaskStatus(args.status);
  const files = args.files !== undefined ? asStringArray(args.files) : undefined;
  const blockedBy = args.blockedBy !== undefined ? asStringArray(args.blockedBy) : undefined;
  const existingTask = team.getTask(taskId);
  const effectiveVerificationCmd = (
    asString(args.verificationCommand) ??
    existingTask?.verificationCommand ??
    ""
  ).trim();

  // Deterministic Verification Gate: block rubber-stamp `completed` transitions unless command exits 0
  if (status === "completed" && effectiveVerificationCmd) {
    let cwd = caller.worktreePath?.trim() || "";
    if (!cwd && caller.projectId) {
      const projects = await ctx.deps.listProjects().catch(() => []);
      cwd = projects.find((p) => p.id === caller.projectId)?.rootPath?.trim() ?? "";
    }
    const gateResult = await runVerificationGate({
      command: effectiveVerificationCmd,
      cwd,
    });
    team.recordTaskVerificationResult(taskId, gateResult);
    if (gateResult.status !== "passed") {
      const heldTask = team.updateTask({
        taskId,
        expectedProjectKey: resolveTeamProjectKey(caller.projectId),
        status: "in_progress",
        notes: asString(args.notes),
        verificationCommand:
          args.verificationCommand !== undefined ? asString(args.verificationCommand) : undefined,
      });
      return {
        verificationBlocked: true,
        verificationResult: gateResult,
        task: heldTask,
        message: `Deterministic Verification Gate FAILED (command: "${gateResult.command}", exitCode: ${String(gateResult.exitCode)}). Ticket remains "in_progress" and downstream tickets stay locked. Fix the reported errors and re-run team_task_update(status="completed").`,
      };
    }
  }

  const { task, unlockedTasks } = team.updateTaskWithEffects({
    taskId,
    expectedProjectKey: resolveTeamProjectKey(caller.projectId),
    status,
    notes: asString(args.notes),
    files,
    blockedBy,
    goalSummary: asString(args.goalSummary),
    parentGoalId:
      args.parentGoalId !== undefined ? (asString(args.parentGoalId) ?? null) : undefined,
    assigneeBotId:
      args.assigneeBotId !== undefined ? (asString(args.assigneeBotId) ?? null) : undefined,
    autoWakeOnAssign: asBoolean(args.autoWakeOnAssign),
    verificationCommand:
      args.verificationCommand !== undefined ? asString(args.verificationCommand) : undefined,
    ownerSessionId: status === "in_progress" ? caller.id : undefined,
    ownerTitle: status === "in_progress" ? caller.title : undefined,
    releaseFilesOnComplete: true,
  });
  return {
    task,
    ...(unlockedTasks.length > 0
      ? {
          unlockedTasks: unlockedTasks.map((t) => ({
            id: t.id,
            title: t.title,
            status: t.status,
            files: t.files,
          })),
        }
      : {}),
  };
}
export async function executeTeamClaimFiles(
  ctx: OrchestrationTeamContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const team = requireTeamService(ctx.deps);
  const files = asStringArray(args.files);
  if (files.length === 0) throw new Error("'files' must be a non-empty array of relative paths.");
  const ttlMinutes = asNumber(args.ttlMinutes);
  return team.claimFiles({
    projectId: caller.projectId,
    sessionId: caller.id,
    sessionTitle: caller.title,
    files,
    reason: asString(args.reason) ?? "",
    ttlMs: ttlMinutes ? ttlMinutes * 60 * 1000 : undefined,
    force: asBoolean(args.force) ?? false,
  });
}
export async function executeTeamReleaseFiles(
  ctx: OrchestrationTeamContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  const team = requireTeamService(ctx.deps);
  const files = args.files !== undefined ? asStringArray(args.files) : undefined;
  return team.releaseFiles({
    projectId: caller.projectId,
    sessionId: caller.id,
    files,
  });
}
export async function executeWorkspaceRepoMap(
  ctx: OrchestrationTeamContext,
  callerSessionId: string | null,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const caller = await ctx.requireLiveCaller(callerSessionId);
  if (!ctx.deps.buildRepoMap) {
    throw new Error("RepoMap engine is unavailable in this runtime.");
  }
  let projectPath = caller.worktreePath?.trim() || "";
  if (!projectPath && caller.projectId) {
    const projects = await ctx.deps.listProjects();
    projectPath = projects.find((p) => p.id === caller.projectId)?.rootPath?.trim() ?? "";
  }
  if (!projectPath) {
    throw new Error("Calling session is not bound to a local workspace folder.");
  }
  const focusFiles = asStringArray(args.focusFiles);
  const maxTokens = asNumber(args.maxTokens) ?? 1200;
  const map = await ctx.deps.buildRepoMap({ projectPath, focusFiles, maxTokens });
  return { ...map };
}

export async function dispatchIdleWakeupDeliveries(
  deps: SessionOrchestrationDeps,
  deliveries: IdleWakeupDelivery[],
): Promise<void> {
  for (const delivery of deliveries) {
    const subscriber = await deps.getSession(delivery.subscriberSessionId).catch(() => null);
    if (!subscriber || subscriber.archived) continue;

    let text = "";
    if (delivery.kind === "single") {
      const { entry } = delivery;
      const cleanedPreview = stripInternalHtmlComments(entry.replyPreview);
      const clipped =
        cleanedPreview.length > 2_000
          ? `${cleanedPreview.slice(0, 2_000)}\n...[truncated]`
          : cleanedPreview;
      text = [
        `[PEER SESSION IDLE NOTIFICATION — "${entry.title}"]`,
        `agy-context://v1/session/${entry.sessionId}`,
        `- Peer Session ID: \`${entry.sessionId}\``,
        `- Turn Status: \`${entry.status}\``,
        ...(entry.note ? [`- Watched Context: ${entry.note}`] : []),
        "",
        entry.status === "error"
          ? `Error: ${entry.error ?? "Unknown error"}`
          : clipped || "(Peer session finished without text output.)",
        "",
        `Use \`session_read(sessionId="${entry.sessionId}")\` if you need full details, or continue coordinating.`,
      ].join("\n");
    } else {
      const lines: string[] = [
        `[PEER BROADCAST BATCH SETTLED — ${delivery.entries.length} session(s) finished]`,
        `- Batch ID: \`${delivery.batchId}\``,
        "All peer sessions in this broadcast batch have settled. Review their consolidated results below:",
        "",
      ];
      for (const entry of delivery.entries) {
        const cleaned = stripInternalHtmlComments(entry.replyPreview);
        const clipped =
          cleaned.length > 1_400 ? `${cleaned.slice(0, 1_400)}\n...[truncated]` : cleaned;
        lines.push(`### "${entry.title}" (\`${entry.sessionId}\` · \`${entry.status}\`)`);
        lines.push(`agy-context://v1/session/${entry.sessionId}`);
        lines.push(
          entry.status === "error"
            ? `Error: ${entry.error ?? "Unknown error"}`
            : clipped || "(Peer session finished without text output.)",
        );
        lines.push("");
      }
      lines.push(
        "Use `session_read(sessionId=...)` if you need fuller details from any peer, or synthesize and continue.",
      );
      text = lines.join("\n");
    }

    void deps
      .sendPrompt({
        sessionId: delivery.subscriberSessionId,
        text,
      })
      .catch(() => {});
  }
}
