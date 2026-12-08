import type { ComputerUseService } from "../computerUseService.ts";
import {
  cdpClickSelector,
  cdpEvalTab,
  cdpFillSelector,
  cdpNavigateTab,
  cdpSnapshotTab,
  discoverChromeCdpEndpoint,
  listChromeCdpTabs,
} from "../externalChromeCdp.ts";
import {
  asBoolean,
  asNumber,
  asString,
  compactMcpToolText,
  type McpToolCallResult,
} from "./mcpProtocolUtils.ts";

export async function executeComputerUseCdpTool(
  cu: ComputerUseService,
  name: string,
  args: Record<string, unknown>,
  callerSessionId: string | null,
): Promise<McpToolCallResult | null> {
  if (name === "computer_cdp_status") {
    const cdpSettings =
      typeof cu.getCdpSettings === "function"
        ? cu.getCdpSettings()
        : { cdpEnabled: false, cdpPort: undefined };
    const policy =
      typeof cu.getPolicyState === "function" ? await cu.getPolicyState().catch(() => null) : null;
    if ((policy && !policy.enabled) || !cdpSettings.cdpEnabled) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                cdpEnabled: false,
                connected: false,
                port: cdpSettings.cdpPort ?? 9222,
                message:
                  policy && !policy.enabled
                    ? "Computer Use is disabled in Settings → Computer Use."
                    : "External Chrome CDP is disabled in Settings → Computer Use.",
              },
              null,
              2,
            ),
          },
        ],
      };
    }
    const port = asNumber(args.port) ?? cdpSettings.cdpPort;
    const endpoint = await discoverChromeCdpEndpoint(port);
    if (!endpoint.connected) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ cdpEnabled: true, ...endpoint }, null, 2),
          },
        ],
      };
    }
    const { tabs } = await listChromeCdpTabs(endpoint.port).catch(() => ({
      port: endpoint.port,
      tabs: [],
    }));
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              cdpEnabled: true,
              ...endpoint,
              tabCount: tabs.length,
              tabs: tabs.map((t) => ({ id: t.id, title: t.title, url: t.url })),
            },
            null,
            2,
          ),
        },
      ],
    };
  }
  if (name === "computer_cdp_snapshot") {
    const check = await cu.guardExternalCdpAction({
      sessionId: callerSessionId,
      actionKind: "cdp_snapshot",
      toolName: "computer_cdp_snapshot",
      summary: `External Chrome CDP snapshot${asString(args.tabQuery) ? ` (${asString(args.tabQuery)})` : ""}`,
    });
    if (!check.allowed) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: false,
                code: check.code,
                message: check.reason,
                remainingSteps: check.remainingSteps,
              },
              null,
              2,
            ),
          },
        ],
        isError: true,
      };
    }
    const configuredPort =
      typeof cu.getCdpSettings === "function" ? cu.getCdpSettings().cdpPort : undefined;
    const snap = await cdpSnapshotTab({
      port: asNumber(args.port) ?? configuredPort,
      tabId: asString(args.tabId),
      tabQuery: asString(args.tabQuery),
      maxElements: asNumber(args.maxElements),
      maxTextChars: asNumber(args.maxTextChars),
    });
    return {
      content: [
        {
          type: "text",
          text: compactMcpToolText(
            JSON.stringify(
              {
                ok: true,
                remainingSteps: check.remainingSteps,
                ...snap,
              },
              null,
              2,
            ),
          ),
        },
      ],
    };
  }
  if (name === "computer_cdp_action") {
    const action = asString(args.action)?.trim() ?? "";
    if (!["navigate", "click", "fill", "eval"].includes(action)) {
      return {
        content: [
          {
            type: "text",
            text: `Unsupported computer_cdp_action "${action}" (expected navigate|click|fill|eval).`,
          },
        ],
        isError: true,
      };
    }
    const check = await cu.guardExternalCdpAction({
      sessionId: callerSessionId,
      actionKind: `cdp_${action}`,
      toolName: "computer_cdp_action",
      summary: `External Chrome CDP ${action}`,
    });
    if (!check.allowed) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: false,
                code: check.code,
                message: check.reason,
                remainingSteps: check.remainingSteps,
              },
              null,
              2,
            ),
          },
        ],
        isError: true,
      };
    }
    const configuredPort =
      typeof cu.getCdpSettings === "function" ? cu.getCdpSettings().cdpPort : undefined;
    const port = asNumber(args.port) ?? configuredPort;
    const tabId = asString(args.tabId);
    const tabQuery = asString(args.tabQuery);
    const waitMs = asNumber(args.waitMs);
    let payload: unknown;
    if (action === "navigate") {
      payload = await cdpNavigateTab({
        port,
        tabId,
        tabQuery,
        url: asString(args.url) ?? "",
        waitMs,
      });
    } else if (action === "click") {
      payload = await cdpClickSelector({
        port,
        tabId,
        tabQuery,
        selector: asString(args.selector) ?? "",
        waitMs,
      });
    } else if (action === "fill") {
      payload = await cdpFillSelector({
        port,
        tabId,
        tabQuery,
        selector: asString(args.selector) ?? "",
        value: asString(args.value) ?? "",
        submit: asBoolean(args.submit),
        waitMs,
      });
    } else {
      payload = await cdpEvalTab({
        port,
        tabId,
        tabQuery,
        expression: asString(args.expression) ?? "",
      });
    }
    return {
      content: [
        {
          type: "text",
          text: compactMcpToolText(
            JSON.stringify(
              {
                ok: true,
                action,
                remainingSteps: check.remainingSteps,
                result: payload,
              },
              null,
              2,
            ),
          ),
        },
      ],
    };
  }
  return null;
}
