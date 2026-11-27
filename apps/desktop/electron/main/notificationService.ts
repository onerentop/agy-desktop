import type { AcpNormalizedEvent, NotificationKind } from "@agy-desktop/shared";
import { type BrowserWindow, Notification } from "electron";
import type { RustHostClient } from "./hostClient.ts";

export class NotificationService {
  private readonly host: RustHostClient;
  private readonly getWindow: () => BrowserWindow | null;
  private readonly onShowWindow: () => void;
  private readonly emitEvent: (event: AcpNormalizedEvent) => void;
  private readonly onUnreadChanged?: () => void;

  constructor(options: {
    host: RustHostClient;
    getWindow: () => BrowserWindow | null;
    onShowWindow: () => void;
    emitEvent: (event: AcpNormalizedEvent) => void;
    onUnreadChanged?: () => void;
  }) {
    this.host = options.host;
    this.getWindow = options.getWindow;
    this.onShowWindow = options.onShowWindow;
    this.emitEvent = options.emitEvent;
    this.onUnreadChanged = options.onUnreadChanged;
  }

  async notify(input: {
    kind: NotificationKind;
    title: string;
    body: string;
    sessionId?: string | null;
    alwaysRecord?: boolean;
  }): Promise<void> {
    const win = this.getWindow();
    const isWindowUnfocused =
      !win || win.isDestroyed() || !win.isVisible() || win.isMinimized() || !win.isFocused();

    if (!isWindowUnfocused && !input.alwaysRecord) {
      return;
    }

    try {
      const record = await this.host.call("notification.create", {
        kind: input.kind,
        title: input.title,
        body: input.body,
        sessionId: input.sessionId ?? null,
      });
      this.emitEvent({ type: "notification_created", notification: record });
      this.onUnreadChanged?.();
    } catch {
      // Best effort persistence
    }

    if (isWindowUnfocused && Notification.isSupported()) {
      try {
        const nativeNotif = new Notification({
          title: input.title,
          body: input.body,
        });
        nativeNotif.on("click", () => {
          this.onShowWindow();
          if (input.sessionId) {
            this.emitEvent({ type: "navigate_session", sessionId: input.sessionId });
          }
        });
        nativeNotif.show();
      } catch {
        // Ignore OS notification failures
      }
    }
  }
}
