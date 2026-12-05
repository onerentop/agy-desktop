import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DetectedTerminalPort, ManagedTerminalSummary } from "@agy-desktop/shared";

const MAX_BUFFER_CHARS = 120_000;
const STRIPPED_TERMINAL_ENV_KEYS = new Set([
  "ELECTRON_RUN_AS_NODE",
  "CHROME_CRASHPAD_PIPE_NAME",
]);
// biome-ignore lint/suspicious/noControlCharactersInRegex: strip ANSI escape codes for port scanning
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const LOCAL_DEV_URL_RE =
  /https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{4,5})(\/[^\s"'<>)\]]*)?/gi;

export function extractLocalDevServerUrls(
  chunk: string,
): Array<{ port: number; url: string }> {
  if (!chunk) return [];
  const clean = chunk.replace(ANSI_ESCAPE_RE, "");
  const found: Array<{ port: number; url: string }> = [];
  const seen = new Set<number>();
  LOCAL_DEV_URL_RE.lastIndex = 0;
  let match = LOCAL_DEV_URL_RE.exec(clean);
  while (match !== null) {
    const port = Number.parseInt(match[2] ?? "", 10);
    if (Number.isInteger(port) && port >= 1024 && port <= 65535 && !seen.has(port)) {
      seen.add(port);
      const rawPath = (match[3] ?? "/").replace(/[.,;!?]+$/, "") || "/";
      const proto = match[0].toLowerCase().startsWith("https://") ? "https" : "http";
      found.push({
        port,
        url: `${proto}://127.0.0.1:${port}${rawPath}`,
      });
    }
    match = LOCAL_DEV_URL_RE.exec(clean);
  }
  LOCAL_DEV_URL_RE.lastIndex = 0;
  return found;
}

export interface CreateTerminalOptions {
  cwd?: string | null;
  title?: string | null;
  projectId?: string | null;
  sessionId?: string | null;
  env?: Record<string, string>;
  initialCommand?: string | null;
}

export interface TerminalSessionSummary extends ManagedTerminalSummary {
  id: string;
  cwd: string;
  shell: string;
  running: boolean;
  startedAt: number;
  title: string | null;
  projectId: string | null;
  sessionId: string | null;
  exitCode: number | null;
  seq: number;
  baseSeq?: number;
  chunks?: Array<{ seq: number; data: string }>;
  detectedPorts: number[];
}

interface ManagedTerminal {
  id: string;
  cwd: string;
  shell: string;
  title: string | null;
  projectId: string | null;
  sessionId: string | null;
  child: ChildProcessWithoutNullStreams;
  running: boolean;
  exitCode: number | null;
  startedAt: number;
  buffer: string;
  seq: number;
  baseSeq: number;
  chunks: Array<{ seq: number; data: string }>;
  chunksChars: number;
}

export interface TerminalBufferSnapshot {
  ok: boolean;
  buffer: string;
  delta: string;
  reset: boolean;
  seq: number;
  running: boolean;
  exitCode: number | null;
  cwd?: string;
  detectedPorts?: number[];
}

/**
 * Lightweight, zero-native-addon interactive shell manager for AGY Desktop's built-in terminal drawer.
 * Keeps a persistent shell process per terminal tab, streams stdout/stderr chunks to the renderer,
 * detects local dev-server listening URLs/ports, accepts live stdin commands, and cleanly tears down
 * process trees on close/quit.
 */
export class InteractiveTerminalService {
  private readonly terminals = new Map<string, ManagedTerminal>();
  private readonly detectedPorts = new Map<string, DetectedTerminalPort>();
  private readonly onDataCallback: (event: { id: string; chunk: string; seq: number }) => void;
  private readonly onExitCallback: (event: { id: string; exitCode: number | null }) => void;
  private readonly onPortDetectedCallback?: (event: DetectedTerminalPort) => void;

  constructor(callbacks: {
    onData: (event: { id: string; chunk: string; seq: number }) => void;
    onExit: (event: { id: string; exitCode: number | null }) => void;
    onPortDetected?: (event: DetectedTerminalPort) => void;
  }) {
    this.onDataCallback = callbacks.onData;
    this.onExitCallback = callbacks.onExit;
    this.onPortDetectedCallback = callbacks.onPortDetected;
  }

  private listDetectedPortsForTerminal(terminalId: string): number[] {
    const term = this.terminals.get(terminalId);
    if (!term?.running) {
      return [];
    }
    const ports = new Set<number>();
    for (const item of this.detectedPorts.values()) {
      if (item.terminalId === terminalId) {
        ports.add(item.port);
      }
    }
    return [...ports];
  }

  private toSummary(t: ManagedTerminal): TerminalSessionSummary {
    return {
      id: t.id,
      cwd: t.cwd,
      shell: t.shell,
      running: t.running,
      startedAt: t.startedAt,
      title: t.title,
      projectId: t.projectId,
      sessionId: t.sessionId,
      exitCode: t.exitCode,
      seq: t.seq,
      detectedPorts: this.listDetectedPortsForTerminal(t.id),
    };
  }

  list(): TerminalSessionSummary[] {
    return [...this.terminals.values()].map((t) => this.toSummary(t));
  }

  listDetectedPorts(): DetectedTerminalPort[] {
    const active: DetectedTerminalPort[] = [];
    for (const [key, item] of this.detectedPorts.entries()) {
      const term = this.terminals.get(item.terminalId);
      if (!term || !term.running) {
        this.detectedPorts.delete(key);
        continue;
      }
      active.push(item);
    }
    return active.sort((a, b) => b.detectedAt - a.detectedAt);
  }

  private resolveShell(): { command: string; args: string[]; label: string } {
    if (process.platform === "win32") {
      // Prefer PowerShell 7 (pwsh) when available, fall back to built-in Windows PowerShell
      const candidates = ["pwsh.exe", "powershell.exe"];
      for (const bin of candidates) {
        if (bin === "powershell.exe") {
          return {
            command: "powershell.exe",
            args: [
              "-NoLogo",
              "-NoProfile",
              "-NoExit",
              "-Command",
              "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::InputEncoding = [System.Text.Encoding]::UTF8",
            ],
            label: "PowerShell",
          };
        }
        const pathEntries = (process.env.PATH ?? "").split(path.delimiter);
        const found = pathEntries.some((dir) => {
          try {
            return Boolean(dir && fs.existsSync(path.join(dir, bin)));
          } catch {
            return false;
          }
        });
        if (found) {
          return {
            command: bin,
            args: [
              "-NoLogo",
              "-NoProfile",
              "-NoExit",
              "-Command",
              "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::InputEncoding = [System.Text.Encoding]::UTF8",
            ],
            label: "pwsh",
          };
        }
      }
      return { command: "cmd.exe", args: ["/K", "chcp 65001 >nul"], label: "cmd" };
    }
    const sh = process.env.SHELL?.trim() || "/bin/bash";
    return { command: sh, args: ["-i"], label: path.basename(sh) };
  }

  private appendChunkAndEmit(entry: ManagedTerminal, chunk: string): void {
    if (!chunk) return;
    entry.seq += 1;
    if (chunk.length > MAX_BUFFER_CHARS) {
      const sliced = chunk.slice(-MAX_BUFFER_CHARS);
      entry.buffer = sliced;
      entry.chunks = [{ seq: entry.seq, data: sliced }];
      entry.chunksChars = sliced.length;
      entry.baseSeq = entry.seq;
    } else {
      entry.buffer = (entry.buffer + chunk).slice(-MAX_BUFFER_CHARS);
      entry.chunks.push({ seq: entry.seq, data: chunk });
      entry.chunksChars += chunk.length;
      while (entry.chunksChars > MAX_BUFFER_CHARS && entry.chunks.length > 0) {
        const evicted = entry.chunks.shift();
        if (!evicted) break;
        entry.chunksChars -= evicted.data.length;
        const firstRemaining = entry.chunks[0];
        entry.baseSeq = firstRemaining ? firstRemaining.seq - 1 : evicted.seq;
      }
    }
    this.onDataCallback({ id: entry.id, chunk, seq: entry.seq });
  }

  create(input?: string | null | CreateTerminalOptions): TerminalSessionSummary {
    const opts: CreateTerminalOptions =
      typeof input === "string" || input == null ? { cwd: input ?? null } : input;
    const rawCwd = typeof opts.cwd === "string" ? opts.cwd.trim() : "";
    const resolvedCwd =
      rawCwd && fs.existsSync(rawCwd) && fs.statSync(rawCwd).isDirectory()
        ? path.resolve(rawCwd)
        : os.homedir();
    const resolvedTitle =
      typeof opts.title === "string" && opts.title.trim() ? opts.title.trim() : null;
    const resolvedProjectId =
      typeof opts.projectId === "string" && opts.projectId.trim() ? opts.projectId.trim() : null;
    const resolvedSessionId =
      typeof opts.sessionId === "string" && opts.sessionId.trim() ? opts.sessionId.trim() : null;

    const { command, args, label } = this.resolveShell();
    const id = `term-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;

    const spawnEnv: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value === undefined) continue;
      if (STRIPPED_TERMINAL_ENV_KEYS.has(key.toUpperCase())) continue;
      spawnEnv[key] = value;
    }
    spawnEnv.TERM = "xterm-256color";
    spawnEnv.FORCE_COLOR = "1";
    if (opts.env && typeof opts.env === "object") {
      for (const [rawKey, rawVal] of Object.entries(opts.env)) {
        if (typeof rawVal !== "string") continue;
        const key = rawKey.trim();
        if (!key || /[\0\r\n=]/.test(key) || /[\0]/.test(rawVal)) continue;
        if (STRIPPED_TERMINAL_ENV_KEYS.has(key.toUpperCase())) continue;
        spawnEnv[key] = rawVal;
      }
    }

    const child = spawn(command, args, {
      cwd: resolvedCwd,
      env: spawnEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const initialBanner = `[${label}] ${resolvedCwd}\n`;
    const entry: ManagedTerminal = {
      id,
      cwd: resolvedCwd,
      shell: label,
      title: resolvedTitle,
      projectId: resolvedProjectId,
      sessionId: resolvedSessionId,
      child,
      running: true,
      exitCode: null,
      startedAt: Date.now(),
      buffer: initialBanner,
      seq: 1,
      baseSeq: 0,
      chunks: [{ seq: 1, data: initialBanner }],
      chunksChars: initialBanner.length,
    };
    this.terminals.set(id, entry);

    const pushChunk = (raw: Buffer) => {
      const chunk = raw.toString("utf8");
      if (!chunk) return;
      this.appendChunkAndEmit(entry, chunk);
      const urls = extractLocalDevServerUrls(chunk);
      for (const found of urls) {
        const key = `${id}:${found.port}`;
        const prev = this.detectedPorts.get(key);
        const now = Date.now();
        if (!prev || prev.url !== found.url || now - prev.detectedAt > 5_000) {
          const detected: DetectedTerminalPort = {
            terminalId: id,
            port: found.port,
            url: found.url,
            cwd: entry.cwd,
            detectedAt: now,
          };
          this.detectedPorts.set(key, detected);
          this.onPortDetectedCallback?.(detected);
        }
      }
    };

    child.stdout.on("data", pushChunk);
    child.stderr.on("data", pushChunk);
    child.once("close", (code) => {
      entry.running = false;
      entry.exitCode = code;
      this.clearDetectedPortsForTerminal(id);
      const footer = `\n[Process exited with code ${String(code ?? 0)}]\n`;
      this.appendChunkAndEmit(entry, footer);
      this.onExitCallback({ id, exitCode: code });
    });
    child.once("error", (err) => {
      entry.running = false;
      entry.exitCode = -1;
      const msg = `\n[Terminal error: ${err.message}]\n`;
      this.appendChunkAndEmit(entry, msg);
      this.onExitCallback({ id, exitCode: -1 });
    });

    if (typeof opts.initialCommand === "string" && opts.initialCommand.trim()) {
      if (!child.stdin.destroyed) {
        const initLine = opts.initialCommand.endsWith("\n")
          ? opts.initialCommand
          : `${opts.initialCommand}\n`;
        child.stdin.write(initLine, "utf8");
      }
    }

    return this.toSummary(entry);
  }

  write(id: string, input: string): { ok: boolean; error?: string } {
    const entry = this.terminals.get(id);
    if (!entry?.running || entry.child.stdin.destroyed) {
      return { ok: false, error: "Terminal is not running." };
    }
    const line = input.endsWith("\n") ? input : `${input}\n`;
    const echo = `$ ${input.replace(/\r?\n$/, "")}\n`;
    this.appendChunkAndEmit(entry, echo);
    entry.child.stdin.write(line, "utf8");
    return { ok: true };
  }

  writeRaw(id: string, rawData: string): { ok: boolean; error?: string } {
    const entry = this.terminals.get(id);
    if (!entry?.running || entry.child.stdin.destroyed) {
      return { ok: false, error: "Terminal is not running." };
    }
    if (typeof rawData !== "string" || rawData.length === 0) {
      return { ok: false, error: "Terminal input cannot be empty." };
    }
    entry.child.stdin.write(rawData, "utf8");
    return { ok: true };
  }

  rename(id: string, title: string): { ok: boolean } {
    const entry = this.terminals.get(id);
    if (!entry) return { ok: false };
    const trimmed = typeof title === "string" ? title.trim() : "";
    entry.title = trimmed || null;
    return { ok: true };
  }

  interrupt(id: string): { ok: boolean } {
    const entry = this.terminals.get(id);
    if (!entry?.running) return { ok: false };
    try {
      if (process.platform === "win32") {
        // Send Ctrl+C control byte on Windows stdin pipe
        entry.child.stdin.write("\x03");
      } else {
        entry.child.kill("SIGINT");
      }
    } catch {
      // ignore
    }
    return { ok: true };
  }

  getBuffer(id: string, options?: { sinceSeq?: number | null }): TerminalBufferSnapshot {
    const entry = this.terminals.get(id);
    if (!entry) {
      return {
        ok: false,
        buffer: "",
        delta: "",
        reset: true,
        seq: 0,
        running: false,
        exitCode: null,
      };
    }
    const sinceSeq = options?.sinceSeq;
    let delta: string;
    let reset: boolean;
    if (typeof sinceSeq === "number" && Number.isFinite(sinceSeq) && sinceSeq >= entry.baseSeq) {
      delta = entry.chunks
        .filter((c) => c.seq > sinceSeq)
        .map((c) => c.data)
        .join("");
      reset = false;
    } else {
      delta = entry.buffer;
      reset = true;
    }
    return {
      ok: true,
      buffer: entry.buffer,
      delta,
      reset,
      seq: entry.seq,
      running: entry.running,
      exitCode: entry.exitCode,
      cwd: entry.cwd,
      detectedPorts: this.listDetectedPortsForTerminal(id),
    };
  }

  clearBuffer(id: string): void {
    const entry = this.terminals.get(id);
    if (!entry) return;
    entry.buffer = "";
    entry.chunks = [];
    entry.chunksChars = 0;
    entry.seq += 1;
    entry.baseSeq = entry.seq;
  }

  close(id: string): void {
    const entry = this.terminals.get(id);
    if (!entry) return;
    this.terminals.delete(id);
    this.clearDetectedPortsForTerminal(id);
    if (entry.running) {
      this.killTree(entry.child);
    }
  }

  private clearDetectedPortsForTerminal(terminalId: string): void {
    for (const [key, item] of this.detectedPorts.entries()) {
      if (item.terminalId === terminalId) {
        this.detectedPorts.delete(key);
      }
    }
  }

  disposeAll(): void {
    for (const id of Array.from(this.terminals.keys())) {
      this.close(id);
    }
  }

  private killTree(child: ChildProcessWithoutNullStreams): void {
    try {
      if (process.platform === "win32" && child.pid) {
        spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
        child.kill();
      } else {
        child.kill("SIGKILL");
      }
    } catch {
      // ignore
    }
  }
}
