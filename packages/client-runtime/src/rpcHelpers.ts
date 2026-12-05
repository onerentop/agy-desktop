import type { ControlPlaneRpcResponse } from "@agy-desktop/shared";

export interface ParseControlPlaneRpcResponseInput {
  status: number;
  httpOk?: boolean;
  parsed: unknown;
  parsedOk?: boolean;
  fallbackErrorMessage?: string;
  requireEnvelope?: boolean;
}

export type ParsedControlPlaneRpcResponse<TResult = unknown> =
  | {
      ok: true;
      result: TResult;
    }
  | {
      ok: false;
      status: number;
      code?: string;
      message: string;
      isAuthRequired: boolean;
    };

export function isControlPlaneRpcResponse(value: unknown): value is ControlPlaneRpcResponse {
  if (typeof value !== "object" || value === null || !("ok" in value)) {
    return false;
  }
  const ok = (value as { ok: unknown }).ok;
  return ok === true || ok === false;
}

export function extractControlPlaneErrorMessage(parsed: unknown, fallback: string): string {
  if (parsed && typeof parsed === "object") {
    if ("error" in parsed) {
      const val = (parsed as { error?: unknown }).error;
      if (typeof val === "string" && val.trim()) {
        return val.trim();
      }
      if (val && typeof val === "object" && "message" in val) {
        const msg = (val as { message?: unknown }).message;
        if (typeof msg === "string" && msg.trim()) {
          return msg.trim();
        }
      }
    }
    if ("message" in parsed) {
      const msg = (parsed as { message?: unknown }).message;
      if (typeof msg === "string" && msg.trim()) {
        return msg.trim();
      }
    }
  }
  return fallback;
}

export function parseControlPlaneRpcResponse<TResult = unknown>(
  input: ParseControlPlaneRpcResponseInput,
): ParsedControlPlaneRpcResponse<TResult> {
  const { status, parsed, parsedOk = true, fallbackErrorMessage, requireEnvelope = false } = input;
  const httpOk = input.httpOk ?? (status >= 200 && status < 300);

  if (status === 401) {
    const message =
      isControlPlaneRpcResponse(parsed) && !parsed.ok
        ? parsed.error.message || "Authentication required"
        : extractControlPlaneErrorMessage(
            parsed,
            fallbackErrorMessage ?? "Authentication required",
          );
    return {
      ok: false,
      status: 401,
      code: isControlPlaneRpcResponse(parsed) && !parsed.ok ? parsed.error.code : "UNAUTHORIZED",
      message,
      isAuthRequired: true,
    };
  }

  if (isControlPlaneRpcResponse(parsed)) {
    if (parsed.ok) {
      return {
        ok: true,
        result: parsed.result as TResult,
      };
    }
    const errStatus =
      typeof parsed.error.statusCode === "number"
        ? parsed.error.statusCode
        : status >= 400
          ? status
          : 500;
    return {
      ok: false,
      status: errStatus,
      code: parsed.error.code,
      message: parsed.error.message || `RPC failed (${parsed.error.code})`,
      isAuthRequired: false,
    };
  }

  if (!httpOk) {
    return {
      ok: false,
      status,
      message: extractControlPlaneErrorMessage(
        parsed,
        fallbackErrorMessage ?? `RPC request failed (HTTP ${status})`,
      ),
      isAuthRequired: false,
    };
  }

  if (!parsedOk) {
    return {
      ok: false,
      status,
      message: `Unexpected non-JSON RPC response (HTTP ${status})`,
      isAuthRequired: false,
    };
  }

  if (requireEnvelope) {
    const errStatus =
      parsed &&
      typeof parsed === "object" &&
      "error" in parsed &&
      typeof (parsed as { error?: unknown }).error === "object" &&
      (parsed as { error?: { statusCode?: unknown } }).error !== null &&
      typeof (parsed as { error?: { statusCode?: unknown } }).error?.statusCode === "number"
        ? (parsed as { error: { statusCode: number } }).error.statusCode
        : 500;
    return {
      ok: false,
      status: errStatus,
      message: extractControlPlaneErrorMessage(
        parsed,
        fallbackErrorMessage ?? `RPC request failed (HTTP ${status})`,
      ),
      isAuthRequired: false,
    };
  }

  return {
    ok: true,
    result: parsed as TResult,
  };
}
