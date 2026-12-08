import type { OfficialQuotaSnapshot } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import {
  buildPillTooltipSummary,
  formatFetchedAgo,
  formatResetClock,
  formatResetCountdown,
  getQuotaTone,
  parseGroupModels,
  summarizeOfficialPillMetrics,
} from "../src/features/quota/OfficialQuotaBars.tsx";

describe("quota UI helpers", () => {
  it("formats reset countdowns and local clock times accurately", () => {
    const base = new Date(2026, 10, 28, 14, 0, 0).getTime();
    const in35m = new Date(base + 35 * 60_000).toISOString();
    const tomorrow = new Date(2026, 10, 29, 9, 30, 0).toISOString();
    const expired = new Date(base - 5_000).toISOString();

    expect(formatResetCountdown(in35m, true, base)).toBe("35分钟");
    expect(formatResetCountdown(in35m, false, base)).toBe("35m");
    expect(formatResetCountdown(expired, true, base)).toBe("即将重置");
    expect(formatResetCountdown("1970-01-01T00:00:00Z", true, base)).toBeNull();

    expect(formatResetClock(in35m, true, base)).toBe("14:35");
    expect(formatResetClock(tomorrow, true, base)).toBe("明天 09:30");
    expect(formatResetClock(tomorrow, false, base)).toBe("Tom 09:30");
    expect(formatResetClock(expired, true, base)).toBeNull();
    expect(formatResetClock("1970-01-01T00:00:00Z", true, base)).toBeNull();
  });

  it("formats fetched-ago strings and parses model group lists cleanly", () => {
    const now = 1_700_000_000_000;
    expect(formatFetchedAgo(now - 10_000, true, now)).toBe("刚刚更新");
    expect(formatFetchedAgo(now - 5 * 60_000, true, now)).toBe("5分钟前");
    expect(formatFetchedAgo(now - 2 * 3_600_000, false, now)).toBe("2h ago");

    expect(
      parseGroupModels("Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon"),
    ).toEqual(["Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Argon"]);
    expect(parseGroupModels(undefined)).toEqual([]);
  });

  it("summarizes pill metrics, tones, and multi-line hover tooltips", () => {
    const now = new Date(2026, 10, 28, 14, 0, 0).getTime();
    const snapshot: OfficialQuotaSnapshot = {
      fetchedAt: now - 120_000,
      profileSlug: "default",
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon",
          buckets: [
            {
              id: "g-5h",
              name: "5h",
              window: "5h",
              remainingFraction: 0.94,
              resetTime: new Date(now + 20 * 60_000).toISOString(),
            },
            {
              id: "g-7d",
              name: "weekly",
              window: "weekly",
              remainingFraction: 0.45,
              resetTime: new Date(now + 3 * 24 * 3_600_000).toISOString(),
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "c-5h",
              name: "5h",
              window: "5h",
              remainingFraction: 0.15,
              resetTime: new Date(now + 45 * 60_000).toISOString(),
            },
          ],
        },
      ],
    };

    expect(getQuotaTone(94)).toBe("ok");
    expect(getQuotaTone(45)).toBe("warn");
    expect(getQuotaTone(15)).toBe("low");

    expect(summarizeOfficialPillMetrics(snapshot)).toEqual([
      { shortLabel: "G", pct: 94, tone: "ok" },
      { shortLabel: "C/G", pct: 15, tone: "low" },
    ]);

    const tooltip = buildPillTooltipSummary(snapshot, true, now);
    expect(tooltip).toContain("Gemini Models: 5h 94% (20分钟) · 7d 45% (3天)");
    expect(tooltip).toContain("Claude and GPT models: 5h 15% (45分钟)");
    expect(tooltip).toContain("更新于 2分钟前");
  });

  it("summarizes Claude OAuth 5h/7d snapshots as 5h and 7d pill metrics", () => {
    const now = new Date(2026, 11, 4, 10, 0, 0).getTime();
    const claudeSnapshot: OfficialQuotaSnapshot = {
      description: "Claude OAuth Usage",
      fetchedAt: now - 30_000,
      profileSlug: "claude-code",
      groups: [
        {
          name: "Claude Max (5h / 7d)",
          buckets: [
            {
              id: "claude-5h",
              name: "5h Window",
              window: "5h",
              remainingFraction: 0.82,
              resetTime: new Date(now + 2 * 3_600_000).toISOString(),
            },
            {
              id: "claude-7d",
              name: "7d Weekly",
              window: "weekly",
              remainingFraction: 0.41,
              resetTime: new Date(now + 4 * 24 * 3_600_000).toISOString(),
            },
          ],
        },
      ],
    };

    expect(summarizeOfficialPillMetrics(claudeSnapshot)).toEqual([
      { shortLabel: "5h", pct: 82, tone: "ok" },
      { shortLabel: "7d", pct: 41, tone: "warn" },
    ]);

    expect(
      summarizeOfficialPillMetrics({
        description: "GitHub Copilot Quota",
        fetchedAt: now,
        profileSlug: "copilot",
        groups: [
          {
            name: "Copilot Pro",
            buckets: [
              {
                id: "copilot-premium",
                name: "Premium",
                window: "premium",
                remainingFraction: 0.92,
                resetTime: null,
              },
            ],
          },
        ],
      }),
    ).toEqual([{ shortLabel: "Prem", pct: 92, tone: "ok" }]);

    expect(
      summarizeOfficialPillMetrics({
        description: "Kiro Usage Limits",
        fetchedAt: now,
        profileSlug: "kiro",
        groups: [
          {
            name: "KIRO POWER",
            buckets: [
              {
                id: "kiro-0-credits",
                name: "Credits",
                window: "credits",
                remainingFraction: 0.18,
                resetTime: null,
              },
            ],
          },
        ],
      }),
    ).toEqual([{ shortLabel: "Cred", pct: 18, tone: "low" }]);
  });
});
