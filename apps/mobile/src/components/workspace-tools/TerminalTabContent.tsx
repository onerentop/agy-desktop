import { Globe, Plus, RefreshCw, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMobileStore } from "../../stores/mobileStore.ts";
import type { RemoteTerminalSummary } from "../../types/mobile.ts";
import { parseAnsiTerminalLines } from "../../utils/ansiTerminal.ts";
import { showToast } from "../ToastHost.tsx";
import { FOCUS_RING_CLS } from "./utils.ts";

export interface TerminalTabContentProps {
  activeSessionId: string | null;
  canTerminals: boolean;
  onOpenPortPreview: (port: number, termLabel?: string) => void;
}

export function TerminalTabContent({
  activeSessionId,
  canTerminals,
  onOpenPortPreview,
}: TerminalTabContentProps) {
  const terminalBuffers = useMobileStore((s) => s.terminalBuffers);
  const listTerminals = useMobileStore((s) => s.listTerminals);
  const createTerminal = useMobileStore((s) => s.createTerminal);
  const getTerminalOutput = useMobileStore((s) => s.getTerminalOutput);
  const writeTerminal = useMobileStore((s) => s.writeTerminal);
  const writeTerminalRaw = useMobileStore((s) => s.writeTerminalRaw);
  const interruptTerminal = useMobileStore((s) => s.interruptTerminal);
  const clearTerminalBuffer = useMobileStore((s) => s.clearTerminalBuffer);
  const closeTerminal = useMobileStore((s) => s.closeTerminal);

  const [termLoading, setTermLoading] = useState(false);
  const [termError, setTermError] = useState<string | null>(null);
  const [terminals, setTerminals] = useState<RemoteTerminalSummary[]>([]);
  const [termAllowWrite, setTermAllowWrite] = useState(false);
  const [selectedTermId, setSelectedTermId] = useState<string | null>(null);
  const [termInput, setTermInput] = useState("");
  const [termSending, setTermSending] = useState(false);

  const selectedTermIdRef = useRef<string | null>(null);
  const termListSeqRef = useRef(0);
  const termOutputContainerRef = useRef<HTMLDivElement | null>(null);

  const selectTermId = useCallback((id: string | null) => {
    selectedTermIdRef.current = id;
    setSelectedTermId(id);
  }, []);

  useEffect(
    () => () => {
      termListSeqRef.current += 1;
    },
    [],
  );

  const syncTerminalOutput = useCallback(
    async (id: string) => {
      try {
        const out = await getTerminalOutput(id, { incremental: true });
        setTerminals((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  running: out.running,
                  cwd: out.cwd ?? item.cwd,
                  ...(out.exitCode !== undefined ? { exitCode: out.exitCode } : {}),
                  ...(out.detectedPorts !== undefined ? { detectedPorts: out.detectedPorts } : {}),
                }
              : item,
          ),
        );
      } catch {
        // Ignore transient output sync failures
      }
    },
    [getTerminalOutput],
  );

  const loadTerminals = useCallback(async () => {
    if (!canTerminals) return;
    const seq = ++termListSeqRef.current;
    setTermLoading(true);
    setTermError(null);
    try {
      const res = await listTerminals();
      if (seq !== termListSeqRef.current) return;
      setTerminals(res.terminals);
      setTermAllowWrite(res.allowWrite);
      const currentSelectedId = selectedTermIdRef.current;
      const nextId =
        res.terminals.find((t) => t.id === currentSelectedId)?.id ?? res.terminals[0]?.id ?? null;
      selectTermId(nextId);
      if (nextId) {
        await syncTerminalOutput(nextId);
      }
    } catch (err) {
      if (seq !== termListSeqRef.current) return;
      setTermError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === termListSeqRef.current) {
        setTermLoading(false);
      }
    }
  }, [canTerminals, listTerminals, selectTermId, syncTerminalOutput]);

  useEffect(() => {
    void loadTerminals();
  }, [loadTerminals]);

  const selectedTerminal = useMemo(
    () => terminals.find((t) => t.id === selectedTermId) ?? null,
    [terminals, selectedTermId],
  );
  const activeTermOutput = selectedTermId ? (terminalBuffers[selectedTermId] ?? "") : "";
  const parsedTermLines = useMemo(
    () => parseAnsiTerminalLines(activeTermOutput),
    [activeTermOutput],
  );

  useEffect(() => {
    if (!activeTermOutput) return;
    const el = termOutputContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeTermOutput]);

  const handleCreateTerminal = async () => {
    setTermSending(true);
    try {
      const created = await createTerminal({ sessionId: activeSessionId });
      const res = await listTerminals();
      setTerminals(
        res.terminals.some((t) => t.id === created.id)
          ? res.terminals
          : [...res.terminals, created],
      );
      setTermAllowWrite(res.allowWrite);
      selectTermId(created.id);
      await syncTerminalOutput(created.id);
      showToast("已新建远程终端", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setTermSending(false);
    }
  };

  const handleSendTerminalCmd = async () => {
    const cmd = termInput.trim();
    if (!selectedTermId || !cmd) return;
    setTermSending(true);
    try {
      await writeTerminal(selectedTermId, cmd);
      setTermInput("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setTermSending(false);
    }
  };

  const handleSendRawTerminalKey = async (rawData: string) => {
    if (!selectedTermId) return;
    try {
      await writeTerminalRaw(selectedTermId, rawData);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleInterruptSelectedTerminal = async () => {
    if (!selectedTermId) return;
    try {
      await interruptTerminal(selectedTermId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleClearSelectedTerminal = async () => {
    if (!selectedTermId) return;
    try {
      await clearTerminalBuffer(selectedTermId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      {!canTerminals ? (
        <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
          桌面端暂未启用远程终端能力，请更新并重启桌面端
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-contain">
              {terminals.map((term, idx) => {
                const pillLabel = term.title?.trim() || term.shell || `#${idx + 1}`;
                return (
                  <button
                    key={term.id}
                    type="button"
                    onClick={() => {
                      selectTermId(term.id);
                      void syncTerminalOutput(term.id);
                    }}
                    className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 font-mono text-[11px] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS} ${
                      selectedTermId === term.id
                        ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        term.running ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]"
                      }`}
                    />
                    <span>#{idx + 1}</span>
                    <span className="max-w-[96px] truncate">{pillLabel}</span>
                  </button>
                );
              })}
              {termAllowWrite ? (
                <button
                  type="button"
                  disabled={termSending}
                  onClick={() => void handleCreateTerminal()}
                  className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[11px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-45 ${FOCUS_RING_CLS}`}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建</span>
                </button>
              ) : null}
            </div>

            <button
              type="button"
              disabled={termLoading}
              onClick={() => void loadTerminals()}
              className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[11.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-45 ${FOCUS_RING_CLS}`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${termLoading ? "animate-spin" : ""}`} />
              <span>刷新</span>
            </button>
          </div>

          {!termAllowWrite ? (
            <div className="rounded-[12px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-2 text-[11.5px] text-[var(--status-warning-fg)]">
              当前为只读观察模式。如需从手机输入终端命令，请在桌面端开启「允许远程完全访问」。
            </div>
          ) : null}

          {termError ? (
            <div className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2.5 text-[12px] text-[var(--status-error-fg)]">
              {termError}
            </div>
          ) : terminals.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
              <span>桌面端当前暂无打开的交互终端</span>
              {termAllowWrite ? (
                <button
                  type="button"
                  disabled={termSending}
                  onClick={() => void handleCreateTerminal()}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent-brand)] px-4 text-[12px] font-semibold text-white transition enabled:active:scale-[0.96] disabled:opacity-50 ${FOCUS_RING_CLS}`}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>新建桌面终端</span>
                </button>
              ) : null}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="flex flex-col gap-1.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 px-2.5 py-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        selectedTerminal?.running
                          ? "bg-[var(--status-success)]"
                          : "bg-[var(--text-muted)]"
                      }`}
                    />
                    <span className="truncate font-mono text-[11.5px] font-semibold text-[var(--text-primary)]">
                      {selectedTerminal?.title?.trim() || selectedTerminal?.shell || "Shell"}
                    </span>
                    {selectedTerminal &&
                    (typeof selectedTerminal.exitCode === "number" || !selectedTerminal.running) ? (
                      <span
                        data-testid="terminal-exit-badge"
                        className={`shrink-0 rounded-full border px-1.5 py-px font-mono text-[10px] font-semibold ${
                          typeof selectedTerminal.exitCode === "number" &&
                          selectedTerminal.exitCode !== 0
                            ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                        }`}
                      >
                        {typeof selectedTerminal.exitCode === "number"
                          ? `exit ${selectedTerminal.exitCode}`
                          : "已退出"}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                      {selectedTerminal?.cwd ?? ""}
                    </span>
                  </div>

                  {termAllowWrite && selectedTermId ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await closeTerminal(selectedTermId);
                        await loadTerminals();
                      }}
                      aria-label="关闭终端"
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--status-error-fg)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                {selectedTerminal?.detectedPorts && selectedTerminal.detectedPorts.length > 0 ? (
                  <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto overscroll-contain pt-0.5">
                    <span className="shrink-0 text-[10.5px] text-[var(--text-muted)]">
                      监听端口
                    </span>
                    {selectedTerminal.detectedPorts.map((port) => (
                      <button
                        key={`term-port-${port}`}
                        type="button"
                        onClick={() =>
                          onOpenPortPreview(
                            port,
                            selectedTerminal.title?.trim() || selectedTerminal.shell,
                          )
                        }
                        aria-label={`预览端口 ${port}`}
                        className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 font-mono text-[11px] font-semibold text-[var(--accent-brand)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                      >
                        <Globe className="h-3 w-3" />
                        <span>:{port}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div
                ref={termOutputContainerRef}
                role="log"
                aria-live="polite"
                data-testid="mobile-terminal-output"
                className="selectable-content min-h-0 flex-1 overflow-auto overscroll-contain rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-code)] p-3 font-mono text-[11.5px] leading-[1.45] whitespace-pre-wrap break-all text-[var(--text-primary)]"
              >
                {parsedTermLines.length === 0 ? (
                  <span className="text-[var(--text-muted)]">（终端输出为空）</span>
                ) : (
                  parsedTermLines.map((line) => {
                    let charOffset = 0;
                    return (
                      <div key={line.key} className="min-h-[1.45em]">
                        {line.spans.length === 0
                          ? "\u00a0"
                          : line.spans.map((span) => {
                              const spanKey = `${line.key}-${charOffset}`;
                              charOffset += span.text.length;
                              return (
                                <span
                                  key={spanKey}
                                  style={span.color ? { color: span.color } : undefined}
                                  className={
                                    `${span.bold ? "font-bold " : ""}${span.dim ? "opacity-65" : ""}`.trim() ||
                                    undefined
                                  }
                                >
                                  {span.text}
                                </span>
                              );
                            })}
                      </div>
                    );
                  })
                )}
              </div>

              {termAllowWrite && selectedTermId ? (
                <>
                  <div
                    role="toolbar"
                    aria-label="终端快捷按键"
                    data-testid="terminal-quick-keys"
                    className="no-scrollbar flex items-center gap-1.5 overflow-x-auto overscroll-contain py-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => void handleSendRawTerminalKey("\t")}
                      className={`inline-flex h-9 min-w-[42px] shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono text-[11.5px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                    >
                      Tab
                    </button>
                    <button
                      type="button"
                      aria-label="历史上一条"
                      onClick={() => void handleSendRawTerminalKey("\x1b[A")}
                      className={`inline-flex h-9 min-w-[40px] shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono text-[12px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label="历史下一条"
                      onClick={() => void handleSendRawTerminalKey("\x1b[B")}
                      className={`inline-flex h-9 min-w-[40px] shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono text-[12px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleInterruptSelectedTerminal()}
                      className={`inline-flex h-9 shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono text-[11.5px] font-semibold text-[var(--status-warning-fg)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                    >
                      Ctrl+C
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSendRawTerminalKey("\x04")}
                      className={`inline-flex h-9 shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono text-[11.5px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                    >
                      Ctrl+D
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleClearSelectedTerminal()}
                      className={`inline-flex h-9 shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[11.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96] ${FOCUS_RING_CLS}`}
                    >
                      清屏
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={termInput}
                      onChange={(e) => setTermInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleSendTerminalCmd();
                        }
                      }}
                      placeholder="输入 Shell 命令后回车…"
                      aria-label="终端命令输入"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className="h-10 min-w-0 flex-1 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono text-[16px] text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus-visible:border-[var(--accent-brand)] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/25"
                    />
                    <button
                      type="button"
                      disabled={termSending || !termInput.trim()}
                      onClick={() => void handleSendTerminalCmd()}
                      aria-label="发送终端命令"
                      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-brand)] text-white transition enabled:active:scale-[0.96] disabled:opacity-40 ${FOCUS_RING_CLS}`}
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
