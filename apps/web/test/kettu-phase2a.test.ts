import { describe, expect, it } from "vitest";
import {
  computePromptCacheStatus,
  resolvePromptCacheTtlMs,
} from "../src/features/composer/promptCacheClock.ts";

describe("promptCacheClock", () => {
  it("resolves standard 5-minute TTL window across model groups", () => {
    expect(resolvePromptCacheTtlMs("claude-sonnet-4-5")).toBe(5 * 60_000);
    expect(resolvePromptCacheTtlMs("gemini-3-pro")).toBe(5 * 60_000);
    expect(resolvePromptCacheTtlMs(null)).toBe(5 * 60_000);
  });

  it("computes warm, expiring, expired, and running states accurately", () => {
    const endedAt = 1_700_000_000_000;

    // 2 minutes remaining -> warm
    const warm = computePromptCacheStatus({
      lastTurnEndedAt: endedAt,
      modelId: "claude-sonnet-4-5",
      cachedReadTokens: 12000,
      isRunning: false,
      nowMs: endedAt + 180_000,
    });
    expect(warm).not.toBeNull();
    expect(warm?.urgency).toBe("warm");
    expect(warm?.formatted).toBe("02:00");
    expect(warm?.cachedReadTokens).toBe(12000);

    // 45 seconds remaining -> expiring
    const expiring = computePromptCacheStatus({
      lastTurnEndedAt: endedAt,
      modelId: "gemini-3-pro",
      isRunning: false,
      nowMs: endedAt + 255_000,
    });
    expect(expiring?.urgency).toBe("expiring");
    expect(expiring?.formatted).toBe("00:45");

    // Expired -> null
    expect(
      computePromptCacheStatus({
        lastTurnEndedAt: endedAt,
        isRunning: false,
        nowMs: endedAt + 300_001,
      }),
    ).toBeNull();

    // Active turn running -> null
    expect(
      computePromptCacheStatus({
        lastTurnEndedAt: endedAt,
        isRunning: true,
        nowMs: endedAt + 10_000,
      }),
    ).toBeNull();
  });
});
