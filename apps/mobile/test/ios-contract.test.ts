import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { patchPbxprojForRelease } from "../scripts/apply-ios-signing.mjs";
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
  it("implements all 14 Capacitor plugin methods and 8 native events in AgyNativePlugin.swift", () => {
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
      "startAudioCapture",
      "stopAudioCapture",
      "startNativeSpeechRecognition",
      "stopNativeSpeechRecognition",
      "speakText",
      "stopSpeak",
      "exportTextFile",
      "writeClipboard",
    ]) {
      expect(source).toContain(`CAPPluginMethod(name: "${method}"`);
      expect(source).toContain(`@objc public func ${method}(`);
    }
    for (const eventName of [
      "sseOpen",
      "sseEvent",
      "sseError",
      "voiceLevel",
      "speechPartial",
      "speechResult",
      "speechError",
      "ttsState",
    ]) {
      expect(source).toContain(`notifyListeners("${eventName}"`);
    }
    // Presenter safety checks and asyncAfter fallback when UIKit silently declines present()
    expect(source).toContain("!current.isBeingPresented");
    expect(source).toContain("current.viewIfLoaded?.window != nil");
    expect(source).toContain("DispatchQueue.main.asyncAfter(deadline: .now() + 0.6)");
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

  it("configures Info.plist with Local Network, Camera, Photo Library, ATS, Porcelain Status Bar, and agy:// scheme", () => {
    const plist = fs.readFileSync(path.join(iosRoot, "App/Info.plist"), "utf8");
    expect(plist).toContain("NSLocalNetworkUsageDescription");
    expect(plist).toContain("NSCameraUsageDescription");
    expect(plist).toContain("NSPhotoLibraryUsageDescription");
    expect(plist).toContain("NSMicrophoneUsageDescription");
    expect(plist).toContain("NSSpeechRecognitionUsageDescription");
    // iOS 10+ ignores NSAllowsArbitraryLoads if NSAllowsLocalNetworking is also present,
    // which blocks custom/Tailscale HTTP domains like http://host.ts.example.com:39393.
    expect(plist).toContain("NSAllowsArbitraryLoads");
    expect(plist).not.toContain("NSAllowsLocalNetworking");
    expect(plist).toContain("UIStatusBarStyleDarkContent");
    expect(plist).toContain("<string>agy</string>");
    expect(plist).toContain("<key>ITSAppUsesNonExemptEncryption</key>");
    expect(plist).toMatch(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
    expect(plist).toMatch(/<key>UIFileSharingEnabled<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>LSSupportsOpeningDocumentsInPlace<\/key>\s*<true\/>/);
  });

  it("patches only the App Release configuration for manual, automatic, and unsigned signing", () => {
    const pbxproj = fs.readFileSync(path.join(iosRoot, "App.xcodeproj/project.pbxproj"), "utf8");

    const manualPatched = patchPbxprojForRelease(pbxproj, {
      mode: "manual",
      version: "1.2.3",
      buildNumber: "42",
      bundleId: "com.example.agyremote",
      teamId: "ABCDE12345",
      signIdentity: "Apple Distribution: Example Inc (ABCDE12345)",
      profileName: "AGY Remote AppStore",
    });
    expect(manualPatched).toContain("MARKETING_VERSION = 1.2.3;");
    expect(manualPatched).toContain("CURRENT_PROJECT_VERSION = 42;");
    expect(manualPatched).toContain("PRODUCT_BUNDLE_IDENTIFIER = com.example.agyremote;");
    expect(manualPatched).toContain("DEVELOPMENT_TEAM = ABCDE12345;");
    expect(manualPatched).toContain("CODE_SIGN_STYLE = Manual;");
    expect(manualPatched).toContain(
      'PROVISIONING_PROFILE_SPECIFIER = "AGY Remote AppStore";',
    );
    expect(manualPatched).toContain(
      '"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution: Example Inc (ABCDE12345)";',
    );
    // Debug configuration should remain untouched with default bundle ID and version
    expect(manualPatched).toContain("PRODUCT_BUNDLE_IDENTIFIER = com.agydesktop.mobile;");
    expect(manualPatched).toContain("MARKETING_VERSION = 1.0;");

    const autoPatched = patchPbxprojForRelease(manualPatched, {
      mode: "automatic",
      version: "1.2.4",
      buildNumber: "43",
      bundleId: "com.example.agyremote",
      teamId: "ABCDE12345",
    });
    expect(autoPatched).toContain("CODE_SIGN_STYLE = Automatic;");
    expect(autoPatched).toContain('CODE_SIGN_IDENTITY = "Apple Distribution";');
    expect(autoPatched).not.toContain("PROVISIONING_PROFILE_SPECIFIER");

    const unsignedPatched = patchPbxprojForRelease(pbxproj, {
      mode: "unsigned",
      version: "0.2.0",
      buildNumber: "7",
      bundleId: "com.agydesktop.mobile",
    });
    expect(unsignedPatched).toContain("MARKETING_VERSION = 0.2.0;");
    expect(unsignedPatched).toContain("CURRENT_PROJECT_VERSION = 7;");
    expect(unsignedPatched).not.toContain("DEVELOPMENT_TEAM =");
  });

  it("configures GitHub Actions workflow with automatic/manual signing, TestFlight upload, and credential cleanup", () => {
    const workflowPath = path.resolve(__dirname, "../../../.github/workflows/build-mobile.yml");
    const yaml = fs.readFileSync(workflowPath, "utf8");
    expect(yaml).toContain("upload_testflight:");
    expect(yaml).toContain("ios_signing:");
    expect(yaml).toContain("apply-ios-signing.mjs");
    expect(yaml).toContain("-allowProvisioningUpdates");
    expect(yaml).toContain("xcrun altool --upload-app");
    expect(yaml).toContain("Cleanup Apple signing credentials");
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

  it("preserves SSE comment heartbeats, avoids 15s URLRequest idle timeout override, and omits HTTP/2-forbidden Connection header", () => {
    const swiftSource = fs.readFileSync(path.join(iosRoot, "App/AgyNativePlugin.swift"), "utf8");
    const javaPath = path.resolve(
      __dirname,
      "../android/app/src/main/java/com/agydesktop/mobile/AgyNativePlugin.java",
    );
    const javaSource = fs.readFileSync(javaPath, "utf8");

    // iOS must not override 70s idle read timeout with 15s connectTimeout on URLRequest
    expect(swiftSource).toContain("private static let idleReadTimeoutSeconds: TimeInterval = 70.0");
    expect(swiftSource).toContain("timeoutInterval: idleTimeout");
    expect(swiftSource).not.toContain("timeoutInterval: connectTimeout");

    // iOS must not send HTTP/2-forbidden "Connection: keep-alive" header on SSE requests
    expect(swiftSource).not.toContain('forHTTPHeaderField: "Connection"');
    expect(swiftSource).toContain('k.lowercased() == "connection"');

    // Both iOS and Android native SSE parsers must forward ":" comment keep-alives as heartbeat events
    expect(swiftSource).toContain('onEvent(id, "heartbeat", comment)');
    expect(javaSource).toContain('heartbeatPayload.put("event", "heartbeat")');
  });
});
