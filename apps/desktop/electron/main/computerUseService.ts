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

function normalizeProcessToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, "");
}

function focusWindowBestEffort(input: {
  windowTitle?: string;
  targetProcess?: string;
  blockedProcesses?: string[];
  selfPid?: number;
}): Promise<{ ok: boolean; message: string }> {
  const targetTitle = (input.windowTitle ?? "").trim();
  const targetProcess = normalizeProcessToken(input.targetProcess ?? "");
  if (!targetTitle && !targetProcess) {
    return Promise.resolve({
      ok: false,
      message: "Provide windowTitle or targetProcess to focus a window.",
    });
  }
  const blockedSet = new Set(
    (input.blockedProcesses ?? []).map((p) => normalizeProcessToken(p)).filter(Boolean),
  );
  if (targetProcess && blockedSet.has(targetProcess)) {
    return Promise.resolve({
      ok: false,
      message: `Target process "${targetProcess}" is blocked by Computer Use policy.`,
    });
  }

  return new Promise((resolve) => {
    if (process.platform === "win32") {
      // Safe PowerShell Win32 SetForegroundWindow using literal substring matching (no wildcards),
      // enforcing both self-PID exclusion and blocked-process exclusion on the matched process.
      const psScript = `
$title = $env:AGY_FOCUS_TITLE
$proc = $env:AGY_FOCUS_PROC
$selfPid = [int]$env:AGY_SELF_PID
$blocked = @()
if ($env:AGY_BLOCKED_PROCS) {
  $blocked = ($env:AGY_BLOCKED_PROCS -split ',') | Where-Object { $_ } | ForEach-Object { $_.ToLowerInvariant() }
}
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class AgyWin32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
}
"@
$matched = Get-Process | Where-Object {
  $_.MainWindowHandle -ne 0 -and $_.Id -ne $selfPid -and (
    ($title -and $_.MainWindowTitle -and $_.MainWindowTitle.IndexOf($title, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) -or
    ($proc -and $_.ProcessName -and $_.ProcessName.IndexOf($proc, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)
  )
} | Select-Object -First 1
if (-not $matched) {
  Write-Output "NOT_FOUND"
  exit 0
}
$matchedProc = $matched.ProcessName.ToLowerInvariant()
if ($blocked -contains $matchedProc) {
  Write-Output ("BLOCKED:" + $matched.ProcessName)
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
            AGY_SELF_PID: String(input.selfPid ?? process.pid),
            AGY_BLOCKED_PROCS: [...blockedSet].join(","),
          },
        },
        (err, stdout) => {
          if (err) {
            resolve({ ok: false, message: `Focus failed: ${err.message}` });
            return;
          }
          const out = stdout.trim();
          if (out.startsWith("BLOCKED:")) {
            resolve({
              ok: false,
              message: `Matched process "${out.slice("BLOCKED:".length)}" is blocked by Computer Use policy`,
            });
          } else if (out.startsWith("FOCUSED:")) {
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
      const appName = (input.targetProcess || input.windowTitle || "").trim();
      if (blockedSet.has(normalizeProcessToken(appName))) {
        resolve({
          ok: false,
          message: `Application "${appName}" is blocked by Computer Use policy`,
        });
        return;
      }
      // Pass appName via argv so AppleScript string escaping/injection is impossible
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
    blockedProcesses?: string[];
    selfPid?: number;
  }) => Promise<{ ok: boolean; message: string }>;

  constructor(deps: {
    host: RustHostClient;
    settingsFilePath?: string;
    focusWindow?: (input: {
      windowTitle?: string;
      targetProcess?: string;
      blockedProcesses?: string[];
      selfPid?: number;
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
    const supportedKinds = new Set(["list_sources", "screenshot", "open_url", "focus_hint"]);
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

    // Pre-validate arguments before burning a lease step in host-core.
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
    } else if (input.kind === "focus_hint") {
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
      const blockedTokens = allBlocked
        .map((b) => normalizeProcessToken(b))
        .filter((tok) => tok.length >= 4);
      const lowerName = matched.name.toLowerCase();
      if (blockedTokens.some((tok) => lowerName.includes(tok))) {
        return {
          ok: false,
          check,
          message: `Matched capture source "${matched.name}" is blocked by Computer Use policy`,
        };
      }
      if (matched.id.startsWith("screen:")) {
        const sensitiveWindow = sources.find((s) => {
          if (s.id.startsWith("screen:")) return false;
          const winLower = s.name.toLowerCase();
          return blockedTokens.some((tok) => winLower.includes(tok));
        });
        if (sensitiveWindow) {
          return {
            ok: false,
            check,
            message: `Full-screen screenshot refused: blocked window "${sensitiveWindow.name}" is visible`,
          };
        }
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

    if (input.kind === "open_url" && parsedOpenUrl) {
      await shell.openExternal(parsedOpenUrl.toString());
      await this.recordAllowedAudit(input, check.remainingSteps, `Opened ${parsedOpenUrl.origin}`);
      return {
        ok: true,
        check,
        message: `Opened ${parsedOpenUrl.toString()}`,
      };
    }

    const focused = await this.focusWindowImpl({
      windowTitle: input.windowTitle,
      targetProcess: input.targetProcess,
      blockedProcesses: allBlocked,
      selfPid: process.pid,
    });
    await this.recordAllowedAudit(input, check.remainingSteps, focused.message);
    return {
      ok: focused.ok,
      check,
      message: focused.message,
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
