import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostsScreen } from "../src/screens/HostsScreen.tsx";
import { setMobileBridgeForTest } from "../src/services/nativeBridge.ts";
import { resetMobileStoreForTest, useMobileStore } from "../src/stores/mobileStore.ts";

vi.mock("zustand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zustand")>();
  return {
    ...actual,
    create: ((initializer: unknown) => {
      const store = (actual.create as (init: unknown) => unknown)(initializer) as {
        getState: () => unknown;
      };
      const hook = (selector?: (state: unknown) => unknown) =>
        selector ? selector(store.getState()) : store.getState();
      return Object.assign(hook, store);
    }) as typeof actual.create,
  };
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iosRoot = path.resolve(__dirname, "../ios/App");

afterEach(() => {
  setMobileBridgeForTest(null);
  resetMobileStoreForTest();
});

describe("iOS Native Project & AgyNativePlugin Contract Parity", () => {
  it("implements all 6 Capacitor plugin methods and 3 SSE events in AgyNativePlugin.swift", () => {
    const swiftPath = path.join(iosRoot, "App/AgyNativePlugin.swift");
    const source = fs.readFileSync(swiftPath, "utf8");

    expect(source).toContain('public let jsName = "AgyNative"');
    for (const method of [
      "nativeFetch",
      "startSse",
      "stopSse",
      "notifyApproval",
      "haptic",
      "scanQrCode",
    ]) {
      expect(source).toContain(`CAPPluginMethod(name: "${method}"`);
      expect(source).toContain(`@objc public func ${method}(`);
    }
    for (const eventName of ["sseOpen", "sseEvent", "sseError"]) {
      expect(source).toContain(`notifyListeners("${eventName}"`);
    }
  });

  it("registers AgyNativePlugin via AgyViewController in Main.storyboard and Xcode project.pbxproj", () => {
    const vcSource = fs.readFileSync(path.join(iosRoot, "App/AgyViewController.swift"), "utf8");
    expect(vcSource).toContain("class AgyViewController: CAPBridgeViewController");
    expect(vcSource).toContain("bridge?.registerPluginInstance(AgyNativePlugin())");

    const storyboard = fs.readFileSync(
      path.join(iosRoot, "App/Base.lproj/Main.storyboard"),
      "utf8",
    );
    expect(storyboard).toContain('customClass="AgyViewController"');

    const pbxproj = fs.readFileSync(path.join(iosRoot, "App.xcodeproj/project.pbxproj"), "utf8");
    expect(pbxproj).toContain("AgyNativePlugin.swift in Sources");
    expect(pbxproj).toContain("AgyViewController.swift in Sources");
  });

  it("configures Info.plist with Local Network, Camera, ATS, Porcelain Status Bar, and agy:// scheme", () => {
    const plist = fs.readFileSync(path.join(iosRoot, "App/Info.plist"), "utf8");
    expect(plist).toContain("NSLocalNetworkUsageDescription");
    expect(plist).toContain("NSCameraUsageDescription");
    expect(plist).toContain("NSAllowsLocalNetworking");
    expect(plist).toContain("UIStatusBarStyleDarkContent");
    expect(plist).toContain("<string>agy</string>");
  });

  it("bundles valid 1024x1024 opaque RGB PNG AppIcons for both Porcelain Light and Dark appearances", () => {
    const iconDir = path.join(iosRoot, "App/Assets.xcassets/AppIcon.appiconset");
    const contents = JSON.parse(fs.readFileSync(path.join(iconDir, "Contents.json"), "utf8")) as {
      images: Array<{ filename?: string; size?: string }>;
    };
    const filenames = contents.images.map((item) => item.filename);
    expect(filenames).toContain("AppIcon-512@2x.png");
    expect(filenames).toContain("AppIcon-Dark-512@2x.png");

    for (const file of ["AppIcon-512@2x.png", "AppIcon-Dark-512@2x.png"]) {
      const buf = fs.readFileSync(path.join(iconDir, file));
      // PNG signature + IHDR width/height/colorType (2 = Truecolor RGB without alpha channel)
      expect(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
      expect(buf.readUInt32BE(16)).toBe(1024);
      expect(buf.readUInt32BE(20)).toBe(1024);
      expect(buf[25]).toBe(2);
    }
  });

  it("displays iOS 原生桥 in HostsScreen when running on iOS native bridge", () => {
    setMobileBridgeForTest({
      mode: "native",
      platform: "ios",
      fetch: async () => ({ status: 200, headers: {}, body: "{}" }),
      openSse: async () => ({ close: async () => {} }),
      notifyApproval: async () => {},
      haptic: async () => {},
      scanQrCode: async () => ({ cancelled: true, reason: "user_cancelled" }),
      onAppResume: () => () => {},
    });

    const now = Date.now();
    useMobileStore.setState({
      hosts: [
        {
          id: "host-ios-1",
          name: "Mac Studio",
          baseUrl: "http://192.168.1.20:39393",
          connectionKind: "lan",
          token: "tok_ios",
          deviceId: "dev-ios-1",
          deviceLabel: "AGY iPhone",
          lastConnectedAt: now,
          latencyMs: 14,
          createdAt: now,
          updatedAt: now,
        },
      ],
      activeHostId: "host-ios-1",
      connectionStatus: "live",
      deviceLabel: "AGY iPhone",
    });

    const html = renderToStaticMarkup(createElement(HostsScreen, { onOpenPairNew: () => {} }));
    expect(html).toContain("iOS 原生桥");
    expect(html).toContain("AGY iPhone");
  });
});
