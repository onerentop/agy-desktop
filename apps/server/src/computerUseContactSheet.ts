/**
 * Pure zero-dependency BGRA Contact Sheet composer for Computer Use `computer_batch`.
 *
 * When a batch executes 2..4 `screenshot` steps (e.g. scroll-and-scan across 3 pages of a
 * list), instead of discarding earlier frames, this module scales and tiles all captured
 * frames into a single compact BGRA image with high-contrast `#1..#4` badges and divider
 * lines so the model sees every frame in one turn without extra `read_file` round-trips.
 */

export interface ContactSheetFrameInput {
  bgra: Buffer;
  width: number;
  height: number;
  label?: string;
}

export interface ContactSheetOutput {
  bgra: Buffer;
  width: number;
  height: number;
  cols: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  frameCount: number;
}

const DIGIT_FONT_5X7: Record<string, readonly string[]> = {
  "#": ["01010", "11111", "01010", "01010", "11111", "01010", "00000"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
};

const BADGE_BG: readonly [number, number, number] = [235, 99, 37]; // BGR (vivid blue)
const BADGE_FG: readonly [number, number, number] = [255, 255, 255];
const DIVIDER_BG: readonly [number, number, number] = [30, 30, 34];

function fillRectBgra(
  buf: Buffer,
  stridePx: number,
  maxH: number,
  x: number,
  y: number,
  w: number,
  h: number,
  bgr: readonly [number, number, number],
): void {
  const x0 = Math.max(0, Math.min(stridePx, Math.floor(x)));
  const y0 = Math.max(0, Math.min(maxH, Math.floor(y)));
  const x1 = Math.max(x0, Math.min(stridePx, Math.floor(x + w)));
  const y1 = Math.max(y0, Math.min(maxH, Math.floor(y + h)));
  for (let py = y0; py < y1; py += 1) {
    let off = (py * stridePx + x0) * 4;
    for (let px = x0; px < x1; px += 1) {
      buf[off] = bgr[0];
      buf[off + 1] = bgr[1];
      buf[off + 2] = bgr[2];
      buf[off + 3] = 255;
      off += 4;
    }
  }
}

function drawBadgeLabel(
  buf: Buffer,
  totalW: number,
  totalH: number,
  originX: number,
  originY: number,
  text: string,
): void {
  const scale = 2;
  const charW = 5 * scale;
  const charGap = 2 * scale;
  const padX = 8;
  const padY = 5;
  const chars = text.split("").filter((ch) => Boolean(DIGIT_FONT_5X7[ch]));
  if (chars.length === 0) return;

  const badgeW = padX * 2 + chars.length * charW + Math.max(0, chars.length - 1) * charGap;
  const badgeH = padY * 2 + 7 * scale;
  fillRectBgra(buf, totalW, totalH, originX, originY, badgeW, badgeH, BADGE_BG);

  let cursorX = originX + padX;
  const cursorY = originY + padY;
  for (const ch of chars) {
    const glyph = DIGIT_FONT_5X7[ch];
    if (!glyph) continue;
    for (let row = 0; row < glyph.length; row += 1) {
      const rowStr = glyph[row] ?? "";
      for (let col = 0; col < rowStr.length; col += 1) {
        if (rowStr[col] === "1") {
          fillRectBgra(
            buf,
            totalW,
            totalH,
            cursorX + col * scale,
            cursorY + row * scale,
            scale,
            scale,
            BADGE_FG,
          );
        }
      }
    }
    cursorX += charW + charGap;
  }
}

/**
 * Downscales a BGRA buffer using crisp 2x2 bilinear sampling directly into a tile region
 * of the destination buffer.
 */
function blitScaledTile(
  src: Buffer,
  srcW: number,
  srcH: number,
  dst: Buffer,
  dstStridePx: number,
  dstX: number,
  dstY: number,
  tileW: number,
  tileH: number,
): void {
  const srcStride = srcW * 4;
  const xScale = tileW > 1 ? (srcW - 1) / (tileW - 1) : 0;
  const yScale = tileH > 1 ? (srcH - 1) / (tileH - 1) : 0;

  for (let ty = 0; ty < tileH; ty += 1) {
    const fy = ty * yScale;
    const y0 = Math.min(srcH - 1, Math.floor(fy));
    const y1 = Math.min(srcH - 1, y0 + 1);
    const wy = fy - y0;
    const iwy = 1 - wy;
    const row0 = y0 * srcStride;
    const row1 = y1 * srcStride;
    let dstOff = ((dstY + ty) * dstStridePx + dstX) * 4;

    for (let tx = 0; tx < tileW; tx += 1) {
      const fx = tx * xScale;
      const x0 = Math.min(srcW - 1, Math.floor(fx));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const wx = fx - x0;
      const iwx = 1 - wx;

      const w00 = iwx * iwy;
      const w10 = wx * iwy;
      const w01 = iwx * wy;
      const w11 = wx * wy;

      const o00 = row0 + x0 * 4;
      const o10 = row0 + x1 * 4;
      const o01 = row1 + x0 * 4;
      const o11 = row1 + x1 * 4;

      dst[dstOff] = Math.round(
        (src[o00] ?? 0) * w00 +
          (src[o10] ?? 0) * w10 +
          (src[o01] ?? 0) * w01 +
          (src[o11] ?? 0) * w11,
      );
      dst[dstOff + 1] = Math.round(
        (src[o00 + 1] ?? 0) * w00 +
          (src[o10 + 1] ?? 0) * w10 +
          (src[o01 + 1] ?? 0) * w01 +
          (src[o11 + 1] ?? 0) * w11,
      );
      dst[dstOff + 2] = Math.round(
        (src[o00 + 2] ?? 0) * w00 +
          (src[o10 + 2] ?? 0) * w10 +
          (src[o01 + 2] ?? 0) * w01 +
          (src[o11 + 2] ?? 0) * w11,
      );
      dst[dstOff + 3] = 255;
      dstOff += 4;
    }
  }
}

/**
 * Composes 2..4 BGRA screenshots into a single high-readability contact sheet:
 * - 2 frames: `1x2` vertical stack (up to 1280px wide per frame — 4x the pixel area of a 1280px
 *   side-by-side strip, ideal for top-to-bottom scroll captures with small web typography).
 * - 3..4 frames: `2x2` grid capped to `maxTotalWidth` (default 1920px, ~954px wide per frame).
 */
export function composeBgraContactSheet(
  frames: readonly ContactSheetFrameInput[],
  maxTotalWidth = 1920,
): ContactSheetOutput | null {
  const usable = frames
    .filter((f) => f.width > 0 && f.height > 0 && f.bgra.length >= f.width * f.height * 4)
    .slice(-4);
  if (usable.length < 2) {
    return null;
  }

  const first = usable[0];
  if (!first) return null;

  const cols = usable.length === 2 ? 1 : 2;
  const rows = 2;
  const gap = 4;
  const aspect = first.height / Math.max(1, first.width);

  const clampedMaxW = Math.max(320, Math.min(1920, Math.round(maxTotalWidth)));
  const perTileCapW = cols === 1 ? Math.min(1280, clampedMaxW) : clampedMaxW;
  const rawTileW = Math.floor((perTileCapW - gap * (cols + 1)) / cols);
  // Avoid upscaling beyond native frame width while keeping a readable lower bound.
  const tileW = Math.max(160, Math.min(first.width, rawTileW));
  const tileH = Math.max(90, Math.round(tileW * aspect));
  const totalW = tileW * cols + gap * (cols + 1);
  const totalH = tileH * rows + gap * (rows + 1);

  const out = Buffer.alloc(totalW * totalH * 4);
  fillRectBgra(out, totalW, totalH, 0, 0, totalW, totalH, DIVIDER_BG);

  for (let i = 0; i < usable.length; i += 1) {
    const frame = usable[i];
    if (!frame) continue;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const dstX = gap + col * (tileW + gap);
    const dstY = gap + row * (tileH + gap);
    blitScaledTile(frame.bgra, frame.width, frame.height, out, totalW, dstX, dstY, tileW, tileH);
    drawBadgeLabel(out, totalW, totalH, dstX + 8, dstY + 8, frame.label ?? `#${i + 1}`);
  }

  return {
    bgra: out,
    width: totalW,
    height: totalH,
    cols,
    rows,
    tileWidth: tileW,
    tileHeight: tileH,
    frameCount: usable.length,
  };
}
