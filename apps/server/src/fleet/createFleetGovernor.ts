import { type AcpNormalizedEvent, DEFAULT_FLEET_CONFIG } from "@agy-desktop/shared";
import type { AgentBridge } from "../agentBridge.ts";
import type { RustHostClient } from "../hostClient.ts";
import type { TeamCoordinationService } from "../teamCoordinationService.ts";
import { FleetGovernorService } from "./fleetGovernorService.ts";

export interface CreatedFleetGovernor {
  fleetGovernor: FleetGovernorService;
  dispose: () => void;
}

/**
 * Shared factory that binds `FleetGovernorService` to `RustHostClient`, `AgentBridge`, and
 * `TeamCoordinationService`, wires live `tool_call` file-conflict observation, and starts the
 * 5-second OS resource governor loop.
 */
export function createFleetGovernorService(options: {
  host: RustHostClient;
  agent: AgentBridge;
  team: TeamCoordinationService;
  emitEvent?: (event: AcpNormalizedEvent) => void;
  onExternalCliSettled?: (
    items: Array<{
      pid: number;
      name: string;
      cliKind: string;
      cwd: string | null;
      reason: "idle" | "exited";
    }>,
  ) => void;
  startMonitor?: boolean;
}): CreatedFleetGovernor {
  const { host, agent, team, emitEvent, onExternalCliSettled, startMonitor = true } = options;

  const fleetGovernor = new FleetGovernorService({
    host: {
      systemResources: (params) => host.call("host.systemResources", params),
      listExternalCliProcesses: (params) => host.call("host.listExternalCliProcesses", params),
      suspendProcessTree: (params) => host.call("host.suspendProcessTree", params),
      resumeProcessTree: (params) => host.call("host.resumeProcessTree", params),
      terminateExternalProcess: (params) => host.call("host.terminateExternalProcess", params),
    },
    team,
    getConfig: () => agent.getConfig(),
    updateConfig: (patch) => agent.updateConfig(patch),
    listSessions: () => host.call("session.list", { includeArchived: false }),
    listProjects: () => host.call("project.list", { includeArchived: true }),
    isSessionRunning: (sessionId) => agent.isSessionRunning(sessionId),
    getSessionProcessPid: (sessionId) => agent.getSessionProcessPid(sessionId),
    getManagedProcessPids: () => agent.getManagedProcessPids(),
    recycleIdleSessionRuntime: (sessionId) => agent.recycleIdleSessionRuntime(sessionId),
    steerSession: async (sessionId, message) => {
      await agent.sendPrompt({ sessionId, text: message, steer: true });
    },
    getPendingAttentionForSession: (sessionId) => agent.getPendingAttentionForSession(sessionId),
    onFleetChanged: () => {
      emitEvent?.({ type: "fleet_updated" });
    },
    onExternalCliSettled,
  });

  const unsubToolCall =
    typeof agent.onToolCall === "function"
      ? agent.onToolCall((event) => {
          if (event.status !== "pending" && event.status !== "in_progress") return;
          void (async () => {
            const cfg = await agent.getConfig().catch(() => null);
            const autoSteerEnabled =
              cfg?.fleet?.autoSteerOnFileConflict ?? DEFAULT_FLEET_CONFIG.autoSteerOnFileConflict;
            await fleetGovernor.conflictGuard.observeToolCall({
              sessionId: event.sessionId,
              title: event.title,
              kind: event.kind,
              rawInput: event.rawInput,
              changedPaths: event.changedPaths,
              autoSteerEnabled,
            });
          })().catch(() => {});
        })
      : undefined;

  if (startMonitor) {
    fleetGovernor.start();
  }

  return {
    fleetGovernor,
    dispose: () => {
      if (typeof unsubToolCall === "function") {
        unsubToolCall();
      }
      fleetGovernor.stop();
    },
  };
}
