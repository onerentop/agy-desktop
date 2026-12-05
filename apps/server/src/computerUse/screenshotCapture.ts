import fs from "node:fs";
import type {
  ComputerActionInput,
  ComputerActionResult,
  ComputerCaptureSource,
  ComputerDisplayMetrics,
  ComputerRect,
  ComputerScreenshotMeta,
  ComputerSomMark,
  ComputerUiTreeSnapshot,
  ComputerUsePolicyState,
  HostRpcMethods,
} from "@agy-desktop/shared";
import {
  type ContactSheetFrameInput,
  composeBgraContactSheet,
} from "../computerUseContactSheet.ts";
import {
  buildSomMarksFromUiTree,
  DEFAULT_SOM_MAX_MARKS,
  MAX_SOM_MAX_MARKS,
  renderSomOverlayOnBgraBitmap,
} from "../computerUseSom.ts";
import type { RustHostClient } from "../hostClient.ts";
import { desktopCapturer, nativeImage, screen } from "../hostPlatform.ts";
import {
  buildMacosPermissionErrorResult,
  computeSafeCropRect,
  computeScaledCaptureSize,
  isMacosPermissionCheck,
  isNativeComputerUseSupported,
  mapCoordinatesToPhysicalScreen,
  matchesBlockedProcessOrWindow,
  resolveScreenshotDetailProfile,
} from "./helpers.ts";

export interface ScreenshotCaptureContext {
  host: RustHostClient;
  enableNativeFastCapture: boolean;
  getPolicyState: () => Promise<ComputerUsePolicyState>;
  getDisplayMetrics: () => Promise<ComputerDisplayMetrics>;
  getSessionScreenshotMeta: (sessionId?: string | null) => ComputerScreenshotMeta | null;
  setSessionScreenshotMeta: (
    sessionId: string | null | undefined,
    meta: ComputerScreenshotMeta,
  ) => void;
  recordAllowedAudit: (
    input: ComputerActionInput,
    remainingSteps: number,
    summary: string,
  ) => Promise<void>;
}

export async function listCaptureSources(
  ctx: Pick<ScreenshotCaptureContext, "getPolicyState">,
  blockedProcesses?: string[],
): Promise<ComputerCaptureSource[]> {
  let blockedList = blockedProcesses;
  if (!blockedList) {
    const policy = await ctx.getPolicyState().catch(() => null);
    blockedList = [
      ...(policy?.hardBlockedProcesses ?? []),
      ...(policy?.customBlockedProcesses ?? []),
    ];
  }
  const sources = await desktopCapturer.getSources({
    types: ["screen", "window"],
    thumbnailSize: { width: 320, height: 180 },
    fetchWindowIcons: false,
  });
  const hasBlockedWindowVisible = sources.some(
    (src) => !src.id.startsWith("screen:") && matchesBlockedProcessOrWindow(src.name, blockedList),
  );
  const filtered: ComputerCaptureSource[] = [];
  for (const src of sources) {
    const isScreen = src.id.startsWith("screen:");
    if (!isScreen && matchesBlockedProcessOrWindow(src.name, blockedList)) {
      // Omit sensitive/blocked windows entirely so titles & thumbnails are never leaked
      continue;
    }
    filtered.push({
      id: src.id,
      name: src.name,
      kind: isScreen ? "screen" : "window",
      // Blank screen thumbnails whenever a blocked sensitive window is open on screen
      thumbnailDataUrl: isScreen && hasBlockedWindowVisible ? "" : src.thumbnail.toDataURL(),
    });
  }
  return filtered;
}

async function detectBlockedVisibleWindow(
  host: RustHostClient,
  sessionId: string | null | undefined,
  allBlocked: string[],
): Promise<string | null> {
  if (isNativeComputerUseSupported()) {
    try {
      const res = await host.call("computer.nativeExecute", {
        actionKind: "check_sensitive_windows",
        sessionId: sessionId ?? null,
        selfPid: process.pid,
      });
      if (res.ok) {
        return res.blockedWindow ?? null;
      }
    } catch {
      // Fall through to 1x1 thumbnail window-title check if native RPC fails
    }
  }
  try {
    const winSources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 1, height: 1 },
      fetchWindowIcons: false,
    });
    const hit = winSources.find(
      (s) => !s.id.startsWith("screen:") && matchesBlockedProcessOrWindow(s.name, allBlocked),
    );
    return hit?.name ?? null;
  } catch {
    return null;
  }
}

/**
 * Sub-50ms Win32 native GDI screen capture (`BitBlt` / `StretchBlt(HALFTONE)` via Rust host-core).
 * Returns `null` only when native capture is unavailable/unsupported so the caller can gracefully
 * fall back to Electron's `desktopCapturer`; policy rejections are always returned directly.
 */
async function tryCaptureNativeFastScreen(
  ctx: ScreenshotCaptureContext,
  input: ComputerActionInput,
  scaleFactor: number,
  primaryPhysW: number,
  primaryPhysH: number,
  metrics: ComputerDisplayMetrics | null,
): Promise<ComputerActionResult | null> {
  if (
    !ctx.enableNativeFastCapture ||
    !isNativeComputerUseSupported() ||
    typeof nativeImage?.createFromBitmap !== "function"
  ) {
    return null;
  }

  const wantedTitle = (input.windowTitle ?? "").trim();
  const isWindowCapture = Boolean(wantedTitle);
  let srcRect: ComputerRect | undefined;
  let dstWidth: number | undefined;
  let dstHeight: number | undefined;
  const detailProfile = resolveScreenshotDetailProfile(input.detail);

  if (!isWindowCapture) {
    if (input.region) {
      const prevMeta = ctx.getSessionScreenshotMeta(input.sessionId);
      const topLeft = mapCoordinatesToPhysicalScreen(
        { x: input.region.x, y: input.region.y },
        input.coordinateSpace,
        prevMeta,
        metrics,
      );
      const bottomRight = mapCoordinatesToPhysicalScreen(
        { x: input.region.x + input.region.width, y: input.region.y + input.region.height },
        input.coordinateSpace,
        prevMeta,
        metrics,
      );
      const cropW = Math.max(16, Math.min(3840, Math.round(bottomRight.x - topLeft.x)));
      const cropH = Math.max(16, Math.min(2160, Math.round(bottomRight.y - topLeft.y)));
      srcRect = {
        left: Math.round(topLeft.x),
        top: Math.round(topLeft.y),
        width: cropW,
        height: cropH,
      };
      dstWidth = cropW;
      dstHeight = cropH;
    } else {
      const scaled = computeScaledCaptureSize(primaryPhysW, primaryPhysH, detailProfile.maxEdge);
      dstWidth = scaled.width;
      dstHeight = scaled.height;
    }
  }

  const requestedMaxMarks = Math.max(
    1,
    Math.min(MAX_SOM_MAX_MARKS, Math.round(input.maxMarks ?? DEFAULT_SOM_MAX_MARKS)),
  );

  let res: HostRpcMethods["computer.nativeExecute"]["result"] | null = null;
  try {
    res = await ctx.host.call("computer.nativeExecute", {
      actionKind: "capture_screen_fast",
      sessionId: input.sessionId ?? null,
      selfPid: process.pid,
      ...(isWindowCapture
        ? {
            windowTitle: wantedTitle,
            targetProcess: input.targetProcess,
            maxEdge: detailProfile.maxEdge,
          }
        : {
            srcRect,
            dstWidth,
            dstHeight,
          }),
      annotate: Boolean(input.annotate),
      maxDepth: 8,
      maxNodes: Math.min(200, Math.max(80, requestedMaxMarks * 3)),
    });
  } catch (err) {
    const permErr = buildMacosPermissionErrorResult(err);
    if (permErr) {
      return permErr;
    }
    return null;
  }

  if (!res || typeof res !== "object" || typeof res.ok !== "boolean" || !res.check) {
    return null;
  }

  if (!res.ok) {
    if (isMacosPermissionCheck(res.check, res.message)) {
      return {
        ok: false,
        check: {
          ...res.check,
          code: "MACOS_PERMISSION_REQUIRED",
          reason: res.check.reason || res.message,
        },
        message: res.message || res.check.reason,
      };
    }
    // Only fall back to Electron desktopCapturer on low-level GDI/native capture failure; never bypass policy rejections.
    if (res.check.code === "NATIVE_CAPTURE_FAILED") {
      return null;
    }
    return {
      ok: false,
      check: res.check,
      message: res.message || res.check.reason,
    };
  }

  const nativeCapture = res.nativeCapture;
  if (!nativeCapture?.bgraPath) {
    return null;
  }

  let bgraBuffer: Buffer;
  try {
    bgraBuffer = fs.readFileSync(nativeCapture.bgraPath);
  } catch {
    return null;
  } finally {
    try {
      fs.rmSync(nativeCapture.bgraPath, { force: true });
    } catch {
      // Ignore best-effort temp frame cleanup failure
    }
  }

  const outWidth = nativeCapture.width;
  const outHeight = nativeCapture.height;
  const regionRect = nativeCapture.region;
  if (bgraBuffer.length < outWidth * outHeight * 4) {
    return null;
  }

  let somMarks: ComputerSomMark[] | undefined;
  let annotated = false;
  let somSkippedReason = res.somSkippedReason ?? undefined;

  if (input.annotate && res.uiTree) {
    const computed = buildSomMarksFromUiTree({
      uiTree: res.uiTree,
      imageWidth: outWidth,
      imageHeight: outHeight,
      referencePhysicalRect: regionRect,
      maxMarks: input.maxMarks,
    });
    if (computed.length > 0) {
      somMarks = computed;
      bgraBuffer = renderSomOverlayOnBgraBitmap(bgraBuffer, outWidth, outHeight, computed);
      annotated = true;
    } else {
      somSkippedReason = "No interactive UIA controls fell within the captured frame.";
    }
  }

  const img = nativeImage.createFromBitmap(bgraBuffer, { width: outWidth, height: outHeight });
  let mimeType: "image/jpeg" | "image/png" = "image/png";
  let capturedDataUrl: string;
  if (typeof img.toJPEG === "function") {
    const jpegBuf = img.toJPEG(detailProfile.jpegQuality);
    if (jpegBuf && jpegBuf.length > 0) {
      mimeType = "image/jpeg";
      capturedDataUrl = `data:image/jpeg;base64,${jpegBuf.toString("base64")}`;
    } else {
      capturedDataUrl = img.toDataURL();
    }
  } else {
    capturedDataUrl = img.toDataURL();
  }

  const nativeBackendTag =
    nativeCapture.backend === "wgc"
      ? "nativeWgc"
      : nativeCapture.backend === "dxgi"
        ? "nativeDxgi"
        : "nativeGdi";
  const dxgiExtra =
    nativeCapture.backend === "wgc" || nativeCapture.backend === "dxgi"
      ? `${nativeCapture.reusedCachedFrame ? ", cached" : ""}${typeof nativeCapture.dirtyRects === "number" ? `, dirty=${nativeCapture.dirtyRects}` : ""}`
      : "";

  const finalMetrics = res.displayMetrics ?? metrics;
  const sourceName = isWindowCapture ? res.targetWindow?.title || wantedTitle : "整个屏幕";
  const screenshotMeta: ComputerScreenshotMeta = {
    imageWidth: outWidth,
    imageHeight: outHeight,
    sourceKind: isWindowCapture ? "window" : "screen",
    sourceName,
    region: isWindowCapture ? null : regionRect,
    scaleFactor,
    virtualScreen: finalMetrics?.virtualScreen ?? {
      left: 0,
      top: 0,
      width: primaryPhysW,
      height: primaryPhysH,
    },
    cursorX: finalMetrics?.cursorX ?? 0,
    cursorY: finalMetrics?.cursorY ?? 0,
    foregroundWindow: finalMetrics?.foregroundWindow ?? null,
    mimeType,
    ...(input.annotate
      ? {
          annotated,
          ...(somMarks ? { somMarks } : {}),
          ...(somSkippedReason ? { somSkippedReason } : {}),
        }
      : {}),
  };

  if (!isWindowCapture) {
    ctx.setSessionScreenshotMeta(input.sessionId, screenshotMeta);
  }
  void ctx.recordAllowedAudit(
    input,
    res.check.remainingSteps,
    `Captured ${nativeBackendTag} ${isWindowCapture ? "window " : ""}${detailProfile.detail} ${input.region ? "zoom " : ""}${annotated ? `SoM(${somMarks?.length ?? 0}) ` : ""}screenshot from ${sourceName} (${outWidth}x${outHeight}, ${nativeCapture.elapsedMs}ms, ${mimeType})`,
  );

  return {
    ok: true,
    check: res.check,
    message: `Captured "${sourceName}" (${outWidth}x${outHeight}, scale=${scaleFactor}x, detail=${detailProfile.detail}, ${nativeBackendTag}=${nativeCapture.elapsedMs}ms${dxgiExtra}${annotated ? `, somMarks=${somMarks?.length ?? 0}` : ""})`,
    capturedDataUrl,
    screenshotMeta,
    displayMetrics: finalMetrics ?? undefined,
    ...(res.targetWindow ? { targetWindow: res.targetWindow } : {}),
  };
}

export async function captureGuardedScreenshot(
  ctx: ScreenshotCaptureContext,
  input: ComputerActionInput,
  allBlocked: string[],
  preflightRemainingSteps: number,
  consumeStep: () => Promise<ComputerActionResult["check"]>,
): Promise<ComputerActionResult> {
  const rejectBeforeBudget = (code: string, message: string): ComputerActionResult => ({
    ok: false,
    check: {
      allowed: false,
      code,
      reason: message,
      remainingSteps: preflightRemainingSteps,
    },
    message,
  });

  const metrics = await ctx.getDisplayMetrics().catch(() => null);
  let scaleFactor = 1;
  let primaryPhysW = metrics?.primaryWidth || 1920;
  let primaryPhysH = metrics?.primaryHeight || 1080;
  try {
    const display = screen.getPrimaryDisplay();
    scaleFactor = display.scaleFactor || 1;
    if (!metrics?.primaryWidth) {
      primaryPhysW = Math.round(display.size.width * scaleFactor);
      primaryPhysH = Math.round(display.size.height * scaleFactor);
    }
  } catch {
    // Fallback in non-Electron unit test environments
  }

  const wantedTitle = (input.windowTitle ?? "").trim().toLowerCase();

  // Ultra-fast native WGC/DXGI/GDI path (~15-30ms vs ~3000-4000ms Electron desktopCapturer)
  // for full-screen, region zoom, AND occluded background single-window captures.
  const nativeResult = await tryCaptureNativeFastScreen(
    ctx,
    input,
    scaleFactor,
    primaryPhysW,
    primaryPhysH,
    metrics,
  );
  if (nativeResult) {
    return nativeResult;
  }

  const detailProfile = resolveScreenshotDetailProfile(input.detail);

  // If user requests a zoomed region, capture at full native resolution before cropping for crisp small-text legibility.
  const captureSize = input.region
    ? { width: Math.min(3840, primaryPhysW), height: Math.min(2160, primaryPhysH) }
    : computeScaledCaptureSize(primaryPhysW, primaryPhysH, detailProfile.maxEdge);

  let matched: Awaited<ReturnType<typeof desktopCapturer.getSources>>[number] | undefined;

  if (wantedTitle) {
    const windowSources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: captureSize,
      fetchWindowIcons: false,
    });
    matched = windowSources.find(
      (s) => !s.id.startsWith("screen:") && s.name.toLowerCase().includes(wantedTitle),
    );
    if (!matched) {
      return rejectBeforeBudget(
        "WINDOW_NOT_FOUND",
        `Requested window "${input.windowTitle?.trim()}" was not found; refusing to fall back to full-screen capture.`,
      );
    }
  } else {
    // Fast path: capture ONLY the screen source (skipping expensive thumbnail rendering of all background windows)
    // while running <1ms native Win32 EnumWindows sensitive-window screening in parallel.
    const [screenSources, sensitiveWindowName] = await Promise.all([
      desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: captureSize,
        fetchWindowIcons: false,
      }),
      detectBlockedVisibleWindow(ctx.host, input.sessionId, allBlocked),
    ]);
    const sensitiveInSources = screenSources.find(
      (s) => !s.id.startsWith("screen:") && matchesBlockedProcessOrWindow(s.name, allBlocked),
    );
    const blockedVisibleName = sensitiveWindowName ?? sensitiveInSources?.name ?? null;
    if (blockedVisibleName) {
      return rejectBeforeBudget(
        "BLOCKED_CAPTURE_SOURCE",
        `Full-screen screenshot refused: blocked window "${blockedVisibleName}" is visible`,
      );
    }
    matched = screenSources.find((s) => s.id.startsWith("screen:")) ?? screenSources[0];
  }

  if (!matched) {
    return rejectBeforeBudget("NO_CAPTURE_SOURCE", "No capture source available");
  }

  if (matchesBlockedProcessOrWindow(matched.name, allBlocked)) {
    return rejectBeforeBudget(
      "BLOCKED_CAPTURE_SOURCE",
      `Matched capture source "${matched.name}" is blocked by Computer Use policy`,
    );
  }

  let img = matched.thumbnail;
  const rawSize = img.getSize();
  const isScreenSource = matched.id.startsWith("screen:");
  let regionRect: ComputerRect | null = isScreenSource
    ? {
        left: 0,
        top: 0,
        width: primaryPhysW,
        height: primaryPhysH,
      }
    : null;

  if (input.region && !isScreenSource) {
    return rejectBeforeBudget(
      "invalid_input",
      "Region zoom is only supported for screen captures, not single-window captures.",
    );
  }

  // Optional Set-of-Marks (SoM) UIA capture before consuming the final lease step so even the last step succeeds.
  let somUiTree: ComputerUiTreeSnapshot | null = null;
  let somSkippedReason: string | undefined;
  if (input.annotate) {
    if (!isNativeComputerUseSupported()) {
      somSkippedReason =
        "Native UI Automation / Accessibility SoM overlay is only supported on Windows and macOS.";
    } else {
      const requestedMaxMarks = Math.max(
        1,
        Math.min(MAX_SOM_MAX_MARKS, Math.round(input.maxMarks ?? DEFAULT_SOM_MAX_MARKS)),
      );
      try {
        const uiaRes = await ctx.host.call("computer.nativeExecute", {
          actionKind: "ui_tree_som",
          sessionId: input.sessionId ?? null,
          selfPid: process.pid,
          windowTitle: isScreenSource ? undefined : input.windowTitle || matched.name,
          targetProcess: input.targetProcess,
          maxDepth: 8,
          maxNodes: Math.min(200, Math.max(80, requestedMaxMarks * 3)),
        });
        if (uiaRes.ok && uiaRes.uiTree) {
          somUiTree = uiaRes.uiTree;
        } else {
          somSkippedReason =
            uiaRes.message || uiaRes.check?.reason || "No UIA tree available for target window.";
        }
      } catch (err) {
        somSkippedReason = err instanceof Error ? err.message : String(err);
      }
    }
  }

  // Consume a lease step only after target resolution and policy checks pass.
  const check = await consumeStep();
  if (!check.allowed) {
    return {
      ok: false,
      check,
      message: check.reason,
    };
  }

  if (
    input.region &&
    isScreenSource &&
    rawSize.width > 0 &&
    rawSize.height > 0 &&
    typeof img.crop === "function"
  ) {
    const prevMeta = ctx.getSessionScreenshotMeta(input.sessionId);
    const topLeft = mapCoordinatesToPhysicalScreen(
      { x: input.region.x, y: input.region.y },
      input.coordinateSpace,
      prevMeta,
      metrics,
    );
    const bottomRight = mapCoordinatesToPhysicalScreen(
      { x: input.region.x + input.region.width, y: input.region.y + input.region.height },
      input.coordinateSpace,
      prevMeta,
      metrics,
    );
    const scaleX = rawSize.width / Math.max(1, primaryPhysW);
    const scaleY = rawSize.height / Math.max(1, primaryPhysH);
    const cropRect = computeSafeCropRect(
      rawSize.width,
      rawSize.height,
      topLeft.x * scaleX,
      topLeft.y * scaleY,
      (bottomRight.x - topLeft.x) * scaleX,
      (bottomRight.y - topLeft.y) * scaleY,
    );
    img = img.crop(cropRect);
    regionRect = {
      left: Math.round(cropRect.x / scaleX),
      top: Math.round(cropRect.y / scaleY),
      width: Math.round(cropRect.width / scaleX),
      height: Math.round(cropRect.height / scaleY),
    };
  }

  const finalSize = img.getSize();
  const outWidth = finalSize.width || captureSize.width;
  const outHeight = finalSize.height || captureSize.height;

  let somMarks: ComputerSomMark[] | undefined;
  let annotated = false;
  if (input.annotate && somUiTree) {
    const refRect = isScreenSource ? regionRect : somUiTree.window.rect;
    if (refRect && refRect.width > 0 && refRect.height > 0) {
      const computed = buildSomMarksFromUiTree({
        uiTree: somUiTree,
        imageWidth: outWidth,
        imageHeight: outHeight,
        referencePhysicalRect: refRect,
        maxMarks: input.maxMarks,
      });
      if (computed.length > 0) {
        somMarks = computed;
        if (
          typeof img.toBitmap === "function" &&
          typeof nativeImage?.createFromBitmap === "function"
        ) {
          const rawBitmap = img.toBitmap();
          if (rawBitmap.length >= outWidth * outHeight * 4) {
            const overlaid = renderSomOverlayOnBgraBitmap(rawBitmap, outWidth, outHeight, computed);
            img = nativeImage.createFromBitmap(overlaid, { width: outWidth, height: outHeight });
            annotated = true;
          }
        }
        if (!annotated) {
          somSkippedReason = "Bitmap overlay encoder unavailable in current runtime.";
        }
      } else {
        somSkippedReason = "No interactive UIA controls fell within the captured frame.";
      }
    } else {
      somSkippedReason = "Target window physical bounds unavailable for SoM projection.";
    }
  }

  const screenshotMeta: ComputerScreenshotMeta = {
    imageWidth: outWidth,
    imageHeight: outHeight,
    sourceKind: isScreenSource ? "screen" : "window",
    sourceName: matched.name,
    region: regionRect,
    scaleFactor,
    virtualScreen: metrics?.virtualScreen ?? {
      left: 0,
      top: 0,
      width: primaryPhysW,
      height: primaryPhysH,
    },
    cursorX: metrics?.cursorX ?? 0,
    cursorY: metrics?.cursorY ?? 0,
    foregroundWindow: metrics?.foregroundWindow ?? null,
    ...(input.annotate
      ? {
          annotated,
          ...(somMarks ? { somMarks } : {}),
          ...(somSkippedReason ? { somSkippedReason } : {}),
        }
      : {}),
  };

  // Encode as JPEG using detailProfile quality to shrink payload ~85% and accelerate transport;
  // falls back cleanly to PNG data URL in unit test mocks or unsupported runtimes.
  let mimeType: "image/jpeg" | "image/png" = "image/png";
  let capturedDataUrl: string;
  if (typeof img.toJPEG === "function") {
    const jpegBuf = img.toJPEG(detailProfile.jpegQuality);
    if (jpegBuf && jpegBuf.length > 0) {
      mimeType = "image/jpeg";
      capturedDataUrl = `data:image/jpeg;base64,${jpegBuf.toString("base64")}`;
    } else {
      capturedDataUrl = img.toDataURL();
    }
  } else {
    capturedDataUrl = img.toDataURL();
  }
  screenshotMeta.mimeType = mimeType;

  // Only update coordinate-mapping context for screen captures so window-only crops don't skew screen clicks.
  if (screenshotMeta.sourceKind === "screen") {
    ctx.setSessionScreenshotMeta(input.sessionId, screenshotMeta);
  }

  void ctx.recordAllowedAudit(
    input,
    check.remainingSteps,
    `Captured ${input.region ? "zoom " : ""}${annotated ? `SoM(${somMarks?.length ?? 0}) ` : ""}screenshot from ${matched.name} (${screenshotMeta.imageWidth}x${screenshotMeta.imageHeight}, ${mimeType})`,
  );
  return {
    ok: true,
    check,
    message: `Captured "${matched.name}" (${screenshotMeta.imageWidth}x${screenshotMeta.imageHeight}, scale=${scaleFactor}x${annotated ? `, somMarks=${somMarks?.length ?? 0}` : ""})`,
    capturedDataUrl,
    screenshotMeta,
    displayMetrics: metrics ?? undefined,
  };
}

/**
 * Composes 2..4 captured data URLs into a single compact JPEG contact sheet (`#1..#4`)
 * using Electron `nativeImage` + pure BGRA tiling. Returns null if unavailable (e.g. unit mocks).
 */
export function composeContactSheetDataUrl(
  frames: ReadonlyArray<{ dataUrl: string; label?: string }>,
  maxTotalWidth = 1920,
): {
  dataUrl: string;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  frameCount: number;
} | null {
  if (
    frames.length < 2 ||
    typeof nativeImage?.createFromDataURL !== "function" ||
    typeof nativeImage?.createFromBitmap !== "function"
  ) {
    return null;
  }
  const decoded: ContactSheetFrameInput[] = [];
  for (let i = 0; i < frames.length; i += 1) {
    const item = frames[i];
    if (!item?.dataUrl) continue;
    try {
      const img = nativeImage.createFromDataURL(item.dataUrl);
      if (!img || img.isEmpty()) continue;
      const size = img.getSize();
      const bgra = img.toBitmap();
      if (size.width > 0 && size.height > 0 && bgra.length >= size.width * size.height * 4) {
        decoded.push({
          bgra,
          width: size.width,
          height: size.height,
          label: item.label ?? `#${i + 1}`,
        });
      }
    } catch {
      // Ignore undecodable mock frame
    }
  }
  const composed = composeBgraContactSheet(decoded, maxTotalWidth);
  if (!composed) return null;
  const outImg = nativeImage.createFromBitmap(composed.bgra, {
    width: composed.width,
    height: composed.height,
  });
  if (typeof outImg.toJPEG === "function") {
    const jpegBuf = outImg.toJPEG(82);
    if (jpegBuf && jpegBuf.length > 0) {
      return {
        dataUrl: `data:image/jpeg;base64,${jpegBuf.toString("base64")}`,
        mimeType: "image/jpeg",
        width: composed.width,
        height: composed.height,
        frameCount: composed.frameCount,
      };
    }
  }
  return {
    dataUrl: outImg.toDataURL(),
    mimeType: "image/png",
    width: composed.width,
    height: composed.height,
    frameCount: composed.frameCount,
  };
}
