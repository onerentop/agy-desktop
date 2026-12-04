import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Info,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function NotificationCenter() {
  const { t } = useTranslation();
  const notifications = useAppStore((s) => s.notifications);
  const open = useAppStore((s) => s.notificationsOpen);
  const setOpen = useAppStore((s) => s.setNotificationsOpen);
  const refreshNotifications = useAppStore((s) => s.refreshNotifications);
  const markNotificationRead = useAppStore((s) => s.markNotificationRead);
  const markAllNotificationsRead = useAppStore((s) => s.markAllNotificationsRead);
  const clearNotifications = useAppStore((s) => s.clearNotifications);
  const jumpToSessionBlock = useAppStore((s) => s.jumpToSessionBlock);

  const [filter, setFilter] = useState<"all" | "unread">("all");

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);
  const visible = useMemo(
    () => (filter === "unread" ? notifications.filter((n) => !n.read) : notifications),
    [notifications, filter],
  );

  useEffect(() => {
    if (!open) return;
    void refreshNotifications();
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-notif-popover]")) return;
      setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, setOpen, refreshNotifications]);

  const iconForKind = (kind: string) => {
    if (kind === "turn_completed") {
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />;
    }
    if (kind === "turn_error") {
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />;
    }
    if (kind === "permission_request" || kind === "ask_question") {
      return <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />;
    }
    return <Info className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />;
  };

  return (
    <div className="relative" data-notif-popover>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        title={t("notificationsTitle")}
        aria-label={t("notificationsTitle")}
        className={`relative flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
          open
            ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        }`}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--status-error)] px-1 font-mono text-[9.5px] font-semibold text-[var(--status-contrast)]">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          className="absolute top-full right-0 z-50 mt-1.5 w-80 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {t("notificationsTitle")}
            </span>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllNotificationsRead()}
                  title={t("notificationsMarkAllRead")}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <CheckCheck className="h-3 w-3" />
                  <span>{t("notificationsMarkAllRead")}</span>
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={() => void clearNotifications()}
                  title={t("notificationsClear")}
                  className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px]">
            {(["all", "unread"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`rounded-md px-2 py-0.5 ${
                  filter === tab
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {tab === "all"
                  ? t("notificationsAll")
                  : `${t("notificationsUnread")} (${unreadCount})`}
              </button>
            ))}
          </div>

          <div className="max-h-80 overflow-y-auto p-1.5">
            {visible.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                {t("notificationsEmpty")}
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {visible.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={async () => {
                      if (!n.read) await markNotificationRead(n.id);
                      setOpen(false);
                      if (n.sessionId) {
                        await jumpToSessionBlock(n.sessionId);
                      }
                    }}
                    className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--bg-hover)] ${
                      n.read ? "opacity-70" : "bg-[var(--ds-tile)]"
                    }`}
                  >
                    <div className="mt-0.5">{iconForKind(n.kind)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {n.title}
                        </span>
                        {!n.read && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-running)]" />
                        )}
                      </div>
                      {n.body && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                          {n.body}
                        </p>
                      )}
                      <div className="mt-1 font-mono text-[10px] text-[var(--text-muted)]">
                        {new Date(n.createdAt).toLocaleTimeString()}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
