import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  clampPermissionMode,
  type ImportSourceKind,
  type MemoryBotProfile,
  type PermissionMode,
  resolveBotPermissionCeiling,
  type SessionMode,
} from "@agy-desktop/shared";
import { tryCreateBotWorktreeSession } from "../agentBridge/botTurnHelpers.ts";
import { dialog } from "../hostPlatform.ts";
import {
  buildMultiSessionRepliesDigest,
  buildSessionHandoffContext,
  dispatchBroadcastToSessions,
} from "../sessionContextHandoff.ts";
import {
  formatSessionAsJson,
  formatSessionAsMarkdown,
  sanitizeExportFilename,
} from "../sessionExport.ts";
import { importExternalSessionsToHost, scanLocalExternalSessions } from "../sessionImport.ts";
import { runWorktreeSetup } from "../worktreeSetupService.ts";
import type { IpcHandlerContext } from "./context.ts";

export function registerSessionHandlers(ctx: IpcHandlerContext): void {
  const {
    getWindow,
    host,
    agent,
    teamCoordination,
    diagnosticsLogger,
    thoughtTranslator,
    handleTrusted,
    recordAudit,
    onRefreshTray,
  } = ctx;

  // Context Checkpoints & /compact
  handleTrusted("context:listCheckpoints", (_ev, sessionId: string) =>
    host.call("context.listCheckpoints", { sessionId }),
  );
  handleTrusted("context:compact", (_ev, sessionId: string, options?: { focus?: string }) =>
    agent.compactSession(sessionId, options),
  );

  // Sessions
  // Note: HTTP JSON serialization turns `[undefined, includeArchived]` into `[null, includeArchived]`.
  // Treat both `undefined`, `null`, and empty string as "list all sessions across all projects + temporary".
  handleTrusted("sessions:list", (_ev, projectId?: string | null, includeArchived = false) => {
    const normalizedProjectId = typeof projectId === "string" ? projectId.trim() : "";
    return host.call(
      "session.list",
      normalizedProjectId
        ? { projectId: normalizedProjectId, includeArchived }
        : { includeArchived },
    );
  });
  handleTrusted(
    "sessions:create",
    async (
      _ev,
      input: {
        projectId: string | null;
        title?: string;
        backendId?: string | null;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
        botId?: string | null;
        participantBotIds?: string[];
        memoryPaused?: boolean;
      },
    ) => {
      let resolvedInput = input;
      const primaryBotId = input.botId?.trim() || input.participantBotIds?.[0]?.trim() || null;
      let resolvedBot: MemoryBotProfile | null = null;
      if (primaryBotId) {
        const cfg = await agent.getConfig().catch(() => null);
        resolvedBot = cfg?.longTermMemory?.bots?.find((b) => b.id === primaryBotId) ?? null;
        if (resolvedBot) {
          const ceiling = resolveBotPermissionCeiling(resolvedBot);
          const clampedPerm =
            ceiling && input.permissionMode
              ? clampPermissionMode(input.permissionMode, ceiling)
              : (ceiling ?? input.permissionMode);
          resolvedInput = {
            ...input,
            backendId: input.backendId ?? resolvedBot.backendId ?? undefined,
            modelId: input.modelId ?? resolvedBot.modelId ?? undefined,
            ...(clampedPerm ? { permissionMode: clampedPerm } : {}),
          };
        }
      }

      const worktreeSession = await tryCreateBotWorktreeSession({
        host,
        bot: resolvedBot,
        projectId: resolvedInput.projectId,
        title: resolvedInput.title,
        mode: resolvedInput.mode,
        permissionMode: resolvedInput.permissionMode,
        modelId: resolvedInput.modelId,
        thoughtLevel: resolvedInput.thoughtLevel,
        backendId: resolvedInput.backendId,
        botId: resolvedInput.botId,
        participantBotIds: resolvedInput.participantBotIds,
        memoryPaused: resolvedInput.memoryPaused,
        onWorktreeCreated: ({ projectPath, worktreePath, branch }) => {
          void runWorktreeSetup({
            projectPath,
            worktreePath,
            branch,
            onLog: (level, msg) => diagnosticsLogger?.log("main", level, msg),
          }).catch(() => {});
        },
      });
      const created = worktreeSession ?? (await host.call("session.create", resolvedInput));
      void agent.prewarm().catch(() => {});
      return created;
    },
  );
  handleTrusted(
    "sessions:update",
    async (
      _ev,
      input: {
        id: string;
        title?: string;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
        pinned?: boolean;
        archived?: boolean;
        fastMode?: boolean;
        titleSource?: "auto" | "user";
        customModeId?: string | null;
        botId?: string | null;
        participantBotIds?: string[];
        memoryPaused?: boolean;
      },
    ) => {
      const normalized =
        input.title !== undefined && input.titleSource === undefined
          ? { ...input, titleSource: "user" as const }
          : input;
      const updated = await host.call("session.update", normalized);
      void onRefreshTray();
      return updated;
    },
  );
  handleTrusted(
    "sessions:switchBackend",
    async (_ev, input: { sessionId: string; backendId: string }) => {
      const updated = await agent.switchSessionBackend(input);
      recordAudit(
        "sessions",
        "session.switch_backend",
        `Switched session backend to ${updated.backendId ?? input.backendId}`,
        {
          sessionId: input.sessionId,
          backendId: updated.backendId ?? input.backendId,
        },
        "info",
        input.sessionId,
      );
      void onRefreshTray();
      return updated;
    },
  );
  handleTrusted("sessions:delete", async (_ev, id: string) => {
    await agent.closeSession(id);
    await host.call("session.delete", { id });
    void onRefreshTray();
  });
  handleTrusted("sessions:fork", (_ev, id: string, title?: string) =>
    host.call("session.fork", title ? { id, title } : { id }),
  );
  handleTrusted(
    "sessions:forkAtTurn",
    async (
      _ev,
      input: {
        sessionId: string;
        turnId: string;
        title?: string;
        createWorktree?: boolean;
        snapshotTarget?: "pre_turn" | "post_turn";
      },
    ) => {
      const source = await host.call("session.get", { id: input.sessionId });
      if (!source) {
        throw new Error(`Session not found: ${input.sessionId}`);
      }
      const isPreTurnRewind = input.snapshotTarget === "pre_turn";
      const turns = await host.call("turn.list", { sessionId: input.sessionId });
      const sortedTurns = [...turns].sort((a, b) => a.seq - b.seq);
      const targetIdx = sortedTurns.findIndex((t) => t.id === input.turnId);
      const targetTurn = targetIdx >= 0 ? sortedTurns[targetIdx] : undefined;
      const prevTurn = targetIdx > 0 ? sortedTurns[targetIdx - 1] : undefined;

      let rewoundPrompt: string | null = null;
      if (isPreTurnRewind) {
        const blocks = await host
          .call("transcript.list", { sessionId: input.sessionId })
          .catch(() => []);
        const userBlock = blocks.find(
          (b) => b.turnId === input.turnId && b.role === "user" && b.kind === "text",
        );
        if (userBlock && typeof userBlock.payload.text === "string") {
          rewoundPrompt = userBlock.payload.text;
        }
      }

      let worktreePath: string | null = null;
      let worktreeBranch: string | null = null;
      let worktreeBaseBranch: string | null = null;
      let worktreeApplied = false;
      let restoredTreeOid: string | null = null;
      let warning: string | undefined;

      if (input.createWorktree && source.projectId) {
        const projects = await host.call("project.list", { includeArchived: true });
        const proj = projects.find((p) => p.id === source.projectId);
        const treeOid = isPreTurnRewind
          ? (targetTurn?.preTreeOid ?? prevTurn?.postTreeOid ?? targetTurn?.postTreeOid ?? null)
          : (targetTurn?.postTreeOid ?? targetTurn?.preTreeOid ?? null);

        if (proj && !proj.remoteHostId && proj.rootPath) {
          try {
            const wt = await host.call("worktree.provisionDir", {
              projectPath: proj.rootPath,
              baseBranch: source.worktreeBaseBranch ?? null,
            });
            worktreePath = wt.worktreePath;
            worktreeBranch = wt.branch;
            worktreeBaseBranch = wt.baseBranch;
            if (treeOid) {
              await host.call("review.applyTreeSnapshotToDir", {
                targetDir: wt.worktreePath,
                treeOid,
              });
              worktreeApplied = true;
              restoredTreeOid = treeOid;
            }
            void runWorktreeSetup({
              projectPath: proj.rootPath,
              worktreePath: wt.worktreePath,
              branch: wt.branch,
              onLog: (level, msg) => diagnosticsLogger?.log("main", level, msg),
            }).catch(() => {});
          } catch (err) {
            warning = `已分叉对话上下文，但创建隔离 Worktree 失败：${err instanceof Error ? err.message : String(err)}`;
          }
        } else {
          warning = "当前项目不支持本地 Git Worktree，已仅分叉对话上下文。";
        }
      }

      let forked: import("@agy-desktop/shared").Session;
      if (isPreTurnRewind && !prevTurn) {
        // Rewinding before Turn #1: create a clean sibling session bound to the pre-turn worktree
        const fallbackTitle =
          input.title?.trim() || `${source.title} (Time-Travel #0)`.slice(0, 100);
        const created = await host.call("session.create", {
          projectId: source.projectId,
          title: fallbackTitle,
          mode: source.mode,
          permissionMode: source.permissionMode,
          modelId: source.modelId,
          thoughtLevel: source.thoughtLevel,
          backendId: source.backendId,
          botId: source.botId,
          participantBotIds: source.participantBotIds,
          memoryPaused: source.memoryPaused,
        });
        if (worktreePath) {
          // Bind worktree metadata via forkAtTurn fallback if needed, or return created session;
          // when Turn #1 exists we can forkAtTurn only if prevTurn exists; otherwise session.forkAtTurn isn't needed.
          forked = created;
        } else {
          forked = created;
        }
      } else {
        const cutoffTurnId = isPreTurnRewind && prevTurn ? prevTurn.id : input.turnId;
        forked = await host.call("session.forkAtTurn", {
          sessionId: input.sessionId,
          turnId: cutoffTurnId,
          ...(input.title ? { title: input.title } : {}),
          worktreePath,
          worktreeBranch,
          worktreeBaseBranch,
        });
      }
      void onRefreshTray();
      return {
        session: forked,
        worktreeApplied,
        restoredTreeOid,
        rewoundPrompt,
        ...(warning ? { warning } : {}),
      };
    },
  );
  handleTrusted(
    "sessions:branchAndTruncate",
    (
      _ev,
      input: {
        sessionId: string;
        fromBlockId?: string | null;
        fromTurnId?: string | null;
        branchTitle?: string | null;
      },
    ) => agent.branchAndTruncate(input),
  );
  handleTrusted(
    "sessions:exportSession",
    async (_ev, sessionId: string, format: "markdown" | "json" | "pdf" | "png") => {
      const session = await host.call("session.get", { id: sessionId });
      if (!session) throw new Error(`Session not found: ${sessionId}`);
      const [projects, turns, blocks, planApprovals, contextCheckpoints] = await Promise.all([
        host.call("project.list", { includeArchived: true }),
        host.call("turn.list", { sessionId }),
        host.call("transcript.list", { sessionId }),
        host.call("plan.list", { sessionId }),
        host.call("context.listCheckpoints", { sessionId }),
      ]);
      const project = session.projectId
        ? (projects.find((p) => p.id === session.projectId) ?? null)
        : null;
      const ext =
        format === "markdown" ? "md" : format === "pdf" ? "pdf" : format === "png" ? "png" : "json";
      const defaultFile = sanitizeExportFilename(session.title, ext);
      const win = getWindow();
      const saveOpts = {
        title:
          format === "markdown"
            ? "Export Session as Markdown"
            : format === "pdf"
              ? "Export Session as PDF"
              : format === "png"
                ? "Export Session as Long Image (PNG)"
                : "Export Session as JSON",
        defaultPath: path.join(os.homedir(), defaultFile),
        filters:
          format === "markdown"
            ? [{ name: "Markdown", extensions: ["md"] }]
            : format === "pdf"
              ? [{ name: "PDF Document", extensions: ["pdf"] }]
              : format === "png"
                ? [{ name: "PNG Image", extensions: ["png"] }]
                : [{ name: "JSON", extensions: ["json"] }],
      };
      const dialogRes = win
        ? await dialog.showSaveDialog(win, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (dialogRes.canceled || !dialogRes.filePath) {
        return { ok: false, canceled: true };
      }
      if (format === "pdf" || format === "png") {
        if (!ctx.exportSessionBinary) {
          throw new Error("Binary session export (PDF/PNG) is only available in desktop mode.");
        }
        await ctx.exportSessionBinary(session, blocks, format, dialogRes.filePath);
      } else {
        const bundle = { session, project, turns, blocks, planApprovals, contextCheckpoints };
        const output =
          format === "markdown" ? formatSessionAsMarkdown(bundle) : formatSessionAsJson(bundle);
        fs.writeFileSync(dialogRes.filePath, output, "utf8");
      }
      recordAudit(
        "session",
        "session.export",
        `Exported session "${session.title}" as ${format}`,
        { sessionId, format },
        "info",
        sessionId,
      );
      return { ok: true, filePath: dialogRes.filePath };
    },
  );
  handleTrusted(
    "sessions:buildContextPayload",
    async (_ev, input: { sessionId: string; blockId?: string | null; maxChars?: number }) => {
      const session = await host.call("session.get", { id: input.sessionId });
      if (!session) throw new Error(`Session not found: ${input.sessionId}`);
      const [projects, blocks, cfg] = await Promise.all([
        host.call("project.list", { includeArchived: true }).catch(() => []),
        host.call("transcript.list", { sessionId: input.sessionId }),
        agent.getConfig(),
      ]);
      const project = session.projectId
        ? (projects.find((p) => p.id === session.projectId) ?? null)
        : null;
      const built = buildSessionHandoffContext({
        session,
        blocks,
        project,
        focusBlockId: input.blockId ?? null,
        isRunning: agent.isSessionRunning(session.id),
        maxTotalChars: input.maxChars,
        locale: cfg.locale,
      });
      return {
        uri: built.uri,
        title: built.title,
        messageCount: built.messageCount,
        includedCount: built.includedCount,
        omittedCount: built.omittedCount,
        clipboardMarkdown: built.clipboardMarkdown,
        previewText: built.previewText,
      };
    },
  );
  handleTrusted(
    "sessions:dispatchToSession",
    async (
      _ev,
      input: {
        sourceSessionId?: string | null;
        targetSessionId: string;
        message: string;
        mode?: "auto" | "queue" | "steer";
        includeSourceContext?: boolean;
        notifyWhenIdle?: boolean;
      },
    ) => {
      const target = await host.call("session.get", { id: input.targetSessionId });
      if (!target) {
        return { ok: false, error: `Target session not found: ${input.targetSessionId}` };
      }
      if (target.archived) {
        return { ok: false, error: "Target session is archived and cannot receive messages." };
      }
      const trimmedMsg = input.message.trim();
      if (!trimmedMsg) {
        return { ok: false, error: "Message cannot be empty." };
      }
      let finalText = trimmedMsg;
      if (
        input.includeSourceContext &&
        input.sourceSessionId &&
        input.sourceSessionId !== input.targetSessionId
      ) {
        finalText = `agy-context://v1/session/${input.sourceSessionId}\n\n${trimmedMsg}`;
      }
      const mode = input.mode ?? "auto";
      const targetRunning = agent.isSessionRunning(target.id);
      const steer = mode === "steer" || (mode === "auto" && targetRunning);
      let idleSubId: string | null = null;
      if (input.notifyWhenIdle && input.sourceSessionId && input.sourceSessionId !== target.id) {
        const src = await host.call("session.get", { id: input.sourceSessionId }).catch(() => null);
        idleSubId = teamCoordination.subscribeWhenIdle({
          subscriberSessionId: input.sourceSessionId,
          subscriberTitle: src?.title ?? input.sourceSessionId,
          targetSessionId: target.id,
          targetTitle: target.title,
          note: trimmedMsg.slice(0, 120),
        }).id;
      }
      let res: { turnId: string; queued?: boolean };
      try {
        res = await agent.sendPrompt({
          sessionId: target.id,
          text: finalText,
          steer,
        });
      } catch (err) {
        if (idleSubId) teamCoordination.unsubscribeIdle(idleSubId);
        throw err;
      }
      recordAudit(
        "session",
        "session.cross_dispatch",
        `Dispatched message to session "${target.title}"${input.sourceSessionId ? ` from ${input.sourceSessionId}` : ""}`,
        {
          sourceSessionId: input.sourceSessionId ?? null,
          targetSessionId: target.id,
          mode,
          includeSourceContext: Boolean(input.includeSourceContext),
          notifyWhenIdle: Boolean(input.notifyWhenIdle),
          queued: Boolean(res.queued),
        },
        "info",
        target.id,
      );
      return { ok: true, turnId: res.turnId, queued: res.queued };
    },
  );
  handleTrusted(
    "sessions:broadcastToSessions",
    async (
      _ev,
      input: {
        sourceSessionId?: string | null;
        targetSessionIds: string[];
        message: string;
        mode?: "auto" | "queue" | "steer";
        includeSourceContext?: boolean;
        notifyWhenIdle?: boolean;
        notifyMode?: "all" | "each";
      },
    ) => {
      const srcSession =
        input.notifyWhenIdle && input.sourceSessionId
          ? await host.call("session.get", { id: input.sourceSessionId }).catch(() => null)
          : null;
      const targetList = Array.isArray(input.targetSessionIds) ? input.targetSessionIds : [];
      const effectiveNotifyMode: "all" | "each" =
        input.notifyMode === "each" || input.notifyMode === "all"
          ? input.notifyMode
          : targetList.length > 1
            ? "all"
            : "each";
      const batchId =
        input.notifyWhenIdle && effectiveNotifyMode === "all" && targetList.length > 1
          ? `batch_${crypto.randomBytes(4).toString("hex")}`
          : null;
      const summary = await dispatchBroadcastToSessions({
        sourceSessionId: input.sourceSessionId,
        targetSessionIds: targetList,
        message: input.message,
        mode: input.mode,
        includeSourceContext: input.includeSourceContext,
        getSession: (id) => host.call("session.get", { id }),
        isSessionRunning: (id) => agent.isSessionRunning(id),
        sendPrompt: async (args) => {
          let preSubId: string | null = null;
          if (
            input.notifyWhenIdle &&
            input.sourceSessionId &&
            args.sessionId !== input.sourceSessionId
          ) {
            const tSess = await host.call("session.get", { id: args.sessionId }).catch(() => null);
            preSubId = teamCoordination.subscribeWhenIdle({
              subscriberSessionId: input.sourceSessionId,
              subscriberTitle: srcSession?.title ?? input.sourceSessionId,
              targetSessionId: args.sessionId,
              targetTitle: tSess?.title ?? args.sessionId,
              note: input.message.trim().slice(0, 120),
              batchId,
              notifyMode: batchId ? "all" : "each",
            }).id;
          }
          try {
            return await agent.sendPrompt(args);
          } catch (err) {
            if (preSubId) teamCoordination.unsubscribeIdle(preSubId);
            throw err;
          }
        },
      });
      recordAudit(
        "session",
        "session.cross_broadcast",
        `Broadcast message to ${summary.results.length} session(s): ${summary.succeeded} succeeded, ${summary.queued} queued, ${summary.failed} failed`,
        {
          sourceSessionId: input.sourceSessionId ?? null,
          targetCount: summary.results.length,
          succeeded: summary.succeeded,
          queued: summary.queued,
          failed: summary.failed,
          mode: input.mode ?? "auto",
          includeSourceContext: Boolean(input.includeSourceContext),
        },
        summary.failed > 0 ? "warn" : "info",
        input.sourceSessionId ?? undefined,
      );
      return summary;
    },
  );
  handleTrusted(
    "sessions:collectRepliesSummary",
    async (
      _ev,
      input: {
        targetSessionId?: string | null;
        sourceSessionIds: string[];
        turnIdBySession?: Record<string, string>;
        broadcastPrompt?: string | null;
        action: "preview" | "insert_record" | "synthesize_with_ai";
      },
    ) => {
      const uniqueIds: string[] = [];
      const seen = new Set<string>();
      for (const rawId of Array.isArray(input.sourceSessionIds) ? input.sourceSessionIds : []) {
        const id = rawId.trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        uniqueIds.push(id);
        if (uniqueIds.length >= 12) break;
      }
      if (uniqueIds.length === 0) {
        return {
          ok: false,
          totalSessions: 0,
          completedCount: 0,
          runningCount: 0,
          emptyCount: 0,
          digestMarkdown: "",
          synthesisPrompt: "",
          error: "No source sessions provided.",
        };
      }

      const cfg = await agent.getConfig();
      const loaded = await Promise.all(
        uniqueIds.map(async (sid) => {
          const sess = await host.call("session.get", { id: sid }).catch(() => null);
          if (!sess) return null;
          const blocks = await host.call("transcript.list", { sessionId: sid }).catch(() => []);
          return {
            session: sess,
            blocks,
            isRunning: agent.isSessionRunning(sid),
            turnId: input.turnIdBySession?.[sid] ?? null,
          };
        }),
      );
      const entries = loaded.filter((e): e is NonNullable<typeof e> => e !== null);
      if (entries.length === 0) {
        return {
          ok: false,
          totalSessions: 0,
          completedCount: 0,
          runningCount: 0,
          emptyCount: 0,
          digestMarkdown: "",
          synthesisPrompt: "",
          error: "None of the source sessions could be loaded.",
        };
      }

      const digest = buildMultiSessionRepliesDigest({
        entries,
        broadcastPrompt: input.broadcastPrompt ?? null,
        locale: cfg.locale,
      });

      if (input.action === "insert_record") {
        const targetId = input.targetSessionId?.trim();
        if (!targetId) {
          return { ok: false, ...digest, error: "targetSessionId is required." };
        }
        const targetSess = await host.call("session.get", { id: targetId }).catch(() => null);
        if (!targetSess) {
          return { ok: false, ...digest, error: `Target session not found: ${targetId}` };
        }
        if (targetSess.archived) {
          return { ok: false, ...digest, error: "Target session is archived." };
        }
        await host.call("transcript.appendBlock", {
          sessionId: targetId,
          role: "assistant",
          kind: "text",
          payload: { text: digest.digestMarkdown },
        });
        recordAudit(
          "session",
          "session.broadcast_summary_inserted",
          `Inserted multi-session replies digest (${entries.length} sessions) into ${targetId}`,
          { targetSessionId: targetId, sourceCount: entries.length },
          "info",
          targetId,
        );
        return { ok: true, ...digest };
      }

      if (input.action === "synthesize_with_ai") {
        const targetId = input.targetSessionId?.trim();
        if (!targetId) {
          return { ok: false, ...digest, error: "targetSessionId is required." };
        }
        const targetSess = await host.call("session.get", { id: targetId }).catch(() => null);
        if (!targetSess) {
          return { ok: false, ...digest, error: `Target session not found: ${targetId}` };
        }
        if (targetSess.archived) {
          return { ok: false, ...digest, error: "Target session is archived." };
        }
        const res = await agent.sendPrompt({
          sessionId: targetId,
          text: digest.synthesisPrompt,
        });
        recordAudit(
          "session",
          "session.broadcast_summary_synthesized",
          `Sent multi-session replies synthesis (${entries.length} sessions) to ${targetId}`,
          { targetSessionId: targetId, sourceCount: entries.length, queued: Boolean(res.queued) },
          "info",
          targetId,
        );
        return { ok: true, ...digest, turnId: res.turnId, queued: Boolean(res.queued) };
      }

      return { ok: true, ...digest };
    },
  );
  handleTrusted("sessions:scanImportSources", async () => {
    const existing = await host.call("session.list", { includeArchived: true });
    const importedKeys = new Set<string>();
    for (const s of existing) {
      if (s.importSource && s.importExternalId) {
        importedKeys.add(`${s.importSource}:${s.importExternalId}`);
      }
    }
    return scanLocalExternalSessions({ alreadyImportedKeys: importedKeys });
  });
  handleTrusted(
    "sessions:importSessions",
    async (
      _ev,
      items: Array<{ source: ImportSourceKind; filePath: string; externalId?: string }>,
    ) => {
      const safeItems = Array.isArray(items)
        ? items.filter(
            (item) =>
              item &&
              typeof item === "object" &&
              typeof item.filePath === "string" &&
              item.filePath.trim().length > 0,
          )
        : [];
      const res = await importExternalSessionsToHost(host, safeItems);
      recordAudit(
        "session",
        "session.import",
        `Imported ${res.importedCount} external session(s)`,
        {
          importedCount: res.importedCount,
          skippedCount: res.skippedCount,
        },
      );
      void onRefreshTray();
      return res;
    },
  );
  handleTrusted("sessions:importFile", async (_ev, source: ImportSourceKind | "auto" = "auto") => {
    const win = getWindow();
    const openOpts = {
      title: "Select External Session File (JSON / JSONL)",
      properties: ["openFile", "multiSelections"] as Array<"openFile" | "multiSelections">,
      filters: [{ name: "Session Files", extensions: ["jsonl", "json"] }],
    };
    const picked = win
      ? await dialog.showOpenDialog(win, openOpts)
      : await dialog.showOpenDialog(openOpts);
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const res = await importExternalSessionsToHost(
      host,
      picked.filePaths.map((filePath) => ({ source, filePath })),
    );
    recordAudit("session", "session.import_file", `Imported ${res.importedCount} session file(s)`, {
      importedCount: res.importedCount,
      skippedCount: res.skippedCount,
    });
    void onRefreshTray();
    return res;
  });
  handleTrusted(
    "search:transcripts",
    (_ev, query: string, projectId?: string | null, limit?: number) =>
      host.call("search.transcripts", { query, projectId: projectId ?? null, limit }),
  );

  const resolveSessionWorkspaceForImages = async (sessionId: string): Promise<string | null> => {
    const sess = await host.call("session.get", { id: sessionId }).catch(() => null);
    if (!sess) return null;
    if (sess.worktreePath?.trim()) return sess.worktreePath.trim();
    if (sess.projectId) {
      const projects = await host.call("project.list", { includeArchived: true }).catch(() => []);
      const proj = projects.find((p) => p.id === sess.projectId);
      if (proj?.rootPath?.trim()) return proj.rootPath.trim();
    }
    return null;
  };
  handleTrusted(
    "sessions:getTranscript",
    async (_ev, sessionId: string, options?: { limit?: number; beforeSeq?: number | null }) => {
      const usePage = typeof options?.limit === "number" && options.limit > 0;
      const [turns, blockData, planApprovals, workspacePath] = await Promise.all([
        host.call("turn.list", { sessionId }),
        usePage
          ? host.call("transcript.listPage", {
              sessionId,
              limit: options.limit,
              beforeSeq: options.beforeSeq ?? null,
            })
          : host.call("transcript.list", { sessionId }),
        host.call("plan.list", { sessionId }),
        resolveSessionWorkspaceForImages(sessionId),
      ]);
      const blocks = Array.isArray(blockData) ? blockData : blockData.blocks;
      agent.approveToolImagesFromBlocks(blocks, workspacePath);
      const hasMoreBlocks = Array.isArray(blockData) ? false : blockData.hasMore;
      const totalBlockCount = Array.isArray(blockData) ? blocks.length : blockData.totalCount;
      const oldestBlockSeq = Array.isArray(blockData)
        ? (blocks[0]?.seq ?? null)
        : blockData.oldestSeq;
      return {
        turns,
        blocks,
        hasMoreBlocks,
        totalBlockCount,
        oldestBlockSeq,
        planApprovals,
        pendingPermissions: agent.getPendingPermissionsForSession(sessionId),
        pendingAsks: agent.getPendingAsksForSession(sessionId),
        queuedPrompts: agent.getQueuedPromptsForSession(sessionId),
      };
    },
  );
  handleTrusted(
    "sessions:loadOlderBlocks",
    async (_ev, sessionId: string, beforeSeq: number, limit?: number) => {
      const [page, workspacePath] = await Promise.all([
        host.call("transcript.listPage", {
          sessionId,
          beforeSeq,
          limit: limit ?? 120,
        }),
        resolveSessionWorkspaceForImages(sessionId),
      ]);
      agent.approveToolImagesFromBlocks(page.blocks, workspacePath);
      return page;
    },
  );
  handleTrusted(
    "sessions:askSideChat",
    (
      _ev,
      input: {
        sessionId: string;
        question: string;
        quote?: string | null;
        history?: Array<{ role: "user" | "assistant"; text: string }>;
        modelId?: string | null;
      },
    ) => {
      return agent.askSideChat(input);
    },
  );

  handleTrusted("todos:list", (_ev, sessionId: string) => host.call("todo.list", { sessionId }));
  handleTrusted(
    "todos:replace",
    (
      _ev,
      sessionId: string,
      todos: Array<{
        id?: string;
        content: string;
        status?:
          | "pending"
          | "in_progress"
          | "completed"
          | "cancelled"
          | "done"
          | "skipped"
          | "failed";
        priority?: "high" | "medium" | "low";
      }>,
    ) => host.call("todo.replace", { sessionId, todos }),
  );
  handleTrusted("todos:toggle", (_ev, sessionId: string, todoId: string) =>
    host.call("todo.toggle", { sessionId, todoId }),
  );
  handleTrusted("todos:clear", async (_ev, sessionId: string) => {
    await host.call("todo.clear", { sessionId });
  });

  handleTrusted("artifacts:list", (_ev, sessionId?: string, limit?: number) =>
    host.call("artifacts.list", { ...(sessionId ? { sessionId } : {}), limit }),
  );
  handleTrusted(
    "artifacts:upsert",
    (_ev, input: { sessionId: string; path: string; op?: string; turnId?: string | null }) =>
      host.call("artifacts.upsert", input),
  );

  handleTrusted("translate:thought", (_ev, text: string, targetLang?: string) =>
    thoughtTranslator.translateThought(text, targetLang),
  );
}
