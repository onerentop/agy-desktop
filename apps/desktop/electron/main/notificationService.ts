import type { RustHostClient } from "@agy-desktop/server/hostClient";
import type { AcpNormalizedEvent, NotificationKind } from "@agy-desktop/shared";
import { type BrowserWindow, Notification } from "electron";
import { ensureDiskAppIcon, loadAppIconImage } from "./appBranding.ts";

/**
 * Converts Markdown-formatted assistant replies into clean, readable plain text suitable
 * for OS native notifications and the in-app notification center.
 */
export function stripMarkdownForNotification(raw: string, maxLen = 180): string {
  let text = (raw ?? "")
    // Remove hidden HTML comments (e.g. FOLLOW_UPS, GOAL_COMPLETE)
    .replace(/<!--[\s\S]*?-->/g, " ")
    // Unwrap fenced code blocks while keeping inner snippet text
    .replace(/```[a-zA-Z0-9_-]*\r?\n?([\s\S]*?)```/g, " $1 ")
    // Images: keep alt text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    // Markdown links: keep visible label
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    // Inline code backticks
    .replace(/`([^`]+)`/g, "$1")
    // Bold / italic / strikethrough markers
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?;:，。！？；：]|$)/g, "$1$2")
    // Heading, blockquote, list, and horizontal rule prefixes
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s{0,3}[-*+]\s+/gm, "")
    .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*$/gm, " ")
    // Collapse table pipes into readable separators
    .replace(/\s*\|\s*/g, " · ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return "";
  if (text.length > maxLen) {
    text = `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }
  return text;
}

export class NotificationService {
  private readonly host: RustHostClient;
  private readonly getWindow: () => BrowserWindow | null;
  private readonly onShowWindow: () => void;
  private readonly emitEvent: (event: AcpNormalizedEvent) => void;
  private readonly onUnreadChanged?: () => void;
  private readonly userDataDir?: string;
  private cachedDiskIconPath: string | null | undefined = undefined;

  constructor(options: {
    host: RustHostClient;
    getWindow: () => BrowserWindow | null;
    onShowWindow: () => void;
    emitEvent: (event: AcpNormalizedEvent) => void;
    onUnreadChanged?: () => void;
    userDataDir?: string;
  }) {
    this.host = options.host;
    this.getWindow = options.getWindow;
    this.onShowWindow = options.onShowWindow;
    this.emitEvent = options.emitEvent;
    this.onUnreadChanged = options.onUnreadChanged;
    this.userDataDir = options.userDataDir;
  }

  private resolveNotificationIcon(): string | Electron.NativeImage | undefined {
    if (this.cachedDiskIconPath === undefined && this.userDataDir) {
      this.cachedDiskIconPath = ensureDiskAppIcon(this.userDataDir);
    }
    if (this.cachedDiskIconPath) {
      return this.cachedDiskIconPath;
    }
    return loadAppIconImage();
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

    const cleanTitle = stripMarkdownForNotification(input.title, 100) || input.title.trim();
    const cleanBody = stripMarkdownForNotification(input.body, 220) || input.body.trim();

    try {
      const record = await this.host.call("notification.create", {
        kind: input.kind,
        title: cleanTitle,
        body: cleanBody,
        sessionId: input.sessionId ?? null,
      });
      this.emitEvent({ type: "notification_created", notification: record });
      this.onUnreadChanged?.();
    } catch {
      // Best effort persistence
    }

    if (isWindowUnfocused && Notification.isSupported()) {
      try {
        const icon = this.resolveNotificationIcon();
        const nativeNotif = new Notification({
          title: cleanTitle,
          body: cleanBody,
          ...(icon ? { icon } : {}),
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
