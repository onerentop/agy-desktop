import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerDisplayMetrics,
  ComputerScreenshotMeta,
} from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import { mapCoordinatesToPhysicalScreen } from "./helpers.ts";

export interface NativeActionContext {
  host: RustHostClient;
  getDisplayMetrics: () => Promise<ComputerDisplayMetrics>;
  getSessionScreenshotMeta: (sessionId?: string | null) => ComputerScreenshotMeta | null;
}

export async function executeNativeAction(
  ctx: NativeActionContext,
  input: ComputerActionInput,
): Promise<ComputerActionResult> {
  if (input.kind === "get_active_window") {
    const res = await ctx.host.call("computer.nativeExecute", {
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
    const res = await ctx.host.call("computer.nativeExecute", {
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
    const res = await ctx.host.call("computer.nativeExecute", {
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
    const res = await ctx.host.call("computer.nativeExecute", {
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
    const res = await ctx.host.call("computer.nativeExecute", {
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
    const res = await ctx.host.call("computer.nativeExecute", {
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
    const res = await ctx.host.call("computer.nativeExecute", {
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
  const metrics = await ctx.getDisplayMetrics().catch(() => null);
  const lastMeta = ctx.getSessionScreenshotMeta(input.sessionId);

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
    const res = await ctx.host.call("computer.nativeExecute", {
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
  const res = await ctx.host.call("computer.nativeExecute", {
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
