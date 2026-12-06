import type { FleetPolicyMode, FleetSnapshot } from "@agy-desktop/shared";
import type { MobileApiClient } from "./apiClient.ts";

export async function getFleetSnapshotRpc(
  client: MobileApiClient,
  options?: { includeExternalProcesses?: boolean },
): Promise<FleetSnapshot> {
  return client.callRpc<FleetSnapshot>("fleet:getSnapshot", [options ?? {}], {
    timeoutMs: 12_000,
  });
}

export async function setFleetPolicyRpc(
  client: MobileApiClient,
  policyMode: FleetPolicyMode,
): Promise<FleetSnapshot> {
  return client.callRpc<FleetSnapshot>("fleet:setPolicy", [policyMode]);
}

export async function pauseFleetAgentRpc(
  client: MobileApiClient,
  sessionId: string,
): Promise<{ ok: boolean; frozen?: boolean; error?: string }> {
  return client.callRpc<{ ok: boolean; frozen?: boolean; error?: string }>("fleet:pauseAgent", [
    sessionId,
  ]);
}

export async function resumeFleetAgentRpc(
  client: MobileApiClient,
  sessionId: string,
): Promise<{ ok: boolean; error?: string }> {
  return client.callRpc<{ ok: boolean; error?: string }>("fleet:resumeAgent", [sessionId]);
}

export async function clearFleetReusableWorkersRpc(
  client: MobileApiClient,
): Promise<{ cleared: number }> {
  return client.callRpc<{ cleared: number }>("fleet:clearReusableWorkers", []);
}

export async function cleanupExternalCliProcessesRpc(
  client: MobileApiClient,
  targets: Array<{ pid: number; expectedName: string }>,
): Promise<{ terminated: number[]; failed: Array<{ pid: number; error: string }> }> {
  return client.callRpc<{
    terminated: number[];
    failed: Array<{ pid: number; error: string }>;
  }>("fleet:cleanupExternalProcesses", [targets]);
}
