import {
  type ControlPlaneTarget,
  clearRemoteControlPlaneTarget,
  detectBrowserSameOriginUrl,
  isSameOriginUrl,
  loadControlPlaneTarget,
  normalizeServerBaseUrl,
  type PairRemoteServerResult,
  pairWithRemoteServer as pairWithRemoteServerHttp,
  saveControlPlaneTarget,
} from "@agy-desktop/client-runtime";

export {
  type ControlPlaneTarget,
  clearRemoteControlPlaneTarget,
  detectBrowserSameOriginUrl,
  isSameOriginUrl,
  loadControlPlaneTarget,
  normalizeServerBaseUrl,
  type PairRemoteServerResult,
  saveControlPlaneTarget,
};

export function isElectronRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__AGY_ELECTRON_BRIDGE__);
}

export function isSameOriginBaseUrl(baseUrl: string): boolean {
  return isSameOriginUrl(baseUrl);
}

export async function pairWithRemoteServer(
  baseUrl: string,
  code: string,
  deviceName = "AGY Desktop",
): Promise<PairRemoteServerResult> {
  const normalizedBaseUrl = normalizeServerBaseUrl(baseUrl);
  const trimmedCode = code.trim();
  if (!trimmedCode) {
    throw new Error("Pairing code is required");
  }
  const trimmedLabel = deviceName.trim() || "AGY Desktop";

  // In Electron runtime, route pairing through the main-process proxy so renderer CSP stays
  // strict (`connect-src 'self'`) and the Bearer token is stored in OS safeStorage (never localStorage).
  const remoteProxy =
    typeof window !== "undefined" ? window.__AGY_ELECTRON_BRIDGE__?.remoteProxy : undefined;
  if (remoteProxy) {
    clearRemoteControlPlaneTarget();
    const paired = await remoteProxy.pair({
      baseUrl: normalizedBaseUrl,
      code: trimmedCode,
      deviceName: trimmedLabel,
    });
    return {
      token: "",
      baseUrl: paired.baseUrl,
      label: paired.label,
    };
  }

  return pairWithRemoteServerHttp(normalizedBaseUrl, trimmedCode, trimmedLabel);
}
