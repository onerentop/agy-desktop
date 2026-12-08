import fs from "node:fs";
import path from "node:path";
import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerCdpLaunchResult,
  ComputerCdpStatus,
  ComputerDisplayMetrics,
  ComputerGrantNeededEvent,
  ComputerPolicyChangedEvent,
  ComputerScreenshotMeta,
  ComputerUseCheckResult,
  ComputerUseGrant,
  ComputerUsePolicyState,
} from "@agy-desktop/shared";
import { executeComputerAction } from "./computerUse/actionDispatcher.ts";
import {
  getCdpStatus as getExternalCdpStatus,
  guardExternalCdpAction as guardCdpAction,
  launchCdpBrowser as launchExternalCdp,
  type PersistedComputerUseSettings,
} from "./computerUse/cdpManager.ts";
import {
  clampCdpPort,
  DEFAULT_CDP_PORT,
  DEFAULT_EMERGENCY_SHORTCUTS,
  GRANT_NEEDED_CODES,
} from "./computerUse/helpers.ts";
import { executeNativeAction } from "./computerUse/nativeActionExecutor.ts";
import {
  captureGuardedScreenshot,
  composeContactSheetDataUrl,
  listCaptureSources,
} from "./computerUse/screenshotCapture.ts";
import type {
  DesktopComputerOverlayFactory,
  DesktopComputerOverlayPort,
} from "./desktopHostPorts.ts";
import type { RustHostClient } from "./hostClient.ts";
import { globalShortcut } from "./hostPlatform.ts";

export {
  computeSafeCropRect,
  computeScaledCaptureSize,
  formatComputerScreenshotMetaLines,
  isBlockedDarwinFocusTarget,
  isNativeComputerUseSupported,
  mapCoordinatesToPhysicalScreen,
  matchesBlockedProcessOrWindow,
  resolveScreenshotDetailProfile,
} from "./computerUse/helpers.ts";

export class ComputerUseService {
  private readonly host: RustHostClient;
  private readonly settingsFilePath?: string;
  private readonly focusWindowImpl?: (input: {
    windowTitle?: string;
    targetProcess?: string;
    blockedProcesses?: string[];
    selfPid?: number;
  }) => Promise<{ ok: boolean; message: string }>;
  private readonly enableRuntimeOverlays: boolean;
  private readonly createOverlayHud?: DesktopComputerOverlayFactory;
  private readonly enableNativeFastCapture: boolean;
  private readonly onPolicyChangedListeners = new Set<
    (event: ComputerPolicyChangedEvent) => void
  >();
  private readonly onGrantNeededListeners = new Set<(event: ComputerGrantNeededEvent) => void>();
  private readonly lastScreenshotBySession = new Map<string, ComputerScreenshotMeta>();
  private overlayHud: DesktopComputerOverlayPort | null = null;
  private registeredShortcut: string | null = null;
  private leaseExpiryTimer: NodeJS.Timeout | null = null;
  private cdpEnabled = false;
  private cdpPort = DEFAULT_CDP_PORT;

  constructor(deps: {
    host: RustHostClient;
    settingsFilePath?: string;
    enableRuntimeOverlays?: boolean;
    createOverlayHud?: DesktopComputerOverlayFactory;
    enableNativeFastCapture?: boolean;
    focusWindow?: (input: {
      windowTitle?: string;
      targetProcess?: string;
      blockedProcesses?: string[];
      selfPid?: number;
    }) => Promise<{ ok: boolean; message: string }>;
  }) {
    this.host = deps.host;
    this.settingsFilePath = deps.settingsFilePath;
    this.focusWindowImpl = deps.focusWindow;
    this.enableRuntimeOverlays = deps.enableRuntimeOverlays ?? false;
    this.createOverlayHud = deps.createOverlayHud;
    this.enableNativeFastCapture = deps.enableNativeFastCapture ?? true;
  }

  onPolicyChanged(listener: (event: ComputerPolicyChangedEvent) => void): () => void {
    this.onPolicyChangedListeners.add(listener);
    return () => {
      this.onPolicyChangedListeners.delete(listener);
    };
  }

  onGrantNeeded(listener: (event: ComputerGrantNeededEvent) => void): () => void {
    this.onGrantNeededListeners.add(listener);
    return () => {
      this.onGrantNeededListeners.delete(listener);
    };
  }

  getEmergencyShortcutLabel(): string {
    return this.registeredShortcut ?? DEFAULT_EMERGENCY_SHORTCUTS[0];
  }

  dispose(): void {
    this.clearLeaseExpiryTimer();
    this.unregisterEmergencyShortcut();
    this.overlayHud?.hideAndDispose();
    this.overlayHud = null;
  }

  private clearLeaseExpiryTimer(): void {
    if (this.leaseExpiryTimer) {
      clearTimeout(this.leaseExpiryTimer);
      this.leaseExpiryTimer = null;
    }
  }

  private scheduleLeaseExpiryCleanup(expiresAt: number): void {
    this.clearLeaseExpiryTimer();
    const delayMs = Math.max(200, expiresAt - Date.now() + 150);
    this.leaseExpiryTimer = setTimeout(() => {
      this.leaseExpiryTimer = null;
      this.unregisterEmergencyShortcut();
      this.overlayHud?.hideAndDispose();
      void this.getPolicyState()
        .then((latest) => {
          this.emitPolicyChanged(latest, { lastActionLabel: null, reason: "lease_expired" });
        })
        .catch(() => {});
    }, delayMs);
    this.leaseExpiryTimer.unref?.();
  }

  private emitPolicyChanged(
    policy: ComputerUsePolicyState,
    options?: { lastActionLabel?: string | null; reason?: string | null },
  ): void {
    const grant = policy.activeGrant;
    const hasActiveGrant = Boolean(
      policy.enabled &&
        grant &&
        !grant.revoked &&
        grant.expiresAt > Date.now() &&
        grant.stepsUsed < grant.maxSteps,
    );

    if (hasActiveGrant && grant) {
      this.scheduleLeaseExpiryCleanup(grant.expiresAt);
    } else {
      this.clearLeaseExpiryTimer();
    }

    if (this.enableRuntimeOverlays) {
      if (hasActiveGrant) {
        this.registerEmergencyShortcut();
        if (!this.overlayHud && this.createOverlayHud) {
          this.overlayHud = this.createOverlayHud({
            onEmergencyStop: () => {
              void this.emergencyStop("hud_button");
            },
            onLeaseExpired: () => {
              this.clearLeaseExpiryTimer();
              this.unregisterEmergencyShortcut();
              void this.getPolicyState()
                .then((latest) => {
                  this.emitPolicyChanged(latest, {
                    lastActionLabel: null,
                    reason: "lease_expired",
                  });
                })
                .catch(() => {});
            },
          });
        }
        this.overlayHud?.update(policy, {
          lastActionLabel: options?.lastActionLabel,
          shortcutLabel: this.getEmergencyShortcutLabel(),
        });
      } else {
        this.unregisterEmergencyShortcut();
        this.overlayHud?.hideAndDispose();
      }
    }

    const payload: ComputerPolicyChangedEvent = {
      policy,
      lastActionLabel: options?.lastActionLabel ?? null,
      emergencyShortcut: this.getEmergencyShortcutLabel(),
      reason: options?.reason ?? null,
    };
    for (const listener of this.onPolicyChangedListeners) {
      try {
        listener(payload);
      } catch {
        // Isolate listener failures
      }
    }
  }

  private emitGrantNeeded(event: ComputerGrantNeededEvent): void {
    for (const listener of this.onGrantNeededListeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener failures
      }
    }
  }

  private registerEmergencyShortcut(): void {
    if (this.registeredShortcut) return;
    try {
      for (const accel of DEFAULT_EMERGENCY_SHORTCUTS) {
        if (globalShortcut.isRegistered(accel)) {
          continue;
        }
        const ok = globalShortcut.register(accel, () => {
          void this.emergencyStop("global_hotkey");
        });
        if (ok) {
          this.registeredShortcut = accel;
          return;
        }
      }
    } catch {
      // Non-fatal in headless/test environments
    }
  }

  private unregisterEmergencyShortcut(): void {
    if (!this.registeredShortcut) return;
    try {
      globalShortcut.unregister(this.registeredShortcut);
    } catch {
      // Ignore if app is shutting down
    }
    this.registeredShortcut = null;
  }

  private withCdpSettings(state: ComputerUsePolicyState): ComputerUsePolicyState {
    return {
      ...state,
      cdpEnabled: this.cdpEnabled,
      cdpPort: this.cdpPort,
    };
  }

  getCdpSettings(): { cdpEnabled: boolean; cdpPort: number } {
    return {
      cdpEnabled: this.cdpEnabled,
      cdpPort: this.cdpPort,
    };
  }

  async getCdpStatus(requestedPort?: number): Promise<ComputerCdpStatus> {
    return await getExternalCdpStatus(
      {
        getCdpSettings: () => this.getCdpSettings(),
        getPolicyState: () => this.getPolicyState(),
      },
      requestedPort,
    );
  }

  async launchCdpBrowser(requestedPort?: number): Promise<ComputerCdpLaunchResult> {
    return await launchExternalCdp(
      {
        host: this.host,
        getCdpSettings: () => this.getCdpSettings(),
        setCdpEnabled: (enabled) => {
          this.cdpEnabled = enabled;
        },
        getPolicyState: () => this.getPolicyState(),
        persistSettings: (state) => this.persistSettings(state),
        emitPolicyChanged: (policy, options) => this.emitPolicyChanged(policy, options),
        syncPolicyAfterAction: (actionLabel, result, sessionId, toolName) =>
          this.syncPolicyAfterAction(actionLabel, result, sessionId, toolName),
      },
      requestedPort,
    );
  }

  async hydratePersistedSettings(): Promise<ComputerUsePolicyState> {
    if (this.settingsFilePath && fs.existsSync(this.settingsFilePath)) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(this.settingsFilePath, "utf8"),
        ) as Partial<PersistedComputerUseSettings>;
        if (typeof parsed.cdpEnabled === "boolean") {
          this.cdpEnabled = parsed.cdpEnabled;
        }
        if (typeof parsed.cdpPort === "number") {
          this.cdpPort = clampCdpPort(parsed.cdpPort);
        }
        const rawState = await this.host.call("computer.updateSettings", {
          enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : undefined,
          defaultMaxSteps:
            typeof parsed.defaultMaxSteps === "number" ? parsed.defaultMaxSteps : undefined,
          defaultTtlSeconds:
            typeof parsed.defaultTtlSeconds === "number" ? parsed.defaultTtlSeconds : undefined,
          customBlockedProcesses: Array.isArray(parsed.customBlockedProcesses)
            ? parsed.customBlockedProcesses.filter((x): x is string => typeof x === "string")
            : undefined,
        });
        const state = this.withCdpSettings(rawState);
        this.emitPolicyChanged(state, { reason: "hydrated" });
        return state;
      } catch {
        // Non-fatal if settings file is corrupt
      }
    }
    return await this.getPolicyState();
  }

  private persistSettings(state: ComputerUsePolicyState): void {
    if (!this.settingsFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.settingsFilePath), { recursive: true });
      const payload: PersistedComputerUseSettings = {
        enabled: state.enabled,
        defaultMaxSteps: state.defaultMaxSteps,
        defaultTtlSeconds: state.defaultTtlSeconds,
        customBlockedProcesses: state.customBlockedProcesses,
        cdpEnabled: this.cdpEnabled,
        cdpPort: this.cdpPort,
      };
      fs.writeFileSync(this.settingsFilePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    } catch {
      // Non-fatal
    }
  }

  async getPolicyState(): Promise<ComputerUsePolicyState> {
    const raw = await this.host.call("computer.getPolicyState", {});
    return this.withCdpSettings(raw);
  }

  async getDisplayMetrics(): Promise<ComputerDisplayMetrics> {
    return await this.host.call("computer.nativeInfo", {});
  }

  async updateSettings(input: {
    enabled?: boolean;
    defaultMaxSteps?: number;
    defaultTtlSeconds?: number;
    customBlockedProcesses?: string[];
    cdpEnabled?: boolean;
    cdpPort?: number;
  }): Promise<ComputerUsePolicyState> {
    if (typeof input.cdpEnabled === "boolean") {
      this.cdpEnabled = input.cdpEnabled;
    }
    if (typeof input.cdpPort === "number") {
      this.cdpPort = clampCdpPort(input.cdpPort);
    }
    const rawState = await this.host.call("computer.updateSettings", {
      enabled: input.enabled,
      defaultMaxSteps: input.defaultMaxSteps,
      defaultTtlSeconds: input.defaultTtlSeconds,
      customBlockedProcesses: input.customBlockedProcesses,
    });
    const state = this.withCdpSettings(rawState);
    this.persistSettings(state);
    this.emitPolicyChanged(state, { reason: "settings_updated" });
    await this.host
      .call("audit.record", {
        category: "computer_use",
        action: "computer.update_settings",
        summary: `Updated Computer Use settings (enabled=${state.enabled}, maxSteps=${state.defaultMaxSteps}, ttl=${state.defaultTtlSeconds}s, cdp=${this.cdpEnabled ? this.cdpPort : "off"})`,
        detail: {
          enabled: state.enabled,
          defaultMaxSteps: state.defaultMaxSteps,
          defaultTtlSeconds: state.defaultTtlSeconds,
          customBlockedCount: state.customBlockedProcesses.length,
          cdpEnabled: this.cdpEnabled,
          cdpPort: this.cdpPort,
        },
        severity: state.enabled ? "warn" : "info",
      })
      .catch(() => {});
    return state;
  }

  async requestGrant(input?: {
    sessionId?: string | null;
    maxSteps?: number;
    ttlSeconds?: number;
  }): Promise<ComputerUseGrant> {
    const grant = await this.host.call("computer.requestGrant", {
      sessionId: input?.sessionId ?? null,
      maxSteps: input?.maxSteps,
      ttlSeconds: input?.ttlSeconds,
    });
    const policy = await this.getPolicyState().catch(() => null);
    if (policy) {
      this.emitPolicyChanged(policy, {
        lastActionLabel: "Lease Granted",
        reason: "grant_requested",
      });
    }
    await this.host
      .call("audit.record", {
        category: "computer_use",
        action: "computer.request_grant",
        sessionId: grant.sessionId,
        summary: `Granted Computer Use lease (${grant.maxSteps} steps)`,
        detail: {
          grantId: grant.id,
          maxSteps: grant.maxSteps,
          expiresAt: grant.expiresAt,
        },
        severity: "warn",
      })
      .catch(() => {});
    return grant;
  }

  async emergencyStop(reason = "user_emergency_stop"): Promise<ComputerUsePolicyState> {
    this.lastScreenshotBySession.clear();
    const state = this.withCdpSettings(await this.host.call("computer.emergencyStop", {}));
    this.emitPolicyChanged(state, {
      lastActionLabel: null,
      reason,
    });
    return state;
  }

  async listCaptureSources(blockedProcesses?: string[]): Promise<ComputerCaptureSource[]> {
    return await listCaptureSources(
      { getPolicyState: () => this.getPolicyState() },
      blockedProcesses,
    );
  }

  private getSessionScreenshotMeta(sessionId?: string | null): ComputerScreenshotMeta | null {
    return this.lastScreenshotBySession.get(sessionId ?? "__global__") ?? null;
  }

  private setSessionScreenshotMeta(
    sessionId: string | null | undefined,
    meta: ComputerScreenshotMeta,
  ): void {
    this.lastScreenshotBySession.set(sessionId ?? "__global__", meta);
  }

  private async syncPolicyAfterAction(
    actionLabel: string,
    result: ComputerActionResult,
    sessionId: string | null | undefined,
    toolName: string,
  ): Promise<void> {
    if (!result.ok && GRANT_NEEDED_CODES.has(result.check.code)) {
      this.emitGrantNeeded({
        sessionId: sessionId ?? null,
        toolName,
        code: result.check.code,
        reason: result.check.reason,
        timestamp: Date.now(),
      });
    }
    // Non-blocking HUD / renderer policy sync so action tool calls return immediately.
    void this.getPolicyState()
      .then((policy) => {
        if (!policy) return;
        this.emitPolicyChanged(policy, {
          lastActionLabel: result.ok ? actionLabel : null,
          reason: result.ok ? "action_executed" : result.check.code,
        });
      })
      .catch(() => {});
  }

  async executeAction(input: ComputerActionInput): Promise<ComputerActionResult> {
    return await executeComputerAction(
      {
        host: this.host,
        focusWindowImpl: this.focusWindowImpl,
        getPolicyState: () => this.getPolicyState(),
        syncPolicyAfterAction: (actionLabel, result, sessionId, toolName) =>
          this.syncPolicyAfterAction(actionLabel, result, sessionId, toolName),
        listCaptureSources: (blockedProcesses) => this.listCaptureSources(blockedProcesses),
        captureGuardedScreenshot: (actionInput, allBlocked, preflightRemainingSteps, consumeStep) =>
          captureGuardedScreenshot(
            {
              host: this.host,
              enableNativeFastCapture: this.enableNativeFastCapture,
              getPolicyState: () => this.getPolicyState(),
              getDisplayMetrics: () => this.getDisplayMetrics(),
              getSessionScreenshotMeta: (sid) => this.getSessionScreenshotMeta(sid),
              setSessionScreenshotMeta: (sid, meta) => this.setSessionScreenshotMeta(sid, meta),
              recordAllowedAudit: (auditInput, remainingSteps, summary) =>
                this.recordAllowedAudit(auditInput, remainingSteps, summary),
            },
            actionInput,
            allBlocked,
            preflightRemainingSteps,
            consumeStep,
          ),
        executeNativeAction: (actionInput) =>
          executeNativeAction(
            {
              host: this.host,
              getDisplayMetrics: () => this.getDisplayMetrics(),
              getSessionScreenshotMeta: (sid) => this.getSessionScreenshotMeta(sid),
            },
            actionInput,
          ),
        recordAllowedAudit: (auditInput, remainingSteps, summary) =>
          this.recordAllowedAudit(auditInput, remainingSteps, summary),
      },
      input,
    );
  }

  /**
   * Composes 2..4 captured data URLs into a single compact JPEG contact sheet (`#1..#4`)
   * using Electron `nativeImage` + pure BGRA tiling. Returns null if unavailable (e.g. unit mocks).
   */
  composeContactSheetDataUrl(
    frames: ReadonlyArray<{ dataUrl: string; label?: string }>,
    maxTotalWidth = 1920,
  ): {
    dataUrl: string;
    mimeType: "image/jpeg" | "image/png";
    width: number;
    height: number;
    frameCount: number;
  } | null {
    return composeContactSheetDataUrl(frames, maxTotalWidth);
  }

  /**
   * Enforces the same Computer Use lease budget, emergency-stop state, and audit logging
   * for external Chrome CDP bridge actions (`computer_cdp_*`).
   */
  async guardExternalCdpAction(params: {
    sessionId?: string | null;
    actionKind: string;
    toolName: string;
    summary: string;
  }): Promise<ComputerUseCheckResult> {
    return await guardCdpAction(
      {
        host: this.host,
        getCdpSettings: () => this.getCdpSettings(),
        syncPolicyAfterAction: (actionLabel, result, sessionId, toolName) =>
          this.syncPolicyAfterAction(actionLabel, result, sessionId, toolName),
      },
      params,
    );
  }

  private async recordAllowedAudit(
    input: ComputerActionInput,
    remainingSteps: number,
    summary: string,
  ): Promise<void> {
    void this.host
      .call("audit.record", {
        category: "computer_use",
        action: `computer.${input.kind}`,
        sessionId: input.sessionId ?? null,
        summary,
        detail: {
          kind: input.kind,
          targetProcess: input.targetProcess ?? "",
          remainingSteps,
        },
        severity: "info",
      })
      .catch(() => {});
  }
}
