import {
  type AppConfig,
  clampPermissionMode,
  type MemoryBotProfile,
  resolveBotPermissionCeiling,
  type Session,
  type TeamTaskItem,
} from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import type { TeamCoordinationService } from "../teamCoordinationService.ts";

const wakeSessionResolveQueue = new Map<string, Promise<unknown>>();

/**
 * Serializes "find-or-create the Bot's execution session" per Bot + project so concurrent wake-ups
 * (e.g. several tickets unlocked at once) reuse a single session instead of racing `session.create`.
 */
async function withWakeSessionLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = wakeSessionResolveQueue.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  wakeSessionResolveQueue.set(key, tail);
  try {
    return await run;
  } finally {
    if (wakeSessionResolveQueue.get(key) === tail) {
      wakeSessionResolveQueue.delete(key);
    }
  }
}

export interface BotWakeupDeps {
  host: RustHostClient;
  teamCoordination: TeamCoordinationService;
  getConfig: () => Promise<AppConfig>;
  sendPrompt: (input: { sessionId: string; text: string }) => Promise<{ turnId: string }>;
  emitEvent?: (event: { type: "sessions_updated"; sessionId?: string }) => void;
}

export function buildTaskWakeupPrompt(input: {
  task: TeamTaskItem;
  bot: MemoryBotProfile;
  managerBot: MemoryBotProfile | null;
  ancestors: ReadonlyArray<{ id: string; title: string; goalSummary: string }>;
  completedDependencies: ReadonlyArray<{ id: string; title: string; notes: string }>;
  trigger: "assigned" | "unlocked";
  isZh: boolean;
  repoMapMarkdown?: string;
}): string {
  const {
    task,
    bot,
    managerBot,
    ancestors,
    completedDependencies,
    trigger,
    isZh,
    repoMapMarkdown,
  } = input;
  const lines: string[] = [];

  if (isZh) {
    lines.push(
      `[工单自动唤醒 · ${trigger === "unlocked" ? "前置依赖已全部完成解锁" : "新任务指派"} · 接收人：${bot.name}${bot.roleTitle ? `（${bot.roleTitle}）` : ""}]`,
    );
    lines.push(`- 工单 ID：\`${task.id}\``);
    lines.push(`- 工单标题：${task.title}`);
    if (task.goalSummary) {
      lines.push(`- 顶层目标血缘（Goal Ancestry）：${task.goalSummary}`);
    }
    if (ancestors.length > 0) {
      lines.push(
        `- 目标继承链：${ancestors.map((a) => `[${a.id}] ${a.title}（${a.goalSummary}）`).join(" → ")}`,
      );
    }
    if (task.files.length > 0) {
      lines.push(`- 锁定文件范围：${task.files.join(", ")}`);
    }
    if (task.verificationCommand) {
      lines.push(`- 确定性验收门禁（结单前自动校验退出码=0）：\`${task.verificationCommand}\``);
    }
    if (task.description) {
      lines.push(`\n## 工单要求\n${task.description}`);
    }
    if (completedDependencies.length > 0) {
      lines.push("\n## 上游已完成依赖产出");
      for (const dep of completedDependencies) {
        lines.push(`- **${dep.title}** (\`${dep.id}\`): ${dep.notes || "已完成"}`);
      }
    }
    lines.push("\n## 执行与汇报协议");
    lines.push(
      "1. 你已通过原子认领机制锁定本工单，请直接着手执行并验证结果，不要偏离上述目标血缘。",
    );
    lines.push(
      `2. 完成后请调用 \`team_task_update(taskId="${task.id}", status="completed", notes="简明修复/验收摘要")\` 自动解锁下游工单${task.verificationCommand ? `（服务端将自动运行 \`${task.verificationCommand}\` 门禁校验，未通过会被拦截打回）` : ""}。`,
    );
    if (managerBot) {
      lines.push(
        `3. 若遇阻塞或需架构/风险拍板，请先通过 \`ask_bot\` 咨询直属上级「${managerBot.name}」（\`${managerBot.id}\`）；若仍无法解决，输出 \`[ESCALATE_HUMAN]\` 升级董事会（用户）。`,
      );
    } else {
      lines.push("3. 若触及高危红线或无法自动收敛，请输出 `[ESCALATE_HUMAN]` 升级用户决策。");
    }
    if (repoMapMarkdown?.trim()) {
      lines.push(
        `\n## 代码库关键符号地图（Personalized PageRank RepoMap）\n${repoMapMarkdown.trim()}`,
      );
    }
    return lines.join("\n");
  }

  lines.push(
    `[AUTONOMOUS TICKET WAKE · ${trigger === "unlocked" ? "Dependencies Unlocked" : "Assigned"} · Assignee: ${bot.name}${bot.roleTitle ? ` (${bot.roleTitle})` : ""}]`,
  );
  lines.push(`- Ticket ID: \`${task.id}\``);
  lines.push(`- Title: ${task.title}`);
  if (task.goalSummary) {
    lines.push(`- Goal Ancestry: ${task.goalSummary}`);
  }
  if (ancestors.length > 0) {
    lines.push(
      `- Lineage: ${ancestors.map((a) => `[${a.id}] ${a.title} (${a.goalSummary})`).join(" -> ")}`,
    );
  }
  if (task.files.length > 0) {
    lines.push(`- Claimed Files: ${task.files.join(", ")}`);
  }
  if (task.description) {
    lines.push(`\n## Specification\n${task.description}`);
  }
  if (completedDependencies.length > 0) {
    lines.push("\n## Completed Upstream Dependencies");
    for (const dep of completedDependencies) {
      lines.push(`- **${dep.title}** (\`${dep.id}\`): ${dep.notes || "Completed"}`);
    }
  }
  lines.push("\n## Execution & Escalation Protocol");
  lines.push(
    `1. Complete the ticket cleanly and call \`team_task_update(taskId="${task.id}", status="completed", notes="summary")\` to unlock downstream tickets.`,
  );
  if (managerBot) {
    lines.push(
      `2. If blocked, consult your direct manager "${managerBot.name}" (\`${managerBot.id}\`) via \`ask_bot\` before emitting \`[ESCALATE_HUMAN]\`.`,
    );
  } else {
    lines.push("2. If blocked by a hard safety guardrail, emit `[ESCALATE_HUMAN]`.");
  }
  return lines.join("\n");
}

/**
 * Paperclip-inspired Wake-on-Assignment executor:
 *   1. Verifies Bot exists and is not paused (budget or Board pause).
 *   2. Resolves or creates a project-scoped execution session for the assignee Bot.
 *   3. Atomically claims the ticket & its file locks (aborting safely on conflict).
 *   4. Injects Goal Ancestry + upstream dependency notes + reporting line and triggers `sendPrompt`.
 */
export async function wakeAssignedBotForTask(
  deps: BotWakeupDeps,
  input: { task: TeamTaskItem; trigger: "assigned" | "unlocked" },
): Promise<{ ok: boolean; sessionId?: string; turnId?: string; reason?: string }> {
  const { task, trigger } = input;
  const assigneeId = task.assigneeBotId?.trim();
  if (!assigneeId || task.autoWakeOnAssign === false) {
    return { ok: false, reason: "no_auto_wake_assignee" };
  }
  if (task.status !== "open") {
    return { ok: false, reason: `task_not_open:${task.status}` };
  }
  if (deps.teamCoordination.getUnresolvedBlockers(task).length > 0) {
    return { ok: false, reason: "blocked_by_dependencies" };
  }

  try {
    const cfg = await deps.getConfig();
    const bots = cfg.longTermMemory?.bots ?? [];
    const bot = bots.find((b) => b.id === assigneeId) ?? null;
    if (!bot) {
      const msg = `Assigned Bot "${assigneeId}" not found in configuration.`;
      deps.teamCoordination.recordTaskWakeResult(task.id, { ok: false, error: msg });
      return { ok: false, reason: msg };
    }
    if (bot.paused) {
      const msg = `Bot「${bot.name}」当前已暂停（预算熔断或董事会手动暂停），跳过自动唤醒。`;
      deps.teamCoordination.recordTaskWakeResult(task.id, { ok: false, error: msg });
      return { ok: false, reason: msg };
    }

    const projectId = task.projectKey === "global" ? null : task.projectKey;
    const targetSession: Session = await withWakeSessionLock(
      `${bot.id}::${projectId ?? "global"}`,
      async () => {
        const allSessions = await deps.host.call("session.list", { includeArchived: false });
        const existingBotSessions = allSessions
          .filter(
            (s) =>
              !s.archived &&
              !s.isScheduled &&
              !s.parentSessionId &&
              !s.workerRole &&
              s.botId === bot.id &&
              (s.projectId ?? null) === projectId &&
              (!s.participantBotIds || s.participantBotIds.length < 2),
          )
          .sort((a, b) => b.updatedAt - a.updatedAt);
        const existing = existingBotSessions[0];
        if (existing) return existing;

        // Unbound (global) tickets have no repo boundary: cap at the `accept-edits` unattended
        // baseline (same rule as `resolveWorkflowNodePermissionMode`) instead of `auto`.
        const permMode = clampPermissionMode(
          clampPermissionMode("auto", resolveBotPermissionCeiling(bot)),
          projectId ? null : "accept-edits",
        );
        const created = await deps.host.call("session.create", {
          projectId,
          title: `${bot.name} · ${task.title}`.slice(0, 80),
          botId: bot.id,
          mode: "agent",
          permissionMode: permMode,
          backendId: bot.backendId ?? undefined,
          modelId: bot.modelId ?? undefined,
        });
        deps.emitEvent?.({ type: "sessions_updated", sessionId: created.id });
        return created;
      },
    );

    // Atomic ticket checkout + cooperative file claim check before launching the Bot turn
    const claimRes = deps.teamCoordination.claimTask({
      taskId: task.id,
      sessionId: targetSession.id,
      sessionTitle: targetSession.title,
      expectedProjectKey: task.projectKey,
      claimFiles: true,
    });
    if (!claimRes.ok) {
      const errMsg = claimRes.error ?? "Atomic checkout rejected";
      deps.teamCoordination.recordTaskWakeResult(task.id, { ok: false, error: errMsg });
      return { ok: false, reason: errMsg };
    }

    const { ancestors, completedDependencies } = deps.teamCoordination.buildGoalAncestryChain(
      task.id,
    );
    const managerBot = bot.reportsToBotId
      ? (bots.find((b) => b.id === bot.reportsToBotId) ?? null)
      : null;
    const isZh = (cfg.locale ?? "zh-CN") === "zh-CN";
    let repoMapMarkdown = "";
    if (projectId) {
      const rawProjects = await deps.host
        .call("project.list", { includeArchived: true })
        .catch(() => []);
      const projects = Array.isArray(rawProjects) ? rawProjects : [];
      const projectPath =
        targetSession.worktreePath?.trim() ||
        projects.find((p) => p.id === projectId)?.rootPath?.trim() ||
        "";
      if (projectPath) {
        const repoMap = await deps.host
          .call("files.repoMap", {
            projectPath,
            focusFiles: (claimRes.task ?? task).files,
            maxTokens: 900,
          })
          .catch(() => null);
        repoMapMarkdown = repoMap?.markdown ?? "";
      }
    }
    const prompt = buildTaskWakeupPrompt({
      task: claimRes.task ?? task,
      bot,
      managerBot,
      ancestors,
      completedDependencies,
      trigger,
      isZh,
      repoMapMarkdown,
    });

    let sent: { turnId: string };
    try {
      sent = await deps.sendPrompt({ sessionId: targetSession.id, text: prompt });
    } catch (sendErr) {
      // Roll back the atomic checkout so the ticket is not stranded `in_progress` with zombie file
      // locks when the Bot turn never started (budget breaker, compaction in progress, runtime error).
      try {
        deps.teamCoordination.updateTaskWithEffects({ taskId: task.id, status: "open" });
      } catch {
        // Task may have been deleted concurrently; nothing left to roll back.
      }
      throw sendErr;
    }
    deps.teamCoordination.recordTaskWakeResult(task.id, { ok: true });
    deps.emitEvent?.({ type: "sessions_updated", sessionId: targetSession.id });
    return { ok: true, sessionId: targetSession.id, turnId: sent.turnId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    deps.teamCoordination.recordTaskWakeResult(task.id, { ok: false, error: msg });
    return { ok: false, reason: msg };
  }
}
