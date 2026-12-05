import type { DiagnosticsLogger } from "../diagnosticsLogger.ts";
import type { DesktopPreviewBrowserControllerPort as PreviewBrowserController } from "../desktopHostPorts.ts";
import type { RemoteSshService } from "../remoteSshService.ts";
import type { ScreenshotHistoryWindow } from "../screenshotHistoryWindow.ts";
import type { SessionOrchestrationMcpService } from "../sessionOrchestrationMcp.ts";
import { asBoolean, asNumber, asString, type McpToolCallResult } from "./mcpProtocolUtils.ts";

export type McpAuditRecorder = (input: {
  category: string;
  action: string;
  sessionId?: string | null;
  summary: string;
  detail?: Record<string, unknown>;
  severity?: "info" | "warn" | "error";
}) => void;

export interface RemoteSshHandlerContext {
  remoteSsh: RemoteSshService | null;
  sessionOrchestration: SessionOrchestrationMcpService | null;
  auditRecorder: McpAuditRecorder | null;
}

export async function executeRemoteSshToolCall(
  ctx: RemoteSshHandlerContext,
  name: string,
  args: Record<string, unknown>,
  callerSessionId: string | null,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  const ssh = ctx.remoteSsh;
  if (!ssh) {
    return {
      content: [{ type: "text", text: "Remote SSH service unavailable." }],
      isError: true,
    };
  }
  try {
    if (name === "ssh_list_hosts") {
      const hosts = await ssh.listHosts();
      return { content: [{ type: "text", text: JSON.stringify(hosts, null, 2) }] };
    }
    if (name === "ssh_list_dir") {
      const hostId = asString(args.hostId)?.trim();
      if (!hostId) {
        return { content: [{ type: "text", text: "'hostId' is required." }], isError: true };
      }
      const remotePath = asString(args.remotePath) ?? "~";
      const entries = await ssh.listRemoteDirs(hostId, remotePath);
      ctx.auditRecorder?.({
        category: "remote_ssh",
        action: "ssh.list_dir",
        sessionId: callerSessionId,
        summary: `Listed remote directory ${remotePath} on host ${hostId}`,
        detail: { hostId, remotePath, entryCount: entries.length },
        severity: "info",
      });
      return { content: [{ type: "text", text: JSON.stringify(entries, null, 2) }] };
    }
    if (name === "ssh_read_file") {
      const hostId = asString(args.hostId)?.trim();
      const filePath = asString(args.filePath)?.trim();
      if (!hostId || !filePath) {
        return {
          content: [{ type: "text", text: "'hostId' and 'filePath' are required." }],
          isError: true,
        };
      }
      const res = await ssh.readRemoteFile({
        hostId,
        filePath,
        maxBytes: asNumber(args.maxBytes),
      });
      ctx.auditRecorder?.({
        category: "remote_ssh",
        action: "ssh.read_file",
        sessionId: callerSessionId,
        summary: `Read remote file ${filePath} on host ${hostId}`,
        detail: { hostId, filePath, truncated: res.truncated },
        severity: "info",
      });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    if (name === "ssh_exec") {
      if (ctx.sessionOrchestration) {
        if (!callerSessionId) {
          throw new Error(
            "Remote SSH command execution requires a session-scoped MCP token (default global token cannot bypass session permission checks).",
          );
        }
        await ctx.sessionOrchestration.assertCallerCanExecRemote(callerSessionId);
      }
      const hostId = asString(args.hostId)?.trim();
      const command = asString(args.command)?.trim();
      if (!hostId || !command) {
        return {
          content: [{ type: "text", text: "'hostId' and 'command' are required." }],
          isError: true,
        };
      }
      const cwd = asString(args.cwd);
      const res = await ssh.execRemoteCommand({
        hostId,
        command,
        cwd,
        timeoutMs: asNumber(args.timeoutMs),
      });
      ctx.auditRecorder?.({
        category: "remote_ssh",
        action: "ssh.exec",
        sessionId: callerSessionId,
        summary: `Executed remote SSH command on host ${hostId}`,
        detail: { hostId, cwd: cwd ?? null, commandPreview: command.slice(0, 160) },
        severity: "warn",
      });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    return { content: [{ type: "text", text: `Unknown SSH tool: ${name}` }], isError: true };
  } catch (err) {
    return {
      content: [
        {
          type: "text",
          text: `Remote SSH tool "${name}" error: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
      isError: true,
    };
  }
}

export interface BrowserToolHandlerContext {
  browser: PreviewBrowserController;
  screenshotWindow: ScreenshotHistoryWindow;
  logger?: DiagnosticsLogger;
  onRevealPreview?: () => void;
  revealAndWaitIfNeeded: () => Promise<void>;
  persistScreenshot: (dataBase64: string, mimeType?: string) => string | null;
}

export async function executeBrowserToolCall(
  ctx: BrowserToolHandlerContext,
  name: string,
  args: Record<string, unknown>,
  callerSessionId: string | null = null,
): Promise<McpToolCallResult> {
  try {
    switch (name) {
      case "browser_status": {
        const state = ctx.browser.getState();
        return {
          content: [{ type: "text", text: JSON.stringify(state, null, 2) }],
        };
      }
      case "browser_open": {
        await ctx.revealAndWaitIfNeeded();
        const tab = await ctx.browser.openForAutomation({
          url: asString(args.url),
          html: asString(args.html),
          filePath: asString(args.filePath),
          title: asString(args.title),
          newTab: asBoolean(args.newTab),
          timeoutMs: asNumber(args.timeoutMs),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(tab, null, 2) }],
        };
      }
      case "browser_navigate": {
        const url = asString(args.url)?.trim();
        if (!url) {
          return {
            content: [{ type: "text", text: "Error: 'url' is required." }],
            isError: true,
          };
        }
        await ctx.revealAndWaitIfNeeded();
        const tab = await ctx.browser.navigateAndWait({
          url,
          tabId: asString(args.tabId),
          timeoutMs: asNumber(args.timeoutMs),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(tab, null, 2) }],
        };
      }
      case "browser_snapshot": {
        const snap = await ctx.browser.snapshot({
          tabId: asString(args.tabId),
          maxTextChars: asNumber(args.maxTextChars),
          maxElements: asNumber(args.maxElements),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(snap, null, 2) }],
        };
      }
      case "browser_click": {
        ctx.onRevealPreview?.();
        const res = await ctx.browser.click({
          ref: asString(args.ref),
          selector: asString(args.selector),
          x: asNumber(args.x),
          y: asNumber(args.y),
          tabId: asString(args.tabId),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        };
      }
      case "browser_type": {
        ctx.onRevealPreview?.();
        const text = asString(args.text);
        if (text === undefined) {
          return {
            content: [{ type: "text", text: "Error: 'text' is required." }],
            isError: true,
          };
        }
        const res = await ctx.browser.typeText({
          ref: asString(args.ref),
          selector: asString(args.selector),
          text,
          clear: asBoolean(args.clear),
          submit: asBoolean(args.submit),
          tabId: asString(args.tabId),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        };
      }
      case "browser_press": {
        ctx.onRevealPreview?.();
        const key = asString(args.key)?.trim();
        if (!key) {
          return {
            content: [{ type: "text", text: "Error: 'key' is required." }],
            isError: true,
          };
        }
        const res = await ctx.browser.pressKey({
          key,
          tabId: asString(args.tabId),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        };
      }
      case "browser_scroll": {
        ctx.onRevealPreview?.();
        const res = await ctx.browser.scroll({
          deltaY: asNumber(args.deltaY),
          deltaX: asNumber(args.deltaX),
          selector: asString(args.selector),
          tabId: asString(args.tabId),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        };
      }
      case "browser_wait_for": {
        const res = await ctx.browser.waitFor({
          text: asString(args.text),
          selector: asString(args.selector),
          urlIncludes: asString(args.urlIncludes),
          timeoutMs: asNumber(args.timeoutMs),
          tabId: asString(args.tabId),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        };
      }
      case "browser_screenshot": {
        await ctx.revealAndWaitIfNeeded();
        const shot = await ctx.browser.screenshot({ tabId: asString(args.tabId) });
        const savedPath = ctx.persistScreenshot(shot.dataBase64);
        const windowDecision = ctx.screenshotWindow.recordCapture({
          sessionId: callerSessionId,
          tool: "browser_screenshot",
          sourceSignature: `${shot.tabId}|${shot.url}|${shot.width}x${shot.height}`,
          label: `${shot.title} (${shot.url})`,
          width: shot.width,
          height: shot.height,
          dataBase64: shot.dataBase64,
          savedPath,
          forceImage: asBoolean(args.forceImage),
        });
        const captionLines = [
          `Captured ${shot.width}x${shot.height} screenshot of "${shot.title}" (${shot.url}) [tabId=${shot.tabId}]`,
          ...windowDecision.summaryLines,
        ];
        if (savedPath) {
          captionLines.push(`Saved file: ${savedPath}`);
          captionLines.push(
            `To display this screenshot inline to the user, embed it as Markdown: ![Screenshot](${savedPath})`,
          );
        }
        const content: Array<
          { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
        > = [
          {
            type: "text",
            text: captionLines.join("\n"),
          },
        ];
        if (windowDecision.includeInlineImage) {
          content.push({
            type: "image",
            data: shot.dataBase64,
            mimeType: shot.mimeType,
          });
        }
        return { content };
      }
      case "browser_evaluate": {
        const expression = asString(args.expression);
        if (!expression?.trim()) {
          return {
            content: [{ type: "text", text: "Error: 'expression' is required." }],
            isError: true,
          };
        }
        const res = await ctx.browser.evaluate({
          expression,
          tabId: asString(args.tabId),
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        };
      }
      case "browser_close_tab": {
        const requestedId = asString(args.tabId) ?? ctx.browser.getState().activeTabId;
        if (!requestedId) {
          return {
            content: [{ type: "text", text: "No open browser tab to close." }],
          };
        }
        const nextState = ctx.browser.closeTab(requestedId);
        return {
          content: [{ type: "text", text: JSON.stringify(nextState, null, 2) }],
        };
      }
      default:
        return {
          content: [{ type: "text", text: `Unknown browser tool: ${name}` }],
          isError: true,
        };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.logger?.log("main", "warn", `Built-in Browser MCP tool "${name}" failed: ${message}`);
    return {
      content: [{ type: "text", text: `Browser tool "${name}" error: ${message}` }],
      isError: true,
    };
  }
}
