import { describe, expect, it } from "vitest";
import {
  computeNextRunAt,
  PLAN_REQUIRES_INTERACTIVE_SESSION,
  parseCronExpr,
  validateScheduledExecutionMode,
} from "../electron/main/scheduleCalc.ts";

describe("Batch 3 scheduler calculation & safety guards", () => {
  it("computes next run timestamps for interval, hourly, daily, weekly, and manual", () => {
    const base = new Date(2026, 4, 15, 10, 15, 0, 0).getTime(); // Friday 2026-05-15 10:15:00 local

    expect(computeNextRunAt({ scheduleKind: "manual", enabled: true }, base)).toBeNull();
    expect(
      computeNextRunAt({ scheduleKind: "interval", intervalMinutes: 30, enabled: false }, base),
    ).toBeNull();

    // Interval (clamped to min 5m)
    expect(
      computeNextRunAt({ scheduleKind: "interval", intervalMinutes: 2, enabled: true }, base),
    ).toBe(base + 5 * 60_000);
    expect(
      computeNextRunAt({ scheduleKind: "interval", intervalMinutes: 45, enabled: true }, base),
    ).toBe(base + 45 * 60_000);

    // Hourly -> 11:00:00
    const nextHourly = new Date(
      computeNextRunAt({ scheduleKind: "hourly", enabled: true }, base) ?? 0,
    );
    expect(nextHourly.getHours()).toBe(11);
    expect(nextHourly.getMinutes()).toBe(0);

    // Daily: 10:30 today (still in future) vs 09:00 tomorrow
    const dailyLaterToday = new Date(
      computeNextRunAt({ scheduleKind: "daily", timeOfDay: "10:30", enabled: true }, base) ?? 0,
    );
    expect(dailyLaterToday.getDate()).toBe(15);
    expect(dailyLaterToday.getHours()).toBe(10);
    expect(dailyLaterToday.getMinutes()).toBe(30);

    const dailyTomorrow = new Date(
      computeNextRunAt({ scheduleKind: "daily", timeOfDay: "09:00", enabled: true }, base) ?? 0,
    );
    expect(dailyTomorrow.getDate()).toBe(16);
    expect(dailyTomorrow.getHours()).toBe(9);

    // Weekly: Mondays (1) at 08:45 -> 2026-05-18
    const weeklyMonday = new Date(
      computeNextRunAt(
        { scheduleKind: "weekly", weekdays: [1], timeOfDay: "08:45", enabled: true },
        base,
      ) ?? 0,
    );
    expect(weeklyMonday.getDay()).toBe(1);
    expect(weeklyMonday.getDate()).toBe(18);
    expect(weeklyMonday.getHours()).toBe(8);
    expect(weeklyMonday.getMinutes()).toBe(45);
  });

  it("parses valid 5-field cron expressions and rejects malformed ones", () => {
    const base = new Date(2026, 4, 15, 10, 15, 0, 0).getTime();

    const nextEvery15 = new Date(
      computeNextRunAt({ scheduleKind: "cron", cronExpr: "*/15 * * * *", enabled: true }, base) ??
        0,
    );
    expect(nextEvery15.getHours()).toBe(10);
    expect(nextEvery15.getMinutes()).toBe(30);

    const nextSpecific = new Date(
      computeNextRunAt({ scheduleKind: "cron", cronExpr: "0 9 * * 1-5", enabled: true }, base) ?? 0,
    );
    expect(nextSpecific.getDay()).toBe(1); // Next weekday 09:00 is Monday May 18
    expect(nextSpecific.getHours()).toBe(9);
    expect(nextSpecific.getMinutes()).toBe(0);

    expect(parseCronExpr("* * *").ok).toBe(false);
    expect(parseCronExpr("65 * * * *").ok).toBe(false);
    expect(parseCronExpr("*/0 * * * *").ok).toBe(false);
    expect(parseCronExpr("abc * * * *").ok).toBe(false);
    expect(() =>
      computeNextRunAt({ scheduleKind: "cron", cronExpr: "invalid cron", enabled: true }, base),
    ).toThrow();
  });

  it("rejects unattended plan and goal modes with PLAN_REQUIRES_INTERACTIVE_SESSION", () => {
    expect(validateScheduledExecutionMode("agent")).toEqual({ ok: true });

    const planCheck = validateScheduledExecutionMode("plan");
    expect(planCheck.ok).toBe(false);
    expect(planCheck.errorCode).toBe(PLAN_REQUIRES_INTERACTIVE_SESSION);

    const goalCheck = validateScheduledExecutionMode("goal");
    expect(goalCheck.ok).toBe(false);
    expect(goalCheck.errorCode).toBe(PLAN_REQUIRES_INTERACTIVE_SESSION);
  });
});
