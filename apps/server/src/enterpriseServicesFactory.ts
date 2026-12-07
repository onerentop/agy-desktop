import path from "node:path";
import {
  DEFAULT_COST_GUARDRAIL_CONFIG,
  DEFAULT_TELEMETRY_CONFIG,
  type McpElicitationRequest,
} from "@agy-desktop/shared";
import type { AgentBridge } from "./agentBridge.ts";
import type { BuiltInBrowserMcpServer } from "./builtInBrowserMcp.ts";
import { SwarmBoardService } from "./fleet/swarmBoardService.ts";
import { McpInteractiveBridge } from "./mcp/mcpInteractiveBridge.ts";
import { McpOAuthService } from "./mcp/mcpOAuthService.ts";
import { A2aRemoteClient } from "./memory/a2aRemoteClient.ts";
import type { SecretStore } from "./secrets.ts";
import { CostGuardrailService } from "./security/costGuardrailService.ts";
import { OtelGenAiExporter } from "./telemetry/otelGenAiExporter.ts";

export interface EnterpriseServicesBundle {
  costGuardrail: CostGuardrailService;
  otelExporter: OtelGenAiExporter;
  mcpOAuth: McpOAuthService;
  mcpInteractiveBridge: McpInteractiveBridge;
  a2aClient: A2aRemoteClient;
  swarmBoard: SwarmBoardService;
  dispose: () => void;
}

/**
 * Assemble and wire enterprise services (Cost Guardrail, OTel GenAI Exporter,
 * MCP OAuth 2.1, MCP Interactive Bridge, Remote A2A Client, Swarm Board)
 * shared by both Electron Desktop and Headless `agy-server`.
 */
export function createEnterpriseServices(params: {
  userDataDir: string;
  secrets: SecretStore;
  agent: AgentBridge;
  builtInBrowserMcp?: BuiltInBrowserMcpServer | null;
  onElicitation?: (request: McpElicitationRequest) => void;
}): EnterpriseServicesBundle {
  const { userDataDir, secrets, agent, builtInBrowserMcp, onElicitation } = params;

  const costGuardrail = new CostGuardrailService({
    getConfig: async () =>
      (await agent.getConfig()).costGuardrails ?? DEFAULT_COST_GUARDRAIL_CONFIG,
  });

  const otelExporter = new OtelGenAiExporter({
    getConfig: async () => (await agent.getConfig()).telemetry ?? DEFAULT_TELEMETRY_CONFIG,
  });

  const mcpOAuth = new McpOAuthService(secrets);

  const mcpInteractiveBridge = new McpInteractiveBridge({
    emitElicitation: (request) => {
      onElicitation?.(request);
    },
  });

  const a2aClient = new A2aRemoteClient();

  const swarmBoard = new SwarmBoardService({
    persistPath: path.join(userDataDir, "swarm-board.json"),
  });

  agent.setCostGuardrailService(costGuardrail);
  agent.setOtelExporter(otelExporter);

  if (builtInBrowserMcp) {
    builtInBrowserMcp.setSwarmBoardService(swarmBoard);
    builtInBrowserMcp.setA2aRemoteClient(a2aClient);
  }

  return {
    costGuardrail,
    otelExporter,
    mcpOAuth,
    mcpInteractiveBridge,
    a2aClient,
    swarmBoard,
    dispose: () => {
      mcpInteractiveBridge.dispose();
      void otelExporter.flush().catch(() => {});
    },
  };
}
