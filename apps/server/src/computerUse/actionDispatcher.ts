import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerUsePolicyState,
} from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import { shell } from "../hostPlatform.ts";
import {
  buildMacosPermissionErrorResult,
  DARWIN_NATIVE_FOCUS_FALLBACK_CODES,
  focusWindowDarwinFallback,
  formatActionLabel,
  isMacosPermissionCheck,
  isNativeComputerUseSupported,
  normalizeProcessToken,
} from "./helpers.ts";

export interface ActionDispatcherContext {
  host: RustHostClient;
  focusWindowImpl?: (input: {
    windowTitle?: string;
    targetProcess?: string;
    blockedProcesses?: string[];
    selfPid?: number;
  }) => Promise<{ ok: boolean; message: string }>;
  getPolicyState: () => Promise<ComputerUsePolicyState>;
  syncPolicyAfterAction: (
    actionLabel: string,
    result: ComputerActionResult,
    sessionId: string | null | undefined,
    toolName: string,
  ) => Promise<void>;
  listCaptureSources: (blockedProcesses?: string[]) => Promise<ComputerCaptureSource[]>;
  captureGuardedScreenshot: (
    input: ComputerActionInput,
    allBlocked: string[],
    preflightRemainingSteps: number,
    consumeStep: () => Promise<ComputerActionResult["check"]>,
  ) => Promise<ComputerActionResult>;
  executeNativeAction: (input: ComputerActionInput) => Promise<ComputerActionResult>;
  recordAllowedAudit: (
    input: ComputerActionInput,
    remainingSteps: number,
    summary: string,
  ) => Promise<void>;
}

const SUPPORTED_ACTION_KINDS = new Set([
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

export async function executeComputerAction(
  ctx: ActionDispatcherContext,
  input: ComputerActionInput,
): Promise<ComputerActionResult> {
  if (!SUPPORTED_ACTION_KINDS.has(input.kind)) {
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
    const rawResult = await ctx.executeNativeAction(input).catch((err) => {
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
    await ctx.syncPolicyAfterAction(actionLabel, result, input.sessionId, toolName);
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
    if (!ctx.focusWindowImpl && isNativeComputerUseSupported()) {
      try {
        const res = await ctx.host.call("computer.nativeExecute", {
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
          await ctx.syncPolicyAfterAction(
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
          await ctx.syncPolicyAfterAction(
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
    const check = await ctx.host.call("computer.checkAction", {
      actionKind: "wait",
      targetProcess: "",
      targetWindowTitle: "",
      targetPid: null,
      selfPid: process.pid,
      sessionId: input.sessionId ?? null,
    });
    if (!check.allowed) {
      const blocked: ComputerActionResult = { ok: false, check, message: check.reason };
      await ctx.syncPolicyAfterAction(actionLabel, blocked, input.sessionId, "computer_wait");
      return blocked;
    }
    const started = Date.now();
    while (Date.now() - started < durationMs) {
      const slice = Math.min(120, durationMs - (Date.now() - started));
      await new Promise((r) => setTimeout(r, slice));
      const st = await ctx.getPolicyState().catch(() => null);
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
        await ctx.syncPolicyAfterAction(actionLabel, aborted, input.sessionId, "computer_wait");
        return aborted;
      }
    }
    const done: ComputerActionResult = {
      ok: true,
      check,
      message: `Waited ${durationMs}ms`,
    };
    await ctx.syncPolicyAfterAction(actionLabel, done, input.sessionId, "computer_wait");
    return done;
  }

  // Snapshot current policy state so pre-validation errors report accurate remainingSteps
  // and never burn lease budget on invalid inputs or missing capture targets.
  const policySnapshot = await ctx.getPolicyState().catch(() => null);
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
    const out = await ctx.captureGuardedScreenshot(input, allBlocked, currentRemainingSteps, () =>
      ctx.host.call("computer.checkAction", checkParams),
    );
    await ctx.syncPolicyAfterAction(actionLabel, out, input.sessionId, toolName);
    return out;
  }

  const check = await ctx.host.call("computer.checkAction", checkParams);

  if (!check.allowed) {
    await ctx.host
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
    await ctx.syncPolicyAfterAction(actionLabel, blocked, input.sessionId, toolName);
    return blocked;
  }

  if (input.kind === "list_sources") {
    const sources = await ctx.listCaptureSources(allBlocked);
    await ctx.recordAllowedAudit(input, check.remainingSteps, `Listed ${sources.length} sources`);
    const out: ComputerActionResult = {
      ok: true,
      check,
      message: `Enumerated ${sources.length} capture sources`,
      sources,
    };
    await ctx.syncPolicyAfterAction(actionLabel, out, input.sessionId, toolName);
    return out;
  }

  if (input.kind === "screenshot") {
    const out = await ctx.captureGuardedScreenshot(
      input,
      allBlocked,
      check.remainingSteps,
      async () => check,
    );
    await ctx.syncPolicyAfterAction(actionLabel, out, input.sessionId, toolName);
    return out;
  }

  if (input.kind === "open_url" && parsedOpenUrl) {
    await shell.openExternal(parsedOpenUrl.toString());
    await ctx.recordAllowedAudit(input, check.remainingSteps, `Opened ${parsedOpenUrl.origin}`);
    const out: ComputerActionResult = {
      ok: true,
      check,
      message: `Opened ${parsedOpenUrl.toString()}`,
    };
    await ctx.syncPolicyAfterAction(actionLabel, out, input.sessionId, toolName);
    return out;
  }

  const focusFn = ctx.focusWindowImpl ?? focusWindowDarwinFallback;
  const focused = await focusFn({
    windowTitle: input.windowTitle,
    targetProcess: input.targetProcess,
    blockedProcesses: allBlocked,
    selfPid: process.pid,
  });
  await ctx.recordAllowedAudit(input, check.remainingSteps, focused.message);
  const out: ComputerActionResult = {
    ok: focused.ok,
    check,
    message: focused.message,
  };
  await ctx.syncPolicyAfterAction(actionLabel, out, input.sessionId, "computer_focus_window");
  return out;
}
