import { mergeNormalizedModelCatalog } from "@agy-desktop/shared";
import {
  closeTelemetryWaitWindowIfIdle,
  createEmptySessionTelemetry,
  openTelemetryWaitWindow,
  type SessionTelemetry,
  settleCompletedTurnTelemetry,
  settlePostToolNetworkWait,
} from "../../lib/contextUsageMetrics.ts";
import { i18n } from "../../lib/i18n.ts";
import { omitKey, resetActiveTurnTelemetry } from "./helpers.ts";
import {
  cancelScheduledStreamDeltaFlush,
  type PendingStreamDelta,
  pendingStreamDeltas,
  scheduleStreamDeltaFlush,
  storeRuntime,
} from "./runtime.ts";
import type { AppSliceCreator, EventSlice, LiveProcessItem, LiveToolCall } from "./types.ts";

export const createEventSlice: AppSliceCreator<EventSlice> = (set, get) => ({
  handleAgentEvent: (event) => {
    const flushPendingDeltas = (onlySessionId?: string) => {
      if (pendingStreamDeltas.size === 0) return;
      if (onlySessionId && !pendingStreamDeltas.has(onlySessionId)) return;

      const batch: Array<[string, PendingStreamDelta]> = [];
      if (onlySessionId) {
        const entry = pendingStreamDeltas.get(onlySessionId);
        if (entry) {
          pendingStreamDeltas.delete(onlySessionId);
          batch.push([onlySessionId, entry]);
        }
        if (pendingStreamDeltas.size === 0) {
          cancelScheduledStreamDeltaFlush();
        }
      } else {
        cancelScheduledStreamDeltaFlush();
        for (const pair of pendingStreamDeltas.entries()) {
          batch.push(pair);
        }
        pendingStreamDeltas.clear();
      }
      if (batch.length === 0) return;

      set((s) => {
        const nextRunning = { ...s.runningSessions };
        let nextTurnStarted = s.turnStartedAtBySession;
        let nextStreamText = s.streamingTextBySession;
        let nextStreamThinking = s.streamingThinkingBySession;
        let nextStreamTimeline = s.streamingTimelineBySession;
        const nextTelemetry = { ...s.telemetryBySession };

        for (const [sid, delta] of batch) {
          const prevTel = nextTelemetry[sid] ?? createEmptySessionTelemetry();
          const turnStart = prevTel.activeTurnStartedAt ?? nextTurnStarted[sid] ?? delta.firstAt;
          nextRunning[sid] = true;
          if (!nextTurnStarted[sid]) {
            if (nextTurnStarted === s.turnStartedAtBySession) {
              nextTurnStarted = { ...s.turnStartedAtBySession };
            }
            nextTurnStarted[sid] = turnStart;
          }

          if (delta.text) {
            if (nextStreamText === s.streamingTextBySession) {
              nextStreamText = { ...s.streamingTextBySession };
            }
            nextStreamText[sid] = (nextStreamText[sid] ?? "") + delta.text;
          }

          if (delta.thinking) {
            if (nextStreamThinking === s.streamingThinkingBySession) {
              nextStreamThinking = { ...s.streamingThinkingBySession };
            }
            nextStreamThinking[sid] = (nextStreamThinking[sid] ?? "") + delta.thinking;

            if (nextStreamTimeline === s.streamingTimelineBySession) {
              nextStreamTimeline = { ...s.streamingTimelineBySession };
            }
            const prevTimeline = nextStreamTimeline[sid] ?? [];
            const lastItem = prevTimeline[prevTimeline.length - 1];
            nextStreamTimeline[sid] =
              lastItem && lastItem.kind === "thinking"
                ? [
                    ...prevTimeline.slice(0, -1),
                    { ...lastItem, text: lastItem.text + delta.thinking },
                  ]
                : [
                    ...prevTimeline,
                    {
                      kind: "thinking",
                      id: `live-think-${prevTimeline.length}`,
                      text: delta.thinking,
                    },
                  ];
          }

          const settledTel = settlePostToolNetworkWait(prevTel, delta.firstAt);
          nextTelemetry[sid] = {
            ...settledTel,
            activeTurnStartedAt: turnStart,
            activeFirstTokenAt: settledTel.activeFirstTokenAt ?? delta.firstAt,
            activeLastTokenAt: Math.max(settledTel.activeLastTokenAt ?? 0, delta.lastAt),
            activeLiveOutputChars: settledTel.activeLiveOutputChars + delta.text.length,
            activeLiveThinkingChars: settledTel.activeLiveThinkingChars + delta.thinking.length,
          };
        }

        return {
          runningSessions: nextRunning,
          turnStartedAtBySession: nextTurnStarted,
          streamingTextBySession: nextStreamText,
          streamingThinkingBySession: nextStreamThinking,
          streamingTimelineBySession: nextStreamTimeline,
          telemetryBySession: nextTelemetry,
        };
      });
    };

    // Preserve strict ordering: flush any buffered text/thinking deltas for this session
    // synchronously before applying non-delta boundary events (tool calls, approvals, turn end).
    if (event.type !== "text_delta" && event.type !== "thinking_delta") {
      const targetSid =
        "sessionId" in event && typeof event.sessionId === "string"
          ? event.sessionId
          : "request" in event &&
              event.request &&
              typeof event.request === "object" &&
              "sessionId" in event.request &&
              typeof event.request.sessionId === "string"
            ? event.request.sessionId
            : undefined;
      if (targetSid) {
        flushPendingDeltas(targetSid);
      }
    }

    switch (event.type) {
      case "turn_started":
        pendingStreamDeltas.delete(event.sessionId);
        set((s) => {
          const prevTel = s.telemetryBySession[event.sessionId] ?? createEmptySessionTelemetry();
          const startedAt = s.turnStartedAtBySession[event.sessionId] ?? event.startedAt;
          return {
            runningSessions: { ...s.runningSessions, [event.sessionId]: true },
            settlingSessions: omitKey(s.settlingSessions, event.sessionId),
            turnStartedAtBySession: {
              ...s.turnStartedAtBySession,
              [event.sessionId]: startedAt,
            },
            streamingTextBySession: {
              ...s.streamingTextBySession,
              [event.sessionId]: "",
            },
            streamingThinkingBySession: {
              ...s.streamingThinkingBySession,
              [event.sessionId]: "",
            },
            streamingToolsBySession: {
              ...s.streamingToolsBySession,
              [event.sessionId]: [],
            },
            streamingTimelineBySession: {
              ...s.streamingTimelineBySession,
              [event.sessionId]: [],
            },
            telemetryBySession: {
              ...s.telemetryBySession,
              [event.sessionId]: resetActiveTurnTelemetry(prevTel, startedAt),
            },
          };
        });
        break;
      case "turn_steered":
        pendingStreamDeltas.delete(event.sessionId);
        set((s) => ({
          runningSessions: { ...s.runningSessions, [event.sessionId]: true },
          settlingSessions: omitKey(s.settlingSessions, event.sessionId),
          turnStartedAtBySession: {
            ...s.turnStartedAtBySession,
            [event.sessionId]: event.startedAt,
          },
          runtimeStatusBySession: {
            ...s.runtimeStatusBySession,
            [event.sessionId]: { status: "preparing" },
          },
          streamingTextBySession: {
            ...s.streamingTextBySession,
            [event.sessionId]: "",
          },
          streamingThinkingBySession: {
            ...s.streamingThinkingBySession,
            [event.sessionId]: "",
          },
          streamingToolsBySession: {
            ...s.streamingToolsBySession,
            [event.sessionId]: [],
          },
          streamingTimelineBySession: {
            ...s.streamingTimelineBySession,
            [event.sessionId]: [],
          },
        }));
        if (get().activeSessionId === event.sessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      case "runtime_status":
        set((s) => ({
          runtimeStatusBySession: {
            ...s.runtimeStatusBySession,
            [event.sessionId]: { status: event.status, message: event.message },
          },
        }));
        if (event.isRateLimit) {
          const hitSession = get().sessions.find((s) => s.id === event.sessionId);
          void get().refreshQuotaStatus(hitSession?.backendId ?? "antigravity");
        }
        break;
      case "text_delta":
      case "thinking_delta": {
        if (event.turnId === "post-settle" && !get().runningSessions[event.sessionId]) {
          break;
        }
        const now = Date.now();
        const existing = pendingStreamDeltas.get(event.sessionId);
        if (existing) {
          if (event.type === "text_delta") existing.text += event.delta;
          else existing.thinking += event.delta;
          existing.lastAt = now;
        } else {
          pendingStreamDeltas.set(event.sessionId, {
            text: event.type === "text_delta" ? event.delta : "",
            thinking: event.type === "thinking_delta" ? event.delta : "",
            firstAt: now,
            lastAt: now,
          });
        }
        scheduleStreamDeltaFlush(() => flushPendingDeltas());
        break;
      }
      case "tool_call":
        set((s) => {
          if (event.turnId === "post-settle" && !s.runningSessions[event.sessionId]) {
            return s;
          }
          const now = Date.now();
          const prev = s.streamingToolsBySession[event.sessionId] ?? [];
          const idx = prev.findIndex((t) => t.toolCallId === event.toolCallId);
          const existing = idx === -1 ? null : prev[idx];
          const mergedPaths = new Set<string>([
            ...(existing?.changedPaths ?? []),
            ...(event.changedPaths ?? []),
          ]);
          const item: LiveToolCall = {
            toolCallId: event.toolCallId,
            title:
              event.title && event.title !== "Tool Call"
                ? event.title
                : (existing?.title ?? event.title),
            kind:
              event.kind && event.kind !== "other" ? event.kind : (existing?.kind ?? event.kind),
            status: event.status,
            rawInput: event.rawInput ?? existing?.rawInput,
            output: event.output ?? existing?.output,
            changedPaths: mergedPaths.size > 0 ? [...mergedPaths] : undefined,
          };
          const next = idx === -1 ? [...prev, item] : prev.map((t, i) => (i === idx ? item : t));

          const prevTimeline = s.streamingTimelineBySession[event.sessionId] ?? [];
          const tlIdx = prevTimeline.findIndex(
            (entry) => entry.kind === "tool" && entry.tool.toolCallId === event.toolCallId,
          );
          const nextTimeline: LiveProcessItem[] =
            tlIdx === -1
              ? [...prevTimeline, { kind: "tool", id: `live-${item.toolCallId}`, tool: item }]
              : prevTimeline.map((entry, i) =>
                  i === tlIdx && entry.kind === "tool" ? { ...entry, tool: item } : entry,
                );

          const prevTel = s.telemetryBySession[event.sessionId] ?? createEmptySessionTelemetry();
          const turnStart =
            prevTel.activeTurnStartedAt ?? s.turnStartedAtBySession[event.sessionId] ?? now;
          const nextToolStarts = { ...prevTel.activeToolStarts };
          const isToolStarting = event.status === "in_progress" || event.status === "pending";
          let updatedTel: SessionTelemetry = {
            ...prevTel,
            activeTurnStartedAt: turnStart,
            activeFirstTokenAt: prevTel.activeFirstTokenAt ?? now,
            // Only advance `activeLastTokenAt` when the model invokes a tool, NOT when tool
            // execution finishes later (which would attribute tool/idle lag to decode duration).
            activeLastTokenAt: isToolStarting
              ? Math.max(prevTel.activeLastTokenAt ?? 0, now)
              : prevTel.activeLastTokenAt,
            activeToolStarts: nextToolStarts,
          };
          if (isToolStarting) {
            if (nextToolStarts[event.toolCallId] === undefined) {
              nextToolStarts[event.toolCallId] = now;
            }
            updatedTel = openTelemetryWaitWindow(updatedTel, now);
          } else {
            if (nextToolStarts[event.toolCallId] !== undefined) {
              delete nextToolStarts[event.toolCallId];
            }
            const hasRemainingWaits =
              Object.keys(nextToolStarts).length > 0 ||
              (s.pendingPermissionsBySession[event.sessionId]?.length ?? 0) > 0 ||
              (s.pendingAsksBySession[event.sessionId]?.length ?? 0) > 0;
            updatedTel = closeTelemetryWaitWindowIfIdle(updatedTel, now, hasRemainingWaits);
          }

          return {
            runningSessions: { ...s.runningSessions, [event.sessionId]: true },
            turnStartedAtBySession: s.turnStartedAtBySession[event.sessionId]
              ? s.turnStartedAtBySession
              : { ...s.turnStartedAtBySession, [event.sessionId]: turnStart },
            streamingToolsBySession: {
              ...s.streamingToolsBySession,
              [event.sessionId]: next,
            },
            streamingTimelineBySession: {
              ...s.streamingTimelineBySession,
              [event.sessionId]: nextTimeline,
            },
            telemetryBySession: {
              ...s.telemetryBySession,
              [event.sessionId]: updatedTel,
            },
          };
        });
        break;
      case "usage_updated":
        set((s) => {
          const prevTel = s.telemetryBySession[event.sessionId] ?? createEmptySessionTelemetry();
          const nextSessionCost =
            event.costAmount !== undefined ? event.costAmount : prevTel.sessionCostAmount;
          const isTurnUsageReport =
            event.contextUsed === undefined || event.turnTotalTokens !== undefined;
          const prevUsed = prevTel.contextUsed;
          const detectedAutoCompaction =
            prevUsed !== null &&
            event.contextUsed !== undefined &&
            event.contextUsed > 0 &&
            prevUsed >= 80_000 &&
            event.contextUsed < prevUsed * 0.45 &&
            prevUsed - event.contextUsed >= 50_000;
          return {
            telemetryBySession: {
              ...s.telemetryBySession,
              [event.sessionId]: {
                ...prevTel,
                contextWindow: event.contextWindow ?? prevTel.contextWindow,
                contextUsed: event.contextUsed ?? prevTel.contextUsed,
                autoCompactionCount: detectedAutoCompaction
                  ? (prevTel.autoCompactionCount ?? 0) + 1
                  : (prevTel.autoCompactionCount ?? 0),
                lastAutoCompactionAt: detectedAutoCompaction
                  ? Date.now()
                  : (prevTel.lastAutoCompactionAt ?? null),
                lastAutoCompactionBeforeTokens: detectedAutoCompaction
                  ? prevUsed
                  : (prevTel.lastAutoCompactionBeforeTokens ?? null),
                lastAutoCompactionAfterTokens: detectedAutoCompaction
                  ? (event.contextUsed ?? null)
                  : (prevTel.lastAutoCompactionAfterTokens ?? null),
                lastTurnInputTokens:
                  event.inputTokens > 0 ? event.inputTokens : prevTel.lastTurnInputTokens,
                lastTurnOutputTokens:
                  event.outputTokens > 0 ? event.outputTokens : prevTel.lastTurnOutputTokens,
                lastTurnThinkingTokens:
                  event.thinkingTokens > 0 ? event.thinkingTokens : prevTel.lastTurnThinkingTokens,
                activeTurnOutputTokens:
                  event.outputTokens > 0
                    ? Math.max(prevTel.activeTurnOutputTokens ?? 0, event.outputTokens)
                    : (prevTel.activeTurnOutputTokens ?? 0),
                activeTurnThinkingTokens:
                  event.thinkingTokens > 0
                    ? Math.max(prevTel.activeTurnThinkingTokens ?? 0, event.thinkingTokens)
                    : (prevTel.activeTurnThinkingTokens ?? 0),
                lastTurnCachedReadTokens:
                  event.cachedReadTokens !== undefined
                    ? event.cachedReadTokens
                    : isTurnUsageReport
                      ? undefined
                      : prevTel.lastTurnCachedReadTokens,
                lastTurnCachedWriteTokens:
                  event.cachedWriteTokens !== undefined
                    ? event.cachedWriteTokens
                    : isTurnUsageReport
                      ? undefined
                      : prevTel.lastTurnCachedWriteTokens,
                lastTurnTotalTokens:
                  event.turnTotalTokens !== undefined
                    ? event.turnTotalTokens
                    : isTurnUsageReport
                      ? undefined
                      : prevTel.lastTurnTotalTokens,
                lastTurnCostAmount: event.costAmount ?? prevTel.lastTurnCostAmount,
                sessionCostAmount: nextSessionCost,
                costCurrency: event.costCurrency ?? prevTel.costCurrency,
              },
            },
          };
        });
        break;
      case "todo_steps_updated":
        set((s) => ({
          todoStepsBySession: {
            ...s.todoStepsBySession,
            [event.sessionId]: event.steps,
          },
        }));
        break;
      case "permission_request":
        set((s) => {
          const sid = event.request.sessionId;
          const prev = s.pendingPermissionsBySession[sid] ?? [];
          const prevTel = s.telemetryBySession[sid];
          const now = Date.now();
          return {
            pendingPermissionsBySession: {
              ...s.pendingPermissionsBySession,
              [sid]: [...prev, event.request],
            },
            ...(prevTel && s.runningSessions[sid]
              ? {
                  telemetryBySession: {
                    ...s.telemetryBySession,
                    [sid]: openTelemetryWaitWindow(prevTel, now),
                  },
                }
              : {}),
          };
        });
        break;
      case "ask_question":
        set((s) => {
          const sid = event.request.sessionId;
          const prev = s.pendingAsksBySession[sid] ?? [];
          const prevTel = s.telemetryBySession[sid];
          const now = Date.now();
          return {
            pendingAsksBySession: {
              ...s.pendingAsksBySession,
              [sid]: [...prev, event.request],
            },
            ...(prevTel && s.runningSessions[sid]
              ? {
                  telemetryBySession: {
                    ...s.telemetryBySession,
                    [sid]: openTelemetryWaitWindow(prevTel, now),
                  },
                }
              : {}),
          };
        });
        break;
      case "queue_updated":
        set((s) => ({
          queuedPromptsBySession: {
            ...s.queuedPromptsBySession,
            [event.sessionId]: event.queue,
          },
        }));
        break;
      case "config_options_updated":
        set((s) => {
          if (!event.backendId || event.backendId === "antigravity") {
            return {
              models:
                event.models.length > 0
                  ? mergeNormalizedModelCatalog(event.models, s.models)
                  : s.models,
            };
          }
          if (event.models.length === 0) return s;
          const prev = s.backendModels[event.backendId] ?? [];
          return {
            backendModels: {
              ...s.backendModels,
              [event.backendId]: mergeNormalizedModelCatalog(event.models, prev),
            },
          };
        });
        break;
      case "backend_auth_updated":
        set((s) => ({
          backendAuthFlows: {
            ...s.backendAuthFlows,
            [event.state.backendId]: event.state,
          },
        }));
        if (event.state.phase === "succeeded" || event.state.phase === "failed") {
          void get().loadBackends();
          void window.agyDesktop.config
            .get()
            .then((config) =>
              set({
                config,
                backendModels: config.cachedBackendModels ?? get().backendModels,
              }),
            )
            .catch(() => {});
        }
        break;
      case "backends_updated":
        void get().loadBackends();
        break;
      case "available_commands_updated":
        if (!event.sessionId || get().activeSessionId === event.sessionId) {
          set({ availableCommands: event.commands });
        }
        break;
      case "turn_completed": {
        const isActiveCompleted = get().activeSessionId === event.sessionId;
        set((s) => {
          const now = Date.now();
          const nextStarted = { ...s.turnStartedAtBySession };
          delete nextStarted[event.sessionId];
          const nextRuntimeStatus = { ...s.runtimeStatusBySession };
          delete nextRuntimeStatus[event.sessionId];

          const liveText = s.streamingTextBySession[event.sessionId] ?? "";
          const liveThinking = s.streamingThinkingBySession[event.sessionId] ?? "";
          const liveTools = s.streamingToolsBySession[event.sessionId] ?? [];
          const liveTimeline = s.streamingTimelineBySession[event.sessionId] ?? [];
          const hasLiveContent =
            liveText.length > 0 ||
            liveThinking.length > 0 ||
            liveTools.length > 0 ||
            liveTimeline.length > 0;
          const deferClearUntilTranscript = isActiveCompleted && hasLiveContent;

          const prevTel = s.telemetryBySession[event.sessionId] ?? createEmptySessionTelemetry();
          const settledTel = settleCompletedTurnTelemetry({
            prevTel,
            turnStart: s.turnStartedAtBySession[event.sessionId],
            nowMs: now,
            liveText,
            liveThinking,
            liveTools,
            protocolActiveDecodeMs: event.activeDecodeMs,
          });

          return {
            runningSessions: { ...s.runningSessions, [event.sessionId]: false },
            settlingSessions: deferClearUntilTranscript
              ? { ...s.settlingSessions, [event.sessionId]: true }
              : omitKey(s.settlingSessions, event.sessionId),
            turnStartedAtBySession: nextStarted,
            runtimeStatusBySession: nextRuntimeStatus,
            ...(deferClearUntilTranscript
              ? {}
              : {
                  streamingTextBySession: { ...s.streamingTextBySession, [event.sessionId]: "" },
                  streamingThinkingBySession: {
                    ...s.streamingThinkingBySession,
                    [event.sessionId]: "",
                  },
                  streamingToolsBySession: { ...s.streamingToolsBySession, [event.sessionId]: [] },
                  streamingTimelineBySession: {
                    ...s.streamingTimelineBySession,
                    [event.sessionId]: [],
                  },
                }),
            telemetryBySession: {
              ...s.telemetryBySession,
              [event.sessionId]: {
                ...settledTel,
                lastTurnEndedAt: now,
              },
            },
          };
        });
        if (isActiveCompleted) {
          void get()
            .refreshActiveTranscript()
            .catch(() => {
              // Safety fallback: if transcript refresh fails, clear settling buffers so UI never stalls
              set((s) => {
                if (!s.settlingSessions[event.sessionId] || s.runningSessions[event.sessionId]) {
                  return s;
                }
                return {
                  settlingSessions: omitKey(s.settlingSessions, event.sessionId),
                  streamingTextBySession: { ...s.streamingTextBySession, [event.sessionId]: "" },
                  streamingThinkingBySession: {
                    ...s.streamingThinkingBySession,
                    [event.sessionId]: "",
                  },
                  streamingToolsBySession: { ...s.streamingToolsBySession, [event.sessionId]: [] },
                  streamingTimelineBySession: {
                    ...s.streamingTimelineBySession,
                    [event.sessionId]: [],
                  },
                };
              });
            });
        }
        const finishedSession = get().sessions.find((s) => s.id === event.sessionId);
        void get().refreshQuotaStatus(finishedSession?.backendId ?? "antigravity");
        break;
      }
      case "error":
        get().showToast(event.message, "error");
        if (event.code !== "steer_failed") {
          set((s) => {
            const nextStarted = { ...s.turnStartedAtBySession };
            delete nextStarted[event.sessionId];
            const nextStatus = { ...s.runtimeStatusBySession };
            delete nextStatus[event.sessionId];
            const nextText = { ...s.streamingTextBySession };
            delete nextText[event.sessionId];
            const nextThink = { ...s.streamingThinkingBySession };
            delete nextThink[event.sessionId];
            const nextTools = { ...s.streamingToolsBySession };
            delete nextTools[event.sessionId];
            const nextTimeline = { ...s.streamingTimelineBySession };
            delete nextTimeline[event.sessionId];
            const prevTel = s.telemetryBySession[event.sessionId];
            return {
              runningSessions: { ...s.runningSessions, [event.sessionId]: false },
              settlingSessions: omitKey(s.settlingSessions, event.sessionId),
              turnStartedAtBySession: nextStarted,
              runtimeStatusBySession: nextStatus,
              streamingTextBySession: nextText,
              streamingThinkingBySession: nextThink,
              streamingToolsBySession: nextTools,
              streamingTimelineBySession: nextTimeline,
              ...(prevTel
                ? {
                    telemetryBySession: {
                      ...s.telemetryBySession,
                      [event.sessionId]: resetActiveTurnTelemetry(prevTel, null),
                    },
                  }
                : {}),
            };
          });
        }
        break;
      case "auth_url":
        set((s) => ({
          authStatus: s.authStatus ? { ...s.authStatus, pendingAuthUrl: event.url } : s.authStatus,
        }));
        get().showToast(i18n.t("heroSetupBanner"), "info");
        break;
      case "scheduled_updated":
        void get().refreshScheduledTasks();
        if (event.taskId) {
          void get().refreshScheduledRuns(event.taskId);
        }
        break;
      case "workers_updated":
        void get().refreshWorkers(event.parentSessionId);
        void get().refreshProjectsAndSessions();
        if (get().activeSessionId === event.parentSessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      case "sessions_updated":
        void get().refreshProjectsAndSessions();
        if (event.sessionId && get().activeSessionId === event.sessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      case "notification_created":
        set((s) => ({
          notifications: [
            event.notification,
            ...s.notifications.filter((n) => n.id !== event.notification.id),
          ].slice(0, 100),
        }));
        break;
      case "navigate_session":
        void get().jumpToSessionBlock(event.sessionId, event.blockId);
        break;
      case "open_work_panel":
        // Never force-open the right work panel when a delegated worker starts;
        // chat already renders live worker cards and the titlebar shows the Fleet load pill.
        if (event.tab === "workers" && !get().workPanelOpen) {
          break;
        }
        set({ mainView: "chat" });
        get().setWorkPanelOpen(true, event.tab);
        break;
      case "close_requested":
        set({ closeModalOpen: true });
        break;
      case "launcher_action":
        void get().executeLauncherAction(event.action);
        break;
      case "mode_run_updated":
        void get().refreshModeRun(event.sessionId);
        break;
      case "todos_updated":
        void get().refreshTodos(event.sessionId);
        break;
      case "artifacts_updated":
        void get().refreshArtifacts(event.sessionId);
        if (get().activeSessionId === event.sessionId) {
          const activeSess = get().sessions.find((s) => s.id === event.sessionId);
          const activeProj = activeSess?.projectId
            ? get().allProjects.find((p) => p.id === activeSess.projectId)
            : null;
          const reviewPath = activeSess?.worktreePath ?? activeProj?.rootPath ?? null;
          if (reviewPath) {
            const reviewSeq = ++storeRuntime.reviewStatusLoadSeq;
            void window.agyDesktop.review
              .status(reviewPath)
              .then((reviewStatus) => {
                if (
                  reviewSeq === storeRuntime.reviewStatusLoadSeq &&
                  get().activeSessionId === event.sessionId
                ) {
                  set({ reviewStatus });
                }
              })
              .catch(() => {});
          }
        }
        break;
      case "plan_updated":
        if (get().activeSessionId === event.sessionId) {
          void get().refreshActiveTranscript();
        }
        break;
      default:
        break;
    }
  },
});
