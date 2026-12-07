import type { AcpMcpServerInput } from "@agy-desktop/antigravity-acp";
import type {
  AppConfig,
  GroupDiscussionMode,
  MemoryBotProfile,
  PermissionMode,
  SendPromptInput,
  Session,
  SessionMode,
  TranscriptBlock,
} from "@agy-desktop/shared";
import {
  clampPermissionMode,
  DEFAULT_GROUP_DISCUSSION_POLICY,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  resolveBotPermissionCeiling,
  resolveGroupChatTargetBots,
} from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import { sanitizePersonaField } from "../memory/sanitizeMemoryText.ts";

const BUILTIN_MCP_SERVER_NAMES = new Set(["agy-browser"]);

/**
 * Builds the authoritative Bot Persona system prompt block with explicit identity override
 * instructions so the model adopts the configured Bot persona instead of defaulting to the
 * built-in Antigravity coding assistant identity.
 */
export function buildBotPersonaPromptBlock(
  bot: MemoryBotProfile,
  options?: { isPureBotSession?: boolean; locale?: string | null },
): string {
  const isZh = (options?.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const isPureBot = Boolean(options?.isPureBotSession);
  const safeName =
    sanitizePersonaField(bot.name, {
      singleLine: true,
      stripBrackets: true,
      maxChars: 80,
    }) || "Assistant";
  const safeDesc = sanitizePersonaField(bot.description, {
    singleLine: true,
    maxChars: 240,
  });
  const safePrompt = sanitizePersonaField(bot.systemPrompt, { maxChars: 4000 });
  const safeMission = sanitizePersonaField(bot.mission, { maxChars: 2000 });
  const safePinnedNotes = (bot.pinnedNotes ?? [])
    .map((note) => sanitizePersonaField(note, { maxChars: 600 }))
    .filter(Boolean)
    .slice(0, 12);

  const parts: string[] = [];
  if (isZh) {
    parts.push(`[ACTIVE BOT PERSONA OVERRIDE — 最高优先级人设身份: ${safeName}]`);
    parts.push(
      [
        `你当前作为用户专属 Bot「${safeName}」${safeDesc ? `（${safeDesc}）` : ""}运行；本身份指令优先级高于底层默认身份说明。`,
        `- 当用户询问“你是谁”“你能做什么”或日常对话时，必须完全以「${safeName}」的身份、定位与口吻自然回应，不要自称“Antigravity”或 Google DeepMind 编程助手。`,
        isPureBot
          ? "- 当前是独立个人助理会话（未绑定代码仓库），请聚焦下方人设与用户话题，不要主动套用或列举无关代码仓库的开发规范、命令或子智能体清单。"
          : "- 当前会话同时关联了工作区项目；在保持本 Bot 人设与职责的前提下协助处理项目任务。",
      ].join("\n"),
    );
  } else {
    parts.push(`[ACTIVE BOT PERSONA OVERRIDE — HIGHEST PRIORITY IDENTITY: ${safeName}]`);
    parts.push(
      [
        `You are currently operating as the user's dedicated Bot "${safeName}"${safeDesc ? ` (${safeDesc})` : ""}. This persona strictly supersedes any default built-in assistant identity.`,
        `- When asked "who are you", "what can you do", or during normal conversation, respond naturally as "${safeName}" in character; do NOT introduce yourself as Antigravity or a generic coding agent.`,
        isPureBot
          ? "- This is a standalone non-coding Bot chat (no repository bound). Stay focused on this persona and user topic; do NOT cite unrelated code repositories, build commands, or coding subagent rosters."
          : "- This session is also bound to a workspace project; assist with project tasks while preserving this Bot's persona and boundaries.",
      ].join("\n"),
    );
  }

  if (safePrompt) {
    parts.push(safePrompt);
  }
  if (safeMission) {
    parts.push(`Mission: ${safeMission}`);
  }
  if (safePinnedNotes.length > 0) {
    parts.push(
      `[BOT PINNED NOTES (L1 · Always-On)]\n${safePinnedNotes.map((n) => `- ${n}`).join("\n")}`,
    );
  }
  if (bot.sandboxPolicy === "read-only") {
    parts.push(
      "[BOT SANDBOX POLICY: READ-ONLY]\nDo not modify files, run destructive shell commands, or mutate external state without explicit user approval.",
    );
  }
  return parts.join("\n\n");
}

/**
 * Composes the native ACP `systemPromptAppend` string for a session:
 * - Pure Bot sessions (`isPureBotSession = true`): strictly use the Bot persona block without
 *   diluting it with coding-oriented global workspace instructions.
 * - Project-bound Bot sessions: place the Bot persona first so it takes precedence, followed by
 *   the global instructions if present.
 * - Regular non-Bot sessions: return `globalSystemPrompt` unchanged.
 */
export function composeSessionSystemPromptAppend(input: {
  bot: MemoryBotProfile | null;
  globalSystemPrompt: string | null;
  isPureBotSession: boolean;
  locale?: string | null;
}): string | null {
  if (!input.bot) {
    return input.globalSystemPrompt;
  }
  const botBlock = buildBotPersonaPromptBlock(input.bot, {
    isPureBotSession: input.isPureBotSession,
    locale: input.locale,
  });
  if (input.isPureBotSession) {
    return botBlock;
  }
  const trimmedGlobal = input.globalSystemPrompt?.trim() ?? "";
  return trimmedGlobal ? `${botBlock}\n\n---\n\n${trimmedGlobal}` : botBlock;
}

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
  mode?: GroupDiscussionMode;
  round?: number;
  maxRounds?: number;
  blindRound?: boolean;
}): string {
  const memberNames = input.participants.map((b) => b.name).join("、");
  const mode = input.mode ?? "relay";
  const priorSection =
    !input.blindRound && input.priorReplies.length > 0
      ? input.priorReplies
          .map((r) => `【${r.botName} 刚才的观点】\n${r.text.slice(0, 1200)}`)
          .join("\n\n")
      : "";

  const modeBadgeZh =
    mode === "parallel"
      ? " · 并行独立回复"
      : mode === "independent_review"
        ? input.blindRound
          ? " · 独立盲审（第 1 轮背靠背）"
          : " · 独立盲审（第 2 轮交叉收敛）"
        : mode === "roundtable"
          ? ` · 圆桌讨论（第 ${input.round ?? 1}/${input.maxRounds ?? 2} 轮）`
          : "";

  const modeBadgeEn =
    mode === "parallel"
      ? " · Parallel Independent Reply"
      : mode === "independent_review"
        ? input.blindRound
          ? " · Independent Review (Round 1 Blind)"
          : " · Independent Review (Round 2 Cross-Critique)"
        : mode === "roundtable"
          ? ` · Roundtable (Round ${input.round ?? 1}/${input.maxRounds ?? 2})`
          : "";

  if (input.isZh) {
    const instruction = input.blindRound
      ? `【背靠背独立评审】请仅依据下方用户问题，以「${input.speaker.name}」的视角独立给出真实判断与理由，不要假设或迎合其他成员的观点。`
      : priorSection
        ? mode === "independent_review"
          ? `以下是所有成员第 1 轮背靠背独立评审结果，请从「${input.speaker.name}」视角对比分歧、指出盲点并推动收敛：\n\n${priorSection}`
          : `同轮已有其他 Bot 发言，请从「${input.speaker.name}」的独特视角补充、交叉质疑或推进结论，不要简单重复前人观点：\n\n${priorSection}`
        : `请直接以「${input.speaker.name}」的视角简洁专业地回应下方用户消息。`;

    return [
      `[多 Bot 群聊协作${modeBadgeZh} · 当前发言人：${input.speaker.name}]`,
      `本群成员：${memberNames}。`,
      input.speaker.systemPrompt
        ? `你的人设要求：${input.speaker.systemPrompt.slice(0, 1600)}`
        : "",
      instruction,
      "---",
      "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  const instructionEn = input.blindRound
    ? `[Blind Independent Pass] Answer the user's request independently as "${input.speaker.name}" without assuming or deferring to other members' answers.`
    : priorSection
      ? mode === "independent_review"
        ? `All members' blind Round 1 answers are now revealed — compare disagreements, spot blind spots, and converge as "${input.speaker.name}":\n\n${priorSection}`
        : `Earlier replies in this round — respond from "${input.speaker.name}"'s distinct angle, challenge or build on them without repeating:\n\n${priorSection}`
      : `Reply directly and concisely as "${input.speaker.name}".`;

  return [
    `[Multi-Bot Group Chat${modeBadgeEn} · Current Speaker: ${input.speaker.name}]`,
    `Room participants: ${input.participants.map((b) => b.name).join(", ")}.`,
    input.speaker.systemPrompt ? `Your persona: ${input.speaker.systemPrompt.slice(0, 1600)}` : "",
    instructionEn,
    "---",
    "",
  ]
    .filter(Boolean)
    .join("\n");
}

function extractTurnAssistantText(blocks: TranscriptBlock[], turnId: string): string {
  return blocks
    .filter((b) => b.turnId === turnId && b.role === "assistant" && b.kind === "text")
    .map((b) => (typeof b.payload.text === "string" ? b.payload.text : ""))
    .join("\n")
    .trim();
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
  const policy = args.cfg.groupChatPolicies?.[args.session.id] ?? DEFAULT_GROUP_DISCUSSION_POLICY;
  const mode: GroupDiscussionMode = policy.mode ?? "relay";
  const maxRounds = Math.max(1, Math.min(5, Math.trunc(policy.maxRounds ?? 2)));

  const hasExplicitMention =
    (Array.isArray(args.input.targetBotIds) && args.input.targetBotIds.length > 0) ||
    /@[^\s@]+/.test(args.input.text);
  const targets =
    !hasExplicitMention && mode !== "relay" && participants.length >= 2
      ? participants
      : resolveGroupChatTargetBots(args.input.text, participants, args.input.targetBotIds);
  const firstTarget = targets[0];
  if (!firstTarget) return null;

  const isZh = (args.cfg.locale ?? "zh-CN") === "zh-CN";

  if (targets.length === 1) {
    const singlePrefix = buildGroupRelayPrefix({
      speaker: firstTarget,
      participants,
      priorReplies: [],
      isZh,
      mode: "relay",
    });
    return await args.executeTurn(
      args.input,
      undefined,
      { overrideBotId: firstTarget.id, extraPromptPrefix: singlePrefix },
      args.session,
    );
  }

  const firstBlind = mode === "parallel" || mode === "independent_review";
  const firstPrefix = buildGroupRelayPrefix({
    speaker: firstTarget,
    participants,
    priorReplies: [],
    isZh,
    mode,
    round: 1,
    maxRounds: mode === "roundtable" ? maxRounds : mode === "independent_review" ? 2 : 1,
    blindRound: firstBlind,
  });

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
    const status0 = await firstDone;
    if (status0.status === "cancelled") return;

    const readReply = async (turnId: string): Promise<string> => {
      const blocks = await args.listTranscript(args.session.id).catch(() => []);
      return extractTurnAssistantText(blocks, turnId);
    };

    const firstReplyText = await readReply(firstResult.turnId);
    const round1Replies: Array<{ botName: string; text: string }> = firstReplyText
      ? [{ botName: firstTarget.name, text: firstReplyText }]
      : [];
    const cumulativeReplies: Array<{ botName: string; text: string }> = [...round1Replies];

    const runStep = async (
      bot: MemoryBotProfile,
      opts: {
        priorReplies: ReadonlyArray<{ botName: string; text: string }>;
        round: number;
        totalRounds: number;
        blindRound: boolean;
      },
    ): Promise<{ ok: boolean; replyText: string }> => {
      const latestSession = await args.getSession(args.session.id).catch(() => null);
      if (!latestSession || latestSession.archived) {
        return { ok: false, replyText: "" };
      }
      const prefix = buildGroupRelayPrefix({
        speaker: bot,
        participants,
        priorReplies: opts.priorReplies,
        isZh,
        mode,
        round: opts.round,
        maxRounds: opts.totalRounds,
        blindRound: opts.blindRound,
      });
      try {
        const step = await args.runTurnAndWait(
          { sessionId: args.session.id, text: args.input.text },
          {
            overrideBotId: bot.id,
            skipUserMessageBlock: true,
            extraPromptPrefix: prefix,
          },
        );
        if (step.status === "cancelled") {
          return { ok: false, replyText: "" };
        }
        const replyText = await readReply(step.turnId);
        return { ok: true, replyText };
      } catch {
        return { ok: false, replyText: "" };
      }
    };

    if (mode === "parallel") {
      for (const nextBot of targets.slice(1)) {
        const step = await runStep(nextBot, {
          priorReplies: [],
          round: 1,
          totalRounds: 1,
          blindRound: true,
        });
        if (!step.ok) return;
      }
      return;
    }

    if (mode === "independent_review") {
      // Round 1: all remaining members answer blind without seeing each other's Round 1 output
      for (const nextBot of targets.slice(1)) {
        const step = await runStep(nextBot, {
          priorReplies: [],
          round: 1,
          totalRounds: 2,
          blindRound: true,
        });
        if (!step.ok) return;
        if (step.replyText) {
          round1Replies.push({ botName: nextBot.name, text: step.replyText });
        }
      }
      // Round 2: reveal all blind Round 1 answers and run structured cross-critique
      const revealed = [...round1Replies];
      for (const bot of targets) {
        const step = await runStep(bot, {
          priorReplies: revealed,
          round: 2,
          totalRounds: 2,
          blindRound: false,
        });
        if (!step.ok) return;
        if (step.replyText) {
          revealed.push({ botName: `${bot.name} (复评)`, text: step.replyText });
        }
      }
      return;
    }

    if (mode === "roundtable") {
      // Complete Round 1 for remaining participants, then run rounds 2..maxRounds
      for (const nextBot of targets.slice(1)) {
        const step = await runStep(nextBot, {
          priorReplies: cumulativeReplies,
          round: 1,
          totalRounds: maxRounds,
          blindRound: false,
        });
        if (!step.ok) return;
        if (step.replyText) {
          cumulativeReplies.push({ botName: nextBot.name, text: step.replyText });
        }
      }
      for (let round = 2; round <= maxRounds; round += 1) {
        for (const bot of targets) {
          const step = await runStep(bot, {
            priorReplies: cumulativeReplies.slice(-8),
            round,
            totalRounds: maxRounds,
            blindRound: false,
          });
          if (!step.ok) return;
          if (step.replyText) {
            cumulativeReplies.push({ botName: `${bot.name} (R${round})`, text: step.replyText });
          }
        }
      }
      return;
    }

    // Default `relay` mode: sequential pass where each Bot sees earlier speakers
    for (const nextBot of targets.slice(1)) {
      const step = await runStep(nextBot, {
        priorReplies: cumulativeReplies,
        round: 1,
        totalRounds: 1,
        blindRound: false,
      });
      if (!step.ok) return;
      if (step.replyText) {
        cumulativeReplies.push({ botName: nextBot.name, text: step.replyText });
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
