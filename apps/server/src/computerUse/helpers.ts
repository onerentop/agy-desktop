import { execFile } from "node:child_process";
import path from "node:path";
import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerCoordinateSpace,
  ComputerDisplayMetrics,
  ComputerRect,
  ComputerScreenshotMeta,
} from "@agy-desktop/shared";

export const DEFAULT_CDP_PORT = 9222;

export function clampCdpPort(raw?: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const rounded = Math.round(raw);
    if (rounded >= 1024 && rounded <= 65535) return rounded;
  }
  return DEFAULT_CDP_PORT;
}

export const DEFAULT_EMERGENCY_SHORTCUTS = [
  "CommandOrControl+Shift+F12",
  "Alt+Shift+Escape",
] as const;
export const MAX_SCREENSHOT_EDGE = 1440;
export const SCREENSHOT_JPEG_QUALITY = 80;

export function isNativeComputerUseSupported(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "win32" || platform === "darwin";
}

export function isMacosPermissionErrorText(text: string | null | undefined): boolean {
  return Boolean(text?.includes("MACOS_PERMISSION_REQUIRED"));
}

export function isMacosPermissionCheck(
  check?: { code?: string; reason?: string } | null,
  message?: string | null,
): boolean {
  return (
    check?.code === "MACOS_PERMISSION_REQUIRED" ||
    isMacosPermissionErrorText(check?.reason) ||
    isMacosPermissionErrorText(message)
  );
}

export function buildMacosPermissionErrorResult(err: unknown): ComputerActionResult | null {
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

export const DARWIN_NATIVE_FOCUS_FALLBACK_CODES = new Set([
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
  return {
    detail: "standard",
    maxEdge: MAX_SCREENSHOT_EDGE,
    jpegQuality: SCREENSHOT_JPEG_QUALITY,
  };
}

export const GRANT_NEEDED_CODES = new Set([
  "NO_ACTIVE_GRANT",
  "GRANT_EXPIRED",
  "GRANT_REVOKED",
  "STEP_BUDGET_EXHAUSTED",
  "COMPUTER_USE_DISABLED",
]);

export function normalizeProcessToken(raw: string): string {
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

export function focusWindowDarwinFallback(input: {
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

export function formatActionLabel(input: ComputerActionInput): string {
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
