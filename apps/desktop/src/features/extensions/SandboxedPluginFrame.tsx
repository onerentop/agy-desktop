import { useEffect, useMemo, useRef } from "react";
import { useAppStore } from "../../stores/appStore.ts";

const STORAGE_PREFIX = "agy-plugin-store:";
const MAX_STORED_BYTES = 64 * 1024;

function readPluginStorage(storageKey: string): unknown {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${storageKey}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writePluginStorage(storageKey: string, data: unknown): void {
  try {
    const serialized = JSON.stringify(data);
    if (serialized.length > MAX_STORED_BYTES) return;
    window.localStorage.setItem(`${STORAGE_PREFIX}${storageKey}`, serialized);
  } catch {
    // ignore quota errors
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

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || ev.source !== win) return;
      const msg = ev.data as { type?: string; data?: unknown } | null;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "agy:plugin:ready") {
        win.postMessage(
          {
            type: "agy:plugin:init",
            storage: readPluginStorage(storageNamespace),
            metrics: metricsRef.current,
          },
          "*",
        );
      } else if (msg.type === "agy:plugin:save") {
        writePluginStorage(storageNamespace, msg.data);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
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
      srcDoc={html}
      onLoad={() => {
        const win = iframeRef.current?.contentWindow;
        if (!win) return;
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
