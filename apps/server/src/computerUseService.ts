import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerCdpLaunchResult,
  ComputerCdpStatus,
  ComputerCoordinateSpace,
  ComputerDisplayMetrics,
  ComputerGrantNeededEvent,
  ComputerPolicyChangedEvent,
  ComputerRect,
  ComputerScreenshotMeta,
  ComputerSomMark,
  ComputerUiTreeSnapshot,
  ComputerUseCheckResult,
  ComputerUseGrant,
  ComputerUsePolicyState,
  HostRpcMethods,
} from "@agy-desktop/shared";
import { desktopCapturer, globalShortcut, nativeImage, screen, shell } from "./hostPlatform.ts";
import { type ContactSheetFrameInput, composeBgraContactSheet } from "./computerUseContactSheet.ts";
import {
  buildSomMarksFromUiTree,
  DEFAULT_SOM_MAX_MARKS,
  MAX_SOM_MAX_MARKS,
  renderSomOverlayOnBgraBitmap,
} from "./computerUseSom.ts";
import type {
  DesktopComputerOverlayFactory,
  DesktopComputerOverlayPort,
} from "./desktopHostPorts.ts";
import {
  buildCdpLaunchCommand,
  discoverChromeCdpEndpoint,
  launchExternalCdpBrowser,
  listChromeCdpTabs,
} from "./externalChromeCdp.ts";
import type { RustHostClient } from "./hostClient.ts";

interface PersistedComputerUseSettings {
  enabled: boolean;
  defaultMaxSteps: number;
  defaultTtlSeconds: number;
  customBlockedProcesses: string[];
  cdpEnabled?: boolean;
  cdpPort?: number;
}

const DEFAULT_CDP_PORT = 9222;
function clampCdpPort(raw?: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const rounded = Math.round(raw);
    if (rounded >= 1024 && rounded <= 65535) return rounded;
  }
  return DEFAULT_CDP_PORT;
}

const DEFAULT_EMERGENCY_SHORTCUTS = ["CommandOrControl+Shift+F12", "Alt+Shift+Escape"] as const;
const MAX_SCREENSHOT_EDGE = 1440;
const SCREENSHOT_JPEG_QUALITY = 80;

export function isNativeComputerUseSupported(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "win32" || platform === "darwin";
}

function isMacosPermissionErrorText(text: string | null | undefined): boolean {
  return Boolean(text?.includes("MACOS_PERMISSION_REQUIRED"));
}

function isMacosPermissionCheck(
  check?: { code?: string; reason?: string } | null,
  message?: string | null,
): boolean {
  return (
    check?.code === "MACOS_PERMISSION_REQUIRED" ||
    isMacosPermissionErrorText(check?.reason) ||
    isMacosPermissionErrorText(message)
  );
}

function buildMacosPermissionErrorResult(err: unknown): ComputerActionResult | null {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (!isMacosPermissionErrorText(msg)) return null;
  return {
    ok: false,
    check: {
      allowed: false,
      code: "MACOS_PERMISSION_REQUIRED",
      reason: msg,
      remainingSteps: 0,
    },
    message: msg,
  };
}

const DARWIN_NATIVE_FOCUS_FALLBACK_CODES = new Set([
  "UNSUPPORTED_PLATFORM",
  "NATIVE_UNAVAILABLE",
  "NATIVE_FOCUS_UNAVAILABLE",
  "NATIVE_FOCUS_FAILED",
  "NOT_IMPLEMENTED",
]);

export function resolveScreenshotDetailProfile(detail?: "fast" | "standard" | "high"): {
  detail: "fast" | "standard" | "high";
  maxEdge: number;
  jpegQuality: number;
} {
  if (detail === "fast") {
    return { detail: "fast", maxEdge: 1024, jpegQuality: 65 };
  }
  if (detail === "high") {
    return { detail: "high", maxEdge: 1600, jpegQuality: 88 };
  }
  return { detail: "standard", maxEdge: MAX_SCREENSHOT_EDGE, jpegQuality: SCREENSHOT_JPEG_QUALITY };
}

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
      const boundaryRe = new RegExp(
        `(?:^|[^a-z0-9])${escapeRegExpLiteral(tok)}(?:$|[^a-z0-9])`,
        "i",
      );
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

  const mappedScreenshot =
    lastScreenshot && lastScreenshot.sourceKind === "screen" && lastScreenshot.region
      ? lastScreenshot
      : null;
  const refRect = mappedScreenshot?.region ?? fallbackRect;

  if (space === "normalized_1000") {
    const nx = Math.max(0, Math.min(1000, point.x)) / 1000;
    const ny = Math.max(0, Math.min(1000, point.y)) / 1000;
    return clampToVirtual(refRect.left + nx * refRect.width, refRect.top + ny * refRect.height);
  }

  // Default: "screenshot" pixel space relative to the most recent screen capture's dimensions
  if (mappedScreenshot && mappedScreenshot.imageWidth > 0 && mappedScreenshot.imageHeight > 0) {
    const rx =
      Math.max(0, Math.min(mappedScreenshot.imageWidth, point.x)) / mappedScreenshot.imageWidth;
    const ry =
      Math.max(0, Math.min(mappedScreenshot.imageHeight, point.y)) / mappedScreenshot.imageHeight;
    return clampToVirtual(refRect.left + rx * refRect.width, refRect.top + ry * refRect.height);
  }

  return clampToVirtual(point.x, point.y);
}

/**
 * Formats screenshot metadata lines returned to the LLM via MCP.
 * Keeps `sourceKind === "window"` captures explicitly read-only so models never feed
 * unmapped window-local pixel coordinates into screen-space `computer_click` / `region` calls.
 */
export function formatComputerScreenshotMetaLines(meta: ComputerScreenshotMeta): string[] {
  const foregroundLine = meta.foregroundWindow
    ? [
        `Foreground window: ${meta.foregroundWindow.processName} | "${meta.foregroundWindow.title}" (pid=${meta.foregroundWindow.pid})`,
      ]
    : [];

  const somLines: string[] = [];
  if (meta.annotated && meta.somMarks && meta.somMarks.length > 0) {
    somLines.push(
      `SoM annotations (${meta.somMarks.length} marks drawn; refIds ready for computer_ui_invoke / computer_ui_set_value):`,
    );
    for (const m of meta.somMarks) {
      const labelPart = m.name ? ` "${m.name}"` : "";
      const patPart = m.patterns.length > 0 ? ` [${m.patterns.join(",")}]` : "";
      somLines.push(
        `- ${m.refId} | ${m.controlType}${labelPart} | center=(${m.center.x},${m.center.y})${patPart}`,
      );
    }
    somLines.push(
      "Tip: SoM refIds & pixel centers are already inline above — invoke computer_ui_invoke / computer_click directly without an extra read_file unless visual inspection is required.",
    );
  } else if (meta.somSkippedReason) {
    somLines.push(`SoM annotations skipped: ${meta.somSkippedReason}`);
  }

  if (meta.sourceKind === "screen" && meta.region) {
    return [
      `Coordinate metadata: image=${meta.imageWidth}x${meta.imageHeight}, physicalRegion=(${meta.region.left},${meta.region.top},${meta.region.width}x${meta.region.height}), scaleFactor=${meta.scaleFactor}, cursor=(${meta.cursorX},${meta.cursorY})`,
      ...foregroundLine,
      `Pass screenshot pixel coordinates (0..${meta.imageWidth}, 0..${meta.imageHeight}) directly to computer_click / computer_move / computer_drag / computer_scroll (or pass region to zoom).`,
      ...somLines,
    ];
  }

  return [
    `Window capture metadata: sourceKind=window, image=${meta.imageWidth}x${meta.imageHeight}, scaleFactor=${meta.scaleFactor}, cursor=(${meta.cursorX},${meta.cursorY}) (visual inspection only; screen click coordinate space was NOT updated)`,
    ...foregroundLine,
    "Note: Single-window screenshots do not update screen click coordinates and do not support region zoom. Use computer_ui_tree (pointerless) or capture the full screen before calling computer_click / computer_move / computer_drag / region zoom.",
    ...somLines,
  ];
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
    case "wait_for_settle":
      return `Wait Settle (<=${Math.round(input.maxWaitMs ?? 5000)}ms)`;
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
  private cdpEnabled = true;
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
    const port =
      typeof requestedPort === "number" && Number.isFinite(requestedPort)
        ? clampCdpPort(requestedPort)
        : this.cdpPort;
    const launchCommand = buildCdpLaunchCommand(port);
    if (!this.cdpEnabled) {
      return {
        cdpEnabled: false,
        configuredPort: this.cdpPort,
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
        configuredPort: this.cdpPort,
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
      configuredPort: this.cdpPort,
      connected: true,
      port: endpoint.port,
      browser: endpoint.browser,
      protocolVersion: endpoint.protocolVersion,
      tabCount: tabs.length,
      tabs: tabs.slice(0, 12).map((t) => ({ id: t.id, title: t.title, url: t.url })),
      launchCommand,
    };
  }

  async launchCdpBrowser(requestedPort?: number): Promise<ComputerCdpLaunchResult> {
    const port =
      typeof requestedPort === "number" && Number.isFinite(requestedPort)
        ? clampCdpPort(requestedPort)
        : this.cdpPort;
    if (!this.cdpEnabled) {
      this.cdpEnabled = true;
      const latest = await this.getPolicyState().catch(() => null);
      if (latest) {
        this.persistSettings(latest);
        this.emitPolicyChanged(latest, { reason: "settings_updated" });
      }
    }
    const res = await launchExternalCdpBrowser(port);
    const status = await this.getCdpStatus(port);
    return {
      ok: res.ok,
      port: res.port,
      browserName: res.browserName,
      execPath: res.execPath,
      message: res.message,
      status,
    };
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
      (src) =>
        !src.id.startsWith("screen:") && matchesBlockedProcessOrWindow(src.name, blockedList),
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
      "wait_for_settle",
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
      input.kind === "wait_for_settle" ||
      input.kind === "ui_tree" ||
      input.kind === "ui_invoke" ||
      input.kind === "ui_set_value"
    ) {
      const rawResult = await this.executeNativeAction(input).catch((err) => {
        const permErr = buildMacosPermissionErrorResult(err);
        if (permErr) return permErr;
        throw err;
      });
      const result: ComputerActionResult =
        !rawResult.ok && isMacosPermissionCheck(rawResult.check, rawResult.message)
          ? {
              ...rawResult,
              check: {
                ...rawResult.check,
                code: "MACOS_PERMISSION_REQUIRED",
                reason: rawResult.check.reason || rawResult.message,
              },
            }
          : rawResult;
      await this.syncPolicyAfterAction(actionLabel, result, input.sessionId, toolName);
      return result;
    }

    // 2. Native Windows/macOS fast window focus (falls back to injected mock or macOS AppleScript)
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
      if (!this.focusWindowImpl && isNativeComputerUseSupported()) {
        try {
          const res = await this.host.call("computer.nativeExecute", {
            actionKind: "focus_hint",
            sessionId: input.sessionId ?? null,
            selfPid: process.pid,
            windowTitle: input.windowTitle,
            targetProcess: input.targetProcess,
          });
          const canFallbackDarwin =
            process.platform === "darwin" &&
            !res.ok &&
            !isMacosPermissionCheck(res.check, res.message) &&
            DARWIN_NATIVE_FOCUS_FALLBACK_CODES.has(res.check?.code ?? "");
          if (!canFallbackDarwin) {
            const out: ComputerActionResult = {
              ok: res.ok,
              check: isMacosPermissionCheck(res.check, res.message)
                ? {
                    ...res.check,
                    code: "MACOS_PERMISSION_REQUIRED",
                    reason: res.check.reason || res.message,
                  }
                : res.check,
              message: res.message,
              targetWindow: res.targetWindow,
            };
            await this.syncPolicyAfterAction(
              actionLabel,
              out,
              input.sessionId,
              "computer_focus_window",
            );
            return out;
          }
        } catch (err) {
          const permErr = buildMacosPermissionErrorResult(err);
          if (permErr) {
            await this.syncPolicyAfterAction(
              actionLabel,
              permErr,
              input.sessionId,
              "computer_focus_window",
            );
            return permErr;
          }
          if (process.platform !== "darwin") {
            throw err;
          }
          // Fall through on darwin to the blocklist-checked osascript fallback
        }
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

    // Snapshot current policy state so pre-validation errors report accurate remainingSteps
    // and never burn lease budget on invalid inputs or missing capture targets.
    const policySnapshot = await this.getPolicyState().catch(() => null);
    const activeGrant = policySnapshot?.activeGrant ?? null;
    const currentRemainingSteps =
      activeGrant && !activeGrant.revoked
        ? Math.max(0, activeGrant.maxSteps - activeGrant.stepsUsed)
        : 0;
    const allBlocked = [
      ...(policySnapshot?.hardBlockedProcesses ?? []),
      ...(policySnapshot?.customBlockedProcesses ?? []),
    ];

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
            remainingSteps: currentRemainingSteps,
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
            remainingSteps: currentRemainingSteps,
          },
          message: "Only http(s) URLs are allowed",
        };
      }
    }

    if (input.kind === "screenshot" && input.region && (input.windowTitle ?? "").trim()) {
      const msg = "Region zoom is only supported for screen captures, not single-window captures.";
      return {
        ok: false,
        check: {
          allowed: false,
          code: "invalid_input",
          reason: msg,
          remainingSteps: currentRemainingSteps,
        },
        message: msg,
      };
    }

    // Normalize targetProcess so `.exe`-omitted variants cannot bypass Rust's exact blocklist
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

    const hasLikelyActiveLease = Boolean(
      policySnapshot?.enabled &&
        activeGrant &&
        !activeGrant.revoked &&
        currentRemainingSteps > 0 &&
        Date.now() < activeGrant.expiresAt &&
        (!activeGrant.sessionId || activeGrant.sessionId === (input.sessionId ?? null)),
    );

    if (input.kind === "screenshot" && hasLikelyActiveLease) {
      const out = await this.captureGuardedScreenshot(
        input,
        allBlocked,
        currentRemainingSteps,
        () => this.host.call("computer.checkAction", checkParams),
      );
      await this.syncPolicyAfterAction(actionLabel, out, input.sessionId, toolName);
      return out;
    }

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
      const out = await this.captureGuardedScreenshot(
        input,
        allBlocked,
        check.remainingSteps,
        async () => check,
      );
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

    if (input.kind === "wait_for_settle") {
      const res = await this.host.call("computer.nativeExecute", {
        actionKind: "wait_for_settle",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
        maxWaitMs: input.maxWaitMs,
        settleMs: input.settleMs,
        minWaitMs: input.minWaitMs,
        pollIntervalMs: input.pollIntervalMs,
        expectTitleChange: Boolean(input.expectTitleChange),
      });
      return {
        ok: res.ok,
        check: res.check,
        message: res.message,
        settle: res.settle,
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
            reason:
              "ui_set_value requires a non-empty 'refId' and a string 'value' (<= 2000 chars).",
            remainingSteps: 0,
          },
          message:
            "ui_set_value requires a non-empty 'refId' and a string 'value' (<= 2000 chars).",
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

  private async detectBlockedVisibleWindow(
    sessionId: string | null | undefined,
    allBlocked: string[],
  ): Promise<string | null> {
    if (isNativeComputerUseSupported()) {
      try {
        const res = await this.host.call("computer.nativeExecute", {
          actionKind: "check_sensitive_windows",
          sessionId: sessionId ?? null,
          selfPid: process.pid,
        });
        if (res.ok) {
          return res.blockedWindow ?? null;
        }
      } catch {
        // Fall through to 1x1 thumbnail window-title check if native RPC fails
      }
    }
    try {
      const winSources = await desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: { width: 1, height: 1 },
        fetchWindowIcons: false,
      });
      const hit = winSources.find(
        (s) => !s.id.startsWith("screen:") && matchesBlockedProcessOrWindow(s.name, allBlocked),
      );
      return hit?.name ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Sub-50ms Win32 native GDI screen capture (`BitBlt` / `StretchBlt(HALFTONE)` via Rust host-core).
   * Returns `null` only when native capture is unavailable/unsupported so the caller can gracefully
   * fall back to Electron's `desktopCapturer`; policy rejections are always returned directly.
   */
  private async tryCaptureNativeFastScreen(
    input: ComputerActionInput,
    scaleFactor: number,
    primaryPhysW: number,
    primaryPhysH: number,
    metrics: ComputerDisplayMetrics | null,
  ): Promise<ComputerActionResult | null> {
    if (
      !this.enableNativeFastCapture ||
      !isNativeComputerUseSupported() ||
      typeof nativeImage?.createFromBitmap !== "function"
    ) {
      return null;
    }

    const wantedTitle = (input.windowTitle ?? "").trim();
    const isWindowCapture = Boolean(wantedTitle);
    let srcRect: ComputerRect | undefined;
    let dstWidth: number | undefined;
    let dstHeight: number | undefined;
    const detailProfile = resolveScreenshotDetailProfile(input.detail);

    if (!isWindowCapture) {
      if (input.region) {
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
        const cropW = Math.max(16, Math.min(3840, Math.round(bottomRight.x - topLeft.x)));
        const cropH = Math.max(16, Math.min(2160, Math.round(bottomRight.y - topLeft.y)));
        srcRect = {
          left: Math.round(topLeft.x),
          top: Math.round(topLeft.y),
          width: cropW,
          height: cropH,
        };
        dstWidth = cropW;
        dstHeight = cropH;
      } else {
        const scaled = computeScaledCaptureSize(primaryPhysW, primaryPhysH, detailProfile.maxEdge);
        dstWidth = scaled.width;
        dstHeight = scaled.height;
      }
    }

    const requestedMaxMarks = Math.max(
      1,
      Math.min(MAX_SOM_MAX_MARKS, Math.round(input.maxMarks ?? DEFAULT_SOM_MAX_MARKS)),
    );

    let res: HostRpcMethods["computer.nativeExecute"]["result"] | null = null;
    try {
      res = await this.host.call("computer.nativeExecute", {
        actionKind: "capture_screen_fast",
        sessionId: input.sessionId ?? null,
        selfPid: process.pid,
        ...(isWindowCapture
          ? {
              windowTitle: wantedTitle,
              targetProcess: input.targetProcess,
              maxEdge: detailProfile.maxEdge,
            }
          : {
              srcRect,
              dstWidth,
              dstHeight,
            }),
        annotate: Boolean(input.annotate),
        maxDepth: 8,
        maxNodes: Math.min(200, Math.max(80, requestedMaxMarks * 3)),
      });
    } catch (err) {
      const permErr = buildMacosPermissionErrorResult(err);
      if (permErr) {
        return permErr;
      }
      return null;
    }

    if (!res || typeof res !== "object" || typeof res.ok !== "boolean" || !res.check) {
      return null;
    }

    if (!res.ok) {
      if (isMacosPermissionCheck(res.check, res.message)) {
        return {
          ok: false,
          check: {
            ...res.check,
            code: "MACOS_PERMISSION_REQUIRED",
            reason: res.check.reason || res.message,
          },
          message: res.message || res.check.reason,
        };
      }
      // Only fall back to Electron desktopCapturer on low-level GDI/native capture failure; never bypass policy rejections.
      if (res.check.code === "NATIVE_CAPTURE_FAILED") {
        return null;
      }
      return {
        ok: false,
        check: res.check,
        message: res.message || res.check.reason,
      };
    }

    const nativeCapture = res.nativeCapture;
    if (!nativeCapture?.bgraPath) {
      return null;
    }

    let bgraBuffer: Buffer;
    try {
      bgraBuffer = fs.readFileSync(nativeCapture.bgraPath);
    } catch {
      return null;
    } finally {
      try {
        fs.rmSync(nativeCapture.bgraPath, { force: true });
      } catch {
        // Ignore best-effort temp frame cleanup failure
      }
    }

    const outWidth = nativeCapture.width;
    const outHeight = nativeCapture.height;
    const regionRect = nativeCapture.region;
    if (bgraBuffer.length < outWidth * outHeight * 4) {
      return null;
    }

    let somMarks: ComputerSomMark[] | undefined;
    let annotated = false;
    let somSkippedReason = res.somSkippedReason ?? undefined;

    if (input.annotate && res.uiTree) {
      const computed = buildSomMarksFromUiTree({
        uiTree: res.uiTree,
        imageWidth: outWidth,
        imageHeight: outHeight,
        referencePhysicalRect: regionRect,
        maxMarks: input.maxMarks,
      });
      if (computed.length > 0) {
        somMarks = computed;
        bgraBuffer = renderSomOverlayOnBgraBitmap(bgraBuffer, outWidth, outHeight, computed);
        annotated = true;
      } else {
        somSkippedReason = "No interactive UIA controls fell within the captured frame.";
      }
    }

    const img = nativeImage.createFromBitmap(bgraBuffer, { width: outWidth, height: outHeight });
    let mimeType: "image/jpeg" | "image/png" = "image/png";
    let capturedDataUrl: string;
    if (typeof img.toJPEG === "function") {
      const jpegBuf = img.toJPEG(detailProfile.jpegQuality);
      if (jpegBuf && jpegBuf.length > 0) {
        mimeType = "image/jpeg";
        capturedDataUrl = `data:image/jpeg;base64,${jpegBuf.toString("base64")}`;
      } else {
        capturedDataUrl = img.toDataURL();
      }
    } else {
      capturedDataUrl = img.toDataURL();
    }

    const nativeBackendTag =
      nativeCapture.backend === "wgc"
        ? "nativeWgc"
        : nativeCapture.backend === "dxgi"
          ? "nativeDxgi"
          : "nativeGdi";
    const dxgiExtra =
      nativeCapture.backend === "wgc" || nativeCapture.backend === "dxgi"
        ? `${nativeCapture.reusedCachedFrame ? ", cached" : ""}${typeof nativeCapture.dirtyRects === "number" ? `, dirty=${nativeCapture.dirtyRects}` : ""}`
        : "";

    const finalMetrics = res.displayMetrics ?? metrics;
    const sourceName = isWindowCapture ? res.targetWindow?.title || wantedTitle : "整个屏幕";
    const screenshotMeta: ComputerScreenshotMeta = {
      imageWidth: outWidth,
      imageHeight: outHeight,
      sourceKind: isWindowCapture ? "window" : "screen",
      sourceName,
      region: isWindowCapture ? null : regionRect,
      scaleFactor,
      virtualScreen: finalMetrics?.virtualScreen ?? {
        left: 0,
        top: 0,
        width: primaryPhysW,
        height: primaryPhysH,
      },
      cursorX: finalMetrics?.cursorX ?? 0,
      cursorY: finalMetrics?.cursorY ?? 0,
      foregroundWindow: finalMetrics?.foregroundWindow ?? null,
      mimeType,
      ...(input.annotate
        ? {
            annotated,
            ...(somMarks ? { somMarks } : {}),
            ...(somSkippedReason ? { somSkippedReason } : {}),
          }
        : {}),
    };

    if (!isWindowCapture) {
      this.setSessionScreenshotMeta(input.sessionId, screenshotMeta);
    }
    void this.recordAllowedAudit(
      input,
      res.check.remainingSteps,
      `Captured ${nativeBackendTag} ${isWindowCapture ? "window " : ""}${detailProfile.detail} ${input.region ? "zoom " : ""}${annotated ? `SoM(${somMarks?.length ?? 0}) ` : ""}screenshot from ${sourceName} (${outWidth}x${outHeight}, ${nativeCapture.elapsedMs}ms, ${mimeType})`,
    );

    return {
      ok: true,
      check: res.check,
      message: `Captured "${sourceName}" (${outWidth}x${outHeight}, scale=${scaleFactor}x, detail=${detailProfile.detail}, ${nativeBackendTag}=${nativeCapture.elapsedMs}ms${dxgiExtra}${annotated ? `, somMarks=${somMarks?.length ?? 0}` : ""})`,
      capturedDataUrl,
      screenshotMeta,
      displayMetrics: finalMetrics ?? undefined,
      ...(res.targetWindow ? { targetWindow: res.targetWindow } : {}),
    };
  }

  private async captureGuardedScreenshot(
    input: ComputerActionInput,
    allBlocked: string[],
    preflightRemainingSteps: number,
    consumeStep: () => Promise<ComputerActionResult["check"]>,
  ): Promise<ComputerActionResult> {
    const rejectBeforeBudget = (code: string, message: string): ComputerActionResult => ({
      ok: false,
      check: {
        allowed: false,
        code,
        reason: message,
        remainingSteps: preflightRemainingSteps,
      },
      message,
    });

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

    const wantedTitle = (input.windowTitle ?? "").trim().toLowerCase();

    // Ultra-fast native WGC/DXGI/GDI path (~15-30ms vs ~3000-4000ms Electron desktopCapturer)
    // for full-screen, region zoom, AND occluded background single-window captures.
    const nativeResult = await this.tryCaptureNativeFastScreen(
      input,
      scaleFactor,
      primaryPhysW,
      primaryPhysH,
      metrics,
    );
    if (nativeResult) {
      return nativeResult;
    }

    const detailProfile = resolveScreenshotDetailProfile(input.detail);

    // If user requests a zoomed region, capture at full native resolution before cropping for crisp small-text legibility.
    const captureSize = input.region
      ? { width: Math.min(3840, primaryPhysW), height: Math.min(2160, primaryPhysH) }
      : computeScaledCaptureSize(primaryPhysW, primaryPhysH, detailProfile.maxEdge);

    let matched: Awaited<ReturnType<typeof desktopCapturer.getSources>>[number] | undefined;

    if (wantedTitle) {
      const windowSources = await desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: captureSize,
        fetchWindowIcons: false,
      });
      matched = windowSources.find(
        (s) => !s.id.startsWith("screen:") && s.name.toLowerCase().includes(wantedTitle),
      );
      if (!matched) {
        return rejectBeforeBudget(
          "WINDOW_NOT_FOUND",
          `Requested window "${input.windowTitle?.trim()}" was not found; refusing to fall back to full-screen capture.`,
        );
      }
    } else {
      // Fast path: capture ONLY the screen source (skipping expensive thumbnail rendering of all background windows)
      // while running <1ms native Win32 EnumWindows sensitive-window screening in parallel.
      const [screenSources, sensitiveWindowName] = await Promise.all([
        desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: captureSize,
          fetchWindowIcons: false,
        }),
        this.detectBlockedVisibleWindow(input.sessionId, allBlocked),
      ]);
      const sensitiveInSources = screenSources.find(
        (s) => !s.id.startsWith("screen:") && matchesBlockedProcessOrWindow(s.name, allBlocked),
      );
      const blockedVisibleName = sensitiveWindowName ?? sensitiveInSources?.name ?? null;
      if (blockedVisibleName) {
        return rejectBeforeBudget(
          "BLOCKED_CAPTURE_SOURCE",
          `Full-screen screenshot refused: blocked window "${blockedVisibleName}" is visible`,
        );
      }
      matched = screenSources.find((s) => s.id.startsWith("screen:")) ?? screenSources[0];
    }

    if (!matched) {
      return rejectBeforeBudget("NO_CAPTURE_SOURCE", "No capture source available");
    }

    if (matchesBlockedProcessOrWindow(matched.name, allBlocked)) {
      return rejectBeforeBudget(
        "BLOCKED_CAPTURE_SOURCE",
        `Matched capture source "${matched.name}" is blocked by Computer Use policy`,
      );
    }

    let img = matched.thumbnail;
    const rawSize = img.getSize();
    const isScreenSource = matched.id.startsWith("screen:");
    let regionRect: ComputerRect | null = isScreenSource
      ? {
          left: 0,
          top: 0,
          width: primaryPhysW,
          height: primaryPhysH,
        }
      : null;

    if (input.region && !isScreenSource) {
      return rejectBeforeBudget(
        "invalid_input",
        "Region zoom is only supported for screen captures, not single-window captures.",
      );
    }

    // Optional Set-of-Marks (SoM) UIA capture before consuming the final lease step so even the last step succeeds.
    let somUiTree: ComputerUiTreeSnapshot | null = null;
    let somSkippedReason: string | undefined;
    if (input.annotate) {
      if (!isNativeComputerUseSupported()) {
        somSkippedReason =
          "Native UI Automation / Accessibility SoM overlay is only supported on Windows and macOS.";
      } else {
        const requestedMaxMarks = Math.max(
          1,
          Math.min(MAX_SOM_MAX_MARKS, Math.round(input.maxMarks ?? DEFAULT_SOM_MAX_MARKS)),
        );
        try {
          const uiaRes = await this.host.call("computer.nativeExecute", {
            actionKind: "ui_tree_som",
            sessionId: input.sessionId ?? null,
            selfPid: process.pid,
            windowTitle: isScreenSource ? undefined : input.windowTitle || matched.name,
            targetProcess: input.targetProcess,
            maxDepth: 8,
            maxNodes: Math.min(200, Math.max(80, requestedMaxMarks * 3)),
          });
          if (uiaRes.ok && uiaRes.uiTree) {
            somUiTree = uiaRes.uiTree;
          } else {
            somSkippedReason =
              uiaRes.message || uiaRes.check?.reason || "No UIA tree available for target window.";
          }
        } catch (err) {
          somSkippedReason = err instanceof Error ? err.message : String(err);
        }
      }
    }

    // Consume a lease step only after target resolution and policy checks pass.
    const check = await consumeStep();
    if (!check.allowed) {
      return {
        ok: false,
        check,
        message: check.reason,
      };
    }

    if (
      input.region &&
      isScreenSource &&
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
    const outWidth = finalSize.width || captureSize.width;
    const outHeight = finalSize.height || captureSize.height;

    let somMarks: ComputerSomMark[] | undefined;
    let annotated = false;
    if (input.annotate && somUiTree) {
      const refRect = isScreenSource ? regionRect : somUiTree.window.rect;
      if (refRect && refRect.width > 0 && refRect.height > 0) {
        const computed = buildSomMarksFromUiTree({
          uiTree: somUiTree,
          imageWidth: outWidth,
          imageHeight: outHeight,
          referencePhysicalRect: refRect,
          maxMarks: input.maxMarks,
        });
        if (computed.length > 0) {
          somMarks = computed;
          if (
            typeof img.toBitmap === "function" &&
            typeof nativeImage?.createFromBitmap === "function"
          ) {
            const rawBitmap = img.toBitmap();
            if (rawBitmap.length >= outWidth * outHeight * 4) {
              const overlaid = renderSomOverlayOnBgraBitmap(
                rawBitmap,
                outWidth,
                outHeight,
                computed,
              );
              img = nativeImage.createFromBitmap(overlaid, { width: outWidth, height: outHeight });
              annotated = true;
            }
          }
          if (!annotated) {
            somSkippedReason = "Bitmap overlay encoder unavailable in current runtime.";
          }
        } else {
          somSkippedReason = "No interactive UIA controls fell within the captured frame.";
        }
      } else {
        somSkippedReason = "Target window physical bounds unavailable for SoM projection.";
      }
    }

    const screenshotMeta: ComputerScreenshotMeta = {
      imageWidth: outWidth,
      imageHeight: outHeight,
      sourceKind: isScreenSource ? "screen" : "window",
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
      ...(input.annotate
        ? {
            annotated,
            ...(somMarks ? { somMarks } : {}),
            ...(somSkippedReason ? { somSkippedReason } : {}),
          }
        : {}),
    };

    // Encode as JPEG using detailProfile quality to shrink payload ~85% and accelerate transport;
    // falls back cleanly to PNG data URL in unit test mocks or unsupported runtimes.
    let mimeType: "image/jpeg" | "image/png" = "image/png";
    let capturedDataUrl: string;
    if (typeof img.toJPEG === "function") {
      const jpegBuf = img.toJPEG(detailProfile.jpegQuality);
      if (jpegBuf && jpegBuf.length > 0) {
        mimeType = "image/jpeg";
        capturedDataUrl = `data:image/jpeg;base64,${jpegBuf.toString("base64")}`;
      } else {
        capturedDataUrl = img.toDataURL();
      }
    } else {
      capturedDataUrl = img.toDataURL();
    }
    screenshotMeta.mimeType = mimeType;

    // Only update coordinate-mapping context for screen captures so window-only crops don't skew screen clicks.
    if (screenshotMeta.sourceKind === "screen") {
      this.setSessionScreenshotMeta(input.sessionId, screenshotMeta);
    }

    void this.recordAllowedAudit(
      input,
      check.remainingSteps,
      `Captured ${input.region ? "zoom " : ""}${annotated ? `SoM(${somMarks?.length ?? 0}) ` : ""}screenshot from ${matched.name} (${screenshotMeta.imageWidth}x${screenshotMeta.imageHeight}, ${mimeType})`,
    );
    return {
      ok: true,
      check,
      message: `Captured "${matched.name}" (${screenshotMeta.imageWidth}x${screenshotMeta.imageHeight}, scale=${scaleFactor}x${annotated ? `, somMarks=${somMarks?.length ?? 0}` : ""})`,
      capturedDataUrl,
      screenshotMeta,
      displayMetrics: metrics ?? undefined,
    };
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
    if (
      frames.length < 2 ||
      typeof nativeImage?.createFromDataURL !== "function" ||
      typeof nativeImage?.createFromBitmap !== "function"
    ) {
      return null;
    }
    const decoded: ContactSheetFrameInput[] = [];
    for (let i = 0; i < frames.length; i += 1) {
      const item = frames[i];
      if (!item?.dataUrl) continue;
      try {
        const img = nativeImage.createFromDataURL(item.dataUrl);
        if (!img || img.isEmpty()) continue;
        const size = img.getSize();
        const bgra = img.toBitmap();
        if (size.width > 0 && size.height > 0 && bgra.length >= size.width * size.height * 4) {
          decoded.push({
            bgra,
            width: size.width,
            height: size.height,
            label: item.label ?? `#${i + 1}`,
          });
        }
      } catch {
        // Ignore undecodable mock frame
      }
    }
    const composed = composeBgraContactSheet(decoded, maxTotalWidth);
    if (!composed) return null;
    const outImg = nativeImage.createFromBitmap(composed.bgra, {
      width: composed.width,
      height: composed.height,
    });
    if (typeof outImg.toJPEG === "function") {
      const jpegBuf = outImg.toJPEG(82);
      if (jpegBuf && jpegBuf.length > 0) {
        return {
          dataUrl: `data:image/jpeg;base64,${jpegBuf.toString("base64")}`,
          mimeType: "image/jpeg",
          width: composed.width,
          height: composed.height,
          frameCount: composed.frameCount,
        };
      }
    }
    return {
      dataUrl: outImg.toDataURL(),
      mimeType: "image/png",
      width: composed.width,
      height: composed.height,
      frameCount: composed.frameCount,
    };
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
    if (!this.cdpEnabled) {
      return {
        allowed: false,
        code: "CDP_DISABLED",
        reason: "External Chrome CDP is disabled in Settings → Computer Use.",
        remainingSteps: 0,
      };
    }
    const check = await this.host.call("computer.checkAction", {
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
    await this.syncPolicyAfterAction(
      params.summary,
      fakeResult,
      params.sessionId ?? null,
      params.toolName,
    );
    void this.host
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
