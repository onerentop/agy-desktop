import { useMobileStore } from "../stores/mobileStore.ts";
import { AskApprovalCard, PermissionApprovalCard, PlanApprovalCard } from "./ApprovalCards.tsx";

export function ApprovalDock() {
  const pendingPermissions = useMobileStore((s) => s.transcript.pendingPermissions);
  const pendingAsks = useMobileStore((s) => s.transcript.pendingAsks);
  const pendingPlans = useMobileStore((s) => s.transcript.pendingPlans);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);

  const respondPermission = useMobileStore((s) => s.respondPermission);
  const respondAsk = useMobileStore((s) => s.respondAsk);
  const resolvePlan = useMobileStore((s) => s.resolvePlan);

  const activePlans = pendingPlans.filter((p) => p.status === "pending");

  if (pendingPermissions.length === 0 && activePlans.length === 0 && pendingAsks.length === 0) {
    return null;
  }

  return (
    <section
      role="region"
      aria-live="polite"
      aria-label="待处理审批"
      className="hairline-t max-h-[42dvh] shrink-0 space-y-2.5 overflow-y-auto overscroll-contain bg-[var(--bg-glass)] px-3.5 py-2.5 backdrop-blur-md"
    >
      {pendingPermissions.map((req) => (
        <PermissionApprovalCard key={req.requestId} request={req} onRespond={respondPermission} />
      ))}

      {activePlans.map((plan) => (
        <PlanApprovalCard
          key={plan.id}
          plan={plan}
          allowRemoteFullAccess={allowRemoteFullAccess}
          onResolve={resolvePlan}
        />
      ))}

      {pendingAsks.map((ask) => (
        <AskApprovalCard key={ask.requestId} request={ask} onRespond={respondAsk} />
      ))}
    </section>
  );
}
