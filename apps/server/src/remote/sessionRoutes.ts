import path from "node:path";
import {
  type AttachmentInput,
  isValidVisualRenderId,
  type PermissionMode,
  type Session,
  type SessionMode,
} from "@agy-desktop/shared";
import {
  containsGitMetadataSegment,
  inferLanguageFromPath,
  isValidGitBranchName,
  MAX_BG_OUTPUT_CHARS,
  MAX_COMMIT_MESSAGE_CHARS,
  MAX_COMPACT_FOCUS_CHARS,
  MAX_DIFF_ENTRY_CHARS,
  MAX_FILE_READ_CHARS,
  MAX_FILE_SEARCH_LIMIT,
  MAX_FILE_TREE_DEPTH,
  MAX_PROMPT_CHARS,
  MAX_REMOTE_ATTACHMENTS_PER_PROMPT,
  PREVIEW_PORT_ALLOWLIST_TTL_MS,
  readJsonBody,
  safeDecodePathParam,
  sanitizeSafeRelativePath,
  sendJson,
  VALID_PERMISSION_MODES,
  VALID_SESSION_MODES,
} from "./httpHelpers.ts";
import type { RemoteRouteContext } from "./routeContext.ts";

export async function handleSessionRoutes(ctx: RemoteRouteContext): Promise<boolean> {
  const { req, res, method, url, pathname, authed } = ctx;

  if (method === "GET" && pathname === "/api/sessions") {
    const includeArchived =
      url.searchParams.get("includeArchived") === "1" ||
      url.searchParams.get("includeArchived") === "true";
    const sessions = await ctx.delegate.listSessions(
      includeArchived ? { includeArchived: true } : undefined,
    );
    sendJson(res, 200, sessions);
    return true;
  }

  if (method === "POST" && pathname === "/api/sessions") {
    if (!ctx.delegate.createSession) {
      sendJson(res, 501, { error: "Session creation is not configured" });
      return true;
    }
    const body = await readJsonBody(req);
    const projectId =
      body.projectId === null || body.projectId === undefined || body.projectId === ""
        ? null
        : typeof body.projectId === "string"
          ? body.projectId
          : null;
    const title =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : undefined;
    let mode: SessionMode | undefined;
    if (body.mode !== undefined) {
      if (typeof body.mode !== "string" || !VALID_SESSION_MODES.has(body.mode as SessionMode)) {
        sendJson(res, 400, { error: "Invalid session mode" });
        return true;
      }
      mode = body.mode as SessionMode;
    }
    let permissionMode: PermissionMode | undefined;
    if (body.permissionMode !== undefined) {
      if (
        typeof body.permissionMode !== "string" ||
        !VALID_PERMISSION_MODES.has(body.permissionMode as PermissionMode)
      ) {
        sendJson(res, 400, { error: "Invalid permissionMode" });
        return true;
      }
      permissionMode = body.permissionMode as PermissionMode;
      if (
        permissionMode === "full-access" &&
        ctx.rejectFullAccessIfDisabled(res, authed, "POST /api/sessions")
      ) {
        return true;
      }
    } else if (!ctx.isRemoteFullAccessAllowed()) {
      permissionMode = "ask";
    }
    const modelId =
      body.modelId === null
        ? null
        : typeof body.modelId === "string"
          ? body.modelId.trim() || null
          : undefined;
    const thoughtLevel =
      body.thoughtLevel === null
        ? null
        : typeof body.thoughtLevel === "string"
          ? body.thoughtLevel.trim() || null
          : undefined;

    if (body.worktree !== undefined && typeof body.worktree !== "boolean") {
      sendJson(res, 400, { error: "Invalid worktree flag" });
      return true;
    }
    const useWorktree = body.worktree === true;
    let worktreeBranch: string | undefined;
    if (
      body.worktreeBranch !== undefined &&
      body.worktreeBranch !== null &&
      body.worktreeBranch !== ""
    ) {
      if (typeof body.worktreeBranch !== "string") {
        sendJson(res, 400, { error: "Invalid worktreeBranch name" });
        return true;
      }
      const candidateBranch = body.worktreeBranch.trim();
      if (!isValidGitBranchName(candidateBranch)) {
        sendJson(res, 400, { error: "Invalid worktreeBranch name" });
        return true;
      }
      worktreeBranch = candidateBranch;
    }

    let created: Session;
    if (useWorktree) {
      if (!projectId) {
        sendJson(res, 400, { error: "Worktree session requires a bound projectId" });
        return true;
      }
      if (!ctx.delegate.createWorktreeSession) {
        sendJson(res, 501, { error: "Worktree session creation is not configured" });
        return true;
      }
      created = await ctx.delegate.createWorktreeSession({
        projectId,
        title,
        baseBranch: worktreeBranch ?? null,
        mode,
        permissionMode,
        modelId,
        thoughtLevel,
      });
    } else {
      created = await ctx.delegate.createSession({
        projectId,
        title,
        mode,
        permissionMode,
        modelId,
        thoughtLevel,
      });
    }
    ctx.delegate.onAudit?.(
      "lan.session_create",
      `Remote device "${authed.label}" created ${useWorktree ? "worktree " : ""}session "${created.title}"`,
      {
        deviceId: authed.id,
        sessionId: created.id,
        mode,
        permissionMode,
        worktree: useWorktree,
      },
      "info",
    );
    sendJson(res, 201, created);
    return true;
  }

  const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (method === "PATCH" && sessionMatch?.[1]) {
    if (!ctx.delegate.updateSession) {
      sendJson(res, 501, { error: "Session update is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(sessionMatch[1]);
    const body = await readJsonBody(req);
    const patch: {
      id: string;
      title?: string;
      mode?: SessionMode;
      permissionMode?: PermissionMode;
      modelId?: string | null;
      thoughtLevel?: string | null;
      pinned?: boolean;
      archived?: boolean;
    } = { id: sessionId };

    if (body.title !== undefined) {
      if (typeof body.title !== "string" || !body.title.trim()) {
        sendJson(res, 400, { error: "Invalid session title" });
        return true;
      }
      patch.title = body.title.trim().slice(0, 120);
    }
    if (body.mode !== undefined) {
      if (typeof body.mode !== "string" || !VALID_SESSION_MODES.has(body.mode as SessionMode)) {
        sendJson(res, 400, { error: "Invalid session mode" });
        return true;
      }
      patch.mode = body.mode as SessionMode;
    }
    if (body.permissionMode !== undefined) {
      if (
        typeof body.permissionMode !== "string" ||
        !VALID_PERMISSION_MODES.has(body.permissionMode as PermissionMode)
      ) {
        sendJson(res, 400, { error: "Invalid permissionMode" });
        return true;
      }
      patch.permissionMode = body.permissionMode as PermissionMode;
      if (
        patch.permissionMode === "full-access" &&
        ctx.rejectFullAccessIfDisabled(res, authed, `PATCH /api/sessions/${sessionId}`)
      ) {
        return true;
      }
    }
    if (body.modelId !== undefined) {
      if (body.modelId !== null && typeof body.modelId !== "string") {
        sendJson(res, 400, { error: "Invalid modelId" });
        return true;
      }
      patch.modelId = body.modelId;
    }
    if (body.thoughtLevel !== undefined) {
      if (body.thoughtLevel !== null && typeof body.thoughtLevel !== "string") {
        sendJson(res, 400, { error: "Invalid thoughtLevel" });
        return true;
      }
      patch.thoughtLevel = body.thoughtLevel;
    }
    if (body.pinned !== undefined) {
      if (typeof body.pinned !== "boolean") {
        sendJson(res, 400, { error: "Invalid pinned flag" });
        return true;
      }
      patch.pinned = body.pinned;
    }
    if (body.archived !== undefined) {
      if (typeof body.archived !== "boolean") {
        sendJson(res, 400, { error: "Invalid archived flag" });
        return true;
      }
      patch.archived = body.archived;
    }

    const updated = await ctx.delegate.updateSession(patch);
    ctx.delegate.onAudit?.(
      "lan.session_update",
      `Remote device "${authed.label}" updated session ${sessionId}`,
      {
        deviceId: authed.id,
        sessionId,
        title: patch.title,
        mode: patch.mode,
        permissionMode: patch.permissionMode,
        modelId: patch.modelId,
        pinned: patch.pinned,
        archived: patch.archived,
      },
      "info",
    );
    sendJson(res, 200, updated);
    return true;
  }

  if (method === "DELETE" && sessionMatch?.[1]) {
    if (!ctx.delegate.deleteSession) {
      sendJson(res, 501, { error: "Session deletion is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(sessionMatch[1]);
    await ctx.delegate.deleteSession(sessionId);
    ctx.delegate.onAudit?.(
      "lan.session_delete",
      `Remote device "${authed.label}" deleted session ${sessionId}`,
      { deviceId: authed.id, sessionId },
      "warn",
    );
    sendJson(res, 200, { ok: true, id: sessionId });
    return true;
  }

  const forkMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/fork$/);
  if (method === "POST" && forkMatch?.[1]) {
    if (!ctx.delegate.forkSession) {
      sendJson(res, 501, { error: "Session fork is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(forkMatch[1]);
    const body = await readJsonBody(req).catch(() => ({}) as Record<string, unknown>);
    const title =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : undefined;
    const forked = await ctx.delegate.forkSession(sessionId, title);
    ctx.delegate.onAudit?.(
      "lan.session_fork",
      `Remote device "${authed.label}" forked session ${sessionId} -> ${forked.id}`,
      { deviceId: authed.id, sourceSessionId: sessionId, forkedSessionId: forked.id },
      "info",
    );
    sendJson(res, 201, forked);
    return true;
  }

  const switchBackendMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/backend$/);
  if (method === "POST" && switchBackendMatch?.[1]) {
    const sessionId = safeDecodePathParam(switchBackendMatch[1]);
    if (ctx.rejectFullAccessIfDisabled(res, authed, `POST /api/sessions/${sessionId}/backend`)) {
      return true;
    }
    if (!ctx.delegate.switchSessionBackend) {
      sendJson(res, 501, { error: "Session backend switch is not configured" });
      return true;
    }
    const body = await readJsonBody(req);
    const backendId = typeof body.backendId === "string" ? body.backendId.trim() : "";
    if (!backendId) {
      sendJson(res, 400, { error: "backendId is required" });
      return true;
    }
    const session = await ctx.delegate.switchSessionBackend({ sessionId, backendId });
    ctx.delegate.onAudit?.(
      "lan.session_switch_backend",
      `Remote device "${authed.label}" switched session ${sessionId} backend -> ${backendId}`,
      { deviceId: authed.id, sessionId, backendId },
      "info",
    );
    sendJson(res, 200, { session });
    return true;
  }

  const transcriptMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/transcript$/);
  if (method === "GET" && transcriptMatch?.[1]) {
    const sessionId = safeDecodePathParam(transcriptMatch[1]);
    const data = await ctx.delegate.getSessionTranscript(sessionId);
    sendJson(res, 200, {
      ...data,
      pendingPlans: data.pendingPlans ?? [],
      plans: data.plans ?? data.pendingPlans ?? [],
      ...(data.queuedPrompts !== undefined ? { queuedPrompts: data.queuedPrompts } : {}),
      ...(data.todos !== undefined ? { todos: data.todos } : {}),
    });
    return true;
  }

  // #1 Prompt Queue & Mid-Turn Steer
  const queueListMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue$/);
  if (method === "GET" && queueListMatch?.[1]) {
    if (!ctx.delegate.getQueuedPrompts) {
      sendJson(res, 501, { error: "Prompt queue endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(queueListMatch[1]);
    const queue = await ctx.delegate.getQueuedPrompts(sessionId);
    sendJson(res, 200, { queue: Array.isArray(queue) ? queue : [] });
    return true;
  }

  const queueItemMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue\/([^/]+)$/);
  if (method === "DELETE" && queueItemMatch?.[1] && queueItemMatch?.[2]) {
    if (!ctx.delegate.removeQueuedPrompt) {
      sendJson(res, 501, { error: "Prompt queue removal is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(queueItemMatch[1]);
    const itemId = safeDecodePathParam(queueItemMatch[2]);
    await ctx.delegate.removeQueuedPrompt(sessionId, itemId);
    ctx.delegate.onAudit?.(
      "lan.queue_remove",
      `Remote device "${authed.label}" removed queued prompt ${itemId} in session ${sessionId}`,
      { deviceId: authed.id, sessionId, itemId },
      "info",
    );
    sendJson(res, 200, { ok: true });
    return true;
  }

  const queueSteerMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue\/([^/]+)\/steer$/);
  if (method === "POST" && queueSteerMatch?.[1] && queueSteerMatch?.[2]) {
    if (!ctx.delegate.steerQueuedPrompt) {
      sendJson(res, 501, { error: "Prompt queue steer is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(queueSteerMatch[1]);
    const itemId = safeDecodePathParam(queueSteerMatch[2]);
    const steered = await ctx.delegate.steerQueuedPrompt(sessionId, itemId);
    ctx.delegate.onAudit?.(
      "lan.queue_steer",
      `Remote device "${authed.label}" steered queued prompt ${itemId} in session ${sessionId}`,
      { deviceId: authed.id, sessionId, itemId, ok: steered?.ok ?? true },
      "info",
    );
    sendJson(res, 200, steered ? { ...steered } : { ok: true });
    return true;
  }

  // #2 @File Search, Skills List & /compact
  const filesSearchMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/files\/search$/);
  if (method === "GET" && filesSearchMatch?.[1]) {
    if (!ctx.delegate.searchSessionFiles) {
      sendJson(res, 501, { error: "File search endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(filesSearchMatch[1]);
    const query = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
    const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "20", 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(rawLimit, MAX_FILE_SEARCH_LIMIT))
      : 20;
    const result = await ctx.delegate.searchSessionFiles(sessionId, query, limit);
    sendJson(res, 200, {
      projectPath: result.projectPath ?? null,
      files: Array.isArray(result.files) ? result.files.slice(0, limit) : [],
    });
    return true;
  }

  const skillsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/skills$/);
  if (method === "GET" && skillsMatch?.[1]) {
    if (!ctx.delegate.listSessionSkills) {
      sendJson(res, 501, { error: "Skills endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(skillsMatch[1]);
    const skills = await ctx.delegate.listSessionSkills(sessionId);
    sendJson(res, 200, { skills: Array.isArray(skills) ? skills : [] });
    return true;
  }

  const compactMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/compact$/);
  if (method === "POST" && compactMatch?.[1]) {
    if (!ctx.delegate.compactSession) {
      sendJson(res, 501, { error: "Session compact endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(compactMatch[1]);
    const body = await readJsonBody(req).catch(() => ({}) as Record<string, unknown>);
    let focus: string | undefined;
    if (body.focus !== undefined && body.focus !== null) {
      if (typeof body.focus !== "string") {
        sendJson(res, 400, { error: "Invalid compact focus" });
        return true;
      }
      const trimmed = body.focus.trim();
      if (trimmed) {
        focus = trimmed.slice(0, MAX_COMPACT_FOCUS_CHARS);
      }
    }
    await ctx.delegate.compactSession(sessionId, focus ? { focus } : undefined);
    ctx.delegate.onAudit?.(
      "lan.session_compact",
      `Remote device "${authed.label}" compacted session ${sessionId}`,
      { deviceId: authed.id, sessionId, hasFocus: Boolean(focus) },
      "info",
    );
    sendJson(res, 200, { ok: true });
    return true;
  }

  // #3 Per-Turn Snapshots & Rollback
  const snapshotsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/snapshots$/);
  if (method === "GET" && snapshotsMatch?.[1]) {
    if (!ctx.delegate.listSessionSnapshots) {
      sendJson(res, 501, { error: "Snapshots endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(snapshotsMatch[1]);
    const snapshots = await ctx.delegate.listSessionSnapshots(sessionId);
    sendJson(res, 200, { snapshots: Array.isArray(snapshots) ? snapshots : [] });
    return true;
  }

  const rollbackMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/snapshots\/([^/]+)\/rollback$/);
  if (method === "POST" && rollbackMatch?.[1] && rollbackMatch?.[2]) {
    if (!ctx.delegate.rollbackSessionTurn) {
      sendJson(res, 501, { error: "Snapshot rollback endpoint is not configured" });
      return true;
    }
    if (ctx.rejectFullAccessIfDisabled(res, authed, `POST ${pathname}`)) {
      return true;
    }
    const sessionId = safeDecodePathParam(rollbackMatch[1]);
    const turnId = safeDecodePathParam(rollbackMatch[2]);
    if (ctx.delegate.listSessionSnapshots) {
      const sessionSnapshots = await ctx.delegate.listSessionSnapshots(sessionId);
      const belongsToSession =
        Array.isArray(sessionSnapshots) && sessionSnapshots.some((snap) => snap.turnId === turnId);
      if (!belongsToSession) {
        sendJson(res, 404, { error: "Snapshot turn does not belong to this session" });
        return true;
      }
    }
    if (ctx.inFlightWorkspaceOps.has(sessionId)) {
      sendJson(res, 409, { error: "Another workspace operation is in progress for this session" });
      return true;
    }
    ctx.inFlightWorkspaceOps.add(sessionId);
    try {
      const result = await ctx.delegate.rollbackSessionTurn(sessionId, turnId);
      ctx.delegate.onAudit?.(
        "lan.snapshot_rollback",
        `Remote device "${authed.label}" rolled back turn ${turnId} in session ${sessionId}`,
        {
          deviceId: authed.id,
          sessionId,
          turnId,
          ok: result.ok,
          rolledBackCount: result.rolledBackPaths?.length ?? 0,
        },
        "warn",
      );
      sendJson(res, 200, result);
    } finally {
      ctx.inFlightWorkspaceOps.delete(sessionId);
    }
    return true;
  }

  // #4 Session Todos
  const todosMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/todos$/);
  if (method === "GET" && todosMatch?.[1]) {
    if (!ctx.delegate.listSessionTodos) {
      sendJson(res, 501, { error: "Todos endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(todosMatch[1]);
    const todos = await ctx.delegate.listSessionTodos(sessionId);
    sendJson(res, 200, { todos: Array.isArray(todos) ? todos : [] });
    return true;
  }

  // #5 Read-only Workspace File Tree & File Preview
  const filesTreeMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/files\/tree$/);
  if (method === "GET" && filesTreeMatch?.[1]) {
    if (!ctx.delegate.listSessionFileTree) {
      sendJson(res, 501, { error: "File tree endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(filesTreeMatch[1]);
    const rawDir = url.searchParams.get("dir") ?? "";
    const safeDir = sanitizeSafeRelativePath(rawDir, { allowEmpty: true });
    if (safeDir === null) {
      sendJson(res, 400, { error: "Invalid relative directory path" });
      return true;
    }
    if (containsGitMetadataSegment(safeDir)) {
      sendJson(res, 403, { error: "Access to .git directory is forbidden" });
      return true;
    }
    const rawDepth = Number.parseInt(url.searchParams.get("depth") ?? "2", 10);
    const maxDepth = Number.isFinite(rawDepth)
      ? Math.max(1, Math.min(rawDepth, MAX_FILE_TREE_DEPTH))
      : 2;
    const result = await ctx.delegate.listSessionFileTree(sessionId, safeDir, maxDepth);
    sendJson(res, 200, {
      projectPath: result.projectPath ?? null,
      entries: Array.isArray(result.entries) ? result.entries : [],
    });
    return true;
  }

  const filesReadMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/files\/read$/);
  if (method === "GET" && filesReadMatch?.[1]) {
    if (!ctx.delegate.readSessionFile) {
      sendJson(res, 501, { error: "File read endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(filesReadMatch[1]);
    const rawPath = url.searchParams.get("path") ?? "";
    const safePath = sanitizeSafeRelativePath(rawPath, { allowEmpty: false });
    if (!safePath) {
      sendJson(res, 400, { error: "Invalid relative file path" });
      return true;
    }
    if (containsGitMetadataSegment(safePath)) {
      sendJson(res, 403, { error: "Access to .git directory is forbidden" });
      return true;
    }
    const fileData = await ctx.delegate.readSessionFile(sessionId, safePath);
    const rawContent = typeof fileData.content === "string" ? fileData.content : "";
    const exceeded = rawContent.length > MAX_FILE_READ_CHARS;
    const content = exceeded ? rawContent.slice(0, MAX_FILE_READ_CHARS) : rawContent;
    const truncated = Boolean(fileData.truncated) || exceeded;
    const language = inferLanguageFromPath(safePath);
    sendJson(res, 200, {
      path: safePath,
      content,
      truncated,
      ...(language ? { language } : {}),
    });
    return true;
  }

  const imagesReadMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/images\/read$/);
  if (method === "GET" && imagesReadMatch?.[1]) {
    if (!ctx.delegate.readSessionImage) {
      sendJson(res, 501, { error: "Session image read endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(imagesReadMatch[1]);
    const rawPath = url.searchParams.get("path") ?? "";
    const trimmed = rawPath.trim();
    if (!trimmed || trimmed.length > 2048 || /[\r\n\0]/.test(trimmed)) {
      sendJson(res, 400, { error: "Invalid image path" });
      return true;
    }
    if (containsGitMetadataSegment(trimmed.replace(/\\/g, "/"))) {
      sendJson(res, 403, { error: "Access to .git directory is forbidden" });
      return true;
    }
    const result = await ctx.delegate.readSessionImage(sessionId, trimmed);
    if (!result.ok || !result.dataUrl) {
      const msg = result.error || "Image not found";
      const status = /outside allowed|forbidden/i.test(msg)
        ? 403
        : /exceeds/i.test(msg)
          ? 413
          : 404;
      sendJson(res, status, { error: msg });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      dataUrl: result.dataUrl,
      mimeType: result.mimeType ?? "image/png",
      fileName: result.fileName ?? path.basename(trimmed),
    });
    return true;
  }

  // #6 Background Processes List, Output & Stop
  const sessionBgMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/bg$/);
  if (method === "GET" && sessionBgMatch?.[1]) {
    if (!ctx.delegate.listBgProcesses) {
      sendJson(res, 501, { error: "Background processes endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(sessionBgMatch[1]);
    const all = url.searchParams.get("all") === "1" || url.searchParams.get("all") === "true";
    const processes = await ctx.delegate.listBgProcesses(sessionId, { all });
    sendJson(res, 200, { processes: Array.isArray(processes) ? processes : [] });
    return true;
  }

  const bgOutputMatch = pathname.match(/^\/api\/bg\/([^/]+)\/output$/);
  if (method === "GET" && bgOutputMatch?.[1]) {
    if (!ctx.delegate.getBgProcessOutput) {
      sendJson(res, 501, { error: "Background process output endpoint is not configured" });
      return true;
    }
    const bgId = safeDecodePathParam(bgOutputMatch[1]);
    const data = await ctx.delegate.getBgProcessOutput(bgId);
    const rawOutput = typeof data.output === "string" ? data.output : "";
    const exceeded = rawOutput.length > MAX_BG_OUTPUT_CHARS;
    const output = exceeded ? rawOutput.slice(-MAX_BG_OUTPUT_CHARS) : rawOutput;
    const truncated = Boolean(data.truncated) || exceeded;
    sendJson(res, 200, {
      id: bgId,
      output,
      truncated,
    });
    return true;
  }

  const bgStopMatch = pathname.match(/^\/api\/bg\/([^/]+)\/stop$/);
  if (method === "POST" && bgStopMatch?.[1]) {
    if (!ctx.delegate.stopBgProcess) {
      sendJson(res, 501, { error: "Background process stop endpoint is not configured" });
      return true;
    }
    const bgId = safeDecodePathParam(bgStopMatch[1]);
    await ctx.delegate.stopBgProcess(bgId);
    ctx.delegate.onAudit?.(
      "lan.bg_stop",
      `Remote device "${authed.label}" stopped background process ${bgId}`,
      { deviceId: authed.id, bgId },
      "warn",
    );
    sendJson(res, 200, { ok: true, id: bgId });
    return true;
  }

  // #7 Lightweight Git Commit
  const gitCommitMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/git\/commit$/);
  if (method === "POST" && gitCommitMatch?.[1]) {
    if (!ctx.delegate.commitSessionChanges) {
      sendJson(res, 501, { error: "Git commit endpoint is not configured" });
      return true;
    }
    if (ctx.rejectFullAccessIfDisabled(res, authed, `POST ${pathname}`)) {
      return true;
    }
    const sessionId = safeDecodePathParam(gitCommitMatch[1]);
    const body = await readJsonBody(req);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message || message.length > MAX_COMMIT_MESSAGE_CHARS) {
      sendJson(res, 400, {
        error: `Commit message must be 1..${MAX_COMMIT_MESSAGE_CHARS} characters`,
      });
      return true;
    }
    let relPaths: string[] | undefined;
    if (body.relPaths !== undefined) {
      if (!Array.isArray(body.relPaths)) {
        sendJson(res, 400, { error: "relPaths must be an array of relative file paths" });
        return true;
      }
      const validated: string[] = [];
      for (const rawItem of body.relPaths) {
        if (typeof rawItem !== "string") {
          sendJson(res, 400, { error: "Invalid relPath entry" });
          return true;
        }
        const safeItem = sanitizeSafeRelativePath(rawItem, { allowEmpty: false });
        if (!safeItem) {
          sendJson(res, 400, { error: `Unsafe relPath: ${rawItem}` });
          return true;
        }
        validated.push(safeItem);
      }
      relPaths = validated;
    }
    if (ctx.inFlightWorkspaceOps.has(sessionId)) {
      sendJson(res, 409, { error: "Another workspace operation is in progress for this session" });
      return true;
    }
    ctx.inFlightWorkspaceOps.add(sessionId);
    try {
      const commitRes = await ctx.delegate.commitSessionChanges(sessionId, {
        message,
        ...(relPaths ? { relPaths } : {}),
      });
      ctx.delegate.onAudit?.(
        "lan.git_commit",
        `Remote device "${authed.label}" committed changes in session ${sessionId}`,
        {
          deviceId: authed.id,
          sessionId,
          ok: commitRes.ok,
          commitHash: commitRes.commitHash,
          relPathsCount: relPaths?.length ?? 0,
        },
        "info",
      );
      sendJson(res, 200, commitRes);
    } finally {
      ctx.inFlightWorkspaceOps.delete(sessionId);
    }
    return true;
  }

  // #8 Local Dev Preview Targets Discovery & Allowlisted GET Proxy
  const previewTargetsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/preview\/targets$/);
  if (method === "GET" && previewTargetsMatch?.[1]) {
    if (!ctx.delegate.listPreviewTargets) {
      sendJson(res, 501, { error: "Preview targets endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(previewTargetsMatch[1]);
    const targets = await ctx.delegate.listPreviewTargets(sessionId);
    const now = Date.now();
    ctx.pruneExpiredPreviewPorts(now);
    const validTargets = (Array.isArray(targets) ? targets : []).filter(
      (t) =>
        Number.isInteger(t.port) && t.port >= 1024 && t.port <= 65535 && t.port !== ctx.boundPort,
    );
    for (const target of validTargets) {
      ctx.allowedPreviewPorts.set(target.port, now + PREVIEW_PORT_ALLOWLIST_TTL_MS);
    }
    sendJson(res, 200, { targets: validTargets });
    return true;
  }

  const previewProxyMatch = pathname.match(/^\/api\/preview\/proxy\/(\d{1,5})(\/.*)?$/);
  if (previewProxyMatch?.[1]) {
    if (method !== "GET") {
      sendJson(res, 405, { error: "Preview proxy only allows GET requests" });
      return true;
    }
    if (!ctx.delegate.listPreviewTargets) {
      sendJson(res, 501, { error: "Preview proxy is not configured" });
      return true;
    }
    const port = Number.parseInt(previewProxyMatch[1], 10);
    const subPath = previewProxyMatch[2] || "/";
    if (!ctx.isAllowedPreviewPort(port)) {
      ctx.delegate.onAudit?.(
        "lan.preview_port_blocked",
        `Blocked preview proxy request to non-allowlisted port ${previewProxyMatch[1]}`,
        { deviceId: authed.id, port: previewProxyMatch[1], subPath },
        "warn",
      );
      sendJson(res, 403, { error: "Preview port is not allowed" });
      return true;
    }
    await ctx.proxyLocalPreview(port, subPath, url.searchParams, res);
    return true;
  }

  // Visual Replies persisted HTML retrieval (Cookie / Bearer auth, Relay compatible)
  const visualRenderMatch = pathname.match(/^\/api\/visuals\/([^/]+)$/);
  if (method === "GET" && visualRenderMatch?.[1]) {
    if (!ctx.delegate.readVisualRender) {
      sendJson(res, 501, { error: "Visual renders endpoint is not configured" });
      return true;
    }
    const visualId = safeDecodePathParam(visualRenderMatch[1]);
    if (!isValidVisualRenderId(visualId)) {
      sendJson(res, 400, { error: "Invalid visualId" });
      return true;
    }
    const result = await ctx.delegate.readVisualRender(visualId);
    if (!result.ok) {
      sendJson(res, result.status || 404, { error: result.error });
      return true;
    }
    sendJson(
      res,
      200,
      {
        ok: true,
        visualId: result.visualId,
        html: result.html,
        ...(typeof result.title === "string" ? { title: result.title } : {}),
        ...(typeof result.height === "number" ? { height: result.height } : {}),
      },
      {
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    );
    return true;
  }

  const diffMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/diff$/);
  if (method === "GET" && diffMatch?.[1]) {
    if (!ctx.delegate.getSessionDiff) {
      sendJson(res, 501, { error: "Session diff endpoint is not configured" });
      return true;
    }
    const sessionId = safeDecodePathParam(diffMatch[1]);
    const diffData = await ctx.delegate.getSessionDiff(sessionId);
    const safeEntries = (diffData.entries ?? []).map((entry) => ({
      ...entry,
      diff:
        entry.diff.length > MAX_DIFF_ENTRY_CHARS
          ? `${entry.diff.slice(0, MAX_DIFF_ENTRY_CHARS)}\n... [truncated for mobile view]`
          : entry.diff,
    }));
    sendJson(res, 200, {
      status: diffData.status,
      entries: safeEntries,
      projectPath: diffData.projectPath,
    });
    return true;
  }

  const promptMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/prompt$/);
  if (method === "POST" && promptMatch?.[1]) {
    const sessionId = safeDecodePathParam(promptMatch[1]);
    const body = await readJsonBody(req);
    const rawText = typeof body.text === "string" ? body.text.trim() : "";
    if (rawText.length > MAX_PROMPT_CHARS) {
      sendJson(res, 400, { error: "Prompt text exceeds maximum allowed length" });
      return true;
    }

    const resolvedAttachments: AttachmentInput[] = [];
    const consumedIds: string[] = [];
    if (Array.isArray(body.attachmentIds) && body.attachmentIds.length > 0) {
      if (body.attachmentIds.length > MAX_REMOTE_ATTACHMENTS_PER_PROMPT) {
        sendJson(res, 400, {
          error: `At most ${MAX_REMOTE_ATTACHMENTS_PER_PROMPT} attachments per prompt`,
        });
        return true;
      }
      for (const rawId of body.attachmentIds) {
        if (typeof rawId !== "string" || !rawId.trim()) {
          sendJson(res, 400, { error: "Invalid attachmentId" });
          return true;
        }
        const entry = ctx.remoteAttachments.get(rawId.trim());
        if (!entry || entry.deviceId !== authed.id) {
          sendJson(res, 404, { error: "Attachment not found or expired, please re-upload" });
          return true;
        }
        resolvedAttachments.push(entry.attachment);
        consumedIds.push(rawId.trim());
      }
    }

    const effectiveText = rawText || (resolvedAttachments.length > 0 ? "请查看附件并处理。" : "");
    if (!effectiveText) {
      sendJson(res, 400, { error: "Prompt text or attachments required" });
      return true;
    }

    const result = await ctx.delegate.sendPrompt(
      sessionId,
      effectiveText,
      resolvedAttachments.length > 0 ? resolvedAttachments : undefined,
    );
    for (const id of consumedIds) {
      ctx.remoteAttachments.delete(id);
    }
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  const cancelMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/cancel$/);
  if (method === "POST" && cancelMatch?.[1]) {
    const sessionId = safeDecodePathParam(cancelMatch[1]);
    await ctx.delegate.cancelTurn(sessionId);
    sendJson(res, 200, { ok: true });
    return true;
  }

  const permMatch = pathname.match(/^\/api\/permissions\/([^/]+)$/);
  if (method === "POST" && permMatch?.[1]) {
    const requestId = safeDecodePathParam(permMatch[1]);
    const body = await readJsonBody(req);
    const decision = body.decision;
    if (decision !== "allow_once" && decision !== "allow_session" && decision !== "deny") {
      sendJson(res, 400, { error: "Invalid permission decision" });
      return true;
    }
    const lockKey = `perm:${requestId}`;
    if (ctx.inFlightApprovals.has(lockKey)) {
      sendJson(res, 409, { error: "Permission request is already being processed" });
      return true;
    }
    ctx.inFlightApprovals.add(lockKey);
    try {
      await ctx.delegate.respondPermission({
        requestId,
        decision,
        optionId: typeof body.optionId === "string" ? body.optionId : undefined,
      });
      ctx.delegate.onAudit?.(
        "lan.permission_respond",
        `Remote device "${authed.label}" responded "${decision}" to permission ${requestId}`,
        { deviceId: authed.id, requestId, decision },
        "info",
      );
      sendJson(res, 200, { ok: true });
    } finally {
      ctx.inFlightApprovals.delete(lockKey);
    }
    return true;
  }

  const askMatch = pathname.match(/^\/api\/asks\/([^/]+)$/);
  if (method === "POST" && askMatch?.[1]) {
    const requestId = safeDecodePathParam(askMatch[1]);
    const body = await readJsonBody(req);
    const optionIds = Array.isArray(body.optionIds)
      ? body.optionIds.filter((item): item is string => typeof item === "string")
      : [];
    const customAnswer = typeof body.customAnswer === "string" ? body.customAnswer : undefined;
    const lockKey = `ask:${requestId}`;
    if (ctx.inFlightApprovals.has(lockKey)) {
      sendJson(res, 409, { error: "Question response is already being processed" });
      return true;
    }
    ctx.inFlightApprovals.add(lockKey);
    try {
      await ctx.delegate.respondAsk({ requestId, optionIds, customAnswer });
      sendJson(res, 200, { ok: true });
    } finally {
      ctx.inFlightApprovals.delete(lockKey);
    }
    return true;
  }

  const planMatch = pathname.match(/^\/api\/plans\/([^/]+)\/resolve$/);
  if (method === "POST" && planMatch?.[1]) {
    if (!ctx.delegate.resolvePlan) {
      sendJson(res, 501, { error: "Plan approval endpoint is not configured" });
      return true;
    }
    const approvalId = safeDecodePathParam(planMatch[1]);
    const body = await readJsonBody(req);
    const decision = body.decision;
    if (decision !== "approved" && decision !== "rejected") {
      sendJson(res, 400, { error: "Invalid plan decision" });
      return true;
    }
    let permissionMode: PermissionMode | undefined;
    if (body.permissionMode !== undefined && body.permissionMode !== null) {
      if (
        typeof body.permissionMode !== "string" ||
        !VALID_PERMISSION_MODES.has(body.permissionMode as PermissionMode)
      ) {
        sendJson(res, 400, { error: "Invalid permissionMode" });
        return true;
      }
      permissionMode = body.permissionMode as PermissionMode;
      if (
        permissionMode === "full-access" &&
        ctx.rejectFullAccessIfDisabled(res, authed, `POST /api/plans/${approvalId}/resolve`)
      ) {
        return true;
      }
    }
    const lockKey = `plan:${approvalId}`;
    if (ctx.inFlightApprovals.has(lockKey)) {
      sendJson(res, 409, { error: "Plan approval is already being processed" });
      return true;
    }
    ctx.inFlightApprovals.add(lockKey);
    try {
      const resolved = await ctx.delegate.resolvePlan({
        approvalId,
        decision,
        permissionMode,
      });
      ctx.delegate.onAudit?.(
        "lan.plan_resolve",
        `Remote device "${authed.label}" ${decision} plan ${approvalId}`,
        { deviceId: authed.id, approvalId, decision, permissionMode },
        "info",
      );
      sendJson(res, 200, { ok: true, plan: resolved });
    } finally {
      ctx.inFlightApprovals.delete(lockKey);
    }
    return true;
  }

  return false;
}
