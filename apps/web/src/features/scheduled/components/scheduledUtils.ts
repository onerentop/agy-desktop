import type { ScheduledTask } from "@agy-desktop/shared";

export function formatAbsoluteTime(ts: number | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return d.toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDurationMs(startedAt: number, endedAt: number | null): string {
  if (!endedAt || endedAt <= startedAt) return "—";
  const ms = endedAt - startedAt;
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

export function formatRelativeFuture(ts: number | null, locale: string): string {
  if (!ts) return "";
  const diffMin = Math.round((ts - Date.now()) / 60_000);
  if (diffMin <= 0) return locale === "zh-CN" ? "即将执行" : "due soon";
  if (diffMin < 60) return locale === "zh-CN" ? `${diffMin} 分钟后` : `in ${diffMin}m`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return locale === "zh-CN" ? `${diffHr} 小时后` : `in ${diffHr}h`;
  const diffDay = Math.round(diffHr / 24);
  return locale === "zh-CN" ? `${diffDay} 天后` : `in ${diffDay}d`;
}

export function describeSchedule(task: ScheduledTask, t: (k: string) => string): string {
  switch (task.scheduleKind) {
    case "manual":
      return t("schedKindManual");
    case "interval":
      return `${t("schedKindInterval")} · ${task.intervalMinutes ?? 60}m`;
    case "hourly":
      return t("schedKindHourly");
    case "daily":
      return `${t("schedKindDaily")} · ${task.timeOfDay ?? "09:00"}`;
    case "weekly":
      return `${t("schedKindWeekly")} · ${task.timeOfDay ?? "09:00"}`;
    case "cron":
      return `Cron · ${task.cronExpr ?? ""}`;
    default:
      return task.scheduleKind;
  }
}
