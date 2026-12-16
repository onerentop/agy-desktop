import type {
  AcpNormalizedEvent,
  AppConfig,
  SendPromptInput,
  Session,
  TranscriptBlock,
} from "@agy-desktop/shared";
import { clampPermissionMode, resolveBotPermissionCeiling } from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import {
  detectRoundtableConvergence,
  dispatchMultiBotGroupPrompt,
  mirrorGroupTurnToBotDialog,
} from "./botTurnHelpers.ts";

export { detectRoundtableConvergence };

/** Narrows the turn runner deps to the runtime hooks the group dispatcher needs. */
export function pickGroupRuntimeDeps(deps: {
  host: RustHostClient;
  emitEvent: (event: AcpNormalizedEvent) => void;
  cancelTurn?: (sessionId: string) => Promise<void>;
}) {
  return {
    host: deps.host,
    emitEvent: deps.emitEvent,
    ...(deps.cancelTurn ? { cancelTurn: deps.cancelTurn } : {}),
  };
}

function extractTurnText(blocks: TranscriptBlock[], turnId: string): string {
  return blocks
    .filter((b) => b.turnId === turnId && b.role === "assistant" && b.kind === "text")
    .map((b) => (typeof b.payload.text === "string" ? b.payload.text : ""))
    .join("\n")
    .trim();
}

export async function dispatchGroupPromptWithRuntime(args: {
  host: RustHostClient;
  emitEvent: (event: AcpNormalizedEvent) => void;
  input: SendPromptInput;
  session: Session;
  cfg: AppConfig;
  executeTurn: (
    input: SendPromptInput,
    onComplete?: (res: { status: "completed" | "cancelled" | "error"; error?: string }) => void,
    opts?: {
      overrideBotId?: string | null;
      skipUserMessageBlock?: boolean;
      extraPromptPrefix?: string;
    },
    prefetchedSession?: Session,
  ) => Promise<{ turnId: string }>;
  runTurnAndWait: (
    input: SendPromptInput,
    opts?: {
      overrideBotId?: string | null;
      skipUserMessageBlock?: boolean;
      extraPromptPrefix?: string;
    },
  ) => Promise<{ turnId: string; status: "completed" | "cancelled" | "error"; error?: string }>;
  /** Interrupts a hidden blind-review worker session when the primary group turn is cancelled. */
  cancelTurn?: (sessionId: string) => Promise<void>;
}): Promise<{ turnId: string } | null> {
  const isZh = (args.cfg.locale ?? "zh-CN") === "zh-CN";

  return await dispatchMultiBotGroupPrompt({
    input: args.input,
    session: args.session,
    cfg: args.cfg,
    getSession: (id) => args.host.call("session.get", { id }),
    listTranscript: (sessionId) => args.host.call("transcript.list", { sessionId }),
    onBotReplyMirror: (entry) =>
      mirrorGroupTurnToBotDialog({ host: args.host, emitEvent: args.emitEvent }, entry),
    onRoundtableConverged: async ({ round, maxRounds, speakerName, signal }) => {
      const text = isZh
        ? `[圆桌自动收敛] 第 ${round}/${maxRounds} 轮已由「${speakerName}」签发 ${signal}，自动结束剩余轮次以节省 Token。`
        : `[Roundtable Early Stop] "${speakerName}" emitted ${signal} in round ${round}/${maxRounds}; remaining rounds skipped.`;
      await args.host
        .call("transcript.appendBlock", {
          sessionId: args.session.id,
          turnId: null,
          role: "system",
          kind: "text",
          payload: { text, roundtableConverged: true, convergenceSignal: signal },
        })
        .catch(() => {});
      args.emitEvent({ type: "sessions_updated", sessionId: args.session.id });
    },
    runParallelBlindPeers: async (peers, buildPrefix, meta) => {
      const signal = meta.signal;
      const activeWorkerIds = new Set<string>();
      const onAbort = () => {
        for (const workerId of activeWorkerIds) {
          void args.cancelTurn?.(workerId).catch(() => {});
        }
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      const existingWorkers = await args.host
        .call("orchestrator.listWorkers", { parentSessionId: args.session.id })
        .catch(() => []);

      const results = await Promise.all(
        peers.map(async (bot) => {
          const workerRoleKey = `blind-review:${bot.id}`;
          let workerSession =
            existingWorkers.find((w) => !w.archived && w.workerRole === workerRoleKey) ?? null;

          try {
            if (signal?.aborted) return { bot, ok: false, replyText: "" };
            if (!workerSession) {
              workerSession = await args.host.call("orchestrator.spawnWorker", {
                parentSessionId: args.session.id,
                role: workerRoleKey,
                task: args.input.text.slice(0, 240),
                mode: "agent",
                permissionMode: clampPermissionMode(
                  args.session.permissionMode,
                  resolveBotPermissionCeiling(bot),
                ),
                backendId: bot.backendId ?? undefined,
                modelId: bot.modelId ?? undefined,
              });
              await args.host
                .call("session.update", {
                  id: workerSession.id,
                  title: `${bot.name} · ${isZh ? "并发盲审" : "Blind Pass"}`.slice(0, 80),
                  botId: bot.id,
                })
                .catch(() => {});
            }

            const worker = workerSession;
            activeWorkerIds.add(worker.id);
            const markWorkerCancelled = async (): Promise<void> => {
              await args.host
                .call("orchestrator.updateWorkerStatus", {
                  sessionId: worker.id,
                  status: "cancelled",
                })
                .catch(() => {});
            };

            await args.host
              .call("orchestrator.updateWorkerStatus", {
                sessionId: worker.id,
                status: "running",
              })
              .catch(() => {});

            // Synchronous check right before launching: `runTurnAndWait` registers the starting
            // session before its first await, so any later abort is routed through `cancelTurn`.
            if (signal?.aborted) {
              activeWorkerIds.delete(worker.id);
              await markWorkerCancelled();
              return { bot, ok: false, replyText: "" };
            }

            const step = await args.runTurnAndWait(
              { sessionId: worker.id, text: args.input.text },
              {
                overrideBotId: bot.id,
                extraPromptPrefix: buildPrefix(bot),
              },
            );
            activeWorkerIds.delete(worker.id);
            if (step.status === "cancelled" || signal?.aborted) {
              await markWorkerCancelled();
              return { bot, ok: false, replyText: "" };
            }

            // Failed worker turns must never leak truncated output into the group room or the
            // Round 2 cross-critique context.
            if (step.status !== "completed") {
              await args.host
                .call("orchestrator.updateWorkerStatus", {
                  sessionId: worker.id,
                  status: "failed",
                  summary: step.error?.slice(0, 200) || null,
                })
                .catch(() => {});
              return { bot, ok: false, replyText: "" };
            }

            const workerBlocks = await args.host
              .call("transcript.list", { sessionId: worker.id })
              .catch(() => []);
            const replyText = extractTurnText(workerBlocks, step.turnId);

            await args.host
              .call("orchestrator.updateWorkerStatus", {
                sessionId: worker.id,
                status: "completed",
                summary: replyText.slice(0, 200) || null,
              })
              .catch(() => {});

            if (signal?.aborted) {
              return { bot, ok: false, replyText: "" };
            }

            if (replyText) {
              await args.host
                .call("transcript.appendBlock", {
                  sessionId: args.session.id,
                  turnId: null,
                  role: "assistant",
                  kind: "text",
                  payload: {
                    text: replyText,
                    speakerBotId: bot.id,
                    speakerBotName: bot.name,
                    parallelBlindPass: true,
                  },
                })
                .catch(() => {});
              args.emitEvent({ type: "sessions_updated", sessionId: args.session.id });
              await mirrorGroupTurnToBotDialog(
                { host: args.host, emitEvent: args.emitEvent },
                {
                  groupSession: args.session,
                  bot,
                  userPromptText: args.input.text,
                  assistantReplyText: replyText,
                  roundLabel: meta.roundLabel,
                  isZh,
                },
              );
            }

            return { bot, ok: true, replyText };
          } catch {
            return { bot, ok: false, replyText: "" };
          }
        }),
      );
      signal?.removeEventListener("abort", onAbort);

      return results;
    },
    executeTurn: args.executeTurn,
    runTurnAndWait: args.runTurnAndWait,
  });
}
