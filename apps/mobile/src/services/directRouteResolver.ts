import type { HostConnectionKind, RemoteStatusResponse } from "../types/mobile.ts";
import { createApiClient } from "./apiClient.ts";
import type { MobileBridge } from "./nativeBridge.ts";
import { inferConnectionKind, normalizeBaseUrl } from "./pairLinkParser.ts";

export interface DirectRouteMatch {
  url: string;
  kind: Extract<HostConnectionKind, "lan" | "tailscale">;
  latencyMs: number;
  status: RemoteStatusResponse;
}

export const DEFAULT_DIRECT_PROBE_TIMEOUT_MS = 600;

/**
 * Filters and ranks candidate direct URLs advertised by desktop `/api/status`.
 * Only accepts private LAN IPv4 or Tailscale IPv4 addresses (never arbitrary public hosts)
 * and prefers LAN over Tailscale for lowest latency on the same Wi-Fi.
 */
export function sanitizeDirectUrls(rawUrls: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(rawUrls) || rawUrls.length === 0) return [];
  const lan: string[] = [];
  const tailscale: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawUrls) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    let normalized: string;
    try {
      normalized = normalizeBaseUrl(raw);
    } catch {
      continue;
    }
    const kind = inferConnectionKind(normalized);
    if (kind !== "lan" && kind !== "tailscale") continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    if (kind === "lan") {
      lan.push(normalized);
    } else {
      tailscale.push(normalized);
    }
  }

  return [...lan, ...tailscale].slice(0, 6);
}

/**
 * Direct HTTP probing is always allowed in native Capacitor shells (iOS/Android) and on
 * non-HTTPS pages; skip on HTTPS web origins to avoid browser mixed-content errors.
 */
export function canProbeDirectLan(bridge: MobileBridge): boolean {
  if (bridge.mode === "native") return true;
  try {
    if (typeof globalThis.location !== "undefined" && globalThis.location?.protocol === "https:") {
      return false;
    }
  } catch {
    // ignore
  }
  return true;
}

/**
 * Concurrently probes all candidate LAN/Tailscale URLs and resolves with the fastest
 * reachable endpoint whose authenticated status matches the target host.
 */
export async function probeFastestDirectRoute(options: {
  directUrls: readonly string[];
  token: string;
  expectedDeviceId?: string | null;
  bridge: MobileBridge;
  timeoutMs?: number;
}): Promise<DirectRouteMatch | null> {
  if (!canProbeDirectLan(options.bridge)) return null;
  const token = options.token.trim();
  if (!token) return null;

  const candidates = sanitizeDirectUrls(options.directUrls);
  if (candidates.length === 0) return null;

  const timeoutMs = Math.max(
    300,
    Math.min(options.timeoutMs ?? DEFAULT_DIRECT_PROBE_TIMEOUT_MS, 4_000),
  );
  const expectedDeviceId = options.expectedDeviceId?.trim() || null;

  return new Promise<DirectRouteMatch | null>((resolve) => {
    let settled = false;
    let remaining = candidates.length;

    const finishOneFailure = () => {
      remaining -= 1;
      if (!settled && remaining <= 0) {
        settled = true;
        resolve(null);
      }
    };

    for (const url of candidates) {
      const kind = inferConnectionKind(url) as "lan" | "tailscale";
      const client = createApiClient({
        baseUrl: url,
        token,
        bridge: options.bridge,
        defaultTimeoutMs: timeoutMs,
        // Direct LAN / Tailscale connects straight to LanWebUiServer without relay E2EE wrapping
        e2eeHostPublicKey: null,
        relayHostId: null,
      });

      const startedAt = Date.now();
      void client
        .getStatus()
        .then((status) => {
          if (settled) return;
          if (!status?.ok) {
            finishOneFailure();
            return;
          }
          if (expectedDeviceId && status.deviceId && status.deviceId !== expectedDeviceId) {
            finishOneFailure();
            return;
          }
          settled = true;
          resolve({
            url,
            kind,
            latencyMs: Math.max(1, Date.now() - startedAt),
            status,
          });
        })
        .catch(() => {
          finishOneFailure();
        });
    }
  });
}
