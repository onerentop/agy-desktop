import type { BackgroundTaskSummary } from "@agy-desktop/shared";
import { Loader2, RefreshCw, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMobileStore } from "../../stores/mobileStore.ts";
import { formatRelativeTime } from "../../utils/format.ts";
import { showToast } from "../ToastHost.tsx";
import { bgStatusBadge, FOCUS_RING_CLS } from "./utils.ts";

export interface BgProcessesTabContentProps {
  activeSessionId: string | null;
  canBgProcesses: boolean;
}

export function BgProcessesTabContent({
  activeSessionId,
  canBgProcesses,
}: BgProcessesTabContentProps) {
  const listBgProcesses = useMobileStore((s) => s.listBgProcesses);
  const getBgOutput = useMobileStore((s) => s.getBgOutput);
  const stopBgProcess = useMobileStore((s) => s.stopBgProcess);

  const [bgLoading, setBgLoading] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);
  const [bgProcesses, setBgProcesses] = useState<BackgroundTaskSummary[]>([]);
  const [selectedBgId, setSelectedBgId] = useState<string | null>(null);
  const [bgOutput, setBgOutput] = useState<{ output: string; truncated: boolean } | null>(null);
  const [bgOutputLoading, setBgOutputLoading] = useState(false);
  const [stoppingBgId, setStoppingBgId] = useState<string | null>(null);

  const bgListSeqRef = useRef(0);
  const bgOutputSeqRef = useRef(0);

  useEffect(
    () => () => {
      bgListSeqRef.current += 1;
      bgOutputSeqRef.current += 1;
    },
    [],
  );

  const prevSessionIdRef = useRef<string | null>(activeSessionId);

  useEffect(() => {
    if (prevSessionIdRef.current === activeSessionId) return;
    prevSessionIdRef.current = activeSessionId;
    bgListSeqRef.current += 1;
    bgOutputSeqRef.current += 1;
    setBgLoading(false);
    setBgError(null);
    setBgProcesses([]);
    setSelectedBgId(null);
    setBgOutput(null);
    setBgOutputLoading(false);
    setStoppingBgId(null);
  }, [activeSessionId]);

  const loadBgList = useCallback(async () => {
    if (!activeSessionId || !canBgProcesses) return;
    const seq = ++bgListSeqRef.current;
    setBgLoading(true);
    setBgError(null);
    try {
      const list = await listBgProcesses(true, activeSessionId);
      if (seq !== bgListSeqRef.current) return;
      setBgProcesses(list);
      setSelectedBgId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      if (seq !== bgListSeqRef.current) return;
      setBgError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === bgListSeqRef.current) {
        setBgLoading(false);
      }
    }
  }, [activeSessionId, canBgProcesses, listBgProcesses]);

  useEffect(() => {
    if (activeSessionId && canBgProcesses) {
      void loadBgList();
    }
  }, [activeSessionId, canBgProcesses, loadBgList]);

  const loadBgOutputFor = useCallback(
    async (bgId: string, silent = false) => {
      const seq = ++bgOutputSeqRef.current;
      if (!silent) setBgOutputLoading(true);
      try {
        const res = await getBgOutput(bgId);
        if (seq !== bgOutputSeqRef.current) return;
        setBgOutput({ output: res.output, truncated: res.truncated });
      } catch (err) {
        if (seq !== bgOutputSeqRef.current) return;
        if (!silent) {
          showToast(err instanceof Error ? err.message : String(err), "error");
        }
      } finally {
        if (!silent && seq === bgOutputSeqRef.current) {
          setBgOutputLoading(false);
        }
      }
    },
    [getBgOutput],
  );

  const selectedBgProcess = useMemo(
    () => bgProcesses.find((p) => p.id === selectedBgId) ?? null,
    [bgProcesses, selectedBgId],
  );

  useEffect(() => {
    if (!selectedBgId || !canBgProcesses) {
      return;
    }
    void loadBgOutputFor(selectedBgId, false);
    if (selectedBgProcess?.status !== "running") {
      return;
    }
    const timer = setInterval(() => {
      void loadBgOutputFor(selectedBgId, true);
    }, 3_000);
    return () => {
      bgOutputSeqRef.current += 1;
      clearInterval(timer);
    };
  }, [selectedBgId, selectedBgProcess?.status, canBgProcesses, loadBgOutputFor]);

  const handleStopBg = async (id: string) => {
    if (stoppingBgId) return;
    setStoppingBgId(id);
    try {
      await stopBgProcess(id);
      showToast("已停止后台命令", "default");
      await loadBgList();
      if (selectedBgId === id) {
        await loadBgOutputFor(id, true);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setStoppingBgId(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      {!canBgProcesses ? (
        <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
          桌面端暂未启用后台日志能力，请更新并重启桌面端
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
              后台命令 · {bgProcesses.length} 个任务
            </span>
            <button
              type="button"
              disabled={bgLoading}
              onClick={() => void loadBgList()}
              className={`inline-flex h-9 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[11.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-45 ${FOCUS_RING_CLS}`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${bgLoading ? "animate-spin" : ""}`} />
              <span>刷新</span>
            </button>
          </div>

          {bgError ? (
            <div className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]">
              {bgError}
            </div>
          ) : bgProcesses.length === 0 ? (
            <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
              当前暂无后台运行或历史命令
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="flex max-h-[168px] shrink-0 flex-col gap-1.5 overflow-y-auto overscroll-contain">
                {bgProcesses.map((proc) => {
                  const meta = bgStatusBadge(proc.status);
                  const selected = proc.id === selectedBgId;
                  return (
                    <div
                      key={proc.id}
                      className={`flex items-center justify-between gap-2 rounded-[12px] border px-3 py-2 ${
                        selected
                          ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]/50"
                          : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedBgId(proc.id)}
                        className={`min-h-[36px] min-w-0 flex-1 rounded-[8px] text-left transition enabled:active:scale-[0.98] ${FOCUS_RING_CLS}`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold ${meta.cls}`}
                          >
                            {meta.label}
                          </span>
                          <span className="truncate font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                            {proc.command}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                          <span>{formatRelativeTime(proc.startedAt)}</span>
                          {proc.exitCode !== null ? (
                            <span className="font-mono">exit {proc.exitCode}</span>
                          ) : null}
                        </div>
                      </button>

                      {proc.status === "running" ? (
                        <button
                          type="button"
                          disabled={stoppingBgId === proc.id}
                          onClick={() => void handleStopBg(proc.id)}
                          aria-label={`停止命令 ${proc.command}`}
                          className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-2.5 text-[11px] font-semibold text-[var(--status-error)] transition enabled:active:scale-[0.96] disabled:opacity-45 ${FOCUS_RING_CLS}`}
                        >
                          {stoppingBgId === proc.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Square className="h-2.5 w-2.5 fill-current" />
                          )}
                          <span>停止</span>
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {selectedBgProcess ? (
                <div className="flex min-h-0 flex-1 flex-col rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-code)]">
                  <div className="hairline-b flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
                    <span className="truncate font-mono">
                      {selectedBgProcess.command}
                      {selectedBgProcess.status === "running" ? " · 每 3s 自动刷新" : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadBgOutputFor(selectedBgProcess.id, false)}
                      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 text-[var(--accent-brand)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                    >
                      <RefreshCw className={`h-3 w-3 ${bgOutputLoading ? "animate-spin" : ""}`} />
                      <span>拉取</span>
                    </button>
                  </div>
                  <pre className="selectable-content m-0 flex-1 overflow-auto overscroll-contain whitespace-pre-wrap break-all p-3 font-mono text-[11px] leading-[1.52] text-[var(--text-primary)]">
                    {bgOutputLoading && !bgOutput
                      ? "正在加载终端日志…"
                      : bgOutput?.output || "（暂无标准输出）"}
                  </pre>
                  {bgOutput?.truncated ? (
                    <div className="hairline-t px-3 py-1 text-[10px] text-[var(--text-muted)]">
                      日志已截断，仅展示尾部最新 120,000 字符
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
