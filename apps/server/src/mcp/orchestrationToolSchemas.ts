export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const SESSION_ORCHESTRATION_MCP_TOOLS: McpToolSpec[] = [
  {
    name: "delegate_task",
    description:
      "Proactively delegate focused subtask(s) to specialized child subagent sessions (visible as live cards and an interactive topology graph in chat and in the Workers panel) without waiting for the user to ask, whenever the task matches an enabled subagent in [AVAILABLE SUBAGENTS] (e.g. 'explorer', 'code-reviewer', 'test-runner', 'ui-designer', 'debugger', 'fixer', or custom subagents) or when 2+ independent subtasks can run in parallel. IMPORTANT FOR PARALLELISM: When delegating 2 or more independent subtasks, ALWAYS pass them together in ONE call using the `tasks: [...]` array so all child subagents launch simultaneously in true parallel (multiple separate delegate_task tool calls are executed serially by the upstream ACP runner). For a single subtask, pass `task` directly. No parent history is copied; pass self-contained briefs. Defaults to mode='wait': blocks until all delegated children complete and returns their full results together. Pass mode='async' only when the user explicitly requests background fire-and-forget execution. Set isolation='worktree' for an isolated Git branch/checkout.",
    inputSchema: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          description:
            "PREFERRED FOR 2+ PARALLEL SUBTASKS (up to 12): Launch multiple child subagents concurrently in a single call and wait for all of them together. Each item has its own task/subagent/title/role and inherits top-level mode/timeoutMs/permissionMode/isolation unless overridden.",
          items: {
            type: "object",
            required: ["task"],
            properties: {
              subagent: {
                type: "string",
                description:
                  "Enabled subagent slug from [AVAILABLE SUBAGENTS] (e.g. 'explorer', 'code-reviewer', 'test-runner', 'ui-designer', 'debugger', 'fixer', or custom slug).",
              },
              task: {
                type: "string",
                description: "Self-contained instructions for this child session.",
              },
              title: {
                type: "string",
                description: "Short, descriptive display name for this child session.",
              },
              role: {
                type: "string",
                description: "Short distinct role tag for this child session.",
              },
              modelId: {
                type: "string",
                description: "Optional model ID override for this child session.",
              },
              backendId: {
                type: "string",
                description:
                  "Optional ACP backend ID override (e.g. 'codex', 'claude-code', 'antigravity', 'gemini-cli', 'opencode', 'copilot', 'cursor', 'kiro') to run this child subagent on a different coding agent backend.",
              },
              permissionMode: {
                type: "string",
                enum: ["ask", "accept-edits", "auto", "full-access"],
                description:
                  "Optional permission mode (cannot exceed the caller session's permission mode).",
              },
              isolation: {
                type: "string",
                enum: ["auto", "shared", "worktree"],
                description:
                  "'auto' (default) runs in-place for read-only/sole writers and auto-upgrades to an isolated Git worktree with fast dep cloning on concurrent writes; 'shared' uses parent workspace; 'worktree' forces an isolated Git worktree.",
              },
              priority: {
                type: "string",
                enum: ["urgent", "high", "medium", "low"],
                description:
                  "Scheduling & file-conflict priority ('urgent' > 'high' > 'medium' > 'low'). Defaults to 'medium'.",
              },
              difficulty: {
                type: "string",
                enum: ["fast", "balanced", "deep"],
                description:
                  "Optional task difficulty tier for automatic model routing when modelId is omitted.",
              },
              freshSession: {
                type: "boolean",
                description:
                  "Set true to bypass the 60-minute warm worker reuse pool and force a brand-new child session.",
              },
            },
            additionalProperties: false,
          },
        },
        subagent: {
          type: "string",
          description:
            "Recommended (single-task mode): enabled subagent slug from [AVAILABLE SUBAGENTS] (e.g. 'explorer', 'code-reviewer', 'test-runner', 'ui-designer', 'debugger', 'fixer', or custom slug). Always set this to the best-matching specialist so its system prompt, configured model, and tool allowlist apply automatically.",
        },
        task: {
          type: "string",
          description:
            "Self-contained instructions for a single child session (omit when using `tasks` array for parallel fan-out).",
        },
        title: {
          type: "string",
          description:
            "Short, descriptive display name for this child session (shown in the Workers panel), e.g. '前端目录结构分析' or 'Rust 后端模块梳理'. Always provide a distinct, meaningful title.",
        },
        role: {
          type: "string",
          description:
            "Short role tag matching the specific focus, e.g. '前端分析', '后端审计', '测试验证', 'frontend', 'backend'. Avoid repeating a generic role like 'research' for different workers.",
        },
        modelId: {
          type: "string",
          description: "Optional model ID override for the child session.",
        },
        backendId: {
          type: "string",
          description:
            "Optional ACP backend ID override (e.g. 'codex', 'claude-code', 'antigravity', 'gemini-cli', 'opencode', 'copilot', 'cursor', 'kiro') to run this child subagent on a different coding agent backend.",
        },
        permissionMode: {
          type: "string",
          enum: ["ask", "accept-edits", "auto", "full-access"],
          description:
            "Optional permission mode (cannot exceed the caller session's permission mode).",
        },
        isolation: {
          type: "string",
          enum: ["auto", "shared", "worktree"],
          description:
            "'auto' (default) runs in-place for read-only/sole writers and auto-upgrades to an isolated Git worktree with fast dep cloning on concurrent writes; 'shared' uses parent workspace; 'worktree' forces an isolated Git worktree.",
        },
        priority: {
          type: "string",
          enum: ["urgent", "high", "medium", "low"],
          description:
            "Scheduling & file-conflict priority ('urgent' > 'high' > 'medium' > 'low'). Defaults to 'medium'.",
        },
        difficulty: {
          type: "string",
          enum: ["fast", "balanced", "deep"],
          description:
            "Optional task difficulty tier for automatic model routing when modelId is omitted.",
        },
        freshSession: {
          type: "boolean",
          description:
            "Set true to bypass the 60-minute warm worker reuse pool and force a brand-new child session.",
        },
        background: {
          type: "boolean",
          description:
            "Background clone mode: returns immediately while running asynchronously in the background and automatically delivers results back to the parent session on completion.",
        },
        mode: {
          type: "string",
          enum: ["wait", "async"],
          description:
            "Default 'wait' (blocks until all child subagent(s) finish and returns their results before the parent continues). Use 'async' only for explicit background fire-and-forget tasks.",
        },
        timeoutMs: {
          type: "number",
          description:
            "For mode='wait' only (500..170000 ms, default 150000 = 2.5 min, safely below upstream 3m MCP deadline). If waitTimedOut=true, call session_wait to keep waiting until completion.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "task_status",
    description:
      "Inspect a delegated task by taskId (or childSessionId). Avoid polling running async tasks — completion automatically wakes the parent session. Reading a finished task marks its result delivered.",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "taskId returned by delegate_task." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "task_cancel",
    description: "Stop a running delegated child task by taskId.",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "taskId returned by delegate_task." },
        reason: { type: "string", description: "Optional cancellation reason." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_list",
    description:
      "List desktop sessions newest-first (current project by default, or allProjects=true). Returns sessionId, title, running/idle state, mode, permissionMode, and worker metadata.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Optional projectId filter." },
        allProjects: {
          type: "boolean",
          description: "Set true to list sessions across all projects.",
        },
        includeWorkers: {
          type: "boolean",
          description: "Include child worker sessions (default true).",
        },
        includeArchived: {
          type: "boolean",
          description: "Include archived sessions (default false).",
        },
        limit: { type: "number", description: "Max sessions to return (default 20, max 100)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_read",
    description:
      "Read recent conversation messages from any desktop session by sessionId (bounded for context safety).",
    inputSchema: {
      type: "object",
      required: ["sessionId"],
      properties: {
        sessionId: { type: "string", description: "Target desktop session ID." },
        limit: {
          type: "number",
          description: "Max messages to return from the end (default 12, max 50).",
        },
        maxCharsPerMessage: {
          type: "number",
          description: "Max characters per message (default 2000, max 12000).",
        },
        includeTools: {
          type: "boolean",
          description:
            "Include tool_call summaries in addition to user/assistant text (default false).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_send",
    description:
      "Send a prompt/instruction to one or multiple existing desktop sessions in parallel (pass `sessionId` for a single target or `sessionIds` to broadcast to up to 12 targets at once). Target sessions cannot run with broader permissions or write mode than the caller. mode='auto' (default) starts an idle session, steers a running one if supported, or queues; 'queue' enqueues a new turn; 'steer' sends mid-turn guidance; 'restart' cancels the active turn and starts fresh.",
    inputSchema: {
      type: "object",
      required: ["message"],
      properties: {
        sessionId: { type: "string", description: "Single target desktop session ID." },
        sessionIds: {
          type: "array",
          items: { type: "string" },
          description:
            "Multiple target desktop session IDs to broadcast the same message concurrently.",
        },
        message: {
          type: "string",
          description: "Instruction or prompt to send to the target session(s).",
        },
        mode: {
          type: "string",
          enum: ["auto", "queue", "steer", "restart"],
          description: "Dispatch behavior (default 'auto').",
        },
        notifyWhenIdle: {
          type: "boolean",
          description:
            "Claude Code Agent Teams `notify_when_idle`: automatically push a completion receipt back to this calling session once the target session finishes its turn (zero polling).",
        },
        notifyMode: {
          type: "string",
          enum: ["all", "each"],
          description:
            "When broadcasting to multiple `sessionIds` with `notifyWhenIdle=true`: 'all' (default for multi-target) coalesces all peers in this broadcast into a single Fan-In wakeup once all finish; 'each' pushes an individual notification per peer.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_wait",
    description:
      "Wait for one or more target sessions to finish their current running turn (up to 170s per call). Pass sessionIds=[...] to wait for multiple parallel subagents in one call. Idle sessions return immediately along with their latest assistant reply, and settled delegated child tasks are marked delivered so they will not trigger duplicate wake-ups.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "Single target session ID to wait for." },
        sessionIds: {
          type: "array",
          items: { type: "string" },
          description: "Multiple target session IDs to wait for concurrently in a single call.",
        },
        timeoutMs: {
          type: "number",
          description: "Wait timeout in milliseconds (500..170000, default 30000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_launch",
    description:
      "Create a new top-level desktop session in the sidebar (optionally with its own Git worktree) and optionally start it immediately with an initial message.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Title for the new session." },
        message: { type: "string", description: "Optional first prompt to send immediately." },
        projectId: {
          type: "string",
          description: "Optional projectId (defaults to caller's project).",
        },
        modelId: { type: "string", description: "Optional model ID." },
        permissionMode: {
          type: "string",
          enum: ["ask", "accept-edits", "auto", "full-access"],
          description: "Optional permission mode (cannot exceed caller's permission mode).",
        },
        mode: {
          type: "string",
          enum: ["agent", "plan", "goal"],
          description: "Optional session mode (cannot exceed caller's write mode).",
        },
        worktree: {
          type: "boolean",
          description: "Set true to create an isolated Git worktree for the new session.",
        },
        baseBranch: {
          type: "string",
          description: "Optional base branch when worktree=true.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_interrupt",
    description: "Interrupt/cancel a running turn in another desktop session.",
    inputSchema: {
      type: "object",
      required: ["sessionId"],
      properties: {
        sessionId: { type: "string", description: "Target desktop session ID to interrupt." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_task_create",
    description:
      "Create a shared task on the project's Agent Teams board so parallel peer sessions can discover, self-claim, and coordinate work without duplicate effort.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", description: "Concise task title." },
        description: {
          type: "string",
          description: "Detailed scope, acceptance criteria, or notes.",
        },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional relative file/folder paths owned by this task.",
        },
        blockedBy: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional prerequisite task IDs (DAG dependencies). While any prerequisite is not completed, this task stays `blocked` and automatically unlocks to `open` once all prerequisites finish.",
        },
        claimForSelf: {
          type: "boolean",
          description: "Set true to immediately claim the task for the calling session.",
        },
        goalSummary: {
          type: "string",
          description:
            "Top-level mission / Goal Ancestry summary inherited by the assigned Bot to prevent drift.",
        },
        parentGoalId: {
          type: "string",
          description: "Optional parent goal/ticket ID forming a traceable Goal Ancestry chain.",
        },
        assigneeBotId: {
          type: "string",
          description: "Optional Bot ID responsible for executing this ticket.",
        },
        autoWakeOnAssign: {
          type: "boolean",
          description:
            "Automatically wake `assigneeBotId` when the ticket is ready (defaults to true when an assignee is set).",
        },
        verificationCommand: {
          type: "string",
          description:
            "Optional deterministic verification gate command (e.g. 'pnpm typecheck' or 'cargo test') that MUST exit 0 before this ticket can be closed as `completed`.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_task_list",
    description:
      "Inspect the project's Shared Team Task Board, active cooperative file ownership claims, and pending `notify_when_idle` peer subscriptions.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["open", "in_progress", "completed", "blocked"],
          description: "Optional task status filter.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_task_claim",
    description:
      "Atomically self-claim an open task from the shared team board for the calling session (and claim its declared files to prevent parallel edit collisions).",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "Task ID from `team_task_list`." },
        force: {
          type: "boolean",
          description: "Optional override if reassigning from another session.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_task_update",
    description:
      "Update a shared team task's status (`open`, `in_progress`, `completed`, `blocked`) and progress notes. Completing a task automatically releases its claimed files.",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "Task ID to update." },
        status: {
          type: "string",
          enum: ["open", "in_progress", "completed", "blocked"],
        },
        notes: {
          type: "string",
          description: "Progress summary, handoff note, or blocker reason.",
        },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional updated list of owned files.",
        },
        blockedBy: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional updated list of prerequisite task IDs (validated against circular dependencies).",
        },
        goalSummary: {
          type: "string",
          description: "Updated Goal Ancestry summary inherited by the assigned Bot.",
        },
        parentGoalId: {
          type: "string",
          description: "Updated parent goal/ticket ID (empty string clears the link).",
        },
        assigneeBotId: {
          type: "string",
          description:
            "Reassign the ticket to another Bot (empty string clears the assignee). An open, unblocked ticket wakes the new assignee automatically.",
        },
        autoWakeOnAssign: {
          type: "boolean",
          description: "Toggle autonomous wake-up for the assignee.",
        },
        verificationCommand: {
          type: "string",
          description:
            "Optional updated deterministic verification command required to exit 0 before closing.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "workspace_repo_map",
    description:
      "Generate a high-signal structural Repository Map (exported symbol signatures ranked by Personalized PageRank over cross-file imports) for the current project within a compact token budget.",
    inputSchema: {
      type: "object",
      properties: {
        focusFiles: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional relative file paths to bias Personalized PageRank toward immediate dependencies.",
        },
        maxTokens: {
          type: "number",
          description: "Token budget for the structural map (default 1200, range 200..8000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_claim_files",
    description:
      "Declare cooperative file/directory ownership locks for the calling session before editing in parallel multi-session workflows. Detects exact and parent/child path overlaps with other active sessions.",
    inputSchema: {
      type: "object",
      required: ["files"],
      properties: {
        files: {
          type: "array",
          items: { type: "string" },
          description: "Relative file or directory paths to claim (e.g. ['src/api/auth.ts']).",
        },
        reason: { type: "string", description: "Short note explaining what edits you are making." },
        ttlMinutes: {
          type: "number",
          description: "Optional lock TTL in minutes (default 30, range 1..240).",
        },
        force: {
          type: "boolean",
          description: "Set true only when explicitly taking over a stale lock.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "team_release_files",
    description:
      "Release specific file ownership locks (or all locks held by the calling session when `files` is omitted) after finishing edits.",
    inputSchema: {
      type: "object",
      properties: {
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional subset of paths to release; omit to release all own claims.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "fleet_status",
    description:
      "Inspect the global Fleet scheduling pool, OS memory/CPU pressure, active/queued/frozen agents, reusable warm workers, and recent file-conflict resolutions. Use this to self-regulate concurrency under heavy load.",
    inputSchema: {
      type: "object",
      properties: {
        includeExternalProcesses: {
          type: "boolean",
          description:
            "Include unmanaged external CLI processes running on the host (default false).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "fleet_pause_agent",
    description:
      "Losslessly suspend a background worker session's OS process tree (SIGSTOP / NtSuspendProcess) to relieve CPU or memory pressure without losing its in-flight state.",
    inputSchema: {
      type: "object",
      required: ["sessionId"],
      properties: {
        sessionId: {
          type: "string",
          description: "Target background worker sessionId to suspend.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "fleet_resume_agent",
    description: "Resume a previously suspended/frozen agent session's OS process tree.",
    inputSchema: {
      type: "object",
      required: ["sessionId"],
      properties: {
        sessionId: {
          type: "string",
          description: "Target suspended sessionId to thaw and resume.",
        },
      },
      additionalProperties: false,
    },
  },
];
