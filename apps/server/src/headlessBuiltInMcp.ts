import type { AgentBridge } from "./agentBridge.ts";
import { BuiltInBrowserMcpServer } from "./builtInBrowserMcp.ts";
import type { DesktopPreviewManagerPort } from "./desktopHostPorts.ts";
import type { DiagnosticsLogger } from "./diagnosticsLogger.ts";
import type { RustHostClient } from "./hostClient.ts";
import type { LongTermMemoryService } from "./memory/longTermMemoryService.ts";
import type { RemoteSshService } from "./remoteSshService.ts";
import type { VisualRenderStore } from "./visualRenderStore.ts";

export interface HeadlessBuiltInMcpDeps {
  previewStub: DesktopPreviewManagerPort;
  host: RustHostClient;
  agentBridge: AgentBridge;
  remoteSsh: RemoteSshService;
  longTermMemory: LongTermMemoryService;
  visualRenderStore: VisualRenderStore;
  logger?: DiagnosticsLogger;
}

/**
 * Mounts the built-in Streamable HTTP MCP server in headless `agy-server` mode so
 * models can invoke `memory_recall`, `memory_retain`, `memory_reflect`, SSH, and
 * inline visual render tools without requiring the Electron GUI shell.
 */
export function createHeadlessBuiltInMcpServer(
  deps: HeadlessBuiltInMcpDeps,
): BuiltInBrowserMcpServer {
  const { previewStub, host, agentBridge, remoteSsh, longTermMemory, visualRenderStore, logger } =
    deps;

  const mcp = new BuiltInBrowserMcpServer({
    browser: previewStub,
    visualRenderStore,
    remoteSsh,
    longTermMemory,
    deferSecondaryTools: true,
    logger,
  });

  mcp.setOnVisualRendered(({ sessionId, visualRender }) => {
    agentBridge.recordRenderedVisual(sessionId, visualRender);
  });

  mcp.setSessionToolPolicyResolver(async (sessionId) => {
    const [sess, sshHosts, longTermMemoryEnabled] = await Promise.all([
      sessionId
        ? host.call("session.get", { id: sessionId }).catch(() => null)
        : Promise.resolve(null),
      remoteSsh.listHosts().catch(() => []),
      longTermMemory.isMcpMemoryEnabledForSession(sessionId).catch(() => false),
    ]);
    return {
      isWorker: Boolean(sess?.parentSessionId),
      allowedSubagentTools: sessionId ? agentBridge.getActiveSubagentTools(sessionId) : null,
      computerUseEnabled: false,
      hasSshHosts: sshHosts.length > 0,
      longTermMemoryEnabled,
    };
  });

  void mcp.start().catch((err) => {
    logger?.log(
      "main",
      "warn",
      `Failed to start headless Built-in MCP server: ${err instanceof Error ? err.message : String(err)}`,
    );
  });

  return mcp;
}
