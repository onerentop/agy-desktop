import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import type {
  AppConfig,
  MemoryBotProfile,
  PermissionMode,
  SendPromptInput,
  Session,
  SessionMode,
  TranscriptBlock,
} from "@agy-desktop/shared";
import {
  clampPermissionMode,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  resolveBotPermissionCeiling,
  resolveGroupChatTargetBots,
} from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";

const BUILTIN_MCP_SERVER_NAMES = new Set(["agy-browser"]);

export function findBotProfileInConfig(
  cfg: AppConfig,
  botId: string | null | undefined,
): MemoryBotProfile | null {
  const target = botId?.trim();
  if (!target) return null;
  const bots = cfg.longTermMemory?.bots ?? [];
  const found = bots.find((b) => b.id === target);
  if (found) return found;
  if (target === DEFAULT_MEMORY_BOT_ID) return DEFAULT_MEMORY_BOT_PROFILE;
  return null;
}

export function resolveParticipantBots(session: Session, cfg: AppConfig): MemoryBotProfile[] {
  const ids = session.participantBotIds ?? [];
  if (ids.length === 0) return [];
  const out: MemoryBotProfile[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const bot = findBotProfileInConfig(cfg, id);
    if (bot && !seen.has(bot.id)) {
      seen.add(bot.id);
      out.push(bot);
    }
  }
  return out;
}

/**
 * Resolve the effective Session view for a turn when a Bot profile is active:
 * - Applies `overrideBotId` (used in multi-Bot group chats).
 * - Inherits Bot-specific `backendId` and `modelId` when the session has not explicitly overridden them.
 */
export function resolveEffectiveBotSession(
  session: Session,
  cfg: AppConfig,
  overrideBotId?: string | null,
): {
  effectiveSession: Session;
  activeBot: MemoryBotProfile | null;
} {
  const resolvedBotId = overrideBotId?.trim() || session.botId?.trim() || null;
  const activeBot = findBotProfileInConfig(cfg, resolvedBotId);
  if (!activeBot) {
    return { effectiveSession: session, activeBot: null };
  }
  const effectiveBackendId =
    overrideBotId && activeBot.backendId
      ? activeBot.backendId
      : (session.backendId ?? activeBot.backendId ?? null);
  const effectiveModelId =
    overrideBotId && activeBot.modelId
      ? activeBot.modelId
      : (session.modelId ?? activeBot.modelId ?? null);
  const effectivePermissionMode = clampPermissionMode(
    session.permissionMode,
    resolveBotPermissionCeiling(activeBot),
  );
  return {
    activeBot,
    effectiveSession: {
      ...session,
      botId: activeBot.id,
      backendId: effectiveBackendId,
      modelId: effectiveModelId,
      permissionMode: effectivePermissionMode,
    },
  };
}

/**
 * Filter user-configured MCP servers against a Bot's optional `enabledMcpServers` allowlist.
 * `null` / `undefined` means unrestricted (follow global defaults).
 * Built-in MCP servers (`agy-browser`) are governed independently by `bot.allowBuiltinMcp`.
 */
export function filterMcpServersForBot(
  userMcpServers: readonly AcpMcpServerInput[],
  bot: MemoryBotProfile | null,
): AcpMcpServerInput[] {
  if (!bot || bot.enabledMcpServers === null || bot.enabledMcpServers === undefined) {
    return [...userMcpServers];
  }
  const allowed = new Set(bot.enabledMcpServers.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const allowBuiltin = bot.allowBuiltinMcp !== false;
  return userMcpServers.filter((srv) => {
    const key = srv.name.trim().toLowerCase();
    if (BUILTIN_MCP_SERVER_NAMES.has(key)) {
      return allowBuiltin;
    }
    return allowed.has(key);
  });
}

/**
 * Filter built-in MCP servers (such as `agy-browser`) according to `bot.allowBuiltinMcp`.
 * Setting `allowBuiltinMcp: false` completely isolates pure advisor/text Bots from browser/SSH/Computer Use tools.
 */
export function filterBuiltInMcpServersForBot(
  builtInServers: readonly AcpMcpServerInput[],
  bot: MemoryBotProfile | null,
): AcpMcpServerInput[] {
  if (bot?.allowBuiltinMcp !== false) {
    return [...builtInServers];
  }
  return builtInServers.filter(
    (srv) => !BUILTIN_MCP_SERVER_NAMES.has(srv.name.trim().toLowerCase()),
  );
}

/**
 * Filter available skills against a Bot's optional `enabledSkills` allowlist.
 * `null` / `undefined` means unrestricted (follow global defaults).
 */
export function filterSkillsForBot<T extends { name: string }>(
  skills: readonly T[],
  bot: MemoryBotProfile | null,
): T[] {
  if (!bot || bot.enabledSkills === null || bot.enabledSkills === undefined) {
    return [...skills];
  }
  const allowed = new Set(bot.enabledSkills.map((s) => s.trim().toLowerCase()).filter(Boolean));
  return skills.filter((skill) => allowed.has(skill.name.trim().toLowerCase()));
}

/**
 * Build a concise multi-Bot group chat context prefix so each Bot stays in character,
 * knows who else is in the room, and reacts constructively to earlier speakers in the same round.
 */
export function buildGroupRelayPrefix(input: {
  speaker: MemoryBotProfile;
  participants: readonly MemoryBotProfile[];
  priorReplies: ReadonlyArray<{ botName: string; text: string }>;
  isZh: boolean;
}): string {
  const memberNames = input.participants.map((b) => b.name).join("、");
  const priorSection =
    input.priorReplies.length > 0
      ? input.priorReplies
          .map((r) => `【${r.botName} 刚才的观点】\n${r.text.slice(0, 1200)}`)
          .join("\n\n")
      : "";

  if (input.isZh) {
    return [
      `[多 Bot 群聊协作 · 当前发言人：${input.speaker.name}]`,
      `本群成员：${memberNames}。`,
      input.speaker.systemPrompt
        ? `你的人设要求：${input.speaker.systemPrompt.slice(0, 1600)}`
        : "",
      priorSection
        ? `同轮已有其他 Bot 发言，请从「${input.speaker.name}」的独特视角补充、交叉质疑或推进结论，不要简单重复前人观点：\n\n${priorSection}`
        : `请直接以「${input.speaker.name}」的视角简洁专业地回应下方用户消息。`,
      "---",
      "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `[Multi-Bot Group Chat · Current Speaker: ${input.speaker.name}]`,
    `Room participants: ${input.participants.map((b) => b.name).join(", ")}.`,
    input.speaker.systemPrompt ? `Your persona: ${input.speaker.systemPrompt.slice(0, 1600)}` : "",
    priorSection
      ? `Earlier replies in this round — respond from "${input.speaker.name}"'s distinct angle, challenge or build on them without repeating:\n\n${priorSection}`
      : `Reply directly and concisely as "${input.speaker.name}".`,
    "---",
    "",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function dispatchMultiBotGroupPrompt(args: {
  input: SendPromptInput;
  session: Session;
  cfg: AppConfig;
  getSession: (id: string) => Promise<Session | null>;
  listTranscript: (sessionId: string) => Promise<TranscriptBlock[]>;
  executeTurn: (
    input: SendPromptInput,
    onComplete?: (res: { status: "completed" | "cancelled" | "error"; error?: string }) => void,
    opts?: {
      overrideBotId?: string | null;
      skipUserMessageBlock?: boolean;
      extraPromptPrefix?: string;
    },
    prefetchedSession?: Session,
  ) => Promise<{ turnId: string }>;
  runTurnAndWait: (
    input: SendPromptInput,
    opts?: {
      overrideBotId?: string | null;
      skipUserMessageBlock?: boolean;
      extraPromptPrefix?: string;
    },
  ) => Promise<{ turnId: string; status: "completed" | "cancelled" | "error"; error?: string }>;
}): Promise<{ turnId: string } | null> {
  const participants = resolveParticipantBots(args.session, args.cfg);
  const targets = resolveGroupChatTargetBots(
    args.input.text,
    participants,
    args.input.targetBotIds,
  );
  const firstTarget = targets[0];
  if (!firstTarget) return null;

  const isZh = (args.cfg.locale ?? "zh-CN") === "zh-CN";
  const firstPrefix = buildGroupRelayPrefix({
    speaker: firstTarget,
    participants,
    priorReplies: [],
    isZh,
  });

  if (targets.length === 1) {
    return await args.executeTurn(
      args.input,
      undefined,
      { overrideBotId: firstTarget.id, extraPromptPrefix: firstPrefix },
      args.session,
    );
  }

  let resolveFirst!: (res: { status: "completed" | "cancelled" | "error" }) => void;
  const firstDone = new Promise<{ status: "completed" | "cancelled" | "error" }>((r) => {
    resolveFirst = r;
  });
  const firstResult = await args.executeTurn(
    args.input,
    (res) => resolveFirst(res),
    { overrideBotId: firstTarget.id, extraPromptPrefix: firstPrefix },
    args.session,
  );

  void (async () => {
    const priorReplies: Array<{ botName: string; text: string }> = [];
    let lastTurnId = firstResult.turnId;
    let lastBot = firstTarget;
    const status0 = await firstDone;
    if (status0.status === "cancelled") return;

    for (const nextBot of targets.slice(1)) {
      const blocks = await args.listTranscript(args.session.id).catch(() => []);
      const replyText = blocks
        .filter((b) => b.turnId === lastTurnId && b.role === "assistant" && b.kind === "text")
        .map((b) => (typeof b.payload.text === "string" ? b.payload.text : ""))
        .join("\n")
        .trim();
      if (replyText) {
        priorReplies.push({ botName: lastBot.name, text: replyText });
      }
      const latestSession = await args.getSession(args.session.id).catch(() => null);
      if (!latestSession || latestSession.archived) return;
      const nextPrefix = buildGroupRelayPrefix({
        speaker: nextBot,
        participants,
        priorReplies,
        isZh,
      });
      try {
        const step = await args.runTurnAndWait(
          { sessionId: args.session.id, text: args.input.text },
          {
            overrideBotId: nextBot.id,
            skipUserMessageBlock: true,
            extraPromptPrefix: nextPrefix,
          },
        );
        lastTurnId = step.turnId;
        lastBot = nextBot;
        if (step.status === "cancelled") return;
      } catch {
        return;
      }
    }
  })();

  return firstResult;
}

/**
 * Provision an isolated Git Worktree session when a Bot has `sandboxPolicy === "worktree"`
 * and the target project is a valid Git repository. Gracefully returns `null` (falling back
 * to a normal session) for non-Git projects or if worktree creation fails.
 */
export async function tryCreateBotWorktreeSession(args: {
  host: Pick<RustHostClient, "call">;
  bot: MemoryBotProfile | null;
  projectId: string | null;
  title?: string;
  mode?: SessionMode;
  permissionMode?: PermissionMode;
  modelId?: string | null;
  thoughtLevel?: string | null;
  backendId?: string | null;
  botId?: string | null;
  participantBotIds?: string[];
  memoryPaused?: boolean;
  onWorktreeCreated?: (info: {
    projectPath: string;
    worktreePath: string;
    branch: string | null;
  }) => void;
}): Promise<Session | null> {
  if (args.bot?.sandboxPolicy !== "worktree" || !args.projectId) {
    return null;
  }
  try {
    const projects = await args.host
      .call("project.list", { includeArchived: true })
      .catch(() => []);
    const proj = projects.find((p) => p.id === args.projectId) ?? null;
    const projectPath = proj?.rootPath?.trim();
    if (!projectPath) return null;

    const probe = await args.host.call("worktree.probe", { projectPath }).catch(() => null);
    if (!probe?.isGitRepo || !probe.canCreate) return null;

    const slug = args.bot.id
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 28);
    const branchName = `bot-${slug || "agent"}-${Date.now().toString(36).slice(-4)}`;

    const wtRes = await args.host.call("worktree.create", {
      projectId: args.projectId,
      projectPath,
      sessionTitle: args.title || args.bot.name,
      branchName,
      ...(args.mode ? { mode: args.mode } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
      ...(args.thoughtLevel !== undefined ? { thoughtLevel: args.thoughtLevel } : {}),
      ...(args.backendId !== undefined ? { backendId: args.backendId } : {}),
    });

    if (wtRes.session.worktreePath) {
      args.onWorktreeCreated?.({
        projectPath,
        worktreePath: wtRes.session.worktreePath,
        branch: wtRes.session.worktreeBranch ?? null,
      });
    }

    const updated = await args.host
      .call("session.update", {
        id: wtRes.session.id,
        botId: args.botId ?? args.bot.id,
        ...(args.participantBotIds ? { participantBotIds: args.participantBotIds } : {}),
        ...(typeof args.memoryPaused === "boolean" ? { memoryPaused: args.memoryPaused } : {}),
      })
      .catch(() => wtRes.session);
    return updated;
  } catch {
    return null;
  }
}
