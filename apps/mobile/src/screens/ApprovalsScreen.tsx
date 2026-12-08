import {
  CheckCircle2,
  Mic,
  MicOff,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AskApprovalCard,
  PermissionApprovalCard,
  PlanApprovalCard,
} from "../components/ApprovalCards.tsx";
import { ComputerUseBanner } from "../components/ComputerUseBanner.tsx";
import { showToast } from "../components/ToastHost.tsx";
import {
  isHighRiskApprovalRequest,
  MobileWebPcmRecorder,
  parseVoiceApprovalCommand,
  primeWebSpeechSynthesis,
  type VoiceApprovalDecision,
} from "../services/voiceService.ts";
import { useMobileStore } from "../stores/mobileStore.ts";

interface ApprovalsScreenProps {
  onJumpToSession: (sessionId: string) => void;
}

export function ApprovalsScreen({ onJumpToSession }: ApprovalsScreenProps) {
  const approvals = useMobileStore((s) => s.approvals);
  const sessions = useMobileStore((s) => s.sessions);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const canComputerUse = useMobileStore((s) => Boolean(s.capabilities.computerUse));

  const loadApprovals = useMobileStore((s) => s.loadApprovals);
  const refreshComputerStatus = useMobileStore((s) => s.refreshComputerStatus);
  const respondPermission = useMobileStore((s) => s.respondPermission);
  const respondAsk = useMobileStore((s) => s.respondAsk);
  const resolvePlan = useMobileStore((s) => s.resolvePlan);
  const autoSpeakApprovals = useMobileStore((s) => s.autoSpeakApprovals);
  const handsFreeApproval = useMobileStore((s) => s.handsFreeApproval);
  const setAutoSpeakApprovals = useMobileStore((s) => s.setAutoSpeakApprovals);
  const setHandsFreeApproval = useMobileStore((s) => s.setHandsFreeApproval);
  const speakBlock = useMobileStore((s) => s.speakBlock);
  const stopSpeaking = useMobileStore((s) => s.stopSpeaking);
  const transcribeVoice = useMobileStore((s) => s.transcribeVoice);
  const voiceLanguage = useMobileStore((s) => s.voiceLanguage);
  const canVoiceTranscribe = useMobileStore((s) => Boolean(s.capabilities.voiceTranscribe));

  const [refreshing, setRefreshing] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState<string | null>(null);
  const [pendingVoiceConfirm, setPendingVoiceConfirm] = useState<{
    requestId: string;
    toolTitle: string;
    decision: VoiceApprovalDecision;
    remainingMs: number;
  } | null>(null);
  const recorderRef = useRef<MobileWebPcmRecorder | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const cancelVoiceConfirm = useCallback(() => {
    if (confirmTimerRef.current) {
      clearInterval(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setPendingVoiceConfirm(null);
  }, []);

  useEffect(() => {
    return () => {
      cancelVoiceConfirm();
      void recorderRef.current?.stop(true).catch(() => {});
    };
  }, [cancelVoiceConfirm]);

  const topPermission = approvals.permissions[0] ?? null;

  const handleToggleVoiceListen = async () => {
    if (!topPermission) return;
    if (voiceListening) {
      setVoiceListening(false);
      const rec = recorderRef.current;
      recorderRef.current = null;
      if (!rec) return;
      try {
        const wav = await rec.stop(false);
        if (!wav.audioBase64) {
          showToast("未录到有效语音，请重试", "default");
          return;
        }
        const res = await transcribeVoice({
          audioBase64: wav.audioBase64,
          mimeType: wav.mimeType ?? "audio/wav",
          language: voiceLanguage,
          prompt: "允许一次、本会话允许、拒绝",
        });
        const spoken = (res.text ?? "").trim();
        setVoiceTranscript(spoken || null);
        const decision = parseVoiceApprovalCommand(spoken);
        if (!decision) {
          showToast(`未识别到审批口令：“${spoken || "空"}”`, "error");
          return;
        }
        if (
          decision !== "deny" &&
          isHighRiskApprovalRequest(topPermission.toolTitle, topPermission.rawInput)
        ) {
          showToast("检测到高危破坏性命令，禁止纯语音直批，请手动点击确认", "error");
          return;
        }
        cancelVoiceConfirm();
        const targetReqId = topPermission.requestId;
        const targetTitle = topPermission.toolTitle;
        const deadline = Date.now() + 1500;
        setPendingVoiceConfirm({
          requestId: targetReqId,
          toolTitle: targetTitle,
          decision,
          remainingMs: 1500,
        });
        confirmTimerRef.current = setInterval(() => {
          const left = deadline - Date.now();
          if (left <= 0) {
            cancelVoiceConfirm();
            void respondPermission(targetReqId, { decision }).then(() => {
              showToast(
                decision === "deny"
                  ? "已通过语音拒绝请求"
                  : decision === "allow_session"
                    ? "已通过语音设为本会话允许"
                    : "已通过语音允许一次",
                "success",
              );
            });
          } else {
            setPendingVoiceConfirm((prev) => (prev ? { ...prev, remainingMs: left } : null));
          }
        }, 150);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
      return;
    }

    if (!canVoiceTranscribe) {
      showToast("桌面端暂未启用语音转写服务", "error");
      return;
    }
    try {
      // Stop TTS and wait 300ms to release iOS AVAudioSession before starting microphone capture
      await stopSpeaking();
      await new Promise((r) => setTimeout(r, 300));
      const rec = new MobileWebPcmRecorder();
      recorderRef.current = rec;
      await rec.start({ maxDurationMs: 8_000 });
      setVoiceTranscript(null);
      setVoiceListening(true);
    } catch (err) {
      recorderRef.current = null;
      setVoiceListening(false);
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const sessionTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sessions) {
      map.set(s.id, s.title || "未命名会话");
    }
    return map;
  }, [sessions]);

  const pendingPlans = useMemo(
    () => approvals.plans.filter((p) => p.status === "pending"),
    [approvals.plans],
  );

  const totalCount = approvals.permissions.length + pendingPlans.length + approvals.asks.length;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadApprovals(),
        canComputerUse ? refreshComputerStatus() : Promise.resolve(null),
      ]);
      showToast("审批列表已刷新", "default");
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[var(--bg-canvas)]">
      {/* Porcelain Header & 3-Column Metrics */}
      <div className="shrink-0 px-3.5 pb-2 pt-3">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2">
              <span className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
                待处理审批
              </span>
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--accent-brand-soft)] px-1.5 font-mono text-[11px] font-bold text-[var(--accent-brand)]">
                {totalCount}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = !autoSpeakApprovals;
                  if (next) primeWebSpeechSynthesis();
                  setAutoSpeakApprovals(next);
                  showToast(next ? "已开启审批自动语音播报" : "已关闭审批语音播报", "default");
                }}
                aria-label="切换审批语音播报"
                className={`porcelain-card inline-flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2 text-[11.5px] font-medium transition active:scale-95 ${
                  autoSpeakApprovals
                    ? "border-[var(--accent-brand)] text-[var(--accent-brand)]"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                {autoSpeakApprovals ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                <span>播报</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !handsFreeApproval;
                  if (next) primeWebSpeechSynthesis();
                  setHandsFreeApproval(next);
                  showToast(
                    next ? "已开启免提语音审批（高危操作仍需手动确认）" : "已关闭免提语音审批",
                    "default",
                  );
                }}
                aria-label="切换免提语音审批"
                className={`porcelain-card inline-flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2 text-[11.5px] font-medium transition active:scale-95 ${
                  handsFreeApproval
                    ? "border-[var(--accent-brand)] text-[var(--accent-brand)]"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                {handsFreeApproval ? (
                  <Mic className="h-3.5 w-3.5" />
                ) : (
                  <MicOff className="h-3.5 w-3.5" />
                )}
                <span>语音批</span>
              </button>

              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing}
                className="porcelain-card inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] active:scale-95 disabled:opacity-45"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                <span>刷新</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="porcelain-card rounded-[14px] px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-approval)]" />
                <span className="truncate">终端权限</span>
              </div>
              <div className="mt-1 font-mono text-[20px] font-bold leading-none tabular-nums text-[var(--status-warning-fg)]">
                {approvals.permissions.length}
              </div>
            </div>

            <div className="porcelain-card rounded-[14px] px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-success)]" />
                <span className="truncate">执行计划</span>
              </div>
              <div className="mt-1 font-mono text-[20px] font-bold leading-none tabular-nums text-[var(--status-success-fg)]">
                {pendingPlans.length}
              </div>
            </div>

            <div className="porcelain-card rounded-[14px] px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-brand)]" />
                <span className="truncate">智能体提问</span>
              </div>
              <div className="mt-1 font-mono text-[20px] font-bold leading-none tabular-nums text-[var(--accent-brand)]">
                {approvals.asks.length}
              </div>
            </div>
          </div>
          <ComputerUseBanner showIdleGrantCard />

          {/* Hands-free Voice Approval Action Bar (#8) */}
          {handsFreeApproval && topPermission ? (
            <div className="porcelain-card flex flex-col gap-2 rounded-[14px] border border-[var(--accent-brand)]/35 bg-[var(--accent-brand-soft)]/40 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                    语音审批 · {topPermission.toolTitle}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {voiceListening
                      ? "正在聆听…请说「允许一次」「本会话允许」或「拒绝」，再次点击结束"
                      : voiceTranscript
                        ? `识别结果：“${voiceTranscript}”`
                        : "点击朗读摘要或开口下达审批口令"}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      primeWebSpeechSynthesis();
                      void speakBlock(
                        `approval:${topPermission.requestId}`,
                        `需要权限审批，工具 ${topPermission.toolTitle}${topPermission.reason ? `，${topPermission.reason}` : ""}`,
                      );
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] active:scale-95"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>朗读</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleVoiceListen()}
                    className={`inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11.5px] font-semibold text-white transition active:scale-95 ${
                      voiceListening
                        ? "animate-pulse bg-[var(--status-error)]"
                        : "bg-[var(--accent-brand)]"
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>{voiceListening ? "停止识别" : "口令审批"}</span>
                  </button>
                </div>
              </div>

              {isHighRiskApprovalRequest(topPermission.toolTitle, topPermission.rawInput) ? (
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--status-error-fg)]">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>高危破坏性指令已受安全保护，仅支持手动点击卡片确认</span>
                </div>
              ) : null}

              {pendingVoiceConfirm ? (
                <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2.5 py-1.5 text-[11.5px] text-[var(--status-warning-fg)]">
                  <span>
                    将在 {(pendingVoiceConfirm.remainingMs / 1000).toFixed(1)}s 后执行「
                    {pendingVoiceConfirm.decision === "deny"
                      ? "拒绝"
                      : pendingVoiceConfirm.decision === "allow_session"
                        ? "本会话允许"
                        : "允许一次"}
                    」
                  </span>
                  <button
                    type="button"
                    onClick={cancelVoiceConfirm}
                    className="inline-flex items-center gap-0.5 rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-semibold text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" />
                    <span>撤销</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Approvals List */}
      <div className="flex-1 overflow-y-auto px-3.5 pb-6 pt-2">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
          {totalCount === 0 ? (
            <div className="porcelain-card mt-8 flex flex-col items-center justify-center rounded-[20px] px-6 py-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-[15px] border border-[var(--status-success-border)] bg-[var(--status-success-soft)]">
                <CheckCircle2 className="h-6 w-6 text-[var(--status-success)]" />
              </div>
              <div className="mt-3.5 text-[15px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                全部审批已清空
              </div>
              <p className="mt-1.5 max-w-[260px] text-[12.5px] leading-[1.55] text-[var(--text-muted)]">
                当任意远程会话触发工具权限、执行计划或提问时，会实时汇聚在这里。
              </p>
            </div>
          ) : (
            <>
              {approvals.permissions.map((req) => (
                <PermissionApprovalCard
                  key={req.requestId}
                  request={req}
                  sessionTitle={sessionTitleMap.get(req.sessionId)}
                  onJumpToSession={() => onJumpToSession(req.sessionId)}
                  onRespond={respondPermission}
                />
              ))}

              {pendingPlans.map((plan) => (
                <PlanApprovalCard
                  key={plan.id}
                  plan={plan}
                  allowRemoteFullAccess={allowRemoteFullAccess}
                  sessionTitle={sessionTitleMap.get(plan.sessionId)}
                  onJumpToSession={() => onJumpToSession(plan.sessionId)}
                  onResolve={resolvePlan}
                />
              ))}

              {approvals.asks.map((ask) => (
                <AskApprovalCard
                  key={ask.requestId}
                  request={ask}
                  sessionTitle={sessionTitleMap.get(ask.sessionId)}
                  onJumpToSession={() => onJumpToSession(ask.sessionId)}
                  onRespond={respondAsk}
                />
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
