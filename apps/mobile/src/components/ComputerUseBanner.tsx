import { Loader2, Monitor, OctagonX, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useMobileStore } from "../stores/mobileStore.ts";
import { showToast } from "./ToastHost.tsx";

export interface ComputerUseBannerProps {
  /** 传入当前会话 ID 时，仅展示全局或归属当前会话的授权请求；省略时展示任意会话的请求 */
  sessionId?: string | null;
  /** 当主机支持 computerUse 且当前无活跃租约时，展示主动预授权入口卡片 */
  showIdleGrantCard?: boolean;
  /** 外层容器附加样式 */
  className?: string;
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function ComputerUseBanner({
  sessionId,
  showIdleGrantCard = false,
  className = "",
}: ComputerUseBannerProps) {
  const canComputerUse = useMobileStore((s) => Boolean(s.capabilities.computerUse));
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const computerPolicy = useMobileStore((s) => s.computerPolicy);
  const computerGrantPrompt = useMobileStore((s) => s.computerGrantPrompt);
  const computerLastAction = useMobileStore((s) => s.computerLastAction);
  const computerBusy = useMobileStore((s) => s.computerBusy);

  const grantComputerLease = useMobileStore((s) => s.grantComputerLease);
  const emergencyStopComputer = useMobileStore((s) => s.emergencyStopComputer);
  const dismissComputerGrantPrompt = useMobileStore((s) => s.dismissComputerGrantPrompt);

  const rawGrant =
    computerPolicy?.enabled &&
    computerPolicy.activeGrant &&
    !computerPolicy.activeGrant.revoked &&
    computerPolicy.activeGrant.stepsUsed < computerPolicy.activeGrant.maxSteps
      ? computerPolicy.activeGrant
      : null;

  const [nowMs, setNowMs] = useState(() => Date.now());
  const effectiveNow = Math.max(nowMs, Date.now());

  useEffect(() => {
    if (!rawGrant) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [rawGrant]);

  const isGrantActive = Boolean(rawGrant && rawGrant.expiresAt > effectiveNow);

  const visiblePrompt =
    computerGrantPrompt &&
    (sessionId === undefined ||
      computerGrantPrompt.sessionId === null ||
      computerGrantPrompt.sessionId === sessionId)
      ? computerGrantPrompt
      : null;

  const handleEmergencyStop = async () => {
    if (computerBusy) return;
    try {
      await emergencyStopComputer();
      showToast("已紧急停止电脑操控并撤销租约", "warn");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "紧急停止失败", "error");
    }
  };

  const handleGrantLease = async (targetSessionId?: string | null) => {
    if (computerBusy) return;
    try {
      await grantComputerLease(
        targetSessionId !== undefined ? { sessionId: targetSessionId } : undefined,
      );
      showToast("已授予临时电脑操控租约", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "授予临时租约失败", "error");
    }
  };

  // 1. 活跃租约生效中：红点脉动 + 步数/倒计时 + 最近动作 + 一键紧急停止
  if (isGrantActive && rawGrant) {
    const remainingSteps = Math.max(0, rawGrant.maxSteps - rawGrant.stepsUsed);
    const countdown = formatCountdown(rawGrant.expiresAt - effectiveNow);
    return (
      <div className={className} data-testid="computer-use-active-banner">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-2.5 rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 shadow-sm">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--status-error-fg)]">
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
                </span>
                <span>电脑操控中</span>
              </span>
              <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--status-error-fg)]/85">
                剩余 {remainingSteps}/{rawGrant.maxSteps} 步 · 倒计时 {countdown}
              </span>
            </div>
            {computerLastAction ? (
              <div className="mt-1 truncate text-[11.5px] text-[var(--status-error-fg)]/80">
                最近动作：{computerLastAction}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            disabled={computerBusy}
            onClick={() => void handleEmergencyStop()}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-[10px] bg-red-600 px-3 text-[12px] font-bold text-white shadow-sm transition hover:bg-red-700 active:scale-95 disabled:opacity-50"
          >
            {computerBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <OctagonX className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>紧急停止</span>
          </button>
        </div>
      </div>
    );
  }

  // 2. 收到 AI 电脑操控授权请求
  if (visiblePrompt) {
    const grantSessionId = visiblePrompt.sessionId ?? sessionId ?? activeSessionId ?? null;
    return (
      <div className={className} data-testid="computer-use-prompt-banner">
        <div className="mx-auto w-full max-w-2xl rounded-[14px] border border-amber-500/35 bg-[var(--status-warning-soft)] px-3 py-2.5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning-fg)]" />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-bold text-[var(--status-warning-fg)]">
                  AI 请求电脑操控授权
                </div>
                <p className="mt-0.5 break-words text-[11.5px] leading-[1.45] text-[var(--status-warning-fg)]/90">
                  {visiblePrompt.reason || `请求执行 ${visiblePrompt.toolName}`}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="关闭授权提示"
              onClick={dismissComputerGrantPrompt}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--status-warning-fg)]/70 transition hover:bg-black/5 hover:text-[var(--status-warning-fg)] active:scale-95"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={computerBusy}
              onClick={() => void handleGrantLease(grantSessionId)}
              className="btn-cobalt inline-flex min-h-[34px] items-center gap-1.5 rounded-[10px] px-3.5 text-[12px] font-semibold transition active:scale-95 disabled:opacity-50"
            >
              {computerBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>授予临时租约</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. 审批中心空闲态：主动预授权入口
  if (showIdleGrantCard && canComputerUse && computerPolicy?.enabled !== false) {
    const defaultMaxSteps = computerPolicy?.defaultMaxSteps ?? 20;
    const defaultTtlMins = Math.max(1, Math.round((computerPolicy?.defaultTtlSeconds ?? 300) / 60));
    return (
      <div className={className} data-testid="computer-use-idle-card">
        <div className="porcelain-card mx-auto flex w-full max-w-2xl items-center justify-between gap-2.5 rounded-[14px] px-3 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <Monitor className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                远程电脑操控
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                默认 {defaultMaxSteps} 步 · {defaultTtlMins} 分钟临时租约，随时可急停
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={computerBusy}
            onClick={() => void handleGrantLease(sessionId ?? activeSessionId ?? null)}
            className="btn-cobalt inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-[10px] px-3 text-[11.5px] font-semibold transition active:scale-95 disabled:opacity-50"
          >
            {computerBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>授予临时电脑操控租约</span>
          </button>
        </div>
      </div>
    );
  }

  return null;
}
