import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DetectedTerminalPort } from "@agy-desktop/shared";

const MAX_BUFFER_CHARS = 120_000;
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

export interface TerminalSessionSummary {
  id: string;
  cwd: string;
  shell: string;
  running: boolean;
  startedAt: number;
}

interface ManagedTerminal {
  id: string;
  cwd: string;
  shell: string;
  child: ChildProcessWithoutNullStreams;
  running: boolean;
  startedAt: number;
  buffer: string;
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
  private readonly onDataCallback: (event: { id: string; chunk: string }) => void;
  private readonly onExitCallback: (event: { id: string; exitCode: number | null }) => void;
  private readonly onPortDetectedCallback?: (event: DetectedTerminalPort) => void;

  constructor(callbacks: {
    onData: (event: { id: string; chunk: string }) => void;
    onExit: (event: { id: string; exitCode: number | null }) => void;
    onPortDetected?: (event: DetectedTerminalPort) => void;
  }) {
    this.onDataCallback = callbacks.onData;
    this.onExitCallback = callbacks.onExit;
    this.onPortDetectedCallback = callbacks.onPortDetected;
  }

  list(): TerminalSessionSummary[] {
    return [...this.terminals.values()].map((t) => ({
      id: t.id,
      cwd: t.cwd,
      shell: t.shell,
      running: t.running,
      startedAt: t.startedAt,
    }));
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

  create(cwd?: string | null): TerminalSessionSummary {
    const resolvedCwd =
      cwd && fs.existsSync(cwd) && fs.statSync(cwd).isDirectory()
        ? path.resolve(cwd)
        : os.homedir();
    const { command, args, label } = this.resolveShell();
    const id = `term-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;

    const child = spawn(command, args, {
      cwd: resolvedCwd,
      env: {
        ...process.env,
        TERM: "xterm-256color",
        FORCE_COLOR: "1",
      },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const entry: ManagedTerminal = {
      id,
      cwd: resolvedCwd,
      shell: label,
      child,
      running: true,
      startedAt: Date.now(),
      buffer: `[${label}] ${resolvedCwd}\n`,
    };
    this.terminals.set(id, entry);

    const pushChunk = (raw: Buffer) => {
      const chunk = raw.toString("utf8");
      if (!chunk) return;
      entry.buffer = (entry.buffer + chunk).slice(-MAX_BUFFER_CHARS);
      this.onDataCallback({ id, chunk });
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
      this.clearDetectedPortsForTerminal(id);
      const footer = `\n[Process exited with code ${String(code ?? 0)}]\n`;
      entry.buffer = (entry.buffer + footer).slice(-MAX_BUFFER_CHARS);
      this.onDataCallback({ id, chunk: footer });
      this.onExitCallback({ id, exitCode: code });
    });
    child.once("error", (err) => {
      entry.running = false;
      const msg = `\n[Terminal error: ${err.message}]\n`;
      entry.buffer = (entry.buffer + msg).slice(-MAX_BUFFER_CHARS);
      this.onDataCallback({ id, chunk: msg });
      this.onExitCallback({ id, exitCode: -1 });
    });

    return {
      id: entry.id,
      cwd: entry.cwd,
      shell: entry.shell,
      running: entry.running,
      startedAt: entry.startedAt,
    };
  }

  write(id: string, input: string): { ok: boolean; error?: string } {
    const entry = this.terminals.get(id);
    if (!entry?.running || entry.child.stdin.destroyed) {
      return { ok: false, error: "Terminal is not running." };
    }
    const line = input.endsWith("\n") ? input : `${input}\n`;
    const echo = `$ ${input.replace(/\r?\n$/, "")}\n`;
    entry.buffer = (entry.buffer + echo).slice(-MAX_BUFFER_CHARS);
    this.onDataCallback({ id, chunk: echo });
    entry.child.stdin.write(line, "utf8");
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

  getBuffer(id: string): { ok: boolean; buffer: string; running: boolean; cwd?: string } {
    const entry = this.terminals.get(id);
    if (!entry) return { ok: false, buffer: "", running: false };
    return { ok: true, buffer: entry.buffer, running: entry.running, cwd: entry.cwd };
  }

  clearBuffer(id: string): void {
    const entry = this.terminals.get(id);
    if (entry) entry.buffer = "";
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
      } else {
        child.kill("SIGKILL");
      }
    } catch {
      // ignore
    }
  }
}
