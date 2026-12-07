import fs from "node:fs";
import path from "node:path";
import { readJsonBody, safeDecodePathParam, sendJson } from "./httpHelpers.ts";
import type { RemoteRouteContext } from "./routeContext.ts";

export async function handleTerminalRoutes(ctx: RemoteRouteContext): Promise<boolean> {
  const { req, res, method, url, pathname, authed } = ctx;

  // --- Remote Interactive Terminal Endpoints ---
  if (method === "GET" && pathname === "/api/terminals") {
    if (!ctx.delegate.listTerminals) {
      sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      terminals: ctx.delegate.listTerminals(),
      allowWrite: ctx.isRemoteFullAccessAllowed(),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/terminals") {
    if (!ctx.delegate.createTerminal) {
      sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
      return true;
    }
    if (ctx.rejectFullAccessIfDisabled(res, authed, "POST /api/terminals")) {
      return true;
    }
    const body = await readJsonBody(req);
    const explicitCwd =
      typeof body.cwd === "string" && body.cwd.trim() ? body.cwd.trim() : undefined;
    const title =
      typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : null;
    let projectId =
      typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : null;
    const sessionId =
      typeof body.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : null;

    let candidateCwd = explicitCwd;
    if (!candidateCwd && sessionId) {
      const tr = await ctx.delegate.getSessionTranscript(sessionId).catch(() => null);
      let matchedSession = tr?.session && tr.session.id === sessionId ? tr.session : null;
      if (!matchedSession) {
        const allSessions = await ctx.delegate
          .listSessions({ includeArchived: true })
          .catch(() => []);
        matchedSession = allSessions.find((s) => s.id === sessionId) ?? null;
      }
      if (matchedSession) {
        if (!projectId && matchedSession.projectId) {
          projectId = matchedSession.projectId;
        }
        if (matchedSession.worktreePath?.trim()) {
          candidateCwd = matchedSession.worktreePath.trim();
        } else if (matchedSession.projectId && ctx.delegate.listProjects) {
          const projects = await ctx.delegate.listProjects().catch(() => []);
          const proj = projects.find((p) => p.id === matchedSession.projectId);
          if (proj?.rootPath?.trim()) {
            candidateCwd = proj.rootPath.trim();
          }
        }
      }
    } else if (!candidateCwd && projectId && ctx.delegate.listProjects) {
      const projects = await ctx.delegate.listProjects().catch(() => []);
      const proj = projects.find((p) => p.id === projectId);
      if (proj?.rootPath?.trim()) {
        candidateCwd = proj.rootPath.trim();
      }
    }

    let safeCwd: string | undefined;
    if (candidateCwd) {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: reject ASCII control characters in terminal cwd
      if (/[\x00-\x1f\x7f]/.test(candidateCwd) || /^(\\\\|\/\/)/.test(candidateCwd)) {
        sendJson(res, 400, {
          error: "Invalid terminal cwd: UNC paths and control characters are not allowed",
        });
        return true;
      }
      const resolved = path.resolve(candidateCwd);
      let isDir = false;
      try {
        isDir = fs.statSync(resolved).isDirectory();
      } catch {
        isDir = false;
      }
      if (!isDir) {
        sendJson(res, 400, { error: "Invalid terminal cwd: directory does not exist" });
        return true;
      }
      safeCwd = resolved;
    }
    const hasMeta = title !== null || projectId !== null || sessionId !== null;
    const created = await ctx.delegate.createTerminal(
      hasMeta ? { cwd: safeCwd ?? null, title, projectId, sessionId } : safeCwd,
    );
    ctx.delegate.onAudit?.(
      "lan.terminal_create",
      `Remote device "${authed.label}" opened terminal ${created.id}`,
      {
        deviceId: authed.id,
        terminalId: created.id,
        cwd: created.cwd,
        ...(sessionId ? { sessionId } : {}),
        ...(projectId ? { projectId } : {}),
      },
      "warn",
    );
    sendJson(res, 201, { ok: true, terminal: created });
    return true;
  }

  const termOutputMatch = pathname.match(/^\/api\/terminals\/([^/]+)\/output$/);
  if (method === "GET" && termOutputMatch?.[1]) {
    const readBuffer = ctx.delegate.getTerminalBuffer ?? ctx.delegate.getTerminalOutput;
    if (!readBuffer) {
      sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
      return true;
    }
    const termId = safeDecodePathParam(termOutputMatch[1]);
    const rawSinceSeq = url.searchParams.get("sinceSeq");
    let sinceSeq: number | null = null;
    if (rawSinceSeq !== null) {
      const trimmedSeq = rawSinceSeq.trim();
      if (/^\d+$/.test(trimmedSeq)) {
        const parsedSeq = Number.parseInt(trimmedSeq, 10);
        if (Number.isSafeInteger(parsedSeq) && parsedSeq >= 0) {
          sinceSeq = parsedSeq;
        }
      }
    }
    const out = readBuffer(termId, { sinceSeq });
    if (!out.ok) {
      sendJson(res, 404, { error: "Terminal not found" });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      id: termId,
      output: out.buffer,
      delta: out.delta ?? out.buffer,
      reset: out.reset ?? true,
      seq: out.seq ?? 0,
      running: out.running,
      exitCode: out.exitCode ?? null,
      cwd: out.cwd ?? null,
      detectedPorts: out.detectedPorts ?? [],
    });
    return true;
  }

  const termWriteMatch = pathname.match(/^\/api\/terminals\/([^/]+)\/write$/);
  if (method === "POST" && termWriteMatch?.[1]) {
    if (
      !ctx.delegate.writeTerminal &&
      !ctx.delegate.writeRawTerminal &&
      !ctx.delegate.renameTerminal
    ) {
      sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
      return true;
    }
    if (ctx.rejectFullAccessIfDisabled(res, authed, `POST ${pathname}`)) {
      return true;
    }
    const termId = safeDecodePathParam(termWriteMatch[1]);
    const body = await readJsonBody(req);
    const hasTitle = typeof body.title === "string";
    const hasAction =
      body.interrupt === true ||
      body.clear === true ||
      (typeof body.data === "string" && body.data.length > 0);
    if (hasTitle) {
      const trimmedTitle = (body.title as string).slice(0, 120);
      const renamed = ctx.delegate.renameTerminal?.(termId, trimmedTitle) ?? { ok: false };
      if (!hasAction) {
        if (!renamed.ok) {
          sendJson(res, 404, { error: "Terminal not found" });
          return true;
        }
        ctx.delegate.onAudit?.(
          "lan.terminal_rename",
          `Remote device "${authed.label}" renamed terminal ${termId}`,
          { deviceId: authed.id, terminalId: termId, title: trimmedTitle.trim() || null },
          "info",
        );
        sendJson(res, 200, { ok: true });
        return true;
      }
    }
    if (body.interrupt === true) {
      const ok = ctx.delegate.interruptTerminal?.(termId)?.ok ?? false;
      if (ok) {
        ctx.delegate.onAudit?.(
          "lan.terminal_interrupt",
          `Remote device "${authed.label}" sent Ctrl+C to terminal ${termId}`,
          { deviceId: authed.id, terminalId: termId },
          "warn",
        );
      }
      sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: "Terminal not running" });
      return true;
    }
    if (body.clear === true) {
      ctx.delegate.clearTerminalBuffer?.(termId);
      ctx.delegate.onAudit?.(
        "lan.terminal_clear",
        `Remote device "${authed.label}" cleared terminal ${termId} buffer`,
        { deviceId: authed.id, terminalId: termId },
        "info",
      );
      sendJson(res, 200, { ok: true });
      return true;
    }
    const data = typeof body.data === "string" ? body.data : "";
    if (!data || data.length > 4096) {
      sendJson(res, 400, { error: "Invalid terminal input (1..4096 chars required)" });
      return true;
    }
    const isRaw = body.raw === true;
    let result: { ok: boolean; error?: string } | undefined;
    if (isRaw) {
      if (ctx.delegate.writeRawTerminal) {
        result = ctx.delegate.writeRawTerminal(termId, data);
      } else if (ctx.delegate.writeTerminal) {
        result = ctx.delegate.writeTerminal(termId, data, { raw: true });
      }
    } else if (ctx.delegate.writeTerminal) {
      result = ctx.delegate.writeTerminal(termId, data);
    }
    if (!result) {
      sendJson(res, 501, { error: "Interactive terminal write is not configured" });
      return true;
    }
    if (!result.ok) {
      sendJson(res, 400, { error: result.error || "Failed to write terminal" });
      return true;
    }
    ctx.delegate.onAudit?.(
      "lan.terminal_write",
      `Remote device "${authed.label}" sent ${isRaw ? "raw input" : "command"} to terminal ${termId}`,
      {
        deviceId: authed.id,
        terminalId: termId,
        raw: isRaw,
        preview: data.slice(0, 120),
      },
      "warn",
    );
    sendJson(res, 200, { ok: true });
    return true;
  }

  const termDeleteMatch = pathname.match(/^\/api\/terminals\/([^/]+)$/);
  if (method === "DELETE" && termDeleteMatch?.[1]) {
    if (!ctx.delegate.closeTerminal) {
      sendJson(res, 501, { error: "Interactive terminal endpoint is not configured" });
      return true;
    }
    if (ctx.rejectFullAccessIfDisabled(res, authed, `DELETE ${pathname}`)) {
      return true;
    }
    const termId = safeDecodePathParam(termDeleteMatch[1]);
    ctx.delegate.closeTerminal(termId);
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}
