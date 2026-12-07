import type { SwarmMessageKind } from "@agy-desktop/shared";
import type { SwarmBoardService } from "../fleet/swarmBoardService.ts";
import type { A2aRemoteClient } from "../memory/a2aRemoteClient.ts";
import { asNumber, asString, type McpToolDefinition } from "./mcpProtocolUtils.ts";

export const SWARM_BOARD_LIST_TOOL_NAME = "swarm_board_list";
export const SWARM_BOARD_POST_TOOL_NAME = "swarm_board_post";
export const A2A_DISCOVER_TOOL_NAME = "a2a_discover";
export const A2A_DELEGATE_TOOL_NAME = "a2a_delegate";

export const SWARM_BOARD_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: SWARM_BOARD_LIST_TOOL_NAME,
    description:
      "List recent collaboration messages on the project's shared Swarm Message Board (briefs, handoffs, reviews, questions, and decisions).",
    inputSchema: {
      type: "object",
      properties: {
        projectId: {
          type: "string",
          description: "Optional project ID (defaults to global board).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: SWARM_BOARD_POST_TOOL_NAME,
    description:
      "Post a structured collaboration message (brief, handoff, review, question, or decision) to the project's shared Swarm Message Board.",
    inputSchema: {
      type: "object",
      required: ["kind", "author", "title", "content"],
      properties: {
        projectId: {
          type: "string",
          description: "Optional project ID (defaults to global board).",
        },
        kind: {
          type: "string",
          enum: ["brief", "handoff", "review", "question", "decision"],
          description: "Structured message kind.",
        },
        author: {
          type: "string",
          description: "Author role or agent name posting this update.",
        },
        title: {
          type: "string",
          description: "Short summary title for the message.",
        },
        content: {
          type: "string",
          description: "Detailed body of the brief, handoff, review, question, or decision.",
        },
        relatedFiles: {
          type: "array",
          items: { type: "string" },
          description: "Optional list of related workspace file paths.",
        },
        toTarget: {
          type: "string",
          description: "Optional target role or @mention (defaults to @all).",
        },
      },
      additionalProperties: false,
    },
  },
];

export const A2A_REMOTE_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: A2A_DISCOVER_TOOL_NAME,
    description:
      "Discover a remote A2A (Agent-to-Agent) agent card from /.well-known/agent-card.json (or /.well-known/agent.json) and inspect its capabilities and skills.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: {
          type: "string",
          description: "Base HTTP(S) URL of the remote A2A agent.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: A2A_DELEGATE_TOOL_NAME,
    description:
      "Delegate a task to a remote A2A agent via JSON-RPC message/send. Returned content is wrapped as untrusted data-only output.",
    inputSchema: {
      type: "object",
      required: ["url", "message"],
      properties: {
        url: {
          type: "string",
          description: "Remote A2A agent endpoint URL.",
        },
        message: {
          type: "string",
          description: "Task prompt or question to send to the remote A2A agent.",
        },
        agentName: {
          type: "string",
          description: "Optional human-readable display name of the target remote agent.",
        },
        timeoutMs: {
          type: "number",
          description: "Optional request timeout in milliseconds (default 30000).",
        },
      },
      additionalProperties: false,
    },
  },
];

const SWARM_KINDS = new Set<SwarmMessageKind>([
  "brief",
  "handoff",
  "review",
  "question",
  "decision",
]);

export function isSwarmOrA2aToolName(name: string): boolean {
  return (
    name === SWARM_BOARD_LIST_TOOL_NAME ||
    name === SWARM_BOARD_POST_TOOL_NAME ||
    name === A2A_DISCOVER_TOOL_NAME ||
    name === A2A_DELEGATE_TOOL_NAME
  );
}

export async function executeSwarmOrA2aToolCall(
  deps: {
    swarmBoard: SwarmBoardService | null;
    a2aClient: A2aRemoteClient | null;
  },
  name: string,
  args: Record<string, unknown>,
  callerSessionId: string | null,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  if (name === SWARM_BOARD_LIST_TOOL_NAME) {
    if (!deps.swarmBoard) {
      return {
        isError: true,
        content: [{ type: "text", text: "Swarm Message Board service is not configured." }],
      };
    }
    const snapshot = deps.swarmBoard.list(asString(args.projectId) ?? null);
    return {
      content: [{ type: "text", text: JSON.stringify(snapshot, null, 2) }],
    };
  }

  if (name === SWARM_BOARD_POST_TOOL_NAME) {
    if (!deps.swarmBoard) {
      return {
        isError: true,
        content: [{ type: "text", text: "Swarm Message Board service is not configured." }],
      };
    }
    const rawKind = (asString(args.kind) ?? "brief") as SwarmMessageKind;
    const kind: SwarmMessageKind = SWARM_KINDS.has(rawKind) ? rawKind : "brief";
    const author = asString(args.author)?.trim() || "agent";
    const title = asString(args.title)?.trim() || "";
    const body = asString(args.content)?.trim() || "";
    const relatedFiles = Array.isArray(args.relatedFiles)
      ? args.relatedFiles
          .filter((f): f is string => typeof f === "string" && f.trim().length > 0)
          .map((f) => f.trim())
      : [];
    const parts: string[] = [];
    if (title) parts.push(`**${title}**`);
    if (body) parts.push(body);
    if (relatedFiles.length > 0) parts.push(`Related files: ${relatedFiles.join(", ")}`);

    const res = deps.swarmBoard.post({
      projectId: asString(args.projectId) ?? null,
      fromSessionId: callerSessionId ?? "mcp-agent",
      fromRole: author,
      toTarget: asString(args.toTarget)?.trim() || "@all",
      kind,
      content: parts.join("\n\n"),
    });
    return {
      ...(res.ok ? {} : { isError: true }),
      content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
    };
  }

  if (name === A2A_DISCOVER_TOOL_NAME) {
    if (!deps.a2aClient) {
      return {
        isError: true,
        content: [{ type: "text", text: "Remote A2A client is not configured." }],
      };
    }
    const url = asString(args.url)?.trim() ?? "";
    if (!url) {
      return {
        isError: true,
        content: [{ type: "text", text: "a2a_discover requires a non-empty url parameter." }],
      };
    }
    try {
      const card = await deps.a2aClient.discoverAgent(url);
      return {
        content: [{ type: "text", text: JSON.stringify(card, null, 2) }],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `a2a_discover error: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }
  }

  if (name === A2A_DELEGATE_TOOL_NAME) {
    if (!deps.a2aClient) {
      return {
        isError: true,
        content: [{ type: "text", text: "Remote A2A client is not configured." }],
      };
    }
    const url = asString(args.url)?.trim() ?? "";
    const message = asString(args.message)?.trim() ?? "";
    if (!url || !message) {
      return {
        isError: true,
        content: [
          { type: "text", text: "a2a_delegate requires non-empty url and message parameters." },
        ],
      };
    }
    const result = await deps.a2aClient.invokeTask({
      url,
      message,
      agentName: asString(args.agentName),
      timeoutMs: asNumber(args.timeoutMs),
    });
    return {
      ...(result.ok ? {} : { isError: true }),
      content: [
        {
          type: "text",
          text: result.ok
            ? result.text
            : `a2a_delegate failed: ${result.error ?? "Unknown remote A2A error"}`,
        },
      ],
    };
  }

  return {
    isError: true,
    content: [{ type: "text", text: `Unknown Swarm/A2A tool: ${name}` }],
  };
}
