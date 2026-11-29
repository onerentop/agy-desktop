import { CornerDownLeft, RotateCcw, Sparkles, Square, Terminal, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export interface AnsiSegment {
  text: string;
  colorClass?: string;
  bold?: boolean;
}

const ANSI_FG_MAP: Record<number, string> = {
  30: "text-zinc-500",
  31: "text-rose-400",
  32: "text-emerald-400",
  33: "text-amber-400",
  34: "text-sky-400",
  35: "text-fuchsia-400",
  36: "text-cyan-400",
  37: "text-zinc-200",
  90: "text-zinc-500",
  91: "text-rose-300",
  92: "text-emerald-300",
  93: "text-amber-300",
  94: "text-sky-300",
  95: "text-fuchsia-300",
  96: "text-cyan-300",
  97: "text-white",
};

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

export function parseAnsiSegments(raw: string): AnsiSegment[] {
  // Strip non-SGR OSC / CSI control sequences cleanly
  const cleaned = raw.replace(ANSI_OSC_RE, "").replace(/\r/g, "");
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
 * coloring, command history, Ctrl+C interrupt, and one-click "Send error/output to AI to fix".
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

  const [termId, setTermId] = useState<string | null>(null);
  const [shellLabel, setShellLabel] = useState("Shell");
  const [running, setRunning] = useState(false);
  const [buffer, setBuffer] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);

  const outputRef = useRef<HTMLPreElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const termIdRef = useRef<string | null>(null);
  termIdRef.current = termId;

  const startFreshTerminal = useCallback(async () => {
    if (termIdRef.current) {
      await window.agyDesktop.terminal.close(termIdRef.current).catch(() => {});
    }
    const created = await window.agyDesktop.terminal.create(workspacePath);
    setTermId(created.id);
    setShellLabel(created.shell);
    setRunning(created.running);
    const snap = await window.agyDesktop.terminal.getBuffer(created.id);
    setBuffer(snap.buffer);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [workspacePath]);

  useEffect(() => {
    if (!open) return;
    if (!termIdRef.current) {
      void startFreshTerminal();
    } else {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, startFreshTerminal]);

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
    if (!open || buffer.length < 0) return;
    const el = outputRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [buffer, open]);

  const segments = useMemo(() => parseAnsiSegments(buffer), [buffer]);

  const handleSubmit = async () => {
    const trimmed = cmdInput.trim();
    if (!trimmed) return;
    if (!termId || !running) {
      await startFreshTerminal();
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
    <div className="flex h-60 shrink-0 flex-col border-t border-[var(--border-strong)] bg-[#141416] text-zinc-200">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#1c1c1f] px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <Terminal className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="font-semibold text-zinc-100">{t("terminalTitle")}</span>
          <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
            {shellLabel}
          </span>
          {workspacePath && (
            <span className="truncate font-mono text-[10px] text-zinc-400" title={workspacePath}>
              {workspacePath}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleSendToAiFix}
            title={t("terminalAskAiFixTooltip")}
            className="inline-flex items-center gap-1 rounded-md border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-[10.5px] font-medium text-violet-300 hover:bg-violet-500/25"
          >
            <Sparkles className="h-3 w-3" />
            <span>{t("terminalAskAiFixBtn")}</span>
          </button>
          <button
            type="button"
            disabled={!termId || !running}
            onClick={() => termId && void window.agyDesktop.terminal.interrupt(termId)}
            title="Ctrl+C"
            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-rose-400 disabled:opacity-30"
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (termId) void window.agyDesktop.terminal.clearBuffer(termId);
              setBuffer("");
            }}
            title={t("terminalClearBtn")}
            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void startFreshTerminal()}
            title={t("terminalRestartBtn")}
            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <pre
        ref={outputRef}
        className="selectable-content min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words"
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

      <div className="flex items-center gap-2 border-t border-white/10 bg-[#19191c] px-3 py-1.5">
        <span className="font-mono text-xs font-bold text-emerald-400">$</span>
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
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
        />
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!cmdInput.trim()}
          className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10.5px] text-zinc-200 hover:bg-white/20 disabled:opacity-30"
        >
          <CornerDownLeft className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
