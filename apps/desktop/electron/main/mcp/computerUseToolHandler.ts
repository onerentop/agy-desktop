import {
  type ComputerUseService,
  formatComputerScreenshotMetaLines,
} from "../computerUseService.ts";
import type { ScreenshotHistoryWindow } from "../screenshotHistoryWindow.ts";
import { executeComputerUseCdpTool } from "./computerUseCdpHandler.ts";
import { asBoolean, asNumber, asString, type McpToolCallResult } from "./mcpProtocolUtils.ts";

export interface ComputerUseHandlerContext {
  computerUse: ComputerUseService | null;
  screenshotWindow: ScreenshotHistoryWindow;
  persistScreenshot: (dataBase64: string, mimeType?: string) => string | null;
}

export async function executeComputerUseToolCall(
  ctx: ComputerUseHandlerContext,
  name: string,
  args: Record<string, unknown>,
  callerSessionId: string | null,
): Promise<McpToolCallResult> {
  const cu = ctx.computerUse;
  if (!cu) {
    return {
      content: [{ type: "text", text: "Computer Use service unavailable." }],
      isError: true,
    };
  }
  try {
    const parseCoordSpace = (): "screenshot" | "normalized_1000" | "screen" | undefined => {
      const raw = asString(args.coordinateSpace);
      if (raw === "screenshot" || raw === "normalized_1000" || raw === "screen") return raw;
      return undefined;
    };
    const parseButton = (): "left" | "right" | "middle" | undefined => {
      const raw = asString(args.button);
      if (raw === "left" || raw === "right" || raw === "middle") return raw;
      return undefined;
    };
    const formatActionResult = (res: Awaited<ReturnType<ComputerUseService["executeAction"]>>) => {
      const needsGrant =
        !res.ok &&
        [
          "NO_ACTIVE_GRANT",
          "GRANT_EXPIRED",
          "GRANT_REVOKED",
          "STEP_BUDGET_EXHAUSTED",
          "COMPUTER_USE_DISABLED",
        ].includes(res.check.code);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                ok: res.ok,
                code: res.check.code,
                message: res.message,
                remainingSteps: res.check.remainingSteps,
                ...(res.resolvedPoint ? { resolvedPoint: res.resolvedPoint } : {}),
                ...(res.targetWindow ? { targetWindow: res.targetWindow } : {}),
                ...(res.activeWindow !== undefined ? { activeWindow: res.activeWindow } : {}),
                ...(res.displayMetrics ? { displayMetrics: res.displayMetrics } : {}),
                ...(res.uiTree ? { uiTree: res.uiTree } : {}),
                ...(res.uiNode ? { uiNode: res.uiNode } : {}),
                ...(res.executedPattern ? { executedPattern: res.executedPattern } : {}),
                ...(needsGrant
                  ? {
                      userActionHint:
                        "An inline Computer Use authorization banner has been displayed at the top of the chat. Ask the user to click 'Grant Lease' there (or in Settings → Computer Use) to continue.",
                    }
                  : {}),
              },
              null,
              2,
            ),
          },
        ],
        isError: !res.ok || undefined,
      };
    };

    if (name === "computer_status") {
      const [policy, metrics] = await Promise.all([
        cu.getPolicyState(),
        cu.getDisplayMetrics().catch(() => null),
      ]);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ...policy,
                emergencyShortcut: cu.getEmergencyShortcutLabel(),
                cornerAbortEnabled: true,
                displayMetrics: metrics,
              },
              null,
              2,
            ),
          },
        ],
      };
    }
    if (name === "computer_list_sources") {
      const res = await cu.executeAction({
        kind: "list_sources",
        sessionId: callerSessionId,
      });
      const slimSources = res.sources?.map((s) => ({ id: s.id, name: s.name, kind: s.kind }));
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: res.ok,
                code: res.check.code,
                message: res.message,
                remainingSteps: res.check.remainingSteps,
                sources: slimSources,
              },
              null,
              2,
            ),
          },
        ],
        isError: !res.ok || undefined,
      };
    }
    if (name === "computer_get_active_window") {
      const res = await cu.executeAction({
        kind: "get_active_window",
        sessionId: callerSessionId,
      });
      return formatActionResult(res);
    }
    if (name === "computer_screenshot") {
      const rawRegion =
        args.region && typeof args.region === "object"
          ? (args.region as Record<string, unknown>)
          : null;
      const rx = rawRegion ? asNumber(rawRegion.x) : undefined;
      const ry = rawRegion ? asNumber(rawRegion.y) : undefined;
      const rw = rawRegion ? asNumber(rawRegion.width) : undefined;
      const rh = rawRegion ? asNumber(rawRegion.height) : undefined;
      const region =
        rx !== undefined && ry !== undefined && rw !== undefined && rh !== undefined
          ? { x: rx, y: ry, width: rw, height: rh }
          : undefined;
      const rawDetail = asString(args.detail);
      const detail =
        rawDetail === "fast" || rawDetail === "standard" || rawDetail === "high"
          ? rawDetail
          : undefined;
      const res = await cu.executeAction({
        kind: "screenshot",
        sessionId: callerSessionId,
        windowTitle: asString(args.windowTitle),
        targetProcess: asString(args.targetProcess),
        region,
        coordinateSpace: parseCoordSpace(),
        detail,
        annotate: args.annotate === true,
        maxMarks: asNumber(args.maxMarks),
      });
      if (!res.ok || !res.capturedDataUrl) {
        return formatActionResult(res);
      }
      const meta = res.screenshotMeta;
      const mimeType =
        meta?.mimeType ??
        (res.capturedDataUrl.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png");
      const base64 = res.capturedDataUrl.replace(/^data:image\/\w+;base64,/, "");
      const savedPath = ctx.persistScreenshot(base64, mimeType);
      const sourceSignature = [
        meta?.sourceKind ?? "screen",
        meta?.sourceName ?? "",
        meta?.region
          ? `${meta.region.left},${meta.region.top},${meta.region.width}x${meta.region.height}`
          : "unmapped",
        meta?.annotated ? "som" : "raw",
      ].join("|");
      const windowDecision = ctx.screenshotWindow.recordCapture({
        sessionId: callerSessionId,
        tool: "computer_screenshot",
        sourceSignature,
        label: meta?.sourceName ?? res.message,
        width: meta?.imageWidth ?? 0,
        height: meta?.imageHeight ?? 0,
        dataBase64: base64,
        savedPath,
        forceImage: asBoolean(args.forceImage),
      });
      const lines = [
        `${res.message} (remainingSteps=${res.check.remainingSteps})`,
        ...(meta ? formatComputerScreenshotMetaLines(meta) : []),
        ...windowDecision.summaryLines,
        ...(savedPath
          ? [
              `Saved file: ${savedPath}`,
              `To display this screenshot inline, embed as Markdown: ![Desktop Screenshot](${savedPath})`,
              "Note: Do NOT call read_file on browser-screenshots/ paths (they are outside the workspace and only for Markdown display); inspect the attached image (or its session-local offloaded media file) directly.",
            ]
          : []),
      ];
      const content: Array<
        { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
      > = [{ type: "text", text: lines.join("\n") }];
      if (windowDecision.includeInlineImage) {
        content.push({ type: "image", data: base64, mimeType });
      }
      return { content };
    }
    if (name === "computer_click") {
      const x = asNumber(args.x);
      const y = asNumber(args.y);
      if (x === undefined || y === undefined) {
        return {
          content: [{ type: "text", text: "'x' and 'y' numbers are required." }],
          isError: true,
        };
      }
      const modifiers = Array.isArray(args.modifiers)
        ? args.modifiers.filter((m): m is string => typeof m === "string")
        : undefined;
      const res = await cu.executeAction({
        kind: "click",
        sessionId: callerSessionId,
        x,
        y,
        coordinateSpace: parseCoordSpace(),
        button: parseButton(),
        clicks: asNumber(args.clicks),
        modifiers,
      });
      return formatActionResult(res);
    }
    if (name === "computer_move") {
      const x = asNumber(args.x);
      const y = asNumber(args.y);
      if (x === undefined || y === undefined) {
        return {
          content: [{ type: "text", text: "'x' and 'y' numbers are required." }],
          isError: true,
        };
      }
      const res = await cu.executeAction({
        kind: "move",
        sessionId: callerSessionId,
        x,
        y,
        coordinateSpace: parseCoordSpace(),
      });
      return formatActionResult(res);
    }
    if (name === "computer_drag") {
      const fromX = asNumber(args.fromX);
      const fromY = asNumber(args.fromY);
      const toX = asNumber(args.toX);
      const toY = asNumber(args.toY);
      if (fromX === undefined || fromY === undefined || toX === undefined || toY === undefined) {
        return {
          content: [{ type: "text", text: "'fromX', 'fromY', 'toX', 'toY' are required." }],
          isError: true,
        };
      }
      const res = await cu.executeAction({
        kind: "drag",
        sessionId: callerSessionId,
        fromX,
        fromY,
        toX,
        toY,
        coordinateSpace: parseCoordSpace(),
        button: parseButton(),
      });
      return formatActionResult(res);
    }
    if (name === "computer_scroll") {
      const x = asNumber(args.x);
      const y = asNumber(args.y);
      if (x === undefined || y === undefined) {
        return {
          content: [{ type: "text", text: "'x' and 'y' numbers are required." }],
          isError: true,
        };
      }
      const res = await cu.executeAction({
        kind: "scroll",
        sessionId: callerSessionId,
        x,
        y,
        deltaX: asNumber(args.deltaX),
        deltaY: asNumber(args.deltaY),
        coordinateSpace: parseCoordSpace(),
      });
      return formatActionResult(res);
    }
    if (name === "computer_type") {
      const text = asString(args.text);
      if (!text) {
        return { content: [{ type: "text", text: "'text' is required." }], isError: true };
      }
      const res = await cu.executeAction({
        kind: "type_text",
        sessionId: callerSessionId,
        text,
        submit: asBoolean(args.submit),
      });
      return formatActionResult(res);
    }
    if (name === "computer_press_key") {
      const key = asString(args.key)?.trim();
      if (!key) {
        return { content: [{ type: "text", text: "'key' is required." }], isError: true };
      }
      const res = await cu.executeAction({
        kind: "press_key",
        sessionId: callerSessionId,
        key,
      });
      return formatActionResult(res);
    }
    if (name === "computer_wait") {
      const res = await cu.executeAction({
        kind: "wait",
        sessionId: callerSessionId,
        durationMs: asNumber(args.durationMs),
      });
      return formatActionResult(res);
    }
    if (name === "computer_open_url") {
      const url = asString(args.url)?.trim();
      if (!url) return { content: [{ type: "text", text: "'url' is required." }], isError: true };
      const res = await cu.executeAction({
        kind: "open_url",
        url,
        sessionId: callerSessionId,
      });
      return formatActionResult(res);
    }
    if (name === "computer_focus_window") {
      const res = await cu.executeAction({
        kind: "focus_hint",
        windowTitle: asString(args.windowTitle),
        targetProcess: asString(args.targetProcess),
        sessionId: callerSessionId,
      });
      return formatActionResult(res);
    }
    if (name === "computer_ui_tree") {
      const res = await cu.executeAction({
        kind: "ui_tree",
        windowTitle: asString(args.windowTitle),
        targetProcess: asString(args.targetProcess),
        query: asString(args.query),
        maxDepth: asNumber(args.maxDepth),
        maxNodes: asNumber(args.maxNodes),
        sessionId: callerSessionId,
      });
      return formatActionResult(res);
    }
    if (name === "computer_ui_invoke") {
      const refId = asString(args.refId)?.trim();
      if (!refId) {
        return { content: [{ type: "text", text: "'refId' is required." }], isError: true };
      }
      const validUiActions = [
        "auto",
        "invoke",
        "toggle",
        "select",
        "expand",
        "collapse",
        "focus",
      ] as const;
      type ValidUiAction = (typeof validUiActions)[number];
      let uiAction: ValidUiAction | undefined;
      if (args.uiAction !== undefined) {
        const rawAction = asString(args.uiAction)?.trim();
        if (!rawAction || !validUiActions.includes(rawAction as ValidUiAction)) {
          return {
            content: [
              {
                type: "text",
                text: `Invalid 'uiAction': "${String(args.uiAction)}". Expected one of: ${validUiActions.join(", ")}.`,
              },
            ],
            isError: true,
          };
        }
        uiAction = rawAction as ValidUiAction;
      }
      const res = await cu.executeAction({
        kind: "ui_invoke",
        refId,
        uiAction,
        sessionId: callerSessionId,
      });
      return formatActionResult(res);
    }
    if (name === "computer_ui_set_value") {
      const refId = asString(args.refId)?.trim();
      const value = asString(args.value);
      if (!refId || value === undefined) {
        return {
          content: [{ type: "text", text: "'refId' and string 'value' are required." }],
          isError: true,
        };
      }
      const res = await cu.executeAction({
        kind: "ui_set_value",
        refId,
        value,
        sessionId: callerSessionId,
      });
      return formatActionResult(res);
    }
    if (name === "computer_wait_for_settle") {
      const res = await cu.executeAction({
        kind: "wait_for_settle",
        sessionId: callerSessionId,
        maxWaitMs: asNumber(args.maxWaitMs),
        settleMs: asNumber(args.settleMs),
        minWaitMs: asNumber(args.minWaitMs),
        pollIntervalMs: asNumber(args.pollIntervalMs),
        expectTitleChange: asBoolean(args.expectTitleChange),
      });
      return formatActionResult(res);
    }
    if (
      name === "computer_cdp_status" ||
      name === "computer_cdp_snapshot" ||
      name === "computer_cdp_action"
    ) {
      const cdpRes = await executeComputerUseCdpTool(cu, name, args, callerSessionId);
      if (cdpRes) return cdpRes;
    }
    if (name === "computer_batch") {
      const rawSteps = Array.isArray(args.steps) ? args.steps : [];
      if (rawSteps.length === 0 || rawSteps.length > 12) {
        return {
          content: [
            {
              type: "text",
              text: "'steps' must be a non-empty array of 1..12 Computer Use actions.",
            },
          ],
          isError: true,
        };
      }
      const stopOnError = args.stopOnError !== false;
      const screenshotAfter = args.screenshotAfter === true;
      const uiSummaryAfter = args.uiSummaryAfter === true;
      const enableContactSheet = args.contactSheet !== false;
      const rawDefaultDetail = asString(args.detail);
      const defaultDetail =
        rawDefaultDetail === "fast" ||
        rawDefaultDetail === "standard" ||
        rawDefaultDetail === "high"
          ? rawDefaultDetail
          : undefined;
      const batchStepLogs: Array<{
        index: number;
        action: string;
        ok: boolean;
        code: string;
        message: string;
        remainingSteps: number;
      }> = [];
      const batchShots: Array<{
        stepIndex: number;
        result: Awaited<ReturnType<ComputerUseService["executeAction"]>>;
        forceImage: boolean;
      }> = [];
      let lastShotResult: Awaited<ReturnType<ComputerUseService["executeAction"]>> | null = null;
      let lastShotForceImage = false;
      let lastActionName = "";
      let anyFailed = false;
      let abortedEarly = false;
      let lastRemainingSteps = 0;

      const mapStepActionToToolName = (action: string): string | null => {
        switch (action) {
          case "click":
            return "computer_click";
          case "move":
            return "computer_move";
          case "drag":
            return "computer_drag";
          case "scroll":
            return "computer_scroll";
          case "type":
            return "computer_type";
          case "press_key":
            return "computer_press_key";
          case "wait":
            return "computer_wait";
          case "wait_for_settle":
            return "computer_wait_for_settle";
          case "focus_window":
            return "computer_focus_window";
          case "open_url":
            return "computer_open_url";
          case "ui_invoke":
            return "computer_ui_invoke";
          case "ui_set_value":
            return "computer_ui_set_value";
          case "screenshot":
            return "computer_screenshot";
          default:
            return null;
        }
      };

      for (let i = 0; i < rawSteps.length; i += 1) {
        const rawStep = rawSteps[i];
        if (!rawStep || typeof rawStep !== "object" || Array.isArray(rawStep)) {
          anyFailed = true;
          batchStepLogs.push({
            index: i + 1,
            action: "invalid",
            ok: false,
            code: "invalid_input",
            message: `Step #${i + 1} must be an object with an 'action' field.`,
            remainingSteps: lastRemainingSteps,
          });
          if (stopOnError) {
            abortedEarly = true;
            break;
          }
          continue;
        }
        const stepObj = rawStep as Record<string, unknown>;
        const action = asString(stepObj.action)?.trim() ?? "";
        const mappedTool = mapStepActionToToolName(action);
        if (!mappedTool) {
          anyFailed = true;
          batchStepLogs.push({
            index: i + 1,
            action: action || "missing",
            ok: false,
            code: "unsupported_action",
            message: `Unsupported batch action "${action}" at step #${i + 1}.`,
            remainingSteps: lastRemainingSteps,
          });
          if (stopOnError) {
            abortedEarly = true;
            break;
          }
          continue;
        }
        lastActionName = action;
        if (action === "screenshot") {
          const rawStepDetail = asString(stepObj.detail);
          const stepDetail =
            rawStepDetail === "fast" || rawStepDetail === "standard" || rawStepDetail === "high"
              ? rawStepDetail
              : defaultDetail;
          const shotRes = await cu.executeAction({
            kind: "screenshot",
            sessionId: callerSessionId,
            windowTitle: asString(stepObj.windowTitle),
            targetProcess: asString(stepObj.targetProcess),
            detail: stepDetail,
            annotate: stepObj.annotate === true,
            maxMarks: asNumber(stepObj.maxMarks),
          });
          lastRemainingSteps = shotRes.check.remainingSteps;
          batchStepLogs.push({
            index: i + 1,
            action,
            ok: shotRes.ok,
            code: shotRes.check.code,
            message: shotRes.message,
            remainingSteps: shotRes.check.remainingSteps,
          });
          if (shotRes.ok && shotRes.capturedDataUrl) {
            lastShotResult = shotRes;
            lastShotForceImage = stepObj.forceImage === true;
            batchShots.push({
              stepIndex: i + 1,
              result: shotRes,
              forceImage: lastShotForceImage,
            });
          } else {
            anyFailed = true;
            if (stopOnError) {
              abortedEarly = true;
              break;
            }
          }
          continue;
        }

        const stepRes = await executeComputerUseToolCall(ctx, mappedTool, stepObj, callerSessionId);
        let parsedCode = stepRes.isError ? "ERROR" : "ALLOWED";
        let parsedMsg = stepRes.content
          .filter((c): c is { type: "text"; text: string } => c.type === "text")
          .map((c) => c.text)
          .join("\n");
        try {
          const parsed = JSON.parse(parsedMsg) as {
            code?: string;
            message?: string;
            remainingSteps?: number;
          };
          if (typeof parsed.code === "string") parsedCode = parsed.code;
          if (typeof parsed.message === "string") parsedMsg = parsed.message;
          if (typeof parsed.remainingSteps === "number") {
            lastRemainingSteps = parsed.remainingSteps;
          }
        } catch {
          // Keep raw text message
        }
        const ok = !stepRes.isError;
        batchStepLogs.push({
          index: i + 1,
          action,
          ok,
          code: parsedCode,
          message: parsedMsg,
          remainingSteps: lastRemainingSteps,
        });
        if (!ok) {
          anyFailed = true;
          if (stopOnError) {
            abortedEarly = true;
            break;
          }
        }
      }

      // Optional trailing screenshot so the model gets the final visual state in the same turn.
      if (screenshotAfter && !abortedEarly && lastActionName !== "screenshot") {
        const tailShot = await cu.executeAction({
          kind: "screenshot",
          sessionId: callerSessionId,
          detail: defaultDetail,
          annotate: args.annotate === true,
          maxMarks: asNumber(args.maxMarks),
        });
        lastRemainingSteps = tailShot.check.remainingSteps;
        batchStepLogs.push({
          index: batchStepLogs.length + 1,
          action: "screenshot",
          ok: tailShot.ok,
          code: tailShot.check.code,
          message: tailShot.message,
          remainingSteps: tailShot.check.remainingSteps,
        });
        if (tailShot.ok && tailShot.capturedDataUrl) {
          lastShotResult = tailShot;
          lastShotForceImage = false;
          batchShots.push({
            stepIndex: batchStepLogs.length,
            result: tailShot,
            forceImage: false,
          });
        } else {
          anyFailed = true;
        }
      }

      // Optional trailing plain-text UIA summary (zero image payload -> zero resource offload,
      // allowing the model to act immediately on refIds/centers without an extra read_file turn).
      const uiSummaryLines: string[] = [];
      if (uiSummaryAfter && !abortedEarly && lastActionName !== "ui_tree") {
        const tailUi = await cu.executeAction({
          kind: "ui_tree",
          sessionId: callerSessionId,
          maxDepth: 6,
          maxNodes: 60,
        });
        lastRemainingSteps = tailUi.check.remainingSteps;
        batchStepLogs.push({
          index: batchStepLogs.length + 1,
          action: "ui_tree",
          ok: tailUi.ok,
          code: tailUi.check.code,
          message: tailUi.message,
          remainingSteps: tailUi.check.remainingSteps,
        });
        if (tailUi.ok && tailUi.uiTree) {
          const win = tailUi.uiTree.window;
          const visibleNodes = tailUi.uiTree.nodes
            .filter(
              (n) =>
                n.isEnabled && !n.isOffscreen && (n.patterns.length > 0 || Boolean(n.name?.trim())),
            )
            .slice(0, 40);
          uiSummaryLines.push(
            `UI Summary (${win.processName} | "${win.title}", ${visibleNodes.length}/${tailUi.uiTree.nodes.length} nodes; use refId with computer_ui_invoke / computer_ui_set_value):`,
          );
          for (const n of visibleNodes) {
            const cx = Math.round(n.rect.left + n.rect.width / 2);
            const cy = Math.round(n.rect.top + n.rect.height / 2);
            const namePart = n.name ? ` "${n.name.slice(0, 80)}"` : "";
            const patPart = n.patterns.length > 0 ? ` [${n.patterns.join(",")}]` : "";
            uiSummaryLines.push(
              `- ${n.refId} | ${n.controlType}${namePart} | screenCenter=(${cx},${cy})${patPart}`,
            );
          }
        } else if (!tailUi.ok) {
          anyFailed = true;
        }
      }

      const completedOk = batchStepLogs.filter((s) => s.ok).length;
      const summaryLines: string[] = [
        `Executed computer_batch: ${completedOk}/${batchStepLogs.length} step(s) succeeded${abortedEarly ? " (stopped early on error)" : ""} (remainingSteps=${lastRemainingSteps})`,
        ...batchStepLogs.map(
          (s) => `${s.index}. [${s.ok ? "OK" : `FAIL:${s.code}`}] ${s.action}: ${s.message}`,
        ),
        ...uiSummaryLines,
      ];

      const content: Array<
        { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
      > = [];

      // If 2..4 screenshots were taken inside one batch, persist every individual frame and
      // compose a single numbered `#1..#4` contact sheet so earlier frames are never lost.
      const sheetCandidates = batchShots.slice(-4);
      const composedSheet =
        enableContactSheet &&
        sheetCandidates.length >= 2 &&
        typeof cu.composeContactSheetDataUrl === "function"
          ? cu.composeContactSheetDataUrl(
              sheetCandidates.map((item, idx) => ({
                dataUrl: item.result.capturedDataUrl ?? "",
                label: `#${idx + 1}`,
              })),
            )
          : null;

      if (composedSheet) {
        const sheetB64 = composedSheet.dataUrl.replace(/^data:image\/\w+;base64,/, "");
        const sheetPath = ctx.persistScreenshot(sheetB64, composedSheet.mimeType);
        const lastMeta = lastShotResult?.screenshotMeta;
        const windowDecision = ctx.screenshotWindow.recordCapture({
          sessionId: callerSessionId,
          tool: "computer_screenshot",
          sourceSignature: `contact_sheet|${composedSheet.frameCount}|${composedSheet.width}x${composedSheet.height}`,
          label: `Contact Sheet (${composedSheet.frameCount} frames)`,
          width: composedSheet.width,
          height: composedSheet.height,
          dataBase64: sheetB64,
          savedPath: sheetPath,
          forceImage: lastShotForceImage,
        });
        summaryLines.push(
          `Contact sheet composed: ${composedSheet.frameCount} frames tiled into ${composedSheet.width}x${composedSheet.height} (${composedSheet.mimeType}).`,
        );
        if (lastMeta) summaryLines.push(...formatComputerScreenshotMetaLines(lastMeta));
        summaryLines.push(...windowDecision.summaryLines);
        if (sheetPath) {
          summaryLines.push(`Saved file: ${sheetPath}`);
          summaryLines.push(
            `To display this screenshot inline, embed as Markdown: ![Desktop Contact Sheet](${sheetPath})`,
          );
        }
        summaryLines.push(
          "Note: The high-resolution contact sheet is attached directly to this tool result (if offloaded by the host, read only the session-local offloaded media file — do NOT call read_file on browser-screenshots/ paths, which are for Markdown display only).",
        );
        content.push({ type: "text", text: summaryLines.join("\n") });
        if (windowDecision.includeInlineImage) {
          content.push({ type: "image", data: sheetB64, mimeType: composedSheet.mimeType });
        }
      } else if (lastShotResult?.ok && lastShotResult.capturedDataUrl) {
        const meta = lastShotResult.screenshotMeta;
        const mimeType =
          meta?.mimeType ??
          (lastShotResult.capturedDataUrl.startsWith("data:image/jpeg")
            ? "image/jpeg"
            : "image/png");
        const base64 = lastShotResult.capturedDataUrl.replace(/^data:image\/\w+;base64,/, "");
        const savedPath = ctx.persistScreenshot(base64, mimeType);
        const sourceSignature = [
          meta?.sourceKind ?? "screen",
          meta?.sourceName ?? "",
          meta?.region
            ? `${meta.region.left},${meta.region.top},${meta.region.width}x${meta.region.height}`
            : "unmapped",
          meta?.annotated ? "som" : "raw",
        ].join("|");
        const windowDecision = ctx.screenshotWindow.recordCapture({
          sessionId: callerSessionId,
          tool: "computer_screenshot",
          sourceSignature,
          label: meta?.sourceName ?? lastShotResult.message,
          width: meta?.imageWidth ?? 0,
          height: meta?.imageHeight ?? 0,
          dataBase64: base64,
          savedPath,
          forceImage: lastShotForceImage,
        });
        if (meta) summaryLines.push(...formatComputerScreenshotMetaLines(meta));
        summaryLines.push(...windowDecision.summaryLines);
        if (savedPath) {
          summaryLines.push(`Saved file: ${savedPath}`);
          summaryLines.push(
            `To display this screenshot inline, embed as Markdown: ![Desktop Screenshot](${savedPath})`,
          );
          summaryLines.push(
            "Note: Do NOT call read_file on browser-screenshots/ paths (they are outside the workspace and only for Markdown display); inspect the attached image (or its session-local offloaded media file) directly.",
          );
        }
        content.push({ type: "text", text: summaryLines.join("\n") });
        if (windowDecision.includeInlineImage) {
          content.push({ type: "image", data: base64, mimeType });
        }
      } else {
        content.push({ type: "text", text: summaryLines.join("\n") });
      }

      return {
        content,
        ...(anyFailed ? { isError: true } : {}),
      };
    }
    return {
      content: [{ type: "text", text: `Unknown Computer Use tool: ${name}` }],
      isError: true,
    };
  } catch (err) {
    return {
      content: [
        {
          type: "text",
          text: `Computer Use tool "${name}" error: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
      isError: true,
    };
  }
}
