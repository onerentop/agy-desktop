import type { Session } from "@agy-desktop/shared";
import type {
  ApprovalsSnapshot,
  ConnectionStatus,
  LiveActivityUpdateOptions,
  LiveStreamState,
  MobileComputerGrantNeededEvent,
  NotificationPrefs,
  TranscriptViewState,
} from "../types/mobile.ts";
import type { MobileBridge } from "./nativeBridge.ts";

export interface LiveActivityDeriveInput {
  enabled: boolean;
  connectionStatus: ConnectionStatus;
  sessions: Session[];
  activeSessionId: string | null;
  transcript: Pick<TranscriptViewState, "isRunning" | "session">;
  liveStream: LiveStreamState;
  approvals: ApprovalsSnapshot;
  pendingApprovalCount: number;
  computerGrantPrompt: MobileComputerGrantNeededEvent | null;
  terminalHint?: {
    phase: "completed" | "error";
    sessionId: string | null;
    title: string;
    subtitle: string;
    at: number;
  } | null;
}

export const LIVE_ACTIVITY_TERMINAL_HOLD_MS = 10 * 60_000;
const STREAM_THROTTLE_MS = 900;

function compactLine(raw: string | null | undefined, maxChars: number): string {
  if (!raw) return "";
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1))}…`;
}

function resolveSessionTitle(
  sessions: Session[],
  transcriptSession: Session | null,
  sessionId: string | null,
): string {
  if (transcriptSession && (!sessionId || transcriptSession.id === sessionId)) {
    const t = transcriptSession.title?.trim();
    if (t) return compactLine(t, 28);
  }
  if (sessionId) {
    const matched = sessions.find((s) => s.id === sessionId);
    if (matched?.title?.trim()) {
      return compactLine(matched.title, 28);
    }
  }
  return "AGY Remote";
}

function estimateStreamProgress(liveStream: LiveStreamState): number {
  const toolCount = liveStream.toolCalls.length;
  const completedTools = liveStream.toolCalls.filter(
    (t) => t.status === "completed" || t.status === "failed",
  ).length;

  if (liveStream.text.trim().length > 0) {
    const textBoost = Math.min(14, Math.floor(liveStream.text.trim().length / 120));
    return Math.min(94, 78 + textBoost);
  }
  if (toolCount > 0) {
    const ratio = completedTools / Math.max(1, toolCount);
    return Math.min(76, 36 + Math.round(ratio * 28) + Math.min(12, toolCount * 3));
  }
  if (liveStream.thinking.trim().length > 0) {
    const thinkBoost = Math.min(12, Math.floor(liveStream.thinking.trim().length / 180));
    return Math.min(34, 20 + thinkBoost);
  }
  return 16;
}

/**
 * Pure state derivation for Android 16 Live Updates (OPPO ColorOS 16 Fluid Cloud)
 * and Android <16 ongoing progress notifications.
 *
 * Returns `null` when no live capsule should be shown.
 */
export function deriveLiveActivitySnapshot(
  input: LiveActivityDeriveInput,
): LiveActivityUpdateOptions | null {
  if (!input.enabled) {
    return null;
  }

  if (input.connectionStatus === "disconnected" || input.connectionStatus === "unauthorized") {
    return null;
  }

  // 1. Highest priority: pending human-in-the-loop approvals / questions / computer grant
  if (input.computerGrantPrompt) {
    const prompt = input.computerGrantPrompt;
    return {
      phase: "approval",
      title: "AI 请求电脑操控授权",
      subtitle: compactLine(prompt.reason || `请求执行 ${prompt.toolName}`, 64),
      shortText: "待授权",
      sessionId: prompt.sessionId,
      tab: "chat",
      progress: 65,
      indeterminate: false,
      keepAlive: true,
      startedAt: prompt.timestamp || input.liveStream.startedAt,
    };
  }

  const totalApprovals =
    input.pendingApprovalCount ||
    input.approvals.permissions.length +
      input.approvals.asks.length +
      input.approvals.plans.length;

  if (totalApprovals > 0) {
    const firstPerm = input.approvals.permissions[0];
    const firstAsk = input.approvals.asks[0];
    const firstPlan = input.approvals.plans[0];
    const targetSessionId =
      firstPerm?.sessionId ?? firstAsk?.sessionId ?? firstPlan?.sessionId ?? input.activeSessionId;

    let subtitle = `${totalApprovals} 项请求等待处理`;
    if (firstPerm) {
      subtitle = compactLine(
        `${firstPerm.toolTitle}${firstPerm.reason ? ` · ${firstPerm.reason}` : ""}`,
        64,
      );
    } else if (firstAsk) {
      subtitle = compactLine(firstAsk.title || firstAsk.prompt, 64);
    } else if (firstPlan) {
      subtitle = compactLine(firstPlan.title || "新的执行计划等待确认", 64);
    }

    return {
      phase: "approval",
      title: totalApprovals > 1 ? `有 ${totalApprovals} 项待审批` : "AI 等待你的审批",
      subtitle,
      shortText: totalApprovals > 1 ? `待审${totalApprovals}` : "待审批",
      sessionId: targetSessionId,
      tab: "approvals",
      progress: 65,
      indeterminate: false,
      keepAlive: true,
      startedAt: input.liveStream.startedAt,
    };
  }

  // 2. Active foreground/selected session streaming or running
  const activeRunning = Boolean(input.liveStream.active || input.transcript.isRunning);
  if (activeRunning) {
    const title = resolveSessionTitle(
      input.sessions,
      input.transcript.session,
      input.activeSessionId,
    );
    const activeTool = [...input.liveStream.toolCalls]
      .reverse()
      .find((t) => t.status === "in_progress" || t.status === "pending");
    const lastTool =
      input.liveStream.toolCalls.length > 0
        ? input.liveStream.toolCalls[input.liveStream.toolCalls.length - 1]
        : null;
    const progress = estimateStreamProgress(input.liveStream);

    if (activeTool) {
      return {
        phase: "running",
        title,
        subtitle: compactLine(`正在调用：${activeTool.title}`, 64),
        shortText: "调工具",
        sessionId: input.activeSessionId,
        tab: "chat",
        progress,
        indeterminate: false,
        keepAlive: true,
        startedAt: input.liveStream.startedAt,
      };
    }

    if (input.liveStream.text.trim().length > 0) {
      const snippet = compactLine(input.liveStream.text.slice(-140), 56);
      return {
        phase: "running",
        title,
        subtitle: snippet || "正在生成回复…",
        shortText: "输出中",
        sessionId: input.activeSessionId,
        tab: "chat",
        progress,
        indeterminate: false,
        keepAlive: true,
        startedAt: input.liveStream.startedAt,
      };
    }

    if (input.liveStream.thinking.trim().length > 0) {
      return {
        phase: "thinking",
        title,
        subtitle: compactLine(input.liveStream.runtimeMessage || "正在深度思考与规划…", 64),
        shortText: "思考中",
        sessionId: input.activeSessionId,
        tab: "chat",
        progress,
        indeterminate: false,
        keepAlive: true,
        startedAt: input.liveStream.startedAt,
      };
    }

    if (lastTool) {
      return {
        phase: "running",
        title,
        subtitle: compactLine(`已完成 ${lastTool.title}，继续处理中…`, 64),
        shortText: "执行中",
        sessionId: input.activeSessionId,
        tab: "chat",
        progress,
        indeterminate: false,
        keepAlive: true,
        startedAt: input.liveStream.startedAt,
      };
    }

    return {
      phase: "running",
      title,
      subtitle: compactLine(input.liveStream.runtimeMessage || "AI 任务正在执行…", 64),
      shortText: "执行中",
      sessionId: input.activeSessionId,
      tab: "chat",
      progress,
      indeterminate: false,
      keepAlive: true,
      startedAt: input.liveStream.startedAt,
    };
  }

  // 3. Another background session on the connected host is still running
  const backgroundRunning = input.sessions.find((s) => s.workerStatus === "running");
  if (backgroundRunning) {
    return {
      phase: "running",
      title: compactLine(backgroundRunning.title || "远程会话", 28),
      subtitle: "后台会话正在执行 AI 任务…",
      shortText: "运行中",
      sessionId: backgroundRunning.id,
      tab: "chat",
      progress: 48,
      indeterminate: true,
      keepAlive: true,
      startedAt: backgroundRunning.updatedAt || null,
    };
  }

  // 4. Recent terminal transition (completed / error): show dismissible summary & release FGS
  if (input.terminalHint) {
    const isError = input.terminalHint.phase === "error";
    return {
      phase: input.terminalHint.phase,
      title: compactLine(input.terminalHint.title || "AGY Remote", 28),
      subtitle: compactLine(
        input.terminalHint.subtitle || (isError ? "任务执行遇到异常" : "本轮任务已完成"),
        64,
      ),
      shortText: isError ? "已出错" : "已完成",
      sessionId: input.terminalHint.sessionId,
      tab: "chat",
      progress: 100,
      indeterminate: false,
      keepAlive: false,
      startedAt: input.terminalHint.at,
      autoDismissMs: LIVE_ACTIVITY_TERMINAL_HOLD_MS,
    };
  }

  return null;
}

export function hasActiveKeepAliveWorkload(input: {
  prefs: NotificationPrefs;
  connectionStatus: ConnectionStatus;
  sessions: Session[];
  transcriptRunning: boolean;
  liveStreamActive: boolean;
  pendingApprovalCount: number;
  hasComputerGrantPrompt: boolean;
  bridge: MobileBridge;
}): boolean {
  if (input.prefs.liveActivity === false) return false;
  if (input.bridge.mode !== "native" || input.bridge.platform !== "android") return false;
  if (input.connectionStatus === "disconnected" || input.connectionStatus === "unauthorized") {
    return false;
  }
  if (input.pendingApprovalCount > 0 || input.hasComputerGrantPrompt) return true;
  if (input.liveStreamActive || input.transcriptRunning) return true;
  return input.sessions.some((s) => s.workerStatus === "running");
}

/**
 * Throttled & deduplicated dispatcher that forwards derived snapshots to the Android
 * native Live Updates service without flooding Capacitor IPC during high-frequency deltas.
 */
export class LiveActivityDispatcher {
  private lastFingerprint = "";
  private lastDispatchedAt = 0;
  private lastWasActive = false;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingSnapshot: LiveActivityUpdateOptions | null = null;

  push(
    bridge: MobileBridge,
    snapshot: LiveActivityUpdateOptions | null,
    options?: { immediate?: boolean; requestPermission?: boolean },
  ): void {
    if (bridge.mode !== "native" || bridge.platform !== "android") {
      return;
    }
    if (!bridge.updateLiveActivity || !bridge.dismissLiveActivity) {
      return;
    }

    if (!snapshot) {
      this.clearPendingTimer();
      this.pendingSnapshot = null;
      if (this.lastWasActive) {
        this.lastWasActive = false;
        this.lastFingerprint = "";
        void bridge.dismissLiveActivity().catch(() => {});
      }
      return;
    }

    const withPermission: LiveActivityUpdateOptions = options?.requestPermission
      ? { ...snapshot, requestPermission: true }
      : snapshot;

    const fingerprint = [
      withPermission.phase,
      withPermission.title,
      withPermission.subtitle,
      withPermission.shortText,
      withPermission.sessionId ?? "",
      withPermission.tab ?? "",
      String(withPermission.progress),
      String(Boolean(withPermission.indeterminate)),
      String(withPermission.keepAlive),
    ].join("|");

    if (fingerprint === this.lastFingerprint) {
      return;
    }

    const isCriticalTransition =
      options?.immediate ||
      !this.lastWasActive ||
      withPermission.phase === "approval" ||
      withPermission.phase === "completed" ||
      withPermission.phase === "error";

    const now = Date.now();
    const elapsed = now - this.lastDispatchedAt;

    if (isCriticalTransition || elapsed >= STREAM_THROTTLE_MS) {
      this.clearPendingTimer();
      this.pendingSnapshot = null;
      this.flushNow(bridge, withPermission, fingerprint, now);
      return;
    }

    this.pendingSnapshot = withPermission;
    if (this.pendingTimer === null) {
      const waitMs = Math.max(50, STREAM_THROTTLE_MS - elapsed);
      this.pendingTimer = setTimeout(() => {
        this.pendingTimer = null;
        const next = this.pendingSnapshot;
        this.pendingSnapshot = null;
        if (!next) return;
        const nextFp = [
          next.phase,
          next.title,
          next.subtitle,
          next.shortText,
          next.sessionId ?? "",
          next.tab ?? "",
          String(next.progress),
          String(Boolean(next.indeterminate)),
          String(next.keepAlive),
        ].join("|");
        if (nextFp !== this.lastFingerprint) {
          this.flushNow(bridge, next, nextFp, Date.now());
        }
      }, waitMs);
    }
  }

  dismiss(bridge: MobileBridge): void {
    this.clearPendingTimer();
    this.pendingSnapshot = null;
    this.lastFingerprint = "";
    this.lastWasActive = false;
    if (bridge.mode === "native" && bridge.platform === "android" && bridge.dismissLiveActivity) {
      void bridge.dismissLiveActivity().catch(() => {});
    }
  }

  reset(): void {
    this.clearPendingTimer();
    this.pendingSnapshot = null;
    this.lastFingerprint = "";
    this.lastDispatchedAt = 0;
    this.lastWasActive = false;
  }

  private flushNow(
    bridge: MobileBridge,
    snapshot: LiveActivityUpdateOptions,
    fingerprint: string,
    now: number,
  ): void {
    this.lastFingerprint = fingerprint;
    this.lastDispatchedAt = now;
    this.lastWasActive = true;
    void bridge.updateLiveActivity?.(snapshot).catch(() => {
      // Non-fatal on unsupported native binaries
    });
  }

  private clearPendingTimer(): void {
    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }
}
