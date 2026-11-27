import zlib from "node:zlib";
import { app, type BrowserWindow, nativeImage } from "electron";

// 3x5 pixel bitmap font for crisp badge numerals (0..9 and '+')
const GLYPHS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "+": ["000", "010", "111", "010", "000"],
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (CRC_TABLE[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Buffer): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function createUnreadBadgePng(count: number): Buffer {
  const size = 32;
  const rgba = Buffer.alloc(size * size * 4, 0);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = 14.5;
  const innerR = 12.8;

  const setPixel = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const idx = (y * size + x) * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = a;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= innerR) {
        setPixel(x, y, 239, 68, 68, 255); // #ef4444
      } else if (dist <= outerR) {
        const edgeAlpha = Math.max(0, Math.min(255, Math.round((outerR - dist) * 180 + 75)));
        setPixel(x, y, 255, 255, 255, edgeAlpha);
      }
    }
  }

  const label = count > 9 ? "9+" : String(Math.max(1, Math.min(9, Math.floor(count))));
  const scale = label.length === 1 ? 3 : 2;
  const glyphW = 3 * scale;
  const glyphH = 5 * scale;
  const gap = label.length > 1 ? scale : 0;
  const totalW = label.length * glyphW + (label.length - 1) * gap;
  const startX = Math.round((size - totalW) / 2);
  const startY = Math.round((size - glyphH) / 2);

  for (let i = 0; i < label.length; i++) {
    const ch = label[i] ?? "1";
    const glyph = GLYPHS[ch] ?? ["010", "110", "010", "010", "111"];
    const ox = startX + i * (glyphW + gap);
    for (let gy = 0; gy < 5; gy++) {
      const row = glyph[gy] ?? "";
      for (let gx = 0; gx < 3; gx++) {
        if (row[gx] === "1") {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              setPixel(ox + gx * scale + sx, startY + gy * scale + sy, 255, 255, 255, 255);
            }
          }
        }
      }
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

export function applyTaskbarUnreadBadge(win: BrowserWindow | null, unreadCount: number): void {
  const safeCount = Math.max(0, Math.floor(unreadCount));
  if (process.platform === "darwin") {
    try {
      app.dock?.setBadge(safeCount > 0 ? (safeCount > 99 ? "99+" : String(safeCount)) : "");
    } catch {
      // Non-fatal
    }
    return;
  }

  if (process.platform === "win32" && win && !win.isDestroyed()) {
    try {
      if (safeCount <= 0) {
        win.setOverlayIcon(null, "");
      } else {
        const png = createUnreadBadgePng(safeCount);
        const icon = nativeImage.createFromBuffer(png);
        win.setOverlayIcon(icon, `${safeCount} unread notification${safeCount === 1 ? "" : "s"}`);
      }
    } catch {
      // Non-fatal
    }
  }
}
