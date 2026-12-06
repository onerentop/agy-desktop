import {
  type AcpNormalizedEvent,
  clampPermissionMode,
  isSilentHeartbeatReply,
  type PermissionMode,
  resolveBotPermissionCeiling,
  type ScheduledRun,
  type ScheduledTask,
  type ScheduledTriggerResult,
  type ScheduleKind,
  type SessionMode,
  type SessionStrategy,
} from "@agy-desktop/shared";
import type { AgentBridge } from "./agentBridge.ts";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import type { RustHostClient } from "./hostClient.ts";
import { computeNextRunAt, parseCronExpr, validateScheduledExecutionMode } from "./scheduleCalc.ts";

const TICK_INTERVAL_MS = 30_000;

export type ScheduledProactiveAlertHandler = (payload: {
  task: ScheduledTask;
  sessionId: string;
  botId: string | null;
  botName: string | null;
  summary: string;
}) => Promise<void> | void;

export class SchedulerService {
  private readonly host: RustHostClient;
  private readonly agent: AgentBridge;
  private readonly emitEvent: (event: AcpNormalizedEvent) => void;
  private readonly logger?: DiagnosticsLogger;
  private proactiveAlertHandler: ScheduledProactiveAlertHandler | null = null;
  private readonly runningTaskIds = new Set<string>();
  private readonly activeSessionByTaskId = new Map<string, string>();
  private ticking = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: {
    host: RustHostClient;
    agent: AgentBridge;
    emitEvent: (event: AcpNormalizedEvent) => void;
    logger?: DiagnosticsLogger;
  }) {
    this.host = options.host;
    this.agent = options.agent;
    this.emitEvent = options.emitEvent;
    this.logger = options.logger;
  }

  setProactiveAlertHandler(handler: ScheduledProactiveAlertHandler | null): void {
    this.proactiveAlertHandler = handler;
  }

  start(): void {
    if (this.timer) return;
    void this.reconcileOnStartup();
    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const sessionId of this.activeSessionByTaskId.values()) {
      void this.agent.cancelTurn(sessionId).catch(() => {});
    }
  }

  /**
   * On app startup, only schedule FUTURE triggers — never backfill missed runs while app was closed.
   */
  async reconcileOnStartup(): Promise<void> {
    try {
      const tasks = await this.host.call("schedule.list", {});
      this.logger?.log(
        "scheduler",
        "info",
        `Reconciling ${tasks.length} scheduled task(s) on startup`,
      );
      const now = Date.now();
      for (const task of tasks) {
        if (!task.enabled || task.scheduleKind === "manual") {
          if (task.nextRunAt !== null) {
            await this.host.call("schedule.update", { id: task.id, nextRunAt: null });
          }
          continue;
        }
        if (task.nextRunAt === null || task.nextRunAt <= now) {
          try {
            const nextRunAt = computeNextRunAt(task, now);
            await this.host.call("schedule.update", { id: task.id, nextRunAt });
          } catch {
            // Invalid cron persisted externally — keep disabled/null next run
            await this.host.call("schedule.update", { id: task.id, nextRunAt: null });
          }
        }
      }
    } catch {
      // Non-fatal on startup
    }
  }

  async listTasks(): Promise<ScheduledTask[]> {
    return await this.host.call("schedule.list", {});
  }

  async listRuns(taskId: string, limit = 50): Promise<ScheduledRun[]> {
    return await this.host.call("schedule.listRuns", { taskId, limit });
  }

  previewNextRun(input: {
    scheduleKind: ScheduleKind;
    intervalMinutes?: number | null;
    timeOfDay?: string | null;
    weekdays?: number[];
    cronExpr?: string | null;
    enabled?: boolean;
  }): { ok: boolean; nextRunAt: number | null; error?: string } {
    if (input.scheduleKind === "cron") {
      const parsed = parseCronExpr(input.cronExpr ?? "");
      if (!parsed.ok) {
        return { ok: false, nextRunAt: null, error: parsed.error };
      }
    }
    try {
      const nextRunAt = computeNextRunAt({ ...input, enabled: input.enabled ?? true }, Date.now());
      return { ok: true, nextRunAt };
    } catch (err) {
      return {
        ok: false,
        nextRunAt: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async createTask(input: {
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
  }): Promise<ScheduledTask> {
    if (!input.name.trim()) throw new Error("Task name is required");
    if (!input.prompt.trim()) throw new Error("Prompt is required");
    if (input.scheduleKind === "cron") {
      const parsed = parseCronExpr(input.cronExpr ?? "");
      if (!parsed.ok) throw new Error(parsed.error);
    }

    const enabled = input.enabled ?? true;
    const nextRunAt = computeNextRunAt(
      {
        scheduleKind: input.scheduleKind,
        intervalMinutes: input.intervalMinutes,
        timeOfDay: input.timeOfDay,
        weekdays: input.weekdays,
        cronExpr: input.cronExpr,
        enabled,
      },
      Date.now(),
    );

    const created = await this.host.call("schedule.create", {
      ...input,
      enabled,
      nextRunAt,
    });
    this.emitEvent({ type: "scheduled_updated", taskId: created.id });
    return created;
  }

  async updateTask(input: {
    id: string;
    name?: string;
    projectId?: string | null;
    botId?: string | null;
    prompt?: string;
    scheduleKind?: ScheduleKind;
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
  }): Promise<ScheduledTask> {
    const existing = await this.host.call("schedule.get", { id: input.id });
    if (!existing) throw new Error(`Scheduled task not found: ${input.id}`);

    const mergedKind = input.scheduleKind ?? existing.scheduleKind;
    const mergedCron = input.cronExpr !== undefined ? input.cronExpr : existing.cronExpr;
    if (mergedKind === "cron") {
      const parsed = parseCronExpr(mergedCron ?? "");
      if (!parsed.ok) throw new Error(parsed.error);
    }

    const mergedEnabled = input.enabled !== undefined ? input.enabled : existing.enabled;
    const nextRunAt = computeNextRunAt(
      {
        scheduleKind: mergedKind,
        intervalMinutes:
          input.intervalMinutes !== undefined ? input.intervalMinutes : existing.intervalMinutes,
        timeOfDay: input.timeOfDay !== undefined ? input.timeOfDay : existing.timeOfDay,
        weekdays: input.weekdays !== undefined ? input.weekdays : existing.weekdays,
        cronExpr: mergedCron,
        enabled: mergedEnabled,
      },
      Date.now(),
    );

    const updated = await this.host.call("schedule.update", {
      ...input,
      nextRunAt,
    });
    this.emitEvent({ type: "scheduled_updated", taskId: updated.id });
    return updated;
  }

  async deleteTask(id: string): Promise<void> {
    const activeSessionId = this.activeSessionByTaskId.get(id);
    if (activeSessionId) {
      await this.agent.cancelTurn(activeSessionId).catch(() => {});
    }
    await this.host.call("schedule.delete", { id });
    this.emitEvent({ type: "scheduled_updated", taskId: id });
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const tasks = await this.host.call("schedule.list", {});
      const now = Date.now();
      for (const task of tasks) {
        if (!task.enabled || task.scheduleKind === "manual") continue;
        if (task.nextRunAt === null || task.nextRunAt > now) continue;

        // Immediately advance nextRunAt so we never double-fire on overlapping ticks
        let nextRunAt: number | null = null;
        try {
          nextRunAt = computeNextRunAt(task, now);
        } catch {
          nextRunAt = null;
        }
        await this.host.call("schedule.update", { id: task.id, nextRunAt });

        if (this.runningTaskIds.has(task.id)) {
          continue;
        }
        void this.triggerTask(task.id, "schedule");
      }
    } catch {
      // Non-fatal background ticker error
    } finally {
      this.ticking = false;
    }
  }

  async triggerTask(
    taskId: string,
    triggerKind: "schedule" | "manual",
  ): Promise<ScheduledTriggerResult> {
    if (this.runningTaskIds.has(taskId)) {
      return {
        ok: false,
        errorCode: "TASK_ALREADY_RUNNING",
        errorMessage: "This scheduled task is already running.",
      };
    }
    // Synchronously reserve before any awaits to prevent overlapping double-triggers
    this.runningTaskIds.add(taskId);

    let handedOff = false;
    try {
      const task = await this.host.call("schedule.get", { id: taskId });
      if (!task) {
        return {
          ok: false,
          errorCode: "TASK_NOT_FOUND",
          errorMessage: `Scheduled task not found: ${taskId}`,
        };
      }

      // Strict unattended safety guard: plan/goal require interactive approvals
      const modeCheck = validateScheduledExecutionMode(task.sessionMode);
      if (!modeCheck.ok) {
        const rejectedRun = await this.host.call("schedule.createRun", {
          taskId: task.id,
          sessionId: null,
          triggerKind,
          status: "rejected",
          errorCode: modeCheck.errorCode ?? null,
          errorMessage: modeCheck.errorMessage ?? null,
        });
        this.emitEvent({ type: "scheduled_updated", taskId: task.id });
        return {
          ok: false,
          errorCode: modeCheck.errorCode,
          errorMessage: modeCheck.errorMessage,
          run: rejectedRun,
        };
      }

      // Resolve bound Bot profile (if task is attached to a Bot Routine)
      const targetBotId = task.botId?.trim() || null;
      const appCfg = targetBotId ? await this.agent.getConfig().catch(() => null) : null;
      const boundBot = targetBotId
        ? (appCfg?.longTermMemory?.bots?.find((b) => b.id === targetBotId) ?? null)
        : null;
      const effectiveModelId = task.modelId ?? boundBot?.modelId ?? null;
      const effectiveBackendId = boundBot?.backendId ?? undefined;
      const effectivePermissionMode = clampPermissionMode(
        task.permissionMode,
        resolveBotPermissionCeiling(boundBot),
      );

      // Resolve or create scheduled session according to sessionStrategy
      let sessionId: string | null = null;
      if (task.sessionStrategy === "reuse" && task.boundSessionId) {
        const existingSession = await this.host
          .call("session.get", { id: task.boundSessionId })
          .catch(() => null);
        if (existingSession && !existingSession.archived) {
          sessionId = existingSession.id;
          await this.host
            .call("session.update", {
              id: existingSession.id,
              mode: task.sessionMode,
              permissionMode: effectivePermissionMode,
              modelId: effectiveModelId,
              thoughtLevel: task.thoughtLevel,
              ...(targetBotId ? { botId: targetBotId } : {}),
            })
            .catch(() => {});
        }
      }

      if (!sessionId) {
        const titlePrefix = boundBot ? `[Routine · ${boundBot.name}]` : "[Scheduled]";
        const createdSession = await this.host.call("session.create", {
          projectId: task.projectId,
          title: `${titlePrefix} ${task.name}`,
          mode: task.sessionMode,
          permissionMode: effectivePermissionMode,
          modelId: effectiveModelId,
          thoughtLevel: task.thoughtLevel,
          backendId: effectiveBackendId,
          botId: targetBotId,
          isScheduled: true,
          scheduledTaskId: task.id,
        });
        sessionId = createdSession.id;
        if (task.sessionStrategy === "reuse") {
          await this.host.call("schedule.update", {
            id: task.id,
            boundSessionId: sessionId,
          });
        }
      }

      const run = await this.host.call("schedule.createRun", {
        taskId: task.id,
        sessionId,
        triggerKind,
        status: "running",
      });

      this.activeSessionByTaskId.set(task.id, sessionId);
      this.emitEvent({ type: "scheduled_updated", taskId: task.id });
      handedOff = true;

      // Execute turn in background and record final status in SQLite
      const targetSessionId = sessionId;
      const boundBotName = boundBot?.name ?? null;
      const heartbeatPrefix = /\b(?:NO_REPLY|HEARTBEAT_OK)\b/i.test(task.prompt)
        ? undefined
        : "[Scheduled Routine · Heartbeat Protocol]\nIf the routine check finds everything healthy and nothing needs the user's attention, reply with exactly `NO_REPLY` to suppress notifications. Otherwise, provide a concise, actionable summary.\n---\n";
      void (async () => {
        try {
          const result = await this.agent.runTurnAndWait(
            {
              sessionId: targetSessionId,
              text: task.prompt,
            },
            heartbeatPrefix ? { extraPromptPrefix: heartbeatPrefix } : undefined,
          );
          if (result.status === "completed") {
            await this.host.call("schedule.finishRun", {
              runId: run.id,
              status: "completed",
            });
            // Heartbeat NO_REPLY suppression + proactive notification / IM alert dispatch
            const blocks = await this.host
              .call("transcript.list", { sessionId: targetSessionId })
              .catch(() => []);
            let finalAssistantText = "";
            for (let i = blocks.length - 1; i >= 0; i -= 1) {
              const b = blocks[i];
              if (b?.role === "assistant" && b.kind === "text" && b.turnId === result.turnId) {
                const t = typeof b.payload?.text === "string" ? b.payload.text.trim() : "";
                if (t) {
                  finalAssistantText = t;
                  break;
                }
              }
            }
            if (isSilentHeartbeatReply(finalAssistantText)) {
              this.logger?.log(
                "scheduler",
                "info",
                `Silent heartbeat suppressed for routine "${task.name}" (run=${run.id})`,
              );
            } else {
              const summary =
                finalAssistantText.length > 600
                  ? `${finalAssistantText.slice(0, 599).trimEnd()}…`
                  : finalAssistantText;
              const notifTitle = boundBotName
                ? `${boundBotName} · ${task.name}`
                : `Routine · ${task.name}`;
              await this.host
                .call("notification.create", {
                  kind: "scheduled",
                  title: notifTitle,
                  body: summary,
                  sessionId: targetSessionId,
                })
                .catch(() => {});
              if (this.proactiveAlertHandler) {
                await Promise.resolve(
                  this.proactiveAlertHandler({
                    task,
                    sessionId: targetSessionId,
                    botId: targetBotId,
                    botName: boundBotName,
                    summary,
                  }),
                ).catch((err) => {
                  this.logger?.log(
                    "scheduler",
                    "warn",
                    `Proactive alert push failed for routine "${task.name}": ${err instanceof Error ? err.message : String(err)}`,
                  );
                });
              }
            }
          } else {
            await this.host.call("schedule.finishRun", {
              runId: run.id,
              status: "failed",
              errorCode: result.status === "cancelled" ? "TURN_CANCELLED" : "TURN_ERROR",
              errorMessage: result.error ?? `Turn ended with status '${result.status}'`,
            });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await this.host
            .call("schedule.finishRun", {
              runId: run.id,
              status: "failed",
              errorCode: "EXECUTION_FAILED",
              errorMessage: message,
            })
            .catch(() => {});
        } finally {
          this.runningTaskIds.delete(task.id);
          this.activeSessionByTaskId.delete(task.id);
          this.emitEvent({ type: "scheduled_updated", taskId: task.id });
        }
      })();

      return { ok: true, run };
    } finally {
      if (!handedOff) {
        this.runningTaskIds.delete(taskId);
      }
    }
  }
}
