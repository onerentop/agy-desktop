import type { McpServer, McpTestResult } from "@agy-desktop/shared";
import { Activity, Loader2, Plug, Power, RefreshCw, ShieldAlert, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.ts";
import {
  listMcpServersRpc,
  REMOTE_WRITE_PROTECTED_MESSAGE,
  testMcpServerRpc,
  toggleMcpServerRpc,
} from "../../services/mobileOpsApi.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import { mobileRuntime } from "../../stores/slices/runtime.ts";

interface MobileMcpSheetProps {
  open: boolean;
  onClose: () => void;
}

export default function MobileMcpSheet({ open, onClose }: MobileMcpSheetProps) {
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);

  const [servers, setServers] = useState<McpServer[]>([]);
  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadServers = useCallback(async () => {
    const client = mobileRuntime.activeApiClient;
    if (!client) {
      setError("当前未连接到任何桌面主机");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await listMcpServersRpc(client);
      setServers(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载 MCP 服务器失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadServers();
  }, [open, loadServers]);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  const handleToggle = async (server: McpServer) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`toggle:${server.id}`);
    try {
      const updated = await toggleMcpServerRpc(
        client,
        server.id,
        !server.enabled,
        allowRemoteFullAccess,
      );
      setServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      showToast(
        updated.enabled ? `已启用 MCP「${updated.name}」` : `已停用 MCP「${updated.name}」`,
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "切换 MCP 状态失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleTest = async (server: McpServer) => {
    const client = mobileRuntime.activeApiClient;
    if (!client) return;
    setBusyKey(`test:${server.id}`);
    try {
      const res = await testMcpServerRpc(client, server.id, allowRemoteFullAccess);
      setTestResults((prev) => ({ ...prev, [server.id]: res }));
      showToast(
        res.ok
          ? `连通正常 (${res.latencyMs}ms${typeof res.toolsCount === "number" ? ` · ${res.toolsCount} 工具` : ""})`
          : res.message || "连通性测试失败",
        res.ok ? "success" : "error",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "连通性测试失败", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const writeDisabled = !allowRemoteFullAccess || busyKey !== null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭 MCP 服务器面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="MCP 服务器"
        className="safe-pb relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex shrink-0 items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Plug className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[15px] font-bold text-[var(--text-primary)]">
              MCP 服务器
            </span>
            <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
              {servers.length}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="刷新 MCP 列表"
              onClick={() => void loadServers()}
              disabled={loading}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-transform enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-transform enabled:active:scale-[0.96]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overscroll-contain flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
          {!allowRemoteFullAccess ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-[13px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--status-warning-fg)]"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{REMOTE_WRITE_PROTECTED_MESSAGE}</span>
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              aria-live="assertive"
              className="rounded-[13px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]"
            >
              {error}
            </div>
          ) : null}

          {loading && servers.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>正在拉取 MCP 服务器列表…</span>
            </div>
          ) : servers.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
              桌面端尚未配置 MCP 服务器
            </div>
          ) : (
            <div className="space-y-2.5">
              {servers.map((server) => {
                const testResult = testResults[server.id];
                const endpointPreview =
                  server.transport === "stdio"
                    ? [server.command, ...server.args].filter(Boolean).join(" ")
                    : server.url || "";
                return (
                  <article
                    key={server.id}
                    className="rounded-[15px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                          {server.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--text-muted)]">
                          <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono uppercase text-[var(--text-secondary)]">
                            {server.transport}
                          </span>
                          <span>{server.scope === "global" ? "全局" : "项目"}</span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          server.enabled
                            ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                            : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                        }`}
                      >
                        {server.enabled ? "已启用" : "已停用"}
                      </span>
                    </div>

                    {endpointPreview ? (
                      <div className="mt-2 truncate font-mono text-[11px] text-[var(--text-muted)]">
                        {endpointPreview}
                      </div>
                    ) : null}

                    {testResult ? (
                      <div
                        aria-live="polite"
                        className={`mt-2 rounded-[10px] border px-2.5 py-1.5 text-[11.5px] ${
                          testResult.ok
                            ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                            : "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                        }`}
                      >
                        {testResult.ok
                          ? `连通正常 · ${testResult.latencyMs}ms${typeof testResult.toolsCount === "number" ? ` · ${testResult.toolsCount} 工具` : ""}`
                          : testResult.message || "连通性测试失败"}
                      </div>
                    ) : null}

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={writeDisabled}
                        onClick={() => void handleToggle(server)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {busyKey === `toggle:${server.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Power className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                        )}
                        <span>{server.enabled ? "停用" : "启用"}</span>
                      </button>

                      <button
                        type="button"
                        disabled={writeDisabled}
                        onClick={() => void handleTest(server)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {busyKey === `test:${server.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Activity className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                        )}
                        <span>连通测试</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
