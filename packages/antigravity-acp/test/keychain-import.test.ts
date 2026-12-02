import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  decodeAgyStoredToken,
  ensureIsolatedOAuthTokenSynced,
  hasOAuthToken,
  isOutOfCreditErrorText,
  parseNativeErrorStepPayload,
  prepareProfile,
} from "../src/index.ts";

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

describe("decodeAgyStoredToken", () => {
  it("parses valid OAuth token and extracts email offline from id_token JWT", () => {
    const tokenJson = JSON.stringify({
      access_token: "ya29.test-access",
      refresh_token: "1//test-refresh",
      id_token: makeFakeJwt({ email: "dev@example.com" }),
      expiry_date: Date.now() + 3_600_000,
    });
    const decoded = decodeAgyStoredToken(tokenJson, Date.now());
    expect(decoded).not.toBeNull();
    expect(decoded?.usable).toBe(true);
    expect(decoded?.expired).toBe(false);
    expect(decoded?.hasRefreshToken).toBe(true);
    expect(decoded?.email).toBe("dev@example.com");
  });

  it("marks expired token without refresh_token as unusable", () => {
    const now = 1_700_000_000_000;
    const decoded = decodeAgyStoredToken(
      JSON.stringify({
        access_token: "ya29.expired",
        email: "user@example.com",
        expiry_date: now - 60_000,
      }),
      now,
    );
    expect(decoded?.usable).toBe(false);
    expect(decoded?.expired).toBe(true);
    expect(decoded?.email).toBe("user@example.com");
  });

  it("handles malformed or empty payloads gracefully", () => {
    expect(decodeAgyStoredToken("")).toBeNull();
    expect(decodeAgyStoredToken("not-json")).toBeNull();
    expect(decodeAgyStoredToken(JSON.stringify({ foo: "bar" }))?.usable).toBe(false);
  });
});

describe("isOutOfCreditErrorText & parseNativeErrorStepPayload", () => {
  it("detects out-of-credit errors across providers and HTTP 402", () => {
    expect(isOutOfCreditErrorText("AI credits balance is too low", 200)).toBe(true);
    expect(isOutOfCreditErrorText("Credit balance is too low")).toBe(true);
    expect(isOutOfCreditErrorText("insufficient_quota: billing limit reached")).toBe(true);
    expect(isOutOfCreditErrorText("Something went wrong", 402)).toBe(true);
    expect(isOutOfCreditErrorText("Network timeout after 5000ms", 504)).toBe(false);
  });

  it("classifies native error step payload with HTTP 402 / credits exhausted as quota_exhausted", () => {
    const parsed = parseNativeErrorStepPayload(
      "Error 402, Message: AI credits balance is too low, Status: RESOURCE_EXHAUSTED",
      true,
      Date.now(),
    );
    expect(parsed?.kind).toBe("quota_exhausted");
    expect(parsed?.statusCode).toBe(402);
  });
});

describe("ensureIsolatedOAuthTokenSynced", () => {
  it("falls back to system keychain snapshot when agy --login writes to OS keyring instead of profile file", async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sync-test-"));
    try {
      const profile = prepareProfile(tmpBase, "default");
      expect(hasOAuthToken(profile)).toBe(false);

      const snapshotMock = vi.fn(async (target: typeof profile) => {
        fs.writeFileSync(
          target.tokenPath,
          JSON.stringify({ access_token: "ya29.fresh", refresh_token: "1//fresh" }),
          "utf8",
        );
        return { ok: true, email: "fresh@example.com" };
      });

      const res = await ensureIsolatedOAuthTokenSynced(profile, snapshotMock);
      expect(snapshotMock).toHaveBeenCalledTimes(1);
      expect(res).toEqual({
        synced: true,
        source: "system_keychain",
        email: "fresh@example.com",
      });
      expect(hasOAuthToken(profile)).toBe(true);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("mirrors existing profile token to cli-home without reading OS keychain", async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sync-test-"));
    try {
      const profile = prepareProfile(tmpBase, "work");
      fs.writeFileSync(
        profile.tokenPath,
        JSON.stringify({ access_token: "ya29.file", refresh_token: "1//file" }),
        "utf8",
      );
      const snapshotMock = vi.fn(async () => ({ ok: false, email: null }));

      const res = await ensureIsolatedOAuthTokenSynced(profile, snapshotMock);
      expect(snapshotMock).not.toHaveBeenCalled();
      expect(res).toEqual({ synced: true, source: "profile_file" });
      const mirrored = path.join(
        profile.geminiHome,
        "cli-home",
        ".gemini",
        "antigravity-cli",
        "antigravity-oauth-token",
      );
      expect(fs.existsSync(mirrored)).toBe(true);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});
