import {
  VISUAL_RENDER_DEFAULT_HEIGHT,
  VISUAL_RENDER_LAYOUT_GUIDE,
  VISUAL_RENDER_MAX_HEIGHT,
  VISUAL_RENDER_MIN_HEIGHT,
  VISUAL_RENDER_THEME_GUIDE,
  VISUAL_RENDER_TOOL_NAME,
} from "@agy-desktop/shared";
import { COMPUTER_USE_MCP_TOOLS } from "./computerUseToolSchemas.ts";
import type { McpToolDefinition } from "./mcpProtocolUtils.ts";
import { SESSION_ORCHESTRATION_MCP_TOOLS } from "./orchestrationToolSchemas.ts";
import { A2A_REMOTE_MCP_TOOLS, SWARM_BOARD_MCP_TOOLS } from "./swarmAndA2aTools.ts";

export {
  A2A_DELEGATE_TOOL_NAME,
  A2A_DISCOVER_TOOL_NAME,
  A2A_REMOTE_MCP_TOOLS,
  SWARM_BOARD_LIST_TOOL_NAME,
  SWARM_BOARD_MCP_TOOLS,
  SWARM_BOARD_POST_TOOL_NAME,
} from "./swarmAndA2aTools.ts";

export const BUILT_IN_BROWSER_MCP_NAME = "agy-browser";

export const BROWSER_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "browser_status",
    description:
      "List all open tabs in AGY Desktop's built-in right-side Preview browser, including active tab ID, URLs, titles, and loading status.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "browser_open",
    description:
      'Open and show AGY Desktop\'s built-in right-side Preview browser panel so the user can watch or interact live. Supports remote http(s) URLs, inline interactive HTML (`html`), or local `.html` files (`filePath`, rendered via secure `agy-preview://` with no open port). For option comparisons or prototypes, add `data-agy-choice`, `data-agy-label`, `data-agy-prompt`, and optional `data-agy-auto-send="true"` on clickable buttons so the user can pick directly in Preview and send their choice back to chat.',
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description:
            "Optional http(s) URL to load immediately (e.g. https://www.baidu.com or http://localhost:5173).",
        },
        html: {
          type: "string",
          description:
            "Optional self-contained HTML string to render directly inside the right-side Preview browser via secure `agy-preview://` protocol.",
        },
        filePath: {
          type: "string",
          description:
            "Optional local `.html`/`.htm` file path (inside workspace or session scratch directory) to open directly in the right-side Preview browser with hot reload.",
        },
        title: {
          type: "string",
          description: "Optional tab title when opening `html` or `filePath`.",
        },
        newTab: {
          type: "boolean",
          description:
            "Set true to open a brand new tab instead of reusing the current active tab.",
        },
        timeoutMs: {
          type: "number",
          description: "Optional page-load timeout in milliseconds (default 15000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_navigate",
    description:
      "Navigate a tab in the built-in browser to a URL and wait for the page to load. Opens the Preview panel if not already visible.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: {
          type: "string",
          description: "Target http(s) URL to navigate to.",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
        timeoutMs: {
          type: "number",
          description: "Optional page-load timeout in milliseconds (default 15000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_snapshot",
    description:
      "Inspect the current page in the built-in browser: returns visible text plus a list of interactive elements (links, buttons, inputs, textareas, selects) tagged with ref IDs (e.g. e1, e2) that you can pass to browser_click and browser_type.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
        maxTextChars: {
          type: "number",
          description: "Maximum visible text characters to return (default 12000).",
        },
        maxElements: {
          type: "number",
          description: "Maximum interactive elements to list (default 120).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_click",
    description:
      "Click an interactive element in the built-in browser by ref ID from browser_snapshot (preferred), CSS selector, or viewport (x, y) coordinates.",
    inputSchema: {
      type: "object",
      properties: {
        ref: {
          type: "string",
          description: "Element ref ID from browser_snapshot, e.g. 'e12'.",
        },
        selector: {
          type: "string",
          description: "Optional CSS selector if ref is not provided.",
        },
        x: {
          type: "number",
          description: "Viewport X coordinate (must be paired with y).",
        },
        y: {
          type: "number",
          description: "Viewport Y coordinate (must be paired with x).",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_type",
    description:
      "Type text into an input, textarea, or contenteditable element in the built-in browser by ref ID or CSS selector. Set submit=true to press Enter after typing.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        ref: {
          type: "string",
          description: "Element ref ID from browser_snapshot, e.g. 'e3'.",
        },
        selector: {
          type: "string",
          description: "Optional CSS selector if ref is not provided.",
        },
        text: {
          type: "string",
          description: "Text to enter into the field.",
        },
        clear: {
          type: "boolean",
          description: "Replace existing field value (default true). Set false to append.",
        },
        submit: {
          type: "boolean",
          description: "Press Enter after typing (default false).",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_press",
    description:
      "Send a keyboard key press to the focused element in the built-in browser (e.g. 'Enter', 'Escape', 'Tab', 'ArrowDown', 'PageDown', 'Backspace').",
    inputSchema: {
      type: "object",
      required: ["key"],
      properties: {
        key: {
          type: "string",
          description: "Key name to press (e.g. 'Enter', 'Escape', 'Tab', 'ArrowDown').",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_scroll",
    description:
      "Scroll the page or a specific scrollable container in the built-in browser. Positive deltaY scrolls down; negative scrolls up.",
    inputSchema: {
      type: "object",
      properties: {
        deltaY: {
          type: "number",
          description: "Vertical pixels to scroll (default 500).",
        },
        deltaX: {
          type: "number",
          description: "Horizontal pixels to scroll (default 0).",
        },
        selector: {
          type: "string",
          description: "Optional CSS selector of a scrollable container.",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_wait_for",
    description:
      "Wait until text appears on the page, a CSS selector exists, or the URL contains a substring.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Substring to wait for in document.body.innerText.",
        },
        selector: {
          type: "string",
          description: "CSS selector to wait for in the DOM.",
        },
        urlIncludes: {
          type: "string",
          description: "Substring to wait for in the current URL.",
        },
        timeoutMs: {
          type: "number",
          description: "Timeout in milliseconds (default 10000, max 30000).",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_screenshot",
    description:
      "Capture a PNG screenshot of the built-in browser tab and return the image so you can visually inspect layout, UI state, or errors.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
        forceImage: {
          type: "boolean",
          description:
            "If true, always attach the inline PNG even when visually identical to the immediately preceding screenshot (default: false; unchanged frames omit duplicate image bytes to save context tokens).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_evaluate",
    description:
      "Execute a JavaScript expression inside the active built-in browser page and return its JSON-serializable result (up to 32 KB).",
    inputSchema: {
      type: "object",
      required: ["expression"],
      properties: {
        expression: {
          type: "string",
          description: "JavaScript expression or async IIFE body to evaluate in the page context.",
        },
        tabId: {
          type: "string",
          description: "Optional tab ID (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_close_tab",
    description: "Close a tab in the built-in browser by tabId (or the active tab if omitted).",
    inputSchema: {
      type: "object",
      properties: {
        tabId: {
          type: "string",
          description: "Optional tab ID to close (defaults to active tab).",
        },
      },
      additionalProperties: false,
    },
  },
];

export const REMOTE_SSH_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "ssh_list_hosts",
    description:
      "List configured Remote SSH hosts (hostId, name, host, port, username, authKind, probe status).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "ssh_list_dir",
    description: "List files and directories on a configured Remote SSH host.",
    inputSchema: {
      type: "object",
      required: ["hostId"],
      properties: {
        hostId: { type: "string", description: "Remote host ID from ssh_list_hosts." },
        remotePath: {
          type: "string",
          description: "Remote directory path to list (default '~').",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ssh_read_file",
    description: "Read text contents of a file on a configured Remote SSH host (up to 128 KB).",
    inputSchema: {
      type: "object",
      required: ["hostId", "filePath"],
      properties: {
        hostId: { type: "string", description: "Remote host ID from ssh_list_hosts." },
        filePath: { type: "string", description: "Remote file path to read." },
        maxBytes: { type: "number", description: "Max bytes to read (default 65536, max 131072)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ssh_exec",
    description:
      "Execute a shell command on a configured Remote SSH host (optionally inside a remote working directory).",
    inputSchema: {
      type: "object",
      required: ["hostId", "command"],
      properties: {
        hostId: { type: "string", description: "Remote host ID from ssh_list_hosts." },
        command: { type: "string", description: "Shell command to run on the remote host." },
        cwd: { type: "string", description: "Optional remote working directory." },
        timeoutMs: {
          type: "number",
          description: "Command timeout in milliseconds (1000..60000, default 20000).",
        },
      },
      additionalProperties: false,
    },
  },
];

export interface SessionMcpToolPolicy {
  isWorker: boolean;
  allowedSubagentTools: readonly string[] | null;
  computerUseEnabled: boolean;
  hasSshHosts: boolean;
  /**
   * Whether Plan-and-Execute handoff tools (`orchestrator_exit_plan` / `orchestrator_enter_plan`)
   * should be exposed. Defaults to true when omitted for backward compatibility; desktop sessions
   * running regular single models set this to false to avoid ~400 tokens of unused tool schema.
   */
  orchestratorHandoffEnabled?: boolean;
  /**
   * Whether Hindsight long-term memory tools (`memory_recall` / `memory_retain` / `memory_reflect`)
   * should be exposed for this session. Only enabled when global + bot/project + session switches allow it.
   */
  longTermMemoryEnabled?: boolean;
  /** Whether the active Bot has mounted local knowledge paths for `bot_knowledge_search`. */
  botKnowledgeEnabled?: boolean;
  /** Whether multiple Bots are configured so `list_available_bots` / `ask_bot` can be exposed. */
  botDelegationEnabled?: boolean;
}

export const MCP_TOOL_SEARCH_NAME = "tool_search";
export const MCP_TOOL_CALL_NAME = "tool_call";

const VISUAL_RENDER_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: VISUAL_RENDER_TOOL_NAME,
    description: [
      "Render a self-contained interactive HTML/CSS/SVG visual card inline directly above your reply across Desktop, Mobile, and LAN WebUI.",
      "Use this proactively for multi-dimensional comparisons, capability/score matrices, trend charts, KPI dashboards, architecture/flow overviews, or visual prototypes. Keep your prose focused on key takeaways—do NOT repeat every table cell or chart value in text.",
      VISUAL_RENDER_LAYOUT_GUIDE,
      VISUAL_RENDER_THEME_GUIDE,
    ].join("\n\n"),
    inputSchema: {
      type: "object",
      // Do NOT declare `toolSummary` in properties/required: `agy acp` 1.5.x automatically
      // injects `toolSummary` into every MCP tool's properties and appends it to `required`.
      // Declaring it here produces duplicate `required` items and fails JSON Schema 2020-12 validation.
      required: ["title"],
      properties: {
        title: {
          type: "string",
          description: "Short display title for the visual card (1-120 characters).",
        },
        html: {
          type: "string",
          description:
            "Self-contained HTML/CSS/SVG markup to render inline (provide either `html` or `path`).",
        },
        path: {
          type: "string",
          description:
            "Absolute path to a local `.html`/`.htm` file inside the session workspace or temp directory (alternative to `html`).",
        },
        height: {
          type: "number",
          description: `Suggested initial iframe height in pixels (${VISUAL_RENDER_MIN_HEIGHT}-${VISUAL_RENDER_MAX_HEIGHT}, default ${VISUAL_RENDER_DEFAULT_HEIGHT}); auto-resizes to fit content.`,
        },
      },
      additionalProperties: false,
    },
  },
];

export const ORCHESTRATOR_EXIT_PLAN_TOOL_NAME = "orchestrator_exit_plan";
export const ORCHESTRATOR_ENTER_PLAN_TOOL_NAME = "orchestrator_enter_plan";

const ORCHESTRATOR_HANDOFF_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
    description:
      "Hand off from the read-only Planner phase to the Executor model inside [PLAN-EXECUTE PROTOCOL]. Call this ONLY when you are ready with a concrete implementation plan (files, symbols, exact steps, verification commands, and Re-plan if conditions). Do not call other tools afterwards in this phase.",
    inputSchema: {
      type: "object",
      required: ["plan"],
      properties: {
        plan: {
          type: "string",
          description:
            "Complete step-by-step execution plan for the Executor model (target files, symbols, concrete edits, verification commands, edge cases, and a short 'Re-plan if:' section).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
    description:
      "Hand control back to the Planner model inside [PLAN-EXECUTE PROTOCOL] when an execution step or check fails twice, codebase assumptions differ from the plan, an unmade design choice arises, or [plan review due] triggers.",
    inputSchema: {
      type: "object",
      required: ["reason"],
      properties: {
        reason: {
          type: "string",
          description:
            "Concise handback report: completed steps, verification outputs, repeated errors or mismatched assumptions, and remaining steps.",
        },
      },
      additionalProperties: false,
    },
  },
];

export const MEMORY_RECALL_TOOL_NAME = "memory_recall";
export const MEMORY_RETAIN_TOOL_NAME = "memory_retain";
export const MEMORY_REFLECT_TOOL_NAME = "memory_reflect";
export const BOT_KNOWLEDGE_SEARCH_TOOL_NAME = "bot_knowledge_search";
export const LIST_AVAILABLE_BOTS_TOOL_NAME = "list_available_bots";
export const ASK_BOT_TOOL_NAME = "ask_bot";

const BOT_KNOWLEDGE_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: BOT_KNOWLEDGE_SEARCH_TOOL_NAME,
    description:
      "Search the active Bot's mounted local knowledge base (Markdown, PDF, TXT, CSV, JSON, HTML files) for relevant reference excerpts. Use when you need exact clauses, policies, specs, or notes from mounted documents.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description: "Search keywords or natural-language question for the local knowledge base.",
        },
        limit: {
          type: "number",
          description: "Optional maximum number of excerpts to return (1-8, default 4).",
        },
      },
      additionalProperties: false,
    },
  },
];

const BOT_DELEGATION_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: LIST_AVAILABLE_BOTS_TOOL_NAME,
    description:
      "List other configured specialist Bots available for autonomous consultation via `ask_bot` (names, IDs, descriptions, permission boundaries, and whether they have a knowledge base).",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: ASK_BOT_TOOL_NAME,
    description:
      "Autonomously consult another specialist Bot in an isolated session (inheriting its persona, memory bank, mounted knowledge base, and strict permission ceiling) and return its expert answer.",
    inputSchema: {
      type: "object",
      required: ["botId", "question"],
      properties: {
        botId: {
          type: "string",
          description: "Target specialist Bot ID or exact name (from `list_available_bots`).",
        },
        question: {
          type: "string",
          description: "Focused question or review request for the specialist Bot.",
        },
        context: {
          type: "string",
          description: "Optional concise background snippet for the specialist Bot.",
        },
      },
      additionalProperties: false,
    },
  },
];

const LONG_TERM_MEMORY_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: MEMORY_RECALL_TOOL_NAME,
    description:
      "Search long-term memory (Hindsight) bound to the current Bot or Project memory bank using semantic, keyword, graph, and temporal retrieval. Use when you need historical facts, prior decisions, or user preferences beyond the current conversation window.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description: "Natural-language query describing the past facts or preferences to recall.",
        },
        maxTokens: {
          type: "number",
          description: "Optional token budget for returned memories (256-4096).",
        },
        budget: {
          type: "string",
          enum: ["low", "mid", "high"],
          description: "Retrieval thoroughness level (default: configured bank budget).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: MEMORY_RETAIN_TOOL_NAME,
    description:
      "Explicitly store a durable fact, user preference, architectural decision, or lesson learned into the current Bot or Project long-term memory bank (Hindsight). Never store secrets, API keys, or temporary debugging noise.",
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        content: {
          type: "string",
          description:
            "Concise, self-contained factual statement to remember across future sessions.",
        },
        context: {
          type: "string",
          description: "Optional short context label explaining why or where this fact applies.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional tags (e.g. ['preference', 'architecture', 'decision']).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: MEMORY_REFLECT_TOOL_NAME,
    description:
      "Ask the Hindsight long-term memory engine to run agentic synthesis over accumulated observations and mental models for the current Bot or Project bank. Best for high-level questions like 'what are our current architectural constraints?' or 'summarize the user's preferences'.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description: "Synthesis or reasoning question grounded in long-term memory.",
        },
        budget: {
          type: "string",
          enum: ["low", "mid", "high"],
          description: "Reflection reasoning budget (default: configured bank budget).",
        },
      },
      additionalProperties: false,
    },
  },
];

const CORE_MCP_TOOL_NAMES = new Set<string>([
  "delegate_task",
  "browser_open",
  VISUAL_RENDER_TOOL_NAME,
  ORCHESTRATOR_EXIT_PLAN_TOOL_NAME,
  ORCHESTRATOR_ENTER_PLAN_TOOL_NAME,
  MEMORY_RECALL_TOOL_NAME,
  MEMORY_RETAIN_TOOL_NAME,
  MEMORY_REFLECT_TOOL_NAME,
]);

const DEFERRED_PROXY_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: MCP_TOOL_SEARCH_NAME,
    description:
      "Search additional AGY Desktop built-in tools (browser inspect/interact, task/session orchestration, Computer Use, Remote SSH) by keyword to view schemas before calling via tool_call. Omit query to list all deferred tools.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Optional keywords (e.g. 'browser snapshot', 'session_list', 'task_status', 'ssh', 'computer'). Omit to list all.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: MCP_TOOL_CALL_NAME,
    description:
      "Invoke a deferred AGY Desktop built-in tool discovered via tool_search (e.g. browser_snapshot, browser_click, session_list, session_read, task_status, ssh_exec, computer_screenshot).",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Exact deferred tool name returned by tool_search.",
        },
        arguments: {
          type: "object",
          description: "JSON arguments object matching the target tool's inputSchema.",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
];

/**
 * Computes which built-in MCP tool groups should be exposed to a given desktop session.
 * Trimming irrelevant tool schemas (e.g. omitting 12 browser + 9 orchestration + 5 computer + 4 SSH
 * tools from read-only subagents, or omitting Computer Use / SSH when unconfigured) reduces prompt
 * token bloat and speeds up TTFT on every model turn.
 *
 * When `deferSecondaryTools` is enabled (T3 Code `deferMcpTools: "proxy"` pattern), low-frequency
 * tools are folded behind `tool_search` + `tool_call`, cutting per-turn tool schema size by ~65-70%
 * while keeping every authorized tool callable on demand.
 */
function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = canonicalizeJsonValue(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Sorts MCP tool definitions by name and recursively sorts JSON Schema keys so serialized
 * tool-list prefixes stay byte-identical across sessions to maximize LLM KV / prompt cache hits.
 */
export function canonicalizeMcpTools(tools: readonly McpToolDefinition[]): McpToolDefinition[] {
  return [...tools]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: canonicalizeJsonValue(tool.inputSchema) as Record<string, unknown>,
    }));
}

export function selectMcpToolsForSession(input: {
  hasSessionOrchestration: boolean;
  hasComputerUse: boolean;
  hasRemoteSsh: boolean;
  hasVisualRender?: boolean;
  hasOrchestratorHandoff?: boolean;
  hasLongTermMemory?: boolean;
  hasBotKnowledge?: boolean;
  hasBotDelegation?: boolean;
  hasSwarmBoard?: boolean;
  hasA2aRemote?: boolean;
  policy: SessionMcpToolPolicy | null;
  deferSecondaryTools?: boolean;
}): {
  includeBrowser: boolean;
  includeOrchestration: boolean;
  includeComputerUse: boolean;
  includeRemoteSsh: boolean;
  includeVisualRender: boolean;
  includeOrchestratorHandoff: boolean;
  includeLongTermMemory: boolean;
  includeBotKnowledge: boolean;
  includeBotDelegation: boolean;
  includeSwarmBoard: boolean;
  includeA2aRemote: boolean;
  tools: McpToolDefinition[];
  deferredTools: McpToolDefinition[];
  allTools: McpToolDefinition[];
} {
  const {
    hasSessionOrchestration,
    hasComputerUse,
    hasRemoteSsh,
    hasVisualRender,
    hasOrchestratorHandoff,
    hasLongTermMemory,
    hasBotKnowledge,
    hasBotDelegation,
    hasSwarmBoard,
    hasA2aRemote,
    policy,
    deferSecondaryTools,
  } = input;
  const allowSet =
    policy?.allowedSubagentTools && policy.allowedSubagentTools.length > 0
      ? new Set(policy.allowedSubagentTools.map((t) => t.trim().toLowerCase()))
      : null;

  const includeBrowser =
    !policy?.isWorker || !allowSet || allowSet.has("browserpreview") || allowSet.has("mcp");

  const includeVisualRender =
    Boolean(hasVisualRender) &&
    (!policy?.isWorker ||
      !allowSet ||
      allowSet.has("browserpreview") ||
      allowSet.has("mcp") ||
      allowSet.has(VISUAL_RENDER_TOOL_NAME));

  const includeOrchestration = hasSessionOrchestration && !policy?.isWorker;
  const includeOrchestratorHandoff =
    Boolean(hasOrchestratorHandoff) &&
    !policy?.isWorker &&
    policy?.orchestratorHandoffEnabled !== false;

  const includeComputerUse =
    hasComputerUse && (policy ? policy.computerUseEnabled && !policy.isWorker : true);

  const includeRemoteSsh =
    hasRemoteSsh &&
    (policy
      ? policy.hasSshHosts &&
        (!policy.isWorker || !allowSet || allowSet.has("bash") || allowSet.has("mcp"))
      : true);

  const includeLongTermMemory =
    Boolean(hasLongTermMemory) && Boolean(policy?.longTermMemoryEnabled) && !policy?.isWorker;
  const includeBotKnowledge =
    Boolean(hasBotKnowledge) && Boolean(policy?.botKnowledgeEnabled) && !policy?.isWorker;
  const includeBotDelegation =
    Boolean(hasBotDelegation) && Boolean(policy?.botDelegationEnabled) && !policy?.isWorker;
  const includeSwarmBoard = Boolean(hasSwarmBoard);
  const includeA2aRemote = Boolean(hasA2aRemote) && !policy?.isWorker;

  const allTools: McpToolDefinition[] = [
    ...(includeBrowser ? BROWSER_MCP_TOOLS : []),
    ...(includeVisualRender ? VISUAL_RENDER_MCP_TOOLS : []),
    ...(includeOrchestration ? SESSION_ORCHESTRATION_MCP_TOOLS : []),
    ...(includeOrchestratorHandoff ? ORCHESTRATOR_HANDOFF_MCP_TOOLS : []),
    ...(includeComputerUse ? COMPUTER_USE_MCP_TOOLS : []),
    ...(includeRemoteSsh ? REMOTE_SSH_MCP_TOOLS : []),
    ...(includeLongTermMemory ? LONG_TERM_MEMORY_MCP_TOOLS : []),
    ...(includeBotKnowledge ? BOT_KNOWLEDGE_MCP_TOOLS : []),
    ...(includeBotDelegation ? BOT_DELEGATION_MCP_TOOLS : []),
    ...(includeSwarmBoard ? SWARM_BOARD_MCP_TOOLS : []),
    ...(includeA2aRemote ? A2A_REMOTE_MCP_TOOLS : []),
  ];

  if (!deferSecondaryTools) {
    const canonicalAll = canonicalizeMcpTools(allTools);
    return {
      includeBrowser,
      includeOrchestration,
      includeComputerUse,
      includeRemoteSsh,
      includeVisualRender,
      includeOrchestratorHandoff,
      includeLongTermMemory,
      includeBotKnowledge,
      includeBotDelegation,
      includeSwarmBoard,
      includeA2aRemote,
      tools: canonicalAll,
      deferredTools: [],
      allTools: canonicalAll,
    };
  }

  const coreTools: McpToolDefinition[] = [];
  const deferredTools: McpToolDefinition[] = [];
  for (const tool of allTools) {
    if (CORE_MCP_TOOL_NAMES.has(tool.name)) {
      coreTools.push(tool);
    } else {
      deferredTools.push(tool);
    }
  }

  const canonicalDeferred = canonicalizeMcpTools(deferredTools);
  const canonicalAll = canonicalizeMcpTools(allTools);
  const tools = canonicalizeMcpTools(
    canonicalDeferred.length > 0 ? [...coreTools, ...DEFERRED_PROXY_MCP_TOOLS] : [...coreTools],
  );

  return {
    includeBrowser,
    includeOrchestration,
    includeComputerUse,
    includeRemoteSsh,
    includeVisualRender,
    includeOrchestratorHandoff,
    includeLongTermMemory,
    includeBotKnowledge,
    includeBotDelegation,
    includeSwarmBoard,
    includeA2aRemote,
    tools,
    deferredTools: canonicalDeferred,
    allTools: canonicalAll,
  };
}
