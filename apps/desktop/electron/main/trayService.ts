import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Menu, type MenuItemConstructorOptions, nativeImage, Tray } from "electron";

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Synthesizes a crisp 16×16 RGBA PNG icon in memory so Tray never relies on external files. */
function buildTrayIconPng(): Buffer {
  const w = 16;
  const h = 16;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  const cx = 7.5;
  const cy = 7.5;
  for (let y = 0; y < h; y++) {
    const rowStart = y * (w * 4 + 1);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const px = rowStart + 1 + x * 4;
      if (dist <= 6.8 && dist >= 4.2) {
        // Outer luminous ring (#60a5fa)
        raw[px] = 96;
        raw[px + 1] = 165;
        raw[px + 2] = 250;
        raw[px + 3] = 255;
      } else if (dist < 4.2) {
        // Inner dark core (#181818) with white center dot
        if (dist <= 1.8) {
          raw[px] = 245;
          raw[px + 1] = 245;
          raw[px + 2] = 245;
          raw[px + 3] = 255;
        } else {
          raw[px] = 24;
          raw[px + 1] = 24;
          raw[px + 2] = 24;
          raw[px + 3] = 240;
        }
      } else {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function loadAppTrayIcon(): Electron.NativeImage {
  const candidates = [
    path.join(__dirname, "../renderer/tray-icon.png"),
    path.resolve(__dirname, "../../../web/public/tray-icon.png"),
    path.join(__dirname, "../renderer/icon.png"),
    path.resolve(__dirname, "../../../web/public/icon.png"),
    path.resolve(__dirname, "../../build/icon.png"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) {
        return process.platform === "darwin" ? img.resize({ width: 18, height: 18 }) : img;
      }
    }
  }
  return nativeImage.createFromBuffer(buildTrayIconPng());
}

export interface TraySessionLink {
  id: string;
  title: string;
}

export class TrayService {
  private tray: Tray | null = null;
  private readonly onShowWindow: () => void;
  private readonly onEnterDaemonMode?: () => void;
  private readonly onSelectSession: (sessionId: string) => void;
  private readonly onQuit: () => void;

  constructor(options: {
    onShowWindow: () => void;
    onEnterDaemonMode?: () => void;
    onSelectSession: (sessionId: string) => void;
    onQuit: () => void;
  }) {
    this.onShowWindow = options.onShowWindow;
    this.onEnterDaemonMode = options.onEnterDaemonMode;
    this.onSelectSession = options.onSelectSession;
    this.onQuit = options.onQuit;
  }

  init(locale: "zh-CN" | "en-US" = "zh-CN"): void {
    if (this.tray) return;
    try {
      const icon = loadAppTrayIcon();
      this.tray = new Tray(icon);
      this.tray.setToolTip("AGY Desktop");
      this.tray.on("click", () => this.onShowWindow());
      this.tray.on("double-click", () => this.onShowWindow());
      this.refreshMenu({ locale, runningSessions: [], pinnedSessions: [] });
    } catch {
      // Headless / CI environments without tray daemon gracefully skip
      this.tray = null;
    }
  }

  refreshMenu(opts: {
    locale: "zh-CN" | "en-US";
    runningSessions: TraySessionLink[];
    pinnedSessions: TraySessionLink[];
    daemonMode?: boolean;
  }): void {
    if (!this.tray) return;
    const zh = opts.locale === "zh-CN";
    this.tray.setToolTip(
      opts.daemonMode
        ? zh
          ? "AGY Desktop · 后台守护运行中（低内存）"
          : "AGY Desktop · Headless Daemon Running"
        : "AGY Desktop",
    );
    const template: MenuItemConstructorOptions[] = [
      {
        label: opts.daemonMode
          ? zh
            ? "唤醒 AGY Desktop 窗口（后台守护运行中）"
            : "Wake AGY Desktop Window (Daemon Active)"
          : zh
            ? "打开 AGY Desktop"
            : "Open AGY Desktop",
        click: () => this.onShowWindow(),
      },
      ...(!opts.daemonMode && this.onEnterDaemonMode
        ? [
            {
              label: zh ? "转入无窗后台守护（释放内存）" : "Switch to Headless Daemon (Free RAM)",
              click: () => this.onEnterDaemonMode?.(),
            },
          ]
        : []),
      { type: "separator" },
    ];

    if (opts.runningSessions.length > 0) {
      template.push({
        label: zh
          ? `运行中会话 (${opts.runningSessions.length})`
          : `Running Sessions (${opts.runningSessions.length})`,
        submenu: opts.runningSessions.slice(0, 10).map((s) => ({
          label: s.title.slice(0, 48),
          click: () => {
            this.onShowWindow();
            this.onSelectSession(s.id);
          },
        })),
      });
    }

    if (opts.pinnedSessions.length > 0) {
      template.push({
        label: zh
          ? `置顶会话 (${opts.pinnedSessions.length})`
          : `Pinned Sessions (${opts.pinnedSessions.length})`,
        submenu: opts.pinnedSessions.slice(0, 10).map((s) => ({
          label: s.title.slice(0, 48),
          click: () => {
            this.onShowWindow();
            this.onSelectSession(s.id);
          },
        })),
      });
    }

    if (opts.runningSessions.length > 0 || opts.pinnedSessions.length > 0) {
      template.push({ type: "separator" });
    }

    template.push({
      label: zh ? "退出 AGY Desktop" : "Quit AGY Desktop",
      click: () => this.onQuit(),
    });

    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}
