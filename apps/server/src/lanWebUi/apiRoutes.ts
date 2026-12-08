import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type AttachmentInput,
  type ComputerGrantNeededEvent,
  type ComputerUsePolicyState,
  isAnyOrchestratorModel,
  type OrchestratorSettings,
  type RemotePushConfig,
} from "@agy-desktop/shared";
import type { ControlPlaneRouter } from "../controlPlaneRouter.ts";
import {
  buildClearSessionCookie,
  HttpRequestError,
  MAX_ATTACHMENT_BODY_BYTES,
  MAX_ATTACHMENT_DECODED_BYTES,
  MAX_REMOTE_ATTACHMENT_CACHE,
  MAX_THOUGHT_TRANSLATE_CHARS,
  MAX_VOICE_AUDIO_BASE64_CHARS,
  MAX_VOICE_BODY_BYTES,
  MAX_VOICE_PROMPT_CHARS,
  readJsonBody,
  SSE_TICKET_TTL_MS,
  type StoredDevice,
  safeDecodePathParam,
  sendJson,
  sha256Buf,
} from "../remote/httpHelpers.ts";
import type { RemoteRouteContext } from "../remote/routeContext.ts";
import { handleControlPlaneRpcRoutes } from "../remote/rpcRoutes.ts";
import { handleSessionRoutes } from "../remote/sessionRoutes.ts";
import type { RemoteSseManager } from "../remote/sseManager.ts";
import { handleTerminalRoutes } from "../remote/terminalRoutes.ts";
import type { AuthAndRateLimitController } from "./authAndRateLimit.ts";
import type { DeviceAndPushStore } from "./deviceAndPushStore.ts";
import type { LanWebUiDelegate } from "./types.ts";

export interface AuthenticatedApiContext {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  url: URL;
  pathname: string;
  remoteIp: string;
  secureReq: boolean;
  authed: StoredDevice;
  boundPort: number;
  delegate: LanWebUiDelegate;
  store: DeviceAndPushStore;
  auth: AuthAndRateLimitController;
  sseManager: RemoteSseManager;
  controlPlaneRouter: ControlPlaneRouter | null;
  remoteAttachments: Map<
    string,
    { deviceId: string; attachment: AttachmentInput; createdAt: number }
  >;
  inFlightApprovals: Set<string>;
  inFlightWorkspaceOps: Set<string>;
  isRemoteFullAccessAllowed: () => boolean;
  rejectFullAccessIfDisabled: (
    res: ServerResponse,
    device: StoredDevice,
    action: string,
  ) => boolean;
  listDirectAccessUrls: () => string[];
  revokeDevice: (deviceId: string) => void;
  getPendingComputerGrantPrompt: () => ComputerGrantNeededEvent | null;
  setPendingComputerGrantPrompt: (ev: ComputerGrantNeededEvent | null) => void;
  getLastComputerActionLabel: () => string | null;
  setLastComputerActionLabel: (label: string | null) => void;
  isComputerGrantEffectivelyActive: (policy: ComputerUsePolicyState | null | undefined) => boolean;
}

export async function handleAuthenticatedApiRoutes(ctx: AuthenticatedApiContext): Promise<void> {
  const { req, res, method, url, pathname, remoteIp, secureReq, authed, delegate, store, auth } =
    ctx;

  if (method === "POST" && pathname === "/api/logout") {
    const body = await readJsonBody(req).catch(() => ({}) as Record<string, unknown>);
    const shouldRevoke = body.revoke !== false;
    if (shouldRevoke) {
      ctx.revokeDevice(authed.id);
    }
    delegate.onAudit?.(
      "lan.logout",
      `Device "${authed.label}" logged out`,
      { deviceId: authed.id, revoked: shouldRevoke },
      "info",
    );
    sendJson(res, 200, { ok: true }, { "Set-Cookie": buildClearSessionCookie(secureReq) });
    return;
  }

  if (method === "GET" && pathname === "/api/status") {
    sendJson(res, 200, {
      ok: true,
      deviceId: authed.id,
      label: authed.label,
      pairedAt: authed.pairedAt,
      allowRemoteFullAccess: ctx.isRemoteFullAccessAllowed(),
      directUrls: ctx.listDirectAccessUrls(),
      capabilities: {
        projects: Boolean(delegate.listProjects),
        models: Boolean(delegate.listModels),
        orchestratorSettings: Boolean(delegate.updateOrchestratorSettings),
        createSession: Boolean(delegate.createSession),
        updateSession: Boolean(delegate.updateSession),
        deleteSession: Boolean(delegate.deleteSession),
        forkSession: Boolean(delegate.forkSession),
        diff: Boolean(delegate.getSessionDiff),
        plans: Boolean(delegate.resolvePlan),
        approvals: Boolean(delegate.getAllPendingApprovals),
        translateThought: Boolean(delegate.translateThought),
        voiceTranscribe: Boolean(delegate.transcribeVoice),
        voiceSynthesize: Boolean(delegate.synthesizeSpeech),
        attachments: Boolean(delegate.saveRemoteAttachment),
        quota: Boolean(delegate.getQuotaStatus),
        promptQueue: Boolean(
          delegate.getQueuedPrompts && delegate.removeQueuedPrompt && delegate.steerQueuedPrompt,
        ),
        contextPicker: Boolean(delegate.searchSessionFiles || delegate.listSessionSkills),
        compact: Boolean(delegate.compactSession),
        snapshots: Boolean(delegate.listSessionSnapshots && delegate.rollbackSessionTurn),
        todos: Boolean(delegate.listSessionTodos),
        files: Boolean(delegate.listSessionFileTree && delegate.readSessionFile),
        toolImages: Boolean(delegate.readSessionImage),
        bgProcesses: Boolean(
          delegate.listBgProcesses && delegate.getBgProcessOutput && delegate.stopBgProcess,
        ),
        worktree: Boolean(delegate.probeProjectWorktree && delegate.createWorktreeSession),
        gitCommit: Boolean(delegate.commitSessionChanges),
        preview: Boolean(delegate.listPreviewTargets),
        visualRenders: Boolean(delegate.readVisualRender),
        computerUse: Boolean(
          delegate.getComputerPolicy &&
            delegate.grantComputerLease &&
            delegate.emergencyStopComputer,
        ),
        terminals: Boolean(delegate.listTerminals),
        remotePush: true,
        directBootstrap: true,
        unifiedRpc: Boolean(ctx.controlPlaneRouter),
      },
    });
    return;
  }

  if (
    await handleControlPlaneRpcRoutes({
      method,
      pathname,
      req,
      res,
      authed,
      remoteIp,
      router: ctx.controlPlaneRouter,
      isRemoteFullAccessAllowed: ctx.isRemoteFullAccessAllowed,
      checkWriteRateLimit: () => auth.checkWriteRateLimit(authed.id),
      checkReadRpcRateLimit: () => auth.checkReadRpcRateLimit(authed.id),
      onAudit: delegate.onAudit,
    })
  ) {
    return;
  }

  if (method === "POST" && pathname === "/api/direct-bootstrap") {
    const directUrls = ctx.listDirectAccessUrls();
    if (store.devices.has(authed.id)) {
      sendJson(res, 200, {
        ok: true,
        directUrls,
        reuseCurrentToken: true,
        deviceId: authed.id,
      });
      return;
    }
    const body = (await readJsonBody(req).catch(() => ({}))) as { label?: string };
    const rawLabel =
      typeof body.label === "string" && body.label.trim()
        ? body.label.trim()
        : authed.label || "AGY Mobile";
    const safeLabel = rawLabel.slice(0, 48);
    const directDeviceId = `direct-${authed.id}`;
    const directToken = crypto.randomBytes(32).toString("hex");
    const now = Date.now();
    const existing = store.devices.get(directDeviceId);
    const nextDevice: StoredDevice = {
      id: directDeviceId,
      label: `${safeLabel} (直连)`,
      userAgent: String(req.headers["user-agent"] ?? authed.userAgent ?? "").slice(0, 120),
      pairedAt: existing?.pairedAt ?? now,
      lastSeenAt: now,
      lastIp: remoteIp,
      tokenHash: sha256Buf(directToken),
    };
    store.devices.set(directDeviceId, nextDevice);
    store.persistDevices();
    delegate.onAudit?.(
      "lan.direct_bootstrap",
      `Issued direct LAN access token for "${nextDevice.label}"`,
      { sourceDeviceId: authed.id, directDeviceId, directUrlCount: directUrls.length },
      "info",
    );
    sendJson(res, 200, {
      ok: true,
      directUrls,
      reuseCurrentToken: false,
      directToken,
      deviceId: directDeviceId,
    });
    return;
  }

  if (method === "GET" && pathname === "/api/push-settings") {
    sendJson(res, 200, { ok: true, push: store.getPublicPushConfig() });
    return;
  }

  if (method === "PUT" && pathname === "/api/push-settings") {
    if (ctx.rejectFullAccessIfDisabled(res, authed, "PUT /api/push-settings")) {
      return;
    }
    const body = (await readJsonBody(req)) as Partial<RemotePushConfig> & {
      clearWebhookSecret?: boolean;
      clearNtfyToken?: boolean;
    };
    // Remote clients receive a redacted empty webhookSecret; preserve stored secret unless
    // a non-empty replacement or explicit clearWebhookSecret=true is sent.
    const sanitizedPatch: Partial<RemotePushConfig> = { ...body };
    if (
      sanitizedPatch.webhookSecret !== undefined &&
      !sanitizedPatch.webhookSecret.trim() &&
      body.clearWebhookSecret !== true
    ) {
      delete sanitizedPatch.webhookSecret;
    }
    if (
      sanitizedPatch.ntfyToken !== undefined &&
      !sanitizedPatch.ntfyToken.trim() &&
      body.clearNtfyToken !== true
    ) {
      delete sanitizedPatch.ntfyToken;
    }
    let nextPush: RemotePushConfig;
    try {
      nextPush = store.setPushConfig(sanitizedPatch);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Invalid push settings",
      });
      return;
    }
    void Promise.resolve(delegate.onPushConfigChanged?.(nextPush)).catch(() => {});
    sendJson(res, 200, { ok: true, push: store.getPublicPushConfig() });
    return;
  }

  if (method === "POST" && pathname === "/api/push-settings/test") {
    const body = await readJsonBody(req);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const barkUrl = typeof body.barkUrl === "string" ? body.barkUrl.trim() : "";
    const ntfyUrl = typeof body.ntfyUrl === "string" ? body.ntfyUrl.trim() : "";
    // Custom target overrides can probe arbitrary URLs; require remote full access (saved-config test remains allowed)
    if (
      (webhookUrl || barkUrl || ntfyUrl) &&
      ctx.rejectFullAccessIfDisabled(res, authed, "push_settings_test_override")
    ) {
      return;
    }
    const result = ntfyUrl
      ? await store.testPush({
          ntfyUrl,
          ntfyToken:
            typeof body.ntfyToken === "string" && body.ntfyToken.trim()
              ? body.ntfyToken.trim()
              : undefined,
          privacySilentMode:
            typeof body.privacySilentMode === "boolean" ? body.privacySilentMode : undefined,
        })
      : webhookUrl
        ? await store.testPush({
            webhookUrl,
            webhookType:
              body.webhookType === "dingtalk" ||
              body.webhookType === "wecom" ||
              body.webhookType === "generic"
                ? body.webhookType
                : undefined,
            webhookSecret:
              typeof body.webhookSecret === "string" && body.webhookSecret.trim()
                ? body.webhookSecret.trim()
                : undefined,
          })
        : await store.testPush(barkUrl || undefined);
    sendJson(res, result.ok ? 200 : 400, result);
    return;
  }

  if (method === "POST" && pathname === "/api/events/ticket") {
    const ticket = ctx.sseManager.issueTicket(authed.id);
    sendJson(res, 200, { ticket, expiresInMs: SSE_TICKET_TTL_MS });
    return;
  }

  if (method === "GET" && pathname === "/api/events") {
    ctx.sseManager.attachClient(req, res, authed.id);
    return;
  }

  if (method === "GET" && pathname === "/api/projects") {
    if (!delegate.listProjects) {
      sendJson(res, 501, { error: "Projects endpoint is not configured" });
      return;
    }
    const projects = await delegate.listProjects();
    sendJson(res, 200, projects);
    return;
  }

  const worktreeProbeMatch = pathname.match(/^\/api\/projects\/([^/]+)\/worktree\/probe$/);
  if (method === "GET" && worktreeProbeMatch?.[1]) {
    if (!delegate.probeProjectWorktree) {
      sendJson(res, 501, { error: "Worktree probe endpoint is not configured" });
      return;
    }
    const projectId = safeDecodePathParam(worktreeProbeMatch[1]);
    const probe = await delegate.probeProjectWorktree(projectId);
    if (!probe) {
      sendJson(res, 404, { error: "Project not found" });
      return;
    }
    sendJson(res, 200, probe);
    return;
  }

  if (method === "GET" && pathname === "/api/models") {
    if (!delegate.listModels) {
      sendJson(res, 501, { error: "Models endpoint is not configured" });
      return;
    }
    const models = await delegate.listModels();
    sendJson(res, 200, models);
    return;
  }

  if ((method === "PATCH" || method === "POST") && pathname === "/api/models/orchestrator") {
    if (ctx.rejectFullAccessIfDisabled(res, authed, `${method} /api/models/orchestrator`)) {
      return;
    }
    if (!delegate.updateOrchestratorSettings) {
      sendJson(res, 501, { error: "Orchestrator settings endpoint is not configured" });
      return;
    }
    await handleUpdateOrchestratorSettings(req, res, delegate.updateOrchestratorSettings);
    return;
  }

  if (method === "GET" && pathname === "/api/approvals") {
    if (!delegate.getAllPendingApprovals) {
      sendJson(res, 501, { error: "Approvals aggregation endpoint is not configured" });
      return;
    }
    const approvals = await delegate.getAllPendingApprovals();
    sendJson(res, 200, approvals);
    return;
  }

  if (method === "GET" && pathname === "/api/computer/status") {
    if (!delegate.getComputerPolicy) {
      sendJson(res, 501, { error: "Computer Use endpoint is not configured" });
      return;
    }
    const policy = await delegate.getComputerPolicy();
    const now = Date.now();
    const pendingPrompt = ctx.getPendingComputerGrantPrompt();
    if (pendingPrompt && now - pendingPrompt.timestamp > 120_000) {
      ctx.setPendingComputerGrantPrompt(null);
    }
    if (ctx.isComputerGrantEffectivelyActive(policy)) {
      ctx.setPendingComputerGrantPrompt(null);
    }
    sendJson(res, 200, {
      policy,
      pendingGrantPrompt: ctx.getPendingComputerGrantPrompt(),
      lastActionLabel: ctx.getLastComputerActionLabel(),
      emergencyShortcut: delegate.getComputerEmergencyShortcut?.() ?? "CommandOrControl+Shift+F12",
    });
    return;
  }

  if (method === "POST" && pathname === "/api/computer/grant") {
    if (!delegate.grantComputerLease) {
      sendJson(res, 501, { error: "Computer Use grant endpoint is not configured" });
      return;
    }
    if (ctx.rejectFullAccessIfDisabled(res, authed, "POST /api/computer/grant")) {
      return;
    }
    const body = await readJsonBody(req);
    const sessionId =
      typeof body.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : null;
    const maxSteps =
      typeof body.maxSteps === "number" && Number.isFinite(body.maxSteps)
        ? Math.max(1, Math.min(200, Math.round(body.maxSteps)))
        : undefined;
    const ttlSeconds =
      typeof body.ttlSeconds === "number" && Number.isFinite(body.ttlSeconds)
        ? Math.max(15, Math.min(3600, Math.round(body.ttlSeconds)))
        : undefined;
    const policy = await delegate.grantComputerLease({
      sessionId,
      maxSteps,
      ttlSeconds,
    });
    ctx.setPendingComputerGrantPrompt(null);
    delegate.onAudit?.(
      "lan.computer_grant",
      `Remote device ${authed.label} granted Computer Use lease`,
      { deviceId: authed.id, sessionId, maxSteps, ttlSeconds },
      "warn",
    );
    sendJson(res, 200, { ok: true, policy });
    return;
  }

  if (method === "POST" && pathname === "/api/computer/emergency-stop") {
    if (!delegate.emergencyStopComputer) {
      sendJson(res, 501, { error: "Computer Use stop endpoint is not configured" });
      return;
    }
    const policy = await delegate.emergencyStopComputer();
    ctx.setPendingComputerGrantPrompt(null);
    ctx.setLastComputerActionLabel(null);
    delegate.onAudit?.(
      "lan.computer_emergency_stop",
      `Remote device ${authed.label} triggered Computer Use emergency stop`,
      { deviceId: authed.id },
      "warn",
    );
    sendJson(res, 200, { ok: true, policy });
    return;
  }

  if (method === "POST" && pathname === "/api/thoughts/translate") {
    if (!delegate.translateThought) {
      sendJson(res, 501, { error: "Thought translation endpoint is not configured" });
      return;
    }
    const body = await readJsonBody(req);
    const text = typeof body.text === "string" ? body.text : "";
    if (!text.trim()) {
      sendJson(res, 400, { error: "Thought text is required" });
      return;
    }
    if (text.length > MAX_THOUGHT_TRANSLATE_CHARS) {
      sendJson(res, 400, { error: "Thought text exceeds maximum allowed length" });
      return;
    }
    const rawLang =
      typeof body.targetLang === "string" && body.targetLang.trim()
        ? body.targetLang.trim()
        : "zh-CN";
    if (!/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(rawLang)) {
      sendJson(res, 400, { error: "Invalid targetLang" });
      return;
    }
    const translated = await delegate.translateThought(text, rawLang);
    sendJson(res, 200, translated);
    return;
  }

  if (method === "POST" && pathname === "/api/voice/transcribe") {
    if (!delegate.transcribeVoice) {
      sendJson(res, 501, { error: "Voice transcription endpoint is not configured" });
      return;
    }
    const body = await readJsonBody(req, MAX_VOICE_BODY_BYTES);
    const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
    if (!audioBase64) {
      sendJson(res, 400, { error: "audioBase64 is required" });
      return;
    }
    if (audioBase64.length > MAX_VOICE_AUDIO_BASE64_CHARS) {
      sendJson(res, 413, { error: "Audio payload exceeds maximum allowed size" });
      return;
    }
    const mimeType =
      typeof body.mimeType === "string" && body.mimeType.trim()
        ? body.mimeType.trim().slice(0, 64)
        : "audio/wav";
    let language: string | undefined;
    if (body.language !== undefined && body.language !== null && body.language !== "") {
      if (typeof body.language !== "string") {
        sendJson(res, 400, { error: "Invalid language" });
        return;
      }
      const cleanLang = body.language.trim();
      if (
        cleanLang.toLowerCase() !== "auto" &&
        !/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})*$/.test(cleanLang)
      ) {
        sendJson(res, 400, { error: "Invalid language" });
        return;
      }
      language = cleanLang;
    }
    let prompt: string | undefined;
    if (typeof body.prompt === "string" && body.prompt.trim()) {
      prompt = body.prompt.trim().slice(0, MAX_VOICE_PROMPT_CHARS);
    }
    try {
      const result = await delegate.transcribeVoice({
        audioBase64,
        mimeType,
        language,
        prompt,
      });
      sendJson(res, 200, result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Voice transcription failed";
      sendJson(res, 503, { error: message });
    }
    return;
  }

  if (method === "POST" && pathname === "/api/voice/synthesize") {
    if (!delegate.synthesizeSpeech) {
      sendJson(res, 501, { error: "Voice synthesis endpoint is not configured" });
      return;
    }
    const body = await readJsonBody(req);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      sendJson(res, 400, { error: "text is required" });
      return;
    }
    if (text.length > 4000) {
      sendJson(res, 413, { error: "Text exceeds maximum synthesis length (4000 chars)" });
      return;
    }
    const voice =
      typeof body.voice === "string" && body.voice.trim()
        ? body.voice.trim().slice(0, 128)
        : undefined;
    const rate =
      typeof body.rate === "number" && Number.isFinite(body.rate)
        ? Math.max(0.5, Math.min(2.0, body.rate))
        : undefined;
    try {
      const result = await delegate.synthesizeSpeech({ text, voice, rate });
      sendJson(res, result.ok ? 200 : 503, result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Voice synthesis failed";
      sendJson(res, 503, { ok: false, error: message });
    }
    return;
  }

  if (method === "GET" && pathname === "/api/quota") {
    if (!delegate.getQuotaStatus) {
      sendJson(res, 501, { error: "Quota endpoint is not configured" });
      return;
    }
    const force = url.searchParams.get("force") === "1" || url.searchParams.get("force") === "true";
    try {
      const quota = await delegate.getQuotaStatus({ force });
      sendJson(res, 200, quota);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to fetch quota status";
      sendJson(res, 503, { error: message });
    }
    return;
  }

  if (method === "POST" && pathname === "/api/attachments/upload") {
    if (!delegate.saveRemoteAttachment) {
      sendJson(res, 501, { error: "Remote attachment upload is not configured" });
      return;
    }
    const body = await readJsonBody(req, MAX_ATTACHMENT_BODY_BYTES);
    const rawName = typeof body.name === "string" ? body.name.trim() : "";
    const rawMime = typeof body.mimeType === "string" ? body.mimeType.trim().toLowerCase() : "";
    let dataBase64 = typeof body.dataBase64 === "string" ? body.dataBase64.trim() : "";
    if (dataBase64.startsWith("data:")) {
      const commaIdx = dataBase64.indexOf(",");
      if (commaIdx !== -1) {
        dataBase64 = dataBase64.slice(commaIdx + 1).trim();
      }
    }
    if (!dataBase64) {
      sendJson(res, 400, { error: "dataBase64 is required" });
      return;
    }
    const maxB64Chars = Math.ceil((MAX_ATTACHMENT_DECODED_BYTES * 4) / 3) + 32;
    if (dataBase64.length > maxB64Chars) {
      sendJson(res, 413, { error: "Attachment exceeds 1.3MB mobile transfer limit" });
      return;
    }
    const bytes = Buffer.from(dataBase64, "base64");
    if (bytes.length === 0) {
      sendJson(res, 400, { error: "Attachment payload is empty" });
      return;
    }
    if (bytes.length > MAX_ATTACHMENT_DECODED_BYTES) {
      sendJson(res, 413, { error: "Attachment exceeds 1.3MB mobile transfer limit" });
      return;
    }
    const mimeType = rawMime || "application/octet-stream";
    const explicitType = body.type === "image" || body.type === "file" ? body.type : null;
    const kind: "image" | "file" =
      explicitType ?? (mimeType.startsWith("image/") ? "image" : "file");
    const safeName = (rawName || (kind === "image" ? "image.jpg" : "attachment.txt")).slice(0, 120);

    const saved = await delegate.saveRemoteAttachment({
      name: safeName,
      mimeType,
      bytes,
      type: kind,
    });
    const attachmentId = crypto.randomUUID();
    while (ctx.remoteAttachments.size >= MAX_REMOTE_ATTACHMENT_CACHE) {
      const oldestKey = ctx.remoteAttachments.keys().next().value;
      if (!oldestKey) break;
      const evicted = ctx.remoteAttachments.get(oldestKey);
      ctx.remoteAttachments.delete(oldestKey);
      if (evicted?.attachment.path && delegate.deleteRemoteAttachment) {
        try {
          void Promise.resolve(delegate.deleteRemoteAttachment(evicted.attachment.path)).catch(
            () => {},
          );
        } catch {
          // Ignore best-effort orphan attachment cleanup errors
        }
      }
    }
    ctx.remoteAttachments.set(attachmentId, {
      deviceId: authed.id,
      attachment: saved,
      createdAt: Date.now(),
    });
    sendJson(res, 200, {
      id: attachmentId,
      name: saved.name,
      mimeType: saved.mimeType,
      type: saved.type,
      sizeBytes: bytes.length,
    });
    return;
  }

  const routeCtx: RemoteRouteContext = {
    req,
    res,
    method,
    url,
    pathname,
    remoteIp,
    authed,
    delegate,
    boundPort: ctx.boundPort,
    allowedPreviewPorts: auth.allowedPreviewPorts,
    inFlightApprovals: ctx.inFlightApprovals,
    inFlightWorkspaceOps: ctx.inFlightWorkspaceOps,
    remoteAttachments: ctx.remoteAttachments,
    isRemoteFullAccessAllowed: ctx.isRemoteFullAccessAllowed,
    rejectFullAccessIfDisabled: ctx.rejectFullAccessIfDisabled,
    pruneExpiredPreviewPorts: (now) => auth.pruneExpiredPreviewPorts(now),
    isAllowedPreviewPort: (port, now) => auth.isAllowedPreviewPort(port, now),
    proxyLocalPreview: (port, subPath, searchParams, proxyRes) =>
      auth.proxyLocalPreview(port, subPath, searchParams, proxyRes),
  };

  if (await handleSessionRoutes(routeCtx)) return;
  if (await handleTerminalRoutes(routeCtx)) return;

  sendJson(res, 404, { error: "API route not found" });
}

async function handleUpdateOrchestratorSettings(
  req: IncomingMessage,
  res: ServerResponse,
  updateOrchestratorSettings: NonNullable<LanWebUiDelegate["updateOrchestratorSettings"]>,
): Promise<void> {
  const body = await readJsonBody(req);
  const isStrOrNullOrUndef = (v: unknown) => v === undefined || v === null || typeof v === "string";
  const VALID_ORCH_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
  const normalizeModelIdField = (rawVal: unknown, fieldName: string): string | null | undefined => {
    if (rawVal === undefined) return undefined;
    if (rawVal === null) return null;
    if (typeof rawVal !== "string") {
      throw new HttpRequestError(400, `Invalid ${fieldName}: must be string or null`);
    }
    const trimmed = rawVal.trim();
    if (!trimmed) return null;
    if (trimmed.length > 128) {
      throw new HttpRequestError(400, `Invalid ${fieldName}: exceeds maximum length`);
    }
    if (isAnyOrchestratorModel(trimmed)) {
      throw new HttpRequestError(
        400,
        `Invalid ${fieldName}: virtual or cloud orchestrator model cannot be used as Planner/Executor`,
      );
    }
    return trimmed;
  };
  const normalizeEffortField = (rawVal: unknown, fieldName: string): string | null | undefined => {
    if (rawVal === undefined) return undefined;
    if (rawVal === null) return null;
    if (typeof rawVal !== "string") {
      throw new HttpRequestError(400, `Invalid ${fieldName}: must be string or null`);
    }
    const trimmed = rawVal.trim().toLowerCase();
    if (!trimmed) return null;
    if (!VALID_ORCH_EFFORTS.has(trimmed)) {
      throw new HttpRequestError(400, `Invalid ${fieldName}: unsupported reasoning level`);
    }
    return trimmed;
  };
  const normalizeBackendIdField = (
    rawVal: unknown,
    fieldName: string,
  ): string | null | undefined => {
    if (rawVal === undefined) return undefined;
    if (rawVal === null) return null;
    if (typeof rawVal !== "string") {
      throw new HttpRequestError(400, `Invalid ${fieldName}: must be string or null`);
    }
    const trimmed = rawVal.trim();
    if (!trimmed) return null;
    if (trimmed.length > 128) {
      throw new HttpRequestError(400, `Invalid ${fieldName}: exceeds maximum length`);
    }
    return trimmed;
  };

  let orchestratorSettings: Partial<OrchestratorSettings> | undefined;
  if (body.orchestratorSettings !== undefined) {
    if (
      !body.orchestratorSettings ||
      typeof body.orchestratorSettings !== "object" ||
      Array.isArray(body.orchestratorSettings)
    ) {
      sendJson(res, 400, { error: "Invalid orchestratorSettings payload" });
      return;
    }
    const raw = body.orchestratorSettings as Record<string, unknown>;
    if (
      !isStrOrNullOrUndef(raw.plannerBackendId) ||
      !isStrOrNullOrUndef(raw.plannerModelId) ||
      !isStrOrNullOrUndef(raw.plannerThoughtLevel) ||
      !isStrOrNullOrUndef(raw.executorBackendId) ||
      !isStrOrNullOrUndef(raw.executorModelId) ||
      !isStrOrNullOrUndef(raw.executorThoughtLevel)
    ) {
      sendJson(res, 400, { error: "Invalid orchestratorSettings field types" });
      return;
    }
    const plannerBackendId = normalizeBackendIdField(raw.plannerBackendId, "plannerBackendId");
    const plannerModelId = normalizeModelIdField(raw.plannerModelId, "plannerModelId");
    const plannerThoughtLevel = normalizeEffortField(
      raw.plannerThoughtLevel,
      "plannerThoughtLevel",
    );
    const executorBackendId = normalizeBackendIdField(raw.executorBackendId, "executorBackendId");
    const executorModelId = normalizeModelIdField(raw.executorModelId, "executorModelId");
    const executorThoughtLevel = normalizeEffortField(
      raw.executorThoughtLevel,
      "executorThoughtLevel",
    );
    orchestratorSettings = {
      ...(plannerBackendId !== undefined ? { plannerBackendId } : {}),
      ...(plannerModelId !== undefined ? { plannerModelId } : {}),
      ...(plannerThoughtLevel !== undefined ? { plannerThoughtLevel } : {}),
      ...(executorBackendId !== undefined ? { executorBackendId } : {}),
      ...(executorModelId !== undefined ? { executorModelId } : {}),
      ...(executorThoughtLevel !== undefined ? { executorThoughtLevel } : {}),
    };
  }

  let sessionId: string | null | undefined;
  let sessionOverride:
    | {
        plannerBackendId?: string | null;
        plannerModelId?: string | null;
        plannerThoughtLevel?: string | null;
      }
    | null
    | undefined;
  if (body.sessionId !== undefined) {
    if (body.sessionId === null) {
      sessionId = null;
    } else if (typeof body.sessionId === "string") {
      const trimmedSid = body.sessionId.trim();
      if (trimmedSid.length > 128) {
        sendJson(res, 400, { error: "Invalid sessionId: exceeds maximum length" });
        return;
      }
      sessionId = trimmedSid || null;
    } else {
      sendJson(res, 400, { error: "Invalid sessionId" });
      return;
    }
  }
  if (body.sessionOverride !== undefined) {
    if (body.sessionOverride === null) {
      sessionOverride = null;
    } else if (typeof body.sessionOverride === "object" && !Array.isArray(body.sessionOverride)) {
      const rawOv = body.sessionOverride as Record<string, unknown>;
      if (
        !isStrOrNullOrUndef(rawOv.plannerBackendId) ||
        !isStrOrNullOrUndef(rawOv.plannerModelId) ||
        !isStrOrNullOrUndef(rawOv.plannerThoughtLevel)
      ) {
        sendJson(res, 400, { error: "Invalid sessionOverride field types" });
        return;
      }
      const ovPlannerBackendId = normalizeBackendIdField(
        rawOv.plannerBackendId,
        "sessionOverride.plannerBackendId",
      );
      const ovPlannerModelId = normalizeModelIdField(
        rawOv.plannerModelId,
        "sessionOverride.plannerModelId",
      );
      const ovPlannerThoughtLevel = normalizeEffortField(
        rawOv.plannerThoughtLevel,
        "sessionOverride.plannerThoughtLevel",
      );
      sessionOverride = {
        ...(ovPlannerBackendId !== undefined ? { plannerBackendId: ovPlannerBackendId } : {}),
        plannerModelId: ovPlannerModelId ?? null,
        plannerThoughtLevel: ovPlannerThoughtLevel ?? null,
      };
    } else {
      sendJson(res, 400, { error: "Invalid sessionOverride payload" });
      return;
    }
  }

  if (sessionOverride !== undefined && sessionOverride !== null && !sessionId) {
    sendJson(res, 400, { error: "sessionId is required when setting sessionOverride" });
    return;
  }

  const updated = await updateOrchestratorSettings({
    orchestratorSettings,
    sessionId,
    sessionOverride,
  });
  sendJson(res, 200, updated);
}
