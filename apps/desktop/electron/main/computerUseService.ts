import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerUseGrant,
  ComputerUsePolicyState,
} from "@agy-desktop/shared";
import { desktopCapturer, shell } from "electron";
import type { RustHostClient } from "./hostClient.ts";

interface PersistedComputerUseSettings {
  enabled: boolean;
  defaultMaxSteps: number;
  defaultTtlSeconds: number;
  customBlockedProcesses: string[];
}

function focusWindowBestEffort(input: {
  windowTitle?: string;
  targetProcess?: string;
}): Promise<{ ok: boolean; message: string }> {
  const targetTitle = (input.windowTitle ?? "").trim();
  const targetProcess = (input.targetProcess ?? "").trim().replace(/\.exe$/i, "");
  if (!targetTitle && !targetProcess) {
    return Promise.resolve({
      ok: false,
      message: "Provide windowTitle or targetProcess to focus a window.",
    });
  }

  return new Promise((resolve) => {
    if (process.platform === "win32") {
      // Safe PowerShell Win32 AppActivate / SetForegroundWindow without shell string interpolation
      const psScript = `
$title = $env:AGY_FOCUS_TITLE
$proc = $env:AGY_FOCUS_PROC
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class AgyWin32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
}
"@
$matched = Get-Process | Where-Object {
  $_.MainWindowHandle -ne 0 -and (
    ($title -and $_.MainWindowTitle -like "*$title*") -or
    ($proc -and $_.ProcessName -like "*$proc*")
  )
} | Select-Object -First 1
if (-not $matched) {
  Write-Output "NOT_FOUND"
  exit 0
}
[AgyWin32]::ShowWindowAsync($matched.MainWindowHandle, 9) | Out-Null
[AgyWin32]::SetForegroundWindow($matched.MainWindowHandle) | Out-Null
Write-Output ("FOCUSED:" + $matched.ProcessName + "|" + $matched.MainWindowTitle)
`;
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript],
        {
          timeout: 6_000,
          windowsHide: true,
          env: {
            ...process.env,
            AGY_FOCUS_TITLE: targetTitle,
            AGY_FOCUS_PROC: targetProcess,
          },
        },
        (err, stdout) => {
          if (err) {
            resolve({ ok: false, message: `Focus failed: ${err.message}` });
            return;
          }
          const out = stdout.trim();
          if (out.startsWith("FOCUSED:")) {
            resolve({ ok: true, message: `Focused window (${out.slice("FOCUSED:".length)})` });
          } else {
            resolve({
              ok: false,
              message: `No visible window matched "${targetTitle || targetProcess}"`,
            });
          }
        },
      );
      return;
    }

    if (process.platform === "darwin") {
      const appName = targetProcess || targetTitle;
      execFile(
        "osascript",
        ["-e", `tell application "${appName.replace(/"/g, '\\"')}" to activate`],
        { timeout: 5_000 },
        (err) => {
          if (err) {
            resolve({ ok: false, message: `Focus failed: ${err.message}` });
          } else {
            resolve({ ok: true, message: `Activated application "${appName}"` });
          }
        },
      );
      return;
    }

    resolve({
      ok: false,
      message: `OS window focusing is not supported on platform "${process.platform}"`,
    });
  });
}

export class ComputerUseService {
  private readonly host: RustHostClient;
  private readonly settingsFilePath?: string;
  private readonly focusWindowImpl: (input: {
    windowTitle?: string;
    targetProcess?: string;
  }) => Promise<{ ok: boolean; message: string }>;

  constructor(deps: {
    host: RustHostClient;
    settingsFilePath?: string;
    focusWindow?: (input: {
      windowTitle?: string;
      targetProcess?: string;
    }) => Promise<{ ok: boolean; message: string }>;
  }) {
    this.host = deps.host;
    this.settingsFilePath = deps.settingsFilePath;
    this.focusWindowImpl = deps.focusWindow ?? focusWindowBestEffort;
  }

  /**
   * Restores persisted Computer Use policy settings from disk into the Rust host-core engine
   * on application startup so toggles, budgets, and custom process blacklists survive restarts.
   */
  async hydratePersistedSettings(): Promise<ComputerUsePolicyState> {
    if (this.settingsFilePath && fs.existsSync(this.settingsFilePath)) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(this.settingsFilePath, "utf8"),
        ) as Partial<PersistedComputerUseSettings>;
        return await this.host.call("computer.updateSettings", {
          enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : undefined,
          defaultMaxSteps:
            typeof parsed.defaultMaxSteps === "number" ? parsed.defaultMaxSteps : undefined,
          defaultTtlSeconds:
            typeof parsed.defaultTtlSeconds === "number" ? parsed.defaultTtlSeconds : undefined,
          customBlockedProcesses: Array.isArray(parsed.customBlockedProcesses)
            ? parsed.customBlockedProcesses.filter((x): x is string => typeof x === "string")
            : undefined,
        });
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

  async updateSettings(input: {
    enabled?: boolean;
    defaultMaxSteps?: number;
    defaultTtlSeconds?: number;
    customBlockedProcesses?: string[];
  }): Promise<ComputerUsePolicyState> {
    const state = await this.host.call("computer.updateSettings", input);
    this.persistSettings(state);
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

  emergencyStop(): Promise<ComputerUsePolicyState> {
    // Rust host-core revokes all leases, records the "computer_use" audit entry, and returns latest policy state.
    return this.host.call("computer.emergencyStop", {});
  }

  async listCaptureSources(): Promise<ComputerCaptureSource[]> {
    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    });
    return sources.map((src) => ({
      id: src.id,
      name: src.name,
      kind: src.id.startsWith("screen:") ? "screen" : "window",
      thumbnailDataUrl: src.thumbnail.toDataURL(),
    }));
  }

  async executeAction(input: ComputerActionInput): Promise<ComputerActionResult> {
    const check = await this.host.call("computer.checkAction", {
      actionKind: input.kind,
      targetProcess: input.targetProcess ?? "",
      targetWindowTitle: input.windowTitle ?? "",
      targetPid: input.targetPid ?? null,
      selfPid: process.pid,
    });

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
      return {
        ok: false,
        check,
        message: check.reason,
      };
    }

    if (input.kind === "list_sources") {
      const sources = await this.listCaptureSources();
      await this.recordAllowedAudit(
        input,
        check.remainingSteps,
        `Listed ${sources.length} sources`,
      );
      return {
        ok: true,
        check,
        message: `Enumerated ${sources.length} capture sources`,
        sources,
      };
    }

    if (input.kind === "screenshot") {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 1280, height: 720 },
        fetchWindowIcons: false,
      });
      const wantedTitle = (input.windowTitle ?? "").trim().toLowerCase();
      const matched =
        (wantedTitle
          ? sources.find((s) => s.name.toLowerCase().includes(wantedTitle))
          : undefined) ??
        sources.find((s) => s.id.startsWith("screen:")) ??
        sources[0];
      if (!matched) {
        return {
          ok: false,
          check,
          message: "No capture source available",
        };
      }
      const capturedDataUrl = matched.thumbnail.toDataURL();
      await this.recordAllowedAudit(
        input,
        check.remainingSteps,
        `Captured screenshot from ${matched.name}`,
      );
      return {
        ok: true,
        check,
        message: `Captured "${matched.name}"`,
        capturedDataUrl,
      };
    }

    if (input.kind === "open_url") {
      const rawUrl = (input.url ?? "").trim();
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return { ok: false, check, message: "Invalid URL for open_url action" };
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, check, message: "Only http(s) URLs are allowed" };
      }
      await shell.openExternal(parsed.toString());
      await this.recordAllowedAudit(input, check.remainingSteps, `Opened ${parsed.origin}`);
      return {
        ok: true,
        check,
        message: `Opened ${parsed.toString()}`,
      };
    }

    if (input.kind === "focus_hint") {
      const focused = await this.focusWindowImpl({
        windowTitle: input.windowTitle,
        targetProcess: input.targetProcess,
      });
      await this.recordAllowedAudit(input, check.remainingSteps, focused.message);
      return {
        ok: focused.ok,
        check,
        message: focused.message,
      };
    }

    await this.recordAllowedAudit(input, check.remainingSteps, `Executed ${input.kind}`);
    return {
      ok: true,
      check,
      message: `Executed guarded action "${input.kind}"`,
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
