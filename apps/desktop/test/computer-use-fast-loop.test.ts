import { describe, expect, it } from "vitest";
import { composeBgraContactSheet } from "../electron/main/computerUseContactSheet.ts";
import { resolveScreenshotDetailProfile } from "../electron/main/computerUseService.ts";
import {
  buildCdpLaunchCommand,
  buildCdpLaunchHint,
  findLocalChromiumBrowser,
  selectCdpTab,
  validateExternalCdpUrl,
} from "../electron/main/externalChromeCdp.ts";

function makeSolidBgra(width: number, height: number, b: number, g: number, r: number): Buffer {
  const buf = Buffer.alloc(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = b;
    buf[i + 1] = g;
    buf[i + 2] = r;
    buf[i + 3] = 255;
  }
  return buf;
}

describe("Computer Use fast-loop upgrades (contact sheet, detail tiers, external CDP)", () => {
  it("resolves screenshot detail tiers cleanly", () => {
    expect(resolveScreenshotDetailProfile("fast")).toEqual({
      detail: "fast",
      maxEdge: 1024,
      jpegQuality: 65,
    });
    expect(resolveScreenshotDetailProfile("standard")).toEqual({
      detail: "standard",
      maxEdge: 1440,
      jpegQuality: 80,
    });
    expect(resolveScreenshotDetailProfile(undefined)).toEqual({
      detail: "standard",
      maxEdge: 1440,
      jpegQuality: 80,
    });
    expect(resolveScreenshotDetailProfile("high")).toEqual({
      detail: "high",
      maxEdge: 1600,
      jpegQuality: 88,
    });
  });

  it("composes 2-frame and 3-frame BGRA contact sheets with opaque alpha and badges", () => {
    expect(composeBgraContactSheet([])).toBeNull();
    expect(
      composeBgraContactSheet([
        { bgra: makeSolidBgra(160, 100, 10, 20, 30), width: 160, height: 100 },
      ]),
    ).toBeNull();

    const sheet2 = composeBgraContactSheet(
      [
        { bgra: makeSolidBgra(1440, 900, 20, 40, 200), width: 1440, height: 900, label: "#1" },
        { bgra: makeSolidBgra(1440, 900, 200, 80, 20), width: 1440, height: 900, label: "#2" },
      ],
    );
    expect(sheet2).not.toBeNull();
    expect(sheet2?.cols).toBe(1);
    expect(sheet2?.rows).toBe(2);
    expect(sheet2?.tileWidth).toBe(1272);
    expect(sheet2?.frameCount).toBe(2);
    expect(sheet2?.bgra.length).toBe((sheet2?.width ?? 0) * (sheet2?.height ?? 0) * 4);
    expect(sheet2?.bgra[3]).toBe(255);

    const sheet3 = composeBgraContactSheet(
      [
        { bgra: makeSolidBgra(1440, 900, 10, 10, 200), width: 1440, height: 900 },
        { bgra: makeSolidBgra(1440, 900, 10, 200, 10), width: 1440, height: 900 },
        { bgra: makeSolidBgra(1440, 900, 200, 10, 10), width: 1440, height: 900 },
      ],
    );
    expect(sheet3?.cols).toBe(2);
    expect(sheet3?.rows).toBe(2);
    expect(sheet3?.tileWidth).toBe(954);
    expect(sheet3?.frameCount).toBe(3);
  });

  it("enforces strict http(s) allowlist and tab selection for external Chrome CDP", () => {
    expect(validateExternalCdpUrl("https://github.com/trending")).toEqual({
      ok: true,
      url: "https://github.com/trending",
    });
    expect(validateExternalCdpUrl("http://localhost:5173")).toEqual({
      ok: true,
      url: "http://localhost:5173/",
    });
    expect(validateExternalCdpUrl("file:///C:/Windows/win.ini").ok).toBe(false);
    expect(validateExternalCdpUrl("chrome://settings").ok).toBe(false);
    expect(validateExternalCdpUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateExternalCdpUrl("").ok).toBe(false);

    const tabs = [
      { id: "t1", title: "NodeSeek", url: "https://www.nodeseek.com/", type: "page" },
      { id: "t2", title: "GitHub Trending", url: "https://github.com/trending", type: "page" },
    ];
    expect(selectCdpTab(tabs, { tabId: "t2" })?.id).toBe("t2");
    expect(selectCdpTab(tabs, { tabQuery: "github" })?.id).toBe("t2");
    expect(selectCdpTab(tabs)?.id).toBe("t1");
    expect(buildCdpLaunchHint(9222)).toContain("--remote-debugging-port=9222");
    expect(buildCdpLaunchCommand(9333)).toContain("--remote-debugging-port=9333");
    const mockFound = findLocalChromiumBrowser("linux", (p) => p === "/usr/bin/chromium");
    expect(mockFound).toEqual({ name: "Chromium", execPath: "/usr/bin/chromium" });
    expect(findLocalChromiumBrowser("linux", () => false)).toBeNull();
  });
});
