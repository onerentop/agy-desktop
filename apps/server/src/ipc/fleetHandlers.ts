import { FleetPolicyModeSchema } from "@agy-desktop/shared";
import type { FleetGovernorService } from "../fleet/fleetGovernorService.ts";
import type { IpcHandlerContext } from "./context.ts";

export function registerFleetHandlers(
  ctx: Pick<IpcHandlerContext, "handleTrusted" | "recordAudit">,
  fleetGovernor: FleetGovernorService,
): void {
  const { handleTrusted, recordAudit } = ctx;

  handleTrusted(
    "fleet:getSnapshot",
    async (_ev, options?: { includeExternalProcesses?: boolean }) => {
      return fleetGovernor.getSnapshot(options);
    },
  );

  handleTrusted("fleet:setPolicy", async (_ev, policyMode: unknown) => {
    const parsed = FleetPolicyModeSchema.parse(policyMode);
    const snap = await fleetGovernor.setPolicy(parsed);
    recordAudit("fleet", "fleet.setPolicy", `Changed Fleet scheduling policy to "${parsed}"`, {
      policyMode: parsed,
    });
    return snap;
  });

  handleTrusted("fleet:pauseAgent", async (_ev, sessionId: string) => {
    const res = await fleetGovernor.pauseAgent(sessionId);
    if (res.ok) {
      recordAudit("fleet", "fleet.pauseAgent", `Suspended process tree for session ${sessionId}`, {
        sessionId,
      });
    }
    return res;
  });

  handleTrusted("fleet:resumeAgent", async (_ev, sessionId: string) => {
    const res = await fleetGovernor.resumeAgent(sessionId);
    if (res.ok) {
      recordAudit("fleet", "fleet.resumeAgent", `Resumed process tree for session ${sessionId}`, {
        sessionId,
      });
    }
    return res;
  });

  handleTrusted("fleet:listReusableWorkers", () => {
    return fleetGovernor.listReusableWorkers();
  });

  handleTrusted("fleet:clearReusableWorkers", () => {
    const res = fleetGovernor.clearReusableWorkers();
    recordAudit("fleet", "fleet.clearReusableWorkers", `Cleared ${res.cleared} reusable worker(s)`);
    return res;
  });

  handleTrusted(
    "fleet:cleanupExternalProcesses",
    async (_ev, targets: Array<{ pid: number; expectedName: string }>) => {
      const safeTargets = Array.isArray(targets)
        ? targets.filter(
            (t) =>
              t &&
              typeof t.pid === "number" &&
              Number.isInteger(t.pid) &&
              t.pid > 0 &&
              typeof t.expectedName === "string" &&
              t.expectedName.trim().length > 0,
          )
        : [];
      const res = await fleetGovernor.cleanupExternalProcesses(safeTargets);
      recordAudit(
        "fleet",
        "fleet.cleanupExternalProcesses",
        `Terminated ${res.terminated.length} external CLI process(es)`,
        { terminated: res.terminated, failedCount: res.failed.length },
      );
      return res;
    },
  );
}
