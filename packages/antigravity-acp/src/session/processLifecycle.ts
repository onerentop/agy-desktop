import { AcpProcessHost, type AcpSessionSlot } from "../processHost.ts";
import { AcpAuthenticationRequiredError, isAcpAuthenticationRequiredError } from "../protocol.ts";
import { formatAcpMcpServers } from "./mcp.ts";
import { normalizeAdditionalDirs } from "./pathSecurity.ts";
import type {
  AcpHostCallbacks,
  AcpSessionAttachOptions,
  AcpSessionRuntimeOptions,
} from "./types.ts";

export interface RawAcpSessionResponse {
  sessionId: string;
  configOptions?: unknown;
  availableCommands?: unknown;
  modes?: unknown;
  models?: unknown;
  _meta?: unknown;
}

export function createDedicatedProcessHost(params: {
  options: AcpSessionRuntimeOptions;
  getBoundCwd: () => string;
  getBoundSessionId: () => string;
  getBoundCallbacks: () => AcpHostCallbacks;
  isClosed: () => boolean;
  hasAcpSession: () => boolean;
}): AcpProcessHost {
  const { options } = params;
  return new AcpProcessHost({
    binaryPath: options.binaryPath,
    profile: options.profile,
    authMethod: options.authMethod,
    backendId: options.backendId,
    backendKind: options.backendKind,
    spawnOverride: options.spawnOverride,
    configuredAuthMethodId: options.spawnOverride?.configuredAuthMethodId ?? null,
    apiKey: options.apiKey,
    vertexProject: options.vertexProject,
    vertexLocation: options.vertexLocation,
    vertexCredentialsPath: options.vertexCredentialsPath,
    networkProxy: options.networkProxy,
    includeDefaultCustomizations: options.includeDefaultCustomizations,
    agentName: options.agentName,
    additionalDirs: options.additionalDirs,
    customArgs: options.customArgs,
    cwd: params.getBoundCwd(),
    onUrlElicitation: (req) => {
      const cb = params.getBoundCallbacks();
      return cb.onUrlElicitation
        ? cb.onUrlElicitation(req)
        : Promise.resolve({ action: "decline" });
    },
    onAuthorizationUrl: (url) => {
      if (!params.isClosed()) {
        params.getBoundCallbacks().onEvent({ type: "auth_url", url });
      }
    },
    onUnexpectedExit: (_host, reason) => {
      const sessionId = params.getBoundSessionId();
      if (!params.isClosed() && !params.hasAcpSession() && sessionId) {
        params.getBoundCallbacks().onEvent({
          type: "runtime_status",
          sessionId,
          status: "error",
          message: reason,
        });
      }
    },
  });
}

export async function openOrResumeAcpSession(params: {
  host: AcpProcessHost;
  options: AcpSessionRuntimeOptions;
  binding: AcpSessionAttachOptions;
  createSlot: (acpSessionId: string) => AcpSessionSlot;
  setSuppressingLoadReplay: (value: boolean) => void;
}): Promise<{ sessionResp: RawAcpSessionResponse; appliedNativeSystemPrompt: string | null }> {
  const { host, options, binding, createSlot, setSuppressingLoadReplay } = params;
  const connection = host.connection;
  if (!connection) {
    throw new Error("ACP connection is not initialized");
  }

  const isGenericBackend =
    Boolean(options.spawnOverride) ||
    (options.backendKind !== undefined && options.backendKind !== "antigravity");
  const mcpFilterOptions =
    isGenericBackend && host.mcpCapabilities
      ? { allowHttp: host.mcpCapabilities.http, allowSse: host.mcpCapabilities.sse }
      : undefined;
  const acpMcpServers = formatAcpMcpServers(binding.mcpServers ?? [], mcpFilterOptions);
  const additionalDirectories = host.supportsAdditionalDirectories
    ? normalizeAdditionalDirs(binding.additionalDirs)
    : [];
  const extraDirField = additionalDirectories.length > 0 ? { additionalDirectories } : {};
  const trimmedSystemPromptAppend = binding.systemPromptAppend?.trim() ?? "";
  const sessionMetaField =
    host.supportsSystemPromptAppend && trimmedSystemPromptAppend
      ? { _meta: { antigravity: { systemPrompt: { append: trimmedSystemPromptAppend } } } }
      : {};
  const appliedNativeSystemPrompt =
    host.supportsSystemPromptAppend && trimmedSystemPromptAppend ? trimmedSystemPromptAppend : null;

  const createNewSessionOnce = async () => {
    try {
      return await connection.agent.request("session/new", {
        cwd: binding.cwd,
        mcpServers: acpMcpServers,
        ...extraDirField,
        ...sessionMetaField,
      });
    } catch (err) {
      if (isGenericBackend && acpMcpServers.some((s) => "type" in s)) {
        const stdioOnlyMcpServers = formatAcpMcpServers(binding.mcpServers ?? [], {
          allowHttp: false,
          allowSse: false,
        });
        return await connection.agent.request("session/new", {
          cwd: binding.cwd,
          mcpServers: stdioOnlyMcpServers,
          ...extraDirField,
          ...sessionMetaField,
        });
      }
      throw err;
    }
  };

  const authenticateAfterRequired = async (origErr: unknown): Promise<never | void> => {
    const backendId = options.backendId ?? options.backendKind ?? "acp";
    const methods = host.authMethods;
    const configuredId = options.spawnOverride?.configuredAuthMethodId?.trim() || null;
    const agentMethod =
      (configuredId
        ? methods.find((m) => m.id === configuredId && m.type === "agent")
        : undefined) ?? methods.find((m) => m.type === "agent");
    if (!agentMethod) {
      const msg = origErr instanceof Error ? origErr.message : String(origErr);
      throw new AcpAuthenticationRequiredError(backendId, methods, msg);
    }
    try {
      await host.authenticate(agentMethod.id);
    } catch (authErr) {
      const msg = authErr instanceof Error ? authErr.message : String(authErr);
      throw new AcpAuthenticationRequiredError(backendId, methods, msg);
    }
  };

  const createNewSessionWithAuthRetry = async (): Promise<RawAcpSessionResponse> => {
    try {
      return (await createNewSessionOnce()) as unknown as RawAcpSessionResponse;
    } catch (err) {
      if (!isAcpAuthenticationRequiredError(err)) {
        throw err;
      }
      await authenticateAfterRequired(err);
      try {
        return (await createNewSessionOnce()) as unknown as RawAcpSessionResponse;
      } catch (retryErr) {
        if (isAcpAuthenticationRequiredError(retryErr)) {
          const backendId = options.backendId ?? options.backendKind ?? "acp";
          const msg = retryErr instanceof Error ? retryErr.message : String(retryErr);
          throw new AcpAuthenticationRequiredError(backendId, host.authMethods, msg);
        }
        throw retryErr;
      }
    }
  };

  const tryResumeOrLoad = async (acpSid: string): Promise<RawAcpSessionResponse> => {
    const methodsToTry: Array<"session/load" | "session/resume"> = [];
    if (host.supportsResumeSession) methodsToTry.push("session/resume");
    if (host.supportsLoadSession) methodsToTry.push("session/load");
    if (methodsToTry.length === 0) {
      throw new Error("ACP host does not support session/resume or session/load");
    }

    const rawConn = connection.agent as unknown as {
      request: (method: string, params?: unknown) => Promise<Record<string, unknown>>;
    };
    const requestWithMcpFallback = async (method: "session/load" | "session/resume") => {
      const reqParams = {
        sessionId: acpSid,
        cwd: binding.cwd,
        mcpServers: acpMcpServers,
        ...extraDirField,
        ...sessionMetaField,
      };
      try {
        return await rawConn.request(method, reqParams);
      } catch (err) {
        if (
          isGenericBackend &&
          !isAcpAuthenticationRequiredError(err) &&
          acpMcpServers.some((s) => "type" in s)
        ) {
          const stdioOnlyMcpServers = formatAcpMcpServers(binding.mcpServers ?? [], {
            allowHttp: false,
            allowSse: false,
          });
          return await rawConn.request(method, {
            ...reqParams,
            mcpServers: stdioOnlyMcpServers,
          });
        }
        throw err;
      }
    };

    let lastErr: unknown;
    for (const method of methodsToTry) {
      // Register the session slot BEFORE calling `session/load` with history replay suppressed,
      // so replayed historical `session/update` frames are never buffered/truncated at 32 items
      // nor leaked into the next live turn's accumulator.
      const isLoad = method === "session/load";
      if (isLoad) {
        setSuppressingLoadReplay(true);
        host.registerSession(createSlot(acpSid));
      }
      try {
        const resumed = await requestWithMcpFallback(method);
        return {
          sessionId: acpSid,
          configOptions: resumed?.configOptions,
          availableCommands: resumed?.availableCommands,
          modes: resumed?.modes,
          models: resumed?.models,
          _meta: resumed?._meta,
        };
      } catch (err) {
        lastErr = err;
        if (isAcpAuthenticationRequiredError(err)) {
          await authenticateAfterRequired(err);
          try {
            const retried = await requestWithMcpFallback(method);
            return {
              sessionId: acpSid,
              configOptions: retried?.configOptions,
              availableCommands: retried?.availableCommands,
              modes: retried?.modes,
              models: retried?.models,
              _meta: retried?._meta,
            };
          } catch (retryErr) {
            if (isAcpAuthenticationRequiredError(retryErr)) {
              const backendId = options.backendId ?? options.backendKind ?? "acp";
              const msg = retryErr instanceof Error ? retryErr.message : String(retryErr);
              throw new AcpAuthenticationRequiredError(backendId, host.authMethods, msg);
            }
            throw retryErr;
          }
        }
        if (isLoad) {
          host.unregisterSession(acpSid);
        }
      } finally {
        if (isLoad) {
          setSuppressingLoadReplay(false);
        }
      }
    }
    throw lastErr;
  };

  let sessionResp: RawAcpSessionResponse;
  if (binding.resumeAcpSessionId) {
    try {
      sessionResp = await tryResumeOrLoad(binding.resumeAcpSessionId);
    } catch (resumeErr) {
      if (resumeErr instanceof AcpAuthenticationRequiredError) {
        throw resumeErr;
      }
      sessionResp = await createNewSessionWithAuthRetry();
    }
  } else {
    sessionResp = await createNewSessionWithAuthRetry();
  }

  return { sessionResp, appliedNativeSystemPrompt };
}

export async function bestEffortDeleteAcpSession(
  host: AcpProcessHost | null,
  acpSid: string | null,
): Promise<void> {
  if (!host || !acpSid || !host.supportsDeleteSession || !host.isRunning || !host.connection) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const rawConn = host.connection.agent as unknown as {
      request: (method: string, params?: unknown) => Promise<unknown>;
    };
    const reqPromise = rawConn.request("session/delete", { sessionId: acpSid });
    reqPromise.catch(() => {});
    await Promise.race([
      reqPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5_000);
      }),
    ]);
  } catch {
    // best-effort session deletion cleanup
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function bestEffortCloseAcpSession(
  host: AcpProcessHost,
  acpSid: string,
): Promise<void> {
  if (!host.supportsSessionClose || !host.isRunning || !host.connection) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const closePromise = host.connection.agent.request("session/close", { sessionId: acpSid });
    closePromise.catch(() => {});
    await Promise.race([
      closePromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 1000);
      }),
    ]);
  } catch {
    // ignore close race
  } finally {
    if (timer) clearTimeout(timer);
  }
}
