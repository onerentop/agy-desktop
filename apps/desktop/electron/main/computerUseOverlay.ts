import type { ComputerUsePolicyState } from "@agy-desktop/shared";
import { BrowserWindow, screen } from "electron";

export const HUD_EMERGENCY_STOP_URL = "agy-hud://emergency-stop";

export function escapeHudHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildComputerUseHudHtml(params: {
  remainingSteps: number;
  maxSteps: number;
  remainingSeconds: number;
  lastActionLabel?: string | null;
  shortcutLabel: string;
}): string {
  const mins = Math.floor(Math.max(0, params.remainingSeconds) / 60);
  const secs = Math.max(0, params.remainingSeconds) % 60;
  const countdown = `${mins}:${String(secs).padStart(2, "0")}`;
  const actionText = escapeHudHtml(
    (params.lastActionLabel?.trim() || "AI Computer Control Active").slice(0, 48),
  );
  const shortcutText = escapeHudHtml(params.shortcutLabel || "Ctrl+Shift+F12");
  const stepsText = `${Math.max(0, params.remainingSteps)}/${Math.max(1, params.maxSteps)}`;

  return [
    "<!doctype html><html><head><meta charset='utf-8'>",
    "<meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src 'none'; form-action 'none';\">",
    "<style>",
    "html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;user-select:none;}",
    ".pill{box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:10px;height:40px;margin:3px 6px;padding:0 12px;border-radius:999px;background:rgba(15,23,42,0.92);border:1px solid rgba(248,113,113,0.55);color:#f8fafc;box-shadow:0 6px 20px rgba(0,0,0,0.35);}",
    ".left{display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;}",
    ".dot{width:8px;height:8px;border-radius:999px;background:#ef4444;flex-shrink:0;box-shadow:0 0 8px #ef4444;}",
    ".label{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:190px;}",
    ".meta{color:#cbd5e1;font-variant-numeric:tabular-nums;white-space:nowrap;font-size:11px;}",
    ".stop{display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border-radius:999px;background:#dc2626;color:#fff;text-decoration:none;font-size:11px;font-weight:600;white-space:nowrap;flex-shrink:0;}",
    ".stop:hover{background:#b91c1c;}",
    "</style></head><body>",
    `<div class="pill"><div class="left"><span class="dot"></span><span class="label">${actionText}</span><span class="meta">${stepsText} · ${countdown}</span></div><a class="stop" href="${HUD_EMERGENCY_STOP_URL}" title="${shortcutText}">STOP (${shortcutText})</a></div>`,
    "</body></html>",
  ].join("");
}

const DEFAULT_EDGE_GLOW_RGB = "239, 68, 68";

function sanitizeAccentRgb(raw?: string): string {
  if (typeof raw !== "string") return DEFAULT_EDGE_GLOW_RGB;
  const match = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/.exec(raw);
  if (!match) return DEFAULT_EDGE_GLOW_RGB;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  if (
    !Number.isInteger(r) ||
    !Number.isInteger(g) ||
    !Number.isInteger(b) ||
    r < 0 ||
    r > 255 ||
    g < 0 ||
    g > 255 ||
    b < 0 ||
    b > 255
  ) {
    return DEFAULT_EDGE_GLOW_RGB;
  }
  return `${r}, ${g}, ${b}`;
}

/**
 * Zero-JS fullscreen transparent edge indicator HTML shown while AI Computer Use is active.
 * Renders a completely static hairline border with ZERO continuous CSS animations or fullscreen
 * `box-shadow` repaints so the transparent overlay window consumes 0% CPU/GPU between frames.
 */
export function buildComputerUseEdgeGlowHtml(params?: { accentRgb?: string }): string {
  const rgb = sanitizeAccentRgb(params?.accentRgb);
  return [
    "<!doctype html><html><head><meta charset='utf-8'>",
    "<meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src 'none'; form-action 'none';\">",
    "<style>",
    "html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;overflow:hidden;pointer-events:none;}",
    `@keyframes agyEdgePulse{0%,100%{opacity:0.65;}50%{opacity:0.95;}}`,
    `.frame{box-sizing:border-box;position:fixed;inset:0;border:3px solid rgba(${rgb},0.85);pointer-events:none;}`,
    "</style></head><body><div class='frame'></div></body></html>",
  ].join("");
}

/**
 * Always-on-top translucent capsule HUD shown while a Computer Use lease is active.
 * Uses a zero-JS static HTML page with strict CSP (`script-src 'none'`) and content protection
 * so the HUD itself does not pollute AI screenshots and cannot execute arbitrary code.
 */
export class ComputerUseOverlayHud {
  private win: BrowserWindow | null = null;
  private edgeWin: BrowserWindow | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private latestPolicy: ComputerUsePolicyState | null = null;
  private lastActionLabel: string | null = null;
  private lastRenderedHtml: string | null = null;
  private shortcutLabel = "Ctrl+Shift+F12";
  private readonly onEmergencyStop: () => void;
  private readonly onLeaseExpired?: () => void;

  constructor(options: { onEmergencyStop: () => void; onLeaseExpired?: () => void }) {
    this.onEmergencyStop = options.onEmergencyStop;
    this.onLeaseExpired = options.onLeaseExpired;
  }

  update(
    policy: ComputerUsePolicyState,
    options?: { lastActionLabel?: string | null; shortcutLabel?: string | null },
  ): void {
    this.latestPolicy = policy;
    if (options?.lastActionLabel !== undefined) {
      this.lastActionLabel = options.lastActionLabel;
    }
    if (options?.shortcutLabel) {
      this.shortcutLabel = options.shortcutLabel;
    }

    const grant = policy.activeGrant;
    const isActive =
      policy.enabled &&
      grant !== null &&
      !grant.revoked &&
      grant.expiresAt > Date.now() &&
      grant.stepsUsed < grant.maxSteps;

    if (!isActive) {
      this.hideAndDispose();
      return;
    }

    this.ensureWindow();
    this.ensureEdgeWindow();
    this.renderHtml();
    this.ensureTickTimer();
  }

  hideAndDispose(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.close();
      } catch {
        // Ignore close errors during shutdown
      }
    }
    this.win = null;
    if (this.edgeWin && !this.edgeWin.isDestroyed()) {
      try {
        this.edgeWin.close();
      } catch {
        // Ignore close errors during shutdown
      }
    }
    this.edgeWin = null;
    this.lastRenderedHtml = null;
  }

  private ensureTickTimer(): void {
    if (this.tickTimer) return;
    // Check lease expiry and refresh HUD every 5s (instead of 1s full-page loadURL churn).
    this.tickTimer = setInterval(() => {
      const policy = this.latestPolicy;
      const grant = policy?.activeGrant;
      if (!policy || !grant || grant.revoked || grant.expiresAt <= Date.now()) {
        this.hideAndDispose();
        this.onLeaseExpired?.();
        return;
      }
      this.renderHtml();
    }, 5000);
    this.tickTimer.unref?.();
  }

  private ensureWindow(): void {
    if (this.win && !this.win.isDestroyed()) return;
    const display = screen.getPrimaryDisplay();
    const hudWidth = 480;
    const hudHeight = 46;
    const x = Math.round(display.workArea.x + (display.workArea.width - hudWidth) / 2);
    const y = Math.round(display.workArea.y + 8);

    const win = new BrowserWindow({
      width: hudWidth,
      height: hudHeight,
      x,
      y,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      movable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: false,
      },
    });

    try {
      win.setAlwaysOnTop(true, "screen-saver");
      win.setContentProtection(true);
    } catch {
      // Best-effort platform support
    }

    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (ev, url) => {
      if (url === HUD_EMERGENCY_STOP_URL) {
        ev.preventDefault();
        this.onEmergencyStop();
        return;
      }
      if (!url.startsWith("data:text/html")) {
        ev.preventDefault();
      }
    });
    win.on("closed", () => {
      if (this.win === win) {
        this.win = null;
      }
    });

    this.win = win;
  }

  private ensureEdgeWindow(): void {
    if (this.edgeWin && !this.edgeWin.isDestroyed()) return;
    const display = screen.getPrimaryDisplay();
    const { x, y, width, height } = display.bounds;

    const edgeWin = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      movable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: false,
      },
    });

    try {
      // Do NOT pass `{ forward: true }` on Windows: mouse-event forwarding hooks every OS
      // mouse-move across the fullscreen transparent overlay and causes severe UI sluggishness.
      edgeWin.setIgnoreMouseEvents(true);
      edgeWin.setAlwaysOnTop(true, "screen-saver");
      edgeWin.setContentProtection(true);
    } catch {
      // Best-effort platform support
    }

    edgeWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    edgeWin.on("closed", () => {
      if (this.edgeWin === edgeWin) {
        this.edgeWin = null;
      }
    });

    this.edgeWin = edgeWin;
    void edgeWin
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildComputerUseEdgeGlowHtml())}`)
      .then(() => {
        if (this.edgeWin && !this.edgeWin.isDestroyed() && !this.edgeWin.isVisible()) {
          this.edgeWin.showInactive();
        }
      })
      .catch(() => {});
  }

  private renderHtml(): void {
    if (!this.win || this.win.isDestroyed() || !this.latestPolicy?.activeGrant) return;
    const grant = this.latestPolicy.activeGrant;
    const remainingSteps = Math.max(0, grant.maxSteps - grant.stepsUsed);
    const rawRemainingSeconds = Math.max(0, Math.ceil((grant.expiresAt - Date.now()) / 1000));
    // Quantize countdown display to 10s buckets when >60s (5s buckets under 60s) so we avoid
    // rebuilding the Electron HUD page every second while keeping remaining time accurate.
    const bucket = rawRemainingSeconds > 60 ? 10 : 5;
    const remainingSeconds =
      rawRemainingSeconds <= 5
        ? rawRemainingSeconds
        : Math.ceil(rawRemainingSeconds / bucket) * bucket;
    const html = buildComputerUseHudHtml({
      remainingSteps,
      maxSteps: grant.maxSteps,
      remainingSeconds,
      lastActionLabel: this.lastActionLabel,
      shortcutLabel: this.shortcutLabel,
    });
    if (html === this.lastRenderedHtml && this.win.isVisible()) {
      return;
    }
    this.lastRenderedHtml = html;
    void this.win
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      .then(() => {
        if (this.win && !this.win.isDestroyed() && !this.win.isVisible()) {
          this.win.showInactive();
        }
      })
      .catch(() => {});
  }
}
