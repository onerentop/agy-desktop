import type { IncomingMessage, ServerResponse } from "node:http";
import type { AttachmentInput } from "@agy-desktop/shared";
import type { LanWebUiDelegate } from "../lanWebUiServer.ts";
import type { StoredDevice } from "./httpHelpers.ts";

export interface RemoteAttachmentEntry {
  deviceId: string;
  attachment: AttachmentInput;
  createdAt: number;
}

export interface RemoteRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  url: URL;
  pathname: string;
  remoteIp: string;
  authed: StoredDevice;
  delegate: LanWebUiDelegate;
  boundPort: number;
  allowedPreviewPorts: Map<number, number>;
  inFlightApprovals: Set<string>;
  inFlightWorkspaceOps: Set<string>;
  remoteAttachments: Map<string, RemoteAttachmentEntry>;
  isRemoteFullAccessAllowed: () => boolean;
  rejectFullAccessIfDisabled: (
    res: ServerResponse,
    device: StoredDevice,
    action: string,
  ) => boolean;
  pruneExpiredPreviewPorts: (now?: number) => void;
  isAllowedPreviewPort: (port: number, now?: number) => boolean;
  proxyLocalPreview: (
    port: number,
    subPath: string,
    searchParams: URLSearchParams,
    res: ServerResponse,
  ) => Promise<void>;
}
