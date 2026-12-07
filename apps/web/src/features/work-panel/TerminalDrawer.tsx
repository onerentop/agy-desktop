import {
  CornerDownLeft,
  Power,
  RotateCcw,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export interface AnsiSegment {
  text: string;
  colorClass?: string;
  bold?: boolean;
}

const ANSI_FG_MAP: Record<number, string> = {
  30: "text-[var(--text-muted)]",
  31: "text-[var(--status-error)]",
  32: "text-[var(--status-success)]",
  33: "text-[var(--status-warning)]",
  34: "text-[var(--status-info)]",
  35: "text-fuchsia-400",
  36: "text-cyan-400",
  37: "text-[var(--text-secondary)]",
  90: "text-[var(--text-muted)]",
  91: "text-[var(--status-error)]",
  92: "text-[var(--status-success)]",
  93: "text-[var(--status-warning)]",
  94: "text-[var(--status-info)]",
  95: "text-fuchsia-300",
  96: "text-cyan-300",
  97: "text-[var(--text-primary)]",
};

const TERMINAL_DEFAULT_HEIGHT = 240;
const TERMINAL_MIN_HEIGHT = 180;
const TERMINAL_MAX_HEIGHT = 520;

/**
 * Lightweight ANSI SGR parser turning terminal escape codes into styled text runs
 * without relying on heavy native terminal addons.
 */
const ANSI_ESC = String.fromCharCode(0x1b);
const ANSI_BEL = String.fromCharCode(0x07);
const ANSI_OSC_RE = new RegExp(
  `${ANSI_ESC}\\][^${ANSI_BEL}${ANSI_ESC}]*(?:${ANSI_BEL}|${ANSI_ESC}\\\\)`,
  "g",
);
// Strip all non-SGR CSI control sequences (cursor positioning, erase line/screen, private modes
// such as ESC[?9001h, ESC[?25l, ESC[2J, ESC[H, ESC[K, ESC[3;88H) while preserving SGR 'm'.
const ANSI_NON_SGR_CSI_RE = new RegExp(`${ANSI_ESC}\\[[0-9:;<=>?]*[ -/]*[@-ln-~]`, "g");
const ANSI_OTHER_ESC_RE = new RegExp(`${ANSI_ESC}(?:[()#][0-9A-Za-z]|[=>])`, "g");

function normalizeWorkspacePath(p: string | null | undefined): string {
  return (p ?? "")
    .trim()
    .replace(/[\\/]+$/, "")
    .toLowerCase();
}

export function parseAnsiSegments(raw: string): AnsiSegment[] {
  // Strip non-SGR OSC / CSI / VT100 control sequences cleanly
  const cleaned = raw
    .replace(ANSI_OSC_RE, "")
    .replace(ANSI_NON_SGR_CSI_RE, "")
    .replace(ANSI_OTHER_ESC_RE, "")
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n");
  const out: AnsiSegment[] = [];
  const sgrRe = new RegExp(`${ANSI_ESC}\\[([0-9;]*)m`, "g");
  let lastIndex = 0;
  let currentColor: string | undefined;
  let currentBold = false;

  for (let m = sgrRe.exec(cleaned); m !== null; m = sgrRe.exec(cleaned)) {
    if (m.index > lastIndex) {
      out.push({
        text: cleaned.slice(lastIndex, m.index),
        colorClass: currentColor,
        bold: currentBold,
      });
    }
    const codes = (m[1] ?? "0")
      .split(";")
      .map((s) => Number.parseInt(s || "0", 10))
      .filter((n) => Number.isFinite(n));
    for (const code of codes) {
      if (code === 0) {
        currentColor = undefined;
        currentBold = false;
      } else if (code === 1) {
        currentBold = true;
      } else if (code === 22) {
        currentBold = false;
      } else if (code === 39) {
        currentColor = undefined;
      } else if (ANSI_FG_MAP[code]) {
        currentColor = ANSI_FG_MAP[code];
      }
    }
    lastIndex = m.index + (m[0]?.length ?? 0);
  }
  if (lastIndex < cleaned.length) {
    out.push({
      text: cleaned.slice(lastIndex),
      colorClass: currentColor,
      bold: currentBold,
    });
  }
  return out;
}

export function stripAnsiCodes(raw: string): string {
  return parseAnsiSegments(raw)
    .map((s) => s.text)
    .join("");
}

/**
 * Collapsible interactive terminal drawer (toggled via `Ctrl+\`` or toolbar button) with ANSI
 * coloring, vertical drag-to-resize handle, command history, Ctrl+C interrupt, and one-click
 * "Send error/output to AI to fix".
 */
export function TerminalDrawer({
  open,
  workspacePath,
  onClose,
}: {
  open: boolean;
  workspacePath: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const showToast = useAppStore((s) => s.showToast);
  const pendingTerminalAttach = useAppStore((s) => s.pendingTerminalAttach);
  const clearPendingTerminalAttach = useAppStore((s) => s.clearPendingTerminalAttach);

  const [termId, setTermId] = useState<string | null>(null);
  const [shellLabel, setShellLabel] = useState("Shell");
  const [isPty, setIsPty] = useState<boolean | null>(null);
  const [running, setRunning] = useState(false);
  const [buffer, setBuffer] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [drawerHeight, setDrawerHeight] = useState(TERMINAL_DEFAULT_HEIGHT);
  const [resizing, setResizing] = useState(false);

  const outputRef = useRef<HTMLPreElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const termIdRef = useRef<string | null>(null);
  const creatingTerminalRef = useRef(false);
  const createSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const lastResizeRef = useRef<{ cols: number; rows: number } | null>(null);
  termIdRef.current = termId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const attachExistingTerminal = useCallback(
    async (target: { id: string; shell: string; isPty?: boolean; running: boolean }) => {
      setTermId(target.id);
      termIdRef.current = target.id;
      setShellLabel(target.shell);
      setIsPty(Boolean(target.isPty));
      setRunning(target.running);
      lastResizeRef.current = null;
      const snap = await window.agyDesktop.terminal.getBuffer(target.id).catch(() => null);
      if (!mountedRef.current || termIdRef.current !== target.id) return;
      if (snap) {
        setBuffer(snap.buffer);
        setRunning(snap.running);
      }
      window.requestAnimationFrame(() => inputRef.current?.focus());
    },
    [],
  );

  const startFreshTerminal = useCallback(
    async (options?: { forceRestart?: boolean }) => {
      const forceRestart = Boolean(options?.forceRestart);
      if (!forceRestart && (creatingTerminalRef.current || termIdRef.current)) {
        return;
      }
      creatingTerminalRef.current = true;
      const seq = ++createSeqRef.current;
      try {
        if (forceRestart && termIdRef.current) {
          const prevId = termIdRef.current;
          termIdRef.current = null;
          setTermId(null);
          await window.agyDesktop.terminal.close(prevId).catch(() => {});
        } else if (!forceRestart) {
          // Reuse an already-running terminal for the same workspace after hiding/reopening drawer
          const existingList = await window.agyDesktop.terminal.list().catch(() => []);
          if (!mountedRef.current || seq !== createSeqRef.current) return;
          const targetKey = normalizeWorkspacePath(workspacePath);
          const reusable = existingList.find(
            (item) =>
              item.running && (!targetKey || normalizeWorkspacePath(item.cwd) === targetKey),
          );
          if (reusable) {
            await attachExistingTerminal(reusable);
            return;
          }
        }

        const created = await window.agyDesktop.terminal.create(workspacePath);
        if (!mountedRef.current || seq !== createSeqRef.current) {
          void window.agyDesktop.terminal.close(created.id).catch(() => {});
          return;
        }
        await attachExistingTerminal(created);
      } finally {
        if (seq === createSeqRef.current) {
          creatingTerminalRef.current = false;
        }
      }
    },
    [workspacePath, attachExistingTerminal],
  );

  const handleTerminateTerminal = useCallback(async () => {
    createSeqRef.current += 1;
    creatingTerminalRef.current = false;
    const activeId = termIdRef.current;
    termIdRef.current = null;
    setTermId(null);
    setRunning(false);
    setBuffer("");
    if (activeId) {
      await window.agyDesktop.terminal.close(activeId).catch(() => {});
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    if (pendingTerminalAttach) {
      const target = pendingTerminalAttach;
      clearPendingTerminalAttach();
      createSeqRef.current += 1;
      creatingTerminalRef.current = false;
      void (async () => {
        setTermId(target.terminalId);
        termIdRef.current = target.terminalId;
        setRunning(true);
        lastResizeRef.current = null;
        const [snap, list] = await Promise.all([
          window.agyDesktop.terminal.getBuffer(target.terminalId).catch(() => null),
          window.agyDesktop.terminal.list().catch(() => []),
        ]);
        if (!mountedRef.current || termIdRef.current !== target.terminalId) return;
        const matched = list.find((item) => item.id === target.terminalId);
        if (matched) {
          setShellLabel(matched.shell);
          setIsPty(Boolean(matched.isPty));
        }
        if (snap) {
          setBuffer(snap.buffer);
          setRunning(snap.running);
        }
        if (target.commandHint?.trim()) {
          setCmdInput(target.commandHint.trim());
        }
        window.requestAnimationFrame(() => inputRef.current?.focus());
      })();
      return;
    }
    if (!termIdRef.current && !creatingTerminalRef.current) {
      void startFreshTerminal({ forceRestart: false });
    } else {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, pendingTerminalAttach, clearPendingTerminalAttach, startFreshTerminal]);

  useEffect(() => {
    const unsubData = window.agyDesktop.terminal.onData((ev) => {
      if (ev.id !== termIdRef.current) return;
      setBuffer((prev) => (prev + ev.chunk).slice(-120_000));
    });
    const unsubExit = window.agyDesktop.terminal.onExit((ev) => {
      if (ev.id !== termIdRef.current) return;
      setRunning(false);
    });
    return () => {
      unsubData();
      unsubExit();
    };
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open || buffer.length < 0) return;
    const el = outputRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [buffer, open]);

  // Observe terminal output container size and throttled-sync cols/rows to PTY backend
  useEffect(() => {
    if (!open || !termId || typeof ResizeObserver === "undefined") return;
    const el = outputRef.current;
    if (!el) return;
    let timerId: number | null = null;

    const reportResize = () => {
      const activeId = termIdRef.current;
      if (!activeId || !window.agyDesktop.terminal.resize) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cols = Math.max(40, Math.min(300, Math.floor((rect.width - 24) / 7)));
      const rows = Math.max(8, Math.min(120, Math.floor((rect.height - 16) / 18)));
      const prev = lastResizeRef.current;
      if (prev && prev.cols === cols && prev.rows === rows) return;
      lastResizeRef.current = { cols, rows };
      void window.agyDesktop.terminal.resize(activeId, cols, rows).catch(() => {});
    };

    const scheduleResize = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        timerId = null;
        reportResize();
      }, 150);
    };

    reportResize();
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [open, termId]);

  const segments = useMemo(() => parseAnsiSegments(buffer), [buffer]);

  const handleResizePointerDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = drawerHeight;
    setResizing(true);
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const nextHeight = Math.min(
        TERMINAL_MAX_HEIGHT,
        Math.max(TERMINAL_MIN_HEIGHT, Math.round(startHeight + (startY - moveEvent.clientY))),
      );
      setDrawerHeight(nextHeight);
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", cleanup);
      document.body.style.userSelect = prevUserSelect;
      setResizing(false);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", cleanup);
  };

  const handleToggleHalfHeight = () => {
    const halfHeight = Math.min(
      TERMINAL_MAX_HEIGHT,
      Math.max(360, Math.round(window.innerHeight * 0.45)),
    );
    setDrawerHeight((prev) =>
      Math.abs(prev - TERMINAL_DEFAULT_HEIGHT) > 40 ? TERMINAL_DEFAULT_HEIGHT : halfHeight,
    );
  };

  const handleSubmit = async () => {
    const trimmed = cmdInput.trim();
    if (!trimmed) return;
    if (!termId || !running) {
      await startFreshTerminal({ forceRestart: Boolean(termId && !running) });
    }
    const targetId = termIdRef.current;
    if (!targetId) return;
    const res = await window.agyDesktop.terminal.write(targetId, trimmed);
    if (!res.ok && res.error) {
      showToast(res.error, "error");
      return;
    }
    setCmdHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 50));
    setHistoryIdx(null);
    setCmdInput("");
  };

  const handleSendToAiFix = () => {
    const sel = window.getSelection()?.toString().trim() ?? "";
    const plain = sel || stripAnsiCodes(buffer).trim().slice(-2500);
    if (!plain) {
      showToast(t("terminalNoOutputToFix"), "info");
      return;
    }
    insertComposerText(`${t("terminalAiFixPrefix")}\n\`\`\`text\n${plain}\n\`\`\``);
    showToast(t("terminalSentToComposerToast"), "success");
  };

  if (!open) return null;

  return (
    <div
      style={{ height: drawerHeight }}
      className={`flex shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] ${
        resizing ? "" : "transition-[height] duration-150 ease-out"
      }`}
    >
      {/* Top Vertical Drag-to-Resize Handle */}
      <hr
        aria-orientation="horizontal"
        aria-valuenow={drawerHeight}
        aria-valuemin={TERMINAL_MIN_HEIGHT}
        aria-valuemax={TERMINAL_MAX_HEIGHT}
        onMouseDown={handleResizePointerDown}
        onDoubleClick={handleToggleHalfHeight}
        className={`relative m-0 h-2 w-full shrink-0 cursor-row-resize border-0 bg-[var(--bg-sidebar)] transition-colors select-none after:pointer-events-none after:absolute after:top-1/2 after:left-1/2 after:h-0.5 after:w-9 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-full after:transition-colors after:content-[''] hover:bg-[var(--bg-hover)] ${
          resizing
            ? "after:bg-[var(--status-approval)]"
            : "after:bg-[var(--border-strong)]/70 hover:after:bg-[var(--text-muted)]"
        }`}
      />

      {/* Single-Row Minimal Header Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 pb-1.5 pt-0.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              running ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]/50"
            }`}
          />
          <Terminal className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
          <span className="shrink-0 font-semibold text-[var(--text-primary)]">
            {t("terminalTitle")}
          </span>
          <span className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-px font-mono text-[10px] text-[var(--text-secondary)]">
            {shellLabel}
          </span>
          {isPty !== null && (
            <span
              className={`shrink-0 rounded-md border px-1.5 py-px font-mono text-[10px] font-medium ${
                isPty
                  ? "border-[var(--status-success)]/35 bg-[var(--status-success-soft)] text-[var(--status-success)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
              }`}
              title={isPty ? "Native PTY" : "Standard Pipe"}
            >
              {isPty ? "PTY" : "Pipe"}
            </span>
          )}
          {workspacePath && (
            <span
              className="truncate font-mono text-[10px] text-[var(--text-muted)]"
              title={workspacePath}
            >
              {workspacePath}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleSendToAiFix}
            title={t("terminalAskAiFixTooltip")}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--status-approval-border)] bg-[var(--status-approval-soft)] px-2.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[var(--status-approval)] transition-colors hover:bg-[var(--status-approval)]/20"
          >
            <Sparkles className="h-3 w-3 shrink-0" />
            <span>{t("terminalAskAiFixBtn")}</span>
          </button>

          <span className="mx-0.5 h-3.5 w-px bg-[var(--border-subtle)]" />

          <button
            type="button"
            onClick={() => {
              if (termId) void window.agyDesktop.terminal.clearBuffer(termId);
              setBuffer("");
            }}
            title={t("terminalClearBtn")}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            disabled={!termId || !running}
            onClick={() => termId && void window.agyDesktop.terminal.interrupt(termId)}
            title="Ctrl+C"
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)] disabled:opacity-30"
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void startFreshTerminal({ forceRestart: true })}
            title={t("terminalRestartBtn")}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            disabled={!termId}
            onClick={() => void handleTerminateTerminal()}
            title={t("terminalKillBtn")}
            aria-label={t("terminalKillBtn")}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)] disabled:opacity-30"
          >
            <Power className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t("terminalHideBtn")}
            aria-label={t("terminalHideBtn")}
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Terminal Output Stream */}
      <pre
        ref={outputRef}
        className="selectable-content min-h-0 flex-1 overflow-auto bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-[var(--text-primary)]"
      >
        {segments.map((seg, idx) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: append-only ANSI output stream segments
            key={idx}
            className={`${seg.colorClass ?? ""} ${seg.bold ? "font-semibold" : ""}`}
          >
            {seg.text}
          </span>
        ))}
      </pre>

      {/* Command Input Row */}
      <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
        <span className="font-mono text-xs font-semibold text-[var(--status-success)]">$</span>
        <input
          ref={inputRef}
          type="text"
          value={cmdInput}
          onChange={(e) => setCmdInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void handleSubmit();
            } else if (e.key === "ArrowUp" && cmdHistory.length > 0) {
              e.preventDefault();
              const next =
                historyIdx === null ? 0 : Math.min(cmdHistory.length - 1, historyIdx + 1);
              setHistoryIdx(next);
              setCmdInput(cmdHistory[next] ?? "");
            } else if (e.key === "ArrowDown" && historyIdx !== null) {
              e.preventDefault();
              if (historyIdx <= 0) {
                setHistoryIdx(null);
                setCmdInput("");
              } else {
                const next = historyIdx - 1;
                setHistoryIdx(next);
                setCmdInput(cmdHistory[next] ?? "");
              }
            } else if (
              e.ctrlKey &&
              e.key.toLowerCase() === "c" &&
              !window.getSelection()?.toString()
            ) {
              if (termId) void window.agyDesktop.terminal.interrupt(termId);
            }
          }}
          placeholder={t("terminalInputPlaceholder")}
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!cmdInput.trim()}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
        >
          <CornerDownLeft className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
