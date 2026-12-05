import {
  AGY_RPC_IPC_CHANNEL,
  type ControlPlaneRpcRequest,
  ControlPlaneRpcRequestSchema,
  evaluateRemoteRpcAccess,
} from "@agy-desktop/shared";
import { assertTrustedIpcSender } from "./ipc/context.ts";

export { AGY_RPC_IPC_CHANNEL, ControlPlaneRpcRequestSchema };

export type TrustedIpcEvent = Parameters<typeof assertTrustedIpcSender>[0];

export type ControlPlaneMethodHandler = (
  ev: TrustedIpcEvent | undefined,
  // biome-ignore lint/suspicious/noExplicitAny: RPC handlers declare domain-specific positional arguments
  ...args: any[]
) => unknown | Promise<unknown>;

export type ControlPlaneCallerContext =
  | {
      transport: "electron";
      ipcEvent?: TrustedIpcEvent;
    }
  | {
      transport: "http";
      allowRemoteFullAccess: boolean;
      deviceId?: string;
      ip?: string;
      onBlocked?: (info: { method: string; code: string; reason: string }) => void;
    };

export class ControlPlaneRpcError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "ControlPlaneRpcError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function parseControlPlaneRpcRequest(raw: unknown): ControlPlaneRpcRequest {
  return ControlPlaneRpcRequestSchema.parse(raw);
}

export class ControlPlaneRouter {
  private readonly handlers = new Map<string, ControlPlaneMethodHandler>();
  private readonly onWarning?: (message: string) => void;

  constructor(options?: { onWarning?: (message: string) => void }) {
    this.onWarning = options?.onWarning;
  }

  register(method: string, handler: ControlPlaneMethodHandler): void {
    const normalized = method.trim();
    if (!normalized) {
      throw new Error("ControlPlaneRouter: RPC method name must be a non-empty string.");
    }
    if (this.handlers.has(normalized)) {
      const msg = `[ControlPlaneRouter] Duplicate RPC method registration "${normalized}"; overwriting existing handler.`;
      if (this.onWarning) {
        this.onWarning(msg);
      } else {
        console.warn(msg);
      }
    }
    this.handlers.set(normalized, handler);
  }

  has(method: string): boolean {
    return this.handlers.has(method);
  }

  listMethods(): string[] {
    return Array.from(this.handlers.keys()).sort();
  }

  listRemoteMethods(allowRemoteFullAccess: boolean): string[] {
    return this.listMethods().filter(
      (method) => evaluateRemoteRpcAccess(method, allowRemoteFullAccess).allowed,
    );
  }

  async invoke(
    method: string,
    args: unknown[],
    caller: ControlPlaneCallerContext,
  ): Promise<unknown> {
    if (caller.transport === "electron") {
      assertTrustedIpcSender(caller.ipcEvent);
      const handler = this.handlers.get(method);
      if (!handler) {
        throw new ControlPlaneRpcError(404, "METHOD_NOT_FOUND", `Unknown RPC method: "${method}".`);
      }
      return await handler(caller.ipcEvent, ...args);
    }

    const access = evaluateRemoteRpcAccess(method, caller.allowRemoteFullAccess);
    if (!access.allowed) {
      caller.onBlocked?.({
        method,
        code: access.code,
        reason: access.reason,
      });
      throw new ControlPlaneRpcError(access.statusCode, access.code, access.reason);
    }

    const handler = this.handlers.get(method);
    if (!handler) {
      throw new ControlPlaneRpcError(404, "METHOD_NOT_FOUND", `Unknown RPC method: "${method}".`);
    }

    return await handler(undefined, ...args);
  }
}
