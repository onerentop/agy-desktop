import type { ScheduleKind, SessionMode } from "@agy-desktop/shared";

export const PLAN_REQUIRES_INTERACTIVE_SESSION = "PLAN_REQUIRES_INTERACTIVE_SESSION";

export interface ScheduleSpec {
  scheduleKind: ScheduleKind;
  intervalMinutes?: number | null;
  timeOfDay?: string | null;
  weekdays?: number[];
  cronExpr?: string | null;
  enabled?: boolean;
}

export interface ParsedCronFields {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

export function validateScheduledExecutionMode(sessionMode: SessionMode): {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
} {
  if (sessionMode === "plan" || sessionMode === "goal") {
    return {
      ok: false,
      errorCode: PLAN_REQUIRES_INTERACTIVE_SESSION,
      errorMessage: `Scheduled tasks cannot run unattended in '${sessionMode}' mode because interactive approval is required. Switch the task to 'agent' mode.`,
    };
  }
  return { ok: true };
}

function parseCronField(
  token: string,
  min: number,
  max: number,
  mapSevenToZero = false,
): { ok: true; values: Set<number>; isWildcard: boolean } | { ok: false; error: string } {
  const trimmed = token.trim();
  if (!trimmed) return { ok: false, error: "Empty cron field" };
  const values = new Set<number>();
  const isWildcard = trimmed === "*";

  for (const part of trimmed.split(",")) {
    const seg = part.trim();
    if (!seg) return { ok: false, error: `Invalid list segment in '${token}'` };

    const slashParts = seg.split("/");
    if (slashParts.length > 2) {
      return { ok: false, error: `Invalid step syntax '${seg}'` };
    }

    const base = slashParts[0] ?? "";
    let step = 1;
    if (slashParts.length === 2) {
      const stepStr = slashParts[1] ?? "";
      if (!/^\d+$/.test(stepStr)) {
        return { ok: false, error: `Invalid step value '${stepStr}' in '${seg}'` };
      }
      step = Number.parseInt(stepStr, 10);
      if (step < 1) {
        return { ok: false, error: `Step must be >= 1 in '${seg}'` };
      }
    }

    let rangeStart = min;
    let rangeEnd = max;
    if (base === "*") {
      rangeStart = min;
      rangeEnd = max;
    } else if (base.includes("-")) {
      const bounds = base.split("-");
      if (bounds.length !== 2 || !/^\d+$/.test(bounds[0] ?? "") || !/^\d+$/.test(bounds[1] ?? "")) {
        return { ok: false, error: `Invalid range '${base}'` };
      }
      rangeStart = Number.parseInt(bounds[0] ?? "", 10);
      rangeEnd = Number.parseInt(bounds[1] ?? "", 10);
      const maxAllowed = mapSevenToZero ? 7 : max;
      if (rangeStart < min || rangeEnd > maxAllowed || rangeStart > rangeEnd) {
        return { ok: false, error: `Range '${base}' out of bounds (${min}-${maxAllowed})` };
      }
    } else {
      if (!/^\d+$/.test(base)) {
        return { ok: false, error: `Invalid number '${base}'` };
      }
      const val = Number.parseInt(base, 10);
      const maxAllowed = mapSevenToZero ? 7 : max;
      if (val < min || val > maxAllowed) {
        return { ok: false, error: `Value '${val}' out of bounds (${min}-${maxAllowed})` };
      }
      rangeStart = val;
      rangeEnd = slashParts.length === 2 ? max : val;
    }

    for (let v = rangeStart; v <= rangeEnd; v += step) {
      values.add(mapSevenToZero && v === 7 ? 0 : v);
    }
  }

  if (values.size === 0) {
    return { ok: false, error: `Cron field '${token}' produced no values` };
  }
  return { ok: true, values, isWildcard };
}

export function parseCronExpr(
  expr: string,
): { ok: true; fields: ParsedCronFields } | { ok: false; error: string } {
  const parts = expr.trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 5) {
    return {
      ok: false,
      error: `Cron expression must have 5 fields (min hour dom month dow), got ${parts.length}`,
    };
  }

  const minRes = parseCronField(parts[0] ?? "", 0, 59);
  if (!minRes.ok) return { ok: false, error: `Minute field: ${minRes.error}` };

  const hourRes = parseCronField(parts[1] ?? "", 0, 23);
  if (!hourRes.ok) return { ok: false, error: `Hour field: ${hourRes.error}` };

  const domRes = parseCronField(parts[2] ?? "", 1, 31);
  if (!domRes.ok) return { ok: false, error: `Day-of-month field: ${domRes.error}` };

  const monthRes = parseCronField(parts[3] ?? "", 1, 12);
  if (!monthRes.ok) return { ok: false, error: `Month field: ${monthRes.error}` };

  const dowRes = parseCronField(parts[4] ?? "", 0, 6, true);
  if (!dowRes.ok) return { ok: false, error: `Day-of-week field: ${dowRes.error}` };

  return {
    ok: true,
    fields: {
      minutes: minRes.values,
      hours: hourRes.values,
      daysOfMonth: domRes.values,
      months: monthRes.values,
      daysOfWeek: dowRes.values,
      domWildcard: domRes.isWildcard,
      dowWildcard: dowRes.isWildcard,
    },
  };
}

function parseTimeOfDay(raw?: string | null): { hour: number; minute: number } {
  const trimmed = (raw ?? "09:00").trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return { hour: 9, minute: 0 };
  const hour = Math.min(23, Math.max(0, Number.parseInt(match[1] ?? "9", 10)));
  const minute = Math.min(59, Math.max(0, Number.parseInt(match[2] ?? "0", 10)));
  return { hour, minute };
}

export function computeNextRunAt(spec: ScheduleSpec, fromMs = Date.now()): number | null {
  if (spec.enabled === false || spec.scheduleKind === "manual") {
    return null;
  }

  if (spec.scheduleKind === "interval") {
    const mins = Math.min(1440, Math.max(5, Math.round(spec.intervalMinutes ?? 60)));
    return fromMs + mins * 60_000;
  }

  if (spec.scheduleKind === "hourly") {
    const next = new Date(fromMs);
    next.setSeconds(0, 0);
    next.setMinutes(0);
    next.setHours(next.getHours() + 1);
    return next.getTime();
  }

  if (spec.scheduleKind === "daily") {
    const { hour, minute } = parseTimeOfDay(spec.timeOfDay);
    const candidate = new Date(fromMs);
    candidate.setHours(hour, minute, 0, 0);
    if (candidate.getTime() <= fromMs) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.getTime();
  }

  if (spec.scheduleKind === "weekly") {
    const { hour, minute } = parseTimeOfDay(spec.timeOfDay);
    const validDays = (spec.weekdays ?? [])
      .map((d) => Math.trunc(d))
      .filter((d) => d >= 0 && d <= 6);
    const daySet = new Set(validDays.length > 0 ? validDays : [1]);
    for (let offset = 0; offset <= 7; offset += 1) {
      const candidate = new Date(fromMs);
      candidate.setDate(candidate.getDate() + offset);
      candidate.setHours(hour, minute, 0, 0);
      if (daySet.has(candidate.getDay()) && candidate.getTime() > fromMs) {
        return candidate.getTime();
      }
    }
    return null;
  }

  if (spec.scheduleKind === "cron") {
    const parsed = parseCronExpr(spec.cronExpr ?? "");
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    const f = parsed.fields;
    const cursor = new Date(Math.floor(fromMs / 60_000) * 60_000 + 60_000);
    const maxEnd = fromMs + 366 * 24 * 60 * 60_000;

    while (cursor.getTime() <= maxEnd) {
      const month = cursor.getMonth() + 1;
      if (!f.months.has(month)) {
        cursor.setMonth(cursor.getMonth() + 1, 1);
        cursor.setHours(0, 0, 0, 0);
        continue;
      }

      const domMatch = f.daysOfMonth.has(cursor.getDate());
      const dowMatch = f.daysOfWeek.has(cursor.getDay());
      const dayMatches =
        !f.domWildcard && !f.dowWildcard
          ? domMatch || dowMatch
          : !f.domWildcard
            ? domMatch
            : !f.dowWildcard
              ? dowMatch
              : true;

      if (!dayMatches) {
        cursor.setDate(cursor.getDate() + 1);
        cursor.setHours(0, 0, 0, 0);
        continue;
      }

      if (!f.hours.has(cursor.getHours())) {
        cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
        continue;
      }

      if (!f.minutes.has(cursor.getMinutes())) {
        cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
        continue;
      }

      return cursor.getTime();
    }
    return null;
  }

  return null;
}
