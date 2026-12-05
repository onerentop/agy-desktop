import type { ControlPlaneRouter } from "@agy-desktop/server/controlPlaneRouter";
import type { DesktopRemoteProxyPort } from "@agy-desktop/server/desktopHostPorts";
import {
  type HostPlatformRuntime,
  registerHostPlatformRuntime,
} from "@agy-desktop/server/hostPlatform";
import { assertTrustedIpcSender } from "@agy-desktop/server/ipc";
import { AGY_RPC_IPC_CHANNEL, ControlPlaneRpcRequestSchema } from "@agy-desktop/shared";
import {
  app,
  ClipboardItem,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  net,
  safeStorage,
  screen,
  session,
  shell,
} from "electron";

/**
 * Injects real Electron main-process capabilities into `@agy-desktop/server`'s
 * host platform runtime registry before any server service boots.
 */
export function initDesktopHostPlatformRuntime(): void {
  registerHostPlatformRuntime({
    app,
    dialog,
    shell,
    clipboard,
    ClipboardItem,
    nativeImage,
    safeStorage,
    net,
    session,
    screen,
    desktopCapturer,
    globalShortcut,
    ipcMain,
  } as unknown as HostPlatformRuntime);
}

export interface BindDesktopControlPlaneIpcOptions {
  router: ControlPlaneRouter;
  remoteControlPlaneProxy?: DesktopRemoteProxyPort | null;
  onDispose?: () => void;
}

/**
 * Registers the single unified Electron IPC control-plane channel (`agy:rpc`)
 * and forwards validated requests into the platform-agnostic `ControlPlaneRouter`.
 */
export function bindDesktopControlPlaneIpc(options: BindDesktopControlPlaneIpcOptions): {
  dispose: () => void;
} {
  const { router, remoteControlPlaneProxy = null, onDispose } = options;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    remoteControlPlaneProxy?.dispose();
    try {
      ipcMain.removeHandler(AGY_RPC_IPC_CHANNEL);
    } catch {
      // Ignore if ipcMain is unavailable during shutdown
    }
    onDispose?.();
  };

  ipcMain.handle(AGY_RPC_IPC_CHANNEL, (ev, rawReq) => {
    assertTrustedIpcSender(ev);
    const req = ControlPlaneRpcRequestSchema.parse(rawReq);
    if (remoteControlPlaneProxy && req.method.startsWith("native:remoteProxy:")) {
      switch (req.method) {
        case "native:remoteProxy:getTarget":
          return remoteControlPlaneProxy.getTarget();
        case "native:remoteProxy:pair":
          return remoteControlPlaneProxy.pair(
            req.args[0] as { baseUrl: string; code: string; deviceName?: string },
          );
        case "native:remoteProxy:switchLocal":
          remoteControlPlaneProxy.switchLocal();
          return undefined;
        case "native:remoteProxy:checkStatus":
          return remoteControlPlaneProxy.checkStatus();
        case "native:remoteProxy:invoke":
          return remoteControlPlaneProxy.invoke(req.args[0]);
        case "native:remoteProxy:startSse":
          remoteControlPlaneProxy.startSse();
          return undefined;
        case "native:remoteProxy:stopSse":
          remoteControlPlaneProxy.stopSse();
          return undefined;
        default:
          break;
      }
    }
    return router.invoke(req.method, req.args, {
      transport: "electron",
      ipcEvent: ev,
    });
  });

  app?.once?.("before-quit", dispose);

  return { dispose };
}
