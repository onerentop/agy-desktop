import type {
  ComputerActionResult,
  ComputerCdpLaunchResult,
  ComputerCdpStatus,
  ComputerUseCheckResult,
  ComputerUsePolicyState,
} from "@agy-desktop/shared";
import {
  buildCdpLaunchCommand,
  discoverChromeCdpEndpoint,
  launchExternalCdpBrowser,
  listChromeCdpTabs,
} from "../externalChromeCdp.ts";
import type { RustHostClient } from "../hostClient.ts";
import { clampCdpPort } from "./helpers.ts";

export interface PersistedComputerUseSettings {
  enabled: boolean;
  defaultMaxSteps: number;
  defaultTtlSeconds: number;
  customBlockedProcesses: string[];
  cdpEnabled?: boolean;
  cdpPort?: number;
}

export interface CdpManagerContext {
  host: RustHostClient;
  getCdpSettings: () => { cdpEnabled: boolean; cdpPort: number };
  setCdpEnabled: (enabled: boolean) => void;
  getPolicyState: () => Promise<ComputerUsePolicyState>;
  persistSettings: (state: ComputerUsePolicyState) => void;
  emitPolicyChanged: (
    policy: ComputerUsePolicyState,
    options?: { lastActionLabel?: string | null; reason?: string | null },
  ) => void;
  syncPolicyAfterAction: (
    actionLabel: string,
    result: ComputerActionResult,
    sessionId: string | null | undefined,
    toolName: string,
  ) => Promise<void>;
}

export async function getCdpStatus(
  ctx: Pick<CdpManagerContext, "getCdpSettings" | "getPolicyState">,
  requestedPort?: number,
): Promise<ComputerCdpStatus> {
  const { cdpEnabled, cdpPort } = ctx.getCdpSettings();
  const port =
    typeof requestedPort === "number" && Number.isFinite(requestedPort)
      ? clampCdpPort(requestedPort)
      : cdpPort;
  const launchCommand = buildCdpLaunchCommand(port);
  const policy = await ctx.getPolicyState();
  if (!policy.enabled) {
    return {
      cdpEnabled: false,
      configuredPort: cdpPort,
      connected: false,
      port,
      tabCount: 0,
      tabs: [],
      hint: "Computer Use is disabled in Settings → Computer Use.",
      launchCommand,
    };
  }
  if (!cdpEnabled) {
    return {
      cdpEnabled: false,
      configuredPort: cdpPort,
      connected: false,
      port,
      tabCount: 0,
      tabs: [],
      hint: "External Chrome CDP is disabled in Settings → Computer Use.",
      launchCommand,
    };
  }
  const endpoint = await discoverChromeCdpEndpoint(port);
  if (!endpoint.connected) {
    return {
      cdpEnabled: true,
      configuredPort: cdpPort,
      connected: false,
      port: endpoint.port,
      tabCount: 0,
      tabs: [],
      hint: endpoint.hint,
      launchCommand,
    };
  }
  const { tabs } = await listChromeCdpTabs(endpoint.port).catch(() => ({
    port: endpoint.port,
    tabs: [],
  }));
  return {
    cdpEnabled: true,
    configuredPort: cdpPort,
    connected: true,
    port: endpoint.port,
    browser: endpoint.browser,
    protocolVersion: endpoint.protocolVersion,
    tabCount: tabs.length,
    tabs: tabs.slice(0, 12).map((t) => ({ id: t.id, title: t.title, url: t.url })),
    launchCommand,
  };
}

export async function launchCdpBrowser(
  ctx: CdpManagerContext,
  requestedPort?: number,
): Promise<ComputerCdpLaunchResult> {
  const { cdpEnabled, cdpPort } = ctx.getCdpSettings();
  const port =
    typeof requestedPort === "number" && Number.isFinite(requestedPort)
      ? clampCdpPort(requestedPort)
      : cdpPort;
  const policy = await ctx.getPolicyState();
  if (!policy.enabled) {
    const status = await getCdpStatus(ctx, port);
    return {
      ok: false,
      port,
      message:
        "Computer Use is disabled in Settings → Computer Use. Enable Computer Use first before launching External Chrome CDP.",
      status,
    };
  }
  if (!cdpEnabled) {
    ctx.setCdpEnabled(true);
    const latest = await ctx.getPolicyState().catch(() => null);
    if (latest) {
      ctx.persistSettings(latest);
      ctx.emitPolicyChanged(latest, { reason: "settings_updated" });
    }
  }
  const res = await launchExternalCdpBrowser(port);
  const status = await getCdpStatus(ctx, port);
  return {
    ok: res.ok,
    port: res.port,
    browserName: res.browserName,
    execPath: res.execPath,
    message: res.message,
    status,
  };
}

/**
 * Enforces the same Computer Use lease budget, emergency-stop state, and audit logging
 * for external Chrome CDP bridge actions (`computer_cdp_*`).
 */
export async function guardExternalCdpAction(
  ctx: Pick<CdpManagerContext, "host" | "getCdpSettings" | "syncPolicyAfterAction">,
  params: {
    sessionId?: string | null;
    actionKind: string;
    toolName: string;
    summary: string;
  },
): Promise<ComputerUseCheckResult> {
  const { cdpEnabled } = ctx.getCdpSettings();
  if (!cdpEnabled) {
    return {
      allowed: false,
      code: "CDP_DISABLED",
      reason: "External Chrome CDP is disabled in Settings → Computer Use.",
      remainingSteps: 0,
    };
  }
  const check = await ctx.host.call("computer.checkAction", {
    actionKind: params.actionKind,
    targetProcess: "chrome.exe",
    targetWindowTitle: "",
    targetPid: null,
    selfPid: process.pid,
    sessionId: params.sessionId ?? null,
  });
  const fakeResult: ComputerActionResult = {
    ok: check.allowed,
    check,
    message: check.allowed ? params.summary : check.reason,
  };
  await ctx.syncPolicyAfterAction(
    params.summary,
    fakeResult,
    params.sessionId ?? null,
    params.toolName,
  );
  void ctx.host
    .call("audit.record", {
      category: "computer_use",
      action: check.allowed ? `computer.${params.actionKind}` : "computer.action_blocked",
      sessionId: params.sessionId ?? null,
      summary: check.allowed
        ? params.summary
        : `Blocked external CDP action "${params.actionKind}": ${check.code}`,
      detail: {
        toolName: params.toolName,
        remainingSteps: check.remainingSteps,
        code: check.code,
      },
      severity: check.allowed ? "info" : "warn",
    })
    .catch(() => {});
  return check;
}
