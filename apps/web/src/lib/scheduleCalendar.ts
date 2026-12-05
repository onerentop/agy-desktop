import type { ScheduledRun, ScheduledTask } from "@agy-desktop/shared";

export interface PlannedCalendarTrigger {
  taskId: string;
  taskName: string;
  projectId: string | null;
  timeLabel: string;
  timestamp: number;
  scheduleKind: ScheduledTask["scheduleKind"];
}

export interface CalendarDayCell {
  dateKey: string; // YYYY-MM-DD
  year: number;
  month: number; // 0-indexed (0..11)
  day: number;
  inCurrentMonth: boolean;
  planned: PlannedCalendarTrigger[];
  runs: Array<ScheduledRun & { taskName: string }>;
}

export interface ScheduleRunStats {
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  rejectedRuns: number;
  runningRuns: number;
  successRatePct: number;
  avgDurationMs: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseTimeOfDay(raw?: string | null): { hour: number; minute: number } {
  const m = /^(\d{1,2}):(\d{2})$/.exec((raw ?? "09:00").trim());
  if (!m) return { hour: 9, minute: 0 };
  return {
    hour: Math.min(23, Math.max(0, Number.parseInt(m[1] ?? "9", 10))),
    minute: Math.min(59, Math.max(0, Number.parseInt(m[2] ?? "0", 10))),
  };
}

function parseCronTokenSet(
  token: string,
  min: number,
  max: number,
  mapSevenToZero = false,
): { values: Set<number>; isWildcard: boolean } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const values = new Set<number>();
  const isWildcard = trimmed === "*";

  for (const part of trimmed.split(",")) {
    const seg = part.trim();
    if (!seg) return null;
    const [base = "", stepRaw] = seg.split("/");
    const step = stepRaw ? Number.parseInt(stepRaw, 10) : 1;
    if (!Number.isFinite(step) || step < 1) return null;

    let start = min;
    let end = max;
    if (base === "*") {
      start = min;
      end = max;
    } else if (base.includes("-")) {
      const [a = "", b = ""] = base.split("-");
      start = Number.parseInt(a, 10);
      end = Number.parseInt(b, 10);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return null;
    } else {
      const val = Number.parseInt(base, 10);
      if (!Number.isFinite(val)) return null;
      start = val;
      end = stepRaw ? max : val;
    }

    const maxAllowed = mapSevenToZero ? 7 : max;
    if (start < min || end > maxAllowed) return null;
    for (let v = start; v <= end; v += step) {
      values.add(mapSevenToZero && v === 7 ? 0 : v);
    }
  }
  return values.size > 0 ? { values, isWildcard } : null;
}

function parseFiveFieldCron(expr: string | null | undefined) {
  const parts = (expr ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 5) return null;
  const minutes = parseCronTokenSet(parts[0] ?? "", 0, 59);
  const hours = parseCronTokenSet(parts[1] ?? "", 0, 23);
  const dom = parseCronTokenSet(parts[2] ?? "", 1, 31);
  const months = parseCronTokenSet(parts[3] ?? "", 1, 12);
  const dow = parseCronTokenSet(parts[4] ?? "", 0, 6, true);
  if (!minutes || !hours || !dom || !months || !dow) return null;
  return { minutes, hours, dom, months, dow };
}

/**
 * Projects a standard 42-cell (6-week Sunday-first) calendar grid for the given `(year, month)`
 * overlaying enabled scheduled tasks' planned triggers (`interval`, `hourly`, `daily`, `weekly`, `cron`)
 * alongside recorded historical `scheduled_runs`.
 */
export function projectCalendarMonth(
  year: number,
  month: number,
  tasks: ScheduledTask[],
  runsByTask: Record<string, ScheduledRun[]>,
  options?: { projectFilter?: string },
): CalendarDayCell[] {
  const filter = options?.projectFilter ?? "__all__";
  const filteredTasks = tasks.filter((task) => {
    if (filter === "__all__") return true;
    if (filter === "__temp__") return task.projectId === null;
    return task.projectId === filter;
  });

  const firstOfMonth = new Date(year, month, 1, 0, 0, 0, 0);
  const startDow = firstOfMonth.getDay();
  const gridStart = new Date(year, month, 1 - startDow, 0, 0, 0, 0);

  const cells: CalendarDayCell[] = [];
  const cellByKey = new Map<string, CalendarDayCell>();

  for (let i = 0; i < 42; i += 1) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const key = formatDateKey(d);
    const cell: CalendarDayCell = {
      dateKey: key,
      year: d.getFullYear(),
      month: d.getMonth(),
      day: d.getDate(),
      inCurrentMonth: d.getFullYear() === year && d.getMonth() === month,
      planned: [],
      runs: [],
    };
    cells.push(cell);
    cellByKey.set(key, cell);
  }

  // 1. Overlay planned triggers for each enabled non-manual task across the 42-day grid
  for (const task of filteredTasks) {
    if (!task.enabled || task.scheduleKind === "manual") continue;

    if (task.scheduleKind === "daily") {
      const { hour, minute } = parseTimeOfDay(task.timeOfDay);
      const timeLabel = `${pad2(hour)}:${pad2(minute)}`;
      for (const cell of cells) {
        const ts = new Date(cell.year, cell.month, cell.day, hour, minute, 0, 0).getTime();
        cell.planned.push({
          taskId: task.id,
          taskName: task.name,
          projectId: task.projectId,
          timeLabel,
          timestamp: ts,
          scheduleKind: task.scheduleKind,
        });
      }
      continue;
    }

    if (task.scheduleKind === "weekly") {
      const { hour, minute } = parseTimeOfDay(task.timeOfDay);
      const timeLabel = `${pad2(hour)}:${pad2(minute)}`;
      const validDays = new Set(task.weekdays.length > 0 ? task.weekdays : [1]);
      for (const cell of cells) {
        const d = new Date(cell.year, cell.month, cell.day, hour, minute, 0, 0);
        if (validDays.has(d.getDay())) {
          cell.planned.push({
            taskId: task.id,
            taskName: task.name,
            projectId: task.projectId,
            timeLabel,
            timestamp: d.getTime(),
            scheduleKind: task.scheduleKind,
          });
        }
      }
      continue;
    }

    if (task.scheduleKind === "hourly") {
      for (const cell of cells) {
        const ts = new Date(cell.year, cell.month, cell.day, 0, 0, 0, 0).getTime();
        cell.planned.push({
          taskId: task.id,
          taskName: task.name,
          projectId: task.projectId,
          timeLabel: "24×/d",
          timestamp: ts,
          scheduleKind: task.scheduleKind,
        });
      }
      continue;
    }

    if (task.scheduleKind === "interval") {
      const mins = Math.min(1440, Math.max(5, Math.round(task.intervalMinutes ?? 60)));
      const perDay = Math.max(1, Math.floor(1440 / mins));
      for (const cell of cells) {
        const ts = new Date(cell.year, cell.month, cell.day, 0, 0, 0, 0).getTime();
        cell.planned.push({
          taskId: task.id,
          taskName: task.name,
          projectId: task.projectId,
          timeLabel: perDay > 1 ? `every ${mins}m` : `every ${Math.round(mins / 60)}h`,
          timestamp: ts,
          scheduleKind: task.scheduleKind,
        });
      }
      continue;
    }

    if (task.scheduleKind === "cron") {
      const parsed = parseFiveFieldCron(task.cronExpr);
      if (!parsed) continue;
      const sortedHours = [...parsed.hours.values].sort((a, b) => a - b);
      const sortedMins = [...parsed.minutes.values].sort((a, b) => a - b);
      const firstHour = sortedHours[0] ?? 0;
      const firstMin = sortedMins[0] ?? 0;
      const hitsPerDay = sortedHours.length * sortedMins.length;
      const timeLabel =
        hitsPerDay > 1
          ? `${pad2(firstHour)}:${pad2(firstMin)} (+${hitsPerDay - 1})`
          : `${pad2(firstHour)}:${pad2(firstMin)}`;

      for (const cell of cells) {
        if (!parsed.months.values.has(cell.month + 1)) continue;
        const d = new Date(cell.year, cell.month, cell.day, firstHour, firstMin, 0, 0);
        const domMatch = parsed.dom.values.has(cell.day);
        const dowMatch = parsed.dow.values.has(d.getDay());
        const dayMatches =
          !parsed.dom.isWildcard && !parsed.dow.isWildcard
            ? domMatch || dowMatch
            : !parsed.dom.isWildcard
              ? domMatch
              : !parsed.dow.isWildcard
                ? dowMatch
                : true;
        if (!dayMatches) continue;
        cell.planned.push({
          taskId: task.id,
          taskName: task.name,
          projectId: task.projectId,
          timeLabel,
          timestamp: d.getTime(),
          scheduleKind: task.scheduleKind,
        });
      }
    }
  }

  // 2. Overlay recorded historical runs
  for (const task of filteredTasks) {
    const runs = runsByTask[task.id] ?? [];
    for (const run of runs) {
      const key = formatDateKey(new Date(run.startedAt));
      const cell = cellByKey.get(key);
      if (cell) {
        cell.runs.push({ ...run, taskName: task.name });
      }
    }
  }

  return cells;
}

/**
 * Computes aggregate execution statistics across the filtered scheduled tasks.
 */
export function computeScheduleStats(
  tasks: ScheduledTask[],
  runsByTask: Record<string, ScheduledRun[]>,
  options?: { projectFilter?: string },
): ScheduleRunStats {
  const filter = options?.projectFilter ?? "__all__";
  const filteredTasks = tasks.filter((task) => {
    if (filter === "__all__") return true;
    if (filter === "__temp__") return task.projectId === null;
    return task.projectId === filter;
  });

  let totalRuns = 0;
  let completedRuns = 0;
  let failedRuns = 0;
  let rejectedRuns = 0;
  let runningRuns = 0;
  let durationSum = 0;
  let durationCount = 0;

  for (const task of filteredTasks) {
    for (const run of runsByTask[task.id] ?? []) {
      totalRuns += 1;
      if (run.status === "completed") completedRuns += 1;
      else if (run.status === "failed") failedRuns += 1;
      else if (run.status === "rejected") rejectedRuns += 1;
      else if (run.status === "running") runningRuns += 1;
      if (run.endedAt && run.endedAt > run.startedAt) {
        durationSum += run.endedAt - run.startedAt;
        durationCount += 1;
      }
    }
  }

  const finished = completedRuns + failedRuns + rejectedRuns;
  const successRatePct = finished > 0 ? Math.round((completedRuns / finished) * 100) : 0;
  const avgDurationMs = durationCount > 0 ? Math.round(durationSum / durationCount) : 0;

  return {
    totalRuns,
    completedRuns,
    failedRuns,
    rejectedRuns,
    runningRuns,
    successRatePct,
    avgDurationMs,
  };
}
