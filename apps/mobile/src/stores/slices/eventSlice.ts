import {
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  isAnyOrchestratorModel,
  mergeNormalizedModelCatalog,
} from "@agy-desktop/shared";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import type {
  LiveToolCallItem,
  MobileComputerGrantNeededEvent,
  MobileSseEvent,
} from "../../types/mobile.ts";
import {
  appendThinkingToTimeline,
  EMPTY_LIVE_STREAM,
  extractEventSessionId,
  markNotifiedOnce,
  upsertToolCall,
  upsertToolInTimeline,
} from "./helpers.ts";
import { clearTranscriptReloadTimer, mobileRuntime, scheduleTranscriptReload } from "./runtime.ts";
import type { EventSlice, MobileSliceCreator } from "./types.ts";

export const createEventSlice: MobileSliceCreator<EventSlice> = (set, get) => ({
  handleAgyEvent(event: MobileSseEvent) {
    if (event.type === "terminal_data") {
      set((state) => {
        const hasSeq = typeof event.seq === "number" && Number.isFinite(event.seq);
        if (hasSeq && (event.seq as number) <= (state.terminalSeqs[event.id] ?? 0)) {
          return state;
        }
        const prev = state.terminalBuffers[event.id] ?? "";
        const next = (prev + event.chunk).slice(-60_000);
        return {
          terminalBuffers: { ...state.terminalBuffers, [event.id]: next },
          ...(hasSeq
            ? { terminalSeqs: { ...state.terminalSeqs, [event.id]: event.seq as number } }
            : {}),
        };
      });
      return;
    }

    if (event.type === "terminal_exit") {
      set((state) => {
        const prev = state.terminalBuffers[event.id] ?? "";
        const suffix = `\n[进程已退出, exitCode=${event.exitCode ?? "null"}]\n`;
        return {
          terminalBuffers: {
            ...state.terminalBuffers,
            [event.id]: (prev + suffix).slice(-60_000),
          },
        };
      });
      return;
    }

    if (event.type === "computer_policy_changed") {
      set((state) => {
        const policy = event.policy ?? null;
        const grant = policy?.activeGrant ?? null;
        const hasEffectiveGrant = Boolean(
          policy?.enabled &&
            grant &&
            !grant.revoked &&
            grant.expiresAt > Date.now() &&
            grant.stepsUsed < grant.maxSteps,
        );
        return {
          computerPolicy: policy,
          ...(event.lastActionLabel !== undefined
            ? { computerLastAction: event.lastActionLabel }
            : {}),
          computerGrantPrompt: hasEffectiveGrant ? null : state.computerGrantPrompt,
        };
      });
      return;
    }

    if (event.type === "computer_grant_needed") {
      const prompt: MobileComputerGrantNeededEvent = {
        sessionId: event.sessionId ?? null,
        toolName: event.toolName,
        code: event.code,
        reason: event.reason,
        timestamp: event.timestamp,
      };
      set({ computerGrantPrompt: prompt });
      if (get().notificationPrefs.onApproval) {
        const notifyKey = `computer_grant:${prompt.sessionId ?? "global"}:${prompt.timestamp}`;
        if (markNotifiedOnce(mobileRuntime.notifiedLifecycleKeys, notifyKey)) {
          const bridge = getMobileBridge();
          void bridge.haptic({ style: "warning" });
          void bridge.notifyApproval({
            title: "AI 请求电脑操控授权",
            body: prompt.reason || `请求执行 ${prompt.toolName}`,
            ...(prompt.sessionId ? { sessionId: prompt.sessionId } : {}),
          });
        }
      }
      return;
    }

    const sid = extractEventSessionId(event);
    const activeSid = get().activeSessionId;

    if (event.type === "text_delta") {
      if (sid !== activeSid) return;
      set((state) => {
        const isNewTurn = Boolean(
          state.liveStream.turnId && state.liveStream.turnId !== event.turnId,
        );
        const base = isNewTurn ? EMPTY_LIVE_STREAM : state.liveStream;
        return {
          transcript: state.transcript.isRunning
            ? state.transcript
            : { ...state.transcript, isRunning: true },
          liveStream: {
            ...base,
            active: true,
            settling: false,
            turnId: event.turnId,
            startedAt: base.startedAt ?? Date.now(),
            text: base.text + event.delta,
          },
        };
      });
      return;
    }

    if (event.type === "thinking_delta") {
      if (sid !== activeSid) return;
      set((state) => {
        const isNewTurn = Boolean(
          state.liveStream.turnId && state.liveStream.turnId !== event.turnId,
        );
        const base = isNewTurn ? EMPTY_LIVE_STREAM : state.liveStream;
        return {
          transcript: state.transcript.isRunning
            ? state.transcript
            : { ...state.transcript, isRunning: true },
          liveStream: {
            ...base,
            active: true,
            settling: false,
            turnId: event.turnId,
            startedAt: base.startedAt ?? Date.now(),
            thinking: base.thinking + event.delta,
            timeline: appendThinkingToTimeline(base.timeline, event.delta),
          },
        };
      });
      return;
    }

    if (event.type === "tool_call") {
      if (sid !== activeSid) return;
      const toolItem: LiveToolCallItem = {
        toolCallId: event.toolCallId,
        title: event.title,
        kind: event.kind,
        status: event.status,
        rawInput: event.rawInput,
        output: event.output,
        changedPaths: event.changedPaths,
      };
      set((state) => {
        const isNewTurn = Boolean(
          state.liveStream.turnId && state.liveStream.turnId !== event.turnId,
        );
        const base = isNewTurn ? EMPTY_LIVE_STREAM : state.liveStream;
        return {
          transcript: state.transcript.isRunning
            ? state.transcript
            : { ...state.transcript, isRunning: true },
          liveStream: {
            ...base,
            active: true,
            settling: false,
            turnId: event.turnId,
            startedAt: base.startedAt ?? Date.now(),
            toolCalls: upsertToolCall(base.toolCalls, toolItem),
            timeline: upsertToolInTimeline(base.timeline, toolItem),
          },
        };
      });
      return;
    }

    if (event.type === "turn_steered") {
      if (sid === activeSid) {
        set((state) => ({
          transcript: { ...state.transcript, isRunning: true },
          liveStream: {
            ...EMPTY_LIVE_STREAM,
            active: true,
            turnId: event.turnId,
            startedAt: Date.now(),
          },
        }));
        if (sid) {
          scheduleTranscriptReload(get, sid);
        }
      }
      return;
    }

    if (event.type === "runtime_status") {
      if (sid !== activeSid) return;
      set((state) => ({
        liveStream: {
          ...state.liveStream,
          runtimeStatus: event.status,
          runtimeMessage: event.message ?? null,
        },
      }));
      return;
    }

    if (event.type === "turn_started") {
      mobileRuntime.latestLiveTerminalHint = null;
      if (sid === activeSid) {
        clearTranscriptReloadTimer();
        set((state) => ({
          transcript: { ...state.transcript, isRunning: true },
          liveStream: {
            ...EMPTY_LIVE_STREAM,
            active: true,
            turnId: event.turnId,
            startedAt: Date.now(),
          },
        }));
      }
      void get().loadSessions();
      return;
    }

    if (event.type === "queue_updated") {
      if (sid === activeSid) {
        set((state) => ({
          transcript: {
            ...state.transcript,
            queuedPrompts: Array.isArray(event.queue) ? event.queue : [],
          },
        }));
      }
      return;
    }

    if (event.type === "todos_updated") {
      if (sid && sid === activeSid && get().capabilities.todos) {
        void get()
          .listSessionTodos(sid)
          .catch(() => {});
      }
      return;
    }

    if (event.type === "turn_completed" || event.type === "error") {
      const prefs = get().notificationPrefs;
      const matchedSession = sid ? get().sessions.find((s) => s.id === sid) : null;
      const sessTitle = matchedSession?.title?.trim() || "远程会话";
      const isBackground = typeof document !== "undefined" && document.visibilityState === "hidden";
      const isForegroundSameSession = !isBackground && Boolean(sid && sid === activeSid);

      if (event.type === "error") {
        mobileRuntime.latestLiveTerminalHint = {
          phase: "error",
          sessionId: sid,
          title: sessTitle,
          subtitle: event.message || "任务执行异常",
          at: Date.now(),
        };
        if (prefs.onError) {
          const errKey = `error:${sid ?? "global"}:${event.message.slice(0, 80)}`;
          if (markNotifiedOnce(mobileRuntime.notifiedLifecycleKeys, errKey)) {
            const bridge = getMobileBridge();
            void bridge.haptic({ style: "error" });
            void bridge.notifyApproval({
              title: "任务执行异常",
              body: event.message || sessTitle,
              ...(sid ? { sessionId: sid } : {}),
            });
          }
        }
      } else if (event.status === "error") {
        mobileRuntime.latestLiveTerminalHint = {
          phase: "error",
          sessionId: sid,
          title: sessTitle,
          subtitle: event.error || "任务执行出错",
          at: Date.now(),
        };
        if (prefs.onError) {
          const errKey = `turn_error:${event.turnId || sid || Date.now()}`;
          if (markNotifiedOnce(mobileRuntime.notifiedLifecycleKeys, errKey)) {
            const bridge = getMobileBridge();
            void bridge.haptic({ style: "error" });
            void bridge.notifyApproval({
              title: "任务执行出错",
              body: event.error || sessTitle,
              ...(sid ? { sessionId: sid } : {}),
            });
          }
        }
      } else if (event.status === "completed") {
        mobileRuntime.latestLiveTerminalHint = {
          phase: "completed",
          sessionId: sid,
          title: sessTitle,
          subtitle: `${sessTitle} 已完成本轮回复`,
          at: Date.now(),
        };
        if (prefs.onComplete && !isForegroundSameSession) {
          const doneKey = `turn_done:${event.turnId || sid || Date.now()}`;
          if (markNotifiedOnce(mobileRuntime.notifiedLifecycleKeys, doneKey)) {
            const bridge = getMobileBridge();
            void bridge.haptic({ style: "success" });
            void bridge.notifyApproval({
              title: "任务已完成",
              body: `${sessTitle} 已完成本轮回复`,
              ...(sid ? { sessionId: sid } : {}),
            });
          }
        }
      }

      if (sid === activeSid) {
        set((state) => ({
          transcript: { ...state.transcript, isRunning: false },
          liveStream: {
            ...state.liveStream,
            active: false,
            settling: Boolean(
              state.liveStream.text ||
                state.liveStream.thinking ||
                state.liveStream.toolCalls.length > 0 ||
                (state.liveStream.timeline?.length ?? 0) > 0,
            ),
            runtimeStatus: event.type === "error" ? "error" : null,
            runtimeMessage: event.type === "error" ? event.message : null,
          },
        }));
        if (sid) {
          scheduleTranscriptReload(get, sid);
          if (get().capabilities.diff) {
            void get().loadDiff({ sessionId: sid, silent: true });
          }
          if (get().capabilities.todos) {
            void get()
              .listSessionTodos(sid)
              .catch(() => {});
          }
        }
      }
      void get().loadSessions();
      void get().loadApprovals();
      return;
    }

    if (event.type === "permission_request") {
      const req = event.request;
      if (
        get().notificationPrefs.onApproval &&
        markNotifiedOnce(mobileRuntime.notifiedApprovalIds, req.requestId)
      ) {
        const bridge = getMobileBridge();
        void bridge.haptic({ style: "warning" });
        void bridge.notifyApproval({
          title: "需要权限审批",
          body: `${req.toolTitle}${req.reason ? ` · ${req.reason}` : ""}`,
          sessionId: req.sessionId,
          count: get().pendingApprovalCount + 1,
        });
        if (get().autoSpeakApprovals) {
          const spoken = `需要权限审批，工具 ${req.toolTitle}${req.reason ? `，${req.reason}` : ""}`;
          void get().speakBlock(`approval:${req.requestId}`, spoken);
        }
      }
      void get().loadApprovals();
      if (sid && sid === activeSid) {
        scheduleTranscriptReload(get, sid);
      }
      return;
    }

    if (event.type === "ask_question") {
      const req = event.request;
      if (
        get().notificationPrefs.onApproval &&
        markNotifiedOnce(mobileRuntime.notifiedApprovalIds, req.requestId)
      ) {
        const bridge = getMobileBridge();
        void bridge.haptic({ style: "warning" });
        void bridge.notifyApproval({
          title: req.title || "Agent 等待你的回复",
          body: req.prompt,
          sessionId: req.sessionId,
          count: get().pendingApprovalCount + 1,
        });
      }
      void get().loadApprovals();
      if (sid && sid === activeSid) {
        scheduleTranscriptReload(get, sid);
      }
      return;
    }

    if (event.type === "plan_updated") {
      const bridge = getMobileBridge();
      void bridge.haptic({ style: "light" });
      void get()
        .loadApprovals()
        .then((snap) => {
          if (!get().notificationPrefs.onApproval) return;
          const pendingPlans = snap.plans.filter(
            (pl) => pl.status === "pending" && (!sid || pl.sessionId === sid),
          );
          for (const pl of pendingPlans) {
            if (markNotifiedOnce(mobileRuntime.notifiedLifecycleKeys, `plan:${pl.id}`)) {
              void bridge.notifyApproval({
                title: "新的执行计划待审批",
                body: pl.title || "请查看并确认执行计划",
                sessionId: pl.sessionId,
                count: get().pendingApprovalCount,
              });
            }
          }
        })
        .catch(() => {});
      if (sid && sid === activeSid) {
        scheduleTranscriptReload(get, sid);
        if (get().capabilities.todos) {
          void get()
            .listSessionTodos(sid)
            .catch(() => {});
        }
      }
      return;
    }

    if (event.type === "config_options_updated") {
      if (Array.isArray(event.models) && event.models.length > 0) {
        const mergedModels = mergeNormalizedModelCatalog(event.models, get().models);
        const currentDefaultModelId = get().defaultModelId;
        const nextDefaultModelId =
          currentDefaultModelId === CUSTOM_ORCHESTRATOR_MODEL_ID
            ? CUSTOM_ORCHESTRATOR_MODEL_ID
            : (event.currentModelId ?? currentDefaultModelId);
        const nextDefaultObj =
          mergedModels.find((m) => m.id === nextDefaultModelId) ?? nextDefaultModelId;
        set({
          models: mergedModels,
          defaultModelId: nextDefaultModelId,
          defaultThoughtLevel: isAnyOrchestratorModel(nextDefaultObj)
            ? null
            : (event.currentThoughtLevel ?? get().defaultThoughtLevel),
        });
      }
      return;
    }

    if (event.type === "sessions_updated") {
      void get().loadSessions();
      return;
    }

    if (sid && sid === activeSid) {
      scheduleTranscriptReload(get, sid);
    }
  },
});
