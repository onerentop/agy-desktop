import { useEffect, useMemo, useRef } from "react";
import { enforceHtmlCsp } from "../../lib/genUiUtils.ts";
import { useAppStore } from "../../stores/appStore.ts";

const STORAGE_PREFIX = "agy-plugin-store:";
export const MAX_STORED_BYTES = 64 * 1024;
export const MAX_TOTAL_PLUGIN_STORAGE_BYTES = 512 * 1024;
const STORAGE_SYNC_EVENT = "agy:plugin-storage-sync";
const PLUGIN_CSP_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;";

const utf8Encoder = new TextEncoder();

function getUtf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).length;
}

export function injectPluginCsp(html: string): string {
  return enforceHtmlCsp(html, PLUGIN_CSP_POLICY);
}

function readPluginStorage(storageKey: string): unknown {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${storageKey}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writePluginStorage(
  storageKey: string,
  data: unknown,
  sourceWindow?: Window | null,
): boolean {
  try {
    const serialized = JSON.stringify(data);
    if (serialized === undefined) return false;
    const entryBytes = getUtf8ByteLength(serialized);
    if (entryBytes > MAX_STORED_BYTES) return false;

    const targetKey = `${STORAGE_PREFIX}${storageKey}`;
    let totalBytes = entryBytes;
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith(STORAGE_PREFIX) || key === targetKey) continue;
      const existing = window.localStorage.getItem(key);
      if (existing) {
        totalBytes += getUtf8ByteLength(existing);
        if (totalBytes > MAX_TOTAL_PLUGIN_STORAGE_BYTES) return false;
      }
    }
    if (totalBytes > MAX_TOTAL_PLUGIN_STORAGE_BYTES) return false;

    window.localStorage.setItem(targetKey, serialized);
    window.dispatchEvent(
      new CustomEvent(STORAGE_SYNC_EVENT, {
        detail: { namespace: storageKey, data, sourceWindow: sourceWindow ?? null },
      }),
    );
    return true;
  } catch {
    // ignore quota errors
    return false;
  }
}

/**
 * Sandboxed plugin iframe (`sandbox="allow-scripts"`) with a safe, origin-validated
 * `postMessage` bridge providing per-plugin persistence and live workspace telemetry.
 */
export function SandboxedPluginFrame({
  pluginKey,
  title,
  html,
  className,
}: {
  pluginKey: string;
  title: string;
  html: string;
  className?: string;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const turns = useAppStore((s) => s.turns);
  const reviewStatus = useAppStore((s) => s.reviewStatus);
  const workersByParent = useAppStore((s) => s.workersByParent);

  // Share storage across views/widgets belonging to the same plugin ID (prefix before first ':')
  const storageNamespace = pluginKey.split(":")[0] || pluginKey;

  const liveMetrics = useMemo(() => {
    const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
    const totalTokens = turns.reduce(
      (sum, tr) => sum + tr.inputTokens + tr.outputTokens + tr.thinkingTokens,
      0,
    );
    const effectiveParent = activeSession?.parentSessionId ?? activeSessionId;
    const workersCount = effectiveParent ? (workersByParent[effectiveParent]?.length ?? 0) : 0;
    return {
      sessionTitle: activeSession?.title ?? "No active session",
      turnsCount: turns.length,
      totalTokens,
      dirtyFilesCount: reviewStatus?.dirtyCount ?? 0,
      branch: reviewStatus?.branch ?? null,
      workersCount,
    };
  }, [activeSessionId, sessions, turns, reviewStatus, workersByParent]);

  const metricsRef = useRef(liveMetrics);
  metricsRef.current = liveMetrics;
  const initializedRef = useRef(false);
  const safeHtml = useMemo(() => injectPluginCsp(html), [html]);
  const prevSafeHtmlRef = useRef(safeHtml);
  if (prevSafeHtmlRef.current !== safeHtml) {
    prevSafeHtmlRef.current = safeHtml;
    initializedRef.current = false;
  }

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || ev.source !== win || ev.origin !== "null") return;
      const msg = ev.data as { type?: string; data?: unknown } | null;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "agy:plugin:ready") {
        initializedRef.current = true;
        win.postMessage(
          {
            type: "agy:plugin:init",
            storage: readPluginStorage(storageNamespace),
            metrics: metricsRef.current,
          },
          "*",
        );
      } else if (msg.type === "agy:plugin:save") {
        writePluginStorage(storageNamespace, msg.data, win);
      }
    };
    const onStorageSync = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          namespace: string;
          data: unknown;
          sourceWindow: Window | null;
        }>
      ).detail;
      if (!detail || detail.namespace !== storageNamespace) return;
      const win = iframeRef.current?.contentWindow;
      if (!win || detail.sourceWindow === win) return;
      win.postMessage(
        {
          type: "agy:plugin:init",
          storage: detail.data,
          metrics: metricsRef.current,
        },
        "*",
      );
    };
    window.addEventListener("message", onMessage);
    window.addEventListener(STORAGE_SYNC_EVENT, onStorageSync);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener(STORAGE_SYNC_EVENT, onStorageSync);
    };
  }, [storageNamespace]);

  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: "agy:plugin:metrics", metrics: liveMetrics }, "*");
  }, [liveMetrics]);

  return (
    <iframe
      ref={iframeRef}
      title={title}
      sandbox="allow-scripts"
      srcDoc={safeHtml}
      onLoad={() => {
        if (initializedRef.current) return;
        const win = iframeRef.current?.contentWindow;
        if (!win) return;
        initializedRef.current = true;
        win.postMessage(
          {
            type: "agy:plugin:init",
            storage: readPluginStorage(storageNamespace),
            metrics: metricsRef.current,
          },
          "*",
        );
      }}
      className={className}
    />
  );
}
