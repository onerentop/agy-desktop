import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerCoordinateSpace,
  ComputerDisplayMetrics,
  ComputerGrantNeededEvent,
  ComputerPolicyChangedEvent,
  ComputerRect,
  ComputerScreenshotMeta,
  ComputerUseGrant,
  ComputerUsePolicyState,
} from "@agy-desktop/shared";
import { desktopCapturer, globalShortcut, screen, shell } from "electron";
import { ComputerUseOverlayHud } from "./computerUseOverlay.ts";
import type { RustHostClient } from "./hostClient.ts";

interface PersistedComputerUseSettings {
  enabled: boolean;
  defaultMaxSteps: number;
  defaultTtlSeconds: number;
  customBlockedProcesses: string[];
}

const DEFAULT_EMERGENCY_SHORTCUTS = ["CommandOrControl+Shift+F12", "Alt+Shift+Escape"] as const;
const MAX_SCREENSHOT_EDGE = 1440;

const GRANT_NEEDED_CODES = new Set([
  "NO_ACTIVE_GRANT",
  "GRANT_EXPIRED",
  "GRANT_REVOKED",
  "STEP_BUDGET_EXHAUSTED",
  "COMPUTER_USE_DISABLED",
]);

function normalizeProcessToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const base = trimmed.includes("/") || trimmed.includes("\\") ? path.basename(trimmed) : trimmed;
  return base
    .trim()
    .toLowerCase()
    .replace(/\.(exe|app)$/i, "");
}

function escapeRegExpLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches a process name or window title against blocked process tokens,
 * preserving short process names (< 4 chars such as `cmd`, `ssh`, `gpg`) via token-boundary matching.
 */
export function matchesBlockedProcessOrWindow(
  candidate: string,
  blockedProcesses: readonly string[],
): boolean {
  const raw = (candidate ?? "").trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  const normalizedCandidate = normalizeProcessToken(raw);
  for (const entry of blockedProcesses) {
    const tok = normalizeProcessToken(entry);
    if (!tok) continue;
    if (normalizedCandidate === tok) return true;
    if (tok.length >= 4) {
      if (lower.includes(tok)) return true;
    } else {
      const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExpLiteral(tok)}(?:$|[^a-z0-9])`, "i");
      if (boundaryRe.test(raw)) return true;
    }
  }
  return false;
}

export function isBlockedDarwinFocusTarget(
  input: { windowTitle?: string; targetProcess?: string },
  blockedProcesses: readonly string[],
): string | null {
  const candidates = [input.targetProcess?.trim() ?? "", input.windowTitle?.trim() ?? ""].filter(
    Boolean,
  );
  for (const candidate of candidates) {
    if (matchesBlockedProcessOrWindow(candidate, blockedProcesses)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Computes aspect-ratio-preserving screenshot capture dimensions bounded by `maxEdge`
 * (Anthropic/OpenAI Computer Use best practice: sharp legible UI without huge token payloads).
 */
export function computeScaledCaptureSize(
  screenWidth: number,
  screenHeight: number,
  maxEdge = MAX_SCREENSHOT_EDGE,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(screenWidth));
  const safeH = Math.max(1, Math.round(screenHeight));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxEdge) {
    return { width: safeW, height: safeH };
  }
  const ratio = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

export function computeSafeCropRect(
  rawWidth: number,
  rawHeight: number,
  desiredX: number,
  desiredY: number,
  desiredW: number,
  desiredH: number,
): { x: number; y: number; width: number; height: number } {
  const maxW = Math.max(1, Math.floor(rawWidth));
  const maxH = Math.max(1, Math.floor(rawHeight));
  const minW = Math.min(16, maxW);
  const minH = Math.min(16, maxH);
  const width = Math.max(minW, Math.min(maxW, Math.round(desiredW)));
  const height = Math.max(minH, Math.min(maxH, Math.round(desiredH)));
  const x = Math.max(0, Math.min(maxW - width, Math.round(desiredX)));
  const y = Math.max(0, Math.min(maxH - height, Math.round(desiredY)));
  return { x, y, width, height };
}

/**
 * Inverse-maps model coordinates (`screenshot`, `normalized_1000`, or `screen`) back to
 * physical OS virtual-screen pixels so HiDPI / scaled screenshots click accurately.
 */
export function mapCoordinatesToPhysicalScreen(
  point: { x: number; y: number },
  coordinateSpace: ComputerCoordinateSpace | undefined,
  lastScreenshot: ComputerScreenshotMeta | null,
  metrics: ComputerDisplayMetrics | null,
): { x: number; y: number } {
  const space: ComputerCoordinateSpace = coordinateSpace ?? "screenshot";
  const fallbackRect: ComputerRect = metrics
    ? {
        left: 0,
        top: 0,
        width: Math.max(1, metrics.primaryWidth || metrics.virtualScreen.width),
        height: Math.max(1, metrics.primaryHeight || metrics.virtualScreen.height),
      }
    : { left: 0, top: 0, width: 1280, height: 720 };

  const clampToVirtual = (px: number, py: number): { x: number; y: number } => {
    const v = metrics?.virtualScreen;
    if (!v || v.width <= 0 || v.height <= 0) {
      return { x: Math.round(px), y: Math.round(py) };
    }
    return {
      x: Math.max(v.left, Math.min(v.left + v.width - 1, Math.round(px))),
      y: Math.max(v.top, Math.min(v.top + v.height - 1, Math.round(py))),
    };
  };

  if (space === "screen") {
    return clampToVirtual(point.x, point.y);
  }

  const refRect = lastScreenshot?.region ?? fallbackRect;

  if (space === "normalized_1000") {
    const nx = Math.max(0, Math.min(1000, point.x)) / 1000;
    const ny = Math.max(0, Math.min(1000, point.y)) / 1000;
    return clampToVirtual(refRect.left + nx * refRect.width, refRect.top + ny * refRect.height);
  }

  // Default: "screenshot" pixel space relative to the most recent screenshot's dimensions
  if (lastScreenshot && lastScreenshot.imageWidth > 0 && lastScreenshot.imageHeight > 0) {
    const rx = Math.max(0, Math.min(lastScreenshot.imageWidth, point.x)) / lastScreenshot.imageWidth;
    const ry =
      Math.max(0, Math.min(lastScreenshot.imageHeight, point.y)) / lastScreenshot.imageHeight;
    return clampToVirtual(refRect.left + rx * refRect.width, refRect.top + ry * refRect.height);
  }

  return clampToVirtual(point.x, point.y);
}

function focusWindowDarwinFallback(input: {
  windowTitle?: string;
  targetProcess?: string;
  blockedProcesses?: string[];
}): Promise<{ ok: boolean; message: string }> {
  const blockedList = input.blockedProcesses ?? [];
  if (process.platform === "darwin") {
    const appName = (input.targetProcess || input.windowTitle || "").trim();
    if (!appName) {
      return Promise.resolve({
        ok: false,
        message: "Provide windowTitle or targetProcess to focus a window.",
      });
    }
    // biome-ignore lint/suspicious/noControlCharactersInRegex: reject control chars in app names
    if (/[\x00-\x1f\x7f]/.test(appName)) {
      return Promise.resolve({
        ok: false,
        message: "Invalid control characters in focus target name.",
      });
    }
    const blockedMatch = isBlockedDarwinFocusTarget(input, blockedList);
    if (blockedMatch) {
      return Promise.resolve({
        ok: false,
        message: `Application "${blockedMatch}" is blocked by Computer Use policy`,
      });
    }
    return new Promise((resolve) => {
      execFile(
        "osascript",
        [
          "-e",
          "on run argv",
          "-e",
          "tell application (item 1 of argv) to activate",
          "-e",
          "end run",
          "--",
          appName,
        ],
        { timeout: 5_000 },
        (err) => {
          if (err) {
            resolve({ ok: false, message: `Focus failed: ${err.message}` });
          } else {
            resolve({ ok: true, message: `Activated application "${appName}"` });
          }
        },
      );
    });
  }
  return Promise.resolve({
    ok: false,
    message: `OS window focusing is not supported on platform "${process.platform}"`,
  });
}

function formatActionLabel(input: ComputerActionInput): string {
  switch (input.kind) {
    case "screenshot":
      return input.region ? "Zoom Screenshot" : "Capture Screenshot";
    case "list_sources":
      return "List Windows";
    case "get_active_window":
      return "Inspect Active Window";
    case "focus_hint":
      return `Focus ${input.targetProcess || input.windowTitle || "Window"}`;
    case "click":
      return `${input.clicks === 2 ? "Double-Click" : input.button === "right" ? "Right-Click" : "Click"} (${Math.round(input.x ?? 0)}, ${Math.round(input.y ?? 0)})`;
    case "move":
      return `Move (${Math.round(input.x ?? 0)}, ${Math.round(input.y ?? 0)})`;
    case "drag":
      return `Drag (${Math.round(input.fromX ?? 0)},${Math.round(input.fromY ?? 0)}) → (${Math.round(input.toX ?? 0)},${Math.round(input.toY ?? 0)})`;
    case "scroll":
      return `Scroll (${Math.round(input.deltaX ?? 0)}, ${Math.round(input.deltaY ?? 0)})`;
    case "type_text":
      return `Type (${(input.text ?? "").length} chars)`;
    case "press_key":
      return `Key ${input.key ?? ""}`;
    case "open_url":
      return "Open External URL";
    case "wait":
      return `Wait ${Math.round(input.durationMs ?? 500)}ms`;
    case "ui_tree":
      return `UIA Tree (${input.targetProcess || input.windowTitle || "Active Window"})`;
    case "ui_invoke":
      return `UIA ${input.uiAction || "auto"} ${input.refId || ""}`.trim();
    case "ui_set_value":
      return `UIA SetValue ${input.refId || ""} (${(input.value ?? "").length} chars)`;
  }
}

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
  private readonly onPolicyChangedListeners = new Set<(event: ComputerPolicyChangedEvent) => void>();
  private readonly onGrantNeededListeners = new Set<(event: ComputerGrantNeededEvent) => void>();
  private readonly lastScreenshotBySession = new Map<string, ComputerScreenshotMeta>();
  private overlayHud: ComputerUseOverlayHud | null = null;
  private registeredShortcut: string | null = null;
  private leaseExpiryTimer: NodeJS.Timeout | null = null;

  constructor(deps: {
    host: RustHostClient;
    settingsFilePath?: string;
    enableRuntimeOverlays?: boolean;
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
        if (!this.overlayHud) {
          this.overlayHud = new ComputerUseOverlayHud({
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
        this.overlayHud.update(policy, {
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

  async hydratePersistedSettings(): Promise<ComputerUsePolicyState> {
    if (this.settingsFilePath && fs.existsSync(this.settingsFilePath)) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(this.settingsFilePath, "utf8"),
        ) as Partial<PersistedComputerUseSettings>;
        const state = await this.host.call("computer.updateSettings", {
          enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : undefined,
          defaultMaxSteps:
            typeof parsed.defaultMaxSteps === "number" ? parsed.defaultMaxSteps : undefined,
          defaultTtlSeconds:
            typeof parsed.defaultTtlSeconds === "number" ? parsed.defaultTtlSeconds : undefined,
          customBlockedProcesses: Array.isArray(parsed.customBlockedProcesses)
            ? parsed.customBlockedProcesses.filter((x): x is string => typeof x === "string")
            : undefined,
        });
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
      };
      fs.writeFileSync(this.settingsFilePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    } catch {
      // Non-fatal
    }
  }

  getPolicyState(): Promise<ComputerUsePolicyState> {
    return this.host.call("computer.getPolicyState", {});
  }

  async getDisplayMetrics(): Promise<ComputerDisplayMetrics> {
    return await this.host.call("computer.nativeInfo", {});
  }

  async updateSettings(input: {
    enabled?: boolean;
    defaultMaxSteps?: number;
    defaultTtlSeconds?: number;
    customBlockedProcesses?: string[];
  }): Promise<ComputerUsePolicyState> {
    const state = await this.host.call("computer.updateSettings", input);
    this.persistSettings(state);
    this.emitPolicyChanged(state, { reason: "settings_updated" });
    await this.host
      .call("audit.record", {
        category: "computer_use",
        action: "computer.update_settings",
        summary: `Updated Computer Use settings (enabled=${state.enabled}, maxSteps=${state.defaultMaxSteps}, ttl=${state.defaultTtlSeconds}s)`,
        detail: {
          enabled: state.enabled,
          defaultMaxSteps: state.defaultMaxSteps,
          defaultTtlSeconds: state.defaultTtlSeconds,
          customBlockedCount: state.customBlockedProcesses.length,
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
    const state = await this.host.call("computer.emergencyStop", {});
    this.emitPolicyChanged(state, {
      lastActionLabel: null,
      reason,
    });
    return state;
  }

  async listCaptureSources(blockedProcesses?: string[]): Promise<ComputerCaptureSource[]> {
    let blockedList = blockedProcesses;
    if (!blockedList) {
      const policy = await this.getPolicyState().catch(() => null);
      blockedList = [
        ...(policy?.hardBlockedProcesses ?? []),
        ...(policy?.customBlockedProcesses ?? []),
      ];
    }
    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    });
    const hasBlockedWindowVisible = sources.some(
      (src) => !src.id.startsWith("screen:") && matchesBlockedProcessOrWindow(src.name, blockedList),
    );
    const filtered: ComputerCaptureSource[] = [];
    for (const src of sources) {
      const isScreen = src.id.startsWith("screen:");
      if (!isScreen && matchesBlockedProcessOrWindow(src.name, blockedList)) {
        // Omit sensitive/blocked windows entirely so titles & thumbnails are never leaked
        continue;
      }
      filtered.push({
        id: src.id,
        name: src.name,
        kind: isScreen ? "screen" : "window",
        // Blank screen thumbnails whenever a blocked sensitive window is open on screen
        thumbnailDataUrl: isScreen && hasBlockedWindowVisible ? "" : src.thumbnail.toDataURL(),
      });
    }
    return filtered;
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
    const policy = await this.getPolicyState().catch(() => null);
    if (policy) {
      this.emitPolicyChanged(policy, {
        lastActionLabel: result.ok ? actionLabel : null,
        reason: result.ok ? "action_executed" : result.check.code,
      });
    }
  }

  async executeAction(input: ComputerActionInput): Promise<ComputerActionResult> {
    const supportedKinds = new Set([
      "list_sources",
      "screenshot",
      "open_url",
      "focus_hint",
      "get_active_window",
      "click",
      "move",
      "drag",
      "scroll",
      "type_text",
      "press_key",
      "wait",
      "ui_tree",
      "ui_invoke",
      "ui_set_value",
    ]);
    if (!supportedKinds.has(input.kind)) {
      return {
        ok: false,
        check: {
          allowed: false,
          code: "unsupported_action",
          reason: `Unsupported Computer Use action kind: "${String(input.kind)}"`,
          remainingSteps: 0,
        },
        message: `Unsupported Computer Use action kind: "${String(input.kind)}"`,
      };
    }

    const actionLabel = formatActionLabel(input);
    const toolName = `computer_${input.kind}`;

    // 1. Native Rust Win32 atomic actions (coordinate/foreground inspection + policy check + SendInput/UIA)
    if (
      input.kind === "get_active_window" ||
      input.kind === "click" ||
      input.kind === "move" ||
      input.kind === "drag" ||
      input.kind === "scroll" ||
      input.kind === "type_text" ||
      input.kind === "press_key" ||
      input.kind === "ui_tree" ||
      input.kind === "ui_invoke" ||
      input.kind === "ui_set_value"
    ) {
      const result = await this.executeNativeAction(input);
      await this.syncPolicyAfterAction(actionLabel, result, input.sessionId, toolName);
      return result;
    }

    // 2. Native Windows fast window focus (falls back to injected mock or macOS AppleScript)
    if (input.kind === "focus_hint") {
      if (!(input.windowTitle ?? "").trim() && !(input.targetProcess ?? "").trim()) {
        return {
          ok: false,
          check: {
            allowed: false,
            code: "invalid_input",
            reason: "Provide windowTitle or targetProcess to focus a window.",
            remainingSteps: 0,
          },
          message: "Provide windowTitle or targetProcess to focus a window.",
        };
      }
      if (!this.focusWindowImpl && process.platform === "win32") {
        const res = await this.host.call("computer.nativeExecute", {
          actionKind: "focus_hint",
          sessionId: input.sessionId ?? null,
          selfPid: process.pid,
          windowTitle: input.windowTitle,
          targetProcess: input.targetProcess,
        });
        const out: ComputerActionResult = {
          ok: res.ok,
          check: res.check,
          message: res.message,
          targetWindow: res.targetWindow,
        };
        await this.syncPolicyAfterAction(actionLabel, out, input.sessionId, "computer_focus_window");
        return out;
      }
    }

    // 3. Guarded wait (cancellable on emergencyStop)
    if (input.kind === "wait") {
      const durationMs = Math.max(100, Math.min(5000, Math.round(input.durationMs ?? 500)));
      const check = await this.host.call("computer.checkAction", {
        actionKind: "wait",
        targetProcess: "",
        targetWindowTitle: "",
        targetPid: null,
        selfPid: process.pid,
        sessionId: input.sessionId ?? null,
      });
      if (!check.allowed) {
        const blocked: ComputerActionResult = { ok: false, check, message: check.reason };
        await this.syncPolicyAfterAction(actionLabel, blocked, input.sessionId, "computer_wait");
        return blocked;
      }
      const started = Date.now();
      while (Date.now() - started < durationMs) {
        const slice = Math.min(120, durationMs - (Date.now() - started));
        await new Promise((r) => setTimeout(r, slice));
        const st = await this.getPolicyState().catch(() => null);
        if (!st?.activeGrant || st.activeGrant.revoked) {
          const aborted: ComputerActionResult = {
            ok: false,
            check: {
              allowed: false,
              code: "GRANT_REVOKED",
              reason: "Wait aborted because Computer Use lease was revoked.",
              remainingSteps: 0,
            },
            message: "Wait aborted because Computer Use lease was revoked.",
          };
          await this.syncPolicyAfterAction(actionLabel, aborted, input.sessionId, "computer_wait");
          return aborted;
        }
      }
      const done: ComputerActionResult = {
        ok: true,
        check,
        message: `Waited ${durationMs}ms`,
      };
      await this.syncPolicyAfterAction(actionLabel, done, input.sessionId, "computer_wait");
      return done;
    }

    // 4. Pre-validate open_url before consuming a lease step
    let parsedOpenUrl: URL | null = null;
    if (input.kind === "open_url") {
      const rawUrl = (input.url ?? "").trim();
      try {
        parsedOpenUrl = new URL(rawUrl);
      } catch {
        return {
          ok: false,
          check: {
            allowed: false,
            code: "invalid_url",
            reason: "Invalid URL for open_url action",
            remainingSteps: 0,
          },
          message: "Invalid URL for open_url action",
        };
      }
      if (parsedOpenUrl.protocol !== "https:" && parsedOpenUrl.protocol !== "http:") {
        return {
          ok: false,
          check: {
            allowed: false,
            code: "invalid_url",
            reason: "Only http(s) URLs are allowed",
            remainingSteps: 0,
          },
          message: "Only http(s) URLs are allowed",
        };
      }
    }

    // Normalize targetProcess so `.exe`-omitted variants cannot bypass Rust's exact blocklist
    const policySnapshot = await this.getPolicyState().catch(() => null);
    const allBlocked = [
      ...(policySnapshot?.hardBlockedProcesses ?? []),
      ...(policySnapshot?.customBlockedProcesses ?? []),
    ];
    const normalizedTargetProc = normalizeProcessToken(input.targetProcess ?? "");
    const matchedBlockedProc =
      normalizedTargetProc &&
      allBlocked.find((b) => normalizeProcessToken(b) === normalizedTargetProc);

    const checkParams = {
      actionKind: input.kind,
      targetProcess: matchedBlockedProc || input.targetProcess || "",
      targetWindowTitle: input.windowTitle ?? "",
      targetPid: input.targetPid ?? null,
      selfPid: process.pid,
      sessionId: input.sessionId ?? null,
    };
    const check = await this.host.call("computer.checkAction", checkParams);

    if (!check.allowed) {
      await this.host
        .call("audit.record", {
          category: "computer_use",
          action: "computer.action_blocked",
          sessionId: input.sessionId ?? null,
          summary: `Blocked Computer Use action "${input.kind}": ${check.code}`,
          detail: {
            kind: input.kind,
            code: check.code,
            reason: check.reason,
            targetProcess: input.targetProcess ?? "",
            windowTitle: input.windowTitle ?? "",
          },
          severity: "warn",
        })
        .catch(() => {});
      const blocked: ComputerActionResult = {
        ok: false,
        check,
        message: check.reason,
      };
      await this.syncPolicyAfterAction(actionLabel, blocked, input.sessionId, toolName);
      return blocked;
    }

    if (input.kind === "list_sources") {
      const sources = await this.listCaptureSources(allBlocked);
      await this.recordAllowedAudit(
        input,
        check.remainingSteps,
        `Listed ${sources.length} sources`,
      );
      const out: ComputerActionResult = {
        ok: true,
        check,
        message: `Enumerated ${sources.length} capture sources`,
        sources,
      };
      await this.syncPolicyAfterAction(actionLabel, out, input.sessionId, toolName);
      return out;
    }

    if (input.kind === "screenshot") {
      const out = await this.captureGuardedScreenshot(input, check, allBlocked);
      await this.syncPolicyAfterAction(actionLabel, out, input.sessionId, toolName);
      return out;
    }

    if (input.kind === "open_url" && parsedOpenUrl) {
      await shell.openExternal(parsedOpenUrl.toString());
      await this.recordAllowedAudit(input, check.remainingSteps, `Opened ${parsedOpenUrl.origin}`);
      const out: ComputerActionResult = {
        ok: true,
        check,
        message: `Opened ${parsedOpenUrl.toString()}`,
      };
      await this.syncPolicyAfterAction(actionLabel, out, input.sessionId, toolName);
      return out;
    }

    const focusFn = this.focusWindowImpl ?? focusWindowDarwinFallback;
    const focused = await focusFn({
      windowTitle: input.windowTitle,
      targetProcess: input.targetProcess,
      blockedProcesses: allBlocked,
      selfPid: process.pid,
    });
    await this.recordAllowedAudit(input, check.remainingSteps, focused.message);
    const out: ComputerActionResult = {
      ok: focused.ok,
      check,
      message: focused.message,
    };
    await this.syncPolicyAfterAction(actionLabel, out, input.sessionId, "computer_focus_window");
    return out;
  }

  private async executeNativeAction(input: ComputerActionInput): Promise<ComputerActionResult> {
    if (input.kind === "get_active_window") {
      const res = await this.host.call("computer.nativeExecute", {
        actionKind: "get_active_window",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
      });
      return {
        ok: res.ok,
        check: res.check,
        message: res.message,
        displayMetrics: res.displayMetrics,
        activeWindow: res.activeWindow,
      };
    }

    if (input.kind === "ui_tree") {
      const res = await this.host.call("computer.nativeExecute", {
        actionKind: "ui_tree",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
        windowTitle: input.windowTitle,
        targetProcess: input.targetProcess,
        maxDepth: input.maxDepth,
        maxNodes: input.maxNodes,
        query: input.query,
      });
      return {
        ok: res.ok,
        check: res.check,
        message: res.message,
        targetWindow: res.targetWindow,
        uiTree: res.uiTree,
      };
    }

    if (input.kind === "ui_invoke") {
      const refId = (input.refId ?? "").trim();
      if (!refId) {
        return {
          ok: false,
          check: {
            allowed: false,
            code: "invalid_input",
            reason: "ui_invoke requires a non-empty 'refId' from computer_ui_tree.",
            remainingSteps: 0,
          },
          message: "ui_invoke requires a non-empty 'refId' from computer_ui_tree.",
        };
      }
      const res = await this.host.call("computer.nativeExecute", {
        actionKind: "ui_invoke",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
        refId,
        uiAction: input.uiAction ?? "auto",
      });
      return {
        ok: res.ok,
        check: res.check,
        message: res.message,
        targetWindow: res.targetWindow,
        uiNode: res.uiNode,
        executedPattern: res.executedPattern,
      };
    }

    if (input.kind === "ui_set_value") {
      const refId = (input.refId ?? "").trim();
      const value = input.value;
      if (!refId || typeof value !== "string" || value.length > 2000) {
        return {
          ok: false,
          check: {
            allowed: false,
            code: "invalid_input",
            reason: "ui_set_value requires a non-empty 'refId' and a string 'value' (<= 2000 chars).",
            remainingSteps: 0,
          },
          message: "ui_set_value requires a non-empty 'refId' and a string 'value' (<= 2000 chars).",
        };
      }
      const res = await this.host.call("computer.nativeExecute", {
        actionKind: "ui_set_value",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
        refId,
        value,
      });
      return {
        ok: res.ok,
        check: res.check,
        message: res.message,
        targetWindow: res.targetWindow,
        uiNode: res.uiNode,
        executedPattern: res.executedPattern,
      };
    }

    if (input.kind === "type_text") {
      const text = input.text ?? "";
      if (!text.length || text.length > 2000) {
        return {
          ok: false,
          check: {
            allowed: false,
            code: "invalid_input",
            reason: "type_text requires 1..2000 characters.",
            remainingSteps: 0,
          },
          message: "type_text requires 1..2000 characters.",
        };
      }
      const res = await this.host.call("computer.nativeExecute", {
        actionKind: "type_text",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
        text,
        submit: Boolean(input.submit),
      });
      return {
        ok: res.ok,
        check: res.check,
        message: res.message,
        targetWindow: res.targetWindow,
      };
    }

    if (input.kind === "press_key") {
      const key = (input.key ?? "").trim();
      if (!key) {
        return {
          ok: false,
          check: {
            allowed: false,
            code: "invalid_input",
            reason: "press_key requires a non-empty 'key' string (e.g. 'Enter', 'Ctrl+C').",
            remainingSteps: 0,
          },
          message: "press_key requires a non-empty 'key' string (e.g. 'Enter', 'Ctrl+C').",
        };
      }
      const res = await this.host.call("computer.nativeExecute", {
        actionKind: "press_key",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
        key,
      });
      return {
        ok: res.ok,
        check: res.check,
        message: res.message,
        targetWindow: res.targetWindow,
      };
    }

    // Coordinate-based actions: map screenshot / normalized_1000 / screen -> physical OS pixels
    const metrics = await this.getDisplayMetrics().catch(() => null);
    const lastMeta = this.getSessionScreenshotMeta(input.sessionId);

    if (input.kind === "drag") {
      if (
        typeof input.fromX !== "number" ||
        typeof input.fromY !== "number" ||
        typeof input.toX !== "number" ||
        typeof input.toY !== "number"
      ) {
        return {
          ok: false,
          check: {
            allowed: false,
            code: "invalid_input",
            reason: "drag requires numeric fromX, fromY, toX, toY.",
            remainingSteps: 0,
          },
          message: "drag requires numeric fromX, fromY, toX, toY.",
        };
      }
      const fromPt = mapCoordinatesToPhysicalScreen(
        { x: input.fromX, y: input.fromY },
        input.coordinateSpace,
        lastMeta,
        metrics,
      );
      const toPt = mapCoordinatesToPhysicalScreen(
        { x: input.toX, y: input.toY },
        input.coordinateSpace,
        lastMeta,
        metrics,
      );
      const res = await this.host.call("computer.nativeExecute", {
        actionKind: "drag",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
        fromX: fromPt.x,
        fromY: fromPt.y,
        toX: toPt.x,
        toY: toPt.y,
        button: input.button ?? "left",
      });
      return {
        ok: res.ok,
        check: res.check,
        message: res.message,
        resolvedPoint: res.resolvedPoint ?? toPt,
        targetWindow: res.targetWindow,
      };
    }

    // click / move / scroll
    if (typeof input.x !== "number" || typeof input.y !== "number") {
      return {
        ok: false,
        check: {
          allowed: false,
          code: "invalid_input",
          reason: `${input.kind} requires numeric x and y coordinates.`,
          remainingSteps: 0,
        },
        message: `${input.kind} requires numeric x and y coordinates.`,
      };
    }
    const pt = mapCoordinatesToPhysicalScreen(
      { x: input.x, y: input.y },
      input.coordinateSpace,
      lastMeta,
      metrics,
    );
    const res = await this.host.call("computer.nativeExecute", {
      actionKind: input.kind,
      sessionId: input.sessionId ?? null,
      selfPid: process.pid,
      x: pt.x,
      y: pt.y,
      button: input.button ?? "left",
      clicks: input.clicks ?? 1,
      modifiers: input.modifiers ?? [],
      deltaX: input.deltaX ?? 0,
      deltaY: input.deltaY ?? 360,
    });
    return {
      ok: res.ok,
      check: res.check,
      message: res.message,
      resolvedPoint: res.resolvedPoint ?? pt,
      targetWindow: res.targetWindow,
    };
  }

  private async captureGuardedScreenshot(
    input: ComputerActionInput,
    check: ComputerActionResult["check"],
    allBlocked: string[],
  ): Promise<ComputerActionResult> {
    const metrics = await this.getDisplayMetrics().catch(() => null);
    let scaleFactor = 1;
    let primaryPhysW = metrics?.primaryWidth || 1920;
    let primaryPhysH = metrics?.primaryHeight || 1080;
    try {
      const display = screen.getPrimaryDisplay();
      scaleFactor = display.scaleFactor || 1;
      if (!metrics?.primaryWidth) {
        primaryPhysW = Math.round(display.size.width * scaleFactor);
        primaryPhysH = Math.round(display.size.height * scaleFactor);
      }
    } catch {
      // Fallback in non-Electron unit test environments
    }

    // If user requests a zoomed region, capture at full native resolution before cropping for crisp small-text legibility.
    const captureSize = input.region
      ? { width: Math.min(3840, primaryPhysW), height: Math.min(2160, primaryPhysH) }
      : computeScaledCaptureSize(primaryPhysW, primaryPhysH, MAX_SCREENSHOT_EDGE);

    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: captureSize,
      fetchWindowIcons: false,
    });
    const wantedTitle = (input.windowTitle ?? "").trim().toLowerCase();
    let matched: (typeof sources)[number] | undefined;
    if (wantedTitle) {
      matched = sources.find(
        (s) => !s.id.startsWith("screen:") && s.name.toLowerCase().includes(wantedTitle),
      );
      if (!matched) {
        return {
          ok: false,
          check,
          message: `Requested window "${input.windowTitle?.trim()}" was not found; refusing to fall back to full-screen capture.`,
        };
      }
    } else {
      matched = sources.find((s) => s.id.startsWith("screen:")) ?? sources[0];
    }

    if (!matched) {
      return {
        ok: false,
        check,
        message: "No capture source available",
      };
    }

    if (matchesBlockedProcessOrWindow(matched.name, allBlocked)) {
      return {
        ok: false,
        check,
        message: `Matched capture source "${matched.name}" is blocked by Computer Use policy`,
      };
    }
    if (matched.id.startsWith("screen:")) {
      const sensitiveWindow = sources.find((s) => {
        if (s.id.startsWith("screen:")) return false;
        return matchesBlockedProcessOrWindow(s.name, allBlocked);
      });
      if (sensitiveWindow) {
        return {
          ok: false,
          check,
          message: `Full-screen screenshot refused: blocked window "${sensitiveWindow.name}" is visible`,
        };
      }
    }

    let img = matched.thumbnail;
    const rawSize = img.getSize();
    let regionRect: ComputerRect = {
      left: 0,
      top: 0,
      width: primaryPhysW,
      height: primaryPhysH,
    };

    if (input.region && !matched.id.startsWith("screen:")) {
      return {
        ok: false,
        check,
        message: "Region zoom is only supported for screen captures, not single-window captures.",
      };
    }

    if (
      input.region &&
      matched.id.startsWith("screen:") &&
      rawSize.width > 0 &&
      rawSize.height > 0 &&
      typeof img.crop === "function"
    ) {
      const prevMeta = this.getSessionScreenshotMeta(input.sessionId);
      const topLeft = mapCoordinatesToPhysicalScreen(
        { x: input.region.x, y: input.region.y },
        input.coordinateSpace,
        prevMeta,
        metrics,
      );
      const bottomRight = mapCoordinatesToPhysicalScreen(
        { x: input.region.x + input.region.width, y: input.region.y + input.region.height },
        input.coordinateSpace,
        prevMeta,
        metrics,
      );
      const scaleX = rawSize.width / Math.max(1, primaryPhysW);
      const scaleY = rawSize.height / Math.max(1, primaryPhysH);
      const cropRect = computeSafeCropRect(
        rawSize.width,
        rawSize.height,
        topLeft.x * scaleX,
        topLeft.y * scaleY,
        (bottomRight.x - topLeft.x) * scaleX,
        (bottomRight.y - topLeft.y) * scaleY,
      );
      img = img.crop(cropRect);
      regionRect = {
        left: Math.round(cropRect.x / scaleX),
        top: Math.round(cropRect.y / scaleY),
        width: Math.round(cropRect.width / scaleX),
        height: Math.round(cropRect.height / scaleY),
      };
    }

    const finalSize = img.getSize();
    const screenshotMeta: ComputerScreenshotMeta = {
      imageWidth: finalSize.width || captureSize.width,
      imageHeight: finalSize.height || captureSize.height,
      sourceKind: matched.id.startsWith("screen:") ? "screen" : "window",
      sourceName: matched.name,
      region: regionRect,
      scaleFactor,
      virtualScreen: metrics?.virtualScreen ?? {
        left: 0,
        top: 0,
        width: primaryPhysW,
        height: primaryPhysH,
      },
      cursorX: metrics?.cursorX ?? 0,
      cursorY: metrics?.cursorY ?? 0,
      foregroundWindow: metrics?.foregroundWindow ?? null,
    };

    // Only update coordinate-mapping context for screen captures so window-only crops don't skew screen clicks.
    if (screenshotMeta.sourceKind === "screen") {
      this.setSessionScreenshotMeta(input.sessionId, screenshotMeta);
    }

    const capturedDataUrl = img.toDataURL();
    await this.recordAllowedAudit(
      input,
      check.remainingSteps,
      `Captured ${input.region ? "zoom " : ""}screenshot from ${matched.name} (${screenshotMeta.imageWidth}x${screenshotMeta.imageHeight})`,
    );
    return {
      ok: true,
      check,
      message: `Captured "${matched.name}" (${screenshotMeta.imageWidth}x${screenshotMeta.imageHeight}, scale=${scaleFactor}x)`,
      capturedDataUrl,
      screenshotMeta,
      displayMetrics: metrics ?? undefined,
    };
  }

  private async recordAllowedAudit(
    input: ComputerActionInput,
    remainingSteps: number,
    summary: string,
  ): Promise<void> {
    await this.host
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
