import type { IncomingMessage, ServerResponse } from "node:http";
import { ControlPlaneRpcRequestSchema, isRemoteReadOnlyRpcMethod } from "@agy-desktop/shared";
import { type ControlPlaneRouter, ControlPlaneRpcError } from "../controlPlaneRouter.ts";
import { readJsonBody, type StoredDevice, sendJson } from "./httpHelpers.ts";

function sanitizeInternalRpcErrorMessage(raw: string): string {
  // Strip stack trace lines and redact host filesystem paths before returning 5xx errors to remote clients
  const firstLine = (raw.split(/\r?\n/, 1)[0] ?? "").trim();
  const redacted = firstLine
    .replace(/[A-Za-z]:\\(?:[^\s"'`<>|*?]+\\)*[^\s"'`<>|*?]+/g, "<path>")
    .replace(/\\\\[A-Za-z0-9._-]+\\[^\s"'`<>|*?]+/g, "<path>")
    .replace(
      /(?:^|[\s(:="'`])(\/(?:Users|home|root|var|tmp|opt|etc|private|Volumes|mnt)\/[^\s"'`<>|),;]+)/g,
      (match, p1: string) => `${match.slice(0, match.length - p1.length)}<path>`,
    );
  const cleaned = redacted.trim();
  if (!cleaned) {
    return "Internal RPC execution error";
  }
  return cleaned.length > 240 ? `${cleaned.slice(0, 237)}...` : cleaned;
}

export interface ControlPlaneRpcRouteParams {
  method: string;
  pathname: string;
  req: IncomingMessage;
  res: ServerResponse;
  authed: StoredDevice;
  remoteIp: string;
  router: ControlPlaneRouter | null;
  isRemoteFullAccessAllowed: () => boolean;
  checkWriteRateLimit?: () => { allowed: boolean; retrySec?: number };
  checkReadRpcRateLimit?: () => { allowed: boolean; retrySec?: number };
  onAudit?: (
    action: string,
    summary: string,
    detail?: Record<string, unknown>,
    severity?: "info" | "warn" | "error",
  ) => void;
}

export async function handleControlPlaneRpcRoutes(
  params: ControlPlaneRpcRouteParams,
): Promise<boolean> {
  const { method, pathname, req, res, authed, remoteIp, router } = params;

  if (method === "GET" && pathname === "/api/rpc/methods") {
    if (!router) {
      sendJson(res, 503, {
        ok: false,
        error: {
          code: "RPC_UNAVAILABLE",
          message: "Unified Control-Plane RPC router is not attached",
        },
      });
      return true;
    }
    const allowRemoteFullAccess = params.isRemoteFullAccessAllowed();
    sendJson(res, 200, {
      methods: router.listRemoteMethods(allowRemoteFullAccess),
      allowRemoteFullAccess,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/rpc") {
    if (!router) {
      sendJson(res, 503, {
        ok: false,
        error: {
          code: "RPC_UNAVAILABLE",
          message: "Unified Control-Plane RPC router is not attached",
        },
      });
      return true;
    }
    const rawBody = await readJsonBody(req);
    const parsed = ControlPlaneRpcRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const writeRate = params.checkWriteRateLimit?.();
      if (writeRate && !writeRate.allowed) {
        res.setHeader("Retry-After", String(writeRate.retrySec ?? 1));
        sendJson(res, 429, { error: "Too many write requests. Please slow down." });
        return true;
      }
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "INVALID_RPC_REQUEST",
          message: parsed.error.issues[0]?.message ?? "Invalid RPC request payload",
        },
      });
      return true;
    }
    const isReadOnlyMethod = isRemoteReadOnlyRpcMethod(parsed.data.method);
    const rate = isReadOnlyMethod
      ? params.checkReadRpcRateLimit?.()
      : params.checkWriteRateLimit?.();
    if (rate && !rate.allowed) {
      res.setHeader("Retry-After", String(rate.retrySec ?? 1));
      sendJson(res, 429, {
        error: isReadOnlyMethod
          ? "Too many read RPC requests. Please slow down."
          : "Too many write requests. Please slow down.",
      });
      return true;
    }
    try {
      const result = await router.invoke(parsed.data.method, parsed.data.args, {
        transport: "http",
        allowRemoteFullAccess: params.isRemoteFullAccessAllowed(),
        deviceId: authed.id,
        ip: remoteIp,
        onBlocked: (info) => {
          params.onAudit?.(
            "lan.permission_escalation_blocked",
            `Blocked remote RPC "${info.method}" by "${authed.label}": ${info.reason}`,
            {
              deviceId: authed.id,
              ip: remoteIp,
              method: info.method,
              code: info.code,
            },
            "warn",
          );
        },
      });
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      if (err instanceof ControlPlaneRpcError) {
        sendJson(res, err.statusCode, {
          ok: false,
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return true;
      }
      const statusCode =
        err &&
        typeof err === "object" &&
        typeof (err as { statusCode?: unknown }).statusCode === "number"
          ? (err as { statusCode: number }).statusCode
          : 500;
      const rawMessage = err instanceof Error ? err.message : String(err);
      const safeMessage =
        statusCode >= 500 ? sanitizeInternalRpcErrorMessage(rawMessage) : rawMessage;
      sendJson(res, statusCode, {
        ok: false,
        error: {
          code: "RPC_EXECUTION_ERROR",
          message: safeMessage,
        },
      });
    }
    return true;
  }

  return false;
}
