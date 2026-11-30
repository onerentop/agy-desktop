import { CheckCircle2, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import {
  AskApprovalCard,
  PermissionApprovalCard,
  PlanApprovalCard,
} from "../components/ApprovalCards.tsx";
import { ComputerUseBanner } from "../components/ComputerUseBanner.tsx";
import { showToast } from "../components/ToastHost.tsx";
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

  const [refreshing, setRefreshing] = useState(false);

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
